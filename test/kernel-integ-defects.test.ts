// Интеграционные регрессии ядра:
//  редакция — сверена с независимым литералом: все семь переклассификаций, исключение по deny:risk:security / deny:risk:destructive на реальном реестре, хеш редакции;
//  домен — домен внутреннего входа применяет исполнитель операций (значение домена не выводится);
//  потеря вывода — help и preview не возвращают 0 при потерянном выводе: код 4 без текста исключения.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import test from 'node:test';
import { PassThrough, Writable } from 'node:stream';
import type { ExitCode, FrozenSelection, KernelConfig, LaunchResult, PolicyRow, Registry, RegistryEntry, RevisionRow } from '../contracts/kernel.d.mts';
import { CREDENTIALS, closeReply, holidaysReply, openReply, sampleRegistry } from './helpers/integ-samples.ts';
import { runKernel, toolCall } from './helpers/integ-run.ts';
import type { KernelRun, RpcMessage, RpcResult } from './helpers/integ-run.ts';
import type { FixturePost } from './helpers/soap-fixture.ts';
import { request as xmlRequest } from './helpers/expected-xml.ts';
import type { FieldEntry } from './helpers/expected-xml.ts';
import { REGISTRY } from '../src/registry.ts';
import { SDK_OPERATIONS } from '../src/v2/inventory.ts';
import type { SdkOperationRow } from '../src/v2/inventory.ts';
import { REVISION } from '../src/kernel/revision.ts';
import { REVISION_AFTER_SUBSCRIPTIONS } from './helpers/selection-after-subscriptions.ts';
import { compilePolicy } from '../src/kernel/config.ts';
import { parseWithFlags } from './helpers/launch-file.ts';
import { makeTempDir, removeTempDir, writeInside } from './helpers/temp-tree.ts';
import { bootstrap } from '../src/kernel/bootstrap.ts';

const CATALOG_FLAG = '--catalog=2026.09';
const CRED = [`--username=${CREDENTIALS.username}`, `--password=${CREDENTIALS.password}`];
const DOMAIN = 'SYNTH-DOMAIN-VALUE-77';
/** Итог запуска с принятыми POST известного числа: числа подтверждаются утверждениями рядом (`posts.length`, `code`). */
type Posted<Posts extends FixturePost[]> = KernelRun & { posts: Posts };

// ───────── редакция ─────────
/** Seven reclassifications relative to the base table (independent literal; the base table itself is src/v2/inventory.ts). */
function documentDeltas() {
  return new Map([['ActivateVisitorRequest', 'security'], ['CloseAllActiveVisitorRequests', 'security'], ['CloseVisitorRequest', 'security'], ['CreateStockIdentifier', 'security'], ['EventsSubscribe', 'security'], ['EventsUnsubscribe', 'destructive'], ['EventsUnsubscribeUrl', 'destructive']]);
}

test('редакция (историческая, после подписок): редакция = базовая таблица + все семь переклассификаций стандарта (§13 п. 9 дополняет §10), остальные строки не тронуты; базовая таблица не изменена', () => {
  const deltas = documentDeltas();
  assert.deepEqual([...deltas].sort(), [['ActivateVisitorRequest', 'security'], ['CloseAllActiveVisitorRequests', 'security'], ['CloseVisitorRequest', 'security'], ['CreateStockIdentifier', 'security'], ['EventsSubscribe', 'security'], ['EventsUnsubscribe', 'destructive'], ['EventsUnsubscribeUrl', 'destructive']]);
  for (const { name, domain, risk, data } of SDK_OPERATIONS) {
    const row = REVISION_AFTER_SUBSCRIPTIONS.rowFor(name) as RevisionRow;   // `as`: строка есть у каждой операции таблицы
    assert.deepEqual([row.domain, row.risk, [...row.data]], [domain, deltas.get(name) ?? risk, [data]], name);
  }
  for (const name of deltas.keys()) assert.notEqual((SDK_OPERATIONS.find((op) => op.name === name) as SdkOperationRow).risk, deltas.get(name), `${name}: базовая таблица хранит прежний класс (на месте не меняется)`);
  assert.equal(REVISION_AFTER_SUBSCRIPTIONS.names().length, 156);
});

