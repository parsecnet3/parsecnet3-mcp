// Семь прямых контрактов: штатный дочерний процесс stdio и HTTPS-макет.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { assertNoAttemptsBeforeCall, call, listAllTools, runKernelStdio } from './helpers/kernel-stdio.ts';
import type { ToolCallFrame } from './helpers/kernel-stdio.ts';
import { expectedHeaders, request } from '../test/helpers/expected-xml.ts';
import { CREDENTIALS, nilElement, recordXml, wrap, xmlReply } from '../test/helpers/op-kit.ts';
import { closeReply, openReply } from '../test/helpers/session-kit.ts';
import { withSoapFixture } from '../test/helpers/soap-fixture.ts';
import { keyForms } from '../test/helpers/leak-detect.ts';

const names = ['GetOrgUnitSubItems', 'GetOrgUnitSubItemsHierarhyWithPersons', 'GetOrgUnitSubItemsHierarhyWithVehicle',
  'GetOrgUnitSubItemsHierarhyWithVisitors', 'GetOrgUnitsHierarhyWithPersons', 'GetOrgUnitsHierarhyWithVehicle', 'GetOrgUnitsHierarhyWithVisitors'];
const golden = JSON.parse(readFileSync(new URL('../test/fixtures/wsdl-golden-requests.json', import.meta.url), 'utf8')).operations;
const key = 'abcd0022-0000-4000-8000-000000000022';
const id = '00000000-0000-4000-8000-00000000000a';
const xml = recordXml('BaseObject', [['ID', id], ['NAME', '']], 'BaseOrgUnit') + nilElement('BaseObject') + '<BaseObject/>';
const data = [{ $type: 'BaseOrgUnit', ID: id, NAME: '' }, null, {}];

for (const version of ['1.1', '1.2'] as const) {
  test(`иерархия подразделений, stdio/TLS SOAP ${version}: семь имён и семь точных целевых запросов`, async () => {
    const order = ['OpenSession', ...names, 'CloseSession'];
    const replies = [openReply({ version, key }), ...names.map((name) => xmlReply(name, wrap(`${name}Result`, xml), version)), closeReply(version)];
    const out = await withSoapFixture({ protocol: 'https', version, replies }, async (fx) => {
      const args = ['--catalog=2026.09', `--endpoint=${fx.endpoint}`, `--soap=${version}`, `--allow-rule=name:${order.join(',')}`,
        `--username=${CREDENTIALS.username}`, `--password=${CREDENTIALS.password}`];
      const forbidden = [...keyForms(key), ...Object.values(CREDENTIALS)];
      const { barrier } = await assertNoAttemptsBeforeCall({ args, cert: fx.caFile, forbidden });
      return runKernelStdio({ args, cert: fx.caFile, forbidden, barrier, exchange: async (io) => {
        const tools = await listAllTools(io);
        assert.deepEqual(tools.map((t) => t.name), [...order].sort());
        assert.equal(fx.counters().tcp, 0);
        let next = 99;
        const send = async (name: string, args: unknown) => {
          const current = ++next;
          io.send(call(current, name, args));
          const { result } = await io.read(current) as ToolCallFrame;   // `as`: ответ `tools/call` — кадр результата; без `result` чтение падало бы TypeError, как и раньше
          assert.equal(result.isError, undefined);
          assert.deepEqual(JSON.parse(result.content[0].text), result.structuredContent);
          return result.structuredContent;
        };
        const { sessionRef } = ((await send('OpenSession', {})).data as { Value: { sessionRef: string } }).Value;   // `as`: data открытия сессии — { Result, Value: { sessionRef } }
        for (const name of names) {
          const { sessionID, ...args } = golden[name].typedInput;
          const before = fx.counters().posts;
          assert.deepEqual(await send(name, { ...args, sessionRef }), { operation: name, data, mcp: {} });
          assert.equal(fx.counters().posts, before + 1);
        }
        await send('CloseSession', { sessionRef });
      } });
    });
    assert.deepEqual([out.result.code, out.posts.length, out.counters.unexpected, out.counters.oversize], [0, order.length, 0, 0]);
    assert.ok(out.counters.tls > 0);
    const bodies = [request({ version, method: 'OpenSession', fields: [['userName', CREDENTIALS.username], ['password', CREDENTIALS.password]] }),
      ...names.map((n) => golden[n].bodies[version].replace(`<sessionID>${golden[n].typedInput.sessionID}</sessionID>`, `<sessionID>${key}</sessionID>`)),
      request({ version, method: 'CloseSession', fields: [['sessionID', key]] })];
    order.forEach((method, i) => {
      const h = expectedHeaders({ version, method });
      assert.deepEqual([out.posts[i]!.text, out.posts[i]!.headers['content-type'], out.posts[i]!.headers.soapaction ?? null],   // `!`: число POST равно длине `order` (проверено выше)
        [bodies[i], `${h.mediaType}; charset=utf-8${h.actionParameter === null ? '' : `; action="${h.actionParameter}"`}`, h.soapAction]);
    });
  });
}
