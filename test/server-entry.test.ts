// Штатный вход src/server.ts: запуск идёт прямо в ядро; настройки — только файл JSON, командная строка — `--config`, `--preview`, `--help`; каталог один — `2026.09`
// (ключ файла `catalog` необязателен, прежние значения `2026.09-a` и `2026.09-b` — отказ запуска с подсказкой); устаревшее окружение PN3_MCP_* по-прежнему отвергается. Без `--config` — пустой выбор.
// Список `--ключ=значение` теста переводится во временный файл настроек (test/helpers/launch-file.ts); `raw: true` оставляет командную строку как есть.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { launchArgv } from './helpers/launch-file.ts';

const SERVER = fileURLToPath(new URL('../src/server.ts', import.meta.url));
const baseEnv = Object.fromEntries(['SystemRoot', 'WINDIR', 'TEMP', 'TMP', 'PATH'].filter((key) => process.env[key] !== undefined).map((key) => [key, process.env[key]]));
/** Кадр ответа сервера: поля, которые читают проверки этого файла (в каждом кадре присутствует только часть из них). */
type Frame = { readonly id?: number; readonly result?: {
  readonly serverInfo?: { readonly title: string }; readonly tools?: readonly { readonly name: string }[];
  readonly structuredContent?: { readonly catalog?: string; readonly operations?: string[]; readonly count?: number; readonly internalSession?: string };
} };
const rpc = (id: number, method: string, params?: unknown) => ({ jsonrpc: '2.0', id, method, ...(params === undefined ? {} : { params }) });
const HANDSHAKE = [rpc(1, 'initialize', { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'entry', version: '1' } }), { jsonrpc: '2.0', method: 'notifications/initialized' }];
function run(args: readonly string[], messages: readonly unknown[] = [], env: Readonly<Record<string, string>> = {}, { raw = false }: { raw?: boolean } = {}) {
  const input = messages.map((message) => `${JSON.stringify(message)}\n`).join('');
  const out = spawnSync(process.execPath, [SERVER, ...(raw ? args : launchArgv(args).args)], { input, encoding: 'utf8', env: { ...baseEnv, ...env }, timeout: 30_000, windowsHide: true });
  return { code: out.status, stdout: out.stdout, stderr: out.stderr, frames: out.stdout.split('\n').filter((line) => line.startsWith('{"jsonrpc"')).map((line): Frame => JSON.parse(line)) };
}
const byId = (result: { readonly frames: readonly Frame[] }, id: number) => result.frames.find((frame) => frame.id === id);
const HINT = /^Ошибка запуска \[config_invalid_value\]: ключ catalog: каталог не соответствует редакции сборки\. Подсказка: каталог — 2026\.09; ключ catalog можно не указывать[^\r\n]*\r?\n$/;
const UNKNOWN = /^Ошибка запуска \[unknown_flag\]: неизвестный флаг или позиционный аргумент\. Подсказка: [^\r\n]*--config[^\r\n]*--preview[^\r\n]*--help[^\r\n]*\r?\n$/;

test('без аргументов и с ключом catalog=2026.09 в файле: сервер ядра с пустым списком инструментов (файл по умолчанию не ищется), код 0, stderr пуст', () => {
  for (const [args, raw] of [[[], true], [['--catalog=2026.09'], false]] satisfies [string[], boolean][]) {
    const result = run(args, [...HANDSHAKE, rpc(2, 'tools/list')], {}, { raw });
    assert.deepEqual([result.code, result.stderr], [0, ''], args.join(' '));
    assert.equal(byId(result, 1)!.result!.serverInfo!.title, 'ParsecNET 3 — каталог SDK');
    assert.deepEqual(byId(result, 2)!.result, { tools: [] });
  }
});

