// Контуры тестов в двух расширениях: маска `<каталог>/*.test.{mjs,ts}` в сценариях package.json и запуск тех же файлов проверкой выпуска (scripts/release-check.mjs).
// Проверено на закреплённом Node: раннер понимает маску с фигурными скобками и находит оба расширения, но пустую маску принимает молча (код 0) — поэтому проверка выпуска сама
// перечисляет файлы массивом аргументов и отказывает при пустом списке, пропавшем каталоге, дубликате и чужой маске. Деревья синтетические, во временном каталоге теста.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { CONTOUR_MASKS } from '../scripts/lib/source-files.ts';

const repository = fileURLToPath(new URL('../', import.meta.url));
/** Вложенный `node --test` наследует маркер раннера этого файла и тогда сообщает об успехе при любом исходе: он должен стартовать как самостоятельный раннер. */
const freshEnv = (): NodeJS.ProcessEnv => { const env: NodeJS.ProcessEnv = { ...process.env, REQUIRE_LOOPBACK_TLS: '1' }; delete env['NODE_TEST_CONTEXT']; return env; };
const PASSING = "import test from 'node:test';\ntest('passes', () => {});\n";
const failing = (name: string): string => `import test from 'node:test';\nimport assert from 'node:assert/strict';\ntest('${name}', () => { assert.equal(1, 2); });\n`;

async function withDirectory<T>(files: Record<string, string>, run: (dir: string) => Promise<T>): Promise<T> {
  const dir = await mkdtemp(join(tmpdir(), 'pn3-contours-'));
  try {
    for (const [path, text] of Object.entries(files)) {
      const file = join(dir, ...path.split('/'));
      await mkdir(dirname(file), { recursive: true });
      await writeFile(file, text);
    }
    return await run(dir);
  } finally { await rm(dir, { recursive: true, force: true }); }
}

test('сценарии package.json: каждый контур запускает ровно одну маску на оба расширения, остальные флаги прежние', async () => {
  const scripts: Record<string, string> = JSON.parse(await readFile(join(repository, 'package.json'), 'utf8')).scripts;
  assert.deepEqual(CONTOUR_MASKS, { test: 'test/*.test.{mjs,ts}', 'test:acceptance': 'acceptance/*.test.{mjs,ts}', 'test:docs': 'test/docs/*.test.{mjs,ts}' });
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

test('раннер Node на закреплённой версии: маска с фигурными скобками находит `.mjs` и `.ts` вместе, без `.ts` и без `.mjs` тоже работает; пустая маска даёт код 0 без единого теста', async () => {
  const run = (cwd: string) => spawnSync(process.execPath, ['--test', 'test/*.test.{mjs,ts}'], { cwd, encoding: 'utf8', env: freshEnv(), timeout: 120_000 });
  const tests = (stdout: string): string => /^ℹ tests (\d+)$/m.exec(stdout)?.[1] ?? 'нет строки итога';
  await withDirectory({ 'test/a.test.mjs': PASSING, 'test/b.test.ts': "import test from 'node:test';\nconst n: number = 1;\ntest('typed', () => { if (n !== 1) throw new Error('n'); });\n", 'test/c.txt': 'x', 'test/d.js': 'x' }, async (dir) => {
    const both = run(dir);
    assert.equal(both.status, 0, both.stdout + both.stderr);
    assert.equal(tests(both.stdout), '2', 'оба расширения, и только они');
    assert.match(both.stdout, /typed/);
  });
  await withDirectory({ 'test/only.test.ts': PASSING }, async (dir) => assert.equal(tests(run(dir).stdout), '1', 'только `.ts`'));
  await withDirectory({ 'test/only.test.mjs': PASSING }, async (dir) => assert.equal(tests(run(dir).stdout), '1', 'только `.mjs`'));
  await withDirectory({ 'test/readme.txt': 'x' }, async (dir) => {
    const empty = run(dir);
    // Именно поэтому проверки выпуска мало маски в сценарии: пустой запуск раннера не отличить от успеха по коду выхода.
    assert.equal(empty.status, 0, 'раннер принимает пустую маску');
    assert.equal(tests(empty.stdout), '0');
  });
});

/** Минимальная копия проекта для проверки выпуска: сценарии проверки, метаданные пакета и сами файлы тестов контуров; без исходников и без установленных пакетов. */
async function releaseRoot(files: Record<string, string>, mutatePackage: (scripts: Record<string, string>) => void = () => {}): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'pn3-release-'));
  await cp(join(repository, 'scripts'), join(dir, 'scripts'), { recursive: true });
  await mkdir(join(dir, 'src'));
  await cp(join(repository, 'src', 'meta.mjs'), join(dir, 'src', 'meta.mjs'));
  for (const name of ['package-lock.json', '.node-version', '.gitignore']) await cp(join(repository, name), join(dir, name));
  const manifest = JSON.parse(await readFile(join(repository, 'package.json'), 'utf8'));
  mutatePackage(manifest.scripts);
  await writeFile(join(dir, 'package.json'), `${JSON.stringify(manifest, null, 2)}\n`);
  for (const [path, text] of Object.entries(files)) {
    await mkdir(dirname(join(dir, ...path.split('/'))), { recursive: true });
    await writeFile(join(dir, ...path.split('/')), text);
  }
  return dir;
}
const release = (dir: string) => spawnSync(process.execPath, ['scripts/release-check.mjs'], { cwd: dir, encoding: 'utf8', env: freshEnv(), timeout: 600_000 });
const contourLine = (stdout: string, name: string): string => stdout.split('\n').find((line) => line.includes(name)) ?? `нет строки «${name}»`;

