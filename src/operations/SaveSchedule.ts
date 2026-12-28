// SDK operation SaveSchedule: session S1, risk security, domain schedule.
// Exports: declaration (frozen declaration data; the registry binds it through operations/bind.ts).
// Consumes: operations/declare.ts. Contract: WSDL elements SaveSchedule and SaveScheduleResponse, types BaseObject, Schedule, BaseResult, guid; reference docs/en/reference/SaveSchedule.md and docs/ru/reference/SaveSchedule.md.
// Результат объявлен BaseResult: по WSDL допустимы наследники; Result≠0 — отказ службы; без квитанции исход неизвестен. Для AccessSchedule/WorktimeSchedule PDF требует xsi:type — здесь это `$type`.

import { type Declaration, S1_SECURITY, SESSION_ID, field, q, wire } from './declare.ts';

export const declaration = Object.freeze({
  name: 'SaveSchedule',
  titleStem: 'Изменение расписания',
  description: 'Изменяет параметры расписания. Вход: sessionRef?, schedule (Schedule; AccessSchedule/WorktimeSchedule — только с $type). Выход: Result, ErrorMessage. Запись меняет данные службы и может изменить время действия прав групп, использующих расписание. MCP не откатывает вызов.',
  domain: 'schedule',
  data: Object.freeze(['schedule']),
  ...S1_SECURITY,
  ...wire('SaveSchedule', [SESSION_ID, field('schedule', q('Schedule'), { min: 0 })], q('BaseResult')),
  resultPolicy: 'baseResult',
  paging: 'none',
} satisfies Declaration);
