// SDK operation GetTransactionClasses: session S1, risk read, domain events.
// Exports: declaration (frozen declaration data; the registry binds it through operations/bind.ts).
// Consumes: operations/declare.ts. Contract: WSDL elements GetTransactionClasses and GetTransactionClassesResponse, types BaseObject, ArrayOfTransactionClass, TransactionClass, guid; reference docs/en/reference/GetTransactionClasses.md and docs/ru/reference/GetTransactionClasses.md.

import { type Declaration, S1_READ, SESSION_ID, q, wire } from './declare.ts';

export const declaration = Object.freeze({
  name: 'GetTransactionClasses',
  titleStem: 'Классы событий службы',
  description: 'Возвращает справочник классов событий. Вход: sessionRef?. Выход: массив TransactionClass по WSDL, возможна постраничная выдача. Только чтение; данные могут сохраниться в истории чата и журналах хоста.',
  domain: 'events',
  data: Object.freeze(['metadata']),
  ...S1_READ,
  ...wire('GetTransactionClasses', [SESSION_ID], q('ArrayOfTransactionClass')),
  resultPolicy: 'value',
  paging: 'local',
} satisfies Declaration);
