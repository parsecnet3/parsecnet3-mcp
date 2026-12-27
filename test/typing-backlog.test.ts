// The typing backlog: `typing-backlog.txt` names, one exact path per line, the `.ts` files that are still untyped JavaScript. Nothing may hide in it by accident:
// the list has a strict format (no mask, so a new file is never covered), names existing files only, no listed file switches the checker off with a directive, every
// `.ts` file outside the list is part of the TypeScript program, and the type check (scripts/lib/typecheck.ts) reports every diagnostic of such a file, whoever imports it.
// The list only shrinks (a ratchet): a slice that types its files removes them from the list; `typing-backlog.initial.txt` is the snapshot of the first list, no slice edits it, its
// SHA-256 is pinned below (and in the driver), and the list must be a subset of it, so a file can be neither added to the list nor swapped for another one without a visible change.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { globSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { BACKLOG_FILE, INITIAL_BACKLOG_FILE, INITIAL_BACKLOG_SHA256, parseBacklog, posixPath, runTypecheck } from '../scripts/lib/typecheck.ts';
import { withTempTree } from './helpers/temp-tree.ts';

const root = fileURLToPath(new URL('../', import.meta.url));
const TSC = join(root, 'node_modules', 'typescript', 'bin', 'tsc');

/** Files that were typed before the rename slice, and the files of the check itself; they must stay outside the list. */
const ALWAYS_TYPED: readonly string[] = [
  'scripts/check-backlog-ratchet.ts', 'scripts/check-dependency-policy.ts', 'scripts/lib/dependency-policy.ts', 'scripts/lib/source-files.ts', 'scripts/lib/typecheck.ts', 'scripts/typecheck.ts',
  'test/audit-typescript.test.ts', 'test/backlog-ratchet.test.ts', 'test/dependency-policy.test.ts', 'test/helpers/source-gates.ts', 'test/helpers/temp-tree.ts',
  'test/implementation-matrix-sources.test.ts', 'test/kernel-doubles-hook.test.ts', 'test/kernel-stdio-typescript-entry.test.ts',
  'test/source-files.test.ts', 'test/source-gates.test.ts', 'test/temp-tree.test.ts', 'test/test-contours.test.ts', 'test/typing-backlog.test.ts',
];

/** The pinned SHA-256 of typing-backlog.initial.txt and its number of entries: changing the snapshot means changing these two lines, which a review sees. */
const INITIAL_SHA256 = 'c469ddb97504036788ce0ea5e231c22ad15291a10e603938429d88053a8b3220';
const INITIAL_COUNT = 542;

const DIRECTIVES = /@ts-(?:nocheck|ignore|expect-error)\b/;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

const tsconfigText = readFileSync(join(root, 'tsconfig.json'), 'utf8');
const config: unknown = JSON.parse(tsconfigText);
assert.ok(isRecord(config), 'tsconfig.json is an object');
const options = config['compilerOptions'];
assert.ok(isRecord(options), 'compilerOptions is an object');
const include: unknown = config['include'];
assert.ok(Array.isArray(include), 'include is a list');
const patterns: string[] = include.map((pattern: unknown) => String(pattern));

/** Regular files below a folder that the patterns match, as `/`-separated paths relative to it, sorted. */
function filesOf(folder: string, list: readonly string[]): string[] {
  return list.flatMap((pattern) => globSync(pattern, { cwd: folder })).map(posixPath).filter((path) => statSync(join(folder, path)).isFile()).sort();
}

const backlogText = readFileSync(join(root, BACKLOG_FILE), 'utf8');
const backlog = parseBacklog(backlogText);
const listed = new Set(backlog.entries);

