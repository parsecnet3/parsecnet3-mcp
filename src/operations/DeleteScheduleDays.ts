// SDK operation DeleteScheduleDays: session S1, risk destructive, domain schedule.
// Exports: declaration (frozen declaration data; the registry binds it through operations/bind.ts).
// Consumes: operations/declare.ts. Contract: WSDL elements DeleteScheduleDays and DeleteScheduleDaysResponse, types BaseResult, ArrayOfDateTime, guid; reference docs/en/reference/DeleteScheduleDays.md and docs/ru/reference/DeleteScheduleDays.md.
// Результат объявлен BaseResult: по WSDL допустимы наследники; Result≠0 — отказ службы; без квитанции исход неизвестен. Откат и частичный успех MCP не отслеживает.

import { type Declaration, GUID, S1_DESTRUCTIVE, SESSION_ID, field, q, wire } from './declare.ts';

export const declaration = Object.freeze({
  name: 'DeleteScheduleDays',
  titleStem: 'Удаление циклов и дней-поправок расписания',
  description: 'Убирает цикл расписания или день-поправку, чья дата начала есть в массиве days. Вход: sessionRef?, scheduleID, days (даты). Выход: Result, ErrorMessage. Удаление данных службы; удалить последний цикл нельзя (PDF). MCP не откатывает вызов.',
  domain: 'schedule',
  data: Object.freeze(['schedule']),
  ...S1_DESTRUCTIVE,
  ...wire('DeleteScheduleDays', [SESSION_ID, field('scheduleID', GUID), field('days', q('ArrayOfDateTime'), { min: 0 })], q('BaseResult')),
  resultPolicy: 'baseResult',
  paging: 'none',
} satisfies Declaration);
