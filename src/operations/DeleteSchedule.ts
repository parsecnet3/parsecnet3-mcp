// SDK operation DeleteSchedule: session S1, risk destructive, domain schedule.
// Exports: declaration (frozen declaration data; the registry binds it through operations/bind.ts).
// Consumes: operations/declare.ts. Contract: WSDL elements DeleteSchedule and DeleteScheduleResponse, types BaseResult, guid; reference docs/en/reference/DeleteSchedule.md and docs/ru/reference/DeleteSchedule.md.
// Результат объявлен BaseResult: по WSDL допустимы наследники; Result≠0 — отказ службы; без квитанции исход неизвестен. Откат и каскады MCP не выполняет.

import { type Declaration, GUID, S1_DESTRUCTIVE, SESSION_ID, field, q, wire } from './declare.ts';

export const declaration = Object.freeze({
  name: 'DeleteSchedule',
  titleStem: 'Удаление расписания',
  description: 'Удаляет расписание по scheduleID. Вход: sessionRef?, scheduleID. Выход: Result, ErrorMessage. Удаление данных службы; что станет с группами доступа, использующими расписание, не описано, документированного отката нет. MCP не откатывает вызов.',
  domain: 'schedule',
  data: Object.freeze(['schedule']),
  ...S1_DESTRUCTIVE,
  ...wire('DeleteSchedule', [SESSION_ID, field('scheduleID', GUID)], q('BaseResult')),
  resultPolicy: 'baseResult',
  paging: 'none',
} satisfies Declaration);
