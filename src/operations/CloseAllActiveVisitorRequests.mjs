// SDK operation CloseAllActiveVisitorRequests: session S1, risk security, domain visitor.
// Exports: declaration (frozen declaration data; the registry binds it through operations/bind.mjs).
// Consumes: operations/declare.mjs. Contract: WSDL elements CloseAllActiveVisitorRequests and CloseAllActiveVisitorRequestsResponse, types BaseResult, guid; reference docs/en/reference/CloseAllActiveVisitorRequests.md and docs/ru/reference/CloseAllActiveVisitorRequests.md.
// visitorID — ключ посетителя (субъекта), не заявки. Результат объявлен BaseResult: число закрытых заявок в ответе не передаётся; MCP не читает заявки до и после вызова и не откатывает.

import { GUID, S1_SECURITY, SESSION_ID, field, q, wire } from './declare.mjs';

export const declaration = Object.freeze({
  name: 'CloseAllActiveVisitorRequests',
  titleStem: 'Закрытие всех активных заявок посетителя',
  description: 'Ищет и закрывает все активные заявки посетителя visitorID; идентификаторы отвязываются и возвращаются в пул. Вход: sessionRef?, visitorID. Выход: Result, ErrorMessage. Массовое действие над заявками одного посетителя; число закрытых и частичный результат в ответе не описаны. MCP не откатывает вызов.',
  domain: 'visitor',
  data: Object.freeze(['visitor-request']),
  ...S1_SECURITY,
  ...wire('CloseAllActiveVisitorRequests', [SESSION_ID, field('visitorID', GUID)], q('BaseResult')),
  resultPolicy: 'baseResult',
  paging: 'none',
});
