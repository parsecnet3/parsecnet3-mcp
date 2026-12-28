// Штатный stdio и HTTPS на loopback: WSDL-провод операций поиска лицензий и объектов и обе копии ответа.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { assertNoAttemptsBeforeCall, call, listAllTools, runKernelStdio } from './helpers/kernel-stdio.ts';
import type { StdioRun, ToolCallFrame } from './helpers/kernel-stdio.ts';
import { CREDENTIALS, s1Posts, stringResult, wrap, xmlReply } from '../test/helpers/op-kit.ts';
import { escapeText, expectedHeaders, fault, request } from '../test/helpers/expected-xml.ts';
import type { FieldEntry } from '../test/helpers/expected-xml.ts';
import type { SoapVersion } from '../contracts/kernel.d.mts';
import { keyForms } from '../test/helpers/leak-detect.ts';
import { closeReply, openReply } from '../test/helpers/session-kit.ts';
import { FixtureUnavailableError, withSoapFixture } from '../test/helpers/soap-fixture.ts';
import type { FixtureCounters, FixturePost } from '../test/helpers/soap-fixture.ts';

const DONGLE = 'GetLicenseDongleInfo';
const METHODS = [DONGLE, 'GetObjectName', 'GetPersonExtraFieldValueString', 'LicenseGetComponent', 'LicenseGetComponentInfo'];
const NAMES = ['CloseSession', ...METHODS, 'OpenSession'];
/** Запись golden-запроса: типизированные аргументы (у этих пяти операций — только строки, с ключом сеанса) и тела обеих версий SOAP. */
type Golden = { readonly typedInput: { readonly sessionID: string; readonly [key: string]: string }; readonly bodies: Readonly<Record<SoapVersion, string>> };
const GOLDEN: Record<string, Golden> = JSON.parse(readFileSync(new URL('../test/fixtures/wsdl-golden-requests.json', import.meta.url), 'utf8')).operations;
const KEY = GOLDEN[DONGLE]!.typedInput.sessionID;   // `!`: golden-запрос есть у каждой операции этого файла
const EXPLICIT_KEY = 'abcdef02-abcd-4abc-8def-abcdef012345';
const FORBIDDEN = [...keyForms(KEY), ...keyForms(EXPLICIT_KEY), ...Object.values(CREDENTIALS)];
const TEXT = ' Строка 😀\n<&>\t ';
const argsOf = (name: string) => Object.fromEntries(Object.entries(GOLDEN[name]!.typedInput).filter(([field]) => field !== 'sessionID'));   // `!`: golden-запрос есть у каждой операции этого файла
const dataOf = (name: string) => name === DONGLE ? TEXT : { Result: 0, Value: TEXT };
const replyTo = (version: SoapVersion, name: string, text: string) => xmlReply(name, name === DONGLE ? wrap(`${name}Result`, escapeText(text))
  : stringResult(name, { result: 0, value: escapeText(text) }), version);

