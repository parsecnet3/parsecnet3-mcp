// SDK operation GetTerritory: session S1, risk read, domain territory.
// Exports: declaration (frozen declaration data; the registry binds it through operations/bind.mjs).
// Consumes: operations/declare.mjs. Contract: WSDL elements GetTerritory and GetTerritoryResponse, types BaseTerritory, Territory, guid; reference docs/en/reference/GetTerritory.md and docs/ru/reference/GetTerritory.md.
// При расхождении ID сохраняем данные службы и добавляем предупреждение.

import { GUID, S1_READ, SESSION_ID, field, q, wire } from './declare.mjs';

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
    if (data.ID.toLowerCase() === args.territoryID.toLowerCase()) return [];
    return [{ code: 'response_id_mismatch', message: 'Идентификатор в ответе службы отличается от запрошенного.' }];
  },
});
