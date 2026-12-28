// SDK operation GetOrgUnitsHierarhyWithVisitors: session S1, risk read, domain org-unit.
// Exports: declaration (frozen declaration data; the registry binds it through operations/bind.ts).
// Consumes: operations/declare.ts. Contract: WSDL elements GetOrgUnitsHierarhyWithVisitors and GetOrgUnitsHierarhyWithVisitorsResponse, types BaseObject, ArrayOfBaseObject, guid; reference docs/en/reference/GetOrgUnitsHierarhyWithVisitors.md and docs/ru/reference/GetOrgUnitsHierarhyWithVisitors.md.

import { type Declaration, S1_READ, SESSION_ID, q, wire } from './declare.ts';

export const declaration = Object.freeze({
  name: 'GetOrgUnitsHierarhyWithVisitors',
  titleStem: 'Иерархия подразделений с посетителями',
  description: 'Читает дерево подразделений, в которое включены посетители. Вход: sessionRef?. Выход: массив BaseObject по WSDL, возможны страницы. Только чтение; фото и биометрические данные, если получены, могут сохраниться в истории чата и журналах хоста.',
  domain: 'org-unit',
  data: Object.freeze(['personal']),
  ...S1_READ,
  ...wire('GetOrgUnitsHierarhyWithVisitors', [SESSION_ID], q('ArrayOfBaseObject')),
  resultPolicy: 'value',
  paging: 'local',
} satisfies Declaration);
