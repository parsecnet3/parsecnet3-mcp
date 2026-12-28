// Операции записи по ключу редактирования, включая SaveOrgUnit (семь операций) на НАСТОЯЩЕМ stdio под --permission и наблюдателем Socket.connect, HTTPS-макет на loopback с одноразовым сертификатом
// (NODE_EXTRA_CA_CERTS), штатный src/server.ts и штатный реестр (операторский сеанс открывает НАСТОЯЩИЙ OpenSession, ссылку редактирования — НАСТОЯЩИЙ открыватель сеанса редактирования). Сценарии: барьер «ноль соединений до
// первого вызова», в списке только выбранные имена со схемами (ссылка редактирования вместо ключа, нет sessionRef/sessionID); полный цикл OpenSession → Open…EditingSession → потребитель → закрытие по правилам
// расход и сохранение ссылки → CloseSession на обеих версиях SOAP с ТОЧНЫМИ телами POST (в теле потребителя sessionID нет); израсходованная ссылка и закрытие после расхода — ref_invalid без POST; отказ службы, Fault, пропуск
// результата — ссылка жива, ровно один POST; ключ редактирования, ключ сеанса, пароль и фото не попадают в stdout и stderr; выбор одного потребителя без открывателя — без реквизитов и соединений.
// Синтетические значения; службы нет. При REQUIRE_LOOPBACK_TLS=1 пропуск TLS — провал.
import assert from 'node:assert/strict';
import test from 'node:test';
import type { TestContext } from 'node:test';
import { assertNoAttemptsBeforeCall, assertNoLeaks, call, listAllTools, runKernelStdio } from './helpers/kernel-stdio.ts';
import type { ParsedFrame, StdioExchange, ToolCallFrame, WireTool } from './helpers/kernel-stdio.ts';
import { CREDENTIALS } from '../test/helpers/op-kit.ts';
import type { CycleFrame } from '../test/helpers/op-cycles.ts';
import { fault, request } from '../test/helpers/expected-xml.ts';
import type { SoapVersion } from '../contracts/kernel.d.mts';
import { SKEYS, openReply } from '../test/helpers/session-kit.ts';
import { EDIT_KEYS, KINDS, OBJECT_ID, REF_FORM, closeEditReply, openEditReply, sessionCloseReply } from '../test/helpers/editing-sessions-kit.ts';
import type { EditKind } from '../test/helpers/editing-sessions-kit.ts';
import { G, MINIMAL, EDIT_WRITES, EDIT_WRITE_NAMES, consumerReply, expectedBody, rec, tx } from '../test/helpers/editing-writes-kit.ts';
import { FixtureUnavailableError, withSoapFixture } from '../test/helpers/soap-fixture.ts';
import type { FixturePost, FixtureReply } from '../test/helpers/soap-fixture.ts';

/** Имя операции записи (ключ EDIT_WRITES). `for (const name of EDIT_WRITE_NAMES as readonly EditWriteName[])` в файле — `as`: список имён — ключи EDIT_WRITES (Object.keys даёт `string[]`). */
type EditWriteName = keyof typeof EDIT_WRITES;
/** Инструмент из `tools/list` в объёме, который читают проверки схемы и аннотаций. */
type WriteTool = WireTool & { inputSchema: { required: string[]; properties: Record<string, unknown> }; annotations: { readOnlyHint?: boolean; destructiveHint?: boolean; idempotentHint?: boolean } };
type RefData = Record<EditKind['refArg'], string>;   // `data` открывателя редактирования: ссылка под именем `def.refArg`
type OpenSessionData = { Value: { sessionRef: string } };   // `data` открытия операторского сеанса
/** Отказ JSON-RPC без результата инструмента: то, что кладёт в список кадров тест входного бюджета. */
type Rejection = { readonly rejected: true; readonly error: ParsedFrame['error'] };
/** Параметры полного прогона: ответы макета, имена для `--allow-rule`, сценарий обмена и добавки командной строки. */
type ExchangeOptions<F> = { version: SoapVersion; replies: readonly FixtureReply[]; names: readonly string[]; script: (scenario: { io: StdioExchange; frames: F[]; list: WireTool[] }) => Promise<void>; extra?: string[]; withCredentials?: boolean };

