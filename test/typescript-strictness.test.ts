// The permanent guard of the type check, after the migration to TypeScript. `npm run typecheck` is plain `tsc --noEmit`, so what must be proven here is that nothing hides from it:
//  - the rules of scripts/lib/typing-policy.ts (the same functions that the `hygiene` job runs on the commits of a pull request) hold for the working tree: no typing queue, no driver, a strict
//    plain-JSON `tsconfig.json`, the script `typecheck` as it must be;
//  - the compiler really lists every own `.ts` file (and the contract declaration), not a part of them: a file that falls out of `include` is found here by name;
//  - no own source has a suppression directive (`@ts-nocheck`, `@ts-ignore`, `@ts-expect-error`), the keyword `any`, or a cast through `unknown` (`x as unknown as T`).
// The syntax rules are written over a text and proven on synthetic variants; the tree is read from the files of the repository (tracked and new ones, ignored ones left out).
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { REQUIRED_INCLUDE, SOURCE_ZONES, packageProblems, pathProblems, tsconfigProblems } from '../scripts/lib/typing-policy.ts';
import { commentsOf } from './helpers/module-syntax.ts';

const root = fileURLToPath(new URL('../', import.meta.url));

/** The files of the repository, `/`-separated: tracked and not yet tracked, never the ignored ones; a file removed from the work tree is not listed. */
function repositoryFiles(): string[] {
  const run = spawnSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  assert.equal(run.status, 0, `git ls-files: ${run.stderr}`);
  return run.stdout.split('\0').filter((path) => path !== '' && existsSync(join(root, path))).sort();
}

const isOwnSource = (path: string): boolean => /\.ts$/.test(path) && !/\.d\.ts$/.test(path) && SOURCE_ZONES.includes(path.split('/')[0] ?? '');

// The suppression directives of the compiler are read at the start of a comment line (a line comment, the opening of a block comment, a line inside a block comment).
const DIRECTIVE = /^\s*(?:\/\/+|\/\*+|\*+)?\s*@ts-(?:nocheck|ignore|expect-error)\b/;

