// Строгая гигиена ядра. Дополняет test/hygiene.test.mjs, не заменяя его.
//  • node:http/node:https — только src/kernel/transport.mjs; node:fs — только src/kernel/config-file.mjs;
//    точные пути, не префиксы; оба вида кавычек, side-effect и re-export импорты, bare-имена и `node:` нормализуются;
//  • в модулях ядра нет `.connect(`, createConnection, fetch, прямых DNS/TLS/сокетов, eval, динамического импорта, process.env/stdout, console.log;
//  • граф зависимостей ядра: слой XML/SOAP/типов → листья errors/shared (soap→types разрешено, types→soap запрещено); исполнитель операций → слой XML/SOAP/типов (Post только внедряется);
//    слой запуска/настроек/транспорта/RPC → errors/limits (исполнитель только внедряется); доказательство ключа (openKeyProof) читают только session и refs;
//    никто из модулей ядра не импортирует index.mjs и bootstrap.mjs (их связывает интегратор).
import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const SRC = fileURLToPath(new URL('../src/', import.meta.url));
const files = (await readdir(SRC, { recursive: true })).map((f) => f.replaceAll('\\', '/')).filter((f) => f.endsWith('.mjs')).sort();
const code = async (f) => (await readFile(join(SRC, f), 'utf8')).replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '').replace(/(?<=[;{}),])\s+\/\/.*$/gm, '');

