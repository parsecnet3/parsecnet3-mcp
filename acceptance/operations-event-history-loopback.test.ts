// История событий (события из архива): пять операций на НАСТОЯЩЕМ stdio под --permission и наблюдателем Socket.connect, HTTPS-макет на loopback с одноразовым сертификатом (NODE_EXTRA_CA_CERTS), штатный src/server.ts и штатный
// реестр (набор операторских сеансов OpenSession, OpenSessionWithInLocale, ContinueSession, CloseSession принят). Сценарии на обеих версиях SOAP: ноль попыток соединения до первого вызова (барьер — отдельный процесс с теми же аргументами), в списке только выбранные имена; полный цикл OpenSession →
// OpenEventHistorySession (все девять nillable = null) → GetEventHistoryResultCount → GetEventHistoryResult (fields/offset/count буквально) → CloseEventHistorySession → CloseSession — шесть POST с точными телами, ключи
// сеанса и отчёта и пароль не попадают в stdout/stderr, закрытые ссылки — ref_invalid без POST; GetEvents — внутренний цикл (три POST); отказ открытия отчёта и Fault при закрытии отчёта (ссылка сохраняется, явная
// вторая попытка закрывает); отрицательный TLS без доверия к сертификату — ни одного POST. Синтетические значения; службы нет. При REQUIRE_LOOPBACK_TLS=1 пропуск TLS — провал.
import assert from 'node:assert/strict';
import test from 'node:test';
import type { TestContext } from 'node:test';
import { assertNoAttemptsBeforeCall, call, listAllTools, runKernelStdio } from './helpers/kernel-stdio.ts';
import type { StdioExchange, ToolCallFrame, WireTool } from './helpers/kernel-stdio.ts';
import { CREDENTIALS } from '../test/helpers/op-kit.ts';
import type { CycleFrame } from '../test/helpers/op-cycles.ts';
import { fault, request } from '../test/helpers/expected-xml.ts';
import type { FieldEntry } from '../test/helpers/expected-xml.ts';
import type { SoapVersion } from '../contracts/kernel.d.mts';
import { closeReply, openReply as sessionOpenReply } from '../test/helpers/session-kit.ts';
import { G, NIL_GUID, NIL_PARAMS, SKEYS, anyNil, anyTyped, closeBody, closeReplyEmpty, countBody, countReply, eventObjectXml, eventsReply, openBody, openReply, resultBody, resultReply } from '../test/helpers/event-history-kit.ts';
import { FixtureUnavailableError, withSoapFixture } from '../test/helpers/soap-fixture.ts';
import type { FixtureReply } from '../test/helpers/soap-fixture.ts';

const NAMES = ['OpenSession', 'OpenEventHistorySession', 'GetEventHistoryResultCount', 'GetEventHistoryResult', 'CloseEventHistorySession', 'CloseSession', 'GetEvents'];
const argvFor = (version: SoapVersion, extra: string[] = []) => ['--catalog=2026.09', `--username=${CREDENTIALS.username}`, `--password=${CREDENTIALS.password}`, `--allow-rule=name:${NAMES.join(',')}`, `--soap=${version}`, ...extra];
const FORBIDDEN = [SKEYS.session, SKEYS.report, CREDENTIALS.password];
const FIELDS = [G(0x71), G(0x72), G(0x71)];

