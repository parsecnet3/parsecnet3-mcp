// Сеансы редактирования: четыре операции на НАСТОЯЩЕМ stdio под --permission и наблюдателем Socket.connect, HTTPS-макет на loopback с одноразовым сертификатом (NODE_EXTRA_CA_CERTS), штатный
// src/server.ts и штатный реестр (набор операторских сеансов принят: операторский сеанс открывает НАСТОЯЩИЙ OpenSession). Сценарии: барьер «ноль соединений до первого вызова», в списке только выбранные имена со схемами; полный цикл
// OpenSession → Open…EditingSession → Close…EditingSession → CloseSession на обеих версиях SOAP с точными телами POST (в закрытии редактора sessionID нет); ключ редактирования, ключ сеанса и пароль не попадают в
// stdout и stderr; повторное закрытие и закрытие после закрытия родителя — ref_invalid без POST; отказ, Fault и карантин открывателя (ёмкость --max-refs); неподтверждённое закрытие редактора сохраняет ссылку;
// выбор одного закрывателя без реквизитов и без соединений. Синтетические значения; службы нет. При REQUIRE_LOOPBACK_TLS=1 пропуск TLS — провал.
import assert from 'node:assert/strict';
import test from 'node:test';
import type { TestContext } from 'node:test';
import { assertNoAttemptsBeforeCall, call, listAllTools, runKernelStdio } from './helpers/kernel-stdio.ts';
import type { StdioExchange, ToolCallFrame, WireTool } from './helpers/kernel-stdio.ts';
import { CREDENTIALS } from '../test/helpers/op-kit.ts';
import type { CycleFrame } from '../test/helpers/op-cycles.ts';
import { fault, request } from '../test/helpers/expected-xml.ts';
import type { SoapVersion } from '../contracts/kernel.d.mts';
import { SKEYS, openReply } from '../test/helpers/session-kit.ts';
import { EDIT_KEYS, KIND_LIST, NIL_GUID, OBJECT_ID, REF_FORM, closeEditReply, openEditReply, sessionCloseReply } from '../test/helpers/editing-sessions-kit.ts';
import type { EditKind } from '../test/helpers/editing-sessions-kit.ts';
import { FixtureUnavailableError, withSoapFixture } from '../test/helpers/soap-fixture.ts';
import type { FixturePost, FixtureReply } from '../test/helpers/soap-fixture.ts';

/** Инструмент из `tools/list` в объёме, который читают проверки схемы и аннотаций. */
type EditorTool = WireTool & { inputSchema: { required: string[]; properties: Record<string, unknown> }; annotations: { readOnlyHint?: boolean; destructiveHint?: boolean } };
type RefData = Record<EditKind['refArg'], string>;   // `data` открывателя редактирования: ссылка под именем `def.refArg`
type OpenSessionData = { Value: { sessionRef: string } };   // `data` открытия операторского сеанса
type RejectedData = { Result: number; ErrorMessage: string };   // `data` отказа службы
/** Параметры полного прогона: ответы макета, имена для `--allow-rule`, сценарий обмена и добавки командной строки. */
type ExchangeOptions = { version: SoapVersion; replies: readonly FixtureReply[]; names: readonly string[]; script: (scenario: { io: StdioExchange; frames: CycleFrame[]; list: WireTool[] }) => Promise<void>; extra?: string[]; withCredentials?: boolean };

const FORBIDDEN = [SKEYS.session, EDIT_KEYS.first, EDIT_KEYS.second, CREDENTIALS.password, 'SYNTH-FAULT-TEXT'];
const namesOf = (def: EditKind) => ['OpenSession', def.open, def.close, 'CloseSession'];
const argvFor = (version: SoapVersion, names: readonly string[], extra: string[] = []) => ['--catalog=2026.09', `--username=${CREDENTIALS.username}`, `--password=${CREDENTIALS.password}`, `--allow-rule=name:${names.join(',')}`, `--soap=${version}`, ...extra];
const faultReply = () => ({ status: 500, body: fault({ text: 'SYNTH-FAULT-TEXT' }), contentType: 'text/xml; charset=utf-8' });

