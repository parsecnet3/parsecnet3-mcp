// Вспомогательный модуль xml.ts: символьные классы XML 1.0 и разбор ссылок. Не экспортируется из index.ts.
// Экспорты: xmlFail, xmlLimit, NCNAME, QNAME_TOKEN, INVALID_CHAR, XML_SPACE, normalizeLineEnds, decodeReferences, normalizeAttributeValue, collapseSpace.
// Потребляет: KernelError (errors.ts); KernelErrorCode (contracts/kernel.d.mts, тип). Ошибки разбора — закрытые коды без токенов входа, имён из ответа и сырых фрагментов.
// Ввода-вывода нет: чистые функции над строками.

import type { KernelErrorCode } from '../../contracts/kernel.d.mts';
import { KernelError } from './errors.ts';

const NAME_START = 'A-Z_a-z\\u00C0-\\u00D6\\u00D8-\\u00F6\\u00F8-\\u02FF\\u0370-\\u037D\\u037F-\\u1FFF\\u200C-\\u200D\\u2070-\\u218F\\u2C00-\\u2FEF\\u3001-\\uD7FF\\uF900-\\uFDCF\\uFDF0-\\uFFFD\\u{10000}-\\u{EFFFF}';
const NAME_CHAR = `${NAME_START}\\-.0-9\\u00B7\\u0300-\\u036F\\u203F-\\u2040`;

/** NCName (имя без двоеточия), целиком. */
export const NCNAME = new RegExp(`^[${NAME_START}][${NAME_CHAR}]*$`, 'u');
/** Лексема имени для разбора (с двоеточием), от текущей позиции. */
export const QNAME_TOKEN = new RegExp(`[${NAME_START}:][${NAME_CHAR}:]*`, 'uy');
/** Любой символ вне Char XML 1.0 (включая одиночные суррогаты, U+FFFE и U+FFFF). */
export const INVALID_CHAR = /[^\t\n\r\u0020-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/u;
export const XML_SPACE = /[ \t\n\r]/;

const PREDEFINED = new Map<string, string>([['lt', '<'], ['gt', '>'], ['amp', '&'], ['quot', '"'], ['apos', "'"]]);

/** Ошибка недопустимого документа: фиксированный код, без входных данных. */
export function xmlFail(): KernelError {
  return new KernelError({ code: 'xml_invalid', phase: 'method', outcome: null, closeState: 'not_attempted' });
}

/** Исчерпание предела: код и `limit` {name,max,actual,atLeast}; `actual` — первое значение за пределом. */
export function xmlLimit(code: KernelErrorCode, name: string, max: number, actual: number): KernelError {
  return new KernelError({ code, phase: 'method', outcome: null, closeState: 'not_attempted', limit: { name, max, actual, atLeast: true } });
}

/** Буквальные CRLF и CR становятся LF (XML 1.0 §2.11); `&#13;` к этому моменту ещё не раскрыта и сохранится. */
export function normalizeLineEnds(text: string): string {
  return text.includes('\r') ? text.replace(/\r\n?/g, '\n') : text;
}

/** Схлопывание пробелов по XSD `whiteSpace=collapse`. */
export function collapseSpace(text: string): string {
  return text.replace(/[ \t\n\r]+/g, ' ').replace(/^ | $/g, '');
}

function resolveReference(body: string): string {
  const named = PREDEFINED.get(body);
  if (named !== undefined) return named;
  if (body[0] !== '#') throw xmlFail();
  const hex = body[1] === 'x';
  const code = readScalar(body, hex ? 2 : 1, hex ? 16 : 10);
  const char = String.fromCodePoint(code);
  if (INVALID_CHAR.test(char)) throw xmlFail();
  return char;
}

/** Цифры ссылки: ведущие нули допустимы без ограничения длины; значение копится с остановкой, как только оно выходит за диапазон Unicode. */
function readScalar(body: string, from: number, radix: number): number {
  if (from >= body.length) throw xmlFail();
  let value = 0;
  for (let index = from; index < body.length; index += 1) {
    const digit = Number.parseInt(body[index] as string, radix);
    if (Number.isNaN(digit)) throw xmlFail();
    value = value * radix + digit;
    if (value > 0x10ffff) throw xmlFail();
  }
  return value;
}

/** Предопределённые и числовые ссылки раскрываются ровно один раз за проход; `&` без допустимой ссылки в пределах сегмента — ошибка. */
export function decodeReferences(raw: string): string {
  if (!raw.includes('&')) return raw;
  let out = '';
  let last = 0;
  for (let at = raw.indexOf('&'); at !== -1; at = raw.indexOf('&', last)) {
    const end = raw.indexOf(';', at);
    if (end === -1) throw xmlFail();
    out += raw.slice(last, at) + resolveReference(raw.slice(at + 1, end));
    last = end + 1;
  }
  return out + raw.slice(last);
}

/** Атрибут типа CDATA: буквальные табуляция и LF становятся пробелами до раскрытия ссылок (`&#10;` сохраняется). */
export function normalizeAttributeValue(raw: string): string {
  return decodeReferences(raw.replace(/[\t\n]/g, ' '));
}
