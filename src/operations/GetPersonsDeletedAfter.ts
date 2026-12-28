// SDK operation GetPersonsDeletedAfter: session S1, risk read, domain person.
// Exports: declaration (frozen declaration data; the registry binds it through operations/bind.ts).
// Consumes: operations/declare.ts. Contract: WSDL elements GetPersonsDeletedAfter and GetPersonsDeletedAfterResponse, types ArrayOfGuid, guid; reference docs/en/reference/GetPersonsDeletedAfter.md and docs/ru/reference/GetPersonsDeletedAfter.md.

import { type Declaration, DATETIME, S1_READ, SESSION_ID, field, q, wire } from './declare.ts';

export const declaration = Object.freeze({
  name: 'GetPersonsDeletedAfter',
  titleStem: 'Удалённые субъекты с указанной даты',
  description: 'Возвращает только GUID субъектов, удалённых с указанной даты. Вход: dateFrom, sessionRef?. Выход: массив GUID по WSDL, возможна постраничная выдача. Только чтение; данные могут сохраниться в истории чата и журналах хоста.',
  domain: 'person',
  data: Object.freeze(['personal']),
  ...S1_READ,
  ...wire('GetPersonsDeletedAfter', [SESSION_ID, field('dateFrom', DATETIME)], q('ArrayOfGuid')),
  resultPolicy: 'value',
  paging: 'local',
} satisfies Declaration);
