// SDK operation DeleteOrgUnit: session S1, risk destructive, domain org-unit.
// Exports: declaration (frozen declaration data; the registry binds it through operations/bind.ts).
// Consumes: operations/declare.ts. Contract: WSDL elements DeleteOrgUnit and DeleteOrgUnitResponse, types BaseResult, guid; reference docs/en/reference/DeleteOrgUnit.md and docs/ru/reference/DeleteOrgUnit.md.
// Совпадает с образцом ядра test/helpers/integ-samples.ts (DELETE_ORG_UNIT) по S1, destructive, changesData true, baseResult, paging none. Судьба вложенных подразделений и записей в PDF не описана; MCP каскадов не выполняет и не утверждает.

import { type Declaration, GUID, S1_DESTRUCTIVE, SESSION_ID, field, wire, q } from './declare.ts';

export const declaration = Object.freeze({
  name: 'DeleteOrgUnit',
  titleStem: 'Удалить подразделение',
  description: 'Убирает подразделение, заданное ключом orgUnitID. Вход: sessionRef?, orgUnitID. Выход: Result, ErrorMessage. Удаление данных службы; что происходит с вложенными подразделениями и записями, PDF не описывает, документированного отката нет. MCP не откатывает и не повторяет вызов.',
  domain: 'org-unit',
  data: Object.freeze(['organization']),
  ...S1_DESTRUCTIVE,
  ...wire('DeleteOrgUnit', [SESSION_ID, field('orgUnitID', GUID)], q('BaseResult')),
  resultPolicy: 'baseResult',
  paging: 'none',
} satisfies Declaration);
