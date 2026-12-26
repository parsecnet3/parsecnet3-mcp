// Шлюзы гигиены исходников на синтетических деревьях `.ts` (test/hygiene.test.mjs, test/kernel-hygiene.test.mjs, test/operations-graph.test.mjs читают src/ через общие правила
// test/helpers/source-gates.ts). Здесь доказано, что нарушение в файле `.ts` ловится так же, как в `.mjs`, что чистое дерево проходит и что модуль в двух расширениях — отказ.
// Нарушения собираются во временном каталоге теста; в дерево проекта ничего не пишется.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { builtin, builtinImportProblems, fileOf, forbiddenCodeProblems, loadSourceTree, logicalSpecifier, operationModuleProblems, operationModules, specifiers } from './helpers/source-gates.ts';

/** Дерево исходников из файлов `путь → текст` во временном каталоге; убирается после обратного вызова. */
function withTree<T>(files: Record<string, string>, run: (root: string) => T): T {
  const root = mkdtempSync(join(tmpdir(), 'pn3-gates-'));
  try {
    for (const [path, text] of Object.entries(files)) {
      const file = join(root, ...path.split('/'));
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, text);
    }
    return run(root);
  } finally { rmSync(root, { recursive: true, force: true }); }
}

/** Чистое дерево в расширении `.ts`: транспорт вправе брать http/https и getCACertificates, настройки файла — fs, модуль операции — только ./declare. */
const CLEAN: Record<string, string> = {
  'server.ts': "import { run } from './kernel/index.ts';\nexport const start = (): void => { run(); };\n",
  'kernel/index.ts': "export { run } from './session.ts';\n",
  'kernel/session.ts': "export const run = (): number => 1;\n",
  'kernel/transport.ts': "import https from 'node:https';\nimport { getCACertificates } from 'node:tls';\nexport const roots = (): string[] => [String(https), ...getCACertificates()];\n",
  'kernel/config-file.ts': "import { readFile } from 'node:fs/promises';\nexport const load = (path: string): Promise<Buffer> => readFile(path);\n",
  'operations/declare.ts': 'export const declare = (): number => 1;\n',
  'operations/bind.ts': "import { run } from '../kernel/operation.ts';\nexport const bind = run;\n",
  'operations/index.ts': "import { declaration as alpha } from './Alpha.ts';\nexport { alpha };\n",
  'operations/Alpha.ts': "import { declare } from './declare.ts';\nexport const declaration = declare();\n",
};
/** Чистое дерево с добавками/заменами `.ts`-файлов. */
const tree = (changes: Record<string, string> = {}): Record<string, string> => ({ ...CLEAN, ...changes });

test('шлюзы читают `.ts`: чистое дерево проходит все три правила, файлы расширения `.ts` в списке; логические имена находят файл', () => {
  withTree(CLEAN, (root) => {
    const loaded = loadSourceTree(root);
    assert.ok(loaded.files.includes('kernel/transport.ts') && loaded.files.includes('operations/Alpha.ts'));
    assert.equal(fileOf(loaded, 'kernel/transport'), 'kernel/transport.ts');
    assert.deepEqual(forbiddenCodeProblems(loaded), []);
    assert.deepEqual(builtinImportProblems(loaded), []);
    assert.deepEqual(operationModuleProblems(loaded), []);
    assert.deepEqual(operationModules(loaded), ['Alpha.ts']);
  });
});

test('запрещённый импорт в `.ts` ловится обоими правилами: child_process, vm, net, os — и обычным, и типовым импортом', () => {
  for (const spec of ['node:child_process', 'child_process', 'node:vm', 'node:net', 'node:os']) {
    for (const form of [`import { x } from '${spec}';`, `import type { X } from '${spec}';`, `export type { X } from '${spec}';`, `import '${spec}';`]) {
      withTree(tree({ 'kernel/session.ts': `${form}\nexport const run = (): number => 1;\n` }), (root) => {
        const loaded = loadSourceTree(root);
        // Правило «запрещённых модулей» читает только `from '…'`-формы с одинарной кавычкой и побочные импорты; правило форм импорта — все.
        assert.ok(builtinImportProblems(loaded).some((line) => line.startsWith('kernel/session.ts: forbidden module')), `${form}: ${builtinImportProblems(loaded).join(' | ')}`);
        assert.ok(forbiddenCodeProblems(loaded).some((line) => line === `kernel/session.ts: forbidden module ${spec}`), `${form}: ${forbiddenCodeProblems(loaded).join(' | ')}`);
      });
    }
  }
});

