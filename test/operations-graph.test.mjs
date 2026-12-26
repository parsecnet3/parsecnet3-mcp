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
import { fileOf, loadSourceTree, logicalSpecifier, operationModuleProblems, operationModules, specifiers } from './helpers/source-gates.ts';

const SRC = fileURLToPath(new URL('../src/', import.meta.url));
const tree = loadSourceTree(SRC);
const files = [...tree.files];
const code = async (file) => {
  const found = fileOf(tree, logicalName(file));
  if (found === undefined) throw new Error(`нет модуля ${file}`);
  return tree.code(found);
};
const layer = files.filter((file) => file.startsWith('operations/'));
const modules = operationModules(tree);

test('слой операций состоит из declare, bind, index и модулей <ИмяSDK> (имя с заглавной буквы WSDL), без подкаталогов', () => {
  assert.ok(modules.length > 0);
  for (const name of modules) assert.match(name, /^[A-Z][A-Za-z0-9]*\.(?:mjs|ts)$/, name);
  assert.ok(['declare', 'bind', 'index'].every((name) => layer.some((file) => logicalName(file) === `operations/${name}`)));
});

test('declare не импортирует ничего; bind — только три модуля ядра; index — ровно модули операций по алфавиту', async () => {
  assert.deepEqual(specifiers(await code('operations/declare')), []);
  assert.deepEqual(specifiers(await code('operations/bind')).map(logicalSpecifier).sort(), ['../kernel/operation', '../kernel/types', '../kernel/wsdl-types']);
  const imported = specifiers(await code('operations/index'));
  assert.deepEqual(imported, modules.map((name) => `./${name}`), 'каждый модуль операции подключён литеральным импортом и ровно один раз, список по алфавиту');
  assert.deepEqual(imported, [...imported].sort());
});

test('модуль операции импортирует только ./declare (не реестр, не ядро, не встроенные модули)', async () => {
  // Правило вынесено в test/helpers/source-gates.ts: те же проверки доказываются на синтетическом дереве `.ts` (test/source-gates.test.ts).
  assert.deepEqual(operationModuleProblems(tree), []);
});

test('слой операций импортируют только registry (index и bind) и kernel/bootstrap-internal (bind); реестр и ядро слою не импортируются иначе', async () => {
  const users = [];
  for (const file of files.filter((name) => !name.startsWith('operations/'))) {
    for (const spec of specifiers(await code(file)).filter((item) => /(?:^|\/)operations\//.test(item))) users.push(`${logicalName(file)} → ${logicalSpecifier(spec).replace(/^(\.\.?\/)+/, '')}`);
  }
  assert.deepEqual(users.sort(), ['kernel/bootstrap-internal → operations/bind', 'registry → operations/bind', 'registry → operations/index']);
  const index = await code('registry');
  assert.ok(!specifiers(index).some((spec) => /operations\/[A-Z]/.test(spec)), 'реестр не импортирует модули операций напрямую — только через index');
});

test('в слое операций нет сетевых вызовов, динамических импортов, eval, чтения окружения и вывода', async () => {
  const banned = [/\.connect\s*\(/, /\bcreateConnection\b/, /\bfetch\s*\(/, /\beval\s*\(/, /new\s+Function\s*\(/, /\bimport\s*\(/, /\brequire\s*\(/, /\bprocess\.\w+/, /\bconsole\.\w+/, /\bnode:/];
  for (const file of layer) for (const re of banned) assert.doesNotMatch(await code(file), re, `${file}: ${re}`);
});
