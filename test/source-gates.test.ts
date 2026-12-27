// Шлюзы гигиены исходников на синтетических деревьях `.ts` (test/hygiene.test.ts, test/kernel-hygiene.test.ts, test/operations-graph.test.ts читают src/ через общие правила
// test/helpers/source-gates.ts). Здесь доказано, что нарушение в файле `.ts` ловится так же, как в `.mjs`, что чистое дерево проходит и что модуль в двух расширениях — отказ.
// Нарушения собираются во временном каталоге теста; в дерево проекта ничего не пишется.
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join, posix } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { linkInside, withTempTree as withTree } from './helpers/temp-tree.ts';
import { blankComments, dynamicLoads } from './helpers/module-syntax.ts';
import { type CodeRule, type SourceTree, KERNEL_MODULES, astRuleHits, builtin, builtinImportProblems, codeRuleHits, edgesOf, fileOf, forbiddenCodeProblems, kernelGraphProblems, kernelLayerEdgeProblems, loadSourceTree, loadsModule, localImports, logicalSpecifier, operationModuleProblems, operationModules, operationsServiceEdgeProblems, operationsUserProblems, processEnvReads, processEnvWrites, processUses, specifiers, unresolvedEdgeProblems, usesProcessMember } from './helpers/source-gates.ts';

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
  assert.ok(loadSourceTree(fileURLToPath(new URL('../', import.meta.url)), 'src').files.length > 0);
});

/** Дерево ядра и слоя операций в расширении `.ts`: каждый модуль ядра — пустой файл, `index` подключает все модули, слой операций и реестр связаны так, как требуют правила графа. */
function graphTree(changes: Record<string, string | null> = {}): Record<string, string> {
  const files: Record<string, string> = {
    'server.ts': "export const server = 1;\n",
    'registry.ts': "import './operations/index.ts';\nimport './operations/bind.ts';\nexport const registry = 1;\n",
    'kernel/index.ts': `${KERNEL_MODULES.map((name) => `import './${name}.ts';`).join('\n')}\n`,
    'kernel/bootstrap-internal.ts': "import '../operations/bind.ts';\nexport const bootstrapInternal = 1;\n",
    'kernel/soap.ts': "import './xml.ts';\nimport './types.ts';\nexport const soap = 1;\n",
    'kernel/types.ts': "import './xml.ts';\nexport const types = 1;\n",
    'operations/declare.ts': 'export const declare = (): number => 1;\n',
    'operations/bind.ts': "import '../kernel/operation.ts';\nimport '../kernel/types.ts';\nimport '../kernel/wsdl-types.ts';\nexport const bind = 1;\n",
    'operations/index.ts': "import './Alpha.ts';\nexport const index = 1;\n",
    'operations/Alpha.ts': "import './declare.ts';\nexport const declaration = 1;\n",
  };
  for (const name of KERNEL_MODULES) if (files[`kernel/${name}.ts`] === undefined) files[`kernel/${name}.ts`] = `export const ${name.replaceAll('-', '_')} = 1;\n`;
  for (const [path, text] of Object.entries(changes)) { if (text === null) delete files[path]; else files[path] = text; }
  return files;
}
const OLD_BLIND = (text: string): string[] => specifiers(text).map(logicalSpecifier);

test('рёбра по настоящим файлам: чистое дерево `.ts`, смесь `.mjs` и `.ts` с точными путями и дерево реального src/ проходят все правила графа', () => {
  withTree(graphTree(), (root) => {
    const loaded = loadSourceTree(root);
    assert.deepEqual(kernelGraphProblems(loaded), []);
    assert.deepEqual(kernelLayerEdgeProblems(loaded), []);
    assert.deepEqual(operationsServiceEdgeProblems(loaded), []);
    assert.deepEqual(operationsUserProblems(loaded), []);
    assert.deepEqual(unresolvedEdgeProblems(loaded), []);
  });
  // Часть модулей уже `.ts`, остальные ещё `.mjs`: пути в импортах названы с расширением найденного файла.
  const { 'kernel/xml.ts': _x, 'operations/bind.ts': _b, ...rest } = graphTree();
  withTree({ ...rest, 'kernel/xml.mjs': 'export const xml = 1;\n', 'operations/bind.mjs': "import '../kernel/operation.ts';\nimport '../kernel/types.ts';\nimport '../kernel/wsdl-types.ts';\nexport const bind = 1;\n",
    'kernel/soap.ts': "import './xml.mjs';\nimport './types.ts';\nexport const soap = 1;\n", 'kernel/types.ts': "import './xml.mjs';\nexport const types = 1;\n",
    'kernel/index.ts': `${KERNEL_MODULES.map((name) => `import './${name}.${name === 'xml' ? 'mjs' : 'ts'}';`).join('\n')}\n`,
    'registry.ts': "import './operations/index.ts';\nimport './operations/bind.mjs';\nexport const registry = 1;\n", 'kernel/bootstrap-internal.ts': "import '../operations/bind.mjs';\nexport const bootstrapInternal = 1;\n" }, (root) => {
    const loaded = loadSourceTree(root);
    assert.deepEqual(kernelGraphProblems(loaded), []);
    assert.deepEqual(operationsServiceEdgeProblems(loaded), []);
    assert.deepEqual(operationsUserProblems(loaded), []);
  });
  const real = loadSourceTree(fileURLToPath(new URL('../', import.meta.url)), 'src');
  assert.deepEqual(unresolvedEdgeProblems(real), []);
  assert.deepEqual(kernelGraphProblems(real), []);
  assert.deepEqual(operationsServiceEdgeProblems(real), []);
  assert.deepEqual(operationsUserProblems(real), []);
});

test('подмена расширения без создания файла — отказ у каждого правила графа ядра; прежнее сравнение без расширения такую подмену пропускало', () => {
  const cases: Record<string, [Record<string, string>, RegExp]> = {
    'ребро модуля ядра на другое расширение': [{ 'kernel/soap.ts': "import './xml.mjs';\nimport './types.ts';\nexport const soap = 1;\n" }, /kernel\/soap\.ts: \.\/xml\.mjs names no file of the tree/],
    'index ядра: ./errors.mjs при errors.ts': [{ 'kernel/index.ts': `${KERNEL_MODULES.map((name) => `import './${name}.${name === 'errors' ? 'mjs' : 'ts'}';`).join('\n')}\n` }, /kernel\/index\.ts: \.\/errors\.mjs names no file of the tree/],
    'ребро на файл, которого нет': [{ 'kernel/soap.ts': "import './xml.ts';\nimport './nothing.ts';\nexport const soap = 1;\n" }, /kernel\/soap\.ts: \.\/nothing\.ts names no file/],
    'ребро без расширения': [{ 'kernel/soap.ts': "import './xml';\nimport './types.ts';\nexport const soap = 1;\n" }, /kernel\/soap\.ts: \.\/xml names no file/],
    'другой регистр': [{ 'kernel/soap.ts': "import './XML.ts';\nimport './types.ts';\nexport const soap = 1;\n" }, /kernel\/soap\.ts: \.\/XML\.ts names no file/],
    'выход за корень дерева': [{ 'kernel/soap.ts': "import '../../xml.ts';\nimport './types.ts';\nexport const soap = 1;\n" }, /kernel\/soap\.ts: \.\.\/\.\.\/xml\.ts names no file/],
  };
  for (const [name, [change, expected]] of Object.entries(cases)) {
    withTree(graphTree(change), (root) => {
      const loaded = loadSourceTree(root);
      const problems = kernelGraphProblems(loaded);
      assert.ok(problems.some((line) => expected.test(line)), `${name}: ${problems.join(' | ') || 'нет замечаний'}`);
    });
  }
  // Контроль слепого пятна: прежнее сравнение «имя без расширения» принимало `./errors.mjs` как `./errors` и не замечало, что такого файла нет.
  assert.ok(OLD_BLIND("import './errors.mjs';").includes('./errors'));
  // Правила направления слоя типов: отсутствующий файл — отказ, существующий запрещённый — отказ.
  withTree(graphTree({ 'kernel/types.ts': "import './soap.mjs';\nexport const types = 1;\n" }), (root) => assert.ok(kernelLayerEdgeProblems(loadSourceTree(root)).some((line) => /kernel\/types\.ts: \.\/soap\.mjs names no file/.test(line))));
  withTree(graphTree({ 'kernel/types.ts': "import './soap.ts';\nexport const types = 1;\n" }), (root) => assert.ok(kernelLayerEdgeProblems(loadSourceTree(root)).some((line) => /kernel\/types\.ts: imports soap/.test(line))));
  withTree(graphTree({ 'kernel/wsdl-types.ts': "import './session.mjs';\nexport const wsdl = 1;\n" }), (root) => assert.ok(kernelLayerEdgeProblems(loadSourceTree(root)).some((line) => /kernel\/wsdl-types\.ts: \.\/session\.mjs names no file/.test(line))));
  withTree(graphTree({ 'kernel/wsdl-types.ts': "import './session.ts';\nexport const wsdl = 1;\n" }), (root) => assert.ok(kernelLayerEdgeProblems(loadSourceTree(root)).some((line) => /wsdl-types imports the layer above/.test(line))));
});

