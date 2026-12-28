// The permanent guard of the type check, after the migration to TypeScript. `npm run typecheck` is plain `tsc --noEmit`, so what must be proven here is that nothing hides from it:
//  - the rules of scripts/lib/typing-policy.ts (the same functions that the `hygiene` job runs on the commits of a pull request) hold for the working tree: no typing queue, no driver, no tracked
//    file below a `node_modules` folder, a `tsconfig.json` with exactly the allowed options and patterns, the script `typecheck` as it must be;
//  - the compiler really lists every own `.ts` file (and the contract declaration), not a part of them, and nothing else except the packages that npm installed into the root `node_modules`;
//  - no own source has a suppression directive (the comments that the compiler itself reads as `@ts-ignore`, `@ts-expect-error`, `@ts-nocheck`, `@ts-check`), the keyword `any`, or a cast through
//    `unknown`, `any` or `never` (`x as unknown as T`, with or without parentheses, as an angle-bracket cast, or through a type alias of the same file, resolved by the scope of the cast).
// The rules are written over a text and proven on synthetic variants, and where the claim is about the compiler (a comment that it takes for a directive, an option that takes files out of the program,
// a declaration of a nested `node_modules` that changes a type) the claim is proven with the compiler itself, on a synthetic file or project. The tree is read from the files of the repository
// (tracked and new ones, ignored ones left out).
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { ALLOWED_OPTIONS, REQUIRED_INCLUDE, SOURCE_ZONES, duplicateKeys, packageProblems, pathProblems, tsconfigProblems } from '../scripts/lib/typing-policy.ts';
import { commentsOf } from './helpers/module-syntax.ts';
import { makeTempDir, removeTempDir, writeInside } from './helpers/temp-tree.ts';

const root = fileURLToPath(new URL('../', import.meta.url));
const TSC = join(root, 'node_modules', 'typescript', 'bin', 'tsc');

/** The files of the repository, `/`-separated: tracked and not yet tracked, never the ignored ones; a file removed from the work tree is not listed. */
function repositoryFiles(): string[] {
  const run = spawnSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  assert.equal(run.status, 0, `git ls-files: ${run.stderr}`);
  return run.stdout.split('\0').filter((path) => path !== '' && existsSync(join(root, path))).sort();
}

const isOwnSource = (path: string): boolean => /\.ts$/.test(path) && !/\.d\.ts$/.test(path) && SOURCE_ZONES.includes(path.split('/')[0] ?? '');

// What the compiler reads as a directive. Its own expressions (typescript.js: `commentDirectiveRegExSingleLine`, `commentDirectiveRegExMultiLine`, and the pragma expressions for `ts-nocheck` and `ts-check`)
// have no word boundary after the name, so `// @ts-ignore_reason` is the directive `@ts-ignore`. Here the same shapes are matched without a boundary, and a little wider: every line of a comment is
// read as the compiler reads the last line of a block comment (the comment marks `/` and `*` and the white space before the name are skipped), and `@ts-nocheck` and `@ts-check` are looked for anywhere in a block comment.
// The case follows the compiler: it lower-cases the name of a pragma (`addPragmaForMatch`: `name = match[1].toLowerCase()`, so a name in capitals is the same pragma), so `@ts-nocheck` and `@ts-check` are read in
// any case here; its expressions for `@ts-ignore` and `@ts-expect-error` have no `i` flag, so these two are read in lower case only (a name in capitals suppresses nothing, which the test below asks the compiler).
const SUPPRESSION_LINE = /^\s*(?:\/|\*)*\s*@ts-(?:expect-error|ignore)/;
const PRAGMA_LINE = /^\s*(?:\/|\*)*\s*@ts-(?:nocheck|check)/i;
const DIRECTIVE_LINE = { test: (line: string): boolean => SUPPRESSION_LINE.test(line) || PRAGMA_LINE.test(line) };
const PRAGMA_IN_BLOCK = /@ts-(?:nocheck|check)/i;
// The line breaks of the compiler (`isLineBreak`): LF, CR, LS (U+2028) and PS (U+2029). The scanner starts a new line there, so a directive after one of them in a block comment is on a line of its own.
const LINE_BREAK = /\r\n|[\n\r\u2028\u2029]/;

/** The type of a cast with its parentheses removed. */
function unparenthesized(type: ts.TypeNode): ts.TypeNode {
  let current = type;
  while (ts.isParenthesizedTypeNode(current)) current = current.type;
  return current;
}

