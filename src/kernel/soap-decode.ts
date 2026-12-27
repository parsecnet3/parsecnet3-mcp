// Вспомогательный модуль soap.ts: разбор ответа SOAP 1.1/1.2 (MIME, конверт, Header, Body, Fault). Не экспортируется из index.ts.
// Экспорты: decodeReply.
// Потребляет: parseXml, resolveQName (xml.ts), KernelError (errors.ts); Binding, HttpReply, KernelErrorCode, QName, SoapFault, SoapVersion, XmlBudget, XmlNode (contracts/kernel.d.mts, типы). Порядок: жёсткие лимиты XML → версия и MIME → структура и классификация HTTP-статуса →
// структурная проверка Header (всегда, до раннего возврата Fault) → результат или Fault. Валидный Fault приоритетнее неизвестного обязательного заголовка; не-Fault на 4xx/5xx — `http_status`
// раньше `soap_header_unsupported`; Fault с дефектом типизированно не возвращается (ни текста, ни detail). Разбор значений недоверенного заголовка линейный, длина Content-Type ограничена.

import type { Binding, HttpReply, KernelErrorCode, QName, SoapFault, SoapVersion, XmlBudget, XmlNode } from '../../contracts/kernel.d.mts';
import { KernelError } from './errors.ts';
import { parseXml, resolveQName } from './xml.ts';

