// Политика зависимостей (scripts/lib/dependency-policy.ts, шаг проверки выпуска «package and settings invariants»): пакет закрыт, без runtime-зависимостей, devDependencies — ровно
// два одобренных пина, lock-файл существует и содержит ровно три одобренных пакета с одобренной целостностью, без скриптов установки. Отрицательные примеры — испорченные копии
// настоящих файлов; последние три проходят и через сам release-check в копии дерева.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { moduleReferences } from './helpers/module-syntax.ts';
import { copyRegularFiles, makeTempDir, mkdirInside, removeInside, removeTempDir, writeInside } from './helpers/temp-tree.ts';
import { ALLOWED_PACKAGE_FIELDS, APPROVED_DEV_DEPENDENCIES, APPROVED_PACKAGES, dependencyProblems, LIFECYCLE_SCRIPTS, lockProblems, manifestProblems, rootFileProblems } from '../scripts/lib/dependency-policy.ts';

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

test('настоящие package.json и package-lock.json проходят политику; одобренные значения закреплены в политике', () => {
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

test('поля package.json: только перечисленные; `overrides`, `resolutions`, `workspaces`, `bin`, `directories`, `files` и прочие, влияющие на установку, — отказ по каждому', () => {
  assert.deepEqual(Object.keys(pkg).filter((key) => !ALLOWED_PACKAGE_FIELDS.includes(key)), [], 'настоящий package.json — внутри перечня');
  const forbidden: Record<string, unknown> = {
    overrides: { typescript: '6.0.4' }, resolutions: { typescript: '6.0.4' }, workspaces: ['packages/*'], bin: { tool: 'bin/tool.mjs' }, directories: { bin: 'bin' }, files: ['src'], main: 'src/server.mjs',
    exports: './src/server.mjs', imports: { '#x': './x.mjs' }, publishConfig: { registry: 'https://example.com/' }, packageManager: 'pnpm@10.0.0', config: { x: '1' }, gypfile: true, os: ['win32'],
    peerDependenciesMeta: {}, dependenciesMeta: {}, pnpm: {}, scripts2: {},
  };
  for (const [key, value] of Object.entries(forbidden)) {
    const problems = broken(({ pkg: p }) => { p[key] = value; });
    assert.ok(problems.some((line) => line.includes(`package.json: the field "${key}" is not allowed`)), `${key}: ${problems.join(' | ') || 'нет замечаний'}`);
  }
});

test('жизненные скрипты: все события npm и `pre`/`post` любого существующего скрипта — отказ; обычные скрипты проекта и `start`/`test`/`test:*` допустимы', () => {
  const hooks = [...LIFECYCLE_SCRIPTS, 'preprepare', 'postprepare', 'pretest', 'posttest', 'prestart', 'poststop', 'prerestart', 'preversion', 'postpublish', 'pretypecheck', 'posttypecheck', 'pretest:acceptance', 'postdocs:check', 'prerelease:check'];
  for (const name of hooks) {
    const problems = broken(({ pkg: p }) => { at(p, 'scripts')[name] = 'node -e 0'; });
    assert.ok(problems.some((line) => line.includes(`the lifecycle script "${name}" is not allowed`)), `${name}: ${problems.join(' | ') || 'нет замечаний'}`);
  }
  for (const name of ['preinstall', 'install', 'postinstall', 'prepare', 'preprepare', 'postprepare', 'prepublishOnly', 'prepack', 'postpack', 'prepublish', 'publish', 'postpublish', 'prestart', 'poststart', 'prestop', 'poststop', 'prerestart', 'postrestart', 'pretest', 'posttest', 'preversion', 'version', 'postversion']) {
    assert.ok(LIFECYCLE_SCRIPTS.includes(name), `${name} в перечне событий`);
  }
  assert.ok(broken(({ pkg: p }) => { at(p, 'scripts')['lint'] = 42; }).some((line) => /the script "lint" must be a string/.test(line)));
  assert.ok(broken(({ pkg: p }) => { p['scripts'] = 'node -e 0'; }).some((line) => /"scripts" must be an object/.test(line)));
  for (const fine of ['start', 'test', 'typecheck', 'test:acceptance', 'docs:check', 'release:check', 'lint', 'prepared-notes', 'testing']) {
    assert.deepEqual(broken(({ pkg: p }) => { at(p, 'scripts')[fine] = 'node -e 0'; }), [], fine);
  }
});

test('записи lock-файла: `bin` пакета закреплён точно (`tsc`, `tsserver` и их пути), у остальных его нет; лицензия, `engines` и посторонние поля — отказ', () => {
  const binPath = ['packages', 'node_modules/typescript'] as const;
  assert.deepEqual(at(lock, ...binPath, 'bin'), { tsc: 'bin/tsc', tsserver: 'bin/tsserver' }, 'настоящий lock-файл записывает именно эти пути');
  const cases: Record<string, (l: Json) => void> = {
    'другой путь tsc': (l) => { at(l, ...binPath, 'bin')['tsc'] = 'bin/evil.js'; },
    'лишний исполняемый файл': (l) => { at(l, ...binPath, 'bin')['evil'] = 'bin/evil.js'; },
    'нет tsserver': (l) => { delete at(l, ...binPath, 'bin')['tsserver']; },
    'нет bin совсем': (l) => { delete at(l, ...binPath)['bin']; },
    'bin не объект': (l) => { at(l, ...binPath)['bin'] = 'bin/tsc'; },
  };
  for (const [label, change] of Object.entries(cases)) {
    const problems = broken(({ lock: l }) => { change(l); });
    assert.ok(problems.some((line) => line.includes('node_modules/typescript has other executables ("bin")')), `${label}: ${problems.join(' | ') || 'нет замечаний'}`);
  }
  for (const name of ['@types/node', 'undici-types']) {
    const problems = broken(({ lock: l }) => { at(l, 'packages', `node_modules/${name}`)['bin'] = { evil: 'x.js' }; });
    assert.ok(problems.some((line) => line.includes(`node_modules/${name} has other executables ("bin")`)), `${name}: ${problems.join(' | ')}`);
  }
  assert.ok(broken(({ lock: l }) => { at(l, ...binPath)['license'] = 'GPL-3.0'; }).some((line) => /node_modules\/typescript license "GPL-3\.0" differs/.test(line)));
  assert.ok(broken(({ lock: l }) => { at(l, ...binPath)['engines'] = { node: '>=1' }; }).some((line) => /node_modules\/typescript has other "engines"/.test(line)));
  assert.ok(broken(({ lock: l }) => { at(l, 'packages', 'node_modules/undici-types')['engines'] = { node: '>=1' }; }).some((line) => /node_modules\/undici-types has other "engines"/.test(line)));
  for (const key of ['funding', 'cpu', 'os', 'optional', 'peer', 'deprecated', 'devOptional', 'extraneous', 'overrides', 'workspaces']) {
    const problems = broken(({ lock: l }) => { at(l, 'packages', 'node_modules/typescript')[key] = true; });
    assert.ok(problems.some((line) => line.includes(`node_modules/typescript has the unexpected field "${key}"`)), `${key}: ${problems.join(' | ')}`);
  }
  for (const key of ['bin', 'workspaces', 'overrides', 'scripts', 'funding']) {
    const problems = broken(({ lock: l }) => { at(l, 'packages', '')[key] = { x: 'y' }; });
    assert.ok(problems.some((line) => line.includes(`the root entry has the unexpected field "${key}"`)), `корень ${key}: ${problems.join(' | ')}`);
  }
  assert.ok(broken(({ lock: l }) => { l['workspaces'] = ['x']; }).some((line) => line.includes('the file has the unexpected field "workspaces"')));
  assert.ok(broken(({ lock: l }) => { delete l['requires']; }).some((line) => /"requires" must be true/.test(line)));
  assert.ok(broken(({ lock: l }) => { at(l, 'packages', '')['engines'] = { node: '>=1' }; }).some((line) => /root entry differs from package\.json in "engines"/.test(line)));
});

test('второй lock-файл и настройки установки в корне: `npm-shrinkwrap.json`, `yarn.lock`, `pnpm-lock.yaml`, `bun.lock*`, `.npmrc` и им подобные — отказ; обычные файлы корня — нет', () => {
  for (const name of ['npm-shrinkwrap.json', 'NPM-SHRINKWRAP.JSON', 'yarn.lock', 'pnpm-lock.yaml', 'pnpm-lock.yml', 'pnpm-workspace.yaml', 'bun.lock', 'bun.lockb', '.npmrc', '.yarnrc', '.yarnrc.yml', '.pnpmfile.cjs']) {
    const problems = rootFileProblems(['package.json', 'package-lock.json', name, 'README.md']);
    assert.equal(problems.length, 1, `${name}: ${problems.join(' | ')}`);
    assert.ok(problems[0]?.startsWith(`${name}: not allowed in the root`), name);
  }
  assert.deepEqual(rootFileProblems(['package.json', 'package-lock.json', 'tsconfig.json', '.gitignore', '.node-version', '.editorconfig', 'docs', 'src', 'node_modules']), []);
  assert.deepEqual(rootFileProblems(readdirSync(root)), [], 'настоящий корень чист');
});

test('в job `checks` проверка политики идёт до установки, и эта строка — отдельный шаг без установленных пакетов; ни на одной системе установка не стоит раньше', async () => {
  const text = await readFile(join(root, '.github', 'workflows', 'ci.yml'), 'utf8');
  const start = text.indexOf('\n  checks:');
  assert.ok(start > 0, 'job checks на месте');
  const checks = text.slice(start);
  assert.match(checks, /os: \[ubuntu-latest, windows-latest\]/, 'обе системы в одной матрице одного списка шагов');
  const policy = checks.indexOf('run: node scripts/check-dependency-policy.ts');
  const install = checks.indexOf('run: npm ci --ignore-scripts');
  const checkout = checks.indexOf('actions/checkout@');
  assert.ok(checkout > 0 && policy > checkout, 'после получения кода');
  assert.ok(policy > 0 && install > policy, 'политика — до npm ci');
  assert.equal((checks.match(/check-dependency-policy/g) ?? []).length, 1);
  // Шаг не зависит от установки: сценарий импортирует только встроенные модули Node и модуль политики.
  const script = await readFile(join(root, 'scripts', 'check-dependency-policy.ts'), 'utf8');
  // Ссылки на модули читаются по узлам синтаксического дерева (test/helpers/module-syntax.ts): любой иной импорт, `import()`, `require` или `createRequire` нарушают список.
  const referencesOf = (text: string): string[] => moduleReferences(text).map((reference) => `${reference.kind}:${reference.spec}`);
  assert.deepEqual(referencesOf(script), ['import:node:path', 'import:node:url', 'import:./lib/dependency-policy.ts']);
  const policyModule = await readFile(join(root, 'scripts', 'lib', 'dependency-policy.ts'), 'utf8');
  assert.deepEqual(referencesOf(policyModule), ['import:node:fs/promises', 'import:node:path']);
});

/** Явный перечень публичных файлов, нужных политике и её сценарию: дерево собирается из них, а не копированием рабочей копии (в неё могли попасть игнорируемые локальные данные). */
const POLICY_FILES = ['package.json', 'package-lock.json', 'tsconfig.json', 'scripts/check-dependency-policy.ts', 'scripts/lib/dependency-policy.ts'] as const;

test('сценарий политики в минимальном дереве без установленных пакетов (как перед `npm ci` в CI): чистое дерево проходит; каждая порча — FAIL с причиной и кодом 1', async () => {
  const tree = makeTempDir('pn3-policy-');
  try {
    copyRegularFiles(tree, root, POLICY_FILES);
    assert.deepEqual(readdirSync(tree).sort(), ['package-lock.json', 'package.json', 'scripts', 'tsconfig.json'], 'в дереве только перечисленное, без node_modules, .git и локальных данных');
    const run = () => spawnSync(process.execPath, ['scripts/check-dependency-policy.ts'], { cwd: tree, encoding: 'utf8', timeout: 120_000 });
    const packagePath = join(tree, 'package.json');
    const lockPath = join(tree, 'package-lock.json');
    const originalPackage = await readFile(packagePath, 'utf8');
    const originalLock = await readFile(lockPath, 'utf8');
    const reset = async (change: (copy: { pkg: Json; lock: Json }) => void = () => {}): Promise<void> => {
      const copy = { pkg: JSON.parse(originalPackage) as Json, lock: JSON.parse(originalLock) as Json };
      change(copy);
      removeInside(tree, 'package-lock.json');
      writeInside(tree, 'package.json', `${JSON.stringify(copy.pkg, null, 2)}\n`);
      writeInside(tree, 'package-lock.json', `${JSON.stringify(copy.lock, null, 2)}\n`);
    };
    const expectFailure = (message: RegExp, label: string): void => {
      const result = run();
      assert.equal(result.status, 1, `${label}: ${result.stdout}${result.stderr}`);
      assert.match(result.stdout, /FAIL {2}dependency policy/, label);
      assert.match(result.stdout, message, label);
    };
    await reset();
    const clean = run();
    assert.equal(clean.status, 0, clean.stdout + clean.stderr);
    assert.match(clean.stdout, /PASS {2}dependency policy/);
    // Второй lock-файл: npm ci возьмёт его, а не package-lock.json.
    for (const name of ['npm-shrinkwrap.json', 'yarn.lock', 'pnpm-lock.yaml', 'bun.lock', 'bun.lockb', '.npmrc']) {
      await reset();
      writeInside(tree, name, name.endsWith('.json') ? originalLock : '');
      expectFailure(new RegExp(`${name.replaceAll('.', '\\.')}: not allowed in the root`), name);
      removeInside(tree, name);
    }
    await reset();
    removeInside(tree, 'package-lock.json');
    expectFailure(/package-lock\.json: missing/, 'нет lock-файла');
    await reset();
    removeInside(tree, 'package-lock.json');
    mkdirInside(tree, 'package-lock.json');
    expectFailure(/package-lock\.json: must be a regular file/, 'lock-файл — каталог');
    removeInside(tree, 'package-lock.json');
    await reset();
    writeInside(tree, 'package-lock.json', '{ not json');
    expectFailure(/package-lock\.json: not valid JSON/, 'lock-файл не JSON');
    await reset(({ lock: l }) => { at(l, 'packages', 'node_modules/typescript')['integrity'] = 'sha512-AAAA'; });
    expectFailure(/node_modules\/typescript integrity differs/, 'другая целостность');
    await reset(({ pkg: p }) => { at(p, 'devDependencies')['typescript'] = '^6.0.3'; });
    expectFailure(/"devDependencies" must be exactly/, 'пин с ^');
    await reset(({ lock: l }) => { at(l, 'packages')['node_modules/left-pad'] = { version: '1.3.0', dev: true }; });
    expectFailure(/unexpected package node_modules\/left-pad/, 'лишний пакет');
    await reset(({ lock: l }) => { at(l, 'packages', 'node_modules/undici-types')['hasInstallScript'] = true; });
    expectFailure(/node_modules\/undici-types has an install script/, 'скрипт установки');
    await reset(({ pkg: p }) => { p['dependencies'] = { 'left-pad': '1.3.0' }; });
    expectFailure(/package\.json: "dependencies" is not allowed/, 'runtime-зависимость');
    await reset(({ pkg: p }) => { p['overrides'] = { typescript: '6.0.4' }; });
    expectFailure(/package\.json: the field "overrides" is not allowed/, 'overrides');
    await reset(({ pkg: p }) => { at(p, 'scripts')['preprepare'] = 'node -e 0'; });
    expectFailure(/the lifecycle script "preprepare" is not allowed/, 'хук preprepare');
    await reset(({ lock: l }) => { at(l, 'packages', 'node_modules/typescript', 'bin')['tsc'] = 'bin/evil.js'; });
    expectFailure(/node_modules\/typescript has other executables \("bin"\)/, 'bin у typescript');
    await reset();
    assert.equal(run().status, 0, 'после восстановления снова проходит');
  } finally { removeTempDir(tree); }
});
