import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { listSourceFiles, logicalName } from '../scripts/lib/source-files.ts';
import test from 'node:test';
import { assertNoAttemptsBeforeCall, call, listAllTools, runKernelObserved, runKernelStdio } from './helpers/kernel-stdio.ts';
import type { ToolCallFrame } from './helpers/kernel-stdio.ts';
import type { ToolResult } from '../contracts/kernel.d.mts';
import type { CycleFrame } from '../test/helpers/op-cycles.ts';
import { expectedHeaders, fault, request } from '../test/helpers/expected-xml.ts';
import { ARGS, DATA, GOLDEN, KEY, NAMES, contentsOf, payload } from '../test/helpers/visitor-request-lookup-kit.ts';
import { keyForms } from '../test/helpers/leak-detect.ts';
import { CREDENTIALS, GOLDEN_SESSION, s1Posts, s1Replies, xmlReply } from '../test/helpers/op-kit.ts';
import { closeReply, openReply } from '../test/helpers/session-kit.ts';
import { withSoapFixture } from '../test/helpers/soap-fixture.ts';

type Out = CycleFrame['structuredContent'] & { readonly operation?: string };   // выдача `tools/call` в общей форме: поля ветвей сужаются в месте чтения

const METHODS = ['CloseSession', ...NAMES, 'OpenSession'];
const FORBIDDEN = [...keyForms(KEY), ...keyForms(GOLDEN_SESSION), ...Object.values(CREDENTIALS)];
const MAX_FRAME = 12000;

for (const version of ['1.1', '1.2'] as const) {
  test(`stdio/TLS SOAP ${version}: реальный tools/call, golden WSDL, сеансы, отсутствие и Fault`, async () => {
    const goldenCases = NAMES.map((name) => {
      const { sessionID, ...args } = GOLDEN[name].typedInput;
      assert.equal(sessionID, GOLDEN_SESSION);
      const fields = name === 'FindVisitorRequest' ? { NUMBER: args.requestNumber } : { ID: args.requestID };
      return { name, args, data: { ...DATA[name], ...fields } };
    });
    const faultBody = fault({ version, text: KEY.toUpperCase(), detail: `${CREDENTIALS.username} ${CREDENTIALS.password}` });
    const replies = [
      openReply({ version, key: KEY }),
      ...goldenCases.map(({ name, data }) => xmlReply(name, contentsOf(name, data), version)),
      ...NAMES.map((name) => xmlReply(name, '', version)),
      { status: 500, body: faultBody },
      closeReply(version),
      ...s1Replies(version, 'FindVisitorRequest', contentsOf('FindVisitorRequest'), GOLDEN_SESSION),
    ];
    const run = await withSoapFixture({ protocol: 'https', version, replies }, async (fx) => {
      const args = ['--catalog=2026.09', `--endpoint=${fx.endpoint}`, `--soap=${version}`, `--allow-rule=name:${METHODS.join(',')}`,
        `--max-frame-bytes=${MAX_FRAME}`, '--rate-limit=0', '--internal-session=allow',
        `--username=${CREDENTIALS.username}`, `--password=${CREDENTIALS.password}`];
      const { barrier } = await assertNoAttemptsBeforeCall({ args, cert: fx.caFile, forbidden: FORBIDDEN });
      return runKernelStdio({ args, cert: fx.caFile, forbidden: FORBIDDEN, barrier, exchange: async (io) => {
        const tools = await listAllTools(io);
        assert.deepEqual(tools.map(({ name }) => name).sort(), METHODS);
        for (const name of NAMES) {
          const tool = tools.find((entry) => entry.name === name);
          const input = JSON.stringify(tool!.inputSchema);   // `!`: инструмент опубликован (проверено выше)
          assert.ok(input.includes('"sessionRef"') && input.includes('"mcpCursor"') && !input.includes('"sessionID"'), `${name}: публичная схема`);
        }
        assert.ok(io.rawFrames.every((raw) => raw.length + 1 <= MAX_FRAME));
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
        for (const { name, args, data } of goldenCases) {
          const posts = fx.counters().posts;
          assert.deepEqual(await send(name, { ...args, sessionRef }), [undefined, { operation: name, data, mcp: {} }]);
          assert.equal(fx.counters().posts, posts + 1);
        }
        for (const { name, args } of goldenCases) {
          assert.deepEqual(await send(name, { ...args, sessionRef }), [undefined, { operation: name, mcp: { dataState: 'absent' } }]);
        }
        const [isError, failed] = await send('GetVisitorRequestWithAudit', { ...goldenCases.at(-1)!.args, sessionRef });   // `!`: случаев три (NAMES), последний есть
        assert.deepEqual([isError, failed.error!.code, failed.error!.phase, failed.error!.outcome, 'data' in failed],
          [true, 'soap_fault', 'method', null, false]);   // `!`: отказ ядра — `error` есть
        await send('CloseSession', { sessionRef });
        const counters = fx.counters();
        const [refError, refused] = await send('FindVisitorRequest', { ...ARGS.FindVisitorRequest, sessionRef });
        assert.deepEqual([refError, refused.error!.code], [true, 'ref_invalid']);   // `!`: отказ ядра — `error` есть
        assert.deepEqual(fx.counters(), counters);
        assert.deepEqual(await send('FindVisitorRequest', ARGS.FindVisitorRequest),
          [undefined, { operation: 'FindVisitorRequest', data: DATA.FindVisitorRequest, mcp: { close: 'closed' } }]);
      } });
    });
    assert.equal(run.result.code, 0, run.result.stderr);
    const bodies = goldenCases.map(({ name }): [string, string] => [name, GOLDEN[name].bodies[version].replace(`<sessionID>${GOLDEN_SESSION}</sessionID>`, `<sessionID>${KEY}</sessionID>`)]);
    const expected: [method: string, body: string | undefined][] = [
      ['OpenSession', request({ version, method: 'OpenSession', fields: [['userName', CREDENTIALS.username], ['password', CREDENTIALS.password]] })],
      ...bodies, ...bodies, bodies.at(-1)!,   // `!`: случаев три (NAMES), последний есть
      ['CloseSession', request({ version, method: 'CloseSession', fields: [['sessionID', KEY]] })],
      ...['OpenSession', 'FindVisitorRequest', 'CloseSession'].map((name, i): [string, string | undefined] => [name, s1Posts(version, 'FindVisitorRequest', Object.entries(ARGS.FindVisitorRequest), GOLDEN_SESSION)[i]]),
    ];
    assert.deepEqual([run.posts.length, run.counters.unexpected, run.counters.oversize], [expected.length, 0, 0]);
    assert.ok(run.counters.tls > 0);
    expected.forEach(([method, body], i) => {
      const post = run.posts[i]!;   // `!`: число POST равно длине `expected` (проверено выше)
      assert.equal(post.text, body, `POST ${i + 1}: ${method}`);
      const { mediaType, actionParameter, soapAction } = expectedHeaders({ version, method });
      assert.deepEqual([post.headers['content-type'], post.headers.soapaction ?? null],
        [`${mediaType}; charset=utf-8${actionParameter === null ? '' : `; action="${actionParameter}"`}`, soapAction]);
    });
  });
}

