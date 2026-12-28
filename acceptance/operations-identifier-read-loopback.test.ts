// Чтения идентификаторов: поимённые сквозные ворота шести чтений идентификаторов на НАСТОЯЩЕМ stdio под --permission и наблюдателем Socket.connect, HTTPS-макет на loopback с одноразовым
// сертификатом (NODE_EXTRA_CA_CERTS), штатный src/server.ts и штатный реестр (операции опубликованы, тестового входа нет).
//  • для КАЖДОГО имени и обеих версий SOAP: ноль попыток соединения до вызова (отдельный процесс с теми же аргументами), список содержит только выбранное имя, три POST с точными телами
//    (вход, метод, закрытие), ответ без isError со всеми полями, ключ сеанса и пароль не попадают в stdout/stderr, код выхода 0, ноль непредвиденных запросов;
//  • прикладной отказ службы (StringResult: Result=-1) — isError и исход rejected, три POST;
//  • страницы по курсору поверх реального stdio (крупный ответ): продолжение без POST;
//  • отрицательный TLS: без доверия к сертификату запрос не доставляется — отказ входа, ни одного POST.
// Синтетические значения; службы нет. При REQUIRE_LOOPBACK_TLS=1 пропуск TLS — провал.
import assert from 'node:assert/strict';
import test from 'node:test';
import type { TestContext } from 'node:test';
import { call, listAllTools, runKernelStdio } from './helpers/kernel-stdio.ts';
import type { ToolCallFrame } from './helpers/kernel-stdio.ts';
import { exerciseOperation } from './helpers/exercise-operation.ts';
import { CREDENTIALS, KEYS, identifierFields, plainIdentifierFields, recordXml, s1Posts, s1Replies, stringResult, tag, wrap, nilElement } from '../test/helpers/op-kit.ts';
import type { CycleFrame } from '../test/helpers/op-cycles.ts';
import type { FieldEntry } from '../test/helpers/expected-xml.ts';
import type { SoapVersion } from '../contracts/kernel.d.mts';
import { FixtureUnavailableError, withSoapFixture } from '../test/helpers/soap-fixture.ts';

const CATALOG_FLAG = '--catalog=2026.09';
const CRED = [`--username=${CREDENTIALS.username}`, `--password=${CREDENTIALS.password}`];
const FORBIDDEN = [KEYS.internal, CREDENTIALS.password];
const G = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const argvFor = (name: string, version: SoapVersion) => [CATALOG_FLAG, '--internal-session=allow', ...CRED, `--allow-rule=name:${name}`, `--soap=${version}`];

async function tlsOrSkip(t: TestContext, body: () => Promise<unknown>) {
  try { return await body(); } catch (error) { if (error instanceof FixtureUnavailableError) { t.skip(error.message); return undefined; } throw error; }
}

