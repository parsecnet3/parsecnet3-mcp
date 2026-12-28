// The types of the declaration layer (src/operations/declare.ts, `Declaration`) proved by the compiler on synthetic declaration modules: a valid one of each kind type-checks, and every
// listed mistake is refused with the message that names it (a missing or an extra key, a class that does not fit its references or its internal steps, `emptyReceipt` without a void
// response, `changesData` with the effect `read`, a wrong enumeration value, a wrong kind of lifecycle). The synthetic modules exist only in memory, beside the real declare.ts, and are
// checked with the options of tsconfig.json. The rest of the file keeps the template honest: a module of the layer that left the typing backlog uses it.
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { BACKLOG_FILE, parseBacklog } from '../scripts/lib/typecheck.ts';

const root = fileURLToPath(new URL('../', import.meta.url));
const OPERATIONS = join(root, 'src', 'operations');

const HEAD = "import { type Declaration, BASE64, GUID, INT, ORG_UNIT_EDIT_REF, PERSON_EDIT_REF, REPORT_ID, REPORT_REF, S0_READ, S1_READ, S1_WRITE, S2_READ, S2_SESSION, S3_CLOSE, S3_WRITE, SESSION_ID, STRING, consumeEdit, field, q, record, sessionOpen, wire } from './declare.ts';\n";
/** A declaration module: the head, then `export const declaration = Object.freeze({ <body> } satisfies Declaration);` */
const declaration = (body: string): string => `${HEAD}export const declaration = Object.freeze({\n${body}\n} satisfies Declaration);\n`;
/** A support file of the probes (it is in the program, imported by a probe, and is not checked): the aliases that hide `any` outside the file of the declaration. */
const SUPPORT: Record<string, string> = { 'ProbeSupport.ts': "export type Args = Record<string, any>;\nexport type Parsed = Record<string, ReturnType<typeof JSON.parse>>;\nexport const loose = (_data: unknown, args: Parsed) => (typeof args.missing === 'string' ? [] : []);\n" };
/** A probe with the support file imported and, before the declaration, a prelude of its own (an object to spread, a function to refer to). */
const withSupport = (body: string, prelude = ''): string => declaration(body).replace(HEAD, `${HEAD}import { loose, type Args, type Parsed } from './ProbeSupport.ts';\n${prelude}`);
const withContractTypes = (body: string): string => declaration(body).replace(HEAD, `${HEAD}import type { Checks, Warnings } from './declare.ts';\n`);
const LABELS = "name: 'Probe', titleStem: 'Probe', description: 'Probe.', domain: 'probe', data: Object.freeze(['probe']),";
const READ_TAIL = "...wire('Probe', [SESSION_ID, field('id', GUID)], q('BaseResult')), resultPolicy: 'baseResult', paging: 'none',";

/** Declarations that the type accepts, one for every shape the layer holds. */
const VALID: Record<string, string> = {
  'S1 read': declaration(`${LABELS} ...S1_READ, ${READ_TAIL}`),
  'S1 write, changes of data unknown (null)': declaration(`${LABELS} ...S1_WRITE, changesData: null, ${READ_TAIL}`),
  'S0 read without a session': declaration(`${LABELS} ...S0_READ, ...wire('Probe', [], q('StringResult')), resultPolicy: 'value', paging: 'none',`),
  'S2 child of a report: the references are a tuple by the context': declaration(`${LABELS} ...S2_READ, effect: 'resource_close', refs: Object.freeze([...S2_READ.refs, REPORT_REF]),
    request: record('Probe', [SESSION_ID, REPORT_ID]), response: record('ProbeResponse', []), projection: Object.freeze({ result: null, replace: Object.freeze([]) }),
    resultPolicy: 'emptyReceipt', paging: 'none', lifecycle: Object.freeze({ action: 'close', kind: 'report' }),`),
  'S2 session step with the effect of the operation': declaration(`${LABELS} ...S2_SESSION, effect: 'session_touch',
    request: record('Probe', [SESSION_ID]), response: record('ProbeResponse', [field('ProbeResult', INT)]), projection: Object.freeze({ result: 'ProbeResult', replace: Object.freeze([]) }),
    resultPolicy: 'continueCode', paging: 'none', lifecycle: Object.freeze({ action: 'touch', kind: 'session' }),`),
  'S3 with an edit key and the consumption of the key': declaration(`${LABELS} ...S3_WRITE, refs: PERSON_EDIT_REF, ...wire('Probe', [field('personEditSessionID', GUID)], q('BaseResult')), resultPolicy: 'baseResult', paging: 'none', lifecycle: consumeEdit('personEdit', 'personEditRef'),`),
  'S3 close of an edit session': declaration(`${LABELS} ...S3_CLOSE, refs: ORG_UNIT_EDIT_REF, request: record('Probe', [field('orgUnitEditSessionID', GUID)]), response: record('ProbeResponse', []),
    projection: Object.freeze({ result: null, replace: Object.freeze([]) }), resultPolicy: 'emptyReceipt', paging: 'none', lifecycle: Object.freeze({ action: 'close', kind: 'orgUnitEdit' }),`),
  'opener of an operator session': declaration(`${LABELS} ...sessionOpen('Probe', [field('domain', STRING, { min: 0 })]),`),
  'check and warnings with the types of the contract': declaration(`${LABELS} ...S1_READ, ${READ_TAIL}
    check: Object.freeze({ result(data, args) { if (data === null || args === null) throw new Error('x'); } }), warnings: (data) => (data === null ? [{ code: 'c', message: 'm' }] : []),`),
  'S2 references of a report and a session in the other order': declaration(`${LABELS} ...S2_READ, refs: Object.freeze([REPORT_REF, ...S2_READ.refs]),
    ...wire('Probe', [SESSION_ID, REPORT_ID], q('BaseResult')), resultPolicy: 'baseResult', paging: 'none',`),
  'S3 with both edit keys (person first)': declaration(`${LABELS} ...S3_WRITE, refs: Object.freeze([...PERSON_EDIT_REF, ...ORG_UNIT_EDIT_REF]), ${READ_TAIL}`),
  'S3 with both edit keys (org unit first)': declaration(`${LABELS} ...S3_WRITE, refs: Object.freeze([...ORG_UNIT_EDIT_REF, ...PERSON_EDIT_REF]), ${READ_TAIL}`),
  'the callbacks take the very types of the contract, named through the declaration types': withContractTypes(`${LABELS} ...S1_READ, ${READ_TAIL}
    warnings: (data: Parameters<Warnings>[0], args: Parameters<Warnings>[1]) => (data === args ? [] : [{ code: 'c', message: 'm' }]),
    check: Object.freeze({ input: (args: Parameters<NonNullable<Checks['input']>>[0]) => { void args; }, result: (data: Parameters<NonNullable<Checks['result']>>[0], args: Parameters<NonNullable<Checks['result']>>[1]) => { void data; void args; } }),`),
  'a local object with a method `result` inside a correct warnings is not a callback': declaration(`${LABELS} ...S1_READ, ${READ_TAIL}
    warnings: (data: unknown, args: object) => { const local = { result(count: number) { return count; }, input: (name: string) => name }; return local.result(1) > 0 && local.input('x') !== '' && data === args ? [] : []; },`),
  'warnings and check that come with a spread of correct callbacks': declaration(`${LABELS} ...S1_READ, ${READ_TAIL} ...addon,`).replace(HEAD, `${HEAD}const addon = { warnings: (data: unknown) => (data === null ? [] : []), check: Object.freeze({ input: (args: object) => { void args; } }) };\n`),
  'the callbacks of the contract under string keys': declaration(`${LABELS} ...S1_READ, ${READ_TAIL} 'warnings': (data) => (data === null ? [] : []), 'check': Object.freeze({ 'result': (data: unknown) => { void data; } }),`),
  'check and warnings chosen by a condition between exact callbacks (each arm is walked, not refused)': declaration(`${LABELS} ...S1_READ, ${READ_TAIL}
    warnings: flag ? (data: unknown) => (data === null ? [] : []) : (data: unknown, args: object) => (data === args ? [] : []),
    check: flag ? Object.freeze({ input: (args: object) => { void args; } }) : Object.freeze({ result: (data: unknown) => { void data; } }),`).replace(HEAD, `${HEAD}const flag = Math.random() > 0.5;\n`),
  'warnings and check.input chosen by a condition between correct functions, written with and without the types': declaration(`${LABELS} ...S1_READ, ${READ_TAIL}
    warnings: flag ? (data, args) => (data === args ? [] : []) : (data: unknown) => (data === null ? [] : []),
    check: Object.freeze({ input: flag ? (args: object) => { void args; } : (args) => { void args; } }),`).replace(HEAD, `${HEAD}const flag = Math.random() > 0.5;\n`),
  'a local object with a computed string key inside a correct warnings is not a key of the declaration': declaration(`${LABELS} ...S1_READ, ${READ_TAIL}
    warnings: (data: unknown, args: object) => { const field = String(data); const local = { [field]: data }; return Object.keys(local).length > 0 && args !== null ? [] : []; },`),
  'the callbacks take what the contract passes or something wider': declaration(`${LABELS} ...S1_READ, ${READ_TAIL}
    warnings: (data: unknown, args: object) => (data === args ? [] : [{ code: 'c', message: 'm' }]),
    check: Object.freeze({ input: (args: object) => { void args; }, result: (data: unknown, args: unknown) => { void data; void args; }, captureValueReceipt: (fields: unknown) => (data: unknown) => fields !== null && data !== null }),`),
};

