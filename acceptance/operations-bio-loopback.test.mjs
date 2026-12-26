// Биометрия (S1): поимённые сквозные ворота семи операций (AddBioIdentifier, SaveBioIdentifier, DeleteBioIdentifier, DeletePersonBioIdentifier, GetPersonBioIdentifiers, GetAllBioIdentifiers,
// GetMultipleBioIdentifiers) на НАСТОЯЩЕМ stdio под --permission и наблюдателем Socket.connect, HTTPS-макет на loopback с одноразовым сертификатом (NODE_EXTRA_CA_CERTS), штатный src/server.mjs и штатный реестр.
//  • для КАЖДОГО имени и обеих версий SOAP: ноль попыток соединения до вызова, в списке только выбранное имя с честными аннотациями (чтения readOnly, Delete* — destructiveHint), три POST с точными телами,
//    успех со всеми полями (BIO_DESCRIPTOR в каноническом виде), ключ сеанса и пароль не выдаются; у записей значение шаблона не попадает ни в stdout, ни в stderr, код выхода 0;
//  • отказ службы (Result=-1) — rejected; ответ без результата — unknown и receipt_absent; Fault на методе — unknown (метод один раз, закрытие выполнено, текст Fault не выдаётся);
//  • страницы по курсору поверх реального stdio (запись с шаблоном длиннее кадра — json-bytes), продолжение без POST; отрицательный TLS: без доверия запрос не доставляется.
// Синтетические значения; службы нет. При REQUIRE_LOOPBACK_TLS=1 пропуск TLS — провал.
import assert from 'node:assert/strict';
import test from 'node:test';
import { call, listAllTools, runKernelStdio } from './helpers/kernel-stdio.mjs';
import { exerciseOperation } from './helpers/exercise-operation.mjs';
import { CREDENTIALS, KEYS, closeReply, openReply, s1Posts, s1Replies, tag, wrap } from '../test/helpers/op-kit.mjs';
import { fault } from '../test/helpers/expected-xml.mjs';
import { FixtureUnavailableError, withSoapFixture } from '../test/helpers/soap-fixture.mjs';
import { G, bioArray, bioArrayData, bioData, bioFields, bioRequestField } from '../test/helpers/bio-kit.mjs';

const CATALOG_FLAG = '--catalog=2026.09';
const CRED = [`--username=${CREDENTIALS.username}`, `--password=${CREDENTIALS.password}`];
const TEMPLATE_B64 = Buffer.from('SYNTH-BIO-TEMPLATE-ACCEPTANCE-MARKER').toString('base64');
const FORBIDDEN = [KEYS.internal, CREDENTIALS.password];
const PERSON = G(0xa1);
const argvFor = (name, version) => [CATALOG_FLAG, '--internal-session=allow', ...CRED, `--allow-rule=name:${name}`, `--soap=${version}`];
const receipt = (name, { result, message, value }) => wrap(`${name}Result`, tag('Result', result) + (message === undefined ? '' : tag('ErrorMessage', message)) + (value === undefined ? '' : tag('Value', value)));

async function tlsOrSkip(t, body) {
  try { return await body(); } catch (error) { if (error instanceof FixtureUnavailableError) { t.skip(error.message); return undefined; } throw error; }
}

