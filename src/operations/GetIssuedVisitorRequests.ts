// SDK operation GetIssuedVisitorRequests: session S1, risk read, domain visitor.
// Exports: declaration (frozen declaration data; the registry binds it through operations/bind.ts).
// Consumes: operations/declare.ts. Contract: WSDL elements GetIssuedVisitorRequests and GetIssuedVisitorRequestsResponse, types VisitorRequest, ArrayOfVisitorRequest, guid; reference docs/en/reference/GetIssuedVisitorRequests.md and docs/ru/reference/GetIssuedVisitorRequests.md.

import { type Declaration, S1_READ, SESSION_ID, q, wire } from './declare.ts';

// Предупреждения вычисляются до проверки схемы выхода, форма ответа не гарантирована. Не список — по-прежнему TypeError (`data.some` не функция).
// Поле читается как `record[key]`: у null это TypeError, у значения, которое не запись, поля нет.
type Fields = { readonly [key: string]: unknown };
const isFields = (value: unknown): value is Fields => typeof value === 'object' && value !== null && !Array.isArray(value);
const isList = (value: unknown): value is readonly unknown[] => Array.isArray(value);
const read = (record: unknown, key: string): unknown => {
  if (record === null || record === undefined) throw new TypeError(`Cannot read ${key} of ${String(record)}`);
  return isFields(record) ? record[key] : undefined;
};

export const declaration = Object.freeze({
  name: 'GetIssuedVisitorRequests',
  titleStem: 'Заявки посетителей в ожидании согласования',
  description: 'Читает заявки в ожидании согласования. Вход: sessionRef?, mcpCursor?. Выход: массив VisitorRequest с полями фактического типа; если статус отличается от ожидаемого, выдаёт предупреждение. Только чтение; данные заявок могут сохраниться в истории чата и журналах хоста.',
  domain: 'visitor',
  data: Object.freeze(['visitor-request']),
  ...S1_READ,
  ...wire('GetIssuedVisitorRequests', [SESSION_ID], q('ArrayOfVisitorRequest')),
  resultPolicy: 'value',
  paging: 'local',
  warnings: (data) => {
    if (!isList(data)) throw new TypeError('The data are not a list');
    return data.some((record) => record !== null && read(record, 'STATUS') !== 0)
      ? [{ code: 'visitor_status_mismatch', message: 'Служба вернула заявки со статусом, отличающимся от описанного для этого метода.' }] : [];
  },
} satisfies Declaration);
