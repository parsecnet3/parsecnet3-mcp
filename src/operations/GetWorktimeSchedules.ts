// SDK operation GetWorktimeSchedules: session S1, risk read, domain schedule.
// Exports: declaration (frozen declaration data; the registry binds it through operations/bind.ts).
// Consumes: operations/declare.ts. Contract: WSDL elements GetWorktimeSchedules and GetWorktimeSchedulesResponse, types BaseObject, Schedule, ArrayOfSchedule, guid; reference docs/en/reference/GetWorktimeSchedules.md and docs/ru/reference/GetWorktimeSchedules.md.

import { type Declaration, S1_READ, SESSION_ID, q, wire } from './declare.ts';

export const declaration = Object.freeze({
  name: 'GetWorktimeSchedules',
  titleStem: 'Расписания рабочего времени',
  description: 'Читает список расписаний рабочего времени. Вход: sessionRef?, mcpCursor?. Выход: массив Schedule с полями фактического типа. Только чтение; параметры расписаний могут сохраниться в истории чата и журналах хоста.',
  domain: 'schedule',
  data: Object.freeze(['worktime']),
  ...S1_READ,
  ...wire('GetWorktimeSchedules', [SESSION_ID], q('ArrayOfSchedule')),
  resultPolicy: 'value',
  paging: 'local',
} satisfies Declaration);
