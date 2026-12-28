// Граница процесса на НАСТОЯЩЕМ stdio под --permission и наблюдателем Socket.connect: справка, конфигурация, предпросмотр, коды выхода; ноль соединений до вызова
// (отдельный процесс без вызова и строгий итоговый нуль, барьер действует только для того же запуска); сертификат/имя/CA (одноразовый сертификат с SAN IP, NODE_EXTRA_CA_CERTS,
// отрицательный тест без доверия); HTTP-матрица; версия SOAP и Fault 500 обеих версий; дедлайны (ответ порциями); обратное давление; полный UTF-8 кадр; список по страницам;
// предел входного кадра. Испытуемый — тестовый вход (kernel-bench-entry.ts: модули запуска, настроек, транспорта и RPC + двойник исполнителя операций), НЕ bootstrap интегратора и не принятые инструменты.
// TCP/TLS/POST макета считает withSoapFixture отдельно; нуль относится к наблюдаемому пути Socket.connect процессов этой оснастки. При REQUIRE_LOOPBACK_TLS=1 пропуск TLS — провал.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import test from 'node:test';
import type { TestContext } from 'node:test';
import { assertNoAttemptsBeforeCall, call, frameBytesRpc, initialize, initialized, KERNEL_ENTRY, KERNEL_FLAGS, listAllTools, rpc, runKernelObserved, runKernelStdio } from './helpers/kernel-stdio.ts';
import type { ParsedFrame, ToolCallFrame, WireTool } from './helpers/kernel-stdio.ts';
import type { CycleFrame } from '../test/helpers/op-cycles.ts';
import type { FixtureCounters, FixturePost } from '../test/helpers/soap-fixture.ts';
import { exerciseOperation } from './helpers/exercise-operation.ts';
import { NS, fault, request as soapRequest, response as soapResponse } from '../test/helpers/expected-xml.ts';
import { FixtureUnavailableError, withSoapFixture } from '../test/helpers/soap-fixture.ts';
import { BUDGET_TABLE } from '../test/helpers/launch-budget-table.ts';
import { registryWithoutLicenseRegister } from '../test/helpers/integ-samples.ts';
import { makeTempDir, removeTempDir, writeInside } from '../test/helpers/temp-tree.ts';
import type { Json, SoapVersion } from '../contracts/kernel.d.mts';

// В тестовом входе четыре операторских сеанса (OpenSession, OpenSessionWithInLocale, ContinueSession, CloseSession) лишены operation (kernel-bench-entry.ts, BEFORE_L0) и потому «нет адаптера»: каждая реальная S2-операция вне этого набора (открыватели сеансов редактирования и истории событий) там blocked_dependency, а не выбрана.
// Числа выводятся из штатного реестра: ожидание «blocked = 1, только BenchS2Open» неверно, пока в реестре есть реальные S2-операции вне операторских сеансов.
const L0_BENCH_NAMES = ['OpenSession', 'OpenSessionWithInLocale', 'ContinueSession', 'CloseSession'];
// число реализованных операций по составу макета: без адаптеров license-register и без четырёх операторских сеансов, остаток — missing
const IMPLEMENTED = registryWithoutLicenseRegister.filter((entry) => entry.operation !== undefined && !L0_BENCH_NAMES.includes(entry.name)).length;
const REAL_S2_BLOCKED = registryWithoutLicenseRegister.filter((entry) => entry.operation?.sessionClass === 'S2' && !L0_BENCH_NAMES.includes(entry.name)).length;
const BENCH_SELECTED = IMPLEMENTED - REAL_S2_BLOCKED;
const BENCH_BLOCKED = 1 + REAL_S2_BLOCKED;

// Настройки — только файл. Список `--ключ=значение` теста оснастка переводит во временный файл и передаёт `--config` (test/helpers/launch-file.ts);
// `rawArgs: true` оставляет командную строку как есть (проверки отказа прежних флагов и явных путей `--config`).
const CATALOG_FLAG = '--catalog=2026.09';
const MARK = 'SYNTH-PROC-MARK-5';
/** Добавки запуска: право чтения, окружение, сертификат и сырая командная строка. */
type Extras = { flags?: readonly string[]; env?: Record<string, string>; cert?: string | null; rawArgs?: boolean };
const stdio = (args: readonly string[], extra: Extras = {}) => ({ args, script: KERNEL_ENTRY, flags: [...KERNEL_FLAGS, ...(extra.flags ?? [])], ...(extra.rawArgs ? { rawArgs: true } : {}) });
const batch = (args: readonly string[], { flags = [], env = {}, cert, rawArgs }: Extras = {}) => runKernelObserved({ args, script: KERNEL_ENTRY, flags: [...KERNEL_FLAGS, ...flags], env, cert, input: '', rawArgs });
/** `data` ответа BenchPing: статус и тело ответа службы в base64. */
type Pong = { readonly status: number; readonly base64: string };
const decoded = (data: Json | undefined) => Buffer.from((data as Pong).base64, 'base64').toString('utf8');   // `as`: data BenchPing — { status, base64 }
const reply = (version: SoapVersion = '1.1') => soapResponse({ version, method: 'GetVersion', contents: '<GetVersionResult>9.9.9</GetVersionResult>' });
async function tlsOrSkip(t: TestContext, body: () => Promise<void>) {
  try { return await body(); } catch (error) { if (error instanceof FixtureUnavailableError) { t.skip(error.message); return undefined; } throw error; }
}
const refused = (run: { code: number | null; stdout: string; stderr: string; observer: { attempts: number } }, pattern: RegExp) => {
  assert.equal(run.code, 2, `код выхода 2: ${run.stderr}`);
  assert.equal(run.stdout, '');
  assert.match(run.stderr, pattern);
  assert.equal(run.observer.attempts, 0, 'отказ запуска — ноль попыток');
  assert.ok(!run.stderr.includes(MARK));
};

