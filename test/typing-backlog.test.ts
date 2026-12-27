// The typing backlog: `tsconfig.json` lists in `exclude` the files that are still untyped JavaScript inside `.ts` files. Nothing may hide there by accident:
// every entry has to match an existing file, no excluded file may switch the checker off with a directive, and every file that is not excluded has to be
// part of the TypeScript program (so that `npm run typecheck` really checks it). The list only shrinks; a typed file is never put back into it.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, globSync, readFileSync, statSync } from 'node:fs';
import { posix, relative } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));

/** Files that were typed before the rename slice; they must stay outside the backlog. */
const ALWAYS_TYPED: readonly string[] = [
  'scripts/check-dependency-policy.ts', 'scripts/lib/dependency-policy.ts', 'scripts/lib/source-files.ts',
  'test/audit-typescript.test.ts', 'test/dependency-policy.test.ts', 'test/helpers/source-gates.ts', 'test/helpers/temp-tree.ts',
  'test/implementation-matrix-sources.test.ts', 'test/kernel-doubles-hook.test.ts', 'test/kernel-stdio-typescript-entry.test.ts',
  'test/source-files.test.ts', 'test/source-gates.test.ts', 'test/temp-tree.test.ts', 'test/test-contours.test.ts', 'test/typing-backlog.test.ts',
];

const DIRECTIVES = /@ts-(?:nocheck|ignore|expect-error)\b/;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function stringList(value: unknown, name: string): string[] {
  assert.ok(Array.isArray(value), `${name} is an array`);
  const list: string[] = [];
  for (const item of value) {
    assert.equal(typeof item, 'string', `${name} holds strings only`);
    list.push(String(item));
  }
  return list;
}

function readTsconfig(): { include: string[]; exclude: string[] } {
  const parsed: unknown = JSON.parse(readFileSync(new URL('../tsconfig.json', import.meta.url), 'utf8'));
  assert.ok(isRecord(parsed), 'tsconfig.json is an object');
  const options = parsed['compilerOptions'];
  assert.ok(isRecord(options), 'compilerOptions is an object');
  assert.equal(options['allowJs'], false, 'allowJs stays off');
  assert.equal(options['strict'], true, 'strict stays on');
  assert.equal(options['skipLibCheck'], false, 'skipLibCheck stays off');
  return { include: stringList(parsed['include'], 'include'), exclude: stringList(parsed['exclude'], 'exclude') };
}

const normalize = (path: string): string => path.replaceAll('\\', '/');

/** Regular files below the repository root that a pattern matches, as `/`-separated paths relative to the root. */
function filesOf(pattern: string): string[] {
  return globSync(pattern, { cwd: root })
    .map(normalize)
    .filter((path) => statSync(`${root}${path}`).isFile())
    .sort();
}

const config = readTsconfig();
const isExcluded = (file: string): boolean => config.exclude.some((pattern) => posix.matchesGlob(file, pattern));

test('every entry of the typing backlog names an existing file or matches at least one file that the project includes', () => {
  const included = new Set(config.include.flatMap(filesOf));
  assert.ok(included.size > 0, 'the include patterns match files');
  assert.ok(config.exclude.length > 0, 'the backlog is not empty yet');
  assert.equal(new Set(config.exclude).size, config.exclude.length, 'no entry is listed twice');
  for (const entry of config.exclude) {
    if (!/[*?[\]{}]/.test(entry)) assert.ok(existsSync(`${root}${entry}`), `${entry}: the file exists`);
    const matched = filesOf(entry);
    assert.ok(matched.length > 0, `${entry}: matches no file (a stale entry)`);
    assert.ok(matched.some((file) => included.has(file)), `${entry}: matches no file that the project includes`);
  }
});

test('no file of the backlog turns the checker off with a directive', () => {
  const excludedFiles = [...new Set(config.exclude.flatMap(filesOf))];
  assert.ok(excludedFiles.length > 0, 'the backlog covers files');
  const offenders = excludedFiles.filter((file) => DIRECTIVES.test(readFileSync(`${root}${file}`, 'utf8')));
  assert.deepEqual(offenders, [], 'ts-nocheck, ts-ignore and ts-expect-error are not used');
});

test('the files that were typed before the rename slice, and this test, are not in the backlog', () => {
  for (const file of ALWAYS_TYPED) {
    assert.ok(existsSync(`${root}${file}`), `${file}: exists`);
    assert.equal(isExcluded(file), false, `${file}: is typed and must stay checked`);
  }
});

test('every included file outside the backlog is part of the TypeScript program', () => {
  const included = [...new Set(config.include.flatMap(filesOf))];
  const expected = included.filter((file) => !isExcluded(file));
  for (const file of ALWAYS_TYPED) assert.ok(expected.includes(file), `${file}: is checked`);

  const compiler = spawnSync(process.execPath, [`${root}node_modules/typescript/bin/tsc`, '--listFilesOnly', '-p', 'tsconfig.json'], { cwd: root, encoding: 'utf8', timeout: 240_000 });
  assert.equal(compiler.status, 0, `${compiler.stdout}${compiler.stderr}`);
  const listed = new Set(compiler.stdout.split(/\r?\n/).filter((line) => line.length > 0).map((line) => normalize(relative(root, line))));
  const missing = expected.filter((file) => !listed.has(file));
  assert.deepEqual(missing, [], 'a file that is not excluded is missing from the program');
});
