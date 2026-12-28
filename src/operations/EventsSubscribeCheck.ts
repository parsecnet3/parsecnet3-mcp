// SDK operation EventsSubscribeCheck: session S1, risk read, domain events.
// Exports: declaration (frozen declaration data; the registry binds it through operations/bind.ts).
// Consumes: operations/declare.ts. Contract: WSDL elements EventsSubscribeCheck and EventsSubscribeCheckResponse, types BaseResult, guid; reference docs/en/reference/EventsSubscribeCheck.md and docs/ru/reference/EventsSubscribeCheck.md.

import { type Declaration, GUID, S1_READ, SESSION_ID, field, q, wire } from './declare.ts';

export const declaration = Object.freeze({
  name: 'EventsSubscribeCheck',
  titleStem: 'Проверка наличия подписки на события',
  description: 'Проверяет наличие подписки на события по её GUID. Вход: sessionRef?, subscriptionID. Выход: Result, ErrorMessage и поля допустимого наследника BaseResult. Только чтение; подписка не открывается, видимость подписок другого сеанса не проверена.',
  domain: 'events',
  data: Object.freeze(['event-subscription']),
  ...S1_READ,
  ...wire('EventsSubscribeCheck', [SESSION_ID, field('subscriptionID', GUID)], q('BaseResult')),
  resultPolicy: 'baseResult',
  paging: 'none',
} satisfies Declaration);
