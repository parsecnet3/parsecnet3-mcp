// Чёрный список и заявки бюро пропусков: поимённые сквозные проверки шести S1-записей (AddToBlackList, RemoveFromBlackList, ActivateVisitorRequest, CloseVisitorRequest, CloseAllActiveVisitorRequests, SaveVisitorRequest) на НАСТОЯЩЕМ stdio
// под --permission и наблюдателем Socket.connect, HTTPS-макет на loopback с одноразовым сертификатом (NODE_EXTRA_CA_CERTS), штатный src/server.ts и штатный реестр.
//  • для КАЖДОГО имени и обеих версий SOAP: ноль попыток соединения до вызова, в списке только выбранное имя с честными аннотациями записи (destructiveHint=false: у этих шести операций разрушающих нет), три POST
//    с точными телами, успех со всеми полями, ключ сеанса и пароль не попадают в stdout/stderr, код выхода 0, ноль непредвиденных запросов;
//  • отказ службы (Result=-1) — rejected; ответ без результата — unknown и receipt_absent; Fault на методе — unknown (метод отправлен один раз, закрытие выполнено, текст Fault не выдаётся);
//  • отрицательный TLS: без доверия к сертификату запрос не доставляется — отказ входа с исходом not_sent, ни одного POST.
// Синтетические значения (данные людей и заявок — выдуманные); службы нет. При REQUIRE_LOOPBACK_TLS=1 пропуск TLS — провал.
import assert from 'node:assert/strict';
import test from 'node:test';
import type { TestContext } from 'node:test';
import { call, listAllTools, runKernelStdio } from './helpers/kernel-stdio.ts';
import type { StdioRun, ToolCallFrame, WireTool } from './helpers/kernel-stdio.ts';
import { exerciseOperation } from './helpers/exercise-operation.ts';
import type { SoapVersion } from '../contracts/kernel.d.mts';
import type { CycleFrame } from '../test/helpers/op-cycles.ts';
import { CREDENTIALS, KEYS, closeReply, openReply, s1Posts, s1Replies, stringResult } from '../test/helpers/op-kit.ts';
import { fault } from '../test/helpers/expected-xml.ts';
import type { FieldEntry } from '../test/helpers/expected-xml.ts';
import { FixtureUnavailableError, withSoapFixture } from '../test/helpers/soap-fixture.ts';

const CATALOG_FLAG = '--catalog=2026.09';
const CRED = [`--username=${CREDENTIALS.username}`, `--password=${CREDENTIALS.password}`];
const FORBIDDEN = [KEYS.internal, CREDENTIALS.password];
const G = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const REQ = { ID: G(0xb1), NUMBER: 1001, DATE: '2026-03-01T09:00:00', ORGUNIT_ID: G(0xd1), PERSON_ID: G(0xc1), PERSON_INFO: 'Посетитель (синтетика)', PURPOSE: 'Встреча', STATUS: 1, ADMIT_START: '2026-03-02T09:00:00', ADMIT_END: '2026-03-02T18:00:00' };
const argvFor = (name: string, version: SoapVersion) => [CATALOG_FLAG, '--internal-session=allow', ...CRED, `--allow-rule=name:${name}`, `--soap=${version}`];

async function tlsOrSkip(t: TestContext, body: () => Promise<unknown>) {
  try { return await body(); } catch (error) { if (error instanceof FixtureUnavailableError) { t.skip(error.message); return undefined; } throw error; }
}

const OPS: { name: string; args: object; fields: readonly FieldEntry[] }[] = [
  { name: 'AddToBlackList', args: { personID: G(0xa1) }, fields: [['personID', G(0xa1)]] },
  { name: 'RemoveFromBlackList', args: { personID: G(0xa1) }, fields: [['personID', G(0xa1)]] },
  { name: 'ActivateVisitorRequest', args: { requestID: G(0xb1), cardCode: 'A1B2C3D4' }, fields: [['requestID', G(0xb1)], ['cardCode', 'A1B2C3D4']] },
  { name: 'CloseVisitorRequest', args: { requestID: G(0xb1) }, fields: [['requestID', G(0xb1)]] },
  { name: 'CloseAllActiveVisitorRequests', args: { visitorID: G(0xc1) }, fields: [['visitorID', G(0xc1)]] },
  { name: 'SaveVisitorRequest', args: { request: REQ }, fields: [['request', Object.entries(REQ)]] },
];

for (const op of OPS) {
  test(`${op.name}: stdio/TLS на обеих версиях SOAP — ноль попыток до вызова, в списке только это имя с аннотациями записи, три POST с точными телами, успех со всеми полями, ключ сеанса и пароль не выдаются, код выхода 0`, async (t) => {
    for (const version of ['1.1', '1.2'] as const) {
      await tlsOrSkip(t, async () => {
        const run = await exerciseOperation<CycleFrame>({
          op: { name: op.name }, argv: argvFor(op.name, version), forbidden: FORBIDDEN, calls: [{ arguments: op.args }],
          fixture: { version, protocol: 'https', replies: s1Replies(version, op.name, stringResult(op.name, { result: 0, message: 'ок' })) },
          expectedPosts: s1Posts(version, op.name, op.fields),
          expectedFrames: [(frame) => {
            assert.equal(frame!.isError, undefined, `SOAP ${version}`);
            assert.equal(frame!.structuredContent.operation, op.name);
            assert.equal(frame!.content[0].text, JSON.stringify(frame!.structuredContent));
            assert.deepEqual(frame!.structuredContent.data, { Result: 0, ErrorMessage: 'ок' });
          }],
        });
        assert.deepEqual(run.list.map((tool) => tool.name), [op.name], `SOAP ${version}: в списке только выбранное имя`);
        const { annotations } = run.list[0] as WireTool & { annotations: { readOnlyHint: boolean; idempotentHint: boolean; destructiveHint: boolean; openWorldHint: boolean } };   // `as`: в списке ровно одно имя (проверено выше), у инструмента ядра есть аннотации
        assert.deepEqual([annotations.readOnlyHint, annotations.idempotentHint, annotations.destructiveHint, annotations.openWorldHint], [false, false, false, true], `${op.name}: аннотации записи`);
        assert.deepEqual([run.counters.posts, run.counters.unexpected, run.counters.oversize], [3, 0, 0]);
        assert.equal(run.exit.code, 0);
      });
    }
  });
}