test('tsconfig.json keeps the strict options, has no exclude, and the include patterns are the final ones', () => {
  assert.equal(options['strict'], true);
  assert.equal(options['skipLibCheck'], false);
  assert.equal(options['allowJs'], false);
  assert.equal(Object.hasOwn(config, 'exclude'), false, 'the backlog is typing-backlog.txt, not a mask in tsconfig.json');
  assert.deepEqual(patterns, ['src/**/*.ts', 'test/**/*.ts', 'acceptance/**/*.ts', 'scripts/**/*.ts', 'contracts/**/*.d.mts']);
});

test('the list has the strict format and names only existing .ts files of the project (exact names)', () => {
  assert.deepEqual(backlog.problems, []);
  // An empty list is allowed: the slice that types the last file empties the list, and the next one (the final slice) deletes the driver, the list, the snapshot and this test.
  const files = new Set(filesOf(root, patterns));
  assert.deepEqual(backlog.entries.filter((entry) => !files.has(entry)), [], 'every entry is a file that the include patterns find');
});

test('the format check rejects a mask, a blank line, a comment, a duplicate, an unsorted list, a path outside the areas and a missing final line feed', () => {
  assert.deepEqual(parseBacklog('').problems, []);
  assert.deepEqual(parseBacklog('src/a.ts\nsrc/b.ts\n').problems, []);
  const bad: Record<string, string> = {
    'a mask': 'src/*.ts\n', 'a recursive mask': 'src/**\n', 'a brace': 'src/{a,b}.ts\n', 'a negation': '!src/a.ts\n', 'a character class': 'src/[a].ts\n',
    'a blank line': 'src/a.ts\n\nsrc/b.ts\n', 'a comment': '# untyped\nsrc/a.ts\n', 'a duplicate': 'src/a.ts\nsrc/a.ts\n', 'an unsorted list': 'src/b.ts\nsrc/a.ts\n',
    'a backslash': 'src\\a.ts\n', 'outside the areas': 'tools/a.ts\n', 'a declaration file': 'src/a.d.ts\n', 'a JavaScript file': 'src/a.mjs\n',
    'a missing final line feed': 'src/a.ts', 'a carriage return': 'src/a.ts\r\n', 'a trailing space': 'src/a.ts \n',
  };
  for (const [name, text] of Object.entries(bad)) assert.notDeepEqual(parseBacklog(text).problems, [], name);
});

test('no file of the list turns the checker off with a directive', () => {
  const offenders = backlog.entries.filter((file) => DIRECTIVES.test(readFileSync(join(root, file), 'utf8')));
  assert.deepEqual(offenders, [], 'ts-nocheck, ts-ignore and ts-expect-error are not used');
});

test('the files that were typed before the rename slice, the files of the check and this test are not in the list', () => {
  for (const file of ALWAYS_TYPED) {
    assert.equal(statSync(join(root, file)).isFile(), true, `${file}: exists`);
    assert.equal(listed.has(file), false, `${file}: is typed and must stay checked`);
  }
});

const initialBytes = readFileSync(join(root, INITIAL_BACKLOG_FILE));
const initial = parseBacklog(initialBytes.toString('utf8'), INITIAL_BACKLOG_FILE);

test('the snapshot of the first list is unchanged: its SHA-256 and its number of entries are the pinned ones, in the test and in the driver', () => {
  assert.equal(createHash('sha256').update(initialBytes).digest('hex'), INITIAL_SHA256, 'typing-backlog.initial.txt is never edited');
  assert.equal(INITIAL_BACKLOG_SHA256, INITIAL_SHA256, 'the constant of the driver is the pinned one');
  assert.deepEqual(initial.problems, []);
  assert.equal(initial.entries.length, INITIAL_COUNT);
});

test('the list is a subset of the snapshot and has no more entries than it: nothing is added, nothing is swapped', () => {
  const known = new Set(initial.entries);
  assert.deepEqual(backlog.entries.filter((entry) => !known.has(entry)), [], 'entries that are not in typing-backlog.initial.txt');
  assert.ok(backlog.entries.length <= INITIAL_COUNT, `${backlog.entries.length} entries`);
});

