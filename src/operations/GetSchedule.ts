// SDK operation GetSchedule: session S1, risk read, domain schedule.
// Exports: declaration (frozen declaration data; the registry binds it through operations/bind.ts).
// Consumes: operations/declare.ts. Contract: WSDL elements GetSchedule and GetScheduleResponse, types BaseObject, Schedule, guid; reference docs/en/reference/GetSchedule.md and docs/ru/reference/GetSchedule.md.

import { type Declaration, GUID, S1_READ, SESSION_ID, field, q, wire } from './declare.ts';

// Предупреждения вычисляются до проверки схемы выхода, форма ответа не гарантирована. Поле читается как `record[key]`: у null это TypeError, у значения, которое не запись, поля нет;
// нестроковое значение там, где вызывался `.toLowerCase()`, по-прежнему TypeError.
type Fields = { readonly [key: string]: unknown };
const isFields = (value: unknown): value is Fields => typeof value === 'object' && value !== null && !Array.isArray(value);
const read = (record: unknown, key: string): unknown => {
  if (record === null || record === undefined) throw new TypeError(`Cannot read ${key} of ${String(record)}`);
  return isFields(record) ? record[key] : undefined;
};
const lower = (value: unknown): string => {
  if (typeof value !== 'string') throw new TypeError('Expected a string');
  return value.toLowerCase();
};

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
  warnings: (data, { scheduleID }) => lower(read(data, 'ID')) !== lower(scheduleID)
    ? [{ code: 'schedule_id_mismatch', message: 'Служба вернула расписание с ключом, отличающимся от запрошенного.' }] : [],
} satisfies Declaration);
