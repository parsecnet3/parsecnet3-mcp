// Политика зависимостей (scripts/lib/dependency-policy.ts, шаг проверки выпуска «package and settings invariants»): пакет закрыт, без runtime-зависимостей, devDependencies — ровно
// два одобренных пина, lock-файл существует и содержит ровно три одобренных пакета с одобренной целостностью, без скриптов установки. Отрицательные примеры — испорченные копии
// настоящих файлов; последние три проходят и через сам release-check в копии дерева.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { APPROVED_DEV_DEPENDENCIES, APPROVED_PACKAGES, dependencyProblems, lockProblems, manifestProblems } from '../scripts/lib/dependency-policy.ts';

type Json = Record<string, unknown>;
const root = fileURLToPath(new URL('../', import.meta.url));
const parse = async (name: string): Promise<Json> => { const value: unknown = JSON.parse(await readFile(join(root, name), 'utf8')); assert.ok(typeof value === 'object' && value !== null && !Array.isArray(value), name); return value as Json; };
/** Вложенный объект по пути ключей; ошибка, если на пути не объект. */
function at(value: Json, ...path: string[]): Json {
  let current: Json = value;
  for (const key of path) { const next = current[key]; assert.ok(typeof next === 'object' && next !== null && !Array.isArray(next), `нет объекта ${path.join('.')}`); current = next as Json; }
  return current;
}
const pkg = await parse('package.json');
const lock = await parse('package-lock.json');
/** Копии файлов, испорченные обратным вызовом; настоящие объекты не меняются. */
const broken = (change: (copy: { pkg: Json; lock: Json }) => void): string[] => { const copy = { pkg: structuredClone(pkg), lock: structuredClone(lock) }; change(copy); return dependencyProblems(copy.pkg, copy.lock); };

test('настоящие package.json и package-lock.json проходят политику; одобренные значения — те, что проверены по реестру 2026-12-27', () => {
  assert.deepEqual(dependencyProblems(pkg, lock), []);
  assert.deepEqual(APPROVED_DEV_DEPENDENCIES, { '@types/node': '26.6.12', typescript: '6.0.3' });
  assert.deepEqual(Object.keys(APPROVED_PACKAGES).sort(), ['@types/node', 'typescript', 'undici-types']);
  assert.deepEqual(Object.keys(at(lock, 'packages')).sort(), ['', 'node_modules/@types/node', 'node_modules/typescript', 'node_modules/undici-types']);
  assert.equal(lock['lockfileVersion'], 3);
  for (const [name, expected] of Object.entries(APPROVED_PACKAGES)) {
    const entry = at(lock, 'packages', `node_modules/${name}`);
    assert.equal(entry['version'], expected.version, name);
    assert.equal(entry['integrity'], expected.integrity, name);
    assert.equal(entry['dev'], true, `${name}: только для разработки`);
    assert.equal(Object.hasOwn(entry, 'hasInstallScript'), false, `${name}: нет скриптов установки`);
  }
});

test('лишний пакет в lock-файле или в devDependencies отвергается', () => {
  const extraInLock = broken(({ lock: l }) => { at(l, 'packages')['node_modules/left-pad'] = { version: '1.3.0', integrity: 'sha512-AAAA', dev: true }; });
  assert.ok(extraInLock.some((line) => /unexpected package node_modules\/left-pad/.test(line)), extraInLock.join(' | '));
  const extraDev = broken(({ pkg: p }) => { at(p, 'devDependencies')['left-pad'] = '1.3.0'; });
  assert.ok(extraDev.some((line) => /"devDependencies" must be exactly/.test(line)), extraDev.join(' | '));
  const extraBoth = broken(({ pkg: p, lock: l }) => { at(p, 'devDependencies')['left-pad'] = '1.3.0'; at(l, 'packages', '')['devDependencies'] = { ...APPROVED_DEV_DEPENDENCIES, 'left-pad': '1.3.0' }; at(l, 'packages')['node_modules/left-pad'] = { version: '1.3.0', dev: true }; });
  assert.ok(extraBoth.length >= 3, extraBoth.join(' | '));
  const missingTransitive = broken(({ lock: l }) => { delete at(l, 'packages')['node_modules/undici-types']; });
  assert.ok(missingTransitive.some((line) => /node_modules\/undici-types is missing/.test(line)), missingTransitive.join(' | '));
});