test('help_without_file: --help — код 0, справка со всеми бюджетами из таблицы и кодами выхода, без файла (путь не читается), без сети, stderr пуст; рядом с неизвестным аргументом — отказ без эха', async () => {
  for (const args of [['--help'], ['--help', '--config=never-read.json'], ['--config=never-read.json', '--preview', '--help']]) {
    const run = await batch(args, { rawArgs: true });
    assert.deepEqual([run.code, run.stderr, run.observer.attempts], [0, '', 0], args.join(' '));
    for (const { flag, min, max } of BUDGET_TABLE) { assert.ok(run.stdout.includes(`budgets.${flag}: `), flag); assert.ok(run.stdout.split('\n').some((row) => row.startsWith(`  budgets.${flag}: `) && row.includes(`${min}..${max}`) || /^max-refs-/.test(flag) && row.includes('1..budgets.max-refs')), `${flag}: диапазон`); }
    assert.match(run.stdout, /Коды выхода: 0 штатно.*2 ошибка конфигурации.*1 внутренняя.*4 авария stdio/);
    assert.ok(!run.stdout.includes(MARK));
  }
  for (const args of [['--help', `--bogus-${MARK}`], ['--help', `--endpoint=${MARK}`], [`--password=${MARK}`, '--help'], ['--help', MARK]]) refused(await batch(args, { rawArgs: true }), /^Ошибка запуска \[unknown_flag\]: неизвестный флаг или позиционный аргумент\. Подсказка: /);
});

test('отказы конфигурации — код 2 с фиксированным сообщением (ключ или флаг, причина, подсказка), значения и неизвестные имена не отражаются, соединений нет', async () => {
  const cases: readonly (readonly [args: readonly string[], pattern: RegExp])[] = [
    [[CATALOG_FLAG, `--bogus-${MARK}=1`], /^Ошибка запуска \[unknown_flag\]: неизвестный флаг или позиционный аргумент\. Подсказка: /],
    [[CATALOG_FLAG, `--password=${MARK}`], /ключ username: для выбранных операций нужны реквизиты/],
    [[CATALOG_FLAG, `--endpoint=${MARK}`], /ключ endpoint: адрес службы недопустим/],
    [[CATALOG_FLAG, `--soap=${MARK}`], /ключ soap: недопустимое значение ключа файла настроек/],
    [[CATALOG_FLAG, '--max-refs=0'], /ключ budgets\.max-refs: недопустимое значение ключа/],
    [[CATALOG_FLAG, '--timeout-ms=1,2'], /ключ budgets\.timeout-ms: недопустимое значение ключа/],
    [[CATALOG_FLAG, `--allow-rule=name:${MARK};name:x`], /ключ allow-rule: недопустимое значение ключа/],
    [['--catalog=2026.09-old', '--soap=1.2'], /ключ catalog: каталог не соответствует редакции сборки\. Подсказка: каталог — 2026\.09/],
    [[CATALOG_FLAG, '--allow-rule=name:Absent', `--deny-rule=${MARK}`], /ключ deny-rule: недопустимое значение ключа/],
    [[CATALOG_FLAG, '--allow-rule=risk:read'], /ключ expect-selection: широкий выбор требует подтверждения/],
    [[CATALOG_FLAG, '--allow-rule=name:GetVersion'], /ключ endpoint: для выбранных операций нужен адрес службы/],
    [[CATALOG_FLAG, '--allow-rule=name:LicenseRegisterFeatureObject'], /ключ allow-rule: явно названная операция не реализована/],
    [[CATALOG_FLAG, `--allow-rule=all`, `--expect-selection=${'0'.repeat(64)}`], /ключ expect-selection: хеш выбора не совпал/],
  ];
  for (const [args, pattern] of cases) refused(await batch(args), pattern);
});

test('only_three_cli_flags на процессе: прежние флаги настроек отвергаются кодом 2 без имени и значения и без соединений — и по отдельности, и рядом с --config и --preview', async () => {
  const old = ['--catalog=2026.09', `--allow-rule=name:${MARK}`, `--deny-rule=${MARK}`, '--local=matrix_status', '--internal-session=allow', `--endpoint=${MARK}`, `--domain=${MARK}`, '--soap=1.2',
    '--allow-insecure-http', '--allow-remote-http', '--service-messages=hide', '--credential-reflection=off', `--expect-selection=${'0'.repeat(64)}`, `--username=${MARK}`, `--password=${MARK}`,
    `--event-url-allow=https://${MARK}.invalid/`, '--max-refs=5', '--timeout-ms=1,2,3', '--rate-limit=1', `--tls-ca-file=${MARK}.pem`, MARK, `-x${MARK}`];
  for (const arg of old) {
    for (const args of [[arg], ['--preview', arg], [arg, '--preview']]) {
      const run = await batch(args, { rawArgs: true });
      refused(run, /^Ошибка запуска \[unknown_flag\]: неизвестный флаг или позиционный аргумент\. Подсказка: .*--config.*--preview.*--help/);
    }
  }
  refused(await batch(['--config=a.json', '--config=b.json'], { rawArgs: true }), /^Ошибка запуска \[duplicate_flag\]: флаг --config: флаг указан несколько раз\./);
  refused(await batch(['--preview', '--preview'], { rawArgs: true }), /^Ошибка запуска \[duplicate_flag\]: флаг --preview: флаг указан несколько раз\./);
  refused(await batch(['--config'], { rawArgs: true }), /^Ошибка запуска \[missing_value\]: флаг --config: нет значения\./);
  refused(await batch(['--preview=1'], { rawArgs: true }), /^Ошибка запуска \[invalid_value\]: флаг --preview: недопустимое значение/);
});

test('единый каталог и пустой запуск: без ключа catalog запуск разбирает ядро (режима legacy нет), код 0; прежние каталоги в файле — код 2 с подсказкой; без --config — сервер без выбора', async () => {
  const run = await batch(['--allow-rule=name:GetVersion', '--preview']);
  assert.deepEqual([run.code, run.stderr, run.observer.attempts], [0, '', 0]);
  const shown = JSON.parse(run.stdout);
  assert.deepEqual([shown.mode, shown.selected], ['preview', 1]);
  for (const catalog of ['2026.09-old', '2026.09-other', '2026.09-a', '2026.09-b']) refused(await batch([`--catalog=${catalog}`, '--allow-rule=name:GetVersion']), /ключ catalog: каталог не соответствует редакции сборки\. Подсказка: каталог — 2026\.09/);
  // штатный src/server.ts (у тестового входа всегда есть инструменты макета)
  const empty = await runKernelStdio({ args: [], rawArgs: true, exchange: async (io) => { assert.deepEqual(await listAllTools(io), []); } });
  assert.deepEqual([empty.code, empty.stderr, empty.observer.attempts], [0, '', 0], 'без --config: пустой выбор и ни одной попытки соединения');
});

