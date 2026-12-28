// SDK operation GetOrgUnitSubItemsHierarhyWithVehicle: session S1, risk read, domain org-unit.
// Exports: declaration (frozen declaration data; the registry binds it through operations/bind.ts).
// Consumes: operations/declare.ts. Contract: WSDL elements GetOrgUnitSubItemsHierarhyWithVehicle and GetOrgUnitSubItemsHierarhyWithVehicleResponse, types BaseObject, ArrayOfBaseObject, guid; reference docs/en/reference/GetOrgUnitSubItemsHierarhyWithVehicle.md and docs/ru/reference/GetOrgUnitSubItemsHierarhyWithVehicle.md.

import { type Declaration, GUID, S1_READ, SESSION_ID, field, q, wire } from './declare.ts';

export const declaration = Object.freeze({
  name: 'GetOrgUnitSubItemsHierarhyWithVehicle',
  titleStem: 'Иерархия от подразделения с транспортом',
  description: 'Читает иерархию от указанного подразделения вместе с транспортом. Вход: orgUnitID, sessionRef?. Выход: массив BaseObject по WSDL, возможны страницы. Только чтение; фото и биометрические данные, если получены, могут сохраниться в истории чата и журналах хоста.',
  domain: 'org-unit',
  data: Object.freeze(['vehicle']),
  ...S1_READ,
  ...wire('GetOrgUnitSubItemsHierarhyWithVehicle', [SESSION_ID, field('orgUnitID', GUID)], q('ArrayOfBaseObject')),
  resultPolicy: 'value',
  paging: 'local',
} satisfies Declaration);
