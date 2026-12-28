// SDK operation PersonSearch: session S1, risk read, domain person.
// Exports: declaration (frozen declaration data; the registry binds it through operations/bind.ts).
// Consumes: operations/declare.ts. Contract: WSDL elements PersonSearch and PersonSearchResponse, types BaseObject, BasePerson, Person, ArrayOfPerson, guid; reference docs/en/reference/PersonSearch.md and docs/ru/reference/PersonSearch.md.

import { type Declaration, ANY_TYPE, GUID, INT, S1_READ, SESSION_ID, field, q, wire } from './declare.ts';

export const declaration = Object.freeze({
  name: 'PersonSearch',
  titleStem: 'Поиск субъектов по полю',
  description: 'Ищет субъектов по полю. Вход: sessionRef?, fieldID, relation (xs:int), value? и value1? (xs:anyType). Выход: массив Person. Условия поиска и персональные данные могут сохраниться в истории чата и журналах хоста.',
  domain: 'person',
  data: Object.freeze(['personal']),
  ...S1_READ,
  ...wire('PersonSearch', [SESSION_ID, field('fieldID', GUID), field('relation', INT), field('value', ANY_TYPE, { min: 0 }),
    field('value1', ANY_TYPE, { min: 0 })], q('ArrayOfPerson')),
  resultPolicy: 'value',
  paging: 'local',
} satisfies Declaration);