test('--preview: хеш и дельта без сети; секретный и сетевой параметры не нужны; endpoint файла не отражается; хеш воспроизводим, пин принимается запуском', async () => {
  const dir = makeTempDir('pn3-proc-');
  try {
    const file = writeInside(dir, 'c.json', JSON.stringify({ catalog: '2026.09', endpoint: `https://203.0.113.7:8443/${MARK}.asmx`, domain: MARK, 'allow-rule': ['risk:read'], 'previous-selection': ['GetVersion'] }));
    const flags = [`--allow-fs-read=${dir}`];
    const first = await batch(['--config=' + file, '--preview'], { flags, rawArgs: true });
    const second = await batch(['--config=' + file, '--preview'], { flags, rawArgs: true });
    assert.deepEqual([first.code, first.stderr, first.observer.attempts], [0, '', 0]);
    const shown = JSON.parse(first.stdout);
    assert.deepEqual([shown.mode, shown.requiresPin, shown.selected, shown.blocked, shown.missing], ['preview', true, BENCH_SELECTED, BENCH_BLOCKED, 156 - IMPLEMENTED]);
    assert.match(shown.hash, /^[a-f0-9]{64}$/);
    assert.equal(shown.delta.added.length, BENCH_SELECTED - 1);
    assert.deepEqual(shown.delta.removed, []);
    assert.equal(first.stdout, second.stdout, 'повторный предпросмотр даёт то же');
    for (const text of [first.stdout, first.stderr]) for (const secret of ['203.0.113.7', MARK, '8443', dir]) assert.ok(!text.includes(secret), `предпросмотр не отражает ${secret}`);
    // предпросмотр с парой в файле (у тестового входа своя строка предпросмотра; поля политики и статус пары проверяет штатный server.ts в test/kernel-launch-credentials и server-entry)
    const pairFile = writeInside(dir, 'pair.json', JSON.stringify({ endpoint: `https://203.0.113.7:8443/${MARK}.asmx`, username: `${MARK}-u`, password: `${MARK}-p`, 'allow-rule': ['name:GetVersion'] }));
    const withPair = await batch(['--config=' + pairFile, '--preview'], { flags, rawArgs: true });
    assert.deepEqual([withPair.code, withPair.stderr, withPair.observer.attempts], [0, '', 0]);
    assert.ok(!withPair.stdout.includes(MARK) && !withPair.stdout.includes('203.0.113.7'));
    // пин из предпросмотра: serve с тем же выбором принимается (без вызова), с неверным пином — отказ
    const served = await runKernelStdio({ ...stdio([CATALOG_FLAG, '--allow-rule=risk:read', `--expect-selection=${shown.hash}`, '--endpoint=https://127.0.0.1:9/S.asmx', '--internal-session=allow', '--username=u', '--password=p']), exchange: async (io) => { await listAllTools(io); } });
    assert.deepEqual([served.code, served.observer.attempts], [0, 0]);
  } finally { removeTempDir(dir); }
});

test('--config: допустимый файл применяется; дубли ключей, секреты, неизвестные ключи, предел 1 МиБ, отсутствие файла — код 2 без пути и содержимого', async () => {
  const dir = makeTempDir('pn3-proc-');
  try {
    const put = async (name: string, content: string) => writeInside(dir, name, content);
    const flags = [`--allow-fs-read=${dir}`];
    const good = await put('good.json', JSON.stringify({ catalog: '2026.09', budgets: { 'max-refs': 9 } }));
    const ok = await runKernelStdio({ ...stdio([`--config=${good}`], { flags, rawArgs: true }), exchange: async (io) => { await listAllTools(io); } });
    assert.deepEqual([ok.code, ok.observer.attempts], [0, 0]);
    const cases: readonly (readonly [name: string, content: string, pattern: RegExp])[] = [
      ['dup.json', `{"catalog":"2026.09","a${MARK}":1,"\\u0061${MARK}":2}`, /повторяется ключ/], ['escdup.json', '{"allow-rule":[],"\\u0061llow-rule":[]}', /повторяется ключ/],
      ['nested.json', '{"budgets":{"max-refs":5,"max\\u002drefs":6}}', /повторяется ключ/], ['secret.json', `{"catalog":"2026.09","token":"${MARK}"}`, /ключ с именем секрета, которого нет в схеме/],
      ['unknown.json', `{"catalog":"2026.09","${MARK}":1}`, /неизвестный ключ/], ['rootbudget.json', '{"max-refs":5}', /неизвестный ключ/], ['big.json', `{"catalog":"2026.09","d":"${'x'.repeat(1024 * 1024)}"}`, /больше 1 МиБ/],
      ['bad.json', `{"catalog":"2026.09",${MARK}`, /не является допустимым JSON/], ['range.json', '{"catalog":"2026.09","budgets":{"max-refs":0}}', /ключ budgets\.max-refs/],
      ['oldcat.json', '{"catalog":"2026.09-b"}', /ключ catalog: каталог не соответствует редакции сборки/], ['ctl.json', '{"username":"a\\nb","password":"x"}', /ключ username: недопустимое значение ключа/],
    ];
    for (const [name, content, pattern] of cases) { const path = await put(name, content); const run = await batch([`--config=${path}`], { flags, rawArgs: true }); refused(run, pattern); assert.ok(!run.stderr.includes(dir) && !run.stderr.includes(name)); }
    refused(await batch([`--config=${join(dir, 'missing.json')}`], { flags, rawArgs: true }), /файл настроек недоступен/);
    refused(await batch(['--config=\\\\host\\share\\c.json'], { rawArgs: true }), /файл настроек недоступен/);
    refused(await batch(['--config=CON'], { rawArgs: true }), /файл настроек недоступен/);
  } finally { removeTempDir(dir); }
});