async function tlsOrSkip(t: TestContext, body: () => Promise<unknown>) {
  try { return await body(); } catch (error) { if (error instanceof FixtureUnavailableError) { t.skip(error.message); return undefined; } throw error; }
}
/** Полный прогон: барьер «ноль до вызова», затем интерактивный обмен `script(io)` в том же запуске; возвращает { result, posts, counters }. */
function exchange({ version, replies, names, script, extra = [], withCredentials = true }: ExchangeOptions) {
  return withSoapFixture({ protocol: 'https', version, replies }, async (fx) => {
    const base = withCredentials ? argvFor(version, names, extra) : ['--catalog=2026.09', `--allow-rule=name:${names.join(',')}`, `--soap=${version}`, ...extra];
    const args = [...base, `--endpoint=${fx.endpoint}`];
    const barrier = await assertNoAttemptsBeforeCall({ args, cert: fx.caFile, forbidden: FORBIDDEN });
    assert.deepEqual(fx.counters(), { tcp: 0, tls: 0, posts: 0, unexpected: 0, oversize: 0 }, 'до первого вызова макет не видел соединений');
    const frames: CycleFrame[] = [];
    let list: WireTool[] | undefined;
    const exit = await runKernelStdio({ args, cert: fx.caFile, forbidden: FORBIDDEN, barrier: barrier.barrier, exchange: async (io) => { list = await listAllTools(io); await script({ io, frames, list }); } });
    return { exit, frames, list };
  });
}
const send = async (io: StdioExchange, frames: CycleFrame[], id: number, name: string, args: unknown) => { io.send(call(id, name, args)); const frame = (await io.read(id) as ToolCallFrame).result; frames.push(frame); return frame; };   // `as`: ответ `tools/call` — кадр результата; без `result` чтение падало бы TypeError, как и раньше
const bodies = (posts: FixturePost[]) => posts.map((post) => post.body.toString('utf8'));

