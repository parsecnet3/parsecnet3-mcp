// SDK operation FindPersonByIdentifier: session S1, risk read, domain person.
// Exports: declaration (frozen declaration data; the registry binds it through operations/bind.ts).
// Consumes: operations/declare.ts. Contract: WSDL elements FindPersonByIdentifier and FindPersonByIdentifierResponse, types BaseObject, BasePerson, Person, guid; reference docs/en/reference/FindPersonByIdentifier.md and docs/ru/reference/FindPersonByIdentifier.md.

import { type Declaration, S1_READ, SESSION_ID, STRING, field, q, wire } from './declare.ts';

export const declaration = Object.freeze({
  name: 'FindPersonByIdentifier',
  titleStem: 'Поиск субъекта по коду карты',
  description: 'Ищет субъекта по коду карты. Вход: sessionRef?, cardCode? (строка WSDL; PDF описывает HEX в верхнем регистре). Выход: Person, в том числе наследник PersonWithPhoto. Код карты, персональные данные и фото могут сохраниться в истории чата и журналах хоста.',
  domain: 'person',
  data: Object.freeze(['personal']),
  ...S1_READ,
  ...wire('FindPersonByIdentifier', [SESSION_ID, field('cardCode', STRING, { min: 0 })], q('Person')),
  resultPolicy: 'value',
  paging: 'local',
} satisfies Declaration);
