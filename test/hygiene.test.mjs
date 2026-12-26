import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SRC = fileURLToPath(new URL('../src/', import.meta.url));
const files = fs.readdirSync(SRC,{recursive:true}).map(f=>f.replaceAll('\\','/')).filter(f=>f.endsWith('.mjs'));
const read = (f) => fs.readFileSync(path.join(SRC, f), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
const importsOf = (f) => [...read(f).matchAll(/from\s+'([^']+)'/g)].map((m) => m[1]);

test('исходники: нет исполнения команд, eval, динамического импорта, воркеров, VM и сетевых модулей вне транспорта ядра', () => {
  const forbiddenModules = ['node:child_process', 'child_process', 'node:vm', 'node:worker_threads', 'node:cluster', 'node:net', 'node:http', 'node:http2', 'node:dgram', 'node:dns', 'node:tls', 'node:inspector', 'node:repl', 'node:module', 'node:os'];
  for (const f of files) {
    const text = read(f);
    // Явно разрешённый исходящий HTTP — только в kernel/transport.mjs; там же единственное узкое исключение для node:tls — именованный импорт getCACertificates
    // (доверие экземпляра = корни процесса + сертификаты tls-ca-file); прямого TLS-соединения оно не открывает.
    for (const m of importsOf(f)) assert.equal(forbiddenModules.includes(m) && !(f === 'kernel/transport.mjs' && (m === 'node:http' || m === 'node:tls')), false, `${f}: запрещённый модуль ${m}`);
    if (importsOf(f).includes('node:tls')) assert.match(read(f), /import\s*\{\s*getCACertificates\s*\}\s*from\s*'node:tls'\s*;/, `${f}: node:tls — только getCACertificates`);
    assert.doesNotMatch(text, /\beval\s*\(/, `${f}: eval`);
    assert.doesNotMatch(text, /new\s+Function\s*\(/, `${f}: new Function`);
    assert.doesNotMatch(text, /\bimport\s*\(/, `${f}: динамический импорт`);
    assert.doesNotMatch(text, /\bprocess\.(binding|dlopen|kill|chdir|exit)\b/, `${f}: опасные process.*`);
    assert.doesNotMatch(text, /\bfetch\s*\(|XMLHttpRequest|WebSocket|\.connect\s*\(/, `${f}: сетевой вызов`);
  }
});

test('исходники: HTTP/S только в выделенных модулях; файловой системы нет', () => {
  for (const f of files) {
    const imps = importsOf(f);
    // Явное расширение списков: kernel/transport.mjs вправе, но не обязан импортировать http/https,
    // kernel/config-file.mjs — fs. Точные пути, не префиксы; строгие проверки форм импорта — в test/kernel-hygiene.test.mjs.
    if (f !== 'kernel/transport.mjs') {
      assert.equal(imps.includes('node:https') || imps.includes('https'), false, `${f}: https`);
      assert.equal(imps.includes('node:http') || imps.includes('http'), false, `${f}: http`);
    }
    if (f !== 'kernel/config-file.mjs') assert.ok(!imps.some(m=>/^(?:node:)?fs(?:\/|$)/.test(m)),`${f}: fs`);
  }
});

test('исходники: окружение процесса читается только в server.mjs (аргумент запуска), в нём не пишется', () => {
  for (const f of files) {
    const text = read(f);
    const hits = text.match(/process\.env/g) ?? [];
    if (f === 'server.mjs') assert.equal(hits.length, 1, 'одно чтение окружения при запуске');
    else assert.equal(hits.length, 0, `${f}: чтение process.env`);
    assert.doesNotMatch(text, /process\.env\s*(\.[A-Za-z_$][\w$]*|\[[^\]]*\])\s*=[^=]/, `${f}: запись в process.env`);
    assert.doesNotMatch(text, /\bparseEnv\b|\bENV_KEYS\b/, `${f}: разбор окружения как настройки`);
  }
});

test('исходники: в server.mjs окружение идёт только в проверку устаревших PN3_MCP_* и в ядро аргументом (проверку TLS окружения выполняет parseLaunch)', () => {
  const text = read('server.mjs');
  const uses = [...text.matchAll(/\benv\b/g)].length;
  // параметр run(), значение process.env при вызове, assertNoLegacyEnv(env), parseLaunch(args, env, …) и хост bootstrap { env, … } — окружение ядру передаётся аргументом, читать его ядро не вправе
  assert.equal(uses, 5, 'server.mjs: лишние применения env');
  assert.match(text, /assertNoLegacyEnv\(env\)/);
  assert.match(text, /parseLaunch\(args, env, readConfigFile, readCaFile\)/);
  assert.match(text, /run\(process\.argv\.slice\(2\), process\.env\)/);
  // конфигурационный модуль окружения не читает вовсе: только переданный объект
  assert.doesNotMatch(read('config.mjs'), /process\./);
});

test('исходники: запись в stdout только через транспорт; журналы идут в stderr', () => {
  for (const f of files) {
    const text = read(f);
    if (f !== 'server.mjs') assert.doesNotMatch(text, /process\.stdout/, `${f}: process.stdout`);
    assert.doesNotMatch(text, /console\.(log|info|debug)\b/, `${f}: console в stdout`);
  }
});

test('исходники: адрес и значения окружения не попадают в тексты ошибок и журнал', () => {
  const text = read('server.mjs') + read('kernel/transport.mjs');
  assert.doesNotMatch(text, /(log|write)\([^)]*(endpoint|env\b)/i);
});
