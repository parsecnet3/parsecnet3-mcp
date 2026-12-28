// Идентификаторы субъектов и блокировка: полный цикл штатного stdio с HTTPS-макетом, только синтетика.
import assert from 'node:assert/strict';
import test from 'node:test';
import { assertNoAttemptsBeforeCall, call, listAllTools, runKernelStdio } from './helpers/kernel-stdio.ts';
import type { ToolCallFrame, WireTool } from './helpers/kernel-stdio.ts';
import { D, SESSION_KEY, consumerReply } from '../test/helpers/d-kit.ts';
import { NS, fault, request } from '../test/helpers/expected-xml.ts';
import type { FieldEntry } from '../test/helpers/expected-xml.ts';
import { CREDENTIALS } from '../test/helpers/op-kit.ts';
import { FixtureUnavailableError, withSoapFixture } from '../test/helpers/soap-fixture.ts';
import { openReply } from '../test/helpers/session-kit.ts';
import { EDIT_KEYS, OBJECT_ID, REF_FORM, closeEditReply, openEditReply, sessionCloseReply } from '../test/helpers/editing-sessions-kit.ts';

const OPEN = 'OpenPersonEditingSession';
const CLOSE = 'ClosePersonEditingSession';
const NAMES = ['OpenSession', OPEN, CLOSE, 'CloseSession', ...Object.keys(D)];
const FORBIDDEN = [SESSION_KEY, ...Object.values(EDIT_KEYS), CREDENTIALS.username, CREDENTIALS.password];
/** Инструмент из `tools/list` со схемой ввода и аннотациями (по контракту у WireTool они — unknown). */
type ListedTool = WireTool & { inputSchema: { required: string[]; properties: Record<string, unknown> }; annotations: { readOnlyHint: boolean; destructiveHint: boolean; idempotentHint: boolean; openWorldHint: boolean } };

