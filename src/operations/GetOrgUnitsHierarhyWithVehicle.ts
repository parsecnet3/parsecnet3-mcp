// SDK operation GetOrgUnitsHierarhyWithVehicle: session S1, risk read, domain org-unit.
// Exports: declaration (frozen declaration data; the registry binds it through operations/bind.ts).
// Consumes: operations/declare.ts. Contract: WSDL elements GetOrgUnitsHierarhyWithVehicle and GetOrgUnitsHierarhyWithVehicleResponse, types BaseObject, ArrayOfBaseObject, guid; reference docs/en/reference/GetOrgUnitsHierarhyWithVehicle.md and docs/ru/reference/GetOrgUnitsHierarhyWithVehicle.md.

import { type Declaration, S1_READ, SESSION_ID, q, wire } from './declare.ts';

export const declaration = Object.freeze({
  name: 'GetOrgUnitsHierarhyWithVehicle',
  titleStem: 'Иерархия подразделений с транспортом',
  description: 'Читает иерархию подразделений вместе с транспортом. Вход: sessionRef?. Выход: массив BaseObject по WSDL, возможны страницы. Только чтение; фото и биометрические данные, если получены, могут сохраниться в истории чата и журналах хоста.',
  domain: 'org-unit',
  data: Object.freeze(['vehicle']),
  ...S1_READ,
  ...wire('GetOrgUnitsHierarhyWithVehicle', [SESSION_ID], q('ArrayOfBaseObject')),
  resultPolicy: 'value',
  paging: 'local',
} satisfies Declaration);
