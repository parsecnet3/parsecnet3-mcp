// SDK operation GetPersonExtraFieldTemplates: session S1, risk read, domain person.
// Exports: declaration (frozen declaration data; the registry binds it through operations/bind.ts).
// Consumes: operations/declare.ts. Contract: WSDL elements GetPersonExtraFieldTemplates and GetPersonExtraFieldTemplatesResponse, types PersonExtraFieldTemplate, XmlTypeCode, ArrayOfPersonExtraFieldTemplate, guid; reference docs/en/reference/GetPersonExtraFieldTemplates.md and docs/ru/reference/GetPersonExtraFieldTemplates.md.

import { type Declaration, S1_READ, SESSION_ID, q, wire } from './declare.ts';

export const declaration = Object.freeze({
  name: 'GetPersonExtraFieldTemplates',
  titleStem: 'Шаблоны дополнительных полей сотрудников',
  description: 'Возвращает шаблоны дополнительных полей сотрудников. Вход: sessionRef?. Выход: массив PersonExtraFieldTemplate по WSDL, возможна постраничная выдача. Только чтение; данные могут сохраниться в истории чата и журналах хоста.',
  domain: 'person',
  data: Object.freeze(['metadata']),
  ...S1_READ,
  ...wire('GetPersonExtraFieldTemplates', [SESSION_ID], q('ArrayOfPersonExtraFieldTemplate')),
  resultPolicy: 'value',
  paging: 'local',
} satisfies Declaration);
