// SDK operation FindInBlackList: session S1, risk read, domain blacklist.
// Exports: declaration (frozen declaration data; the registry binds it through operations/bind.ts).
// Consumes: operations/declare.ts. Contract: WSDL elements FindInBlackList and FindInBlackListResponse, types BaseObject, BasePerson, Person, ArrayOfPerson, guid; reference docs/en/reference/FindInBlackList.md and docs/ru/reference/FindInBlackList.md.

import { type Declaration, S1_READ, SESSION_ID, STRING, field, q, wire } from './declare.ts';

export const declaration = Object.freeze({
  name: 'FindInBlackList',
  titleStem: 'Поиск в чёрном списке',
  description: 'Ищет субъектов в чёрном списке. Вход: sessionRef?, lastname?, firstname?, middlename?. PDF ожидает хотя бы один критерий; MCP передаёт поля по WSDL. Выход: массив Person. Персональные данные могут сохраниться в истории чата и журналах хоста.',
  domain: 'blacklist',
  data: Object.freeze(['personal']),
  ...S1_READ,
  ...wire('FindInBlackList', [SESSION_ID, field('lastname', STRING, { min: 0 }), field('firstname', STRING, { min: 0 }),
    field('middlename', STRING, { min: 0 })], q('ArrayOfPerson')),
  resultPolicy: 'value',
  paging: 'local',
} satisfies Declaration);
