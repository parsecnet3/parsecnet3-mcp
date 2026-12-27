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
  'the callbacks take unknown, object and records of unknown': declaration(`${LABELS} ...S1_READ, ${READ_TAIL}
    warnings: (data: unknown, args: Readonly<Record<string, unknown>>) => (data === args ? [] : [{ code: 'c', message: 'm' }]),
    check: Object.freeze({ result: (data: unknown, args: Record<string, unknown>) => { void data; void args; }, input: (args: Readonly<Record<string, unknown>>) => { void args; } }),`),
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
  'warnings with a parameter of the type any': [NARROW('warnings: (data: any) => [],'), /written any|holds any/],
  'warnings with the arguments of the type any': [NARROW('warnings: (data: unknown, args: any) => (data === args ? [] : []),'), /written any|holds any/],
  'warnings with a rest parameter of the type any[]': [NARROW('warnings: (...rest: any[]) => (rest.length > 0 ? [] : []),'), /written any|holds any/],
  'check.input with the arguments of the type any': [NARROW('check: Object.freeze({ input(args: any) { void args; } }),'), /written any|holds any/],
  'check.result with the data of the type any': [NARROW('check: Object.freeze({ result: (data: any, args: unknown) => { void data; void args; } }),'), /written any|holds any/],
  'captureValueReceipt with the fields of the type any': [NARROW('check: Object.freeze({ captureValueReceipt: (fields: any) => (data: unknown) => fields.length > 0 && data !== null }),'), /written any|holds any/],
  'warnings that depends on a receiver (a narrow this, a function)': [NARROW("warnings: function (this: { n: number }, data: unknown) { return this.n > 0 && data !== null ? [] : []; },"), /this|void/],
  'check.result that depends on a receiver (a narrow this, a method)': [NARROW('check: Object.freeze({ result(this: { n: number }, data: unknown) { void data; void this.n; } }),'), /this|void/],
  'warnings with the arguments typed Record<string, any> (the compiler accepts it, args.missing.toLowerCase() compiles)': [NARROW('warnings: (_data: unknown, args: Record<string, any>) => (typeof args.missing === \'string\' ? [] : []),'), /written any|holds any/],
  'warnings with the arguments typed with an index signature of any': [NARROW('warnings: (_data: unknown, args: { [key: string]: any }) => (args.a === 1 ? [] : []),'), /written any|holds any/],
  'warnings with the data typed any[]': [NARROW('warnings: (data: any[]) => (data.length > 0 ? [] : []),'), /written any|holds any/],
  'warnings with the data typed Array<any>': [NARROW('warnings: (data: Array<any>) => (data.length > 0 ? [] : []),'), /written any|holds any/],
  'warnings with the data typed readonly any[]': [NARROW('warnings: (data: readonly any[]) => (data.length > 0 ? [] : []),'), /written any|holds any/],
  'check.result with the data typed Promise<any>': [NARROW('check: Object.freeze({ result: (data: Promise<any>) => { void data; } }),'), /written any|holds any/],
  'check.input with the arguments typed Partial<Record<string, any>>': [NARROW('check: Object.freeze({ input(args: Partial<Record<string, any>>) { void args; } }),'), /written any|holds any/],
  'warnings with a callback of its own that takes any': [NARROW('warnings: (data: unknown, args: object, pick: (value: any) => void = () => {}) => (data === args && pick !== undefined ? [] : []),'), /written any|holds any/],
  'captureValueReceipt whose predicate depends on a receiver (a narrow this, a function)': [NARROW('check: Object.freeze({ captureValueReceipt: (fields: readonly object[]) => function (this: { n: number }, data: unknown) { return fields.length > 0 && this.n > 0 && data !== null; } }),'), /this|void/],
  'captureValueReceipt whose predicate depends on a receiver (a narrow this, a method)': [NARROW('check: Object.freeze({ captureValueReceipt: (fields: readonly object[]) => ({ predicate(this: { n: number }, data: unknown) { return fields.length > 0 && this.n > 0 && data !== null; } }).predicate }),'), /this|void/],
  'an opener spread after labels that omit the data': [declaration(`name: 'Probe', titleStem: 'Probe', description: 'Probe.', domain: 'probe', ...sessionOpen('Probe', []),`), /data/],
};

