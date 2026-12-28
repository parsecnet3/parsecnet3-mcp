// SDK operation GetPersonScheduleFixes: session S1, risk read, domain schedule.
// Exports: declaration (frozen declaration data; the registry binds it through operations/bind.ts).
// Consumes: operations/declare.ts. Contract: WSDL elements GetPersonScheduleFixes and GetPersonScheduleFixesResponse, types BaseObject, ArrayOfPersonScheduleFix, PersonScheduleFix, guid; reference docs/en/reference/GetPersonScheduleFixes.md and docs/ru/reference/GetPersonScheduleFixes.md.

import { type Declaration, GUID, S1_READ, SESSION_ID, field, q, wire } from './declare.ts';

// Предупреждения вычисляются до проверки схемы выхода, форма ответа не гарантирована. Не список — по-прежнему TypeError (`data.some` не функция).
// Поле читается как `record[key]`: у null это TypeError, у значения, которое не запись, поля нет; нестроковое значение там, где вызывался `.toLowerCase()`, — TypeError.
type Fields = { readonly [key: string]: unknown };
const isFields = (value: unknown): value is Fields => typeof value === 'object' && value !== null && !Array.isArray(value);
const isList = (value: unknown): value is readonly unknown[] => Array.isArray(value);
const read = (record: unknown, key: string): unknown => {
  if (record === null || record === undefined) throw new TypeError(`Cannot read ${key} of ${String(record)}`);
  return isFields(record) ? record[key] : undefined;
};
const lower = (value: unknown): string => {
  if (typeof value !== 'string') throw new TypeError('Expected a string');
  return value.toLowerCase();
};

export const declaration = Object.freeze({
  name: 'GetPersonScheduleFixes',
  titleStem: 'Персональные поправки рабочего времени',
  description: 'Запрашивает поправки рабочего времени сотрудника. Вход: sessionRef?, personID, mcpCursor?. Выход: PersonScheduleFix[]; несовпадение сотрудника отмечается предупреждением. Только чтение; комментарий может содержать сведения о здоровье и сохраниться в истории чата и журналах хоста.',
  domain: 'schedule',
  data: Object.freeze(['worktime']),
  ...S1_READ,
  ...wire('GetPersonScheduleFixes', [SESSION_ID, field('personID', GUID)], q('ArrayOfPersonScheduleFix')),
  resultPolicy: 'value',
  paging: 'local',
  warnings: (data, { personID }) => {
    if (!isList(data)) throw new TypeError('The data are not a list');
    return data.some((fix) => fix !== null && lower(read(fix, 'PERSON_ID')) !== lower(personID))
      ? [{ code: 'schedule_fix_person_mismatch', message: 'Служба вернула поправки, не соответствующие указанному сотруднику.' }] : [];
  },
} satisfies Declaration);
