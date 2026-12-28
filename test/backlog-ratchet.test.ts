// scripts/check-backlog-ratchet.ts: after the migration the typing queue is closed for good and the type check is strict; a pull request that brings back a queue file, the driver of the earlier type
// check, a `.ts` file outside the program, a weaker `tsconfig.json` or another `typecheck` script is refused. Every case builds a small git repository in a temporary folder of its own (the real
// repository is only read as the place of the script and as the source of the good `tsconfig.json` and `package.json`); the commits are made with the identity from the environment and without signing.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { makeTempDir, removeTempDir, writeInside } from './helpers/temp-tree.ts';

const root = fileURLToPath(new URL('../', import.meta.url));
const SCRIPT = join(root, 'scripts', 'check-backlog-ratchet.ts');
/** The base as CI passes it: a full remote-tracking reference. */
const BASE = 'refs/remotes/origin/main';
const IDENTITY = { GIT_AUTHOR_NAME: 'Test Author', GIT_AUTHOR_EMAIL: 'author@example.test', GIT_COMMITTER_NAME: 'Test Author', GIT_COMMITTER_EMAIL: 'author@example.test' };
const GIT_FLAGS = ['-c', 'commit.gpgsign=false', '-c', 'core.autocrlf=false', '-c', 'init.defaultBranch=main'];

type Files = Readonly<Record<string, string | null>>;
type Result = { readonly code: number | null; readonly stdout: string; readonly stderr: string };

function git(repository: string, args: readonly string[]): string {
  const run = spawnSync('git', [...GIT_FLAGS, ...args], { cwd: repository, encoding: 'utf8', env: { ...process.env, ...IDENTITY } });
  assert.equal(run.status, 0, `git ${args.join(' ')}: ${run.stderr}`);
  return run.stdout.trim();
}

/** Writes the files (`null` removes one) and commits them. */
function commit(repository: string, files: Files, message: string): string {
  for (const [path, text] of Object.entries(files)) {
    if (text === null) git(repository, ['rm', '--quiet', '--ignore-unmatch', '--', path]);
    else writeInside(repository, path, text);
  }
  git(repository, ['add', '-A']);
  git(repository, ['commit', '--quiet', '--allow-empty', '-m', message]);
  return git(repository, ['rev-parse', 'HEAD']);
}

// The good `tsconfig.json` and `package.json` are the real ones of the project: the scenarios change them, so the ratchet is proven on the real configuration.
interface Config { [key: string]: unknown; compilerOptions: Record<string, unknown>; include: string[] }
const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
function isConfig(value: unknown): value is Config {
  return isRecord(value) && isRecord(value['compilerOptions']) && Array.isArray(value['include']) && value['include'].every((entry) => typeof entry === 'string');
}
const parsedConfig: unknown = JSON.parse(readFileSync(join(root, 'tsconfig.json'), 'utf8'));
assert.ok(isConfig(parsedConfig), 'tsconfig.json of the project has compilerOptions and include');
const REAL_CONFIG: Config = parsedConfig;
/** The text of `tsconfig.json` with a change made to a copy of the real configuration. */
const tsconfig = (change: (config: Config) => void): string => {
  const copy: Config = structuredClone(REAL_CONFIG);
  change(copy);
  return `${JSON.stringify(copy, null, 2)}\n`;
};
const GOOD_TSCONFIG = tsconfig(() => {});
const GOOD_PACKAGE = readFileSync(join(root, 'package.json'), 'utf8');
const withScript = (script: string | null): string => {
  const manifest: unknown = JSON.parse(GOOD_PACKAGE);
  assert.ok(isRecord(manifest) && isRecord(manifest['scripts']));
  const scripts = { ...manifest['scripts'] };
  if (script === null) delete scripts['typecheck']; else scripts['typecheck'] = script;
  return `${JSON.stringify({ ...manifest, scripts }, null, 2)}\n`;
};

/** The finished state: no queue, no driver, strict configuration, the sources in their zones. */
const FINISHED: Files = { 'README.md': 'x\n', 'package.json': GOOD_PACKAGE, 'tsconfig.json': GOOD_TSCONFIG, 'src/a.ts': 'export const a: number = 1;\n', 'test/a.test.ts': 'export {};\n', 'scripts/s.ts': 'export {};\n' };
/** The state before the migration ended: the list, its snapshot and the driver of the earlier type check. */
const WITH_QUEUE: Files = { ...FINISHED, 'typing-backlog.txt': 'src/a.ts\n', 'typing-backlog.initial.txt': 'src/a.ts\nsrc/b.ts\n', 'scripts/typecheck.ts': 'export {};\n', 'scripts/lib/typecheck.ts': 'export {};\n' };

/** A repository whose branch `main` holds `base` and whose branch `feature` (checked out) holds the `head` changes; `refs/remotes/origin/main` points at `main`, as after a fetch. */
function withRepository(base: Files, head: Files, run: (repository: string) => void): void {
  const repository = makeTempDir('pn3-ratchet-');
  try {
    git(repository, ['init', '--quiet']);
    commit(repository, base, 'base');
    git(repository, ['update-ref', BASE, 'refs/heads/main']);
    git(repository, ['checkout', '--quiet', '-b', 'feature']);
    commit(repository, head, 'head');
    run(repository);
  } finally { removeTempDir(repository); }
}

