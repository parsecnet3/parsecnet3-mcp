// SDK operation GetMultiplePersons: session S1, risk read, domain person.
// Exports: declaration (frozen declaration data; the registry binds it through operations/bind.mjs).
// Consumes: operations/declare.mjs. Contract: WSDL elements GetMultiplePersons and GetMultiplePersonsResponse, types BaseObject, BasePerson, Person, ArrayOfGuid, ArrayOfPersonWithPhoto, PersonWithPhoto, guid; reference docs/en/reference/GetMultiplePersons.md and docs/ru/reference/GetMultiplePersons.md.

import { S1_READ, SESSION_ID, field, q, wire } from './declare.mjs';

const UNREQUESTED_PERSON = Object.freeze({
  code: 'unrequested_person',
  message: 'Служба вернула карточку субъекта, которого нет в переданном списке ключей.',
});

export const declaration = Object.freeze({
  name: 'GetMultiplePersons',
  titleStem: 'Карточки субъектов по ключам',
  description: 'Читает карточки субъектов. Вход: sessionRef?, personIDs? (массив GUID). Выход: массив PersonWithPhoto; порядок и позиции nil сохраняются. Персональные данные и фото могут сохраниться в истории чата и журналах хоста.',
  domain: 'person',
  data: Object.freeze(['personal']),
  ...S1_READ,
  ...wire('GetMultiplePersons', [SESSION_ID, field('personIDs', q('ArrayOfGuid'), { min: 0 })], q('ArrayOfPersonWithPhoto')),
  resultPolicy: 'value',
  paging: 'local',
  warnings(data, { personIDs }) {
    if (personIDs === undefined) return [];
    const requested = new Set(personIDs.map((id) => id.toLowerCase()));
    return data.some((person) => person !== null && !requested.has(person.ID.toLowerCase())) ? [UNREQUESTED_PERSON] : [];
  },
});
