// Привязка SOAP 1.1/1.2 над XML и типами.
// Экспорты: encodeSoap, decodeSoap.
// Потребляет: Binding, ResolvedField, SoapBudget (xml: пределы глубины и узлов фактически выпускаемого XML исходящего запроса), XmlBudget, Request, HttpReply, SoapFault, XmlNode, QName, RecordType (contracts/kernel.d.mts, типы); types.ts (encodeFields, typeModelOf); xml.ts; листья errors.ts, shared.ts.
// Инвариант для исполнителя операций: пустой `fields` допустим только для запроса без параметров; исполнитель (operation-exec.ts) проверяет полную привязанную запись (обязательные поля, ссылки, слоты) ДО Open/POST — пропуск в `fields` обязательных полей кодировщиком не восполняется.
// Исходящий запрос пишется потоком событий кодировщика типов прямо в писатель конверта (soap-serialize.ts): байты, узлы (как их считает parseXml) и глубина списываются до материализации; `limit.max` — настроенный предел.
// Зависимость soap→types разрешена графом ядра (обратная запрещена). Один Envelope, Header перед Body, один элемент Body; версия фиксируется привязкой, автопереключения нет.
// Запрос: 1.1 — `text/xml; charset=utf-8` и `SOAPAction` в кавычках; 1.2 — `application/soap+xml; charset=utf-8; action="…"` без отдельного SOAPAction. Адрес и ввод-вывод — за транспортом.

// Осознанное ограничение слоя SOAP/XML: промежуточные данные (декодирование base64 для проверки лексики, склейка текста, массив атрибутов) создаются до списания бюджета и ограничены входным кадром MCP (--max-input-bytes, по умолчанию 1 МиБ, максимум 16 МиБ); конечный счёт провода точен.

import type { Binding, HttpReply, QName, RecordType, Request, ResolvedField, SoapBudget, SoapFault, XmlBudget, XmlNode } from '../../contracts/kernel.d.mts';
import { decodeReply } from './soap-decode.ts';
import { createWriter } from './soap-serialize.ts';
import { encodeFields, typeModelOf } from './types.ts';

const ACTION = /^[^\u0000-\u001f\u007f"\\]+$/;

const isName = (name: QName): boolean => name !== null && typeof name === 'object' && typeof name.uri === 'string' && typeof name.local === 'string' && name.local !== '';
const isCount = (value: number, min: number): boolean => Number.isSafeInteger(value) && value >= min;

function checkBinding(binding: Binding): void {
  const valid = binding !== null && typeof binding === 'object' && (binding.version === '1.1' || binding.version === '1.2')
    && typeof binding.action === 'string' && ACTION.test(binding.action) && isName(binding.requestQName) && isName(binding.responseQName);
  if (!valid) throw new TypeError('SOAP: привязка {version, action, requestQName, responseQName}');
}

function checkSoapBudget(budget: SoapBudget): void {
  const valid = budget !== null && typeof budget === 'object' && isCount(budget.maxRequestBytes, 1) && isCount(budget.maxResponseBytes, 1)
    && budget.xml !== null && typeof budget.xml === 'object' && isCount(budget.xml.maxDepth, 1) && isCount(budget.xml.maxNodes, 1);
  if (!valid) throw new TypeError('encodeSoap: бюджет {maxRequestBytes, maxResponseBytes, xml}');
}

/** Запись-запрос, которой принадлежат поля (по частной привязке типов); поля обязаны относиться к одному запросу `binding`. */
function requestRecord(fields: readonly ResolvedField[], binding: Binding): RecordType | null {
  if (!Array.isArray(fields)) throw new TypeError('encodeSoap: fields — массив ResolvedField');
  if (fields.length === 0) return null;
  const owner = typeModelOf(fields[0]?.field)?.owner;
  const name = owner?.name;
  if (name?.uri !== binding.requestQName.uri || name?.local !== binding.requestQName.local) throw new TypeError('encodeSoap: поля не принадлежат запросу привязки');
  return owner as RecordType;
}

/** Заголовки запроса: версия, тип содержимого и `SOAPAction` (у версии 1.2 — `null`). */
type RequestHeaders = { readonly version: '1.1'; readonly contentType: string; readonly soapAction: string }
  | { readonly version: '1.2'; readonly contentType: string; readonly soapAction: null };

function requestHeaders(binding: Binding): RequestHeaders {
  if (binding.version === '1.1') return { version: '1.1', contentType: 'text/xml; charset=utf-8', soapAction: `"${binding.action}"` };
  return { version: '1.2', contentType: `application/soap+xml; charset=utf-8; action="${binding.action}"`, soapAction: null };
}

/**
 * Запрос по привязке: элемент метода с полями WSDL в одном Body. Один счётчик фактически выпускаемого XML от Envelope — байты (`maxRequestBytes`, `soap_request_limit`), узлы и глубина
 * (`budget.xml`, `xml_nodes_limit`, `xml_depth_limit`; `limit.max` — настроенный предел) — списывается ДО материализации строк и узлов.
 * Инвариант: пустой `fields` допустим только для запроса без параметров; исполнитель операций обязан проверить полную привязанную запись до Open/POST (обязательные поля пропуск в `fields` не восполняет).
 */
export function encodeSoap(binding: Binding, fields: readonly ResolvedField[], budget: SoapBudget): Request {
  checkBinding(binding);
  checkSoapBudget(budget);
  const owner = requestRecord(fields, binding);
  const writer = createWriter(binding.version, { maxBytes: budget.maxRequestBytes, maxDepth: budget.xml.maxDepth, maxNodes: budget.xml.maxNodes });
  writer.begin();
  writer.open(binding.requestQName, []);
  if (owner !== null) encodeFields(owner, fields, { sink: writer });
  writer.close();
  return Object.freeze({ ...requestHeaders(binding), body: writer.finish() });
}
/**
 * Ответ → элемент Body (`responseQName`) либо `SoapFault {fault:true, version, httpStatus}` без Reason и detail. На HTTP 4xx/5xx корректный Fault
 * возвращается типизированно (исполнитель операций даёт `soap_fault`), не-Fault — `http_status`; чужая версия — `soap_version_mismatch`; обязательный заголовок — `soap_header_unsupported`.
 */
export function decodeSoap(binding: Binding, reply: HttpReply, budget: XmlBudget): XmlNode | SoapFault {
  checkBinding(binding);
  const valid = reply !== null && typeof reply === 'object' && Number.isInteger(reply.status) && reply.status >= 100 && reply.status <= 599
    && (reply.contentType === null || typeof reply.contentType === 'string') && reply.body instanceof Uint8Array;
  if (!valid) throw new TypeError('decodeSoap: ответ {status, contentType, body}');
  return decodeReply(binding, reply, budget);
}
