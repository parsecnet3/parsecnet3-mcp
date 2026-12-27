// The one reader of module references and comments (test/helpers/module-syntax.ts): it reads the syntax tree of the real TypeScript parser, so what looks like an import in a string,
// a template, a regular expression or a comment is none, and a real import is never cut out by a comment mark that sits in a string. Every case below was a way past the earlier text search.
import assert from 'node:assert/strict';
import test from 'node:test';
import { commentsOf, dynamicLoads, moduleReferences, staticReferences, staticSpecifiers, stripComments } from './helpers/module-syntax.ts';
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
