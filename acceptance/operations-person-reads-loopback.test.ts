// Штатный stdio и HTTPS на loopback: WSDL-провод, ссылки и защита выдачи операций чтения персон.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { assertNoAttemptsBeforeCall, call, listAllTools, runKernelStdio } from './helpers/kernel-stdio.ts';
import type { StdioRun, ToolCallFrame } from './helpers/kernel-stdio.ts';
import { CREDENTIALS, closeReply, openReply, xmlReply } from '../test/helpers/op-kit.ts';
import { expectedHeaders, fault, request } from '../test/helpers/expected-xml.ts';
import type { SoapVersion } from '../contracts/kernel.d.mts';
import { keyForms } from '../test/helpers/leak-detect.ts';
import { FixtureUnavailableError, withSoapFixture } from '../test/helpers/soap-fixture.ts';
import type { FixtureCounters, FixturePost } from '../test/helpers/soap-fixture.ts';

const METHODS = ['FindInBlackList', 'FindPeople', 'FindPersonByIdentifier', 'FindVehicle', 'FindVisitors', 'GetBlackList',
  'GetMultiplePersons', 'GetPerson', 'GetPersonExtraFieldValue', 'GetPersonExtraFieldValues', 'GetPersonsChangedAfter', 'PersonSearch', 'ValidateExtraFieldValue'];
const NAMES = ['CloseSession', ...METHODS, 'OpenSession'].sort();
const GOLDEN = JSON.parse(readFileSync(new URL('../test/fixtures/wsdl-golden-requests.json', import.meta.url), 'utf8')).operations;
const KEY = 'abcdef01-abcd-4abc-8def-abcdef012345';
const INTERNAL_KEY = 'abcdef02-abcd-4abc-8def-abcdef012345';
const FORBIDDEN = [...keyForms(KEY), ...keyForms(INTERNAL_KEY), ...Object.values(CREDENTIALS)];
const argsOf = (name: string) => {
  const { sessionID, ...args } = GOLDEN[name].typedInput;
  return args;
};
const xmlWithKey = (name: string, version: SoapVersion, key: string) => {
  const { sessionID } = GOLDEN[name].typedInput;
  return GOLDEN[name].bodies[version].replace(`<sessionID>${sessionID}</sessionID>`, `<sessionID>${key}</sessionID>`);
};

for (const version of ['1.1', '1.2'] as const) {
  test(`stdio/TLS SOAP ${version}: golden WSDL, отказ ссылки, бинарное отражение и SOAP Fault`, async (t) => {
    const get = 'GetPersonExtraFieldValue';
    const list = 'GetPersonExtraFieldValues';
    const upperKey = KEY.toUpperCase();
    assert.notEqual(upperKey, KEY);
    const lexical = Buffer.concat([Buffer.from([0x51]), Buffer.from(upperKey, 'utf16le').swap16()]).toString('base64');
    const type = 'xmlns:i="http://www.w3.org/2001/XMLSchema-instance" xmlns:x="http://www.w3.org/2001/XMLSchema" i:type="x:base64Binary"';
    const reflectedValue = (field: string) => `<${field} ${type}>${lexical}</${field}>`;
    const reflectedGet = `<${get}Result><Result>-7</Result>${reflectedValue('Value')}</${get}Result>`;
    const reflectedList = `<${list}Result><ExtraFieldValue><TEMPLATE_ID>00000000-0000-0000-0000-000000000000</TEMPLATE_ID>${reflectedValue('VALUE')}</ExtraFieldValue></${list}Result>`;
    const faultBody = fault({ version, text: INTERNAL_KEY.toUpperCase(), detail: `${CREDENTIALS.username} ${CREDENTIALS.password}` });
    for (const marker of [INTERNAL_KEY.toUpperCase(), ...Object.values(CREDENTIALS)]) assert.ok(faultBody.includes(marker));
    const replies = [openReply(version, KEY), ...METHODS.map((name) => xmlReply(name, '', version)),
      xmlReply(get, reflectedGet, version), xmlReply(list, reflectedList, version), closeReply(version),
      openReply(version, INTERNAL_KEY), { status: 500, body: faultBody }, closeReply(version)];
    let run: { result: StdioRun; posts: FixturePost[]; counters: FixtureCounters };
    try {
      run = await withSoapFixture({ protocol: 'https', version, replies }, async (fx) => {
        const args = ['--catalog=2026.09', `--endpoint=${fx.endpoint}`, `--soap=${version}`, `--allow-rule=name:${NAMES.join(',')}`,
          '--rate-limit=0', '--internal-session=allow', `--username=${CREDENTIALS.username}`, `--password=${CREDENTIALS.password}`];
        const forbidden = [...FORBIDDEN, lexical];
        const { barrier } = await assertNoAttemptsBeforeCall({ args, cert: fx.caFile, forbidden });
        assert.deepEqual(fx.counters(), { tcp: 0, tls: 0, posts: 0, unexpected: 0, oversize: 0 });
        return runKernelStdio({ args, cert: fx.caFile, forbidden, barrier, exchange: async (io) => {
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
            const { isError, structuredContent } = await send(name, { ...argsOf(name), sessionRef });
            assert.deepEqual([isError, structuredContent], [undefined, { operation: name, mcp: { dataState: 'absent' } }]);
          }
          for (const [name, outcome] of [[get, 'rejected'], [list, null]] as const) {
            const { isError, structuredContent } = await send(name, { ...argsOf(name), sessionRef });
            assert.deepEqual([isError, structuredContent.error!.code, structuredContent.error!.outcome, 'data' in structuredContent],
              [true, 'unsafe_output', outcome, false]);   // `!`: отказ ядра — `error` есть
          }
          await send('CloseSession', { sessionRef });
          const before = fx.counters();
          for (const name of METHODS) {
            const { isError, structuredContent } = await send(name, { ...argsOf(name), sessionRef });
            assert.deepEqual([isError, structuredContent.error!.code], [true, 'ref_invalid']);   // `!`: отказ ядра — `error` есть
          }
          assert.deepEqual(fx.counters(), before);
          const failed = await send(get, argsOf(get));
          assert.deepEqual([failed.isError, failed.structuredContent.error!.code, failed.structuredContent.error!.closeState], [true, 'soap_fault', 'closed']);   // `!`: отказ ядра — `error` есть
        } });
      });
    } catch (error) {
      if (!(error instanceof FixtureUnavailableError)) throw error;
      t.skip(error.message);
      return;
    }
    assert.equal(run.result.code, 0, run.result.stderr);
    const open = request({ version, method: 'OpenSession', fields: [['userName', CREDENTIALS.username], ['password', CREDENTIALS.password]] });
    const close = (key: string) => request({ version, method: 'CloseSession', fields: [['sessionID', key]] });
    const expected: readonly (readonly [method: string, body: string])[] = [
      ['OpenSession', open], ...[...METHODS, get, list].map((name): [string, string] => [name, xmlWithKey(name, version, KEY)]),
      ['CloseSession', close(KEY)], ['OpenSession', open], [get, xmlWithKey(get, version, INTERNAL_KEY)], ['CloseSession', close(INTERNAL_KEY)],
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
