// SDK operation ActivateVisitorRequest: session S1, risk security, domain visitor.
// Exports: declaration (frozen declaration data; the registry binds it through operations/bind.ts).
// Consumes: operations/declare.ts. Contract: WSDL elements ActivateVisitorRequest and ActivateVisitorRequestResponse, types BaseResult, guid; reference docs/en/reference/ActivateVisitorRequest.md and docs/ru/reference/ActivateVisitorRequest.md.
// cardCode необязателен (minOccurs=0): пропуск ≠ "" — разные запросы; формат кода MCP не проверяет. Результат объявлен BaseResult; MCP не откатывает и не читает заявку до и после вызова.

import { type Declaration, GUID, S1_SECURITY, SESSION_ID, STRING, field, q, wire } from './declare.ts';

export const declaration = Object.freeze({
  name: 'ActivateVisitorRequest',
  titleStem: 'Активация заявки бюро пропусков (выдача карты)',
  description: 'Выдаёт посетителю идентификатор cardCode из пула по заявке requestID (по PDF — только «Одобрена»). Вход: sessionRef?, requestID, cardCode?. Выход: Result, ErrorMessage. Меняет в службе состояние заявки (по PDF — «Активная») и идентификатора пула; действие на контроллерах PDF не описывает. MCP не откатывает.',
  domain: 'visitor',
  data: Object.freeze(['visitor-request']),
  ...S1_SECURITY,
  ...wire('ActivateVisitorRequest', [SESSION_ID, field('requestID', GUID), field('cardCode', STRING, { min: 0 })], q('BaseResult')),
  resultPolicy: 'baseResult',
  paging: 'none',
} satisfies Declaration);