async function tlsOrSkip(t: TestContext, body: () => Promise<unknown>) {
  try { return await body(); } catch (error) { if (error instanceof FixtureUnavailableError) { t.skip(error.message); return undefined; } throw error; }
}
/** Полный прогон: барьер «ноль до вызова», затем интерактивный обмен `script(io)` в том же запуске; возвращает { result, posts, counters }. */
function exchange(version: SoapVersion, replies: readonly FixtureReply[], script: (scenario: { io: StdioExchange; frames: CycleFrame[] }) => Promise<void>, extra: string[] = []) {
  return withSoapFixture({ protocol: 'https', version, replies }, async (fx) => {
    const args = [...argvFor(version, extra), `--endpoint=${fx.endpoint}`];
    const barrier = await assertNoAttemptsBeforeCall({ args, cert: fx.caFile, forbidden: FORBIDDEN });
    assert.deepEqual(fx.counters(), { tcp: 0, tls: 0, posts: 0, unexpected: 0, oversize: 0 }, 'до первого вызова макет не видел соединений');
    const frames: CycleFrame[] = [];
    let list: WireTool[] | undefined;
    const exit = await runKernelStdio({ args, cert: fx.caFile, forbidden: FORBIDDEN, barrier: barrier.barrier, exchange: async (io) => { list = await listAllTools(io); await script({ io, frames }); } });
    return { exit, frames, list };
  });
}
const send = async (io: StdioExchange, frames: CycleFrame[], id: number, name: string, args: unknown) => { io.send(call(id, name, args)); const frame = (await io.read(id) as ToolCallFrame).result; frames.push(frame); return frame; };   // `as`: ответ `tools/call` — кадр результата; без `result` чтение падало бы TypeError, как и раньше
const errorOf = (frame: CycleFrame) => frame.structuredContent.error;

for (const version of ['1.1', '1.2'] as const) {
  test(`SOAP ${version} по stdio/TLS: Open → отчёт Open → Count → Result → Close отчёта → CloseSession — шесть POST с точными телами, список только выбранных имён, ключи сеанса и отчёта и пароль не выдаются, закрытые ссылки — ref_invalid без POST, код выхода 0`, async (t) => {
    await tlsOrSkip(t, async () => {
      const events = [eventObjectXml([anyTyped('xs:string', 'Тестовый человек'), anyNil(), anyTyped('xs:int', '7')]), null];
      const replies = [sessionOpenReply({ version }), openReply({ version }), countReply('2', version), resultReply(events, version), closeReplyEmpty(version), closeReply(version)];
      const { result, posts, counters } = await exchange(version, replies, async ({ io, frames }) => {
        const sessionRef = ((await send(io, frames, 10, 'OpenSession', {})).structuredContent.data as { Value: { sessionRef: string } }).Value.sessionRef;   // `as`: data открытия сессии — { Result, Value: { sessionRef } }
        const reportRef = ((await send(io, frames, 11, 'OpenEventHistorySession', { sessionRef, parameters: NIL_PARAMS })).structuredContent.data as { reportRef: string }).reportRef;   // `as`: data открытия отчёта — { Result, reportRef }
        await send(io, frames, 12, 'GetEventHistoryResultCount', { sessionRef, reportRef });
        await send(io, frames, 13, 'GetEventHistoryResult', { sessionRef, reportRef, fields: FIELDS, offset: 0, count: 2 });
        await send(io, frames, 14, 'CloseEventHistorySession', { sessionRef, reportRef });
        await send(io, frames, 15, 'GetEventHistoryResultCount', { sessionRef, reportRef });
        await send(io, frames, 16, 'CloseSession', { sessionRef });
        await send(io, frames, 17, 'OpenEventHistorySession', { sessionRef, parameters: NIL_PARAMS });
      });
      assert.equal(result.exit.code, 0, result.exit.stderr);
      assert.deepEqual(result.list!.map((tool) => tool.name).sort(), [...NAMES].sort());   // `!`: сценарий всегда читает список инструментов
      assert.deepEqual(result.frames.slice(0, 5).map((frame) => frame.isError), [undefined, undefined, undefined, undefined, undefined]);
      assert.equal(result.frames[2]!.structuredContent.data, 2);   // `!`: сценарий делает восемь вызовов — кадры 0–7 есть
      assert.deepEqual(result.frames[3]!.structuredContent.data, [{ Values: [{ type: 'xs:string', lexical: 'Тестовый человек' }, null, { type: 'xs:int', lexical: '7' }] }, null]);   // `!`: кадры 0–7 есть
      assert.deepEqual([result.frames[4]!.structuredContent.mcp!.dataState, result.frames[5]!.structuredContent.error!.code, result.frames[7]!.structuredContent.error!.code], ['absent', 'ref_invalid', 'ref_invalid']);   // `!`: кадры 0–7 есть; у ответа без данных есть `mcp`, у отказа — `error`
      assert.equal(result.frames[5]!.isError, true);   // `!`: кадры 0–7 есть
      const cred: FieldEntry[] = [['userName', CREDENTIALS.username], ['password', CREDENTIALS.password]];
      const expected = [request({ version, method: 'OpenSession', fields: [['domain', undefined], ...cred] }), openBody(version, NIL_PARAMS), countBody(version), resultBody(version, { fields: FIELDS, offset: 0, count: 2 }), closeBody(version),
        request({ version, method: 'CloseSession', fields: [['sessionID', SKEYS.session]] })];
      assert.deepEqual(posts.map((post) => post.body.toString('utf8')), expected);
      assert.deepEqual([counters.posts, counters.unexpected, counters.oversize], [6, 0, 0]);
      const text = JSON.stringify(result.frames) + result.exit.stderr;
      for (const key of FORBIDDEN) assert.ok(!text.includes(key), 'ключ или пароль в выдаче');
    });
  });
}

