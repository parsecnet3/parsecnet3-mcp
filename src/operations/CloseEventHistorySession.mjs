// SDK operation CloseEventHistorySession: session S2, risk read, domain events.
// Exports: declaration (frozen declaration data; the registry binds it through operations/bind.mjs).
// Consumes: operations/declare.mjs. Contract: WSDL elements CloseEventHistorySession and CloseEventHistorySessionResponse, types guid; reference docs/en/reference/CloseEventHistorySession.md and docs/ru/reference/CloseEventHistorySession.md.
// Подтверждённое закрытие (корректный пустой ответ) инвалидирует `reportRef`; без подтверждения ссылка сохраняется, исход unknown, повторов нет. Закрытие отчёта «за пользователя» запрещено.

import { REPORT_ID, REPORT_REF, S2_READ, SESSION_ID, record } from './declare.mjs';

export const declaration = Object.freeze({
  name: 'CloseEventHistorySession',
  titleStem: 'Закрыть отчёт по событиям',
  description: 'Закрывает сессию отчёта по событиям. Вход: sessionRef, reportRef (обязательны). Выход: подтверждённое закрытие без данных. После подтверждения reportRef недействителен. Неподтверждённое закрытие ресурс закрытым не объявляет; повторов нет.',
  domain: 'events',
  data: Object.freeze(['event-history']),
  ...S2_READ,
  effect: 'resource_close',
  refs: Object.freeze([...S2_READ.refs, REPORT_REF]),
  request: record('CloseEventHistorySession', [SESSION_ID, REPORT_ID]),
  response: record('CloseEventHistorySessionResponse', []),
  projection: Object.freeze({ result: null, replace: Object.freeze([]) }),
  resultPolicy: 'emptyReceipt',
  paging: 'none',
  lifecycle: Object.freeze({ action: 'close', kind: 'report' }),
});
