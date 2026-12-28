// SDK operation OpenPersonEditingSession: session S2, risk write, domain person.
// Exports: declaration (frozen declaration data; the registry binds it through operations/bind.ts).
// Consumes: operations/declare.ts. Contract: WSDL elements OpenPersonEditingSession and OpenPersonEditingSessionResponse, types GuidResult, BaseResult, guid; reference docs/en/reference/OpenPersonEditingSession.md and docs/ru/reference/OpenPersonEditingSession.md.
// Ключ сеанса редактирования (`Value`) наружу не выдаётся: ядро заменяет его непрозрачной `personEditRef` (дочерняя ссылка `sessionRef`); без подтверждённого открытия ссылки нет, неизвестный исход — карантин.

import { type Declaration, GUID, S2_OPEN_EDIT, SESSION_ID, field, q, wire } from './declare.ts';

export const declaration = Object.freeze({
  name: 'OpenPersonEditingSession',
  titleStem: 'Открыть сеанс редактирования субъекта',
  description: 'Открывает на службе сеанс редактирования субъекта доступа; вместо ключа возвращает personEditRef. Вход: sessionRef (обязателен), personID. Выход: Result, ErrorMessage, personEditRef. Ссылку принимают операции записи по ключу редактирования; закрывайте ClosePersonEditingSession.',
  domain: 'person',
  data: Object.freeze(['editing-session']),
  ...S2_OPEN_EDIT,
  ...wire('OpenPersonEditingSession', [SESSION_ID, field('personID', GUID)], q('GuidResult')),
  projection: Object.freeze({ result: 'OpenPersonEditingSessionResult', replace: Object.freeze([Object.freeze({ from: '/Value', to: '/personEditRef' })]) }),
  resultPolicy: 'baseResult',
  paging: 'none',
  lifecycle: Object.freeze({ action: 'open', kind: 'personEdit', receiptPath: '/Value' }),
} satisfies Declaration);
