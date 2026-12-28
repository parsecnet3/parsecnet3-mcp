// SDK operation SaveVisitorRequest: session S1, risk write, domain visitor.
// Exports: declaration (frozen declaration data; the registry binds it through operations/bind.ts).
// Consumes: operations/declare.ts. Contract: WSDL elements SaveVisitorRequest and SaveVisitorRequestResponse, types BaseResult, VisitorRequest, guid; reference docs/en/reference/SaveVisitorRequest.md and docs/ru/reference/SaveVisitorRequest.md.
// request необязателен (minOccurs=0): пропуск — запрос без элемента; поля записи и xsi:type (VisitorRequestWithAudit) — по WSDL, даты dateTime без пересчёта. Результат объявлен BaseResult; MCP не откатывает вызов.

import { type Declaration, S1_WRITE, SESSION_ID, field, q, wire } from './declare.ts';

export const declaration = Object.freeze({
  name: 'SaveVisitorRequest',
  titleStem: 'Изменение заявки бюро пропусков',
  description: 'Передаёт запись VisitorRequest для изменения существующей заявки; какие поля применяет служба, PDF не определяет. Вход: sessionRef?, request. Выход: Result, ErrorMessage. Запись меняет данные службы. MCP не откатывает вызов.',
  domain: 'visitor',
  data: Object.freeze(['visitor-request']),
  ...S1_WRITE,
  ...wire('SaveVisitorRequest', [SESSION_ID, field('request', q('VisitorRequest'), { min: 0 })], q('BaseResult')),
  resultPolicy: 'baseResult',
  paging: 'none',
} satisfies Declaration);
