// The one reader of module references and comments (test/helpers/module-syntax.ts): it reads the syntax tree of the real TypeScript parser, so what looks like an import in a string,
// a template, a regular expression or a comment is none, and a real import is never cut out by a comment mark that sits in a string. Every case below was a way past the earlier text search.
import assert from 'node:assert/strict';
import test from 'node:test';
import { codeUses, commentsOf, dynamicLoads, moduleReferences, staticReferences, staticSpecifiers, stripComments } from './helpers/module-syntax.ts';
import { referenceProblems } from './helpers/source-gates.ts';

const CONTRACT = '../../contracts/kernel.d.mts';
const kinds = (text: string): string[] => moduleReferences(text).map((reference) => `${reference.kind}:${reference.spec}`);

test('каждая форма ссылки на модуль читается по узлу: без пробелов, с переносами, комментариями между частями, юникодом и вложенностью', () => {
  const same: Record<string, [string, string[]]> = {
    'from без пробела (находка)': ["import{a}from'./annotations.ts';", ['import:./annotations.ts']],
    'from с двойной кавычкой без пробела': ['import x from"./annotations.ts";', ['import:./annotations.ts']],
    'перенос перед from и после него': ["import {\n  a,\n  b as c,\n}\nfrom\n'./annotations.ts';", ['import:./annotations.ts']],
    'комментарии между частями': ["import /* a */ { a } /* b */ from // c\n  './annotations.ts';", ['import:./annotations.ts']],
    'побочный импорт': ["import './annotations.ts';", ['import:./annotations.ts']],
    'реэкспорт, звезда, пространство имён': ["export * from './a.ts';\nexport * as ns from './b.ts';\nexport { x } from './c.ts';\nexport type { T } from './d.ts';", ['export-from:./a.ts', 'export-from:./b.ts', 'export-from:./c.ts', 'export-from:./d.ts']],
    'import = require': ["import fs = require('node:fs');", ['import-equals:node:fs']],
    'динамический import()': ["export const load = (): Promise<unknown> => import('./annotations.ts');", ['dynamic-import:./annotations.ts']],
    'import() с шаблоном без подстановок': ['export const load = (): Promise<unknown> => import(`./annotations.ts`);', ['dynamic-import:./annotations.ts']],
    'import() с вычисляемым именем': ['export const load = (name: string): Promise<unknown> => import(name);', ['dynamic-import:null']],
    'import() в типе': ["export type Loaded = import('./annotations.ts').X;", ['import-type:./annotations.ts']],
    'require': ["const fs = require('node:fs');", ['require:node:fs']],
    'require через свойство': ["const fs = module.require('node:fs');", ['require:node:fs']],
    'createRequire': ["import { createRequire } from 'node:module';\nexport const r = createRequire(import.meta.url);", ['import:node:module', 'create-require:null', 'create-require:null']],
    'привязка в юникоде': ["import процесс from './annotations.ts';", ['import:./annotations.ts']],
    'импорт внутри функции': ["export function f(): void { import('./annotations.ts'); }", ['dynamic-import:./annotations.ts']],
    'импорт после строки с // внутри строки': ["const url = 'http://example.test/'; import './annotations.ts';", ['import:./annotations.ts']],
    'импорт после строки с «; //» внутри строки': ["const s = \"x; // y\"; import './annotations.ts';", ['import:./annotations.ts']],
    'импорт между строками с /* и */': ["const open = '/*';\nimport './annotations.ts';\nconst close = '*/';", ['import:./annotations.ts']],
  };
  for (const [name, [text, expected]] of Object.entries(same)) assert.deepEqual(kinds(text), expected, name);
  // Порядок статических спецификаторов: сначала импорты, потом реэкспорты; динамические и require в них не входят.
  assert.deepEqual(staticSpecifiers("export { b } from './b.ts';\nimport a from './a.ts';\nconst r = require('x');\nexport * from './c.ts';\nimport './d.ts';"), ['./a.ts', './d.ts', './b.ts', './c.ts']);
});

