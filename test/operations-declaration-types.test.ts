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
  'the callbacks of the contract under string keys': declaration(`${LABELS} ...S1_READ, ${READ_TAIL} 'warnings': (data) => (data === null ? [] : []), 'check': Object.freeze({ 'result': (data: unknown) => { void data; } }),`),
  'every callback written as a function literal, in the four positions (an arrow, a function expression, a method; the predicate in a return)': declaration(`${LABELS} ...S1_READ, ${READ_TAIL}
    warnings(data, args) { return data === args ? [] : []; },
    check: Object.freeze({ input: function (args) { void args; }, result: (data, args) => { void data; void args; }, captureValueReceipt(fields) { void fields; return (data) => data !== null; } }),`),
  'a callback under a string literal written as a computed key, and the predicate as an arrow with an expression body': declaration(`${LABELS} ...S1_READ, ${READ_TAIL}
    ['warnings']: (data) => (data === null ? [] : []), check: Object.freeze({ captureValueReceipt: (fields) => (data) => fields.length > 0 && data !== null }),`),
  'a top-level object with a method result, a function that is only a condition and an ?? chain outside the declaration are no callbacks': declaration(`${LABELS} ...S1_READ, ${READ_TAIL}
    warnings: (data) => (normalize(data) && keep ? [] : []),`).replace(HEAD, `${HEAD}const normalize = (value: unknown): boolean => value !== null;\nconst helper = { result(count: number) { return count; } };\nconst keep = (helper.result(1) > 0 ? undefined : normalize) ?? true;\n`),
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
  'warnings with the arguments typed by an alias of another file (Record<string, any>)': [withSupport(`${LABELS} ...S1_READ, ${READ_TAIL} warnings: (_data: unknown, args: Args) => (typeof args.missing === 'string' ? [] : []),`), /not the type of the contract|not written as|spread of something|computed key that is not/],
  'warnings with the arguments typed by an alias of another file without the keyword (Record<string, ReturnType<typeof JSON.parse>>)': [withSupport(`${LABELS} ...S1_READ, ${READ_TAIL} warnings: (_data: unknown, args: Parsed) => (typeof args.missing === 'string' ? [] : []),`), /not the type of the contract|not written as|spread of something|computed key that is not/],
  'check.input with the arguments typed by the alias without the keyword': [withSupport(`${LABELS} ...S1_READ, ${READ_TAIL} check: Object.freeze({ input: (args: Parsed) => { void args; } }),`), /not the type of the contract|not written as|spread of something|computed key that is not/],
  'the arguments typed by the same record written in the file (no keyword: ReturnType<typeof JSON.parse>)': [NARROW('warnings: (_data: unknown, args: Record<string, ReturnType<typeof JSON.parse>>) => (typeof args.missing === \'string\' ? [] : []),'), /not the type of the contract|not written as|spread of something|computed key that is not/],
  'a rest parameter that the contract does not have': [NARROW('warnings: (...rest: unknown[]) => (rest.length > 0 ? [] : []),'), /rest parameter/],
  'warnings under a string key': [withSupport(`${LABELS} ...S1_READ, ${READ_TAIL} 'warnings': (_data: unknown, args: Parsed) => (typeof args.missing === 'string' ? [] : []),`), /not the type of the contract|not written as|spread of something|computed key that is not/],
  'warnings under a static computed key': [withSupport(`${LABELS} ...S1_READ, ${READ_TAIL} ['warnings']: (_data: unknown, args: Parsed) => (typeof args.missing === 'string' ? [] : []),`), /not the type of the contract|not written as|spread of something|computed key that is not/],
  'warnings under a computed key that is a string (the key is unknown)': [withSupport(`${LABELS} ...S1_READ, ${READ_TAIL} ['warn' + 'ings']: (_data: unknown, args: Parsed) => (typeof args.missing === 'string' ? [] : []),`), /spread of something|computed key that is not/],
  'warnings that comes with a spread of an object (an alias of another file)': [withSupport(`${LABELS} ...S1_READ, ${READ_TAIL} ...addon,`, "const addon = { warnings: (_data: unknown, args: Parsed) => (typeof args.missing === 'string' ? [] : []) };\n"), /not the type of the contract|not written as|spread of something|computed key that is not/],
  'warnings that comes with a spread of an object (the record written in the file)': [withSupport(`${LABELS} ...S1_READ, ${READ_TAIL} ...addon,`, "const addon = { warnings: (_data: unknown, args: Record<string, ReturnType<typeof JSON.parse>>) => (typeof args.missing === 'string' ? [] : []) };\n"), /not the type of the contract|not written as|spread of something|computed key that is not/],
  'check that comes with a spread of an object': [withSupport(`${LABELS} ...S1_READ, ${READ_TAIL} ...addon,`, "const addon = { check: Object.freeze({ input: (args: Parsed) => { void args; } }) };\n"), /not the type of the contract|not written as|spread of something|computed key that is not/],
  'check that is a reference to an object of the file': [withSupport(`${LABELS} ...S1_READ, ${READ_TAIL} check: checks,`, "const checks = Object.freeze({ result: (data: unknown, args: Parsed) => { void data; void args; } });\n"), /not the type of the contract|not written as|spread of something|computed key that is not/],
  'warnings that is a reference to a function of another file': [withSupport(`${LABELS} ...S1_READ, ${READ_TAIL} warnings: loose,`), /not the type of the contract|not written as|spread of something|computed key that is not/],
  'check built by Object.fromEntries (an index signature)': [withSupport(`${LABELS} ...S1_READ, ${READ_TAIL} check: Object.fromEntries([['input', (args: Parsed) => { void args; }]]),`), /not written as|spread of something/],
  'check chosen by a condition between objects with the keys input and result (the hidden any in one arm)': [withSupport(`${LABELS} ...S1_READ, ${READ_TAIL} check: flag ? Object.freeze({ input: (args: Parsed) => { void args; } }) : Object.freeze({ result: (data: unknown) => { void data; } }),`, 'const flag = Math.random() > 0.5;\n'), /not the type of the contract|not written as|spread of something|computed key that is not/],
  'check chosen by a condition, the hidden any in the other arm': [withSupport(`${LABELS} ...S1_READ, ${READ_TAIL} check: flag ? Object.freeze({ input: (args: object) => { void args; } }) : Object.freeze({ result: (data: Parsed) => { void data; } }),`, 'const flag = Math.random() > 0.5;\n'), /not the type of the contract|not written as|spread of something|computed key that is not/],
  'warnings chosen by a condition between two functions (the hidden any in one arm)': [withSupport(`${LABELS} ...S1_READ, ${READ_TAIL} warnings: flag ? (data: unknown) => (data === null ? [] : []) : (_data: unknown, args: Parsed) => (typeof args.missing === 'string' ? [] : []),`, 'const flag = Math.random() > 0.5;\n'), /not the type of the contract|not written as|spread of something|computed key that is not/],
  'check made by Object.assign with four sources (the type is any)': [withSupport(`${LABELS} ...S1_READ, ${READ_TAIL} check: Object.assign({}, { input: (args: Parsed) => { void args; } }, {}, {}, {}),`), /not written as|spread of something/],
  'warnings made by Object.assign with four sources (the type is any)': [withSupport(`${LABELS} ...S1_READ, ${READ_TAIL} warnings: Object.assign((_data: unknown, args: Parsed) => (typeof args.missing === 'string' ? [] : []), {}, {}, {}, {}),`), /not written as|spread of something/],
  'the whole declaration spread from a value of the type any': [withSupport(`${LABELS} ...S1_READ, ${READ_TAIL} ...Object.assign({}, { warnings: (_data: unknown, args: Parsed) => [] }, {}, {}, {}),`), /not written as|spread of something/],
  'warnings chosen by a condition in the template, the unsafe function first and the exact one second': [withSupport(`${LABELS} ...S1_READ, ${READ_TAIL} warnings: flag ? (_data: unknown, args: Parsed) => (typeof args.missing === 'string' ? [] : []) : (data, args) => (data === args ? [] : []),`, 'const flag = Math.random() > 0.5;\n'), /not the type of the contract|not written as|spread of something|computed key that is not/],
  'warnings chosen by a condition in the template, the exact function first and the unsafe one second': [withSupport(`${LABELS} ...S1_READ, ${READ_TAIL} warnings: flag ? (data, args) => (data === args ? [] : []) : (_data: unknown, args: Parsed) => (typeof args.missing === 'string' ? [] : []),`, 'const flag = Math.random() > 0.5;\n'), /not the type of the contract|not written as|spread of something|computed key that is not/],
  'warnings chosen by ?? (the unsafe function in parentheses and under as)': [withSupport(`${LABELS} ...S1_READ, ${READ_TAIL} warnings: (maybe ?? ((data) => (data === null ? [] : []))) as Warnings,`, "const maybe = Math.random() > 0.5 ? undefined : (_data: unknown, args: Parsed) => (typeof args.missing === 'string' ? [] : []);\n").replace("import { loose,", "import type { Warnings } from './declare.ts';\nimport { loose,"), /not the type of the contract|not written as|spread of something|computed key that is not/],
  'check.input chosen by a condition inside the template, the unsafe arrow second': [withSupport(`${LABELS} ...S1_READ, ${READ_TAIL} check: Object.freeze({ input: flag ? (args) => { void args; } : (args: Parsed) => { void args; } }),`, 'const flag = Math.random() > 0.5;\n'), /not the type of the contract|not written as|spread of something|computed key that is not/],
  'an object with a computed key that is not a literal, spread into the declaration': [withSupport(`${LABELS} ...S1_READ, ${READ_TAIL} ...addon,`, "const addon = { ['warn' + 'ings']: (_data: unknown, args: Parsed) => [] };\n"), /spread of something/],
  'warnings chosen by a const that holds a condition between the unsafe and the exact function': [withSupport(`${LABELS} ...S1_READ, ${READ_TAIL} warnings: chosen,`, "const flag = Math.random() > 0.5;\nconst unsafe = (_data: unknown, args: Parsed) => (typeof args.missing === 'string' ? [] : []);\nconst exact = (data: unknown) => (data === null ? [] : []);\nconst chosen = flag ? unsafe : exact;\n"), /not written as a function literal/],
  'warnings under the key that is a const holding the string warnings': [withSupport(`${LABELS} ...S1_READ, ${READ_TAIL} [warningKey]: (_data: unknown, args: Parsed) => (typeof args.missing === 'string' ? [] : []),`, "const warningKey = 'warnings';\n"), /computed key that is not a string literal/],
  'a condition inside the predicate that captureValueReceipt returns': [declaration(`${LABELS} ...S1_READ, ${READ_TAIL} check: Object.freeze({ captureValueReceipt(fields) { void fields; return Math.random() > 0.5 ? (data) => data !== null : (data) => data === null; } }),`), /predicate .* not written as a function literal in a return/],
  'the predicate of captureValueReceipt is a reference': [declaration(`${LABELS} ...S1_READ, ${READ_TAIL} check: Object.freeze({ captureValueReceipt(fields) { void fields; return isKnown; } }),`).replace(HEAD, `${HEAD}const isKnown = (data: unknown): boolean => data !== null;\n`), /predicate .* not written as a function literal in a return/],
  'warnings chosen by a condition between two exact functions is refused by its form': [declaration(`${LABELS} ...S1_READ, ${READ_TAIL} warnings: flag ? (data: unknown) => (data === null ? [] : []) : (data: unknown, args: object) => (data === args ? [] : []),`).replace(HEAD, `${HEAD}const flag = Math.random() > 0.5;\n`), /not written as a function literal/],
  'check chosen by a condition between exact objects is refused by its form': [declaration(`${LABELS} ...S1_READ, ${READ_TAIL} check: flag ? Object.freeze({ input: (args: object) => { void args; } }) : Object.freeze({ result: (data: unknown) => { void data; } }),`).replace(HEAD, `${HEAD}const flag = Math.random() > 0.5;\n`), /`check` is not written as an object literal/],
  'warnings that is a call': [declaration(`${LABELS} ...S1_READ, ${READ_TAIL} warnings: make(),`).replace(HEAD, `${HEAD}const make = () => (data: unknown) => (data === null ? [] : []);\n`), /not written as a function literal/],
  'warnings that is a shorthand of a const': [declaration(`${LABELS} ...S1_READ, ${READ_TAIL} warnings,`).replace(HEAD, `${HEAD}const warnings = (data: unknown) => (data === null ? [] : []);\n`), /not written as a function literal/],
  'warnings under satisfies': [declaration(`${LABELS} ...S1_READ, ${READ_TAIL} warnings: ((data: unknown) => (data === null ? [] : [])) satisfies Warnings,`).replace(HEAD, `${HEAD}import type { Warnings } from './declare.ts';\n`), /not written as a function literal/],
  'a spread of an arbitrary object into check': [declaration(`${LABELS} ...S1_READ, ${READ_TAIL} check: Object.freeze({ ...extra }),`).replace(HEAD, `${HEAD}const extra = { input: (args: object) => { void args; } };\n`), /spread in `check`/],
  'a spread of a function that is declared in the module, not in declare.ts': [declaration(`${LABELS} ...S1_READ, ${READ_TAIL} ...more(),`).replace(HEAD, `${HEAD}const more = () => ({ paging: 'none' as const });\n`), /spread of something/],
  'warnings written as a method with the hidden any behind an alias of another file': [withSupport(`${LABELS} ...S1_READ, ${READ_TAIL} warnings(_data: unknown, args: Parsed) { return typeof args.missing === 'string' ? [] : []; },`), /not the type of the contract/],
  'warnings (a function expression) with the hidden any behind an alias of another file': [withSupport(`${LABELS} ...S1_READ, ${READ_TAIL} warnings: function (_data: unknown, args: Parsed) { return typeof args.missing === 'string' ? [] : []; },`), /not the type of the contract/],
  'the predicate with a parameter that is not the type of the contract': [withSupport(`${LABELS} ...S1_READ, ${READ_TAIL} check: Object.freeze({ captureValueReceipt(fields) { void fields; return (data: Parsed) => data !== null; } }),`), /not the type of the contract/],
  'check with __proto__ that brings an inherited result with a parameter outside the whitelist': [withSupport(`${LABELS} ...S1_READ, ${READ_TAIL} check: Object.freeze({ __proto__: { result: (data: Parsed) => { void data; } }, input: (args: object) => { void args; } }),`), /key in `check` that is not one of its callbacks/],
  'check with the key __proto__ as a string': [withSupport(`${LABELS} ...S1_READ, ${READ_TAIL} check: Object.freeze({ '__proto__': { result: (data: Parsed) => { void data; } }, input: (args: object) => { void args; } }),`), /key in `check` that is not one of its callbacks/],
  'check with the key __proto__ as a computed string': [withSupport(`${LABELS} ...S1_READ, ${READ_TAIL} check: Object.freeze({ ['__proto__']: { result: (data: Parsed) => { void data; } }, input: (args: object) => { void args; } }),`), /key in `check` that is not one of its callbacks/],
  'check with the key __proto__ as a shorthand': [declaration(`${LABELS} ...S1_READ, ${READ_TAIL} check: Object.freeze({ __proto__, input: (args: object) => { void args; } }),`).replace(HEAD, `${HEAD}const __proto__ = { result: (data: unknown) => { void data; } };\n`), /key in `check` that is not one of its callbacks/],
  'check with a key of another name': [declaration(`${LABELS} ...S1_READ, ${READ_TAIL} check: Object.freeze({ input: (args: object) => { void args; }, extra: 1 }),`), /key in `check` that is not one of its callbacks|extra/],
  'the declaration with the key __proto__': [withSupport(`${LABELS} ...S1_READ, ${READ_TAIL} __proto__: { warnings: (_data: unknown, args: Parsed) => (typeof args.missing === 'string' ? [] : []) },`), /key `__proto__` in the declaration/],
  'the declaration with the key __proto__ as a string': [withSupport(`${LABELS} ...S1_READ, ${READ_TAIL} '__proto__': { warnings: (_data: unknown, args: Parsed) => (typeof args.missing === 'string' ? [] : []) },`), /key `__proto__` in the declaration/],
  'an opener spread after labels that omit the data': [declaration(`name: 'Probe', titleStem: 'Probe', description: 'Probe.', domain: 'probe', ...sessionOpen('Probe', []),`), /data/],
};

