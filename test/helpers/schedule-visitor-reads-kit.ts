import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import type { JsonObject, Operation, ToolResult } from '../../contracts/kernel.d.mts';
import { REGISTRY } from '../../src/registry.ts';
import { escapeText } from './expected-xml.ts';
import { assertKeyAbsent, assertValueAbsent } from './leak-detect.ts';
import { CREDENTIALS, nilElement, recordXml, wrap } from './op-kit.ts';
import type { XmlField } from './op-kit.ts';

export const KEY = 'abcdef01-abcd-4abc-8def-abcdef012345';
export const ZERO = '00000000-0000-0000-0000-000000000000';
export const ID = 'abcdef02-abcd-4abc-8def-abcdef012346';
export const DATE = '2026-04-03T05:06:07.123456789-03:30';
export const FLAGS = { issued: true, accepted: false, declined: false, active: false, completed: false };
export const GOLDEN = JSON.parse(readFileSync(new URL('../fixtures/wsdl-golden-requests.json', import.meta.url), 'utf8')).operations;

const ACCESS = { $type: 'AccessSchedule', ID, NAME: '', DESC: 'Расписание<&>', IS_WEEK: false, HOLIDAYS_ACTION: -2 };
const WORK = { ...ACCESS, $type: 'WorktimeSchedule', HOURS_PER_WEEK: 40, HOURS_PER_DAY: 8 };
const INTERVAL = { START: DATE, END: DATE.replace('-03:30', '+05:45') };
const WORK_INTERVAL = { $type: 'WorktimeInterval', ...INTERVAL, TYPE: -2147483648 };
const REQUEST = { ID, NUMBER: 1, DATE, ORGUNIT_ID: ID, PERSON_ID: ID, PERSON_INFO: '', PURPOSE: 'Цель<&>',
  STATUS: 0, ADMIT_START: DATE, ADMIT_END: DATE };
const AUDIT = { $type: 'VisitorRequestWithAudit', ...REQUEST, ISSUER_ID: ZERO, RVISION_DATE: DATE,
  REVISOR_ID: ID, REVISOR_COMMENTS: '', ACTIVATE_DATE: DATE, ACTIVATOR_ID: ID };

/** Поле записи образца: скаляр либо массив вложенных записей (`null` — nil-позиция). */
type Field = string | number | boolean | readonly (Row | null)[];
/** Запись образца: поля и необязательный `$type` (xsi:type). */
export interface Row { readonly [field: string]: Field; readonly $type?: string }
/** Операция-список: `item` — имя элемента массива, `data` — позиции. */
type ListCase = { item: string; args: JsonObject; data: readonly (Row | null)[] };
/** Операция с одной записью. */
type OneCase = { item?: undefined; args: JsonObject; data: Row | null };
export type ListName = 'GetHolidays' | 'GetAccessSchedules' | 'GetWorktimeSchedules' | 'GetScheduleDetails' | 'GetScheduleIntervals' | 'GetIssuedVisitorRequests' | 'GetAcceptedVisitorRequests' | 'GetVisitorRequests' | 'GetPersonVisitorRequests';
export type OneName = 'GetSchedule' | 'GetPersonWorktimeSchedule';
export type CaseName = ListName | OneName;

export const CASES: { readonly [K in ListName]: ListCase } & { readonly [K in OneName]: OneCase } = {
  GetHolidays: { item: 'Holiday', args: {}, data: [{ NAME: 'Я'.repeat(257), MONTH: 255, DAY: 0 }, { NAME: '', MONTH: 0, DAY: 255 }, { MONTH: 2, DAY: 31 }, null] },
  GetAccessSchedules: { item: 'Schedule', args: {}, data: [{ ...ACCESS, NAME: 'Н'.repeat(257), DESC: 'О'.repeat(257) }, WORK, { ID }, null] },
  GetWorktimeSchedules: { item: 'Schedule', args: {}, data: [WORK, ACCESS, { ID }, null] },
  GetSchedule: { args: { scheduleID: ID }, data: WORK },
  GetScheduleDetails: { item: 'ScheduleDay', args: { scheduleID: ID }, data: [
    { $type: 'ScheduleFix', DATE, INDEX: 1, INTERVALS: [INTERVAL, WORK_INTERVAL, null], ACTION: -1 },
    { DATE, INDEX: 2 }, { DATE, INDEX: 3, INTERVALS: [] }, null,
  ] },
  GetScheduleIntervals: { item: 'TimeInterval', args: { scheduleID: ID, from: DATE, to: DATE }, data: [INTERVAL, WORK_INTERVAL, null] },
  GetPersonWorktimeSchedule: { args: { personID: ID }, data: { Result: 0, ErrorMessage: '', Value: ZERO } },
  GetIssuedVisitorRequests: { item: 'VisitorRequest', args: {}, data: [REQUEST, AUDIT, null] },
  GetAcceptedVisitorRequests: { item: 'VisitorRequest', args: {}, data: [{ ...REQUEST, STATUS: 1 }, { ...AUDIT, STATUS: 1 }, null] },
  GetVisitorRequests: { item: 'VisitorRequest', args: { orgUnitID: ID, from: DATE, ...FLAGS }, data: [REQUEST, AUDIT, null] },
  GetPersonVisitorRequests: { item: 'VisitorRequest', args: { visitorID: ID, ...FLAGS }, data: [REQUEST, AUDIT, null] },
};

function entryXml(name: string, entry: Row | null): string {
  if (entry === null) return nilElement(name);
  const { $type, ...fields } = entry;
  return recordXml(name, Object.entries(fields).map(([field, value]): XmlField => [
    field, Array.isArray(value) ? value.map((interval) => entryXml('TimeInterval', interval)).join('') : escapeText(String(value)),
  ]), $type);
}

export function contentsOf(name: CaseName, data: Row | null | readonly (Row | null)[] = CASES[name].data): string {
  const result = `${name}Result`;
  const { item } = CASES[name];
  // `as`: форма data следует за `item` — у списка он задан (массив записей), у одиночной записи нет.
  return item ? wrap(result, (data as readonly (Row | null)[]).map((entry) => entryXml(item, entry)).join('')) : entryXml(result, data as Row | null);
}

export function opOf(name: string): Operation {
  const entry = REGISTRY.find((row) => row.name === name)!;   // `!`: имя взято из реестра; иначе TypeError на чтении, как и раньше
  assert.ok(entry.operation, `${name}: ожидается операция ядра`);
  return entry.operation;
}

export function payload(frame: ToolResult) {
  assert.deepEqual(frame.content.map(({ type }) => type), ['text']);
  assert.deepEqual(JSON.parse(frame.content[0].text), frame.structuredContent);
  return frame.structuredContent;
}

export function assertClean(text: string, label: string, keys: readonly string[] = [KEY]): void {
  for (const key of keys) assertKeyAbsent(text, label, key);
  for (const value of Object.values(CREDENTIALS)) assertValueAbsent(text, label, value);
}
