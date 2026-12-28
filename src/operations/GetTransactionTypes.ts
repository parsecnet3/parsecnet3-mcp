// SDK operation GetTransactionTypes: session S1, risk read, domain events.
// Exports: declaration (frozen declaration data; the registry binds it through operations/bind.ts).
// Consumes: operations/declare.ts. Contract: WSDL elements GetTransactionTypes and GetTransactionTypesResponse, types BaseObject, ArrayOfTransactionType, TransactionType, guid; reference docs/en/reference/GetTransactionTypes.md and docs/ru/reference/GetTransactionTypes.md.

import { type Declaration, LONG, S1_READ, SESSION_ID, field, q, wire } from './declare.ts';

export const declaration = Object.freeze({
  name: 'GetTransactionTypes',
  titleStem: 'Типы событий службы',
  description: 'Возвращает типы событий по маске классов. Вход: classMask, sessionRef?. Выход: массив TransactionType по WSDL, возможна постраничная выдача. Только чтение; данные могут сохраниться в истории чата и журналах хоста.',
  domain: 'events',
  data: Object.freeze(['metadata']),
  ...S1_READ,
  ...wire('GetTransactionTypes', [SESSION_ID, field('classMask', LONG)], q('ArrayOfTransactionType')),
  resultPolicy: 'value',
  paging: 'local',
} satisfies Declaration);
