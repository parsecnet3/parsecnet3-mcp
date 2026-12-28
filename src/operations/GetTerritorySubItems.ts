// SDK operation GetTerritorySubItems: session S1, risk read, domain territory.
// Exports: declaration (frozen declaration data; the registry binds it through operations/bind.ts).
// Consumes: operations/declare.ts. Contract: WSDL elements GetTerritorySubItems and GetTerritorySubItemsResponse, types BaseTerritory, ArrayOfBaseTerritory, guid; reference docs/en/reference/GetTerritorySubItems.md and docs/ru/reference/GetTerritorySubItems.md.
// TerraID — GUID с именем параметра как в WSDL (заглавная T); результат — массив БЕЗ поля Result (resultPolicy value), элементы BaseTerritory и их наследники по xsi:type. Значения не логируются.

import { type Declaration, GUID, S1_READ, SESSION_ID, field, q, wire } from './declare.ts';

export const declaration = Object.freeze({
  name: 'GetTerritorySubItems',
  titleStem: 'Дочерние территории',
  description: 'Отдаёт территории, вложенные в территорию с ключом TerraID. Вход: sessionRef?, TerraID. Выход: массив BaseTerritory (производные Territory и TerritoryWithComponent — по $type). Только чтение; структура объекта может сохраниться в истории чата и журналах хоста (зависит от хоста).',
  domain: 'territory',
  data: Object.freeze(['topology']),
  ...S1_READ,
  ...wire('GetTerritorySubItems', [SESSION_ID, field('TerraID', GUID)], q('ArrayOfBaseTerritory')),
  resultPolicy: 'value',
  paging: 'local',
} satisfies Declaration);
