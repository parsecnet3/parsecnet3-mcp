// SDK operation GetScheduleIntervals: session S1, risk read, domain schedule.
// Exports: declaration (frozen declaration data; the registry binds it through operations/bind.ts).
// Consumes: operations/declare.ts. Contract: WSDL elements GetScheduleIntervals and GetScheduleIntervalsResponse, types BaseObject, ArrayOfTimeInterval, TimeInterval, guid; reference docs/en/reference/GetScheduleIntervals.md and docs/ru/reference/GetScheduleIntervals.md.

import { type Declaration, DATETIME, GUID, S1_READ, SESSION_ID, field, q, wire } from './declare.ts';

export const declaration = Object.freeze({
  name: 'GetScheduleIntervals',
  titleStem: 'Интервалы расписания',
  description: 'Читает интервалы расписания. Вход: sessionRef?, scheduleID, from, to, mcpCursor?; по PDF служба учитывает дату. Выход: массив TimeInterval с полями фактического типа. Только чтение; интервалы могут сохраниться в истории чата и журналах хоста.',
  domain: 'schedule',
  data: Object.freeze(['schedule']),
  ...S1_READ,
  ...wire('GetScheduleIntervals', [SESSION_ID, field('scheduleID', GUID), field('from', DATETIME), field('to', DATETIME)], q('ArrayOfTimeInterval')),
  resultPolicy: 'value',
  paging: 'local',
} satisfies Declaration);