test('подмена расширения без создания файла — отказ у каждого правила слоя операций: bind, index и импортёры слоя', () => {
  const bindWith = (operation: string): string => `import '../kernel/${operation}';\nimport '../kernel/types.ts';\nimport '../kernel/wsdl-types.ts';\nexport const bind = 1;\n`;
  withTree(graphTree({ 'operations/bind.ts': bindWith('operation.mjs') }), (root) => {
    const problems = operationsServiceEdgeProblems(loadSourceTree(root));
    assert.ok(problems.some((line) => /operations\/bind\.ts: imports \[.*operation\.mjs.*\] \(resolved to \[.*null.*\]\)/.test(line)), problems.join(' | ') || 'нет замечаний');
  });
  assert.deepEqual(OLD_BLIND(bindWith('operation.mjs')).sort(), ['../kernel/operation', '../kernel/types', '../kernel/wsdl-types'], 'прежнее сравнение это принимало');
  withTree(graphTree({ 'operations/index.ts': "import './Alpha.mjs';\nexport const index = 1;\n" }), (root) => {
    const problems = operationsServiceEdgeProblems(loadSourceTree(root));
    assert.ok(problems.some((line) => /operations\/index\.ts: imports \["\.\/Alpha\.mjs"\] instead of exactly the operation modules \["\.\/Alpha\.ts"\]/.test(line)), problems.join(' | ') || 'нет замечаний');
    assert.ok(problems.some((line) => /operations\/index\.ts: \.\/Alpha\.mjs names no file/.test(line)));
  });
  withTree(graphTree({ 'operations/declare.ts': "import '../kernel/types.ts';\nexport const declare = 1;\n" }), (root) => assert.ok(operationsServiceEdgeProblems(loadSourceTree(root)).some((line) => /operations\/declare\.ts: imports something/.test(line))));
  withTree(graphTree({ 'operations/index.ts': "import './Beta.ts';\nimport './Alpha.ts';\nexport const index = 1;\n", 'operations/Beta.ts': "import './declare.ts';\nexport const declaration = 2;\n" }), (root) => {
    assert.ok(operationsServiceEdgeProblems(loadSourceTree(root)).some((line) => /instead of exactly the operation modules/.test(line) || /alphabetical/.test(line)));
  });
  withTree(graphTree({ 'registry.ts': "import './operations/index.ts';\nimport './operations/bind.mjs';\nexport const registry = 1;\n" }), (root) => {
    const problems = operationsUserProblems(loadSourceTree(root));
    assert.ok(problems.some((line) => /registry\.ts: \.\/operations\/bind\.mjs names no file/.test(line)), problems.join(' | ') || 'нет замечаний');
    assert.ok(problems.some((line) => /the importers of the operations layer/.test(line)), 'импортёр, не нашедший файл, не засчитывается как настоящий');
  });
  withTree(graphTree({ 'kernel/session.ts': "import '../operations/Alpha.ts';\nexport const session = 1;\n" }), (root) => assert.ok(operationsUserProblems(loadSourceTree(root)).some((line) => /kernel\/session → operations\/Alpha/.test(line))));
  withTree(graphTree({ 'registry.ts': "import './operations/index.ts';\nimport './operations/bind.ts';\nimport './operations/Alpha.ts';\nexport const registry = 1;\n" }), (root) => assert.ok(operationsUserProblems(loadSourceTree(root)).some((line) => /registry imports an operation module directly/.test(line))));
});

test('слой операций: `declare` и `bind` могут иметь `import type` из contracts/kernel.d.mts (стирается до загрузки); любой иной импорт, обычный импорт контракта и лишний модуль ядра в bind — по-прежнему отказ', () => {
  const contract = '../../contracts/kernel.d.mts';
  const bindWith = (...extra: string[]): string => `${extra.join('\n')}\nimport '../kernel/operation.ts';\nimport '../kernel/types.ts';\nimport '../kernel/wsdl-types.ts';\nexport const bind = 1;\n`;
  const problemsOf = (changes: Record<string, string | null>): string[] => {
    let problems: string[] = [];
    withTree(graphTree(changes), (root) => { const loaded = loadSourceTree(root); problems = [...operationsServiceEdgeProblems(loaded), ...unresolvedEdgeProblems(loaded)]; });
    return problems;
  };
  const accepted: Record<string, Record<string, string>> = {
    'declare: именованные типы': { 'operations/declare.ts': `import type { A, B } from '${contract}';\nexport const declare = 1;\n` },
    'declare: пространство имён': { 'operations/declare.ts': `import type * as Contract from "${contract}";\nexport const declare = 1;\n` },
    'bind: именованные типы': { 'operations/bind.ts': bindWith(`import type { A } from '${contract}';`) },
  };
  for (const [name, changes] of Object.entries(accepted)) assert.deepEqual(problemsOf(changes), [], name);
  const refused: Record<string, [Record<string, string>, RegExp]> = {
    'declare: обычный импорт контракта': [{ 'operations/declare.ts': `import { A } from '${contract}';\nexport const declare = 1;\n` }, /operations\/declare\.ts: imports something/],
    'declare: встроенный type остаётся в коде': [{ 'operations/declare.ts': `import { type A } from '${contract}';\nexport const declare = 1;\n` }, /operations\/declare\.ts: imports something/],
    'declare: import type из ядра': [{ 'operations/declare.ts': "import type { A } from '../kernel/types.ts';\nexport const declare = 1;\n" }, /operations\/declare\.ts: imports something/],
    'declare: тип в позиции типа через import()': [{ 'operations/declare.ts': `export type A = import('${contract}').B;\nexport const declare = 1;\n` }, /operations\/declare\.ts: imports something/],
    'declare: реэкспорт типа': [{ 'operations/declare.ts': `export type { A } from '${contract}';\nexport const declare = 1;\n` }, /operations\/declare\.ts: imports something/],
    'bind: обычный импорт контракта': [{ 'operations/bind.ts': bindWith(`import { A } from '${contract}';`) }, /operations\/bind\.ts: imports/],
    'bind: четвёртый модуль ядра рядом с типами контракта': [{ 'operations/bind.ts': bindWith(`import type { A } from '${contract}';`, "import '../kernel/schema.ts';") }, /operations\/bind\.ts: imports/],
    'bind: контракт не по тому пути': [{ 'operations/bind.ts': bindWith("import type { A } from '../../contracts/other.d.mts';") }, /names no file of the tree/],
  };
  for (const [name, [changes, expected]] of Object.entries(refused)) {
    const problems = problemsOf(changes);
    assert.ok(problems.some((line) => expected.test(line)), `${name}: ${problems.join(' | ') || 'нет замечаний'}`);
  }
});

test('дерево проекта читается от корня: `src` — ссылка или junction за пределы корня — отказ; настоящая папка читается; чтение от самой папки, как прежде, ссылку не замечало', (t) => {
  withTree({ 'outside/kernel/x.ts': 'export const x = 1;\n', 'real/kernel/y.ts': 'export const y = 1;\n' }, (root) => {
    assert.deepEqual(loadSourceTree(root, 'real').files, ['kernel/y.ts']);
    if (!linkInside(root, 'src', join(root, 'outside'), 'dir', t)) return;
    assert.throws(() => loadSourceTree(root, 'src'), /The source area src\/: src is not a regular folder/);
    assert.deepEqual(loadSourceTree(join(root, 'src')).files, ['kernel/x.ts'], 'контроль: корень, суженный до самой ссылки, обход принимает');
  });
});

/** Прежнее разрешение ребра: путь нормализуется по тексту, и всё, что не начинается с точки, рёбрами не считается. */
const oldEdge = (files: readonly string[], file: string, spec: string): boolean | undefined => {
  if (!spec.startsWith('.')) return undefined;
  const path = posix.normalize(posix.join(posix.dirname(file), spec));
  return !path.startsWith('..') && files.includes(path);
};

