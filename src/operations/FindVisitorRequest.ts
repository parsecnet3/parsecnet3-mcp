// SDK operation FindVisitorRequest: session S1, risk read, domain visitor.
// Exports: declaration (frozen declaration data; the registry binds it through operations/bind.ts).
// Consumes: operations/declare.ts. Contract: WSDL elements FindVisitorRequest and FindVisitorRequestResponse, types VisitorRequest, guid; reference docs/en/reference/FindVisitorRequest.md and docs/ru/reference/FindVisitorRequest.md.

import { type Declaration, INT, S1_READ, SESSION_ID, field, q, wire } from './declare.ts';

// Предупреждения вычисляются до проверки схемы выхода, форма ответа не гарантирована. Поле читается как `record[key]`: у null это TypeError, у значения, которое не запись, поля нет.
type Fields = { readonly [key: string]: unknown };
const isFields = (value: unknown): value is Fields => typeof value === 'object' && value !== null && !Array.isArray(value);
const read = (record: unknown, key: string): unknown => {
  if (record === null || record === undefined) throw new TypeError(`Cannot read ${key} of ${String(record)}`);
  return isFields(record) ? record[key] : undefined;
};

export const declaration = Object.freeze({
  name: 'FindVisitorRequest',
  titleStem: 'Одобренная заявка по номеру',
  description: 'Ищет одобренную заявку по requestNumber (xs:int). Необязательны sessionRef и mcpCursor. Выход: VisitorRequest; absent — одобренная заявка не найдена. При несовпадении номера или статуса запись сохраняется с предупреждением. Данные могут сохраниться в истории чата и журналах хоста.',
  domain: 'visitor',
  data: Object.freeze(['visitor-request']),
  ...S1_READ,
  ...wire('FindVisitorRequest', [SESSION_ID, field('requestNumber', INT)], q('VisitorRequest')),
  resultPolicy: 'value',
  paging: 'local',
  warnings(data, { requestNumber }) {
    const NUMBER = read(data, 'NUMBER'), STATUS = read(data, 'STATUS');
    const warnings = [];
    if (NUMBER !== requestNumber) warnings.push({ code: 'visitor_number_mismatch', message: 'Номер заявки в ответе службы отличается от запрошенного.' });
    if (STATUS !== 1) warnings.push({ code: 'visitor_status_mismatch', message: 'Статус заявки в ответе службы не соответствует статусу «Одобрена».' });
    return warnings;
  },
} satisfies Declaration);
