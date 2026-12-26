// SDK operation EventsUnsubscribe: session S2, risk destructive, domain events.
// Exports: declaration (frozen declaration data; the registry binds it through operations/bind.mjs).
// Consumes: operations/declare.mjs. Contract: WSDL elements EventsUnsubscribe and EventsUnsubscribeResponse, types BaseResult, guid; reference docs/en/reference/EventsUnsubscribe.md and docs/ru/reference/EventsUnsubscribe.md.
// Удаление выполняет служба; MCP не перечисляет подписки и не делает снимок перед вызовом.

import { GUID, SESSION_ID, S2_DESTRUCTIVE, field, q, wire } from './declare.mjs';

export const declaration = Object.freeze({
  name: 'EventsUnsubscribe',
  titleStem: 'Отменить подписку по идентификатору',
  description: 'Удаляет подписку с указанным GUID. Вход: обязательные sessionRef и subscriptionID. Выход: Result, ErrorMessage и поля фактического типа ответа. Доставка по удалённой подписке прекращается. Отката нет, MCP не читает состояние до вызова. Ответ может остаться в истории чата и журналах хоста.',
  domain: 'events',
  data: Object.freeze(['event-subscription']),
  ...S2_DESTRUCTIVE,
  ...wire('EventsUnsubscribe', [SESSION_ID, field('subscriptionID', GUID)], q('BaseResult')),
  resultPolicy: 'baseResult',
  paging: 'none',
});
