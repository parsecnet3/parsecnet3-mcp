// Граф зависимостей слоя src/operations/: допустимые импорты закреплены тестом, чтобы образец тиражировался без циклов и скрытых связей.
//  • declare — ничего; bind — только kernel/operation, kernel/types, kernel/wsdl-types; index — ровно модули операций (литеральные импорты, по алфавиту);
//  • модуль операции импортирует только ./declare: не реестр, не ядро, не встроенные модули; модуль без записи в index недостижим и запрещён;
//  • слой операций импортируют только src/registry (index и bind) и src/kernel/bootstrap-internal (bind: единая таблица кодеков); в обратную сторону реестр слою не импортируется;
//  • в слое нет сетевых вызовов, динамических импортов, eval, чтения окружения и вывода (как для ядра и реестра в kernel-hygiene).
// Модули — `.mjs` и `.ts` (одно логическое имя — один файл, иначе загрузка дерева отказывает); правила записаны по логическим именам, без расширения.
import assert from 'node:assert/strict';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { logicalName } from '../scripts/lib/source-files.ts';
import { dynamicLoads } from './helpers/module-syntax.ts';
import { type CodeRule, codeRuleHits, fileOf, loadSourceTree, operationModuleProblems, operationModules, operationsServiceEdgeProblems, operationsUserProblems, specifiers } from './helpers/source-gates.ts';

const tree = loadSourceTree(fileURLToPath(new URL('../', import.meta.url)), 'src');
const files = [...tree.files];
const code = async (file) => {
  const found = fileOf(tree, logicalName(file));
  if (found === undefined) throw new Error(`нет модуля ${file}`);
  return tree.code(found);
};
/** Весь текст модуля: правила о модулях читают его через синтаксическое дерево (test/helpers/module-syntax.ts), а не вырезают комментарии текстом. */
const text = async (file) => {
  const found = fileOf(tree, logicalName(file));
  if (found === undefined) throw new Error(`нет модуля ${file}`);
  return tree.text(found);
};
const layer = files.filter((file) => file.startsWith('operations/'));
const modules = operationModules(tree);

test('слой операций состоит из declare, bind, index и модулей <ИмяSDK> (имя с заглавной буквы WSDL), без подкаталогов', () => {
  assert.ok(modules.length > 0);
  for (const name of modules) assert.match(name, /^[A-Z][A-Za-z0-9]*\.(?:mjs|ts)$/, name);
  assert.ok(['declare', 'bind', 'index'].every((name) => layer.some((file) => logicalName(file) === `operations/${name}`)));
});

test('declare не импортирует ничего; bind — только три модуля ядра; index — ровно модули операций по алфавиту', async () => {
  // Рёбра сверяются по настоящим файлам дерева (точный путь с расширением): импорт несуществующего файла или другого расширения — отказ (test/source-gates.test.ts).
  assert.deepEqual(operationsServiceEdgeProblems(tree), []);
  const imported = specifiers(await text('operations/index'));
  assert.deepEqual(imported, modules.map((name) => `./${name}`), 'каждый модуль операции подключён литеральным импортом и ровно один раз, список по алфавиту');
});

test('модуль операции импортирует только ./declare (не реестр, не ядро, не встроенные модули)', async () => {
  // Правило вынесено в test/helpers/source-gates.ts: те же проверки доказываются на синтетическом дереве `.ts` (test/source-gates.test.ts).
  assert.deepEqual(operationModuleProblems(tree), []);
});

test('слой операций импортируют только registry (index и bind) и kernel/bootstrap-internal (bind); реестр и ядро слою не импортируются иначе', async () => {
  assert.deepEqual(operationsUserProblems(tree), []);
  const index = await text('registry');
  assert.ok(!specifiers(index).some((spec) => /operations\/[A-Z]/.test(spec)), 'реестр не импортирует модули операций напрямую — только через index');
});

test('в слое операций нет сетевых вызовов, динамических импортов, eval, чтения окружения и вывода', async () => {
  // Вызовы, `new`, обращения к свойствам читаются по узлам синтаксического дерева (CODE_RULES в test/helpers/source-gates.ts); `node:` — слово в тексте кода, как и прежде.
  const banned: CodeRule[] = ['.connect(', 'createConnection', 'fetch', 'eval', 'new Function', 'process.*', 'console.*'];
  for (const file of layer) {
    assert.deepEqual(codeRuleHits(await text(file), banned), [], file);
    assert.doesNotMatch(await code(file), /\bnode:/, `${file}: node:`);
    assert.deepEqual(dynamicLoads(await text(file)), [], `${file}: import(), require или createRequire`);
  }
});