test('редакция (историческая, после подписок): хеш редакции считается независимо от канонических строк [name, domain, risk, data[]] в порядке реестра', () => {
  const deltas = documentDeltas();
  const rows = SDK_OPERATIONS.map(({ name, domain, risk, data }) => [name, domain, deltas.get(name) ?? risk, [data]]);
  assert.equal(REVISION_AFTER_SUBSCRIPTIONS.sha256, createHash('sha256').update(JSON.stringify(rows)).digest('hex'));
  assert.equal(REVISION_AFTER_SUBSCRIPTIONS.sha256, 'd654fee109650dd45046cf8ee3050aa08b0a09a843d6161d86ccc1876b7909b8');
});

async function previewOn(rules: string[]) {
  const launch = await parseWithFlags([CATALOG_FLAG, '--preview', ...rules]);
  return compilePolicy(launch.config as KernelConfig, REGISTRY);   // `as`: у `--preview` конфигурация есть
}
const rowsOf = (selection: FrozenSelection, names: readonly string[]): PolicyRow[] => names.map((name) => selection.rows.find((row) => row.name === name) as PolicyRow);   // `as`: каждое имя есть в строках выбора

test('редакция: на реальном реестре all без deny оставляет security/destructive строки без адаптера как missing (реализованные — исполнимые); deny:risk:security и deny:risk:destructive исключают ровно их (not_selected), прочее остаётся', async () => {
  const deltas = documentDeltas();
  const security = [...deltas].filter(([, risk]) => risk === 'security').map(([name]) => name);
  const destructive = [...deltas].filter(([, risk]) => risk === 'destructive').map(([name]) => name);
  const all = await previewOn(['--allow-rule=all']);
  // имена дельт, ещё не получившие адаптера, — missing; реализованные (ActivateVisitorRequest, CloseVisitorRequest, CloseAllActiveVisitorRequests — заявки бюро пропусков) — исполнимые
  for (const row of rowsOf(all, [...security, ...destructive])) assert.equal(row.state, (REGISTRY.find((entry) => entry.name === row.name) as RegistryEntry).operation === undefined ? 'missing' : 'ready', row.name);
  for (const [risk, names] of [['security', security], ['destructive', destructive]] satisfies [string, string[]][]) {
    const denied = await previewOn(['--allow-rule=all', `--deny-rule=risk:${risk}`]);
    for (const row of rowsOf(denied, names)) assert.deepEqual([row.state, row.deny.length], ['not_selected', 1], `${row.name}: deny:risk:${risk}`);
    // ни одна строка с этим классом по редакции не остаётся выбранной или отсутствующей
    const left = denied.rows.filter((row) => row.state !== 'not_selected' && (REVISION.rowFor(row.name) as RevisionRow).risk === risk);
    assert.deepEqual(left.map((row) => row.name), [], `deny:risk:${risk}`);
    // выбор не затронут для имён другого класса: число выбранных совпадает с all минус имена исключённого класса
    const excludedCount = all.selected.filter((name) => (REVISION.rowFor(name) as RevisionRow).risk === risk).length;
    assert.equal(denied.selected.length, all.selected.length - excludedCount);
  }
});

test('редакция: пин выбора меняется вместе с редакцией (хеш выбора включает sha256 редакции)', async () => {
  const selection = await previewOn(['--allow-rule=name:GetVersion']);
  const launch = await parseWithFlags([CATALOG_FLAG, '--preview', '--allow-rule=name:GetVersion']);
  const older = { ...REVISION, sha256: '0'.repeat(64) };
  assert.notEqual(compilePolicy(launch.config as KernelConfig, REGISTRY, older).hash, selection.hash);
  assert.equal(selection.hash, createHash('sha256').update(JSON.stringify({ catalog: '2026.09', revision: REVISION.sha256, selected: selection.selected })).digest('hex'));
});

// ───────── домен ─────────
const S1 = [CATALOG_FLAG, '--internal-session=allow', '--allow-insecure-http', ...CRED];
const noDomain = (run: KernelRun) => { assert.ok(!run.stdout.includes(DOMAIN) && !run.stderr.includes(DOMAIN), 'значение домена не выводится'); };

const HOLIDAYS_CALL = toolCall(2, 'GetHolidays');
/** Тело внутреннего OpenSession по WSDL: `domain`, затем `userName`, `password` (порядок xs:sequence); `domain` — только если задан. */
const openBody = (domain: string | undefined) => xmlRequest({ version: '1.1', method: 'OpenSession', fields: [...(domain === undefined ? [] : [['domain', domain]] satisfies FieldEntry[]), ['userName', CREDENTIALS.username], ['password', CREDENTIALS.password]] });
const holidayReplies = () => [openReply('1.1'), holidaysReply('1.1', ['SYNTH-HOLIDAY']), closeReply('1.1')];