test('строки, шаблоны, регулярные выражения и комментарии со словами import, require, from и createRequire ссылками не являются', () => {
  const none: Record<string, string> = {
    'строка с импортом': "export const a = \"import x from './annotations.ts'\";",
    'строка с type-импортом контракта': `export const a = 'import type { A } from "${CONTRACT}"';`,
    'строка с недопустимым списком': `export const a = "import type { ( } from '${CONTRACT}'";`,
    'шаблонная строка с импортом': "export const a = `import x from './annotations.ts'\nimport('./b.ts') require('c')`;",
    'шаблон с подстановкой': "export const a = (n: string): string => `import ${n} from './x.ts'`;",
    'регулярное выражение': 'export const a = /import\\s*\\(|require\\(|createRequire/;',
    'строчный комментарий': "// import x from './annotations.ts';\nexport const a = 1;",
    'блочный комментарий': "/* import('./a.ts'); require('b'); */\nexport const a = 1;",
    'JSDoc': "/** @example import x from './a.ts' */\nexport const a = 1;",
    'import.meta': 'export const a = import.meta.url;',
    'слово в имени': 'export const important = 1;\nexport const requireAll = 2;\nexport const fromHere = 3;',
  };
  for (const [name, text] of Object.entries(none)) assert.deepEqual(moduleReferences(text), [], name);
  assert.deepEqual(dynamicLoads("const a = 'createRequire(x)';"), []);
});

test('тип-только: `import type {…}` и `import type * as x` помечены, `import { type X }`, `import type x from` и реэкспорт — нет', () => {
  const typeOnly = (text: string): [boolean, string][] => staticReferences(text).map((reference) => [reference.typeOnly, reference.shape]);
  assert.deepEqual(typeOnly(`import type { A } from '${CONTRACT}';`), [[true, 'named']]);
  assert.deepEqual(typeOnly(`import type * as C from '${CONTRACT}';`), [[true, 'namespace']]);
  assert.deepEqual(typeOnly(`import { type A } from '${CONTRACT}';`), [[false, 'named']]);
  assert.deepEqual(typeOnly(`import type from '${CONTRACT}';`), [[false, 'default']]);
  assert.deepEqual(typeOnly(`import type A from '${CONTRACT}';`), [[true, 'default']]);
  assert.deepEqual(typeOnly(`import '${CONTRACT}';`), [[false, 'side-effect']]);
  assert.deepEqual(typeOnly(`export type { A } from '${CONTRACT}';`), [[true, 'named']]);
});

test('комментарии: знак комментария в строке, шаблоне или регулярном выражении ничего не вырезает; настоящие вырезаются как прежде', () => {
  const guarded = "const open = '/*';\nconst a = 1;\nconst close = '*/';\nconst glob = 'test/*.test.{mjs,ts}';\nconst re = /\\/\\*|\\*\\//;\nconst t = `// not a comment\n  /* nor this */`;\nconst url = \"http://x/\"; const z = 2;\n";
  assert.deepEqual(commentsOf(guarded), []);
  assert.equal(stripComments(guarded, 'head'), guarded);
  assert.equal(stripComments(guarded, 'all'), guarded);
  // `head` — все блочные комментарии и строчные, стоящие в строке одни (вместе с пробелами перед ними, назад до начала строки); `all` — ещё и строчные после `;`, `{`, `}`, `)` или `,`.
  const mixed = "/* head */\n// whole line\nconst a = 1; // trailing after a mark\nconst b = c // trailing after a word\n  // indented whole line\nconst s = '/*'; /* real */ const c = '*/'; // tail\n";
  assert.equal(stripComments(mixed, 'head'), "\nconst a = 1; // trailing after a mark\nconst b = c // trailing after a word\n\nconst s = '/*';  const c = '*/'; // tail\n");
  assert.equal(stripComments(mixed, 'all'), "\nconst a = 1;\nconst b = c // trailing after a word\n\nconst s = '/*';  const c = '*/';\n");
  // Шебанг и конец файла без перевода строки.
  assert.deepEqual(commentsOf('#!/usr/bin/env node\n// c\nexport const a = 1; // d'), [{ pos: 20, end: 24, block: false }, { pos: 45, end: 49, block: false }]);
});

