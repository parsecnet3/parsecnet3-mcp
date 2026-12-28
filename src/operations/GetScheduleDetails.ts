// SDK operation GetScheduleDetails: session S1, risk read, domain schedule.
// Exports: declaration (frozen declaration data; the registry binds it through operations/bind.ts).
// Consumes: operations/declare.ts. Contract: WSDL elements GetScheduleDetails and GetScheduleDetailsResponse, types BaseObject, ScheduleDay, ArrayOfTimeInterval, TimeInterval, ArrayOfScheduleDay, guid; reference docs/en/reference/GetScheduleDetails.md and docs/ru/reference/GetScheduleDetails.md.

import { type Declaration, GUID, S1_READ, SESSION_ID, field, q, wire } from './declare.ts';

export const declaration = Object.freeze({
  name: 'GetScheduleDetails',
  titleStem: 'Шаблоны дней и поправки расписания',
  description: 'Читает шаблоны дней и дни-поправки расписания. Вход: sessionRef?, scheduleID, mcpCursor?. Выход: массив ScheduleDay с полями фактического типа и вложенными интервалами. Только чтение; параметры расписания могут сохраниться в истории чата и журналах хоста.',
  domain: 'schedule',
  data: Object.freeze(['schedule']),
  ...S1_READ,
  ...wire('GetScheduleDetails', [SESSION_ID, field('scheduleID', GUID)], q('ArrayOfScheduleDay')),
  resultPolicy: 'value',
  paging: 'local',
} satisfies Declaration);
