// Строгая гигиена ядра. Дополняет test/hygiene.test.ts, не заменяя его.
//  • node:http/node:https — только src/kernel/transport.ts; node:fs — только src/kernel/config-file.ts;
//    точные пути, не префиксы; оба вида кавычек, side-effect и re-export импорты, bare-имена и `node:` нормализуются;
//  • в модулях ядра нет `.connect(`, createConnection, fetch, прямых DNS/TLS/сокетов, eval, динамического импорта, process.env/stdout, console.log;
//  • граф зависимостей ядра: слой XML/SOAP/типов → листья errors/shared (soap→types разрешено, types→soap запрещено); исполнитель операций → слой XML/SOAP/типов (Post только внедряется);
//    слой запуска/настроек/транспорта/RPC → errors/limits (исполнитель только внедряется); доказательство ключа (openKeyProof) читают только session и refs;
//    никто из модулей ядра не импортирует index.ts и bootstrap.ts (их связывает интегратор).
import assert from 'node:assert/strict';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { logicalName } from '../scripts/lib/source-files.ts';
import { dynamicLoads } from './helpers/module-syntax.ts';
import { type CodeRule, KERNEL_DEPS, builtin, codeRuleHits, builtinImportProblems, fileOf, kernelGraphProblems, kernelLayerEdgeProblems, loadSourceTree, specifiers } from './helpers/source-gates.ts';

// Модули src/ — `.mjs` и `.ts` (одно логическое имя — один файл, иначе загрузка дерева отказывает); правила записаны по логическим именам, без расширения.
const tree = loadSourceTree(fileURLToPath(new URL('../', import.meta.url)), 'src');
const files = [...tree.files];
/** Код модуля без комментариев; `f` — путь с любым расширением или логическое имя с расширением, которое нужно сопоставить. */
const code = async (f: string) => {
  const file = fileOf(tree, logicalName(f));
  if (file === undefined) throw new Error(`нет модуля ${f}`);
  return tree.code(file);
};

test('извлечение импортов: оба вида кавычек, побочные, реэкспорты и bare-имена нормализуются (самопроверка правила)', () => {
  const samples: [string, string[]][] = [
    ["import https from 'node:https';", ['node:https']], ['import x from "https";', ['https']], ["import 'node:http';", ['node:http']],
    ['import "http"', ['http']], ["export * from 'node:fs';", ['node:fs']], ['export { readFile } from "fs/promises";', ['fs/promises']],
    ["import * as net from 'node:net';", ['node:net']], ["import { a, b as c } from './x.mjs';", ['./x.mjs']], ['import{a}from"node:tls";', ['node:tls']],
    ["export * as ns from 'node:dns';", ['node:dns']],
    // формы TypeScript: типовые импорты и реэкспорты — тоже импорты
    ["import type { T } from 'node:net';", ['node:net']], ["export type { T } from 'node:dns';", ['node:dns']], ["import { type T, v } from './x.ts';", ['./x.ts']],
  ];
  for (const [text, expected] of samples) assert.deepEqual(specifiers(text), expected, text);
  assert.deepEqual(['node:fs', 'fs', 'fs/promises', 'node:fs/promises', 'node:https', 'https'].map(builtin), ['fs', 'fs', 'fs', 'fs', 'https', 'https']);
  assert.equal(builtin('./fs.mjs'), null);
  // Загрузка модуля не через статический импорт читается по узлам синтаксического дерева: вызов `import()`, `require` и имя `createRequire`; слова в строке или комментарии — нет.
  for (const text of ["await import('node:https')", "const r = require('fs')", "import { createRequire } from 'node:module';", "const m: typeof import('node:fs') = x;", "const r = module.require('fs')"]) assert.ok(dynamicLoads(text).length > 0, text);
  for (const text of ["const a = 'import(\"x\") require(y) createRequire';", '// import("x")\n/* require("y") */\nexport const b = 1;', 'const t = `import("x") ${1} require(1)`;', 'const re = /import\\(x\\)/;']) assert.deepEqual(dynamicLoads(text), [], text);
});

test('встроенные модули: http/https/tls — только kernel/transport; fs — только kernel/config-file; сокетов/DNS — нигде; tls — лишь именованный getCACertificates', async () => {
  // Правило вынесено в test/helpers/source-gates.ts: те же проверки доказываются на синтетическом дереве `.ts` (test/source-gates.test.ts).
  // Узкое исключение для node:tls: единственный экспорт, который транспорт вправе брать (эффективные корни процесса для объединения с tls-ca-file).
  assert.deepEqual(builtinImportProblems(tree), []);
});

