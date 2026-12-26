// Группы доступа: поимённые сквозные проверки восьми S1-записей групп доступа (CreateAccessGroup, CreateTempAccessGroup, CreateVehicleAccessGroup, CreateVehicleTempAccessGroup,
// AddSubAccessGroup, DeleteAccessGroup, DeleteSubAccessGroup, SetInheritedAccessGroups) на НАСТОЯЩЕМ stdio под --permission и наблюдателем Socket.connect, HTTPS-макет на loopback
// с одноразовым сертификатом (NODE_EXTRA_CA_CERTS), штатный src/server.mjs и штатный реестр.
//  • для КАЖДОГО имени и обеих версий SOAP: ноль попыток соединения до вызова, в списке только выбранное имя с честными аннотациями записи (Delete* — destructiveHint=true), три POST с точными
//    телами, успех со всеми полями, ключ сеанса и пароль не попадают в stdout/stderr, код выхода 0, ноль непредвиденных запросов;
//  • отказ службы (Result=-1) — rejected; ответ без результата — unknown и receipt_absent; Fault на методе — unknown (метод отправлен один раз, закрытие выполнено, текст Fault не выдаётся);
//  • отрицательный TLS: без доверия к сертификату запрос не доставляется — отказ входа с исходом not_sent, ни одного POST.
// Синтетические значения; службы нет. При REQUIRE_LOOPBACK_TLS=1 пропуск TLS — провал.
import assert from 'node:assert/strict';
import test from 'node:test';
import { call, listAllTools, runKernelStdio } from './helpers/kernel-stdio.mjs';
import { exerciseOperation } from './helpers/exercise-operation.mjs';
import { CREDENTIALS, KEYS, closeReply, openReply, s1Posts, s1Replies, stringResult } from '../test/helpers/op-kit.mjs';
import { fault } from '../test/helpers/expected-xml.mjs';
import { FixtureUnavailableError, withSoapFixture } from '../test/helpers/soap-fixture.mjs';

const CATALOG_FLAG = '--catalog=2026.09';
const CRED = [`--username=${CREDENTIALS.username}`, `--password=${CREDENTIALS.password}`];
const FORBIDDEN = [KEYS.internal, CREDENTIALS.password];
const G = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const SCHEDULE = G(0x51), GROUP = G(0xa1), SUB = G(0xb1);
const guids = (name, list) => [name, list.map((guid) => ['guid', guid])];
const argvFor = (name, version) => [CATALOG_FLAG, '--internal-session=allow', ...CRED, `--allow-rule=name:${name}`, `--soap=${version}`];

async function tlsOrSkip(t, body) {
  try { return await body(); } catch (error) { if (error instanceof FixtureUnavailableError) { t.skip(error.message); return undefined; } throw error; }
}

const OPS = [
  { name: 'CreateAccessGroup', args: { groupName: 'Склад', scheduleID: SCHEDULE, territories: [G(1), G(2)] }, fields: [['groupName', 'Склад'], ['scheduleID', SCHEDULE], guids('territories', [G(1), G(2)])], guid: true, destructive: false },
  { name: 'CreateTempAccessGroup', args: { scheduleID: SCHEDULE, territories: [] }, fields: [['scheduleID', SCHEDULE], ['territories', []]], guid: true, destructive: false },
  { name: 'CreateVehicleAccessGroup', args: { scheduleID: SCHEDULE }, fields: [['scheduleID', SCHEDULE]], guid: true, destructive: false },
  { name: 'CreateVehicleTempAccessGroup', args: { scheduleID: SCHEDULE, territories: [G(3), G(3)] }, fields: [['scheduleID', SCHEDULE], guids('territories', [G(3), G(3)])], guid: true, destructive: false },
  { name: 'AddSubAccessGroup', args: { accessGroupID: GROUP, scheduleID: SCHEDULE, territories: [G(4)] }, fields: [['accessGroupID', GROUP], ['scheduleID', SCHEDULE], guids('territories', [G(4)])], guid: true, destructive: false },
  { name: 'DeleteAccessGroup', args: { accessGroupID: GROUP }, fields: [['accessGroupID', GROUP]], destructive: true },
  { name: 'DeleteSubAccessGroup', args: { accessGroupID: GROUP, subGroupID: SUB }, fields: [['accessGroupID', GROUP], ['subGroupID', SUB]], destructive: true },
  { name: 'SetInheritedAccessGroups', args: { accessGroupID: GROUP, inheritedGroups: [G(8), G(7)] }, fields: [['accessGroupID', GROUP], guids('inheritedGroups', [G(8), G(7)])], destructive: false },
];
const contentsOf = (op, extra) => stringResult(op.name, { result: 0, ...(op.guid ? { value: G(0xe1) } : {}), ...extra });
const expectedData = (op) => (op.guid ? { Result: 0, ErrorMessage: 'ок', Value: G(0xe1) } : { Result: 0, ErrorMessage: 'ок' });

