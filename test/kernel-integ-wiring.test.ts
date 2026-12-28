// Интеграционные тесты стыков ядра (слой XML/SOAP, исполнитель, слой запуска/транспорта/RPC): настоящие модули без двойников и hooks.
//  • bootstrap ↔ выбор/допуск ↔ исполнитель: внутрипроцессный запуск parseLaunch + bootstrap на потоках и макете SOAP на loopback (test/helpers/integ-run.ts);
//  • S1-чтение и S1-запись с квитанцией на настоящих типах WSDL (образцы вне реестра: test/helpers/integ-samples.ts), оба профиля SOAP;
//  • ссылки/пагинация исполнителя ↔ rpc-tools: штатный createRpcFrame и инструмент toRpcTool, кадр на одном сериализаторе с rpc.ts;
//  • коды выхода 0/1/2/4; ноль сети до вызова.
import assert from 'node:assert/strict';
import test from 'node:test';
import { Writable } from 'node:stream';
import type { PassThrough } from 'node:stream';
import { readFileSync } from 'node:fs';
import type { KernelConfig, LaunchResult, RegistryEntry, SoapVersion, ToolResult } from '../contracts/kernel.d.mts';
import { request as xmlRequest, fault } from './helpers/expected-xml.ts';
import type { FieldEntry } from './helpers/expected-xml.ts';
import { CREDENTIALS, DELETE_ORG_UNIT, GET_HOLIDAYS, KEYS, baseReply, closeReply, holidaysReply, openReply, sampleRegistry } from './helpers/integ-samples.ts';
import { listCall, runKernel, toolCall } from './helpers/integ-run.ts';
import type { KernelRun, RpcMessage, RpcResult } from './helpers/integ-run.ts';
import { withServer } from './helpers/op-kit.ts';
import type { ServerApi } from './helpers/op-kit.ts';
import type { FixtureCounters, FixturePost, FixtureReply } from './helpers/soap-fixture.ts';
import { REGISTRY } from '../src/registry.ts';
import { DECLARATIONS } from '../src/operations/index.ts';
import { REVISION } from '../src/kernel/revision.ts';
import { compilePolicy } from '../src/kernel/config.ts';
import { parseWithFlags } from './helpers/launch-file.ts';
import { assertLaunchFit } from '../src/kernel/config-policy.ts';
import { createRpcFrame, serializeFrameLine } from '../src/kernel/rpc-tools-frame.ts';
import { serializeLine } from '../src/canonical.ts';
import type { LaunchRefusal } from '../src/kernel/errors.ts';

const CATALOG_FLAG = '--catalog=2026.09';
const CRED = [`--username=${CREDENTIALS.username}`, `--password=${CREDENTIALS.password}`];
const S1 = [CATALOG_FLAG, '--internal-session=allow', '--allow-insecure-http', ...CRED];
const FORBIDDEN = [KEYS.internal, CREDENTIALS.password];
/** Запуск с макетом SOAP: принятые POST и счётчики макета есть всегда. */
type MockRun = KernelRun & { posts: FixturePost[]; counters: FixtureCounters };
/** Результат `tools/list` и `tools/call` в форме, которую читают проверки этого файла (остальные поля не нужны). */
interface FrameResult extends RpcResult {
  tools: { name: string }[];
  isError?: boolean;
  content: [{ text: string }];
  structuredContent: { data: { NAME: string; MONTH: number; DAY: number }[]; mcp: { outcome: string; page: { complete: boolean; cursor?: string } }; error: { code: string; phase: string }; operations: string[] };
}
type CallFrame = Omit<Awaited<ReturnType<ServerApi['call']>>, 'result'> & { result: FrameResult };
const text = (version: SoapVersion, method: string, fields: readonly FieldEntry[]) => xmlRequest({ version, method, fields });
const bodies = (posts: readonly FixturePost[]) => posts.map((post) => post.text);
const result = (frame: RpcMessage) => frame.result as FrameResult;   // `as`: тело кадра — произвольный JSON-RPC; форму читаемых полей задаёт сценарий
const frameById = (frames: readonly RpcMessage[], id: number) => frames.find((frame) => frame.id === id) as RpcMessage;   // `as`: кадр с этим `id` в запуске есть (иначе TypeError, как и раньше)
const noLeak = (run: { stdout: string; stderr: string }) => { for (const marker of FORBIDDEN) { assert.ok(!run.stdout.includes(marker) && !run.stderr.includes(marker), 'утечка синтетического значения'); } };