test('по stdio/TLS: GetEvents — внутренний цикл (три POST: вход, метод, закрытие), точные тела, данные истории выдаются, ключ внутреннего сеанса не выдаётся; пропуск sessionRef у S2-операции — invalid_arguments без обращения к службе', async (t) => {
  await tlsOrSkip(t, async () => {
    const ARGS = { TerritoryID: G(0xa1), PersNodeID: NIL_GUID, dtFrom: '2026-09-01T00:00:00', dtTo: '2026-09-02T00:00:00.5' };
    const replies = [sessionOpenReply(), eventsReply({ result: 0 }), closeReply()];
    const { result, posts } = await exchange('1.1', replies, async ({ io, frames }) => {
      await send(io, frames, 10, 'GetEvents', ARGS);
      await send(io, frames, 11, 'GetEventHistoryResultCount', { reportRef: 'rpt_x' });
    }, ['--internal-session=allow']);
    assert.equal(result.exit.code, 0, result.exit.stderr);
    assert.deepEqual([result.frames[0]!.isError, result.frames[0]!.structuredContent.data, result.frames[0]!.structuredContent.mcp!.close], [undefined, { Result: 0 }, 'closed']);   // `!`: сценарий делает два вызова; у ответа с данными есть `mcp`
    assert.deepEqual([result.frames[1]!.isError, errorOf(result.frames[1]!)!.code], [true, 'invalid_arguments']);   // `!`: кадр 1 есть; у отказа есть `error`
    assert.equal(posts.length, 3);
    const cred: FieldEntry[] = [['userName', CREDENTIALS.username], ['password', CREDENTIALS.password]];
    assert.deepEqual(posts.map((post) => post.body.toString('utf8')), [request({ method: 'OpenSession', fields: [['domain', undefined], ...cred] }),
      request({ method: 'GetEvents', fields: [['sessionID', SKEYS.session], ['TerritoryID', ARGS.TerritoryID], ['PersNodeID', ARGS.PersNodeID], ['dtFrom', ARGS.dtFrom], ['dtTo', ARGS.dtTo]] }), request({ method: 'CloseSession', fields: [['sessionID', SKEYS.session]] })]);
    assert.ok(!JSON.stringify(result.frames).includes(SKEYS.session) && !result.exit.stderr.includes(CREDENTIALS.password));
  });
});

