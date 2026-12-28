// SDK operation GetPersonVisitorRequests: session S1, risk read, domain visitor.
// Exports: declaration (frozen declaration data; the registry binds it through operations/bind.ts).
// Consumes: operations/declare.ts. Contract: WSDL elements GetPersonVisitorRequests and GetPersonVisitorRequestsResponse, types VisitorRequest, ArrayOfVisitorRequest, guid; reference docs/en/reference/GetPersonVisitorRequests.md and docs/ru/reference/GetPersonVisitorRequests.md.

import { type Declaration, BOOLEAN, GUID, S1_READ, SESSION_ID, field, q, wire } from './declare.ts';

// Предупреждения вычисляются до проверки схемы выхода, форма ответа не гарантирована. Не список — по-прежнему TypeError (`data.some` не функция).
// Поле читается как `record[key]`: у null это TypeError, у значения, которое не запись, поля нет; нестроковое значение там, где вызывался `.toLowerCase()`, — TypeError.
type Fields = { readonly [key: string]: unknown };
const isFields = (value: unknown): value is Fields => typeof value === 'object' && value !== null && !Array.isArray(value);
const isList = (value: unknown): value is readonly unknown[] => Array.isArray(value);
const read = (record: unknown, key: string): unknown => {
  if (record === null || record === undefined) throw new TypeError(`Cannot read ${key} of ${String(record)}`);
  return isFields(record) ? record[key] : undefined;
};
const lower = (value: unknown): string => {
  if (typeof value !== 'string') throw new TypeError('Expected a string');
  return value.toLowerCase();
};

export const declaration = Object.freeze({
  name: 'GetPersonVisitorRequests',
  titleStem: 'Заявки указанного посетителя',
  description: 'Запрашивает заявки посетителя. Вход: sessionRef?, visitorID и пять флагов статуса, mcpCursor?. Выход: массив VisitorRequest с полями фактического типа; несовпадение посетителя или статуса отмечается предупреждением. Только чтение; данные заявок могут сохраниться в истории чата и журналах хоста.',
  domain: 'visitor',
  data: Object.freeze(['visitor-request']),
  ...S1_READ,
  ...wire('GetPersonVisitorRequests', [
    SESSION_ID, field('visitorID', GUID), field('issued', BOOLEAN), field('accepted', BOOLEAN),
    field('declined', BOOLEAN), field('active', BOOLEAN), field('completed', BOOLEAN),
  ], q('ArrayOfVisitorRequest')),
  resultPolicy: 'value',
  paging: 'local',
  warnings(data, args) {
    // STATUS 0–4 соответствует пяти флагам по таблице VisitorRequest в PDF.
    const statuses = [args.issued, args.accepted, args.declined, args.active, args.completed];
    const person = lower(args.visitorID);
    if (!isList(data)) throw new TypeError('The data are not a list');
    // Статус — число (xs:int): другое значение не соответствует ни одному флагу.
    return data.some((record) => {
      if (record === null) return false;
      const status = read(record, 'STATUS');
      return lower(read(record, 'PERSON_ID')) !== person || (typeof status === 'number' ? statuses[status] : undefined) !== true;
    })
      ? [{ code: 'visitor_selection_mismatch', message: 'Служба вернула заявки, не соответствующие указанному посетителю или выбранным статусам.' }] : [];
  },
} satisfies Declaration);
