// Штатный stdio и HTTPS на loopback для всех операций чтения справочников.
import assert from 'node:assert/strict';
import test from 'node:test';
import type { ToolResult } from '../contracts/kernel.d.mts';
import { assertNoAttemptsBeforeCall, call, listAllTools, runKernelStdio } from './helpers/kernel-stdio.ts';
import type { StdioRun, ToolCallFrame } from './helpers/kernel-stdio.ts';
import { ARGS, CASES, GOLDEN, KEY, METHODS, contentsOf, payload } from '../test/helpers/dictionary-reads-kit.ts';
import { CREDENTIALS, s1Posts, xmlReply } from '../test/helpers/op-kit.ts';
import type { CycleFrame } from '../test/helpers/op-cycles.ts';
import { expectedHeaders, fault, request } from '../test/helpers/expected-xml.ts';
import type { FieldEntry } from '../test/helpers/expected-xml.ts';
import { keyForms } from '../test/helpers/leak-detect.ts';
import { closeReply, openReply } from '../test/helpers/session-kit.ts';
import { FixtureUnavailableError, withSoapFixture } from '../test/helpers/soap-fixture.ts';
import type { FixtureCounters, FixturePost } from '../test/helpers/soap-fixture.ts';

type Out = CycleFrame['structuredContent'] & { readonly operation?: string };   // выдача `tools/call` в общей форме: поля ветвей сужаются в месте чтения
const NAMES = ['CloseSession', ...METHODS, 'OpenSession'].sort();
const INTERNAL_KEY = 'abcdef02-abcd-4abc-8def-abcdef012345';
const FORBIDDEN = [...keyForms(KEY), ...keyForms(INTERNAL_KEY), ...Object.values(CREDENTIALS)];
const countersZero = { tcp: 0, tls: 0, posts: 0, unexpected: 0, oversize: 0 };

for (const version of ['1.1', '1.2'] as const) {
  test(`справочники: stdio/TLS SOAP ${version}: golden WSDL, листинг, явный и внутренний сеансы, SOAP Fault`, async (t) => {
    const faultMethod = 'GetOrgUnit';
    const reflected = INTERNAL_KEY.toUpperCase();
    assert.notEqual(reflected, INTERNAL_KEY);
    const faultBody = fault({ version, text: reflected, detail: `${CREDENTIALS.username} ${CREDENTIALS.password}` });
    for (const marker of [reflected, ...Object.values(CREDENTIALS)]) assert.ok(faultBody.includes(marker));
    const replies = [
      openReply({ version, key: KEY }),
      ...METHODS.map((name) => xmlReply(name, contentsOf(name), version)),
      closeReply(version),
      openReply({ version, key: INTERNAL_KEY }),
      { status: 500, body: faultBody },
      closeReply(version),
    ];
    let run: { result: StdioRun; posts: FixturePost[]; counters: FixtureCounters };
    try {
      run = await withSoapFixture({ protocol: 'https', version, replies }, async (fx) => {
        const args = ['--catalog=2026.09', `--endpoint=${fx.endpoint}`, `--soap=${version}`, `--allow-rule=name:${NAMES.join(',')}`,
          '--rate-limit=0', '--internal-session=allow', `--username=${CREDENTIALS.username}`, `--password=${CREDENTIALS.password}`];
        const { barrier } = await assertNoAttemptsBeforeCall({ args, cert: fx.caFile, forbidden: FORBIDDEN });
        assert.deepEqual(fx.counters(), countersZero);
        return runKernelStdio({ args, cert: fx.caFile, forbidden: FORBIDDEN, barrier, exchange: async (io) => {
          const tools = await listAllTools(io);
          assert.deepEqual(tools.map(({ name }) => name), NAMES);
          assert.deepEqual(fx.counters(), countersZero);
          let id = 100;
          async function send(name: string, args = {}) {
            const current = id++;
            io.send(call(current, name, args));
            const { result } = await io.read(current) as ToolCallFrame;   // `as`: ответ `tools/call` — кадр результата; без `result` чтение падало бы TypeError, как и раньше
            return { isError: result.isError, value: payload(result as ToolResult) as Out };   // `as`: кадр `tools/call` по форме — ToolResult (CycleFrame — его узкий вид); выдачу читаем в общей форме Out
          }
          const sessionRef = ((await send('OpenSession')).value.data as { Value: { sessionRef: string } }).Value.sessionRef;   // `as`: data открытия сессии — { Result, Value: { sessionRef } }
          for (const name of METHODS) {
            const { isError, value } = await send(name, { ...ARGS[name], sessionRef });
            assert.deepEqual([isError, value], [undefined, { operation: name, data: CASES[name].data, mcp: {} }]);
          }
          await send('CloseSession', { sessionRef });
          const previous = fx.counters();
          for (const name of METHODS) {
            const { isError, value } = await send(name, { ...ARGS[name], sessionRef });
            assert.deepEqual([isError, value.error!.code], [true, 'ref_invalid']);   // `!`: отказ ядра — `error` есть
          }
          assert.deepEqual(fx.counters(), previous);
          const failed = await send(faultMethod, ARGS[faultMethod]);
          assert.deepEqual([failed.isError, failed.value.error!.code, failed.value.error!.closeState], [true, 'soap_fault', 'closed']);   // `!`: отказ ядра — `error` есть
        } });
      });
    } catch (error) {
      if (!(error instanceof FixtureUnavailableError)) throw error;
      t.skip(error.message);
      return;
    }
    assert.equal(run.result.code, 0, run.result.stderr);
    const credentials: FieldEntry[] = [['userName', CREDENTIALS.username], ['password', CREDENTIALS.password]];
    const explicit = METHODS.map((name) => GOLDEN[name].bodies[version].replace(GOLDEN[name].typedInput.sessionID, KEY));
    const bodies = [
      request({ version, method: 'OpenSession', fields: credentials }),
      ...explicit,
      request({ version, method: 'CloseSession', fields: [['sessionID', KEY]] }),
      ...s1Posts(version, faultMethod, Object.entries(ARGS[faultMethod]) as FieldEntry[], INTERNAL_KEY),   // `as`: аргументы словарных чтений — строки и числа, их принимает FieldValue
    ];
    const order = ['OpenSession', ...METHODS, 'CloseSession', 'OpenSession', faultMethod, 'CloseSession'];
    assert.deepEqual([run.counters.posts, run.counters.unexpected, run.counters.oversize], [order.length, 0, 0]);
    for (const [index, method] of order.entries()) {
      const { text, headers } = run.posts[index]!;   // `!`: число POST равно длине `order` (проверено выше)
      assert.equal(text, bodies[index], `POST ${index + 1}: ${method}`);
      const want = expectedHeaders({ version, method });
      const mime = `${want.mediaType}; charset=utf-8${want.actionParameter === null ? '' : `; action="${want.actionParameter}"`}`;
      assert.deepEqual([headers['content-type'], headers.soapaction ?? null], [mime, want.soapAction]);
    }
  });
}
