// Генератор матрицы реализации (scripts/gen-implementation-matrix.ts, scripts/lib/registry-view.ts): учитываются тесты `*.test.ts`; путь модуля операции — путь файла, который существует,
// несуществующий путь не печатается; файл JavaScript в учитываемых каталогах — отказ, а не пропуск.
// Деревья синтетические, во временном каталоге теста; имена операций берутся из реестра, в тексте теста не перечисляются.
import assert from 'node:assert/strict';
import test from 'node:test';
import { REGISTRY } from '../src/registry.ts';
import { collect, DICTIONARY, listTestFiles, render } from '../scripts/gen-implementation-matrix.ts';
import { contourFiles, listSourceFiles } from '../scripts/lib/source-files.ts';
import { linkInside, withTempTreeAsync as withTree } from './helpers/temp-tree.ts';
const rootUrl = (root: string): URL => new URL(`file:///${root.replaceAll('\\', '/')}/`);
const [first, second] = REGISTRY;
assert.ok(first !== undefined && second !== undefined);
const registry = [first, second];
/** Оба каталога тестов существуют всегда: перечисление требует их, как и настоящий корень. */
const KEEP = { 'test/keep.txt': '', 'acceptance/keep.txt': '' };
const [a, b] = [first.name, second.name];

test('учёт тестов: файлы `*.test.ts` из test/ и acceptance/ (в том числе вложенные), без теста самой матрицы и без не-тестов', async () => {
  const files = {
    'test/one.test.ts': '', 'test/two.test.ts': '', 'test/nested/three.test.ts': '', 'acceptance/four.test.ts': '', 'acceptance/helpers/five.test.ts': '',
    'test/implementation-matrix.test.ts': '', 'test/helpers/kit.ts': '', 'test/plain.ts': '', 'test/notes.test.json': '', 'src/ignored.test.ts': '',
  };
  await withTree(files, (root) => {
    assert.deepEqual(listTestFiles(rootUrl(root)), ['acceptance/four.test.ts', 'acceptance/helpers/five.test.ts', 'test/nested/three.test.ts', 'test/one.test.ts', 'test/two.test.ts']);
  });
  // Тест самой матрицы исключён.
  await withTree({ ...KEEP, 'test/implementation-matrix.test.ts': '', 'acceptance/x.test.ts': '' }, (root) => assert.deepEqual(listTestFiles(rootUrl(root)), ['acceptance/x.test.ts']));
});

test('учёт тестов: файл JavaScript (в том числе тест `.test.mjs`) в test/ или acceptance/ — отказ с именем файла, а не тихий пропуск', async () => {
  await withTree({ ...KEEP, 'test/one.test.mjs': '' }, (root) => assert.throws(() => listTestFiles(rootUrl(root)), /one\.test\.mjs: the project has no JavaScript sources/));
  await withTree({ ...KEEP, 'acceptance/helpers/kit.js': '' }, (root) => assert.throws(() => listTestFiles(rootUrl(root)), /helpers\/kit\.js: the project has no JavaScript sources/));
});

test('матрица на синтетическом корне: упоминание в `.test.ts` считается, путь модуля — файла `.ts`, который существует', async () => {
  const files = { [`src/operations/${a}.ts`]: '', [`src/operations/${b}.ts`]: '', 'test/mention.test.ts': `// ${a}\n`, 'acceptance/mention.test.ts': `// ${a} and ${b}\n`, 'test/implementation-matrix.test.ts': `// ${b}\n` };
  await withTree(files, async (root) => {
    const rows = await collect({ lang: 'en', registry, root: rootUrl(root), referenceExists: async () => true });
    const byName = new Map(rows.map((row) => [row.name, row]));
    const rowA = byName.get(a);
    const rowB = byName.get(b);
    assert.deepEqual([rowA?.module, rowA?.tests], [`src/operations/${a}.ts`, 2], 'упомянуто в двух тестах');
    assert.deepEqual([rowB?.module, rowB?.tests], [`src/operations/${b}.ts`, 1], 'тест матрицы не считается');
    const page = render(rows, { lang: 'en' });
    assert.ok(page.includes(`\`src/operations/${a}.ts\``) && page.includes(`\`src/operations/${b}.ts\``));
    assert.ok(!page.includes(`\`src/operations/${a}.mjs\``) && !page.includes(`\`src/operations/${b}.mjs\``), 'несуществующий путь не печатается');
  });
});

test('матрица: модуль операции отсутствует или есть только файл JavaScript — ошибка с именем, страница не строится', async () => {
  await withTree({ ...KEEP, [`src/operations/${a}.ts`]: '' }, (root) => assert.rejects(collect({ lang: 'en', registry, root: rootUrl(root), referenceExists: async () => true }), new RegExp(`No module src/operations/${b}\\.ts`)));
  await withTree({ ...KEEP, [`src/operations/${a}.ts`]: '', [`src/operations/${b}.mjs`]: '' }, (root) => assert.rejects(collect({ lang: 'en', registry, root: rootUrl(root), referenceExists: async () => true }), new RegExp(`No module src/operations/${b}\\.ts`), 'файл JavaScript модулем не считается'));
});

test('область (`test`, `acceptance`, `src`) — ссылка или junction за пределы проекта: матрица, перечислитель и маска контура отказывают одинаково, внешние файлы не учитываются', async (t) => {
  const outside = { 'fake.test.ts': '', 'fake2.test.ts': '', [`operations/${a}.ts`]: '', [`operations/${b}.ts`]: '' };
  for (const area of ['test', 'acceptance', 'src']) {
    // Корень проекта: настоящие каталоги, кроме одного — он ссылка на каталог вне корня (другой временный каталог с чужими файлами).
    const rest = Object.fromEntries(['test', 'acceptance', 'src'].filter((name) => name !== area).map((name) => [`${name}/keep.txt`, '']));
    await withTree(outside, async (target) => {
      await withTree(rest, async (root) => {
        if (!linkInside(root, area, target, 'dir', t)) return;
        const message = new RegExp(`${area} is not a regular folder`);
        assert.throws(() => listSourceFiles(root, { area }), message, `перечислитель: ${area}`);
        assert.throws(() => contourFiles(root, `${area}/*.test.ts`), message, `маска контура: ${area}`);
        if (area !== 'src') assert.throws(() => listTestFiles(rootUrl(root)), message, `матрица, учёт тестов: ${area}`);
        else await assert.rejects(collect({ lang: 'en', registry, root: rootUrl(root), referenceExists: async () => true, tests: [] }), message, 'матрица, путь модуля операции');
      });
    });
  }
});

test('текст страницы называет тесты `*.test.ts` в двух языках', () => {
  assert.match(DICTIONARY.en.mentions, /`\*\.test\.ts` files/);
  assert.match(DICTIONARY.ru.mentions, /`\*\.test\.ts`/);
  assert.doesNotMatch(DICTIONARY.en.mentions, /\.mjs/);
  assert.doesNotMatch(DICTIONARY.ru.mentions, /\.mjs/);
});
