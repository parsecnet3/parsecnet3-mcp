// SDK operation GetVehicleExtraFieldTemplates: session S1, risk read, domain vehicle.
// Exports: declaration (frozen declaration data; the registry binds it through operations/bind.mjs).
// Consumes: operations/declare.mjs. Contract: WSDL elements GetVehicleExtraFieldTemplates and GetVehicleExtraFieldTemplatesResponse, types PersonExtraFieldTemplate, XmlTypeCode, ArrayOfPersonExtraFieldTemplate, guid; reference docs/en/reference/GetVehicleExtraFieldTemplates.md and docs/ru/reference/GetVehicleExtraFieldTemplates.md.

import { S1_READ, SESSION_ID, q, wire } from './declare.mjs';

export const declaration = Object.freeze({
  name: 'GetVehicleExtraFieldTemplates',
  titleStem: 'Шаблоны дополнительных полей транспорта',
  description: 'Возвращает шаблоны дополнительных полей транспортных средств. Вход: sessionRef?. Выход: массив PersonExtraFieldTemplate по WSDL, возможна постраничная выдача. Только чтение; данные могут сохраниться в истории чата и журналах хоста.',
  domain: 'vehicle',
  data: Object.freeze(['metadata']),
  ...S1_READ,
  ...wire('GetVehicleExtraFieldTemplates', [SESSION_ID], q('ArrayOfPersonExtraFieldTemplate')),
  resultPolicy: 'value',
  paging: 'local',
});
