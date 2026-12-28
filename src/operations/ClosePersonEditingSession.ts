// SDK operation ClosePersonEditingSession: session S3, risk write, domain person.
// Exports: declaration (frozen declaration data; the registry binds it through operations/bind.ts).
// Consumes: operations/declare.ts. Contract: WSDL elements ClosePersonEditingSession and ClosePersonEditingSessionResponse, types guid; reference docs/en/reference/ClosePersonEditingSession.md and docs/ru/reference/ClosePersonEditingSession.md.
// Вместо `personEditSessionID` — обязательная `personEditRef`; операторский сеанс не открывается и в запросе не передаётся. Только полная квитанция (корректный пустой ответ) снимает ссылку; закрытия «за пользователя» нет.

import { type Declaration, GUID, PERSON_EDIT_REF, S3_CLOSE, field, record } from './declare.ts';

export const declaration = Object.freeze({
  name: 'ClosePersonEditingSession',
  titleStem: 'Закрыть сеанс редактирования субъекта',
  description: 'Закрывает сеанс редактирования субъекта доступа; судьба несохранённых изменений в PDF не описана. Вход: personEditRef (обязателен). Выход: подтверждённое закрытие без данных. Операторский сеанс не открывается и не отправляется. После подтверждения ссылка недействительна; повторов нет.',
  domain: 'person',
  data: Object.freeze(['editing-session']),
  ...S3_CLOSE,
  refs: PERSON_EDIT_REF,
  request: record('ClosePersonEditingSession', [field('personEditSessionID', GUID)]),
  response: record('ClosePersonEditingSessionResponse', []),
  projection: Object.freeze({ result: null, replace: Object.freeze([]) }),
  resultPolicy: 'emptyReceipt',
  paging: 'none',
  lifecycle: Object.freeze({ action: 'close', kind: 'personEdit' }),
} satisfies Declaration);