/** What the syntax of a source text holds that the strict type check must not be given: a suppression directive, the keyword `any`, a cast through `unknown`/`any`/`never`. */
function strictnessViolations(text: string): string[] {
  const found: string[] = [];
  const file = ts.createSourceFile('probe.ts', text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const where = (node: ts.Node): string => `line ${file.getLineAndCharacterOfPosition(node.getStart(file)).line + 1}`;
  for (const comment of commentsOf(text)) {
    const body = text.slice(comment.pos, comment.end);
    for (const line of body.split(LINE_BREAK)) if (DIRECTIVE_LINE.test(line)) found.push(`a suppression directive at offset ${comment.pos}: ${line.trim()}`);
    if (comment.block && PRAGMA_IN_BLOCK.test(body) && !body.split(LINE_BREAK).some((line) => DIRECTIVE_LINE.test(line))) found.push(`a pragma of the compiler in a block comment at offset ${comment.pos}`);
  }
  // `type Hidden = unknown;` and the like in this file: a cast through `Hidden` hides the type in the same way. The name is resolved from the place of the type that is cast through, by the rules of the
  // scopes (the nearest block, namespace or file that declares the name; a type parameter, an interface, a class or an enum of the same name closer to the cast is another thing): a local
  // `type T = unknown` does not make the `T` of another function a hiding type, and the outer `type T = string` does not hide the local one.
  const direct = (type: ts.TypeNode): boolean => { const inner = unparenthesized(type); return inner.kind === ts.SyntaxKind.UnknownKeyword || inner.kind === ts.SyntaxKind.AnyKeyword || inner.kind === ts.SyntaxKind.NeverKeyword; };
  const resolveAlias = (name: string, from: ts.Node): ts.TypeAliasDeclaration | undefined => {
    for (let scope: ts.Node | undefined = from; scope !== undefined; scope = scope.parent) {
      const parameters = ts.isFunctionLike(scope) || ts.isClassLike(scope) || ts.isInterfaceDeclaration(scope) || ts.isTypeAliasDeclaration(scope) ? scope.typeParameters : undefined;
      if (parameters?.some((parameter) => parameter.name.text === name) === true) return undefined;
      if (ts.isSourceFile(scope) || ts.isBlock(scope) || ts.isModuleBlock(scope) || ts.isCaseClause(scope) || ts.isDefaultClause(scope)) {
        for (const statement of scope.statements) {
          if (ts.isTypeAliasDeclaration(statement) && statement.name.text === name) return statement;
          if ((ts.isInterfaceDeclaration(statement) || ts.isClassDeclaration(statement) || ts.isEnumDeclaration(statement)) && statement.name?.text === name) return undefined;
        }
      }
    }
    return undefined;
  };
  const visiting = new Set<ts.TypeAliasDeclaration>();
  const hiding = (type: ts.TypeNode): boolean => {
    const inner = unparenthesized(type);
    if (direct(inner)) return true;
    if (!ts.isTypeReferenceNode(inner) || !ts.isIdentifier(inner.typeName) || inner.typeArguments !== undefined) return false;
    const alias = resolveAlias(inner.typeName.text, inner);
    if (alias === undefined || alias.typeParameters !== undefined || visiting.has(alias)) return false;
    visiting.add(alias);
    try { return hiding(alias.type); } finally { visiting.delete(alias); }
  };
  const unwrap = (node: ts.Expression): ts.Expression => (ts.isParenthesizedExpression(node) || ts.isNonNullExpression(node) ? unwrap(node.expression) : node);
  const visit = (node: ts.Node): void => {
    if (node.kind === ts.SyntaxKind.AnyKeyword) found.push(`the keyword any at ${where(node)}`);
    if (ts.isAsExpression(node) || ts.isTypeAssertionExpression(node)) {
      const inner = unwrap(node.expression);
      if ((ts.isAsExpression(inner) || ts.isTypeAssertionExpression(inner)) && hiding(inner.type)) found.push(`a cast through ${inner.type.getText(file)} at ${where(node)}`);
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  return found;
}

/** The diagnostics that the compiler gives a text in the same strict mode as the project (the text is the one file of a small program; the library is the real one, no package types). */
function diagnosticsOf(text: string): string[] {
  const options: ts.CompilerOptions = { strict: true, noEmit: true, target: ts.ScriptTarget.ES2024, lib: ['lib.es2024.d.ts'], types: [], module: ts.ModuleKind.NodeNext, moduleResolution: ts.ModuleResolutionKind.NodeNext };
  const probe = ts.sys.resolvePath(join(root, 'probe-strictness.ts'));
  const host = ts.createCompilerHost(options);
  const getSourceFile = host.getSourceFile.bind(host);
  host.getSourceFile = (name, languageVersionOrOptions, onError, shouldCreate) => (ts.sys.resolvePath(name) === probe ? ts.createSourceFile(name, text, languageVersionOrOptions, true) : getSourceFile(name, languageVersionOrOptions, onError, shouldCreate));
  const fileExists = host.fileExists.bind(host);
  host.fileExists = (name) => ts.sys.resolvePath(name) === probe || fileExists(name);
  const program = ts.createProgram([probe], options, host);
  return ts.getPreEmitDiagnostics(program).map((diagnostic) => `TS${diagnostic.code}: ${ts.flattenDiagnosticMessageText(diagnostic.messageText, ' ')}`);
}

/** A small project in a temporary folder, checked by the real compiler: the listed files below the folder (`/`-separated) and the number of the diagnostics. */
function compileProject(files: Readonly<Record<string, string>>, config: object | string): { readonly listed: string[]; readonly status: number | null; readonly output: string } {
  const dir = makeTempDir('pn3-strictness-');
  try {
    for (const [name, text] of Object.entries(files)) writeInside(dir, name, text);
    writeInside(dir, 'tsconfig.json', typeof config === 'string' ? config : JSON.stringify(config));
    const listing = spawnSync(process.execPath, [TSC, '--listFilesOnly', '-p', dir], { cwd: dir, encoding: 'utf8' });
    const check = spawnSync(process.execPath, [TSC, '--noEmit', '-p', dir], { cwd: dir, encoding: 'utf8' });
    const prefix = ts.sys.resolvePath(dir).replaceAll('\\', '/');
    const listed = listing.stdout.split(/\r?\n/).map((line) => line.replaceAll('\\', '/')).filter((line) => line.startsWith(`${prefix}/`) && !line.includes('/node_modules/typescript/')).map((line) => line.slice(prefix.length + 1)).sort();
    return { listed, status: check.status, output: `${check.stdout}${check.stderr}` };
  } finally { removeTempDir(dir); }
}

const PROJECT_OPTIONS = { strict: true, noEmit: true, target: 'ES2024', lib: ['ES2024'], types: [], module: 'NodeNext', moduleResolution: 'NodeNext', allowImportingTsExtensions: true };

test('the working tree holds no typing queue, no driver of the earlier type check, no .ts file outside the program and no file below a node_modules folder', () => {
  assert.deepEqual(pathProblems(repositoryFiles()), []);
});

test('tsconfig.json and the script `typecheck` follow the rules of the ratchet (the same functions the `hygiene` job runs on the commits)', () => {
  assert.deepEqual(tsconfigProblems(readFileSync(join(root, 'tsconfig.json'), 'utf8')), []);
  assert.deepEqual(packageProblems(readFileSync(join(root, 'package.json'), 'utf8')), []);
});

test('the compiler lists exactly the own .ts files of the repository and the contract declaration: a file that falls out of `include` is named here', () => {
  const listed = spawnSync(process.execPath, [TSC, '--listFilesOnly', '--noEmit'], { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  assert.equal(listed.status, 0, `tsc --listFilesOnly: ${listed.stdout}${listed.stderr}`);
  const prefix = root.replaceAll('\\', '/');
  // Only what npm installed into the node_modules of the ROOT is left out of the comparison; a `node_modules` folder deeper in the tree is a file of the program like any other (and the ratchet refuses it).
  const compiled = listed.stdout.split(/\r?\n/).filter((line) => line !== '').map((line) => line.replaceAll('\\', '/')).filter((line) => !line.startsWith(`${prefix}node_modules/`));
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

test('a comment that the compiler takes for a directive is found: the compiler is asked on a synthetic file, and the same file must make the rule fail', () => {
  const ERROR = 'const s: string = 1;\nexport { s };\n';
  // [name, the lines before the faulty one, does the compiler stay silent about the fault]
  const directives: readonly (readonly [string, string, boolean])[] = [
    ['@ts-ignore', '// @ts-ignore\n', true],
    ['@ts-ignore with a suffix glued to the name (no word boundary in the compiler)', '// @ts-ignore_reason\n', true],
    ['@ts-ignore with a word glued to the name', '// @ts-ignorereason\n', true],
    ['@ts-ignore with a colon and a reason', '// @ts-ignore: reason\n', true],
    ['@ts-expect-error with a reason', '// @ts-expect-error: reason\n', true],
    ['@ts-expect-error with a suffix glued to the name', '// @ts-expect-error_reason\n', true],
    ['@ts-ignore after a triple slash', '/// @ts-ignore\n', true],
    ['@ts-ignore with no space after the slashes', '//@ts-ignore\n', true],
    ['@ts-ignore in a one-line block comment', '/* @ts-ignore */\n', true],
    ['@ts-ignore in a block comment with no spaces', '/*@ts-ignore*/\n', true],
    ['@ts-ignore in a block comment with asterisks', '/** @ts-ignore */\n', true],
    ['@ts-ignore after other code', 'const ok = 1;\n// @ts-ignore_reason\n', true],
    ['@ts-ignore in the last line of a block comment', '/*\n * note\n * @ts-ignore */\n', true],
    ['@ts-nocheck at the top', '// @ts-nocheck\n', true],
    ['@ts-nocheck in a block comment at the top (the compiler reads it in a TypeScript file only as a line comment; the rule refuses it as well)', '/* @ts-nocheck */\n', false],
    ['@ts-nocheck as a JSDoc tag at the top (the same)', '/** @ts-nocheck */\n', false],
    ['@ts-nocheck with a suffix (the compiler ignores it, the rule is stricter and refuses it too)', '// @ts-nocheck_reason\n', false],
    ['@ts-check', '// @ts-check\n', false],
    ['@TS-NOCHECK in capitals (the compiler lower-cases the name of a pragma)', '// @TS-NOCHECK\n', true],
    ['@Ts-NoCheck in mixed case', '// @Ts-NoCheck\n', true],
    ['@TS-CHECK in capitals', '// @TS-CHECK\n', false],
    ['@ts-ignore after U+2028 inside a block comment (a line break of the compiler)', '/* note\u2028@ts-ignore */\n', true],
    ['@ts-ignore after U+2029 inside a block comment', '/* note\u2029 @ts-ignore */\n', true],
    ['@ts-expect-error after U+2028 and an asterisk inside a block comment', '/**\u2028 * @ts-expect-error */\n', true],
    ['@ts-ignore after a bare CR inside a block comment', '/* note\r@ts-ignore */\n', true],
    ['@ts-ignore between two U+2028 in a block comment (the compiler reads the last line only; the rule reads every line)', '/*\u2028 @ts-ignore\u2028 note */\n', false],
    ['@ts-ignore in a middle line of a block comment (the compiler reads the last line only; the rule reads every line)', '/*\n * @ts-ignore\n * note\n */\n', false],
  ];
  for (const [name, before, silent] of directives) {
    const text = `${before}${ERROR}`;
    assert.equal(diagnosticsOf(text).length === 0, silent, `${name}: the compiler ${silent ? 'is silent about' : 'reports'} the fault (${diagnosticsOf(text).join(' | ')})`);
    assert.ok(strictnessViolations(text).some((problem) => /suppression directive|pragma/.test(problem)), `${name}: the rule finds it (${strictnessViolations(text).join(' | ') || 'nothing found'})`);
  }
  // The control: the same fault with no directive is reported by the compiler, and the rule has nothing to say.
  const control = diagnosticsOf(ERROR);
  assert.equal(control.length, 1, control.join(' | '));
  assert.match(control[0] ?? '', /^TS2322: /);
  assert.deepEqual(strictnessViolations(ERROR), []);
  // Words that the compiler does not read as a directive, so that the fault is reported, and the rule is silent.
  const prose: readonly (readonly [string, string])[] = [
    ['the name in the middle of a sentence', '// a note about @ts-ignore in the middle of a sentence\n'],
    ['the name in the middle of a block comment line', '/* a note about @ts-ignore here */\n'],
    ['the name in a string', 'const note = "// @ts-ignore";\nexport { note };\n'],
    ['the name in a template', 'const note = `\n// @ts-ignore\n`;\nexport { note };\n'],
    ['the name without the at sign', '// ts-ignore\n'],
    ['another tag', '// @tsconfig-ignore\n'],
    ['@ts-ignore in capitals (its expression has no `i` flag, unlike the pragmas)', '// @TS-IGNORE\n'],
    ['@ts-expect-error in mixed case', '// @Ts-Expect-Error\n'],
    ['a directive after U+0085, which is no line break of the compiler', '/* note\u0085@ts-ignore */\n'],
  ];
  for (const [name, before] of prose) {
    const text = `${before}${ERROR}`;
    assert.equal(diagnosticsOf(text).length, 1, `${name}: the compiler reports the fault: ${diagnosticsOf(text).join(' | ')}`);
    assert.deepEqual(strictnessViolations(text), [], name);
  }
});

test('a cast through unknown, any or never is found in every form that the compiler accepts, and ordinary casts pass', () => {
  const refused: readonly (readonly [string, string, RegExp])[] = [
    ['a cast through unknown', 'export const n = ("1" as unknown as number);\n', /a cast through unknown/],
    ['unknown in parentheses', 'export const n = ("1" as (unknown) as number);\n', /a cast through \(unknown\)/],
    ['unknown in several parentheses', 'export const n = ("1" as ((unknown)) as number);\n', /a cast through/],
    ['the inner cast in parentheses', 'export const n = (("1" as unknown) as number);\n', /a cast through unknown/],
    ['the inner cast in parentheses with the type in parentheses', 'export const n = (("1" as (unknown)) as number);\n', /a cast through/],
    ['the inner cast with a non-null assertion', 'export const n = (("1" as unknown)!) as number;\n', /a cast through unknown/],
    ['an angle-bracket cast', 'export const n = <number><unknown>"1";\n', /a cast through unknown/],
    ['an angle-bracket cast in parentheses', 'export const n = <number><(unknown)>"1";\n', /a cast through/],
    ['an angle-bracket cast over an `as` cast', 'export const n = <number>("1" as unknown);\n', /a cast through unknown/],
    ['an `as` cast over an angle-bracket cast', 'export const n = (<unknown>"1") as number;\n', /a cast through unknown/],
    ['a cast through any', 'export const n = ("1" as any as number);\n', /the keyword any/],
    ['a cast through never', 'export const n = ("1" as never as number);\n', /a cast through never/],
    ['a cast through never in parentheses', 'export const n = ("1" as (never) as number);\n', /a cast through/],
    ['a cast through an alias of unknown', 'type Hidden = unknown;\nexport const n = ("1" as Hidden as number);\n', /a cast through Hidden/],
    ['a cast through an alias of an alias', 'type A = unknown;\ntype B = (A);\nexport const n = ("1" as B as number);\n', /a cast through B/],
    ['three casts in a row', 'export const n = ("1" as unknown as unknown as number);\n', /a cast through unknown/],
    ['the alias declared after the use', 'export const n = ("1" as Late as number);\ntype Late = unknown;\n', /a cast through Late/],
    ['a local alias of unknown over an outer alias of the same name', 'type T = string;\nexport function f(): number { type T = unknown; return ("1" as T as number); }\n', /a cast through T/],
    ['an outer alias of unknown used in a function', 'type T = unknown;\nexport function f(): number { return ("1" as T as number); }\n', /a cast through T/],
    ['an alias in the enclosing block', 'export function f(): number {\n  if (Date.now() > 0) { type T = unknown; return ("1" as T as number); }\n  return 0;\n}\n', /a cast through T/],
    ['an alias of an alias in two scopes', 'type A = unknown;\nexport function f(): number { type B = A; return ("1" as B as number); }\n', /a cast through B/],
    ['an alias in a namespace', 'namespace N { type T = unknown; export const n = ("1" as T as number); }\nexport { N };\n', /a cast through T/],
  ];
  for (const [name, text, message] of refused) {
    assert.deepEqual(diagnosticsOf(text), [], `${name}: the compiler accepts it (that is the bypass)`);
    const problems = strictnessViolations(text);
    assert.ok(problems.some((problem) => message.test(problem)), `${name}: ${problems.join(' | ') || 'no problem found'}`);
  }
  const accepted: readonly (readonly [string, string])[] = [
    ['a narrowing cast', 'export const e = new Error("x") as Error & { code: string };\n'],
    ['a const assertion', 'export const k = ["a", "b"] as const;\n'],
    ['a cast to unknown alone', 'export const u = 1 as unknown;\n'],
    ['a cast from unknown to a type', 'declare const u: unknown;\nexport const n = u as number;\n'],
    ['a cast in parentheses to a type', 'declare const u: unknown;\nexport const n = (u) as number;\n'],
    ['unknown as a type', 'export const f = (x: unknown): string => String(x);\n'],
    ['an alias that is not unknown', 'type Id = string;\nexport const n = ("1" as Id as string);\n'],
    ['a generic alias', 'type Wrap<T> = T;\nexport const n = ("1" as Wrap<unknown> as string);\n'],
    ['a local alias of string over an outer alias of unknown', 'type T = unknown;\nexport function f(): number { type T = string; return ("1" as T as string).length; }\n'],
    ['an alias of unknown in another function', 'export function a(): void { type T = unknown; void (1 as T); }\nexport function b(): number { type T = string; return ("1" as T as string).length; }\n'],
    ['an interface of the same name closer to the cast', 'type T = unknown;\nexport function f(): number { interface T { length: number } return ("1" as T as { length: number }).length; }\n'],
    ['a type parameter of the same name', 'type T = unknown;\nexport function f<T extends string>(x: T): number { return (x as T as string).length; }\n'],
    ['a class of the same name in the block', 'type T = unknown;\nexport function f(): number { class T { length = 1; } return (new T() as T as { length: number }).length; }\n'],
    ['the words in a string', 'export const s = "// @ts-ignore and any and as unknown as T";\n'],
    ['the words in a template', 'export const t = `@ts-nocheck any`;\n'],
    ['a name that contains the letters', 'export const company = 1;\nexport const anyway = 2;\n'],
  ];
  for (const [name, text] of accepted) {
    assert.deepEqual(strictnessViolations(text), [], name);
  }
  // The keyword in the other places of a type.
  for (const [name, text] of [['a parameter', 'export const f = (x: any): number => Number(x);\n'], ['a generic argument', 'export const m: Map<string, any> = new Map();\n'], ['an array type', 'export const l: any[] = [];\n']] as const) {
    assert.ok(strictnessViolations(text).some((problem) => /the keyword any/.test(problem)), name);
  }
});

test('the policy functions are exact about names and configuration (proof on synthetic variants)', () => {
  assert.deepEqual(pathProblems(['src/a.ts', 'test/a.test.ts', 'scripts/lib/x.ts', 'acceptance/helpers/y.ts', 'contracts/kernel.d.mts', 'types/z.d.ts', 'docs/typing-notes.md', 'docs/node_modules.md', 'src/node_modules_notes/a.ts']), []);
  assert.equal(pathProblems(['typing-backlog.txt']).length, 1);
  assert.equal(pathProblems(['a/Typing_Queue.json']).length, 1);
  assert.equal(pathProblems(['scripts/typecheck.ts']).length, 1);
  assert.equal(pathProblems(['contracts/x.ts']).length, 1);
  assert.equal(pathProblems(['tools/x.ts']).length, 1);
  for (const path of ['scripts/node_modules/local-types/index.d.ts', 'node_modules/x/index.d.ts', 'test/Node_Modules/x.ts', 'src/a/NODE_MODULES/b/c.d.mts', 'acceptance/node_modules/p/package.json']) {
    assert.ok(pathProblems([path]).some((problem) => problem.startsWith(`${path}: a file below a node_modules folder`)), path);
  }
  assert.deepEqual(tsconfigProblems(undefined), ['tsconfig.json: the file is missing']);
  assert.equal(tsconfigProblems('{ // comment\n}').length, 1);
  assert.deepEqual(packageProblems(undefined), ['package.json: the file is missing']);
  assert.equal(packageProblems('{"scripts":{"typecheck":"tsc"}}').length, 1);
  assert.deepEqual(packageProblems('{"scripts":{"typecheck":"tsc --noEmit"}}'), []);

  // The table of the options is the real configuration: the real file passes, in any order of its keys.
  const real: unknown = JSON.parse(readFileSync(join(root, 'tsconfig.json'), 'utf8'));
  assert.ok(typeof real === 'object' && real !== null && 'compilerOptions' in real && 'include' in real);
  const options: Record<string, unknown> = { ...Object(real.compilerOptions) };
  const include: unknown[] = [...Object(real.include)];
  assert.deepEqual(Object.keys(options).toSorted(), Object.keys(ALLOWED_OPTIONS).toSorted(), 'the allowed table is exactly the options of tsconfig.json');
  const problemsOf = (change: (o: Record<string, unknown>, i: unknown[]) => void): string[] => {
    const o = { ...options }; const i = [...include]; change(o, i);
    return tsconfigProblems(JSON.stringify({ compilerOptions: o, include: i }));
  };
  assert.deepEqual(problemsOf(() => {}), []);
  assert.deepEqual(problemsOf((o) => { for (const key of Object.keys(o).toReversed()) { const value = o[key]; delete o[key]; o[key] = value; } }), [], 'the order of the keys does not matter');
  // Any key more is refused: the ones that take files out of the program or change what is checked, and the ones that merely look harmless.
  for (const [key, value] of [['outDir', 'test/helpers'], ['declarationDir', 'test/helpers'], ['rootDir', 'src'], ['rootDirs', ['src']], ['checkJs', true], ['paths', { x: ['y'] }], ['baseUrl', '.'], ['typeRoots', ['stubs']],
    ['plugins', [{ name: 'x' }]], ['noCheck', true], ['composite', true], ['incremental', true], ['tsBuildInfoFile', 'x'], ['noLib', true], ['customConditions', ['x']], ['resolveJsonModule', true], ['noImplicitAny', false],
    ['strictNullChecks', false], ['noImplicitAny', true], ['noImplicitOverride', true], ['allowUnreachableCode', true], ['suppressImplicitAnyIndexErrors', true], ['ignoreDeprecations', '6.0'], ['STRICT', false]] as const) {
    const problems = problemsOf((o) => { o[key] = value; });
    assert.ok(problems.some((problem) => problem.includes(`"${key}"`) && /is not allowed|in another case/.test(problem)), `${key}: ${problems.join(' | ') || 'accepted'}`);
  }
  // Every option of the table must keep its value, and must be there.
  for (const [key, value] of Object.entries(ALLOWED_OPTIONS)) {
    const wrong = typeof value === 'boolean' ? !value : Array.isArray(value) ? [...value, 'extra'] : 'Other';
    assert.ok(problemsOf((o) => { o[key] = wrong; }).some((problem) => problem.includes(`compilerOptions.${key} must be`)), `${key} changed`);
    assert.ok(problemsOf((o) => { delete o[key]; }).some((problem) => problem.includes(`compilerOptions.${key} is missing`)), `${key} removed`);
  }
  assert.ok(problemsOf((o) => { o['types'] = []; }).length > 0, 'an empty list of types');
  assert.ok(problemsOf((o) => { o['lib'] = ['ES2024', 'DOM']; }).length > 0, 'one more library');
  assert.ok(problemsOf((o) => { o['toString'] = true; }).some((problem) => problem.includes('"toString" is not allowed')), 'a name of Object.prototype is no allowed option');
  // The include is exactly the five patterns.
  assert.ok(problemsOf((_o, i) => { i.push('examples/**/*.ts'); }).some((problem) => problem.includes('which is not one of the five patterns')));
  assert.ok(problemsOf((_o, i) => { i.push(i[0]); }).some((problem) => problem.includes('a pattern twice')));
  assert.ok(problemsOf((_o, i) => { i.pop(); }).some((problem) => problem.includes('include lacks')));
  assert.ok(problemsOf((_o, i) => { i[0] = 'src/server.ts'; }).length >= 2, 'one pattern replaced by a file');
  assert.deepEqual(problemsOf((_o, i) => { i.reverse(); }), [], 'the order of the patterns does not matter');
});

test('outDir and declarationDir take files out of the program (the compiler is asked), and the rule refuses them in the real configuration', () => {
  const files = { 'src/a.ts': 'export const a: number = 1;\n', 'test/helpers/h.ts': 'export const h: number = "x";\n' };
  const include = ['src/**/*.ts', 'test/**/*.ts'];
  const control = compileProject(files, { compilerOptions: PROJECT_OPTIONS, include });
  assert.deepEqual(control.listed, ['src/a.ts', 'test/helpers/h.ts']);
  assert.equal(control.status, 2, control.output);
  assert.match(control.output, /test\/helpers\/h\.ts\(1,14\): error TS2322/);
  const real: unknown = JSON.parse(readFileSync(join(root, 'tsconfig.json'), 'utf8'));
  assert.ok(typeof real === 'object' && real !== null && 'compilerOptions' in real);
  for (const extra of [{ outDir: 'test/helpers' }, { declaration: true, declarationDir: 'test/helpers' }]) {
    const hidden = compileProject(files, { compilerOptions: { ...PROJECT_OPTIONS, ...extra }, include });
    assert.deepEqual(hidden.listed, ['src/a.ts'], `${JSON.stringify(extra)}: the folder leaves the program`);
    assert.equal(hidden.status, 0, `${JSON.stringify(extra)}: the fault in the folder is no longer reported (${hidden.output})`);
    const config = JSON.stringify({ ...real, compilerOptions: { ...Object(real.compilerOptions), ...extra } });
    const problems = tsconfigProblems(config);
    for (const key of Object.keys(extra)) assert.ok(problems.some((problem) => problem.includes(`the option "${key}" is not allowed`)), `${JSON.stringify(extra)}: ${problems.join(' | ') || 'accepted'}`);
  }
});

test('a key written twice is read two ways (the compiler is asked) and is refused before the text is parsed: in compilerOptions, in the root, in include', () => {
  const files = { 'src/a.ts': 'export const a: string = 1;\n' };
  const members = JSON.stringify(PROJECT_OPTIONS).slice(1, -1);
  const include = '"include":["src/**/*.ts"]';
  // [name, the text of tsconfig.json, does the compiler stay silent about the fault]. The first and the last of two equal keys are tried in both orders: the pinned compiler takes the last of two equal
  // options, but it MERGES two `compilerOptions` objects (the option of the first one stays), while `JSON.parse` keeps the last object alone, so the parsed value does not show the option.
  const variants: readonly (readonly [string, string, boolean])[] = [
    ['noCheck true, then false: the pinned compiler takes the last', `{"compilerOptions":{"noCheck":true,${members},"noCheck":false},${include}}`, false],
    ['noCheck false, then true', `{"compilerOptions":{"noCheck":false,${members},"noCheck":true},${include}}`, true],
    ['the name of the option written with an escape: noC\\u0068eck is noCheck', `{"compilerOptions":{"noC\\u0068eck":false,${members},"noCheck":true},${include}}`, true],
    ['compilerOptions twice, the first holds noCheck', `{"compilerOptions":{"noCheck":true,${members}},"compilerOptions":{${members}},${include}}`, true],
    ['compilerOptions twice, the last holds noCheck', `{"compilerOptions":{${members}},"compilerOptions":{"noCheck":true,${members}},${include}}`, true],
  ];
  for (const [name, text, silent] of variants) {
    const result = compileProject(files, text);
    assert.equal(result.status === 0, silent, `${name}: the compiler ${silent ? 'is silent about' : 'reports'} the fault (${result.output})`);
    const problems = tsconfigProblems(text);
    assert.ok(problems.length > 0 && problems.every((problem) => /^tsconfig\.json: the key .* is written twice/.test(problem)), `${name}: the text is refused for the repeated key only, before the content is read (${problems.join(' | ') || 'accepted'})`);
  }
  // The control: the same project with every key once is read by the compiler (the fault is reported), and the text is plain.
  assert.equal(compileProject(files, `{"compilerOptions":{${members}},${include}}`).status, 2);

  // On the real configuration: a key put in front of the real one is the last-wins case, so what `JSON.parse` returns is the real file and the content checks alone would pass it.
  const realText = readFileSync(join(root, 'tsconfig.json'), 'utf8');
  assert.deepEqual(tsconfigProblems(realText), []);
  const strictTrue = /"strict"\s*:\s*true/.exec(realText);
  assert.ok(strictTrue !== null, 'the real file has strict: true');
  const root0 = realText.indexOf('{');
  const options0 = realText.indexOf('{', root0 + 1);
  const injected: readonly (readonly [string, string, string])[] = [
    ['compilerOptions twice, the first with noCheck', `${realText.slice(0, root0 + 1)}"compilerOptions": { "noCheck": true },${realText.slice(root0 + 1)}`, '"compilerOptions"'],
    ['compilerOptions twice, the last one with noCheck', `${realText.slice(0, realText.lastIndexOf('}'))}, "compilerOptions": { "noCheck": true } }`, '"compilerOptions"'],
    ['include twice (the first narrows the program)', `${realText.slice(0, root0 + 1)}"include": ["src/**/*.ts"],${realText.slice(root0 + 1)}`, '"include"'],
    ['include twice (the last narrows the program)', `${realText.slice(0, realText.lastIndexOf('}'))}, "include": ["src/**/*.ts"] }`, '"include"'],
    ['strict twice (false in front of the real true)', `${realText.slice(0, options0 + 1)}"strict": false,${realText.slice(options0 + 1)}`, '"compilerOptions"."strict"'],
    ['strict twice, the name with an escape', `${realText.slice(0, options0 + 1)}"str\\u0069ct": false,${realText.slice(options0 + 1)}`, '"compilerOptions"."strict"'],
    ['noCheck twice (true, then false)', `${realText.slice(0, options0 + 1)}"noCheck": true, "noC\\u0068eck": false,${realText.slice(options0 + 1)}`, '"compilerOptions"."noCheck"'],
  ];
  for (const [name, text, where] of injected) {
    const problems = tsconfigProblems(text);
    assert.ok(problems.some((problem) => problem.includes(`the key ${where} is written twice`)), `${name}: ${problems.join(' | ') || 'accepted'}`);
  }
  // Three of them show why the repetition is looked for before the parse: the parsed value of the first, the third and the fifth is the real file, so the content checks alone would pass them.
  assert.deepEqual(JSON.parse(injected[0]?.[1] ?? ''), JSON.parse(realText), 'the parsed value hides the first compilerOptions object');
  assert.deepEqual(JSON.parse(injected[2]?.[1] ?? ''), JSON.parse(realText), 'the parsed value hides the first include');
  assert.deepEqual(JSON.parse(injected[4]?.[1] ?? ''), JSON.parse(realText), 'the parsed value hides the first strict');
});

test('duplicateKeys reads every object of a text, decodes the names, and does not throw on any text', () => {
  const cases: readonly (readonly [string, string, string[]])[] = [
    ['an empty object', '{}', []],
    ['an empty array', '[]', []],
    ['a repeated key in the root', '{"a":1,"a":2}', ['"a"']],
    ['a repeated key in a nested object', '{"a":{"b":1,"b":2},"c":{"b":1}}', ['"a"."b"']],
    ['equal names in different objects are no repetition', '{"a":{"b":1},"c":{"b":1}}', []],
    ['an object of an array', '[{"x":1,"x":2},{"x":3}]', ['[]."x"']],
    ['equal names in two objects of an array are no repetition', '[{"x":1},{"x":2}]', []],
    ['the same name as a key and as a value', '{"a":"a","b":"a"}', []],
    ['a key of a nested object in an array in an object', '{"a":["a",{"a":1,"a":2}],"b":1}', ['"a".[]."a"']],
    ['an escaped name equals the plain name', '{"ab":1,"a\\u0062":2}', ['"ab"']],
    ['an escaped quote in a name', '{"a\\"b":1,"a\\"b":2}', ['"a\\"b"']],
    ['a brace in a name', '{"a{":1,"a{":2}', ['"a{"']],
    ['a root key repeated after a nested object', '{"a":{"x":1},"a":{"y":2}}', ['"a"']],
    ['a repeated key three times is found twice', '{"a":1,"a":2,"a":3}', ['"a"', '"a"']],
    ['white space of every kind between tokens', '{ "a"\t:\r\n1 ,\n"a" : 2 }', ['"a"']],
  ];
  for (const [name, text, expected] of cases) assert.deepEqual(duplicateKeys(text), expected, name);
  // A text that is no JSON, a text cut short, and a text nested very deep: an answer, never an exception.
  for (const text of ['', '{"a":', '{"a', '"\\', '{{{{', '}}}}', '{"a":1,,"a":2}', '\u0000', '[{"a":1,"a":2}', '{"a":"\\u12"}', '{"\\ud800":1,"\\ud800":2}']) assert.doesNotThrow(() => duplicateKeys(text), JSON.stringify(text));
  assert.deepEqual(duplicateKeys('{"a":1,"a":2'), ['"a"'], 'a text that is cut short is still read');
  assert.doesNotThrow(() => duplicateKeys('['.repeat(200_000)));
  assert.doesNotThrow(() => duplicateKeys('{"a":'.repeat(100_000)));
  assert.deepEqual(duplicateKeys(`${'['.repeat(50_000)}{"k":1,"k":2}${']'.repeat(50_000)}`), [`${Array<string>(50_000).fill('[]').join('.')}."k"`], 'a deep text is read with no stack of calls');
  // `package.json`: a repeated key is refused too, before it is read.
  const hidden = packageProblems('{"scripts":{"typecheck":"node hide.ts","typecheck":"tsc --noEmit"}}');
  assert.equal(hidden.length, 1);
  assert.match(hidden[0] ?? '', /^package\.json: the key "scripts"\."typecheck" is written twice/);
  assert.deepEqual(packageProblems('{"scripts":{"typecheck":"tsc --noEmit"}}'), []);
});

test('a declaration below a nested node_modules changes the types of the program (the compiler is asked); the rule refuses the path, and the comparison of the file lists does not leave it out', () => {
  const importer = "import { value } from 'local-types';\nexport const s: string = value;\n";
  const config = { compilerOptions: PROJECT_OPTIONS, include: ['scripts/**/*.ts'] };
  const real = compileProject({ 'scripts/a.ts': importer, 'scripts/node_modules/local-types/index.d.ts': 'export const value: number;\n' }, config);
  assert.equal(real.status, 2, 'an honest declaration: the type error is reported');
  assert.match(real.output, /scripts\/a\.ts\(2,14\): error TS2322/);
  const hiding = compileProject({ 'scripts/a.ts': importer, 'scripts/node_modules/local-types/index.d.ts': 'export const value: any;\n' }, config);
  assert.equal(hiding.status, 0, `a declaration of its own hides the error (${hiding.output})`);
  assert.ok(hiding.listed.includes('scripts/node_modules/local-types/index.d.ts'), `the compiler has the file in the program: ${hiding.listed.join(', ')}`);
  assert.ok(pathProblems(['scripts/a.ts', 'scripts/node_modules/local-types/index.d.ts']).some((problem) => problem.startsWith('scripts/node_modules/local-types/index.d.ts: a file below a node_modules folder')));
  // The comparison of the real tree leaves out only the root `node_modules`: the same listing, as the test of the files reads it, keeps this file.
  const prefix = 'C:/repo/';
  const lines = [`${prefix}node_modules/typescript/lib/lib.d.ts`, `${prefix}scripts/node_modules/local-types/index.d.ts`, `${prefix}src/a.ts`];
  assert.deepEqual(lines.filter((line) => !line.startsWith(`${prefix}node_modules/`)), [`${prefix}scripts/node_modules/local-types/index.d.ts`, `${prefix}src/a.ts`]);
});