test('the guarded files (typed before the rename slice, the check itself) are in neither the list nor the snapshot', () => {
  const known = new Set(initial.entries);
  for (const file of ALWAYS_TYPED) assert.equal(known.has(file) || listed.has(file), false, `${file}: must stay checked`);
});

/** The project files (as `/`-separated paths relative to the root of the tree) that `tsc --listFilesOnly` puts into the program of the tree. */
function programFiles(tree: string): Set<string> {
  const compiler = spawnSync(process.execPath, [TSC, '--listFilesOnly', '-p', join(tree, 'tsconfig.json')], { cwd: tree, encoding: 'utf8', timeout: 240_000 });
  assert.equal(compiler.status, 0, `${compiler.stdout}${compiler.stderr}`);
  const files = compiler.stdout.split(/\r?\n/).filter((line) => line.length > 0).map((line) => posixPath(relative(tree, line)));
  return new Set(files.filter((file) => !file.startsWith('..') && !file.startsWith('node_modules/')));
}

test('every included .ts file outside the list is part of the TypeScript program', () => {
  const inProgram = programFiles(root);
  const outside = filesOf(root, patterns).filter((file) => !listed.has(file));
  for (const file of ALWAYS_TYPED) assert.ok(outside.includes(file), `${file}: is checked`);
  assert.deepEqual(outside.filter((file) => !inProgram.has(file)), [], 'a file outside the list is missing from the program');
});

// A synthetic tree in a temporary folder of its own (the real tree is never touched). It has no node_modules: the compiler is the one of this process, the node types are not
// needed by the synthetic files, so `types` is empty; every other option is the real one.
const syntheticConfig = `${JSON.stringify({ ...config, compilerOptions: { ...options, types: [] } }, null, 2)}\n`;
const OK = 'export const ok: number = 1;\n';
const BAD = "export const bad: number = 'not a number';\n";
const LEGACY = "export const legacy: number = 'untyped code that still fails';\n";
const TYPED_TEST = "import { ok } from '../src/ok.ts';\nexport const typed: number = ok;\n";

const listText = (entries: readonly string[]): string => (entries.length === 0 ? '' : `${entries.join('\n')}\n`);
const sha256 = (text: string): string => createHash('sha256').update(text).digest('hex');

/** The synthetic tree. Unless the caller says otherwise the snapshot is the list plus `src/legacy.ts`, so the entries under test are known to it. */
function tree(extra: Record<string, string>, entries: readonly string[] = ['src/legacy.ts'], snapshot: readonly string[] = [...new Set([...entries, 'src/legacy.ts'])].sort()): Record<string, string> {
  return { 'package.json': '{ "type": "module" }\n', 'tsconfig.json': syntheticConfig, [BACKLOG_FILE]: listText(entries), [INITIAL_BACKLOG_FILE]: listText(snapshot), 'src/ok.ts': OK, 'src/legacy.ts': LEGACY, 'test/typed.test.ts': TYPED_TEST, ...extra };
}
/** The check of a tree against the hash of ITS snapshot (the synthetic one), unless the caller names the hash that the driver must expect. */
const check = (files: Record<string, string>, expected: string = sha256(files[INITIAL_BACKLOG_FILE] ?? '')): ReturnType<typeof runTypecheck> => withTempTree(files, (folder) => runTypecheck(folder, ts, expected), 'pn3-typecheck-');

test('a clean synthetic tree passes and the diagnostics of the listed file are counted, not reported', () => {
  const result = check(tree({}));
  assert.equal(result.code, 0, result.stderr);
  assert.equal(result.stderr, '');
  assert.match(result.stdout, /^typecheck: 2 files checked, 0 errors; not reported: 1 diagnostics in 1 files of the typing backlog\n$/);
});

test('a new unlisted file with a type error is reported, though no file imports it', () => {
  const result = check(tree({ 'src/x.ts': BAD }));
  assert.equal(result.code, 1);
  assert.match(result.stderr, /src\/x\.ts\(1,\d+\): error TS2322/);
});