test('абсолютный адрес файла (`file:`, `/…`, `C:\\…`, `\\\\host\\…`) — ребро без цели: из постороннего модуля в слой операций и из/в индекс ядра он отвергается, а не не замечается', () => {
  const addresses = ['file:///synthetic/src/operations/Alpha.ts', 'FILE:///synthetic/src/operations/Alpha.ts', '/synthetic/src/operations/Alpha.ts', 'C:\\synthetic\\src\\operations\\Alpha.ts', '\\\\host\\share\\operations\\Alpha.ts'];
  for (const address of addresses) {
    withTree(graphTree({ 'kernel/session.ts': `import ${JSON.stringify(address)};\nexport const session = 1;\n` }), (root) => {
      const loaded = loadSourceTree(root);
      const users = operationsUserProblems(loaded);
      assert.ok(users.some((line) => line.startsWith('kernel/session.ts: ') && line.includes('names no file of the tree (an absolute file address)')), `${address}: ${users.join(' | ') || 'нет замечаний'}`);
      assert.ok(users.some((line) => /the importers of the operations layer/.test(line)), `${address}: посторонний импортёр слоя операций назван`);
      assert.ok(kernelGraphProblems(loaded).some((line) => line.includes('an absolute file address')), address);
    });
    withTree(graphTree({ 'kernel/index.ts': `${KERNEL_MODULES.map((name) => `import './${name}.ts';`).join('\n')}\nimport ${JSON.stringify(address)};\n` }), (root) => {
      const problems = kernelGraphProblems(loadSourceTree(root));
      assert.ok(problems.some((line) => line.startsWith('kernel/index.ts: ') && line.includes('(an absolute file address)')), `${address}: ${problems.join(' | ') || 'нет замечаний'}`);
    });
  }
  // Реэкспорт и адрес в операции: те же отказы; без адреса дерево чисто.
  withTree(graphTree({ 'kernel/session.ts': "export * from 'file:///synthetic/src/operations/index.ts';\n" }), (root) => assert.ok(operationsUserProblems(loadSourceTree(root)).some((line) => line.includes('(an absolute file address)'))));
  withTree(graphTree(), (root) => assert.deepEqual([...operationsUserProblems(loadSourceTree(root)), ...kernelGraphProblems(loadSourceTree(root))], []));
});

test('локальное ребро: `?`, `#`, процентное кодирование и обратная косая — отказ; `..` после несуществующей папки — отказ; существующая папка и обычный `..` проходят', () => {
  const soapWith = (spec: string): Record<string, string> => ({ 'kernel/soap.ts': `import ${JSON.stringify(spec)};\nimport './types.ts';\nexport const soap = 1;\n` });
  const refused: Record<string, [string, RegExp]> = {
    'запрос, за которым — «..» (текстом это kernel/xml.ts)': ['./absent?x/../xml.ts', /a query, a fragment or a percent-encoding/],
    'запрос у существующего файла': ['./xml.ts?x', /a query/],
    'фрагмент': ['./xml.ts#part', /a query/],
    'закодированная точка': ['./%2e/xml.ts', /percent-encoding/],
    'закодированные две точки': ['./%2e%2e/kernel/xml.ts', /percent-encoding/],
    'закодированное расширение': ['./xml%2ets', /percent-encoding/],
    'закодированная косая': ['./sub%2fxml.ts', /percent-encoding/],
    'обратная косая': ['.\\xml.ts', /not a relative path|a query/],
    '«..» после папки, которой нет': ['./nodir/../xml.ts', /the folder kernel\/nodir\/ does not exist/],
    'две несуществующие папки': ['./a/b/../../xml.ts', /the folder kernel\/a\/ does not exist/],
    '«..» после несуществующей папки вне kernel': ['../nodir/../kernel/xml.ts', /the folder nodir\/ does not exist/],
    'выход за корень': ['../../xml.ts', /leaves the tree/],
    'пустой сегмент': ['.//xml.ts', /an empty segment/],
    'имя папки': ['./', /names a folder/],
    'точка в начале имени пакета': ['.xml.ts', /not a relative path/],
  };
  for (const [name, [spec, expected]] of Object.entries(refused)) {
    withTree(graphTree(soapWith(spec)), (root) => {
      const loaded = loadSourceTree(root);
      const problems = kernelGraphProblems(loaded);
      // Спецификатор читается как записан в тексте (обратная косая в строке — удвоенная).
      // Спецификатор — значение строки в дереве (то, что читает загрузчик): обратная косая в записи `".\\xml.ts"` — один символ.
      assert.ok(problems.some((line) => line.startsWith(`kernel/soap.ts: ${spec} names no file of the tree`) && expected.test(line)), `${name}: ${problems.join(' | ') || 'нет замечаний'}`);
      const edge = edgesOf(loaded, 'kernel/soap.ts').find((item) => item.spec === spec);
      assert.equal(edge?.target, null, name);
    });
  }
  // Прежнее разрешение по тексту принимало эти записи за настоящее ребро на kernel/xml.ts.
  const files = ['kernel/xml.ts', 'kernel/types.ts', 'kernel/soap.ts'];
  for (const spec of ['./absent?x/../xml.ts', './nodir/../xml.ts', './a/b/../../xml.ts']) assert.equal(oldEdge(files, 'kernel/soap.ts', spec), true, `прежнее правило: ${spec}`);
  // Положительные контроли: существующая папка перед «..», обычные относительные пути и голые спецификаторы по-прежнему.
  const accepted = ['./xml.ts', './../kernel/xml.ts', '../kernel/xml.ts', './../kernel/./xml.ts'];
  for (const spec of accepted) {
    withTree(graphTree(soapWith(spec)), (root) => {
      const loaded = loadSourceTree(root);
      assert.equal(edgesOf(loaded, 'kernel/soap.ts').find((item) => item.spec === spec)?.target, 'kernel/xml', spec);
      assert.deepEqual(unresolvedEdgeProblems(loaded), [], spec);
    });
  }
  withTree(graphTree({ 'kernel/config-file.ts': "import { readFile } from 'node:fs/promises';\nimport undici from 'undici';\nimport 'fs';\nexport const load = readFile;\nexport const u = undici;\n" }), (root) => {
    const loaded = loadSourceTree(root);
    assert.deepEqual(edgesOf(loaded, 'kernel/config-file.ts'), [], 'встроенные и пакетные спецификаторы рёбрами не считаются');
    assert.deepEqual(unresolvedEdgeProblems(loaded), []);
    assert.ok(builtinImportProblems(loaded).every((line) => !line.startsWith('kernel/config-file.ts')), 'правила встроенных модулей прежние: fs в config-file допустим');
  });
});

