import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { isAbsolute, join, relative } from 'node:path';
import test from 'node:test';
import type { TestContext } from 'node:test';
import { spawnSync as spawnProcess } from 'node:child_process';
import { SERVER_VERSION } from '../src/meta.ts';
import { moduleReferences } from './helpers/module-syntax.ts';
import { loadSourceTree, localImports } from './helpers/source-gates.ts';
import { copyRegularFiles, linkInside, listWorkTreeFiles, makeTempDir, mkdirInside, removeTempDir, writeInside } from './helpers/temp-tree.ts';
import { dependencyProblems } from '../scripts/lib/dependency-policy.ts';
import { CONTOUR_MASKS, listSourceFiles, resolveSourceModule } from '../scripts/lib/source-files.ts';
import { ALLOWED_BINARY, auditFiles, auditPaths, auditTree, isTextPath, LABEL_EXCEPTIONS, labelFindings, labelHits, NAME_EXCEPTIONS, PROCESS_EXCEPTIONS, PROCESS_MARKERS, PRIVATE_MARKERS, walkTree } from '../scripts/lib/public-audit.ts';

const root = new URL('../', import.meta.url);
const read = (p: string) => readFile(new URL(p, root), 'utf8');
/** What this test uses of two scripts that it loads by `import()` (their own types are not relied on): the test declares the shapes it reads. */
interface SdkLaunch {
  parseArguments(argv: readonly string[]): { readonly wsdl?: string; readonly hash?: string | null; readonly error?: string };
  childEnv(parentEnv: Readonly<Record<string, string | undefined>>, launch: { readonly wsdl?: string; readonly hash?: string | null }): Record<string, string | undefined>;
}
interface PublicationLinks {
  readonly BUGS_URL: string;
  readonly HOMEPAGE_URL: string;
  readonly REPOSITORY_URL: string;
  readonly ADVISORY_URL: string;
  readonly DISCUSSIONS_URL: string;
  readonly CI_BADGE: string;
  readonly APPROVED_URLS: readonly string[];
  packageLinkProblems(pkg: unknown): string[];
  publicationLinkProblems(files: readonly string[], read: (path: string) => Promise<string | undefined>): Promise<string[]>;
  linkTargets(text: string): { readonly target: string; readonly line: number }[];
  parseIssueConfig(text: string): { readonly blank: string | null; readonly contacts: readonly { readonly url?: string }[]; readonly errors: readonly string[] };
}
// The exception tables of the audit have the type their untyped source gives them (rows of string[], an empty frozen list): the tests read them by these row shapes.
type ProcessException = string[] & [where: string, anchor: string, label: string, reason: string];
type LabelException = string[] & [where: string, anchor: string, reason: string];
type LabelHitsWithExceptions = (text: string, exceptions: readonly string[]) => string[];

test('в поставке нет альтернативных входов, все модули src достижимы из штатного входа', async () => {
  // Модули src/ — `.mjs` и `.ts` (одно логическое имя — один файл); штатный вход — тот из двух файлов `src/server`, который существует.
  const files = listSourceFiles(root, { area: 'src' }).map(name => pathToFileURL(join(fileURLToPath(new URL('src/', root)),...name.split('/'))).href);
  assert.ok(files.length > 0);
  const visited = new Set<string>();
  const srcDir = fileURLToPath(new URL('src/', root));
  const tree = loadSourceTree(fileURLToPath(root), 'src');
  async function visit(url: URL) {
    if (visited.has(url.href)) return;
    visited.add(url.href);
    const path = relative(srcDir, fileURLToPath(url));
    if (path.startsWith('..') || isAbsolute(path)) return; // вне src/: в обходе записан и ломает сравнение, читать его не нужно
    // Те же рёбра, что у правил графа (test/helpers/source-gates.ts): каждый импорт разобран по собственному синтаксису; из них исключены только `import type` из contracts/kernel.d.mts
    // (стирается до загрузки), любой иной импорт файла объявлений остаётся и ломает сравнение. Строка или комментарий с текстом такого импорта ничего не скрывает.
    for (const { spec } of localImports(tree, path.replaceAll('\\','/'))) await visit(new URL(spec,url));
  }
  await visit(new URL(resolveSourceModule(root,'src/server'),root));
  assert.deepEqual([...visited].sort(),files.sort());
});

test('одно значение версии для пакета и метаданных; публичный выпуск 1.0.1', async () => {
  const {version} = JSON.parse(await read('package.json'));
  assert.equal(SERVER_VERSION,version);
  assert.equal(version,'1.0.1');
});

test('package.json: лицензия, закрытый пакет, без runtime-зависимостей и только два одобренных dev-пина (политика зависимостей); сценарии двух контуров и проверки выпуска', async () => {
  const pkg = JSON.parse(await read('package.json'));
  assert.equal(pkg.license,'Apache-2.0');
  assert.equal(pkg.private,true);
  assert.equal(pkg.type,'module');
  // Политика зависимостей — одна функция (scripts/lib/dependency-policy.ts), её же вызывает проверка выпуска; отрицательные примеры — test/dependency-policy.test.ts.
  assert.deepEqual(dependencyProblems(pkg,JSON.parse(await read('package-lock.json'))),[]);
  for (const key of ['dependencies','optionalDependencies','peerDependencies','bundledDependencies']) assert.equal(Object.hasOwn(pkg,key),false,key);
  assert.deepEqual(pkg.devDependencies,{'@types/node':'26.6.12',typescript:'6.0.3'});
  assert.deepEqual(pkg.keywords,['mcp','parsecnet','parsecnet3','access-control','soap','stdio']);
  assert.match(pkg.description,/independent local MCP server/i);
  assert.match(pkg.description,/not affiliated/i);
  for (const name of ['start','typecheck','test','test:acceptance','test:sdk','test:excerpts','test:docs','docs:check','docs:generate','release:check']) assert.equal(typeof pkg.scripts[name],'string',name);
  // Проверка типов — собственный сценарий проекта на локальном компиляторе из node_modules (не npx): он запускает его на tsconfig.json и не выводит ошибки только тех файлов, что поимённо перечислены в typing-backlog.txt (маски там нет).
  assert.equal(pkg.scripts.typecheck,'node scripts/typecheck.ts','проверка типов — сценарий проекта, компилятор локальный из node_modules, не npx');
  assert.ok(moduleReferences(await read('scripts/typecheck.ts')).some(reference => reference.kind === 'import' && reference.spec === 'typescript' && reference.shape === 'default' && reference.defaultName === 'ts' && !reference.typeOnly),'сценарий берёт локальный пакет typescript');
  assert.match(await read('scripts/typecheck.ts'),/runTypecheck\(.*, ts\)/,'сценарий запускает общую проверку scripts/lib/typecheck.ts с локальным компилятором');
  assert.doesNotMatch(await read('tsconfig.json'),/"exclude"/,'очередь типизации — typing-backlog.txt, а не маска в tsconfig.json');
  // Одна проверенная маска на оба расширения в каждом контуре (release:check запускает файлы по этой же маске и отказывает, если её нет).
  for (const [name,mask] of Object.entries(CONTOUR_MASKS)) assert.ok(pkg.scripts[name].includes(`"${mask}"`),`${name}: маска ${mask}`);
  assert.doesNotMatch(pkg.scripts.test,/test\/sdk|test\/docs|test\/excerpts/,'основной контур не загружает второй контур и контур документации');
  // Without these flags the runner starts one file per core minus one and waits for a hung test forever: the suite is bound by process start-up and loopback
  // I/O, not by cores, and at the default width the time budgets of the transport tests are exceeded.
  for (const name of ['test','test:acceptance']) assert.match(pkg.scripts[name],/--test-concurrency=([1-9]|1[0-6])\b/,`${name}: ограниченная параллельность файлов`);
  for (const name of ['test','test:acceptance','test:docs']) assert.match(pkg.scripts[name],/--test-timeout=\d{5,}/,`${name}: предел времени одного теста`);
  assert.match(pkg.scripts['docs:check'],/gen-reference\.ts --check/);
  assert.match(pkg.scripts['docs:generate'],/gen-reference\.ts --write/);
});

test('второй контур не попадает в основной набор: в test/*.test.{mjs,ts} и acceptance/*.test.{mjs,ts} нет обращений к SDK и docs', async () => {
  const dirs = ['test/','acceptance/'];
  for (const dir of dirs) {
    for (const file of (await readdir(new URL(dir,root))).filter(name => /\.test\.(?:mjs|ts)$/.test(name) && name !== 'distribution.test.ts')) {
      const text = await readFile(new URL(`${dir}${file}`,root),'utf8');
      assert.doesNotMatch(text,/PARSECNET_SDK_WSDL|PARSECNET_EXCERPT_SOURCE|check-excerpts|\.\.\/docs\/|\.\.\/README|IntegrationService\.wsdl|SDK_Interation/,`${dir}${file}`);
    }
  }
});

test('сценарий test:sdk без входов: код 2 с понятным сообщением', async () => {
  const { spawnSync } = await import('node:child_process');
  const launcher = fileURLToPath(new URL('scripts/test-sdk.ts',root));
  for (const args of [[],['--wsdl'],['--wsdl','x','--wsdl-sha256','zz'],['--unknown']]) {
    const result = spawnSync(process.execPath,[launcher,...args],{encoding:'utf8'});
    assert.equal(result.status,2,args.join(' '));
    assert.match(result.stderr,/usage: npm run test:sdk -- --wsdl <path/);
  }
  // The detector of copied excerpts is a second contour as well: without a local source it refuses and does not search for one.
  const excerpts = fileURLToPath(new URL('scripts/test-excerpts.ts',root));
  for (const args of [[],['--source'],['--bogus','x'],['--source','x','--tree','y']]) {
    const result = spawnSync(process.execPath,[excerpts,...args],{encoding:'utf8'});
    assert.equal(result.status,2,`excerpts ${args.join(' ')}`);
    assert.match(result.stderr,/usage: npm --silent run test:excerpts -- --source <file-or-folder>/);
  }
});

test('test:sdk: ожидаемый хеш — флаг, иначе релизный пин; PARSECNET_SDK_WSDL_SHA256 вызывающего окружения до тестов не доходит', async () => {
  const { childEnv, parseArguments }: SdkLaunch = await import(new URL('scripts/lib/sdk-launch.ts',root).href);
  const stray = 'f'.repeat(64);
  const flagHash = () => 'b'.repeat(64);
  const pinned = parseArguments(['--wsdl','some.wsdl']);
  assert.deepEqual(pinned,{wsdl:'some.wsdl',hash:null});
  const env = childEnv({PARSECNET_SDK_WSDL_SHA256:stray,PARSECNET_SDK_WSDL:'other.wsdl',KEEP:'1'},pinned);
  assert.equal(env.PARSECNET_SDK_WSDL,'some.wsdl');
  assert.equal(Object.hasOwn(env,'PARSECNET_SDK_WSDL_SHA256'),false,'без флага хеш не задан: действует пин data/sdk-release.json');
  assert.equal(env.KEEP,'1');
  const mixed = childEnv({parsecnet_sdk_wsdl_sha256:stray,Parsecnet_Sdk_Wsdl_Sha256:stray,parsecnet_sdk_wsdl:'other.wsdl',KEEP:'1'},pinned);
  assert.deepEqual(Object.keys(mixed).sort(),['KEEP','PARSECNET_SDK_WSDL'],'все написания обоих имён сняты, остальное сохранено');
  assert.equal(mixed.PARSECNET_SDK_WSDL,'some.wsdl');
  assert.deepEqual(Object.keys(childEnv({parsecnet_sdk_wsdl_sha256:stray},parseArguments(['--wsdl','w','--wsdl-sha256',flagHash()]))).sort(),['PARSECNET_SDK_WSDL','PARSECNET_SDK_WSDL_SHA256'],'явный хеш заменяет, а не дублирует');
  const flag = 'a'.repeat(64);
  assert.equal(childEnv({PARSECNET_SDK_WSDL_SHA256:stray},parseArguments(['--wsdl-sha256',flag,'--wsdl','x'])).PARSECNET_SDK_WSDL_SHA256,flag,'флаг сильнее окружения');
  // The launcher itself, run with a stray hash in its environment and no flag, reaches the pin check: a wrong WSDL file is refused with the pin message.
  const { spawnSync } = await import('node:child_process');
  const dir = makeTempDir('pn3-sdk-');
  try {
    const bogus = join(dir,'x.wsdl');
    writeInside(dir,'x.wsdl','not a wsdl');
    const { createHash } = await import('node:crypto');
    // The marker of a parent test run is dropped: with it the nested `node --test` of the launcher would not run the files as a normal run does.
    const { NODE_TEST_CONTEXT, ...inherited } = process.env;
    // Lower case on purpose: names are case-insensitive on Windows, and every spelling must be dropped by the launcher.
    const strayEnv = { ...inherited, parsecnet_sdk_wsdl_sha256: createHash('sha256').update('not a wsdl').digest('hex'), Parsecnet_Sdk_Wsdl: 'elsewhere.wsdl' };
    const result = spawnSync(process.execPath,[fileURLToPath(new URL('scripts/test-sdk.ts',root)),'--wsdl',bogus],{encoding:'utf8',env:strayEnv,timeout:120000});
    assert.notEqual(result.status,0,'файл с хешем из окружения вызывающего не принят вместо пина');
    assert.match(result.stdout + result.stderr,/SHA-256 of the WSDL differs from the expected value/);
  } finally { removeTempDir(dir); }
});