test('ноль соединений до вызова: отдельный процесс без вызова (строгий итоговый нуль) и барьер только для того же запуска; затем один вызов — одна попытка и один POST макета', async (t) => {
  await tlsOrSkip(t, async () => {
    const { result, counters, posts } = await withSoapFixture({ protocol: 'https', replies: [reply()] }, async (fx) => {
      const args = [CATALOG_FLAG, `--endpoint=${fx.endpoint}`];
      const env = { BENCH_OPTIONS: '{"fillers":25}' };
      const barrier = await assertNoAttemptsBeforeCall({ args, cert: fx.caFile, script: KERNEL_ENTRY, flags: [...KERNEL_FLAGS], env, forbidden: ['127.0.0.1'] });
      const afterBarrier = fx.counters();
      // барьер не засчитывается для иного запуска (другие аргументы)
      await assert.rejects(runKernelStdio({ ...stdio([...args, '--rate-limit=1']), cert: fx.caFile, env, barrier: barrier.barrier }), /барьер выдан для другого запуска/);
      await assert.rejects(runKernelStdio({ ...stdio(args), cert: fx.caFile, env: { BENCH_OPTIONS: '{}' }, barrier: barrier.barrier }), /барьер выдан для другого запуска/);
      await assert.rejects(runKernelStdio({ ...stdio(args), cert: fx.caFile, env, barrier: {} }), /нет барьера/);
      const seen: { names?: string[]; beforeCall?: { lowerBound: number; fixture: FixtureCounters }; answer?: CycleFrame; afterCall?: FixtureCounters } = {};
      const run = await runKernelStdio({ ...stdio(args), cert: fx.caFile, env, barrier: barrier.barrier, forbidden: ['127.0.0.1'], exchange: async (io) => {
        const tools = await listAllTools(io);
        seen.names = tools.map((tool) => tool.name);
        seen.beforeCall = { lowerBound: io.attemptsSoFar(), fixture: fx.counters() };
        io.send(call(50, 'BenchPing'));
        seen.answer = (await io.read(50) as ToolCallFrame).result;   // `as`: ответ `tools/call`
        seen.afterCall = fx.counters();
      } });
      return { barrier, afterBarrier, run, seen };
    });
    assert.equal(result.barrier.observer.attempts, 0);
    assert.deepEqual(result.afterBarrier, { tcp: 0, tls: 0, posts: 0, unexpected: 0, oversize: 0 });
    assert.equal(result.seen.names!.length, 27);   // `!`: обмен выше записал имена, вызов и ответ
    assert.deepEqual(result.seen.beforeCall, { lowerBound: 0, fixture: { tcp: 0, tls: 0, posts: 0, unexpected: 0, oversize: 0 } });
    assert.deepEqual([result.seen.answer!.isError, (result.seen.answer!.structuredContent.data as Pong).status, decoded(result.seen.answer!.structuredContent.data)], [undefined, 200, reply()]);
    assert.deepEqual(result.seen.afterCall, { tcp: 1, tls: 1, posts: 1, unexpected: 0, oversize: 0 });
    assert.equal(result.run.observer.attempts, 1, 'итоговый строгий отчёт: одна попытка — по вызову');
    assert.deepEqual(counters, { tcp: 1, tls: 1, posts: 1, unexpected: 0, oversize: 0 });
    assert.equal(posts.length, 1);
  });
});

test('TLS: с NODE_EXTRA_CA_CERTS запрос доставлен; без доверия — отказ транспорта not_sent и ни одного POST; отключение проверки окружением — отказ запуска; прокси из окружения не используются', async (t) => {
  await tlsOrSkip(t, async () => {
    const { result, counters } = await withSoapFixture({ protocol: 'https', replies: [reply(), reply()] }, async (fx) => {
      const args = [CATALOG_FLAG, `--endpoint=${fx.endpoint}`];
      const trusted = await runKernelStdio({ ...stdio(args), cert: fx.caFile, exchange: async (io) => { await listAllTools(io); io.send(call(5, 'BenchPing')); return (await io.read(5)).result; } });
      const posts1 = fx.counters().posts;
      let untrustedAnswer!: CycleFrame;   // присваивается в обмене ниже (определённое присваивание вне потока управления)
      const untrusted = await runKernelStdio({ ...stdio(args), cert: null, forbidden: ['127.0.0.1'], exchange: async (io) => { await listAllTools(io); io.send(call(5, 'BenchPing')); untrustedAnswer = (await io.read(5) as ToolCallFrame).result; } });   // `as`: ответ `tools/call`
      const posts2 = fx.counters().posts;
      const disabled = await batch(args, { env: { NODE_TLS_REJECT_UNAUTHORIZED: '0' } });
      const viaProxyEnv = await runKernelStdio({ ...stdio(args), cert: fx.caFile, env: { NODE_USE_ENV_PROXY: '1', HTTPS_PROXY: 'http://127.0.0.1:9', HTTP_PROXY: 'http://127.0.0.1:9' }, exchange: async (io) => { await listAllTools(io); io.send(call(6, 'BenchPing')); return (await io.read(6)).result; } });
      return { trusted, untrusted, untrustedAnswer, posts1, posts2, disabled, viaProxyEnv };
    });
    assert.equal(result.posts1, 1);
    assert.equal(result.posts2, 1, 'без доверия POST не дошёл');
    assert.equal(result.untrustedAnswer.isError, true);
    assert.deepEqual(result.untrustedAnswer.structuredContent.error, { code: 'transport_failed', phase: 'method', outcome: 'not_sent', closeState: 'not_attempted', message: 'доставка: not_sent' });
    assert.equal(result.untrusted.observer.attempts, 1);
    refused(result.disabled, /^Ошибка запуска \[tls_verification_disabled\]: проверка сертификата TLS отключена окружением\. Подсказка: /);
    assert.equal(counters.posts, 2, 'доверенный запрос и запрос при заданных переменных прокси дошли напрямую');
  });
});

