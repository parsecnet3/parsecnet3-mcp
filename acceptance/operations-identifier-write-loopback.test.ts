// Записи идентификаторов и QR-кодов: поимённые сквозные ворота семи S1-операций (CreateStockIdentifier, DeleteStockIdentifier, DeleteIdentifier, SetIdentifierPrivileges, SetIdentifierExtraData, GenerateParsecQRCode,
// GenerateAdvancedParsecQRCode) на НАСТОЯЩЕМ stdio под --permission и наблюдателем Socket.connect, HTTPS-макет на loopback с одноразовым сертификатом (NODE_EXTRA_CA_CERTS), штатный src/server.ts и штатный реестр.
//  • для КАЖДОГО имени и обеих версий SOAP: ноль попыток соединения до вызова, в списке только выбранное имя с честными аннотациями (Delete* — destructiveHint=true; обе QR — все три подсказки false), три POST с точными
//    телами, успех со всеми полями, ключ сеанса и пароль не попадают в stdout/stderr, код выхода 0, ноль непредвиденных запросов; значения QR и кода карты в stderr отсутствуют (в stdout — только в data);
//  • отказ службы (Result=-1) — rejected; ответ без результата — unknown и receipt_absent; Fault на методе — unknown (метод отправлен один раз, закрытие выполнено, текст Fault не выдаётся);
//  • отрицательный TLS: без доверия к сертификату запрос не доставляется — отказ входа с исходом not_sent, ни одного POST.
// Синтетические значения; службы нет. При REQUIRE_LOOPBACK_TLS=1 пропуск TLS — провал.
import assert from 'node:assert/strict';
import test from 'node:test';
import type { TestContext } from 'node:test';
import { call, listAllTools, runKernelStdio } from './helpers/kernel-stdio.ts';
import type { ToolCallFrame } from './helpers/kernel-stdio.ts';
import { exerciseOperation } from './helpers/exercise-operation.ts';
import { CREDENTIALS, KEYS, closeReply, openReply, s1Posts, s1Replies, stringResult } from '../test/helpers/op-kit.ts';
import type { CycleFrame } from '../test/helpers/op-cycles.ts';
import { fault } from '../test/helpers/expected-xml.ts';
import type { SoapVersion, ToolAnnotations } from '../contracts/kernel.d.mts';
import { CARD, OPS, STRING_OPS, QR_VALUE, okReceipt } from '../test/helpers/identifier-write-ops.ts';
import { FixtureUnavailableError, withSoapFixture } from '../test/helpers/soap-fixture.ts';

const CATALOG_FLAG = '--catalog=2026.09';
const CRED = [`--username=${CREDENTIALS.username}`, `--password=${CREDENTIALS.password}`];
const FORBIDDEN = [KEYS.internal, CREDENTIALS.password];
const argvFor = (name: string, version: SoapVersion) => [CATALOG_FLAG, '--internal-session=allow', ...CRED, `--allow-rule=name:${name}`, `--soap=${version}`];

async function tlsOrSkip(t: TestContext, body: () => Promise<unknown>) {
  try { return await body(); } catch (error) { if (error instanceof FixtureUnavailableError) { t.skip(error.message); return undefined; } throw error; }
}

for (const op of OPS) {
  test(`${op.name}: stdio/TLS на обеих версиях SOAP — ноль попыток до вызова, в списке только это имя с честными аннотациями, три POST с точными телами, успех со всеми полями, ключ сеанса и пароль не выдаются, значения QR и кода карты нет в stderr, код выхода 0`, async (t) => {
    for (const version of ['1.1', '1.2'] as const) {
      await tlsOrSkip(t, async () => {
        const run = await exerciseOperation<CycleFrame>({
          op: { name: op.name }, argv: argvFor(op.name, version), forbidden: FORBIDDEN, calls: [{ arguments: op.args }],
          fixture: { version, protocol: 'https', replies: s1Replies(version, op.name, op.string ? stringResult(op.name, { result: 0, message: 'ок', value: QR_VALUE }) : stringResult(op.name, { result: 0, message: 'ок' })) },
          expectedPosts: s1Posts(version, op.name, op.fields),
          expectedFrames: [(frame) => {
            assert.equal(frame!.isError, undefined, `SOAP ${version}`);
            assert.equal(frame!.structuredContent.operation, op.name);
            assert.equal(frame!.content[0].text, JSON.stringify(frame!.structuredContent));
            assert.deepEqual(frame!.structuredContent.data, op.string ? { Result: 0, ErrorMessage: 'ок', Value: QR_VALUE } : { Result: 0, ErrorMessage: 'ок' });
          }],
        });
        assert.deepEqual(run.list.map((tool) => tool.name), [op.name], `SOAP ${version}: в списке только выбранное имя`);
        const { annotations } = run.list[0] as { name: string; annotations: ToolAnnotations };   // `as`: инструмент в списке есть (проверено выше), его `annotations` — аннотации реестра
        assert.deepEqual([annotations.readOnlyHint, annotations.idempotentHint, annotations.destructiveHint, annotations.openWorldHint], [false, false, op.effect === 'destructive', true], `${op.name}: аннотации`);
        assert.deepEqual([run.counters.posts, run.counters.unexpected, run.counters.oversize], [3, 0, 0]);
        assert.equal(run.exit.code, 0);
        for (const value of [QR_VALUE, CARD, Buffer.from(QR_VALUE).toString('base64')]) assert.ok(!run.exit.stderr.includes(value), `${op.name}: значение в stderr`);
      });
    }
  });
}

