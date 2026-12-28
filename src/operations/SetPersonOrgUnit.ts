// SDK operation SetPersonOrgUnit: session S3, risk write, domain person.
// Exports: declaration (frozen declaration data; the registry binds it through operations/bind.ts).
// Consumes: operations/declare.ts. Contract: WSDL elements SetPersonOrgUnit and SetPersonOrgUnitResponse, types BaseResult, guid; reference docs/en/reference/SetPersonOrgUnit.md and docs/ru/reference/SetPersonOrgUnit.md.
// Оба GUID обязательны (нулевой допустим, регистр сохраняется). Подтверждённый Result=0 расходует ссылку (PDF); результат объявлен BaseResult.

import { type Declaration, GUID, PERSON_EDIT_REF, S3_WRITE, consumeEdit, field, q, wire } from './declare.ts';

export const declaration = Object.freeze({
  name: 'SetPersonOrgUnit',
  titleStem: 'Установить подразделение субъекта',
  description: 'Назначает субъекту подразделение в открытом сеансе редактирования. Вход: personEditRef, orgUnitID. Выход: Result, ErrorMessage. После Result=0 служба закрывает сеанс, ссылка расходуется. Меняет связь субъекта с оргструктурой; влияние на права и видимость PDF не описывает. MCP не откатывает вызов.',
  domain: 'person',
  data: Object.freeze(['personal']),
  ...S3_WRITE,
  refs: PERSON_EDIT_REF,
  ...wire('SetPersonOrgUnit', [field('personEditSessionID', GUID), field('orgUnitID', GUID)], q('BaseResult')),
  resultPolicy: 'baseResult',
  paging: 'none',
  lifecycle: consumeEdit('personEdit', 'personEditRef'),
} satisfies Declaration);
