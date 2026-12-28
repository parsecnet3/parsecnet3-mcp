// SDK operation GetEvents: session S1, risk read, domain events.
// Exports: declaration (frozen declaration data; the registry binds it through operations/bind.ts).
// Consumes: operations/declare.ts. Contract: WSDL elements GetEvents and GetEventsResponse, types BaseObject, Event, BaseResult, ArrayOfGuid, EventsHistory, ArrayOfEvent, ArrayOfString, EventsHistoryResult, guid; reference docs/en/reference/GetEvents.md and docs/ru/reference/GetEvents.md.
// Все четыре аргумента обязательны (GUID без нормализации, dateTime без пересчёта); `Result≠0` — отказ службы и не пагинируется; результат объявлен EventsHistoryResult (наследников нет), поэтому проверки производных результатов неприменимы.

import { type Declaration, DATETIME, GUID, S1_READ, SESSION_ID, field, q, wire } from './declare.ts';

export const declaration = Object.freeze({
  name: 'GetEvents',
  titleStem: 'События по территории и персоналу (устаревшая)',
  description: 'Устаревшая выдача истории событий за период по территории и персоналу. Вход: sessionRef?, TerritoryID, PersNodeID, dtFrom, dtTo. Выход: Result, ErrorMessage, Value — EventsHistory целиком. Вендор рекомендует отчёт (OpenEventHistorySession). Данные о людях могут сохраниться в истории чата и журналах хоста.',
  domain: 'events',
  data: Object.freeze(['event-history']),
  ...S1_READ,
  ...wire('GetEvents', [SESSION_ID, field('TerritoryID', GUID), field('PersNodeID', GUID), field('dtFrom', DATETIME), field('dtTo', DATETIME)], q('EventsHistoryResult')),
  resultPolicy: 'baseResult',
  paging: 'local',
} satisfies Declaration);
