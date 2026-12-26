// Граф зависимостей слоя src/operations/: допустимые импорты закреплены тестом, чтобы образец тиражировался без циклов и скрытых связей.
//  • declare.mjs — ничего; bind.mjs — только kernel/operation.mjs, kernel/types.mjs, kernel/wsdl-types.mjs; index.mjs — ровно модули операций (литеральные импорты, по алфавиту);
//  • модуль операции импортирует только ./declare.mjs: не реестр, не ядро, не встроенные модули; модуль без записи в index.mjs недостижим и запрещён;
//  • слой операций импортируют только src/registry.mjs (index и bind) и src/kernel/bootstrap-internal.mjs (bind: единая таблица кодеков); в обратную сторону реестр слою не импортируется;
//  • в слое нет сетевых вызовов, динамических импортов, eval, чтения окружения и вывода (как для ядра и реестра в kernel-hygiene).
import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const SRC = fileURLToPath(new URL('../src/', import.meta.url));
const files = (await readdir(SRC, { recursive: true })).map((file) => file.replaceAll('\\', '/')).filter((file) => file.endsWith('.mjs')).sort();
const strip = (text) => text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '').replace(/(?<=[;{}),])\s+\/\/.*$/gm, '');
const code = async (file) => strip(await readFile(join(SRC, file), 'utf8'));
const specifiers = (text) => [
  ...[...text.matchAll(/\bimport\s*(?:[\w$*{}\s,]+?\s*from\s*)?(['"])([^'"\n]+)\1/g)].map((m) => m[2]),
  ...[...text.matchAll(/\bexport\s*(?:\*(?:\s*as\s+[\w$]+)?|\{[^}]*\})\s*from\s*(['"])([^'"\n]+)\1/g)].map((m) => m[2]),
];
const layer = files.filter((file) => file.startsWith('operations/'));
const modules = layer.map((file) => file.slice('operations/'.length)).filter((name) => !['declare.mjs', 'bind.mjs', 'index.mjs'].includes(name));

test('слой операций состоит из declare, bind, index и модулей <ИмяSDK>.mjs (имя с заглавной буквы WSDL), без подкаталогов', () => {
  assert.ok(modules.length > 0);
  for (const name of modules) assert.match(name, /^[A-Z][A-Za-z0-9]*\.mjs$/, name);
  assert.ok(['declare.mjs', 'bind.mjs', 'index.mjs'].every((name) => layer.includes(`operations/${name}`)));
});

test('declare.mjs не импортирует ничего; bind.mjs — только три модуля ядра; index.mjs — ровно модули операций по алфавиту', async () => {
  assert.deepEqual(specifiers(await code('operations/declare.mjs')), []);
  assert.deepEqual(specifiers(await code('operations/bind.mjs')).sort(), ['../kernel/operation.mjs', '../kernel/types.mjs', '../kernel/wsdl-types.mjs']);
  const imported = specifiers(await code('operations/index.mjs'));
  assert.deepEqual(imported, modules.map((name) => `./${name}`), 'каждый модуль операции подключён литеральным импортом и ровно один раз, список по алфавиту');
  assert.deepEqual(imported, [...imported].sort());
});

test('модуль операции импортирует только ./declare.mjs (не реестр, не ядро, не встроенные модули)', async () => {
  for (const name of modules) assert.deepEqual(specifiers(await code(`operations/${name}`)), ['./declare.mjs'], name);
});

test('слой операций импортируют только registry.mjs (index и bind) и kernel/bootstrap-internal.mjs (bind); реестр и ядро слою не импортируются иначе', async () => {
  const users = [];
  for (const file of files.filter((name) => !name.startsWith('operations/'))) {
    for (const spec of specifiers(await code(file)).filter((item) => /(?:^|\/)operations\//.test(item))) users.push(`${file} → ${spec.replace(/^(\.\.?\/)+/, '')}`);
  }
  assert.deepEqual(users.sort(), ['kernel/bootstrap-internal.mjs → operations/bind.mjs', 'registry.mjs → operations/bind.mjs', 'registry.mjs → operations/index.mjs']);
  const index = await code('registry.mjs');
  assert.ok(!specifiers(index).some((spec) => /operations\/[A-Z]/.test(spec)), 'реестр не импортирует модули операций напрямую — только через index.mjs');
});

test('в слое операций нет сетевых вызовов, динамических импортов, eval, чтения окружения и вывода', async () => {
  const banned = [/\.connect\s*\(/, /\bcreateConnection\b/, /\bfetch\s*\(/, /\beval\s*\(/, /new\s+Function\s*\(/, /\bimport\s*\(/, /\brequire\s*\(/, /\bprocess\.\w+/, /\bconsole\.\w+/, /\bnode:/];
  for (const file of layer) for (const re of banned) assert.doesNotMatch(await code(file), re, `${file}: ${re}`);
});
