// Расписания и праздники: поимённые сквозные ворота восьми S1-записей (CreateAccessSchedule, SaveSchedule, SetScheduleDays, SetScheduleFix, DeleteSchedule, DeleteScheduleDays,
// SetHolidays, DeleteHolidays) на НАСТОЯЩЕМ stdio под --permission и наблюдателем Socket.connect, HTTPS-макет на loopback с одноразовым сертификатом (NODE_EXTRA_CA_CERTS), штатный src/server.ts и
// штатный реестр.
//  • для КАЖДОГО имени и обеих версий SOAP: ноль попыток соединения до вызова, в списке только выбранное имя с честными аннотациями записи (Delete* — destructiveHint=true), три POST с точными
//    телами (xsi:type, xsi:nil, dateTime с поясом), успех со всеми полями, ключ сеанса и пароль не попадают в stdout/stderr, код выхода 0, ноль непредвиденных запросов;
//  • отказ службы (Result=-1) — rejected; ответ без результата — unknown и receipt_absent; Fault на методе — unknown (метод отправлен один раз, закрытие выполнено, текст Fault не выдаётся);
//  • отрицательный TLS: без доверия к сертификату запрос не доставляется — отказ входа с исходом not_sent, ни одного POST.
// Синтетические значения; службы нет. При REQUIRE_LOOPBACK_TLS=1 пропуск TLS — провал.
import assert from 'node:assert/strict';
import test from 'node:test';
import type { TestContext } from 'node:test';
import { call, listAllTools, runKernelStdio } from './helpers/kernel-stdio.ts';
import type { ToolCallFrame } from './helpers/kernel-stdio.ts';
import { exerciseOperation } from './helpers/exercise-operation.ts';
import { CREDENTIALS, KEYS, closeReply, openReply, s1Replies, stringResult } from '../test/helpers/op-kit.ts';
import type { CycleFrame } from '../test/helpers/op-cycles.ts';
import { fault } from '../test/helpers/expected-xml.ts';
import type { SoapVersion } from '../contracts/kernel.d.mts';
import { L, cyclePosts, datesNode, daysNode, holidaysNode, scheduleNode } from '../test/helpers/schedule-xml.ts';
import { FixtureUnavailableError, withSoapFixture } from '../test/helpers/soap-fixture.ts';

const CATALOG_FLAG = '--catalog=2026.09';
const CRED = [`--username=${CREDENTIALS.username}`, `--password=${CREDENTIALS.password}`];
const FORBIDDEN = [KEYS.internal, CREDENTIALS.password];
const g = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const SID = g(0xa1);
const argvFor = (name: string, version: SoapVersion) => [CATALOG_FLAG, '--internal-session=allow', ...CRED, `--allow-rule=name:${name}`, `--soap=${version}`];

async function tlsOrSkip(t: TestContext, body: () => Promise<void>) {
  try { return await body(); } catch (error) { if (error instanceof FixtureUnavailableError) { t.skip(error.message); return undefined; } throw error; }
}

const ACCESS = { ID: SID, NAME: 'Офис', DESC: 'Рабочие дни', IS_WEEK: true, HOLIDAYS_ACTION: 0 };
const WORKTIME = { $type: 'WorktimeSchedule', ID: SID, NAME: 'Смена', IS_WEEK: false, HOLIDAYS_ACTION: 1, HOURS_PER_WEEK: 40, HOURS_PER_DAY: 8 };
const DAYS = [{ DATE: '2026-01-05T00:00:00.5+03:00', INDEX: 1, INTERVALS: [{ $type: 'WorktimeInterval', START: '2026-01-05T09:00:00Z', END: '2026-01-05T18:00:00Z', TYPE: 0 }, null] }, null, { $type: 'ScheduleFix', DATE: '2026-01-06T00:00:00', INDEX: 0, ACTION: 1 }];
const FIXES = [{ DATE: '2026-02-01T00:00:00', INDEX: 0, ACTION: 1, INTERVALS: [{ START: '2026-02-01T09:00:00', END: '2026-02-01T10:00:00' }] }, null];
const HOLIDAYS = [{ NAME: 'Новый год', MONTH: 1, DAY: 1 }, null];
const DATES = ['2026-01-05T00:00:00', '2026-01-12T00:00:00+03:00'];

