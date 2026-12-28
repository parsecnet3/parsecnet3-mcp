// SDK operation GetTerritory: session S1, risk read, domain territory.
// Exports: declaration (frozen declaration data; the registry binds it through operations/bind.ts).
// Consumes: operations/declare.ts. Contract: WSDL elements GetTerritory and GetTerritoryResponse, types BaseTerritory, Territory, guid; reference docs/en/reference/GetTerritory.md and docs/ru/reference/GetTerritory.md.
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
  name: 'GetTerritory',
  titleStem: 'Территория по GUID',
  description: 'Возвращает территорию по GUID. Вход: territoryID, sessionRef?. Выход: запись Territory по WSDL. Только чтение; данные могут сохраниться в истории чата и журналах хоста.',
  domain: 'territory',
  data: Object.freeze(['topology']),
  ...S1_READ,
  ...wire('GetTerritory', [SESSION_ID, field('territoryID', GUID)], q('Territory')),
  resultPolicy: 'value',
  paging: 'none',
  warnings(data, args) {
    if (lower(read(data, 'ID')) === lower(args.territoryID)) return [];
    return [{ code: 'response_id_mismatch', message: 'Идентификатор в ответе службы отличается от запрошенного.' }];
  },
} satisfies Declaration);