/** A declaration whose callbacks take a type narrower than the one the contract passes: the check of a callback is by the parameters (a property, not a method), so each is refused. */
const NARROW = (callbacks: string): string => declaration(`${LABELS} ...S1_READ, ${READ_TAIL} ${callbacks}`);

/** Declarations that the type refuses, with a fragment of the message that names the mistake. */
const INVALID: Record<string, [source: string, expected: RegExp]> = {
  'a missing key (paging)': [declaration(`${LABELS} ...S1_READ, ...wire('Probe', [SESSION_ID], q('BaseResult')), resultPolicy: 'baseResult',`), /paging/],
  'a missing result policy': [declaration(`${LABELS} ...S1_READ, ...wire('Probe', [SESSION_ID], q('BaseResult')), paging: 'none',`), /resultPolicy/],
  'a missing profile (no class, effect, references)': [declaration(`${LABELS} ${READ_TAIL}`), /risk|sessionClass|refs|effect/],
  'an extra key': [declaration(`${LABELS} ...S1_READ, ${READ_TAIL} extra: 1,`), /'extra' does not exist/],
  'a misspelt key (pagin)': [declaration(`${LABELS} ...S1_READ, ...wire('Probe', [SESSION_ID], q('BaseResult')), resultPolicy: 'baseResult', pagin: 'none',`), /pagin|paging/],
  'a name that is not a string': [declaration(`name: 5, titleStem: 'Probe', description: 'Probe.', domain: 'probe', data: Object.freeze(['probe']), ...S1_READ, ${READ_TAIL}`), /number/],
  'a risk outside the enumeration': [declaration(`${LABELS} ...S1_READ, risk: 'danger', ${READ_TAIL}`), /danger|risk/],
  'an effect outside the enumeration': [declaration(`${LABELS} ...S1_READ, effect: 'erase', ${READ_TAIL}`), /erase|effect/],
  'paging outside the enumeration': [declaration(`${LABELS} ...S1_READ, ...wire('Probe', [SESSION_ID], q('BaseResult')), resultPolicy: 'baseResult', paging: 'sometimes',`), /sometimes|paging/],
  'a result policy outside the enumeration': [declaration(`${LABELS} ...S1_READ, ...wire('Probe', [SESSION_ID], q('BaseResult')), resultPolicy: 'maybe', paging: 'none',`), /maybe|resultPolicy/],
  'a change of data with the effect read': [declaration(`${LABELS} ...S1_READ, changesData: true, ${READ_TAIL}`), /changesData|true/],
  'the effect read on a write profile': [declaration(`${LABELS} ...S1_WRITE, effect: 'read', ${READ_TAIL}`), /effect|read|changesData/],
  'S1 without the internal steps of the session': [declaration(`${LABELS} ...S1_READ, internalDeps: Object.freeze([]), ${READ_TAIL}`), /internalDeps/],
  'S2 with the internal steps of S1': [declaration(`${LABELS} ...S2_READ, internalDeps: S1_READ.internalDeps, ${READ_TAIL}`), /internalDeps/],
  'S1 with a second reference': [declaration(`${LABELS} ...S1_READ, refs: Object.freeze([...S1_READ.refs, REPORT_REF]), ${READ_TAIL}`), /reportRef/],
  'S2 with a child reference that names no parent': [declaration(`${LABELS} ...S2_READ, refs: Object.freeze([...S2_READ.refs, Object.freeze({ arg: 'reportRef', wire: 'eventHistorySessionID', kind: 'report' })]), ${READ_TAIL}`), /reportRef/],
  'S3 without an edit key': [declaration(`${LABELS} ...S3_WRITE, ${READ_TAIL}`), /refs/],
  'S3 with the key of an operator session': [declaration(`${LABELS} ...S3_WRITE, refs: S1_READ.refs, ${READ_TAIL}`), /refs|sessionRef/],
  'a void response (emptyReceipt) with a result': [declaration(`${LABELS} ...S1_READ, ...wire('Probe', [SESSION_ID], q('BaseResult')), resultPolicy: 'emptyReceipt', paging: 'none',`), /projection|resultPolicy|emptyReceipt/],
  'a response with a result and no result name': [declaration(`${LABELS} ...S1_READ, ...wire('Probe', [SESSION_ID], q('BaseResult')), projection: Object.freeze({ result: null, replace: Object.freeze([]) }), resultPolicy: 'value', paging: 'none',`), /projection|result|null/],
  'a lifecycle of a kind that does not exist': [declaration(`${LABELS} ...S1_READ, ${READ_TAIL} lifecycle: Object.freeze({ action: 'open', kind: 'door' }),`), /lifecycle|door/],
  'a consumption of a key that is not an edit key': [declaration(`${LABELS} ...S3_WRITE, refs: PERSON_EDIT_REF, ${READ_TAIL} lifecycle: consumeEdit('session', 'sessionRef'),`), /session|kind|lifecycle/],
  'a field whose type is not a QName': [declaration(`${LABELS} ...S1_READ, ...wire('Probe', [SESSION_ID, field('id', 'guid')], q('BaseResult')), resultPolicy: 'baseResult', paging: 'none',`), /string|QName/],
  'a field option that is not a number': [declaration(`${LABELS} ...S1_READ, ...wire('Probe', [SESSION_ID, field('id', GUID, { min: '0' })], q('BaseResult')), resultPolicy: 'baseResult', paging: 'none',`), /min|string/],
  'S2 with the report reference twice': [declaration(`${LABELS} ...S2_READ, refs: Object.freeze([...S2_READ.refs, REPORT_REF, REPORT_REF]), ${READ_TAIL}`), /reportRef/],
  'S2 with the session reference twice': [declaration(`${LABELS} ...S2_READ, refs: Object.freeze([...S2_READ.refs, ...S2_READ.refs]), ${READ_TAIL}`), /sessionRef/],
  'S2 with two report references and the session between them': [declaration(`${LABELS} ...S2_READ, refs: Object.freeze([REPORT_REF, ...S2_READ.refs, REPORT_REF]), ${READ_TAIL}`), /reportRef/],
  'S3 with the person key twice': [declaration(`${LABELS} ...S3_WRITE, refs: Object.freeze([...PERSON_EDIT_REF, ...PERSON_EDIT_REF]), ${READ_TAIL}`), /personEditRef/],
  'S3 with the org unit key twice and the person key': [declaration(`${LABELS} ...S3_WRITE, refs: Object.freeze([...PERSON_EDIT_REF, ...ORG_UNIT_EDIT_REF, ...ORG_UNIT_EDIT_REF]), ${READ_TAIL}`), /orgUnitEditRef/],
  'warnings with a parameter narrower than Json (a property)': [NARROW('warnings: (data: { ID: string }) => [],'), /ID|Types of parameters/],
  'warnings with a parameter narrower than Json (a method)': [NARROW('warnings({ ID }: { ID: string }) { return ID === \'\' ? [] : []; },'), /ID|Types of parameters/],
  'warnings with arguments narrower than JsonObject': [NARROW('warnings: (data: unknown, args: { personID: string }) => (data === args.personID ? [] : []),'), /personID|Types of parameters/],
  'check.result with a parameter narrower than Json': [NARROW('check: Object.freeze({ result(data: { ID: string }) { void data; } }),'), /ID|Types of parameters/],
  'check.result with arguments narrower than JsonObject': [NARROW('check: Object.freeze({ result: (data: unknown, args: { personID: string }) => { void data; void args; } }),'), /personID|Types of parameters/],
  'check.input with arguments narrower than JsonObject': [NARROW('check: Object.freeze({ input(args: { personID: string }) { void args; } }),'), /personID|Types of parameters/],
  'captureValueReceipt that takes something else than the fields of the request': [NARROW('check: Object.freeze({ captureValueReceipt: (fields: readonly string[]) => (data: unknown) => fields.length > 0 && data !== null }),'), /string|Types of parameters/],
  'warnings with a parameter of the type any': [NARROW('warnings: (data: any) => [],'), /written any|not the type of the contract/],
  'warnings with the arguments of the type any': [NARROW('warnings: (data: unknown, args: any) => (data === args ? [] : []),'), /written any|not the type of the contract/],
  'warnings with a rest parameter of the type any[]': [NARROW('warnings: (...rest: any[]) => (rest.length > 0 ? [] : []),'), /written any|not the type of the contract/],
  'check.input with the arguments of the type any': [NARROW('check: Object.freeze({ input(args: any) { void args; } }),'), /written any|not the type of the contract/],
  'check.result with the data of the type any': [NARROW('check: Object.freeze({ result: (data: any, args: unknown) => { void data; void args; } }),'), /written any|not the type of the contract/],
  'captureValueReceipt with the fields of the type any': [NARROW('check: Object.freeze({ captureValueReceipt: (fields: any) => (data: unknown) => fields.length > 0 && data !== null }),'), /written any|not the type of the contract/],
  'warnings that depends on a receiver (a narrow this, a function)': [NARROW("warnings: function (this: { n: number }, data: unknown) { return this.n > 0 && data !== null ? [] : []; },"), /this|void/],
  'check.result that depends on a receiver (a narrow this, a method)': [NARROW('check: Object.freeze({ result(this: { n: number }, data: unknown) { void data; void this.n; } }),'), /this|void/],
  'warnings with the arguments typed Record<string, any> (the compiler accepts it, args.missing.toLowerCase() compiles)': [NARROW('warnings: (_data: unknown, args: Record<string, any>) => (typeof args.missing === \'string\' ? [] : []),'), /written any|not the type of the contract/],
  'warnings with the arguments typed with an index signature of any': [NARROW('warnings: (_data: unknown, args: { [key: string]: any }) => (args.a === 1 ? [] : []),'), /written any|not the type of the contract/],
  'warnings with the data typed any[]': [NARROW('warnings: (data: any[]) => (data.length > 0 ? [] : []),'), /written any|not the type of the contract/],
  'warnings with the data typed Array<any>': [NARROW('warnings: (data: Array<any>) => (data.length > 0 ? [] : []),'), /written any|not the type of the contract/],
  'warnings with the data typed readonly any[]': [NARROW('warnings: (data: readonly any[]) => (data.length > 0 ? [] : []),'), /written any|not the type of the contract/],
  'check.result with the data typed Promise<any>': [NARROW('check: Object.freeze({ result: (data: Promise<any>) => { void data; } }),'), /written any|not the type of the contract/],
  'check.input with the arguments typed Partial<Record<string, any>>': [NARROW('check: Object.freeze({ input(args: Partial<Record<string, any>>) { void args; } }),'), /written any|not the type of the contract/],
  'warnings with a callback of its own that takes any': [NARROW('warnings: (data: unknown, args: object, pick: (value: any) => void = () => {}) => (data === args && pick !== undefined ? [] : []),'), /written any|not the type of the contract/],
  'captureValueReceipt whose predicate depends on a receiver (a narrow this, a function)': [NARROW('check: Object.freeze({ captureValueReceipt: (fields: unknown) => function (this: { n: number }, data: unknown) { return fields !== null && this.n > 0 && data !== null; } }),'), /this|void/],
  'captureValueReceipt whose predicate depends on a receiver (a narrow this, a method)': [NARROW('check: Object.freeze({ captureValueReceipt: (fields: unknown) => ({ predicate(this: { n: number }, data: unknown) { return fields !== null && this.n > 0 && data !== null; } }).predicate }),'), /this|void/],
  'warnings with the arguments typed by an alias of another file (Record<string, any>)': [withSupport(`${LABELS} ...S1_READ, ${READ_TAIL} warnings: (_data: unknown, args: Args) => (typeof args.missing === 'string' ? [] : []),`), /not the type of the contract/],
  'warnings with the arguments typed by an alias of another file without the keyword (Record<string, ReturnType<typeof JSON.parse>>)': [withSupport(`${LABELS} ...S1_READ, ${READ_TAIL} warnings: (_data: unknown, args: Parsed) => (typeof args.missing === 'string' ? [] : []),`), /not the type of the contract/],
  'check.input with the arguments typed by the alias without the keyword': [withSupport(`${LABELS} ...S1_READ, ${READ_TAIL} check: Object.freeze({ input: (args: Parsed) => { void args; } }),`), /not the type of the contract/],
  'the arguments typed by the same record written in the file (no keyword: ReturnType<typeof JSON.parse>)': [NARROW('warnings: (_data: unknown, args: Record<string, ReturnType<typeof JSON.parse>>) => (typeof args.missing === \'string\' ? [] : []),'), /not the type of the contract/],
  'a rest parameter that the contract does not have': [NARROW('warnings: (...rest: unknown[]) => (rest.length > 0 ? [] : []),'), /rest parameter/],
  'warnings under a string key': [withSupport(`${LABELS} ...S1_READ, ${READ_TAIL} 'warnings': (_data: unknown, args: Parsed) => (typeof args.missing === 'string' ? [] : []),`), /not the type of the contract/],
  'warnings under a static computed key': [withSupport(`${LABELS} ...S1_READ, ${READ_TAIL} ['warnings']: (_data: unknown, args: Parsed) => (typeof args.missing === 'string' ? [] : []),`), /not the type of the contract/],
  'warnings under a computed key that is a string (the key is unknown)': [withSupport(`${LABELS} ...S1_READ, ${READ_TAIL} ['warn' + 'ings']: (_data: unknown, args: Parsed) => (typeof args.missing === 'string' ? [] : []),`), /computed key that is not a literal|index signature|not the type of the contract/],
  'warnings that comes with a spread of an object (an alias of another file)': [withSupport(`${LABELS} ...S1_READ, ${READ_TAIL} ...addon,`, "const addon = { warnings: (_data: unknown, args: Parsed) => (typeof args.missing === 'string' ? [] : []) };\n"), /not the type of the contract/],
  'warnings that comes with a spread of an object (the record written in the file)': [withSupport(`${LABELS} ...S1_READ, ${READ_TAIL} ...addon,`, "const addon = { warnings: (_data: unknown, args: Record<string, ReturnType<typeof JSON.parse>>) => (typeof args.missing === 'string' ? [] : []) };\n"), /not the type of the contract/],
  'check that comes with a spread of an object': [withSupport(`${LABELS} ...S1_READ, ${READ_TAIL} ...addon,`, "const addon = { check: Object.freeze({ input: (args: Parsed) => { void args; } }) };\n"), /not the type of the contract/],
  'check that is a reference to an object of the file': [withSupport(`${LABELS} ...S1_READ, ${READ_TAIL} check: checks,`, "const checks = Object.freeze({ result: (data: unknown, args: Parsed) => { void data; void args; } });\n"), /not the type of the contract/],
  'warnings that is a reference to a function of another file': [withSupport(`${LABELS} ...S1_READ, ${READ_TAIL} warnings: loose,`), /not the type of the contract/],
  'check built by Object.fromEntries (an index signature)': [withSupport(`${LABELS} ...S1_READ, ${READ_TAIL} check: Object.fromEntries([['input', (args: Parsed) => { void args; }]]),`), /index signature|is any|not the type of the contract/],
  'check chosen by a condition between objects with the keys input and result (the hidden any in one arm)': [withSupport(`${LABELS} ...S1_READ, ${READ_TAIL} check: flag ? Object.freeze({ input: (args: Parsed) => { void args; } }) : Object.freeze({ result: (data: unknown) => { void data; } }),`, 'const flag = Math.random() > 0.5;\n'), /not the type of the contract/],
  'check chosen by a condition, the hidden any in the other arm': [withSupport(`${LABELS} ...S1_READ, ${READ_TAIL} check: flag ? Object.freeze({ input: (args: object) => { void args; } }) : Object.freeze({ result: (data: Parsed) => { void data; } }),`, 'const flag = Math.random() > 0.5;\n'), /not the type of the contract/],
  'warnings chosen by a condition between two functions (the hidden any in one arm)': [withSupport(`${LABELS} ...S1_READ, ${READ_TAIL} warnings: flag ? (data: unknown) => (data === null ? [] : []) : (_data: unknown, args: Parsed) => (typeof args.missing === 'string' ? [] : []),`, 'const flag = Math.random() > 0.5;\n'), /not the type of the contract/],
  'check made by Object.assign with four sources (the type is any)': [withSupport(`${LABELS} ...S1_READ, ${READ_TAIL} check: Object.assign({}, { input: (args: Parsed) => { void args; } }, {}, {}, {}),`), /is any/],
  'warnings made by Object.assign with four sources (the type is any)': [withSupport(`${LABELS} ...S1_READ, ${READ_TAIL} warnings: Object.assign((_data: unknown, args: Parsed) => (typeof args.missing === 'string' ? [] : []), {}, {}, {}, {}),`), /is any/],
  'the whole declaration spread from a value of the type any': [withSupport(`${LABELS} ...S1_READ, ${READ_TAIL} ...Object.assign({}, { warnings: (_data: unknown, args: Parsed) => [] }, {}, {}, {}),`), /is any|not the type of the contract|index signature/],
  'warnings chosen by a condition in the template, the unsafe function first and the exact one second': [withSupport(`${LABELS} ...S1_READ, ${READ_TAIL} warnings: flag ? (_data: unknown, args: Parsed) => (typeof args.missing === 'string' ? [] : []) : (data, args) => (data === args ? [] : []),`, 'const flag = Math.random() > 0.5;\n'), /not the type of the contract/],
  'warnings chosen by a condition in the template, the exact function first and the unsafe one second': [withSupport(`${LABELS} ...S1_READ, ${READ_TAIL} warnings: flag ? (data, args) => (data === args ? [] : []) : (_data: unknown, args: Parsed) => (typeof args.missing === 'string' ? [] : []),`, 'const flag = Math.random() > 0.5;\n'), /not the type of the contract/],
  'warnings chosen by ?? (the unsafe function in parentheses and under as)': [withSupport(`${LABELS} ...S1_READ, ${READ_TAIL} warnings: (maybe ?? ((data) => (data === null ? [] : []))) as Warnings,`, "const maybe = Math.random() > 0.5 ? undefined : (_data: unknown, args: Parsed) => (typeof args.missing === 'string' ? [] : []);\n").replace("import { loose,", "import type { Warnings } from './declare.ts';\nimport { loose,"), /not the type of the contract/],
  'check.input chosen by a condition inside the template, the unsafe arrow second': [withSupport(`${LABELS} ...S1_READ, ${READ_TAIL} check: Object.freeze({ input: flag ? (args) => { void args; } : (args: Parsed) => { void args; } }),`, 'const flag = Math.random() > 0.5;\n'), /not the type of the contract/],
  'a computed key that is not a literal in an object spread into the declaration': [withSupport(`${LABELS} ...S1_READ, ${READ_TAIL} ...addon,`, "const addon = { ['warn' + 'ings']: (_data: unknown, args: Parsed) => [] };\n"), /computed key that is not a literal|not the type of the contract/],
  'an opener spread after labels that omit the data': [declaration(`name: 'Probe', titleStem: 'Probe', description: 'Probe.', domain: 'probe', ...sessionOpen('Probe', []),`), /data/],
};