/** One repository for a table of scenarios: every scenario starts from `main` and commits its own changes, and the script is run on that commit. */
function withScenarios(base: Files, run: (scenario: (head: Files) => Result) => void): void {
  const repository = makeTempDir('pn3-ratchet-');
  try {
    git(repository, ['init', '--quiet']);
    commit(repository, base, 'base');
    git(repository, ['update-ref', BASE, 'refs/heads/main']);
    run((head) => {
      git(repository, ['checkout', '--quiet', '-B', 'feature', 'main']);
      const sha = commit(repository, head, 'head');
      return ratchet(repository, BASE, sha);
    });
  } finally { removeTempDir(repository); }
}

function ratchet(repository: string, ...args: readonly string[]): Result {
  const run = spawnSync(process.execPath, [SCRIPT, ...args], { cwd: repository, encoding: 'utf8', env: { ...process.env, ...IDENTITY } });
  return { code: run.status, stdout: run.stdout, stderr: run.stderr };
}

/** The scenario table: `[name, head changes, what stderr must say]`. */
type Row = readonly [name: string, head: Files, message: RegExp];

const QUEUE_ROWS: readonly Row[] = [
  ['the list comes back', { 'typing-backlog.txt': 'src/a.ts\n' }, /typing-backlog\.txt: a typing queue file/],
  ['an empty list comes back', { 'typing-backlog.txt': '' }, /typing-backlog\.txt: a typing queue file/],
  ['the snapshot comes back', { 'typing-backlog.initial.txt': 'src/a.ts\n' }, /typing-backlog\.initial\.txt: a typing queue file/],
  ['the list and the snapshot come back', { 'typing-backlog.txt': 'src/a.ts\n', 'typing-backlog.initial.txt': 'src/a.ts\n' }, /(?=[\s\S]*typing-backlog\.txt: a typing queue file)(?=[\s\S]*typing-backlog\.initial\.txt: a typing queue file)/],
  ['the list under another letter case', { 'Typing-Backlog.TXT': 'src/a.ts\n' }, /Typing-Backlog\.TXT: a typing queue file/],
  ['the list in a folder', { 'docs/typing-backlog.md': 'x\n' }, /docs\/typing-backlog\.md: a typing queue file/],
  ['a hidden list', { '.typing-backlog': 'src/a.ts\n' }, /\.typing-backlog: a typing queue file/],
  ['a queue with another name', { 'scripts/typing_queue.json': '[]\n' }, /scripts\/typing_queue\.json: a typing queue file/],
  ['the driver of the earlier type check', { 'scripts/typecheck.ts': 'export {};\n' }, /scripts\/typecheck\.ts: the driver of the earlier type check/],
  ['the library of the driver', { 'scripts/lib/typecheck.ts': 'export {};\n' }, /scripts\/lib\/typecheck\.ts: the driver of the earlier type check/],
  ['a declaration under a nested node_modules (the ambient hiding of a type error)', { 'scripts/node_modules/local-types/index.d.ts': "declare module 'x' { const v: string }\n" }, /scripts\/node_modules\/local-types\/index\.d\.ts: a file below a node_modules folder/],
  ['a source under a nested node_modules', { 'test/node_modules/x.ts': 'export {};\n' }, /test\/node_modules\/x\.ts: a file below a node_modules folder/],
  ['a tracked root node_modules', { 'node_modules/x/index.d.ts': 'export {};\n' }, /node_modules\/x\/index\.d\.ts: a file below a node_modules folder/],
  ['node_modules under another letter case', { 'src/Node_Modules/y.d.ts': 'export {};\n' }, /src\/Node_Modules\/y\.d\.ts: a file below a node_modules folder/],
  ['a package.json in a nested node_modules', { 'scripts/node_modules/p/package.json': '{}\n' }, /scripts\/node_modules\/p\/package\.json: a file below a node_modules folder/],
  ['a .ts file in the root', { 'rogue.ts': 'export {};\n' }, /rogue\.ts: a \.ts file outside src\/, test\/, acceptance\/, scripts\//],
  ['a .ts file in a folder outside the program', { 'tools/rogue.ts': 'export {};\n' }, /tools\/rogue\.ts: a \.ts file outside/],
  ['a .ts file in contracts', { 'contracts/rogue.ts': 'export {};\n' }, /contracts\/rogue\.ts: a \.ts file outside/],
];

const CONFIG_ROWS: readonly Row[] = [
  ['`exclude` appears', { 'tsconfig.json': tsconfig((config) => { config['exclude'] = ['test/old/**']; }) }, /the key "exclude" is not allowed/],
  ['an empty `exclude` appears', { 'tsconfig.json': tsconfig((config) => { config['exclude'] = []; }) }, /the key "exclude" is not allowed/],
  ['`exclude` of one file', { 'tsconfig.json': tsconfig((config) => { config['exclude'] = ['src/kernel/xml.ts']; }) }, /the key "exclude" is not allowed/],
  ['`files` replaces the program', { 'tsconfig.json': tsconfig((config) => { config['files'] = ['src/server.ts']; }) }, /the key "files" is not allowed/],
  ['`extends` brings another configuration', { 'tsconfig.json': tsconfig((config) => { config['extends'] = './loose.json'; }) }, /the key "extends" is not allowed/],
  ['`references`', { 'tsconfig.json': tsconfig((config) => { config['references'] = [{ path: './other' }]; }) }, /the key "references" is not allowed/],
  ['`include` loses the tests', { 'tsconfig.json': tsconfig((config) => { config.include = config.include.filter((pattern) => pattern !== 'test/**/*.ts'); }) }, /include lacks "test\/\*\*\/\*\.ts"/],
  ['`include` loses scripts', { 'tsconfig.json': tsconfig((config) => { config.include = config.include.filter((pattern) => pattern !== 'scripts/**/*.ts'); }) }, /include lacks "scripts\/\*\*\/\*\.ts"/],
  ['`include` narrowed to one folder', { 'tsconfig.json': tsconfig((config) => { config.include = ['src/**/*.ts']; }) }, /include lacks/],
  ['`include` narrowed to one file of a zone', { 'tsconfig.json': tsconfig((config) => { config.include = config.include.map((pattern) => (pattern === 'src/**/*.ts' ? 'src/server.ts' : pattern)); }) }, /include lacks "src\/\*\*\/\*\.ts"/],
  ['`include` is not a list', { 'tsconfig.json': tsconfig((config) => { Reflect.set(config, 'include', 'src'); }) }, /include is not a list of patterns/],
  ['`strict` is false', { 'tsconfig.json': tsconfig((config) => { config.compilerOptions['strict'] = false; }) }, /compilerOptions\.strict must be true/],
  ['`strict` is removed', { 'tsconfig.json': tsconfig((config) => { delete config.compilerOptions['strict']; }) }, /compilerOptions\.strict is missing/],
  ['`noUncheckedIndexedAccess` is false', { 'tsconfig.json': tsconfig((config) => { config.compilerOptions['noUncheckedIndexedAccess'] = false; }) }, /compilerOptions\.noUncheckedIndexedAccess must be true/],
  ['`noUncheckedIndexedAccess` is removed', { 'tsconfig.json': tsconfig((config) => { delete config.compilerOptions['noUncheckedIndexedAccess']; }) }, /compilerOptions\.noUncheckedIndexedAccess is missing/],
  ['`exactOptionalPropertyTypes` is false', { 'tsconfig.json': tsconfig((config) => { config.compilerOptions['exactOptionalPropertyTypes'] = false; }) }, /compilerOptions\.exactOptionalPropertyTypes must be true/],
  ['`exactOptionalPropertyTypes` is removed', { 'tsconfig.json': tsconfig((config) => { delete config.compilerOptions['exactOptionalPropertyTypes']; }) }, /compilerOptions\.exactOptionalPropertyTypes is missing/],
  ['`skipLibCheck` is true', { 'tsconfig.json': tsconfig((config) => { config.compilerOptions['skipLibCheck'] = true; }) }, /compilerOptions\.skipLibCheck must be false/],
  ['`skipLibCheck` is removed', { 'tsconfig.json': tsconfig((config) => { delete config.compilerOptions['skipLibCheck']; }) }, /compilerOptions\.skipLibCheck is missing/],
  ['`allowJs` is true', { 'tsconfig.json': tsconfig((config) => { config.compilerOptions['allowJs'] = true; }) }, /compilerOptions\.allowJs must be false/],
  ['`verbatimModuleSyntax` is false', { 'tsconfig.json': tsconfig((config) => { config.compilerOptions['verbatimModuleSyntax'] = false; }) }, /compilerOptions\.verbatimModuleSyntax must be true/],
  ['`erasableSyntaxOnly` is false', { 'tsconfig.json': tsconfig((config) => { config.compilerOptions['erasableSyntaxOnly'] = false; }) }, /compilerOptions\.erasableSyntaxOnly must be true/],
  ['`noEmit` is false', { 'tsconfig.json': tsconfig((config) => { config.compilerOptions['noEmit'] = false; }) }, /compilerOptions\.noEmit must be true/],
  ['`strictNullChecks` is false next to `strict`', { 'tsconfig.json': tsconfig((config) => { config.compilerOptions['strictNullChecks'] = false; }) }, /the option "strictNullChecks" is not allowed/],
  ['`noImplicitAny` is false next to `strict`', { 'tsconfig.json': tsconfig((config) => { config.compilerOptions['noImplicitAny'] = false; }) }, /the option "noImplicitAny" is not allowed/],
  ['`suppressImplicitAnyIndexErrors` is true', { 'tsconfig.json': tsconfig((config) => { config.compilerOptions['suppressImplicitAnyIndexErrors'] = true; }) }, /the option "suppressImplicitAnyIndexErrors" is not allowed/],
  ['`noCheck` is true (the compiler reports nothing)', { 'tsconfig.json': tsconfig((config) => { config.compilerOptions['noCheck'] = true; }) }, /the option "noCheck" is not allowed/],
  ['`allowUnreachableCode` is true', { 'tsconfig.json': tsconfig((config) => { config.compilerOptions['allowUnreachableCode'] = true; }) }, /the option "allowUnreachableCode" is not allowed/],
  ['`outDir` takes the files of a folder out of the program (no `exclude` needed)', { 'tsconfig.json': tsconfig((config) => { config.compilerOptions['outDir'] = 'test/helpers'; }) }, /the option "outDir" is not allowed/],
  ['`outDir` is set at all', { 'tsconfig.json': tsconfig((config) => { config.compilerOptions['outDir'] = 'dist'; }) }, /the option "outDir" is not allowed/],
  ['`declarationDir` takes the files of a folder out of the program', { 'tsconfig.json': tsconfig((config) => { config.compilerOptions['declarationDir'] = 'test/helpers'; }) }, /the option "declarationDir" is not allowed/],
  ['`rootDir` narrows the root', { 'tsconfig.json': tsconfig((config) => { config.compilerOptions['rootDir'] = 'src'; }) }, /the option "rootDir" is not allowed/],
  ['`checkJs` is set', { 'tsconfig.json': tsconfig((config) => { config.compilerOptions['checkJs'] = true; }) }, /the option "checkJs" is not allowed/],
  ['`paths` redirects modules', { 'tsconfig.json': tsconfig((config) => { config.compilerOptions['paths'] = { '*': ['x/*'] }; }) }, /the option "paths" is not allowed/],
  ['`baseUrl` redirects modules', { 'tsconfig.json': tsconfig((config) => { config.compilerOptions['baseUrl'] = 'src'; }) }, /the option "baseUrl" is not allowed/],
  ['`typeRoots` adds declarations of its own', { 'tsconfig.json': tsconfig((config) => { config.compilerOptions['typeRoots'] = ['stubs']; }) }, /the option "typeRoots" is not allowed/],
  ['`plugins` loads a plugin', { 'tsconfig.json': tsconfig((config) => { config.compilerOptions['plugins'] = [{ name: 'x' }]; }) }, /the option "plugins" is not allowed/],
  ['`noImplicitOverride` is an option more (even a stricter one)', { 'tsconfig.json': tsconfig((config) => { config.compilerOptions['noImplicitOverride'] = true; }) }, /the option "noImplicitOverride" is not allowed/],
  ['`allowUmdGlobalAccess` is an option more', { 'tsconfig.json': tsconfig((config) => { config.compilerOptions['allowUmdGlobalAccess'] = true; }) }, /the option "allowUmdGlobalAccess" is not allowed/],
  ['`target` changed', { 'tsconfig.json': tsconfig((config) => { config.compilerOptions['target'] = 'ES2025'; }) }, /compilerOptions\.target must be .*\(found "ES2025"\)/],
  ['`lib` changed', { 'tsconfig.json': tsconfig((config) => { config.compilerOptions['lib'] = ['ES2025']; }) }, /compilerOptions\.lib must be .*\(found \["ES2025"\]\)/],
  ['`types` changed', { 'tsconfig.json': tsconfig((config) => { config.compilerOptions['types'] = ['node', 'local-types']; }) }, /compilerOptions\.types must be .*\(found \["node","local-types"\]\)/],
  ['`types` changed', { 'tsconfig.json': tsconfig((config) => { config.compilerOptions['types'] = []; }) }, /compilerOptions\.types must be .*\(found \[\]\)/],
  ['`moduleResolution` changed', { 'tsconfig.json': tsconfig((config) => { config.compilerOptions['moduleResolution'] = 'Bundler'; }) }, /compilerOptions\.moduleResolution must be .*\(found "Bundler"\)/],
  ['`module` changed', { 'tsconfig.json': tsconfig((config) => { config.compilerOptions['module'] = 'ESNext'; }) }, /compilerOptions\.module must be .*\(found "ESNext"\)/],
  ['`isolatedModules` changed', { 'tsconfig.json': tsconfig((config) => { config.compilerOptions['isolatedModules'] = false; }) }, /compilerOptions\.isolatedModules must be .*\(found false\)/],
  ['`allowImportingTsExtensions` changed', { 'tsconfig.json': tsconfig((config) => { config.compilerOptions['allowImportingTsExtensions'] = false; }) }, /compilerOptions\.allowImportingTsExtensions must be .*\(found false\)/],
  ['`forceConsistentCasingInFileNames` changed', { 'tsconfig.json': tsconfig((config) => { config.compilerOptions['forceConsistentCasingInFileNames'] = false; }) }, /compilerOptions\.forceConsistentCasingInFileNames must be .*\(found false\)/],
  ['`skipLibCheck` changed', { 'tsconfig.json': tsconfig((config) => { config.compilerOptions['skipLibCheck'] = true; }) }, /compilerOptions\.skipLibCheck must be .*\(found true\)/],
  ['`include` holds one more pattern', { 'tsconfig.json': tsconfig((config) => { config.include = [...config.include, 'examples/**/*.ts']; }) }, /include holds "examples\/\*\*\/\*\.ts", which is not one of the five patterns/],
  ['`include` holds a pattern twice', { 'tsconfig.json': tsconfig((config) => { config.include = [...config.include, 'src/**/*.ts']; }) }, /include holds a pattern twice/],
  ['`compilerOptions` is not an object', { 'tsconfig.json': tsconfig((config) => { Reflect.set(config, 'compilerOptions', []); }) }, /compilerOptions is not an object/],
  ['`strict` is set again in capitals after the exact one', { 'tsconfig.json': GOOD_TSCONFIG.replace('"strict": true,', '"strict": true,\n    "STRICT": false,') }, /the option "STRICT" is "strict" in another case/],
  ['`compilerOptions` is written twice: the first one holds `noCheck` (the parsed value is the last one)', { 'tsconfig.json': GOOD_TSCONFIG.replace(/^\{/, '{\n  "compilerOptions": { "noCheck": true },') }, /the key "compilerOptions" is written twice/],
  ['`compilerOptions` is written twice: the last one holds `noCheck`', { 'tsconfig.json': GOOD_TSCONFIG.replace(/\n\}\n$/, ',\n  "compilerOptions": { "noCheck": true }\n}\n') }, /the key "compilerOptions" is written twice/],
  ['`include` is written twice', { 'tsconfig.json': GOOD_TSCONFIG.replace(/^\{/, '{\n  "include": ["src/**/*.ts"],') }, /the key "include" is written twice/],
  ['`strict` is written twice: false before the exact true', { 'tsconfig.json': GOOD_TSCONFIG.replace('"strict": true,', '"strict": false,\n    "strict": true,') }, /the key "compilerOptions"\."strict" is written twice/],
  ['`noCheck` is written twice, the second under an escaped name', { 'tsconfig.json': GOOD_TSCONFIG.replace('"strict": true,', '"strict": true,\n    "noCheck": true,\n    "noC\\u0068eck": false,') }, /the key "compilerOptions"\."noCheck" is written twice/],
  ['a comment in the file', { 'tsconfig.json': `// loose\n${GOOD_TSCONFIG}` }, /not plain JSON/],
  ['a trailing comma', { 'tsconfig.json': GOOD_TSCONFIG.replace(/\n\}\n$/, ',\n}\n') }, /not plain JSON/],
  ['the root is a list', { 'tsconfig.json': '[]\n' }, /not an object/],
  ['the file is removed', { 'tsconfig.json': null }, /tsconfig\.json: the file is missing/],
];

const SCRIPT_ROWS: readonly Row[] = [
  ['the earlier driver is the script', { 'package.json': withScript('node scripts/typecheck.ts') }, /the script "typecheck" must be exactly "tsc --noEmit"/],
  ['the script names another project', { 'package.json': withScript('tsc --noEmit -p tsconfig.loose.json') }, /the script "typecheck" must be exactly/],
  ['the script has no --noEmit', { 'package.json': withScript('tsc') }, /the script "typecheck" must be exactly/],
  ['the script is run through npx', { 'package.json': withScript('npx tsc --noEmit') }, /the script "typecheck" must be exactly/],
  ['the script cannot fail', { 'package.json': withScript('tsc --noEmit || true') }, /the script "typecheck" must be exactly/],
  ['the script is removed', { 'package.json': withScript(null) }, /the script "typecheck" must be exactly "tsc --noEmit" \(found undefined\)/],
  ['package.json is removed', { 'package.json': null }, /package\.json: the file is missing/],
  ['the script is written twice: the first is the driver, the last the exact one', { 'package.json': '{\n  "scripts": { "typecheck": "node scripts/typecheck.ts", "typecheck": "tsc --noEmit" }\n}\n' }, /package\.json: the key "scripts"\."typecheck" is written twice/],
];

test('the finished state passes, and so does an unrelated change; the answer names what was checked', () => {
  withScenarios(FINISHED, (scenario) => {
    const result = scenario({ 'src/b.ts': 'export const b: number = 2;\n', 'docs/page.md': 'x\n' });
    assert.equal(result.code, 0, result.stderr);
    assert.match(result.stdout, /^backlog ratchet: [0-9a-f]{40} holds no typing queue, the type check is plain tsc --noEmit on a strict tsconfig\.json \(checked against refs\/remotes\/origin\/main\)\n$/);
    assert.equal(result.stderr, '');
  });
});

test('a pull request that brings the typing queue or the driver back, or puts a .ts file outside the program, is refused and the file is named', () => {
  withScenarios(FINISHED, (scenario) => {
    for (const [name, head, message] of QUEUE_ROWS) {
      const result = scenario(head);
      assert.equal(result.code, 1, `${name}: ${result.stdout}${result.stderr}`);
      assert.match(result.stderr, message, name);
      assert.match(result.stderr, /\(introduced by this pull request\)/, name);
      assert.equal(result.stdout, '', name);
    }
  });
});

test('allowed changes pass: a .ts file in a zone or a declaration file anywhere, a file whose name merely resembles the queue words, other files', () => {
  withScenarios(FINISHED, (scenario) => {
    const allowed: readonly (readonly [string, Files])[] = [
      ['a source in a deep folder of a zone', { 'src/deep/er/x.ts': 'export {};\n' }],
      ['a test, an acceptance test, a script', { 'test/x.test.ts': 'export {};\n', 'acceptance/x.test.ts': 'export {};\n', 'scripts/lib/x.ts': 'export {};\n' }],
      ['the declaration file of the contract', { 'contracts/kernel.d.mts': 'export {};\n' }],
      ['a declaration file outside the zones', { 'types/x.d.ts': 'export {};\n' }],
      ['the ratchet files themselves', { 'scripts/check-backlog-ratchet.ts': 'export {};\n', 'test/backlog-ratchet.test.ts': 'export {};\n' }],
      ['a word of the policy in a text file', { 'docs/note.md': 'typing backlog\n' }],
      ['the typing policy library', { 'scripts/lib/typing-policy.ts': 'export {};\n' }],
      ['names that merely contain the words node_modules', { 'docs/node_modules.md': 'x\n', 'scripts/node_modules_notes/a.ts': 'export {};\n' }],
    ];
    for (const [name, head] of allowed) {
      const result = scenario(head);
      assert.equal(result.code, 0, `${name}: ${result.stderr}`);
    }
  });
});

test('a weaker tsconfig.json is refused: exclude and files and extends, a narrower include, a relaxed option, a file that is not plain JSON, a missing file', () => {
  withScenarios(FINISHED, (scenario) => {
    for (const [name, head, message] of CONFIG_ROWS) {
      const result = scenario(head);
      assert.equal(result.code, 1, `${name}: ${result.stdout}${result.stderr}`);
      assert.match(result.stderr, message, name);
      assert.match(result.stderr, /\(introduced by this pull request\)/, name);
    }
  });
});

test('the configuration is exact, but its spelling is not: another order of the keys, another indentation, one line and CRLF pass', () => {
  withScenarios(FINISHED, (scenario) => {
    const reversed = tsconfig((config) => { config.compilerOptions = Object.fromEntries(Object.entries(config.compilerOptions).reverse()); });
    const swapped = tsconfig((config) => { config.include = config.include.toReversed(); });
    const allowed: readonly (readonly [string, string])[] = [
      ['the options in the opposite order', reversed],
      ['the include in the opposite order', swapped],
      ['one line without indentation', JSON.stringify(JSON.parse(GOOD_TSCONFIG))],
      ['tabs and CRLF', GOOD_TSCONFIG.replaceAll('  ', '\t').replaceAll('\n', '\r\n')],
      ['the include before the options', JSON.stringify({ include: REAL_CONFIG.include, compilerOptions: REAL_CONFIG.compilerOptions }, null, 4)],
    ];
    for (const [name, text] of allowed) {
      const result = scenario({ 'tsconfig.json': text });
      assert.equal(result.code, 0, `${name}: ${result.stderr}`);
    }
  });
});

test('another `typecheck` script is refused: the earlier driver, another project, no --noEmit, npx, a command that cannot fail, no script, no package.json', () => {
  withScenarios(FINISHED, (scenario) => {
    for (const [name, head, message] of SCRIPT_ROWS) {
      const result = scenario(head);
      assert.equal(result.code, 1, `${name}: ${result.stdout}${result.stderr}`);
      assert.match(result.stderr, message, name);
    }
  });
});

test('every problem is printed, not only the first one, and the answer tells what the finished migration means', () => {
  withScenarios(FINISHED, (scenario) => {
    const result = scenario({ 'typing-backlog.txt': 'src/a.ts\n', 'tsconfig.json': tsconfig((config) => { config['exclude'] = ['src/a.ts']; config.compilerOptions['strict'] = false; }), 'package.json': withScript('tsc') });
    assert.equal(result.code, 1);
    for (const message of [/typing-backlog\.txt: a typing queue file/, /the key "exclude" is not allowed/, /compilerOptions\.strict must be true/, /the script "typecheck" must be exactly/]) assert.match(result.stderr, message);
    assert.match(result.stderr, /The migration to TypeScript is finished: the typing queue is closed for good/);
  });
});

test('the transition: a target branch that still holds the queue, the snapshot and the driver may lose them, and cannot lose only part of them', () => {
  withScenarios(WITH_QUEUE, (scenario) => {
    const gone = { 'typing-backlog.txt': null, 'typing-backlog.initial.txt': null, 'scripts/typecheck.ts': null, 'scripts/lib/typecheck.ts': null } as const;
    const final = scenario(gone);
    assert.equal(final.code, 0, final.stderr);
    for (const [name, rest] of [['the snapshot stays', 'typing-backlog.initial.txt'], ['the list stays', 'typing-backlog.txt'], ['the driver stays', 'scripts/typecheck.ts'], ['the library of the driver stays', 'scripts/lib/typecheck.ts']] as const) {
      const result = scenario({ ...gone, [rest]: WITH_QUEUE[rest] ?? '' });
      assert.equal(result.code, 1, `${name}: ${result.stderr}`);
      assert.ok(result.stderr.includes(`${rest}: `), `${name}: ${result.stderr}`);
    }
    // A pull request that does not touch the queue keeps it, and is told that the target branch holds it already.
    const kept = scenario({ 'docs/page.md': 'x\n' });
    assert.equal(kept.code, 1);
    assert.match(kept.stderr, /typing-backlog\.txt: a typing queue file[^\n]* \(already in refs\/remotes\/origin\/main\)/);
    assert.doesNotMatch(kept.stderr, /introduced by this pull request/);
  });
});

test('a problem that the target branch already holds is still refused and is labelled so; one that the pull request adds is labelled as introduced', () => {
  const loose = { 'tsconfig.json': tsconfig((config) => { config['exclude'] = ['src/a.ts']; }) };
  withScenarios({ ...FINISHED, ...loose }, (scenario) => {
    const kept = scenario({ 'docs/page.md': 'x\n' });
    assert.equal(kept.code, 1);
    assert.match(kept.stderr, /the key "exclude" is not allowed[^\n]* \(already in refs\/remotes\/origin\/main\)/);
    const added = scenario({ 'typing-backlog.txt': 'src/a.ts\n' });
    assert.equal(added.code, 1);
    assert.match(added.stderr, /typing-backlog\.txt: a typing queue file[^\n]* \(introduced by this pull request\)/);
    assert.match(added.stderr, /the key "exclude" is not allowed[^\n]* \(already in refs\/remotes\/origin\/main\)/);
    const repaired = scenario({ 'tsconfig.json': GOOD_TSCONFIG });
    assert.equal(repaired.code, 0, repaired.stderr);
  });
});

test('the files are read from the commit that is checked, not from the work tree', () => {
  withRepository(FINISHED, { 'docs/page.md': 'x\n' }, (repository) => {
    writeInside(repository, 'typing-backlog.txt', 'src/a.ts\n');
    writeInside(repository, 'tsconfig.json', '{}\n');
    const result = ratchet(repository, BASE, 'HEAD');
    assert.equal(result.code, 0, result.stderr);
    const sha = git(repository, ['rev-parse', 'HEAD']);
    git(repository, ['add', '-A']);
    git(repository, ['commit', '--quiet', '-m', 'the loose state, committed']);
    assert.equal(ratchet(repository, BASE, sha).code, 0, 'the earlier commit is still the finished state');
    assert.equal(ratchet(repository, BASE, 'HEAD').code, 1, 'the committed one is refused');
  });
});

test('the defaults are refs/remotes/origin/main and HEAD, and a full commit id is a reference as well', () => {
  withRepository(FINISHED, { 'typing-backlog.txt': 'src/a.ts\n' }, (repository) => {
    assert.equal(ratchet(repository).code, 1);
    const sha = git(repository, ['rev-parse', 'HEAD']);
    assert.equal(ratchet(repository, BASE, sha).code, 1);
    assert.equal(ratchet(repository, git(repository, ['rev-parse', 'main']), sha).code, 1, 'a full commit id as the base');
    assert.equal(ratchet(repository, BASE, BASE).code, 2, 'a remote-tracking reference is not accepted as the head');
    assert.equal(ratchet(repository, BASE, git(repository, ['rev-parse', BASE])).code, 0, 'the base against itself: the finished state');
  });
  withRepository(FINISHED, { 'docs/page.md': 'x\n' }, (repository) => assert.equal(ratchet(repository).code, 0));
});

test('only full references are accepted: short names, tags, branches, the revision syntax, an empty or option-like reference and too many arguments are exit 2, never a pass', () => {
  withRepository(FINISHED, { 'docs/page.md': 'x\n' }, (repository) => {
    const sha = git(repository, ['rev-parse', 'HEAD']);
    git(repository, ['tag', 'v1']);
    const refused: readonly (readonly string[])[] = [
      [''], [BASE, ''], ['--version'], ['-h', 'HEAD'], [BASE, '--help'], ['--end-of-options', 'HEAD'],
      ['main'], ['origin/main'], ['no-such-branch'], [BASE, 'main'], [BASE, 'feature'], [BASE, BASE.replace('remotes/', 'heads/')],
      ['refs/heads/main'], ['refs/tags/v1'], ['v1'], [`${BASE}~1`], [`${BASE}^`], [`${BASE}^{commit}`], [`${BASE}@{0}`], ['refs/remotes/origin/main..HEAD'], ['refs/remotes/origin/ma in'],
      [`${BASE}:tsconfig.json`], ['refs/remotes/origin/'], ['refs/remotes//origin'], ['refs/remotes/origin/.hidden'], ['refs/remotes/origin/main.lock'], ['refs/remotes/origin/no-such-branch'],
      [sha.slice(0, 12)], [sha.slice(0, 12), 'HEAD'], [BASE, sha.slice(0, 12)], [BASE, 'HEAD~1'], [BASE, `${sha}^`], [BASE, 'refs/heads/feature'], [BASE, 'v1'], [BASE, 'refs/tags/v1'],
      ['refs/remotes/origin/a*b'], ['refs/remotes/origin/a?b'], ['refs/remotes/origin/a[b'], ['refs/remotes/origin/a\\b'], ['refs/remotes/origin/a\tb'], ['refs/remotes/origin/a\u00a0b'],
      ['refs/remotes/origin/@{u}'], ['refs/remotes/origin/main\n'], ['refs/remotes/origin/-x'], [BASE, 'HEAD '], [BASE, ' HEAD'],
      [BASE, 'HEAD', 'extra'],
    ];
    for (const args of refused) {
      const result = ratchet(repository, ...args);
      assert.equal(result.code, 2, `${JSON.stringify(args)}: ${result.stderr}`);
      assert.equal(result.stdout, '');
      assert.match(result.stderr, /^backlog ratchet: /);
    }
  });
});

test('a tag named like the target branch does not change the base: `origin/main` is refused, and the full reference still names the branch', () => {
  const repository = makeTempDir('pn3-ratchet-');
  try {
    git(repository, ['init', '--quiet']);
    const old = commit(repository, { ...FINISHED, 'typing-backlog.txt': 'src/a.ts\n' }, 'old state with the list');
    git(repository, ['tag', 'origin/main', old]);
    commit(repository, { 'typing-backlog.txt': null }, 'the list was deleted');
    git(repository, ['update-ref', BASE, 'refs/heads/main']);
    git(repository, ['checkout', '--quiet', '-b', 'feature']);
    const head = commit(repository, { 'typing-backlog.txt': 'src/a.ts\n' }, 'the list is put back');
    assert.equal(git(repository, ['rev-parse', 'origin/main']), old, 'the short name resolves to the tag, as in the finding');
    // The branch is clean, so the pull request introduces the list; the tag (the old state) would make it look inherited.
    for (const args of [[BASE, head], [BASE, 'HEAD'], []]) {
      const result = ratchet(repository, ...args);
      assert.equal(result.code, 1, `${JSON.stringify(args)}: ${result.stderr}`);
      assert.match(result.stderr, /introduced by this pull request/, `${JSON.stringify(args)}: the base is the branch, not the tag`);
      assert.doesNotMatch(result.stderr, /already in/);
    }
    for (const args of [['origin/main', head], ['origin/main'], ['refs/tags/origin/main', head]]) {
      const result = ratchet(repository, ...args);
      assert.equal(result.code, 2, `${JSON.stringify(args)}: ${result.stderr}`);
    }
  } finally { removeTempDir(repository); }
});

test('a reference is looked up under its exact name only: a tag that holds the name of a missing remote-tracking reference is not that reference', () => {
  withRepository(FINISHED, { 'typing-backlog.txt': 'src/a.ts\n' }, (repository) => {
    const absent = 'refs/remotes/origin/absent';
    git(repository, ['tag', absent, 'feature']);
    assert.equal(git(repository, ['rev-parse', '--verify', `${absent}^{commit}`]), git(repository, ['rev-parse', 'feature']), 'the lookup rules of git do find the tag (refs/tags/refs/remotes/origin/absent)');
    const result = ratchet(repository, absent, 'HEAD');
    assert.equal(result.code, 2, result.stderr);
    assert.match(result.stderr, /does not exist/);
    assert.equal(ratchet(repository, 'refs/tags/refs/remotes/origin/absent', 'HEAD').code, 2, 'and the tag name itself is not a remote-tracking reference');
    assert.equal(ratchet(repository, BASE, 'HEAD').code, 1, 'the real reference is still read');
  });
});

test('a commit id must be the id of this repository and must resolve to itself: a tag or a branch named like an id is never taken for it', () => {
  withRepository(FINISHED, { 'typing-backlog.txt': 'src/a.ts\n' }, (repository) => {
    const head = git(repository, ['rev-parse', 'HEAD']);
    const base = git(repository, ['rev-parse', 'main']);
    const sixtyFour = 'f'.repeat(64);
    const fortyHex = 'e'.repeat(40);
    assert.equal(git(repository, ['rev-parse', '--show-object-format']), 'sha1', 'the synthetic repositories use SHA-1');
    // A 64-digit tag in a SHA-1 repository: the length is not the one of the hash, so no lookup is made at all.
    git(repository, ['tag', sixtyFour, 'main']);
    for (const args of [[sixtyFour, head], [BASE, sixtyFour]]) {
      const result = ratchet(repository, ...args);
      assert.equal(result.code, 2, `${JSON.stringify(args)}: ${result.stderr}`);
      assert.match(result.stderr, /not a full commit id of this repository/);
    }
    // A 40-digit id that is not an object of the repository, and a tag of that name: the id wins in git, and a commit that does not exist is refused.
    git(repository, ['tag', fortyHex, 'main']);
    const missing = ratchet(repository, BASE, fortyHex);
    assert.equal(missing.code, 2, missing.stderr);
    assert.match(missing.stderr, /is not the id of a commit/);
    // A tag that is named like the id of the HEAD commit but points to the base commit: git prefers the id, and so does the check (the head is the head, and it holds the list).
    git(repository, ['tag', head, 'main']);
    assert.equal(git(repository, ['rev-parse', '--verify', '--quiet', `${head}^{commit}`]), head, 'git prefers the id to the tag of that name');
    const same = ratchet(repository, BASE, head);
    assert.equal(same.code, 1, `the head holds the list: ${same.stderr}`);
    // The same id as the base: the base is the commit of that id (the head commit, which holds the list), not the commit that the tag points to (which is clean).
    const asBase = ratchet(repository, head, head);
    assert.equal(asBase.code, 1, asBase.stderr);
    assert.ok(asBase.stderr.includes(`(already in ${head})`), asBase.stderr);
    assert.equal(ratchet(repository, base, head).code, 1, 'an ordinary full commit id');
  });
});

test('every reference name that git accepts is accepted when it exists: = + # and non-ASCII characters; a name that does not exist is still refused', () => {
  withRepository(FINISHED, { 'typing-backlog.txt': 'src/a.ts\n' }, (repository) => {
    for (const branch of ['release/rc=2', 'release/a+b', 'release/c#d', 'release/ветка', 'release/ünï', 'release/v1.2.3', 'release/a,b', 'release/a_b-c']) {
      const name = `refs/remotes/origin/${branch}`;
      assert.equal(spawnSync('git', ['check-ref-format', name]).status, 0, `${name}: git accepts it`);
      git(repository, ['update-ref', name, 'refs/heads/main']);
      const result = ratchet(repository, name, 'HEAD');
      assert.equal(result.code, 1, `${name}: ${result.stderr}`);
      assert.ok(result.stderr.includes('typing-backlog.txt: a typing queue file'), result.stderr);
      assert.ok(result.stderr.includes('(introduced by this pull request)'), result.stderr);
      assert.equal(ratchet(repository, `${name}x`, 'HEAD').code, 2, `${name}x does not exist`);
    }
  });
});

test('outside a repository the check cannot run (exit 2)', () => {
  const folder = makeTempDir('pn3-ratchet-');
  try {
    const run = spawnSync(process.execPath, [SCRIPT, BASE, 'HEAD'], { cwd: folder, encoding: 'utf8', env: { ...process.env, ...IDENTITY, GIT_CEILING_DIRECTORIES: join(folder, '..') } });
    assert.equal(run.status, 2, run.stderr);
  } finally { removeTempDir(folder); }
});

test('a chain of two changes: after the queue is deleted, the next pull request cannot bring it back, and cannot put the strictness back down', () => {
  withRepository(WITH_QUEUE, { 'typing-backlog.txt': null, 'typing-backlog.initial.txt': null, 'scripts/typecheck.ts': null, 'scripts/lib/typecheck.ts': null }, (repository) => {
    assert.equal(ratchet(repository, BASE, 'HEAD').code, 0, 'the final slice deletes the queue');
    git(repository, ['checkout', '--quiet', 'main']);
    git(repository, ['merge', '--quiet', '--ff-only', 'feature']);
    git(repository, ['update-ref', BASE, 'refs/heads/main']);
    git(repository, ['checkout', '--quiet', '-b', 'reopen']);
    commit(repository, { 'typing-backlog.txt': 'src/a.ts\n', 'typing-backlog.initial.txt': 'src/a.ts\n' }, 'restore both');
    const result = ratchet(repository, BASE, 'HEAD');
    assert.equal(result.code, 1, 'the migration is finished; the restored queue is refused');
    assert.match(result.stderr, /typing-backlog\.txt: a typing queue file[^\n]* \(introduced by this pull request\)/);
    git(repository, ['checkout', '--quiet', 'main']);
    git(repository, ['checkout', '--quiet', '-b', 'loosen']);
    commit(repository, { 'tsconfig.json': tsconfig((config) => { config['exclude'] = ['test/**']; }) }, 'exclude the tests');
    assert.equal(ratchet(repository, BASE, 'HEAD').code, 1, 'the strictness cannot be put down either');
  });
});