test('по stdio/TLS: отказ открытия отчёта (Result=-1) — rejected без ссылки; Fault при закрытии отчёта — unknown, ссылка сохраняется, явная вторая попытка закрывает; по одному POST на вызов, текст Fault не выдаётся', async (t) => {
  await tlsOrSkip(t, async () => {
    const refused = await exchange('1.1', [sessionOpenReply(), openReply({ result: -1, message: 'нет доступа' })], async ({ io, frames }) => {
      const sessionRef = ((await send(io, frames, 10, 'OpenSession', {})).structuredContent.data as { Value: { sessionRef: string } }).Value.sessionRef;   // `as`: data открытия сессии — { Result, Value: { sessionRef } }
      await send(io, frames, 11, 'OpenEventHistorySession', { sessionRef, parameters: NIL_PARAMS });
    });
    assert.equal(refused.result.exit.code, 0);
    const [, rejected] = refused.result.frames as [CycleFrame, CycleFrame];   // `as`: сценарий делает два вызова — кадров два
    assert.deepEqual([rejected.isError, rejected.structuredContent.mcp!.outcome, rejected.structuredContent.data, refused.posts.length], [true, 'rejected', { Result: -1, ErrorMessage: 'нет доступа' }, 2]);   // `!`: у прикладного отказа есть `mcp`
    const faulty = { status: 500, body: fault({ text: 'SYNTH-FAULT-TEXT' }), contentType: 'text/xml; charset=utf-8' };
    const closing = await exchange('1.1', [sessionOpenReply(), openReply(), faulty, closeReplyEmpty()], async ({ io, frames }) => {
      const sessionRef = ((await send(io, frames, 10, 'OpenSession', {})).structuredContent.data as { Value: { sessionRef: string } }).Value.sessionRef;   // `as`: data открытия сессии — { Result, Value: { sessionRef } }
      const reportRef = ((await send(io, frames, 11, 'OpenEventHistorySession', { sessionRef, parameters: NIL_PARAMS })).structuredContent.data as { reportRef: string }).reportRef;   // `as`: data открытия отчёта — { Result, reportRef }
      await send(io, frames, 12, 'CloseEventHistorySession', { sessionRef, reportRef });
      await send(io, frames, 13, 'CloseEventHistorySession', { sessionRef, reportRef });
      await send(io, frames, 14, 'CloseEventHistorySession', { sessionRef, reportRef });
    });
    const [, , first, second, third] = closing.result.frames as [CycleFrame, CycleFrame, CycleFrame, CycleFrame, CycleFrame];   // `as`: сценарий делает пять вызовов — кадров пять
    assert.deepEqual([first.structuredContent.error!.code, first.structuredContent.error!.outcome, second.isError, third.structuredContent.error!.code], ['soap_fault', 'unknown', undefined, 'ref_invalid']);   // `!`: у отказов `first` и `third` есть `error`
    assert.equal(closing.posts.length, 4);
    assert.ok(!JSON.stringify(closing.result.frames).includes('SYNTH-FAULT-TEXT'));
    for (const key of [SKEYS.report, SKEYS.session]) assert.ok(!JSON.stringify(closing.result.frames).includes(key) && !closing.result.exit.stderr.includes(key));
  });
});

test('отрицательный TLS: без доверия к сертификату запрос не доставляется — OpenSession даёт transport_failed с исходом not_sent, ни одного POST; отчёт открыть нечем, ссылок нет', async (t) => {
  await tlsOrSkip(t, async () => {
    const { result, posts } = await withSoapFixture({ protocol: 'https', replies: [sessionOpenReply()] }, async (fx) => {
      let answer: CycleFrame | undefined;
      const exit = await runKernelStdio({ args: [...argvFor('1.1'), `--endpoint=${fx.endpoint}`], cert: null, forbidden: ['127.0.0.1', ...FORBIDDEN], exchange: async (io) => { await listAllTools(io); io.send(call(5, 'OpenSession', {})); answer = (await io.read(5) as ToolCallFrame).result; } });   // `as`: ответ `tools/call` — кадр результата
      return { exit, answer };
    });
    assert.equal(result.answer!.isError, true);   // `!`: сценарий всегда читает ответ
    assert.deepEqual([result.answer!.structuredContent.error!.code, result.answer!.structuredContent.error!.outcome], ['transport_failed', 'not_sent']);   // `!`: ответ прочитан; у отказа есть `error`
    assert.equal(posts.length, 0, 'без доверия POST не дошёл');
    assert.ok(!JSON.stringify(result.answer).includes('sessionRef'));
  });
});
