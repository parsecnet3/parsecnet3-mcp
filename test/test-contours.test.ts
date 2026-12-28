// Контуры тестов: маска `<каталог>/*.test.ts` в сценариях package.json и запуск тех же файлов проверкой выпуска (scripts/release-check.ts).
// Проверено на закреплённом Node: раннер принимает пустую маску молча (код 0) и не видит тест в другом расширении — поэтому проверка выпуска сама перечисляет файлы массивом
// аргументов и отказывает при пустом списке, пропавшем каталоге, тесте `.test.mjs` и чужой маске. Деревья синтетические, во временном каталоге теста.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { CONTOUR_MASKS } from '../scripts/lib/source-files.ts';
import { copyRegularFiles, makeTempDir, removeTempDir, withTempTreeAsync, writeFilesInside, writeInside } from './helpers/temp-tree.ts';

const repository = fileURLToPath(new URL('../', import.meta.url));
/** Вложенный `node --test` наследует маркер раннера этого файла и тогда сообщает об успехе при любом исходе: он должен стартовать как самостоятельный раннер. */
const freshEnv = (): NodeJS.ProcessEnv => { const env: NodeJS.ProcessEnv = { ...process.env, REQUIRE_LOOPBACK_TLS: '1' }; delete env['NODE_TEST_CONTEXT']; return env; };
const PASSING = "import test from 'node:test';\ntest('passes', () => {});\n";
const failing = (name: string): string => `import test from 'node:test';\nimport assert from 'node:assert/strict';\ntest('${name}', () => { assert.equal(1, 2); });\n`;

const withDirectory = <T>(files: Record<string, string>, run: (dir: string) => Promise<T>): Promise<T> => withTempTreeAsync(files, run, 'pn3-contours-');

test('сценарии package.json: каждый контур запускает ровно одну маску `.test.ts`, остальные флаги прежние', async () => {
  const scripts: Record<string, string> = JSON.parse(await readFile(join(repository, 'package.json'), 'utf8')).scripts;
  assert.deepEqual(CONTOUR_MASKS, { test: 'test/*.test.ts', 'test:acceptance': 'acceptance/*.test.ts', 'test:docs': 'test/docs/*.test.ts' });
  for (const [name, mask] of Object.entries(CONTOUR_MASKS)) {
    const script = scripts[name] ?? '';
    assert.ok(script.startsWith('node --test '), name);
    assert.equal(script.split(`"${mask}"`).length, 2, `${name}: маска ${mask} ровно один раз`);
    assert.doesNotMatch(script.replace(`"${mask}"`, ''), /\*/, `${name}: другой маски нет`);
    assert.match(script, /--test-timeout=\d{5,}/, name);
  }
  assert.match(scripts['test'] ?? '', /--test-concurrency=8\b/);
  assert.match(scripts['test:acceptance'] ?? '', /--test-concurrency=8\b/);
});

test('раннер Node на закреплённой версии: маска `.test.ts` находит файлы `.ts` и не видит тест в другом расширении; пустая маска даёт код 0 без единого теста', async () => {
  const run = (cwd: string) => spawnSync(process.execPath, ['--test', 'test/*.test.ts'], { cwd, encoding: 'utf8', env: freshEnv(), timeout: 120_000 });
  const tests = (stdout: string): string => /^ℹ tests (\d+)$/m.exec(stdout)?.[1] ?? 'нет строки итога';
  await withDirectory({ 'test/a.test.ts': PASSING, 'test/b.test.ts': "import test from 'node:test';\nconst n: number = 1;\ntest('typed', () => { if (n !== 1) throw new Error('n'); });\n", 'test/c.txt': 'x', 'test/d.js': 'x' }, async (dir) => {
    const both = run(dir);
    assert.equal(both.status, 0, both.stdout + both.stderr);
    assert.equal(tests(both.stdout), '2', 'оба файла `.ts`, и только они');
    assert.match(both.stdout, /typed/);
  });
  // Тест `.test.mjs` раннер по маске не запускает и ничего не сообщает: именно поэтому проверка выпуска и перечисление контура такой файл отвергают (ниже), а не пропускают.
  await withDirectory({ 'test/only.test.ts': PASSING, 'test/stray.test.mjs': PASSING }, async (dir) => assert.equal(tests(run(dir).stdout), '1', 'только `.ts`'));
  await withDirectory({ 'test/readme.txt': 'x' }, async (dir) => {
    const empty = run(dir);
    // Именно поэтому проверки выпуска мало маски в сценарии: пустой запуск раннера не отличить от успеха по коду выхода.
    assert.equal(empty.status, 0, 'раннер принимает пустую маску');
    assert.equal(tests(empty.stdout), '0');
  });
});

