// SDK operation DeleteHolidays: session S1, risk destructive, domain schedule.
// Exports: declaration (frozen declaration data; the registry binds it through operations/bind.ts).
// Consumes: operations/declare.ts. Contract: WSDL elements DeleteHolidays and DeleteHolidaysResponse, types BaseObject, BaseResult, ArrayOfHoliday, Holiday, guid; reference docs/en/reference/DeleteHolidays.md and docs/ru/reference/DeleteHolidays.md.
// Результат объявлен BaseResult: по WSDL допустимы наследники; Result≠0 — отказ службы; без квитанции исход неизвестен. Критерий выбора удаляемых записей PDF не описывает; MCP его не задаёт.

import { type Declaration, S1_DESTRUCTIVE, SESSION_ID, field, q, wire } from './declare.ts';

export const declaration = Object.freeze({
  name: 'DeleteHolidays',
  titleStem: 'Удаление праздничных дней',
  description: 'Убирает праздничные дни, перечисленные во входном массиве holidays. Вход: sessionRef?, holidays (NAME, MONTH, DAY). Выход: Result, ErrorMessage. Удаление данных службы; праздники общие для системы, по каким полям находятся записи, не описано, документированного отката нет. MCP не откатывает вызов.',
  domain: 'schedule',
  data: Object.freeze(['holiday']),
  ...S1_DESTRUCTIVE,
  ...wire('DeleteHolidays', [SESSION_ID, field('holidays', q('ArrayOfHoliday'), { min: 0 })], q('BaseResult')),
  resultPolicy: 'baseResult',
  paging: 'none',
} satisfies Declaration);
