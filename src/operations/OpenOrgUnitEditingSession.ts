// SDK operation OpenOrgUnitEditingSession: session S2, risk write, domain org-unit.
// Exports: declaration (frozen declaration data; the registry binds it through operations/bind.ts).
// Consumes: operations/declare.ts. Contract: WSDL elements OpenOrgUnitEditingSession and OpenOrgUnitEditingSessionResponse, types GuidResult, BaseResult, guid; reference docs/en/reference/OpenOrgUnitEditingSession.md and docs/ru/reference/OpenOrgUnitEditingSession.md.
// Ключ сеанса редактирования (`Value`) наружу не выдаётся: ядро заменяет его непрозрачной `orgUnitEditRef` (дочерняя ссылка `sessionRef`); без подтверждённого открытия ссылки нет, неизвестный исход — карантин.

import { type Declaration, GUID, S2_OPEN_EDIT, SESSION_ID, field, q, wire } from './declare.ts';

export const declaration = Object.freeze({
  name: 'OpenOrgUnitEditingSession',
  titleStem: 'Открыть сеанс редактирования подразделения',
  description: 'Открывает на службе сеанс редактирования подразделения; вместо ключа возвращает orgUnitEditRef. Вход: sessionRef (обязателен), orgUnitID. Выход: Result, ErrorMessage, orgUnitEditRef. Ссылку принимает SaveOrgUnit; закрывайте CloseOrgUnitEditingSession.',
  domain: 'org-unit',
  data: Object.freeze(['editing-session']),
  ...S2_OPEN_EDIT,
  ...wire('OpenOrgUnitEditingSession', [SESSION_ID, field('orgUnitID', GUID)], q('GuidResult')),
  projection: Object.freeze({ result: 'OpenOrgUnitEditingSessionResult', replace: Object.freeze([Object.freeze({ from: '/Value', to: '/orgUnitEditRef' })]) }),
  resultPolicy: 'baseResult',
  paging: 'none',
  lifecycle: Object.freeze({ action: 'open', kind: 'orgUnitEdit', receiptPath: '/Value' }),
} satisfies Declaration);