test('точный перечень ссылок файла (правило shared и реестра): всё лишнее — отказ, в том числе записи без пробелов, с переносами, комментариями между частями, import(), require и createRequire', () => {
  const shared = `import type { A, B } from '${CONTRACT}';\nexport const x = 1;\n`;
  assert.deepEqual(referenceProblems('kernel/shared.ts', shared, [], 1), []);
  assert.deepEqual(referenceProblems('registry.ts', "import './operations/index.ts';\nimport './operations/bind.ts';\n", ['import:./operations/index.ts', 'import:./operations/bind.ts'], 0), []);
  const extras: Record<string, string> = {
    'from без пробела': "import{a}from'./annotations.ts';",
    'побочный импорт': "import './annotations.ts';",
    'перенос строки': "import {\n a }\nfrom\n './annotations.ts';",
    'комментарии между частями': "import /* c */ { a } from // d\n './annotations.ts';",
    'реэкспорт': "export { a } from './annotations.ts';",
    'import()': "export const f = () => import('./annotations.ts');",
    'require': "export const f = () => require('./annotations.ts');",
    'createRequire': "import { createRequire } from 'node:module';",
    'import = require': "import a = require('./annotations.ts');",
    'второй импорт контракта': `import type { C } from '${CONTRACT}';`,
    'импорт контракта без type': `import { C } from '${CONTRACT}';`,
    'импорт контракта со встроенным type': `import { type C } from '${CONTRACT}';`,
    'побочный импорт контракта': `import '${CONTRACT}';`,
    'реэкспорт контракта': `export type { C } from '${CONTRACT}';`,
    'между строками со знаками комментария': "const open = '/*';\nimport './annotations.ts';\nconst close = '*/';",
    'после строки с «; //»': "const s = \"x; // y\"; import './annotations.ts';",
    'после шаблонной строки с import': "const t = `import x from './b.ts'`;\nimport './annotations.ts';",
  };
  for (const [name, extra] of Object.entries(extras)) assert.notDeepEqual(referenceProblems('kernel/shared.ts', `${shared}${extra}\n`, [], 1), [], name);
  // Контрольные: строка, шаблон и комментарий с теми же словами лишней ссылкой не считаются; потерянный разрешённый импорт — отказ.
  const harmless = "const a = \"import x from './annotations.ts'\";\nconst t = `import('./b.ts') require('c')`;\n// import './d.ts';\n/* require('e') */\n";
  assert.deepEqual(referenceProblems('kernel/shared.ts', `${shared}${harmless}`, [], 1), []);
  assert.notDeepEqual(referenceProblems('kernel/shared.ts', harmless, [], 1), [], 'нет разрешённого импорта контракта');
  assert.notDeepEqual(referenceProblems('kernel/shared.ts', `// ${shared}`, [], 1), [], 'импорт контракта в комментарии — не импорт');
});

test('загрузка не через статический импорт: import x = require(), require и createRequire через точку и через литеральный [], с ?. и скобками — все читаются; слова в строках — нет', () => {
  const loads: Record<string, [string, string[]]> = {
    'import x = require()': ["import x = require('./shared.ts');", ['import-equals:./shared.ts']],
    'import type x = require()': ["import type x = require('./shared.ts');", ['import-equals:./shared.ts']],
    "createRequire через ['…']": ["export const a = holder['createRequire'];", ['create-require:null']],
    'createRequire через ["…"] и вызов': ['export const a = holder["createRequire"](import.meta.url);', ['create-require:null']],
    "createRequire через ?.['…']": ["export const a = holder?.['createRequire'];", ['create-require:null']],
    'createRequire через шаблон без подстановок': ['export const a = holder[`createRequire`];', ['create-require:null']],
    'createRequire через точку': ['export const a = holder.createRequire;', ['create-require:null']],
    "require через ['…']": ["export const a = holder['require']('x');", ['require:x']],
    'require через ["…"]': ['export const a = holder["require"]("x");', ['require:x']],
    "require через ?.['…']?.()": ["export const a = holder?.['require']?.('x');", ['require:x']],
    'require через ?.': ["export const a = holder?.require('x');", ['require:x']],
    'require в скобках': ["export const a = (require)('x');", ['require:x']],
    'require с as': ["export const a = (require as any)('x');", ['require:x']],
    'require с комментарием перед скобкой': ["export const a = holder.require /* c */ ('x');", ['require:x']],
  };
  for (const [name, [text, expected]] of Object.entries(loads)) {
    assert.deepEqual(kinds(text), expected, name);
    assert.ok(dynamicLoads(text).length > 0, `${name}: запрет альтернативной загрузки`);
  }
  // Слово в строке, шаблоне, комментарии или имени без вызова — не загрузка; `holder['other']` — не она же.
  for (const text of ["export const a = \"holder['createRequire'] holder['require']('x')\";", "export const a = `holder['createRequire']`;", "// holder['require']('x')\nexport const a = 1;", "export const a = holder['other'];", "export const a = holder['requireAll']('x');", 'export const a = holder[key];']) assert.deepEqual(dynamicLoads(text), [], text);
});