test('HTTP-матрица на процессе: без флага — отказ без соединений; loopback — один флаг и предупреждение; удалённый — два флага (старт без соединений); нарушения — коды отказа', async () => {
  const { counters } = await withSoapFixture({ protocol: 'http', replies: [reply()] }, async (fx) => {
    refused(await batch([CATALOG_FLAG, `--endpoint=${fx.endpoint}`]), /ключ allow-insecure-http: адрес HTTP без явного разрешения/);
    refused(await batch([CATALOG_FLAG, `--endpoint=${fx.endpoint}`, '--allow-remote-http']), /ключ allow-remote-http: настройки противоречат друг другу/);
    refused(await batch([CATALOG_FLAG, '--endpoint=http://example.test/S.asmx', '--allow-insecure-http']), /ключ allow-remote-http: удалённый HTTP без второго разрешения/);
    refused(await batch([CATALOG_FLAG, '--endpoint=https://example.test/S.asmx', '--allow-insecure-http']), /ключ allow-insecure-http: настройки противоречат друг другу/);
    refused(await batch([CATALOG_FLAG, `--endpoint=${fx.endpoint}`, '--preview']), /ключ allow-insecure-http: адрес HTTP без явного разрешения/);   // предпросмотр проверяет сочетания тоже
    const loop = await runKernelStdio({ ...stdio([CATALOG_FLAG, `--endpoint=${fx.endpoint}`, '--allow-insecure-http']), exchange: async (io) => { await listAllTools(io); io.send(call(5, 'BenchPing')); return (await io.read(5)).result; } });
    assert.deepEqual(loop.stderr.trim().split('\n'), ['HTTP не шифрует запросы и не проверяет подлинность службы.']);
    const remote = await runKernelStdio({ ...stdio([CATALOG_FLAG, '--endpoint=http://example.test/S.asmx', '--allow-insecure-http', '--allow-remote-http']), exchange: async (io) => { await listAllTools(io); } });
    assert.deepEqual([remote.code, remote.observer.attempts], [0, 0], 'удалённый HTTP с двумя флагами: запуск без единой попытки до вызова');
    assert.deepEqual(remote.stderr.trim().split('\n'), ['HTTP не шифрует запросы и не проверяет подлинность службы.', 'Удалённый HTTP раскрывает реквизиты оператора и допускает подмену квитанций.']);
    assert.ok(!remote.stderr.includes('example.test'));
  });
  assert.deepEqual(counters, { tcp: 1, tls: 0, posts: 1, unexpected: 0, oversize: 0 });
});

test('версия SOAP на процессе (exerciseOperation): 1.1 и 1.2 — точные тела и заголовки; Fault 500 обеих версий доходит до клиента со статусом и ПОЛНЫМ телом', async () => {
  for (const version of ['1.1', '1.2'] as const) {
    const faultText = fault({ version, text: `SYNTHETIC-FAULT ${version}` });
    const run = await exerciseOperation<CycleFrame>({
      op: { name: 'BenchPing' }, argv: [CATALOG_FLAG, '--allow-insecure-http', ...(version === '1.2' ? ['--soap=1.2'] : [])], entry: KERNEL_ENTRY, flags: KERNEL_FLAGS,
      fixture: { protocol: 'http', version, replies: [reply(version), { status: 500, body: faultText }] },
      calls: [{ arguments: {} }, { arguments: {} }],
      expectedPosts: [soapRequest({ version, method: 'GetVersion' }), soapRequest({ version, method: 'GetVersion' })],
      expectedFrames: [(frame) => assert.deepEqual([frame!.isError, (frame!.structuredContent.data as Pong).status, decoded(frame!.structuredContent.data)], [undefined, 200, reply(version)]),
        (frame) => assert.deepEqual([frame!.isError, (frame!.structuredContent.data as Pong).status, decoded(frame!.structuredContent.data)], [undefined, 500, faultText])],   // `as`: data BenchPing — { status, base64 }
    });
    const [post] = run.posts as [FixturePost, ...FixturePost[]];   // `as`: у прогона два POST
    if (version === '1.1') assert.deepEqual([post.headers['content-type'], post.headers.soapaction], ['text/xml; charset=utf-8', `"${NS}/GetVersion"`]);
    else assert.deepEqual([post.headers['content-type'], 'soapaction' in post.headers], [`application/soap+xml; charset=utf-8; action="${NS}/GetVersion"`, false]);
    assert.equal(run.exit.stderr.trim(), 'HTTP не шифрует запросы и не проверяет подлинность службы.');
  }
  const explicit = await exerciseOperation<CycleFrame>({ op: { name: 'BenchPing' }, argv: [CATALOG_FLAG, '--allow-insecure-http'], entry: KERNEL_ENTRY, flags: KERNEL_FLAGS, fixture: { replies: [reply()] }, calls: [{ id: 5, arguments: {} }], expectedFrames: [(frame) => assert.equal((frame!.structuredContent.data as Pong).status, 200)] });   // `as`: data BenchPing — { status, base64 }
  assert.equal(explicit.frames.length, 1);
});

test('дедлайн на процессе: ответ порциями с паузами (каждая короче срока, сумма — длиннее) — transport_timeout/possibly_sent по сроку, срок вызова и бюджет --timeout-ms действуют', async () => {
  const body = reply();
  const piece = Math.ceil(body.length / 6);
  // Срок 1,2 с с большим запасом на соединение процесса и доставку запроса (раньше 450 мс: под нагрузкой срок истекал до соединения — not_sent вместо possibly_sent);
  // паузы по 0,8 с короче срока, весь ответ ≈ 4 с длиннее срока. Верхние пределы времени — только грубые.
  const slow = () => ({ chunks: Array.from({ length: 6 }, (_, i) => ({ body: body.slice(i * piece, (i + 1) * piece), delayMs: i === 0 ? 0 : 800 })) });   // ~4000 мс суммарно, паузы по 800
  const { result } = await withSoapFixture({ protocol: 'http', replies: [slow(), slow(), slow()] }, async (fx) => {
    const timings: { id: number; ms: number; answer: CycleFrame }[] = [];
    const run = await runKernelStdio({ ...stdio([CATALOG_FLAG, `--endpoint=${fx.endpoint}`, '--allow-insecure-http', '--timeout-ms=1000,1200,1000']), exchange: async (io) => {
      await listAllTools(io);
      for (const [id, args] of [[10, { timeoutMs: 1200 }], [11, {}], [12, { timeoutMs: 15_000 }]] as const) {   // 11 — срок из бюджета --timeout-ms (метод 1200)
        const started = performance.now();
        io.send(call(id, 'BenchPing', args));
        timings.push({ id, ms: performance.now() - started, answer: (await io.read(id) as ToolCallFrame).result });   // `as`: ответ `tools/call`
        timings.at(-1)!.ms = performance.now() - started;   // `!`: запись только что добавлена
      }
    } });
    return { run, timings };
  });
  assert.equal(result.run.code, 0);
  for (const { id, ms, answer } of result.timings.slice(0, 2)) {
    assert.equal(answer.isError, true, `вызов ${id}`);
    assert.deepEqual(answer.structuredContent.error, { code: 'transport_timeout', phase: 'method', outcome: 'unknown', closeState: 'not_attempted', message: 'доставка: possibly_sent' });
    assert.ok(ms < 3500, `вызов ${id} прерван по сроку (1,2 с), а не дождался конца ответа (≈ 4 с): ${Math.round(ms)} мс`);
  }
  const last = result.timings[2]!;   // `!`: три вызова
  assert.equal(decoded(last.answer.structuredContent.data), reply(), 'при достаточном сроке медленный ответ принимается целиком');
  assert.ok(last.ms >= 3500);
});

