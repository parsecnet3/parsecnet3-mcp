// Подписки: штатный stdio, HTTPS-макет и один операторский сеанс, только синтетика.
import assert from 'node:assert/strict';
import test from 'node:test';
import { assertNoAttemptsBeforeCall, call, listAllTools, runKernelStdio } from './helpers/kernel-stdio.ts';
import type { ToolCallFrame, WireTool } from './helpers/kernel-stdio.ts';
import { NS, fault, request } from '../test/helpers/expected-xml.ts';
import type { FieldEntry } from '../test/helpers/expected-xml.ts';
import { CREDENTIALS } from '../test/helpers/op-kit.ts';
import { closeReply, openReply } from '../test/helpers/session-kit.ts';
import { FixtureUnavailableError, withSoapFixture } from '../test/helpers/soap-fixture.ts';
import { ARGS, DESTINATION, READS, SESSION_KEY, SUBSCRIPTION_ID, WRITES, reading, receipt } from '../test/helpers/subscriptions-kit.ts';

type ArgName = keyof typeof ARGS;
type ToolSchema = { readonly oneOf?: readonly ToolSchema[]; readonly required: readonly string[]; readonly properties: object };   // читаемая часть схемы входа инструмента
type ToolAnnotations = { readonly readOnlyHint: boolean; readonly idempotentHint: boolean; readonly destructiveHint: boolean; readonly openWorldHint: boolean };

const NAMES = ['OpenSession', 'CloseSession', ...READS, ...WRITES];
const FORBIDDEN = [CREDENTIALS.username, CREDENTIALS.password, SESSION_KEY, SESSION_KEY.toUpperCase(), DESTINATION];

