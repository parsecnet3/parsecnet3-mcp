// SDK operation GetOrgUnit: session S1, risk read, domain org-unit.
// Exports: declaration (frozen declaration data; the registry binds it through operations/bind.mjs).
// Consumes: operations/declare.mjs. Contract: WSDL elements GetOrgUnit and GetOrgUnitResponse, types BaseObject, BaseOrgUnit, OrgUnit, guid; reference docs/en/reference/GetOrgUnit.md and docs/ru/reference/GetOrgUnit.md.
// При расхождении ID сохраняем данные службы и добавляем предупреждение.

import { GUID, S1_READ, SESSION_ID, field, q, wire } from './declare.mjs';

export const declaration = Object.freeze({
  name: 'GetOrgUnit',
  titleStem: 'Подразделение по GUID',
  description: 'Возвращает подразделение по GUID. Вход: orgUnitID, sessionRef?. Выход: запись OrgUnit по WSDL. Только чтение; данные могут сохраниться в истории чата и журналах хоста.',
  domain: 'org-unit',
  data: Object.freeze(['organization']),
  ...S1_READ,
  ...wire('GetOrgUnit', [SESSION_ID, field('orgUnitID', GUID)], q('OrgUnit')),
  resultPolicy: 'value',
  paging: 'none',
  warnings(data, args) {
    if (data.ID.toLowerCase() === args.orgUnitID.toLowerCase()) return [];
    return [{ code: 'response_id_mismatch', message: 'Идентификатор в ответе службы отличается от запрошенного.' }];
  },
});