const ENVELOPE_NS = Object.freeze({ '1.1': 'http://schemas.xmlsoap.org/soap/envelope/', '1.2': 'http://www.w3.org/2003/05/soap-envelope' });
const XML_NS = 'http://www.w3.org/XML/1998/namespace';
const MIME = Object.freeze({ '1.1': 'text/xml', '1.2': 'application/soap+xml' });
const OTHER = Object.freeze({ '1.1': '1.2', '1.2': '1.1' });
const MAX_CONTENT_TYPE = 512;
const TOKEN = /[!#$%&'*+.^_`|~0-9A-Za-z-]+/y;
const SPACE = /^[ \t\n\r]*$/;
const isSpace = (char: string | undefined): boolean => char === ' ' || char === '\t' || char === '\n' || char === '\r';

const failure = (code: KernelErrorCode): KernelError => new KernelError({ code, phase: 'method', outcome: null, closeState: 'not_attempted' });
const isElement = (item: string | XmlNode): item is XmlNode => typeof item !== 'string';
const inEnvelope = (node: XmlNode, version: SoapVersion, local: string): boolean => node.name.uri === ENVELOPE_NS[version] && node.name.local === local;

/** Не-SOAP либо искажённый ответ: на HTTP 200 — недопустимый XML-документ, иначе — статус. */
const reject = (status: number): KernelError => failure(status === 200 ? 'xml_invalid' : 'http_status');

function elements(node: XmlNode, status: number): XmlNode[] {
  const out: XmlNode[] = [];
  for (const item of node.content) {
    if (isElement(item)) out.push(item);
    else if (!SPACE.test(item)) throw reject(status);
  }
  return out;
}

/** Линейная обрезка XML-пробелов (без регулярных выражений с неограниченной стоимостью на недоверенных значениях). */
function trimXml(value: string): string {
  let start = 0;
  let end = value.length;
  while (start < end && isSpace(value[start])) start += 1;
  while (end > start && isSpace(value[end - 1])) end -= 1;
  return value.slice(start, end);
}

// ───── MIME ─────
function token(text: string, from: number): string | null {
  TOKEN.lastIndex = from;
  const hit = TOKEN.exec(text);
  return hit === null ? null : hit[0];
}

function skipSpaces(text: string, from: number): number {
  let at = from;
  while (text[at] === ' ' || text[at] === '\t') at += 1;
  return at;
}

/** Экранированный символ quoted-pair: HTAB, SP, VCHAR и obs-text; управляющие и DEL запрещены. */
const quotedPairChar = (code: number): boolean => code === 0x09 || (code >= 0x20 && code !== 0x7f && code <= 0xff);

/** Значение параметра: токен либо quoted-string с экранированием; возвращает [значение, позиция после] либо null. */
function parameterValue(text: string, from: number): [value: string, end: number] | null {
  if (text[from] !== '"') {
    const plain = token(text, from);
    return plain === null ? null : [plain, from + plain.length];
  }
  let value = '';
  for (let at = from + 1; at < text.length; at += 1) {
    const code = text.charCodeAt(at);
    if (text[at] === '"') return [value, at + 1];
    if ((code < 0x20 && text[at] !== '\t') || code === 0x7f) return null;
    if (text[at] === '\\') {
      at += 1;
      if (at >= text.length || !quotedPairChar(text.charCodeAt(at))) return null;
    }
    value += text[at];
  }
  return null;
}

/** Ограниченный разбор Content-Type целиком: type/subtype и параметры; повторный charset, пустой charset и любая неполная форма — `null`. */
function mediaType(contentType: string | null): { type: string; charset: string | undefined } | null {
  if (contentType === null || contentType.length > MAX_CONTENT_TYPE) return null;
  const type = token(contentType, 0);
  if (type === null || contentType[type.length] !== '/') return null;
  const subtype = token(contentType, type.length + 1);
  if (subtype === null) return null;
  let at = skipSpaces(contentType, type.length + 1 + subtype.length);
  let charset: string | undefined;
  while (at < contentType.length) {
    if (contentType[at] !== ';') return null;
    at = skipSpaces(contentType, at + 1);
    const name = token(contentType, at);
    if (name === null || contentType[at + name.length] !== '=') return null;
    const value = parameterValue(contentType, at + name.length + 1);
    if (value === null) return null;
    if (name.toLowerCase() === 'charset') {
      if (charset !== undefined || value[0] === '') return null;
      charset = value[0].toLowerCase();
    }
    at = skipSpaces(contentType, value[1]);
  }
  return { type: `${type}/${subtype}`.toLowerCase(), charset };
}

/** `ok` — MIME версии привязки; `foreign` — MIME другой версии; `bad` — прочее (в том числе искажённый заголовок и кодировка не UTF-8). */
function mimeState(contentType: string | null, version: SoapVersion): 'ok' | 'foreign' | 'bad' {
  const parsed = mediaType(contentType);
  if (parsed === null) return 'bad';
  if (parsed.type === MIME[OTHER[version]]) return 'foreign';
  return parsed.type === MIME[version] && (parsed.charset === undefined || parsed.charset === 'utf-8') ? 'ok' : 'bad';
}

// ───── разбор ─────
function parseReply(bytes: Uint8Array, budget: XmlBudget, status: number): XmlNode {
  try {
    return parseXml(bytes, budget);
  } catch (error) {
    if (error instanceof KernelError && error.code === 'xml_invalid') throw reject(status);
    throw error;
  }
}

function versionOf(root: XmlNode): SoapVersion | null {
  return (['1.1', '1.2'] satisfies SoapVersion[]).find((version) => inEnvelope(root, version, 'Envelope')) ?? null;
}

/**
 * Служебные атрибуты контейнеров Envelope/Header/Body выбранной версии (схема SOAP: `anyAttribute namespace="##other"`; SOAP 1.1 §4.1.1 допускает {1.1}encodingStyle на любом элементе, в том числе с пустым значением): атрибут обязан быть квалифицирован и не принадлежать пространству конверта
 * (env:encodingStyle и прочие атрибуты конверта на этих элементах недопустимы). SOAP 1.1 допускает на Body любые атрибуты (`##any`).
 */
function checkContainerAttributes(node: XmlNode, version: SoapVersion, status: number, strict: boolean): void {
  if (!strict) return;
  for (const attr of node.attrs) if (attr.name.uri === '' || (attr.name.uri === ENVELOPE_NS[version] && !(version === '1.1' && attr.name.local === 'encodingStyle'))) throw reject(status);
}

function splitEnvelope(root: XmlNode, version: SoapVersion, status: number): { header: XmlNode | null; body: XmlNode } {
  checkContainerAttributes(root, version, status, true);
  const parts = elements(root, status);
  const [first, second, ...rest] = parts;
  const hasHeader = first !== undefined && inEnvelope(first, version, 'Header');
  const body = hasHeader ? second : first;
  const extra = hasHeader ? rest : [second, ...rest].filter((part) => part !== undefined);
  if (body === undefined || !inEnvelope(body, version, 'Body') || extra.length > 0) throw reject(status);
  if (hasHeader) checkContainerAttributes(first, version, status, true);
  checkContainerAttributes(body, version, status, version === '1.2');
  return { header: hasHeader ? first : null, body };
}

/** Булево mustUnderstand: 1.1 — только `1`/`0`; 1.2 — `true`/`false`/`1`/`0`; иное — `null`. */
function mustUnderstand(value: string, version: SoapVersion): boolean | null {
  const flag = trimXml(value);
  if (flag === '1' || (version === '1.2' && flag === 'true')) return true;
  return flag === '0' || (version === '1.2' && flag === 'false') ? false : null;
}

/** Структурная проверка Header: возвращает, есть ли обязательный блок (он не поддержан); искажённое значение mustUnderstand — дефект ответа. */
function requiredHeader(header: XmlNode | null, version: SoapVersion, status: number): boolean {
  if (header === null) return false;
  let required = false;
  for (const block of elements(header, status)) {
    if (block.name.uri === '') throw reject(status);
    const flag = block.attrs.find((attr) => attr.name.uri === ENVELOPE_NS[version] && attr.name.local === 'mustUnderstand');
    if (flag === undefined) continue;
    const value = mustUnderstand(flag.value, version);
    if (value === null) throw reject(status);
    required = required || value;
  }
  return required;
}

// ───── Fault ─────
const textOnly = (node: XmlNode): boolean => !node.content.some(isElement);
const textOf = (node: XmlNode): string => node.content.join('');

/** QName из текста элемента (faultcode, Value): единственный текст, префикс разрешим; иначе null. */
function qnameOf(node: XmlNode): QName | null {
  if (!textOnly(node)) return null;
  try {
    return resolveQName(node, textOf(node));
  } catch (error) {
    if (error instanceof KernelError) return null;
    throw error;
  }
}

const qnameText = (node: XmlNode): boolean => qnameOf(node) !== null;

/** Стандартные коды верхнего Code/Value Fault SOAP 1.2 (в пространстве SOAP 1.2); Subcode расширяем. */
const CODES12 = new Set(['VersionMismatch', 'MustUnderstand', 'DataEncodingUnknown', 'Sender', 'Receiver']);

function singles(children: readonly XmlNode[], names: readonly string[]): Map<string, XmlNode[]> {
  const found = new Map<string, XmlNode[]>(names.map((name): [string, XmlNode[]] => [name, []]));
  for (const child of children) found.get(child.name.local)?.push(child);
  return found;
}

const FAULT11_ORDER = ['faultcode', 'faultstring', 'faultactor', 'detail'];

function validFault11(fault: XmlNode, status: number): boolean {
  const children = elements(fault, status);
  const own = children.filter((child) => child.name.uri === '');
  const ranks = own.map((child) => FAULT11_ORDER.indexOf(child.name.local));
  if (ranks.some((rank) => rank < 0) || !ranks.every((rank, index) => index === 0 || rank > (ranks[index - 1] as number))) return false;
  const found = singles(own, FAULT11_ORDER);
  const [code, text] = [(found.get('faultcode') as XmlNode[])[0], (found.get('faultstring') as XmlNode[])[0]];
  return code !== undefined && text !== undefined && qnameText(code) && textOnly(text)
    && ((found.get('faultactor') as XmlNode[])[0] === undefined || textOnly((found.get('faultactor') as XmlNode[])[0] as XmlNode));
}

function validCode12(code: XmlNode, status: number, top: boolean): boolean {
  const children = elements(code, status);
  const [value, subcode, ...rest] = children;
  const name = value !== undefined && inEnvelope(value, '1.2', 'Value') ? qnameOf(value) : null;
  const known = name !== null && (!top || (name.uri === ENVELOPE_NS['1.2'] && CODES12.has(name.local)));
  return known && rest.length === 0 && (subcode === undefined || (inEnvelope(subcode, '1.2', 'Subcode') && validCode12(subcode, status, false)));
}

function validReason12(reason: XmlNode, status: number): boolean {
  const texts = elements(reason, status);
  const lang = (text: XmlNode): boolean => text.attrs.some((attr) => attr.name.uri === XML_NS && attr.name.local === 'lang' && isLanguageTag(attr.value));
  return texts.length > 0 && texts.every((text) => inEnvelope(text, '1.2', 'Text') && textOnly(text) && lang(text));
}

const GRANDFATHERED = new Set(['en-gb-oed', 'i-ami', 'i-bnn', 'i-default', 'i-enochian', 'i-hak', 'i-klingon', 'i-lux', 'i-mingo', 'i-navajo', 'i-pwn', 'i-tao', 'i-tay', 'i-tsu', 'sgn-be-fr', 'sgn-be-nl', 'sgn-ch-de',
  'art-lojban', 'cel-gaulish', 'no-bok', 'no-nyn', 'zh-guoyu', 'zh-hakka', 'zh-min', 'zh-min-nan', 'zh-xiang']);
const ALPHA = /^[A-Za-z]+$/;
const DIGITS = /^[0-9]+$/;
const ALNUM = /^[A-Za-z0-9]+$/;
const isAlpha = (segment: string | undefined, min: number, max = min): boolean => segment !== undefined && segment.length >= min && segment.length <= max && ALPHA.test(segment);
const isAlnum = (segment: string | undefined, min: number, max: number): boolean => segment !== undefined && segment.length >= min && segment.length <= max && ALNUM.test(segment);

/** privateuse = "x" 1*("-" 1*8alphanum), начиная с позиции `from` (на `x`). */
function privateUse(segments: readonly string[], from: number): boolean {
  return (segments[from] as string).toLowerCase() === 'x' && from + 1 < segments.length && segments.slice(from + 1).every((segment) => isAlnum(segment, 1, 8));
}

/** Расширения BCP 47: singleton (не `x`) и 1*("-" 2*8alphanum); возвращает позицию после них. */
function skipExtensions(segments: readonly string[], from: number): number {
  let at = from;
  while (at < segments.length && (segments[at] as string).length === 1 && ALNUM.test(segments[at] as string) && (segments[at] as string).toLowerCase() !== 'x') {
    at += 1;
    const start = at;
    while (isAlnum(segments[at], 2, 8)) at += 1;
    if (at === start) return -1;
  }
  return at;
}

/** Позиция после language-части langtag (язык, extlang, скрипт, регион, варианты) либо -1. */
function skipLanguage(segments: readonly string[]): number {
  const [language] = segments;
  let at = 1;
  if (isAlpha(language, 2, 3)) {
    for (let extlang = 0; extlang < 3 && isAlpha(segments[at], 3); extlang += 1) at += 1;
  } else if (!isAlpha(language, 4, 8)) return -1;
  if (isAlpha(segments[at], 4)) at += 1;
  if (isAlpha(segments[at], 2) || (segments[at]?.length === 3 && DIGITS.test(segments[at] as string))) at += 1;
  while (isAlnum(segments[at], 5, 8) || (segments[at]?.length === 4 && DIGITS.test((segments[at] as string)[0] as string) && ALNUM.test(segments[at] as string))) at += 1;
  return at;
}

/**
 * Языковая метка xml:lang — синтаксис BCP 47 (RFC 5646): langtag (язык, extlang, скрипт, регион, варианты, расширения, privateuse), privateuse целиком (`x-…`), grandfathered-формы (`i-klingon`, `en-GB-oed`,
 * `zh-min-nan` и т. д.); регистр не важен, пустая строка допустима по определению xml:lang. Разбор линейный: разбиение по `-` и последовательный проход по подметкам.
 */
function isLanguageTag(value: string): boolean {
  if (value === '') return true;
  if (GRANDFATHERED.has(value.toLowerCase())) return true;
  const segments = value.split('-');
  if (segments.some((segment) => segment.length === 0 || segment.length > 8)) return false;
  if (privateUse(segments, 0) && segments.length > 1) return true;
  let at = skipLanguage(segments);
  if (at < 0) return false;
  at = skipExtensions(segments, at);
  if (at < 0) return false;
  return at === segments.length || (at < segments.length && privateUse(segments, at));
}
const FAULT12_ORDER = ['Code', 'Reason', 'Node', 'Role', 'Detail'];

function validFault12(fault: XmlNode, status: number): boolean {
  const children = elements(fault, status);
  const ranks = children.map((child) => FAULT12_ORDER.findIndex((local) => inEnvelope(child, '1.2', local)));
  const increasing = ranks.every((rank, index) => rank >= 0 && (index === 0 || rank > (ranks[index - 1] as number)));
  if (!increasing || ranks[0] !== 0 || ranks[1] !== 1) return false;
  const optional = children.slice(2).every((child) => inEnvelope(child, '1.2', 'Detail') || textOnly(child));
  return validCode12(children[0] as XmlNode, status, true) && validReason12(children[1] as XmlNode, status) && optional;
}

function isFault(element: XmlNode, version: SoapVersion, status: number): boolean {
  if (!inEnvelope(element, version, 'Fault')) return false;
  return version === '1.1' ? validFault11(element, status) : validFault12(element, status);
}

/**
 * Классификация тела и статуса: `fault` — корректный Fault на HTTP 200 либо 4xx/5xx; `response` — обычный ответ ТОЛЬКО на HTTP 200 с элементом `responseQName`; всё прочее — отказ
 * (не-Fault на иных статусах — `http_status`, дефектный Fault и неверное имя ответа — структурная ошибка). Структурный отказ первее неподдержанного заголовка.
 */
function classify(content: XmlNode, version: SoapVersion, binding: Binding, status: number): 'fault' | 'response' {
  if (isFault(content, version, status)) {
    if (!(status === 200 || (status >= 400 && status <= 599))) throw failure('http_status');
    return 'fault';
  }
  if (inEnvelope(content, version, 'Fault') || status !== 200) throw reject(status);
  const expected = binding.responseQName;
  if (content.name.uri !== expected.uri || content.name.local !== expected.local) throw failure('xml_invalid');
  return 'response';
}

/**
 * Тело ответа → элемент `responseQName` либо типизированный Fault `{fault:true, version, httpStatus}`. Порядок: лимиты XML → версия и MIME → структура
 * конверта → классификация тела и статуса → структурная проверка Header (всегда) → результат: валидный Fault важнее неизвестного обязательного заголовка, для обычного ответа он отказ.
 */
export function decodeReply(binding: Binding, reply: HttpReply, xmlBudget: XmlBudget): XmlNode | SoapFault {
  const { status } = reply;
  const root = parseReply(reply.body, xmlBudget, status);
  const version = versionOf(root);
  if (version === null) throw reject(status);
  const mime = mimeState(reply.contentType, binding.version);
  if (version !== binding.version || mime === 'foreign') throw failure('soap_version_mismatch');
  if (mime === 'bad') throw reject(status);
  const { header, body } = splitEnvelope(root, version, status);
  const [content, ...extra] = elements(body, status);
  if (content === undefined || extra.length > 0) throw reject(status);
  const kind = classify(content, version, binding, status);
  const required = requiredHeader(header, version, status);
  if (kind === 'fault') return Object.freeze({ fault: true, version, httpStatus: status });
  if (required) throw failure('soap_header_unsupported');
  return content;
}