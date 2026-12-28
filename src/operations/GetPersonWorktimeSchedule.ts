// SDK operation GetPersonWorktimeSchedule: session S1, risk read, domain schedule.
// Exports: declaration (frozen declaration data; the registry binds it through operations/bind.ts).
// Consumes: operations/declare.ts. Contract: WSDL elements GetPersonWorktimeSchedule and GetPersonWorktimeScheduleResponse, types GuidResult, BaseResult, guid; reference docs/en/reference/GetPersonWorktimeSchedule.md and docs/ru/reference/GetPersonWorktimeSchedule.md.

import { type Declaration, GUID, S1_READ, SESSION_ID, field, q, wire } from './declare.ts';

export const declaration = Object.freeze({
  name: 'GetPersonWorktimeSchedule',
  titleStem: 'Расписание рабочего времени сотрудника',
  description: 'Читает ключ расписания рабочего времени сотрудника. Вход: sessionRef?, personID. Выход: Result, ErrorMessage? и Value (GUID, включая нулевой). Только чтение; идентификатор расписания может сохраниться в истории чата и журналах хоста.',
  domain: 'schedule',
  data: Object.freeze(['worktime']),
  ...S1_READ,
  ...wire('GetPersonWorktimeSchedule', [SESSION_ID, field('personID', GUID)], q('GuidResult')),
  resultPolicy: 'baseResult',
  paging: 'none',
} satisfies Declaration);
