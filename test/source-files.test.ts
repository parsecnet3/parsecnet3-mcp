// Обнаружение исходников (scripts/lib/source-files.ts): исходник — только `.ts`; файл JavaScript (`.js`, `.mjs`, `.cjs`) в перечисляемом дереве — отказ с его именем, а не молчаливый пропуск;
// имена, различающиеся только регистром, — ошибка. Все деревья синтетические и лежат во временном каталоге теста.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { globSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { linkInside, withTempTree as withTree } from './helpers/temp-tree.ts';
import { assertNoCollisions, collisions, CONTOUR_MASKS, contourFiles, FOREIGN_SOURCE, listSourceFiles, logicalName, resolveSourceModule, resolveSourcePath, sourceExtension, STRICT_TEST_FILE } from '../scripts/lib/source-files.ts';

const repository = new URL('../', import.meta.url);

test('исходник — ровно `.ts`: другие расширения, JavaScript и файлы деклараций исходниками не считаются', () => {
  assert.equal(sourceExtension('src/a.ts'), '.ts');
  assert.equal(sourceExtension('test/a.test.ts'), '.ts');
  for (const other of ['a.mjs', 'a.js', 'a.cjs', 'a.mts', 'a.cts', 'a.tsx', 'a.json', 'a.d.ts', 'contracts/kernel.d.mts', 'a.mjs.bak', 'a.ts.txt', 'mjs', 'ts']) assert.equal(sourceExtension(other), null, other);
  assert.equal(logicalName('src/kernel/xml.ts'), 'src/kernel/xml');
  assert.equal(logicalName('test/a.test.ts'), 'test/a.test');
  assert.equal(logicalName('src/kernel/xml.mjs'), 'src/kernel/xml.mjs', 'файл JavaScript не исходник и остаётся как есть');
  assert.equal(logicalName('README.md'), 'README.md', 'не исходник остаётся как есть');
});

test('чужой скрипт: JavaScript и формы TypeScript вне настроек компилятора узнаются по имени, декларации — нет', () => {
  for (const foreign of ['a.js', 'a.mjs', 'a.cjs', 'a.jsx', 'a.tsx', 'a.mts', 'a.cts', 'A.MJS', 'x.test.mjs', 'a.d.mjs', 'a.d.js', 'dir/a.js']) assert.match(foreign, FOREIGN_SOURCE, foreign);
  for (const fine of ['a.ts', 'a.test.ts', 'a.d.ts', 'a.d.mts', 'a.d.cts', 'contracts/kernel.d.mts', 'a.json', 'a.md', 'a.mjs.bak', 'a.js.txt', 'mjs', 'js']) assert.doesNotMatch(fine, FOREIGN_SOURCE, fine);
});

test('коллизии: имена, различающиеся только регистром, в одном каталоге — группа; одинаковые имена в разных каталогах и не-исходники — нет', () => {
  assert.deepEqual(collisions(['a/x.ts', 'a/X.ts', 'a/y.ts', 'b/x.ts', 'a/z.json', 'a/z.json.ts']), [['a/X.ts', 'a/x.ts']]);
  assert.deepEqual(collisions(['a/x.ts', 'b/x.ts', 'a/x.d.ts', 'a/x.json', 'a/x.mjs']), []);
  assert.deepEqual(collisions(['t/a.test.ts', 't/A.test.ts']), [['t/A.test.ts', 't/a.test.ts']]);
  assert.throws(() => assertNoCollisions(['a/x.ts', 'a/X.ts'], 'src'), /src: names that differ only in case: a\/X\.ts \+ a\/x\.ts/);
  assert.doesNotThrow(() => assertNoCollisions(['a/x.ts', 'a/y.ts']));
});

test('перечисление: файлы `.ts` в каталоге и подкаталогах, по порядку; декларации и посторонние расширения не попадают', () => {
  withTree({ 'a.ts': '', 'b.ts': '', 'deep/c.ts': '', 'deep/er/d.ts': '', 'g.d.ts': '', 'g2.d.mts': '', 'h.json': '', 'i.txt': '' }, (root) => {
    assert.deepEqual(listSourceFiles(root), ['a.ts', 'b.ts', 'deep/c.ts', 'deep/er/d.ts']);
    assert.deepEqual(listSourceFiles(root, { recursive: false }), ['a.ts', 'b.ts']);
    assert.deepEqual(listSourceFiles(new URL(`file:///${root.replaceAll('\\', '/')}/`)), ['a.ts', 'b.ts', 'deep/c.ts', 'deep/er/d.ts'], 'каталог можно задать адресом file:');
  });
});

