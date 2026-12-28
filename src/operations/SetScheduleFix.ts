// SDK operation SetScheduleFix: session S1, risk security, domain schedule.
// Exports: declaration (frozen declaration data; the registry binds it through operations/bind.ts).
// Consumes: operations/declare.ts. Contract: WSDL elements SetScheduleFix and SetScheduleFixResponse, types BaseObject, ScheduleDay, ArrayOfTimeInterval, TimeInterval, ScheduleFix, BaseResult, ArrayOfScheduleFix, guid; reference docs/en/reference/SetScheduleFix.md and docs/ru/reference/SetScheduleFix.md.
// Результат объявлен BaseResult: по WSDL допустимы наследники; Result≠0 — отказ службы; без квитанции исход неизвестен. Запрет PDF для недельного расписания доступа служба применяет сама.

import { type Declaration, GUID, S1_SECURITY, SESSION_ID, field, q, wire } from './declare.ts';

export const declaration = Object.freeze({
  name: 'SetScheduleFix',
  titleStem: 'Дни-поправки расписания',
  description: 'Добавляет или изменяет дни-поправки расписания (при совпадении даты). Вход: sessionRef?, scheduleID, fixes (ScheduleFix[]). Выход: Result, ErrorMessage. Запись меняет данные службы и может изменить время допуска на указанные даты; PDF: не применяется к недельному расписанию доступа. MCP не откатывает вызов.',
  domain: 'schedule',
  data: Object.freeze(['schedule']),
  ...S1_SECURITY,
  ...wire('SetScheduleFix', [SESSION_ID, field('scheduleID', GUID), field('fixes', q('ArrayOfScheduleFix'), { min: 0 })], q('BaseResult')),
  resultPolicy: 'baseResult',
  paging: 'none',
} satisfies Declaration);
