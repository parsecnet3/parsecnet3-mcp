// SDK operation GetPersonExtraFieldValues: session S1, risk read, domain person.
// Exports: declaration (frozen declaration data; the registry binds it through operations/bind.ts).
// Consumes: operations/declare.ts. Contract: WSDL elements GetPersonExtraFieldValues and GetPersonExtraFieldValuesResponse, types BaseObject, ArrayOfExtraFieldValue, ExtraFieldValue, guid; reference docs/en/reference/GetPersonExtraFieldValues.md and docs/ru/reference/GetPersonExtraFieldValues.md.

import { type Declaration, GUID, S1_READ, SESSION_ID, field, q, wire } from './declare.ts';

export const declaration = Object.freeze({
  name: 'GetPersonExtraFieldValues',
  titleStem: 'Значения дополнительных полей субъекта',
  description: 'Читает значения дополнительных полей субъекта. Вход: sessionRef?, personID. Выход: массив ExtraFieldValue с TEMPLATE_ID и необязательным VALUE (xs:anyType). Значения полей могут содержать персональные данные и сохраниться в истории чата и журналах хоста.',
  domain: 'person',
  data: Object.freeze(['field-value']),
  ...S1_READ,
  ...wire('GetPersonExtraFieldValues', [SESSION_ID, field('personID', GUID)], q('ArrayOfExtraFieldValue')),
  resultPolicy: 'value',
  paging: 'local',
} satisfies Declaration);
