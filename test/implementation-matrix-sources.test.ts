// Генератор матрицы реализации в двух расширениях (scripts/gen-implementation-matrix.ts, scripts/lib/registry-view.ts): тесты `*.test.mjs` и `*.test.ts` учитываются,
// ровно один существующий файл на имя; путь модуля операции — путь файла, который существует (`.mjs` или `.ts`), несуществующий путь не печатается.
// Деревья синтетические, во временном каталоге теста; имена операций берутся из реестра, в тексте теста не перечисляются.
import assert from 'node:assert/strict';
import test from 'node:test';
import { REGISTRY } from '../src/registry.ts';
import { collect, DICTIONARY, listTestFiles, render } from '../scripts/gen-implementation-matrix.ts';
import { contourFiles, listSourceFiles } from '../scripts/lib/source-files.ts';
import { linkInside, withTempTreeAsync as withTree } from './helpers/temp-tree.ts';
// `scripts/gen-implementation-matrix.ts` is still untyped (see the backlog in tsconfig.json); this is the shape of the parts of `collect` that this test uses.
interface MatrixRow { readonly name: string; readonly module: string | null; readonly tests: number }
interface CollectOptions { readonly lang: 'en' | 'ru'; readonly registry: readonly unknown[]; readonly root: URL; readonly referenceExists: (name: string) => Promise<boolean>; readonly tests?: readonly string[] }
const collectRows = collect as unknown as (options: CollectOptions) => Promise<MatrixRow[]>;
const rootUrl = (root: string): URL => new URL(`file:///${root.replaceAll('\\', '/')}/`);
const [first, second] = REGISTRY;
assert.ok(first !== undefined && second !== undefined);
const registry = [first, second];
/** Оба каталога тестов существуют всегда: перечисление требует их, как и настоящий корень. */
const KEEP = { 'test/keep.txt': '', 'acceptance/keep.txt': '' };
const [a, b] = [first.name, second.name];

test('учёт тестов: файлы `*.test.mjs` и `*.test.ts` из test/ и acceptance/ (в том числе вложенные), без теста самой матрицы и без не-тестов', async () => {
  const files = {
    'test/one.test.mjs': '', 'test/two.test.ts': '', 'test/nested/three.test.ts': '', 'acceptance/four.test.ts': '', 'acceptance/helpers/five.test.mjs': '',
    'test/implementation-matrix.test.ts': '', 'test/helpers/kit.ts': '', 'test/plain.mjs': '', 'test/old.test.js': '', 'src/ignored.test.ts': '',
  };
  await withTree(files, (root) => {
    assert.deepEqual(listTestFiles(rootUrl(root)), ['acceptance/four.test.ts', 'acceptance/helpers/five.test.mjs', 'test/nested/three.test.ts', 'test/one.test.mjs', 'test/two.test.ts']);
  });
  // Тест самой матрицы исключён в любом расширении.
  await withTree({ ...KEEP, 'test/implementation-matrix.test.mjs': '', 'acceptance/x.test.mjs': '' }, (root) => assert.deepEqual(listTestFiles(rootUrl(root)), ['acceptance/x.test.mjs']));
});

test('учёт тестов: один и тот же тест или помощник в двух расширениях — отказ, а не двойной или выбранный учёт', async () => {
  await withTree({ ...KEEP, 'test/one.test.mjs': '', 'test/one.test.ts': '' }, (root) => assert.throws(() => listTestFiles(rootUrl(root)), /test\/: the same module exists in two extensions: one\.test\.mjs \+ one\.test\.ts/));
  await withTree({ ...KEEP, 'acceptance/helpers/kit.mjs': '', 'acceptance/helpers/kit.ts': '' }, (root) => assert.throws(() => listTestFiles(rootUrl(root)), /acceptance\/: the same module exists in two extensions: helpers\/kit\.mjs \+ helpers\/kit\.ts/));
});