test('обращения к именам читаются по узлам: вызовы, new, свойства с ?. и литеральным [], пробелы и комментарии между токенами; слова в строках, шаблонах, комментариях и регулярных выражениях — нет', () => {
  const uses = (text: string): string[] => codeUses(text).filter((use) => use.kind !== 'name').map((use) => `${use.kind}:${use.path.join('.')}${use.assigned ? ' =' : ''}`);
  const same: Record<string, [string, string[]]> = {
    'вызов с пробелами': ['eval   (s);', ['call:eval']],
    'вызов с комментарием до скобки': ['eval/**/(s);', ['call:eval']],
    'вызов с ?.': ['eval?.(s);', ['call:eval']],
    'вызов через запятую (0, eval)': ['(0, eval)(s);', ['call:eval']],
    'вызов через as': ['(eval as any)(s);', ['call:eval']],
    'вызов через литеральный []': ['globalThis["eval"](s);', ['call:globalThis.eval', 'member:globalThis.eval']],
    'new с комментарием вместо пробела': ["new/**/Function('x');", ['new:Function']],
    'new в скобках': ["new (Function)('x');", ['new:Function']],
    'свойство с пробелами': ['process . exit(1);', ['call:process.exit', 'member:process.exit']],
    'свойство с комментарием': ['process/**/.exit(1);', ['call:process.exit', 'member:process.exit']],
    'свойство с ?.': ['process?.exit(1);', ['call:process.exit', 'member:process.exit']],
    "свойство через ['…']": ["process['exit'](1);", ['call:process.exit', 'member:process.exit']],
    'цепочка через globalThis': ['globalThis.process.chdir("/");', ['call:globalThis.process.chdir', 'member:globalThis.process.chdir', 'member:globalThis.process']],
    'цепочка после вызова': ['load().process.kill(1);', ['call:process.kill', 'member:process.kill', 'member:process', 'call:load']],
    'вычисляемый ключ — не имя': ['process[key](1);', ['call:process.[]', 'member:process.[]']],
    'запись в process.env': ["process.env.X = '1';", ['member:process.env.X =', 'member:process.env']],
    'запись через []': ['process.env[key] ||= "1";', ['member:process.env.[] =', 'member:process.env']],
    'чтение process.env': ['run(process.argv, process.env);', ['call:run', 'member:process.argv', 'member:process.env']],
    'равенство — не запись': ["if (process.env.X == '1') run();", ['member:process.env.X', 'member:process.env', 'call:run']],
  };
  for (const [name, [text, expected]] of Object.entries(same)) assert.deepEqual(uses(text), expected, name);
  const none: Record<string, string> = {
    'строка': "export const a = ['eval(s)', \"new Function('x')\", 'process.exit(1)', 'fetch(u)', 'x.connect(1)', 'process . exit'];",
    'шаблон': 'export const a = `eval(s) new Function(1) process.exit(1) ${1} fetch(u)`;',
    'строчный комментарий': "// eval(s); new Function('x'); process.exit(1); fetch(u)\nexport const a = 1;",
    'блочный комментарий': "/* eval(s); process . exit(2); x.connect(1) */\nexport const a = 1;",
    'регулярное выражение': 'export const a = /eval\\(|new\\s+Function\\(|process\\.exit|fetch\\(|\\.connect\\(/;',
    'знак комментария в строке и слова в другой строке': "const open = '/*';\nexport const a = 'process.exit(1) eval(x)';\nconst close = '*/';",
  };
  for (const [name, text] of Object.entries(none)) assert.deepEqual(uses(text), [], name);
});

test('имя createRequire, записанное строкой в списке импорта или реэкспорта, читается до переименования; обычная строка и другое имя — нет', () => {
  const loads: Record<string, [string, string[]]> = {
    'import { "createRequire" as make } из локального': ["import { \"createRequire\" as make } from './shared.ts';", ['import:./shared.ts', 'create-require:null']],
    'import { "createRequire" as make } из node:module': ["import { \"createRequire\" as make } from 'node:module';", ['import:node:module', 'create-require:null']],
    'import { "createRequire" as make } из module': ["import { \"createRequire\" as make } from 'module';", ['import:module', 'create-require:null']],
    "import { 'createRequire' as make } (одинарные кавычки)": ["import { 'createRequire' as make } from './shared.ts';", ['import:./shared.ts', 'create-require:null']],
    'import type { "createRequire" as make }': ["import type { \"createRequire\" as make } from './shared.ts';", ['import:./shared.ts', 'create-require:null']],
    'export { "createRequire" as make } from': ["export { \"createRequire\" as make } from './shared.ts';", ['export-from:./shared.ts', 'create-require:null']],
    'export { "createRequire" as make } from node:module': ["export { \"createRequire\" as make } from 'node:module';", ['export-from:node:module', 'create-require:null']],
    'export { "createRequire" } from': ["export { \"createRequire\" } from 'module';", ['export-from:module', 'create-require:null']],
    'import { createRequire as make } (идентификатор, как прежде)': ["import { createRequire as make } from './shared.ts';", ['import:./shared.ts', 'create-require:null']],
  };
  for (const [name, [text, expected]] of Object.entries(loads)) {
    assert.deepEqual(kinds(text), expected, name);
    assert.ok(dynamicLoads(text).length > 0, `${name}: запрет альтернативной загрузки`);
  }
  // Контроли: другое строковое имя и значение-строка загрузкой не являются.
  const quiet: Record<string, [string, string[]]> = {
    'другое строковое имя': ["import { \"other\" as o } from './x.ts';", ['import:./x.ts']],
    'реэкспорт другого имени': ["export { \"other\" as o } from './x.ts';", ['export-from:./x.ts']],
    'строка-значение': ["const a = \"createRequire\";\nexport { a };", []],
    'строка в массиве и объекте': ["export const a = ['createRequire', { k: \"createRequire\" }];", []],
  };
  for (const [name, [text, expected]] of Object.entries(quiet)) { assert.deepEqual(kinds(text), expected, name); assert.deepEqual(dynamicLoads(text), [], name); }
});

