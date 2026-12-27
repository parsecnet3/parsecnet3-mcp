// SDK operation CreateOrgUnit: session S1, risk write, domain org-unit.
// Exports: declaration (frozen declaration data; the registry binds it through operations/bind.ts).
// Consumes: operations/declare.ts. Contract: WSDL elements CreateOrgUnit and CreateOrgUnitResponse, types BaseObject, BaseOrgUnit, OrgUnit, GuidResult, BaseResult, guid; reference docs/en/reference/CreateOrgUnit.md and docs/ru/reference/CreateOrgUnit.md.

import { type Declaration, S1_WRITE, SESSION_ID, field, q, wire } from './declare.ts';

export const declaration = Object.freeze({
  name: 'CreateOrgUnit',
  titleStem: 'Создание карточки подразделения',
  description: 'Создаёт карточку подразделения. Вход: sessionRef?, orgUnit? (OrgUnit). Выход: Result, ErrorMessage?, Value (GUID карточки по квитанции службы). Изменяет данные; MCP не проверяет состояние после вызова и не выполняет откат.',
  domain: 'org-unit',
  data: Object.freeze(['organization']),
  ...S1_WRITE,
  ...wire('CreateOrgUnit', [SESSION_ID, field('orgUnit', q('OrgUnit'), { min: 0 })], q('GuidResult')),
  resultPolicy: 'baseResult',
  paging: 'none',
} satisfies Declaration);