for (const op of OPS) {
  test(`${op.name}: stdio/TLS на обеих версиях SOAP — ноль попыток до вызова, в списке только это имя с аннотациями записи, три POST с точными телами, успех со всеми полями, ключ сеанса и пароль не выдаются, код выхода 0`, async (t) => {
    for (const version of ['1.1', '1.2']) {
      await tlsOrSkip(t, async () => {
        const run = await exerciseOperation({
          op: { name: op.name }, argv: argvFor(op.name, version), forbidden: FORBIDDEN, calls: [{ arguments: op.args }],
          fixture: { version, protocol: 'https', replies: s1Replies(version, op.name, contentsOf(op, { message: 'ок' })) },
          expectedPosts: s1Posts(version, op.name, op.fields),
          expectedFrames: [(frame) => {
            assert.equal(frame.isError, undefined, `SOAP ${version}`);
            assert.equal(frame.structuredContent.operation, op.name);
            assert.equal(frame.content[0].text, JSON.stringify(frame.structuredContent));
            assert.deepEqual(frame.structuredContent.data, expectedData(op));
          }],
        });
        assert.deepEqual(run.list.map((tool) => tool.name), [op.name], `SOAP ${version}: в списке только выбранное имя`);
        const { annotations } = run.list[0];
        assert.deepEqual([annotations.readOnlyHint, annotations.idempotentHint, annotations.destructiveHint, annotations.openWorldHint], [false, false, op.destructive, true], `${op.name}: аннотации записи`);
        assert.deepEqual([run.counters.posts, run.counters.unexpected, run.counters.oversize], [3, 0, 0]);
        assert.equal(run.exit.code, 0);
      });
    }
  });
}

for (const op of OPS) {
  test(`${op.name}: по stdio/TLS отказ службы (Result=-1) — isError и исход rejected с точными Result и текстом; ответ без результата — unknown и receipt_absent; Fault на методе — unknown, метод один раз, закрытие выполнено, текст Fault не выдаётся`, async (t) => {
    await tlsOrSkip(t, async () => {
      const guid = op.guid ? { value: G(0) } : {};
      await exerciseOperation({
        op: { name: op.name }, argv: argvFor(op.name, '1.1'), forbidden: FORBIDDEN, calls: [{ arguments: op.args }],
        fixture: { protocol: 'https', replies: s1Replies('1.1', op.name, stringResult(op.name, { result: -1, message: 'нет доступа', ...guid })) },
        expectedPosts: s1Posts('1.1', op.name, op.fields),
        expectedFrames: [(frame) => { assert.equal(frame.isError, true); assert.equal(frame.structuredContent.mcp.outcome, 'rejected'); assert.equal(frame.structuredContent.data.Result, -1); assert.equal(frame.structuredContent.data.ErrorMessage, 'нет доступа'); }],
      });
      await exerciseOperation({
        op: { name: op.name }, argv: argvFor(op.name, '1.1'), forbidden: FORBIDDEN, calls: [{ arguments: op.args }],
        fixture: { protocol: 'https', replies: s1Replies('1.1', op.name, '') },
        expectedPosts: s1Posts('1.1', op.name, op.fields),
        expectedFrames: [(frame) => { assert.equal(frame.isError, true); assert.equal(frame.structuredContent.mcp.outcome, 'unknown'); assert.equal(frame.structuredContent.mcp.dataState, 'absent'); assert.equal(frame.structuredContent.mcp.warnings[0].code, 'receipt_absent'); assert.equal('data' in frame.structuredContent, false); }],
      });
      await exerciseOperation({
        op: { name: op.name }, argv: argvFor(op.name, '1.1'), forbidden: [...FORBIDDEN, 'SYNTH-FAULT-TEXT'], calls: [{ arguments: op.args }],
        fixture: { protocol: 'https', replies: [openReply('1.1'), { status: 500, body: fault({ text: 'SYNTH-FAULT-TEXT' }), contentType: 'text/xml; charset=utf-8' }, closeReply('1.1')] },
        expectedPosts: s1Posts('1.1', op.name, op.fields),
        expectedFrames: [(frame) => { assert.equal(frame.isError, true); assert.deepEqual([frame.structuredContent.error.code, frame.structuredContent.error.outcome, frame.structuredContent.error.closeState], ['soap_fault', 'unknown', 'closed']); }],
      });
    });
  });
}

test('DeleteAccessGroup: отрицательный TLS — без доверия к сертификату вход не доставляется (transport_failed в фазе open, исход not_sent, ни одного POST, метод не отправляется)', async (t) => {
  await tlsOrSkip(t, async () => {
    const op = OPS.find((item) => item.name === 'DeleteAccessGroup');
    const { result, posts } = await withSoapFixture({ protocol: 'https', replies: s1Replies('1.1', op.name, contentsOf(op)) }, async (fx) => {
      let answer;
      const exit = await runKernelStdio({ args: [...argvFor(op.name, '1.1'), `--endpoint=${fx.endpoint}`], cert: null, forbidden: ['127.0.0.1', ...FORBIDDEN],
        exchange: async (io) => { await listAllTools(io); io.send(call(5, op.name, op.args)); answer = (await io.read(5)).result; } });
      return { exit, answer };
    });
    assert.equal(result.answer.isError, true);
    assert.deepEqual([result.answer.structuredContent.error.code, result.answer.structuredContent.error.phase, result.answer.structuredContent.error.outcome], ['transport_failed', 'open', 'not_sent']);
    assert.equal(posts.length, 0, 'без доверия POST не дошёл');
  });
});
