// SDK operation GetVisitorExtraFieldTemplates: session S1, risk read, domain visitor.
// Exports: declaration (frozen declaration data; the registry binds it through operations/bind.mjs).
// Consumes: operations/declare.mjs. Contract: WSDL elements GetVisitorExtraFieldTemplates and GetVisitorExtraFieldTemplatesResponse, types PersonExtraFieldTemplate, XmlTypeCode, ArrayOfPersonExtraFieldTemplate, guid; reference docs/en/reference/GetVisitorExtraFieldTemplates.md and docs/ru/reference/GetVisitorExtraFieldTemplates.md.

import { S1_READ, SESSION_ID, q, wire } from './declare.mjs';

export const declaration = Object.freeze({
  name: 'GetVisitorExtraFieldTemplates',
  titleStem: 'Шаблоны дополнительных полей посетителей',
  description: 'Возвращает шаблоны дополнительных полей посетителей. Вход: sessionRef?. Выход: массив PersonExtraFieldTemplate по WSDL, возможна постраничная выдача. Только чтение; данные могут сохраниться в истории чата и журналах хоста.',
  domain: 'visitor',
  data: Object.freeze(['metadata']),
  ...S1_READ,
  ...wire('GetVisitorExtraFieldTemplates', [SESSION_ID], q('ArrayOfPersonExtraFieldTemplate')),
  resultPolicy: 'value',
  paging: 'local',
});
