// SDK operation GetOrgUnitSubItemsHierarhyWithPersons: session S1, risk read, domain org-unit.
// Exports: declaration (frozen declaration data; the registry binds it through operations/bind.ts).
// Consumes: operations/declare.ts. Contract: WSDL elements GetOrgUnitSubItemsHierarhyWithPersons and GetOrgUnitSubItemsHierarhyWithPersonsResponse, types BaseObject, ArrayOfBaseObject, guid; reference docs/en/reference/GetOrgUnitSubItemsHierarhyWithPersons.md and docs/ru/reference/GetOrgUnitSubItemsHierarhyWithPersons.md.

import { type Declaration, GUID, S1_READ, SESSION_ID, field, q, wire } from './declare.ts';

export const declaration = Object.freeze({
  name: 'GetOrgUnitSubItemsHierarhyWithPersons',
  titleStem: 'Иерархия от подразделения с сотрудниками',
  description: 'Читает иерархию от указанного подразделения вместе с сотрудниками. Вход: orgUnitID, sessionRef?. Выход: массив BaseObject по WSDL, возможны страницы. Только чтение; фото и биометрические данные, если получены, могут сохраниться в истории чата и журналах хоста.',
  domain: 'org-unit',
  data: Object.freeze(['personal']),
  ...S1_READ,
  ...wire('GetOrgUnitSubItemsHierarhyWithPersons', [SESSION_ID, field('orgUnitID', GUID)], q('ArrayOfBaseObject')),
  resultPolicy: 'value',
  paging: 'local',
} satisfies Declaration);