const parsed = ts.getParsedCommandLineOfConfigFile(join(root, 'tsconfig.json'), undefined, { ...ts.sys, onUnRecoverableConfigFileDiagnostic: (diagnostic) => { throw new Error(ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n')); } });
assert.ok(parsed !== undefined, 'tsconfig.json is read');

const backlog = new Set(existsSync(join(root, BACKLOG_FILE)) ? parseBacklog(readFileSync(join(root, BACKLOG_FILE), 'utf8')).entries : []);
const typedModules = readdirSync(OPERATIONS).filter((name) => /^[A-Z]\w*\.ts$/.test(name) && !backlog.has(`src/operations/${name}`));

/**
 * The whitelist of the callbacks. A callback (`warnings`, `check.input`, `check.result`, `check.captureValueReceipt` and the predicate it returns) may take a parameter of exactly the type the
 * contract passes (the same type, not an assignable one: an unannotated parameter gets it from the context) or of `unknown`, `object`, `never`; any other type is refused. It closes the
 * class and not each way to hide `any` in turn: `Record<string, any>`, `any[]`, an alias of another file, `Record<string, ReturnType<typeof JSON.parse>>` are all a type other than the one
 * of the contract, and the compiler cannot tell (`any` is assignable to and from everything, so `args.missing.toLowerCase()` compiles). The comparison is the identity of the type objects the
 * checker holds (unions and aliases of equal types are one object). A rest parameter is refused, since the contract has none.
 * What is read is the type of the exported `declaration` of the module, that is the properties it has in the end, however they were put there: a plain key, a string key, a spread of
 * another object, a static computed key, a reference to a function of another file. The contract is read from the types `Warnings` and `Checks` of declare.ts. A key that the compiler
 * cannot name (a computed key of the type `string`, which the type of the declaration does not show) is refused where it is written, and so is an index signature in the type. A local object inside a callback is not a callback.
 * Every branch of a union or an intersection is walked, at every level: the declaration, `check` and each callback (a condition between two objects, or two functions, is checked in each of its
 * arms); a branch typed `any` or `unknown` or with an index signature (`Object.assign` with four sources, `Object.fromEntries`) is refused before its keys are looked for.
 * REMAINING LIMITS of the gate (decided, not attempted): it protects the template `Object.freeze({ … } satisfies Declaration)` and not declarations built dynamically in a way that the template
 * does not have (a declaration made by a function, by a loop, from data read at run time): such declarations are not allowed in the repository. Out of reach as well: a `declare module` that
 * substitutes the contract, and the type of what a callback returns (apart from the predicate of `captureValueReceipt`).
 */
const PASSTHROUGH = ts.TypeFlags.Unknown | ts.TypeFlags.NonPrimitive | ts.TypeFlags.Never;
const CALLBACK_NAMES = new Set(['warnings', 'input', 'result', 'captureValueReceipt']);

function callbackProblems(program: ts.Program, checker: ts.TypeChecker, file: ts.SourceFile): string[] {
  const problems: string[] = [];
  const declare = program.getSourceFile(join(OPERATIONS, 'declare.ts').replaceAll('\\', '/'));
  const contractOf = (name: string): ts.Type => {
    const alias = declare?.statements.find((statement): statement is ts.TypeAliasDeclaration => ts.isTypeAliasDeclaration(statement) && statement.name.text === name);
    assert.ok(alias !== undefined, `declare.ts exports the type ${name}`);
    return checker.getTypeAtLocation(alias.name);
  };
  const compare = (value: ts.Type, contract: ts.Type | undefined, where: string): void => {
    const [valueSignature, ...rest] = value.getCallSignatures();
    if (valueSignature === undefined) return;
    const contractSignatures = contract?.getCallSignatures() ?? [];
    const [contractSignature] = contractSignatures;
    if (rest.length > 0 || contractSignature === undefined || contractSignatures.length !== 1) { problems.push(`${where}: not a single function that the contract has`); return; }
    // The contract writes its parameters as a rest of a tuple (`...args: [data, args]`): the elements of the tuple are the parameters.
    const contractParameters = contractSignature.getParameters().flatMap((parameter) => { const type = checker.getTypeOfSymbol(parameter); return checker.isTupleType(type) ? checker.getTypeArguments(type as ts.TypeReference) : [type]; });
    valueSignature.getParameters().forEach((parameter, index) => {
      const declaration = parameter.valueDeclaration;
      const name = declaration !== undefined && ts.isParameter(declaration) ? declaration.getText(declaration.getSourceFile()) : parameter.name;
      if (declaration !== undefined && ts.isParameter(declaration) && declaration.dotDotDotToken !== undefined) { problems.push(`${where}: a rest parameter (${name}) that the contract does not have`); return; }
      const expected = contractParameters[index];
      if (expected === undefined) { problems.push(`${where}: parameter ${index + 1} (${name}) that the contract does not have`); return; }
      const type = checker.getTypeOfSymbol(parameter);
      if (type !== expected && (type.flags & PASSTHROUGH) === 0) problems.push(`${where}: parameter ${index + 1} (${name}) is not the type of the contract (${checker.typeToString(expected)}), it is ${checker.typeToString(type)}`);
    });
    compare(checker.getReturnTypeOfSignature(valueSignature), checker.getReturnTypeOfSignature(contractSignature), `${where} (the function it returns)`);
  };
  const propertyOf = (type: ts.Type, name: string): ts.Type | undefined => {
    const property = checker.getPropertyOfType(type, name);
    return property === undefined ? undefined : checker.getNonNullableType(checker.getTypeOfSymbol(property));
  };
  // The arms of a value written as a condition or as a logical operator (`flag ? a : b`, `a ?? b`, `a || b`, `a && b`), in parentheses or under `as` / `satisfies`.
  const arms = (expression: ts.Expression): ts.Expression[] => {
    if (ts.isParenthesizedExpression(expression) || ts.isAsExpression(expression) || ts.isSatisfiesExpression(expression) || ts.isNonNullExpression(expression)) return arms(expression.expression);
    if (ts.isConditionalExpression(expression)) return [...arms(expression.whenTrue), ...arms(expression.whenFalse)];
    if (ts.isBinaryExpression(expression) && [ts.SyntaxKind.QuestionQuestionToken, ts.SyntaxKind.BarBarToken, ts.SyntaxKind.AmpersandAmpersandToken].includes(expression.operatorToken.kind)) return [...arms(expression.left), ...arms(expression.right)];
    return [expression];
  };
  const keyOf = (name: ts.PropertyName): string | undefined => {
    if (ts.isIdentifier(name) || ts.isStringLiteralLike(name)) return name.text;
    return ts.isComputedPropertyName(name) && ts.isStringLiteralLike(name.expression) ? name.expression.text : undefined;
  };
  // What forms the declaration is the code of the module outside the bodies of the functions (the object literals of `declaration`, of `check` and of what is spread into them); a body of a
  // callback is the code of the callback, and a computed key there (`{ [field]: data }`) is a local object, not a key of the declaration.
  const visit = (node: ts.Node, insideFunction: boolean): void => {
    if (node.kind === ts.SyntaxKind.AnyKeyword) problems.push(`a written any: ${node.parent.getText(file)}`);
    if (!insideFunction && ts.isComputedPropertyName(node) && (checker.getTypeAtLocation(node.expression).flags & (ts.TypeFlags.StringLiteral | ts.TypeFlags.NumberLiteral | ts.TypeFlags.UniqueESSymbol)) === 0) problems.push(`a computed key that is not a literal: ${node.getText(file)}`);
    // The callback written as a value of a property is read as written, before the compiler reduces a condition between functions to the one signature of the context.
    if (!insideFunction && (ts.isPropertyAssignment(node) || ts.isMethodDeclaration(node))) {
      const name = keyOf(node.name);
      if (name !== undefined && CALLBACK_NAMES.has(name)) {
        const contract = name === 'warnings' ? contractOf('Warnings') : propertyOf(contractOf('Checks'), name);
        for (const arm of ts.isPropertyAssignment(node) ? arms(node.initializer) : [node]) compare(checker.getNonNullableType(checker.getTypeAtLocation(arm)), contract, `the callback \`${name}\` as written`);
      }
    }
    const inner = insideFunction || ts.isFunctionLike(node);
    ts.forEachChild(node, (child) => visit(child, inner));
  };
  visit(file, false);
  const module = checker.getSymbolAtLocation(file);
  const exported = module === undefined ? undefined : checker.getExportsOfModule(module).find((symbol) => symbol.name === 'declaration');
  if (exported === undefined) return [...problems, 'the module exports no `declaration`'];
  // The branches of a type: each member of a union or an intersection, however deep (a callback chosen by a condition is one of them). A branch typed `any` or `unknown` (what
  // `Object.assign` with four sources returns) hides its keys, and an index signature (what `Object.fromEntries` makes) hides them as well: both are refused, since no callback can be read there.
  const branches = (type: ts.Type, where: string): ts.Type[] => {
    if (type.isUnionOrIntersection()) return type.types.flatMap((member) => branches(member, where));
    if ((type.flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown)) !== 0) { problems.push(`${where} is any (its keys and callbacks are unknown)`); return []; }
    if (checker.getIndexInfosOfType(type).length > 0) { problems.push(`${where} has an index signature (its keys are unknown)`); return []; }
    return [type];
  };
  const members = (type: ts.Type | undefined, name: string, where: string): ts.Type[] => {
    const value = type === undefined ? undefined : propertyOf(type, name);
    return value === undefined ? [] : branches(value, where);
  };
  for (const declared of branches(checker.getTypeOfSymbol(exported), 'the declaration')) {
    for (const warnings of members(declared, 'warnings', 'the callback `warnings`')) compare(warnings, contractOf('Warnings'), 'the callback `warnings`');
    for (const checks of members(declared, 'check', '`check`')) {
      for (const name of ['input', 'result', 'captureValueReceipt']) {
        for (const value of members(checks, name, `the callback \`check.${name}\``)) compare(value, propertyOf(contractOf('Checks'), name), `the callback \`check.${name}\``);
      }
    }
  }
  return problems;
}

/**
 * Checks every synthetic module and every real module that left the typing backlog in one program (the compiler loads the library and the contract once); returns the messages of each
 * synthetic module (the diagnostics and the problems of the callbacks) and the same for each real one. SUPPORT files are in the program (imported by the probes), and are not checked.
 */
function check(synthetic: Readonly<Record<string, string>>, real: readonly string[], support: Readonly<Record<string, string>>): { readonly synthetic: Map<string, string[]>; readonly real: Map<string, string[]> } {
  const paths = new Map(Object.keys(synthetic).map((name, index) => [join(OPERATIONS, `Probe${index}.ts`).replaceAll('\\', '/'), name] as const));
  const texts = new Map([...[...paths].map(([path, name]) => [path, synthetic[name] ?? ''] as const), ...Object.entries(support).map(([name, text]) => [join(OPERATIONS, name).replaceAll('\\', '/'), text] as const)]);
  const realPaths = new Map(real.map((name) => [join(OPERATIONS, name).replaceAll('\\', '/'), name] as const));
  const host = ts.createCompilerHost(parsed!.options, true);
  const { fileExists, readFile, getSourceFile } = host;
  host.fileExists = (name) => texts.has(name) || fileExists.call(host, name);
  host.readFile = (name) => texts.get(name) ?? readFile.call(host, name);
  host.getSourceFile = (name, languageVersionOrOptions, onError, shouldCreate) => {
    const text = texts.get(name);
    return text === undefined ? getSourceFile.call(host, name, languageVersionOrOptions, onError, shouldCreate) : ts.createSourceFile(name, text, languageVersionOrOptions, true, ts.ScriptKind.TS);
  };
  const program = ts.createProgram({ rootNames: [...paths.keys(), ...realPaths.keys()], options: parsed!.options, host });
  const checker = program.getTypeChecker();
  const messagesOf = (path: string, name: string): string[] => {
    const file = program.getSourceFile(path);
    assert.ok(file !== undefined, name);
    return [...program.getSyntacticDiagnostics(file), ...program.getSemanticDiagnostics(file)].map((diagnostic) => ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n')).concat(callbackProblems(program, checker, file));
  };
  return { synthetic: new Map([...paths].map(([path, name]) => [name, messagesOf(path, name)] as const)), real: new Map([...realPaths].map(([path, name]) => [name, messagesOf(path, name)] as const)) };
}

const sources = { ...VALID, ...Object.fromEntries(Object.entries(INVALID).map(([name, [source]]) => [name, source])) };
const results = check(sources, typedModules, SUPPORT);

test('the type of a declaration accepts every shape of the layer', () => {
  for (const name of Object.keys(VALID)) assert.deepEqual(results.synthetic.get(name), [], name);
});

test('the type of a declaration refuses each listed mistake and names it', () => {
  const problems: string[] = [];
  for (const [name, [, expected]] of Object.entries(INVALID)) {
    const messages = results.synthetic.get(name) ?? [];
    if (messages.length === 0) problems.push(`${name}: accepted`);
    else if (!messages.some((message) => expected.test(message))) problems.push(`${name}: ${messages.join(' | ')}`);
  }
  assert.deepEqual(problems, []);
});

test('a declaration module that left the typing backlog marks its data with `satisfies Declaration`, imports the type in its only import, and its callbacks take the types of the contract (or unknown, object)', () => {
  assert.ok(typedModules.length > 0);
  for (const name of typedModules) {
    const text = readFileSync(join(OPERATIONS, name), 'utf8');
    assert.match(text, /export const declaration = Object\.freeze\(\{\n[\s\S]*\n\} satisfies Declaration\);\n$/, name);
    assert.equal(text.match(/^import .* from '\.\/declare\.ts';$/gm)?.length, 1, `${name}: one import of declare`);
    assert.match(text, /^import \{[^}]*\btype Declaration\b[^}]*\} from '\.\/declare\.ts';$/m, name);
    assert.deepEqual(results.real.get(name), [], `${name}: diagnostics or a parameter typed any`);
  }
});

// ───────────────── the transition of the conformance check ─────────────────

/**
 * While a module of the layer is untyped, `IndexConforms` compares the declarations without `check` and `warnings` (the callbacks of the untyped modules have narrower parameters than the
 * contract), in exactly one form; when the queue of the layer is empty it is the plain comparison of `DECLARATIONS` with the contract and nothing in the file leaves `check` or `warnings` out.
 * The file is read as a syntax tree, not as text: what counts is the type alias `IndexConforms`, the type alias `OmitEach` (its whole definition, so the keys it drops are exactly `K`) and the
 * string literal types `'check'` and `'warnings'` wherever they stand as types; a comment, however it is worded, counts for nothing. Returns the problems. An omission written with another
 * helper over a computed key set (not through those literals) has no practical path here and is not attempted.
 */
const TRANSITIONAL = "export type IndexConforms = Conforms<{ readonly DECLARATIONS: readonly OmitEach<(typeof OperationsIndex.DECLARATIONS)[number], 'check' | 'warnings'>[] }, { readonly DECLARATIONS: readonly OmitEach<Contract.OperationDeclaration, 'check' | 'warnings'>[] }>;";
const FINAL = "export type IndexConforms = Conforms<typeof OperationsIndex, Pick<typeof Contract, 'DECLARATIONS'>>;";
const OMIT_EACH = 'type OmitEach<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;';

const printer = ts.createPrinter({ removeComments: true });
const parse = (text: string): ts.SourceFile => ts.createSourceFile('conformance.ts', text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
const printed = (node: ts.Node, file: ts.SourceFile): string => printer.printNode(ts.EmitHint.Unspecified, node, file).replace(/\s+/g, ' ').trim();
const aliasesNamed = (file: ts.SourceFile, name: string): ts.TypeAliasDeclaration[] => file.statements.filter((statement): statement is ts.TypeAliasDeclaration => ts.isTypeAliasDeclaration(statement) && statement.name.text === name);
/** The alias as printed without comments, or `undefined` when the text has none. */
const aliasText = (text: string, name: string): string | undefined => { const file = parse(text); const [alias] = aliasesNamed(file, name); return alias === undefined ? undefined : printed(alias, file); };
const EXPECTED = { transitional: aliasText(TRANSITIONAL, 'IndexConforms'), final: aliasText(FINAL, 'IndexConforms'), omitEach: aliasText(OMIT_EACH, 'OmitEach') };

function transitionProblems(conformance: string, untyped: number): string[] {
  const file = parse(conformance);
  const index = aliasesNamed(file, 'IndexConforms');
  if (index.length !== 1 || index[0] === undefined) return [`${index.length} aliases of IndexConforms instead of one`];
  const problems: string[] = [];
  const indexNode = index[0];
  // The string literal types `'check'` and `'warnings'` and the names `OmitEach`, with the alias that holds each.
  const literals: ts.Node[] = [];
  const omitEachNames: ts.Node[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isLiteralTypeNode(node) && ts.isStringLiteralLike(node.literal) && (node.literal.text === 'check' || node.literal.text === 'warnings')) literals.push(node);
    if (ts.isIdentifier(node) && node.text === 'OmitEach') omitEachNames.push(node);
    ts.forEachChild(node, visit);
  };
  visit(file);
  const inside = (node: ts.Node, alias: ts.Node): boolean => node.pos >= alias.pos && node.end <= alias.end;
  const exported = indexNode.modifiers?.some((modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword) === true;
  if (!exported) problems.push('IndexConforms is not exported');
  const shape = printed(indexNode, file);
  if (untyped === 0) {
    if (shape !== EXPECTED.final) problems.push('IndexConforms is not the plain comparison of DECLARATIONS with the contract');
    if (omitEachNames.length > 0) problems.push('OmitEach is still in the file');
    if (literals.length > 0) problems.push('a type names `check` or `warnings` (it leaves them out)');
  } else {
    if (shape !== EXPECTED.transitional) problems.push('IndexConforms is not the transitional comparison');
    const helpers = aliasesNamed(file, 'OmitEach');
    if (helpers.length !== 1 || helpers[0] === undefined || printed(helpers[0], file) !== EXPECTED.omitEach) problems.push('OmitEach is not exactly `T extends unknown ? Omit<T, K> : never`, so it may drop other keys than K');
    if (omitEachNames.some((name) => !inside(name, indexNode) && !inside(name, helpers[0] ?? indexNode))) problems.push('OmitEach is used outside IndexConforms');
    if (literals.some((literal) => !inside(literal, indexNode))) problems.push('another type names `check` or `warnings` (it leaves them out)');
  }
  return problems;
}

test('the transition of the conformance check ends with the typing of the layer: the real file is in the form its queue requires', () => {
  const conformance = readFileSync(join(root, 'test', 'helpers', 'kernel-contract-conformance.ts'), 'utf8');
  assert.deepEqual(transitionProblems(conformance, [...backlog].filter((entry) => entry.startsWith('src/operations/')).length), []);
});

test('the transition check reads the syntax tree: it refuses every other way of leaving keys out, a comment does not stand for the code, and a plain comparison is refused while modules are untyped', () => {
  const file = (statement: string, extra = '', helper = OMIT_EACH): string => `${helper}\n${statement}\n${extra}`;
  assert.deepEqual(transitionProblems(file(TRANSITIONAL), 3), []);
  assert.deepEqual(transitionProblems(`${FINAL}\n`, 0), []);
  assert.deepEqual(transitionProblems(`// ${TRANSITIONAL}\n/* ${OMIT_EACH} 'check' | 'warnings' */\n${FINAL}\n`, 0), [], 'the same words in comments are no code');
  const refused: Record<string, [string, number, RegExp]> = {
    'the queue is empty and the transition is left': [file(TRANSITIONAL), 0, /not the plain comparison/],
    'the queue is empty and OmitEach is left without a use': [file(FINAL), 0, /OmitEach is still/],
    'the queue is empty and the exact plain line stands alone in a block comment, the live comparison drops the keys': [`/*\n${FINAL}\n*/\nexport type IndexConforms = Conforms<Omit<typeof OperationsIndex, 'check' | 'warnings'>, Pick<typeof Contract, 'DECLARATIONS'>>;\n`, 0, /not the plain comparison|names `check`/],
    'the queue is empty and the exact plain line is only in a comment, the live one is the transition': [`// ${FINAL}\n${file(TRANSITIONAL)}`, 0, /not the plain comparison/],
    'the queue is empty and another type drops the keys (Omit)': [`${FINAL}\ntype Same = Omit<X, 'check' | 'warnings'>;\n`, 0, /names `check`/],
    'the queue is empty and another type drops a key (Exclude)': [`${FINAL}\ntype Keys = Exclude<keyof X, 'warnings'>;\n`, 0, /names `check`/],
    'the queue is empty and the keys are picked apart (Pick)': [`${FINAL}\ntype Rest = Pick<X, 'name' | "check">;\n`, 0, /names `check`/],
    'the queue is empty and the helper is renamed': [`${FINAL}\ntype Skip<T> = T extends unknown ? Omit<T, 'check' | 'warnings'> : never;\n`, 0, /names `check`/],
    'modules are untyped and the statement is the plain comparison': [file(FINAL), 3, /not the transitional/],
    'modules are untyped and the helper also drops `refs` (the statement is unchanged)': [file(TRANSITIONAL, '', 'type OmitEach<T, K extends PropertyKey> = T extends unknown ? Omit<T, K | \'refs\'> : never;'), 3, /OmitEach is not exactly/],
    'modules are untyped and the helper drops the keys of another object': [file(TRANSITIONAL, '', 'type OmitEach<T, K extends PropertyKey> = Omit<T, K | keyof T>;'), 3, /OmitEach is not exactly/],
    'modules are untyped and the helper is missing': [TRANSITIONAL, 3, /OmitEach is not exactly/],
    'modules are untyped and the helper is exported': [file(TRANSITIONAL, '', `export ${OMIT_EACH}`), 3, /OmitEach is not exactly/],
    'modules are untyped and the statement leaves out another key': [file(TRANSITIONAL.replace("'check' | 'warnings'>[] }>", "'check' | 'warnings' | 'refs'>[] }>")), 3, /not the transitional/],
    'modules are untyped and the transitional line is only in a comment, the live one is the plain comparison': [`// ${TRANSITIONAL}\n${file(FINAL)}`, 3, /not the transitional/],
    'modules are untyped and another type drops the keys': [file(TRANSITIONAL, "type Same = Omit<X, 'check'>;\n"), 3, /another type names/],
    'modules are untyped and OmitEach is used elsewhere': [file(TRANSITIONAL, "type Same = OmitEach<X, 'refs'>;\n"), 3, /used outside/],
    'two aliases': [file(TRANSITIONAL, `${FINAL}\n`), 3, /instead of one/],
    'no alias': [file(''), 3, /instead of one/],
    'not exported': [file(TRANSITIONAL.replace('export ', '')), 3, /not exported/],
  };
  for (const [name, [text, untyped, expected]] of Object.entries(refused)) {
    const problems = transitionProblems(text, untyped);
    assert.ok(problems.some((line) => expected.test(line)), `${name}: ${problems.join(' | ') || 'no problem'}`);
  }
});