test('S1-чтение: список, вызов GetHolidays — ровно три POST (внутренний вход, метод, закрытие) в обеих версиях SOAP; тела совпадают с независимо построенными; ключ сеанса не выдаётся', async (t) => {
  for (const version of ['1.1', '1.2'] as const) await t.test(`SOAP ${version}`, async () => {
    const replies = [openReply(version), holidaysReply(version, ['Новый год', 'Весна']), closeReply(version)];
    const run = await runKernel({ argv: [...S1, '--allow-rule=name:GetHolidays', `--soap=${version}`], messages: [listCall(2), toolCall(3, 'GetHolidays')], fixture: { version, replies }, registry: sampleRegistry }) as MockRun;   // `as`: с макетом запуск всегда возвращает `posts` и `counters`
    assert.equal(run.code, 0);
    assert.deepEqual(run.counters, { tcp: run.counters.tcp, tls: 0, posts: 3, unexpected: 0, oversize: 0 });
    assert.deepEqual(bodies(run.posts), [
      text(version, 'OpenSession', [['userName', CREDENTIALS.username], ['password', CREDENTIALS.password]]),
      text(version, 'GetHolidays', [['sessionID', KEYS.internal]]),
      text(version, 'CloseSession', [['sessionID', KEYS.internal]]),
    ]);
    assert.deepEqual(result(frameById(run.frames, 2)).tools.map((tool) => tool.name), ['GetHolidays'], 'внутренние Open/Close в публичном списке не появляются');
    const call = result(frameById(run.frames, 3));
    assert.equal(call.isError, undefined);
    assert.equal(call.content[0].text, JSON.stringify(call.structuredContent), 'один content.text — тот же JSON');
    assert.deepEqual(call.structuredContent.data, [{ NAME: 'Новый год', MONTH: 1, DAY: 1 }, { NAME: 'Весна', MONTH: 2, DAY: 2 }]);
    noLeak(run);
  });
});