test('матрица на синтетическом корне: упоминание в `.test.ts` считается, путь модуля — файла `.ts` или `.mjs`, который существует', async () => {
  const files = { [`src/operations/${a}.ts`]: '', [`src/operations/${b}.mjs`]: '', 'test/mention.test.ts': `// ${a}\n`, 'acceptance/mention.test.mjs': `// ${a} and ${b}\n`, 'test/implementation-matrix.test.ts': `// ${b}\n` };
  await withTree(files, async (root) => {
    const rows = await collectRows({ lang: 'en', registry, root: rootUrl(root), referenceExists: async () => true });
    const byName = new Map(rows.map((row) => [row.name, row]));
    const rowA = byName.get(a);
    const rowB = byName.get(b);
    assert.deepEqual([rowA?.module, rowA?.tests], [`src/operations/${a}.ts`, 2], 'упомянуто в `.test.ts` и в `.test.mjs`');
    assert.deepEqual([rowB?.module, rowB?.tests], [`src/operations/${b}.mjs`, 1], 'тест матрицы в `.ts` не считается');
    const page = render(rows, { lang: 'en' });
    assert.ok(page.includes(`\`src/operations/${a}.ts\``) && page.includes(`\`src/operations/${b}.mjs\``));
    assert.ok(!page.includes(`\`src/operations/${a}.mjs\``) && !page.includes(`\`src/operations/${b}.ts\``), 'несуществующий путь не печатается');
  });
});

test('матрица: модуль операции отсутствует или есть в двух расширениях — ошибка с именем, страница не строится', async () => {
  await withTree({ ...KEEP, [`src/operations/${a}.ts`]: '' }, (root) => assert.rejects(collectRows({ lang: 'en', registry, root: rootUrl(root), referenceExists: async () => true }), new RegExp(`No module src/operations/${b}\\.\\(mjs\\|ts\\)`)));
  await withTree({ ...KEEP, [`src/operations/${a}.ts`]: '', [`src/operations/${a}.mjs`]: '', [`src/operations/${b}.ts`]: '' }, (root) => assert.rejects(collectRows({ lang: 'en', registry, root: rootUrl(root), referenceExists: async () => true }), new RegExp(`The module src/operations/${a} exists in two extensions: src/operations/${a}\\.mjs \\+ src/operations/${a}\\.ts`)));
});

test('область (`test`, `acceptance`, `src`) — ссылка или junction за пределы проекта: матрица, перечислитель и маска контура отказывают одинаково, внешние файлы не учитываются', async (t) => {
  const outside = { 'fake.test.ts': '', 'fake.test.mjs': '', [`operations/${a}.ts`]: '', [`operations/${b}.ts`]: '' };
  for (const area of ['test', 'acceptance', 'src']) {
    // Корень проекта: настоящие каталоги, кроме одного — он ссылка на каталог вне корня (другой временный каталог с чужими файлами).
    const rest = Object.fromEntries(['test', 'acceptance', 'src'].filter((name) => name !== area).map((name) => [`${name}/keep.txt`, '']));
    await withTree(outside, async (target) => {
      await withTree(rest, async (root) => {
        if (!linkInside(root, area, target, 'dir', t)) return;
        const message = new RegExp(`${area} is not a regular folder`);
        assert.throws(() => listSourceFiles(root, { area }), message, `перечислитель: ${area}`);
        assert.throws(() => contourFiles(root, `${area}/*.test.{mjs,ts}`), message, `маска контура: ${area}`);
        if (area !== 'src') assert.throws(() => listTestFiles(rootUrl(root)), message, `матрица, учёт тестов: ${area}`);
        else await assert.rejects(collectRows({ lang: 'en', registry, root: rootUrl(root), referenceExists: async () => true, tests: [] }), message, 'матрица, путь модуля операции');
      });
    });
  }
});

test('текст страницы называет оба вида тестов в двух языках', () => {
  assert.match(DICTIONARY.en.mentions, /`\*\.test\.mjs` and `\*\.test\.ts` files/);
  assert.match(DICTIONARY.ru.mentions, /`\*\.test\.mjs` и `\*\.test\.ts`/);
});
