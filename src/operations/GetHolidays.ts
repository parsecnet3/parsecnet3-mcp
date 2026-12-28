// SDK operation GetHolidays: session S1, risk read, domain schedule.
// Exports: declaration (frozen declaration data; the registry binds it through operations/bind.ts).
// Consumes: operations/declare.ts. Contract: WSDL elements GetHolidays and GetHolidaysResponse, types BaseObject, ArrayOfHoliday, Holiday, guid; reference docs/en/reference/GetHolidays.md and docs/ru/reference/GetHolidays.md.

import { type Declaration, S1_READ, SESSION_ID, q, wire } from './declare.ts';

export const declaration = Object.freeze({
  name: 'GetHolidays',
  titleStem: 'Праздники',
  description: 'Читает список праздников. Вход: sessionRef?, mcpCursor?. Выход: массив Holiday с NAME?, MONTH и DAY. Только чтение; названия и даты могут сохраниться в истории чата и журналах хоста.',
  domain: 'schedule',
  data: Object.freeze(['holiday']),
  ...S1_READ,
  ...wire('GetHolidays', [SESSION_ID], q('ArrayOfHoliday')),
  resultPolicy: 'value',
  paging: 'local',
} satisfies Declaration);
