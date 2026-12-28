// Вспомогательный файл модуля transport: проверка исходящего запроса и входящих полей ДО/ПОСЛЕ POST.
// Экспорты: requestProblem, singleContentType, responseHeaderProblem, MAX_RESPONSE_FIELDS.
// Потребляет: ничего (чистые функции). Запрос слоя SOAP проверяется на согласованность версии SOAP, заголовков и тела конверта: 1.1 — text/xml и SOAPAction в кавычках;
// 1.2 — application/soap+xml с ровно одним параметром `action` (параметры MIME разбираются грамматикой: токены и quoted-string, не подстрокой) и без SOAPAction. Конверт: НАСТОЯЩИЙ корневой элемент
// тела (после BOM, объявления XML, пробелов и комментариев; вложенный или закомментированный Envelope не считается) обязан называться Envelope в пространстве имён версии; префикс и объявление xmlns
// читаются из его начального тега (кавычки любые допустимые, повтор атрибута — несогласованность). Ответ: один Content-Type, ограниченное число и длина полей, без сжатия;
// неподдерживаемый Transfer-Encoding отвергается (допустим только chunked-кадрирование).

import type { KernelErrorCode, Request, SoapVersion } from '../../contracts/kernel.d.mts';

/** Поля заголовков разобранного ответа (форма `IncomingMessage.headers`; тип `node:http` здесь не подключается: `node:http` читает только transport.ts). */
type ResponseHeaders = { readonly [name: string]: string | readonly string[] | undefined };

/** Единственное значение Content-Type: `value` (в том числе `null`, если поля нет) либо `problem` при дубле или недопустимом значении. */
export type ContentTypeResult =
  | { readonly problem: true; readonly value?: undefined }
  | { readonly problem?: undefined; readonly value: string | null };
/** Проблема запроса, найденная до POST. */
export type RequestProblem = Extract<KernelErrorCode, 'soap_version_mismatch' | 'transport_failed'>;

const ENVELOPE_NS: Readonly<Record<SoapVersion, string>> = Object.freeze({ '1.1': 'http://schemas.xmlsoap.org/soap/envelope/', '1.2': 'http://www.w3.org/2003/05/soap-envelope' });
const PRINTABLE = /^[\x20-\x7e]*$/;
const MAX_REQUEST_HEADER = 512;
const MAX_CONTENT_TYPE = 256;
const HEAD_BYTES = 16 * 1024;
export const MAX_RESPONSE_FIELDS = 64;

const headerText = (value: unknown): boolean => typeof value === 'string' && value.length > 0 && value.length <= MAX_REQUEST_HEADER && PRINTABLE.test(value);

const NAME = '[A-Za-z_][\\w.-]*(?::[A-Za-z_][\\w.-]*)?';
const START_NAME = new RegExp(`<(${NAME})`, 'y');
const ATTRIBUTE = new RegExp(`[ \\t\\r\\n]+(${NAME})[ \\t\\r\\n]*=[ \\t\\r\\n]*(?:"([^"<&]*)"|'([^'<&]*)')`, 'y');
const TAG_END = /[ \t\r\n]*(\/?)>/y;

/** Начальный тег корневого элемента: `{name, attrs}` либо `null` (нет корня в начале тела, DOCTYPE, неполный или неверный тег, повтор атрибута). */
function rootStartTag(body: Uint8Array): { readonly name: string; readonly attrs: ReadonlyMap<string, string> } | null {
  const text = new TextDecoder('utf-8').decode(body.subarray(0, HEAD_BYTES)).replace(/^\ufeff/, '');
  let at = 0;
  for (;;) {
    while (at < text.length && ' \t\r\n'.includes(text[at]!)) at++;   // `!`: `at < text.length` проверено
    if (text.startsWith('<?', at)) { const end = text.indexOf('?>', at + 2); if (end < 0) return null; at = end + 2; continue; }
    if (text.startsWith('<!--', at)) { const end = text.indexOf('-->', at + 4); if (end < 0) return null; at = end + 3; continue; }
    break;
  }
  START_NAME.lastIndex = at;
  const start = START_NAME.exec(text);
  if (start === null) return null;
  at = START_NAME.lastIndex;
  const attrs = new Map<string, string>();
  for (;;) {
    ATTRIBUTE.lastIndex = at;
    const attribute = ATTRIBUTE.exec(text);
    if (attribute === null) break;
    // `!`: в успешном совпадении группа 1 (имя) всегда есть, а значение — в группе 2 (двойные кавычки) либо 3 (одинарные).
    if (attrs.has(attribute[1]!)) return null;
    attrs.set(attribute[1]!, attribute[2] ?? attribute[3]!);
    at = ATTRIBUTE.lastIndex;
  }
  TAG_END.lastIndex = at;
  return TAG_END.exec(text) === null ? null : { name: start[1]!, attrs };   // `!`: группа 1 (имя тега) всегда есть
}