test('обратное давление и последовательность: родитель РЕАЛЬНО приостанавливает чтение stdout (pipe заполняется, запись ребёнка блокируется), затем возобновляет — ничего не теряется и не переставляется; код 0', async () => {
  const count = 24, id0 = 100;
  const frames: CycleFrame[] = [];
  let seenWhilePaused = 0;
  const run = await runKernelStdio({ ...stdio([CATALOG_FLAG]), maxBytes: 32 * 1024 * 1024, timeoutMs: 60_000, exchange: async (io) => {
    await listAllTools(io);
    io.pauseOutput();                                                                                      // родитель не читает pipe: суммарные ~2,9 МБ не помещаются в его буфер
    for (let i = 0; i < count; i++) io.send(call(id0 + i, 'BenchBig', { n: 60_000, kind: 'ascii' }));        // кадр ~120 КБ
    await new Promise((resolve) => setTimeout(resolve, 600));
    seenWhilePaused = io.rawFrames.length;                                                                  // кадры, пришедшие за время паузы (listAllTools дал 2: initialize и tools/list)
    io.resumeOutput();
    for (let i = 0; i < count; i++) frames.push((await io.read(id0 + i) as ToolCallFrame).result);   // `as`: ответ `tools/call`
  } });
  assert.deepEqual([run.code, run.stderr, run.observer.attempts], [0, '', 0]);
  assert.ok(seenWhilePaused < 2 + count, `за время паузы доставлены не все кадры: ${seenWhilePaused}`);
  assert.equal(frames.length, count);
  assert.ok(frames.every((frame) => frame.isError === undefined && (frame.structuredContent.data as string).length === 60_000));   // `as`: data BenchBig при kind ascii — строка
});
test('полный UTF-8 кадр: граница по обеим проверкам кадра (фактический id и worst-case id) для ASCII, BMP, суррогатных пар и U+2028/U+2029; кадр побайтно по реальному сериализатору RPC; сверх — frame_limit с измеренным размером', async () => {
  const LIMIT = 4096, ID = 31;
  const kinds = { ascii: 'x', bmp: 'я', emoji: '😀', sep: '\u2028\u2029' };
  const build = (kind: keyof typeof kinds, n: number) => { const structuredContent = { operation: 'BenchBig', data: kinds[kind].repeat(n), mcp: {} }; return { content: [{ type: 'text', text: JSON.stringify(structuredContent) }], structuredContent }; };
  const worstId = '\u0001'.repeat(128);
  const biggest = (kind: keyof typeof kinds) => { let n = 0; while (frameBytesRpc(build(kind, n + 1), ID) <= LIMIT && frameBytesRpc(build(kind, n + 1), worstId) <= LIMIT) n++; return n; };
  const run = await runKernelStdio({ ...stdio([CATALOG_FLAG, `--max-frame-bytes=${LIMIT}`]), exchange: async (io) => {
    await listAllTools(io);
    for (const kind of Object.keys(kinds) as (keyof typeof kinds)[]) {   // `as`: ключи объекта `kinds`
      const n = biggest(kind);
      assert.ok(n > 100, kind);
      const before = io.rawFrames.length;
      io.send(call(ID, 'BenchBig', { n, kind }));
      const answer = (await io.read(ID) as ToolCallFrame).result;   // `as`: ответ `tools/call`
      const raw = io.rawFrames.at(-1)!;   // `!`: кадр только что прочитан
      assert.equal(io.rawFrames.length, before + 1);
      assert.deepEqual(answer.structuredContent, build(kind, n).structuredContent, `${kind}: данные без потерь`);
      assert.equal(raw.length + 1, frameBytesRpc(build(kind, n), ID), `${kind}: размер кадра с LF совпал с реальным сериализатором`);
      assert.ok(raw.length + 1 <= LIMIT);
      assert.ok(!raw.toString('utf8').includes('\u2028') && !raw.toString('utf8').includes('\u2029'), 'U+2028/U+2029 в кадре экранированы');
      io.send(call(ID, 'BenchBig', { n: n + 1, kind }));
      const over = (await io.read(ID) as ToolCallFrame).result;   // `as`: ответ `tools/call`
      assert.equal(over.isError, true);
      assert.deepEqual([over.structuredContent.error!.code, over.structuredContent.error!.phase, over.structuredContent.error!.limit!.name, over.structuredContent.error!.limit!.max],
        ['frame_limit', 'deliver', 'max-frame-bytes', LIMIT], `${kind}: сверх предела`);   // `!`: отказ по пределу кадра — `error` с `limit`
      assert.equal(over.structuredContent.error!.limit!.actual, frameBytesRpc(build(kind, n + 1), ID));
    }
  } });
  assert.deepEqual([run.code, run.stderr], [0, '']);
});

