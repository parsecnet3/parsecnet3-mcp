// Штатный stdio и HTTPS на loopback: WSDL-провод чтений расписаний и посетителей и обе копии ответа.
import assert from 'node:assert/strict';
import test from 'node:test';
import { assertNoAttemptsBeforeCall, call, listAllTools, runKernelStdio } from './helpers/kernel-stdio.ts';
import type { StdioRun, ToolCallFrame } from './helpers/kernel-stdio.ts';
import type { ToolResult } from '../contracts/kernel.d.mts';
import type { CycleFrame } from '../test/helpers/op-cycles.ts';
import { fault, expectedHeaders, request } from '../test/helpers/expected-xml.ts';
import type { FieldEntry } from '../test/helpers/expected-xml.ts';
import { CASES, GOLDEN, KEY, contentsOf, payload } from '../test/helpers/schedule-visitor-reads-kit.ts';
import type { CaseName, Row } from '../test/helpers/schedule-visitor-reads-kit.ts';
import { keyForms } from '../test/helpers/leak-detect.ts';
import { CREDENTIALS, s1Posts, xmlReply } from '../test/helpers/op-kit.ts';
import { closeReply, openReply } from '../test/helpers/session-kit.ts';
import { FixtureUnavailableError, withSoapFixture } from '../test/helpers/soap-fixture.ts';
import type { FixtureCounters, FixturePost } from '../test/helpers/soap-fixture.ts';

type Out = CycleFrame['structuredContent'] & { readonly operation?: string };   // выдача `tools/call` в общей форме: поля ветвей сужаются в месте чтения

const METHODS = Object.keys(CASES).sort() as CaseName[];   // `as`: ключи CASES — имена случаев (CaseName)
const NAMES = ['CloseSession', ...METHODS, 'OpenSession'];
const INTERNAL_KEY = GOLDEN.GetHolidays.typedInput.sessionID;
const FORBIDDEN = [...keyForms(KEY), ...keyForms(INTERNAL_KEY), ...Object.values(CREDENTIALS)];
const argsOf = (name: CaseName) => {
  const { sessionID, ...args } = GOLDEN[name].typedInput;
  assert.equal(sessionID, INTERNAL_KEY);
  return args;
};

function expectedData(name: CaseName) {
  // Golden задаёт другие ключи и флаги; контроль содержимого выполняется с результатом, подходящим запросу.
  const { data } = CASES[name];
  const args = argsOf(name);
  if (name === 'GetSchedule') return { ...data, ID: args.scheduleID };
  if (name === 'GetVisitorRequests' || name === 'GetPersonVisitorRequests') {
    const status = ['issued', 'accepted', 'declined', 'active', 'completed'].findIndex((flag) => args[flag]);
    return (data as readonly (Row | null)[]).map((record) => record === null ? null : {
      ...record, STATUS: status, ...(args.orgUnitID && { ORGUNIT_ID: args.orgUnitID }), ...(args.visitorID && { PERSON_ID: args.visitorID }),
    });
  }
  return data;
}