test('http, https, tls — только kernel/transport; fs — только kernel/config-file; нарушение в `.ts` и в `.mjs` одинаково', () => {
  for (const extension of ['ts', 'mjs']) {
    for (const [spec, owner] of [['node:https', 'kernel/transport'], ['node:http', 'kernel/transport'], ['node:fs', 'kernel/config-file'], ['node:fs/promises', 'kernel/config-file'], ['fs', 'kernel/config-file']] as const) {
      withTree(tree({ [`kernel/refs.${extension}`]: `import x from '${spec}';\nexport default x;\n`, 'kernel/session.ts': "import './refs.ts';\nexport const run = (): number => 1;\n" }), (root) => {
        const problems = builtinImportProblems(loadSourceTree(root));
        assert.ok(problems.some((line) => line.startsWith(`kernel/refs.${extension}: `) && line.includes(`is allowed only in ${owner}`)), `${extension} ${spec}: ${problems.join(' | ')}`);
      });
    }
  }
});

test('узкое исключение для node:tls: только именованный getCACertificates и только в transport; другой импорт tls — отказ', () => {
  withTree(tree({ 'kernel/transport.ts': "import tls from 'node:tls';\nexport const roots = (): unknown => tls;\n" }), (root) => {
    const loaded = loadSourceTree(root);
    assert.ok(builtinImportProblems(loaded).some((line) => line.includes('kernel/transport: node:tls is allowed only as the named import getCACertificates')));
    assert.ok(forbiddenCodeProblems(loaded).some((line) => line.includes('kernel/transport.ts: node:tls is allowed only as the named import getCACertificates')));
  });
  withTree(tree({ 'kernel/refs.ts': "import { getCACertificates } from 'node:tls';\nexport const roots = getCACertificates;\n" }), (root) => {
    const loaded = loadSourceTree(root);
    assert.ok(forbiddenCodeProblems(loaded).some((line) => line === 'kernel/refs.ts: forbidden module node:tls'), forbiddenCodeProblems(loaded).join(' | '));
    assert.ok(builtinImportProblems(loaded).some((line) => line.includes('kernel/refs.ts: node:tls is allowed only in kernel/transport')));
  });
  withTree(tree({ 'kernel/transport.ts': "export const none = 1;\n" }), (root) => assert.ok(builtinImportProblems(loadSourceTree(root)).some((line) => line.includes('node:tls is allowed only as the named import getCACertificates'))));
  withTree((() => { const { 'kernel/transport.ts': _gone, ...rest } = CLEAN; return rest; })(), (root) => assert.deepEqual(builtinImportProblems(loadSourceTree(root)), ['kernel/transport: the module is missing']));
});

test('eval, динамический импорт, new Function, process.exit и сетевые вызовы в `.ts` ловятся; в комментарии те же слова — нет', () => {
  const bad: Record<string, string> = {
    eval: 'export const a = (s: string): unknown => eval(s);\n',
    'new Function': "export const a = (): unknown => new Function('return 1');\n",
    'dynamic import': "export const a = (): Promise<unknown> => import('./session.ts');\n",
    'process.exit': 'export const a = (): void => { process.exit(1); };\n',
    fetch: "export const a = (): Promise<Response> => fetch('http://127.0.0.1:9/');\n",
    connect: 'export const a = (s: { connect(): void }): void => { s.connect(); };\n',
  };
  for (const [name, text] of Object.entries(bad)) {
    withTree(tree({ 'kernel/refs.ts': text }), (root) => {
      const problems = forbiddenCodeProblems(loadSourceTree(root));
      assert.ok(problems.some((line) => line.startsWith('kernel/refs.ts: ')), `${name}: ${problems.join(' | ') || 'нет замечаний'}`);
    });
  }
  withTree(tree({ 'kernel/refs.ts': '// eval( and import(\n/* new Function( process.exit( */\nexport const a = 1;\n' }), (root) => assert.deepEqual(forbiddenCodeProblems(loadSourceTree(root)), []));
});

