// SDK operation FindPeople: session S1, risk read, domain person.
// Exports: declaration (frozen declaration data; the registry binds it through operations/bind.ts).
// Consumes: operations/declare.ts. Contract: WSDL elements FindPeople and FindPeopleResponse, types BaseObject, BasePerson, Person, ArrayOfPerson, guid; reference docs/en/reference/FindPeople.md and docs/ru/reference/FindPeople.md.

import { type Declaration, S1_READ, SESSION_ID, STRING, field, q, wire } from './declare.ts';

export const declaration = Object.freeze({
  name: 'FindPeople',
  titleStem: 'Поиск сотрудников',
  description: 'Ищет сотрудников. Вход: sessionRef?, lastname?, firstname?, middlename?. PDF ожидает хотя бы один критерий; MCP передаёт поля по WSDL. Выход: массив Person. Персональные данные могут сохраниться в истории чата и журналах хоста.',
  domain: 'person',
  data: Object.freeze(['personal']),
  ...S1_READ,
  ...wire('FindPeople', [SESSION_ID, field('lastname', STRING, { min: 0 }), field('firstname', STRING, { min: 0 }),
    field('middlename', STRING, { min: 0 })], q('ArrayOfPerson')),
  resultPolicy: 'value',
  paging: 'local',
} satisfies Declaration);