test('S1-запись с квитанцией: DeleteOrgUnit — отказ службы, успех и Fault различаются исходом; запись выполняется один раз; закрытие сеанса после каждого вызова', async (t) => {
  const run = (replies: readonly FixtureReply[]) => runKernel({ argv: [...S1, '--allow-rule=name:DeleteOrgUnit'], messages: [toolCall(2, 'DeleteOrgUnit', { orgUnitID: KEYS.unit })], fixture: { replies }, registry: sampleRegistry }) as Promise<MockRun>;   // `as`: с макетом запуск всегда возвращает `posts` и `counters`
  const expectedPosts = [text('1.1', 'OpenSession', [['userName', CREDENTIALS.username], ['password', CREDENTIALS.password]]), text('1.1', 'DeleteOrgUnit', [['sessionID', KEYS.internal], ['orgUnitID', KEYS.unit]]), text('1.1', 'CloseSession', [['sessionID', KEYS.internal]])];
  await t.test('успех Result=0', async () => {
    const r = await run([openReply('1.1'), baseReply('1.1', 'DeleteOrgUnit', 0), closeReply('1.1')]);
    assert.equal(r.code, 0);
    assert.deepEqual(bodies(r.posts), expectedPosts);
    const call = result(frameById(r.frames, 2));
    assert.equal(call.isError, undefined);
    assert.deepEqual(call.structuredContent.data, { Result: 0 });
    noLeak(r);
  });
  await t.test('отказ Result=-3: isError и outcome rejected, точный Result и ErrorMessage', async () => {
    const r = await run([openReply('1.1'), baseReply('1.1', 'DeleteOrgUnit', -3, 'нет доступа'), closeReply('1.1')]);
    const call = result(frameById(r.frames, 2));
    assert.equal(call.isError, true);
    assert.equal(call.structuredContent.mcp.outcome, 'rejected');
    assert.deepEqual(call.structuredContent.data, { Result: -3, ErrorMessage: 'нет доступа' });
    assert.deepEqual(bodies(r.posts), expectedPosts);
  });
  await t.test('Fault на значимом методе: исход unknown, текст Fault не выдаётся, закрытие всё равно выполняется', async () => {
    const r = await run([openReply('1.1'), { status: 500, body: fault({ version: '1.1', text: 'SYNTH-FAULT-TEXT' }) }, closeReply('1.1')]);
    const call = result(frameById(r.frames, 2));
    assert.equal(call.isError, true);
    assert.ok(call.content[0].text.includes('"outcome":"unknown"'));
    assert.ok(!r.stdout.includes('SYNTH-FAULT-TEXT') && !r.stderr.includes('SYNTH-FAULT-TEXT'));
    assert.deepEqual(bodies(r.posts), expectedPosts);
  });
  await t.test('предварительный отказ входа (до POST метода): запись не выполняется', async () => {
    const r = await run([{ status: 500, body: fault({ version: '1.1', text: 'SYNTH-FAULT-TEXT' }) }]);
    const call = result(frameById(r.frames, 2));
    assert.equal(call.isError, true);
    assert.deepEqual(bodies(r.posts), [expectedPosts[0]], 'после отказа внутреннего входа метод не отправляется');
  });
});

test('пагинация ↔ rpc-tools: страницы ограничены --max-frame-bytes, каждая страница влезает в кадр, склейка полна; повтор курсора не вызывает POST', async () => {
  const names = Array.from({ length: 160 }, (_, i) => `Праздник номер ${i}`);
  const run = await runKernel({
    argv: [...S1, '--allow-rule=name:GetHolidays', '--max-frame-bytes=4096'],
    responseBudgetTest: true,
    messages: [toolCall(2, 'GetHolidays')],
    fixture: { replies: [openReply('1.1'), holidaysReply('1.1', names), closeReply('1.1')] },
    registry: sampleRegistry,
  }) as MockRun;
  assert.equal(run.code, 0);
  const first = result(frameById(run.frames, 2));
  assert.equal(first.isError, undefined);
  const page = first.structuredContent.mcp.page;
  assert.equal(page.complete, false, 'ответ не помещается в кадр: страница неполная');
  assert.ok(Buffer.byteLength(serializeFrameLine(frameById(run.frames, 2)), 'utf8') + 1 <= 4096, 'кадр первой страницы в пределе');
  assert.equal(run.posts.length, 3);
});

test('пагинация ↔ rpc-tools: сквозной обход всех страниц одним процессом (курсор → следующая страница), POST остаются тремя', async () => {
  const names = Array.from({ length: 160 }, (_, i) => `Праздник номер ${i}`);
  const replies = [openReply('1.1'), holidaysReply('1.1', names), closeReply('1.1')];
  const collected: FrameResult['structuredContent']['data'] = [];
  const { code, posts } = await withServer({
    argv: [...S1, '--allow-rule=name:GetHolidays', '--max-frame-bytes=4096'],
    responseBudgetTest: true, registry: sampleRegistry, replies,
  }, async ({ call }) => {
    let frame = await call('GetHolidays') as CallFrame;   // `as`: тело кадра — произвольный JSON-RPC; форму читаемых полей задаёт сценарий
    for (;;) {
      const body = frame.result.structuredContent;
      assert.equal(frame.result.isError, undefined);
      assert.ok(frame.bytes <= 4096);
      collected.push(...body.data);
      const page = body.mcp.page;
      if (page.complete) break;
      frame = await call('GetHolidays', { mcpCursor: page.cursor }) as CallFrame;
    }
  });
  assert.equal(code, 0);
  assert.equal(posts.length, 3, 'страницы выдаются из снимка, службу повторно не вызывают');
  assert.deepEqual(collected.map((h) => h.NAME), names, 'склейка страниц = полный ответ в порядке службы');
});

