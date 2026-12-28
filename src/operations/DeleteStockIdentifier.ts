// SDK operation DeleteStockIdentifier: session S1, risk destructive, domain identifier.
// Exports: declaration (frozen declaration data; the registry binds it through operations/bind.ts).
// Consumes: operations/declare.ts. Contract: WSDL elements DeleteStockIdentifier and DeleteStockIdentifierResponse, types BaseResult, guid; reference docs/en/reference/DeleteStockIdentifier.md and docs/ru/reference/DeleteStockIdentifier.md.
// cardCode необязателен (minOccurs=0): пропуск, "" и пробелы различаются. MCP не читает пул до и после вызова и не откатывает удаление. Результат объявлен BaseResult.

import { type Declaration, S1_DESTRUCTIVE, SESSION_ID, STRING, field, q, wire } from './declare.ts';

export const declaration = Object.freeze({
  name: 'DeleteStockIdentifier',
  titleStem: 'Удаление идентификатора из пула бюро пропусков',
  description: 'Удаляет идентификатор с кодом cardCode из пула бюро пропусков. Вход: sessionRef?, cardCode?. Выход: Result, ErrorMessage. Удаление данных службы; что будет с уже выданным идентификатором, PDF не описывает. Код карты может сохраниться в истории чата и журналах хоста (зависит от хоста). MCP не откатывает вызов и не читает пул до и после.',
  domain: 'identifier',
  data: Object.freeze(['identifier']),
  ...S1_DESTRUCTIVE,
  ...wire('DeleteStockIdentifier', [SESSION_ID, field('cardCode', STRING, { min: 0 })], q('BaseResult')),
  resultPolicy: 'baseResult',
  paging: 'none',
} satisfies Declaration);
