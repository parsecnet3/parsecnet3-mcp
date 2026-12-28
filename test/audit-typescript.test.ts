// Аудит публичного дерева (scripts/lib/public-audit.ts) знает исходники только `.ts`: нарушение в файле `.ts` и в имени пути ловится, чистый `.ts` проходит, любой файл `.js`, `.mjs`, `.cjs`
// (а также `.jsx`, `.tsx` и `.mts`/`.cts`, не являющиеся декларациями) отвергается по имени и при этом всё равно читается, lock-файл npm не принимается за метку пакета работ, а ссылка-файл
// `.git` рабочего дерева Git не считается частью публикации. Нарушения собираются из фрагментов, чтобы в этом файле их не было.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { makeTempDir, removeInside, removeTempDir, writeInside } from './helpers/temp-tree.ts';
import { auditFiles, auditPaths, auditTree, isTextPath, walkTree } from '../scripts/lib/public-audit.ts';

const glue = (...parts: string[]): string => parts.join('');
const repository = fileURLToPath(new URL('../', import.meta.url));

test('расширения: `.ts` и файлы деклараций — текст, `.js`, `.mjs`, `.cjs` и `.tsx` — нет; lock-файл и настройки компилятора — обычный текст', () => {
  for (const path of ['src/a.ts', 'test/a.test.ts', 'contracts/kernel.d.mts', 'src/a.d.ts', 'tsconfig.json', 'package-lock.json', 'scripts/lib/x.ts']) assert.equal(isTextPath(path), true, path);
  for (const path of ['src/a.mjs', 'src/a.js', 'src/a.cjs', 'src/a.tsx', 'src/a.coffee', 'src/a.ts.bak', 'src/a.exe']) assert.equal(isTextPath(path), false, path);
});

test('файл JavaScript в дереве — нарушение по имени, где бы он ни лежал и что бы ни содержал; его текст всё равно читается, а декларации `.d.ts` и `.d.mts` проходят', async () => {
  const stray = ['a.js', 'a.mjs', 'a.cjs', 'a.jsx', 'a.tsx', 'a.mts', 'a.cts', 'A.MJS', 'x.test.mjs', 'a.d.mjs', 'a.d.js'];
  for (const place of ['src', 'test', 'acceptance', 'scripts', 'contracts', 'docs', 'examples', '.github']) {
    const paths = stray.map((name) => `${place}/${name}`);
    const found = await auditFiles(paths, async () => 'export const a = 1;\n');
    for (const path of paths) assert.ok(found.violations.some((line) => line.startsWith(`${path}: the project has no JavaScript sources`)), `${path}: ${found.violations.join(' | ')}`);
    assert.ok(!found.violations.some((line) => line.includes('unexpected binary file')), 'не «двоичный файл»: это скрипт');
  }
  // Файл JavaScript читается как текст: частный маркер и BOM в нём тоже видны.
  const marked = await auditFiles(['src/a.mjs'], async () => `\ufeff// ${glue('SDK', '_PN3')} folder\n`);
  assert.ok(marked.violations.some((line) => line.includes('private marker')) && marked.violations.some((line) => line.includes('BOM')), marked.violations.join(' | '));
  const declarations = ['contracts/kernel.d.mts', 'contracts/x.d.cts', 'src/a.d.ts', 'src/a.ts', 'test/a.test.ts'];
  assert.deepEqual((await auditFiles(declarations, async () => 'export {};\n')).violations.filter((line) => line.includes('no JavaScript sources')), [], 'декларации — не скрипты');
});