/** Сценарий чтения: имя, аргументы, поля запроса, ответ успеха и проверка данных (метод `check` — параметр уточняется формой данных конкретной операции). */
type OpCase = { name: string; args: object; fields: FieldEntry[]; contents: string; check(data: unknown): void };
const identifiers = identifierFields({ PRIVILEGE_MASK: '9007199254740993' });
const OPS: OpCase[] = [
  { name: 'GetPersonIdentifiers', args: { personID: G(0xa1) }, fields: [['personID', G(0xa1)]],
    contents: wrap('GetPersonIdentifiersResult', recordXml('Identifier', identifierFields(), 'IdentifierTemp') + nilElement('Identifier')),
    check: (data: ({ $type: string; VALID_TO: string } | null)[]) => { assert.equal(data.length, 2); assert.equal(data[0]!.$type, 'IdentifierTemp'); assert.equal(data[0]!.VALID_TO, '2027-01-01T00:00:00'); assert.equal(data[1], null); } },   // `!`: в данных две записи (длина проверена выше), первая — идентификатор
  { name: 'GetAllStockIdentifiers', args: {}, fields: [],
    contents: wrap('GetAllStockIdentifiersResult', recordXml('StockIdentifier', identifiers)),
    check: (data: { PRIVILEGE_MASK: string; IS_PRIMARY: boolean; CODE: string }[]) => { assert.equal(data.length, 1); assert.equal(data[0]!.PRIVILEGE_MASK, '9007199254740993'); assert.equal(data[0]!.IS_PRIMARY, true); assert.equal(data[0]!.CODE, 'A1B2C3D4'); } },   // `!`: в данных одна запись (длина проверена выше)
  { name: 'GetFreeStockIdentifier', args: { expectedAccessGroupID: G(0) }, fields: [['expectedAccessGroupID', G(0)]],
    contents: stringResult('GetFreeStockIdentifier', { result: 0, value: '0A0B0C0D' }), check: (data: unknown) => assert.deepEqual(data, { Result: 0, Value: '0A0B0C0D' }) },
  { name: 'GetUnique4bCardCode', args: {}, fields: [],
    contents: stringResult('GetUnique4bCardCode', { result: 0, message: 'ок', value: '11223344' }), check: (data: unknown) => assert.deepEqual(data, { Result: 0, ErrorMessage: 'ок', Value: '11223344' }) },
  { name: 'GetCardCodeFromUID', args: { UID: '04a1b2c3', reverseByteOrder: false }, fields: [['UID', '04a1b2c3'], ['reverseByteOrder', 'false']],
    contents: stringResult('GetCardCodeFromUID', { result: 0 }), check: (data: unknown) => assert.deepEqual(data, { Result: 0 }) },
  { name: 'GetIdentifierExtraData', args: { cardCode: '0A0B0C0D' }, fields: [['cardCode', '0A0B0C0D']],
    contents: wrap('GetIdentifierExtraDataResult', tag('PASSAGE_ROLE_ID', G(0xc1)) + tag('ENTRY_LIMIT', '-1') + tag('OWNED_COMPONENT_ID', G(0)) + wrap('OWNED_COMPONENT_IDS', tag('guid', G(1)) + tag('guid', G(2)))),
    check: (data: unknown) => assert.deepEqual(data, { PASSAGE_ROLE_ID: G(0xc1), ENTRY_LIMIT: -1, OWNED_COMPONENT_ID: G(0), OWNED_COMPONENT_IDS: [G(1), G(2)] }) },
];

for (const op of OPS) {
  test(`${op.name}: stdio/TLS на обеих версиях SOAP — ноль попыток до вызова, в списке только это имя, три POST с точными телами, ответ без isError, ключ сеанса и пароль не выдаются, код выхода 0`, async (t) => {
    for (const version of ['1.1', '1.2'] as const) {
      await tlsOrSkip(t, async () => {
        const run = await exerciseOperation<CycleFrame>({
          op: { name: op.name }, argv: argvFor(op.name, version), forbidden: FORBIDDEN, calls: [{ arguments: op.args }],
          fixture: { version, protocol: 'https', replies: s1Replies(version, op.name, op.contents) },
          expectedPosts: s1Posts(version, op.name, op.fields),
          expectedFrames: [(frame) => {
            assert.equal(frame!.isError, undefined, `SOAP ${version}`);
            assert.equal(frame!.structuredContent.operation, op.name);
            assert.equal(frame!.content[0].text, JSON.stringify(frame!.structuredContent));
            op.check(frame!.structuredContent.data);
          }],
        });
        assert.deepEqual(run.list.map((tool) => tool.name), [op.name], `SOAP ${version}: в списке только выбранное имя`);
        assert.deepEqual([run.counters.posts, run.counters.unexpected, run.counters.oversize], [3, 0, 0]);
        assert.equal(run.exit.code, 0);
      });
    }
  });
}

for (const name of ['GetFreeStockIdentifier', 'GetUnique4bCardCode', 'GetCardCodeFromUID']) {
  test(`${name}: прикладной отказ службы (Result=-1) по stdio/TLS — isError и исход rejected с точным Result и текстом; вход, метод и закрытие выполнены`, async (t) => {
    await tlsOrSkip(t, async () => {
      const op = OPS.find((item) => item.name === name)!;   // `!`: имя взято из набора OPS
      await exerciseOperation<CycleFrame>({
        op: { name }, argv: argvFor(name, '1.1'), forbidden: FORBIDDEN, calls: [{ arguments: op.args }],
        fixture: { protocol: 'https', replies: s1Replies('1.1', name, stringResult(name, { result: -1, message: 'нет доступа' })) },
        expectedPosts: s1Posts('1.1', name, op.fields),
        expectedFrames: [(frame) => { assert.equal(frame!.isError, true); assert.equal(frame!.structuredContent.mcp!.outcome, 'rejected'); assert.deepEqual(frame!.structuredContent.data, { Result: -1, ErrorMessage: 'нет доступа' }); }],   // `!`: у прикладного отказа есть `mcp`
      });
    });
  });
}

