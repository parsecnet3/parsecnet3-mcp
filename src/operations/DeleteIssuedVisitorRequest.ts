// SDK operation DeleteIssuedVisitorRequest: session S1, risk destructive, domain visitor.
// Exports: declaration (frozen declaration data; the registry binds it through operations/bind.ts).
// Consumes: operations/declare.ts. Contract: WSDL elements DeleteIssuedVisitorRequest and DeleteIssuedVisitorRequestResponse, types BaseResult, guid; reference docs/en/reference/DeleteIssuedVisitorRequest.md and docs/ru/reference/DeleteIssuedVisitorRequest.md.

import { type Declaration, GUID, S1_DESTRUCTIVE, SESSION_ID, field, q, wire } from './declare.ts';

export const declaration = Object.freeze({
  name: 'DeleteIssuedVisitorRequest',
  titleStem: 'Удаление заявки в ожидании согласования',
  description: 'Удаляет одну заявку в ожидании согласования; статус проверяет служба. Вход: sessionRef?, requestID. Выход: Result, ErrorMessage. Это не согласование, отзыв пропуска или команда оборудованию. MCP не читает заявку, не повторяет и не откатывает вызов.',
  domain: 'visitor',
  data: Object.freeze(['visitor-request']),
  ...S1_DESTRUCTIVE,
  ...wire('DeleteIssuedVisitorRequest', [SESSION_ID, field('requestID', GUID)], q('BaseResult')),
  resultPolicy: 'baseResult',
  paging: 'none',
} satisfies Declaration);