for (const def of KIND_LIST) {
  for (const version of ['1.1', '1.2'] as const) {
    test(`${def.open}/${def.close}, SOAP ${version} по stdio/TLS: OpenSession → два открытия → закрытие первого → CloseSession — пять POST с точными телами (в закрытии редактора sessionID нет), список только выбранных имён, ключи и пароль не выдаются, повторное закрытие закрытой ссылки и закрытие ВТОРОЙ ссылки, бывшей живой при закрытии родителя, — ref_invalid без POST, код выхода 0`, async (t) => {
      await tlsOrSkip(t, async () => {
        const replies = [openReply({ version }), openEditReply(def.open, { version }), openEditReply(def.open, { version, value: EDIT_KEYS.second }), closeEditReply(def.close, version), sessionCloseReply(version)];
        const { result, posts, counters } = await exchange({ version, replies, names: namesOf(def), script: async ({ io, frames, list }) => {
          assert.deepEqual(list.map((tool) => tool.name).sort(), [...namesOf(def)].sort());
          const opener = list.find((tool) => tool.name === def.open) as EditorTool, closer = list.find((tool) => tool.name === def.close) as EditorTool;   // `as`: у открывателя и закрывателя из tools/list есть схема и аннотации; отсутствие инструмента — TypeError на чтении, как и раньше
          assert.deepEqual([[...opener.inputSchema.required].sort(), Object.keys(opener.inputSchema.properties).sort(), opener.annotations.readOnlyHint, opener.annotations.destructiveHint], [[def.idArg, 'sessionRef'].sort(), [def.idArg, 'sessionRef'].sort(), false, false]);
          assert.deepEqual([closer.inputSchema.required, Object.keys(closer.inputSchema.properties), closer.annotations.readOnlyHint, closer.annotations.destructiveHint], [[def.refArg], [def.refArg], false, false]);
          const sessionRef = ((await send(io, frames, 10, 'OpenSession', {})).structuredContent.data as OpenSessionData).Value.sessionRef;   // `as`: data открытия сессии — { Result, Value: { sessionRef } }
          const opened = await send(io, frames, 11, def.open, { sessionRef, [def.idArg]: OBJECT_ID });
          const ref = (opened.structuredContent.data as RefData)[def.refArg];   // `as`: data открытия редактирования — ссылка под именем `def.refArg`
          assert.match(ref, REF_FORM(def.prefix));
          assert.ok(!('Value' in (opened.structuredContent.data as RefData)));   // `as`: data открытия редактирования — запись
          // вторая дочерняя ссылка остаётся ЖИВОЙ в момент закрытия родителя — именно она проверяется после CloseSession (ссылка первого редактора к тому времени уже закрыта своим вызовом)
          const other = ((await send(io, frames, 12, def.open, { sessionRef, [def.idArg]: OBJECT_ID })).structuredContent.data as RefData)[def.refArg];   // `as`: data открытия редактирования — ссылка под именем `def.refArg`
          assert.notEqual(other, ref);
          const closed = await send(io, frames, 13, def.close, { [def.refArg]: ref });
          assert.deepEqual([closed.isError, 'data' in closed.structuredContent, closed.structuredContent.mcp!.dataState], [undefined, false, 'absent']);   // `!`: у ответа без данных есть `mcp`
          await send(io, frames, 14, def.close, { [def.refArg]: ref });          // повтор по уже закрытой ссылке — отдельный сценарий: ref_invalid без POST
          await send(io, frames, 15, 'CloseSession', { sessionRef });
          await send(io, frames, 16, def.close, { [def.refArg]: other });       // живая на момент закрытия родителя дочерняя ссылка: ref_invalid без POST
        } });
        assert.equal(result.exit.code, 0, result.exit.stderr);
        assert.deepEqual(result.frames.slice(0, 4).map((frame) => frame.isError), [undefined, undefined, undefined, undefined]);
        for (const index of [4, 6]) assert.deepEqual([result.frames[index]!.isError, result.frames[index]!.structuredContent.error!.code, result.frames[index]!.structuredContent.error!.outcome], [true, 'ref_invalid', 'not_sent'], `кадр ${index}`);   // `!`: сценарий делает семь вызовов, у отказа есть `error`
        assert.equal(result.frames[5]!.isError, undefined, 'CloseSession подтверждён');   // `!`: сценарий делает семь вызовов
        const expected = [request({ version, method: 'OpenSession', fields: [['domain', undefined], ['userName', CREDENTIALS.username], ['password', CREDENTIALS.password]] }),
          request({ version, method: def.open, fields: [['sessionID', SKEYS.session], [def.idArg, OBJECT_ID]] }), request({ version, method: def.open, fields: [['sessionID', SKEYS.session], [def.idArg, OBJECT_ID]] }),
          request({ version, method: def.close, fields: [[def.wireKey, EDIT_KEYS.first]] }), request({ version, method: 'CloseSession', fields: [['sessionID', SKEYS.session]] })];
        assert.deepEqual(bodies(posts), expected);
        assert.deepEqual([counters.posts, counters.unexpected, counters.oversize], [5, 0, 0], 'пять POST: вход, два открытия, закрытие первого редактора, закрытие сеанса; повторы и закрытие после родителя POST не создают');
        const everything = JSON.stringify(result.frames) + result.exit.stderr;
        for (const marker of FORBIDDEN) assert.ok(!everything.toLowerCase().includes(marker.toLowerCase()), 'маркер не выдаётся');
      });
    });
  }

  test(`${def.open} по stdio/TLS: отказ службы (Result=-1) — rejected без ссылки; Fault — unknown, ссылки нет, карантин занимает место (--max-refs=2): следующее открытие — ref_capacity до сети (not_sent); ровно по одному POST на вызов, текст Fault и ключи не выдаются`, async (t) => {
    await tlsOrSkip(t, async () => {
      const replies = [openReply(), openEditReply(def.open, { result: -1, message: 'нет доступа', value: NIL_GUID }), faultReply()];
      const { result, posts, counters } = await exchange({ version: '1.1', replies, names: namesOf(def), extra: ['--max-refs=2'], script: async ({ io, frames }) => {
        const sessionRef = ((await send(io, frames, 10, 'OpenSession', {})).structuredContent.data as OpenSessionData).Value.sessionRef;   // `as`: data открытия сессии — { Result, Value: { sessionRef } }
        await send(io, frames, 11, def.open, { sessionRef, [def.idArg]: OBJECT_ID });
        await send(io, frames, 12, def.open, { sessionRef, [def.idArg]: OBJECT_ID });
        await send(io, frames, 13, def.open, { sessionRef, [def.idArg]: OBJECT_ID });
      } });
      assert.equal(result.exit.code, 0, result.exit.stderr);
      const [, rejected, unknown, capacity] = result.frames as [CycleFrame, CycleFrame, CycleFrame, CycleFrame];   // `as`: сценарий делает четыре вызова — кадров ровно четыре
      assert.deepEqual([rejected.isError, rejected.structuredContent.mcp!.outcome, (rejected.structuredContent.data as RejectedData).Result, (rejected.structuredContent.data as RejectedData).ErrorMessage, def.refArg in (rejected.structuredContent.data as RejectedData)], [true, 'rejected', -1, 'нет доступа', false]);   // `!`: у отказа службы есть `mcp`; `as`: data отказа — { Result, ErrorMessage }
      assert.deepEqual([unknown.isError, unknown.structuredContent.error!.code, unknown.structuredContent.error!.outcome], [true, 'soap_fault', 'unknown']);   // `!`: отказ ядра — `error` есть
      assert.deepEqual([capacity.structuredContent.error!.code, capacity.structuredContent.error!.outcome, capacity.structuredContent.error!.phase], ['ref_capacity', 'not_sent', 'resolve']);   // `!`: отказ ядра — `error` есть
      assert.equal(posts.length, 3, 'OpenSession и по одному POST на два открытия; четвёртого POST нет');
      assert.deepEqual([counters.posts, counters.unexpected, counters.oversize], [3, 0, 0]);
    });
  });

  test(`${def.close} по stdio/TLS: Fault при закрытии — unknown, ссылка сохраняется, повторов нет; явная вторая попытка закрывает; закрытие после подтверждённого CloseSession родителя — ref_invalid без POST`, async (t) => {
    await tlsOrSkip(t, async () => {
      const replies = [openReply(), openEditReply(def.open), faultReply(), closeEditReply(def.close), openEditReply(def.open, { value: EDIT_KEYS.second }), sessionCloseReply()];
      const { result, posts } = await exchange({ version: '1.1', replies, names: namesOf(def), script: async ({ io, frames }) => {
        const sessionRef = ((await send(io, frames, 10, 'OpenSession', {})).structuredContent.data as OpenSessionData).Value.sessionRef;   // `as`: data открытия сессии — { Result, Value: { sessionRef } }
        const ref = ((await send(io, frames, 11, def.open, { sessionRef, [def.idArg]: OBJECT_ID })).structuredContent.data as RefData)[def.refArg];   // `as`: data открытия редактирования — ссылка под именем `def.refArg`
        await send(io, frames, 12, def.close, { [def.refArg]: ref });
        await send(io, frames, 13, def.close, { [def.refArg]: ref });
        const second = ((await send(io, frames, 14, def.open, { sessionRef, [def.idArg]: OBJECT_ID })).structuredContent.data as RefData)[def.refArg];   // `as`: data открытия редактирования — ссылка под именем `def.refArg`
        await send(io, frames, 15, 'CloseSession', { sessionRef });
        await send(io, frames, 16, def.close, { [def.refArg]: second });
      } });
      assert.equal(result.exit.code, 0, result.exit.stderr);
      const [, , failed, retried, , parent, orphan] = result.frames as [CycleFrame, CycleFrame, CycleFrame, CycleFrame, CycleFrame, CycleFrame, CycleFrame];   // `as`: сценарий делает семь вызовов — кадров ровно семь
      assert.deepEqual([failed.isError, failed.structuredContent.error!.code, failed.structuredContent.error!.outcome], [true, 'soap_fault', 'unknown']);   // `!`: отказ ядра — `error` есть
      assert.deepEqual([retried.isError, retried.structuredContent.mcp!.dataState], [undefined, 'absent']);   // `!`: у ответа без данных есть `mcp`
      assert.equal(parent.isError, undefined);
      assert.deepEqual([orphan.isError, orphan.structuredContent.error!.code, orphan.structuredContent.error!.outcome], [true, 'ref_invalid', 'not_sent']);   // `!`: отказ ядра — `error` есть
      assert.equal(posts.length, 6, 'OpenSession, открытие, неудачное закрытие, повторное закрытие, второе открытие, CloseSession — закрытие после закрытия родителя POST не создаёт');
      assert.equal(posts[2]!.body.toString('utf8'), posts[3]!.body.toString('utf8'), 'вторая попытка — тот же запрос по воле пользователя');   // `!`: шесть POST проверены выше
    });
  });
}

