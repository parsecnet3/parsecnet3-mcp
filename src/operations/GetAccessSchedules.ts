// SDK operation GetAccessSchedules: session S1, risk read, domain schedule.
// Exports: declaration (frozen declaration data; the registry binds it through operations/bind.ts).
// Consumes: operations/declare.ts. Contract: WSDL elements GetAccessSchedules and GetAccessSchedulesResponse, types BaseObject, Schedule, ArrayOfSchedule, guid; reference docs/en/reference/GetAccessSchedules.md and docs/ru/reference/GetAccessSchedules.md.

import { type Declaration, S1_READ, SESSION_ID, q, wire } from './declare.ts';

export const declaration = Object.freeze({
  name: 'GetAccessSchedules',
  titleStem: 'Расписания доступа',
  description: 'Читает список расписаний доступа. Вход: sessionRef?, mcpCursor?. Выход: массив Schedule с полями фактического типа. Только чтение; параметры расписаний могут сохраниться в истории чата и журналах хоста.',
  domain: 'schedule',
  data: Object.freeze(['access-schedule']),
  ...S1_READ,
  ...wire('GetAccessSchedules', [SESSION_ID], q('ArrayOfSchedule')),
  resultPolicy: 'value',
  paging: 'local',
} satisfies Declaration);
