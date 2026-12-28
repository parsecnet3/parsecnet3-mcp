// SDK operation GetPersonExtraFieldValueString: session S1, risk read, domain person.
// Exports: declaration (frozen declaration data; the registry binds it through operations/bind.ts).
// Consumes: operations/declare.ts. Contract: WSDL elements GetPersonExtraFieldValueString and GetPersonExtraFieldValueStringResponse, types BaseResult, StringResult, guid; reference docs/en/reference/GetPersonExtraFieldValueString.md and docs/ru/reference/GetPersonExtraFieldValueString.md.

import { type Declaration, GUID, S1_READ, SESSION_ID, field, q, wire } from './declare.ts';

export const declaration = Object.freeze({
  name: 'GetPersonExtraFieldValueString',
  titleStem: 'Строковое представление дополнительного поля субъекта',
  description: 'Читает значение дополнительного поля у субъекта в виде отформатированной строки. Вход: sessionRef?, personID, templateID. Выход: Result, ErrorMessage? и строка Value?. Только чтение; персональные данные могут сохраниться в истории чата и журналах хоста.',
  domain: 'person',
  data: Object.freeze(['field-value']),
  ...S1_READ,
  ...wire('GetPersonExtraFieldValueString', [SESSION_ID, field('personID', GUID), field('templateID', GUID)], q('StringResult')),
  resultPolicy: 'baseResult',
  paging: 'none',
} satisfies Declaration);
