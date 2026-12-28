// SDK operation SetPersonWorktimeSchedule: session S3, risk write, domain schedule.
// Exports: declaration (frozen declaration data; the registry binds it through operations/bind.ts).
// Consumes: operations/declare.ts. Contract: WSDL elements SetPersonWorktimeSchedule and SetPersonWorktimeScheduleResponse, types BaseResult, guid; reference docs/en/reference/SetPersonWorktimeSchedule.md and docs/ru/reference/SetPersonWorktimeSchedule.md.
// PDF автозакрытия сеанса редактирования для этой функции не обещает: ссылка остаётся действующей и после Result=0 — consume не задаётся. Результат объявлен BaseResult.

import { type Declaration, GUID, PERSON_EDIT_REF, S3_WRITE, field, q, wire } from './declare.ts';

export const declaration = Object.freeze({
  name: 'SetPersonWorktimeSchedule',
  titleStem: 'Назначить субъекту расписание рабочего времени',
  description: 'Назначает субъекту собственное расписание рабочего времени в открытом сеансе редактирования. Вход: personEditRef, scheduleID. Выход: Result, ErrorMessage. Автозакрытие сеанса PDF не обещает: ссылка остаётся и после Result=0. Меняет связь субъекта с расписанием; MCP не откатывает вызов.',
  domain: 'schedule',
  data: Object.freeze(['worktime']),
  ...S3_WRITE,
  refs: PERSON_EDIT_REF,
  ...wire('SetPersonWorktimeSchedule', [field('personEditSessionID', GUID), field('scheduleID', GUID)], q('BaseResult')),
  resultPolicy: 'baseResult',
  paging: 'none',
} satisfies Declaration);
