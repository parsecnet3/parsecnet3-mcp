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
  'the callbacks take what the contract passes or something wider': declaration(`${LABELS} ...S1_READ, ${READ_TAIL}
    warnings: (data: unknown, args: object) => (data === args ? [] : [{ code: 'c', message: 'm' }]),
    check: Object.freeze({ input: (args: object) => { void args; }, result: (data: unknown, args: unknown) => { void data; void args; }, captureValueReceipt: (fields: readonly object[]) => (data: unknown) => fields.length > 0 && data !== null }),`),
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
  'an opener spread after labels that omit the data': [declaration(`name: 'Probe', titleStem: 'Probe', description: 'Probe.', domain: 'probe', ...sessionOpen('Probe', []),`), /data/],
};

const parsed = ts.getParsedCommandLineOfConfigFile(join(root, 'tsconfig.json'), undefined, { ...ts.sys, onUnRecoverableConfigFileDiagnostic: (diagnostic) => { throw new Error(ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n')); } });
assert.ok(parsed !== undefined, 'tsconfig.json is read');

/** Checks every synthetic module in one program (the compiler loads the library and the contract once); returns the messages of each one. */
function check(sources: Readonly<Record<string, string>>): Map<string, string[]> {
  const paths = new Map(Object.keys(sources).map((name, index) => [join(OPERATIONS, `Probe${index}.ts`).replaceAll('\\', '/'), name] as const));
  const texts = new Map([...paths].map(([path, name]) => [path, sources[name] ?? ''] as const));
  const host = ts.createCompilerHost(parsed!.options, true);
  const { fileExists, readFile, getSourceFile } = host;
  host.fileExists = (name) => texts.has(name) || fileExists.call(host, name);
  host.readFile = (name) => texts.get(name) ?? readFile.call(host, name);
  host.getSourceFile = (name, languageVersionOrOptions, onError, shouldCreate) => {
    const text = texts.get(name);
    return text === undefined ? getSourceFile.call(host, name, languageVersionOrOptions, onError, shouldCreate) : ts.createSourceFile(name, text, languageVersionOrOptions, true, ts.ScriptKind.TS);
  };
  const program = ts.createProgram({ rootNames: [...paths.keys()], options: parsed!.options, host });
  const found = new Map<string, string[]>();
  for (const [path, name] of paths) {
    const file = program.getSourceFile(path);
    assert.ok(file !== undefined, name);
    found.set(name, [...program.getSyntacticDiagnostics(file), ...program.getSemanticDiagnostics(file)].map((diagnostic) => ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n')));
  }
  return found;
}

const sources = { ...VALID, ...Object.fromEntries(Object.entries(INVALID).map(([name, [source]]) => [name, source])) };
const results = check(sources);

test('the type of a declaration accepts every shape of the layer', () => {
  for (const name of Object.keys(VALID)) assert.deepEqual(results.get(name), [], name);
});

test('the type of a declaration refuses each listed mistake and names it', () => {
  const problems: string[] = [];
  for (const [name, [, expected]] of Object.entries(INVALID)) {
    const messages = results.get(name) ?? [];
    if (messages.length === 0) problems.push(`${name}: accepted`);
    else if (!messages.some((message) => expected.test(message))) problems.push(`${name}: ${messages.join(' | ')}`);
  }
  assert.deepEqual(problems, []);
});

const backlog = new Set(existsSync(join(root, BACKLOG_FILE)) ? parseBacklog(readFileSync(join(root, BACKLOG_FILE), 'utf8')).entries : []);
const typedModules = readdirSync(OPERATIONS).filter((name) => /^[A-Z]\w*\.ts$/.test(name) && !backlog.has(`src/operations/${name}`));

test('a declaration module that left the typing backlog marks its data with `satisfies Declaration` and imports the type in its only import', () => {
  assert.ok(typedModules.length > 0);
  for (const name of typedModules) {
    const text = readFileSync(join(OPERATIONS, name), 'utf8');
    assert.match(text, /export const declaration = Object\.freeze\(\{\n[\s\S]*\n\} satisfies Declaration\);\n$/, name);
    assert.equal(text.match(/^import .* from '\.\/declare\.ts';$/gm)?.length, 1, `${name}: one import of declare`);
    assert.match(text, /^import \{[^}]*\btype Declaration\b[^}]*\} from '\.\/declare\.ts';$/m, name);
  }
});

/**
 * The transition of the conformance check: while a module of the layer is untyped, `IndexConforms` compares the declarations without `check` and `warnings` (the callbacks of the untyped modules
 * have narrower parameters than the contract), and it does so in exactly one form; when the queue of the layer is empty it is the plain comparison of `DECLARATIONS` with the contract, and nothing
 * in the file leaves `check` or `warnings` out in another way (`Omit`, `Exclude`, `Extract`, `Pick` and any helper over those keys). Returns the problems.
 */
const TRANSITIONAL = "export type IndexConforms = Conforms<{ readonly DECLARATIONS: readonly OmitEach<(typeof OperationsIndex.DECLARATIONS)[number], 'check' | 'warnings'>[] }, { readonly DECLARATIONS: readonly OmitEach<Contract.OperationDeclaration, 'check' | 'warnings'>[] }>;";
const FINAL = "export type IndexConforms = Conforms<typeof OperationsIndex, Pick<typeof Contract, 'DECLARATIONS'>>;";
function transitionProblems(conformance: string, untyped: number): string[] {
  const problems: string[] = [];
  const statements = conformance.match(/^export type IndexConforms = .*;$/gm) ?? [];
  if (statements.length !== 1) return [`${statements.length} statements of IndexConforms instead of one`];
  const leavesOut = /\b(?:Omit\w*|Exclude|Extract|Pick)\s*<[^;\n]*['"](?:check|warnings)['"]/;
  if (untyped === 0) {
    if (statements[0] !== FINAL) problems.push('IndexConforms is not the plain comparison of DECLARATIONS with the contract');
    if (/\bOmitEach\b/.test(conformance)) problems.push('OmitEach is still in the file');
    if (leavesOut.test(conformance)) problems.push('a type leaves `check` or `warnings` out');
  } else {
    if (statements[0] !== TRANSITIONAL) problems.push('IndexConforms is not the transitional comparison');
    const uses = conformance.match(/\bOmitEach<[^;\n]*?, ('[^']*'(?: \| '[^']*')*)>/g) ?? [];
    if (uses.some((use) => !use.endsWith(", 'check' | 'warnings'>"))) problems.push('OmitEach leaves out other keys than `check` and `warnings`');
    const others = conformance.split('\n').filter((line) => leavesOut.test(line) && !line.includes('OmitEach<') && !line.startsWith('//') && !line.startsWith('/**'));
    if (others.length > 0) problems.push(`another type leaves \`check\` or \`warnings\` out: ${others.join(' | ')}`);
  }
  return problems;
}

test('the transition of the conformance check ends with the typing of the layer: the real file is in the form its queue requires', () => {
  const conformance = readFileSync(join(root, 'test', 'helpers', 'kernel-contract-conformance.ts'), 'utf8');
  assert.deepEqual(transitionProblems(conformance, [...backlog].filter((entry) => entry.startsWith('src/operations/')).length), []);
});

test('the transition check refuses every other way of leaving `check` and `warnings` out, and a plain comparison while modules are untyped', () => {
  const file = (statement: string, extra = ''): string => `type OmitEach<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;\n${statement}\n${extra}`;
  assert.deepEqual(transitionProblems(file(TRANSITIONAL), 3), []);
  assert.deepEqual(transitionProblems(`${FINAL}\n`, 0), []);
  const refused: Record<string, [string, number, RegExp]> = {
    'the queue is empty and the transition is left': [file(TRANSITIONAL), 0, /not the plain comparison|OmitEach is still/],
    'the queue is empty and another type drops the keys (Omit)': [`${FINAL}\ntype Same = Omit<X, 'check' | 'warnings'>;\n`, 0, /leaves `check`/],
    'the queue is empty and another type drops a key (Exclude)': [`${FINAL}\ntype Keys = Exclude<keyof X, 'warnings'>;\n`, 0, /leaves `check`/],
    'the queue is empty and the keys are picked apart (Pick)': [`${FINAL}\ntype Rest = Pick<X, 'name' | "check">;\n`, 0, /leaves `check`/],
    'the queue is empty and the statement drops the keys another way': [`export type IndexConforms = Conforms<Omit<typeof OperationsIndex, 'check'>, Pick<typeof Contract, 'DECLARATIONS'>>;\n`, 0, /not the plain comparison/],
    'the queue is empty and the helper is renamed': [`${FINAL}\ntype Skip<T> = T extends unknown ? Omit<T, 'check' | 'warnings'> : never;\n`, 0, /leaves `check`/],
    'modules are untyped and the statement is the plain comparison': [file(FINAL), 3, /not the transitional/],
    'modules are untyped and the helper leaves out another key': [file(TRANSITIONAL.replace("'check' | 'warnings'>[] }>", "'check' | 'warnings' | 'refs'>[] }>")), 3, /not the transitional|other keys/],
    'modules are untyped and another type drops the keys': [file(TRANSITIONAL, "type Same = Omit<X, 'check'>;\n"), 3, /another type leaves/],
    'two statements': [file(TRANSITIONAL, `${FINAL}\n`), 3, /instead of one/],
    'no statement': [file(''), 3, /instead of one/],
  };
  for (const [name, [text, untyped, expected]] of Object.entries(refused)) {
    const problems = transitionProblems(text, untyped);
    assert.ok(problems.some((line) => expected.test(line)), `${name}: ${problems.join(' | ') || 'no problem'}`);
  }
});
