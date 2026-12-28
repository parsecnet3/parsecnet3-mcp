// SDK operation CloseVisitorRequest: session S1, risk security, domain visitor.
// Exports: declaration (frozen declaration data; the registry binds it through operations/bind.ts).
// Consumes: operations/declare.ts. Contract: WSDL elements CloseVisitorRequest and CloseVisitorRequestResponse, types BaseResult, guid; reference docs/en/reference/CloseVisitorRequest.md and docs/ru/reference/CloseVisitorRequest.md.
// Результат объявлен BaseResult; Result≠0 — отказ службы; без квитанции исход неизвестен. MCP не откатывает вызов и не читает заявку до и после него.

import { type Declaration, GUID, S1_SECURITY, SESSION_ID, field, q, wire } from './declare.ts';

export const declaration = Object.freeze({
  name: 'CloseVisitorRequest',
  titleStem: 'Закрытие заявки бюро пропусков',
  description: 'Закрывает заявку requestID (по PDF — только активную, «Пропуск выдан»); при закрытии идентификатор перестаёт принадлежать посетителю и снова попадает в пул. Вход: sessionRef?, requestID. Выход: Result, ErrorMessage. Меняет в службе состояние заявки и идентификатора; влияние на контроллеры PDF не описывает. MCP не откатывает.',
  domain: 'visitor',
  data: Object.freeze(['visitor-request']),
  ...S1_SECURITY,
  ...wire('CloseVisitorRequest', [SESSION_ID, field('requestID', GUID)], q('BaseResult')),
  resultPolicy: 'baseResult',
  paging: 'none',
} satisfies Declaration);
