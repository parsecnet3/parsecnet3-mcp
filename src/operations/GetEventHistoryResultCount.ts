// SDK operation GetEventHistoryResultCount: session S2, risk read, domain events.
// Exports: declaration (frozen declaration data; the registry binds it through operations/bind.ts).
// Consumes: operations/declare.ts. Contract: WSDL elements GetEventHistoryResultCount and GetEventHistoryResultCountResponse, types guid; reference docs/en/reference/GetEventHistoryResultCount.md and docs/ru/reference/GetEventHistoryResultCount.md.
// Ссылка отчёта `reportRef` — дочерняя к `sessionRef`; пропуск результата — ошибка разбора (xml_invalid), xsi:nil — bad_receipt (результат обязателен), отказ службы приходит только SOAP Fault.

import { type Declaration, INT, REPORT_ID, REPORT_REF, S2_READ, SESSION_ID, field, record } from './declare.ts';

export const declaration = Object.freeze({
  name: 'GetEventHistoryResultCount',
  titleStem: 'Число событий отчёта',
  description: 'Отдаёт число событий открытого отчёта. Вход: sessionRef (обязателен), reportRef (обязателен). Выход: целое число. Только чтение; требует отчёта, открытого этим процессом. Число не доказывает полноту выборки при ограничении MaxResultSize или 5000 по умолчанию.',
  domain: 'events',
  data: Object.freeze(['event-history']),
  ...S2_READ,
  refs: Object.freeze([...S2_READ.refs, REPORT_REF]),
  request: record('GetEventHistoryResultCount', [SESSION_ID, REPORT_ID]),
  response: record('GetEventHistoryResultCountResponse', [field('GetEventHistoryResultCountResult', INT)]),
  projection: Object.freeze({ result: 'GetEventHistoryResultCountResult', replace: Object.freeze([]) }),
  resultPolicy: 'value',
  paging: 'none',
} satisfies Declaration);
