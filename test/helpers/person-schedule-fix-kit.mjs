import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { REGISTRY } from '../../src/registry.mjs';
import { serializeFields } from './expected-xml.mjs';
import { CREDENTIALS, wrap } from './op-kit.mjs';
import { assertKeyAbsent, assertValueAbsent } from './leak-detect.mjs';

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

export const METHODS = Object.keys(CASES);
export const WRITES = METHODS.filter((name) => name !== READER);
export const opOf = (name) => {
  const { operation } = REGISTRY.find((entry) => entry.name === name);
  assert.ok(operation, `${name}: ожидается операция ядра`);
  return operation;
};
export const contentsOf = (name, data = CASES[name].data) => wrap(`${name}Result`, serializeFields(
  name === READER ? data.map((record) => ['PersonScheduleFix', record === null ? null : Object.entries(record)]) : Object.entries(data),
));
export function payload(frame) {
  assert.deepEqual(frame.content.map(({ type }) => type), ['text']);
  assert.deepEqual(JSON.parse(frame.content[0].text), frame.structuredContent);
  return frame.structuredContent;
}
export function assertClean(text, label) {
  assertKeyAbsent(text, label, KEY);
  for (const value of Object.values(CREDENTIALS)) assertValueAbsent(text, label, value);
}
