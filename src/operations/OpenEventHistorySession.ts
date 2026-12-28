// SDK operation OpenEventHistorySession: session S2, risk read, domain events.
// Exports: declaration (frozen declaration data; the registry binds it through operations/bind.ts).
// Consumes: operations/declare.ts. Contract: WSDL elements OpenEventHistorySession and OpenEventHistorySessionResponse, types GuidResult, BaseResult, ArrayOfGuid, ArrayOfUnsignedInt, EventHistoryQueryParams, guid; reference docs/en/reference/OpenEventHistorySession.md and docs/ru/reference/OpenEventHistorySession.md.
// Ключ отчёта службы (`Value`) наружу не выдаётся: ядро заменяет его непрозрачной `reportRef` (родитель — `sessionRef`); неподтверждённое открытие остаётся в карантине, повторов и закрытия «за пользователя» нет.
// `parameters` необязателен (пропуск — нет элемента); у `EventHistoryQueryParams` девять обязательных nillable-полей опустить нельзя (значение либо null), `UseLocalTime` обязателен без nil.

import { type Declaration, S2_OPEN_REPORT, SESSION_ID, field, q, record } from './declare.ts';

export const declaration = Object.freeze({
  name: 'OpenEventHistorySession',
  titleStem: 'Открыть отчёт по событиям',
  description: 'Открывает сессию отчёта по архиву событий; вместо ключа службы возвращает reportRef. Вход: sessionRef (обязателен), parameters — все поля EventHistoryQueryParams (девять обязательных nillable — значением или null). Выход: Result, ErrorMessage, reportRef. Ресурс службы: закройте CloseEventHistorySession.',
  domain: 'events',
  data: Object.freeze(['event-history']),
  ...S2_OPEN_REPORT,
  request: record('OpenEventHistorySession', [SESSION_ID, field('parameters', q('EventHistoryQueryParams'), { min: 0 })]),
  response: record('OpenEventHistorySessionResponse', [field('OpenEventHistorySessionResult', q('GuidResult'), { min: 0 })]),
  projection: Object.freeze({ result: 'OpenEventHistorySessionResult', replace: Object.freeze([Object.freeze({ from: '/Value', to: '/reportRef' })]) }),
  resultPolicy: 'baseResult',
  paging: 'none',
  lifecycle: Object.freeze({ action: 'open', kind: 'report', receiptPath: '/Value' }),
} satisfies Declaration);
