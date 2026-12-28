// Штатный stdio и HTTPS 127.0.0.1; отправляются только синтетические записи каталога.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { exerciseOperation } from './helpers/exercise-operation.ts';
import { CREDENTIALS, GOLDEN_SESSION, CATALOG_FLAG, closeReply, openReply, s1Posts, stringResult, xmlReply } from '../test/helpers/op-kit.ts';
import type { CycleFrame } from '../test/helpers/op-cycles.ts';
import { expectedHeaders, fault } from '../test/helpers/expected-xml.ts';
import { FixtureUnavailableError } from '../test/helpers/soap-fixture.ts';

const GOLDEN = JSON.parse(readFileSync(new URL('../test/fixtures/wsdl-golden-requests.json', import.meta.url), 'utf8')).operations;
const VALUE = 'abcdef22-abcd-4123-8def-abcdef012345';
const CASES: [name: string, card: string][] = [['CreateOrgUnit', 'orgUnit'], ['CreatePerson', 'person'], ['CreateVehicle', 'person'], ['CreateVisitor', 'person']];

for (const [name, card] of CASES) for (const version of ['1.1', '1.2'] as const) {
  test(`${name} stdio/TLS SOAP ${version}: точный провод, статус закрытия и безопасная выдача подтверждённого отказа`, async (t) => {
    const { typedInput: { sessionID, ...args }, bodies } = GOLDEN[name];
    assert.equal(sessionID, GOLDEN_SESSION);
    assert.ok(Object.hasOwn(args, card));
    const faultBody = fault({ version, text: GOLDEN_SESSION });
    const marker = CREDENTIALS.password;
    const safeText = 'Синтетический отказ каталога';
    const rejection = (message: string) => xmlReply(name, stringResult(name, { result: -1, message, value: VALUE }), version);
    const sensitiveReply = rejection(marker);
    const safeReply = rejection(safeText);
    assert.ok(sensitiveReply.body.includes(`<ErrorMessage>${marker}</ErrorMessage>`));
    assert.ok(safeReply.body.includes(`<ErrorMessage>${safeText}</ErrorMessage>`));
    const replies = [
      openReply(version, sessionID),
      xmlReply(name, stringResult(name, { result: 0, value: VALUE }), version),
      { status: 500, body: faultBody },
      openReply(version, sessionID), sensitiveReply, closeReply(version),
      openReply(version, sessionID), safeReply, closeReply(version),
    ];
    const expectRefusal = (keepText: boolean) => (result: CycleFrame | undefined) => {
      const { structuredContent: value } = result!;   // `!`: отказ службы приходит кадром результата ядра
      assert.deepEqual([result!.isError, value.operation, value.data, value.mcp!.outcome, value.mcp!.close,
        (value.mcp!.warnings ?? []).map(({ code }) => code)],
        [true, name, { Result: -1, Value: VALUE, ...(keepText ? { ErrorMessage: safeText } : {}) },
          'rejected', 'closed', keepText ? [] : ['service_message_omitted']]);   // `!`: у отказа службы есть `mcp`
      assert.deepEqual(JSON.parse(result!.content[0].text), value);
      assert.ok(!JSON.stringify(value).includes(marker), 'маркер не должен быть в structuredContent');
      assert.ok(!JSON.stringify(result!.content).includes(marker), 'маркер не должен быть в content');
    };
    let run: Awaited<ReturnType<typeof exerciseOperation>>;
    try {
      run = await exerciseOperation<CycleFrame>({
        op: { name },
        argv: [CATALOG_FLAG, `--allow-rule=name:${name}`, `--soap=${version}`, '--internal-session=allow',
          '--service-messages=show', '--credential-reflection=exact',
          `--username=${CREDENTIALS.username}`, `--password=${CREDENTIALS.password}`],
        calls: [{ arguments: { [card]: null } }, ...[1, 2, 3].map(() => ({ arguments: args }))],
        fixture: { protocol: 'https', version, replies },
        forbidden: [sessionID, ...Object.values(CREDENTIALS)],
        expectedFrames: [
          (result) => assert.deepEqual([result!.isError, result!.structuredContent.error!.code, result!.structuredContent.error!.outcome],
            [true, 'invalid_arguments', 'not_sent']),   // `!`: отказ ядра — `error` есть
          (result) => {
            assert.deepEqual([result!.isError, result!.structuredContent],
              [undefined, { operation: name, data: { Result: 0, Value: VALUE }, mcp: { close: 'unconfirmed' } }]);
            assert.deepEqual(JSON.parse(result!.content[0].text), result!.structuredContent);
          },
          expectRefusal(false),
          expectRefusal(true),
        ],
        expectedPosts: (posts) => {
          const [open, , close] = s1Posts(version, name, [], sessionID);
          const cycle = [open, bodies[version], close];
          const methods = ['OpenSession', name, 'CloseSession'];
          assert.deepEqual(posts.map(({ text }) => text), [...cycle, ...cycle, ...cycle]);
          assert.equal(Buffer.concat(posts[4]!.written).toString('utf8'), sensitiveReply.body);   // `!`: девять POST по трём циклам (индексы 4 и 7 заданы сценарием)
          assert.equal(Buffer.concat(posts[7]!.written).toString('utf8'), safeReply.body);   // `!`: см. выше
          for (const [i, method] of [...methods, ...methods, ...methods].entries()) {
            const { mediaType, actionParameter, soapAction } = expectedHeaders({ version, method });
            const contentType = `${mediaType}; charset=utf-8${actionParameter === null ? '' : `; action="${actionParameter}"`}`;
            assert.deepEqual([posts[i]!.headers['content-type'], posts[i]!.headers.soapaction ?? null], [contentType, soapAction]);   // `!`: длина posts сверена с циклами выше
          }
        },
      });
    } catch (error) {
      if (!(error instanceof FixtureUnavailableError)) throw error;
      t.skip(error.message);
      return;
    }
    assert.deepEqual(run.list.map((tool) => tool.name), [name]);
    assert.equal(typeof run.exit.stderr, 'string', 'stderr захвачен оснасткой');
    assert.ok(!run.exit.stderr.includes(marker), 'маркер не должен быть в stderr');
    assert.deepEqual([run.counters.posts, run.counters.unexpected], [9, 0]);
  });
}