const PHOTO_TEXT = 'SYNTH-PHOTO-MARKER-STDIO-0001';
const PHOTO_BASE64 = Buffer.from(PHOTO_TEXT).toString('base64');
const FORBIDDEN = [SKEYS.session, EDIT_KEYS.first, EDIT_KEYS.second, CREDENTIALS.password, 'SYNTH-FAULT-TEXT', PHOTO_TEXT, PHOTO_BASE64];
const namesOf = (name: EditWriteName) => ['OpenSession', EDIT_WRITES[name].def.open, name, 'CloseSession'];
const argvFor = (version: SoapVersion, names: readonly string[], extra: string[] = []) => ['--catalog=2026.09', `--username=${CREDENTIALS.username}`, `--password=${CREDENTIALS.password}`, `--allow-rule=name:${names.join(',')}`, `--soap=${version}`, ...extra];
const faultReply = () => ({ status: 500, body: fault({ text: 'SYNTH-FAULT-TEXT' }), contentType: 'text/xml; charset=utf-8' });

async function tlsOrSkip(t: TestContext, body: () => Promise<unknown>) {
  try { return await body(); } catch (error) { if (error instanceof FixtureUnavailableError) { t.skip(error.message); return undefined; } throw error; }
}
/** Полный прогон: барьер «ноль до вызова», затем интерактивный обмен `script(io)` в том же запуске; возвращает { result, posts, counters }. */
function exchange<F = CycleFrame>({ version, replies, names, script, extra = [], withCredentials = true }: ExchangeOptions<F>) {
  return withSoapFixture({ protocol: 'https', version, replies }, async (fx) => {
    const base = withCredentials ? argvFor(version, names, extra) : ['--catalog=2026.09', `--allow-rule=name:${names.join(',')}`, `--soap=${version}`, ...extra];
    const args = [...base, `--endpoint=${fx.endpoint}`];
    const barrier = await assertNoAttemptsBeforeCall({ args, cert: fx.caFile, forbidden: FORBIDDEN });
    assert.deepEqual(fx.counters(), { tcp: 0, tls: 0, posts: 0, unexpected: 0, oversize: 0 }, 'до первого вызова макет не видел соединений');
    const frames: F[] = [];
    let list: WireTool[] | undefined;
    const exit = await runKernelStdio({ args, cert: fx.caFile, forbidden: FORBIDDEN, barrier: barrier.barrier, exchange: async (io) => { list = await listAllTools(io); await script({ io, frames, list }); } });
    return { exit, frames, list };
  });
}
const send = async (io: StdioExchange, frames: (CycleFrame | Rejection)[], id: number, name: string, args: unknown) => { io.send(call(id, name, args)); const frame = (await io.read(id) as ToolCallFrame).result; frames.push(frame); return frame; };   // `as`: ответ `tools/call` — кадр результата; без `result` чтение падало бы TypeError, как и раньше
const bodies = (posts: FixturePost[]) => posts.map((post) => post.body.toString('utf8'));
const argsOf = (name: EditWriteName, ref: string) => ({ [EDIT_WRITES[name].def.refArg]: ref, ...MINIMAL[name].args });
const withPhoto = {
  SetPersonPhoto: { args: { photoByteArray: PHOTO_BASE64 }, nodes: () => [tx('photoByteArray', PHOTO_BASE64)] },
  SavePerson: {
    args: { person: { $type: 'PersonWithPhoto', ID: G(0x11), ORG_ID: G(0x12), PHOTO: PHOTO_BASE64 } },
    nodes: () => [rec('person', [tx('ID', G(0x11)), tx('ORG_ID', G(0x12)), tx('PHOTO', PHOTO_BASE64)], 'PersonWithPhoto')],
  },
};

test('сторож stdout/stderr замечает base64-фото в синтетической строке', () => {
  assert.throws(() => assertNoLeaks(`{"photo":"${withPhoto.SetPersonPhoto.args.photoByteArray}"}`, FORBIDDEN), { name: 'AssertionError' });
});