test('the same new file imported by a typed test is still reported, and its error is not hidden by the import', () => {
  const result = check(tree({ 'src/x.ts': BAD, 'test/typed.test.ts': `${TYPED_TEST}import { bad } from '../src/x.ts';\nexport const again: number = bad;\n` }));
  assert.equal(result.code, 1);
  assert.match(result.stderr, /src\/x\.ts\(1,\d+\): error TS2322/);
});

test('a new unlisted file next to a listed one: only the exact listed path is not reported', () => {
  const result = check(tree({ 'src/legacy-two.ts': LEGACY }));
  assert.equal(result.code, 1);
  assert.match(result.stderr, /src\/legacy-two\.ts\(1,\d+\): error TS2322/);
  assert.doesNotMatch(result.stderr, /src\/legacy\.ts/);
});

test('an error in a listed file is not reported, also when a typed test imports it', () => {
  const result = check(tree({ 'test/typed.test.ts': `${TYPED_TEST}import { legacy } from '../src/legacy.ts';\nexport const fromLegacy: number = legacy;\n` }));
  assert.equal(result.code, 0, result.stderr);
  assert.match(result.stdout, /not reported: 1 diagnostics in 1 files/);
});

test('an error in a typed file is reported', () => {
  const result = check(tree({ 'test/typed.test.ts': "export const typed: number = 'a string';\n" }));
  assert.equal(result.code, 1);
  assert.match(result.stderr, /test\/typed\.test\.ts\(1,\d+\): error TS2322/);
});

test('a diagnostic without a file (global) is reported, whether a listed or a typed file causes it', () => {
  const declaration = 'export declare const value: number;\n';
  const importing = "export const load = async (): Promise<unknown> => await import('../src/decl.d.mts');\n";
  for (const holder of ['src/legacy.ts', 'src/ok.ts']) {
    const result = check(tree({ 'src/decl.d.mts': declaration, [holder]: importing }));
    assert.equal(result.code, 1, holder);
    assert.match(result.stderr, /error TS2846/, holder);
  }
});

test('the command `node scripts/typecheck.ts` of the project exits with 0 and says how many diagnostics it did not report', () => {
  const run = spawnSync(process.execPath, [join(root, 'scripts', 'typecheck.ts')], { cwd: root, encoding: 'utf8', timeout: 240_000 });
  assert.equal(run.status, 0, `${run.stdout}${run.stderr}`);
  assert.match(run.stdout, /^typecheck: \d+ files checked, 0 errors; not reported: \d+ diagnostics in \d+ files of the typing backlog\n$/);
  assert.equal(run.stderr, '');
});

test('an empty list reports the error of every file', () => {
  const result = check(tree({}, []));
  assert.equal(result.code, 1);
  assert.match(result.stderr, /src\/legacy\.ts\(1,\d+\): error TS2322/);
});

test('a list entry without a file is an error of the check itself (exit 2) that names the entry', () => {
  for (const missing of ['src/missing.ts', 'src/legacy.ts.ts']) {
    const result = check(tree({}, ['src/legacy.ts', missing].sort()));
    assert.equal(result.code, 2, missing);
    assert.ok(result.stderr.includes(missing), result.stderr);
  }
});

test('an entry that differs from the file name only in case is an error, also on a case-insensitive file system', () => {
  const result = check(tree({}, ['src/Legacy.ts']));
  assert.equal(result.code, 2);
  assert.ok(result.stderr.includes('src/Legacy.ts'), result.stderr);
});

test('a mask, a missing list and an unsorted list are errors of the check itself, never a hidden file', () => {
  const masked = check(tree({ 'src/x.ts': BAD }, ['src/*.ts']));
  assert.equal(masked.code, 2);
  assert.match(masked.stderr, /wildcard/);
  const files = tree({ 'src/x.ts': BAD });
  delete files[BACKLOG_FILE];
  assert.equal(check(files).code, 2);
  assert.equal(check(tree({ 'src/a.ts': OK }, ['src/legacy.ts', 'src/a.ts'])).code, 2);
});

