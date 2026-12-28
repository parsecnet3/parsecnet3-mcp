// SDK operation EventsSubscribe: session S2, risk security, domain events.
// Exports: declaration (frozen declaration data; the registry binds it through operations/bind.ts).
// Consumes: operations/declare.ts. Contract: WSDL elements EventsSubscribe and EventsSubscribeResponse, types GuidResult, BaseResult, EventFilter, ArrayOfUnsignedInt, guid; reference docs/en/reference/EventsSubscribe.md and docs/ru/reference/EventsSubscribe.md.
// Value — обычный GUID подписки, без ссылки MCP; `urlDestination` передаётся службе как аргумент SDK.

import { type Declaration, INT, SESSION_ID, S2_SECURITY, STRING, field, q, wire } from './declare.ts';

export const declaration = Object.freeze({
  name: 'EventsSubscribe',
  titleStem: 'Подписаться на события',
  description: 'Подписка. Вход: sessionRef, eventFormat, httpMethod, eventFilter?, urlDestination?. Выход: Result, ErrorMessage, Value (GUID). Без списка MCP не ограничивает адрес; со списком сверяет буквальный префикс, не удостоверяя получателя. Служба отправляет данные о людях; MCP по адресу не обращается. CloseSession удаляет подписки сеанса, автоистечение — нет. Ответ может остаться в чате и журналах хоста.',
  domain: 'events',
  data: Object.freeze(['event-subscription']),
  ...S2_SECURITY,
  ...wire('EventsSubscribe', [
    SESSION_ID,
    field('eventFilter', q('EventFilter'), { min: 0 }),
    field('eventFormat', INT),
    field('httpMethod', INT),
    field('urlDestination', STRING, { min: 0 }),
  ], q('GuidResult')),
  resultPolicy: 'baseResult',
  paging: 'none',
} satisfies Declaration);
