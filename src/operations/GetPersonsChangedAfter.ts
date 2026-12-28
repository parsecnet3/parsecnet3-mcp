// SDK operation GetPersonsChangedAfter: session S1, risk read, domain person.
// Exports: declaration (frozen declaration data; the registry binds it through operations/bind.ts).
// Consumes: operations/declare.ts. Contract: WSDL elements GetPersonsChangedAfter and GetPersonsChangedAfterResponse, types BaseObject, BasePerson, Person, ArrayOfPerson, guid; reference docs/en/reference/GetPersonsChangedAfter.md and docs/ru/reference/GetPersonsChangedAfter.md.

import { type Declaration, BOOLEAN, DATETIME, GUID, S1_READ, SESSION_ID, field, q, wire } from './declare.ts';

export const declaration = Object.freeze({
  name: 'GetPersonsChangedAfter',
  titleStem: 'Субъекты, изменённые с указанной даты',
  description: 'Читает субъектов, изменённых с указанной даты. Вход: sessionRef?, orgID, dateFrom, includeSubOrg (включать вложенные подразделения). Выход: массив Person. Персональные данные могут сохраниться в истории чата и журналах хоста.',
  domain: 'person',
  data: Object.freeze(['personal']),
  ...S1_READ,
  ...wire('GetPersonsChangedAfter', [SESSION_ID, field('orgID', GUID), field('dateFrom', DATETIME),
    field('includeSubOrg', BOOLEAN)], q('ArrayOfPerson')),
  resultPolicy: 'value',
  paging: 'local',
} satisfies Declaration);