/** Все спецификаторы статических импортов и реэкспортов (оба вида кавычек, побочные импорты, `export * from`, именованные). */
export function specifiers(text) {
  const out = [];
  for (const m of text.matchAll(/\bimport\s*(?:[\w$*{}\s,]+?\s*from\s*)?(['"])([^'"\n]+)\1/g)) out.push(m[2]);
  for (const m of text.matchAll(/\bexport\s*(?:\*(?:\s*as\s+[\w$]+)?|\{[^}]*\})\s*from\s*(['"])([^'"\n]+)\1/g)) out.push(m[2]);
  return out;
}
/** Нормализация встроенных модулей: `node:fs/promises`, `fs/promises`, `node:fs` → `fs`. Относительные и прочие — без изменений. */
export function builtin(spec) {
  if (spec.startsWith('.') || spec.startsWith('/')) return null;
  return spec.replace(/^node:/, '').split('/')[0];
}
const dynamicOrRequire = /\bimport\s*\(|\brequire\s*\(|\bcreateRequire\b/;

test('извлечение импортов: оба вида кавычек, побочные, реэкспорты и bare-имена нормализуются (самопроверка правила)', () => {
  const samples = [
    ["import https from 'node:https';", ['node:https']], ['import x from "https";', ['https']], ["import 'node:http';", ['node:http']],
    ['import "http"', ['http']], ["export * from 'node:fs';", ['node:fs']], ['export { readFile } from "fs/promises";', ['fs/promises']],
    ["import * as net from 'node:net';", ['node:net']], ["import { a, b as c } from './x.mjs';", ['./x.mjs']], ['import{a}from"node:tls";', ['node:tls']],
    ["export * as ns from 'node:dns';", ['node:dns']],
  ];
  for (const [text, expected] of samples) assert.deepEqual(specifiers(text), expected, text);
  assert.deepEqual(['node:fs', 'fs', 'fs/promises', 'node:fs/promises', 'node:https', 'https'].map(builtin), ['fs', 'fs', 'fs', 'fs', 'https', 'https']);
  assert.equal(builtin('./fs.mjs'), null);
  assert.match("await import('node:https')", dynamicOrRequire);
  assert.match("const r = require('fs')", dynamicOrRequire);
});

test('встроенные модули: http/https/tls — только kernel/transport.mjs; fs — только kernel/config-file.mjs; сокетов/DNS — нигде; tls — лишь именованный getCACertificates', async () => {
  const everywhereBanned = new Set(['child_process', 'vm', 'worker_threads', 'cluster', 'net', 'dns', 'dgram', 'os', 'module', 'inspector', 'repl', 'http2', 'wasi', 'v8', 'perf_hooks']);
  const allowedHttp = { http: new Set(['kernel/transport.mjs']), https: new Set(['kernel/transport.mjs']), tls: new Set(['kernel/transport.mjs']), fs: new Set(['kernel/config-file.mjs']) };
  // узкое исключение для node:tls: единственный экспорт, который транспорт вправе брать (эффективные корни процесса для объединения с tls-ca-file)
  assert.match(await code('kernel/transport.mjs'), /import\s*\{\s*getCACertificates\s*\}\s*from\s*'node:tls'\s*;/, 'transport: node:tls — только getCACertificates');
  for (const f of files) {
    const text = await code(f);
    assert.doesNotMatch(text, dynamicOrRequire, `${f}: динамический импорт/require`);
    for (const spec of specifiers(text)) {
      const name = builtin(spec);
      if (name === null) continue;
      assert.ok(!everywhereBanned.has(name), `${f}: запрещённый модуль ${spec}`);
      if (name in allowedHttp) assert.ok(allowedHttp[name].has(f), `${f}: ${spec} разрешён только ${[...allowedHttp[name]].join(', ')}`);
    }
  }
});

test('модули ядра и реестр: нет прямых сокетов, DNS/TLS, fetch, eval, чтения окружения, записи в stdout и console.log', async () => {
  const banned = [/\.connect\s*\(/, /\bcreateConnection\b/, /\bfetch\s*\(/, /\bXMLHttpRequest\b|\bWebSocket\b/, /\beval\s*\(/, /new\s+Function\s*\(/,
    /\bprocess\.(?:env|stdout|stderr|stdin|binding|dlopen|kill|chdir|exit)\b/, /\bconsole\.\w+/, /\bdns\.|\btls\.|\bnet\.(?:Socket|connect|createConnection)/];
  for (const f of files.filter((name) => name.startsWith('kernel/') || name === 'registry.mjs')) {
    const text = await code(f);
    for (const re of banned) assert.doesNotMatch(text, re, `${f}: ${re}`);
  }
});

// владелец модуля → допустимые зависимости (без учёта собственных вспомогательных файлов `<модуль>-*.mjs` и `<модуль>.generated.mjs`)
const SHARED = ['shared', 'errors'];
const DEPS = {
  xml: [...SHARED], soap: ['xml', 'types', ...SHARED], types: ['xml', ...SHARED], schema: ['types', ...SHARED], 'wsdl-types': ['shared'],
  errors: ['shared'], annotations: [...SHARED], limits: [...SHARED], refs: [...SHARED],
  session: ['xml', 'soap', 'types', 'refs', 'limits', ...SHARED], pagination: ['limits', ...SHARED],
  operation: ['types', 'schema', 'xml', 'annotations', 'session', 'session-keys-binary', 'refs', 'pagination', 'limits', 'wsdl-types', ...SHARED],
  config: ['limits', 'revision', '../registry', ...SHARED], 'config-file': [...SHARED], transport: ['limits', ...SHARED], 'rpc-tools': [...SHARED],
  'revision': ['shared', '../v2/inventory'],
};
const ALL_KERNEL = [...Object.keys(DEPS), 'bootstrap'];
const ownerOf = (name) => (ALL_KERNEL.includes(name) ? name : [...ALL_KERNEL].sort((a, b) => b.length - a.length).find((m) => name.startsWith(`${m}-`) || name.startsWith(`${m}.`)));

test('граф зависимостей ядра: слой XML/типов→листья, исполнитель→слой XML/типов, запуск/транспорт→errors/limits; index и bootstrap никто не импортирует; bootstrap связывает', async () => {
  const kernel = files.filter((f) => f.startsWith('kernel/') && !f.slice(7).includes('/')).map((f) => f.slice(7, -4));
  for (const name of kernel) {
    if (name === 'index' || name === 'shared') continue;
    const owner = ownerOf(name);
    assert.ok(owner, `kernel/${name}.mjs: нет владельца модуля (вспомогательные файлы называются <модуль>-*.mjs)`);
    const text = await code(`kernel/${name}.mjs`);
    for (const spec of specifiers(text).filter((s) => s.startsWith('.'))) {
      const target = spec.replace(/^\.\//, '').replace(/\.mjs$/, '');
      assert.ok(!['index', 'bootstrap'].includes(target) && !target.endsWith('/index') , `kernel/${name}.mjs: импортирует ${spec} (index/bootstrap связывает интегратор)`);
      if (owner === 'bootstrap') continue;
      const own = target.startsWith(`${owner}-`) || target.startsWith(`${owner}.`) || target === owner;
      assert.ok(own || DEPS[owner].includes(target), `kernel/${name}.mjs: зависимость ${spec} вне графа модуля ${owner}`);
    }
  }
  // index собирает всё и никем не импортируется
  const indexText = await code('kernel/index.mjs');
  for (const name of ALL_KERNEL.filter((m) => m !== 'index')) assert.ok(specifiers(indexText).includes(`./${name}.mjs`), `index не подключает ${name}`);
  for (const f of files.filter((x) => x !== 'kernel/index.mjs' && x !== 'server.mjs')) {
    assert.ok(!specifiers(await code(f)).some((s) => /(?:^|\/)kernel\/index\.mjs$|^\.\/index\.mjs$/.test(s)), `${f}: импортирует index.mjs`);
  }
});

test('config-file.mjs: единственный дескриптор, предел 1 МиБ+1, закрытие в finally, без устройств/UNC (статические признаки)', async () => {
  const text = await code('kernel/config-file.mjs');
  assert.match(text, /finally/, 'закрытие дескриптора в finally');
  assert.match(text, /1_?048_?576|1024 \* 1024|2 \*\* 20|1 << 20/, 'предел 1 МиБ');
  assert.match(text, /fatal\s*:\s*true/, 'строгий UTF-8');
  assert.match(text, /\\\\\\\\|UNC|isFile\s*\(/, 'обычный локальный файл: проверка UNC/типа');
});

test('ребро soap → types разрешено, обратное types → soap (и types → любой слой выше) запрещено', async () => {
  assert.ok(DEPS.soap.includes('types'));
  assert.ok(!DEPS.types.includes('soap'));
  assert.ok(!DEPS.xml.includes('soap') && !DEPS.xml.includes('types'));
  for (const f of files.filter((name) => /^kernel\/types(?:[-.][\w.-]*)?\.mjs$/.test(name) || /^kernel\/xml(?:[-.][\w.-]*)?\.mjs$/.test(name))) {
    const specs = specifiers(await code(f)).filter((spec) => spec.startsWith('.'));
    assert.ok(!specs.some((spec) => /(?:^|\/)soap(?:[-.][\w.-]*)?\.mjs$/.test(spec)), `${f}: импортирует soap`);
  }
});

test('openKeyProof — доказательство найденного ключа: читают только kernel/session*.mjs и kernel/refs*.mjs (и сам shared.mjs)', async () => {
  for (const f of files) {
    if (f === 'kernel/shared.mjs' || f === 'kernel/index.mjs') continue;
    const text = await code(f);
    if (!/\bopenKeyProof\b/.test(text)) continue;
    assert.match(f, /^kernel\/(?:session|refs)(?:[-.][\w.-]*)?\.mjs$/, `${f}: использует openKeyProof`);
  }
});

test('приватный перенос удаления ключа (интеграция): sealOmission пишет только kernel/operation*.mjs, openOmission читает только kernel/session*.mjs (и сам shared.mjs)', async () => {
  for (const f of files) {
    if (f === 'kernel/shared.mjs' || f === 'kernel/index.mjs') continue;
    const text = await code(f);
    if (/\bsealOmission\b/.test(text)) assert.match(f, /^kernel\/operation(?:[-.][\w.-]*)?\.mjs$/, `${f}: использует sealOmission`);
    if (/\bopenOmission\b/.test(text)) assert.match(f, /^kernel\/session(?:[-.][\w.-]*)?\.mjs$/, `${f}: использует openOmission`);
  }
});

test('ребро operation → wsdl-types разрешено, обратное запрещено; config → ../registry разрешено (вызов l0Accepted), прочие корневые модули — нет', async () => {
  assert.ok(DEPS.operation.includes('wsdl-types'));
  assert.ok(!DEPS['wsdl-types'].includes('operation'));
  for (const f of files.filter((name) => /^kernel\/wsdl-types(?:[-.][\w.-]*)?\.mjs$/.test(name))) {
    const specs = specifiers(await code(f)).filter((spec) => spec.startsWith('.'));
    assert.ok(!specs.some((spec) => /(?:^|\/)(?:operation|session|refs|pagination)(?:[-.][\w.-]*)?\.mjs$/.test(spec)), `${f}: wsdl-types импортирует слой выше`);
  }
  assert.ok(DEPS.config.includes('../registry'));
  assert.ok(!DEPS.config.some((dep) => dep.startsWith('../') && dep !== '../registry'), 'config не получает прочих корневых модулей');
  for (const f of files.filter((name) => /^kernel\/config(?:-[\w.-]*)?\.mjs$/.test(name) && name !== 'kernel/config-file.mjs')) {
    const text = await code(f);
    assert.ok(!/\bREGISTRY\b/.test(text), `${f}: compilePolicy получает реестр аргументом, глобальный REGISTRY не берётся неявно`);
    assert.ok(!/['"]OpenSessionWithInLocale['"]/.test(text), `${f}: четыре имени набора сеансов оператора не дублируются`);
  }
});
