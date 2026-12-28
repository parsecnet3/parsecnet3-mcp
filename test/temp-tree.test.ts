// Оснастка временных деревьев (test/helpers/temp-tree.ts): запись, создание папки, ссылка, удаление и копирование файлов проверяют реальный путь назначения и не выходят за временный каталог,
// даже если папка внутри него — ссылка или junction на каталог вне его. Защита проверена на цели, содержимое которой сравнивается по хешу до и после. Вторая часть — статическая: другие
// тесты `.ts` не пишут и не копируют файлы напрямую, только через оснастку; настоящее дерево проекта не копируется ни одним из них. Все деревья синтетические, во временном каталоге.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, rmSync, symlinkSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { staticReferences, stripComments } from './helpers/module-syntax.ts';
import { copyRegularFiles, insideTemp, linkInside, makeTempDir, mkdirInside, mkdirInsideStrict, removeInside, removeInsideStrict, removeTempDir, trackedFilesOf, withTempTree, writeInside } from './helpers/temp-tree.ts';

/** Хеш содержимого каталога: имена и тексты всех файлов, в порядке имён. */
function digest(directory: string): string {
  const hash = createHash('sha256');
  const walk = (current: string, prefix: string): void => {
    for (const entry of readdirSync(current, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
      hash.update(`${prefix}${entry.name}${entry.isDirectory() ? '/' : ''}\0`);
      if (entry.isDirectory()) walk(join(current, entry.name), `${prefix}${entry.name}/`);
      else hash.update(readFileSync(join(current, entry.name)));
    }
  };
  walk(directory, '');
  return hash.digest('hex');
}

test('запись внутри временного каталога: файлы и папки создаются, путь вне каталога, абсолютный и с «..» отвергаются', () => {
  withTempTree({ 'a/b.txt': 'one' }, (root) => {
    assert.equal(readFileSync(writeInside(root, 'a/c/d.txt', 'two'), 'utf8'), 'two');
    assert.equal(readFileSync(writeInside(root, 'a/b.txt', 'three'), 'utf8'), 'three');
    mkdirInside(root, 'x/y');
    removeInside(root, 'a/c');
    assert.deepEqual(readdirSync(join(root, 'a')), ['b.txt']);
    for (const bad of ['../outside.txt', 'a/../../outside.txt', '/abs.txt', 'C:/abs.txt', 'a\\b.txt', './a.txt']) assert.throws(() => writeInside(root, bad, 'x'), /not a plain relative path/, bad);
    assert.throws(() => removeInside(root, ''), /removeTempDir/);
    assert.throws(() => insideTemp(root, '../x'), /not a plain relative path/);
  });
});

test('строгое создание папки: новая создаётся (с родителями), существующая папка и файл с тем же именем — EEXIST, а не повторное использование; путь вне каталога отвергается', () => {
  withTempTree({ 'a/b.txt': 'one' }, (root) => {
    assert.equal(mkdirInsideStrict(root, 'fresh'), join(root, 'fresh'));
    assert.deepEqual(readdirSync(join(root, 'fresh')), []);
    mkdirInsideStrict(root, 'deep/er/folder');
    assert.deepEqual(readdirSync(join(root, 'deep', 'er')), ['folder']);
    writeInside(root, 'fresh/kept.txt', 'kept');
    assert.throws(() => mkdirInsideStrict(root, 'fresh'), { code: 'EEXIST' }, 'папка уже есть: не создаётся второй раз');
    assert.equal(readFileSync(join(root, 'fresh', 'kept.txt'), 'utf8'), 'kept', 'содержимое существующей папки цело');
    assert.throws(() => mkdirInsideStrict(root, 'a'), { code: 'EEXIST' });
    assert.throws(() => mkdirInsideStrict(root, 'a/b.txt'), { code: 'EEXIST' }, 'файл с тем же именем');
    mkdirInside(root, 'fresh');   // обычная форма существующую папку принимает
    for (const bad of ['../x', '/abs', 'a\\b', '']) assert.throws(() => mkdirInsideStrict(root, bad), bad === '' ? { code: 'EEXIST' } : /not a plain relative path/, JSON.stringify(bad));
  });
});

test('строгое удаление: существующий файл удаляется, отсутствующий и папка — ошибка (в отличие от `removeInside`), путь вне каталога и пустой отвергаются, соседние файлы целы', () => {
  withTempTree({ 'a/b.txt': 'one', 'a/keep.txt': 'keep', 'top.txt': 'top' }, (root) => {
    removeInsideStrict(root, 'a/b.txt');
    assert.deepEqual(readdirSync(join(root, 'a')), ['keep.txt']);
    assert.throws(() => removeInsideStrict(root, 'a/b.txt'), { code: 'ENOENT' }, 'файл уже удалён: второе удаление — ошибка');
    assert.throws(() => removeInsideStrict(root, 'missing/x.txt'), { code: 'ENOENT' });
    removeInside(root, 'a/b.txt');   // обычная форма отсутствие файла пропускает
    assert.throws(() => removeInsideStrict(root, 'a'), { code: 'ERR_FS_EISDIR' }, 'папка не удаляется');
    assert.equal(readFileSync(join(root, 'a', 'keep.txt'), 'utf8'), 'keep');
    assert.throws(() => removeInsideStrict(root, ''), /removeTempDir/);
    assert.throws(() => removeInsideStrict(root, '../x'), /not a plain relative path/);
    assert.throws(() => removeInsideStrict(root, '/abs.txt'), /not a plain relative path/);
    assert.equal(readFileSync(join(root, 'top.txt'), 'utf8'), 'top');
  });
});

test('строгое удаление не идёт по ссылке: файл за junction остаётся, отказ с понятным сообщением', (t) => {
  withTempTree({ 'kernel/index.mjs': 'keep' }, (target) => {
    withTempTree({ 'plain.txt': 'plain' }, (root) => {
      if (!linkInside(root, 'src', target, 'dir', t)) return;
      assert.throws(() => removeInsideStrict(root, 'src/kernel/index.mjs'), /leads outside the temporary directory/);
      assert.equal(readFileSync(join(target, 'kernel', 'index.mjs'), 'utf8'), 'keep');
    });
  });
});

test('junction (ссылка) `src` на каталог-цель: запись, папка, удаление и копирование отказывают с понятным сообщением, цель не меняется (хеш до и после тот же), следов нет', (t) => {
  withTempTree({ 'operations/bind.mjs': 'export const bind = 1;\n', 'kernel/index.mjs': 'export const index = 1;\n' }, (target) => {
    withTempTree({ 'keep.txt': 'keep' }, (root) => {
      withTempTree({ 'src/operations/bind.mjs': 'export const copy = 1;\n' }, (source) => {
        if (!linkInside(root, 'src', target, 'dir', t)) return;
        const before = digest(target);
        const refusal = /leads outside the temporary directory/;
        // Так писал прежний тест: перезапись файла дерева, достигаемого через ссылку на `src`, и новый файл рядом.
        assert.throws(() => writeInside(root, 'src/operations/bind.mjs', 'export const bind = 2;\n'), refusal);
        assert.throws(() => writeInside(root, 'src/kernel/index.mjs', 'changed\n'), refusal);
        assert.throws(() => writeInside(root, 'src/new/file.mjs', 'new\n'), refusal);
        assert.throws(() => writeInside(root, 'src', 'a file in the place of the link'), refusal);
        assert.throws(() => mkdirInside(root, 'src/made/here'), refusal);
        assert.throws(() => removeInside(root, 'src/kernel/index.mjs'), refusal);
        assert.throws(() => copyRegularFiles(root, source, ['src/operations/bind.mjs']), refusal, 'копирование в дерево со ссылкой `src` отказывает до записи');
        assert.equal(digest(target), before, 'цель ссылки не изменена ни байтом');
        assert.deepEqual(readdirSync(target).sort(), ['kernel', 'operations'], 'в цели ничего не появилось');
        assert.deepEqual(readFileSync(join(target, 'operations', 'bind.mjs'), 'utf8'), 'export const bind = 1;\n');
      });
    });
  });
});

test('ссылка-файл внутри каталога на файл вне его: запись «через ссылку» отказывает; копирование ссылки-источника и файла вне корня источника отказывает', (t) => {
  withTempTree({ 'outside.txt': 'outside' }, (target) => {
    withTempTree({ 'plain.txt': 'plain' }, (root) => {
      if (!linkInside(root, 'alias.txt', join(target, 'outside.txt'), 'file', t)) return;
      assert.throws(() => writeInside(root, 'alias.txt', 'changed'), /leads outside the temporary directory/);
      assert.equal(readFileSync(join(target, 'outside.txt'), 'utf8'), 'outside');
      // Ссылка-источник не копируется ни как запись, ни как содержимое.
      withTempTree({}, (destination) => {
        assert.throws(() => copyRegularFiles(destination, root, ['alias.txt']), /alias\.txt is a link or a junction/);
        assert.deepEqual(readdirSync(destination), [], 'ничего не записано');
        copyRegularFiles(destination, root, ['plain.txt']);
        assert.equal(readFileSync(join(destination, 'plain.txt'), 'utf8'), 'plain');
      });
    });
  });
});

test('каталог-источник — ссылка внутри источника: файл за ссылкой не копируется', (t) => {
  withTempTree({ 'secret/data.txt': 'secret' }, (outside) => {
    withTempTree({ 'ok.txt': 'ok' }, (source) => {
      if (!linkInside(source, 'src', outside, 'dir', t)) return;
      withTempTree({}, (destination) => {
        assert.throws(() => copyRegularFiles(destination, source, ['src/secret/data.txt']), /src is a link or a junction/);
        assert.deepEqual(readdirSync(destination), []);
      });
    });
  });
});

test('ссылка внутри самого источника на ИГНОРИРУЕМУЮ папку (`docs/en` → `.local`): под отслеживаемым именем содержимое чужой папки не копируется — проверяется каждый сегмент пути', (t) => {
  withTempTree({ '.local/development.md': 'PRIVATE', 'docs/ru/development.md': 'public', 'package.json': '{}' }, (source) => {
    withTempTree({}, (destination) => {
      copyRegularFiles(destination, source, ['docs/ru/development.md', 'package.json']);
      assert.deepEqual(readdirSync(destination).sort(), ['docs', 'package.json']);
      if (!linkInside(source, 'docs/en', join(source, '.local'), 'dir', t)) return;
      // Ссылка указывает внутрь того же дерева: реальный путь остаётся в корне источника, и прежняя проверка последнего сегмента её пропускала.
      assert.throws(() => copyRegularFiles(destination, source, ['docs/en/development.md']), /docs\/en is a link or a junction/);
      assert.equal(readFileSync(join(source, 'docs', 'en', 'development.md'), 'utf8'), 'PRIVATE', 'контроль: через ссылку файл читается, значит под этим именем он мог бы быть скопирован');
      assert.deepEqual(readdirSync(join(destination, 'docs')), ['ru'], 'чужое содержимое под отслеживаемым именем не записано');
      // Первый сегмент — ссылка: тоже отказ.
      if (linkInside(source, 'linked', join(source, 'docs'), 'dir', t)) assert.throws(() => copyRegularFiles(destination, source, ['linked/ru/development.md']), /linked is a link or a junction/);
    });
  });
});

test('индекс Git: копируются только обычные файлы (100644, 100755); символическая ссылка (120000), подмодуль (160000) и непонятная запись — отказ с именем', () => {
  const entry = (mode: string, path: string): string => `${mode} ${'a'.repeat(40)} 0\t${path}\0`;
  assert.deepEqual(trackedFilesOf(entry('100644', 'a.txt') + entry('100755', 'scripts/run.sh') + entry('100644', 'a.txt')), ['a.txt', 'scripts/run.sh']);
  assert.throws(() => trackedFilesOf(entry('100644', 'a.txt') + entry('120000', 'docs/en')), /docs\/en: mode 120000 in the index/);
  assert.throws(() => trackedFilesOf(entry('160000', 'vendor/sub')), /vendor\/sub: mode 160000/);
  assert.throws(() => trackedFilesOf('not an entry\0'), /not understood/);
  assert.deepEqual(trackedFilesOf(''), []);
});

test('владение: удалить можно только каталог, созданный `makeTempDir` этим процессом; чужие пути (в том числе вложенные в свой каталог, соседние и уже удалённые) отвергаются до обращения к диску', () => {
  withTempTree({ 'stranger/sentinel.txt': 'keep', 'stranger/deep/x.txt': 'keep' }, (root) => {
    const base = dirname(root);
    for (const foreign of [join(root, 'stranger'), join(root, 'stranger', 'deep'), join(base, 'never-made'), base, join(base, '..', basename(base), basename(root), 'stranger')]) {
      assert.throws(() => removeTempDir(foreign), /not a temporary directory made by makeTempDir in this process; nothing is touched/, foreign);
    }
    assert.equal(readFileSync(join(root, 'stranger', 'sentinel.txt'), 'utf8'), 'keep');
    assert.equal(readFileSync(join(root, 'stranger', 'deep', 'x.txt'), 'utf8'), 'keep');
    assert.ok(readdirSync(base).includes(basename(root)), 'собственный каталог на месте; файл-метка основы не тронут');
    // Запись и ссылки принимают только свой каталог тоже.
    assert.throws(() => writeInside(join(root, 'stranger'), 'x.txt', 'x'), /not a temporary directory made by makeTempDir/);
    assert.throws(() => insideTemp(join(base, 'never-made'), 'x.txt'), /nothing is touched/);
    assert.throws(() => makeTempDir('../escape-'), /not a plain prefix/);
    assert.throws(() => makeTempDir(''), /not a plain prefix/);
  });
  const once = makeTempDir('pn3-guard-');
  removeTempDir(once);
  assert.equal(existsSync(once), false);
  assert.throws(() => removeTempDir(once), /not a temporary directory made by makeTempDir in this process/, 'повторное удаление — отказ');
});

test('своё имя, подменённое ссылкой на другой каталог: удаление отказывает, цель ссылки цела', (t) => {
  const victim = makeTempDir('pn3-victim-');
  const doomed = makeTempDir('pn3-doomed-');
  try {
    writeInside(victim, 'sentinel.txt', 'keep');
    // Папку `doomed` убирает сам тест (она его собственная) и ставит на её место ссылку на соседний свой каталог.
    rmSync(doomed, { recursive: true, force: true });
    try { symlinkSync(victim, doomed, process.platform === 'win32' ? 'junction' : 'dir'); } catch (error) {
      t.diagnostic(`ссылку создать нельзя (${(error as NodeJS.ErrnoException).code ?? 'ошибка'}): проверка пропущена на этой файловой системе`);
      return;
    }
    assert.throws(() => removeTempDir(doomed), /is not the folder that makeTempDir made; nothing is touched/);
    assert.throws(() => writeInside(doomed, 'x.txt', 'x'), /is not the folder that makeTempDir made/);
    assert.equal(readFileSync(join(victim, 'sentinel.txt'), 'utf8'), 'keep');
    assert.deepEqual(readdirSync(victim), ['sentinel.txt']);
  } finally { removeTempDir(victim); }
});

test('удаление каталога со ссылкой внутри не идёт по ссылке: цель ссылки цела', (t) => {
  const outside = makeTempDir('pn3-target-');
  const root = makeTempDir('pn3-holder-');
  try {
    writeInside(outside, 'sentinel.txt', 'keep');
    if (!linkInside(root, 'j', outside, 'dir', t)) { removeTempDir(root); return; }
    writeInside(root, 'own.txt', 'x');
    removeTempDir(root);
    assert.equal(existsSync(root), false);
    assert.equal(readFileSync(join(outside, 'sentinel.txt'), 'utf8'), 'keep', 'файл за ссылкой не удалён');
  } finally { removeTempDir(outside); }
});

/** Текст без комментариев; со `strings` — ещё и без строк-литералов: остаются вызовы, а не слова в заголовках тестов. */
function codeOf(text: string, strings = true): string {
  const bare = stripComments(text, 'head');   // комментарии — по синтаксическому дереву (test/helpers/module-syntax.ts): знак комментария в строке ничего не вырезает
  return strings ? bare.replace(/'(?:[^'\\\n]|\\.)*'|"(?:[^"\\\n]|\\.)*"|`(?:[^`\\]|\\.)*`/g, "''") : bare;
}
const DIRECT = /\b(?:cpSync|cp|copyFile|copyFileSync|writeFileSync|writeFile|appendFile|appendFileSync|mkdirSync|mkdir|mkdtempSync|mkdtemp|symlinkSync|symlink|renameSync|rename|rmSync|rm|rmdirSync|rmdir|unlinkSync|unlink|truncateSync)\s*\(/;
const WRITERS: ReadonlySet<string> = new Set(['cpSync', 'cp', 'copyFile', 'copyFileSync', 'writeFileSync', 'writeFile', 'appendFile', 'appendFileSync', 'mkdirSync', 'mkdir', 'mkdtempSync', 'mkdtemp', 'symlinkSync', 'symlink', 'renameSync', 'rename', 'rmSync', 'rm', 'rmdirSync', 'rmdir', 'unlinkSync', 'unlink', 'truncateSync']);
/** Whether a text imports a writing or copying function by name from `node:fs` or `node:fs/promises` (`import { cp as copy }` and `import type { cp }` included). The imports are nodes of the syntax tree, not a text search. */
const importsWriter = (text: string): boolean => staticReferences(text).some((reference) => (reference.spec === 'node:fs' || reference.spec === 'node:fs/promises') && reference.named.some((item) => WRITERS.has((item.replace(/^type /, '').split(' as ')[0]) ?? '')));

test('другие тесты `.ts` не пишут и не копируют файлы напрямую: запись — через test/helpers/temp-tree.ts, который проверяет реальный путь; рабочая копия проекта нигде не копируется', () => {
  const directory = fileURLToPath(new URL('./', import.meta.url));
  const tests = readdirSync(directory).filter((name) => name.endsWith('.test.ts') && name !== 'temp-tree.test.ts').sort();
  assert.ok(['source-gates.test.ts', 'source-files.test.ts', 'dependency-policy.test.ts', 'test-contours.test.ts'].every((name) => tests.includes(name)), `тесты найдены: ${tests.join(', ')}`);
  const violations: string[] = [];
  for (const name of tests) {
    const text = readFileSync(join(directory, name), 'utf8');
    if (DIRECT.test(codeOf(text))) violations.push(`${name}: прямой вызов записи или копирования`);
    if (importsWriter(text)) violations.push(`${name}: импорт записи или копирования из node:fs`);
  }
  assert.deepEqual(violations, []);
  // Контроль: правило узнаёт именно такую запись, какой был опасный тест (`cpSync` настоящего `src/` с последующей `writeFileSync`).
  const old = "import { cpSync, writeFileSync } from 'node:fs';\ncpSync(fileURLToPath(new URL('../src/', import.meta.url)), copy, { recursive: true });\nwriteFileSync(path, text);\n";
  assert.ok(DIRECT.test(codeOf(old)) && importsWriter(old));
  // Импорт записи узнаётся по узлу дерева: без пробелов, с переносами, псевдонимом, из `node:fs/promises`, между строками со знаками комментария; слово в строке или комментарии — нет.
  for (const form of ["import{cp}from'node:fs';", "import {\n  rm as remove,\n} from\n  'node:fs/promises';", "import type { writeFile } from 'node:fs';", "const open = '/*';\nimport { mkdirSync } from 'node:fs';\nconst close = '*/';"]) assert.ok(importsWriter(form), form);
  for (const form of ["import { readFileSync, existsSync } from 'node:fs';", "const a = \"import { cp } from 'node:fs'\";", "// import { cp } from 'node:fs';", "import { cp } from './mine.ts';"]) assert.ok(!importsWriter(form), form);
  // Тест выпуска `distribution.test.ts` копирует дерево через оснастку (только обычные файлы из перечня Git), а не рекурсивным `cp`.
  const distribution = codeOf(readFileSync(join(directory, 'distribution.test.ts'), 'utf8'));
  assert.ok(!/\bcp\s*\(|cpSync\s*\(/.test(distribution) && distribution.includes('copyRegularFiles('));
});