test('old_catalog_rejected: каталог 2026.09-a и 2026.09-b в файле (и в предпросмотре) — отказ запуска кодом 2 с подсказкой «каталог — 2026.09», вывод пуст; флаг --catalog больше не существует', () => {
  for (const args of [['--catalog=2026.09-a'], ['--catalog=2026.09-b'], ['--catalog=2026.09-a', '--preview', '--allow-rule=name:GetVersion'], ['--catalog=2026.09-b', '--allow-rule=name:GetVersion']]) {
    const result = run(args, HANDSHAKE);
    assert.deepEqual([result.code, result.stdout], [2, ''], args.join(' '));
    assert.match(result.stderr, HINT, args.join(' '));
  }
  for (const args of [['--catalog=2026.09'], ['--catalog=2026.09-b', '--preview']]) {
    const result = run(args, HANDSHAKE, {}, { raw: true });
    assert.deepEqual([result.code, result.stdout], [2, ''], args.join(' '));
    assert.match(result.stderr, UNKNOWN, args.join(' '));
  }
});

test('only_three_cli_flags и help_without_file на настоящем процессе: --help не читает файл и печатает справку; прежние флаги — код 2 без имени и значения, даже рядом с --help', () => {
  const help = run(['--help', '--config=never-read-SYNTH.json'], [], {}, { raw: true });
  assert.deepEqual([help.code, help.stderr], [0, '']);
  assert.match(help.stdout, /Командная строка: --config=ПУТЬ.*--preview.*--help/);
  assert.match(help.stdout, /tls-ca-file/);
  for (const args of [['--help', '--endpoint=SYNTH-VALUE'], ['--username=SYNTH-VALUE'], ['--password=SYNTH-VALUE', '--help'], ['SYNTH-VALUE']]) {
    const result = run(args, [], {}, { raw: true });
    assert.deepEqual([result.code, result.stdout], [2, ''], args.join(' '));
    assert.match(result.stderr, UNKNOWN, args.join(' '));
    assert.ok(!result.stderr.includes('SYNTH-VALUE') && !result.stderr.includes('endpoint'), 'имя и значение не отражаются');
  }
});

test('--preview без каталога печатает выбор ядра: каталог 2026.09, единственное значение контракта', () => {
  const result = run(['--preview', '--allow-rule=name:GetVersion']);
  assert.deepEqual([result.code, result.stderr], [0, '']);
  const line = JSON.parse(result.stdout);
  assert.equal(line.catalog, '2026.09');
  assert.deepEqual(line.selected, ['GetVersion']);
  assert.match(line.hash, /^[a-f0-9]{64}$/);
  assert.deepEqual([line.credentials, line.scheme, line['internal-session'], line['credential-reflection'], line['service-messages']], ['absent', 'absent', 'deny', 'exact', 'show']);
});

test('--local=matrix_status: одна форма ответа ядра — каталог 2026.09, пустой выбор, без сети', () => {
  const result = run(['--local=matrix_status'], [...HANDSHAKE, rpc(2, 'tools/list'), rpc(3, 'tools/call', { name: 'matrix_status', arguments: {} })]);
  assert.deepEqual([result.code, result.stderr], [0, '']);
  assert.deepEqual(byId(result, 2)!.result!.tools!.map((tool) => tool.name), ['matrix_status']);   // `!`: кадр листинга с полем tools есть
  const status = byId(result, 3)!.result!.structuredContent!;   // `!`: кадр вызова с structuredContent есть
  assert.deepEqual(Object.keys(status).sort(), ['catalog', 'count', 'internalSession', 'operations', 'selection']);
  assert.deepEqual([status.catalog, status.operations, status.count, status.internalSession], ['2026.09', [], 0, 'deny']);
});

test('устаревшее окружение PN3_MCP_* — отказ кодом 2 с фиксированным текстом (значение не отражается)', () => {
  const result = run([], HANDSHAKE, { PN3_MCP_LEVEL: 'SYNTH-ENV-VALUE' }, { raw: true });
  assert.deepEqual([result.code, result.stdout], [2, '']);
  assert.match(result.stderr, /^Ошибка матрицы: legacy_env_unsupported\r?\n$/);
  assert.ok(!result.stderr.includes('SYNTH-ENV-VALUE'));
});