/** What the syntax of a source text holds that the strict type check must not be given: a suppression directive, the keyword `any`, a cast through `unknown`/`any`/`never`. */
function strictnessViolations(text: string): string[] {
  const found: string[] = [];
  const file = ts.createSourceFile('probe.ts', text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const where = (node: ts.Node): string => `line ${file.getLineAndCharacterOfPosition(node.getStart(file)).line + 1}`;
  for (const comment of commentsOf(text)) {
    for (const line of text.slice(comment.pos, comment.end).split('\n')) if (DIRECTIVE.test(line)) found.push(`a suppression directive at offset ${comment.pos}: ${line.trim()}`);
  }
  const unwrap = (node: ts.Expression): ts.Expression => (ts.isParenthesizedExpression(node) ? unwrap(node.expression) : node);
  const hidingType = (type: ts.TypeNode): boolean => type.kind === ts.SyntaxKind.UnknownKeyword || type.kind === ts.SyntaxKind.AnyKeyword || type.kind === ts.SyntaxKind.NeverKeyword;
  const visit = (node: ts.Node): void => {
    if (node.kind === ts.SyntaxKind.AnyKeyword) found.push(`the keyword any at ${where(node)}`);
    if (ts.isAsExpression(node) || ts.isTypeAssertionExpression(node)) {
      const inner = unwrap(node.expression);
      if ((ts.isAsExpression(inner) || ts.isTypeAssertionExpression(inner)) && hidingType(inner.type)) found.push(`a cast through ${inner.type.getText(file)} at ${where(node)}`);
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  return found;
}

test('the working tree holds no typing queue, no driver of the earlier type check and no .ts file outside the program', () => {
  assert.deepEqual(pathProblems(repositoryFiles()), []);
});

test('tsconfig.json and the script `typecheck` follow the rules of the ratchet (the same functions the `hygiene` job runs on the commits)', () => {
  assert.deepEqual(tsconfigProblems(readFileSync(join(root, 'tsconfig.json'), 'utf8')), []);
  assert.deepEqual(packageProblems(readFileSync(join(root, 'package.json'), 'utf8')), []);
});

test('the compiler lists exactly the own .ts files of the repository and the contract declaration: a file that falls out of `include` is named here', () => {
  const listed = spawnSync(process.execPath, [join(root, 'node_modules', 'typescript', 'bin', 'tsc'), '--listFilesOnly', '--noEmit'], { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  assert.equal(listed.status, 0, `tsc --listFilesOnly: ${listed.stdout}${listed.stderr}`);
  const compiled = listed.stdout.split(/\r?\n/).filter((line) => line !== '').map((line) => line.replaceAll('\\', '/')).filter((line) => !line.includes('/node_modules/'));
  const prefix = root.replaceAll('\\', '/');
  const outside = compiled.filter((line) => !line.startsWith(prefix));
  assert.deepEqual(outside, [], 'a file outside the repository is in the program');
  const inProgram = compiled.map((line) => line.slice(prefix.length)).sort();
  const own = repositoryFiles().filter((path) => isOwnSource(path) || path === 'contracts/kernel.d.mts').sort();
  assert.ok(own.length > 100, `the own sources are found (${own.length})`);
  assert.deepEqual(own.filter((path) => !inProgram.includes(path)), [], 'own files that the compiler does not check');
  assert.deepEqual(inProgram.filter((path) => !own.includes(path)), [], 'files in the program that are not own sources');
  for (const zone of REQUIRED_INCLUDE) assert.ok(inProgram.some((path) => path.startsWith(`${zone.split('/')[0]}/`)), `the zone of ${zone} is in the program`);
});

test('no own source holds a suppression directive, the keyword any or a cast through unknown', () => {
  const problems: string[] = [];
  for (const path of repositoryFiles().filter((file) => isOwnSource(file) || file === 'contracts/kernel.d.mts')) {
    for (const problem of strictnessViolations(readFileSync(join(root, path), 'utf8'))) problems.push(`${path}: ${problem}`);
  }
  assert.deepEqual(problems, []);
});

test('the syntax rules catch each form and let ordinary code pass (proof on synthetic texts)', () => {
  const refused: readonly (readonly [string, string, RegExp])[] = [
    ['@ts-nocheck line', '// @ts-nocheck\nexport const a = 1;\n', /suppression directive/],
    ['@ts-ignore line before an error', 'const n: number = 1;\n// @ts-ignore\nconst s: string = n;\nexport { s };\n', /suppression directive/],
    ['@ts-expect-error with a reason', "// @ts-expect-error: because\nconst s: string = 1;\nexport { s };\n", /suppression directive/],
    ['@ts-ignore with triple slash', '/// @ts-ignore\nexport const a = 1;\n', /suppression directive/],
    ['@ts-ignore in a block comment', '/* @ts-ignore */\nexport const a = 1;\n', /suppression directive/],
    ['@ts-nocheck in a line of a block comment', '/**\n * @ts-nocheck\n */\nexport const a = 1;\n', /suppression directive/],
    ['any in a parameter', 'export const f = (x: any): number => Number(x);\n', /the keyword any/],
    ['any in a generic argument', 'export const m: Map<string, any> = new Map();\n', /the keyword any/],
    ['any in an array type', 'export const l: any[] = [];\n', /the keyword any/],
    ['a cast to any', 'export const v = JSON.parse("1") as any;\n', /the keyword any/],
    ['a cast through unknown', 'export const n = ("1" as unknown as number);\n', /a cast through unknown/],
    ['a cast through unknown with parentheses', 'export const n = (("1" as unknown) as number);\n', /a cast through unknown/],
    ['an angle-bracket cast through unknown', 'export const n = <number><unknown>"1";\n', /a cast through unknown/],
    ['a cast through never', 'export const n = ("1" as never as number);\n', /a cast through never/],
  ];
  for (const [name, text, message] of refused) {
    const problems = strictnessViolations(text);
    assert.ok(problems.some((problem) => message.test(problem)), `${name}: ${problems.join(' | ') || 'no problem found'}`);
  }
  const accepted: readonly (readonly [string, string])[] = [
    ['a narrowing cast', 'export const e = new Error("x") as Error & { code: string };\n'],
    ['a const assertion', 'export const k = ["a", "b"] as const;\n'],
    ['a cast to unknown alone', 'export const u = 1 as unknown;\n'],
    ['unknown as a type', 'export const f = (x: unknown): string => String(x);\n'],
    ['the words in a string', 'export const s = "// @ts-ignore and any and as unknown as T";\n'],
    ['the words in a template', 'export const t = `@ts-nocheck any`;\n'],
    ['the words in a comment that is not a directive', '// the word any, and a note about @ts-ignore in the middle of a sentence\nexport const a = 1;\n'],
    ['a name that contains the letters', 'export const company = 1;\nexport const anyway = 2;\n'],
  ];
  for (const [name, text] of accepted) assert.deepEqual(strictnessViolations(text), [], name);
});

test('the policy functions are exact about names and configuration (proof on synthetic variants)', () => {
  assert.deepEqual(pathProblems(['src/a.ts', 'test/a.test.ts', 'scripts/lib/x.ts', 'acceptance/helpers/y.ts', 'contracts/kernel.d.mts', 'types/z.d.ts', 'docs/typing-notes.md']), []);
  assert.equal(pathProblems(['typing-backlog.txt']).length, 1);
  assert.equal(pathProblems(['a/Typing_Queue.json']).length, 1);
  assert.equal(pathProblems(['scripts/typecheck.ts']).length, 1);
  assert.equal(pathProblems(['contracts/x.ts']).length, 1);
  assert.equal(pathProblems(['tools/x.ts']).length, 1);
  assert.deepEqual(tsconfigProblems(undefined), ['tsconfig.json: the file is missing']);
  assert.equal(tsconfigProblems('{ // comment\n}').length, 1);
  assert.deepEqual(packageProblems(undefined), ['package.json: the file is missing']);
  assert.equal(packageProblems('{"scripts":{"typecheck":"tsc"}}').length, 1);
  assert.deepEqual(packageProblems('{"scripts":{"typecheck":"tsc --noEmit"}}'), []);
});