for (const name of EDIT_WRITE_NAMES as readonly EditWriteName[]) {   // `as`: список имён — ключи EDIT_WRITES (Object.keys даёт `string[]`)
  const { def, consume } = EDIT_WRITES[name];
  for (const version of ['1.1', '1.2'] as const) {
    test(`${name}, SOAP ${version} по stdio/TLS: OpenSession → ${def.open} → ${name} → ${consume ? 'повтор по израсходованной ссылке (ref_invalid без POST)' : `второй вызов по той же ссылке и ${def.close} (ссылка жива: автозакрытия нет)`} → CloseSession; точные тела POST (в теле потребителя sessionID нет), ключи, пароль и фото не выдаются, код выхода 0`, async (t) => {
      await tlsOrSkip(t, async () => {
        const names = consume ? namesOf(name) : [...namesOf(name), def.close];
        const { args: args0, nodes } = (withPhoto as Partial<Record<EditWriteName, (typeof MINIMAL)[EditWriteName]>>)[name] ?? MINIMAL[name];   // `as`: withPhoto задаёт образцы только двух операций; прочие берутся из MINIMAL
        const replies = [openReply({ version }), openEditReply(def.open, { version }), consumerReply(name, { version }), ...(consume ? [] : [consumerReply(name, { version }), closeEditReply(def.close, version)]), sessionCloseReply(version)];
        const { result, posts, counters } = await exchange({ version, replies, names, script: async ({ io, frames, list }) => {
          assert.deepEqual(list.map((tool) => tool.name).sort(), [...names].sort());
          const tool = list.find((item) => item.name === name) as WriteTool;   // `as`: у инструмента из tools/list есть схема и аннотации; отсутствие инструмента — TypeError на чтении, как и раньше
          assert.ok(tool.inputSchema.required.includes(def.refArg) && !('sessionRef' in tool.inputSchema.properties) && !('sessionID' in tool.inputSchema.properties) && !(def.wireKey in tool.inputSchema.properties), 'ссылка редактирования обязательна, ключа службы и сеанса в схеме нет');
          assert.deepEqual([tool.annotations.readOnlyHint, tool.annotations.destructiveHint, tool.annotations.idempotentHint], [false, false, false]);
          const sessionRef = ((await send(io, frames, 10, 'OpenSession', {})).structuredContent.data as OpenSessionData).Value.sessionRef;   // `as`: data открытия сессии — { Result, Value: { sessionRef } }
          const ref = ((await send(io, frames, 11, def.open, { sessionRef, [def.idArg]: OBJECT_ID })).structuredContent.data as RefData)[def.refArg];   // `as`: data открытия редактирования — ссылка под именем `def.refArg`
          assert.match(ref, REF_FORM(def.prefix));
          await send(io, frames, 12, name, { [def.refArg]: ref, ...args0 });
          if (consume) {
            await send(io, frames, 13, name, { [def.refArg]: ref, ...args0 });
          } else {
            await send(io, frames, 13, name, { [def.refArg]: ref, ...args0 });
            await send(io, frames, 14, def.close, { [def.refArg]: ref });
          }
          await send(io, frames, 15, 'CloseSession', { sessionRef });
        } });
        assert.equal(result.exit.code, 0, result.exit.stderr);
        const [, , done, second] = result.frames as [CycleFrame, CycleFrame, CycleFrame, CycleFrame];   // `as`: сценарий делает не менее пяти вызовов — первые четыре кадра есть
        assert.equal(done.isError, undefined, `${name}: подтверждённая запись`);
        assert.deepEqual(done.structuredContent.data, { Result: 0 });
        if (consume) assert.deepEqual([second.isError, second.structuredContent.error!.code, second.structuredContent.error!.outcome], [true, 'ref_invalid', 'not_sent'], 'повтор по израсходованной ссылке');   // `!`: отказ ядра — `error` есть
        else assert.equal(second.isError, undefined, 'повтор по той же ссылке уходит в службу (автозакрытия нет)');
        const sent = bodies(posts);
        assert.equal(sent[0], request({ version, method: 'OpenSession', fields: [['domain', undefined], ['userName', CREDENTIALS.username], ['password', CREDENTIALS.password]] }));
        assert.equal(sent[1], request({ version, method: def.open, fields: [['sessionID', SKEYS.session], [def.idArg, OBJECT_ID]] }));
        assert.equal(sent[2], expectedBody(version, name, nodes()));
        assert.ok(sent[2]!.includes(`<${def.wireKey}>${EDIT_KEYS.first}</${def.wireKey}>`) && !sent[2]!.includes('<sessionID>') && !sent[2]!.includes(SKEYS.session), 'в теле потребителя ключ редактирования, а не сеанса');   // `!`: в сценарии не менее четырёх POST
        assert.equal(sent.at(-1), request({ version, method: 'CloseSession', fields: [['sessionID', SKEYS.session]] }));
        const expectedPosts = consume ? 4 : 6;
        assert.deepEqual([counters.posts, counters.unexpected, counters.oversize], [expectedPosts, 0, 0], consume ? 'вход, открытие, запись, CloseSession; повтор по израсходованной ссылке POST не создаёт' : 'вход, открытие, две записи, закрытие редактора, CloseSession');
        const everything = JSON.stringify(result.frames) + result.exit.stderr;
        for (const marker of FORBIDDEN) assert.ok(!everything.toLowerCase().includes(marker.toLowerCase()), `маркер ${marker.slice(0, 12)}… не выдаётся`);
      });
    });
  }
}