test('диапазон версии вместо точной отвергается: `^`, `~`, `>=`, `latest`, `*` и пустая строка — и в package.json, и в корне lock-файла', () => {
  for (const range of ['^6.0.3', '~6.0.3', '>=6.0.3', 'latest', '*', '', '6.0', '6.0.4', 'npm:typescript@6.0.3']) {
    const problems = broken(({ pkg: p }) => { at(p, 'devDependencies')['typescript'] = range; });
    assert.ok(problems.some((line) => /"devDependencies" must be exactly/.test(line)), `${JSON.stringify(range)}: ${problems.join(' | ')}`);
    const inLock = broken(({ lock: l }) => { at(l, 'packages', '', 'devDependencies')['typescript'] = range; });
    assert.ok(inLock.some((line) => /root entry must list exactly the approved devDependencies/.test(line)), `${JSON.stringify(range)}: ${inLock.join(' | ')}`);
  }
  const noDev = broken(({ pkg: p }) => { delete p['devDependencies']; });
  assert.ok(noDev.some((line) => /"devDependencies" must be exactly/.test(line)));
});

test('нет lock-файла или он не объект, не третьей версии, без корневой записи — отказ', () => {
  const missing = dependencyProblems(pkg, null);
  assert.deepEqual(missing, ['package-lock.json: missing (the committed lock file is required)']);
  assert.ok(dependencyProblems(pkg, 'unparseable').some((line) => /not an object/.test(line)));
  assert.ok(dependencyProblems(pkg, []).some((line) => /not an object/.test(line)));
  assert.ok(broken(({ lock: l }) => { l['lockfileVersion'] = 2; }).some((line) => /lockfileVersion must be 3/.test(line)));
  assert.ok(broken(({ lock: l }) => { delete l['packages']; }).some((line) => /no "packages" map/.test(line)));
  assert.ok(broken(({ lock: l }) => { delete at(l, 'packages')['']; }).some((line) => /no root entry/.test(line)));
  assert.ok(broken(({ lock: l }) => { at(l, 'packages', '')['version'] = '9.9.9'; }).some((line) => /root entry differs from package\.json in name or version/.test(line)));
});

test('несовпадение integrity или версии, адрес не из реестра, не `dev` — отказ для каждого из трёх пакетов', () => {
  for (const name of Object.keys(APPROVED_PACKAGES)) {
    const path = `node_modules/${name}`;
    const changed = broken(({ lock: l }) => { at(l, 'packages', path)['integrity'] = `${String(APPROVED_PACKAGES[name as keyof typeof APPROVED_PACKAGES].integrity).slice(0, -4)}AAAA`; });
    assert.ok(changed.some((line) => line.includes(`${path} integrity differs`)), `${name}: ${changed.join(' | ')}`);
    const absent = broken(({ lock: l }) => { delete at(l, 'packages', path)['integrity']; });
    assert.ok(absent.some((line) => line.includes(`${path} integrity differs`)), name);
    const version = broken(({ lock: l }) => { at(l, 'packages', path)['version'] = '0.0.1'; });
    assert.ok(version.some((line) => line.includes(`${path} version "0.0.1" differs`)), name);
    const elsewhere = broken(({ lock: l }) => { at(l, 'packages', path)['resolved'] = `https://example.com/${name}.tgz`; });
    assert.ok(elsewhere.some((line) => line.includes(`${path} is not resolved from https://registry.npmjs.org/`)), name);
    const notDev = broken(({ lock: l }) => { delete at(l, 'packages', path)['dev']; });
    assert.ok(notDev.some((line) => line.includes(`${path} must be a development-only package`)), name);
  }
});

test('скрипт установки: `hasInstallScript` у любого пакета lock-файла, жизненные скрипты самого пакета — отказ', () => {
  for (const name of Object.keys(APPROVED_PACKAGES)) {
    const problems = broken(({ lock: l }) => { at(l, 'packages', `node_modules/${name}`)['hasInstallScript'] = true; });
    assert.ok(problems.some((line) => line.includes(`node_modules/${name} has an install script`)), `${name}: ${problems.join(' | ')}`);
  }
  for (const script of ['preinstall', 'install', 'postinstall', 'prepare', 'prepublish', 'prepublishOnly', 'prepack', 'postpack']) {
    const problems = broken(({ pkg: p }) => { at(p, 'scripts')[script] = 'node -e 0'; });
    assert.ok(problems.some((line) => line.includes(`the lifecycle script "${script}" is not allowed`)), `${script}: ${problems.join(' | ')}`);
  }
  // Обычные скрипты проекта (`typecheck`, `test`) жизненными не считаются.
  assert.deepEqual(manifestProblems(pkg), []);
});