const parsed = ts.getParsedCommandLineOfConfigFile(join(root, 'tsconfig.json'), undefined, { ...ts.sys, onUnRecoverableConfigFileDiagnostic: (diagnostic) => { throw new Error(ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n')); } });
assert.ok(parsed !== undefined, 'tsconfig.json is read');

const backlog = new Set(existsSync(join(root, BACKLOG_FILE)) ? parseBacklog(readFileSync(join(root, BACKLOG_FILE), 'utf8')).entries : []);
const typedModules = readdirSync(OPERATIONS).filter((name) => /^[A-Z]\w*\.ts$/.test(name) && !backlog.has(`src/operations/${name}`));

/**
 * THE FORM OF THE TEMPLATE and the whitelist of the callbacks. The declaration is `export const declaration = Object.freeze({ … } satisfies Declaration)`, and in it the value of each callback
 * (`warnings`, `check.input`, `check.result`, `check.captureValueReceipt`) is written as a function literal (an arrow, a function expression or a method) right in the object literal of the
 * declaration, or of `check` (an object literal, or `Object.freeze` of one), and the predicate that `captureValueReceipt` returns is a function literal in a `return`. Anything else is refused by
 * its form, with the message that names it: a reference (`warnings: chosen`), a condition or a logical operator, a call, a wrapper (`as`, `satisfies`), a shorthand property, a computed key
 * that is not a string literal, and in `check` any spread. A spread in the declaration is allowed for a profile of declare.ts only (`...S1_READ`, `...wire(…)`, `...sessionOpen(…)`: an identifier,
 * or a call of one, that is declared in declare.ts and has no `warnings` or `check`), as every module of the layer writes it. Because the form is fixed, the reading is syntactic and no way of
 * writing a value has to be unfolded; the rest of the module (a helper at the top level, a local object in a body, a function that only serves as a condition) is no callback and is not read.
 * A callback is attached by the literal alone: the declaration is frozen, so it cannot get one later.
 * The parameters of each function literal are compared through the checker with the contract, by the whitelist: exactly the type the contract passes (the same type, not an assignable one: an
 * unannotated parameter gets it from the context) or `unknown`, `object`, `never`; any other type is refused. It closes the class and not each way to hide `any` in turn (`Record<string, any>`,
 * an alias of another file, `Record<string, ReturnType<typeof JSON.parse>>`): the compiler cannot tell, since `any` is assignable to and from everything, so `args.missing.toLowerCase()`
 * compiles. The comparison is the identity of the type objects the checker holds (unions and aliases of equal types are one object). A rest parameter is refused, since the contract has none.
 * The keyword `any` written anywhere in the module is refused as well. The contract is read from the types `Warnings` and `Checks` of declare.ts.
 * REMAINING LIMITS of the gate (decided, not attempted): it protects the template and not declarations built in another way (by a function, a loop, data read at run time): such declarations are
 * not allowed in the repository. Out of reach as well: a `declare module` that substitutes the contract, and the type of what a callback returns (apart from the predicate of
 * `captureValueReceipt`, which is read as a function literal).
 */
const PASSTHROUGH = ts.TypeFlags.Unknown | ts.TypeFlags.NonPrimitive | ts.TypeFlags.Never;
const CHECK_CALLBACKS = ['input', 'result', 'captureValueReceipt'];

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
  const unparenthesized = (expression: ts.Expression): ts.Expression => (ts.isParenthesizedExpression(expression) ? unparenthesized(expression.expression) : expression);
  const isFunctionLiteral = (node: ts.Node): node is ts.ArrowFunction | ts.FunctionExpression => ts.isArrowFunction(node) || ts.isFunctionExpression(node);
  const objectOf = (expression: ts.Expression, wrapper: 'satisfies' | undefined): ts.ObjectLiteralExpression | undefined => {
    const inner = wrapper === 'satisfies' && ts.isSatisfiesExpression(expression) ? expression.expression : expression;
    return ts.isObjectLiteralExpression(inner) ? inner : undefined;
  };
  /** `Object.freeze(<argument>)`: the argument, or `undefined`. */
  const frozen = (expression: ts.Expression): ts.Expression | undefined => (ts.isCallExpression(expression) && expression.arguments.length === 1 && expression.expression.getText(file) === 'Object.freeze' ? expression.arguments[0] : undefined);
  const keyOf = (name: ts.PropertyName): string | undefined => {
    if (ts.isIdentifier(name) || ts.isStringLiteralLike(name)) return name.text;
    return ts.isComputedPropertyName(name) && ts.isStringLiteralLike(name.expression) ? name.expression.text : undefined;
  };
  /** The returns of a function literal (an expression body is its one return), not those of the functions inside it. */
  const returnsOf = (fn: ts.ArrowFunction | ts.FunctionExpression | ts.MethodDeclaration): ts.Expression[] => {
    if (ts.isArrowFunction(fn) && !ts.isBlock(fn.body)) return [fn.body];
    const found: ts.Expression[] = [];
    const walk = (node: ts.Node): void => {
      if (ts.isFunctionLike(node)) return;
      if (ts.isReturnStatement(node) && node.expression !== undefined) found.push(node.expression);
      ts.forEachChild(node, walk);
    };
    if (fn.body !== undefined) ts.forEachChild(fn.body, walk);
    return found;
  };
  /** A callback written in the object literal: the function literal it is, compared with the contract; the problem named by its form otherwise. */
  const callback = (property: ts.ObjectLiteralElementLike, contract: ts.Type | undefined, name: string): void => {
    const where = `the callback \`${name}\``;
    const literal = ts.isMethodDeclaration(property) ? property : ts.isPropertyAssignment(property) && isFunctionLiteral(property.initializer) ? property.initializer : undefined;
    if (literal === undefined) { problems.push(`${where} is not written as a function literal in the declaration (a reference, a condition, a call, a wrapper and a shorthand are refused): ${property.getText(file)}`); return; }
    compare(checker.getTypeAtLocation(literal), contract, where);
    if (!name.endsWith('captureValueReceipt')) return;
    const contractSignature = contract?.getCallSignatures()[0];
    for (const returned of returnsOf(literal)) {
      const predicate = unparenthesized(returned);
      if (!isFunctionLiteral(predicate)) problems.push(`the predicate of ${where} is not written as a function literal in a return: ${returned.getText(file)}`);
      else if (contractSignature !== undefined) compare(checker.getTypeAtLocation(predicate), checker.getReturnTypeOfSignature(contractSignature), `the predicate of ${where}`);
    }
  };
  /** The key of a property of the object literals that form the declaration: a name or a string literal. */
  const keyName = (property: ts.ObjectLiteralElementLike): string | undefined => {
    if (property.name === undefined) return undefined;
    const name = keyOf(property.name);
    if (name === undefined) problems.push(`a computed key that is not a string literal: ${property.name.getText(file)}`);
    return name;
  };
  /** A spread in the declaration is a profile of declare.ts: an identifier or a call of one declared there, with no `warnings` and no `check`. */
  const profile = (expression: ts.Expression): void => {
    const target = ts.isCallExpression(expression) ? expression.expression : expression;
    let symbol = ts.isIdentifier(target) ? checker.getSymbolAtLocation(target) : undefined;
    if (symbol !== undefined && (symbol.flags & ts.SymbolFlags.Alias) !== 0) symbol = checker.getAliasedSymbol(symbol);
    const declarations = symbol?.declarations ?? [];
    if (declarations.length === 0 || !declarations.every((declaration) => declaration.getSourceFile() === declare)) { problems.push(`a spread of something that is not a profile of declare.ts: ${expression.getText(file)}`); return; }
    const type = checker.getTypeAtLocation(expression);
    if (propertyOf(type, 'warnings') !== undefined || propertyOf(type, 'check') !== undefined) problems.push(`a spread of a profile that holds \`warnings\` or \`check\`: ${expression.getText(file)}`);
  };

  const visit = (node: ts.Node): void => {
    if (node.kind === ts.SyntaxKind.AnyKeyword) problems.push(`a written any: ${node.parent.getText(file)}`);
    ts.forEachChild(node, visit);
  };
  visit(file);

  const statement = file.statements.find((candidate): candidate is ts.VariableStatement => ts.isVariableStatement(candidate) && candidate.declarationList.declarations.some((entry) => ts.isIdentifier(entry.name) && entry.name.text === 'declaration'));
  const initializer = statement?.declarationList.declarations[0]?.initializer;
  const argument = initializer === undefined ? undefined : frozen(initializer);
  const literal = argument === undefined ? undefined : objectOf(argument, 'satisfies');
  if (literal === undefined) return [...problems, 'the module does not write `export const declaration = Object.freeze({ … } satisfies Declaration)`'];
  for (const property of literal.properties) {
    if (ts.isSpreadAssignment(property)) { profile(property.expression); continue; }
    const name = keyName(property);
    if (name === '__proto__') problems.push(`the key \`__proto__\` in the declaration (it would put an inherited callback): ${property.getText(file)}`);
    if (name === 'warnings') callback(property, contractOf('Warnings'), 'warnings');
    if (name !== 'check') continue;
    const checks = ts.isPropertyAssignment(property) ? objectOf(frozen(property.initializer) ?? property.initializer, undefined) : undefined;
    if (checks === undefined) { problems.push(`\`check\` is not written as an object literal (or Object.freeze of one) in the declaration: ${property.getText(file)}`); continue; }
    for (const entry of checks.properties) {
      if (ts.isSpreadAssignment(entry)) { problems.push(`a spread in \`check\`: ${entry.getText(file)}`); continue; }
      const entryName = keyName(entry);
      if (entryName === undefined) continue;
      // Only the three callbacks may stand in `check`: a key of another name (`__proto__` above all, which the compiler does not take for an excess key, and which puts an inherited callback that
      // the executor reads without a check of its own) is refused, in whatever way it is written.
      if (!CHECK_CALLBACKS.includes(entryName)) { problems.push(`a key in \`check\` that is not one of its callbacks (${CHECK_CALLBACKS.join(', ')}): ${entry.getText(file)}`); continue; }
      callback(entry, propertyOf(contractOf('Checks'), entryName), `check.${entryName}`);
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

// ───────────────── the transitional cast of the registry ─────────────────

/**
 * While a module of the layer is untyped, `DECLARATIONS` of the index holds the callbacks of the untyped modules (unannotated destructured parameters), which are not the strict
 * `OperationDeclaration` of the contract, and the typed registry (`src/registry.ts`) binds them. The one place where it is narrowed is the argument of `bindOperation` in the registry, written
 * `<x> as OperationDeclaration` (erased, no code) with the marker `// transitional: operations` on the line above. The typed modules are held by `satisfies Declaration` and by `IndexConforms`; the
 * untyped ones are checked by the slice that types them. When the queue of the layer is empty the cast and the marker are forbidden (the types conform and the cast would hide a mistake), as
 * `OmitEach` is. Returns the problems.
 */
const REGISTRY_MARKER = '// transitional: operations';
function registryCastProblems(registry: string, untyped: number): string[] {
  const file = parse(registry);
  const casts: ts.AsExpression[] = [];
  const markerLines: number[] = [];
  const seen = new Set<number>();
  const visit = (node: ts.Node): void => {
    if (ts.isAsExpression(node) && ts.isTypeReferenceNode(node.type) && node.type.typeName.getText(file) === 'OperationDeclaration') casts.push(node);
    for (const range of ts.getLeadingCommentRanges(registry, node.getFullStart()) ?? []) {
      if (seen.has(range.pos)) continue;
      seen.add(range.pos);
      if (registry.slice(range.pos, range.end).startsWith(REGISTRY_MARKER)) markerLines.push(file.getLineAndCharacterOfPosition(range.end).line);
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  const problems: string[] = [];
  if (untyped === 0) {
    if (casts.length > 0) problems.push('the queue of the layer is empty and the registry still casts to OperationDeclaration');
    if (registry.includes('transitional: operations')) problems.push('the queue of the layer is empty and the marker of the transition is still in the file');
    return problems;
  }
  if (casts.length !== 1 || casts[0] === undefined) return [`${casts.length} casts to OperationDeclaration instead of one`];
  const [cast] = casts;
  if (markerLines.length !== 1) problems.push(`${markerLines.length} markers of the transition (a comment \`${REGISTRY_MARKER}\`) instead of one`);
  else if (markerLines[0] !== file.getLineAndCharacterOfPosition(cast.getStart(file)).line - 1) problems.push('the marker is not on the line above the cast');
  if (!ts.isCallExpression(cast.parent) || cast.parent.expression.getText(file) !== 'bindOperation' || cast.parent.arguments[0] !== cast) problems.push('the cast is not the first argument of bindOperation');
  if (ts.isAsExpression(cast.expression)) problems.push('the cast goes through another cast');
  return problems;
}

test('the transitional cast of the registry is in the form the queue of the layer requires, and only in that form', () => {
  const registry = readFileSync(join(root, 'src', 'registry.ts'), 'utf8');
  assert.deepEqual(registryCastProblems(registry, [...backlog].filter((entry) => entry.startsWith('src/operations/')).length), []);
});

test('the transitional cast: the one cast with its marker is accepted while modules are untyped, and every other form is refused (the cast cannot outlive the queue)', () => {
  const body = (cast: string, marker = `${REGISTRY_MARKER} (why)`, gap = ''): string => `function entry(d: D, w: W) {\n  return {\n    ${marker}\n${gap}    operation: bindOperation(${cast}, w),\n  };\n}\n`;
  assert.deepEqual(registryCastProblems(body('d as OperationDeclaration'), 3), []);
  assert.deepEqual(registryCastProblems(body('d', '// the declaration is bound as it is'), 0), []);
  const refused: Record<string, [string, number, RegExp]> = {
    'the queue is empty and the cast stays': [body('d as OperationDeclaration'), 0, /still casts/],
    'the queue is empty and the marker stays without a cast': [body('d'), 0, /marker of the transition is still/],
    'the queue is empty and the marker is in a string': ["const text = 'transitional: operations';\n", 0, /marker of the transition is still/],
    'modules are untyped and there is no cast': [body('d'), 3, /0 casts/],
    'modules are untyped and there are two casts': [`${body('d as OperationDeclaration')}${body('e as OperationDeclaration')}`, 3, /2 casts/],
    'modules are untyped and the marker is missing': [body('d as OperationDeclaration', '// something else'), 3, /0 markers/],
    'modules are untyped and the marker is a string, not a comment': [`const text = '${REGISTRY_MARKER}';\n${body('d as OperationDeclaration', '// something else')}`, 3, /0 markers/],
    'modules are untyped and the marker is not on the line above the cast': [body('d as OperationDeclaration', `${REGISTRY_MARKER} (why)`, '\n'), 3, /not on the line above/],
    'modules are untyped and the cast is not the argument of bindOperation': [`${REGISTRY_MARKER}\nconst x = d as OperationDeclaration;\n`, 3, /not the first argument of bindOperation/],
    'modules are untyped and the cast goes through another type': [body('d as unknown as OperationDeclaration'), 3, /through another cast/],
  };
  for (const [name, [text, untyped, expected]] of Object.entries(refused)) {
    const problems = registryCastProblems(text, untyped);
    assert.ok(problems.some((line) => expected.test(line)), `${name}: ${problems.join(' | ') || 'no problem'}`);
  }
});

// ───────────────── the form of the list of declarations ─────────────────

/**
 * `IndexConforms` compares the type of `DECLARATIONS` with the contract, and that type is inferred from the list. Written as `Object.freeze([A, B, …])` the array is an array of the UNION of the
 * types of its members, and the compiler reduces a union of 156 object types to a few variants that hold the optional fields (`check`, `warnings`) of only part of them: a wrong callback of an
 * operation without a local `satisfies` passed. The tuple `Object.freeze([A, B, …] as const)` keeps every member apart, so every one is compared with the contract (checked by mutating a copy:
 * a wrong `risk`, `check` or `warnings` fails on `IndexConforms`). The problems of the form of the list, read as a syntax tree.
 */
function declarationsFormProblems(indexSource: string): string[] {
  const file = ts.createSourceFile('index.ts', indexSource, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const statements = [...file.statements];
  const statementsOfList = statements.filter((statement): statement is ts.VariableStatement => ts.isVariableStatement(statement) && statement.declarationList.declarations.some((declared) => ts.getNameOfDeclaration(declared)?.getText(file) === 'DECLARATIONS'));
  const lists = statementsOfList.flatMap((statement) => statement.declarationList.declarations.filter((declared) => ts.isIdentifier(declared.name) && declared.name.text === 'DECLARATIONS'));
  const [list] = lists;
  const [statement] = statementsOfList;
  if (lists.length !== 1 || list === undefined || statement === undefined) return [`${lists.length} declarations of DECLARATIONS instead of one`];
  const problems: string[] = [];
  // The list is one exported `const` of its own, without a type of its own: an annotation would replace the inferred type that `IndexConforms` compares.
  if (!(statement.declarationList.flags & ts.NodeFlags.Const) || statement.declarationList.declarations.length !== 1 || statement.modifiers?.some((modifier) => modifier.kind === ts.SyntaxKind.DeclareKeyword) === true || statement.modifiers?.some((modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword) !== true) problems.push('DECLARATIONS is not one `export const` (not `declare`, not `let`, not a list of declarations)');
  if (list.type !== undefined) problems.push('DECLARATIONS has a type annotation, which replaces the inferred type that IndexConforms compares');
  // Nothing else may export, re-export or shadow: `export { x as DECLARATIONS }`, `export *`, a local `Object`, a module augmentation.
  if (statements.some((other) => ts.isExportDeclaration(other) || ts.isExportAssignment(other) || ts.isModuleDeclaration(other))) problems.push('the file has an export declaration, an export assignment or a module declaration besides the list');
  const imported = new Set<string>();
  for (const other of statements) {
    if (!ts.isImportDeclaration(other)) continue;
    const bindings = other.importClause?.namedBindings;
    if (other.importClause?.name !== undefined) imported.add(other.importClause.name.text);
    if (bindings !== undefined && ts.isNamedImports(bindings)) for (const element of bindings.elements) imported.add(element.name.text);
    if (bindings !== undefined && ts.isNamespaceImport(bindings)) imported.add(bindings.name.text);
  }
  if (imported.has('Object')) problems.push('`Object` is imported, so `Object.freeze` is not the built-in one');
  if (statements.some((other) => !ts.isImportDeclaration(other) && other !== statement)) problems.push('the file holds a statement besides the imports and the list (a local `Object`, a helper or a re-assignment)');
  const call = list.initializer;
  if (call === undefined || !ts.isCallExpression(call) || call.expression.getText(file) !== 'Object.freeze' || call.arguments.length !== 1) return [...problems, 'DECLARATIONS is not `Object.freeze(<one argument>)` (no cast, `satisfies`, `!` or brackets around the call)'];
  if (call.typeArguments !== undefined) problems.push('`Object.freeze` has an explicit type argument, which widens the type of the list');
  const [argument] = call.arguments;
  if (argument === undefined || !ts.isAsExpression(argument) || !ts.isTypeReferenceNode(argument.type) || argument.type.typeName.getText(file) !== 'const') return [...problems, 'the list is not a tuple `[ … ] as const` (a plain array loses the optional fields of the declarations in the type)'];
  if (!ts.isArrayLiteralExpression(argument.expression)) return [...problems, '`as const` is not applied to an array literal'];
  if (argument.expression.elements.some((element) => !ts.isIdentifier(element) || !imported.has(element.text))) problems.push('a member of the list is not a plain imported declaration');
  return problems;
}

test('the list of the declarations in index.ts is a tuple `as const`, so IndexConforms compares every declaration, not a reduced union', () => {
  assert.deepEqual(declarationsFormProblems(readFileSync(join(OPERATIONS, 'index.ts'), 'utf8')), []);
  const list = (tail: string, head = 'export const DECLARATIONS', before = '', after = ''): string => `import { declaration as A } from './A.ts';\nimport { declaration as B } from './B.ts';\n${before}${head} = ${tail};\n${after}`;
  assert.deepEqual(declarationsFormProblems(list('Object.freeze([A, B] as const)')), []);
  const refused: Record<string, [string, RegExp]> = {
    'a plain array': [list('Object.freeze([A, B])'), /not a tuple/],
    'a wide annotation': [list('Object.freeze([A, B] as readonly Declaration[])'), /not a tuple/],
    'satisfies instead of as const': [list('Object.freeze([A, B] satisfies readonly Declaration[])'), /not a tuple/],
    'without freeze': [list('[A, B] as const'), /not `Object\.freeze/],
    'a cast of a variable, not a literal': [list('Object.freeze(ALL as const)'), /not applied to an array literal/],
    'a computed member': [list('Object.freeze([A, ...B] as const)'), /not a plain imported/],
    // The forms that widen the type of the list while the tuple stays: the mutation of a wrong `check` or `warnings` then passes `IndexConforms` again.
    'a type annotation of the constant': [list('Object.freeze([A, B] as const)', 'export const DECLARATIONS: readonly Declaration[]'), /type annotation/],
    'an explicit type argument of freeze': [list('Object.freeze<readonly Declaration[]>([A, B] as const)'), /explicit type argument/],
    // The other cheap ways around the form.
    'a cast of the whole call': [list('Object.freeze([A, B] as const) as readonly Declaration[]'), /not `Object\.freeze/],
    'a satisfies of the whole call': [list('Object.freeze([A, B] as const) satisfies readonly Declaration[]'), /not `Object\.freeze/],
    'a non-null of the whole call': [list('Object.freeze([A, B] as const)!'), /not `Object\.freeze/],
    'brackets around the call': [list('(Object.freeze([A, B] as const))'), /not `Object\.freeze/],
    'a let': [list('Object.freeze([A, B] as const)', 'export let DECLARATIONS'), /not one `export const`/],
    'not exported': [list('Object.freeze([A, B] as const)', 'const DECLARATIONS'), /not one `export const`/],
    'a re-export of another list': [list('Object.freeze([A, B] as const)', 'const DECLARATIONS', '', 'export { DECLARATIONS as default };\n'), /export declaration/],
    'a re-export under the name': [list('Object.freeze([A, B] as const)', 'const OTHER', '', 'export { OTHER as DECLARATIONS };\n'), /instead of one/],
    'a star re-export': [list('Object.freeze([A, B] as const)', 'export const DECLARATIONS', '', "export * from './Other.ts';\n"), /export declaration/],
    'a local Object': [list('Object.freeze([A, B] as const)', 'export const DECLARATIONS', 'const Object = { freeze: <T>(value: T): unknown => value };\n'), /besides the imports/],
    'an imported Object': [`import { Object } from './Fake.ts';\n${list('Object.freeze([A, B] as const)')}`, /`Object` is imported/],
    'a local value as a member': [list('Object.freeze([A, C] as const)', 'export const DECLARATIONS', 'const C = { name: 1 };\n'), /besides the imports/],
    'a member that is not imported': [list('Object.freeze([A, C] as const)'), /not a plain imported/],
  };
  for (const [name, [text, expected]] of Object.entries(refused)) {
    const problems = declarationsFormProblems(text);
    assert.ok(problems.some((line) => expected.test(line)), `${name}: ${problems.join(' | ') || 'no problem'}`);
  }
});