test('типы контракта: `import type` из contracts/kernel.d.mts — не ребро графа; любой иной импорт этого файла и любой другой путь за пределы дерева — ребро без цели', () => {
  const contract = '../../contracts/kernel.d.mts';
  const accepted: Record<string, string> = {
    'именованные типы': `import type { A, B } from '${contract}';`,
    'пространство имён': `import type * as Contract from "${contract}";`,
    'многострочный список': `import type {\n  A,\n  B,\n} from '${contract}';`,
  };
  for (const [name, line] of Object.entries(accepted)) {
    withTree(graphTree({ 'kernel/errors.ts': `${line}\nexport const errors = 1;\n` }), (root) => {
      const loaded = loadSourceTree(root);
      assert.deepEqual(edgesOf(loaded, 'kernel/errors.ts'), [], name);
      assert.deepEqual([...unresolvedEdgeProblems(loaded), ...kernelGraphProblems(loaded)], [], name);
    });
  }
  // Файл в корне дерева достаёт до контракта на один шаг вверх; два шага — уже выход за корень.
  withTree(graphTree({ 'registry.ts': "import './operations/index.ts';\nimport './operations/bind.ts';\nimport type { A } from '../contracts/kernel.d.mts';\nexport const registry = 1;\n" }), (root) => {
    const loaded = loadSourceTree(root);
    assert.deepEqual(unresolvedEdgeProblems(loaded), []);
    assert.deepEqual(operationsUserProblems(loaded), []);
  });
  const refused: Record<string, [string, RegExp]> = {
    'обычный импорт': [`import { A } from '${contract}';`, /may only be imported with `import type`/],
    'встроенный type в обычном импорте (остаётся в коде при verbatimModuleSyntax)': [`import { type A } from '${contract}';`, /may only be imported with `import type`/],
    'импорт ради побочного эффекта': [`import '${contract}';`, /may only be imported with `import type`/],
    'реэкспорт типа': [`export type { A } from '${contract}';`, /may only be imported with `import type`/],
    'другой файл в contracts': ["import type { A } from '../../contracts/other.d.mts';", /\.\.\/\.\.\/contracts\/other\.d\.mts names no file of the tree \(leaves the tree\)/],
    'контракт на уровне дерева': ["import type { A } from '../contracts/kernel.d.mts';", /\.\.\/contracts\/kernel\.d\.mts names no file of the tree/],
    'лишние шаги вверх': ["import type { A } from '../../../contracts/kernel.d.mts';", /names no file of the tree \(leaves the tree\)/],
    'путь с «.» внутри': ["import type { A } from '.././../contracts/kernel.d.mts';", /names no file of the tree/],
  };
  for (const [name, [line, expected]] of Object.entries(refused)) {
    withTree(graphTree({ 'kernel/errors.ts': `${line}\nexport const errors = 1;\n` }), (root) => {
      const loaded = loadSourceTree(root);
      const problems = unresolvedEdgeProblems(loaded);
      assert.ok(problems.some((item) => item.startsWith('kernel/errors.ts: ') && expected.test(item)), `${name}: ${problems.join(' | ') || 'нет замечаний'}`);
      assert.ok(kernelGraphProblems(loaded).some((item) => expected.test(item)), name);
    });
  }
  // Один `import type` не покрывает второй, обычный, импорт того же файла: ребро без цели остаётся ровно одно.
  withTree(graphTree({ 'kernel/errors.ts': `import type { A } from '${contract}';\nimport { B } from '${contract}';\nexport const errors = 1;\n` }), (root) => {
    const edges = edgesOf(loadSourceTree(root), 'kernel/errors.ts');
    assert.equal(edges.length, 1);
    assert.equal(edges[0]?.target, null);
  });
  // Комментарий и строка не заменяют импорт: упоминание `import type` в комментарии не засчитывается.
  withTree(graphTree({ 'kernel/errors.ts': `// import type { A } from '${contract}';\nimport { B } from '${contract}';\nexport const errors = 1;\n` }), (root) => {
    assert.equal(edgesOf(loadSourceTree(root), 'kernel/errors.ts')[0]?.target, null);
  });
  // Строка с текстом разрешённого импорта не покрывает настоящий: каждый настоящий импорт разбирается по своему синтаксису (мутация: строка `import type { ( } from '…'` и побочный импорт).
  // Те же рёбра читает test/distribution.test.ts через `localImports`, поэтому настоящий импорт виден и ему.
  const decoys: Record<string, string> = {
    'строка с невалидным списком': `const note = "import type { ( } from '${contract}'";`,
    'строка с валидным по виду type-импортом': `const note = "import type { A } from '${contract}'";`,
    'шаблонная строка с type-импортом': `const note = \`import type { A } from '${contract}'\`;`,
    'вторая строка того же текста': `const note = "import type * as C from '${contract}'";\nconst other = 'import type { A } from "${contract}"';`,
  };
  const realImports: Record<string, string> = {
    'побочный импорт': `import '${contract}';`,
    'обычный импорт': `import { B } from '${contract}';`,
    'импорт с встроенным type': `import { type B } from '${contract}';`,
    'реэкспорт типа': `export type { B } from '${contract}';`,
  };
  for (const [decoyName, decoy] of Object.entries(decoys)) {
    for (const [realName, real] of Object.entries(realImports)) {
      withTree(graphTree({ 'kernel/errors.ts': `${decoy}\n${real}\nexport const errors = 1;\n` }), (root) => {
        const loaded = loadSourceTree(root);
        const refusedEdges = edgesOf(loaded, 'kernel/errors.ts').filter((edge) => edge.target === null && edge.spec === contract);
        assert.ok(refusedEdges.length >= 1, `${decoyName} + ${realName}: настоящий импорт принят`);
        assert.ok(unresolvedEdgeProblems(loaded).some((item) => item.startsWith('kernel/errors.ts: ') && /may only be imported with `import type`/.test(item)), `${decoyName} + ${realName}`);
        assert.ok(kernelGraphProblems(loaded).some((item) => /may only be imported with `import type`/.test(item)), `${decoyName} + ${realName}: граф ядра`);
        const seen = localImports(loaded, 'kernel/errors.ts').filter((clause) => clause.spec === contract);
        assert.ok(seen.some((clause) => !clause.typeOnly || clause.kind === 'export-from'), `${decoyName} + ${realName}: обход достижимости не видит настоящий импорт`);
      });
    }
  }
  // Без настоящего импорта строка с текстом такого импорта — просто строка: рёбер нет, замечаний нет.
  withTree(graphTree({ 'kernel/errors.ts': `${decoys['строка с невалидным списком']}\nexport const errors = 1;\n` }), (root) => {
    const loaded = loadSourceTree(root);
    assert.deepEqual(edgesOf(loaded, 'kernel/errors.ts'), []);
    assert.deepEqual(unresolvedEdgeProblems(loaded), []);
  });
  // Допустимый type-only импорт виден обходу достижимости как не-ребро, а любой иной — как ребро на файл за пределами дерева.
  withTree(graphTree({ 'kernel/errors.ts': `import type { A } from '${contract}';\nexport const errors = 1;\n` }), (root) => assert.deepEqual(localImports(loadSourceTree(root), 'kernel/errors.ts'), []));
  withTree(graphTree({ 'kernel/errors.ts': `import type from '${contract}';\nexport const errors = 1;\n` }), (root) => assert.ok(edgesOf(loadSourceTree(root), 'kernel/errors.ts').some((edge) => edge.target === null), 'import type from — это импорт по умолчанию, не type-only'));
});

test('правила графа и гигиены читают дерево разбора: знаки комментария и слова import, require, eval в строках и шаблонах не прячут настоящий импорт и не создают ложный', () => {
  const contract = '../../contracts/kernel.d.mts';
  const between = (middle: string): string => `const open = '/*';\n${middle}\nconst close = '*/';\nexport const errors = 1;\n`;
  // Граф ядра: errors вправе зависеть только от shared; импорт annotations, спрятанный любым способом, — отказ; импорт контракта без type — отказ.
  const hidden: Record<string, string> = {
    'между строками с /* и */': between("import './annotations.ts';"),
    'from без пробела': between("import{a}from'./annotations.ts';"),
    'между строками, перенос и комментарии внутри записи': between("import /* c */ {\n  a,\n} from // d\n  './annotations.ts';"),
    'после строки с «; //» внутри': "const s = \"x; // y\"; import './annotations.ts';\nexport const errors = 1;\n",
    'после шаблонной строки с import': "const t = `import x from './shared.ts'`;\nimport './annotations.ts';\nexport const errors = 1;\n",
    'после шаблона с переносами и //': "const t = `\n// not a comment\nimport x from './shared.ts'\n`; import './annotations.ts';\nexport const errors = 1;\n",
    'реэкспорт между строками': between("export { a } from './annotations.ts';"),
  };
  for (const [name, text] of Object.entries(hidden)) {
    withTree(graphTree({ 'kernel/errors.ts': text }), (root) => {
      const problems = kernelGraphProblems(loadSourceTree(root));
      assert.ok(problems.some((line) => /kernel\/errors\.ts: the dependency \.\/annotations\.ts is outside the graph of the module errors/.test(line)), `${name}: ${problems.join(' | ') || 'нет замечаний'}`);
    });
  }
  // Мутация: побочный и обычный импорт контракта между строками с /* и */, после «; //» и после шаблона — отказ; допустимый type-импорт в тех же местах — не ребро.
  const contractForms: Record<string, string> = {
    'побочный между строками с /* и */': between(`import '${contract}';`),
    'обычный между строками с /* и */': between(`import { A } from '${contract}';`),
    'побочный после «; //» внутри строки': `const s = "x; // y"; import '${contract}';\nexport const errors = 1;\n`,
    'побочный после шаблона с import type': `const t = \`import type { A } from '${contract}'\`;\nimport '${contract}';\nexport const errors = 1;\n`,
    'без пробела': between(`import{A}from'${contract}';`),
  };
  for (const [name, text] of Object.entries(contractForms)) {
    withTree(graphTree({ 'kernel/errors.ts': text }), (root) => {
      const loaded = loadSourceTree(root);
      assert.ok(unresolvedEdgeProblems(loaded).some((line) => /may only be imported with `import type`/.test(line)), `${name}: ${unresolvedEdgeProblems(loaded).join(' | ') || 'нет замечаний'}`);
      assert.ok(localImports(loaded, 'kernel/errors.ts').some((clause) => clause.spec === contract), `${name}: обход достижимости не видит импорт`);
    });
  }
  withTree(graphTree({ 'kernel/errors.ts': between(`import type { A } from '${contract}';`) }), (root) => {
    const loaded = loadSourceTree(root);
    assert.deepEqual(edgesOf(loaded, 'kernel/errors.ts'), []);
    assert.deepEqual(localImports(loaded, 'kernel/errors.ts'), []);
    assert.deepEqual(kernelGraphProblems(loaded), []);
  });
  // Ложных срабатываний нет: строки, шаблоны, регулярные выражения и комментарии со словами импорта дерево не меняют.
  const harmless = "const a = \"import x from './annotations.ts'\";\nconst t = `import './annotations.ts'; import('./annotations.ts'); require('node:fs')`;\nconst re = /import\\s+x\\s+from\\s+'.\\/annotations.ts'/;\n// import './annotations.ts';\n/* export * from './annotations.ts'; */\nexport const errors = 1;\n";
  withTree(graphTree({ 'kernel/errors.ts': harmless }), (root) => {
    const loaded = loadSourceTree(root);
    assert.deepEqual(kernelGraphProblems(loaded), []);
    assert.deepEqual(edgesOf(loaded, 'kernel/errors.ts'), []);
  });
  // Правила гигиены — объединение прежних текстовых правил и дерева: слова в комментариях (и знаки комментария в строках) не срабатывают ни там, ни там; слова в строках прежние текстовые правила видели всегда (так и оставлено), дерево — нет.
  const commentsOnly = "const open = '/*';\n// import('./annotations.ts'); require('fs'); createRequire; eval(s); process.exit(1)\n/* new Function('x'); fetch(u); x.connect(1); import 'node:vm' */\nexport const errors = 1;\nconst close = '*/';\n";
  withTree(tree({ 'kernel/errors.ts': commentsOnly }), (root) => {
    const loaded = loadSourceTree(root);
    assert.deepEqual([...forbiddenCodeProblems(loaded), ...builtinImportProblems(loaded)], []);
  });
  withTree(tree({ 'kernel/errors.ts': harmless }), (root) => {
    const loaded = loadSourceTree(root);
    assert.ok(builtinImportProblems(loaded).includes('kernel/errors.ts: dynamic import or require'), 'слова в строках: прежнее текстовое правило срабатывало и срабатывает');
    assert.deepEqual(dynamicLoads(harmless), [], 'дерево слова в строке загрузкой не считает');
  });
  // Правила запрещённого кода и встроенных модулей: `import()`, `require`, `createRequire`, запрещённый модуль и `eval`, спрятанные между строками с /* и */ или после «; //» внутри строки.
  const bad: Record<string, [string, RegExp, RegExp | null]> = {
    'import() между строками': [between("export const load = (): Promise<unknown> => import('node:fs');"), /kernel\/session\.ts: dynamic import$/, /kernel\/session\.ts: dynamic import or require$/],
    'import() в типе между строками': [between("export type Loaded = import('node:fs').Stats;"), /kernel\/session\.ts: dynamic import$/, /kernel\/session\.ts: dynamic import or require$/],
    'require между строками': [between("export const fs = require('node:fs');"), /^$/, /kernel\/session\.ts: dynamic import or require$/],
    'createRequire между строками': [between("export const make = createRequire;"), /^$/, /kernel\/session\.ts: dynamic import or require$/],
    'запрещённый модуль после «; //» внутри строки': ["const s = \"x; // y\"; import 'node:child_process';\nexport const session = 1;\n", /kernel\/session\.ts: forbidden module node:child_process$/, /kernel\/session\.ts: forbidden module node:child_process$/],
    'запрещённый модуль между строками, без пробела': [between("import{x}from'node:vm';"), /kernel\/session\.ts: forbidden module node:vm$/, /kernel\/session\.ts: forbidden module node:vm$/],
    'eval между строками': [between('export const run = (s: string): unknown => eval(s);'), /kernel\/session\.ts: eval$/, null],
    'new Function между строками': [between("export const run = (): unknown => new Function('return 1');"), /kernel\/session\.ts: new Function$/, null],
  };
  for (const [name, [text, forbidden, builtinRule]] of Object.entries(bad)) {
    withTree(tree({ 'kernel/session.ts': text.replace('export const errors = 1;', 'export const session = 1;') }), (root) => {
      const loaded = loadSourceTree(root);
      if (forbidden.source !== '^$') assert.ok(forbiddenCodeProblems(loaded).some((line) => forbidden.test(line)), `${name}: ${forbiddenCodeProblems(loaded).join(' | ') || 'нет замечаний'}`);
      if (builtinRule !== null) assert.ok(builtinImportProblems(loaded).some((line) => builtinRule.test(line)), `${name}: ${builtinImportProblems(loaded).join(' | ') || 'нет замечаний'}`);
    });
  }
  // Слова в комментариях не срабатывают; слова в строках и шаблонах дерево не считает (прежние текстовые правила их видели и видят, см. выше).
  withTree(tree({ 'kernel/session.ts': "const open = '/*';\n// import 'node:net' eval( new Function( createRequire\n/* import 'node:vm' process.exit(1) fetch(u) */\nexport const session = 1;\nconst close = '*/';\n" }), (root) => {
    const loaded = loadSourceTree(root);
    assert.deepEqual([...forbiddenCodeProblems(loaded), ...builtinImportProblems(loaded)], []);
  });
  assert.deepEqual(astRuleHits("const a = 'eval( new Function(';\nconst t = `process.exit(1) fetch(u)`;\n", ['eval', 'new Function', 'fetch', 'dangerous process.*']), []);
});

