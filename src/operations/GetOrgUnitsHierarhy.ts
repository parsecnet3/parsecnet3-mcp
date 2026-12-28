// SDK operation GetOrgUnitsHierarhy: session S1, risk read, domain org-unit.
// Exports: declaration (frozen declaration data; the registry binds it through operations/bind.ts).
// Consumes: operations/declare.ts. Contract: WSDL elements GetOrgUnitsHierarhy and GetOrgUnitsHierarhyResponse, types BaseObject, BaseOrgUnit, OrgUnit, ArrayOfOrgUnit, guid; reference docs/en/reference/GetOrgUnitsHierarhy.md and docs/ru/reference/GetOrgUnitsHierarhy.md.

import { type Declaration, S1_READ, SESSION_ID, q, wire } from './declare.ts';

export const declaration = Object.freeze({
  name: 'GetOrgUnitsHierarhy',
  titleStem: 'Иерархия подразделений',
  description: 'Возвращает иерархию подразделений. Вход: sessionRef?. Выход: массив OrgUnit по WSDL, возможна постраничная выдача. Только чтение; данные могут сохраниться в истории чата и журналах хоста.',
  domain: 'org-unit',
  data: Object.freeze(['organization']),
  ...S1_READ,
  ...wire('GetOrgUnitsHierarhy', [SESSION_ID], q('ArrayOfOrgUnit')),
  resultPolicy: 'value',
  paging: 'local',
} satisfies Declaration);
