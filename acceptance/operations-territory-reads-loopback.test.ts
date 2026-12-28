// Чтения территорий и оборудования (топология, подгруппы доступа, состояние оборудования; S1): поимённые сквозные проверки четырёх операций (GetTerritoriesHierarhy, GetTerritorySubItems, GetSubAccessGroups,
// GetHardwareState) на НАСТОЯЩЕМ stdio под --permission и наблюдателем Socket.connect, HTTPS-макет на loopback с одноразовым сертификатом (NODE_EXTRA_CA_CERTS), штатный src/server.ts и штатный реестр.
//  • для КАЖДОГО имени и обеих версий SOAP: ноль попыток соединения до вызова, в списке только выбранное имя с честными аннотациями (readOnlyHint, idempotentHint), три POST с точными телами,
//    успех со всеми полями (64-бит строкой, $type по xsi:type), ключ сеанса и пароль не выдаются, код выхода 0;
//  • отказ службы (Fault) — soap_fault без исхода записи, ответ без результата — Absent; xml_invalid при записи неверной формы;
//  • страницы по курсору поверх реального stdio (крупная запись длиннее кадра): либо страницы с ТОЧНОЙ сборкой, либо frame_limit без data (пагинацию ядра ещё предстоит доработать); продолжение без POST; отрицательный TLS.
// Синтетические значения; службы нет. При REQUIRE_LOOPBACK_TLS=1 пропуск TLS — провал.
import assert from 'node:assert/strict';
import test from 'node:test';
import type { TestContext } from 'node:test';
import { call, listAllTools, runKernelStdio } from './helpers/kernel-stdio.ts';
import type { StdioRun, ToolCallFrame, WireTool } from './helpers/kernel-stdio.ts';
import { exerciseOperation } from './helpers/exercise-operation.ts';
import type { SoapVersion } from '../contracts/kernel.d.mts';
import type { CycleFrame } from '../test/helpers/op-cycles.ts';
import { CREDENTIALS, KEYS, closeReply, openReply, s1Posts, s1Replies } from '../test/helpers/op-kit.ts';
import { fault } from '../test/helpers/expected-xml.ts';
import { FixtureUnavailableError, withSoapFixture } from '../test/helpers/soap-fixture.ts';
import { G, OPERATIONS, ZERO, assemble, dataFor, replyFor, syntheticSpecs } from '../test/helpers/territory-reads-kit.ts';
import type { OperationName, Spec } from '../test/helpers/territory-reads-kit.ts';

const CATALOG_FLAG = '--catalog=2026.09';
const CRED = [`--username=${CREDENTIALS.username}`, `--password=${CREDENTIALS.password}`];
const FORBIDDEN = [KEYS.internal, CREDENTIALS.password];
const argvFor = (name: string, version: SoapVersion) => [CATALOG_FLAG, '--internal-session=allow', ...CRED, `--allow-rule=name:${name}`, `--soap=${version}`];

async function tlsOrSkip(t: TestContext, body: () => Promise<unknown>) {
  try { return await body(); } catch (error) { if (error instanceof FixtureUnavailableError) { t.skip(error.message); return undefined; } throw error; }
}

/** Данные успешного ответа: у каждой операции — записи со всеми полями (нулевой GUID, 64-бит, xsi:type наследника, nil-позиция). */
const SPECS = Object.freeze({
  GetTerritoriesHierarhy: [['territory', { ID: ZERO, TYPE: '0', NAME: 'Корень', PARENT_ID: ZERO }], ['component', { ID: G(0x71), TYPE: '3', FEATURE_MASK: '9223372036854775807' }], null],
  GetTerritorySubItems: [['base', { ID: G(0x72) }, { typed: false }], ['territory', { ID: G(0x73) }], ['component', { ID: G(0x74), FEATURE_MASK: '-1' }], null],
  GetSubAccessGroups: [{ SubGroupID: G(0x75), Territories: [G(0x76), G(0x76)] }, { SubGroupID: G(0x77), Territories: undefined }, { SubGroupID: G(0x78), Territories: [] }, null],
  GetHardwareState: [{ TerritoryID: G(0x79), State: '18446744073709551615' }, { TerritoryID: ZERO, State: '0' }, null],
} satisfies Record<OperationName, readonly (Spec | null)[]>);
const OPS = (Object.keys(OPERATIONS) as OperationName[]).map((name) => ({ ...OPERATIONS[name], specs: SPECS[name], contents: replyFor(name, SPECS[name]) }));   // `as`: ключи OPERATIONS — ровно OperationName

