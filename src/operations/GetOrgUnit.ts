// SDK operation GetOrgUnit: session S1, risk read, domain org-unit.
// Exports: declaration (frozen declaration data; the registry binds it through operations/bind.ts).
// Consumes: operations/declare.ts. Contract: WSDL elements GetOrgUnit and GetOrgUnitResponse, types BaseObject, BaseOrgUnit, OrgUnit, guid; reference docs/en/reference/GetOrgUnit.md and docs/ru/reference/GetOrgUnit.md.
// При расхождении ID сохраняем данные службы и добавляем предупреждение.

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
  name: 'GetOrgUnit',
  titleStem: 'Подразделение по GUID',
  description: 'Возвращает подразделение по GUID. Вход: orgUnitID, sessionRef?. Выход: запись OrgUnit по WSDL. Только чтение; данные могут сохраниться в истории чата и журналах хоста.',
  domain: 'org-unit',
  data: Object.freeze(['organization']),
  ...S1_READ,
  ...wire('GetOrgUnit', [SESSION_ID, field('orgUnitID', GUID)], q('OrgUnit')),
  resultPolicy: 'value',
  paging: 'none',
  warnings(data, args) {
    if (lower(read(data, 'ID')) === lower(args.orgUnitID)) return [];
    return [{ code: 'response_id_mismatch', message: 'Идентификатор в ответе службы отличается от запрошенного.' }];
  },
} satisfies Declaration);