test('GetPersonIdentifiers: крупный ответ по stdio/TLS отдаётся страницами по курсору (--max-frame-bytes=12288: определение инструмента 8,7 КБ не помещается в кадр 4096), продолжение без POST, склейка равна исходному data', async (t) => {
  await tlsOrSkip(t, async () => {
    const specs = Array.from({ length: 120 }, (_, i) => plainIdentifierFields({ CODE: String(i).padStart(8, '0'), NAME: `Имя ${i}` }));
    const contents = wrap('GetPersonIdentifiersResult', specs.map((fields) => recordXml('Identifier', fields)).join(''));
    const { result, posts } = await withSoapFixture({ protocol: 'https', replies: s1Replies('1.1', 'GetPersonIdentifiers', contents) }, async (fx) => {
      const collected: { CODE: string }[] & { pages?: number } = [];
      const exit = await runKernelStdio({
        args: [...argvFor('GetPersonIdentifiers', '1.1'), '--max-frame-bytes=12288', `--endpoint=${fx.endpoint}`], cert: fx.caFile, forbidden: FORBIDDEN,
        exchange: async (io) => {
          await listAllTools(io);
          let id = 10;
          io.send(call(id, 'GetPersonIdentifiers', { personID: G(0xa1) }));
          for (;;) {
            const { result: frame } = await io.read(id) as ToolCallFrame;   // `as`: ответ `tools/call` — кадр результата; без `result` чтение падало бы TypeError, как и раньше
            assert.equal(frame.isError, undefined);
            collected.push(...frame.structuredContent.data as { CODE: string }[]);   // `as`: data страницы — массив записей идентификаторов
            const page = frame.structuredContent.mcp!.page;   // `!`: у успешного ответа с данными есть `mcp`
            if (page === undefined || page.complete) break;
            id += 1;
            io.send(call(id, 'GetPersonIdentifiers', { mcpCursor: page.cursor }));
          }
          collected.pages = id - 9;
        },
      });
      return { exit, collected };
    });
    assert.equal(result.exit.code, 0);
    assert.ok(result.collected.pages! > 2, 'ответ не помещается в один кадр');   // `!`: число страниц записано сценарием перед выходом из обмена
    assert.deepEqual(result.collected.map((item) => item.CODE), specs.map((fields) => fields.find(([key]) => key === 'CODE')![1]));   // `!`: поле CODE есть в каждой записи
    assert.equal(posts.length, 3, 'страницы — из снимка, служба не вызывается повторно');
  });
});

test('GetUnique4bCardCode: отрицательный TLS — без доверия к сертификату вход не доставляется (transport_failed, ни одного POST, метод не отправляется)', async (t) => {
  await tlsOrSkip(t, async () => {
    const { result, posts } = await withSoapFixture({ protocol: 'https', replies: s1Replies('1.1', 'GetUnique4bCardCode', stringResult('GetUnique4bCardCode', { result: 0, value: '01020304' })) }, async (fx) => {
      let answer: CycleFrame | undefined;
      const exit = await runKernelStdio({ args: [...argvFor('GetUnique4bCardCode', '1.1'), `--endpoint=${fx.endpoint}`], cert: null, forbidden: ['127.0.0.1', ...FORBIDDEN],
        exchange: async (io) => { await listAllTools(io); io.send(call(5, 'GetUnique4bCardCode')); answer = (await io.read(5) as ToolCallFrame).result; } });   // `as`: ответ `tools/call` — кадр результата
      return { exit, answer };
    });
    assert.equal(result.answer!.isError, true);   // `!`: сценарий всегда читает ответ
    assert.deepEqual([result.answer!.structuredContent.error!.code, result.answer!.structuredContent.error!.phase, result.answer!.structuredContent.error!.outcome], ['transport_failed', 'open', null]);   // `!`: ответ прочитан; у отказа есть `error`
    assert.equal(posts.length, 0, 'без доверия POST не дошёл');
  });
});