for (const version of ['1.1', '1.2'] as const) {
  test(`расписания и посетители, stdio/TLS SOAP ${version}: golden WSDL, ссылки, внутренний сеанс и SOAP Fault`, async (t) => {
    const faultBody = fault({ version, text: KEY.toUpperCase(), detail: `${CREDENTIALS.username} ${CREDENTIALS.password}` });
    assert.notEqual(KEY, KEY.toUpperCase());
    for (const marker of [KEY.toUpperCase(), ...Object.values(CREDENTIALS)]) assert.ok(faultBody.includes(marker));
    const replies = [
      openReply({ version, key: KEY }),
      ...METHODS.map((name) => xmlReply(name, contentsOf(name, expectedData(name)), version)),
      { status: 500, body: faultBody },
      closeReply(version),
      openReply({ version, key: INTERNAL_KEY }),
      xmlReply('GetHolidays', contentsOf('GetHolidays'), version),
      closeReply(version),
    ];
    let run: { result: StdioRun; posts: FixturePost[]; counters: FixtureCounters };
    try {
      run = await withSoapFixture({ protocol: 'https', version, replies }, async (fx) => {
        const args = ['--catalog=2026.09', `--endpoint=${fx.endpoint}`, `--soap=${version}`, `--allow-rule=name:${NAMES.join(',')}`,
          '--rate-limit=0', '--internal-session=allow', `--username=${CREDENTIALS.username}`, `--password=${CREDENTIALS.password}`];
        const { barrier } = await assertNoAttemptsBeforeCall({ args, cert: fx.caFile, forbidden: FORBIDDEN });
        return runKernelStdio({ args, cert: fx.caFile, forbidden: FORBIDDEN, barrier, exchange: async (io) => {
          const tools = await listAllTools(io);
          assert.deepEqual(tools.map(({ name }) => name), NAMES);
          assert.deepEqual(fx.counters(), { tcp: 0, tls: 0, posts: 0, unexpected: 0, oversize: 0 });
          let id = 100;
          const send = async (name: string, args = {}): Promise<[boolean | undefined, Out]> => {
            const current = id++;
            io.send(call(current, name, args));
            const { result } = await io.read(current) as ToolCallFrame;   // `as`: ответ `tools/call` — кадр результата; без `result` чтение падало бы TypeError, как и раньше
            return [result.isError, payload(result as ToolResult) as Out];   // `as`: кадр `tools/call` по форме — ToolResult (CycleFrame — его узкий вид); выдачу читаем в общей форме Out
          };
          const [, opened] = await send('OpenSession');
          const sessionRef = (opened.data as { Value: { sessionRef: string } }).Value.sessionRef;   // `as`: data открытия сессии — { Result, Value: { sessionRef } }
          for (const name of METHODS) {
            const posts = fx.counters().posts;
            assert.deepEqual(await send(name, { ...argsOf(name), sessionRef }), [
              undefined, { operation: name, data: expectedData(name), mcp: {} },
            ]);
            assert.equal(fx.counters().posts, posts + 1);
          }
          const [isError, failed] = await send('GetHolidays', { sessionRef });
          assert.deepEqual([isError, failed.error!.code, failed.error!.phase, failed.error!.outcome, 'data' in failed],
            [true, 'soap_fault', 'method', null, false]);   // `!`: отказ ядра — `error` есть
          await send('CloseSession', { sessionRef });
          const counters = fx.counters();
          for (const name of METHODS) {
            const [isError, refused] = await send(name, { ...argsOf(name), sessionRef });
            assert.deepEqual([isError, refused.error!.code], [true, 'ref_invalid']);   // `!`: отказ ядра — `error` есть
          }
          assert.deepEqual(fx.counters(), counters);
          assert.deepEqual(await send('GetHolidays'), [
            undefined, { operation: 'GetHolidays', data: CASES.GetHolidays.data, mcp: { close: 'closed' } },
          ]);
        } });
      });
    } catch (error) {
      if (!(error instanceof FixtureUnavailableError)) throw error;
      t.skip(error.message);
      return;
    }
    assert.equal(run.result.code, 0, run.result.stderr);
    const credentials: FieldEntry[] = [['userName', CREDENTIALS.username], ['password', CREDENTIALS.password]];
    const expected: [method: string, body: string | undefined][] = [
      ['OpenSession', request({ version, method: 'OpenSession', fields: credentials })],
      ...[...METHODS, 'GetHolidays'].map((name): [string, string | undefined] => [name, GOLDEN[name].bodies[version].replace(`<sessionID>${INTERNAL_KEY}</sessionID>`, `<sessionID>${KEY}</sessionID>`)]),
      ['CloseSession', request({ version, method: 'CloseSession', fields: [['sessionID', KEY]] })],
      ...['OpenSession', 'GetHolidays', 'CloseSession'].map((name, index): [string, string | undefined] => [name, s1Posts(version, 'GetHolidays', [], INTERNAL_KEY)[index]]),
    ];
    assert.deepEqual([run.counters.posts, run.counters.unexpected, run.counters.oversize], [expected.length, 0, 0]);
    expected.forEach(([method, body], index) => {
      const { text, headers } = run.posts[index]!;   // `!`: число POST равно длине `expected` (проверено выше)
      assert.equal(text, body, `POST ${index + 1}: ${method}`);
      const want = expectedHeaders({ version, method });
      const mime = `${want.mediaType}; charset=utf-8${want.actionParameter === null ? '' : `; action="${want.actionParameter}"`}`;
      assert.deepEqual([headers['content-type'], headers.soapaction ?? null], [mime, want.soapAction]);
    });
  });
}