test('допуск запуска: пин широкого выбора, явное имя без адаптера, нет адреса, лишняя пара — отказы запуска (код 2, фиксированный текст без значений); SOAP 1.2 операциям ядра доступен', async () => {
  const cases: [string[], RegExp][] = [
    [['--allow-rule=name:GetHolidays', '--endpoint=https://h.test/S.asmx', ...CRED], /ключ username: .*"internal-session": "allow"/],
    [['--allow-rule=risk:read', '--endpoint=https://h.test/S.asmx'], /ключ expect-selection: широкий выбор требует подтверждения/],
    [['--allow-rule=name:LicenseRegisterFeatureObject', '--endpoint=https://h.test/S.asmx'], /ключ allow-rule: явно названная операция не реализована/],
    [['--allow-rule=name:GetVersion'], /ключ endpoint: для выбранных операций нужен адрес службы/],
  ];
  const soap12 = await runKernel({ argv: [CATALOG_FLAG, '--allow-rule=name:GetVersion', '--soap=1.2', '--endpoint=https://h.test/S.asmx'], registry: sampleRegistry });
  assert.equal(soap12.code, 0, 'прежнего отказа soap_version_conflict нет');
  assert.equal(soap12.stderr, '');
  for (const [args, pattern] of cases) {
    const registry = sampleRegistry;
    const run = await runKernel({ argv: [CATALOG_FLAG, ...args], registry });
    assert.equal(run.code, 2, args.join(' '));
    assert.match(run.stderr, pattern);
    assert.equal(run.stdout, '');
    assert.ok(!run.stderr.includes('h.test') && !run.stderr.includes(CREDENTIALS.password), 'значения флагов не отражаются');
  }
});

test('--local=matrix_status: выбор без сети и реквизитов; предпросмотр не обращается к службе', async () => {
  const run = await runKernel({ argv: [CATALOG_FLAG, '--local=matrix_status', '--allow-rule=name:GetHolidays'], messages: [toolCall(2, 'matrix_status')], registry: sampleRegistry, env: {} }).catch((error) => error);
  assert.equal(run.code, 2, 'без endpoint запуск serve отказывает до сети');
  const preview = await runKernel({ argv: [CATALOG_FLAG, '--preview', '--allow-rule=name:GetHolidays,DeleteOrgUnit'], registry: sampleRegistry, fixture: { replies: [] }, withEndpoint: false }) as MockRun;   // `as`: с макетом запуск всегда возвращает `posts` и `counters`
  assert.equal(preview.code, 0);
  assert.deepEqual([preview.counters.tcp, preview.counters.posts], [0, 0]);
  const line = JSON.parse(preview.stdout);
  assert.deepEqual(line.selected, ['DeleteOrgUnit', 'GetHolidays']);
  assert.equal(line.revision, REVISION.sha256);
  assert.match(line.hash, /^[a-f0-9]{64}$/);
  const served = await runKernel({ argv: [...S1, '--local=matrix_status', '--allow-rule=name:GetHolidays'], messages: [toolCall(2, 'matrix_status')], registry: sampleRegistry, fixture: { replies: [] } }) as MockRun;
  assert.equal(served.code, 0);
  assert.deepEqual([served.counters.tcp, served.counters.posts], [0, 0], 'локальный инструмент сети не использует');
  assert.deepEqual(result(frameById(served.frames, 2)).structuredContent.operations, ['GetHolidays']);
});