test('перечисление: файл JavaScript или другая форма скрипта — отказ с именем файла, а не тихий пропуск, в корне, в подкаталоге и без обхода вглубь', () => {
  for (const foreign of ['x.js', 'x.mjs', 'x.cjs', 'x.jsx', 'x.tsx', 'x.mts', 'x.cts', 'X.MJS', 'x.test.mjs']) {
    withTree({ 'a.ts': '', [foreign]: '' }, (root) => assert.throws(() => listSourceFiles(root), new RegExp(`${foreign.replace('.', '\\.')}: the project has no JavaScript sources`), foreign));
    withTree({ 'a.ts': '', [`deep/er/${foreign}`]: '' }, (root) => {
      assert.throws(() => listSourceFiles(root), new RegExp(`deep/er/${foreign.replace('.', '\\.')}: the project has no JavaScript sources`), foreign);
      assert.deepEqual(listSourceFiles(root, { recursive: false }), ['a.ts'], 'без обхода вглубь вложенный файл не просматривается');
    });
    withTree({ 'src/a.ts': '', [`src/${foreign}`]: '' }, (root) => assert.throws(() => listSourceFiles(root, { area: 'src' }), /the project has no JavaScript sources/, `область: ${foreign}`));
  }
  // Файлы деклараций и данных не мешают.
  withTree({ 'a.ts': '', 'a.d.ts': '', 'a.d.mts': '', 'a.d.cts': '', 'a.json': '', 'a.js.txt': '' }, (root) => assert.deepEqual(listSourceFiles(root), ['a.ts']));
});

test('поиск модуля по имени без расширения: только `<имя>.ts`; нет файла — ошибка, путь всегда существует; файл JavaScript модулем не считается', () => {
  withTree({ 'src/only-ts.ts': '', 'src/x.js': '', 'src/y.mjs': '' }, (root) => {
    assert.equal(resolveSourceModule(root, 'src/only-ts'), 'src/only-ts.ts');
    assert.throws(() => resolveSourceModule(root, 'src/absent'), /No module src\/absent\.ts\./);
    assert.throws(() => resolveSourceModule(root, 'src/x'), /No module src\/x\.ts\./, '`.js` не подменяет `.ts`');
    assert.throws(() => resolveSourceModule(root, 'src/y'), /No module src\/y\.ts\./, '`.mjs` не подменяет `.ts`');
  });
});

