import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { logicalName } from '../scripts/lib/source-files.ts';
import { fileOf, forbiddenCodeProblems, loadSourceTree, processEnvReads, specifiers, usesProcessMember, writesProcessEnv } from './helpers/source-gates.ts';

// Модули src/ — `.mjs` и `.ts` (одно логическое имя — один файл, иначе загрузка дерева отказывает); правила записаны по логическим именам, без расширения.
const tree = loadSourceTree(fileURLToPath(new URL('../', import.meta.url)), 'src');
const files = tree.files;
const read = (f: string): string => {
  const file = fileOf(tree, logicalName(f));
  if (file === undefined) throw new Error(`нет модуля ${f}`);
  return tree.read(file);
};
/** Весь текст модуля: правила об обращениях к `process` читают его через синтаксическое дерево (test/helpers/module-syntax.ts). */
const textOf = (f: string): string => {
  const file = fileOf(tree, logicalName(f));
  if (file === undefined) throw new Error(`нет модуля ${f}`);
  return tree.text(file);
};
const importsOf = (f: string) => {
  const file = fileOf(tree, logicalName(f));
  if (file === undefined) throw new Error(`нет модуля ${f}`);
  return specifiers(tree.text(file));
};

test('исходники: нет исполнения команд, eval, динамического импорта, воркеров, VM и сетевых модулей вне транспорта ядра', () => {
  // Правило вынесено в test/helpers/source-gates.ts: те же проверки доказываются на синтетическом дереве `.ts` (test/source-gates.test.ts).
  assert.deepEqual(forbiddenCodeProblems(tree), []);
});

test('исходники: HTTP/S только в выделенных модулях; файловой системы нет', () => {
  for (const f of files) {
    const imps = importsOf(f);
    // Явное расширение списков: kernel/transport вправе, но не обязан импортировать http/https,
    // kernel/config-file — fs. Точные пути (логические имена), не префиксы; строгие проверки форм импорта — в test/kernel-hygiene.test.ts.
    if (logicalName(f) !== 'kernel/transport') {
      assert.equal(imps.includes('node:https') || imps.includes('https'), false, `${f}: https`);
      assert.equal(imps.includes('node:http') || imps.includes('http'), false, `${f}: http`);
    }
    if (logicalName(f) !== 'kernel/config-file') assert.ok(!imps.some(m=>/^(?:node:)?fs(?:\/|$)/.test(m)),`${f}: fs`);
  }
});

test('исходники: окружение процесса читается только в server (аргумент запуска), в нём не пишется', () => {
  for (const f of files) {
    const text = read(f);
    // Объединение двух чтений (test/helpers/source-gates.ts): прежнее текстовое правило над текстом без комментариев И узлы синтаксического дерева (пробелы, комментарии между токенами, `?.`, `process['env']`).
    const whole = textOf(f);
    const reads = processEnvReads(whole);
    if (logicalName(f) === 'server') assert.equal(reads, 1, 'одно чтение окружения при запуске');
    else assert.equal(reads, 0, `${f}: чтение process.env`);
    assert.equal(writesProcessEnv(whole), false, `${f}: запись в process.env`);
    assert.doesNotMatch(text, /\bparseEnv\b|\bENV_KEYS\b/, `${f}: разбор окружения как настройки`);
  }
});

test('исходники: в server.ts окружение идёт только в проверку устаревших PN3_MCP_* и в ядро аргументом (проверку TLS окружения выполняет parseLaunch)', () => {
  const text = read('server.ts');
  const uses = [...text.matchAll(/\benv\b/g)].length;
  // параметр run(), значение process.env при вызове, assertNoLegacyEnv(env), parseLaunch(args, env, …) и хост bootstrap { env, … } — окружение ядру передаётся аргументом, читать его ядро не вправе
  assert.equal(uses, 5, 'server.ts: лишние применения env');
  assert.match(text, /assertNoLegacyEnv\(env\)/);
  assert.match(text, /parseLaunch\(args, env, readConfigFile, readCaFile\)/);
  assert.match(text, /run\(process\.argv\.slice\(2\), process\.env\)/);
  // конфигурационный модуль окружения не читает вовсе: только переданный объект
  assert.equal(usesProcessMember(textOf('config.ts')), false);
});

test('исходники: запись в stdout только через транспорт; журналы идут в stderr', () => {
  for (const f of files) {
    const text = read(f);
    if (logicalName(f) !== 'server') assert.equal(usesProcessMember(textOf(f), ['stdout']), false, `${f}: process.stdout`);
    assert.doesNotMatch(text, /console\.(log|info|debug)\b/, `${f}: console в stdout`);
  }
});

test('исходники: адрес и значения окружения не попадают в тексты ошибок и журнал', () => {
  const text = read('server.ts') + read('kernel/transport.ts');
  assert.doesNotMatch(text, /(log|write)\([^)]*(endpoint|env\b)/i);
});