const BIO = { IDENTIFIER_ID: G(0x11), PERSON_ID: PERSON, SYSTEM_ID: 'SYS-1', BIO_ID: 'BIO-1', BIO_DESCRIPTOR: ` ${TEMPLATE_B64.slice(0, 8)}  ${TEMPLATE_B64.slice(8)} ` };
const WIRE_BIO = bioFields({ BIO_DESCRIPTOR: TEMPLATE_B64 });
const hit = bioFields({ BIO_DESCRIPTOR: 'QUJD  RA==', BIO_ID: 'BIO-9' });
const WRITES = [
  { name: 'AddBioIdentifier', args: { bioIdentifier: BIO }, fields: [bioRequestField('bioIdentifier', WIRE_BIO)], contents: receipt('AddBioIdentifier', { result: 0, message: 'ок', value: G(0xe1) }), destructive: false,
    check: (data) => assert.deepEqual(data, { Result: 0, ErrorMessage: 'ок', Value: G(0xe1) }) },
  { name: 'SaveBioIdentifier', args: { bioIdentifier: BIO }, fields: [bioRequestField('bioIdentifier', WIRE_BIO)], contents: receipt('SaveBioIdentifier', { result: 0 }), destructive: false, check: (data) => assert.deepEqual(data, { Result: 0 }) },
  { name: 'DeleteBioIdentifier', args: { identifierID: G(0x11) }, fields: [['identifierID', G(0x11)]], contents: receipt('DeleteBioIdentifier', { result: 0 }), destructive: true, check: (data) => assert.deepEqual(data, { Result: 0 }) },
  { name: 'DeletePersonBioIdentifier', args: { personID: PERSON, systemID: '', bioID: 'BIO-1' }, fields: [['personID', PERSON], ['systemID', ''], ['bioID', 'BIO-1']], contents: receipt('DeletePersonBioIdentifier', { result: 0 }), destructive: true,
    check: (data) => assert.deepEqual(data, { Result: 0 }) },
];
const READS = [
  { name: 'GetPersonBioIdentifiers', args: { personID: PERSON }, fields: [['personID', PERSON]] },
  { name: 'GetAllBioIdentifiers', args: { systemID: 'SYS-1' }, fields: [['systemID', 'SYS-1']] },
  { name: 'GetMultipleBioIdentifiers', args: { personIDs: [PERSON, G(0xa2)], systemID: 'SYS-1' }, fields: [['personIDs', [['guid', PERSON], ['guid', G(0xa2)]]], ['systemID', 'SYS-1']] },
].map((op) => ({ ...op, contents: bioArray(op.name, [hit, null]), destructive: false,
  check: (data) => { assert.deepEqual(data, bioArrayData([hit, null])); assert.equal(data[0].BIO_DESCRIPTOR, 'QUJDRA==', 'каноническая форма'); } }));
const OPS = [...WRITES, ...READS];

for (const op of OPS) {
  test(`${op.name}: stdio/TLS на обеих версиях SOAP — ноль попыток до вызова, в списке только это имя с честными аннотациями, три POST с точными телами, успех со всеми полями, ключ сеанса и пароль (у записей и значение шаблона) не выдаются, код выхода 0`, async (t) => {
    const isWrite = WRITES.includes(op);
    for (const version of ['1.1', '1.2']) {
      await tlsOrSkip(t, async () => {
        const run = await exerciseOperation({
          op: { name: op.name }, argv: argvFor(op.name, version), forbidden: isWrite ? [...FORBIDDEN, TEMPLATE_B64] : FORBIDDEN, calls: [{ arguments: op.args }],
          fixture: { version, protocol: 'https', replies: s1Replies(version, op.name, op.contents) },
          expectedPosts: s1Posts(version, op.name, op.fields),
          expectedFrames: [(frame) => {
            assert.equal(frame.isError, undefined, `SOAP ${version}`);
            assert.equal(frame.structuredContent.operation, op.name);
            assert.equal(frame.content[0].text, JSON.stringify(frame.structuredContent));
            op.check(frame.structuredContent.data);
          }],
        });
        assert.deepEqual(run.list.map((tool) => tool.name), [op.name], `SOAP ${version}: в списке только выбранное имя`);
        const { annotations } = run.list[0];
        assert.deepEqual([annotations.readOnlyHint, annotations.destructiveHint, annotations.openWorldHint], [!isWrite, op.destructive, true], `${op.name}: аннотации`);
        assert.deepEqual([run.counters.posts, run.counters.unexpected, run.counters.oversize], [3, 0, 0]);
        assert.equal(run.exit.code, 0);
      });
    }
  });
}

for (const op of WRITES) {
  test(`${op.name}: по stdio/TLS отказ службы (Result=-1) — isError и исход rejected с точными Result и текстом; ответ без результата — unknown и receipt_absent; Fault на методе — unknown, метод один раз, закрытие выполнено, текст Fault и значение шаблона не выдаются`, async (t) => {
    await tlsOrSkip(t, async () => {
      const guid = op.name === 'AddBioIdentifier' ? { value: G(0) } : {};
      const forbidden = [...FORBIDDEN, TEMPLATE_B64];
      await exerciseOperation({
        op: { name: op.name }, argv: argvFor(op.name, '1.1'), forbidden, calls: [{ arguments: op.args }],
        fixture: { protocol: 'https', replies: s1Replies('1.1', op.name, receipt(op.name, { result: -1, message: 'нет доступа', ...guid })) },
        expectedPosts: s1Posts('1.1', op.name, op.fields),
        expectedFrames: [(frame) => { assert.equal(frame.isError, true); assert.equal(frame.structuredContent.mcp.outcome, 'rejected'); assert.equal(frame.structuredContent.data.Result, -1); assert.equal(frame.structuredContent.data.ErrorMessage, 'нет доступа'); }],
      });
      await exerciseOperation({
        op: { name: op.name }, argv: argvFor(op.name, '1.1'), forbidden, calls: [{ arguments: op.args }],
        fixture: { protocol: 'https', replies: s1Replies('1.1', op.name, '') },
        expectedPosts: s1Posts('1.1', op.name, op.fields),
        expectedFrames: [(frame) => { assert.equal(frame.isError, true); assert.equal(frame.structuredContent.mcp.outcome, 'unknown'); assert.equal(frame.structuredContent.mcp.dataState, 'absent'); assert.equal(frame.structuredContent.mcp.warnings[0].code, 'receipt_absent'); assert.equal('data' in frame.structuredContent, false); }],
      });
      await exerciseOperation({
        op: { name: op.name }, argv: argvFor(op.name, '1.1'), forbidden: [...forbidden, 'SYNTH-FAULT-TEXT'], calls: [{ arguments: op.args }],
        fixture: { protocol: 'https', replies: [openReply('1.1'), { status: 500, body: fault({ text: 'SYNTH-FAULT-TEXT' }), contentType: 'text/xml; charset=utf-8' }, closeReply('1.1')] },
        expectedPosts: s1Posts('1.1', op.name, op.fields),
        expectedFrames: [(frame) => { assert.equal(frame.isError, true); assert.deepEqual([frame.structuredContent.error.code, frame.structuredContent.error.outcome, frame.structuredContent.error.closeState], ['soap_fault', 'unknown', 'closed']); }],
      });
    });
  });
}