for (const op of OPS) {
  test(`${op.name}: по stdio/TLS отказ службы (Result=-1) — isError и исход rejected с точными Result и текстом; ответ без результата — unknown и receipt_absent; Fault на методе — unknown, метод один раз, закрытие выполнено, текст Fault не выдаётся`, async (t) => {
    await tlsOrSkip(t, async () => {
      const value = op.string ? { value: 'SYNTH-REFUSED-VALUE' } : {};
      await exerciseOperation<CycleFrame>({
        op: { name: op.name }, argv: argvFor(op.name, '1.1'), forbidden: FORBIDDEN, calls: [{ arguments: op.args }],
        fixture: { protocol: 'https', replies: s1Replies('1.1', op.name, stringResult(op.name, { result: -1, message: 'нет доступа', ...value })) },
        expectedPosts: s1Posts('1.1', op.name, op.fields),
        expectedFrames: [(frame) => { assert.equal(frame!.isError, true); assert.equal(frame!.structuredContent.mcp!.outcome, 'rejected'); assert.equal((frame!.structuredContent.data as { Result: number }).Result, -1); assert.equal((frame!.structuredContent.data as { ErrorMessage: string }).ErrorMessage, 'нет доступа'); }],   // `!`/`as`: у прикладного отказа есть `mcp`, данные — { Result, ErrorMessage }
      });
      await exerciseOperation<CycleFrame>({
        op: { name: op.name }, argv: argvFor(op.name, '1.1'), forbidden: FORBIDDEN, calls: [{ arguments: op.args }],
        fixture: { protocol: 'https', replies: s1Replies('1.1', op.name, '') },
        expectedPosts: s1Posts('1.1', op.name, op.fields),
        expectedFrames: [(frame) => { assert.equal(frame!.isError, true); assert.equal(frame!.structuredContent.mcp!.outcome, 'unknown'); assert.equal(frame!.structuredContent.mcp!.dataState, 'absent'); assert.equal(frame!.structuredContent.mcp!.warnings![0]!.code, 'receipt_absent'); assert.equal('data' in frame!.structuredContent, false); }],   // `!`: у ответа без результата есть `mcp` и первым предупреждением receipt_absent
      });
      await exerciseOperation<CycleFrame>({
        op: { name: op.name }, argv: argvFor(op.name, '1.1'), forbidden: [...FORBIDDEN, 'SYNTH-FAULT-TEXT'], calls: [{ arguments: op.args }],
        fixture: { protocol: 'https', replies: [openReply('1.1'), { status: 500, body: fault({ text: 'SYNTH-FAULT-TEXT' }), contentType: 'text/xml; charset=utf-8' }, closeReply('1.1')] },
        expectedPosts: s1Posts('1.1', op.name, op.fields),
        expectedFrames: [(frame) => { assert.equal(frame!.isError, true); assert.deepEqual([frame!.structuredContent.error!.code, frame!.structuredContent.error!.outcome, frame!.structuredContent.error!.closeState], ['soap_fault', 'unknown', 'closed']); }],   // `!`: у отказа есть `error`
      });
    });
  });
}

test('QR-операции: по stdio/TLS длинное Value (больше кадра --max-frame-bytes=16384; список инструментов при этом помещается) — frame_limit с исходом executed_unreadable, без data; значение в stdout и stderr отсутствует; три POST, повторов нет', async (t) => {
  await tlsOrSkip(t, async () => {
    for (const op of STRING_OPS) {
      const big = `${QR_VALUE}${'Z'.repeat(20000)}`;
      const run = await exerciseOperation<CycleFrame>({
        op: { name: op.name }, argv: [...argvFor(op.name, '1.1'), '--max-frame-bytes=16384'], forbidden: [...FORBIDDEN, QR_VALUE], calls: [{ arguments: op.args }],
        fixture: { protocol: 'https', replies: s1Replies('1.1', op.name, stringResult(op.name, { result: 0, value: big })) },
        expectedPosts: s1Posts('1.1', op.name, op.fields),
        expectedFrames: [(frame) => { assert.equal(frame!.isError, true); assert.deepEqual([frame!.structuredContent.error!.code, frame!.structuredContent.error!.outcome, 'data' in frame!.structuredContent], ['frame_limit', 'executed_unreadable', false]); }],   // `!`: у отказа есть `error`
      });
      assert.equal(run.counters.posts, 3, op.name);
    }
  });
});

test('DeleteIdentifier: отрицательный TLS — без доверия к сертификату вход не доставляется (transport_failed в фазе open, исход not_sent, ни одного POST, метод не отправляется)', async (t) => {
  await tlsOrSkip(t, async () => {
    const op = OPS.find((item) => item.name === 'DeleteIdentifier')!;   // `!`: DeleteIdentifier есть в таблице операций
    const { result, posts } = await withSoapFixture({ protocol: 'https', replies: s1Replies('1.1', op.name, okReceipt(op)) }, async (fx) => {
      let answer: CycleFrame | undefined;
      const exit = await runKernelStdio({ args: [...argvFor(op.name, '1.1'), `--endpoint=${fx.endpoint}`], cert: null, forbidden: ['127.0.0.1', ...FORBIDDEN],
        exchange: async (io) => { await listAllTools(io); io.send(call(5, op.name, op.args)); answer = (await io.read(5) as ToolCallFrame).result; } });   // `as`: ответ `tools/call` — кадр результата
      return { exit, answer };
    });
    assert.equal(result.answer!.isError, true);   // `!`: сценарий всегда читает ответ
    assert.deepEqual([result.answer!.structuredContent.error!.code, result.answer!.structuredContent.error!.phase, result.answer!.structuredContent.error!.outcome], ['transport_failed', 'open', 'not_sent']);   // `!`: ответ прочитан; у отказа есть `error`
    assert.equal(posts.length, 0, 'без доверия POST не дошёл');
  });
});
