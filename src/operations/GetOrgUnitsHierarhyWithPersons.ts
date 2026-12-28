// SDK operation GetOrgUnitsHierarhyWithPersons: session S1, risk read, domain org-unit.
// Exports: declaration (frozen declaration data; the registry binds it through operations/bind.ts).
// Consumes: operations/declare.ts. Contract: WSDL elements GetOrgUnitsHierarhyWithPersons and GetOrgUnitsHierarhyWithPersonsResponse, types BaseObject, ArrayOfBaseObject, guid; reference docs/en/reference/GetOrgUnitsHierarhyWithPersons.md and docs/ru/reference/GetOrgUnitsHierarhyWithPersons.md.

import { type Declaration, S1_READ, SESSION_ID, q, wire } from './declare.ts';

export const declaration = Object.freeze({
  name: 'GetOrgUnitsHierarhyWithPersons',
  titleStem: 'Иерархия подразделений с сотрудниками',
  description: 'Читает дерево подразделений, в которое включены сотрудники. Вход: sessionRef?. Выход: массив BaseObject по WSDL, возможны страницы. Только чтение; фото и биометрические данные, если получены, могут сохраниться в истории чата и журналах хоста.',
  domain: 'org-unit',
  data: Object.freeze(['personal']),
  ...S1_READ,
  ...wire('GetOrgUnitsHierarhyWithPersons', [SESSION_ID], q('ArrayOfBaseObject')),
  resultPolicy: 'value',
  paging: 'local',
} satisfies Declaration);
