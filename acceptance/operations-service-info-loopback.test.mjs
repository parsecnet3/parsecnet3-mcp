// Штатный stdio и HTTPS на loopback: служебные WSDL-запросы (версия, домены, проверка роли и подписки) и защита обеих копий ответа.
import assert from 'node:assert/strict';
import test from 'node:test';
import { assertNoAttemptsBeforeCall, call, listAllTools, runKernelStdio } from './helpers/kernel-stdio.mjs';
import { CREDENTIALS, xmlReply } from '../test/helpers/op-kit.mjs';
import { escapeText, expectedHeaders, request } from '../test/helpers/expected-xml.mjs';
import { keyForms } from '../test/helpers/leak-detect.mjs';
import { SKEYS, closeReply, openReply } from '../test/helpers/session-kit.mjs';
import { FixtureUnavailableError, withSoapFixture } from '../test/helpers/soap-fixture.mjs';

const SUBSCRIPTION = '11111111-2222-4333-8444-555555555555';
const NAMES = ['CheckRole', 'CloseSession', 'EventsSubscribeCheck', 'GetDomains', 'GetVersion', 'OpenSession'];
const FORBIDDEN = [...keyForms(SKEYS.session), ...Object.values(CREDENTIALS)];
const replyTo = (version, name, data) => xmlReply(name, `<${name}Result>${data}</${name}Result>`, version);

for (const version of ['1.1', '1.2']) {
  test(`служебные запросы stdio/TLS SOAP ${version}: бессессионные чтения, явный и внутренний сеанс, запрет отражения`, async (t) => {
    const text = ' версия \n&β ';
    const domains = '<Domain><NAME>Организация</NAME><VISITOR_CONTROL>false</VISITOR_CONTROL><IS_SYSTEM>true</IS_SYSTEM></Domain>';
    const replies = [
      replyTo(version, 'GetVersion', escapeText(text)),
      replyTo(version, 'GetDomains', domains),
      openReply({ version }),
      replyTo(version, 'CheckRole', '<Result>0</Result>'),
      replyTo(version, 'EventsSubscribeCheck', '<Result>0</Result>'),
      replyTo(version, 'GetVersion', `эхо ${SKEYS.session.toUpperCase()}`),
      replyTo(version, 'GetDomains', `<Domain><DESCRIPTION>${SKEYS.session}</DESCRIPTION><VISITOR_CONTROL>false</VISITOR_CONTROL><IS_SYSTEM>true</IS_SYSTEM></Domain>`),
      closeReply(version),
      openReply({ version }),
      replyTo(version, 'CheckRole', `<Result>-9</Result><ErrorMessage>${CREDENTIALS.password}</ErrorMessage>`),
      closeReply(version),
      openReply({ version }),
      replyTo(version, 'EventsSubscribeCheck', '<Result>0</Result>'),
      closeReply(version),
    ];
    let run;
    try {
      run = await withSoapFixture({ protocol: 'https', version, replies }, async (fx) => {
        const args = ['--catalog=2026.09', `--endpoint=${fx.endpoint}`, `--soap=${version}`, `--allow-rule=name:${NAMES.join(',')}`,
          '--internal-session=allow', `--username=${CREDENTIALS.username}`, `--password=${CREDENTIALS.password}`];
        const { barrier } = await assertNoAttemptsBeforeCall({ args, cert: fx.caFile, forbidden: FORBIDDEN });
        assert.deepEqual(fx.counters(), { tcp: 0, tls: 0, posts: 0, unexpected: 0, oversize: 0 });
        return runKernelStdio({ args, cert: fx.caFile, forbidden: FORBIDDEN, barrier, exchange: async (io) => {
          assert.deepEqual((await listAllTools(io)).map(({ name }) => name), NAMES);
          let id = 100;
          const send = async (name, args = {}) => {
            const current = id++;
            io.send(call(current, name, args));
            const { result } = await io.read(current);
            assert.deepEqual(JSON.parse(result.content[0].text), result.structuredContent);
            return result;
          };
          assert.equal((await send('GetVersion')).structuredContent.data, text);
          assert.deepEqual((await send('GetDomains')).structuredContent.data, [{ NAME: 'Организация', VISITOR_CONTROL: false, IS_SYSTEM: true }]);
          const sessionRef = (await send('OpenSession')).structuredContent.data.Value.sessionRef;
          assert.deepEqual((await send('CheckRole', { sessionRef, roleName: '' })).structuredContent.data, { Result: 0 });
          assert.deepEqual((await send('EventsSubscribeCheck', { sessionRef, subscriptionID: SUBSCRIPTION })).structuredContent.data, { Result: 0 });
          for (const name of ['GetVersion', 'GetDomains']) {
            const reflected = await send(name);
            assert.deepEqual([reflected.isError, reflected.structuredContent.error.code], [true, 'unsafe_output']);
          }
          await send('CloseSession', { sessionRef });
          const invalid = await send('CheckRole', { sessionRef });
          assert.deepEqual([invalid.isError, invalid.structuredContent.error.code], [true, 'ref_invalid']);
          const refused = await send('CheckRole');
          assert.deepEqual([refused.isError, refused.structuredContent.data, refused.structuredContent.mcp.outcome, refused.structuredContent.mcp.close],
            [true, { Result: -9 }, 'rejected', 'closed']);
          const checked = await send('EventsSubscribeCheck', { subscriptionID: SUBSCRIPTION });
          assert.deepEqual([checked.isError, checked.structuredContent.data, checked.structuredContent.mcp.close], [undefined, { Result: 0 }, 'closed']);
        } });
      });
    } catch (error) {
      if (!(error instanceof FixtureUnavailableError)) throw error;
      t.skip(error.message);
      return;
    }
    assert.equal(run.result.code, 0, run.result.stderr);
    const credentials = [['userName', CREDENTIALS.username], ['password', CREDENTIALS.password]];
    const session = [['sessionID', SKEYS.session]];
    const expected = [
      ['GetVersion'], ['GetDomains'], ['OpenSession', credentials], ['CheckRole', [...session, ['roleName', '']]],
      ['EventsSubscribeCheck', [...session, ['subscriptionID', SUBSCRIPTION]]], ['GetVersion'], ['GetDomains'],
      ['CloseSession', session], ['OpenSession', credentials], ['CheckRole', session], ['CloseSession', session],
      ['OpenSession', credentials], ['EventsSubscribeCheck', [...session, ['subscriptionID', SUBSCRIPTION]]], ['CloseSession', session],
    ];
    assert.deepEqual([run.counters.posts, run.counters.unexpected, run.counters.oversize], [expected.length, 0, 0]);
    expected.forEach(([method, fields], index) => {
      const { text, headers } = run.posts[index];
      assert.equal(text, request({ version, method, fields }), `POST ${index + 1}: ${method}`);
      const want = expectedHeaders({ version, method });
      const mime = `${want.mediaType}; charset=utf-8${want.actionParameter === null ? '' : `; action="${want.actionParameter}"`}`;
      assert.deepEqual([headers['content-type'], headers.soapaction ?? null], [mime, want.soapAction]);
    });
  });
}