test('контур тестов: маска `<каталог>/*.test.ts` даёт файлы `.ts` одним списком, без подкаталогов и без других имён', () => {
  withTree({ 'test/a.test.ts': '', 'test/b.test.ts': '', 'test/c.ts': '', 'test/d.ts': '', 'test/e.test.json': '', 'test/sub/f.test.ts': '', 'test/g.test.d.ts': '' }, (root) => {
    assert.deepEqual(contourFiles(root, 'test/*.test.ts'), ['test/a.test.ts', 'test/b.test.ts']);
  });
  withTree({ 'test/docs/a.test.ts': '', 'test/docs/b.test.ts': '', 'test/top.test.ts': '' }, (root) => {
    assert.deepEqual(contourFiles(root, 'test/docs/*.test.ts'), ['test/docs/a.test.ts', 'test/docs/b.test.ts']);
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

test('контур тестов: маска другого вида, нет каталога, пустой список, тест в старом расширении и пропавший файл — отказ, а не тихий пустой запуск', () => {
  withTree({ 'test/a.test.ts': '' }, (root) => {
    for (const mask of ['test/*.test.mjs', 'test/*.test.{mjs,ts}', 'test/*.test.{ts,mjs}', 'test/**/*.test.ts', '/test/*.test.ts', '*.test.ts', '', 'test/*.ts']) {
      assert.throws(() => contourFiles(root, mask), /is not of the form <directory>\/\*\.test\.ts/, mask);
    }
    assert.throws(() => contourFiles(root, 'acceptance/*.test.ts'), /The test directory acceptance\/ does not exist/);
    // Файл, исчезнувший между перечислением и запуском: проверка существования внедряется, чтобы случай был воспроизводим.
    assert.throws(() => contourFiles(root, 'test/*.test.ts', (path) => !path.endsWith('a.test.ts')), /The listed test file test\/a\.test\.ts is missing/);
  });
  withTree({ 'test/helper.ts': '', 'test/notes.test.json': '' }, (root) => assert.throws(() => contourFiles(root, 'test/*.test.ts'), /The mask test\/\*\.test\.ts matches no test file/));
  // Тест в расширении, которого больше нет в проекте, не выпадает из контура молча: отказ называет файл.
  for (const stray of ['a.test.mjs', 'a.test.js', 'a.test.cjs', 'a.test.mts', 'a.test.tsx']) {
    withTree({ 'test/b.test.ts': '', [`test/${stray}`]: '' }, (root) => assert.throws(() => contourFiles(root, 'test/*.test.ts'), (error: unknown) => error instanceof Error && error.message.includes('ambiguous test file names') && error.message.includes(stray), stray));
  }
});

test('поиск модуля: имя берётся по точному имени обычного файла из листинга каталога; запрошенный регистр не принимается за настоящий, каталог с таким именем — не модуль', () => {
  withTree({ 'src/server.ts': '', 'src/Beta.ts': '' }, (root) => {
    assert.equal(resolveSourceModule(root, 'src/server'), 'src/server.ts');
    assert.equal(resolveSourceModule(root, 'src/Beta'), 'src/Beta.ts');
    // На Windows `existsSync` нашёл бы `src/Server.ts` и вернул запрошенный регистр; листинг знает только настоящее имя.
    assert.throws(() => resolveSourceModule(root, 'src/Server'), /No module src\/Server\.ts: the name differs only in case from src\/server\.ts/);
    assert.throws(() => resolveSourceModule(root, 'src/beta'), /differs only in case from src\/Beta\.ts/);
  });
  withTree({ 'src/dir.ts/inner.txt': '' }, (root) => {
    assert.throws(() => resolveSourceModule(root, 'src/dir'), /The module src\/dir: dir\.ts is not a regular file/);
    assert.deepEqual(listSourceFiles(root), [], 'перечислитель каталог с именем исходника не считает модулем');
  });
  withTree({ 'src/x.txt': '' }, (root) => {
    assert.throws(() => resolveSourceModule(root, 'nowhere/x'), /No module nowhere\/x\.ts\./, 'нет каталога — «нет модуля», а не сбой чтения');
    assert.throws(() => resolveSourcePath(new URL(`file:///${root.replaceAll('\\', '/')}/src/`), 'Absent'), /No module Absent/);
  });
});

test('имена, различающиеся только регистром (`a.ts` и `A.ts`), — коллизия и в поиске модуля, и в перечислении (если файловая система различает регистр)', (t) => {
  withTree({ 'src/a.ts': '', 'src/A.ts': '' }, (root) => {
    if (readdirSync(join(root, 'src')).length !== 2) { t.diagnostic('файловая система не различает регистр: на диске два файла не создать, проверка чистой функцией выше'); return; }
    assert.throws(() => resolveSourceModule(root, 'src/a'), /The module src\/a collides by case with src\/A\.ts/);
    assert.throws(() => resolveSourceModule(root, 'src/A'), /The module src\/A collides by case with src\/a\.ts/);
    assert.throws(() => listSourceFiles(root), /names that differ only in case: src\/A\.ts \+ src\/a\.ts/);
  });
});

test('ссылка с именем исходника не принимается молча: перечисление и поиск отказывают (если файловая система разрешает создать ссылку)', (t) => {
  withTree({ 'src/real.ts': '' }, (root) => {
    if (!linkInside(root, 'src/alias.ts', join(root, 'src', 'real.ts'), 'file', t)) return;
    assert.throws(() => listSourceFiles(root), /src\/alias\.ts: a link or a junction in the source tree is not allowed/);
    assert.throws(() => resolveSourceModule(root, 'src/alias'), /alias\.ts is not a regular file/);
  });
});

test('имена тестов: допустимы только `^[a-z0-9][a-z0-9.-]*\\.test\\.ts$` обычным файлом; ведущая точка, регистр, посторонние символы и каталог — отказ с перечнем имён', () => {
  for (const good of ['a.test.ts', 'b-c.test.ts', 'd.1.test.ts', '0x.test.ts', 'a..b.test.ts']) assert.match(good, STRICT_TEST_FILE, good);
  for (const bad of ['.probe.test.ts', 'probe.TEST.ts', 'Probe.test.ts', 'probe.test.TS', 'pro be.test.ts', 'prøbe.test.ts', 'a_b.test.ts', '-a.test.ts', '.test.ts', 'a.test.mjs']) {
    assert.doesNotMatch(bad, STRICT_TEST_FILE, bad);
    withTree({ 'test/a.test.ts': '', [`test/${bad}`]: '' }, (root) => assert.throws(() => contourFiles(root, 'test/*.test.ts'), (error: unknown) => error instanceof Error && error.message.includes('ambiguous test file names') && error.message.includes(bad), bad));
  }
  // Файлы, которые тестами не выглядят, не мешают: помощники, JSON, тест в подкаталоге.
  withTree({ 'test/a.test.ts': '', 'test/Helper.ts': '', 'test/.hidden.ts': '', 'test/notes.test.json': '', 'test/sub/Y.TEST.ts': '' }, (root) => {
    assert.deepEqual(contourFiles(root, 'test/*.test.ts'), ['test/a.test.ts']);
  });
  withTree({ 'test/real.test.ts': '', 'test/dir.test.ts/inner.txt': '' }, (root) => assert.throws(() => contourFiles(root, 'test/*.test.ts'), /ambiguous test file names.*dir\.test\.ts/));
});

test('список release-check и набор, который запускает `node --test` по маске, совпадают на дереве с граничными именами; сомнительное имя до запуска не доходит', () => {
  const mask = 'test/*.test.ts';
  const body = (name: string): string => `import test from 'node:test';\ntest('${name}', () => {});\n`;
  const strict = ['a.test.ts', 'b-c.test.ts', 'd.1.test.ts', '0x.test.ts', 'a..b.test.ts', 'zz.test.ts'];
  const tree: Record<string, string> = { 'test/helper.ts': '', 'test/data.test.json': '', 'test/sub/in.test.ts': body('in-subdir') };
  for (const name of strict) tree[`test/${name}`] = body(name);
  withTree(tree, (root) => {
    const listed = contourFiles(root, mask);
    assert.deepEqual(listed, strict.map((name) => `test/${name}`).sort());
    assert.deepEqual(globSync(mask, { cwd: root }).map((path) => path.replaceAll('\\', '/')).sort(), listed, 'glob платформы и список проекта совпадают');
    // Запуск настоящим исполнителем Node 26.14.0: названия выполненных тестов — те же файлы.
    // Вложенный запуск исполнителя не должен считать себя дочерним процессом текущего прогона.
    const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => key !== 'NODE_TEST_CONTEXT'));
    const titles = (stdout: string): string[] => [...stdout.matchAll(/^✔ (\S+\.test\.ts) \(/gm)].map((match) => match[1] ?? '').sort();
    const byList = spawnSync(process.execPath, ['--test', '--test-reporter=spec', ...listed], { cwd: root, encoding: 'utf8', env });
    assert.equal(byList.status, 0, byList.stdout + byList.stderr);
    assert.deepEqual(titles(byList.stdout), strict.slice().sort(), 'исполнитель выполнил ровно перечисленные файлы');
    const byMask = spawnSync(process.execPath, ['--test', '--test-reporter=spec', mask], { cwd: root, encoding: 'utf8', env });
    assert.equal(byMask.status, 0, byMask.stdout + byMask.stderr);
    assert.deepEqual(titles(byMask.stdout), titles(byList.stdout), 'маска даёт тот же набор, что и перечень');
  });
  // Граничные имена: платформа и список расходились бы, поэтому дерево с ними отвергается до запуска.
  for (const edge of ['probe.TEST.ts', '.probe.test.ts', 'Probe.test.ts', 'probe.test.mjs']) {
    withTree({ ...tree, [`test/${edge}`]: body(edge) }, (root) => assert.throws(() => contourFiles(root, mask), (error: unknown) => error instanceof Error && error.message.includes('ambiguous test file names') && error.message.includes(edge), edge));
  }
});

/** Ссылка на каталог внутри временного дерева: `junction` на Windows (права администратора не нужны), обычная символическая ссылка в других системах; false, если файловая система ссылку не дала. */
const linkDirectory = (root: string, path: string, target: string, t: { diagnostic(message: string): void }): boolean => linkInside(root, path, target, 'dir', t);

test('поиск модуля: каждая папка пути проверяется по точному имени из листинга — регистр промежуточной папки отвергается, а не принимается файловой системой', () => {
  withTree({ 'src/actual/x.ts': '', 'src/actual/deep/y.ts': '', 'src/plain': '' }, (root) => {
    assert.equal(resolveSourceModule(root, 'src/actual/x'), 'src/actual/x.ts');
    assert.equal(resolveSourceModule(root, 'src/actual/deep/y'), 'src/actual/deep/y.ts');
    // На Windows `existsSync('ACTUAL/x.ts')` истинно, и прежний поиск вернул бы `ACTUAL/x.ts`; листинг знает только настоящее имя папки.
    for (const wrong of ['src/ACTUAL/x', 'SRC/actual/x', 'src/Actual/deep/y', 'src/actual/DEEP/y']) {
      assert.throws(() => resolveSourceModule(root, wrong), /the folder \w+ differs only in case from \w+/, wrong);
    }
    assert.throws(() => resolveSourceModule(root, 'src/missing/x'), /No module src\/missing\/x\.ts\./);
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
  withTree({ 'outside/x.ts': '', 'src/operations/A.ts': '', 'src/operations/B.ts': '', 'src/kernel/k.ts': '', 'test/a.test.ts': '' }, (root) => {
    assert.deepEqual(listSourceFiles(root, { area: 'src/operations', recursive: false }), ['A.ts', 'B.ts']);
    assert.deepEqual(listSourceFiles(root, { area: 'src' }), ['kernel/k.ts', 'operations/A.ts', 'operations/B.ts']);
    assert.deepEqual(listSourceFiles(root), ['outside/x.ts', 'src/kernel/k.ts', 'src/operations/A.ts', 'src/operations/B.ts', 'test/a.test.ts']);
    assert.throws(() => listSourceFiles(root, { area: 'acceptance' }), /The source area acceptance\/ does not exist/);
    assert.throws(() => listSourceFiles(root, { area: 'SRC' }), /The source area SRC\/: the folder SRC differs only in case from src/);
    assert.match(resolveSourcePath(new URL(`file:///${root.replaceAll('\\', '/')}/`), 'src/operations/A'), /operations[\\/]A\.ts$/);
    // Ссылка на первую папку области (`test/`, `src/`) — отказ с её именем, как у маски контура.
    if (!linkDirectory(root, 'acceptance', join(root, 'outside'), t)) return;
    assert.throws(() => listSourceFiles(root, { area: 'acceptance' }), /acceptance is not a regular folder/);
    assert.throws(() => contourFiles(root, 'acceptance/*.test.ts'), /acceptance is not a regular folder/);
  });
});

test('перечисление: каталог-ссылка внутри дерева (junction или символическая ссылка) не обходится и не пропускается молча — отказ с её именем; без ссылок дерево перечисляется', (t) => {
  withTree({ 'outside/x.ts': '', 'src/a.ts': '', 'src/real/b.ts': '' }, (root) => {
    assert.deepEqual(listSourceFiles(join(root, 'src')), ['a.ts', 'real/b.ts']);
    if (!linkDirectory(root, 'src/link', join(root, 'outside'), t)) return;
    assert.throws(() => listSourceFiles(join(root, 'src')), /link: a link or a junction in the source tree is not allowed/);
    assert.deepEqual(listSourceFiles(join(root, 'src'), { recursive: false }), ['a.ts'], 'без обхода вглубь ссылка на каталог не мешает, но и не входит в перечень');
  });
});

test('контур тестов: промежуточная папка маски проверяется по точному имени — `TEST/docs` и ссылка на папку отвергаются', (t) => {
  withTree({ 'test/docs/a.test.ts': '', 'real/b.test.ts': '' }, (root) => {
    assert.deepEqual(contourFiles(root, 'test/docs/*.test.ts'), ['test/docs/a.test.ts']);
    assert.throws(() => contourFiles(root, 'TEST/docs/*.test.ts'), /the folder TEST differs only in case from test/);
    assert.throws(() => contourFiles(root, 'test/DOCS/*.test.ts'), /the folder DOCS differs only in case from docs/);
    if (!linkDirectory(root, 'test/linked', join(root, 'real'), t)) return;
    assert.throws(() => contourFiles(root, 'test/linked/*.test.ts'), /linked is not a regular folder/);
  });
});
