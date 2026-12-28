// SDK operation GetHardwareEventsResolved: session S2, risk read, domain events.
// Exports: declaration (frozen declaration data; the registry binds it through operations/bind.ts).
// Consumes: operations/declare.ts. Contract: WSDL elements GetHardwareEventsResolved and GetHardwareEventsResolvedResponse, types ArrayOfString, guid; reference docs/en/reference/GetHardwareEventsResolved.md and docs/ru/reference/GetHardwareEventsResolved.md.
// Индекс относится к входу оператора; расшифровку выполняет служба, а не MCP.

import { type Declaration, INT, SESSION_ID, S2_READ, field, q, wire } from './declare.ts';

export const declaration = Object.freeze({
  name: 'GetHardwareEventsResolved',
  titleStem: 'Оперативные события оборудования (расшифрованные)',
  description: 'Возвращает расшифрованные службой события с указанного индекса включительно. Вход: обязательные sessionRef и fromIndex. Выход: массив строк Raw/Resolved без разбора JSON. Индекс отсчитывается от входа оператора. Имена людей и другие данные могут сохраниться в истории чата и журналах хоста.',
  domain: 'events',
  data: Object.freeze(['event-stream']),
  ...S2_READ,
  ...wire('GetHardwareEventsResolved', [SESSION_ID, field('fromIndex', INT)], q('ArrayOfString')),
  resultPolicy: 'value',
  paging: 'local',
} satisfies Declaration);