for (const version of ['1.1', '1.2'] as const) {
  test(`Подписки, SOAP ${version}: stdio/TLS — операторский вход, поток, подписка, отписки и закрытие`, async (t) => {
    const items = ['{"Resolved":"Вход 🛰️","Raw":9223372036854775807}', null, ''];
    const subscribe = receipt('EventsSubscribe', { version, value: `<Value>${SUBSCRIPTION_ID}</Value>` });
    const echo = `${SESSION_KEY.toUpperCase()} ${CREDENTIALS.password}`;
    const replies = [
      openReply({ version, key: SESSION_KEY }),
      ...READS.map((name) => reading(name, items, version)),
      { ...subscribe, status: 500, body: fault({ version, text: echo, detail: echo }) },
      subscribe, receipt('EventsUnsubscribe', { version, result: -37, message: 'Отказ службы' }),
      receipt('EventsUnsubscribe', { version }), receipt('EventsUnsubscribeUrl', { version, message: CREDENTIALS.username }),
      closeReply(version),
    ];
    assert.notEqual(SESSION_KEY.toUpperCase(), SESSION_KEY);
    try {
      const { result, posts, counters } = await withSoapFixture({ protocol: 'https', version, replies }, async (fx) => {
        const args = ['--catalog=2026.09', `--username=${CREDENTIALS.username}`, `--password=${CREDENTIALS.password}`,
          `--allow-rule=name:${NAMES.join(',')}`, '--internal-session=allow', `--soap=${version}`, `--endpoint=${fx.endpoint}`];
        const { barrier } = await assertNoAttemptsBeforeCall({ args, cert: fx.caFile, forbidden: FORBIDDEN });
        const noTraffic = { tcp: 0, tls: 0, posts: 0, unexpected: 0, oversize: 0 };
        assert.deepEqual(fx.counters(), noTraffic);
        return runKernelStdio({ args, cert: fx.caFile, barrier, forbidden: FORBIDDEN, exchange: async (io) => {
          const list = await listAllTools(io);
          assert.deepEqual(list.map(({ name }) => name).sort(), [...NAMES].sort());
          for (const { name, inputSchema, annotations } of list.filter((item) => Object.hasOwn(ARGS, item.name)) as (WireTool & { inputSchema: ToolSchema; annotations: ToolAnnotations })[]) {   // `as`: у инструментов ядра есть схема входа и аннотации
            const input = inputSchema.oneOf?.[0] ?? inputSchema;
            assert.ok(input.required.includes('sessionRef'), name);
            assert.ok(!('sessionID' in input.properties));
            const read = READS.includes(name);
            assert.deepEqual([annotations.readOnlyHint, annotations.idempotentHint, annotations.destructiveHint, annotations.openWorldHint],
              [read, read, name.startsWith('EventsUnsubscribe'), true], name);
          }
          let id = 0;
          async function send(name: string, params: unknown) {
            io.send(call(++id, name, params));
            const { result: frame } = await io.read(id) as ToolCallFrame;   // `as`: ответ `tools/call` — кадр результата; без `result` чтение падало бы TypeError, как и раньше
            assert.deepEqual(JSON.parse(frame.content[0].text), frame.structuredContent);
            return frame;
          }
          for (const name of WRITES) {
            const invalid = await send(name, ARGS[name as ArgName]);   // `as`: имена WRITES — ключи ARGS
            assert.deepEqual([invalid.isError, invalid.structuredContent.error!.code, invalid.structuredContent.error!.outcome],
              [true, 'invalid_arguments', 'not_sent']);   // `!`: отказ ядра — `error` есть
            assert.deepEqual(fx.counters(), noTraffic);
          }
          const opened = await send('OpenSession', {});
          const sessionRef = (opened.structuredContent.data as { Value: { sessionRef: string } }).Value.sessionRef;   // `as`: data открытия сессии — { Result, Value: { sessionRef } }
          const invoke = (name: string, args: object = ARGS[name as ArgName]) => send(name, { sessionRef, ...args });   // `as`: имена вызовов — ключи ARGS
          for (const name of READS) {
            const frame = await invoke(name);
            assert.deepEqual([frame.isError, frame.structuredContent.data], [undefined, items]);
          }
          const lost = await invoke('EventsSubscribe');
          assert.deepEqual([lost.isError, lost.structuredContent.error!.code, lost.structuredContent.error!.outcome], [true, 'soap_fault', 'unknown']);   // `!`: отказ ядра — `error` есть
          const added = await invoke('EventsSubscribe');
          assert.deepEqual([added.isError, added.structuredContent.data], [undefined, { Result: 0, Value: SUBSCRIPTION_ID }]);
          const refused = await invoke('EventsUnsubscribe');
          assert.deepEqual([refused.isError, refused.structuredContent.mcp!.outcome, refused.structuredContent.data],
            [true, 'rejected', { Result: -37, ErrorMessage: 'Отказ службы' }]);   // `!`: у ответа с данными есть служебные сведения `mcp`
          const removed = await invoke('EventsUnsubscribe', { subscriptionID: (added.structuredContent.data as { Value: string }).Value });   // `as`: data подписки — { Result, Value }
          assert.deepEqual([removed.isError, removed.structuredContent.data], [undefined, { Result: 0 }]);
          const bulk = await invoke('EventsUnsubscribeUrl');
          assert.deepEqual([bulk.isError, bulk.structuredContent.data, bulk.structuredContent.mcp!.warnings!.map(({ code }) => code)],
            [undefined, { Result: 0 }, ['service_message_omitted']]);   // `!`: у ответа с данными есть `mcp`, а в нём предупреждения (иначе TypeError, как и раньше)
          assert.equal((await invoke('CloseSession', {})).isError, undefined);
          const closed = await invoke('EventsSubscribe');
          assert.deepEqual([closed.isError, closed.structuredContent.error!.code, closed.structuredContent.error!.outcome], [true, 'ref_invalid', 'not_sent']);   // `!`: отказ ядра — `error` есть
        } });
      });
      assert.equal(result.code, 0, result.stderr);
      assert.ok(!result.stderr.includes(SUBSCRIPTION_ID), 'идентификатор подписки выдаётся только в ответе');
      assert.deepEqual([counters.posts, counters.unexpected, counters.oversize], [9, 0, 0]);
      const session: FieldEntry[] = [['sessionID', SESSION_KEY]];
      const subscription: [method: string, fields: FieldEntry[]] = ['EventsSubscribe', [...session, ['eventFormat', -1], ['httpMethod', 7], ['urlDestination', DESTINATION]]];
      const expected: readonly (readonly [method: string, fields?: readonly FieldEntry[]])[] = [
        ['OpenSession', [['userName', CREDENTIALS.username], ['password', CREDENTIALS.password]]],
        ['GetHardwareEvents', [...session, ['fromIndex', -2147483648]]],
        ['GetHardwareEventsResolved', [...session, ['fromIndex', 2147483647]]],
        subscription, subscription,
        ['EventsUnsubscribe', [...session, ['subscriptionID', ARGS.EventsUnsubscribe.subscriptionID]]],
        ['EventsUnsubscribe', [...session, ['subscriptionID', SUBSCRIPTION_ID]]],
        ['EventsUnsubscribeUrl', [...session, ['urlDestination', DESTINATION]]],
        ['CloseSession', session],
      ];
      assert.deepEqual(posts.map(({ body }) => body.toString('utf8')), expected.map(([method, fields]) => request({ version, method, fields })));
      for (const [index, [name]] of expected.entries()) {
        const { headers } = posts[index]!;   // `!`: число POST равно длине `expected` (проверено выше)
        const action = `${NS}/${name}`;
        if (version === '1.1') assert.equal(headers.soapaction, `"${action}"`);
        else assert.deepEqual([headers.soapaction, headers['content-type']!.includes(`action="${action}"`)], [undefined, true]);   // `!`: у POST SOAP 1.2 есть Content-Type (иначе TypeError, как и раньше)
      }
    } catch (error) {
      if (!(error instanceof FixtureUnavailableError)) throw error;
      t.skip(error.message);
    }
  });
}
