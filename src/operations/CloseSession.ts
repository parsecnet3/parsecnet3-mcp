// SDK operation CloseSession: session S2, risk session, domain session.
// Exports: declaration (frozen declaration data; the registry binds it through operations/bind.ts).
// Consumes: operations/declare.ts. Contract: WSDL elements CloseSession and CloseSessionResponse, types guid; reference docs/en/reference/CloseSession.md and docs/ru/reference/CloseSession.md.
// Подтверждённое закрытие (корректный пустой ответ) инвалидирует ссылку сеанса и дочерние ссылки (ядро) и добавляет предупреждение child_resources_may_remain; без подтверждения ссылка сохраняется, исход unknown.

import { type Declaration, SESSION_ID, S2_SESSION, record } from './declare.ts';

export const declaration = Object.freeze({
  name: 'CloseSession',
  titleStem: 'Закрытие операторского сеанса',
  description: 'Закрывает операторский сеанс по sessionRef. Подтверждённое закрытие инвалидирует ссылку и дочерние ссылки (отчёты, редакторы); их ресурсы на службе MCP не закрывает и предупреждает об этом. По PDF закрытие удаляет подписки событий этого сеанса. Без подтверждения ссылка сохраняется, исход unknown. Отката нет.',
  domain: 'session',
  data: Object.freeze(['session']),
  ...S2_SESSION,
  effect: 'resource_close',
  request: record('CloseSession', [SESSION_ID]),
  response: record('CloseSessionResponse', []),
  projection: Object.freeze({ result: null, replace: Object.freeze([]) }),
  resultPolicy: 'emptyReceipt',
  paging: 'none',
  lifecycle: Object.freeze({ action: 'close', kind: 'session' }),
} satisfies Declaration);
