// SDK operation DeleteIdentifier: session S1, risk destructive, domain identifier.
// Exports: declaration (frozen declaration data; the registry binds it through operations/bind.ts).
// Consumes: operations/declare.ts. Contract: WSDL elements DeleteIdentifier and DeleteIdentifierResponse, types BaseResult, guid; reference docs/en/reference/DeleteIdentifier.md and docs/ru/reference/DeleteIdentifier.md.
// Параметр называется Code (заглавная буква, как в WSDL), необязателен (minOccurs=0): пропуск, "" и пробелы различаются. Субъект не указывается — цель определяет служба. MCP не откатывает удаление. Результат объявлен BaseResult.

import { type Declaration, S1_DESTRUCTIVE, SESSION_ID, STRING, field, q, wire } from './declare.ts';

export const declaration = Object.freeze({
  name: 'DeleteIdentifier',
  titleStem: 'Удаление идентификатора по коду',
  description: 'Убирает идентификатор по значению Code; субъект не указывается. Вход: sessionRef?, Code?. Выход: Result, ErrorMessage. Удаление данных службы; какая запись удаляется при совпадении кодов и как удаление влияет на действие карты, PDF не уточняет. Код может сохраниться в истории чата и журналах хоста (зависит от хоста). MCP не откатывает вызов.',
  domain: 'identifier',
  data: Object.freeze(['identifier']),
  ...S1_DESTRUCTIVE,
  ...wire('DeleteIdentifier', [SESSION_ID, field('Code', STRING, { min: 0 })], q('BaseResult')),
  resultPolicy: 'baseResult',
  paging: 'none',
} satisfies Declaration);
