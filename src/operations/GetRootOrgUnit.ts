// SDK operation GetRootOrgUnit: session S1, risk read, domain org-unit.
// Exports: declaration (frozen declaration data; the registry binds it through operations/bind.ts).
// Consumes: operations/declare.ts. Contract: WSDL elements GetRootOrgUnit and GetRootOrgUnitResponse, types BaseObject, BaseOrgUnit, OrgUnit, guid; reference docs/en/reference/GetRootOrgUnit.md and docs/ru/reference/GetRootOrgUnit.md.

import { type Declaration, S1_READ, SESSION_ID, q, wire } from './declare.ts';

export const declaration = Object.freeze({
  name: 'GetRootOrgUnit',
  titleStem: 'Корневое подразделение',
  description: 'Возвращает корневой объект дерева подразделений. Вход: sessionRef?. Выход: запись OrgUnit по WSDL. Только чтение; данные могут сохраниться в истории чата и журналах хоста.',
  domain: 'org-unit',
  data: Object.freeze(['organization']),
  ...S1_READ,
  ...wire('GetRootOrgUnit', [SESSION_ID], q('OrgUnit')),
  resultPolicy: 'value',
  paging: 'none',
} satisfies Declaration);