test('обращение по литеральному имени члена — использование имени (new globalThis["WebSocket"](), holder["createConnection"]()); строка-значение и произвольный ключ — нет', () => {
  const names = (text: string): string[] => codeUses(text).filter((use) => use.kind === 'name').map((use) => use.name);
  assert.ok(names('new globalThis["WebSocket"]("ws://x");').includes('WebSocket'));
  assert.ok(names("new globalThis['XMLHttpRequest']();").includes('XMLHttpRequest'));
  assert.ok(names('holder["createConnection"]();').includes('createConnection'));
  assert.ok(names('holder?.["createConnection"]?.();').includes('createConnection'));
  assert.ok(names('new globalThis[`WebSocket`]("ws://x");').includes('WebSocket'));
  assert.ok(names('new globalThis.WebSocket("ws://x");').includes('WebSocket'));
  for (const text of ['export const a = "WebSocket";', "export const a = ['XMLHttpRequest', { k: 'createConnection' }];", 'export const a = `WebSocket ${1} createConnection`;', 'holder[key]();', 'holder["WebSocketLike"]();', '// holder["WebSocket"]\nexport const a = 1;']) {
    const found = names(text).filter((name) => name === 'WebSocket' || name === 'XMLHttpRequest' || name === 'createConnection');
    assert.deepEqual(found, [], text);
  }
});

test('new require(), строковые имена createRequire в деструктуризации, реэкспорте и ключе объекта читаются дерево-узлом; строка-значение и другое строковое имя — нет', () => {
  const loads: Record<string, [string, string[]]> = {
    'new require(x)': ["export const a = new require('x');", ['require:x']],
    'new holder.require(x)': ["export const a = new holder.require('x');", ['require:x']],
    "new holder['require'](x)": ["export const a = new holder['require']('x');", ['require:x']],
    'new require без скобок': ['export const a = new require;', ['require:null']],
    'деструктуризация со строковым ключом': ['const { "createRequire": make } = m;', ['create-require:null']],
    'реэкспорт make as "createRequire"': ["export { make as \"createRequire\" } from './shared.ts';", ['export-from:./shared.ts', 'create-require:null']],
    'реэкспорт "createRequire" as make': ["export { \"createRequire\" as make } from './shared.ts';", ['export-from:./shared.ts', 'create-require:null']],
    'ключ объекта': ['export const a = { "createRequire": 1 };', ['create-require:null']],
  };
  for (const [name, [text, expected]] of Object.entries(loads)) {
    assert.deepEqual(kinds(text), expected, name);
    assert.equal(dynamicLoads(text).length > 0, expected.length > 0, name);
  }
  for (const text of ['const { "require": r } = m;', 'const { "other": o } = m;', 'export const a = "createRequire";', "export { make as \"other\" } from './x.ts';"]) assert.deepEqual(dynamicLoads(text), [], text);
  const used = (text: string): string[] => codeUses(text).filter((use) => use.kind === 'name').map((use) => use.name);
  assert.ok(used("import { \"WebSocket\" as W } from 'x';").includes('WebSocket'));
  assert.ok(used('const { "XMLHttpRequest": X } = g;').includes('XMLHttpRequest'));
  assert.ok(used("export { w as \"createConnection\" } from 'x';").includes('createConnection'));
  assert.ok(used('export const a = { "WebSocket": 1 };').includes('WebSocket'));
  assert.ok(!used('export const a = "WebSocket"; export const b = [\'createConnection\'];').some((name) => name === 'WebSocket' || name === 'createConnection'));
  assert.deepEqual(codeUses('new holder.connect(); new holder["connect"](); holder.connect();').filter((use) => use.name === 'connect' && (use.kind === 'new' || use.kind === 'call')).map((use) => use.kind), ['new', 'new', 'call']);
});
