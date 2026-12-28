// SDK operation GetTerritoriesHierarhy: session S1, risk read, domain territory.
// Exports: declaration (frozen declaration data; the registry binds it through operations/bind.ts).
// Consumes: operations/declare.ts. Contract: WSDL elements GetTerritoriesHierarhy and GetTerritoriesHierarhyResponse, types BaseTerritory, Territory, ArrayOfTerritory, guid; reference docs/en/reference/GetTerritoriesHierarhy.md and docs/ru/reference/GetTerritoriesHierarhy.md.
// Результат — массив БЕЗ поля Result (resultPolicy value); элементы Territory, по xsi:type — TerritoryWithComponent; размер ответа схемой не ограничен: ответ больше --max-soap-response — отказ без частичной выдачи. Значения не логируются.

import { type Declaration, S1_READ, SESSION_ID, q, wire } from './declare.ts';

export const declaration = Object.freeze({
  name: 'GetTerritoriesHierarhy',
  titleStem: 'Иерархия территорий',
  description: 'Возвращает полную иерархию территорий. Вход: sessionRef?. Выход: массив Territory; у компонентов — TerritoryWithComponent ($type, COMPONENT_ID, FEATURE_MASK). Крупная система — большой ответ, возможна постраничная доставка. Только чтение; структура объекта может сохраниться в истории чата и журналах хоста (зависит от хоста).',
  domain: 'territory',
  data: Object.freeze(['topology']),
  ...S1_READ,
  ...wire('GetTerritoriesHierarhy', [SESSION_ID], q('ArrayOfTerritory')),
  resultPolicy: 'value',
  paging: 'local',
} satisfies Declaration);