for (const op of OPS) {
  test(`${op.name}: stdio/TLS на обеих версиях SOAP — ноль попыток до вызова, в списке только это имя с честными аннотациями, три POST с точными телами, успех со всеми полями, ключ сеанса и пароль не выдаются, код выхода 0`, async (t) => {
    for (const version of ['1.1', '1.2'] as const) {
      await tlsOrSkip(t, async () => {
        const run = await exerciseOperation<CycleFrame>({
          op: { name: op.name }, argv: argvFor(op.name, version), forbidden: FORBIDDEN, calls: [{ arguments: op.args }],
          fixture: { version, protocol: 'https', replies: s1Replies(version, op.name, op.contents) },
          expectedPosts: s1Posts(version, op.name, op.fields),
          expectedFrames: [(frame) => {
            assert.equal(frame!.isError, undefined, `SOAP ${version}`);
            assert.equal(frame!.structuredContent.operation, op.name);
            assert.equal(frame!.content[0].text, JSON.stringify(frame!.structuredContent));
            assert.deepEqual(frame!.structuredContent.data, dataFor(op.name as OperationName, op.specs));   // `as`: `op` взят из OPERATIONS — имя одно из OperationName
          }],
        });
        assert.deepEqual(run.list.map((tool) => tool.name), [op.name], `SOAP ${version}: в списке только выбранное имя`);
        const { annotations } = run.list[0] as WireTool & { annotations: { readOnlyHint: boolean; idempotentHint: boolean; destructiveHint: boolean; openWorldHint: boolean } };   // `as`: в списке ровно одно имя (проверено выше), у инструмента ядра есть аннотации
        assert.deepEqual([annotations.readOnlyHint, annotations.idempotentHint, annotations.destructiveHint, annotations.openWorldHint], [true, true, false, true], `${op.name}: аннотации`);
        assert.deepEqual([run.counters.posts, run.counters.unexpected, run.counters.oversize], [3, 0, 0]);
        assert.equal(run.exit.code, 0);
      });
    }
  });

  test(`${op.name}: по stdio/TLS Fault на методе — soap_fault без исхода записи (метод один раз, закрытие выполнено, текст Fault не выдаётся); ответ без результата — Absent; запись неверной формы — xml_invalid без data`, async (t) => {
    await tlsOrSkip(t, async () => {
      const forbidden = [...FORBIDDEN, 'SYNTH-FAULT-TEXT'];
      await exerciseOperation<CycleFrame>({
        op: { name: op.name }, argv: argvFor(op.name, '1.1'), forbidden, calls: [{ arguments: op.args }],
        fixture: { protocol: 'https', replies: [openReply('1.1'), { status: 500, body: fault({ text: 'SYNTH-FAULT-TEXT' }), contentType: 'text/xml; charset=utf-8' }, closeReply('1.1')] },
        expectedPosts: s1Posts('1.1', op.name, op.fields),
        expectedFrames: [(frame) => { assert.deepEqual([frame!.isError, frame!.structuredContent.error!.code, frame!.structuredContent.error!.outcome, frame!.structuredContent.error!.closeState, 'data' in frame!.structuredContent], [true, 'soap_fault', null, 'closed', false]); }],   // `!`: отказ ядра — `error` есть
      });
      await exerciseOperation<CycleFrame>({
        op: { name: op.name }, argv: argvFor(op.name, '1.1'), forbidden, calls: [{ arguments: op.args }],
        fixture: { protocol: 'https', replies: s1Replies('1.1', op.name, '') },
        expectedPosts: s1Posts('1.1', op.name, op.fields),
        expectedFrames: [(frame) => { assert.deepEqual([frame!.isError, frame!.structuredContent.mcp!.dataState, 'data' in frame!.structuredContent], [undefined, 'absent', false]); }],   // `!`: у ответа без данных есть служебные сведения `mcp`
      });
      await exerciseOperation<CycleFrame>({
        op: { name: op.name }, argv: argvFor(op.name, '1.1'), forbidden, calls: [{ arguments: op.args }],
        fixture: { protocol: 'https', replies: s1Replies('1.1', op.name, op.contents.replace('</', '<ЛИШНИЙ>1</ЛИШНИЙ></')) },
        expectedPosts: s1Posts('1.1', op.name, op.fields),
        expectedFrames: [(frame) => { assert.deepEqual([frame!.isError, frame!.structuredContent.error!.code, frame!.structuredContent.error!.outcome, 'data' in frame!.structuredContent], [true, 'xml_invalid', null, false]); }],   // `!`: отказ ядра — `error` есть
      });
    });
  });
}