for (const version of ['1.1', '1.2'] as const) {
  test(`stdio/TLS SOAP ${version}: golden WSDL, явный и внутренний сеансы, отражение и SOAP Fault`, async (t) => {
    const reflection = EXPLICIT_KEY.toUpperCase();
    assert.notEqual(reflection, EXPLICIT_KEY);
    const faultBody = fault({ version, text: reflection, detail: `${CREDENTIALS.username} ${CREDENTIALS.password}` });
    for (const marker of [reflection, ...Object.values(CREDENTIALS)]) assert.ok(faultBody.includes(marker));
    const replies = [
      openReply({ version, key: EXPLICIT_KEY }),
      ...METHODS.map((name) => replyTo(version, name, TEXT)),
      ...METHODS.map((name) => replyTo(version, name, reflection)),
      closeReply(version),
      openReply({ version, key: KEY }),
      replyTo(version, DONGLE, TEXT),
      closeReply(version),
      openReply({ version, key: KEY }),
      { status: 500, body: faultBody },
      closeReply(version),
    ];
    let run: { result: StdioRun; posts: FixturePost[]; counters: FixtureCounters };
    try {
      run = await withSoapFixture({ protocol: 'https', version, replies }, async (fx) => {
        const args = ['--catalog=2026.09', `--endpoint=${fx.endpoint}`, `--soap=${version}`, `--allow-rule=name:${NAMES.join(',')}`,
          '--rate-limit=0', '--internal-session=allow', `--username=${CREDENTIALS.username}`, `--password=${CREDENTIALS.password}`];
        const { barrier } = await assertNoAttemptsBeforeCall({ args, cert: fx.caFile, forbidden: FORBIDDEN });
        assert.deepEqual(fx.counters(), { tcp: 0, tls: 0, posts: 0, unexpected: 0, oversize: 0 });
        return runKernelStdio({ args, cert: fx.caFile, forbidden: FORBIDDEN, barrier, exchange: async (io) => {
          const tools = await listAllTools(io);
          assert.deepEqual(tools.map(({ name }) => name), NAMES);
          assert.deepEqual(fx.counters(), { tcp: 0, tls: 0, posts: 0, unexpected: 0, oversize: 0 });
          let id = 100;
          const send = async (name: string, args = {}) => {
            const current = id++;
            io.send(call(current, name, args));
            const { result } = await io.read(current) as ToolCallFrame;   // `as`: ответ `tools/call` — кадр результата; без `result` чтение падало бы TypeError, как и раньше
            assert.deepEqual(JSON.parse(result.content[0].text), result.structuredContent);
            return result;
          };
          const sessionRef = ((await send('OpenSession')).structuredContent.data as { Value: { sessionRef: string } }).Value.sessionRef;   // `as`: data открытия сессии — { Result, Value: { sessionRef } }
          for (const name of METHODS) {
            const { isError, structuredContent: { operation, data, mcp } } = await send(name, { ...argsOf(name), sessionRef });
            assert.deepEqual([isError, operation, data, mcp], [undefined, name, dataOf(name), {}]);
          }
          for (const name of METHODS) {
            const reflected = await send(name, { ...argsOf(name), sessionRef });
            assert.deepEqual([reflected.isError, reflected.structuredContent.error!.code, 'data' in reflected.structuredContent], [true, 'unsafe_output', false]);   // `!`: отказ ядра — `error` есть
          }
          await send('CloseSession', { sessionRef });
          const previous = fx.counters();
          for (const name of METHODS) {
            const invalid = await send(name, { ...argsOf(name), sessionRef });
            assert.deepEqual([invalid.isError, invalid.structuredContent.error!.code], [true, 'ref_invalid']);   // `!`: отказ ядра — `error` есть
          }
          assert.deepEqual(fx.counters(), previous);
          const internal = await send(DONGLE);
          assert.deepEqual([internal.isError, internal.structuredContent.data, internal.structuredContent.mcp!.close], [undefined, TEXT, 'closed']);   // `!`: у ответа с данными есть служебные сведения `mcp`
          const failed = await send('LicenseGetComponentInfo', argsOf('LicenseGetComponentInfo'));
          assert.deepEqual([failed.isError, failed.structuredContent.error!.code, failed.structuredContent.error!.closeState], [true, 'soap_fault', 'closed']);   // `!`: отказ ядра — `error` есть
        } });
      });
    } catch (error) {
      if (!(error instanceof FixtureUnavailableError)) throw error;
      t.skip(error.message);
      return;
    }
    assert.equal(run.result.code, 0, run.result.stderr);
    const credentials: FieldEntry[] = [['userName', CREDENTIALS.username], ['password', CREDENTIALS.password]];
    const s1 = (name: string) => s1Posts(version, name, Object.entries(argsOf(name)), KEY);
    const explicit = METHODS.map((name) => GOLDEN[name]!.bodies[version].replace(`<sessionID>${KEY}</sessionID>`, `<sessionID>${EXPLICIT_KEY}</sessionID>`));   // `!`: golden-запрос есть у каждой операции этого файла
    const expected: (readonly [method: string, body: string | undefined])[] = [
      ['OpenSession', request({ version, method: 'OpenSession', fields: credentials })],
      ...[...METHODS, ...METHODS].map((name, index): [string, string | undefined] => [name, explicit[index % METHODS.length]]),
      ['CloseSession', request({ version, method: 'CloseSession', fields: [['sessionID', EXPLICIT_KEY]] })],
      ...[DONGLE, 'LicenseGetComponentInfo'].flatMap((name) => ['OpenSession', name, 'CloseSession'].map((method, index): [string, string | undefined] => [method, s1(name)[index]])),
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