test('коды выхода bootstrap: 0 справка и предпросмотр, 2 отказ запуска, 1 внутренняя ошибка без текста исключения, 4 авария выхода stdio', async () => {
  assert.equal((await runKernel({ argv: ['--help'] })).code, 0);
  assert.equal((await runKernel({ argv: [CATALOG_FLAG, '--soap=9'] })).code, 2);
  const broken = await runKernel({ argv: [...S1, '--allow-rule=name:GetHolidays', '--endpoint=http://127.0.0.1:9/S.asmx'], registry: sampleRegistry.filter((entry) => entry.name !== 'OpenSession') });
  assert.equal(broken.code, 1);
  assert.equal(broken.stderr, 'HTTP не шифрует запросы и не проверяет подлинность службы.\nВнутренняя ошибка MCP\n', 'предупреждение запуска и фиксированный текст; без текста исключения и без значений');
  const output = new Writable({ write(chunk, encoding, callback) { callback(new Error('SYNTH-OUTPUT-FAILURE')); } }) as PassThrough;   // `as`: оснастка принимает только PassThrough; для проверки отказа записи нужен поток, который только пишет (чтение из него оснастка не использует в этом сценарии)
  const lost = await runKernel({ argv: [...S1, '--allow-rule=name:GetHolidays'], messages: [listCall(2)], fixture: { replies: [] }, registry: sampleRegistry, output }) as MockRun;   // `as`: с макетом запуск всегда возвращает `posts` и `counters`
  assert.equal(lost.code, 4, 'отказ записи в stdout — авария stdio');
  assert.equal(lost.posts.length, 0);
});

test('единый сериализатор кадра: rpc.ts (serializeLine) и rpc-tools-frame.ts (serializeFrameLine) побайтно совпадают, в том числе U+2028/U+2029 и управляющие символы; FrameContext измеряет по одному сериализатору', () => {
  const samples = [{ jsonrpc: '2.0', id: 'a\u2028b\u2029c\u0001', result: { content: [{ type: 'text', text: 'я😀\u2028\u2029' }], structuredContent: { text: '\u2028' } } }, { jsonrpc: '2.0', id: 7, result: {} }];
  for (const message of samples) assert.equal(serializeFrameLine(message), serializeLine(message));
  const result: { readonly content: readonly unknown[]; readonly structuredContent: unknown } = { content: [{ type: 'text', text: '"x"' }], structuredContent: 'x' };   // проба нарочно не по контракту `ToolResult` (структурированное содержимое — строка): измеряется размер кадра, а не форма результата
  for (const id of [1, 'эй\u2028']) {
    const frame = createRpcFrame({ maxBytes: 10_000, id });
    assert.equal(frame.measure(result as ToolResult).actual, Buffer.byteLength(`${serializeLine({ jsonrpc: '2.0', id, result })}\n`, 'utf8'), 'measure = размер кадра rpc.ts');
    assert.ok(frame.fits(result as ToolResult) && frame.fitsWorstCase(result as ToolResult));   // `as`: см. выше — проба нарочно не по контракту `ToolResult`
  }
  assert.throws(() => createRpcFrame({ maxBytes: 10, id: 'x'.repeat(129) }), TypeError, 'допущение измерителя кадра: id длиннее 128 не принимается');
});

test('assertLaunchFit: открытие операторского сеанса — операция ядра; без пары — отказ (credentials_required), через bootstrap — код 2 с фиксированным текстом', async () => {
  const launch = await parseWithFlags([CATALOG_FLAG, '--allow-rule=name:OpenSession', '--endpoint=https://h.test/S.asmx']) as Extract<LaunchResult, { readonly config: KernelConfig }>;   // `as`: этот запуск — не справка, настройки есть
  const selection = compilePolicy(launch.config, REGISTRY);
  assert.deepEqual(selection.selected, ['OpenSession']);
  assert.throws(() => assertLaunchFit(launch.config, selection, REGISTRY), (error: LaunchRefusal) => error.code === 'credentials_required');
  // через bootstrap та же цепочка: реквизиты не переданы — отказ 2 с фиксированным текстом (не TypeError/1)
  const run = await runKernel({ argv: [CATALOG_FLAG, '--allow-rule=name:OpenSession', '--endpoint=https://h.test/S.asmx'] });
  assert.equal(run.code, 2);
  assert.match(run.stderr, /ключ username/);
});