test('GetTerritoriesHierarhy: крупный ответ по stdio/TLS (запись с NAME 9000 Б длиннее кадра --max-frame-bytes=12288) — страницы по курсору с ТОЧНОЙ сборкой либо frame_limit без data; продолжение без POST; служба вызывается один раз', async (t) => {
  await tlsOrSkip(t, async () => {
    const name = 'GetTerritoriesHierarhy';
    const specs = [...syntheticSpecs(name, 4), null, ...syntheticSpecs(name, 1, () => ({ NAME: 'N'.repeat(9000) })), ...syntheticSpecs(name, 4)];
    const { result, posts } = await withSoapFixture({ protocol: 'https', replies: s1Replies('1.1', name, replyFor(name, specs)) }, async (fx) => {
      const frames: CycleFrame[] = [];
      const exit = await runKernelStdio({
        args: [...argvFor(name, '1.1'), '--max-frame-bytes=12288', `--endpoint=${fx.endpoint}`], cert: fx.caFile, forbidden: FORBIDDEN,
        exchange: async (io) => {
          await listAllTools(io);
          let id = 10;
          io.send(call(id, name, {}));
          for (;;) {
            const { result: frame } = await io.read(id) as ToolCallFrame;   // `as`: ответ `tools/call` — кадр результата; без `result` чтение падало бы TypeError, как и раньше
            frames.push(frame);
            if (frame.isError || frame.structuredContent.mcp!.page === undefined || frame.structuredContent.mcp!.page.complete) break;   // `!`: у успешного кадра есть `mcp` (иначе TypeError, как и раньше)
            id += 1;
            io.send(call(id, name, { mcpCursor: frame.structuredContent.mcp!.page.cursor }));   // `!`: `mcp` и страница есть (проверено выше)
          }
        },
      });
      return { exit, frames };
    });
    assert.equal(result.exit.code, 0);
    const last = result.frames.at(-1)!;   // `!`: цикл выполнил хотя бы одну итерацию — кадр есть
    if (last.isError) {
      assert.deepEqual([last.structuredContent.error!.code, 'data' in last.structuredContent, result.frames.length], ['frame_limit', false, 1], 'допустимый отказ крупного чтения');   // `!`: отказ ядра — `error` есть
    } else {
      assert.ok(result.frames.length > 2, 'запись не помещается в один кадр');
      assert.deepEqual(assemble(result.frames).data, dataFor(name, specs), 'сборка равна исходному data');
    }
    assert.equal(posts.length, 3, 'страницы — из снимка, служба не вызывается повторно');
  });
});

test('GetHardwareState: отрицательный TLS — без доверия к сертификату вход не доставляется (transport_failed в фазе open, ни одного POST, метод не отправляется); исход чтения null', async (t) => {
  await tlsOrSkip(t, async () => {
    const op = OPS[3]!;   // `!`: операций четыре
    const { result, posts } = await withSoapFixture<{ exit: StdioRun; answer: CycleFrame | undefined }>({ protocol: 'https', replies: s1Replies('1.1', op.name, op.contents) }, async (fx) => {
      let answer: CycleFrame | undefined;
      const exit = await runKernelStdio({ args: [...argvFor(op.name, '1.1'), `--endpoint=${fx.endpoint}`], cert: null, forbidden: ['127.0.0.1', ...FORBIDDEN],
        exchange: async (io) => { await listAllTools(io); io.send(call(5, op.name, op.args)); answer = (await io.read(5) as ToolCallFrame).result; } });   // `as`: ответ `tools/call` — кадр результата
      return { exit, answer };
    });
    assert.equal(result.answer!.isError, true);   // `!`: ответ задаёт обмен внутри замыкания (поток управления этого не видит)
    assert.deepEqual([result.answer!.structuredContent.error!.code, result.answer!.structuredContent.error!.phase, result.answer!.structuredContent.error!.outcome], ['transport_failed', 'open', null]);   // `!`: отказ ядра — `error` есть
    assert.equal(posts.length, 0, 'без доверия POST не дошёл');
  });
});