test('одно логическое имя в двух расширениях — отказ загрузки дерева, а не выбор файла', () => {
  withTree(tree({ 'kernel/transport.mjs': 'export const roots = 1;\n' }), (root) => assert.throws(() => loadSourceTree(root), /kernel\/transport\.mjs \+ kernel\/transport\.ts/));
  withTree(tree({ 'operations/Alpha.mjs': "import './declare.mjs';\n" }), (root) => assert.throws(() => loadSourceTree(root), /operations\/Alpha\.mjs \+ operations\/Alpha\.ts/));
});

test('слой операций: модуль `.ts` импортирует только ./declare (в любом расширении); реестр, ядро, встроенные модули, лишний или второй импорт и имя не по SDK — отказ', () => {
  const cases: Record<string, [string, RegExp]> = {
    registry: ["import { REGISTRY } from '../registry.ts';\nimport { declare } from './declare.ts';\n", /operations\/Beta\.ts: imports \["\.\.\/registry\.ts","\.\/declare\.ts"\]/],
    kernel: ["import { run } from '../kernel/session.ts';\n", /operations\/Beta\.ts: imports \["\.\.\/kernel\/session\.ts"\]/],
    builtin: ["import { readFileSync } from 'node:fs';\nimport { declare } from './declare.ts';\n", /imports \["node:fs","\.\/declare\.ts"\]/],
    'type import of another module': ["import type { X } from './Alpha.ts';\nimport { declare } from './declare.ts';\n", /imports \["\.\/Alpha\.ts","\.\/declare\.ts"\]/],
    none: ['export const declaration = 1;\n', /imports \[\]/],
    twice: ["import { declare } from './declare.ts';\nexport { declare } from './declare.ts';\n", /imports \["\.\/declare\.ts","\.\/declare\.ts"\]/],
  };
  for (const [name, [text, expected]] of Object.entries(cases)) {
    withTree(tree({ 'operations/Beta.ts': text }), (root) => {
      const problems = operationModuleProblems(loadSourceTree(root));
      assert.ok(problems.some((line) => expected.test(line)), `${name}: ${problems.join(' | ') || 'нет замечаний'}`);
    });
  }
  withTree(tree({ 'operations/lowercase.ts': "import { declare } from './declare.ts';\n" }), (root) => assert.ok(operationModuleProblems(loadSourceTree(root)).some((line) => line.includes('operations/lowercase.ts: not an <SdkName> module'))));
  // Путь к служебному модулю — точный: с расширением найденного файла. Без расширения, с чужим расширением, каталог и другой регистр — отказ.
  for (const [name, spec] of [['без расширения', './declare'], ['расширение другого вида', './declare.mjs'], ['каталог вместо файла', './declare/'], ['другой регистр', './Declare.ts']] as const) {
    withTree(tree({ 'operations/Alpha.ts': `import { declare } from '${spec}';\nexport const declaration = declare();\n` }), (root) => {
      const problems = operationModuleProblems(loadSourceTree(root));
      assert.ok(problems.some((line) => line.includes(`operations/Alpha.ts: imports ["${spec}"] instead of only ./declare.ts`)), `${name}: ${problems.join(' | ') || 'нет замечаний'}`);
    });
  }
  // Служебный модуль только в старом расширении: `.ts`-путь к нему — отказ, а точный `.mjs`-путь проходит.
  const { 'operations/declare.ts': _declare, ...withoutDeclare } = CLEAN;
  const declareMjs = 'export const declare = (): number => 1;\n';
  withTree({ ...withoutDeclare, 'operations/declare.mjs': declareMjs }, (root) => {
    assert.ok(operationModuleProblems(loadSourceTree(root)).some((line) => line.includes('operations/Alpha.ts: imports ["./declare.ts"] instead of only ./declare.mjs')));
  });
  withTree({ ...withoutDeclare, 'operations/declare.mjs': declareMjs, 'operations/Alpha.ts': "import { declare } from './declare.mjs';\nexport const declaration = declare();\n" }, (root) => assert.deepEqual(operationModuleProblems(loadSourceTree(root)), []));
  // Служебного модуля нет совсем: правило сообщает об этом, а не принимает любой путь.
  withTree(withoutDeclare, (root) => assert.ok(operationModuleProblems(loadSourceTree(root)).includes('operations/declare: the module is missing')));
});