test('a new .ts file added to a copy of the project is part of its program, and no mask hides it', () => {
  withTempTree(tree({ 'src/r0-new-typed.ts': BAD, 'acceptance/r0-new.test.ts': OK, 'scripts/r0-new.ts': OK }), (folder) => {
    const inProgram = programFiles(folder);
    for (const file of ['src/r0-new-typed.ts', 'acceptance/r0-new.test.ts', 'scripts/r0-new.ts', 'src/ok.ts', 'test/typed.test.ts']) assert.ok(inProgram.has(file), `${file}: in the program`);
  }, 'pn3-typecheck-');
});

// The ratchet on synthetic trees: the list can shrink, it cannot grow or change, and the snapshot cannot change. `tree()` gives a list and a snapshot of its own; the last test leaves
// the expected hash at the real constant of the driver.
test('the ratchet: a new file with an error added to the list (and to nothing else) is refused, not hidden', () => {
  const result = check(tree({ 'src/x.ts': BAD }, ['src/legacy.ts', 'src/x.ts'], ['src/legacy.ts']));
  assert.equal(result.code, 2);
  assert.ok(result.stderr.includes('src/x.ts is not in typing-backlog.initial.txt'), result.stderr);
});

test('the ratchet: an entry swapped for another one at the same count is refused and the extra entry is named', () => {
  const result = check(tree({ 'src/x.ts': BAD }, ['src/x.ts'], ['src/legacy.ts']));
  assert.equal(result.code, 2);
  assert.ok(result.stderr.includes('src/x.ts is not in typing-backlog.initial.txt'), result.stderr);
  assert.doesNotMatch(result.stderr, /src\/legacy\.ts/);
});

test('the ratchet: removing an entry is allowed, the list may shrink, and the removed file is then checked', () => {
  const clean = check(tree({ 'src/old.ts': OK }, ['src/legacy.ts'], ['src/legacy.ts', 'src/old.ts']));
  assert.equal(clean.code, 0, clean.stderr);
  const typed = check(tree({ 'src/old.ts': BAD }, ['src/legacy.ts'], ['src/legacy.ts', 'src/old.ts']));
  assert.equal(typed.code, 1, 'a file removed from the list reports its errors');
  assert.match(typed.stderr, /src\/old\.ts\(1,\d+\): error TS2322/);
});

test('the ratchet: a snapshot whose content differs from the pinned hash, or that is missing, is refused whatever the list says', () => {
  const wrong = check(tree({}), sha256('src/other.ts\n'));
  assert.equal(wrong.code, 2);
  assert.match(wrong.stderr, /typing-backlog\.initial\.txt: SHA-256 is [0-9a-f]{64}, expected [0-9a-f]{64}/);
  const missing = tree({});
  delete missing[INITIAL_BACKLOG_FILE];
  assert.equal(check(missing, sha256('')).code, 2);
});

test('the ratchet with the real constant: a synthetic snapshot is refused, and so is the real snapshot edited together with the list', () => {
  const synthetic = withTempTree(tree({}), (folder) => runTypecheck(folder, ts), 'pn3-typecheck-');
  assert.equal(synthetic.code, 2);
  assert.ok(synthetic.stderr.includes(`expected ${INITIAL_BACKLOG_SHA256}`), synthetic.stderr);
  const extended = [...initial.entries, 'src/zz-extra.ts'].sort();
  const forged = withTempTree(tree({ 'src/zz-extra.ts': BAD }, extended, extended), (folder) => runTypecheck(folder, ts), 'pn3-typecheck-');
  assert.equal(forged.code, 2, 'list and snapshot edited together: the hash of the snapshot gives it away');
  assert.match(forged.stderr, /SHA-256/);
});
