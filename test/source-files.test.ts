// Обнаружение исходников в двух расширениях (scripts/lib/source-files.ts): `.mjs` и `.ts` — один вид исходников, ничего больше; модуль в двух расширениях — ошибка.
// Все деревья синтетические и лежат во временном каталоге теста.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { globSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { linkInside, withTempTree as withTree } from './helpers/temp-tree.ts';
import { assertNoCollisions, collisions, CONTOUR_MASKS, contourFiles, listSourceFiles, logicalName, resolveSourceModule, resolveSourcePath, sourceExtension, STRICT_TEST_FILE } from '../scripts/lib/source-files.ts';

const repository = new URL('../', import.meta.url);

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

test('контур тестов: настоящие контуры проекта видят файлы `.ts`, в том числе этот самый', () => {
  const main = contourFiles(repository, CONTOUR_MASKS['test'] ?? '');
  assert.ok(main.includes('test/distribution.test.ts'), 'файл распределения в основном контуре');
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

test('поиск модуля: имя берётся по точному имени обычного файла из листинга каталога; запрошенный регистр не принимается за настоящий, каталог с таким именем — не модуль', () => {
  withTree({ 'src/server.mjs': '', 'src/Beta.ts': '' }, (root) => {
    assert.equal(resolveSourceModule(root, 'src/server'), 'src/server.mjs');
    assert.equal(resolveSourceModule(root, 'src/Beta'), 'src/Beta.ts');
    // На Windows `existsSync` нашёл бы `src/Server.mjs` и вернул запрошенный регистр; листинг знает только настоящее имя.
    assert.throws(() => resolveSourceModule(root, 'src/Server'), /No module src\/Server\.\(mjs\|ts\): the name differs only in case from src\/server\.mjs/);
    assert.throws(() => resolveSourceModule(root, 'src/beta'), /differs only in case from src\/Beta\.ts/);
  });
  withTree({ 'src/dir.mjs/inner.txt': '', 'src/dir.ts': '' }, (root) => {
    assert.throws(() => resolveSourceModule(root, 'src/dir'), /The module src\/dir: dir\.mjs is not a regular file/);
    assert.equal(listSourceFiles(root).join(), 'src/dir.ts', 'перечислитель каталог с именем исходника не считает модулем');
  });
  withTree({ 'src/x.txt': '' }, (root) => {
    assert.throws(() => resolveSourceModule(root, 'nowhere/x'), /No module nowhere\/x\.\(mjs\|ts\)\./, 'нет каталога — «нет модуля», а не сбой чтения');
    assert.throws(() => resolveSourcePath(new URL(`file:///${root.replaceAll('\\', '/')}/src/`), 'Absent'), /No module Absent/);
  });
});

test('поиск модуля и перечисление: имена, различающиеся только регистром (`a.mjs` и `A.ts`), — коллизия и там, и там', () => {
  withTree({ 'src/a.mjs': '', 'src/A.ts': '' }, (root) => {
    assert.throws(() => resolveSourceModule(root, 'src/a'), /The module src\/a collides by case with src\/A\.ts/);
    assert.throws(() => resolveSourceModule(root, 'src/A'), /The module src\/A collides by case with src\/a\.mjs/);
    assert.throws(() => listSourceFiles(root), /the same module exists in two extensions: src\/A\.ts \+ src\/a\.mjs/);
  });
  assert.deepEqual(collisions(['a/x.mjs', 'a/X.ts', 'b/x.ts']), [['a/X.ts', 'a/x.mjs']]);
});

test('ссылка с именем исходника не принимается молча: перечисление и поиск отказывают (если файловая система разрешает создать ссылку)', (t) => {
  withTree({ 'src/real.mjs': '' }, (root) => {
    if (!linkInside(root, 'src/alias.ts', join(root, 'src', 'real.mjs'), 'file', t)) return;
    assert.throws(() => listSourceFiles(root), /src\/alias\.ts: a link or a junction in the source tree is not allowed/);
    assert.throws(() => resolveSourceModule(root, 'src/alias'), /alias\.ts is not a regular file/);
  });
});

test('имена тестов: допустимы только `^[a-z0-9][a-z0-9.-]*\\.test\\.(mjs|ts)$` обычным файлом; ведущая точка, регистр, посторонние символы и каталог — отказ с перечнем имён', () => {
  for (const good of ['a.test.mjs', 'b-c.test.ts', 'd.1.test.ts', '0x.test.mjs', 'a..b.test.ts']) assert.match(good, STRICT_TEST_FILE, good);
  for (const bad of ['.probe.test.ts', 'probe.TEST.mjs', 'Probe.test.ts', 'probe.test.MJS', 'pro be.test.ts', 'prøbe.test.ts', 'a_b.test.ts', '-a.test.ts', '.test.ts']) {
    assert.doesNotMatch(bad, STRICT_TEST_FILE, bad);
    withTree({ 'test/a.test.mjs': '', [`test/${bad}`]: '' }, (root) => assert.throws(() => contourFiles(root, 'test/*.test.{mjs,ts}'), (error: unknown) => error instanceof Error && error.message.includes('ambiguous test file names') && error.message.includes(bad), bad));
  }
  // Файлы, которые тестами не выглядят, не мешают: помощники, JSON, `.mts`, тест в подкаталоге.
  withTree({ 'test/a.test.mjs': '', 'test/Helper.mjs': '', 'test/.hidden.mjs': '', 'test/notes.test.json': '', 'test/x.test.mts': '', 'test/sub/Y.TEST.ts': '' }, (root) => {
    assert.deepEqual(contourFiles(root, 'test/*.test.{mjs,ts}'), ['test/a.test.mjs']);
  });
  withTree({ 'test/real.test.mjs': '', 'test/dir.test.ts/inner.txt': '' }, (root) => assert.throws(() => contourFiles(root, 'test/*.test.{mjs,ts}'), /ambiguous test file names.*dir\.test\.ts/));
});

test('список release-check и набор, который запускает `node --test` по маске, совпадают на дереве с граничными именами; сомнительное имя до запуска не доходит', () => {
  const mask = 'test/*.test.{mjs,ts}';
  const body = (name: string): string => `import test from 'node:test';\ntest('${name}', () => {});\n`;
  const strict = ['a.test.mjs', 'b-c.test.ts', 'd.1.test.ts', '0x.test.mjs', 'a..b.test.ts', 'zz.test.mjs'];
  const tree: Record<string, string> = { 'test/helper.mjs': '', 'test/data.test.json': '', 'test/sub/in.test.ts': body('in-subdir'), 'test/x.test.mts': '' };
  for (const name of strict) tree[`test/${name}`] = body(name);
  withTree(tree, (root) => {
    const listed = contourFiles(root, mask);
    assert.deepEqual(listed, strict.map((name) => `test/${name}`).sort());
    assert.deepEqual(globSync(mask, { cwd: root }).map((path) => path.replaceAll('\\', '/')).sort(), listed, 'glob платформы и список проекта совпадают');
    // Запуск настоящим исполнителем Node 26.14.0: названия выполненных тестов — те же файлы.
    // Вложенный запуск исполнителя не должен считать себя дочерним процессом текущего прогона.
    const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => key !== 'NODE_TEST_CONTEXT'));
    const titles = (stdout: string): string[] => [...stdout.matchAll(/^✔ (\S+\.test\.(?:mjs|ts)) \(/gm)].map((match) => match[1] ?? '').sort();
    const byList = spawnSync(process.execPath, ['--test', '--test-reporter=spec', ...listed], { cwd: root, encoding: 'utf8', env });
    assert.equal(byList.status, 0, byList.stdout + byList.stderr);
    assert.deepEqual(titles(byList.stdout), strict.slice().sort(), 'исполнитель выполнил ровно перечисленные файлы');
    const byMask = spawnSync(process.execPath, ['--test', '--test-reporter=spec', mask], { cwd: root, encoding: 'utf8', env });
    assert.equal(byMask.status, 0, byMask.stdout + byMask.stderr);
    assert.deepEqual(titles(byMask.stdout), titles(byList.stdout), 'маска даёт тот же набор, что и перечень');
  });
  // Граничные имена: платформа и список расходились бы, поэтому дерево с ними отвергается до запуска.
  for (const edge of ['probe.TEST.mjs', '.probe.test.ts', 'Probe.test.ts']) {
    withTree({ ...tree, [`test/${edge}`]: body(edge) }, (root) => assert.throws(() => contourFiles(root, mask), (error: unknown) => error instanceof Error && error.message.includes('ambiguous test file names') && error.message.includes(edge), edge));
  }
});

/** Ссылка на каталог внутри временного дерева: `junction` на Windows (права администратора не нужны), обычная символическая ссылка в других системах; false, если файловая система ссылку не дала. */
const linkDirectory = (root: string, path: string, target: string, t: { diagnostic(message: string): void }): boolean => linkInside(root, path, target, 'dir', t);

test('поиск модуля: каждая папка пути проверяется по точному имени из листинга — регистр промежуточной папки отвергается, а не принимается файловой системой', () => {
  withTree({ 'src/actual/x.ts': '', 'src/actual/deep/y.mjs': '', 'src/plain': '' }, (root) => {
    assert.equal(resolveSourceModule(root, 'src/actual/x'), 'src/actual/x.ts');
    assert.equal(resolveSourceModule(root, 'src/actual/deep/y'), 'src/actual/deep/y.mjs');
    // На Windows `existsSync('ACTUAL/x.ts')` истинно, и прежний поиск вернул бы `ACTUAL/x.ts`; листинг знает только настоящее имя папки.
    for (const wrong of ['src/ACTUAL/x', 'SRC/actual/x', 'src/Actual/deep/y', 'src/actual/DEEP/y']) {
      assert.throws(() => resolveSourceModule(root, wrong), /the folder \w+ differs only in case from \w+/, wrong);
    }
    assert.throws(() => resolveSourceModule(root, 'src/missing/x'), /No module src\/missing\/x\.\(mjs\|ts\)\./);
    assert.throws(() => resolveSourceModule(root, 'src/plain/y'), /plain is not a regular folder/, 'файл на месте папки');
  });
});

test('поиск модуля: путь через каталог-ссылку (junction на Windows, символическая ссылка в других системах) — отказ; настоящие вложенные папки проходят', (t) => {
  withTree({ 'outside/x.ts': '', 'src/real/x.ts': '' }, (root) => {
    if (!linkDirectory(root, 'src/link', join(root, 'outside'), t)) return;
    assert.throws(() => resolveSourceModule(root, 'src/link/x'), /The module src\/link\/x: link is not a regular folder/);
    assert.equal(resolveSourceModule(root, 'src/real/x'), 'src/real/x.ts');
    assert.throws(() => resolveSourcePath(new URL(`file:///${root.replaceAll('\\', '/')}/`), 'src/link/x'), /not a regular folder/);
    // Каталог-ссылка на сам корень поиска и ссылка вглубь собственной папки — тоже ссылки.
    if (linkDirectory(root, 'src/again', join(root, 'src', 'real'), t)) assert.throws(() => resolveSourceModule(root, 'src/again/x'), /not a regular folder/);
  });
});

test('область от корня репозитория: каждая папка пути области проверяется (в том числе первая), отсутствующая область — отказ, вложенная область перечисляется как прежде', (t) => {
  withTree({ 'outside/x.ts': '', 'src/operations/A.ts': '', 'src/operations/B.mjs': '', 'src/kernel/k.mjs': '', 'test/a.test.ts': '' }, (root) => {
    assert.deepEqual(listSourceFiles(root, { area: 'src/operations', recursive: false }), ['A.ts', 'B.mjs']);
    assert.deepEqual(listSourceFiles(root, { area: 'src' }), ['kernel/k.mjs', 'operations/A.ts', 'operations/B.mjs']);
    assert.deepEqual(listSourceFiles(root), ['outside/x.ts', 'src/kernel/k.mjs', 'src/operations/A.ts', 'src/operations/B.mjs', 'test/a.test.ts']);
    assert.throws(() => listSourceFiles(root, { area: 'acceptance' }), /The source area acceptance\/ does not exist/);
    assert.throws(() => listSourceFiles(root, { area: 'SRC' }), /The source area SRC\/: the folder SRC differs only in case from src/);
    assert.match(resolveSourcePath(new URL(`file:///${root.replaceAll('\\', '/')}/`), 'src/operations/A'), /operations[\\/]A\.ts$/);
    // Ссылка на первую папку области (`test/`, `src/`) — отказ с её именем, как у маски контура.
    if (!linkDirectory(root, 'acceptance', join(root, 'outside'), t)) return;
    assert.throws(() => listSourceFiles(root, { area: 'acceptance' }), /acceptance is not a regular folder/);
    assert.throws(() => contourFiles(root, 'acceptance/*.test.{mjs,ts}'), /acceptance is not a regular folder/);
  });
});

test('перечисление: каталог-ссылка внутри дерева (junction или символическая ссылка) не обходится и не пропускается молча — отказ с её именем; без ссылок дерево перечисляется', (t) => {
  withTree({ 'outside/x.ts': '', 'src/a.mjs': '', 'src/real/b.ts': '' }, (root) => {
    assert.deepEqual(listSourceFiles(join(root, 'src')), ['a.mjs', 'real/b.ts']);
    if (!linkDirectory(root, 'src/link', join(root, 'outside'), t)) return;
    assert.throws(() => listSourceFiles(join(root, 'src')), /link: a link or a junction in the source tree is not allowed/);
    assert.deepEqual(listSourceFiles(join(root, 'src'), { recursive: false }), ['a.mjs'], 'без обхода вглубь ссылка на каталог не мешает, но и не входит в перечень');
  });
});

test('контур тестов: промежуточная папка маски проверяется по точному имени — `TEST/docs` и ссылка на папку отвергаются', (t) => {
  withTree({ 'test/docs/a.test.ts': '', 'real/b.test.ts': '' }, (root) => {
    assert.deepEqual(contourFiles(root, 'test/docs/*.test.{mjs,ts}'), ['test/docs/a.test.ts']);
    assert.throws(() => contourFiles(root, 'TEST/docs/*.test.{mjs,ts}'), /the folder TEST differs only in case from test/);
    assert.throws(() => contourFiles(root, 'test/DOCS/*.test.{mjs,ts}'), /the folder DOCS differs only in case from docs/);
    if (!linkDirectory(root, 'test/linked', join(root, 'real'), t)) return;
    assert.throws(() => contourFiles(root, 'test/linked/*.test.{mjs,ts}'), /linked is not a regular folder/);
  });
});