/** Явный перечень файлов проекта, которые читает проверка выпуска: сама проверка, её модули, закреплённая версия Node и файлы метаданных. Каталог `scripts/` целиком не копируется. */
const RELEASE_FILES = [
  'scripts/release-check.ts', 'scripts/lib/publication-links.ts', 'scripts/lib/public-audit.ts', 'scripts/lib/dependency-policy.ts', 'scripts/lib/source-files.ts',
  'src/meta.ts', 'package-lock.json', '.node-version', '.gitignore',
] as const;

/** Минимальная копия проекта для проверки выпуска: перечисленные файлы, метаданные пакета и сами файлы тестов контуров; без остальных исходников и без установленных пакетов. */
async function releaseRoot(files: Record<string, string>, mutatePackage: (scripts: Record<string, string>) => void = () => {}): Promise<string> {
  const dir = makeTempDir('pn3-release-');
  try {
    copyRegularFiles(dir, repository, RELEASE_FILES);
    const manifest = JSON.parse(await readFile(join(repository, 'package.json'), 'utf8'));
    mutatePackage(manifest.scripts);
    writeInside(dir, 'package.json', `${JSON.stringify(manifest, null, 2)}\n`);
    writeFilesInside(dir, files);
  } catch (error) { removeTempDir(dir); throw error; }
  return dir;
}
const release = (dir: string) => spawnSync(process.execPath, ['scripts/release-check.ts'], { cwd: dir, encoding: 'utf8', env: freshEnv(), timeout: 600_000 });
const contourLine = (stdout: string, name: string): string => stdout.split('\n').find((line) => line.includes(name)) ?? `нет строки «${name}»`;

test('проверка выпуска запускает файлы `.ts` контуров: падение теста видно и названо, прохождение — PASS', async () => {
  const dir = await releaseRoot({
    'test/passes.test.ts': PASSING, 'test/typed.test.ts': PASSING,
    'acceptance/broken.test.ts': failing('acceptance fails only in a ts file'), 'acceptance/fine.test.ts': PASSING,
    'test/docs/page.test.ts': PASSING,
  });
  try {
    const result = release(dir);
    assert.equal(result.status, 1, result.stdout + result.stderr);
    assert.match(contourLine(result.stdout, 'main contour'), /^PASS /, result.stdout);
    assert.match(contourLine(result.stdout, 'documentation contour'), /^PASS /, result.stdout);
    assert.match(contourLine(result.stdout, 'acceptance contour'), /^FAIL /, result.stdout);
    assert.match(result.stdout, /acceptance fails only in a ts file/, 'названо имя упавшего теста из файла .ts');
  } finally { removeTempDir(dir); }
});

test('проверка выпуска отказывает, а не молчит: нет каталога, пустой список, тест `.test.mjs`, чужая маска и маска вместе с ещё одной — по FAIL с причиной на контур', async () => {
  const fail = async (files: Record<string, string>, expected: Record<string, RegExp>, mutate?: (scripts: Record<string, string>) => void): Promise<void> => {
    const dir = await releaseRoot(files, mutate);
    try {
      const result = release(dir);
      assert.equal(result.status, 1, result.stdout + result.stderr);
      for (const [contour, message] of Object.entries(expected)) {
        const at = result.stdout.indexOf(contourLine(result.stdout, contour));
        assert.ok(at >= 0, `${contour}: ${result.stdout}`);
        assert.match(result.stdout.slice(at, at + 400), new RegExp(`^FAIL {2}${contour}[^\\n]*\\n {8}${message.source}`), `${contour}: ${result.stdout.slice(at, at + 400)}`);
      }
    } finally { removeTempDir(dir); }
  };
  await fail({}, { 'main contour': /The test directory test\/ does not exist/, 'acceptance contour': /The test directory acceptance\/ does not exist/, 'documentation contour': /The test directory test\/docs\/ does not exist/ });
  await fail({ 'test/helper.ts': '', 'acceptance/x.test.ts': PASSING, 'test/docs/p.test.ts': PASSING }, { 'main contour': /The mask test\/\*\.test\.ts matches no test file/ });
  await fail({ 'test/a.test.mjs': PASSING, 'test/a.test.ts': PASSING, 'acceptance/x.test.ts': PASSING, 'test/docs/p.test.ts': PASSING }, { 'main contour': /test\/: ambiguous test file names[^\n]*a\.test\.mjs/ });
  await fail({ 'test/a.test.ts': PASSING, 'acceptance/x.test.ts': PASSING, 'test/docs/p.test.ts': PASSING }, { 'main contour': /package\.json: script test must name exactly the mask test\/\*\.test\.ts/ },
    (scripts) => { scripts['test'] = 'node --test --test-concurrency=8 --test-timeout=240000 "test/*.test.mjs"'; });
  await fail({ 'test/a.test.ts': PASSING, 'acceptance/x.test.ts': PASSING, 'test/docs/p.test.ts': PASSING }, { 'main contour': /package\.json: script test must name exactly the mask/ },
    (scripts) => { scripts['test'] = 'node --test "test/*.test.ts" "acceptance/*.test.ts"'; });
});