test('полное tools/list в нескольких кадрах по 32000 байт без сети', async () => {
  // Опорный выбор all: имена файлов деклараций в src/operations (по алфавиту). В профиле с полным набором операторских сеансов все они исполнимы.
  // Ни текущий REGISTRY, ни компилятор выбора не строят ожидание.
  const modern = listSourceFiles(new URL('../', import.meta.url), { area: 'src/operations', recursive: false })
    .filter((file) => /^[A-Z]\w*\.(?:mjs|ts)$/.test(file)).map(logicalName).sort();
  const modernSet = new Set(modern);
  assert.ok(NAMES.every((name) => modernSet.has(name)));
  assert.equal(modern.length, 156);
  const expectedOrder = modern;
  const expectedSelection = modern;
  const profile = ['--catalog=2026.09', '--allow-rule=all', '--internal-session=allow', '--max-frame-bytes=32000'];
  const preview = await runKernelObserved({ args: [...profile, '--preview'], input: '' });
  assert.deepEqual([preview.code, preview.stderr, preview.observer.attempts], [0, '', 0]);
  const { catalog, requiresPin, selected, hash } = JSON.parse(preview.stdout);
  assert.deepEqual([catalog, requiresPin, selected], ['2026.09', true, expectedSelection]);
  assert.match(hash, /^[0-9a-f]{64}$/);

  const { result, counters } = await withSoapFixture({ protocol: 'http', replies: [] }, async (fx) => runKernelStdio({
    args: [...profile, `--expect-selection=${hash}`, '--allow-insecure-http', `--endpoint=${fx.endpoint}`,
      `--username=${CREDENTIALS.username}`, `--password=${CREDENTIALS.password}`],
    forbidden: FORBIDDEN,
    exchange: async (io) => {
      const tools = await listAllTools(io);
      const names = tools.map(({ name }) => name);
      assert.deepEqual(names, expectedOrder);
      assert.equal(new Set(names).size, tools.length);
      const listFrames = io.rawFrames.slice(1);
      assert.ok(listFrames.length > 1);
      assert.ok(listFrames.every((raw) => raw.length + 1 <= 32000));
    },
  }));
  assert.deepEqual([result.code, result.observer.attempts, counters.tcp, counters.posts], [0, 0, 0, 0]);
});