/** Дерево, в котором в тексте одного файла заменена строка: в памяти, ничего не записывается и не копируется (настоящий `src/` только читается). */
function replacedIn(base: SourceTree, file: string, from: string, to: string): SourceTree {
  assert.ok(base.code(file).includes(from), `${file}: ${from}`);
  const swap = (name: string, text: string): string => (name === file ? text.replace(from, to) : text);
  return { root: base.root, files: base.files, text: (name) => swap(name, base.text(name)), read: (name) => swap(name, base.read(name)), code: (name) => swap(name, base.code(name)) };
}

test('настоящий src/ в памяти с подменой расширения в импортах без создания файлов (`bind`: ../kernel/operation.mjs, индекс ядра: ./errors.mjs) отвергается обоими графами; на диск ничего не пишется', () => {
  const real = loadSourceTree(fileURLToPath(new URL('../', import.meta.url)), 'src');
  assert.deepEqual([...operationsServiceEdgeProblems(real), ...kernelGraphProblems(real)], [], 'без правок чисто');
  const bound = replacedIn(real, 'operations/bind.ts', "'../kernel/operation.ts'", "'../kernel/operation.mjs'");
  assert.ok(operationsServiceEdgeProblems(bound).some((line) => /operations\/bind\.ts: imports/.test(line)), operationsServiceEdgeProblems(bound).join(' | '));
  const indexed = replacedIn(real, 'kernel/index.ts', "'./errors.ts'", "'./errors.mjs'");
  assert.ok(kernelGraphProblems(indexed).some((line) => /kernel\/index\.ts: \.\/errors\.mjs names no file/.test(line)), kernelGraphProblems(indexed).join(' | '));
});

