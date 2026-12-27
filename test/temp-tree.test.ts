// Оснастка временных деревьев (test/helpers/temp-tree.ts): запись, создание папки, ссылка, удаление и копирование файлов проверяют реальный путь назначения и не выходят за временный каталог,
// даже если папка внутри него — ссылка или junction на каталог вне его. Защита проверена на цели, содержимое которой сравнивается по хешу до и после. Вторая часть — статическая: другие
// тесты `.ts` не пишут и не копируют файлы напрямую, только через оснастку; настоящее дерево проекта не копируется ни одним из них. Все деревья синтетические, во временном каталоге.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { copyRegularFiles, insideTemp, linkInside, listWorkTreeFiles, makeTempDir, mkdirInside, removeInside, removeTempDir, withTempTree, writeInside } from './helpers/temp-tree.ts';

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
        assert.throws(() => copyRegularFiles(destination, root, ['alias.txt']), /not a regular file|leads outside/);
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
        assert.throws(() => copyRegularFiles(destination, source, ['src/secret/data.txt']), /leads outside the source tree/);
        assert.deepEqual(readdirSync(destination), []);
      });
    });
  });
});

test('перечень файлов рабочего дерева — обычные файлы без игнорируемых и без `.git`; временный каталог удаляется только из каталога системы', () => {
  const files = listWorkTreeFiles(fileURLToPath(new URL('../', import.meta.url)));
  assert.ok(files.includes('package.json') && files.includes('test/helpers/temp-tree.ts'));
  assert.ok(files.every((file) => !file.startsWith('.git/') && !file.startsWith('node_modules/') && file !== '.env.local'));
  const root = makeTempDir('pn3-guard-');
  removeTempDir(root);
  assert.throws(() => removeTempDir(fileURLToPath(new URL('../', import.meta.url))), /not a temporary directory/);
  assert.throws(() => removeTempDir(join(root, 'child')), /not a temporary directory/);
});

/** Текст без комментариев; со `strings` — ещё и без строк-литералов: остаются вызовы, а не слова в заголовках тестов. */
function codeOf(text: string, strings = true): string {
  const bare = text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  return strings ? bare.replace(/'(?:[^'\\\n]|\\.)*'|"(?:[^"\\\n]|\\.)*"|`(?:[^`\\]|\\.)*`/g, "''") : bare;
}
const DIRECT = /\b(?:cpSync|cp|copyFile|copyFileSync|writeFileSync|writeFile|appendFile|appendFileSync|mkdirSync|mkdir|mkdtempSync|mkdtemp|symlinkSync|symlink|renameSync|rename|rmSync|rm|rmdirSync|truncateSync)\s*\(/;
const DIRECT_IMPORT = /import\s*\{[^}]*\b(?:cpSync|cp|copyFile|copyFileSync|writeFileSync|writeFile|appendFile|appendFileSync|mkdirSync|mkdir|mkdtempSync|mkdtemp|symlinkSync|symlink|renameSync|rename|rmSync|rm|rmdirSync|truncateSync)\b[^}]*\}\s*from\s*'node:fs(?:\/promises)?'/;

test('другие тесты `.ts` не пишут и не копируют файлы напрямую: запись — через test/helpers/temp-tree.ts, который проверяет реальный путь; рабочая копия проекта нигде не копируется', () => {
  const directory = fileURLToPath(new URL('./', import.meta.url));
  const tests = readdirSync(directory).filter((name) => name.endsWith('.test.ts') && name !== 'temp-tree.test.ts').sort();
  assert.ok(['source-gates.test.ts', 'source-files.test.ts', 'dependency-policy.test.ts', 'test-contours.test.ts'].every((name) => tests.includes(name)), `тесты найдены: ${tests.join(', ')}`);
  const violations: string[] = [];
  for (const name of tests) {
    const text = readFileSync(join(directory, name), 'utf8');
    if (DIRECT.test(codeOf(text))) violations.push(`${name}: прямой вызов записи или копирования`);
    if (DIRECT_IMPORT.test(codeOf(text, false))) violations.push(`${name}: импорт записи или копирования из node:fs`);
  }
  assert.deepEqual(violations, []);
  // Контроль: правило узнаёт именно такую запись, какой был опасный тест (`cpSync` настоящего `src/` с последующей `writeFileSync`).
  const old = "import { cpSync, writeFileSync } from 'node:fs';\ncpSync(fileURLToPath(new URL('../src/', import.meta.url)), copy, { recursive: true });\nwriteFileSync(path, text);\n";
  assert.ok(DIRECT.test(codeOf(old)) && DIRECT_IMPORT.test(codeOf(old, false)));
  // Тест выпуска `distribution.test.mjs` копирует дерево через оснастку (только обычные файлы из перечня Git), а не рекурсивным `cp`.
  const distribution = codeOf(readFileSync(join(directory, 'distribution.test.mjs'), 'utf8'));
  assert.ok(!/\bcp\s*\(|cpSync\s*\(/.test(distribution) && distribution.includes('copyRegularFiles('));
});