test('отказ службы (Result=-1), Fault и пропуск результата по stdio/TLS у SavePerson и SetPersonWorktimeSchedule: rejected / unknown / unknown (receipt_absent), по одному POST на вызов, ссылка жива — следующая попытка по воле пользователя подтверждается; текст Fault не выдаётся', async (t) => {
  await tlsOrSkip(t, async () => {
    for (const name of ['SavePerson', 'SetPersonWorktimeSchedule'] as const) {
      const def = EDIT_WRITES[name].def;
      const replies = [openReply(), openEditReply(def.open), consumerReply(name, { result: -1, message: 'нет доступа' }), faultReply(), { status: 200, body: consumerReply(name, { raw: '' }).body.replace(`<${name}Result></${name}Result>`, ''), contentType: 'text/xml; charset=utf-8' }, consumerReply(name)];
      const { result, posts, counters } = await exchange({ version: '1.1', replies, names: namesOf(name), script: async ({ io, frames }) => {
        const sessionRef = ((await send(io, frames, 10, 'OpenSession', {})).structuredContent.data as OpenSessionData).Value.sessionRef;   // `as`: data открытия сессии — { Result, Value: { sessionRef } }
        const ref = ((await send(io, frames, 11, def.open, { sessionRef, [def.idArg]: OBJECT_ID })).structuredContent.data as RefData)[def.refArg];   // `as`: data открытия редактирования — ссылка под именем `def.refArg`
        for (const id of [12, 13, 14, 15]) await send(io, frames, id, name, argsOf(name, ref));
      } });
      assert.equal(result.exit.code, 0, result.exit.stderr);
      const [, , rejected, unknown, absent, done] = result.frames as [CycleFrame, CycleFrame, CycleFrame, CycleFrame, CycleFrame, CycleFrame];   // `as`: сценарий делает шесть вызовов — кадров ровно шесть
      assert.deepEqual([rejected.isError, rejected.structuredContent.mcp!.outcome, rejected.structuredContent.data], [true, 'rejected', { Result: -1, ErrorMessage: 'нет доступа' }]);   // `!`: у отказа службы есть `mcp`
      assert.deepEqual([unknown.isError, unknown.structuredContent.error!.code, unknown.structuredContent.error!.outcome], [true, 'soap_fault', 'unknown']);   // `!`: отказ ядра — `error` есть
      assert.deepEqual([absent.isError, absent.structuredContent.mcp!.outcome, absent.structuredContent.mcp!.dataState], [true, 'unknown', 'absent']);   // `!`: у ответа без результата есть `mcp`
      assert.equal(done.isError, undefined, `${name}: четвёртая попытка по той же ссылке подтверждена`);
      assert.deepEqual([posts.length, counters.posts], [6, 6], `${name}: вход, открытие и по одному POST на каждую из четырёх попыток`);
      assert.ok(!(JSON.stringify(result.frames) + result.exit.stderr).includes('SYNTH-FAULT-TEXT'));
    }
  });
});