test('список по страницам: определения постранично по байтам (кадр ≤ max-frame-bytes), порядок и содержимое сохранены, U+2028/U+2029 экранированы, курсор неверный — ошибка протокола', async () => {
  const LIMIT = 4096;
  const run = await runKernelStdio({ ...stdio([CATALOG_FLAG, `--max-frame-bytes=${LIMIT}`], {}), env: { BENCH_OPTIONS: '{"fillers":40}' }, exchange: async (io) => {
    io.send(initialize, initialized);
    assert.ok((await io.read(1)).result!.capabilities!.tools);   // `!`: ответ на initialize несёт `capabilities`
    const names: string[] = [];
    let cursor: string | undefined, pages = 0;
    for (let id = 2; id < 80; id++) {
      io.send(rpc(id, 'tools/list', cursor === undefined ? undefined : { cursor }));
      const { result } = await io.read(id) as ParsedFrame & { result: { tools: WireTool[]; nextCursor?: string } };   // `as`: ответ на `tools/list` — { tools, nextCursor? }
      pages++;
      names.push(...result.tools.map((tool) => tool.name));
      assert.ok(io.rawFrames.at(-1)!.length + 1 <= LIMIT, `страница ${pages} ≤ предела`);   // `!`: кадр только что прочитан
      assert.ok(!io.rawFrames.at(-1)!.toString('utf8').includes('\u2028'));
      if (result.nextCursor === undefined) break;
      cursor = result.nextCursor;
    }
    assert.deepEqual(names, ['BenchPing', 'BenchBig', ...Array.from({ length: 40 }, (_, i) => `Filler${String(i).padStart(3, '0')}`)]);
    assert.ok(pages >= 10, `страниц: ${pages}`);
    io.send(rpc(200, 'tools/list', { cursor: 'invalid' }));
    const bad = await io.read(200);
    assert.deepEqual(bad.error, { code: -32602, message: 'Invalid cursor' });
    assert.equal(bad.result, undefined, 'ошибка протокола — не Failure инструмента');
  } });
  assert.deepEqual([run.code, run.stderr], [0, '']);
});

test('предел входного кадра: ровно max-input-bytes принимается (в байтах UTF-8), на байт больше — Message too large без обращения к службе, дальше обмен продолжается', async () => {
  const MAX = 1024;
  const line = (pad: number, filler = 'x') => `{"jsonrpc":"2.0","id":9,"method":"ping","params":{"p":"${filler.repeat(pad)}"}}`;
  const sized = (bytes: number, filler = 'x') => { let pad = 0; while (Buffer.byteLength(line(pad + 1, filler)) <= bytes) pad++; return line(pad, filler); };
  const exact = sized(MAX), exactMultibyte = sized(MAX, 'я');
  assert.equal(Buffer.byteLength(exact), MAX);
  assert.ok(Buffer.byteLength(exactMultibyte) >= MAX - 1 && Buffer.byteLength(exactMultibyte) <= MAX);
  const run = await runKernelStdio({ ...stdio([CATALOG_FLAG, `--max-input-bytes=${MAX}`]), exchange: async (io) => {
    await listAllTools(io);
    io.sendRaw(`${exact}\n`);
    assert.deepEqual((await io.read(9)).result, {});
    io.sendRaw(`${exactMultibyte}\n`);
    assert.deepEqual((await io.read(9)).result, {});
    io.sendRaw(`${line(MAX + 1 - Buffer.byteLength(line(0)))}\n`);                       // ровно MAX+1 байт
    const over = await io.read(null);
    assert.deepEqual(over.error, { code: -32600, message: 'Message too large' });
    io.sendRaw(`${line(5000)}\n`);
    assert.deepEqual((await io.read(null)).error, { code: -32600, message: 'Message too large' });
    io.sendRaw(`${line(0)}\n`);
    assert.deepEqual((await io.read(9)).result, {}, 'после отказа обмен продолжается по порядку');
  } });
  assert.deepEqual([run.code, run.stderr, run.observer.attempts], [0, '', 0]);
});

test('реквизиты: пара — ключи username и password файла, нужна ВСЕМУ выбору по объединению потребностей, пустому и локальному выбору не принимается; значения не выводятся и не отражаются; предпросмотр не получает пару', async () => {
  const marks = [`${MARK}-user`, `${MARK}-pass`];
  const pair = [`--username=${marks[0]}`, `--password=${marks[1]}`] as const;
  const endpoint = '--endpoint=https://127.0.0.1:9/S.asmx';
  // пустой выбор и локальный инструмент: пара не нужна — отказ без соединений (прежний слой принимал)
  refused(await batch([CATALOG_FLAG, ...pair]), /ключ username: реквизиты не нужны/);
  refused(await batch([CATALOG_FLAG, '--local=matrix_status', endpoint, ...pair]), /ключ username: реквизиты не нужны/);
  // Смешанный выбор: бессессионная операция не отключает проверку внутреннего входа S1.
  refused(await batch([CATALOG_FLAG, '--allow-rule=name:GetVersion,GetHolidays', '--internal-session=allow', endpoint]), /ключ username: для выбранных операций нужны реквизиты/);
  refused(await batch([CATALOG_FLAG, '--allow-rule=name:GetHolidays', endpoint, ...pair]), /ключ username: реквизиты не используются: внутренний сеанс не разрешён.*"internal-session": "allow"/);
  refused(await batch([CATALOG_FLAG, '--allow-rule=name:GetVersion', endpoint, ...pair]), /ключ username: реквизиты не нужны/);
  // один ключ из пары и управляющий символ в значении — отказ без значений
  refused(await batch([CATALOG_FLAG, '--allow-rule=name:GetVersion', endpoint, pair[0]]), /ключ password: для выбранных операций нужны реквизиты/);
  // верная комбинация запускается; пара нигде не видна
  const run = await runKernelStdio({ ...stdio([CATALOG_FLAG, '--allow-rule=name:GetVersion,GetHolidays', '--internal-session=allow', endpoint, ...pair]), forbidden: marks, exchange: async (io) => { await listAllTools(io); } });
  assert.deepEqual([run.code, run.observer.attempts], [0, 0]);
  // предпросмотр с парой в файле допустим: получает только статус, значения не выводятся
  const preview = await batch([CATALOG_FLAG, '--preview', ...pair]);
  assert.deepEqual([preview.code, preview.stderr, preview.observer.attempts], [0, '', 0]);
  assert.ok(marks.every((mark) => !preview.stdout.includes(mark)));
  // штатный server.ts: статус пары в предпросмотре
  const real = await runKernelObserved({ args: [CATALOG_FLAG, '--preview', ...pair], input: '' });
  assert.deepEqual([real.code, real.stderr, JSON.parse(real.stdout).credentials], [0, '', 'present']);
  assert.ok(marks.every((mark) => !real.stdout.includes(mark)));
});

