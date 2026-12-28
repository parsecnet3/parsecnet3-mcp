// SDK operation GetPersonExtraFieldValue: session S1, risk read, domain person.
// Exports: declaration (frozen declaration data; the registry binds it through operations/bind.ts).
// Consumes: operations/declare.ts. Contract: WSDL elements GetPersonExtraFieldValue and GetPersonExtraFieldValueResponse, types BaseResult, ObjectResult, guid; reference docs/en/reference/GetPersonExtraFieldValue.md and docs/ru/reference/GetPersonExtraFieldValue.md.

import { type Declaration, GUID, S1_READ, SESSION_ID, field, q, wire } from './declare.ts';

export const declaration = Object.freeze({
  name: 'GetPersonExtraFieldValue',
  titleStem: 'Чтение дополнительного поля субъекта',
  description: 'Читает значение одного дополнительного поля у субъекта. Вход: sessionRef?, personID, templateID. Выход: Result, ErrorMessage? и Value? (xs:anyType). Значения полей могут содержать персональные данные и сохраниться в истории чата и журналах хоста.',
  domain: 'person',
  data: Object.freeze(['field-value']),
  ...S1_READ,
  ...wire('GetPersonExtraFieldValue', [SESSION_ID, field('personID', GUID), field('templateID', GUID)], q('ObjectResult')),
  resultPolicy: 'baseResult',
  paging: 'local',
} satisfies Declaration);