for (const version of ['1.1', '1.2'] as const) {
  test(`Идентификаторы и блокировка, SOAP ${version}: stdio/TLS — отказ, Fault, Add/Change и Close, расход Block/Unblock`, async (t) => {
    const reply = (name: string, options?: { result?: number; message?: string }) => consumerReply(name, { version, ...options });
    const refused = reply('AddPersonIdentifier', { result: -37, message: 'Отказ службы' });
    const echo = `${EDIT_KEYS.first.toUpperCase()} ${SESSION_KEY} ${CREDENTIALS.password}`;
    const faultReply = { ...refused, status: 500, body: fault({ version, text: echo, detail: `<echo>${echo}</echo>` }) };
    const replies = [
      openReply({ version, key: SESSION_KEY }), openEditReply(OPEN, { version }),
      refused, faultReply, reply('AddPersonIdentifier', { message: Buffer.from(EDIT_KEYS.first).toString('base64') }),
      reply('ChangePersonIdentifier'), closeEditReply(CLOSE, version),
      openEditReply(OPEN, { version, value: EDIT_KEYS.second }),
      { ...reply('BlockPerson', { message: echo }), delayMs: 30_000 },   // ответ позже срока метода (4 с) в разы: срок истекает по таймеру транспорта; таймер двойника отменяется при уборке
      reply('BlockPerson', { message: `${echo}${'Z'.repeat(1600)}` }), reply('BlockPerson'),
      openEditReply(OPEN, { version, value: EDIT_KEYS.third }), reply('UnblockPerson'), sessionCloseReply(version),
    ];
    try {
      const { result, posts, counters } = await withSoapFixture({ protocol: 'https', version, replies }, async (fx) => {
        const args = ['--catalog=2026.09', `--username=${CREDENTIALS.username}`, `--password=${CREDENTIALS.password}`,
          `--allow-rule=name:${NAMES.join(',')}`, `--soap=${version}`, `--endpoint=${fx.endpoint}`,
          // Срок метода покрывает соединение, рукопожатие TLS и разбор в дочернем процессе под нагрузкой: прежние 600 мс истекали ещё до ответа (transport_timeout вместо soap_fault и успеха).
          '--max-soap-response=1024', '--timeout-ms=20000,4000,20000'];
        const { barrier } = await assertNoAttemptsBeforeCall({ args, cert: fx.caFile, forbidden: FORBIDDEN });
        assert.deepEqual(fx.counters(), { tcp: 0, tls: 0, posts: 0, unexpected: 0, oversize: 0 });
        return runKernelStdio({ args, cert: fx.caFile, barrier, forbidden: FORBIDDEN, timeoutMs: 120_000, exchange: async (io) => {
          const list = await listAllTools(io);
          assert.deepEqual(list.map(({ name }) => name).sort(), [...NAMES].sort());
          for (const { name, inputSchema, annotations } of list.filter((item) => Object.hasOwn(D, item.name)) as ListedTool[]) {   // `as`: опубликованные инструменты редактирования несут схему ввода и аннотации
            assert.deepEqual([...inputSchema.required].sort(), name === 'BlockPerson' ? ['personEditRef', 'typeBlock'] : ['personEditRef']);
            assert.ok(['sessionRef', 'sessionID', 'personEditSessionID'].every((key) => !(key in inputSchema.properties)));
            assert.deepEqual([annotations.readOnlyHint, annotations.destructiveHint, annotations.idempotentHint, annotations.openWorldHint], [false, false, false, true]);
          }
          let id = 0;
          const send = async (name: string, params: unknown) => {
            id += 1;
            io.send(call(id, name, params));
            const { result: frame } = await io.read(id) as ToolCallFrame;   // `as`: ответ `tools/call` — кадр результата; без `result` чтение падало бы TypeError, как и раньше
            assert.deepEqual(JSON.parse(frame.content[0].text), frame.structuredContent);
            return frame;
          };
          const invalid = await send('UnblockPerson', { personEditRef: EDIT_KEYS.first });
          assert.deepEqual([invalid.isError, invalid.structuredContent.error!.code, invalid.structuredContent.error!.outcome],
            [true, 'ref_invalid', 'not_sent']);   // `!`: отказ ядра — `error` есть
          assert.deepEqual(fx.counters(), { tcp: 0, tls: 0, posts: 0, unexpected: 0, oversize: 0 });
          const sessionRef = ((await send('OpenSession', {})).structuredContent.data as { Value: { sessionRef: string } }).Value.sessionRef;   // `as`: data открытия сессии — { Result, Value: { sessionRef } }
          const edit = async () => {
            const ref = ((await send(OPEN, { sessionRef, personID: OBJECT_ID })).structuredContent.data as { personEditRef: string }).personEditRef;   // `as`: data открытия редактирования — { personEditRef }
            assert.match(ref, REF_FORM('ped'));
            return { personEditRef: ref };
          };
          const first = await edit();
          const declined = await send('AddPersonIdentifier', first);
          assert.deepEqual([declined.isError, declined.structuredContent.mcp!.outcome, declined.structuredContent.data],
            [true, 'rejected', { Result: -37, ErrorMessage: 'Отказ службы' }]);   // `!`: у отказа службы есть `mcp`
          const lost = await send('ChangePersonIdentifier', first);
          assert.deepEqual([lost.isError, lost.structuredContent.error!.code, lost.structuredContent.error!.outcome], [true, 'soap_fault', 'unknown']);   // `!`: отказ ядра — `error` есть
          const added = await send('AddPersonIdentifier', first);
          assert.deepEqual([added.isError, added.structuredContent.data, added.structuredContent.mcp!.warnings!.map(({ code }) => code)],
            [undefined, { Result: 0 }, ['service_message_omitted']]);   // `!`: у успешного ответа есть `mcp` и его предупреждения
          assert.equal((await send('ChangePersonIdentifier', first)).isError, undefined);
          assert.equal((await send(CLOSE, first)).isError, undefined);
          for (const name of ['BlockPerson', 'UnblockPerson'] as const) {
            const ref = await edit();
            if (name === 'BlockPerson') {
              for (const code of ['transport_timeout', 'soap_response_limit']) {
                const arrived = fx.posts.length + 1;
                const unconfirmed = await send(name, { ...ref, ...D[name].args });
                assert.deepEqual([unconfirmed.isError, unconfirmed.structuredContent.error!.code, unconfirmed.structuredContent.error!.outcome],
                  [true, code, 'unknown']);   // `!`: отказ ядра — `error` есть
                // запрос фактически дошёл до двойника (а не потерян при обрыве по сроку) — иначе очередь ответов сдвинулась бы
                const limit = performance.now() + 10_000;
                while (fx.posts.length < arrived) {
                  assert.ok(performance.now() < limit, `запрос ${arrived} не дошёл до двойника службы`);
                  await new Promise((resolve) => setTimeout(resolve, 10));
                }
                assert.ok(!('data' in unconfirmed.structuredContent));
              }
            }
            const frame = await send(name, { ...ref, ...D[name].args });
            assert.deepEqual([frame.isError, frame.structuredContent.data], [undefined, { Result: 0 }]);
            const spent = await send(CLOSE, ref);
            assert.deepEqual([spent.isError, spent.structuredContent.error!.code, spent.structuredContent.error!.outcome], [true, 'ref_invalid', 'not_sent']);   // `!`: отказ ядра — `error` есть
          }
          assert.equal((await send('CloseSession', { sessionRef })).isError, undefined);
        } });
      });
      assert.equal(result.code, 0, result.stderr);
      assert.deepEqual([counters.posts, counters.unexpected, counters.oversize], [14, 0, 0]);
      const login: FieldEntry[] = [['userName', CREDENTIALS.username], ['password', CREDENTIALS.password]];
      const editor: FieldEntry[] = [['sessionID', SESSION_KEY], ['personID', OBJECT_ID]];
      const first: FieldEntry[] = [['personEditSessionID', EDIT_KEYS.first]];
      const block: [string, FieldEntry[]] = ['BlockPerson', [['personEditSessionID', EDIT_KEYS.second], ['typeBlock', '2']]];
      const expected: readonly (readonly [method: string, fields?: readonly FieldEntry[]])[] = [
        ['OpenSession', login], [OPEN, editor], ['AddPersonIdentifier', first], ['ChangePersonIdentifier', first],
        ['AddPersonIdentifier', first], ['ChangePersonIdentifier', first], [CLOSE, first], [OPEN, editor],
        block, block, block, [OPEN, editor],
        ['UnblockPerson', [['personEditSessionID', EDIT_KEYS.third]]], ['CloseSession', [['sessionID', SESSION_KEY]]],
      ];
      assert.deepEqual(posts.map(({ body }) => body.toString('utf8')), expected.map(([method, fields]) => request({ version, method, fields })));
      for (const [index, [name]] of expected.entries()) {
        const { headers } = posts[index]!;   // `!`: число POST равно длине `expected` (сверено deepEqual выше)
        const action = `${NS}/${name}`;
        if (version === '1.1') assert.equal(headers.soapaction, `"${action}"`);
        else assert.deepEqual([headers.soapaction, headers['content-type']!.includes(`action="${action}"`)], [undefined, true]);   // `!`: у POST SOAP 1.2 заголовок типа содержимого есть
      }
    } catch (error) {
      if (!(error instanceof FixtureUnavailableError)) throw error;
      t.skip(error.message);
    }
  });
}
