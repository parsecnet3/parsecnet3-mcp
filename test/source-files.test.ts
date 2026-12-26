// Обнаружение исходников в двух расширениях (scripts/lib/source-files.ts): `.mjs` и `.ts` — один вид исходников, ничего больше; модуль в двух расширениях — ошибка.
// Все деревья синтетические и лежат во временном каталоге теста.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { assertNoCollisions, collisions, CONTOUR_MASKS, contourFiles, listSourceFiles, logicalName, resolveSourceModule, sourceExtension } from '../scripts/lib/source-files.ts';

const repository = new URL('../', import.meta.url);

/** Временное дерево из файлов `путь → текст`; убирается после обратного вызова. */
function withTree<T>(files: Record<string, string>, run: (root: string) => T): T {
  const root = mkdtempSync(join(tmpdir(), 'pn3-sources-'));
  try {
    for (const [path, text] of Object.entries(files)) {
      const file = join(root, ...path.split('/'));
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, text);
    }
    return run(root);
  } finally { rmSync(root, { recursive: true, force: true }); }
}

test('исходник — ровно `.mjs` или `.ts`: другие расширения и файлы деклараций исходниками не считаются', () => {
  assert.equal(sourceExtension('src/a.mjs'), '.mjs');
  assert.equal(sourceExtension('src/a.ts'), '.ts');
  assert.equal(sourceExtension('test/a.test.ts'), '.ts');
  for (const other of ['a.js', 'a.cjs', 'a.mts', 'a.cts', 'a.tsx', 'a.json', 'a.d.ts', 'contracts/kernel.d.mts', 'a.mjs.bak', 'a.ts.txt', 'mjs', 'ts']) assert.equal(sourceExtension(other), null, other);
  assert.equal(logicalName('src/kernel/xml.mjs'), 'src/kernel/xml');
  assert.equal(logicalName('src/kernel/xml.ts'), 'src/kernel/xml');
  assert.equal(logicalName('test/a.test.ts'), 'test/a.test');
  assert.equal(logicalName('README.md'), 'README.md', 'не исходник остаётся как есть');
});

test('коллизии: одно логическое имя в двух расширениях в одном каталоге — группа; одинаковые имена в разных каталогах и не-исходники — нет', () => {
  assert.deepEqual(collisions(['a/x.mjs', 'a/x.ts', 'a/y.ts', 'b/x.ts', 'a/z.json', 'a/z.json.ts']), [['a/x.mjs', 'a/x.ts']]);
  assert.deepEqual(collisions(['a/x.mjs', 'b/x.ts', 'a/x.d.ts', 'a/x.json']), []);
  assert.deepEqual(collisions(['t/a.test.mjs', 't/a.test.ts']), [['t/a.test.mjs', 't/a.test.ts']]);
  assert.throws(() => assertNoCollisions(['a/x.mjs', 'a/x.ts'], 'src'), /src: the same module exists in two extensions: a\/x\.mjs \+ a\/x\.ts/);
  assert.doesNotThrow(() => assertNoCollisions(['a/x.mjs', 'a/y.ts']));
});

test('перечисление: файлы обоих расширений в каталоге и подкаталогах, по порядку; чужие расширения и декларации не попадают', () => {
  withTree({ 'a.mjs': '', 'b.ts': '', 'deep/c.ts': '', 'deep/er/d.mjs': '', 'e.js': '', 'f.mts': '', 'g.d.ts': '', 'h.json': '', 'i.txt': '' }, (root) => {
    assert.deepEqual(listSourceFiles(root), ['a.mjs', 'b.ts', 'deep/c.ts', 'deep/er/d.mjs']);
    assert.deepEqual(listSourceFiles(root, { recursive: false }), ['a.mjs', 'b.ts']);
    assert.deepEqual(listSourceFiles(new URL(`file:///${root.replaceAll('\\', '/')}/`)), ['a.mjs', 'b.ts', 'deep/c.ts', 'deep/er/d.mjs'], 'каталог можно задать адресом file:');
  });
});

test('перечисление: один модуль в двух расширениях — отказ с именами файлов, а не выбор одного из них', () => {
  withTree({ 'kernel/xml.mjs': '', 'kernel/xml.ts': '', 'kernel/soap.ts': '' }, (root) => {
    assert.throws(() => listSourceFiles(root), /the same module exists in two extensions: kernel\/xml\.mjs \+ kernel\/xml\.ts/);
  });
  withTree({ 'a/x.mjs': '', 'b/x.ts': '' }, (root) => assert.deepEqual(listSourceFiles(root), ['a/x.mjs', 'b/x.ts']));
});