const OPS = [
  { name: 'CreateAccessSchedule', args: { schedule: WORKTIME, days: DAYS }, nodes: [scheduleNode('schedule', WORKTIME), daysNode('days', 'ScheduleDay', DAYS)], destructive: false, guid: true,
    contents: stringResult('CreateAccessSchedule', { result: 0, message: 'ок', value: g(0xe1) }), check: (data: unknown) => assert.deepEqual(data, { Result: 0, ErrorMessage: 'ок', Value: g(0xe1) }) },
  { name: 'SaveSchedule', args: { schedule: { $type: 'AccessSchedule', ...ACCESS } }, nodes: [scheduleNode('schedule', { $type: 'AccessSchedule', ...ACCESS })], destructive: false },
  { name: 'SetScheduleDays', args: { scheduleID: SID, days: DAYS }, nodes: [L('scheduleID', SID), daysNode('days', 'ScheduleDay', DAYS)], destructive: false },
  { name: 'SetScheduleFix', args: { scheduleID: SID, fixes: FIXES }, nodes: [L('scheduleID', SID), daysNode('fixes', 'ScheduleFix', FIXES)], destructive: false },
  { name: 'DeleteSchedule', args: { scheduleID: SID }, nodes: [L('scheduleID', SID)], destructive: true },
  { name: 'DeleteScheduleDays', args: { scheduleID: SID, days: DATES }, nodes: [L('scheduleID', SID), datesNode(DATES)], destructive: true },
  { name: 'SetHolidays', args: { holidays: HOLIDAYS }, nodes: [holidaysNode('holidays', HOLIDAYS)], destructive: false },
  { name: 'DeleteHolidays', args: { holidays: HOLIDAYS }, nodes: [holidaysNode('holidays', HOLIDAYS)], destructive: true },
].map((op) => ({
  ...op,
  contents: op.contents ?? stringResult(op.name, { result: 0 }),
  check: op.check ?? ((data: unknown) => assert.deepEqual(data, { Result: 0 })),
}));