test('допуск serve и preview: blocked виден на stdout отдельно от missing (явный и широкий выбор); serve для явного blocked — blocked_dependency, для явного missing — missing_adapter; остаток широкого выбора — предупреждение из rows без имён', async () => {
  const counts = async (rule: string) => { const run = await batch([CATALOG_FLAG, `--allow-rule=${rule}`, '--preview']); assert.deepEqual([run.code, run.stderr, run.observer.attempts], [0, '', 0]); const s = JSON.parse(run.stdout); return [s.selected, s.blocked, s.missing]; };
  assert.deepEqual(await counts('name:BenchS2Open'), [0, 1, 0], 'синтетическая S2 без операторских сеансов: blocked:1, missing:0');
  assert.deepEqual(await counts('name:LicenseRegisterFeatureObject'), [0, 0, 1], 'нет кода: blocked:0, missing:1');
  assert.deepEqual(await counts('name:BenchS2Open,LicenseRegisterFeatureObject'), [0, 1, 1]);
  assert.deepEqual(await counts('risk:read'), [BENCH_SELECTED, BENCH_BLOCKED, 156 - IMPLEMENTED], 'широкий выбор: оба остатка раздельно');
  refused(await batch([CATALOG_FLAG, '--allow-rule=name:BenchS2Open']), /^Ошибка запуска \[blocked_dependency\]: ключ allow-rule: явно названная операция заблокирована зависимостью.*L0/);
  refused(await batch([CATALOG_FLAG, '--allow-rule=name:LicenseRegisterFeatureObject']), /^Ошибка запуска \[missing_adapter\]: ключ allow-rule: явно названная операция не реализована\./);
  const shown = JSON.parse((await batch([CATALOG_FLAG, '--allow-rule=risk:read', '--preview'])).stdout);
  const wide = await runKernelStdio({ ...stdio([CATALOG_FLAG, '--allow-rule=risk:read', `--expect-selection=${shown.hash}`, '--endpoint=https://127.0.0.1:9/S.asmx', '--internal-session=allow', '--username=u', '--password=p']), exchange: async (io) => { await listAllTools(io); } });
  assert.equal(wide.code, 0);
  assert.deepEqual(wide.stderr.trim().split('\n'), [`Выбранный набор шире реализованного: ${156 - IMPLEMENTED} операций без кода не опубликованы (см. --preview).`, `${BENCH_BLOCKED} операций заблокированы зависимостью от L0 (операторские сеансы) и не опубликованы (см. --preview).`]);
  assert.ok(!wide.stderr.includes('BenchS2Open'));
});

test('на процессе: в макете четыре операторских сеанса — «нет адаптера» (прямых сеансов вне ядра нет): явный выбор — отказ кода 2 до сборки, без соединений и без требования пары', async () => {
  const endpoint = '--endpoint=https://127.0.0.1:9/S.asmx';
  const pair = [`--username=${MARK}-u`, `--password=${MARK}-p`];
  for (const names of ['OpenSession', 'OpenSessionWithInLocale', 'CloseSession', 'ContinueSession', 'OpenSession,CloseSession']) {
    refused(await batch([CATALOG_FLAG, `--allow-rule=name:${names}`, endpoint]), /^Ошибка запуска \[missing_adapter\]: ключ allow-rule: явно названная операция не реализована\./);
    refused(await batch([CATALOG_FLAG, `--allow-rule=name:${names}`, endpoint, ...pair]), /^Ошибка запуска \[missing_adapter\]: ключ allow-rule: явно названная операция не реализована\./);
  }
});
test('id запроса: неверный тип и длина отвергаются ДО диспетчеризации — ответ с id:null, обмен продолжается; допустимые id (число, строка до 128) принимаются', async () => {
  const run = await runKernelStdio({ ...stdio([CATALOG_FLAG]), exchange: async (io) => {
    await listAllTools(io);
    const bad = ['{}', '[1]', 'true', 'false', 'null', '1.5', '9007199254740993', '1e400', `"${'x'.repeat(129)}"`];
    for (const id of bad) {
      for (const method of ['ping', 'initialize', 'tools/list', 'tools/call', 'unknown/method']) {
        io.sendRaw(`{"jsonrpc":"2.0","id":${id},"method":"${method}"}\n`);
        const answer = await io.read(null);
        assert.deepEqual(answer.error?.code, -32600, `${id} ${method}`);
        assert.equal(answer.result, undefined);
      }
    }
    for (const id of ['0', '-5', '9007199254740991', `"${'x'.repeat(128)}"`, '"я"']) {
      io.sendRaw(`{"jsonrpc":"2.0","id":${id},"method":"ping"}\n`);
      assert.deepEqual((await io.read(JSON.parse(id))).result, {}, id.slice(0, 20));
    }
    io.sendRaw('{"jsonrpc":"2.0","id":7,"method":"ping","params":[]}\n');
    assert.equal((await io.read(7)).error!.code, -32602);   // `!`: ответ с ошибкой протокола
    io.send(call(8, 'BenchBig', { n: 1 }));
    assert.equal((await io.read(8) as ToolCallFrame).result.structuredContent.data, 'x', 'после ошибок обмен продолжается');   // `as`: ответ `tools/call`
  } });
  assert.deepEqual([run.code, run.stderr, run.observer.attempts], [0, '', 0]);
});

test('previous-selection на процессе: непроверенные строки файла не попадают в stdout/stderr — отказ кода 2; допустимая дельта печатает только имена реестра; прежний формат пар отвергается', async () => {
  const dir = makeTempDir('pn3-proc-');
  try {
    const flags = [`--allow-fs-read=${dir}`];
    const put = async (name: string, rows: readonly unknown[]) => writeInside(dir, name, JSON.stringify({ catalog: '2026.09', 'allow-rule': ['name:GetVersion'], 'previous-selection': rows }));
    for (const rows of [[`X${MARK}<script>`], [{ name: 'GetVersion', contract: MARK }], [`Z${MARK.replaceAll('-', '')}`], ['GetVersion', 'GetVersion'], [{ name: 'GetVersion', contract: 'legacy' }]]) {
      const run = await batch([`--config=${await put('p.json', rows)}`, '--preview'], { flags });
      assert.equal(run.code, 2);
      assert.equal(run.stdout, '');
      assert.ok(!run.stdout.includes(MARK) && !run.stderr.includes(MARK) && !run.stderr.includes('<script>'));
    }
    const ok = await batch([`--config=${await put('q.json', ['GetVersion', 'GetDomains'])}`, '--preview'], { flags });
    assert.equal(ok.code, 0);
    assert.deepEqual(JSON.parse(ok.stdout).delta, { added: [], removed: ['GetDomains'] });
  } finally { removeTempDir(dir); }
});