test('runtime-зависимость отвергается в любой форме: dependencies (даже пустой), optional, peer, bundled; у пакета lock-файла — тоже', () => {
  for (const key of ['dependencies', 'optionalDependencies', 'peerDependencies', 'bundledDependencies', 'bundleDependencies']) {
    for (const value of [{ 'left-pad': '1.3.0' }, {}, ['left-pad']]) {
      const problems = broken(({ pkg: p }) => { p[key] = value; });
      assert.ok(problems.some((line) => line.includes(`package.json: "${key}"`)), `${key}: ${problems.join(' | ')}`);
    }
    const inRoot = broken(({ lock: l }) => { at(l, 'packages', '')[key] = {}; });
    assert.ok(inRoot.some((line) => line.includes(`the root entry has "${key}"`) || line.includes('not allowed')), key);
  }
  const otherTransitive = broken(({ lock: l }) => { at(l, 'packages', 'node_modules/typescript')['dependencies'] = { 'left-pad': '1.3.0' }; });
  assert.ok(otherTransitive.some((line) => /node_modules\/typescript has other dependencies than approved/.test(line)), otherTransitive.join(' | '));
  const swappedTransitive = broken(({ lock: l }) => { at(l, 'packages', 'node_modules/@types/node')['dependencies'] = { 'undici-types': '~8.9.1' }; });
  assert.ok(swappedTransitive.some((line) => /node_modules\/@types\/node has other dependencies than approved/.test(line)), swappedTransitive.join(' | '));
  const peer = broken(({ lock: l }) => { at(l, 'packages', 'node_modules/typescript')['peerDependencies'] = { x: '1' }; });
  assert.ok(peer.some((line) => /node_modules\/typescript has "peerDependencies"/.test(line)));
});

test('пакет не закрыт: `private` не true — отказ; не объект — отказ', () => {
  assert.ok(broken(({ pkg: p }) => { p['private'] = false; }).some((line) => /"private" must be true/.test(line)));
  assert.ok(broken(({ pkg: p }) => { delete p['private']; }).some((line) => /"private" must be true/.test(line)));
  assert.deepEqual(manifestProblems(null), ['package.json: not an object']);
  assert.deepEqual(lockProblems(undefined, pkg), ['package-lock.json: missing (the committed lock file is required)']);
});

test('проверка выпуска в копии дерева без установленных пакетов (как задача hygiene): чистая копия проходит шаг политики; испорченный lock-файл, пин с `^`, лишний пакет и скрипт установки — FAIL с причиной', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'pn3-policy-'));
  try {
    const tree = join(dir, 'tree');
    // Каталог node_modules и .git не копируются: шаг политики читает lock-файл как данные и ничего не устанавливает.
    await cp(root, tree, { recursive: true, filter: (source) => !/[\\/](?:\.git|node_modules)$/.test(source) });
    const run = () => spawnSync(process.execPath, ['scripts/release-check.mjs', '--skip-tests'], { cwd: tree, encoding: 'utf8', timeout: 600_000 });
    const packagePath = join(tree, 'package.json');
    const lockPath = join(tree, 'package-lock.json');
    const originalPackage = await readFile(packagePath, 'utf8');
    const originalLock = await readFile(lockPath, 'utf8');
    const edit = async (change: (copy: { pkg: Json; lock: Json }) => void): Promise<void> => {
      const copy = { pkg: JSON.parse(originalPackage) as Json, lock: JSON.parse(originalLock) as Json };
      change(copy);
      await writeFile(packagePath, `${JSON.stringify(copy.pkg, null, 2)}\n`);
      await writeFile(lockPath, `${JSON.stringify(copy.lock, null, 2)}\n`);
    };
    const expectFailure = (message: RegExp, label: string): void => {
      const result = run();
      assert.equal(result.status, 1, `${label}: ${result.stdout}${result.stderr}`);
      assert.match(result.stdout, /FAIL {2}package and settings invariants/, label);
      assert.match(result.stdout, message, label);
    };
    await edit(() => {});
    const clean = run();
    assert.match(clean.stdout, /PASS {2}package and settings invariants/, clean.stdout + clean.stderr);
    await rm(lockPath);
    expectFailure(/package-lock\.json: missing/, 'нет lock-файла');
    await edit(({ lock: l }) => { at(l, 'packages', 'node_modules/typescript')['integrity'] = 'sha512-AAAA'; });
    expectFailure(/node_modules\/typescript integrity differs/, 'другая целостность');
    await edit(({ pkg: p }) => { at(p, 'devDependencies')['typescript'] = '^6.0.3'; });
    expectFailure(/"devDependencies" must be exactly/, 'пин с ^');
    await edit(({ lock: l }) => { at(l, 'packages')['node_modules/left-pad'] = { version: '1.3.0', dev: true }; });
    expectFailure(/unexpected package node_modules\/left-pad/, 'лишний пакет');
    await edit(({ lock: l }) => { at(l, 'packages', 'node_modules/undici-types')['hasInstallScript'] = true; });
    expectFailure(/node_modules\/undici-types has an install script/, 'скрипт установки');
    await edit(({ pkg: p }) => { p['dependencies'] = { 'left-pad': '1.3.0' }; });
    expectFailure(/package\.json: "dependencies" is not allowed/, 'runtime-зависимость');
  } finally { await rm(dir, { recursive: true, force: true }); }
});
