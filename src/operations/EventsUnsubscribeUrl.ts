// SDK operation EventsUnsubscribeUrl: session S2, risk destructive, domain events.
// Exports: declaration (frozen declaration data; the registry binds it through operations/bind.ts).
// Consumes: operations/declare.ts. Contract: WSDL elements EventsUnsubscribeUrl and EventsUnsubscribeUrlResponse, types BaseResult, guid; reference docs/en/reference/EventsUnsubscribeUrl.md and docs/ru/reference/EventsUnsubscribeUrl.md.
// Префикс передаётся буквально; какие подписки совпали, служба в документированном ответе не сообщает.

import { type Declaration, SESSION_ID, S2_DESTRUCTIVE, STRING, field, q, wire } from './declare.ts';

export const declaration = Object.freeze({
  name: 'EventsUnsubscribeUrl',
  titleStem: 'Отменить подписки по адресу',
  description: 'Удаляет все подписки с адресом, начинающимся на urlDestination. Вход: обязательный sessionRef и необязательный urlDestination. Выход: Result, ErrorMessage и поля фактического типа ответа. Массовое удаление необратимо, MCP не читает состояние до вызова. Адрес и ответ могут остаться в истории чата и журналах хоста.',
  domain: 'events',
  data: Object.freeze(['event-subscription']),
  ...S2_DESTRUCTIVE,
  ...wire('EventsUnsubscribeUrl', [SESSION_ID, field('urlDestination', STRING, { min: 0 })], q('BaseResult')),
  resultPolicy: 'baseResult',
  paging: 'none',
} satisfies Declaration);
