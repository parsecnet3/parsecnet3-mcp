// SDK operation GetSchedule: session S1, risk read, domain schedule.
// Exports: declaration (frozen declaration data; the registry binds it through operations/bind.mjs).
// Consumes: operations/declare.mjs. Contract: WSDL elements GetSchedule and GetScheduleResponse, types BaseObject, Schedule, guid; reference docs/en/reference/GetSchedule.md and docs/ru/reference/GetSchedule.md.

import { GUID, S1_READ, SESSION_ID, field, q, wire } from './declare.mjs';

export const declaration = Object.freeze({
  name: 'GetSchedule',
  titleStem: 'Расписание по ключу',
  description: 'Запрашивает расписание по ключу. Вход: sessionRef?, scheduleID. Выход: Schedule с полями фактического типа; несовпадение ключа отмечается предупреждением. Только чтение; параметры расписания могут сохраниться в истории чата и журналах хоста.',
  domain: 'schedule',
  data: Object.freeze(['schedule']),
  ...S1_READ,
  ...wire('GetSchedule', [SESSION_ID, field('scheduleID', GUID)], q('Schedule')),
  resultPolicy: 'value',
  paging: 'none',
  warnings: (data, { scheduleID }) => data.ID.toLowerCase() !== scheduleID.toLowerCase()
    ? [{ code: 'schedule_id_mismatch', message: 'Служба вернула расписание с ключом, отличающимся от запрошенного.' }] : [],
});
