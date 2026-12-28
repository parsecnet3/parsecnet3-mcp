// SDK operation SetScheduleDays: session S1, risk security, domain schedule.
// Exports: declaration (frozen declaration data; the registry binds it through operations/bind.ts).
// Consumes: operations/declare.ts. Contract: WSDL elements SetScheduleDays and SetScheduleDaysResponse, types BaseObject, ScheduleDay, ArrayOfTimeInterval, TimeInterval, BaseResult, ArrayOfScheduleDay, guid; reference docs/en/reference/SetScheduleDays.md and docs/ru/reference/SetScheduleDays.md.
// Результат объявлен BaseResult: по WSDL допустимы наследники; Result≠0 — отказ службы; без квитанции исход неизвестен. Правила PDF для days — сведения о службе, MCP их не проверяет.

import { type Declaration, GUID, S1_SECURITY, SESSION_ID, field, q, wire } from './declare.ts';

export const declaration = Object.freeze({
  name: 'SetScheduleDays',
  titleStem: 'Добавление или изменение цикла расписания',
  description: 'Добавляет новый цикл расписания или изменяет существующий (при совпадении даты начала цикла). Вход: sessionRef?, scheduleID, days (ScheduleDay[]). Выход: Result, ErrorMessage. Запись меняет данные службы и может изменить время допуска групп, использующих расписание. Правила PDF для days — сведение, MCP их не проверяет и не откатывает вызов.',
  domain: 'schedule',
  data: Object.freeze(['schedule']),
  ...S1_SECURITY,
  ...wire('SetScheduleDays', [SESSION_ID, field('scheduleID', GUID), field('days', q('ArrayOfScheduleDay'), { min: 0 })], q('BaseResult')),
  resultPolicy: 'baseResult',
  paging: 'none',
} satisfies Declaration);