for (const op of OPS) {
  test(`${op.name}: по stdio/TLS отказ службы (Result=-1) — isError и исход rejected с точными Result и текстом; ответ без результата — unknown и receipt_absent; Fault на методе — unknown, метод один раз, закрытие выполнено, текст Fault не выдаётся`, async (t) => {
    await tlsOrSkip(t, async () => {
      await exerciseOperation<CycleFrame>({
        op: { name: op.name }, argv: argvFor(op.name, '1.1'), forbidden: FORBIDDEN, calls: [{ arguments: op.args }],
        fixture: { protocol: 'https', replies: s1Replies('1.1', op.name, stringResult(op.name, { result: -1, message: 'нет доступа' })) },
        expectedPosts: s1Posts('1.1', op.name, op.fields),
        expectedFrames: [(frame) => { assert.equal(frame!.isError, true); assert.equal(frame!.structuredContent.mcp!.outcome, 'rejected'); assert.equal((frame!.structuredContent.data as { Result: number; ErrorMessage: string }).Result, -1); assert.equal((frame!.structuredContent.data as { Result: number; ErrorMessage: string }).ErrorMessage, 'нет доступа'); }],   // `!`: у отказа с данными есть `mcp`; `as`: data отказа — { Result, ErrorMessage }
      });
      await exerciseOperation<CycleFrame>({
        op: { name: op.name }, argv: argvFor(op.name, '1.1'), forbidden: FORBIDDEN, calls: [{ arguments: op.args }],
        fixture: { protocol: 'https', replies: s1Replies('1.1', op.name, '') },
        expectedPosts: s1Posts('1.1', op.name, op.fields),
        expectedFrames: [(frame) => { assert.equal(frame!.isError, true); assert.equal(frame!.structuredContent.mcp!.outcome, 'unknown'); assert.equal(frame!.structuredContent.mcp!.dataState, 'absent'); assert.equal(frame!.structuredContent.mcp!.warnings![0]!.code, 'receipt_absent'); assert.equal('data' in frame!.structuredContent, false); }],   // `!`: у ответа без квитанции есть `mcp` с предупреждением (иначе TypeError, как и раньше)
      });
      await exerciseOperation<CycleFrame>({
        op: { name: op.name }, argv: argvFor(op.name, '1.1'), forbidden: [...FORBIDDEN, 'SYNTH-FAULT-TEXT'], calls: [{ arguments: op.args }],
        fixture: { protocol: 'https', replies: [openReply('1.1'), { status: 500, body: fault({ text: 'SYNTH-FAULT-TEXT' }), contentType: 'text/xml; charset=utf-8' }, closeReply('1.1')] },
        expectedPosts: s1Posts('1.1', op.name, op.fields),
        expectedFrames: [(frame) => { assert.equal(frame!.isError, true); assert.deepEqual([frame!.structuredContent.error!.code, frame!.structuredContent.error!.outcome, frame!.structuredContent.error!.closeState], ['soap_fault', 'unknown', 'closed']); }],   // `!`: отказ ядра — `error` есть
      });
    });
  });
}

test('AddToBlackList: отрицательный TLS — без доверия к сертификату вход не доставляется (transport_failed в фазе open, исход not_sent, ни одного POST, метод не отправляется)', async (t) => {
  await tlsOrSkip(t, async () => {
    const op = OPS[0]!;   // `!`: операций шесть
    const { result, posts } = await withSoapFixture<{ exit: StdioRun; answer: CycleFrame | undefined }>({ protocol: 'https', replies: s1Replies('1.1', op.name, stringResult(op.name, { result: 0 })) }, async (fx) => {
      let answer: CycleFrame | undefined;
      const exit = await runKernelStdio({ args: [...argvFor(op.name, '1.1'), `--endpoint=${fx.endpoint}`], cert: null, forbidden: ['127.0.0.1', ...FORBIDDEN],
        exchange: async (io) => { await listAllTools(io); io.send(call(5, op.name, op.args)); answer = (await io.read(5) as ToolCallFrame).result; } });   // `as`: ответ `tools/call` — кадр результата
      return { exit, answer };
    });
    assert.equal(result.answer!.isError, true);   // `!`: ответ задаёт обмен внутри замыкания (поток управления этого не видит)
    assert.deepEqual([result.answer!.structuredContent.error!.code, result.answer!.structuredContent.error!.phase, result.answer!.structuredContent.error!.outcome], ['transport_failed', 'open', 'not_sent']);   // `!`: отказ ядра — `error` есть
    assert.equal(posts.length, 0, 'без доверия POST не дошёл');
  });
});