for (const op of OPS) {
  test(`${op.name}: stdio/TLS на обеих версиях SOAP — ноль попыток до вызова, в списке только это имя с аннотациями записи, три POST с точными телами, успех со всеми полями, ключ сеанса и пароль не выдаются, код выхода 0`, async (t) => {
    for (const version of ['1.1', '1.2'] as const) {
      await tlsOrSkip(t, async () => {
        const run = await exerciseOperation<CycleFrame>({
          op: { name: op.name }, argv: argvFor(op.name, version), forbidden: FORBIDDEN, calls: [{ arguments: op.args }],
          fixture: { version, protocol: 'https', replies: s1Replies(version, op.name, op.contents) },
          expectedPosts: cyclePosts(version, op.name, op.nodes),
          expectedFrames: [(frame) => {
            assert.equal(frame!.isError, undefined, `SOAP ${version}`);
            assert.equal(frame!.structuredContent.operation, op.name);
            assert.equal(frame!.content[0].text, JSON.stringify(frame!.structuredContent));
            op.check(frame!.structuredContent.data);
          }],
        });
        assert.deepEqual(run.list.map((tool) => tool.name), [op.name], `SOAP ${version}: в списке только выбранное имя`);
        const { annotations } = run.list[0]! as { name: string; annotations: { readOnlyHint: boolean; idempotentHint: boolean; destructiveHint: boolean; openWorldHint: boolean } };   // `!`: имя в списке проверено строкой выше; `as`: у WireTool поля — unknown, форма аннотаций инструмента по контракту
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
      const guid = op.guid ? { value: g(0) } : {};
      await exerciseOperation<CycleFrame>({
        op: { name: op.name }, argv: argvFor(op.name, '1.1'), forbidden: FORBIDDEN, calls: [{ arguments: op.args }],
        fixture: { protocol: 'https', replies: s1Replies('1.1', op.name, stringResult(op.name, { result: -1, message: 'нет доступа', ...guid })) },
        expectedPosts: cyclePosts('1.1', op.name, op.nodes),
        expectedFrames: [(frame) => { assert.equal(frame!.isError, true); assert.equal(frame!.structuredContent.mcp!.outcome, 'rejected'); assert.equal((frame!.structuredContent.data as { Result: unknown }).Result, -1); assert.equal((frame!.structuredContent.data as { ErrorMessage: unknown }).ErrorMessage, 'нет доступа'); }],   // `!`: у отказа службы есть `mcp`; `as`: data — { Result, ErrorMessage }
      });
      await exerciseOperation<CycleFrame>({
        op: { name: op.name }, argv: argvFor(op.name, '1.1'), forbidden: FORBIDDEN, calls: [{ arguments: op.args }],
        fixture: { protocol: 'https', replies: s1Replies('1.1', op.name, '') },
        expectedPosts: cyclePosts('1.1', op.name, op.nodes),
        expectedFrames: [(frame) => { assert.equal(frame!.isError, true); assert.equal(frame!.structuredContent.mcp!.outcome, 'unknown'); assert.equal(frame!.structuredContent.mcp!.dataState, 'absent'); assert.equal(frame!.structuredContent.mcp!.warnings![0]!.code, 'receipt_absent'); assert.equal('data' in frame!.structuredContent, false); }],   // `!`: у ответа без результата есть `mcp` и его предупреждение
      });
      await exerciseOperation<CycleFrame>({
        op: { name: op.name }, argv: argvFor(op.name, '1.1'), forbidden: [...FORBIDDEN, 'SYNTH-FAULT-TEXT'], calls: [{ arguments: op.args }],
        fixture: { protocol: 'https', replies: [openReply('1.1'), { status: 500, body: fault({ text: 'SYNTH-FAULT-TEXT' }), contentType: 'text/xml; charset=utf-8' }, closeReply('1.1')] },
        expectedPosts: cyclePosts('1.1', op.name, op.nodes),
        expectedFrames: [(frame) => { assert.equal(frame!.isError, true); assert.deepEqual([frame!.structuredContent.error!.code, frame!.structuredContent.error!.outcome, frame!.structuredContent.error!.closeState], ['soap_fault', 'unknown', 'closed']); }],   // `!`: отказ ядра — `error` есть
      });
    });
  });
}

test('DeleteSchedule: отрицательный TLS — без доверия к сертификату вход не доставляется (transport_failed в фазе open, исход not_sent, ни одного POST, метод не отправляется)', async (t) => {
  await tlsOrSkip(t, async () => {
    const op = OPS[4]!;   // `!`: в OPS восемь записей
    const { result, posts } = await withSoapFixture({ protocol: 'https', replies: s1Replies('1.1', op.name, op.contents) }, async (fx) => {
      let answer: CycleFrame | undefined;
      const exit = await runKernelStdio({ args: [...argvFor(op.name, '1.1'), `--endpoint=${fx.endpoint}`], cert: null, forbidden: ['127.0.0.1', ...FORBIDDEN],
        exchange: async (io) => { await listAllTools(io); io.send(call(5, op.name, op.args)); answer = (await io.read(5) as ToolCallFrame).result; } });   // `as`: ответ `tools/call` — кадр результата ядра
      return { exit, answer };
    });
    assert.equal(result.answer!.isError, true);   // `!`: обмен записал ответ до выхода процесса
    assert.deepEqual([result.answer!.structuredContent.error!.code, result.answer!.structuredContent.error!.phase, result.answer!.structuredContent.error!.outcome], ['transport_failed', 'open', 'not_sent']);   // `!`: отказ входа — `error` есть
    assert.equal(posts.length, 0, 'без доверия POST не дошёл');
  });
});
