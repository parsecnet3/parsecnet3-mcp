// SDK operation CloseOrgUnitEditingSession: session S3, risk write, domain org-unit.
// Exports: declaration (frozen declaration data; the registry binds it through operations/bind.ts).
// Consumes: operations/declare.ts. Contract: WSDL elements CloseOrgUnitEditingSession and CloseOrgUnitEditingSessionResponse, types guid; reference docs/en/reference/CloseOrgUnitEditingSession.md and docs/ru/reference/CloseOrgUnitEditingSession.md.
// Вместо `orgUnitEditSessionID` — обязательная `orgUnitEditRef`; операторский сеанс не открывается и в запросе не передаётся. Только полная квитанция (корректный пустой ответ) снимает ссылку; закрытия «за пользователя» нет.

import { type Declaration, GUID, ORG_UNIT_EDIT_REF, S3_CLOSE, field, record } from './declare.ts';

export const declaration = Object.freeze({
  name: 'CloseOrgUnitEditingSession',
  titleStem: 'Закрыть сеанс редактирования подразделения',
  description: 'Закрывает сеанс редактирования подразделения; судьба несохранённых изменений в PDF не описана. Вход: orgUnitEditRef (обязателен). Выход: подтверждённое закрытие без данных. Операторский сеанс не отправляется. После подтверждения ссылка недействительна; повторов нет.',
  domain: 'org-unit',
  data: Object.freeze(['editing-session']),
  ...S3_CLOSE,
  refs: ORG_UNIT_EDIT_REF,
  request: record('CloseOrgUnitEditingSession', [field('orgUnitEditSessionID', GUID)]),
  response: record('CloseOrgUnitEditingSessionResponse', []),
  projection: Object.freeze({ result: null, replace: Object.freeze([]) }),
  resultPolicy: 'emptyReceipt',
  paging: 'none',
  lifecycle: Object.freeze({ action: 'close', kind: 'orgUnitEdit' }),
} satisfies Declaration);
