// SDK operation FindVisitors: session S1, risk read, domain visitor.
// Exports: declaration (frozen declaration data; the registry binds it through operations/bind.ts).
// Consumes: operations/declare.ts. Contract: WSDL elements FindVisitors and FindVisitorsResponse, types BaseObject, BasePerson, Person, ArrayOfPerson, guid; reference docs/en/reference/FindVisitors.md and docs/ru/reference/FindVisitors.md.

import { type Declaration, S1_READ, SESSION_ID, STRING, field, q, wire } from './declare.ts';

export const declaration = Object.freeze({
  name: 'FindVisitors',
  titleStem: 'Поиск посетителей',
  description: 'Ищет посетителей. Вход: sessionRef?, lastname?, firstname?, middlename?. PDF ожидает хотя бы один критерий; MCP передаёт поля по WSDL. Выход: массив Person. Персональные данные могут сохраниться в истории чата и журналах хоста.',
  domain: 'visitor',
  data: Object.freeze(['personal']),
  ...S1_READ,
  ...wire('FindVisitors', [SESSION_ID, field('lastname', STRING, { min: 0 }), field('firstname', STRING, { min: 0 }),
    field('middlename', STRING, { min: 0 })], q('ArrayOfPerson')),
  resultPolicy: 'value',
  paging: 'local',
} satisfies Declaration);