test('модули ядра и реестр: нет прямых сокетов, DNS/TLS, fetch, eval, чтения окружения, записи в stdout и console.log', async () => {
  // Правила читают узлы синтаксического дерева (test/helpers/source-gates.ts, CODE_RULES): пробелы, комментарии между токенами, `?.` и литеральный `[]`-доступ не скрывают запрещённого, слова в строках — не нарушение.
  const banned: CodeRule[] = ['.connect(', 'createConnection', 'fetch', 'XMLHttpRequest or WebSocket', 'eval', 'new Function', 'kernel process.*', 'console.*', 'dns., tls., net.*'];
  for (const f of files.filter((name) => name.startsWith('kernel/') || logicalName(name) === 'registry')) {
    const found = fileOf(tree, logicalName(f));
    if (found === undefined) throw new Error(`нет модуля ${f}`);
    assert.deepEqual(codeRuleHits(tree.text(found), banned), [], f);
  }
});

// владелец модуля → допустимые зависимости (без учёта собственных вспомогательных файлов `<модуль>-*` и `<модуль>.generated`): KERNEL_DEPS в test/helpers/source-gates.ts.
// `as`: записи KERNEL_DEPS по именам слоёв, которые проверяют тесты ниже, существуют всегда (индексная сигнатура `Record<string, …>` под `noUncheckedIndexedAccess` их скрывает).
const DEPS = KERNEL_DEPS as Readonly<Record<'soap' | 'types' | 'xml' | 'operation' | 'wsdl-types' | 'config', readonly string[]>>;

test('граф зависимостей ядра: слой XML/типов→листья, исполнитель→слой XML/типов, запуск/транспорт→errors/limits; index и bootstrap никто не импортирует; bootstrap связывает', async () => {
  // Рёбра сверяются по настоящим файлам дерева (точный путь с расширением): импорт файла, которого нет, или другого расширения — отказ (test/source-gates.test.ts).
  assert.deepEqual(kernelGraphProblems(tree), []);
});

test('config-file: единственный дескриптор, предел 1 МиБ+1, закрытие в finally, без устройств/UNC (статические признаки)', async () => {
  const text = await code('kernel/config-file');
  assert.match(text, /finally/, 'закрытие дескриптора в finally');
  assert.match(text, /1_?048_?576|1024 \* 1024|2 \*\* 20|1 << 20/, 'предел 1 МиБ');
  assert.match(text, /fatal\s*:\s*true/, 'строгий UTF-8');
  assert.match(text, /\\\\\\\\|UNC|isFile\s*\(/, 'обычный локальный файл: проверка UNC/типа');
});

test('ребро soap → types разрешено, обратное types → soap (и types → любой слой выше) запрещено', async () => {
  assert.ok(DEPS.soap.includes('types'));
  assert.ok(!DEPS.types.includes('soap'));
  assert.ok(!DEPS.xml.includes('soap') && !DEPS.xml.includes('types'));
  assert.deepEqual(kernelLayerEdgeProblems(tree), []);
});

test('openKeyProof — доказательство найденного ключа: читают только kernel/session* и kernel/refs* (и сам shared)', async () => {
  for (const f of files) {
    if (logicalName(f) === 'kernel/shared' || logicalName(f) === 'kernel/index') continue;
    const text = await code(f);
    if (!/\bopenKeyProof\b/.test(text)) continue;
    assert.match(logicalName(f), /^kernel\/(?:session|refs)(?:[-.][\w.-]*)?$/, `${f}: использует openKeyProof`);
  }
});

test('приватный перенос удаления ключа (интеграция): sealOmission пишет только kernel/operation*, openOmission читает только kernel/session* (и сам shared)', async () => {
  for (const f of files) {
    if (logicalName(f) === 'kernel/shared' || logicalName(f) === 'kernel/index') continue;
    const text = await code(f);
    if (/\bsealOmission\b/.test(text)) assert.match(logicalName(f), /^kernel\/operation(?:[-.][\w.-]*)?$/, `${f}: использует sealOmission`);
    if (/\bopenOmission\b/.test(text)) assert.match(logicalName(f), /^kernel\/session(?:[-.][\w.-]*)?$/, `${f}: использует openOmission`);
  }
});

test('ребро operation → wsdl-types разрешено, обратное запрещено; config → ../registry разрешено (вызов l0Accepted), прочие корневые модули — нет', async () => {
  assert.ok(DEPS.operation.includes('wsdl-types'));
  assert.ok(!DEPS['wsdl-types'].includes('operation'));
  assert.deepEqual(kernelLayerEdgeProblems(tree), [], 'wsdl-types не импортирует слой выше');
  assert.ok(DEPS.config.includes('../registry'));
  assert.ok(!DEPS.config.some((dep) => dep.startsWith('../') && dep !== '../registry'), 'config не получает прочих корневых модулей');
  for (const f of files.filter((name) => /^kernel\/config(?:-[\w.-]*)?$/.test(logicalName(name)) && logicalName(name) !== 'kernel/config-file')) {
    const text = await code(f);
    assert.ok(!/\bREGISTRY\b/.test(text), `${f}: compilePolicy получает реестр аргументом, глобальный REGISTRY не берётся неявно`);
    assert.ok(!/['"]OpenSessionWithInLocale['"]/.test(text), `${f}: четыре имени набора сеансов оператора не дублируются`);
  }
});
