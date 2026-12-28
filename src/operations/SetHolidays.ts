// SDK operation SetHolidays: session S1, risk security, domain schedule.
// Exports: declaration (frozen declaration data; the registry binds it through operations/bind.ts).
// Consumes: operations/declare.ts. Contract: WSDL elements SetHolidays and SetHolidaysResponse, types BaseObject, BaseResult, ArrayOfHoliday, Holiday, guid; reference docs/en/reference/SetHolidays.md and docs/ru/reference/SetHolidays.md.
// Результат объявлен BaseResult: по WSDL допустимы наследники; Result≠0 — отказ службы; без квитанции исход неизвестен. MONTH и DAY — xs:unsignedByte (0…255): календарную допустимость проверяет служба.

import { type Declaration, S1_SECURITY, SESSION_ID, field, q, wire } from './declare.ts';

export const declaration = Object.freeze({
  name: 'SetHolidays',
  titleStem: 'Установка праздничных дней',
  description: 'Добавляет или изменяет праздничные дни системы (при совпадении дат): NAME, MONTH, DAY. Вход: sessionRef?, holidays. Выход: Result, ErrorMessage. Запись меняет данные службы; праздники — общий справочник, они применяются к расписаниям по HOLIDAYS_ACTION. MCP не проверяет даты и не откатывает вызов.',
  domain: 'schedule',
  data: Object.freeze(['holiday']),
  ...S1_SECURITY,
  ...wire('SetHolidays', [SESSION_ID, field('holidays', q('ArrayOfHoliday'), { min: 0 })], q('BaseResult')),
  resultPolicy: 'baseResult',
  paging: 'none',
} satisfies Declaration);
