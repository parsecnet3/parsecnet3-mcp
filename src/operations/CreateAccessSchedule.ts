// SDK operation CreateAccessSchedule: session S1, risk write, domain schedule.
// Exports: declaration (frozen declaration data; the registry binds it through operations/bind.ts).
// Consumes: operations/declare.ts. Contract: WSDL elements CreateAccessSchedule and CreateAccessScheduleResponse, types BaseObject, ScheduleDay, ArrayOfTimeInterval, TimeInterval, Schedule, AccessSchedule, GuidResult, BaseResult, ArrayOfScheduleDay, guid; reference docs/en/reference/CreateAccessSchedule.md and docs/ru/reference/CreateAccessSchedule.md.
// Результат — GuidResult (Result, ErrorMessage?, Value): Value обязателен по WSDL; Result≠0 — отказ службы; без квитанции исход неизвестен. Правила недельных расписаний (PDF) служба применяет сама: MCP их не проверяет.

import { type Declaration, S1_WRITE, SESSION_ID, field, q, wire } from './declare.ts';

export const declaration = Object.freeze({
  name: 'CreateAccessSchedule',
  titleStem: 'Создание расписания доступа',
  description: 'Создаёт расписание доступа и его цикл: schedule (AccessSchedule), days (шаблоны дней с интервалами). Вход: sessionRef?, schedule, days. Выход: Result, ErrorMessage, Value (GUID расписания). Запись меняет данные службы; служба требует «строго» соблюдать правила недельных расписаний, MCP их не проверяет и не откатывает вызов.',
  domain: 'schedule',
  data: Object.freeze(['access-schedule']),
  ...S1_WRITE,
  ...wire('CreateAccessSchedule', [SESSION_ID, field('schedule', q('AccessSchedule'), { min: 0 }), field('days', q('ArrayOfScheduleDay'), { min: 0 })], q('GuidResult')),
  resultPolicy: 'baseResult',
  paging: 'none',
} satisfies Declaration);
