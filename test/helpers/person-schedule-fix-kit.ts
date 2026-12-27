import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import type { Operation, ToolResult } from '../../contracts/kernel.d.mts';
import { REGISTRY } from '../../src/registry.ts';
import { serializeFields } from './expected-xml.ts';
import type { FieldEntry } from './expected-xml.ts';
import { CREDENTIALS, wrap } from './op-kit.ts';
import { assertKeyAbsent, assertValueAbsent } from './leak-detect.ts';

export const KEY = 'abcdef01-abcd-4abc-8def-abcdef012345';
export const PERSON = 'abcdef02-abcd-4abc-8def-abcdef012346';
export const ZERO = '00000000-0000-0000-0000-000000000000';
export const DATE = '2026-04-03T05:06:07.123456789-03:30';
export const FIX = { FIX_ID: ZERO, PERSON_ID: PERSON, TYPE_ID: -2147483648, START: DATE, END: DATE.replace('-03:30', '+05:45'), COMMENT: '' };
export const SCHEDULE = { ID: ZERO, NAME: '', DESC: 'Смена<&>', IS_WEEK: false, HOLIDAYS_ACTION: -2, HOURS_PER_WEEK: 40, HOURS_PER_DAY: 8 };
export const READER = 'GetPersonScheduleFixes';
export const GOLDEN = JSON.parse(readFileSync(new URL('../fixtures/wsdl-golden-requests.json', import.meta.url), 'utf8')).operations;

export const CASES = {
  AddPersonScheduleFix: { args: { fix: FIX }, data: { Result: 0, ErrorMessage: '', Value: ZERO }, effect: 'write' },
  CreateWorktimeSchedule: { args: { schedule: SCHEDULE, days: [] }, data: { Result: 0, ErrorMessage: '', Value: ZERO }, effect: 'write' },
  DeletePersonScheduleFix: { args: { personID: PERSON, fixID: ZERO }, data: { Result: 0, ErrorMessage: '' }, effect: 'destructive' },
  GetPersonScheduleFixes: { args: { personID: PERSON }, data: [FIX, { ...FIX, COMMENT: 'Поправка <дня>\r\n' }, null], effect: 'read' },
  SavePersonScheduleFix: { args: { fix: FIX }, data: { Result: 0, ErrorMessage: '' }, effect: 'write' },
};

/** Запись образца: скалярные поля. */
type Rec = Readonly<Record<string, string | number | boolean>>;
export type CaseName = keyof typeof CASES;
// `as`: ключи CASES — ровно CaseName.
export const METHODS = Object.keys(CASES) as CaseName[];
export const WRITES = METHODS.filter((name) => name !== READER);
export const opOf = (name: string): Operation => {
  const { operation } = REGISTRY.find((entry) => entry.name === name)!;   // `!`: имя взято из реестра; иначе TypeError на чтении, как и раньше
  assert.ok(operation, `${name}: ожидается операция ядра`);
  return operation;
};
// `as`: форма data следует за именем — у чтения это массив записей (в том числе `null`), у остальных одна запись.
export const contentsOf = (name: CaseName, data: Rec | readonly (Rec | null)[] = CASES[name].data): string => wrap(`${name}Result`, serializeFields(
  name === READER ? (data as readonly (Rec | null)[]).map((record): FieldEntry => ['PersonScheduleFix', record === null ? null : Object.entries(record)]) : Object.entries(data as Rec),
));
export function payload(frame: ToolResult) {
  assert.deepEqual(frame.content.map(({ type }) => type), ['text']);
  assert.deepEqual(JSON.parse(frame.content[0].text), frame.structuredContent);
  return frame.structuredContent;
}
export function assertClean(text: string, label: string): void {
  assertKeyAbsent(text, label, KEY);
  for (const value of Object.values(CREDENTIALS)) assertValueAbsent(text, label, value);
}