test('файл `.ts`: частный маркер, BOM, CR, внутренняя метка, след процесса и метка требования в заголовке теста ловятся; чистый `.ts` проходит', async () => {
  const files: Record<string, string> = {
    'scripts/private.ts': `// ${glue('SDK', '_PN3')} folder\nexport const a: number = 1;\n`,
    'src/bom.ts': '\ufeffexport const a: number = 1;\n',
    'src/cr.ts': 'export const a: number = 1;\r\n',
    'src/tag.ts': `// the ${glue('y', '7')} tag\nexport const a: number = 1;\n`,
    'test/trace.test.ts': `// the ${glue('K', '2')} executor\nexport const a: number = 1;\n`,
    'test/label.test.ts': `import test from 'node:test';\ntest('${glue('AB', '-12')}: the key is not shown', () => {});\n`,
  };
  const found = await auditFiles(Object.keys(files), async (path: string) => files[path] ?? '');
  const expected: Record<string, RegExp> = {
    'scripts/private.ts': /^scripts\/private\.ts:1: private marker/, 'src/bom.ts': /^src\/bom\.ts: BOM/, 'src/cr.ts': /^src\/cr\.ts: CR in text/, 'src/tag.ts': /^src\/tag\.ts:1: work tag/,
    'test/trace.test.ts': /^test\/trace\.test\.ts:1: process trace/, 'test/label.test.ts': /^test\/label\.test\.ts:2: requirement or test label in a test title/,
  };
  for (const [path, pattern] of Object.entries(expected)) assert.ok(found.violations.some((line) => pattern.test(line)), `${path}: ${found.violations.join(' | ')}`);
  const clean: Record<string, string> = { 'src/ok.ts': "export const greet = (name: string): string => `hello ${name}`;\n", 'test/ok.test.ts': "import test from 'node:test';\ntest('the sum', () => {});\n" };
  assert.deepEqual((await auditFiles(Object.keys(clean), async (path: string) => clean[path] ?? '')).violations, []);
});

test('имена путей `.ts`: этапный код и запрещённое слово в имени теста ловятся; lock-файл npm в корне — нет, в другом месте — да', () => {
  const stage = auditPaths([`test/${glue('k', '2')}-executor.test.ts`, `scripts/lib/${glue('r', '4b')}-x.ts`]);
  assert.equal(stage.filter((line) => line.includes('stage code in the path name')).length, 2, stage.join(' | '));
  assert.ok(auditPaths([`test/executor-${glue('re', 'view')}.test.ts`]).some((line) => line.includes('test file named after a review or a slice')));
  assert.deepEqual(auditPaths(['package-lock.json', 'tsconfig.json', 'test/source-files.test.ts', 'src/operations/Alpha.ts', 'contracts/kernel.d.mts']), []);
  assert.ok(auditPaths(['docs/package-lock.json']).some((line) => line.includes('stage code in the path name')), 'исключение только для корневого файла');
});

test('обход дерева: `.git` — и каталог, и файл-указатель рабочего дерева — пропускается; ссылки и прочее по-прежнему отвергаются; lock-файл проекта проходит аудит', async () => {
  const dir = makeTempDir('pn3-audit-ts-');
  try {
    writeInside(dir, 'src/a.ts', 'export const a: number = 1;\n');
    writeInside(dir, '.git', 'gitdir: elsewhere\n');
    assert.deepEqual(await walkTree(dir), { files: ['src/a.ts'], links: [], other: [] });
    assert.deepEqual((await auditTree(dir)).violations, []);
    // Файл `.git` не в корне — обычный файл дерева, он не пропускается.
    writeInside(dir, 'src/.git', 'gitdir: elsewhere\n');
    assert.deepEqual((await walkTree(dir)).files, ['src/.git', 'src/a.ts']);
    removeInside(dir, 'src/.git');
    removeInside(dir, '.git');
    writeInside(dir, '.git/HEAD', 'ref: refs/heads/main\n');
    assert.deepEqual((await walkTree(dir)).files, ['src/a.ts']);
    // `node_modules` пропускается как каталог; файл с таким именем — обычный файл и аудируется.
    writeInside(dir, 'node_modules/x.ts', '// not part of the tree\n');
    assert.deepEqual((await walkTree(dir)).files, ['src/a.ts']);
  } finally { removeTempDir(dir); }
  const lock = await auditFiles(['package-lock.json'], () => readFile(join(repository, 'package-lock.json'), 'utf8'));
  assert.deepEqual(lock.violations, []);
});