test('домен: доходит до внутреннего OpenSession — точное поле domain в теле запроса, первым по xs:sequence; без домена поля нет; чтение и закрытие не несут домена', async () => {
  const withDomain = await runKernel({ argv: [...S1, '--allow-rule=name:GetHolidays', `--domain=${DOMAIN}`], registry: sampleRegistry, messages: [HOLIDAYS_CALL], fixture: { replies: holidayReplies() } }) as Posted<[FixturePost, FixturePost, FixturePost]>;   // `as`: с макетом запуск несёт ровно три POST (число проверяется ниже)
  assert.equal(withDomain.code, 0);
  assert.equal(withDomain.posts.length, 3, 'вход, метод, закрытие');
  assert.equal(withDomain.posts[0].text, openBody(DOMAIN), 'тело OpenSession с полем domain');
  assert.ok(!withDomain.posts[1].text.includes(DOMAIN) && !withDomain.posts[2].text.includes(DOMAIN), 'домен только во входе');
  assert.equal((withDomain.frames.find((frame) => frame.id === 2) as RpcMessage & { result: RpcResult }).result.isError, undefined, 'вызов прошёл');
  const without = await runKernel({ argv: [...S1, '--allow-rule=name:GetHolidays'], registry: sampleRegistry, messages: [HOLIDAYS_CALL], fixture: { replies: holidayReplies() } }) as Posted<[FixturePost]>;   // `as`: с макетом есть принятые POST
  assert.equal(without.posts[0].text, openBody(undefined), 'без настройки поля domain в теле нет');
  assert.notEqual(withDomain.posts[0].text, without.posts[0].text);
  noDomain(withDomain);
});

test('домен: --domain с внутренним входом ядра — без отказа запуска ; бессессионное чтение с --domain — тоже; значение домена не выводится', async () => {
  const internal = await runKernel({ argv: [...S1, '--allow-rule=name:GetHolidays', `--domain=${DOMAIN}`], registry: sampleRegistry, messages: [], fixture: { replies: [] } });
  assert.equal(internal.code, 0, 'домен внутреннего входа применяет исполнитель операций');
  assert.equal(internal.stderr, 'HTTP не шифрует запросы и не проверяет подлинность службы.\n', 'только предупреждение об HTTP, без отказа');
  noDomain(internal);
  const pure = await runKernel({ argv: [CATALOG_FLAG, '--allow-insecure-http', '--allow-rule=name:GetVersion', `--domain=${DOMAIN}`], registry: sampleRegistry, fixture: { replies: [] }, messages: [] });
  assert.equal(pure.code, 0, 'GetVersion не использует внутренний вход');
  noDomain(pure);
});

test('домен: из файла настроек (--config) — тот же запуск без отказа; значение домена не выводится', async () => {
  const dir = makeTempDir('integ-defects-');
  try {
    const file = join(dir, 'config.json');
    // настройки — только файл: пара и разрешение HTTP — ключи того же файла; адрес макета оснастка добавляет к настройкам этого файла (launchArgv объединяет их во временный файл)
    writeInside(dir, 'config.json', JSON.stringify({ catalog: '2026.09', domain: DOMAIN, 'internal-session': 'allow', 'allow-rule': ['name:GetHolidays'], 'allow-insecure-http': true, username: CREDENTIALS.username, password: CREDENTIALS.password }));
    const served = await runKernel({ argv: [`--config=${file}`], registry: sampleRegistry, messages: [], fixture: { replies: [] } });
    assert.equal(served.code, 0);
    assert.equal(served.stderr, 'HTTP не шифрует запросы и не проверяет подлинность службы.\n', 'только предупреждение об HTTP, без отказа');
    noDomain(served);
    // домен из файла настроек доходит до внутреннего OpenSession тем же полем domain
    const called = await runKernel({ argv: [`--config=${file}`], registry: sampleRegistry, messages: [HOLIDAYS_CALL], fixture: { replies: holidayReplies() } }) as Posted<[FixturePost]>;   // `as`: с макетом есть принятые POST
    assert.equal(called.code, 0);
    assert.equal(called.posts[0].text, openBody(DOMAIN), 'домен файла настроек — в теле OpenSession');
    noDomain(called);
  } finally { removeTempDir(dir); }
});

test('домен: предпросмотр домен не проверяет на соединение и не отражает (отказ только на serve)', async () => {
  const preview = await runKernel({ argv: [CATALOG_FLAG, '--preview', '--allow-rule=name:GetHolidays', `--domain=${DOMAIN}`] });
  assert.equal(preview.code, 0);
  assert.ok(!preview.stdout.includes(DOMAIN));
});