test('поиск модуля по имени без расширения: ровно один из `<имя>.mjs` и `<имя>.ts`; нет файла или два — ошибка, путь всегда существует', () => {
  withTree({ 'src/only-mjs.mjs': '', 'src/only-ts.ts': '', 'src/both.mjs': '', 'src/both.ts': '' }, (root) => {
    assert.equal(resolveSourceModule(root, 'src/only-mjs'), 'src/only-mjs.mjs');
    assert.equal(resolveSourceModule(root, 'src/only-ts'), 'src/only-ts.ts');
    assert.throws(() => resolveSourceModule(root, 'src/absent'), /No module src\/absent\.\(mjs\|ts\)\./);
    assert.throws(() => resolveSourceModule(root, 'src/both'), /The module src\/both exists in two extensions: src\/both\.mjs \+ src\/both\.ts/);
  });
  // Файл другого расширения модулем не считается: `.js` не подменяет `.mjs`.
  withTree({ 'src/x.js': '' }, (root) => assert.throws(() => resolveSourceModule(root, 'src/x'), /No module/));
});

test('контур тестов: маска `<каталог>/*.test.{mjs,ts}` даёт файлы обоих расширений одним списком, без подкаталогов и без других имён', () => {
  withTree({ 'test/a.test.mjs': '', 'test/b.test.ts': '', 'test/c.mjs': '', 'test/d.ts': '', 'test/e.test.js': '', 'test/sub/f.test.ts': '', 'test/g.test.mts': '' }, (root) => {
    assert.deepEqual(contourFiles(root, 'test/*.test.{mjs,ts}'), ['test/a.test.mjs', 'test/b.test.ts']);
  });
  withTree({ 'test/docs/a.test.ts': '', 'test/docs/b.test.mjs': '', 'test/top.test.ts': '' }, (root) => {
    assert.deepEqual(contourFiles(root, 'test/docs/*.test.{mjs,ts}'), ['test/docs/a.test.ts', 'test/docs/b.test.mjs']);
  });
});

test('контур тестов: настоящие контуры проекта видят и `.mjs`, и этот самый файл `.ts`', () => {
  const main = contourFiles(repository, CONTOUR_MASKS['test'] ?? '');
  assert.ok(main.includes('test/distribution.test.mjs'), 'файл .mjs в основном контуре');
  assert.ok(main.includes('test/source-files.test.ts'), 'файл .ts в основном контуре');
  assert.ok(!main.some((file) => file.startsWith('test/docs/')), 'контур документации не входит в основной');
  assert.ok(contourFiles(repository, CONTOUR_MASKS['test:docs'] ?? '').every((file) => file.startsWith('test/docs/')));
  assert.ok(contourFiles(repository, CONTOUR_MASKS['test:acceptance'] ?? '').every((file) => file.startsWith('acceptance/')));
});

test('контур тестов: маска другого вида, нет каталога, пустой список, тест в двух расширениях и пропавший файл — отказ, а не тихий пустой запуск', () => {
  withTree({ 'test/a.test.mjs': '' }, (root) => {
    for (const mask of ['test/*.test.mjs', 'test/*.test.{ts,mjs}', 'test/**/*.test.{mjs,ts}', '/test/*.test.{mjs,ts}', '*.test.{mjs,ts}', '', 'test/*.{mjs,ts}']) {
      assert.throws(() => contourFiles(root, mask), /is not of the form <directory>\/\*\.test\.\{mjs,ts\}/, mask);
    }
    assert.throws(() => contourFiles(root, 'acceptance/*.test.{mjs,ts}'), /The test directory acceptance\/ does not exist/);
    // Файл, исчезнувший между перечислением и запуском: проверка существования внедряется, чтобы случай был воспроизводим.
    assert.throws(() => contourFiles(root, 'test/*.test.{mjs,ts}', (path) => !path.endsWith('a.test.mjs')), /The listed test file test\/a\.test\.mjs is missing/);
  });
  withTree({ 'test/helper.mjs': '', 'test/notes.test.json': '' }, (root) => assert.throws(() => contourFiles(root, 'test/*.test.{mjs,ts}'), /The mask test\/\*\.test\.\{mjs,ts\} matches no test file/));
  withTree({ 'test/a.test.mjs': '', 'test/a.test.ts': '' }, (root) => assert.throws(() => contourFiles(root, 'test/*.test.{mjs,ts}'), /test\/: the same module exists in two extensions: test\/a\.test\.mjs \+ test\/a\.test\.ts/));
});