const parsed = ts.getParsedCommandLineOfConfigFile(join(root, 'tsconfig.json'), undefined, { ...ts.sys, onUnRecoverableConfigFileDiagnostic: (diagnostic) => { throw new Error(ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n')); } });
assert.ok(parsed !== undefined, 'tsconfig.json is read');

const backlog = new Set(existsSync(join(root, BACKLOG_FILE)) ? parseBacklog(readFileSync(join(root, BACKLOG_FILE), 'utf8')).entries : []);
const typedModules = readdirSync(OPERATIONS).filter((name) => /^[A-Z]\w*\.ts$/.test(name) && !backlog.has(`src/operations/${name}`));

/**
 * Does the type hold `any` at any depth? The type of a callback cannot refuse it: `any` is assignable to and from everything, so `(data: any) => …` and `(args: Record<string, any>) => …`
 * satisfy every contract, and `args.missing.toLowerCase()` compiles. The walk goes through the aliases' arguments, the members of a union or an intersection, the arguments of a generic
 * reference (`any[]`, `Array<any>`, `Promise<any>`), and the properties, the index signatures and the call signatures (parameters and result) of the object types written in a project file;
 * the members of a type of the standard library are not entered (its interfaces hold `any` of their own), only the arguments they are given. A set of the types seen ends a cycle (`Json`).
 */
function holdsAny(program: ts.Program, checker: ts.TypeChecker, type: ts.Type, seen = new Set<ts.Type>()): boolean {
  if (seen.has(type)) return false;
  seen.add(type);
  if ((type.flags & ts.TypeFlags.Any) !== 0) return true;
  const inner = (next: ts.Type): boolean => holdsAny(program, checker, next, seen);
  if (type.aliasTypeArguments?.some(inner) === true) return true;
  if (type.isUnionOrIntersection()) return type.types.some(inner);
  if ((type.flags & ts.TypeFlags.Object) === 0) return false;
  if (((type as ts.ObjectType).objectFlags & ts.ObjectFlags.Reference) !== 0 && checker.getTypeArguments(type as ts.TypeReference).some(inner)) return true;
  if (type.symbol?.declarations?.some((declaration) => program.isSourceFileDefaultLibrary(declaration.getSourceFile())) === true) return false;
  if (checker.getIndexInfosOfType(type).some((info) => inner(info.type))) return true;
  if (checker.getPropertiesOfType(type).some((property) => property.valueDeclaration !== undefined && inner(checker.getTypeOfSymbolAtLocation(property, property.valueDeclaration)))) return true;
  return type.getCallSignatures().some((signature) => inner(signature.getReturnType()) || signature.getParameters().some((parameter) => parameter.valueDeclaration !== undefined && inner(checker.getTypeOfSymbolAtLocation(parameter, parameter.valueDeclaration))));
}

/**
 * Where a callback of `check` or `warnings` (or any function of the module) is typed `any`: (1) the keyword `any` written anywhere in the module, in the annotation of a parameter in any
 * position (`Record<string, any>`, `any[]`, `Array<any>`, `{ [k: string]: any }`, `Promise<any>`) or in an alias of the module; (2) the type of a parameter, written or given by the context,
 * that holds `any` through the checker (an `any` that reaches it by a type that is not written there). The first is exact and the second is the net under it.
 * Left alone: an `any` behind a type of the standard library that the project does not instantiate with it, and a cast, which the typing gates refuse in their own place.
 */
function anyParameters(program: ts.Program, checker: ts.TypeChecker, file: ts.SourceFile): string[] {
  const found: string[] = [];
  const visit = (node: ts.Node): void => {
    if (node.kind === ts.SyntaxKind.AnyKeyword) found.push(`a written any: ${node.parent.getText(file)}`);
    if (ts.isParameter(node) && holdsAny(program, checker, checker.getTypeAtLocation(node))) found.push(`a callback parameter holds any: ${node.getText(file)}`);
    ts.forEachChild(node, visit);
  };
  visit(file);
  return found;
}

/**
 * Checks every synthetic module and every real module that left the typing backlog in one program (the compiler loads the library and the contract once); returns the messages of each
 * synthetic module (the diagnostics and the parameters typed `any`) and the same for each real one.
 */
function check(synthetic: Readonly<Record<string, string>>, real: readonly string[]): { readonly synthetic: Map<string, string[]>; readonly real: Map<string, string[]> } {
  const paths = new Map(Object.keys(synthetic).map((name, index) => [join(OPERATIONS, `Probe${index}.ts`).replaceAll('\\', '/'), name] as const));
  const texts = new Map([...paths].map(([path, name]) => [path, synthetic[name] ?? ''] as const));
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
    return [...program.getSyntacticDiagnostics(file), ...program.getSemanticDiagnostics(file)].map((diagnostic) => ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n')).concat(anyParameters(program, checker, file));
  };
  return { synthetic: new Map([...paths].map(([path, name]) => [name, messagesOf(path, name)] as const)), real: new Map([...realPaths].map(([path, name]) => [name, messagesOf(path, name)] as const)) };
}

const sources = { ...VALID, ...Object.fromEntries(Object.entries(INVALID).map(([name, [source]]) => [name, source])) };
const results = check(sources, typedModules);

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

test('a declaration module that left the typing backlog marks its data with `satisfies Declaration`, imports the type in its only import, and has no callback parameter typed `any`', () => {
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