test('SetPersonPhoto по stdio/TLS, входной бюджет: строка запроса ровно 1 048 576 байт (фото ≈ 786 тыс. байт после канонизации XSD-пробелов) обрабатывается и уходит в службу одной записью в канонической форме; на 1 байт больше — ошибка JSON-RPC -32600 без результата инструмента, ни одного POST записи; фото в stdout и stderr нет', async (t) => {
  await tlsOrSkip(t, async () => {
    const chars = 'QUJD'.repeat(180_000);                                  // 720 000 символов base64 = 540 000 байт
    const lineBytes = (photo: string, id: number) => Buffer.byteLength(JSON.stringify({ jsonrpc: '2.0', id, method: 'tools/call', params: { name: 'SetPersonPhoto', arguments: { personEditRef: 'ped_AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA', photoByteArray: photo } } }), 'utf8');
    for (const delta of [0, 1]) {
      const replies = [openReply(), openEditReply('OpenPersonEditingSession'), consumerReply('SetPersonPhoto')];
      const { result, posts } = await exchange<CycleFrame | Rejection>({ version: '1.1', replies, names: namesOf('SetPersonPhoto'), script: async ({ io, frames }) => {
        const sessionRef = ((await send(io, frames, 10, 'OpenSession', {})).structuredContent.data as OpenSessionData).Value.sessionRef;   // `as`: data открытия сессии — { Result, Value: { sessionRef } }
        const ref = ((await send(io, frames, 11, 'OpenPersonEditingSession', { sessionRef, personID: OBJECT_ID })).structuredContent.data as { personEditRef: string }).personEditRef;   // `as`: data открытия редактирования персоны — { personEditRef }
        const base = Buffer.byteLength(JSON.stringify({ jsonrpc: '2.0', id: 12, method: 'tools/call', params: { name: 'SetPersonPhoto', arguments: { personEditRef: ref, photoByteArray: chars } } }), 'utf8');
        const spaces = 1_048_576 - base + delta;
        assert.ok(spaces > 0, 'опорная строка меньше предела');
        const photo = chars + ' '.repeat(spaces);
        assert.equal(lineBytes(photo, 12) - lineBytes(chars, 12), spaces);
        io.send(call(12, 'SetPersonPhoto', { personEditRef: ref, photoByteArray: photo }));
        const answer = await io.read(delta === 0 ? 12 : null);       // ошибка превышения входа приходит без id (JSON-RPC -32600)
        frames.push((answer.result as CycleFrame | undefined) ?? { rejected: true, error: answer.error });   // `as`: ответ с результатом — результат `tools/call` (кадр результата ядра)
      } });
      assert.equal(result.exit.code, 0, result.exit.stderr);
      if (delta === 0) {
        assert.equal((result.frames[2] as CycleFrame).isError, undefined, 'ровно 1 МиБ');   // `as`: при пределе ровно в 1 МиБ кадр — результат инструмента
        assert.ok(posts[2]!.body.toString('utf8').includes(`<photoByteArray>${chars}</photoByteArray>`), 'на провод ушла каноническая форма без пробелов');   // `!`: три POST: вход, открытие, запись
      } else {
        assert.deepEqual([posts.length, result.frames.length, (result.frames[2] as Rejection).rejected, (result.frames[2] as Rejection).error?.code, (result.frames[2] as Rejection).error?.message], [2, 3, true, -32600, 'Message too large'], 'на 1 байт больше: запись не отправлена (вход и открытие — единственные POST)');   // `as`: при превышении на 1 байт кадр — отказ JSON-RPC без результата
      }
      assert.ok(!(JSON.stringify(result.frames) + result.exit.stderr).includes(chars.slice(0, 64)), 'фото не выдаётся');
    }
  });
});

test('выбор одной записи без открывателя и без реквизитов (по одной из семи): в списке только она (схема — ссылка и аргументы), вызов с несуществующей ссылкой — ref_invalid (not_sent) без единого соединения и POST', async (t) => {
  await tlsOrSkip(t, async () => {
    for (const name of EDIT_WRITE_NAMES as readonly EditWriteName[]) {   // `as`: список имён — ключи EDIT_WRITES (Object.keys даёт `string[]`)
      const def = EDIT_WRITES[name].def;
      const { result, posts, counters } = await exchange({ version: '1.1', replies: [], names: [name], withCredentials: false, script: async ({ io, frames, list }) => {
        assert.deepEqual(list.map((tool) => tool.name), [name]);
        await send(io, frames, 10, name, { ...MINIMAL[name].args, [def.refArg]: `${def.prefix}_AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA` });
      } });
      assert.equal(result.exit.code, 0, result.exit.stderr);
      assert.deepEqual([result.frames[0]!.isError, result.frames[0]!.structuredContent.error!.code, result.frames[0]!.structuredContent.error!.outcome], [true, 'ref_invalid', 'not_sent'], name);   // `!`: сценарий делает один вызов; у отказа есть `error`
      assert.deepEqual([posts.length, counters.tcp, counters.tls, counters.posts], [0, 0, 0, 0], name);
    }
  });
});
