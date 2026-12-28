// SDK operation GetMultiplePersons: session S1, risk read, domain person.
// Exports: declaration (frozen declaration data; the registry binds it through operations/bind.ts).
// Consumes: operations/declare.ts. Contract: WSDL elements GetMultiplePersons and GetMultiplePersonsResponse, types BaseObject, BasePerson, Person, ArrayOfGuid, ArrayOfPersonWithPhoto, PersonWithPhoto, guid; reference docs/en/reference/GetMultiplePersons.md and docs/ru/reference/GetMultiplePersons.md.

import { type Declaration, S1_READ, SESSION_ID, field, q, wire } from './declare.ts';

// Предупреждения вычисляются до проверки схемы выхода, форма ответа не гарантирована. Не список — по-прежнему TypeError (`.map` и `.some` не функции).
// Поле читается как `record[key]`: у null это TypeError, у значения, которое не запись, поля нет; нестроковое значение там, где вызывался `.toLowerCase()`, — TypeError.
type Fields = { readonly [key: string]: unknown };
const isFields = (value: unknown): value is Fields => typeof value === 'object' && value !== null && !Array.isArray(value);
const isList = (value: unknown): value is readonly unknown[] => Array.isArray(value);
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
    if (!isList(personIDs)) throw new TypeError('personIDs are not a list');
    const requested = new Set(personIDs.map((id) => lower(id)));
    if (!isList(data)) throw new TypeError('The data are not a list');
    return data.some((person) => person !== null && !requested.has(lower(read(person, 'ID')))) ? [UNREQUESTED_PERSON] : [];
  },
} satisfies Declaration);
