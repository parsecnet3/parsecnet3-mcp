// SDK operation CreateWorktimeSchedule: session S1, risk write, domain schedule.
// Exports: declaration (frozen declaration data; the registry binds it through operations/bind.ts).
// Consumes: operations/declare.ts. Contract: WSDL elements CreateWorktimeSchedule and CreateWorktimeScheduleResponse, types BaseObject, ScheduleDay, ArrayOfTimeInterval, TimeInterval, Schedule, AccessSchedule, WorktimeSchedule, GuidResult, BaseResult, ArrayOfScheduleDay, guid; reference docs/en/reference/CreateWorktimeSchedule.md and docs/ru/reference/CreateWorktimeSchedule.md.

import { type Declaration, S1_WRITE, SESSION_ID, field, q, wire } from './declare.ts';

export const declaration = Object.freeze({
  name: 'CreateWorktimeSchedule',
  titleStem: 'Создание расписания рабочего времени',
  description: 'Создаёт расписание рабочего времени с циклом. Вход: sessionRef?, schedule? (WorktimeSchedule), days? (ScheduleDay[]). Выход: Result, ErrorMessage? и Value (GUID). Запись не назначает расписание сотруднику; правила цикла проверяет служба. После потери подтверждения MCP не повторяет вызов.',
  domain: 'schedule',
  data: Object.freeze(['worktime']),
  ...S1_WRITE,
  ...wire('CreateWorktimeSchedule', [
    SESSION_ID, field('schedule', q('WorktimeSchedule'), { min: 0 }), field('days', q('ArrayOfScheduleDay'), { min: 0 }),
  ], q('GuidResult')),
  resultPolicy: 'baseResult',
  paging: 'none',
} satisfies Declaration);