test('извлечение импортов не зависит от алфавита имён: привязка в Unicode, строковое имя, несколько строк и комментарии между словами', () => {
  const dangerous = 'node:child_process';
  for (const text of [
    `import процесс from '${dangerous}';`, `import { процесс as запуск } from '${dangerous}';`, `import * as 进程 from '${dangerous}';`, `import ñandú, { ü } from "${dangerous}";`,
    `import {\n  a,\n  b as c,\n} from\n  '${dangerous}';`, `import { 'string name' as x } from '${dangerous}';`, `import /* c */ x from '${dangerous}';`, `import x // c\n  from '${dangerous}';`,
    `export { процесс } from '${dangerous}';`, `export * as 进程 from '${dangerous}';`, `import x from '${dangerous}' with { type: 'json' };`, `import '${dangerous}';`,
  ]) assert.deepEqual(specifiers(text), [dangerous], text);
  // Не является спецификатором: строки в теле, `import.meta`, динамический импорт, объявления `export`.
  for (const text of ["const a = 'from';\nconst b = 'node:fs';", 'export const a = 1;', 'export function f(): string { return "x from y"; }', 'const u = import.meta.url;', "const m = import('node:fs');", "export default 'node:fs';"]) assert.deepEqual(specifiers(text), [], text);
  assert.deepEqual(specifiers("import a from './a.ts';\nexport { a };\nimport b from './b.ts';\nexport * from './c.ts';"), ['./a.ts', './b.ts', './c.ts']);
  // Запрещённый модуль в такой записи ловится обоими правилами дерева.
  withTree(tree({ 'kernel/session.ts': `import процесс from '${dangerous}';\nexport const run = (): unknown => процесс;\n` }), (root) => {
    const loaded = loadSourceTree(root);
    assert.ok(forbiddenCodeProblems(loaded).includes(`kernel/session.ts: forbidden module ${dangerous}`));
    assert.ok(builtinImportProblems(loaded).some((line) => line.startsWith('kernel/session.ts: forbidden module')));
  });
});

test('извлечение импортов и логические имена: расширения не различаются, типовые формы читаются', () => {
  assert.deepEqual(specifiers("import type { A } from './a.ts'; export type { B } from \"./b.mjs\"; export * as ns from './c.ts'; import './d.ts';"), ['./a.ts', './d.ts', './b.mjs', './c.ts']);
  assert.equal(logicalSpecifier('../kernel/operation.ts'), '../kernel/operation');
  assert.equal(logicalSpecifier('../kernel/operation.mjs'), '../kernel/operation');
  assert.equal(logicalSpecifier('node:fs'), 'node:fs');
  assert.deepEqual(['node:fs/promises', 'fs', 'node:https', './x.ts', '/abs.ts'].map(builtin), ['fs', 'fs', 'https', null, null]);
});

test('настоящий src/: только файлы `.mjs` и `.ts`, других расширений нет, и загрузка дерева их читает', () => {
  const src = new URL('../src/', import.meta.url);
  const entries = readdirSync(src, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile());
  assert.ok(entries.length > 0, 'в src найдены модули');
  assert.deepEqual(entries.filter((entry) => !/\.(?:mjs|ts)$/.test(entry.name)).map((entry) => entry.name), []);
  assert.ok(loadSourceTree(fileURLToPath(src)).files.length > 0);
});