test('аудит публичного дерева: нет следов частного рабочего места, внутренних меток в коде, BOM и CR', async () => {
  const { violations } = await auditTree(fileURLToPath(root));
  assert.deepEqual(violations, []);
});

test('аудит имён путей: этапные коды, слова review/slice в именах тестов и частные маркеры в имени отвергаются, поведенческие имена проходят', () => {
  const join = (...parts: string[]) => parts.join('');
  const bad = {
    [join('test/kernel-', 'k', '2-re', 'view-10.test.mjs')]: 'review',
    [join('test/operations-sessions-re', 'view-fixes.test.mjs')]: 'review',
    [join('acceptance/operations-sli', 'ce-loopback.test.mjs')]: 'slice',
    [join('test/helpers/', 'y', '1-kit.mjs')]: 'stage code',
    [join('test/operations-pack', 'age-', 'l5-pins.test.mjs')]: 'stage code',
    [join('test/kernel-', 'r', '4b-credentials.test.mjs')]: 'stage code',
    [join('test/', 'ya', '11-output.test.mjs')]: 'stage code',
    [join('scripts/lib/', 'rou', 'nd-', '2.mjs')]: 'stage code',
    [join('test/fixtures/kernel-', 'k', '1/wsdl.mjs')]: 'stage code',
    [join('docs/', 'SDK', '_PN3', '/x.md')]: 'private marker',
    [join('docs/', 'parsec', '-net-', 'sdk', '.md')]: 'private marker',
    [join('test/operations-create-visitor-request-', 'c', '2.test.mjs')]: 'stage code',
    [join('src/', 'y', '7', '-tag.mjs')]: 'work tag',
    [join('src/', 'standard', '-v2', '.mjs')]: 'work tag',
  };
  const found = auditPaths(Object.keys(bad));
  for (const [path, what] of Object.entries(bad)) assert.ok(found.some((line) => line.startsWith(`${path}:`) && line.includes(what.split(' ')[0]!)), `${path}: ${what}`);
  const good = ['test/xml-parser.test.mjs', 'test/event-history-read.test.mjs', 'test/helpers/event-history-kit.mjs', 'test/preview-selection.test.mjs', 'test/overview-table.test.mjs',
    'acceptance/helpers/stdio-child.mjs', 'src/operations/GetEvents.mjs', 'src/registry.mjs', 'data/notes/part-1.json', 'docs/en/reference/GetPerson.md', 'docs/ru/catalog.md',
    'scripts/lib/public-audit.mjs', 'test/sha256-digest.test.mjs', 'test/fixtures/wsdl-golden-requests.json', '.gitignore', 'package.json', 'DCO'];
  assert.deepEqual(auditPaths(good), []);
  // The words are an error only in the names of tests; a documentation page or a script may use them.
  assert.deepEqual(auditPaths([join('docs/en/re', 'view-process.md'), join('scripts/sli', 'ce-report.mjs')]), []);
  // Exceptions are narrow and explained: every entry names an existing kind of path and carries a reason.
  for (const [path, reason] of Object.entries(NAME_EXCEPTIONS)) { assert.match(path, /^(test|acceptance)\//, path); assert.ok(typeof reason === 'string' && reason.length >= 20, `${path}: reason`); }
  // A path that is not listed stays a violation.
  assert.ok(auditPaths([join('test/helpers/', 'y', '9-kit.mjs')]).length > 0);
});

// Process traces (names of reviewers and models, stage codes, edit labels, words about the history of checks, package labels) are rejected; behavioural wording passes.
async function assertProcessTraces() {
  const join = (...parts: string[]) => parts.join('');
  const bad: Readonly<Record<string, string>> = {
    'a.mjs': join('// Regressions by the independent ', 'So', 'l and ', 'Astr', 'a.\n'),
    'b.mjs': join('// ', 'G', 'PT found it; ', 'Clau', 'de fixed it; ', 'Op', 'us, ', 'Sonn', 'et, ', 'Cod', 'ex, ', 'Gemi', 'ni.\n'),
    'c.mjs': join('// ', 'K', '2 executor.\n'),
    'd.mjs': join("test('", 'Y', "1 events', () => {});\n"),
    'e.mjs': join('// ', 'R', '13 round.\n'),
    'f.mjs': join('// the ', 'R', '4-b file\n'),
    'g.mjs': join('// ', 'L', '11 write.\n'),
    'h.mjs': join('// the second fix ', 're', 'v.2 of the loader\n'),
    'i.mjs': join('// ', 'Package', ' I: hardware commands\n'),
    'j.mjs': join('// ', 'Па', 'кет ', 'Y', '1: события\n'),
    'k.mjs': join('// после ', 'ре', 'вью замечание принято\n'),
    'l.mjs': join('// ', 'ра', 'унд 3\n'),
    'm.mjs': join('// ', 'финальный па', 'тч\n'),
    'n.mjs': join('// ', 'пакет', ' M: чтения\n'),
    'docs/o.md': join('See ', 'Clau', 'de for details.\n'),
    // Real misses of the earlier pattern: a letter glued to the digits, a capital suffix, codes inside names and temporary-directory prefixes, numbered findings.
    'p.mjs': join('test(`', 'L', '13a stdio/TLS SOAP ${version}: tools/call`, async () => {});\n'),
    'q.mjs': join("const MARK = 'SYNTH-", 'R', "4B-MARK-3';\n"),
    'r.mjs': join("mkdtempSync(join(tmpdir(), 'pn3-", 'r', "5-s2-'));\n"),
    's.mjs': join("assert.deepEqual(a, b, '", 'L', "13_DELETE_EXPECTS_OPERATION');\n"),
    't.mjs': join('// the ', 'K', '2b layer\n'),
    'u.mjs': join('// the ', 'Y', '1c file\n'),
    'v.mjs': join("test('", 'G', "1: a long series is assembled', () => {});\n"),
    'w.mjs': join('// ', 'F', '8: the second child stays alive\n'),
    'x.mjs': join('// ───────── ', 'P', '1: outer wrapper ─────────\n'),
    'y.mjs': join("test('internal_session_denied (", 'F', "01): the text names the key', () => {});\n"),
    'z.mjs': join('const BEFORE_', 'K', '1 = [];\n'),
    'aa.mjs': join("test(`${name}: ", 'A', '2 — a declared type is compatible`, () => {});\n'),
    // Two-letter codes, a letter in parentheses after the number, a title that continues after the label with a space, and a label named by the noun that points at it.
    'bb.mjs': join("test('", 'YA', "11 codec: the receipt', () => {});\n"),
    'cc.mjs': join("test('", 'B', "4(a): one policy for nil', () => {});\n"),
    'dd.mjs': join('test(`', 'C', '2 ${label}`, () => {});\n'),
    'ee.mjs': join('// the project ', 'решение ', 'C', '2 about the receipt\n'),
    'ff.mjs': join('// see the ', 'finding ', 'AB', '12 of the second pass\n'),
  };
  const found = await auditFiles(Object.keys(bad), async (path: string) => bad[path]);
  for (const path of Object.keys(bad)) assert.ok(found.violations.some((line) => line.startsWith(`${path}:1: process trace`)), path);
  const good: Readonly<Record<string, string>> = {
    'ok1.mjs': '// Session classes S0…S3; the SHA-256 of the file; U+2028; HTTP 400; K is a key, L is a length.\n',
    'ok2.mjs': "test('the preview lists names; a revision of the selection; rounds up to the byte', () => {});\n",
    'ok3.mjs': join('// Версия R1234 и колонка L1234 в данных не метки; пре', 'вью страницы; кандидат; ревизия выбора.\n'),
    'ok4.mjs': "const frame = 'xK1y Lx10z';\n",
    // Vocabulary of the product and ordinary variables are not labels: session classes, the operator-session set identifiers, control-character classes, loop variables.
    'ok6.mjs': "test('S2: the opener needs a ref', () => {});\nconst r3 = a(), l2 = b(); // C0 and C1 control characters; (S3: no sessionID); forms(P12)\n",
    'ok7.mjs': join('const ', 'L', '0_NAMES = [];\nconst BEFORE_', 'L', '0 = [];\nconst ', 'L', "0_BENCH_NAMES = [];\n"),
    // Identifiers of the SDK, hex, HTTP and the product vocabulary are not labels: they are not at the label position or are in the vocabulary.
    'ok8.mjs': "// the V8 stack; HTTP2 framing; 0xAB12 and 5E3 as numbers\nconst ns = ENVELOPE_NS['1.1'], NS11 = ns, T00 = 'T00:00:00';\ntest('SHA256 digest of the S1 session (S2: explicit) and C1 controls', () => {});\n",
    'ok9.mjs': "/** the codes of Windows-1251 and CP437 are encodings; (C0 and C1) are control characters */\ntest('S0: no ready session', () => {});\n",
    'docs/ok5.md': 'The package of the release and a package manager. Package a: lowercase prose.\n',
  };
  const clean = await auditFiles(Object.keys(good), async (path: string) => good[path]);
  assert.deepEqual(clean.violations, []);
}

// Exceptions are narrow and explained: the path exists, the anchor is literally in the file, every exception has a reason.
async function assertNarrowExceptions() {
  for (const [where, anchor, label, reason] of PROCESS_EXCEPTIONS as readonly ProcessException[]) {
    assert.ok(PROCESS_MARKERS.some(([name]) => name === label), `${where}: неизвестный вид метки ${label}`);
    assert.ok(typeof reason === 'string' && reason.length >= 40, `${where}: причина`);
    assert.ok(anchor.length >= 10, `${where}: якорь слишком короткий`);
    assert.ok((await read(where)).includes(anchor), `${where}: якорь исключения не найден в файле`);
  }
  // Исключение действует только на своей строке: тот же маркер вне якоря в том же файле отвергается.
  const [where, anchor] = (PROCESS_EXCEPTIONS as readonly ProcessException[])[0]!;   // !: the rule has exceptions (the loop above checks each)
  const sample = `// ${anchor}\n// the ${['L', '0'].join('')} set\n`;
  const result = await auditFiles([where], async () => sample);
  assert.deepEqual(result.violations.map((line) => line.split(':')[1]), ['2']);
  // The exception covers the anchor only: another stage code on the same line is still reported.
  const mixed = await auditFiles([where], async () => `// ${anchor} and ${['K', '2'].join('')}\n`);
  assert.deepEqual(mixed.violations.map((line) => line.split(':')[1]), ['1']);
}

test('аудит чувствителен: каждое правило срабатывает на синтетическом файле и не срабатывает на чистом; следы процесса отвергаются, исключения узкие', async () => {
  await assertProcessTraces();
  await assertNarrowExceptions();
  const join = (...parts: string[]) => parts.join('');
  const dirty: Readonly<Record<string, string>> = {
    'docs/a.md': join('see ', 'SDK', '_PN3', ' folder\n'),
    'docs/b.md': join('C:', '\\', 'Users', '\\x\n'),
    'docs/c.md': join('/', 'Users', '/x/y\n'),
    'docs/d.md': join('parsec', '-net-', 'sdk', '\n'),
    'docs/e.md': join('AI', '-Work', 'space', '\n'),
    'docs/f.md': 'bom\n'.replace(/^/, '\ufeff'),
    'docs/g.md': 'a\r\nb\n',
    'src/h.mjs': join('// ', 'y', '7', ' tag\n'),
    'test/i.mjs': join('// ', 'R', '2', ' tag\n'),
    'scripts/j.mjs': join('// ', 'standard', '-v2', '\n'),
  };
  const clean: Readonly<Record<string, string>> = { 'docs/ok.md': 'Plain text with /usr/local/bin and C:\\Program Files.\n', 'src/ok.mjs': '// Round 2 of the pager. Version 20.\n' };
  const found = await auditFiles(Object.keys(dirty), async (path: string) => dirty[path]);
  for (const path of Object.keys(dirty)) assert.ok(found.violations.some((line) => line.startsWith(path)), path);
  assert.deepEqual((await auditFiles(Object.keys(clean), async (path: string) => clean[path])).violations, []);
  // The ignore rule against a review dump is the only place where the name may appear.
  const rule = join('review', '_', 'dump', '*\n');
  const named: Readonly<Record<string, string>> = { '.gitignore': rule, 'docs/k.md': rule, 'README.md': rule };
  const result = await auditFiles(Object.keys(named), async (path: string) => named[path]);
  assert.deepEqual(result.violations.map((line) => line.split(':')[0]).sort(), ['README.md', 'docs/k.md']);
});
test('аудит бинарных файлов: допустимы ровно два PNG без чтения; PDF, WSDL, архивы и неизвестные расширения отклоняются по пути без чтения; нечитаемый текст отвергается; .gitignore закрывает те же типы', async () => {
  const reads: string[] = [];
  const spy = async (path: string) => { reads.push(path); return 'plain\n'; };
  // The two images of the repository page pass by exact path and are never read.
  assert.deepEqual((await auditFiles(['assets/logo-512.png', 'assets/social-preview.png'], spy)).violations, []);
  assert.deepEqual(reads, []);
  // Neutrally named binaries and unknown extensions are refused by the path alone: the reader is not called for them.
  const refused = ['notes.pdf', 'docs/notes.PDF', 'data/IntegrationService.wsdl', 'docs/export.zip', 'data/bundle.7z', 'data/dump.tar', 'data/dump.tar.gz', 'data/dump.tgz', 'assets/other.png', 'assets/logo-512.png.bak', 'scripts/tool.exe', 'data/blob.bin', 'data/noext'];
  const found = await auditFiles(refused, spy);
  for (const path of refused) assert.ok(found.violations.some((line) => line.startsWith(`${path}: unexpected binary`)), path);
  assert.deepEqual(reads, [], 'отклонённые по пути файлы не читаются');
  // The allow-list is by exact path: the same file name elsewhere is not allowed.
  assert.ok((await auditFiles(['docs/logo-512.png'], spy)).violations.some((line) => line.includes('unexpected binary')));
  // Text files of the tree pass; a text file with a NUL or a replacement character is refused.
  const texts: Readonly<Record<string, string>> = { 'a.mjs': '// x\n', 'b.md': 'x\n', 'c.json': '{}\n', 'd.svg': '<svg/>\n', 'e.yml': 'a: 1\n', 'f.mts': 'export {};\n', '.gitignore': 'x\n', 'LICENSE': 'x\n', 'DCO': 'x\n', 'NOTICE': 'x\n' };
  assert.deepEqual((await auditFiles(Object.keys(texts), async (path: string) => texts[path])).violations, []);
  const broken: Readonly<Record<string, string>> = { 'a.mjs': 'x\u0000y\n', 'b.md': 'bad \ufffd byte\n' };
  const result = await auditFiles(Object.keys(broken), async (path: string) => broken[path]);
  assert.deepEqual(result.violations.map((line) => line.split(':')[0]).sort(), ['a.mjs', 'b.md']);
  // The ignore rules keep such files out of the repository in the first place.
  const rules = (await read('.gitignore')).split('\n');
  for (const rule of ['*.pdf', '*.wsdl', '*.zip', '*.7z', '*.tar*']) assert.ok(rules.includes(rule), rule);
  // The real tree holds only the two allowed binaries.
  const listed = (await readdir(new URL('assets/', root))).filter((name) => /\.png$/i.test(name)).map((name) => `assets/${name}`).sort();
  assert.deepEqual(listed, [...ALLOWED_BINARY].sort());
});

test('аудит: частный путь находится при любой записи разделителя (\\, \\\\, /, \\/, %2F, %5C, \\u005c, \\u002f) с обеих сторон имени; имя — целый сегмент; соседние допустимые строки не срабатывают', async () => {
  const join = (...parts: string[]) => parts.join('');
  const hit = (text: string) => PRIVATE_MARKERS.some((pattern) => pattern.test(text));
  const drive = join('C', ':');
  const name = join('Us', 'ers');
  // Every spelling of the separator, on both sides of the folder name, for a drive path and for the Unix form (the latter needs a name after the second separator when the slash is escaped).
  const backslashes = ['\\', '\\\\', '%5c', '%5C', '\\u005c', '\\\\u005c'];
  const slashes = ['/', '\\/', '%2f', '%2F', '\\u002f', '\\\\u002f'];
  for (const separator of [...backslashes, ...slashes]) assert.ok(hit(`${drive}${separator}${name}${separator}Synthetic`), `диск: ${separator}`);
  for (const first of [...backslashes, ...slashes]) for (const second of [...backslashes, ...slashes]) assert.ok(hit(`${drive}${first}${name}${second}Synthetic`), `диск, смешанные разделители: ${first} ${second}`);
  for (const separator of slashes) assert.ok(hit(`${separator}${name}${separator}Synthetic`), `Unix: ${separator}`);
  // The two samples named in the review.
  assert.ok(hit(join('\\/', name, '\\/Synthetic')), 'JSON-экранированный слеш');
  assert.ok(hit(join('/', name, '/Synthetic')) && hit(join(drive, '\\\\', name, '\\\\Synthetic')) && hit(join(drive, '/', name)));
  // The same, as a JSON file stores it.
  assert.ok(hit(JSON.stringify({ path: join(drive, '\\', name, '\\Synthetic') })));
  // A name of any alphabet after the separator, in every form where a name follows; and the folder at the very end of the text or before a mark that is not part of a name.
  for (const person of ['Мария', 'Σοφία', '李雷', 'Zoë']) {
    for (const separator of [...backslashes, ...slashes]) assert.ok(hit(`${drive}${separator}${name}${separator}${person}`), `диск, имя ${person}: ${separator}`);
    for (const separator of slashes) assert.ok(hit(`${separator}${name}${separator}${person}`), `Unix, имя ${person}: ${separator}`);
  }
  assert.ok(hit(join('\\/', name, '\\/Мария')), 'JSON-экранированный слеш и кириллическое имя');
  // A profile name that starts with a dot is a name, in every spelling of the separators; the escapes are decoded (also when escaped twice) before the segment is compared.
  for (const separator of [...backslashes, ...slashes]) {
    assert.ok(hit(`${separator}${name}${separator}.synthetic`), `Unix, имя с точки: ${separator}`);
    assert.ok(hit(`${drive}${separator}${name}${separator}.synthetic`), `диск, имя с точки: ${separator}`);
  }
  assert.ok(hit(join('\\/', name, '\\/.synthetic')) && hit(join(drive, '%252F', name, '%252FSynthetic')) && hit(join(drive, '%255C', name, '%255CSynthetic')), 'точка в начале имени; дважды закодированный разделитель');
  // After the folder name a percent escape or a plus sign belongs to the name (`%20` is a space inside a name), so these are other folders, not the profile folder.
  for (const separator of [...backslashes, ...slashes]) for (const tail of ['%20Guide/start', '+Guide/start', '%20', '+x', '%41dmin/x']) {
    assert.equal(hit(`${drive}${separator}${name}${tail}`), false, `диск, продолжение имени ${tail}: ${separator}`);
    assert.equal(hit(`${separator}${name}${tail}`), false, `Unix, продолжение имени ${tail}: ${separator}`);
  }
  for (const end of ['', ' ', '"', "'", '`', ')', ',', ';', '.', '. Next sentence', '\n']) assert.ok(hit(`${drive}\\${name}${end}`), `диск, конец пути: ${JSON.stringify(end)}`);
  // The name is a whole path segment: a longer name, a word or a pattern that mentions the folder is not a path to it.
  const clean = [
    join(drive, '%2F', name, 'Guide/start'), join(drive, '\\\\', name, 'Guide\\\\start'), join(drive, '/', name, 'Guide/x'), join('/', name, 'Guide/x'), join('\\/', name, 'Guide\\/x'), join(drive, '\\', name, '2'),
    join(name, ' of the server'), join('The ', name, ' folder is described'), join('docs/', name, 'Guide.md'), `${drive}\\Program Files`, join('/usr/local/', name.toLowerCase(), 'less'),
    // A longer name that goes on after the folder name with a hyphen or a dot, in either letter case, and with a letter of another alphabet: not the folder itself.
    ...['-guide', '-Guide', '.backup', '.Backup', '-', 'Мария', 'é', '_x', '%20Guide', '+Guide', '%20', '+', '%41'].flatMap((tail) => [join(drive, '\\', name, tail), join(drive, '/', name, tail), join(drive, '\\\\', name, tail), join(drive, '%2F', name, tail)]),
    join('|\\/', name, '\\/|'),                          // the escaped form with nothing after it, as in the patterns of the tests that forbid such paths
    join('[A-Za-z]:\\\\|\\/', name, '\\/|AppData'),
  ];
  for (const text of clean) assert.equal(hit(text), false, text);
  const files = Object.fromEntries(clean.map((text, index): [string, string] => [`docs/clean-${index}.md`, `${text}\n`]));
  assert.deepEqual((await auditFiles(Object.keys(files), async (path: string) => files[path])).violations, []);
  const dirty: Readonly<Record<string, string>> = { 'data/a.json': `${JSON.stringify({ path: join(drive, '\\', name, '\\x') })}\n`, 'src/d.mjs': `const p = '${join(drive, '\\\\', name, '\\\\x')}';\n`, 'docs/e.md': `${join('%2F', name, '%2FSynthetic')}\n` };
  const found = await auditFiles(Object.keys(dirty), async (path: string) => dirty[path]);
  for (const path of Object.keys(dirty)) assert.ok(found.violations.some((line) => line.startsWith(`${path}:1: private marker`)), path);
});

test('аудит меток требований и тестов: метка в комментарии, заголовке теста и начале сообщения отвергается в любом алфавите; технические названия и обычные значения проходят; исключения узкие', async () => {
  const join = (...parts: string[]) => parts.join('');
  // Labels are built from fragments so that this file holds none: two Latin ones, a three-letter one, one with digits only, a Cyrillic one.
  const labels: readonly [string, string, string, string, string, string, string, string, string] = [join('T', '-LEAK'), join('R', '-', 'DER'), join('AB', '-12'), join('ABC', '-X'), join('Я', '-5'), join('ТЗ', '-7'), join('AB', '-CDE', '-FGH'), join('Q', '-ZZ', '-YY', '-X1'), join('Я', '-АБВ', '-ГД')];
  const bad: string[] = [];
  for (const [index, label] of labels.entries()) {
    bad.push(`// ${label}: the key is not shown\n`, `  // ${label} the key is not shown\n`, `/**\n * ${label}: the key is not shown\n */\n`, `/* ${label} */ const a = 1;\n`,
      `const a = 1; // ${label}: trailing\n`, `test('${label}: the key is not shown', () => {});\n`, `  test(\`${label} the key is not shown\`, () => {});\n`,
      `test(\`\${name}: ${label} the key is not shown\`, () => {});\n`, `  it("${label} the key is not shown", () => {});\n`, `assert.equal(a, b, '${label}: the key is not shown');\n`,
      `throw new Error(\`\${x} ${label}: wrong\`);\n`);
    if (index === 0) bad.push(`// (see ${label})\n`, `// codes: UTF-16 and ${label}\n`);
  }
  const files = Object.fromEntries(bad.map((text, index): [string, string] => [`test/bad-${index}.mjs`, text]));
  const found = await auditFiles(Object.keys(files), async (path: string) => files[path]);
  for (const path of Object.keys(files)) assert.ok(found.violations.some((line) => line.startsWith(`${path}:`) && line.includes(': requirement or test label in a')), `${path}: ${files[path]}`);
  // Documentation prose is not code: the rule is for code, tests and scripts.
  assert.deepEqual((await auditFiles(['docs/x.md'], async () => `${labels[2]} in prose\n`)).violations, []);
  // The report names the place, never the label.
  assert.ok(found.violations.every((line) => labels.every((label) => !line.includes(label))));
  const good = [
    '// UTF-8, UTF-16, UTF-16LE, UTF-16BE and UTF-32 are encodings; SHA-1, SHA-256 and SHA-512 are digests; JSON-RPC and SOAP-ENV are protocol names; [A-Z] and A-F are ranges\n',
    "test('UTF-16 and SHA-256 of the text, JSON-RPC framing, SOAP-ENV prefix', () => {});\n",
    "const fixture = { system: 'SYS-1', bio: 'BIO-1', key: 'KEY-A', text: 'QU-D' };\n",
    "assert.equal(code, 'CODE-999');\n",
    "assert.equal(a, b, 'the code CODE-999 is echoed');\n",
    "const re = /^[A-Z]-[A-Z0-9]+$/; const x = a - b; const y = ['A-1'];\n",
    "const SDK = 'SDK-2026';\n",
    '// the lower-case token wire-ok marks success; the date 2026-09 and a name x-y-1 are not labels\n',
    "process.stdout.write('wire-ok ' + n);\n",
    // Numbered standards are cited by their number; a character range of a pattern is not a label either.
    '// the dates follow ISO-8601 and the text is ISO-8859-1; see RFC-2616, IEEE-754 and ECMA-262; the class is A-Z0-9\n',
    "test('ISO-8601 dates and RFC-2616 headers are parsed', () => {});\n",
  ];
  const clean = Object.fromEntries(good.map((text, index): [string, string] => [`test/ok-${index}.mjs`, text]));
  assert.deepEqual((await auditFiles(Object.keys(clean), async (path: string) => clean[path])).violations, []);
  // A word that merely starts like a standard is still a label; the allowed names match whole tokens only.
  for (const text of [join('// UTF', '-1X: x\n'), join('// SHA', '-2FA text\n'), join('// JSON', '-RPC2 text\n'), join('// SOAP', '-ENVX text\n'), join('// UTF', '-16LEX text\n')]) {
    assert.ok((await auditFiles(['test/p.mjs'], async () => text)).violations.some((line) => line.includes('requirement or test label')), text);
  }
  // The tokens are checked one by one: an allowed name next to a label does not hide it (checked above with the comment that lists an encoding and a label).
  // Exceptions are narrow and explained: the path exists, the anchor is literally in a line of it, there is a reason.
  for (const [where, anchor, reason] of LABEL_EXCEPTIONS as readonly LabelException[]) {
    assert.match(where, /^(?:src|test|acceptance|scripts)\//, where);
    assert.ok(typeof reason === 'string' && reason.length >= 40, `${where}: причина`);
    assert.ok(anchor.length >= 6, `${where}: якорь слишком короткий`);
    assert.ok((await read(where)).includes(anchor), `${where}: якорь исключения не найден в файле`);
  }
  // An exception cuts out its anchor only: a label elsewhere on the line is still reported.
  // `labelHits` still has the type its untyped source gives it (the exceptions default `[]` is inferred as `never[]`): the call is typed by what the test passes.
  assert.deepEqual((labelHits as LabelHitsWithExceptions)(join('// ', labels[0], ' anchor text'), ['anchor text']), ['comment']);
  assert.deepEqual((labelHits as LabelHitsWithExceptions)(join('// ', labels[0], ' anchor text'), [join(labels[0], ' anchor text')]), []);
});

test('аудит меток, сканер по токенам: заголовок теста на следующей строке, многострочный блочный комментарий без звёздочек, литерал после закрытого комментария и знаки комментария внутри литерала; сообщение аудита не содержит метки', async () => {
  const join = (...parts: string[]) => parts.join('');
  const label = join('AB', '-CDE', '-FGH'), other = join('Я', '-5');
  const kinds = (text: string) => labelFindings(text).map(({ line, kind }) => `${line}:${kind}`);
  // A title on a line of its own, after the call, after a comment, with a modifier, for the three callees and a template literal.
  assert.deepEqual(kinds(`test(\n  '${label}: the key is not shown',\n  async () => {});\n`), ['2:test title']);
  assert.deepEqual(kinds(`describe(\n\n  \`group ${label} text\`, () => {});\n`), ['3:test title']);
  assert.deepEqual(kinds(`it.only( /* the title follows */\n  "${other} title", () => {});\n`), ['2:test title']);
  assert.deepEqual(kinds(`test.skip (\n // note\n 'plain title ${label}', () => {});\n`), ['3:test title']);
  assert.deepEqual(kinds(`test(\`\${name}:\n  ${label} title\`, () => {});\n`), ['2:test title']);
  // A block comment on several lines, without a leading star on its lines; the line of the label is reported.
  assert.deepEqual(kinds(`/*\n  first line\n  ${label} third line\n*/\nconst a = 1;\n`), ['3:comment']);
  assert.deepEqual(kinds(`const a = 1; /* start\n  ${other} next */ const b = 2;\n`), ['2:comment']);
  // A literal after a closed block comment on the same line is a literal: the label at its start is a message, the label inside it is no comment at all.
  assert.deepEqual(kinds(`/* note */ const m = '${label}: after the comment';\n`), ['1:message']);
  assert.deepEqual(kinds(`/* note */ const m = 'text ${label} inside';\n`), []);
  assert.deepEqual(kinds(`const m = /* note */ \`text ${label} inside\`;\n`), []);
  // Comment marks inside literals and regular expressions do not open a comment; a real comment after them does.
  assert.deepEqual(kinds(`const url = 'http://host/${label}'; const re = /a\\/\\/${label}/;\n`), []);
  assert.deepEqual(kinds(`const url = 'http://host'; // ${label} after\n`), ['1:comment']);
  assert.deepEqual(kinds(`const t = \`a \${ '/* ' + x } ${label} b\`;\nconst c = 1; // ${other}\n`), ['2:comment']);
  // The first argument of the call is the title; a label in another argument or in an ordinary string in the body is not.
  assert.deepEqual(kinds(`test('plain title', () => { run('inside ${label} text'); });\n`), []);
  // The audit names the place and never the label, on every line.
  const files: Readonly<Record<string, string>> = { 'test/a.mjs': `test(\n  '${label}: shown',\n  () => {});\n`, 'test/b.mjs': `/*\n ${other} a\n*/\n` };
  const found = await auditFiles(Object.keys(files), async (path: string) => files[path]);
  assert.deepEqual(found.violations.map((line) => line.split(':').slice(0, 2).join(':')), ['test/a.mjs:2', 'test/b.mjs:2']);
  assert.ok(found.violations.every((line) => !line.includes(label) && !line.includes(other)));
});

test('аудит дерева: ссылка и junction отклоняются по имени и не открываются; содержимое за ссылкой не читается; обычные файлы и папки проходят', async (t) => {
  const dir = makeTempDir('pn3-audit-links-');
  try {
    const tree = join(dir, 'tree'), outside = join(dir, 'outside');
    mkdirInside(dir, 'tree/docs');
    mkdirInside(dir, 'tree/real');
    mkdirInside(dir, 'outside');
    writeInside(dir, 'tree/docs/a.md', 'plain\n');
    writeInside(dir, 'tree/real/b.md', 'plain\n');
    // What lies behind a link would be a violation if the audit followed it.
    writeInside(dir, 'outside/leak.md', `${['SDK', '_PN3'].join('')} private\n`);
    writeInside(dir, 'outside/one.md', 'plain\n');
    const clean = await walkTree(tree);
    assert.deepEqual(clean, { files: ['docs/a.md', 'real/b.md'], links: [], other: [] });
    assert.deepEqual((await auditTree(tree)).violations, []);
    // A directory link (a junction on Windows needs no privilege; a symbolic link elsewhere).
    if (!linkInside(dir, 'tree/linked', outside, 'dir', t)) throw new Error('the directory link was not created');
    const skipped: string[] = [];
    // A file symbolic link may need a privilege on Windows: when it cannot be created the case is reported as skipped, never as passed.
    linkInside(dir, 'tree/docs/file-link.md', join(outside, 'one.md'), 'file', { diagnostic: (message) => { skipped.push(message); } });
    const walked = await walkTree(tree);
    assert.deepEqual(walked.files, ['docs/a.md', 'real/b.md'], 'за ссылкой ничего не перечислено');
    assert.deepEqual(walked.links, skipped.length === 0 ? ['docs/file-link.md', 'linked'] : ['linked']);
    const audit = await auditTree(tree);
    assert.ok(audit.violations.some((line) => line.startsWith('linked: symbolic link or junction')), audit.violations.join('\n'));
    if (skipped.length === 0) assert.ok(audit.violations.some((line) => line.startsWith('docs/file-link.md: symbolic link or junction')));
    assert.ok(!audit.violations.some((line) => line.includes('leak.md') || line.includes('private marker')), 'содержимое за ссылкой не прочитано');
    assert.equal(audit.violations.length, skipped.length === 0 ? 2 : 1);
    for (const note of skipped) t.diagnostic(`пропущено: ${note}`);
  } finally { removeTempDir(dir); }
});

test('package.json: repository, bugs и homepage — ровно утверждённые значения; неверный URL, лишний ключ, другой тип и пропуск отвергаются', async () => {
  const { BUGS_URL, HOMEPAGE_URL, REPOSITORY_URL, packageLinkProblems }: PublicationLinks = await import(new URL('scripts/lib/publication-links.ts', root).href);
  const pkg = JSON.parse(await read('package.json'));
  assert.equal(REPOSITORY_URL, 'git+https://github.com/parsecnet3/parsecnet3-mcp.git');
  assert.deepEqual(pkg.repository, { type: 'git', url: REPOSITORY_URL });
  assert.deepEqual(pkg.bugs, { url: BUGS_URL });
  assert.equal(pkg.homepage, HOMEPAGE_URL);
  assert.deepEqual(packageLinkProblems(pkg), []);
  const good = { repository: { type: 'git', url: REPOSITORY_URL }, bugs: { url: BUGS_URL }, homepage: HOMEPAGE_URL };
  const variants = {
    'repository: адрес без git+': { repository: { type: 'git', url: 'https://github.com/parsecnet3/parsecnet3-mcp.git' } },
    'repository: адрес без .git': { repository: { type: 'git', url: 'git+https://github.com/parsecnet3/parsecnet3-mcp' } },
    'repository: чужая организация': { repository: { type: 'git', url: 'git+https://github.com/other/parsecnet3-mcp.git' } },
    'repository: другое имя': { repository: { type: 'git', url: 'git+https://github.com/parsecnet3/parsecnet3-local-mcp.git' } },
    'repository: регистр': { repository: { type: 'git', url: 'git+https://github.com/Parsecnet3/parsecnet3-mcp.git' } },
    'repository: пробел в конце': { repository: { type: 'git', url: `${REPOSITORY_URL} ` } },
    'repository: строка вместо объекта': { repository: 'github:parsecnet3/parsecnet3-mcp' },
    'repository: другой тип': { repository: { type: 'svn', url: REPOSITORY_URL } },
    'repository: лишний ключ': { repository: { type: 'git', url: REPOSITORY_URL, directory: 'x' } },
    'repository: нет': { repository: undefined },
    'bugs: неверный адрес': { bugs: { url: 'https://github.com/parsecnet3/parsecnet3-mcp/issues/' } },
    'bugs: строка вместо объекта': { bugs: BUGS_URL },
    'bugs: лишний ключ': { bugs: { url: BUGS_URL, email: 'a@example.com' } },
    'bugs: нет': { bugs: undefined },
    'homepage: без якоря': { homepage: 'https://github.com/parsecnet3/parsecnet3-mcp' },
    'homepage: чужой сайт': { homepage: 'https://example.com/' },
    'homepage: нет': { homepage: undefined },
  };
  for (const [label, patch] of Object.entries(variants)) {
    const problems = packageLinkProblems({ ...good, ...patch });
    assert.equal(problems.length, 1, `${label}: ${problems.join('; ')}`);
    assert.match(problems[0]!, /^package\.json: "(repository|bugs|homepage)" must be exactly/, label);
  }
  assert.equal(packageLinkProblems({}).length, 3);
  // The release check runs this very rule: a wrong URL in a copy of the package fails it, the real package does not.
  const source = await read('scripts/release-check.ts');
  assert.match(source, /packageLinkProblems\(pkg\)/);
  assert.doesNotMatch(source, /no "repository" field/);
});

test('публикация: обязательные файлы оформления на месте и вынесены в проверку выпуска; текстовые имена .sh и CODEOWNERS допускаются аудитом, чужие — нет', async () => {
  const release = await read('scripts/release-check.ts');
  const files = ['.github/CODEOWNERS', '.github/SUPPORT.md', '.github/release.yml', '.github/workflows/ci.yml', 'scripts/check-dco.sh'];
  for (const file of files) {
    assert.ok(release.includes(`'${file}'`), `${file}: в списке обязательных файлов`);
    assert.ok((await read(file)).length > 0, file);
  }
  assert.deepEqual((await auditFiles(['scripts/check-dco.sh', '.github/CODEOWNERS'], async () => 'x\n')).violations, []);
  const refused = await auditFiles(['scripts/tool.ps1', '.github/OWNERS', 'scripts/check-dco.sh.bak'], async () => 'x\n');
  assert.equal(refused.violations.filter((line) => line.includes('unexpected binary')).length, 3);
});

test('релизные заметки, поддержка и ссылки обращений: метки, контакты и безопасные примеры', async () => {
  const release = await read('.github/release.yml');
  for (const label of ['breaking', 'enhancement', 'bug', 'security', 'documentation', 'skip-changelog']) assert.match(release, new RegExp(`\\b${label}\\b`), label);
  assert.match(release, /exclude:\n {4}labels:\n {6}- skip-changelog\n/);
  const owners = (await read('.github/CODEOWNERS')).split('\n').filter((line) => line !== '' && !line.startsWith('#'));
  assert.deepEqual(owners, ['*  @kravenrus']);
  const config = await read('.github/ISSUE_TEMPLATE/config.yml');
  assert.match(config, /^blank_issues_enabled: false$/m);
  assert.ok(config.includes('url: https://github.com/parsecnet3/parsecnet3-mcp/security/advisories/new\n'));
  assert.ok(config.includes('url: https://github.com/parsecnet3/parsecnet3-mcp/discussions\n'));
  assert.doesNotMatch(config, /<[^>]+>|^\s*#\s*contact_links/m, 'нет заглушек и закомментированных контактов');
  const support = await read('.github/SUPPORT.md');
  assert.match(support, /## Русский/);
  for (const part of ['example.com', '203.0.113.10', 'SECURITY.md', 'security/advisories/new', '/discussions', 'not affiliated', 'не связан']) assert.ok(support.includes(part), part);
  for (const file of ['SECURITY.md', 'CONTRIBUTING.md', '.github/SUPPORT.md']) {
    const text = await read(file);
    // the address as a whole URL of the text (not a prefix of a longer address, not a part of another one)
    assert.ok((text.match(/https:\/\/[^\s)<>"'\]]+/g) ?? []).some((url) => url === 'https://github.com/parsecnet3/parsecnet3-mcp/security/advisories/new'), file);
  }
  const security = await read('SECURITY.md');
  assert.doesNotMatch(security, /enables for this repository|его включает мейнтейнер/, 'прямой канал вместо условного');
});

test('README: на месте служебного маркера — бейдж CI с адресом организации; в публичных текстах нет служебных HTML-маркеров', async () => {
  for (const file of ['README.md', 'README.ru.md']) {
    const text = await read(file);
    assert.ok(text.includes('[![CI](https://github.com/parsecnet3/parsecnet3-mcp/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/parsecnet3/parsecnet3-mcp/actions/workflows/ci.yml)'), file);
    assert.ok(text.includes('img.shields.io/badge/license-Apache--2.0'), `${file}: бейдж лицензии`);
    assert.doesNotMatch(text, /<!--\s*badges:/, file);
  }
  const { files } = await walkTree(fileURLToPath(root));
  for (const path of files.filter((name) => /\.(?:md|ya?ml|sh)$|^\.github\/CODEOWNERS$/.test(name) && !name.startsWith('docs/') && name !== '.github/PULL_REQUEST_TEMPLATE.md')) {
    assert.doesNotMatch(await read(path), /<!--/, `${path}: служебный комментарий HTML`);
  }
});

test('ci.yml: задачи hygiene и checks, push только в main, действия закреплены по SHA, hygiene — полный checkout без токена, проверка выпуска и DCO только для pull_request', async () => {
  const text = await read('.github/workflows/ci.yml');
  assert.doesNotMatch(text, /\t/, 'без табуляции');
  assert.match(text, /^on:\n {2}push:\n {4}branches: \[main\]\n {2}pull_request:\n/m);
  const jobs = text.slice(text.indexOf('\njobs:\n') + 1);
  const names = [...jobs.matchAll(/^ {2}([a-z][\w-]*):\s*$/gm)].map((match) => match[1]);
  assert.deepEqual(names, ['hygiene', 'checks']);
  const section = (name: string) => { const start = jobs.search(new RegExp(`^ {2}${name}:\\s*$`, 'm')); const next = names[names.indexOf(name) + 1]; const end = next ? jobs.search(new RegExp(`^ {2}${next}:\\s*$`, 'm')) : jobs.length; return jobs.slice(start, end); };
  const pins: Readonly<Record<string, string>> = { 'actions/checkout': '3d3c42e5aac5ba805825da76410c181273ba90b1', 'actions/setup-node': '8fccf151e3ba8038c300f83b40c8fd1e94f9c5ce' };
  const uses = [...text.matchAll(/^\s*(?:- )?uses: (\S+)@(\S+)/gm)];
  assert.equal(uses.length, 4, 'два действия в каждой из двух задач');
  for (const [, action, ref] of uses) assert.equal(pins[action!], ref, `${action}: закрепление по SHA`);
  const hygiene = section('hygiene');
  assert.match(hygiene, /^ {4}runs-on: ubuntu-latest$/m);
  assert.match(hygiene, /uses: actions\/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7\.0\.1\n {8}with:\n {10}fetch-depth: 0\n {10}persist-credentials: false\n/);
  assert.match(hygiene, /node-version: '26\.14\.0'/);
  assert.match(hygiene, /run: node scripts\/release-check\.ts --skip-tests\n/);
  assert.match(hygiene, / {8}if: github\.event_name == 'pull_request'\n {8}env:\n {10}BASE_REF: \$\{\{ github\.base_ref \}\}\n {10}HEAD_SHA: \$\{\{ github\.sha \}\}\n {8}run: bash scripts\/check-dco\.sh "origin\/\$\{BASE_REF\}" "\$\{HEAD_SHA\}"\n/);
  assert.equal((hygiene.match(/check-dco/g) ?? []).length, 1);
  // The ratchet of the typing backlog: the last step of the job, after the sign-off, for pull requests only, the references through `env` and never inside the command.
  assert.match(hygiene, /(?:^|\n) {6}- name: Typing backlog ratchet\n {8}if: github\.event_name == 'pull_request'\n {8}env:\n {10}BASE_REF: \$\{\{ github\.base_ref \}\}\n {10}HEAD_SHA: \$\{\{ github\.sha \}\}\n {8}run: node scripts\/check-backlog-ratchet\.ts "refs\/remotes\/origin\/\$\{BASE_REF\}" "\$\{HEAD_SHA\}"\n\s*$/);
  assert.doesNotMatch(hygiene, /check-backlog-ratchet\.ts "origin\//, 'the base is a full reference, never the short name that a tag can take');
  assert.equal((hygiene.match(/check-backlog-ratchet/g) ?? []).length, 1);
  assert.ok(hygiene.indexOf('check-dco.sh') < hygiene.indexOf('check-backlog-ratchet.ts'), 'the ratchet comes after the sign-off check');
  assert.equal((hygiene.match(/^ {6}- name: /gm) ?? []).length, 5, 'hygiene steps: checkout, Node.js, audit, sign-off, ratchet');
  assert.doesNotMatch(hygiene.replace(/^\s*# .*$/gm, ''), /\$\{\{ *github\.(?:base_ref|head_ref)[^}]*\}\}[^\n]*\n {8}(?:run|shell)/, 'значения веток не подставляются в команду');
  const checks = section('checks');
  assert.match(checks, /os: \[ubuntu-latest, windows-latest\]/);
  assert.match(checks, /REQUIRE_LOOPBACK_TLS: '1'/);
  for (const command of ['npm ci --ignore-scripts', 'npm run typecheck', 'npm run test', 'npm run test:acceptance', 'npm run docs:check', 'npm run release:check']) assert.match(checks, new RegExp(`run: ${command}\\s*$`, 'm'), command);
  // The packages are installed from the committed lock file without install scripts, right after Node is set up, and the types are checked before any test runs.
  assert.match(checks, /- name: Set up Node\.js\n {8}uses: [^\n]+\n {8}with:\n {10}node-version: '26\.14\.0'\n {10}package-manager-cache: false\n(?: {6}# [^\n]*\n)* {6}- name: Check the dependency policy before installing\n {8}run: node scripts\/check-dependency-policy\.ts\n {6}- name: Install the development tools from the lock file\n {8}run: npm ci --ignore-scripts\n {6}- name: Check the types\n {8}run: npm run typecheck\n {6}- name: Run tests\n/);
  assert.equal((checks.match(/npm (?:ci|install)\b/g) ?? []).length, 1, 'одна установка, строго по lock-файлу');
  assert.doesNotMatch(checks, /npx\b/);
  // The `hygiene` job installs nothing: the release check reads the lock file as data.
  assert.doesNotMatch(hygiene, /npm (?:ci|install)\b|npx\b/);
  assert.doesNotMatch(text, /package-manager-cache: true|cache: ['"]?npm/);
  assert.doesNotMatch(checks, /fetch-depth/);
  assert.match(text, /^permissions:\n {2}contents: read\n/m);
});

test('check-dco.sh: LF, синтаксис bash; подписанный и неподписанный коммиты, слияние, неизвестная база', async (t) => {
  const { spawnSync } = await import('node:child_process');
  const script = fileURLToPath(new URL('scripts/check-dco.sh', root)).replaceAll('\\', '/');
  const text = await read('scripts/check-dco.sh');
  assert.doesNotMatch(text, /\r/, 'LF');
  assert.ok(text.startsWith('#!/usr/bin/env bash\n'));
  assert.match(text, /^set -euo pipefail$/m);
  const dir = makeTempDir('pn3-dco-');
  try {
    const env = { ...process.env, GIT_CONFIG_GLOBAL: join(dir, 'none'), GIT_CONFIG_SYSTEM: join(dir, 'none'), GIT_AUTHOR_NAME: 'Tester', GIT_AUTHOR_EMAIL: 'tester@example.com', GIT_COMMITTER_NAME: 'Tester', GIT_COMMITTER_EMAIL: 'tester@example.com' };
    const repo = join(dir, 'repo');
    const git = (...args: string[]) => spawnSync('git', ['-c', 'commit.gpgsign=false', ...args], { cwd: repo, encoding: 'utf8', env });
    const bash = findBash();
    const dco = (...args: string[]) => spawnSync(bash ?? 'bash', [script, ...args], { cwd: repo, encoding: 'utf8', env, timeout: 60000 });
    mkdirInside(dir, 'repo');
    const init = git('init', '--quiet', '-b', 'main');
    if (init.status !== 0) return skipWithReason(t, `git is not available (git init exit ${init.status})`);
    if (bash === null) return skipWithReason(t, `no working bash found (tried: ${bashCandidates().join(', ')}); the behaviour of scripts/check-dco.sh was not checked`);
    assert.equal(git('commit', '--allow-empty', '-s', '-m', 'chore: base').status, 0);
    const probe = dco('HEAD', 'HEAD');
    if (probe.error || probe.status !== 0 || !/DCO: all commits are signed off/.test(probe.stdout)) return skipWithReason(t, `bash (${bash}) cannot run scripts/check-dco.sh on a repository here: exit ${probe.status}, ${probe.error?.message ?? 'no success line in the output'}`);
    git('branch', 'base');
    // A signed commit passes.
    assert.equal(git('commit', '--allow-empty', '-s', '-m', 'fix: signed').status, 0);
    const signed = dco('base', 'HEAD');
    assert.equal(signed.status, 0, signed.stdout + signed.stderr);
    // An unsigned commit fails and is named; a following signed commit does not hide it.
    assert.equal(git('commit', '--allow-empty', '-m', 'fix: unsigned one').status, 0);
    assert.equal(git('commit', '--allow-empty', '-s', '-m', 'fix: signed again').status, 0);
    const unsigned = dco('base', 'HEAD');
    assert.equal(unsigned.status, 1, unsigned.stdout + unsigned.stderr);
    assert.match(unsigned.stdout, /missing or invalid Signed-off-by: [0-9a-f]+ fix: unsigned one/);
    assert.doesNotMatch(unsigned.stdout, /signed again/);
    // A line that merely mentions the words, or has no address, is not a sign-off.
    assert.equal(git('checkout', '--quiet', '-b', 'fakes', 'base').status, 0);
    assert.equal(git('commit', '--allow-empty', '-m', 'fix: x\n\nSigned-off-by: nobody').status, 0);
    assert.equal(dco('base', 'HEAD').status, 1, 'строка без адреса не подпись');
    assert.equal(git('commit', '--allow-empty', '-m', 'fix: y\n\nsee Signed-off-by: A <a@example.com> above').status, 0);
    assert.equal(dco('base', 'HEAD').status, 1);
    // An unsigned merge commit is skipped; the commits it brings are checked.
    assert.equal(git('checkout', '--quiet', '-b', 'merging', 'base').status, 0);
    assert.equal(git('commit', '--allow-empty', '-s', '-m', 'fix: side').status, 0);
    assert.equal(git('checkout', '--quiet', '-b', 'trunk', 'base').status, 0);
    assert.equal(git('commit', '--allow-empty', '-s', '-m', 'fix: trunk').status, 0);
    assert.equal(git('merge', '--no-ff', '--no-edit', '-m', 'Merge side', 'merging').status, 0);
    const merged = dco('base', 'HEAD');
    assert.equal(merged.status, 0, merged.stdout + merged.stderr);
    // A range that cannot be resolved is a failure, never a pass: unknown base, unknown head, empty argument.
    for (const args of [['origin/missing', 'HEAD'], ['base', 'nothing-here'], ['', 'HEAD'], ['--all', 'HEAD']]) {
      const result = dco(...args);
      assert.notEqual(result.status, 0, args.join(' '));
      assert.doesNotMatch(result.stdout, /all commits are signed off/);
    }
    assert.equal(dco('base', 'HEAD').status, 0, 'повторный запуск даёт тот же исход');
  } finally { removeTempDir(dir); }
});

/** Places where a bash may live: the usual folders of Git for Windows first (a bash on PATH can be a launcher without a distribution), then the one on PATH. */
function bashCandidates(): string[] {
  const list: string[] = [];
  if (process.platform === 'win32') for (const base of [process.env.ProgramFiles, process.env['ProgramFiles(x86)'], process.env.LOCALAPPDATA && join(process.env.LOCALAPPDATA, 'Programs')]) if (base) list.push(join(base, 'Git', 'bin', 'bash.exe'));
  list.push('bash');
  return list;
}
/** The first bash that runs a command, or null. */
function findBash(): string | null {
  for (const candidate of bashCandidates()) {
    const probe = spawnProcess(candidate, ['-c', 'echo ok'], { encoding: 'utf8', timeout: 30000 });
    if (!probe.error && probe.status === 0 && probe.stdout.trim() === 'ok') return candidate;
  }
  return null;
}
/** A skipped test says why in its own line of the report. */
function skipWithReason(t: TestContext, reason: string): void { t.diagnostic(`SKIPPED: ${reason}`); t.skip(reason); }

test('check-dco.sh: отметка должна быть валидной строкой заключительного блока трейлеров; пустая отметка, адрес с пробелом, пример в теле, абзац с текстом и пустая база отвергаются; длинное сообщение и CRLF проходят', async (t) => {
  const script = fileURLToPath(new URL('scripts/check-dco.sh', root)).replaceAll('\\', '/');
  const dir = makeTempDir('pn3-dco-form-');
  try {
    const bash = findBash();
    if (bash === null) return skipWithReason(t, `no working bash found (tried: ${bashCandidates().join(', ')}); the forms of the sign-off line were not checked`);
    const env = { ...process.env, GIT_CONFIG_GLOBAL: join(dir, 'none'), GIT_CONFIG_SYSTEM: join(dir, 'none'), GIT_AUTHOR_NAME: 'Tester', GIT_AUTHOR_EMAIL: 'tester@example.com', GIT_COMMITTER_NAME: 'Tester', GIT_COMMITTER_EMAIL: 'tester@example.com' };
    const repo = join(dir, 'repo');
    mkdirInside(dir, 'repo');
    const git = (...args: string[]) => spawnProcess('git', ['-c', 'commit.gpgsign=false', ...args], { cwd: repo, encoding: 'utf8', env });
    const dco = (...args: string[]) => spawnProcess(bash, [script, ...args], { cwd: repo, encoding: 'utf8', env, timeout: 120000 });
    const init = git('init', '--quiet', '-b', 'main');
    if (init.status !== 0) return skipWithReason(t, `git is not available (git init exit ${init.status})`);
    assert.equal(git('commit', '--allow-empty', '-s', '-m', 'chore: base').status, 0);
    const probe = dco('HEAD', 'HEAD');
    if (probe.error || probe.status !== 0 || !/DCO: all commits are signed off/.test(probe.stdout)) return skipWithReason(t, `bash (${bash}) cannot run scripts/check-dco.sh on a repository here: exit ${probe.status}, ${probe.error?.message ?? 'no success line in the output'}`);
    git('branch', 'base');
    const file = join(dir, 'message.txt');
    /** One commit with exactly this message (verbatim: no clean-up of blank lines, spaces or CR) on top of `base`, then the check of that single commit. */
    const check = async (message: string) => {
      writeInside(dir, 'message.txt', message);
      assert.equal(git('checkout', '--quiet', '-B', 'case', 'base').status, 0);
      const made = git('commit', '--allow-empty', '--quiet', '--cleanup=verbatim', '-F', file);
      assert.equal(made.status, 0, made.stderr);
      return dco('base', 'HEAD');
    };
    const sign = 'Signed-off-by: Ivan <ivan@example.com>';
    const body = 'a long line of the body of the message\n'.repeat(8000);
    const good = {
      'одно слово в имени': `fix: a\n\n${sign}\n`,
      'несколько слов в имени': 'fix: a\n\nBody.\n\nSigned-off-by: Ivan Ivanovich Petrov <ivan.petrov+tag@mail.example.com>\n',
      'кириллица в имени': 'fix: a\n\nSigned-off-by: Иван Петров <ivan@example.com>\n',
      'другие трейлеры рядом': `fix: a\n\nBody.\n\nCo-authored-by: Anna B <anna@example.com>\n${sign}\nReviewed-by: Petr <petr@example.com>\n`,
      'две отметки': `fix: a\n\n${sign}\nSigned-off-by: Anna B <anna@example.com>\n`,
      'строка cherry-pick': `fix: a\n\nbody\n\n(cherry picked from commit 0123456789abcdef0123456789abcdef01234567)\n${sign}\n`,
      'продолжение строки трейлера': `fix: a\n\nCo-authored-by: Anna\n  continued <anna@example.com>\n${sign}\n`,
      'пробелы и пустые строки в конце': `fix: a\n\n${sign}   \n\n\n`,
      'CRLF': `fix: a\r\n\r\nbody\r\n\r\n${sign}\r\n`,
      'CRLF и другие трейлеры': `fix: a\r\n\r\nCo-authored-by: Anna B <anna@example.com>\r\n${sign}\r\n`,
      'длинное сообщение (около 300 КБ)': `fix: a\n\n${body}\n${sign}\n`,
      'длинное сообщение и CRLF': `fix: a\r\n\r\n${body.replaceAll('\n', '\r\n')}\r\n${sign}\r\n`,
    };
    for (const [name, message] of Object.entries(good)) {
      const result = await check(message);
      assert.equal(result.status, 0, `${name}: ${result.stdout}${result.stderr}`);
    }
    const bad = {
      'пустое имя и адрес': 'fix: a\n\nSigned-off-by:   < >\n',
      'пустой адрес': 'fix: a\n\nSigned-off-by: Ivan <>\n',
      'нет имени': 'fix: a\n\nSigned-off-by: <ivan@example.com>\n',
      'пробел в адресе': 'fix: a\n\nSigned-off-by: Ivan <iv an@example.com>\n',
      'пробел после @': 'fix: a\n\nSigned-off-by: Ivan <ivan@ example.com>\n',
      'нет домена': 'fix: a\n\nSigned-off-by: Ivan <ivan>\n',
      'два знака @': 'fix: a\n\nSigned-off-by: Ivan <a@b@example.com>\n',
      'без угловых скобок': 'fix: a\n\nSigned-off-by: Ivan ivan@example.com\n',
      'текст после адреса': `fix: a\n\n${sign} and more\n`,
      'нет пробела после двоеточия': 'fix: a\n\nSigned-off-by:Ivan <ivan@example.com>\n',
      'имя из пробельных знаков': 'fix: a\n\nSigned-off-by: \t <ivan@example.com>\n',
      'верная отметка и испорченная рядом': `fix: a\n\n${sign}\nSigned-off-by: X <>\n`,
      'пример в теле, дальше ещё текст': `fix: a\n\nExample:\n\n${sign}\n\nMore text follows.\n`,
      'пример с отступом в теле': `fix: a\n\n    ${sign}\n\nMore text.\n`,
      'абзац с текстом и отметкой': `fix: a\n\nExample of a line:\n${sign}\n`,
      'абзац после блока трейлеров': `fix: a\n\n${sign}\n\nAnd a closing remark.\n`,
      'отметка вместо заголовка': `${sign}\n`,
      'отметка сразу под заголовком без пустой строки': `fix: a\n${sign}\n`,
      'только другие трейлеры': 'fix: a\n\nCo-authored-by: Anna B <anna@example.com>\n',
      'только заголовок': 'fix: a\n',
      'ключ в нижнем регистре': 'fix: a\n\nsigned-off-by: Ivan <ivan@example.com>\n',
      'CR внутри адреса': 'fix: a\n\nSigned-off-by: Ivan <iv\ran@example.com>\n',
      'CR внутри домена при CRLF в конце строк': 'fix: a\r\n\r\nSigned-off-by: Ivan <ivan@exam\rple.com>\r\n',
      'CR внутри имени при CRLF в конце строк': 'fix: a\r\n\r\nSigned-off-by: Iv\ran <ivan@example.com>\r\n',
      'CR между именем и адресом': 'fix: a\r\n\r\nSigned-off-by: Ivan\r<ivan@example.com>\r\n',
      'длинное сообщение, отметка испорчена': `fix: a\n\n${body}\nSigned-off-by: Ivan <>\n`,
      'длинное сообщение, отметки нет': `fix: a\n\n${body}`,
    };
    for (const [name, message] of Object.entries(bad)) {
      const result = await check(message);
      assert.equal(result.status, 1, `${name}: ${result.stdout}${result.stderr}`);
      assert.match(result.stdout, /missing or invalid Signed-off-by: [0-9a-f]+ /, name);
    }
    // An argument that is not passed takes the default; an argument passed empty is an error (code 2), never a default and never a pass.
    assert.equal((await check(`fix: a\n\n${sign}\n`)).status, 0);
    assert.equal(dco('base').status, 0, 'голова по умолчанию — HEAD');
    for (const args of [['', 'HEAD'], ['base', ''], [''], ['', ''], [], ['base', 'HEAD', 'extra'], ['--all', 'HEAD'], ['-x'], ['origin/missing', 'HEAD']]) {
      const result = dco(...args);
      assert.equal(result.status, 2, `${JSON.stringify(args)}: ${result.stdout}${result.stderr}`);
      assert.doesNotMatch(result.stdout, /all commits are signed off/);
      assert.notEqual(result.stderr.trim(), '', `${JSON.stringify(args)}: причина названа`);
    }
  } finally { removeTempDir(dir); }
});

test('адреса репозитория: приватный канал в английской и русской частях, config.yml, SUPPORT, бейджи README и чужой адрес — по отрицательному примеру на каждый случай; реальное дерево проходит', async () => {
  const { ADVISORY_URL, APPROVED_URLS, CI_BADGE, DISCUSSIONS_URL, publicationLinkProblems }: PublicationLinks = await import(new URL('scripts/lib/publication-links.ts', root).href);
  const { files } = await walkTree(fileURLToPath(root));
  // `!` on `originals[...]` below: every path read is a file of the real tree (read just above); a missing one would be a TypeError, as before.
  const originals: Readonly<Record<string, string>> = Object.fromEntries(await Promise.all(files.filter(isTextPath).map(async (path: string): Promise<[string, string]> => [path, await read(path)])));
  const run = (patch: Readonly<Record<string, string | undefined>>) => { const map: Record<string, string | undefined> = { ...originals, ...patch }; for (const key of Object.keys(map)) if (map[key] === undefined) delete map[key]; return publicationLinkProblems(Object.keys(map), async (path) => map[path]); };
  assert.deepEqual(await run({}), []);
  assert.equal(APPROVED_URLS.includes(ADVISORY_URL) && APPROVED_URLS.includes(DISCUSSIONS_URL), true);
  const split = (text: string) => text.indexOf('\n## Русский');
  const inPart = (path: string, part: string, transform: (text: string) => string) => { const text = originals[path]!; const at = split(text); assert.ok(at > 0, path); return { [path]: part === 'ru' ? text.slice(0, at) + transform(text.slice(at)) : transform(text.slice(0, at)) + text.slice(at) }; };
  const swapAll = (from: string, to: string) => (text: string) => { assert.ok(text.includes(from), `в части нет ${from}`); return text.split(from).join(to); };
  const wrong = 'https://github.com/parsecnet3/parsecnet3-mcp/security/advisories';
  const cases: readonly (readonly [string, Readonly<Record<string, string | undefined>>, RegExp, RegExp?])[] = [
    ['SECURITY.md, подменена только русская ссылка', inPart('SECURITY.md', 'ru', swapAll(ADVISORY_URL, wrong)), /SECURITY\.md: the Russian part must hold the address .*advisories\/new/, /SECURITY\.md: the English part/],
    ['SECURITY.md, подменена только английская ссылка', inPart('SECURITY.md', 'en', swapAll(ADVISORY_URL, wrong)), /SECURITY\.md: the English part must hold/, /SECURITY\.md: the Russian part/],
    ['CONTRIBUTING.md, русская ссылка на приватный приём', inPart('CONTRIBUTING.md', 'ru', swapAll(ADVISORY_URL, `${ADVISORY_URL}/`)), /CONTRIBUTING\.md: the Russian part must hold the address .*advisories\/new/, /CONTRIBUTING\.md: the English part/],
    ['CONTRIBUTING.md, английская ссылка на Discussions', inPart('CONTRIBUTING.md', 'en', swapAll(DISCUSSIONS_URL, 'https://github.com/parsecnet3/parsecnet3-mcp/discussion')), /CONTRIBUTING\.md: the English part must hold the address .*discussions/, /CONTRIBUTING\.md: the Russian part/],
    ['SUPPORT.md, русская ссылка заменена', inPart('.github/SUPPORT.md', 'ru', swapAll(ADVISORY_URL, 'https://github.com/parsecnet3/parsecnet3-mcp/security/policy')), /SUPPORT\.md: the Russian part must hold the address .*advisories\/new/, /SUPPORT\.md: the English part/],
    ['config.yml, подменён адрес приватного приёма', { '.github/ISSUE_TEMPLATE/config.yml': swapAll(ADVISORY_URL, 'https://example.com/report')(originals['.github/ISSUE_TEMPLATE/config.yml']!) }, /config\.yml: the contact links must be exactly/],
    ['config.yml, подменён адрес обсуждений на другой адрес организации', { '.github/ISSUE_TEMPLATE/config.yml': swapAll(DISCUSSIONS_URL, 'https://github.com/parsecnet3/other/discussions')(originals['.github/ISSUE_TEMPLATE/config.yml']!) }, /config\.yml: the contact links must be exactly/],
    ['config.yml, третья ссылка', { '.github/ISSUE_TEMPLATE/config.yml': `${originals['.github/ISSUE_TEMPLATE/config.yml']}  - name: Extra\n    url: https://example.com/extra\n    about: x\n` }, /config\.yml: the contact links must be exactly/],
    ['config.yml, пустые issue разрешены', { '.github/ISSUE_TEMPLATE/config.yml': originals['.github/ISSUE_TEMPLATE/config.yml']!.replace('blank_issues_enabled: false', 'blank_issues_enabled: true') }, /config\.yml: blank_issues_enabled must be false/],
    ['config.yml, файла нет', { '.github/ISSUE_TEMPLATE/config.yml': undefined }, /config\.yml: missing/],
    ['SUPPORT.md, файла нет', { '.github/SUPPORT.md': undefined }, /SUPPORT\.md: missing/],
    ['README.ru.md, бейдж на другую ветку', { 'README.ru.md': swapAll('badge.svg?branch=main', 'badge.svg?branch=dev')(originals['README.ru.md']!) }, /README\.ru\.md: the CI badge line must be exactly/],
    ['README.md, бейдж убран', { 'README.md': originals['README.md']!.replace(CI_BADGE, '') }, /README\.md: the CI badge line must be exactly/],
    ['SECURITY.md, нет русской части', { 'SECURITY.md': originals['SECURITY.md']!.replace('\n## Русский', '\n## Russian') }, /SECURITY\.md: no Russian part/],
    ['чужой адрес организации в документации', { 'docs/en/index.md': `${originals['docs/en/index.md']}\nSee https://github.com/parsecnet3/other-repo for details.\n` }, /docs\/en\/index\.md:\d+: address https:\/\/github\.com\/parsecnet3\/other-repo is not one of/],
    ['похожая организация', { 'docs/ru/index.md': `${originals['docs/ru/index.md']}\nhttps://github.com/parsecnet3-evil/x\n` }, /docs\/ru\/index\.md:\d+: address https:\/\/github\.com\/parsecnet3-evil\/x is not/],
    ['адрес без схемы', { 'docs/en/index.md': `${originals['docs/en/index.md']}\ngithub.com/parsecnet3/parsecnet3-mcp/security/advisories/new\n` }, /docs\/en\/index\.md:\d+: address github\.com\/parsecnet3\/parsecnet3-mcp\/security\/advisories\/new is not/],
    ['схема http', { 'docs/en/index.md': `${originals['docs/en/index.md']}\nhttp://github.com/parsecnet3/parsecnet3-mcp/discussions\n` }, /address http:\/\/github\.com\/parsecnet3\/parsecnet3-mcp\/discussions is not/],
    ['другой регистр', { 'docs/en/index.md': `${originals['docs/en/index.md']}\nhttps://github.com/Parsecnet3/parsecnet3-mcp/discussions\n` }, /address https:\/\/github\.com\/Parsecnet3\/parsecnet3-mcp\/discussions is not/],
    ['хвостовая косая черта', { 'docs/en/index.md': `${originals['docs/en/index.md']}\n[x](https://github.com/parsecnet3/parsecnet3-mcp/discussions/)\n` }, /address https:\/\/github\.com\/parsecnet3\/parsecnet3-mcp\/discussions\/ is not/],
    ['чужой адрес в package.json', { 'package.json': originals['package.json']!.replace('/issues"', '/issues/1"') }, /package\.json:\d+: address .*issues\/1 is not/],
  ];
  for (const [name, patch, expected, absent] of cases) {
    const problems = await run(patch);
    assert.ok(problems.some((line) => expected.test(line)), `${name}: ${problems.join(' | ') || 'нет замечаний'}`);
    if (absent) assert.ok(!problems.some((line) => absent.test(line)), `${name}: лишнее замечание ${absent}`);
  }
  // A sentence that ends with an address is not part of it, and the code areas (tests list wrong addresses on purpose) are not scanned.
  assert.deepEqual(await run({ 'docs/en/index.md': `${originals['docs/en/index.md']}\nSee ${ADVISORY_URL}.\n(${DISCUSSIONS_URL}), and "${ADVISORY_URL}".\n` }), []);
  assert.deepEqual(await run({ 'test/x.mjs': 'const u = "https://github.com/other/x"; const v = "https://github.com/parsecnet3/wrong";\n' }), []);
});

test('release:check --skip-tests (задача hygiene) находит подмену русской ссылки на приватный приём и правку config.yml в копии дерева', async () => {
  const { spawnSync } = await import('node:child_process');
  const { ADVISORY_URL }: PublicationLinks = await import(new URL('scripts/lib/publication-links.ts', root).href);
  const { copyRegularFiles, listWorkTreeFiles, makeTempDir, removeTempDir, writeInside } = await import('./helpers/temp-tree.ts');
  const dir = makeTempDir('pn3-links-');
  try {
    const tree = dir;
    // Копия — только обычные файлы: отслеживаемые (режимы индекса 100644/100755, ссылка 120000 — отказ) и неотслеженные неигнорируемые (новая правка разработчика меняет то, что считает проверка выпуска, поэтому без
    // них честная незакоммиченная работа не проходила бы). Каждый сегмент пути проверяется на ссылку и junction, даже внутри дерева; игнорируемые локальные файлы (`.env.local`, `data/`, `.local/`) не копируются.
    copyRegularFiles(tree, fileURLToPath(root), listWorkTreeFiles(fileURLToPath(root)));
    const run = () => spawnSync(process.execPath, ['scripts/release-check.ts', '--skip-tests'], { cwd: tree, encoding: 'utf8', timeout: 600000 });
    const clean = run();
    assert.equal(clean.status, 0, clean.stdout + clean.stderr);
    assert.match(clean.stdout, /PASS {2}public repository links/);
    const security = await readFile(join(tree, 'SECURITY.md'), 'utf8');
    const at = security.indexOf('\n## Русский');
    writeInside(tree, 'SECURITY.md', security.slice(0, at) + security.slice(at).split(ADVISORY_URL).join('https://github.com/parsecnet3/parsecnet3-mcp/security/advisories'));
    const changed = run();
    assert.equal(changed.status, 1, changed.stdout + changed.stderr);
    assert.match(changed.stdout, /FAIL {2}public repository links/);
    assert.match(changed.stdout, /SECURITY\.md: the Russian part must hold the address/);
    writeInside(tree, 'SECURITY.md', security);
    const config = await readFile(join(tree, '.github/ISSUE_TEMPLATE/config.yml'), 'utf8');
    writeInside(tree, '.github/ISSUE_TEMPLATE/config.yml', config.split(ADVISORY_URL).join('https://example.com/report'));
    const edited = run();
    assert.equal(edited.status, 1, edited.stdout + edited.stderr);
    assert.match(edited.stdout, /config\.yml: the contact links must be exactly/);
  } finally { removeTempDir(dir); }
});

test('адреса репозитория: шлюз проверяет цели ссылок и структуру config.yml, а не наличие строки; по случаю на каждую форму ссылки и записи ключа', async () => {
  const { ADVISORY_URL, DISCUSSIONS_URL, linkTargets, parseIssueConfig, publicationLinkProblems }: PublicationLinks = await import(new URL('scripts/lib/publication-links.ts', root).href);
  const { files } = await walkTree(fileURLToPath(root));
  // `!` on `originals[...]` below: every path read is a file of the real tree (read just above); a missing one would be a TypeError, as before.
  const originals: Readonly<Record<string, string>> = Object.fromEntries(await Promise.all(files.filter(isTextPath).map(async (path: string): Promise<[string, string]> => [path, await read(path)])));
  const run = (patch: Readonly<Record<string, string | undefined>>) => { const map: Record<string, string | undefined> = { ...originals, ...patch }; return publicationLinkProblems(Object.keys(map), async (path) => map[path]); };
  const CONFIG = '.github/ISSUE_TEMPLATE/config.yml';
  const config = originals[CONFIG]!;
  const inRussian = (path: string, transform: (text: string) => string) => { const text = originals[path]!; const at = text.indexOf('\n## Русский'); assert.ok(at > 0, path); return { [path]: text.slice(0, at) + transform(text.slice(at)) }; };
  const SECURITY_LINK = new RegExp(`\\[[^\\]]*\\]\\(${ADVISORY_URL.replaceAll('.', '\\.')}\\)`);
  /** The Russian link to the private report is taken out of the text and replaced by `markup`; the approved address stays only as plain text. */
  const replaced = (markup: string, tail = '') => inRussian('SECURITY.md', (part) => { assert.match(part, SECURITY_LINK); return `${part.replace(SECURITY_LINK, markup)}\nПлоский текст: ${ADVISORY_URL}\n${tail}`; });
  const elsewhere = 'https://example.com/report';

  // The link targets of every form are read; code, comments and plain text are not links.
  const sample = [
    `[a](${ADVISORY_URL}) ![b](x.png) [c](<${DISCUSSIONS_URL}> "title") <https://example.com/auto>`,
    `[ref]: ${ADVISORY_URL}`, '<a href="https://example.com/h">h</a> <img src=\'https://example.com/s\'>', '`[no](https://example.com/code)`', '```', '[no](https://example.com/fence)', '```', '<!-- [no](https://example.com/comment) -->', `Plain ${ADVISORY_URL}`,
  ].join('\n');
  assert.deepEqual([...new Set(linkTargets(sample).map((link) => link.target))].sort(), [ADVISORY_URL, DISCUSSIONS_URL, 'https://example.com/auto', 'https://example.com/h', 'https://example.com/s', 'x.png'].sort());

  // Reproduced cases: the Russian link redirected while the approved address stays as plain text; a third contact whose key is quoted.
  const redirected = await run(replaced(`[откройте](${elsewhere})`));
  assert.ok(redirected.some((line) => /SECURITY\.md: the Russian part must hold the address .*advisories\/new as the target of a link/.test(line)), redirected.join(' | '));
  assert.ok(!redirected.some((line) => /the English part/.test(line)));
  for (const key of ['"url"', "'url'", 'url', '"url" ']) {
    const third = await run({ [CONFIG]: `${config}  - name: Extra\n    ${key}: ${elsewhere}\n    about: x\n` });
    assert.ok(third.some((line) => /config\.yml: the contact links must be exactly/.test(line)), `${key}: ${third.join(' | ') || 'нет замечаний'}`);
  }
  // Other forms of a redirected link: a reference definition, an HTML attribute (both quotes), a link in a code block, in a comment.
  const forms = {
    'ссылка-определение': replaced('[откройте][report]', `[report]: ${elsewhere}\n`),
    'HTML href в двойных кавычках': replaced(`<a href="${elsewhere}">откройте</a>`),
    'HTML href в одинарных кавычках': replaced(`<a href='${elsewhere}'>откройте</a>`),
    'HTML href без кавычек': replaced(`<a href=${elsewhere}>откройте</a>`),
    'автоссылка на другой адрес': replaced(`<${elsewhere}>`),
    'ссылка только в блоке кода': replaced(`[откройте](${elsewhere})`, `\`\`\`\n[x](${ADVISORY_URL})\n\`\`\`\n`),
    'ссылка только в комментарии': replaced(`[откройте](${elsewhere})`, `<!-- [x](${ADVISORY_URL}) -->\n`),
    'ссылка только в коде строки': replaced(`[откройте](${elsewhere})`, `\`[x](${ADVISORY_URL})\`\n`),
  };
  for (const [name, patch] of Object.entries(forms)) {
    const problems = await run(patch);
    assert.ok(problems.some((line) => /SECURITY\.md: the Russian part must hold the address/.test(line)), `${name}: ${problems.join(' | ') || 'нет замечаний'}`);
  }
  // A target of the organisation outside the list is an error in every form, also where the text scan would see a longer or different string.
  for (const [name, target] of [['адрес организации в целях', 'https://github.com/parsecnet3/other'], ['кодированный адрес', 'https://github.com/%70arsecnet3/parsecnet3-mcp/issues/1'], ['без схемы', '//github.com/parsecnet3/other']]) {
    const problems = await run({ 'docs/en/index.md': `${originals['docs/en/index.md']}\n[x](${target})\n<a href="${target}">y</a>\n` });
    assert.ok(problems.some((line) => /docs\/en\/index\.md:\d+: link target .* is not one of the approved/.test(line)), `${name}: ${problems.join(' | ') || 'нет замечаний'}`);
  }
  // The same links written in the other accepted forms pass.
  const accepted = {
    'автоссылка': replaced(`<${ADVISORY_URL}>`),
    'ссылка в угловых скобках с заголовком': replaced(`[откройте](<${ADVISORY_URL}> "title")`),
    'ссылка-определение': replaced('[откройте][report]', `[report]: ${ADVISORY_URL}\n`),
    'HTML href': replaced(`<a href="${ADVISORY_URL}">откройте</a>`),
  };
  for (const [name, patch] of Object.entries(accepted)) assert.deepEqual(await run(patch), [], name);

  // The issue chooser is read as a structure. Quoted and bare keys are read alike; the two contacts are exactly the approved addresses.
  const parsedReal = parseIssueConfig(config);
  assert.deepEqual(parsedReal.errors, []);
  assert.equal(parsedReal.blank, 'false');
  assert.deepEqual(parsedReal.contacts.map((contact) => contact.url), [ADVISORY_URL, DISCUSSIONS_URL]);
  const quoted = `"blank_issues_enabled": false\n'contact_links':\n  - "name": 'A'\n    'url': "${ADVISORY_URL}"\n    about: B # comment\n  - name: C\n    url: ${DISCUSSIONS_URL}\n    "about": 'D'\n`;
  assert.deepEqual(await run({ [CONFIG]: quoted }), []);
  assert.deepEqual(await run({ [CONFIG]: `# a comment\n\n${quoted}` }), []);
  const bad: Readonly<Record<string, string>> = {
    'ключ url в одинарных кавычках, адрес чужой': quoted.replace(`url: ${DISCUSSIONS_URL}`, `'url': ${elsewhere}`),
    'поток вместо блока': `blank_issues_enabled: false\ncontact_links: [{name: a, url: ${ADVISORY_URL}, about: b}, {name: c, url: ${DISCUSSIONS_URL}, about: d}]\n`,
    'якорь': quoted.replace(`"${ADVISORY_URL}"`, `&u ${ADVISORY_URL}`),
    'псевдоним': quoted.replace(`url: ${DISCUSSIONS_URL}`, 'url: *u'),
    'тег': quoted.replace(`"${ADVISORY_URL}"`, `!!str ${ADVISORY_URL}`),
    'табуляция': quoted.replace('    about: B', '\tabout: B'),
    'неизвестный ключ верхнего уровня': `extra: 1\n${quoted}`,
    'неизвестный ключ контакта': quoted.replace('    about: B', '    note: B\n    about: B'),
    'повтор ключа в контакте': quoted.replace('    about: B', `    url: ${ADVISORY_URL}\n    about: B`),
    'повтор ключа верхнего уровня': `${quoted}blank_issues_enabled: false\n`,
    'блочный скаляр': quoted.replace('about: B # comment', 'about: |\n      B'),
    'нет about': quoted.replace('    about: B # comment\n', ''),
    'нет contact_links': 'blank_issues_enabled: false\n',
    'нет blank_issues_enabled': quoted.split('\n').slice(1).join('\n'),
    'неверный отступ ключа': quoted.replace('    about: B', '   about: B'),
    'ключ без пробела после двоеточия': quoted.replace(`url: ${DISCUSSIONS_URL}`, `url:${DISCUSSIONS_URL}`),
    'значение в виде вложенного списка': quoted.replace('about: B # comment', 'about:\n      - B'),
    'пустое значение': quoted.replace('about: B # comment', 'about:'),
  };
  for (const [name, text] of Object.entries(bad)) {
    const problems = await run({ [CONFIG]: text });
    assert.ok(problems.some((line) => /config\.yml: (unrecognised structure|the contact links must be exactly)/.test(line)), `${name}: ${problems.join(' | ') || 'нет замечаний'}`);
  }
  // Which of the refusals are structural (the file is not accepted as a list of two contacts at all) and which are about the addresses.
  for (const name of ['поток вместо блока', 'якорь', 'табуляция', 'неизвестный ключ верхнего уровня', 'неизвестный ключ контакта', 'блочный скаляр', 'нет about', 'нет contact_links', 'неверный отступ ключа']) {
    assert.ok((await run({ [CONFIG]: bad[name] })).some((line) => /unrecognised structure/.test(line)), name);
  }
});
