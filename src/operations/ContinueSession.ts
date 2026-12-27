// SDK operation ContinueSession: session S2, risk session, domain session.
// Exports: declaration (frozen declaration data; the registry binds it through operations/bind.ts).
// Consumes: operations/declare.ts. Contract: WSDL elements ContinueSession and ContinueSessionResponse, types guid; reference docs/en/reference/ContinueSession.md and docs/ru/reference/ContinueSession.md.
// Результат — обязательный код: 0 — успех, -1 — отказ (PDF), иной xs:int возвращается как есть с исходом unknown (не ошибка кода). Подтверждённый 0 продлевает локальный срок ссылки (ядро).

import { type Declaration, INT, SESSION_ID, S2_SESSION, field, record } from './declare.ts';

export const declaration = Object.freeze({
  name: 'ContinueSession',
  titleStem: 'Продление операторского сеанса',
  description: 'Продлевает операторский сеанс по sessionRef (ключ подставляет MCP). Код как в PDF: 0 — успех, -1 — отказ; иной код возвращается как есть с outcome unknown. Подтверждённый 0 продлевает и локальный срок ссылки; он не равен сроку сеанса на службе (PDF: 5 минут). Откатов и скрытых повторов нет.',
  domain: 'session',
  data: Object.freeze(['session']),
  ...S2_SESSION,
  effect: 'session_touch',
  request: record('ContinueSession', [SESSION_ID]),
  response: record('ContinueSessionResponse', [field('ContinueSessionResult', INT)]),
  projection: Object.freeze({ result: 'ContinueSessionResult', replace: Object.freeze([]) }),
  resultPolicy: 'continueCode',
  paging: 'none',
  lifecycle: Object.freeze({ action: 'touch', kind: 'session' }),
} satisfies Declaration);
