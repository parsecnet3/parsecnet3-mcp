// SDK operation GetAllStockIdentifiers: session S1, risk read, domain identifier.
// Exports: declaration (frozen declaration data; the registry binds it through operations/bind.ts).
// Consumes: operations/declare.ts. Contract: WSDL elements GetAllStockIdentifiers and GetAllStockIdentifiersResponse, types BaseObject, BaseIdentifier, Identifier, IdentifierTemp, StockIdentifier, ArrayOfStockIdentifier, guid; reference docs/en/reference/GetAllStockIdentifiers.md and docs/ru/reference/GetAllStockIdentifiers.md.
// Результат — массив БЕЗ поля Result (resultPolicy value); размер пула и записи схемой не ограничены: большой ответ выдаётся страницами из снимка (items, при непомещающемся элементе — json-bytes).

import { type Declaration, S1_READ, SESSION_ID, q, wire } from './declare.ts';

export const declaration = Object.freeze({
  name: 'GetAllStockIdentifiers',
  titleStem: 'Идентификаторы пула бюро пропусков',
  description: 'Возвращает все идентификаторы пула бюро пропусков со всеми полями StockIdentifier; PERSON_ID с нулевым GUID — свободный. Вход: sessionRef?. Выход: массив записей, возможна постраничная доставка. Только чтение; коды карт — чувствительные данные.',
  domain: 'identifier',
  data: Object.freeze(['identifier']),
  ...S1_READ,
  ...wire('GetAllStockIdentifiers', [SESSION_ID], q('ArrayOfStockIdentifier')),
  resultPolicy: 'value',
  paging: 'local',
} satisfies Declaration);
