// SDK operation GetVisitorRequestWithAudit: session S1, risk read, domain visitor.
// Exports: declaration (frozen declaration data; the registry binds it through operations/bind.ts).
// Consumes: operations/declare.ts. Contract: WSDL elements GetVisitorRequestWithAudit and GetVisitorRequestWithAuditResponse, types VisitorRequest, VisitorRequestWithAudit, guid; reference docs/en/reference/GetVisitorRequestWithAudit.md and docs/ru/reference/GetVisitorRequestWithAudit.md.

import { type Declaration, GUID, S1_READ, SESSION_ID, field, q, wire } from './declare.ts';

// Предупреждения вычисляются до проверки схемы выхода, форма ответа не гарантирована. Поле читается как `record[key]`: у null это TypeError, у значения, которое не запись, поля нет;
// нестроковое значение там, где вызывался `.toLowerCase()`, по-прежнему TypeError.
type Fields = { readonly [key: string]: unknown };
const isFields = (value: unknown): value is Fields => typeof value === 'object' && value !== null && !Array.isArray(value);
const read = (record: unknown, key: string): unknown => {
  if (record === null || record === undefined) throw new TypeError(`Cannot read ${key} of ${String(record)}`);
  return isFields(record) ? record[key] : undefined;
};
const lower = (value: unknown): string => {
  if (typeof value !== 'string') throw new TypeError('Expected a string');
  return value.toLowerCase();
};

export const declaration = Object.freeze({
  name: 'GetVisitorRequestWithAudit',
  titleStem: 'Заявка бюро пропусков с аудитом по GUID',
  description: 'Читает заявку с полями аудита по requestID (GUID). Необязательны sessionRef и mcpCursor. Выход: VisitorRequestWithAudit; absent не объясняет причину отсутствия. При несовпадении ID запись сохраняется с предупреждением. Данные и поля аудита могут сохраниться в истории чата и журналах хоста.',
  domain: 'visitor',
  data: Object.freeze(['visitor-request']),
  ...S1_READ,
  ...wire('GetVisitorRequestWithAudit', [SESSION_ID, field('requestID', GUID)], q('VisitorRequestWithAudit')),
  resultPolicy: 'value',
  paging: 'local',
  warnings(data, { requestID }) {
    if (lower(read(data, 'ID')) === lower(requestID)) return [];
    return [{ code: 'response_id_mismatch', message: 'Идентификатор в ответе службы отличается от запрошенного.' }];
  },
} satisfies Declaration);
