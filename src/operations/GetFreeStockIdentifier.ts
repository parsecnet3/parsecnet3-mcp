// SDK operation GetFreeStockIdentifier: session S1, risk read, domain identifier.
// Exports: declaration (frozen declaration data; the registry binds it through operations/bind.ts).
// Consumes: operations/declare.ts. Contract: WSDL elements GetFreeStockIdentifier and GetFreeStockIdentifierResponse, types BaseResult, StringResult, guid; reference docs/en/reference/GetFreeStockIdentifier.md and docs/ru/reference/GetFreeStockIdentifier.md.
// Результат — StringResult (Result, ErrorMessage?, Value?): Result≠0 — отказ службы (isError, outcome rejected). Резервирует ли вызов код, источник не определяет [не проверено].

import { type Declaration, GUID, S1_READ, SESSION_ID, field, q, wire } from './declare.ts';

export const declaration = Object.freeze({
  name: 'GetFreeStockIdentifier',
  titleStem: 'Первый свободный идентификатор пула',
  description: 'Возвращает код первого свободного идентификатора пула бюро пропусков для группы доступа (нулевой GUID — без учёта группы). Вход: sessionRef?, expectedAccessGroupID. Выход: Result, ErrorMessage, Value. Резервирует ли вызов код, не описано. Возвращённый код может сохраниться в истории чата и журналах хоста.',
  domain: 'identifier',
  data: Object.freeze(['identifier']),
  ...S1_READ,
  ...wire('GetFreeStockIdentifier', [SESSION_ID, field('expectedAccessGroupID', GUID)], q('StringResult')),
  resultPolicy: 'baseResult',
  paging: 'none',
} satisfies Declaration);