test('проверка выпуска запускает файлы `.ts` и `.mjs` контуров: падение теста в `.ts` видно, а прохождение обоих расширений — PASS', async () => {
  const dir = await releaseRoot({
    'test/passes.test.mjs': PASSING, 'test/typed.test.ts': PASSING,
    'acceptance/broken.test.ts': failing('acceptance fails only in a ts file'), 'acceptance/fine.test.mjs': PASSING,
    'test/docs/page.test.ts': PASSING,
  });
  try {
    const result = release(dir);
    assert.equal(result.status, 1, result.stdout + result.stderr);
    assert.match(contourLine(result.stdout, 'main contour'), /^PASS /, result.stdout);
    assert.match(contourLine(result.stdout, 'documentation contour'), /^PASS /, result.stdout);
    assert.match(contourLine(result.stdout, 'acceptance contour'), /^FAIL /, result.stdout);
    assert.match(result.stdout, /acceptance fails only in a ts file/, 'названо имя упавшего теста из файла .ts');
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('проверка выпуска отказывает, а не молчит: нет каталога, пустой список, тест в двух расширениях, чужая маска и маска вместе с ещё одной — по FAIL с причиной на контур', async () => {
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
    } finally { await rm(dir, { recursive: true, force: true }); }
  };
  await fail({}, { 'main contour': /The test directory test\/ does not exist/, 'acceptance contour': /The test directory acceptance\/ does not exist/, 'documentation contour': /The test directory test\/docs\/ does not exist/ });
  await fail({ 'test/helper.mjs': '', 'acceptance/x.test.ts': PASSING, 'test/docs/p.test.mjs': PASSING }, { 'main contour': /The mask test\/\*\.test\.\{mjs,ts\} matches no test file/ });
  await fail({ 'test/a.test.mjs': PASSING, 'test/a.test.ts': PASSING, 'acceptance/x.test.ts': PASSING, 'test/docs/p.test.mjs': PASSING }, { 'main contour': /test\/: the same module exists in two extensions: test\/a\.test\.mjs \+ test\/a\.test\.ts/ });
  await fail({ 'test/a.test.mjs': PASSING, 'acceptance/x.test.ts': PASSING, 'test/docs/p.test.mjs': PASSING }, { 'main contour': /package\.json: script test must name exactly the mask test\/\*\.test\.\{mjs,ts\}/ },
    (scripts) => { scripts['test'] = 'node --test --test-concurrency=8 --test-timeout=240000 "test/*.test.mjs"'; });
  await fail({ 'test/a.test.mjs': PASSING, 'acceptance/x.test.ts': PASSING, 'test/docs/p.test.mjs': PASSING }, { 'main contour': /package\.json: script test must name exactly the mask/ },
    (scripts) => { scripts['test'] = 'node --test "test/*.test.{mjs,ts}" "acceptance/*.test.{mjs,ts}"'; });
});
