// SDK operation DeletePersonScheduleFix: session S1, risk destructive, domain schedule.
// Exports: declaration (frozen declaration data; the registry binds it through operations/bind.ts).
// Consumes: operations/declare.ts. Contract: WSDL elements DeletePersonScheduleFix and DeletePersonScheduleFixResponse, types BaseResult, guid; reference docs/en/reference/DeletePersonScheduleFix.md and docs/ru/reference/DeletePersonScheduleFix.md.

import { type Declaration, GUID, S1_DESTRUCTIVE, SESSION_ID, field, q, wire } from './declare.ts';

export const declaration = Object.freeze({
  name: 'DeletePersonScheduleFix',
  titleStem: 'Удаление персональной поправки рабочего времени',
  description: 'Убирает персональную поправку к рабочему времени сотрудника. Вход: sessionRef?, personID, fixID. Выход: Result, ErrorMessage? и поля фактического типа квитанции. Удаляет запись табеля; MCP не повторяет вызов и не восстанавливает запись.',
  domain: 'schedule',
  data: Object.freeze(['worktime']),
  ...S1_DESTRUCTIVE,
  ...wire('DeletePersonScheduleFix', [SESSION_ID, field('personID', GUID), field('fixID', GUID)], q('BaseResult')),
  resultPolicy: 'baseResult',
  paging: 'none',
} satisfies Declaration);
