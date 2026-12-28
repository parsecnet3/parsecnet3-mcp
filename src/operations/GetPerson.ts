// SDK operation GetPerson: session S1, risk read, domain person.
// Exports: declaration (frozen declaration data; the registry binds it through operations/bind.ts).
// Consumes: operations/declare.ts. Contract: WSDL elements GetPerson and GetPersonResponse, types BaseObject, BasePerson, Person, PersonWithPhoto, guid; reference docs/en/reference/GetPerson.md and docs/ru/reference/GetPerson.md.

import { type Declaration, GUID, S1_READ, SESSION_ID, field, q, wire } from './declare.ts';

// Предупреждения вычисляются до проверки схемы выхода, форма ответа не гарантирована. Поле читается как `record[key]`: у null это TypeError, у значения, которое не запись, поля нет;
// нестроковое значение там, где вызывался `.toLowerCase()`, по-прежнему TypeError.
type Fields = { readonly [key: string]: unknown };
const isFields = (value: unknown): value is Fields => typeof value === 'object' && value !== null && !Array.isArray(value);
const read = (record: unknown, key: string): unknown => {
  if (record === null || record === undefined) throw new TypeError(`Cannot read ${key} of ${String(record)}`);
  return isFields(record) ? record[key] : undefined;
};
const lower = (value: unknown): string => {
  if (typeof value !== 'string') throw new TypeError('Expected a string');
  return value.toLowerCase();
};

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
    return lower(read(data, 'ID')) === lower(personID) ? [] : [UNREQUESTED_PERSON];
  },
} satisfies Declaration);