test('образцы определены на настоящих типах WSDL и не публикуются: штатный реестр — `operation` только у операций перечня src/operations (не образцы); образцы живут в тестовом реестре', () => {
  assert.equal(REGISTRY.length, 156);
  assert.equal(REGISTRY.filter((entry) => entry.operation).length, DECLARATIONS.length);
  for (const [name, sample] of [['GetHolidays', GET_HOLIDAYS], ['DeleteOrgUnit', DELETE_ORG_UNIT]]) {
    const published = (REGISTRY.find((entry) => entry.name === name) as RegistryEntry).operation;   // `as`: записи с этими именами в реестре есть (иначе TypeError, как и раньше)
    assert.ok(published, `${name}: есть штатная декларация`);
    assert.notEqual(published, sample, `${name}: образец не входит в штатный реестр`);
    assert.equal((sampleRegistry.find((entry) => entry.name === name) as RegistryEntry).operation, sample, `${name}: тестовый реестр использует образец`);
  }
  // В историческом тестовом реестре отсутствуют ровно две регистрации license-register.
  const sampleNames = sampleRegistry.filter((entry) => entry.operation).map((entry) => entry.name);
  assert.deepEqual([...sampleNames, 'LicenseRegisterFeatureObject', 'LicenseRegisterServer'].sort(), DECLARATIONS.map((declaration) => declaration.name));
  assert.equal(GET_HOLIDAYS.rootKind, 'array');
  assert.equal(DELETE_ORG_UNIT.effect, 'destructive');
});

test('единые монотонные часы: абсолютный дедлайн фазы (now исполнителя + timeout-ms) исполняет транспорт на тех же часах — медленный метод даёт transport_timeout, вход и закрытие выполняются в свои сроки, ключ не выдаётся', async () => {
  const run = await runKernel({
    argv: [...S1, '--allow-rule=name:GetHolidays', '--timeout-ms=10000,1000,10000'], messages: [toolCall(2, 'GetHolidays')], registry: sampleRegistry,
    fixture: { replies: [openReply('1.1'), { ...holidaysReply('1.1', ['x']), delayMs: 1700 }, closeReply('1.1')] },
  }) as MockRun;   // `as`: с макетом запуск всегда возвращает `posts` и `counters`
  assert.equal(run.code, 0);
  const call = result(frameById(run.frames, 2));
  assert.equal(call.isError, true);
  assert.equal(call.structuredContent.error.code, 'transport_timeout');
  assert.equal(call.structuredContent.error.phase, 'method');
  assert.deepEqual(bodies(run.posts).map((body) => (/<(\w+) xmlns=/.exec(body) as RegExpExecArray)[1]), ['OpenSession', 'GetHolidays', 'CloseSession']);
  noLeak(run);
});

test('коды отказа запуска объединены: blocked_dependency и tls_verification_disabled есть и в LAUNCH_REFUSAL_CODES, и в контракте; отключённая проверка TLS — отказ запуска 2 через bootstrap (код без значения)', async () => {
  const { LAUNCH_REFUSAL_CODES } = await import('../src/kernel/errors.ts');
  const contract = readFileSync(new URL('../contracts/kernel.d.mts', import.meta.url), 'utf8');
  for (const code of ['blocked_dependency', 'tls_verification_disabled'] as const) {
    assert.ok(LAUNCH_REFUSAL_CODES.includes(code), code);
    assert.ok(new RegExp(`"${code}"`).test(contract.slice(contract.indexOf('LaunchRefusalCode'))), `контракт: ${code}`);
  }
  assert.equal(new Set(LAUNCH_REFUSAL_CODES).size, LAUNCH_REFUSAL_CODES.length);
  const run = await runKernel({ argv: [CATALOG_FLAG, '--allow-rule=name:GetVersion', '--endpoint=https://h.test/S.asmx'], env: { NODE_TLS_REJECT_UNAUTHORIZED: '0' } });
  assert.equal(run.code, 2);
  assert.ok(!run.stderr.includes('h.test'));
});