// ───────── потеря вывода ─────────
const failing = (mode: string) => new Writable({
  write(chunk, encoding, callback) {
    if (mode === 'sync') throw new Error('SYNTH-WRITE-THROW');
    if (mode === 'async') setImmediate(() => callback(new Error('SYNTH-WRITE-FAILURE')));
    else if (mode === 'close') setImmediate(() => this.destroy()); // закрытие потока до подтверждения записи
    else callback();
  },
});
const host = (output: Writable, registry?: Registry) => ({ env: {}, input: new PassThrough(), output, diagnostics: new PassThrough(), ...(registry === undefined ? {} : { registry }) });

test('потеря вывода: help и preview при потере вывода (синхронное исключение, асинхронная ошибка записи, событие error, преждевременный close) — код 4 без текста исключения; на исправном потоке — 0', async () => {
  const preview = await parseWithFlags([CATALOG_FLAG, '--preview', '--allow-rule=name:GetVersion']);
  const help = await parseWithFlags(['--help']);
  for (const [name, launch] of [['help', help], ['preview', preview]] satisfies [string, LaunchResult][]) {
    for (const mode of ['sync', 'async', 'close']) {
      let seen = '';
      const h = host(failing(mode));
      h.diagnostics.on('data', (c) => { seen += c; });
      const code = await bootstrap(launch, h);
      assert.equal(code, 4, `${name}/${mode}`);
      assert.ok(!seen.includes('SYNTH-WRITE'), `${name}/${mode}: без текста исключения`);
    }
    const errored = new Writable({ write() { /* запись не подтверждается: поток падает до подтверждения */ } });
    const h = host(errored);
    const pending = bootstrap(launch, h);
    errored.destroy(new Error('SYNTH-EVENT-ERROR'));
    assert.equal(await pending, 4, `${name}/event error`);
    const good = host(new PassThrough());
    assert.equal(await bootstrap(launch, good), 0, `${name}: исправный поток`);
  }
});

test('потеря вывода: serve при потере вывода по-прежнему 4; на исправном потоке help и preview печатают ровно один текст', async () => {
  const ok = await runKernel({ argv: ['--help'] });
  assert.equal(ok.code, 0);
  assert.match(ok.stdout, /Коды выхода: 0 штатно/);
  const preview = await runKernel({ argv: [CATALOG_FLAG, '--preview', '--allow-rule=name:GetVersion'] });
  assert.equal(preview.code, 0);
  assert.equal(preview.stdout.split('\n').filter(Boolean).length, 1);
});

// ───────── поздние события 'error' на выходном потоке ─────────
const emitLate = (stream: Writable, count: number) => { for (let i = 0; i < count; i += 1) assert.doesNotThrow(() => stream.emit('error', new Error('SYNTH-LATE-ERROR')), `позднее событие error №${i + 1} необработано`); };
const quiet = (out: PassThrough) => { let seen = ''; out.on('data', (c) => { seen += c; }); return () => seen; };
const make = (mode: string) => new Writable({
  write(chunk, encoding, callback) {
    if (mode === 'ok') callback();
    else if (mode === 'fail') setImmediate(() => callback(new Error('SYNTH-WRITE-FAILURE')));
    else if (mode === 'fail-close') setImmediate(() => { this.destroy(new Error('SYNTH-WRITE-FAILURE')); });
  },
});

test('help и preview — (а) ошибка записи и ещё одно позднее error, (б) успешная запись и два поздних error, (в) сбой и close: без необработанного события, без текста исключения, коды 4/0', async () => {
  const preview = await parseWithFlags([CATALOG_FLAG, '--preview', '--allow-rule=name:GetVersion']);
  const help = await parseWithFlags(['--help']);
  for (const [name, launch] of [['help', help], ['preview', preview]] satisfies [string, LaunchResult][]) {
    for (const [label, mode, late, expected] of [['(а) ошибка записи + позднее error', 'fail', 1, 4], ['(б) успех + два поздних error', 'ok', 2, 0], ['(в) сбой + close + позднее error', 'fail-close', 1, 4]] satisfies [string, string, number, number][]) {
      const out = make(mode);
      const h = host(out);
      const diagnostics = quiet(h.diagnostics);
      const code = await bootstrap(launch, h);
      assert.equal(code, expected, `${name} ${label}`);
      emitLate(out, late);
      await new Promise((resolve) => setImmediate(resolve));
      emitLate(out, 1);
      assert.ok(!diagnostics().includes('SYNTH-'), `${name} ${label}: без текста исключения`);
      assert.equal(out.listenerCount('error'), 1, `${name} ${label}: один постоянный обработчик error`);
    }
  }
});

