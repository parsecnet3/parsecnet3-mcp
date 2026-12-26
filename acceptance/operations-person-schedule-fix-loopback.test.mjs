// Штатный stdio/TLS: пять операций исправлений графика сотрудника, точный провод, ноль POST на локальном отказе.
import assert from 'node:assert/strict';
import test from 'node:test';
import { assertNoAttemptsBeforeCall, call, listAllTools, runKernelStdio } from './helpers/kernel-stdio.mjs';
import { expectedHeaders, fault, request } from '../test/helpers/expected-xml.mjs';
import { CASES, GOLDEN, KEY, METHODS, READER, contentsOf, payload } from '../test/helpers/person-schedule-fix-kit.mjs';
import { keyForms } from '../test/helpers/leak-detect.mjs';
import { CREDENTIALS, xmlReply } from '../test/helpers/op-kit.mjs';
import { closeReply, openReply } from '../test/helpers/session-kit.mjs';
import { FixtureUnavailableError, withSoapFixture } from '../test/helpers/soap-fixture.mjs';

const NAMES = [...METHODS, 'CloseSession', 'OpenSession'].sort();
const FORBIDDEN = [...keyForms(KEY), ...Object.values(CREDENTIALS)];
const writable = 'AddPersonScheduleFix';
const goldenArgs = (name) => {
  const { sessionID, ...args } = GOLDEN[name].typedInput;
  return args;
};

for (const version of ['1.1', '1.2']) {
  test(`schedule-fix stdio/TLS SOAP ${version}: все пять методов, отказ записи и закрытая ссылка без повтора`, async (t) => {
    const expected = METHODS.map((name) => name === READER
      ? CASES[name].data.map((fix) => fix === null ? null : { ...fix, PERSON_ID: goldenArgs(name).personID })
      : CASES[name].data);
    const faultBody = fault({ version, text: KEY.toUpperCase(), detail: `${CREDENTIALS.username} ${CREDENTIALS.password}` });
    assert.notEqual(KEY, KEY.toUpperCase());
    for (const marker of [KEY.toUpperCase(), ...Object.values(CREDENTIALS)]) assert.ok(faultBody.includes(marker));
    const replies = [openReply({ version, key: KEY }),
      ...METHODS.map((name, index) => xmlReply(name, contentsOf(name, expected[index]), version)),
      { status: 500, body: faultBody }, closeReply(version)];
    let run;
    try {
      run = await withSoapFixture({ protocol: 'https', version, replies }, async (fx) => {
        const args = ['--catalog=2026.09', `--endpoint=${fx.endpoint}`, `--soap=${version}`, `--allow-rule=name:${NAMES.join(',')}`,
          '--rate-limit=0', `--username=${CREDENTIALS.username}`, `--password=${CREDENTIALS.password}`];
        const { barrier } = await assertNoAttemptsBeforeCall({ args, cert: fx.caFile, forbidden: FORBIDDEN });
        return runKernelStdio({ args, cert: fx.caFile, forbidden: FORBIDDEN, barrier, exchange: async (io) => {
          assert.deepEqual((await listAllTools(io)).map(({ name }) => name), NAMES);
          assert.deepEqual(fx.counters(), { tcp: 0, tls: 0, posts: 0, unexpected: 0, oversize: 0 });
          let id = 100;
          const send = async (name, args = {}) => {
            const current = id++;
            io.send(call(current, name, args));
            const { result } = await io.read(current);
            return [result.isError, payload(result)];
          };
          const [, opened] = await send('OpenSession');
          const sessionRef = opened.data.Value.sessionRef;
          for (const [index, name] of METHODS.entries()) {
            assert.deepEqual(await send(name, { ...goldenArgs(name), sessionRef }),
              [undefined, { operation: name, data: expected[index], mcp: {} }]);
            assert.equal(fx.counters().posts, index + 2);
          }
          const [flag, failed] = await send(writable, { ...goldenArgs(writable), sessionRef });
          assert.deepEqual([flag, failed.error.code, failed.error.outcome, 'data' in failed, fx.counters().posts],
            [true, 'soap_fault', 'unknown', false, METHODS.length + 2]);
          await send('CloseSession', { sessionRef });
          const counters = fx.counters();
          for (const name of METHODS) {
            const [isError, refused] = await send(name, { ...goldenArgs(name), sessionRef });
            assert.deepEqual([isError, refused.error.code], [true, 'ref_invalid']);
          }
          assert.deepEqual(fx.counters(), counters);
        } });
      });
    } catch (error) {
      if (!(error instanceof FixtureUnavailableError)) throw error;
      t.skip(error.message);
      return;
    }
    assert.equal(run.result.code, 0, run.result.stderr);
    const bodies = [
      request({ version, method: 'OpenSession', fields: [['userName', CREDENTIALS.username], ['password', CREDENTIALS.password]] }),
      ...[...METHODS, writable].map((name) =>
        GOLDEN[name].bodies[version].replace(`<sessionID>${GOLDEN[name].typedInput.sessionID}</sessionID>`, `<sessionID>${KEY}</sessionID>`)),
      request({ version, method: 'CloseSession', fields: [['sessionID', KEY]] }),
    ];
    assert.deepEqual([run.counters.posts, run.counters.unexpected, run.counters.oversize], [8, 0, 0]);
    ['OpenSession', ...METHODS, writable, 'CloseSession'].forEach((method, index) => {
      const { text, headers } = run.posts[index];
      assert.equal(text, bodies[index], method);
      const want = expectedHeaders({ version, method });
      const mime = `${want.mediaType}; charset=utf-8${want.actionParameter === null ? '' : `; action="${want.actionParameter}"`}`;
      assert.deepEqual([headers['content-type'], headers.soapaction ?? null], [mime, want.soapAction]);
    });
  });
}
