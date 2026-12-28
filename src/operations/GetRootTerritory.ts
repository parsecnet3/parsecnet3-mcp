// SDK operation GetRootTerritory: session S1, risk read, domain territory.
// Exports: declaration (frozen declaration data; the registry binds it through operations/bind.ts).
// Consumes: operations/declare.ts. Contract: WSDL elements GetRootTerritory and GetRootTerritoryResponse, types BaseTerritory, Territory, guid; reference docs/en/reference/GetRootTerritory.md and docs/ru/reference/GetRootTerritory.md.

import { type Declaration, S1_READ, SESSION_ID, q, wire } from './declare.ts';

export const declaration = Object.freeze({
  name: 'GetRootTerritory',
  titleStem: 'Корневая территория',
  description: 'Возвращает корневую территорию. Вход: sessionRef?. Выход: запись Territory по WSDL. Только чтение; данные могут сохраниться в истории чата и журналах хоста.',
  domain: 'territory',
  data: Object.freeze(['topology']),
  ...S1_READ,
  ...wire('GetRootTerritory', [SESSION_ID], q('Territory')),
  resultPolicy: 'value',
  paging: 'none',
} satisfies Declaration);
