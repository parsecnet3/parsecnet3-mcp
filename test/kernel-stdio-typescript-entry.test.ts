// Оснастка дочернего процесса (acceptance/helpers/kernel-stdio.ts) запускает вход в расширении `.ts` под моделью разрешений Node с теми же правами, что и вход `.mjs`: чтение — на каталог
// src/, на файл наблюдателя и на сам запускаемый файл, сети нет в списке прав сверх прежнего. Типы стираются самим Node, сборки нет. Тестовый вход — синтетический, во временном каталоге;
// настоящий сервер здесь не запускается и ничего не открывает в сети.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { makeTempDir, removeTempDir, writeInside } from './helpers/temp-tree.ts';
import { KERNEL_ENTRY, KERNEL_FLAGS, SERVER_FILE, SOURCE_DIR, call, runKernelStdio } from '../acceptance/helpers/kernel-stdio.ts';
import { OBSERVER_FILE } from '../acceptance/helpers/observed-child.ts';

// `acceptance/helpers/kernel-stdio.ts` is still untyped (see the backlog in tsconfig.json); this is the shape of the parts of it that this test uses.
interface KernelStdioIo { send(message: ReturnType<typeof call>): void; read(id: number): Promise<{ readonly result?: unknown }> }
interface KernelStdioLaunch { readonly args: readonly string[]; readonly script?: string; readonly flags?: readonly string[]; readonly exchange?: (io: KernelStdioIo) => Promise<void> }
interface KernelStdioRun { readonly code: number | null; readonly stderr: string; readonly observer: { readonly attempts: number } }
const runKernelStdioTyped = runKernelStdio as unknown as (launch: KernelStdioLaunch) => Promise<KernelStdioRun>;

const entryText = (marker: string): string => [
  "import { stdin, stdout } from 'node:process';",
  'interface Frame { readonly id: number; readonly method: string }',
  `const reply = (frame: Frame): string => JSON.stringify({ jsonrpc: '2.0', id: frame.id, result: { marker: '${marker}', typed: (frame.id as number) + 1 } });`,
  "let buffer = '';",
  "stdin.setEncoding('utf8');",
  "stdin.on('data', (chunk: string) => {",
  "  buffer += chunk;",
  "  for (let at = buffer.indexOf('\\n'); at >= 0; at = buffer.indexOf('\\n')) {",
  '    const line = buffer.slice(0, at);',
  '    buffer = buffer.slice(at + 1);',
  '    stdout.write(`${reply(JSON.parse(line) as Frame)}\\n`);',
  '  }',
  '});',
  '',
].join('\n');

test('оснастка запускает вход `.ts` под --permission: типы стёрты, обмен идёт, права чтения — на каталог src/, файл наблюдателя и сам вход, попыток соединения нет', async () => {
  const dir = makeTempDir('pn3-ts-entry-');
  try {
    const script = writeInside(dir, 'echo-entry.ts', entryText('typescript-entry'));
    const answers: unknown[] = [];
    const run = await runKernelStdioTyped({ args: [], script, flags: [`--allow-fs-read=${script}`], exchange: async (io) => {
      io.send(call(7, 'anything'));
      answers.push((await io.read(7)).result);
    } });
    assert.equal(run.code, 0, run.stderr);
    assert.equal(run.stderr, '');
    assert.equal(run.observer.attempts, 0);
    assert.deepEqual(answers, [{ marker: 'typescript-entry', typed: 8 }]);
  } finally { removeTempDir(dir); }
});

test('модуль `.ts`, на который нет права чтения, не загружается: загрузка `.ts` не расширяет доступ; с правом на этот файл — загружается', async () => {
  const dir = makeTempDir('pn3-ts-entry-denied-');
  try {
    const sibling = writeInside(dir, 'sibling.ts', "export const marker: string = 'sibling';\n");
    const script = writeInside(dir, 'imports-sibling.ts', "import { marker } from './sibling.ts';\nprocess.stderr.write(`loaded ${marker}\\n`);\n");
    const denied = await runKernelStdioTyped({ args: [], script, flags: [] });
    assert.notEqual(denied.code, 0, 'файл вне выданных прав чтения не загружен');
    assert.match(denied.stderr, /ERR_ACCESS_DENIED|Access to this API has been restricted/);
    assert.doesNotMatch(denied.stderr, /loaded sibling/);
    const allowed = await runKernelStdioTyped({ args: [], script, flags: [`--allow-fs-read=${sibling}`] });
    assert.equal(allowed.code, 0, allowed.stderr);
    assert.match(allowed.stderr, /loaded sibling/);
  } finally { removeTempDir(dir); }
});

test('пути оснастки — существующие файлы одного из двух расширений; права тестового входа — ровно сам вход и каталог помощников', () => {
  for (const path of [SERVER_FILE, KERNEL_ENTRY, OBSERVER_FILE]) assert.match(path, /\.(?:mjs|ts)$/, path);
  assert.equal(SOURCE_DIR, fileURLToPath(new URL('../src/', import.meta.url)));
  assert.deepEqual(KERNEL_FLAGS, [`--allow-fs-read=${KERNEL_ENTRY}`, `--allow-fs-read=${fileURLToPath(new URL('../test/helpers/', import.meta.url))}`]);
});
