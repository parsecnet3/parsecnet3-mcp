// SDK operation GetPersonScheduleFixes: session S1, risk read, domain schedule.
// Exports: declaration (frozen declaration data; the registry binds it through operations/bind.mjs).
// Consumes: operations/declare.mjs. Contract: WSDL elements GetPersonScheduleFixes and GetPersonScheduleFixesResponse, types BaseObject, ArrayOfPersonScheduleFix, PersonScheduleFix, guid; reference docs/en/reference/GetPersonScheduleFixes.md and docs/ru/reference/GetPersonScheduleFixes.md.

import { GUID, S1_READ, SESSION_ID, field, q, wire } from './declare.mjs';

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
  warnings: (data, { personID }) => data.some((fix) => fix !== null && fix.PERSON_ID.toLowerCase() !== personID.toLowerCase())
    ? [{ code: 'schedule_fix_person_mismatch', message: 'Служба вернула поправки, не соответствующие указанному сотруднику.' }] : [],
});
