// Оснастка test/helpers/launch-file.ts не должна удалять чужое содержимое. Каталог файлов настроек создаётся `mkdtemp` (атомарно уникален, имя не от PID),
// при выходе очищается только созданный этим процессом каталог. Остаток аварийного прогона (в том числе с именем «по PID» прежней схемы) сохраняется.
// Проверяется: (1) дочерний процесс кладёт остаток с именем `pn3-mcp-settings-<свой PID>` и маркером, пишет настройки через оснастку и выходит — маркер цел, собственный каталог удалён;
// (2) makeOwnedDir: два вызова дают разные каталоги, dispose удаляет только свой и не трогает соседа. Только синтетика во временном каталоге ОС.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { makeOwnedDir } from './helpers/launch-file.ts';
import { makeTempDir, mkdirInside, removeTempDir, writeInside } from './helpers/temp-tree.ts';

// Дочерний процесс — файл `.ts` (test/helpers/launch-file-owned-dir-child.ts), типы стирает Node; он загружает оснастку динамическим импортом после создания остатка.
const CHILD = join(import.meta.dirname, 'helpers', 'launch-file-owned-dir-child.ts');

test('S2 leftover_survives: остаток каталога прежнего прогона (имя по PID, с маркером) сохраняется после запуска оснастки и её очистки при выходе', () => {
  const parent = makeTempDir('pn3-owned-dir-');
  try {
    const env = { ...process.env, TEMP: parent, TMP: parent, TMPDIR: parent };
    const run = spawnSync(process.execPath, [CHILD], { env, encoding: 'utf8' });
    assert.equal(run.status, 0, run.stderr);
    const [leftover, file] = run.stdout.split('\n') as [string, string];   // `as`: вывод дочернего процесса — ровно две строки (остаток и файл оснастки)
    assert.equal(readFileSync(join(leftover, 'marker.txt'), 'utf8'), 'чужое', 'остаток прежнего прогона не удалён');
    assert.notEqual(join(file, '..'), leftover, 'оснастка писала не в каталог остатка');
    assert.equal(existsSync(file), false, 'собственный каталог оснастки удалён при выходе');
    assert.deepEqual(readdirSync(parent), [leftover.slice(parent.length + 1)], 'в родителе остался только остаток');
  } finally { removeTempDir(parent); }
});

test('S2 owned_dir_unique: makeOwnedDir — уникальные каталоги внутри родителя; dispose удаляет только свой', () => {
  const parent = makeTempDir('pn3-owned-dir-');
  try {
    mkdirInside(parent, `pn3-mcp-settings-${process.pid}`);
    writeInside(parent, `pn3-mcp-settings-${process.pid}/marker.txt`, 'чужое');
    const a = makeOwnedDir(parent), b = makeOwnedDir(parent);
    assert.notEqual(a.dir, b.dir);
    for (const dir of [a.dir, b.dir]) { assert.equal(join(dir, '..'), parent); assert.notEqual(dir, join(parent, `pn3-mcp-settings-${process.pid}`)); }
    writeInside(parent, `${a.dir.slice(parent.length + 1)}/x.json`, '{}');   // `a.dir` лежит прямо в `parent`: путь относительно него
    a.dispose();
    assert.equal(existsSync(a.dir), false, 'свой каталог удалён');
    assert.equal(existsSync(b.dir), true, 'соседний каталог не тронут');
    assert.equal(readFileSync(join(parent, `pn3-mcp-settings-${process.pid}`, 'marker.txt'), 'utf8'), 'чужое');
    b.dispose();
  } finally { removeTempDir(parent); }
});
