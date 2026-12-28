// SDK operation GetHardwareEvents: session S2, risk read, domain events.
// Exports: declaration (frozen declaration data; the registry binds it through operations/bind.ts).
// Consumes: operations/declare.ts. Contract: WSDL elements GetHardwareEvents and GetHardwareEventsResponse, types ArrayOfString, guid; reference docs/en/reference/GetHardwareEvents.md and docs/ru/reference/GetHardwareEvents.md.
// Индекс относится к входу оператора; MCP не хранит позицию очереди и не разбирает JSON-строки.

import { type Declaration, INT, SESSION_ID, S2_READ, field, q, wire } from './declare.ts';

export const declaration = Object.freeze({
  name: 'GetHardwareEvents',
  titleStem: 'Оперативные события оборудования',
  description: 'Возвращает события оборудования с указанного индекса включительно. Вход: обязательные sessionRef и fromIndex. Выход: массив строк без разбора JSON. Индекс отсчитывается от входа оператора. Данные о людях могут сохраниться в истории чата и журналах хоста.',
  domain: 'events',
  data: Object.freeze(['event-stream']),
  ...S2_READ,
  ...wire('GetHardwareEvents', [SESSION_ID, field('fromIndex', INT)], q('ArrayOfString')),
  resultPolicy: 'value',
  paging: 'local',
} satisfies Declaration);