test('вызов `import(`, `eval(` и `new Function(` ловится и с комментарием между именем и скобкой (однострочным до конца строки и блочным); прежнее правило такую запись пропускало', () => {
  const calls: Record<string, [string, string]> = {
    'import // note': ["export const a = (): Promise<unknown> => import // note\n  ('./session.ts');\n", 'dynamic import'],
    'import /* note */': ["export const a = (): Promise<unknown> => import /* note */ ('./session.ts');\n", 'dynamic import'],
    'import // a // b': ["export const a = (): Promise<unknown> => import // a // b\n  // c\n  ('./session.ts');\n", 'dynamic import'],
    'eval // note': ["export const a = (s: string): unknown => eval // note\n  (s);\n", 'eval'],
    'new Function // note': ["export const a = (): unknown => new Function // note\n  ('return 1');\n", 'new Function'],
  };
  for (const [name, [text, label]] of Object.entries(calls)) {
    withTree(tree({ 'kernel/refs.ts': text }), (root) => {
      const loaded = loadSourceTree(root);
      assert.ok(forbiddenCodeProblems(loaded).includes(`kernel/refs.ts: ${label}`), `${name}: ${forbiddenCodeProblems(loaded).join(' | ') || 'нет замечаний'}`);
      if (label === 'dynamic import') assert.ok(builtinImportProblems(loaded).includes('kernel/refs.ts: dynamic import or require'), `${name}: правило форм импорта`);
    });
  }
  // Прежнее правило `\bimport\s*\(` комментарий между именем и скобкой не пропускало дальше: запись оставалась незамеченной.
  assert.doesNotMatch(calls['import // note']?.[0] ?? '', /\bimport\s*\(/);
  // Слова в комментариях и в строках по-прежнему не считаются вызовами; имя без скобки — не вызов.
  withTree(tree({ 'kernel/refs.ts': "// import // a\n// ('x')\nexport const a = 'import // note (';\nexport const b = 1; // eval\n" }), (root) => assert.deepEqual(forbiddenCodeProblems(loadSourceTree(root)), []));
});

test('альтернативная загрузка: import x = require(), require и createRequire, в том числе через литеральный [], запрещены правилом форм импорта, как и точечная запись', () => {
  const forms: Record<string, string> = {
    "import x = require('./shared.ts')": "import x = require('./shared.ts');\nexport const a = x;\n",
    "import fs = require('node:fs')": "import fs = require('node:fs');\nexport const a = fs;\n",
    "holder['createRequire']": "declare const holder: Record<string, unknown>;\nexport const a = holder['createRequire'];\n",
    'holder["createRequire"](url)': 'declare const holder: Record<string, (url: string) => unknown>;\nexport const a = holder["createRequire"](import.meta.url);\n',
    "holder?.['createRequire']": "declare const holder: Record<string, unknown> | undefined;\nexport const a = holder?.['createRequire'];\n",
    "holder['require']('x')": "declare const holder: Record<string, (id: string) => unknown>;\nexport const a = holder['require']('x');\n",
    'holder["require"]("x")': 'declare const holder: Record<string, (id: string) => unknown>;\nexport const a = holder["require"]("x");\n',
    "holder?.['require']?.('x')": "declare const holder: Record<string, ((id: string) => unknown) | undefined>;\nexport const a = holder?.['require']?.('x');\n",
    "(require)('x')": "declare const require: (id: string) => unknown;\nexport const a = (require)('x');\n",
  };
  for (const [name, text] of Object.entries(forms)) {
    withTree(tree({ 'kernel/refs.ts': text }), (root) => {
      const problems = builtinImportProblems(loadSourceTree(root));
      assert.ok(problems.includes('kernel/refs.ts: dynamic import or require'), `${name}: ${problems.join(' | ') || 'нет замечаний'}`);
    });
  }
  // Положительный контроль: слова в комментариях и обычные ключи не срабатывают; слова в строках и шаблонах прежнее текстовое правило видело всегда (так и оставлено), дерево — нет.
  const words = "export const a = [\"holder['createRequire']\", `holder['require']('x')`, \"import x = require('y')\"];\n";
  withTree(tree({ 'kernel/refs.ts': "// import x = require('./shared.ts'); holder['createRequire']\nexport const b = { requireAll: 1, other: 2 }['requireAll'];\n" }), (root) => {
    assert.deepEqual(builtinImportProblems(loadSourceTree(root)), []);
  });
  withTree(tree({ 'kernel/refs.ts': words }), (root) => assert.ok(builtinImportProblems(loadSourceTree(root)).includes('kernel/refs.ts: dynamic import or require'), 'прежнее текстовое правило'));
  assert.deepEqual(dynamicLoads(words), [], 'дерево слова в строках загрузкой не считает');
});

test('node:tls и tls — один модуль: второй импорт из `tls` или `node:tls` рядом со штатным getCACertificates — отказ у обоих правил; штатный импорт один — чисто', () => {
  const transport = CLEAN['kernel/transport.ts'] ?? '';
  const message = /kernel\/transport(?:\.ts)?: node:tls is allowed only as the named import getCACertificates$/;
  const extras: Record<string, string> = {
    "второй именованный импорт из 'tls'": "import { connect } from 'tls';\nexport const c = connect;\n",
    "пространство имён из 'tls'": "import * as tls from 'tls';\nexport const t = tls;\n",
    "второй импорт из 'node:tls'": "import { connect } from 'node:tls';\nexport const c = connect;\n",
    "реэкспорт из 'tls'": "export { connect } from 'tls';\n",
    "import x = require('tls')": "import t = require('tls');\nexport const x = t;\n",
    "побочный импорт 'tls'": "import 'tls';\n",
    "типовой импорт из 'tls'": "import type { TLSSocket } from 'tls';\nexport type S = TLSSocket;\n",
    "getCACertificates с псевдонимом из 'tls'": "import { getCACertificates as roots2 } from 'tls';\nexport const r = roots2;\n",
  };
  for (const [name, extra] of Object.entries(extras)) {
    withTree(tree({ 'kernel/transport.ts': transport + extra }), (root) => {
      const loaded = loadSourceTree(root);
      assert.ok(forbiddenCodeProblems(loaded).some((line) => message.test(line)), `${name}: forbiddenCodeProblems: ${forbiddenCodeProblems(loaded).join(' | ') || 'нет замечаний'}`);
      assert.ok(builtinImportProblems(loaded).some((line) => message.test(line)), `${name}: builtinImportProblems: ${builtinImportProblems(loaded).join(' | ') || 'нет замечаний'}`);
    });
  }
  // Штатный импорт один — чисто; тот же getCACertificates под именем `tls` вместо `node:tls` прежнее правило не допускало (нужна точная запись с `node:tls`) и не допускает; вне транспорта — отказ под обоими именами.
  withTree(CLEAN, (root) => assert.deepEqual([...forbiddenCodeProblems(loadSourceTree(root)), ...builtinImportProblems(loadSourceTree(root))], []));
  withTree(tree({ 'kernel/transport.ts': transport.replace("'node:tls'", "'tls'") }), (root) => {
    assert.ok(builtinImportProblems(loadSourceTree(root)).some((line) => message.test(line)));
  });
  for (const spec of ['tls', 'node:tls']) {
    withTree(tree({ 'kernel/refs.ts': `import { getCACertificates } from '${spec}';\nexport const r = getCACertificates;\n` }), (root) => {
      const loaded = loadSourceTree(root);
      assert.ok(forbiddenCodeProblems(loaded).includes(`kernel/refs.ts: forbidden module ${spec}`), forbiddenCodeProblems(loaded).join(' | '));
      assert.ok(builtinImportProblems(loaded).includes(`kernel/refs.ts: ${spec} is allowed only in kernel/transport`), builtinImportProblems(loaded).join(' | '));
    });
  }
});

test('eval, new Function, process.* и сетевые вызовы читаются по узлам: пробелы и комментарии между токенами, ?. и литеральный [] их не прячут; слова в строках, шаблонах и комментариях не срабатывают', () => {
  const bad: Record<string, [string, string]> = {
    'new/**/Function(…)': ["export const a = (): unknown => new/**/Function('return 1');\n", 'new Function'],
    'new\\nFunction(…)': ["export const a = (): unknown => new\nFunction('return 1');\n", 'new Function'],
    'new (Function)(…)': ["export const a = (): unknown => new (Function)('return 1');\n", 'new Function'],
    'eval/**/(s)': ['export const a = (s: string): unknown => eval/**/(s);\n', 'eval'],
    'eval?.(s)': ['export const a = (s: string): unknown => eval?.(s);\n', 'eval'],
    '(0, eval)(s)': ['export const a = (s: string): unknown => (0, eval)(s);\n', 'eval'],
    '(eval as any)(s)': ['export const a = (s: string): unknown => (eval as any)(s);\n', 'eval'],
    'globalThis["eval"](s)': ['export const a = (s: string): unknown => globalThis["eval"](s);\n', 'eval'],
    'globalThis?.eval(s)': ['export const a = (s: string): unknown => globalThis?.eval(s);\n', 'eval'],
    'process . exit(1)': ['export const a = (): void => { process . exit(1); };\n', 'dangerous process.*'],
    'process/**/.exit(1)': ['export const a = (): void => { process/**/.exit(1); };\n', 'dangerous process.*'],
    'process?.exit(1)': ['export const a = (): void => { process?.exit(1); };\n', 'dangerous process.*'],
    "process['exit'](1)": ["export const a = (): void => { process['exit'](1); };\n", 'dangerous process.*'],
    'process?.["kill"](1, 2)': ['export const a = (): void => { process?.["kill"](1, 2); };\n', 'dangerous process.*'],
    'globalThis.process.chdir(…)': ['export const a = (): void => { globalThis.process.chdir("/"); };\n', 'dangerous process.*'],
    'process.binding(…)': ["export const a = process.binding('x');\n", 'dangerous process.*'],
    'process.dlopen': ['export const a = process.dlopen;\n', 'dangerous process.*'],
    'fetch?.(u)': ['export const a = (u: string): unknown => fetch?.(u);\n', 'a network call'],
    'fetch/**/(u)': ['export const a = (u: string): unknown => fetch/**/(u);\n', 'a network call'],
    'globalThis["fetch"](u)': ['export const a = (u: string): unknown => globalThis["fetch"](u);\n', 'a network call'],
    'globalThis?.fetch(u)': ['export const a = (u: string): unknown => globalThis?.fetch(u);\n', 'a network call'],
    'x?.connect(1)': ['export const a = (x: { connect(n: number): void }): void => x?.connect(1);\n', 'a network call'],
    "x['connect'](1)": ["export const a = (x: { connect(n: number): void }): void => x['connect'](1);\n", 'a network call'],
    'x . connect (1)': ['export const a = (x: { connect(n: number): void }): void => x . connect (1);\n', 'a network call'],
    'new WebSocket(…)': ["export const a = new WebSocket('ws://127.0.0.1:9');\n", 'a network call'],
    'new XMLHttpRequest()': ['export const a = new XMLHttpRequest();\n', 'a network call'],
  };
  for (const [name, [text, label]] of Object.entries(bad)) {
    withTree(tree({ 'kernel/refs.ts': text }), (root) => {
      const problems = forbiddenCodeProblems(loadSourceTree(root));
      assert.ok(problems.includes(`kernel/refs.ts: ${label}`), `${name}: ${problems.join(' | ') || 'нет замечаний'}`);
    });
    // Те же формы ловят и правила ядра, и правила слоя операций (CODE_RULES).
    const rule = label === 'new Function' ? 'new Function' : label === 'eval' ? 'eval' : label === 'dangerous process.*' ? 'dangerous process.*' : null;
    if (rule !== null) assert.deepEqual(codeRuleHits(text, [rule]), [rule], name);
  }
  const quiet: Record<string, string> = {
    'слова в строках': "export const a = ['eval(s)', \"new Function('x')\", 'process.exit(1)', 'fetch(u)', 'x.connect(1)', 'process . exit', 'WebSocket'];\n",
    'слова в шаблоне': 'export const a = `eval(s) new Function(1) process.exit(1) fetch(u) .connect(2) ${1}`;\n',
    'слова в комментариях': "// eval(s) new Function('x') process.exit(1) fetch(u) x.connect(1)\n/* eval(s); process . exit(2); new Function(1) */\nexport const a = 1;\n",
    'слова в регулярном выражении': 'export const a = /eval\\(|new\\s+Function\\(|process\\.exit|fetch\\(|\\.connect\\(/;\n',
    'знак комментария в строке и слова в комментарии после неё': "const open = '/*';\n// process.exit(1) eval(x)\nexport const a = 1;\nconst close = '*/';\n",
    'похожие имена и безопасные свойства': 'export const a = { exitCode: 0, kill: 1, fetchAll: 2, connectTo: 3, evaluate: 4 };\nexport const b = process.argv;\nexport const c = (p: { exit: number }): number => p.exit;\n',
  };
  const ALL: CodeRule[] = ['eval', 'new Function', 'fetch', 'XMLHttpRequest or WebSocket', '.connect(', 'dangerous process.*'];
  // Слова в комментариях, регулярных выражениях и похожие имена не срабатывают ни по тексту, ни по дереву.
  for (const [name, text] of Object.entries(quiet).filter(([key]) => key !== 'слова в строках' && key !== 'слова в шаблоне')) {
    withTree(tree({ 'kernel/refs.ts': text }), (root) => assert.deepEqual(forbiddenCodeProblems(loadSourceTree(root)), [], name));
    assert.deepEqual(codeRuleHits(text, ALL), [], name);
  }
  // Слова в строках и шаблонах: дерево их не считает (положительный контроль чтения по узлам), прежнее текстовое правило видело их всегда — так и оставлено.
  for (const key of ['слова в строках', 'слова в шаблоне']) {
    const text = quiet[key] ?? '';
    assert.deepEqual(astRuleHits(text, ALL), [], key);
    withTree(tree({ 'kernel/refs.ts': text }), (root) => assert.notDeepEqual(forbiddenCodeProblems(loadSourceTree(root)), [], `${key}: унаследованное срабатывание текстового правила`));
  }
  // Обращения к process для правил окружения и stdout: те же формы, что и для опасных свойств.
  assert.deepEqual(processUses("run(process.argv, process . env, process?.['stdout'], globalThis.process.env);").map((use) => use.name), ['argv', 'env', 'stdout', 'env']);
  assert.deepEqual(processUses("const a = 'process.env'; // process.env\n", ['env']), []);
  assert.equal(processEnvWrites("process.env.X = '1'; process . env ['Y'] ||= '2'; process.env[key] = '3'; globalThis.process.env.Z += '4';"), 4);
  assert.equal(processEnvWrites("if (process.env.X == '1') run(process.env); const s = 'process.env.X = 1';"), 0);
});

test('сетевые имена через литеральный ключ и createRequire строкой в списке импорта: гейты отклоняют; строки-значения не срабатывают', () => {
  const network: Record<string, string> = {
    'new globalThis["WebSocket"](…)': "export const a = new globalThis[\"WebSocket\"]('ws://127.0.0.1:9');\n",
    "new globalThis['XMLHttpRequest']()": "export const a = new globalThis['XMLHttpRequest']();\n",
    'new globalThis[`WebSocket`](…)': "export const a = new globalThis[`WebSocket`]('ws://127.0.0.1:9');\n",
    'new globalThis.WebSocket(…)': "export const a = new globalThis.WebSocket('ws://127.0.0.1:9');\n",
  };
  for (const [name, text] of Object.entries(network)) {
    withTree(tree({ 'kernel/refs.ts': text }), (root) => {
      const problems = forbiddenCodeProblems(loadSourceTree(root));
      assert.ok(problems.includes('kernel/refs.ts: a network call'), `${name}: ${problems.join(' | ') || 'нет замечаний'}`);
    });
    assert.deepEqual(codeRuleHits(text, ['XMLHttpRequest or WebSocket']), ['XMLHttpRequest or WebSocket'], name);
  }
  for (const text of ['export const a = (h: { createConnection(): void }): void => h["createConnection"]();\n', 'export const a = (h?: { createConnection?(): void }): void => h?.["createConnection"]?.();\n']) assert.deepEqual(codeRuleHits(text, ['createConnection']), ['createConnection'], text);
  // Список импорта и реэкспорта: строковое имя createRequire читается до переименования, и для node:module, и для module, и для локального модуля.
  const loads: Record<string, string> = {
    'import { "createRequire" as make } из ./shared.ts': "import { \"createRequire\" as make } from './shared.ts';\nexport const a = make;\n",
    'import { "createRequire" as make } из node:module': "import { \"createRequire\" as make } from 'node:module';\nexport const a = make;\n",
    'import { "createRequire" as make } из module': "import { \"createRequire\" as make } from 'module';\nexport const a = make;\n",
    'export { "createRequire" as make } from ./shared.ts': "export { \"createRequire\" as make } from './shared.ts';\n",
  };
  for (const [name, text] of Object.entries(loads)) {
    withTree(tree({ 'kernel/refs.ts': text, 'kernel/shared.ts': 'export const other = 1;\n' }), (root) => {
      const problems = builtinImportProblems(loadSourceTree(root));
      assert.ok(problems.includes('kernel/refs.ts: dynamic import or require'), `${name}: ${problems.join(' | ') || 'нет замечаний'}`);
    });
  }
  // Контроли: строки-значения и ключи, не являющиеся этими именами, ничего не нарушают.
  const quiet = "export const a = ['WebSocket', 'XMLHttpRequest', 'createConnection', \"createRequire\", { k: `WebSocket` }];\nexport const b = (h: Record<string, () => void>): void => h['WebSocketLike']?.();\n";
  // Дерево слова-значения не считает; прежнее текстовое правило видело (и видит) их в строках, так и оставлено.
  assert.deepEqual(astRuleHits(quiet, ['XMLHttpRequest or WebSocket', 'createConnection']), []);
  assert.deepEqual(dynamicLoads(quiet), []);
  withTree(tree({ 'kernel/refs.ts': quiet }), (root) => assert.ok(forbiddenCodeProblems(loadSourceTree(root)).includes('kernel/refs.ts: a network call')));
  // Комментарий со словами и ключ, не являющийся этими именами, не нарушают ничего.
  withTree(tree({ 'kernel/refs.ts': "// WebSocket XMLHttpRequest createConnection createRequire\nexport const b = (h: Record<string, () => void>): void => h['other']?.();\n" }), (root) => {
    const loaded = loadSourceTree(root);
    assert.deepEqual([...forbiddenCodeProblems(loaded), ...builtinImportProblems(loaded)], []);
  });
});

test('гейты — объединение прежних текстовых правил и дерева: всё, что отклоняло прежнее правило, отклоняется и теперь; дерево добавляет формы, которых текст не видел', () => {
  // Каждая из форм ниже отклонялась прежними правилами (a43575b и origin/main: текст) и должна отклоняться и теперь.
  const network: Record<string, string> = {
    'import { "WebSocket" as W } from': "import { \"WebSocket\" as W } from 'node:x';\nexport const a = W;\n",
    'import { "XMLHttpRequest" as X } from': "import { \"XMLHttpRequest\" as X } from 'node:x';\nexport const a = X;\n",
    'export { "WebSocket" as W } from': "export { \"WebSocket\" as W } from 'node:x';\n",
    'export { w as "WebSocket" } from': "export { w as \"WebSocket\" } from 'node:x';\n",
    'const { "WebSocket": W } = globalThis': "const { \"WebSocket\": W } = globalThis as any;\nexport const a = new W('ws://x');\n",
    'const { "XMLHttpRequest": X } = globalThis': "const { \"XMLHttpRequest\": X } = globalThis as any;\nexport const a = new X();\n",
    'new holder.connect()': 'declare const holder: any;\nexport const a = new holder.connect();\n',
    'new holder?.connect()': 'declare const holder: any;\nexport const a = new holder?.connect();\n',
    "new holder['connect']() (только дерево)": "declare const holder: any;\nexport const a = new holder['connect']();\n",
  };
  for (const [name, text] of Object.entries(network)) {
    withTree(tree({ 'kernel/refs.ts': text }), (root) => {
      const problems = forbiddenCodeProblems(loadSourceTree(root));
      assert.ok(problems.includes('kernel/refs.ts: a network call'), `${name}: ${problems.join(' | ') || 'нет замечаний'}`);
    });
  }
  const names: Record<string, string> = {
    'import { "createConnection" as c } from': "import { \"createConnection\" as c } from 'node:x';\nexport const a = c;\n",
    'const { "createConnection": c } = s': "const { \"createConnection\": c } = s as any;\nexport const a = c;\n",
  };
  for (const [name, text] of Object.entries(names)) assert.deepEqual(codeRuleHits(text, ['createConnection']), ['createConnection'], name);
  assert.deepEqual(astRuleHits('import { "WebSocket" as W } from \'node:x\';\nconst { "XMLHttpRequest": X } = g;\nexport { w as "createConnection" } from \'y\';', ['XMLHttpRequest or WebSocket', 'createConnection']), ['XMLHttpRequest or WebSocket', 'createConnection'], 'дерево читает строковые имена в узлах импорта, реэкспорта и деструктуризации');
  assert.deepEqual(astRuleHits("declare const holder: any;\nexport const a = new holder.connect();\nexport const b = new holder['connect']();\n", ['.connect(']), ['.connect('], 'new с точкой и с []: вызов и `new`');
  const loads: Record<string, string> = {
    'new require(x)': "export const a = new require('x');\n",
    'new holder.require(x)': "declare const holder: any;\nexport const a = new holder.require('x');\n",
    "new holder['require'](x) (только дерево)": "declare const holder: any;\nexport const a = new holder['require']('x');\n",
    'const { "createRequire": make } = m': "declare const m: any;\nconst { \"createRequire\": make } = m;\nexport const a = make;\n",
    'export { make as "createRequire" } from': "export { make as \"createRequire\" } from './shared.ts';\n",
    'export { "createRequire" as make } from': "export { \"createRequire\" as make } from './shared.ts';\n",
    'import { "createRequire" as make } from': "import { \"createRequire\" as make } from './shared.ts';\nexport const a = make;\n",
  };
  for (const [name, text] of Object.entries(loads)) {
    withTree(tree({ 'kernel/refs.ts': text, 'kernel/shared.ts': 'export const other = 1;\n' }), (root) => {
      const problems = builtinImportProblems(loadSourceTree(root));
      assert.ok(problems.includes('kernel/refs.ts: dynamic import or require'), `${name}: ${problems.join(' | ') || 'нет замечаний'}`);
    });
    assert.equal(loadsModule(text), true, name);
  }
  for (const text of ["export const a = new require('x');\n", "declare const holder: any;\nexport const a = new holder['require']('x');\n", "declare const m: any;\nconst { \"createRequire\": make } = m;\n", "export { make as \"createRequire\" } from './shared.ts';\n"]) assert.ok(dynamicLoads(text).length > 0, `дерево: ${text}`);
  // Контроли дерева: ключ `require` в деструктуризации — не загрузка, `new` без member-имени connect — не сетевой вызов.
  assert.deepEqual(dynamicLoads("declare const m: any;\nconst { \"require\": r } = m;\nexport const a = r;\n"), []);
  assert.deepEqual(astRuleHits('export const a = new Socket();\nexport const b = new holder.other();\n', ['.connect(']), []);
  // Прежнее текстовое правило остаётся: слово в строке, шаблоне или регулярном выражении было нарушением и осталось им; комментарий — нет (знак комментария в строке комментарием не считается).
  withTree(tree({ 'kernel/refs.ts': "const open = '/*';\nexport const a = 'x.connect(1)';\nconst close = '*/';\n" }), (root) => assert.ok(forbiddenCodeProblems(loadSourceTree(root)).includes('kernel/refs.ts: a network call'), 'слово в строке после знака комментария в строке'));
  withTree(tree({ 'kernel/refs.ts': "export const a = 1; // x.connect(1) fetch(u) eval(s) process.exit(1)\n/* x.connect(1) */\n" }), (root) => assert.deepEqual(forbiddenCodeProblems(loadSourceTree(root)), [], 'слова в комментариях'));
  // Комментарий заменяется пробелом, знак комментария в строке ничего не вырезает.
  assert.equal(blankComments('new/**/Function(1)'), 'new Function(1)');
  assert.equal(blankComments('a // b\nc /* d\ne */ f'), 'a  \nc   f');
  assert.equal(blankComments("const s = '/*'; const t = \"//\"; const u = `/* ${1} */`; x /* y */ z"), "const s = '/*'; const t = \"//\"; const u = `/* ${1} */`; x   z");
});

test('текстовые правила читают оба текста без комментариев: с пробелом на месте комментария и с вырезанным комментарием (склеивание, как у прежних правил); счётчик считает места, а не берёт большее', () => {
  // Склейка: комментарий вырезается без пробела, и `$process` (имя-алиас) остаётся словом `$process.env`, которое прежние правила видели.
  const glued: Record<string, string> = {
    '$process./**/env': 'export const a = $process./**/env;\n',
    'process./**/env': 'export const a = process./**/env;\n',
    '$process /**/ . /**/ env (пробелы вокруг комментариев)': 'export const a = $process/**/./**/env;\n',
  };
  for (const [name, text] of Object.entries(glued)) {
    assert.equal(usesProcessMember(text, ['env']), true, name);
    assert.equal(processEnvReads(text), 1, name);
    assert.deepEqual(codeRuleHits(text, ['kernel process.*']), ['kernel process.*'], name);
  }
  assert.deepEqual(codeRuleHits('export const a = $process./**/exit(1);\n', ['dangerous process.*']), ['dangerous process.*']);
  // Пробел вместо комментария: слова, склеенные комментарием, разделяются, и правило видит `new Function(` и `fetch (`.
  const spaced: Record<string, [string, string]> = {
    'new/**/Function(…)': ["export const a = new/**/Function('return 1');\n", 'new Function'],
    'fetch/**/(…)': ['export const a = (u: string): unknown => fetch/**/(u);\n', 'a network call'],
    'new /**/ Function': ["export const a = new /**/ Function('return 1');\n", 'new Function'],
    'eval/**/(…)': ['export const a = (s: string): unknown => eval/**/(s);\n', 'eval'],
    '$process./**/exit(1)': ['export const a = (): void => { $process./**/exit(1); };\n', 'dangerous process.*'],
    'x/**/.connect(1)': ['export const a = (x: { connect(n: number): void }): void => x/**/.connect(1);\n', 'a network call'],
    'import/**/(…)': ["export const a = (): Promise<unknown> => import/**/('./session.ts');\n", 'dynamic import'],
  };
  for (const [name, [text, label]] of Object.entries(spaced)) {
    withTree(tree({ 'kernel/refs.ts': text }), (root) => {
      const problems = forbiddenCodeProblems(loadSourceTree(root));
      assert.ok(problems.includes(`kernel/refs.ts: ${label}`), `${name}: ${problems.join(' | ') || 'нет замечаний'}`);
    });
  }
  withTree(tree({ 'kernel/refs.ts': "export const a = require/**/('x');\n" }), (root) => assert.ok(builtinImportProblems(loadSourceTree(root)).includes('kernel/refs.ts: dynamic import or require')));
  assert.equal(loadsModule('export const a = create/**/Require;\n'), true, 'createRequire, склеенное комментарием, — прежнее правило видело его');
  // Счётчик: различные места, а не большее из двух чтений. Два чтения — два; одно чтение, найденное и текстом, и деревом, — одно.
  assert.equal(processEnvReads('run(process.env, $process./**/env);\n'), 2, 'одно чтение видит текст склейки, другое текст с пробелом и дерево');
  assert.equal(processEnvReads('run(process.env, process /**/ . env);\n'), 2);
  assert.equal(processEnvReads('run(process.env, process . env, globalThis.process.env, process?.["env"]);\n'), 4);
  assert.equal(processEnvReads('run(process.env);\n'), 1);
  assert.equal(processEnvReads('run(process./**/env);\n'), 1, 'одно чтение, найденное склейкой и деревом, — одно');
  assert.equal(processEnvReads("const a = 'process.env'; // process.env\n"), 1, 'слово в строке считается, как у прежнего правила; в комментарии — нет');
  // Копия настоящего server.ts в памяти: одно чтение окружения, как у прежнего правила; с добавленным алиасом через комментарий — два.
  const server = readFileSync(fileURLToPath(new URL('../src/server.ts', import.meta.url)), 'utf8');
  assert.equal(processEnvReads(server), 1);
  assert.equal(processEnvReads(`${server}\nexport const alias = $process./**/env;\n`), 2);
  assert.equal(processEnvReads(`${server}\nexport const alias = process . env;\n`), 2);
  // Контроли: комментарий между словами, не образующими запрещённого обращения, и слова только в комментариях ничего не нарушают.
  for (const text of ['export const a = process./**/argv;\n', 'export const a = 1; /* $process.env process.exit(1) */\n// $process./**/env\n', 'export const a = $other./**/env;\n']) {
    assert.deepEqual(codeRuleHits(text, ['kernel process.*']), [], text);
    assert.equal(processEnvReads(text), 0, text);
  }
});