/** Корень — `Envelope` в пространстве имён версии (по префиксу или объявлению по умолчанию из начального тега). */
function envelopeMatches(body: Uint8Array, version: SoapVersion): boolean {
  const root = rootStartTag(body);
  if (root === null) return false;
  const colon = root.name.indexOf(':');
  const prefix = colon < 0 ? null : root.name.slice(0, colon);
  const local = colon < 0 ? root.name : root.name.slice(colon + 1);
  return local === 'Envelope' && root.attrs.get(prefix === null ? 'xmlns' : `xmlns:${prefix}`) === ENVELOPE_NS[version];
}

const TOKEN = "[!#$%&'*+.^_`|~0-9A-Za-z-]+";
const MIME_TYPE = new RegExp(`^[ \\t]*(${TOKEN}/${TOKEN})`);
const MIME_PARAM = new RegExp(`^[ \\t]*;[ \\t]*(${TOKEN})[ \\t]*=[ \\t]*(?:(${TOKEN})|"((?:[^"\\\\]|\\\\.)*)")[ \\t]*`);

/** Разбор значения Content-Type: `{type, params}` (имена параметров в нижнем регистре, quoted-string с раскрытием `\x`) либо `null` при любой неправильной грамматике или повторе параметра. */
function parseMime(value: string): { readonly type: string; readonly params: ReadonlyMap<string, string> } | null {
  const head = MIME_TYPE.exec(value);
  if (head === null) return null;
  // `!`: в успешном совпадении группа 1 (тип) и группа 1 параметра (имя) всегда есть, а значение — в группе 2 (токен) либо 3 (quoted-string).
  let rest = value.slice(head[0].length);
  const params = new Map<string, string>();
  while (rest.length > 0) {
    const param = MIME_PARAM.exec(rest);
    if (param === null) return rest.trim() === '' ? { type: head[1]!.toLowerCase(), params } : null;
    const name = param[1]!.toLowerCase();
    if (params.has(name)) return null;
    params.set(name, param[2] ?? param[3]!.replace(/\\(.)/g, '$1'));
    rest = rest.slice(param[0].length);
  }
  return { type: head[1]!.toLowerCase(), params };
}

/**
 * Проблема запроса, найденная до POST: `soap_version_mismatch` (версия, заголовки или конверт не согласованы), `transport_failed` (недопустимые значения заголовков)
 * либо `null`. Размер проверяет транспорт отдельно (`soap_request_limit`).
 */
export function requestProblem(request: Request, soap: SoapVersion): RequestProblem | null {
  if (request === null || typeof request !== 'object' || !(request.body instanceof Uint8Array)) return 'transport_failed';
  if (request.version !== soap) return 'soap_version_mismatch';
  if (!headerText(request.contentType)) return 'transport_failed';
  const mime = parseMime(request.contentType);
  if (request.version === '1.1') {
    if (request.soapAction === null || !headerText(request.soapAction)) return 'transport_failed';
    if (mime?.type !== 'text/xml' || !/^".+"$/.test(request.soapAction)) return 'soap_version_mismatch';
  } else {
    if (request.soapAction !== null) return 'soap_version_mismatch';
    // `!`: без параметра `action` значение — `undefined`, и сравнение `undefined > 0` ложно (отказ), как и прежде.
    if (mime?.type !== 'application/soap+xml' || !((mime.params.get('action')?.length)! > 0)) return 'soap_version_mismatch';
  }
  return envelopeMatches(request.body, request.version) ? null : 'soap_version_mismatch';
}

/** Единственное значение Content-Type по сырым полям ответа (`rawHeaders`): `{value}` (в т.ч. `null`, если поля нет) либо `{problem:true}` при дубле (в любом регистре) или недопустимом значении. */
export function singleContentType(rawHeaders: readonly string[]): ContentTypeResult {
  let found: string | null = null;
  for (let i = 0; i < rawHeaders.length; i += 2) {
    if (rawHeaders[i]!.toLowerCase() !== 'content-type') continue;   // `!`: индекс меньше длины
    if (found !== null) return { problem: true };
    found = rawHeaders[i + 1]!;   // `!`: массив чётной длины (проверяет responseHeaderProblem до вызова), пара есть
  }
  if (found !== null && (found.length > MAX_CONTENT_TYPE || !PRINTABLE.test(found))) return { problem: true };
  return { value: found };
}

/** Проблема полей ответа (до чтения тела): число полей, форма `rawHeaders`, сжатие, неподдерживаемый Transfer-Encoding. `true` — отвергнуть. */
export function responseHeaderProblem(rawHeaders: unknown, headers: ResponseHeaders | undefined): boolean {
  if (!Array.isArray(rawHeaders) || rawHeaders.length % 2 !== 0 || rawHeaders.length > 2 * MAX_RESPONSE_FIELDS || !rawHeaders.every((item) => typeof item === 'string')) return true;
  const encoding = headers?.['content-encoding'];
  if (encoding !== undefined && String(encoding).trim().toLowerCase() !== 'identity') return true;
  const transfer = headers?.['transfer-encoding'];
  return transfer !== undefined && String(transfer).trim().toLowerCase() !== 'chunked';
}
