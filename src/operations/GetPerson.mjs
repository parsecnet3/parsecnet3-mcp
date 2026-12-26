// SDK operation GetPerson: session S1, risk read, domain person.
// Exports: declaration (frozen declaration data; the registry binds it through operations/bind.mjs).
// Consumes: operations/declare.mjs. Contract: WSDL elements GetPerson and GetPersonResponse, types BaseObject, BasePerson, Person, PersonWithPhoto, guid; reference docs/en/reference/GetPerson.md and docs/ru/reference/GetPerson.md.

import { GUID, S1_READ, SESSION_ID, field, q, wire } from './declare.mjs';

const UNREQUESTED_PERSON = Object.freeze({
  code: 'unrequested_person',
  message: 'Служба вернула карточку субъекта с ключом, отличным от запрошенного.',
});

export const declaration = Object.freeze({
  name: 'GetPerson',
  titleStem: 'Карточка субъекта по ключу',
  description: 'Читает карточку субъекта. Вход: sessionRef?, personID (GUID). Выход: PersonWithPhoto; крупная карточка может выдаваться страницами. Персональные данные и фото могут сохраниться в истории чата и журналах хоста.',
  domain: 'person',
  data: Object.freeze(['personal']),
  ...S1_READ,
  ...wire('GetPerson', [SESSION_ID, field('personID', GUID)], q('PersonWithPhoto')),
  resultPolicy: 'value',
  paging: 'local',
  warnings(data, { personID }) {
    return data.ID.toLowerCase() === personID.toLowerCase() ? [] : [UNREQUESTED_PERSON];
  },
});