test('GetAllBioIdentifiers: крупный ответ по stdio/TLS (запись с шаблоном 9000 Б длиннее кадра --max-frame-bytes=12288) отдаётся фрагментами json-bytes по курсору, продолжение без POST, сборка равна исходному data байт в байт', async (t) => {
  await tlsOrSkip(t, async () => {
    const big = Buffer.alloc(9000).map((_, i) => (i * 13 + 5) % 256).toString('base64');
    const specs = [bioFields(), null, bioFields({ BIO_DESCRIPTOR: big }), bioFields({ BIO_DESCRIPTOR: undefined })];
    const name = 'GetAllBioIdentifiers';
    const { result, posts } = await withSoapFixture({ protocol: 'https', replies: s1Replies('1.1', name, bioArray(name, specs)) }, async (fx) => {
      const chunks = [];
      let pages = 0;
      const exit = await runKernelStdio({
        args: [...argvFor(name, '1.1'), '--max-frame-bytes=12288', `--endpoint=${fx.endpoint}`], cert: fx.caFile, forbidden: FORBIDDEN,
        exchange: async (io) => {
          await listAllTools(io);
          let id = 10;
          io.send(call(id, name, {}));
          for (;;) {
            const { result: frame } = await io.read(id);
            assert.equal(frame.isError, undefined, JSON.stringify(frame.structuredContent).slice(0, 200));
            const page = frame.structuredContent.mcp.page;
            assert.equal(page.mode, 'json-bytes');
            chunks.push(Buffer.from(frame.structuredContent.data, 'base64'));
            pages += 1;
            if (page.complete) break;
            id += 1;
            io.send(call(id, name, { mcpCursor: page.cursor }));
          }
        },
      });
      return { exit, chunks, pages };
    });
    assert.equal(result.exit.code, 0);
    assert.ok(result.pages > 2, 'запись не помещается в один кадр');
    assert.equal(Buffer.concat(result.chunks).toString('utf8'), JSON.stringify(specs.map((fields) => (fields === null ? null : bioData(fields)))));
    assert.equal(posts.length, 3, 'страницы — из снимка, служба не вызывается повторно');
  });
});

test('DeletePersonBioIdentifier: отрицательный TLS — без доверия к сертификату вход не доставляется (transport_failed в фазе open, исход not_sent, ни одного POST, метод не отправляется)', async (t) => {
  await tlsOrSkip(t, async () => {
    const op = WRITES[3];
    const { result, posts } = await withSoapFixture({ protocol: 'https', replies: s1Replies('1.1', op.name, op.contents) }, async (fx) => {
      let answer;
      const exit = await runKernelStdio({ args: [...argvFor(op.name, '1.1'), `--endpoint=${fx.endpoint}`], cert: null, forbidden: ['127.0.0.1', ...FORBIDDEN],
        exchange: async (io) => { await listAllTools(io); io.send(call(5, op.name, op.args)); answer = (await io.read(5)).result; } });
      return { exit, answer };
    });
    assert.equal(result.answer.isError, true);
    assert.deepEqual([result.answer.structuredContent.error.code, result.answer.structuredContent.error.phase, result.answer.structuredContent.error.outcome], ['transport_failed', 'open', 'not_sent']);
    assert.equal(posts.length, 0, 'без доверия POST не дошёл');
  });
});
