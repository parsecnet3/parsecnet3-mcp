// В ядре нет мёртвого кода. Дубль листинга `rpc-tools-listing.mjs` (настоящий листинг — makeToolListing в src/rpc.ts) и временные заглушки
// `NotImplementedError`/`notImplemented` удалены; тест не даёт им вернуться (и проверяет, что их нет в индексе ядра и в контракте).
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import * as kernel from '../src/kernel/index.ts';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const walk = async (dir: string) => (await readdir(dir, { withFileTypes: true })).flatMap((entry) => (entry.isDirectory() ? [] : [join(dir, entry.name)]));

test('дубль листинга удалён: файла нет, createToolListing нигде не используется', async () => {
  // Файл не должен появиться ни в одном из двух расширений исходников (`.mjs`, `.ts`); сканируются файлы обоих расширений.
  for (const extension of ['.mjs', '.ts']) assert.equal(existsSync(join(ROOT, 'src', 'kernel', `rpc-tools-listing${extension}`)), false);
  for (const dir of ['src/kernel', 'test', 'acceptance/helpers']) {
    for (const file of (await walk(join(ROOT, dir))).filter((name) => /\.(?:mjs|ts)$/.test(name) && !/kernel-dead-code-removed\.test\.(?:mjs|ts)$/.test(name))) {
      assert.doesNotMatch(await readFile(file, 'utf8'), /createToolListing|rpc-tools-listing/u, file);
    }
  }
});

test('заглушки удалены: нет NotImplementedError/notImplemented в src, индексе ядра и контракте', async () => {
  assert.equal('NotImplementedError' in kernel, false);
  assert.equal('notImplemented' in kernel, false);
  for (const file of await walk(join(ROOT, 'src', 'kernel'))) assert.doesNotMatch(await readFile(file, 'utf8'), /NotImplementedError|notImplemented\b/u, file);
  assert.doesNotMatch(await readFile(join(ROOT, 'contracts', 'kernel.d.mts'), 'utf8'), /NotImplementedError/u);
});