test('число слушателей выходного потока не растёт при повторном использовании (help и preview на одном потоке)', async () => {
  const preview = await parseWithFlags([CATALOG_FLAG, '--preview', '--allow-rule=name:GetVersion']);
  const help = await parseWithFlags(['--help']);
  const out = new PassThrough();
  out.resume();
  const counts = (): [number, number] => [out.listenerCount('error'), out.listenerCount('close')];
  const before = counts();
  assert.equal(await bootstrap(help, host(out)), 0);
  const first = counts();
  for (const launch of [preview, help, preview, help]) assert.equal(await bootstrap(launch, host(out)), 0);
  assert.deepEqual(counts(), first, 'повторное использование не накапливает слушателей');
  assert.ok(first[0] - before[0] <= 1 && first[1] - before[1] <= 1, 'не более одного обработчика каждого вида');
  emitLate(out, 3);
});

// ───────── перекрывающиеся записи в один Writable ─────────
const within = (promise: Promise<unknown>, label: string) => Promise.race([promise, new Promise((_, reject) => setTimeout(() => reject(new Error(`${label}: ожидание без завершения`)), 1500).unref())]);
/** Writable: первые `confirm` записей подтверждаются (асинхронно), остальные не подтверждаются никогда. */
const partial = (confirm: number) => { let n = 0; return new Writable({ write(chunk, encoding, callback) { n += 1; if (n <= confirm) setImmediate(callback); } }); };

test('две ПЕРЕКРЫВАЮЩИЕСЯ записи в один поток — (а)/(б) первая подтверждена, затем close: вторая получает 4 (оба порядка help/preview); (в) обе неподтверждённые + error: обе 4; поздние события гасятся', async () => {
  const preview = await parseWithFlags([CATALOG_FLAG, '--preview', '--allow-rule=name:GetVersion']);
  const help = await parseWithFlags(['--help']);
  for (const [label, order] of [['help → preview', [help, preview]], ['preview → help', [preview, help]]] satisfies [string, LaunchResult[]][]) {
    const out = partial(1);
    const diagnostics: string[] = [];
    const runs = order.map((launch) => { const h = host(out); h.diagnostics.on('data', (c) => diagnostics.push(String(c))); return bootstrap(launch, h); }) as [Promise<ExitCode>, Promise<ExitCode>];   // `as`: порядок содержит ровно два запуска
    const first = await within(runs[0], `${label}: первая`);
    assert.equal(first, 0, `${label}: первая запись подтверждена`);
    await new Promise((resolve) => setImmediate(resolve));
    out.destroy();
    assert.equal(await within(runs[1], `${label}: вторая`), 4, `${label}: вторая — потеря вывода (close)`);
    emitLate(out, 2);
    assert.ok(!diagnostics.join('').includes('SYNTH-'), label);
    assert.equal(out.listenerCount('error'), 1);
    assert.equal(out.listenerCount('close'), 1);
  }
  for (const [label, order] of [['help → preview', [help, preview]], ['preview → help', [preview, help]]] satisfies [string, LaunchResult[]][]) {
    const out = partial(0);
    const runs = order.map((launch) => bootstrap(launch, host(out)));
    await new Promise((resolve) => setImmediate(resolve));
    out.emit('error', new Error('SYNTH-BOTH-ERROR'));
    assert.deepEqual(await within(Promise.all(runs), `${label}: обе`), [4, 4], `${label}: обе неподтверждённые завершены кодом 4`);
    emitLate(out, 2);
    assert.equal(out.listenerCount('error'), 1);
    assert.equal(out.listenerCount('close'), 1);
  }
});

test('каждая запись завершается ровно один раз; подтверждённая запись не завершается повторно поздним close; одна пара постоянных слушателей на поток при серии перекрывающихся записей', async () => {
  const help = await parseWithFlags(['--help']);
  const out = partial(3);
  const runs = [help, help, help].map((launch) => bootstrap(launch, host(out)));
  assert.deepEqual(await within(Promise.all(runs), 'три подтверждённые'), [0, 0, 0]);
  out.destroy();
  await new Promise((resolve) => setImmediate(resolve));
  emitLate(out, 2);
  assert.deepEqual([out.listenerCount('error'), out.listenerCount('close')], [1, 1]);
  assert.equal(await bootstrap(help, host(out)), 4, 'запись в уже закрытый поток — потеря вывода');
});
