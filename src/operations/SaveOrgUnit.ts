// SDK operation SaveOrgUnit: session S3, risk write, domain org-unit.
// Exports: declaration (frozen declaration data; the registry binds it through operations/bind.ts).
// Consumes: operations/declare.ts. Contract: WSDL elements SaveOrgUnit and SaveOrgUnitResponse, types BaseObject, BaseOrgUnit, BaseResult, guid; reference docs/en/reference/SaveOrgUnit.md and docs/ru/reference/SaveOrgUnit.md.
// Вместо `orgUnitEditSessionID` — обязательная `orgUnitEditRef`; операторский сеанс не открывается и в запросе не передаётся. `orgUnit` необязателен (0..1, не nillable); `$type: OrgUnit` добавляет PARENT_ID. Подтверждённый Result=0 расходует ссылку (PDF); результат объявлен BaseResult.

import { type Declaration, GUID, ORG_UNIT_EDIT_REF, S3_WRITE, consumeEdit, field, q, wire } from './declare.ts';

export const declaration = Object.freeze({
  name: 'SaveOrgUnit',
  titleStem: 'Сохранить данные подразделения',
  description: 'Изменяет параметры подразделения в открытом сеансе редактирования. Вход: orgUnitEditRef, orgUnit ($type OrgUnit добавляет PARENT_ID, иначе BaseOrgUnit). Выход: Result, ErrorMessage. После Result=0 служба закрывает сеанс редактирования, ссылка расходуется. Меняет оргструктуру (в том числе родителя); MCP не откатывает вызов.',
  domain: 'org-unit',
  data: Object.freeze(['organization']),
  ...S3_WRITE,
  refs: ORG_UNIT_EDIT_REF,
  ...wire('SaveOrgUnit', [field('orgUnitEditSessionID', GUID), field('orgUnit', q('BaseOrgUnit'), { min: 0 })], q('BaseResult')),
  resultPolicy: 'baseResult',
  paging: 'none',
  lifecycle: consumeEdit('orgUnitEdit', 'orgUnitEditRef'),
} satisfies Declaration);
