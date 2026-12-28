// SDK operation GetUnique4bCardCode: session S1, risk read, domain identifier.
// Exports: declaration (frozen declaration data; the registry binds it through operations/bind.ts).
// Consumes: operations/declare.ts. Contract: WSDL elements GetUnique4bCardCode and GetUnique4bCardCodeResponse, types BaseResult, StringResult, guid; reference docs/en/reference/GetUnique4bCardCode.md and docs/ru/reference/GetUnique4bCardCode.md.
// Результат — StringResult (Result, ErrorMessage?, Value?). В указателе PDF имя написано с кириллической «С» — реализация использует латиницу WSDL.

import { type Declaration, S1_READ, SESSION_ID, q, wire } from './declare.ts';

export const declaration = Object.freeze({
  name: 'GetUnique4bCardCode',
  titleStem: 'Уникальный 4-байтовый код карты',
  description: 'Подбирает ещё не занятый код идентификатора размером 4 байта. Вход: sessionRef?. Выход: Result, ErrorMessage, Value. Резервирование кода службой не описано; повторные вызовы могут вернуть разное. Возвращённый код может сохраниться в истории чата и журналах хоста.',
  domain: 'identifier',
  data: Object.freeze(['identifier']),
  ...S1_READ,
  ...wire('GetUnique4bCardCode', [SESSION_ID], q('StringResult')),
  resultPolicy: 'baseResult',
  paging: 'none',
} satisfies Declaration);