for (const def of KIND_LIST) {
  test(`${def.open}/${def.close} по stdio/TLS: --max-soap-response=1024 — ответ открывателя ровно в пределе обрабатывается (ссылка выдаётся), на 1 байт больше — soap_response_limit с исходом unknown (запрос ушёл), карантин занимает место (--max-refs=2); ответ закрывателя больше предела — soap_response_limit, unknown, ссылка сохранена; ключи и текст не выдаются`, async (t) => {
    await tlsOrSkip(t, async () => {
      const sized = (target: number) => {
        for (let n = 0; n < 2000; n += 1) { const reply = openEditReply(def.open, { message: 'x'.repeat(n) }); if (Buffer.byteLength(reply.body) === target) return reply; }
        throw new Error('не удалось подобрать размер ответа');
      };
      const extra = ['--max-soap-response=1024', '--max-refs=3'];
      const exact = await exchange({ version: '1.1', replies: [openReply(), sized(1024), closeEditReply(def.close, '1.1', `<Result>${'x'.repeat(2000)}</Result>`), closeEditReply(def.close)], names: namesOf(def), extra, script: async ({ io, frames }) => {
        const sessionRef = ((await send(io, frames, 10, 'OpenSession', {})).structuredContent.data as OpenSessionData).Value.sessionRef;   // `as`: data открытия сессии — { Result, Value: { sessionRef } }
        const ref = ((await send(io, frames, 11, def.open, { sessionRef, [def.idArg]: OBJECT_ID })).structuredContent.data as RefData)[def.refArg];   // `as`: data открытия редактирования — ссылка под именем `def.refArg`
        await send(io, frames, 12, def.close, { [def.refArg]: ref });
        await send(io, frames, 13, def.close, { [def.refArg]: ref });
      } });
      assert.equal(exact.result.exit.code, 0, exact.result.exit.stderr);
      const [, opened, oversize, retried] = exact.result.frames as [CycleFrame, CycleFrame, CycleFrame, CycleFrame];   // `as`: сценарий делает четыре вызова — кадров ровно четыре
      assert.deepEqual([opened.isError, typeof (opened.structuredContent.data as RefData)[def.refArg]], [undefined, 'string']);   // `as`: data открытия редактирования — ссылка под именем `def.refArg`
      assert.deepEqual([oversize.isError, oversize.structuredContent.error!.code, oversize.structuredContent.error!.outcome, oversize.structuredContent.error!.limit?.name], [true, 'soap_response_limit', 'unknown', 'max-soap-response']);   // `!`: отказ ядра — `error` есть
      assert.deepEqual([retried.isError, retried.structuredContent.mcp!.dataState], [undefined, 'absent'], 'ссылка после превышения предела сохранена, явная вторая попытка закрывает');   // `!`: у ответа без данных есть `mcp`
      const over = await exchange({ version: '1.1', replies: [openReply(), sized(1025)], names: namesOf(def), extra: ['--max-soap-response=1024', '--max-refs=2'], script: async ({ io, frames }) => {
        const sessionRef = ((await send(io, frames, 10, 'OpenSession', {})).structuredContent.data as OpenSessionData).Value.sessionRef;   // `as`: data открытия сессии — { Result, Value: { sessionRef } }
        await send(io, frames, 11, def.open, { sessionRef, [def.idArg]: OBJECT_ID });
        await send(io, frames, 12, def.open, { sessionRef, [def.idArg]: OBJECT_ID });
      } });
      assert.equal(over.result.exit.code, 0, over.result.exit.stderr);
      const [, refused, capacity] = over.result.frames as [CycleFrame, CycleFrame, CycleFrame];   // `as`: сценарий делает три вызова — кадров ровно три
      assert.deepEqual([refused.isError, refused.structuredContent.error!.code, refused.structuredContent.error!.outcome, refused.structuredContent.error!.limit?.name], [true, 'soap_response_limit', 'unknown', 'max-soap-response']);   // `!`: отказ ядра — `error` есть
      assert.deepEqual([capacity.structuredContent.error!.code, capacity.structuredContent.error!.outcome], ['ref_capacity', 'not_sent']);   // `!`: отказ ядра — `error` есть
      assert.equal(over.posts.length, 2, 'OpenSession и один POST открытия; повтора нет');
    });
  });
}

test('выбор одного закрывателя без реквизитов: в списке только он (схема — только ссылка), вызов с несуществующей ссылкой — ref_invalid (not_sent) без единого соединения и POST', async (t) => {
  await tlsOrSkip(t, async () => {
    const { result, posts, counters } = await exchange({ version: '1.1', replies: [], names: ['ClosePersonEditingSession'], withCredentials: false, script: async ({ io, frames, list }) => {
      assert.deepEqual(list.map((tool) => tool.name), ['ClosePersonEditingSession']);
      await send(io, frames, 10, 'ClosePersonEditingSession', { personEditRef: 'ped_AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA' });
    } });
    assert.equal(result.exit.code, 0, result.exit.stderr);
    assert.deepEqual([result.frames[0]!.isError, result.frames[0]!.structuredContent.error!.code, result.frames[0]!.structuredContent.error!.outcome], [true, 'ref_invalid', 'not_sent']);   // `!`: сценарий делает один вызов; у отказа есть `error`
    assert.deepEqual([posts.length, counters.tcp, counters.tls, counters.posts], [0, 0, 0, 0]);
  });
});
