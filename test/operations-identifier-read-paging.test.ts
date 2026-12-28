// Чтения идентификаторов: крупные данные и технические пределы шести чтений идентификаторов.
//  • (paging local): GetPersonIdentifiers и GetAllStockIdentifiers — массивы (items; непомещающийся элемент → json-bytes от ПОЛНОГО data), GetIdentifierExtraData — одна запись (json-bytes);
//    сборка страниц равна исходному data (все поля, nil-позиции), каждая страница влезает в кадр, граница `frame.fits` (ровно / на 1 байт больше), продолжение без POST,
//    чужой / подменённый / просроченный курсор, курсор другой операции;
//  • (paging none: StringResult): результат больше кадра — отказ frame_limit с названием предела и ИЗМЕРЕННЫМ размером, без усечения и страниц; граница по байту;
//  • --max-soap-request (до сети; граница по байту), --max-soap-response (без частичной выдачи; граница), --max-input-bytes (граница; ноль POST).
// Ожидаемые данные строятся из исходных лексических значений независимо от кода; службы нет, макет на loopback.
import assert from 'node:assert/strict';
import test from 'node:test';
import { S1_ARGV, callOnce, frameBytesOf, identifierFields, nilElement, plainIdentifierFields, recordXml, s1Replies, stringResult, tag, withServer, wrap, xmlReply } from './helpers/op-kit.ts';
import type { RpcMessage } from './helpers/integ-run.ts';
import type { ServerApi, XmlField } from './helpers/op-kit.ts';
import type { Failure } from '../contracts/kernel.d.mts';

/** Страница выдачи (`mcp.page`) и кадр результата так, как их читает тест: `mcp` и `error` в типе обязательны — тест читает их без проверки ветви выдачи, при отсутствии — TypeError, как и раньше; `data` — по аргументу-типу. */
type Page = { readonly mode: string; readonly start: number; readonly end: number; readonly total: number; readonly complete: boolean; readonly cursor: string };
type Frame<D = unknown> = {
  readonly isError?: boolean | undefined;
  readonly content: readonly [{ readonly type: string; readonly text: string }];
  readonly structuredContent: { readonly data: D; readonly mcp: { readonly outcome?: string; readonly page?: Page }; readonly error: Failure['error'] };
};
type Step<D = unknown> = { readonly result: Frame<D>; readonly error: RpcMessage['error']; readonly bytes: number };
/** То, из чего читается страница: результат вызова либо кадр callOnce. */
type Paged = { readonly structuredContent: { readonly mcp?: { readonly outcome?: string | undefined; readonly page?: Page } | undefined } };
type ArrayOp = { readonly name: string; readonly args: object; readonly element: string; readonly fields: (extra: Readonly<Record<string, string | undefined>>) => XmlField[] };

const G = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const PERSON = G(0xa1);
const expectedOf = (fields: readonly XmlField[]) => Object.fromEntries(fields.filter(([, value]) => value !== undefined).map(([key, value]) => [key, key === 'IS_PRIMARY' ? value === 'true' : key === 'IDENTIFTYPE' ? Number(value) : value]));
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
// `!`: тест читает страницу у выдачи со страницами (у выдачи без страниц проверяет `=== undefined` явно); иначе TypeError, как и раньше
const pageOf = (result: Paged): Page => result.structuredContent.mcp!.page!;

/** Две операции-массива: имя, аргументы, элемент XML, построитель полей записи. */
// `as`: значение undefined в extra по замыслу тестов пропускает поле (так читает его recordXml); тип extra у helper'а этого не допускает
const ARRAYS: readonly [ArrayOp, ArrayOp] = [
  { name: 'GetPersonIdentifiers', args: { personID: PERSON }, element: 'Identifier', fields: (extra) => plainIdentifierFields(extra as Record<string, string>) },
  { name: 'GetAllStockIdentifiers', args: {}, element: 'StockIdentifier', fields: (extra) => identifierFields(extra as Record<string, string>) },
];
const arrayContents = (op: ArrayOp, specs: readonly (readonly XmlField[] | null)[], tail = '') => wrap(`${op.name}Result`, specs.map((fields) => (fields === null ? nilElement(op.element) : recordXml(op.element, fields))).join('') + tail);
const expectedArray = (specs: readonly (readonly XmlField[] | null)[]) => specs.map((fields) => (fields === null ? null : expectedOf(fields)));
const argvFor = (names: readonly string[], ...extra: string[]) => [...S1_ARGV, `--allow-rule=name:${names.join(',')}`, ...extra];

/** Обход страниц одним процессом: первый вызов, затем вызовы с `mcpCursor` до `complete`. Возвращает страницы и размеры кадров. */
async function walk<D>(call: ServerApi['call'], name: string, args: object) {
  const results: Frame<D>[] = [], sizes: number[] = [];
  // `as` (здесь и у шага ниже): `result` ответа tools/call — неразобранная запись; тест читает её по форме Frame
  let step = await call(name, args) as Step<D>;
  for (;;) {
    assert.equal(step.result.isError, undefined, JSON.stringify(step.result.structuredContent).slice(0, 300));
    results.push(step.result); sizes.push(step.bytes);
    const page = pageOf(step.result);
    if (page === undefined || page.complete) return { results, sizes };
    step = await call(name, { mcpCursor: page.cursor }) as Step<D>;
  }
}
const assertContiguous = (results: readonly Frame[]) => {
  let end = 0;
  for (const result of results) { const page = pageOf(result); assert.equal(page.start, end, 'страницы идут встык'); assert.ok(page.end > page.start); end = page.end; }
  assert.equal(end, pageOf(results.at(-1)!).total, 'последняя страница заканчивается на total');   // `!`: страницы есть (проверено выше), иначе TypeError, как и раньше
  assert.equal(pageOf(results.at(-1)!).complete, true);
  assert.equal('cursor' in pageOf(results.at(-1)!), false, 'у последней страницы курсора нет');
};
const reassembleBytes = (results: readonly Frame<string>[]) => JSON.parse(Buffer.concat(results.map((result) => Buffer.from(result.structuredContent.data, 'base64'))).toString('utf8'));

// ───────────── массивы ─────────────

for (const op of ARRAYS) {
  test(`${op.name} (а): много небольших записей и nil — страницы items встык, каждая влезает в кадр 4096 Б, сборка равна исходному data; три POST всего`, async () => {
    const specs = [...Array.from({ length: 150 }, (_, i) => op.fields({ CODE: String(i).padStart(8, '0'), NAME: `Имя ${i}` })), null, op.fields({ CODE: 'FFFFFFFF' })];
    const out = await withServer({ responseBudgetTest: true, argv: argvFor([op.name], '--max-frame-bytes=4096'), replies: s1Replies('1.1', op.name, arrayContents(op, specs)) }, ({ call }) => walk<readonly unknown[]>(call, op.name, op.args));
    const { results, sizes } = out.value;
    assert.ok(results.length > 5, 'ответ не помещается в один кадр');
    assert.ok(results.every((result) => pageOf(result).mode === 'items'));
    assertContiguous(results);
    assert.equal(pageOf(results[0]!).total, specs.length, 'total — число позиций массива');
    assert.ok(sizes.every((size) => size <= 4096), `кадры в пределе: ${Math.max(...sizes)}`);
    assert.deepEqual(results.flatMap((result) => result.structuredContent.data), expectedArray(specs), 'склейка items = исходный data, nil на своём месте');
    assert.equal(out.posts.length, 3, 'страницы выдаются из снимка, службу повторно не вызывают');
    assert.equal(out.counters.unexpected, 0);
  });

  test(`${op.name} (а): один крупный элемент (NAME длиннее кадра) среди обычных и nil — json-bytes от ПОЛНОГО data; сборка равна исходному data, UTF-8 без потерь`, async () => {
    const big = 'Ж'.repeat(9000);
    const specs = [op.fields({ CODE: '00000001' }), null, op.fields({ CODE: '00000002', NAME: big }), op.fields({ CODE: '00000003', NAME: undefined })];
    const out = await withServer({ responseBudgetTest: true, argv: argvFor([op.name], '--max-frame-bytes=4096'), replies: s1Replies('1.1', op.name, arrayContents(op, specs)) }, ({ call }) => walk<string>(call, op.name, op.args));
    const { results, sizes } = out.value;
    assert.ok(results.length > 3);
    assert.ok(results.every((result) => pageOf(result).mode === 'json-bytes'), 'элемент не помещается — представление json-bytes от всего data');
    assertContiguous(results);
    assert.ok(sizes.every((size) => size <= 4096));
    const expected = expectedArray(specs);
    assert.deepEqual(reassembleBytes(results), expected, 'сборка байтов = исходный data (все поля, позиция nil)');
    assert.equal(pageOf(results[0]!).total, Buffer.byteLength(JSON.stringify(expected), 'utf8'), 'total — байты UTF-8 полного data');
    assert.equal(out.posts.length, 3);
  });

  test(`${op.name} граница frame.fits — ответ ровно в --max-frame-bytes идёт одним кадром без страниц, на 1 байт меньше — страницы (на реальном кадре, обе копии данных, id и LF)`, async () => {
    const specs = Array.from({ length: 24 }, (_, i) => op.fields({ CODE: String(i).padStart(8, '0') }));
    const contents = arrayContents(op, specs);
    const whole = await callOnce({ name: op.name, args: op.args, contents });
    const size = frameBytesOf(whole.run);
    assert.ok(size > 4096 && pageOf(whole.frame) === undefined, 'опорный кадр — одним сообщением и больше минимального предела');
    const exact = await callOnce({ responseBudgetTest: true, name: op.name, args: op.args, contents, argv: [`--max-frame-bytes=${size}`] });
    assert.equal(pageOf(exact.frame), undefined, 'кадр ровно помещается');
    assert.equal(frameBytesOf(exact.run), size);
    const less = await callOnce({ responseBudgetTest: true, name: op.name, args: op.args, contents, argv: [`--max-frame-bytes=${size - 1}`] });
    assert.equal(pageOf(less.frame).complete, false, 'на 1 байт больше — страницы');
    assert.ok(frameBytesOf(less.run) <= size - 1);
  });

  test(`${op.name} повтор страницы по тому же курсору — та же страница без POST; чужой, подделанный и бессмысленный курсор — cursor_invalid; курсор с другими аргументами отвергается`, async () => {
    const specs = Array.from({ length: 150 }, (_, i) => op.fields({ CODE: String(i).padStart(8, '0') }));
    const out = await withServer({ responseBudgetTest: true, argv: argvFor([op.name], '--max-frame-bytes=4096'), replies: s1Replies('1.1', op.name, arrayContents(op, specs)) }, async ({ call }) => {
      const first = await call(op.name, op.args);
      const cursor = pageOf(first.result as Frame).cursor;
      const second = await call(op.name, { mcpCursor: cursor });
      const again = await call(op.name, { mcpCursor: cursor });
      const forged = await call(op.name, { mcpCursor: cursor.replace(/.$/, (c) => (c === 'A' ? 'B' : 'A')) });
      const alien = await call(op.name, { mcpCursor: `cur_${'A'.repeat(22)}_1_0_${'A'.repeat(22)}` });
      const nonsense = await call(op.name, { mcpCursor: 'не курсор' });
      const mixed = await call(op.name, { mcpCursor: cursor, ...op.args, лишний: 1 });
      return { second, again, forged, alien, nonsense, mixed };
    });
    const { second, again, forged, alien, nonsense, mixed } = out.value as Record<'second' | 'again' | 'forged' | 'alien' | 'nonsense' | 'mixed', Step>;
    assert.deepEqual(again.result, second.result, 'повтор курсора не сдвигает позицию');
    for (const refused of [forged, alien, nonsense]) assert.deepEqual([refused.result.isError, refused.result.structuredContent.error.code], [true, 'cursor_invalid']);
    assert.equal(mixed.result.structuredContent.error.code, 'invalid_arguments');
    assert.equal(out.posts.length, 3, 'продолжения не обращаются к службе');
  });

  test(`${op.name} просроченный курсор — cursor_expired (--snapshot-ttl=1), без POST`, async () => {
    const specs = Array.from({ length: 150 }, (_, i) => op.fields({ CODE: String(i).padStart(8, '0') }));
    const out = await withServer({ responseBudgetTest: true, argv: argvFor([op.name], '--max-frame-bytes=4096', '--snapshot-ttl=1'), replies: s1Replies('1.1', op.name, arrayContents(op, specs)) }, async ({ call }) => {
      const first = await call(op.name, op.args);
      await sleep(1300);
      return call(op.name, { mcpCursor: pageOf(first.result as Frame).cursor });
    });
    assert.deepEqual([(out.value.result as Frame).isError, (out.value.result as Frame).structuredContent.error.code], [true, 'cursor_expired']);
    assert.equal(out.posts.length, 3);
  });
}

test('GetAllStockIdentifiers (карточка: 5000+ записей): 5001 синтетическая запись на кадре по умолчанию — полнота и порядок, total = 5001, страницы встык и в кадре 200 000 Б, три POST всего (повторных нет)', async () => {
  const op = ARRAYS[1];
  const specs = Array.from({ length: 5001 }, (_, i) => op.fields({ CODE: String(i).padStart(8, '0'), PERSON_ID: G(i % 7), NAME: `Карта ${i}` }));
  const out = await withServer({ argv: argvFor([op.name]), replies: s1Replies('1.1', op.name, arrayContents(op, specs)) }, ({ call }) => walk<readonly unknown[]>(call, op.name, op.args));
  const { results, sizes } = out.value;
  assert.equal(results.length, 15, 'число страниц — измеренное значение для этих данных и кадра 200 000 Б (ответ службы 1 904 332 Б XML); изменение — повод разобраться, а не подогнать число');
  assert.ok(results.every((result) => pageOf(result).mode === 'items'), 'записи небольшие — режим items');
  assertContiguous(results);
  assert.equal(pageOf(results[0]!).total, 5001);
  assert.ok(sizes.every((size) => size <= 200_000), `кадры в пределе: ${Math.max(...sizes)}`);
  const collected = results.flatMap((result) => result.structuredContent.data);
  assert.equal(collected.length, 5001, 'полнота');
  assert.deepEqual(collected, expectedArray(specs), 'порядок и все поля записей');
  assert.deepEqual([out.posts.length, out.counters.unexpected], [3, 0], 'три вызова транспорта на всё: вход, метод, закрытие');
});

test('курсор одной операции в другой операции того же процесса — cursor_invalid (курсор привязан к операции и снимку)', async () => {
  const [first, second] = ARRAYS;
  const specs = Array.from({ length: 150 }, (_, i) => first.fields({ CODE: String(i).padStart(8, '0') }));
  const out = await withServer({ responseBudgetTest: true, argv: argvFor([first.name, second.name], '--max-frame-bytes=4096'), replies: s1Replies('1.1', first.name, arrayContents(first, specs)) }, async ({ call }) => {
    const page = await call(first.name, first.args);
    return call(second.name, { mcpCursor: pageOf(page.result as Frame).cursor });
  });
  assert.equal((out.value.result as Frame).structuredContent.error.code, 'cursor_invalid');
});

// ───────────── GetIdentifierExtraData (одна запись) ─────────────

const extraXml = (ids: readonly string[]) => wrap('GetIdentifierExtraDataResult', tag('PASSAGE_ROLE_ID', G(0xc1)) + tag('ENTRY_LIMIT', '7') + tag('OWNED_COMPONENT_ID', G(0xd1)) + wrap('OWNED_COMPONENT_IDS', ids.map((id) => tag('guid', id)).join('')));
const extraData = (ids: readonly string[]) => ({ PASSAGE_ROLE_ID: G(0xc1), ENTRY_LIMIT: 7, OWNED_COMPONENT_ID: G(0xd1), OWNED_COMPONENT_IDS: ids });
const GUIDS = (count: number) => Array.from({ length: count }, (_, i) => G(0x1000 + i));

test('GetIdentifierExtraData, страницы: запись с 20 000 GUID длиннее кадра по умолчанию — json-bytes от полного data, сборка равна исходной записи, продолжение без POST', async () => {
  const ids = GUIDS(20_000);
  const out = await withServer({ argv: argvFor(['GetIdentifierExtraData']), replies: s1Replies('1.1', 'GetIdentifierExtraData', extraXml(ids)) }, ({ call }) => walk<string>(call, 'GetIdentifierExtraData', { cardCode: '0A0B0C0D' }));
  const { results, sizes } = out.value;
  assert.ok(results.length > 3 && results.every((result) => pageOf(result).mode === 'json-bytes'));
  assertContiguous(results);
  assert.ok(sizes.every((size) => size <= 200_000), `кадр по умолчанию 200 000 Б: ${Math.max(...sizes)}`);
  assert.deepEqual(reassembleBytes(results), extraData(ids));
  assert.equal(out.posts.length, 3);
});

test('GetIdentifierExtraData, страницы: малый кадр 4096 Б — несколько страниц json-bytes встык, сборка равна записи; «элемент среди соседей» к записи не применяется (режима items нет); чужой курсор — cursor_invalid', async () => {
  const ids = GUIDS(300);
  const out = await withServer({ responseBudgetTest: true, argv: argvFor(['GetIdentifierExtraData'], '--max-frame-bytes=4096'), replies: s1Replies('1.1', 'GetIdentifierExtraData', extraXml(ids)) }, async ({ call }) => {
    const walked = await walk<string>(call, 'GetIdentifierExtraData', { cardCode: '0A0B0C0D' });
    const foreign = await call('GetIdentifierExtraData', { mcpCursor: `cur_${'A'.repeat(22)}_1_0_${'A'.repeat(22)}` });
    return { walked, foreign };
  });
  const { results, sizes } = out.value.walked;
  assert.ok(results.length > 3 && results.every((result) => pageOf(result).mode === 'json-bytes'));
  assertContiguous(results);
  assert.ok(sizes.every((size) => size <= 4096));
  assert.deepEqual(reassembleBytes(results), extraData(ids));
  assert.equal((out.value.foreign.result as Frame).structuredContent.error.code, 'cursor_invalid');
  assert.equal(out.posts.length, 3);
});

test('GetIdentifierExtraData: граница frame.fits — запись ровно в --max-frame-bytes без страниц, на 1 байт меньше — страницы json-bytes', async () => {
  const contents = extraXml(GUIDS(150));
  const whole = await callOnce({ name: 'GetIdentifierExtraData', args: { cardCode: 'x' }, contents });
  const size = frameBytesOf(whole.run);
  assert.ok(size > 4096 && pageOf(whole.frame) === undefined);
  const exact = await callOnce({ responseBudgetTest: true, name: 'GetIdentifierExtraData', args: { cardCode: 'x' }, contents, argv: [`--max-frame-bytes=${size}`] });
  assert.equal(pageOf(exact.frame), undefined);
  const less = await callOnce({ responseBudgetTest: true, name: 'GetIdentifierExtraData', args: { cardCode: 'x' }, contents, argv: [`--max-frame-bytes=${size - 1}`] });
  assert.deepEqual([pageOf(less.frame).mode, pageOf(less.frame).complete], ['json-bytes', false]);
});

test('GetIdentifierExtraData: просроченный курсор — cursor_expired, без POST', async () => {
  const out = await withServer({ responseBudgetTest: true, argv: argvFor(['GetIdentifierExtraData'], '--max-frame-bytes=4096', '--snapshot-ttl=1'), replies: s1Replies('1.1', 'GetIdentifierExtraData', extraXml(GUIDS(300))) }, async ({ call }) => {
    const first = await call('GetIdentifierExtraData', { cardCode: 'x' });
    await sleep(1300);
    return call('GetIdentifierExtraData', { mcpCursor: pageOf(first.result as Frame).cursor });
  });
  assert.equal((out.value.result as Frame).structuredContent.error.code, 'cursor_expired');
  assert.equal(out.posts.length, 3);
});

// ───────────── StringResult (paging none) ─────────────

const STRING_OPS = [
  { name: 'GetFreeStockIdentifier', args: { expectedAccessGroupID: G(0xb1) } },
  { name: 'GetUnique4bCardCode', args: {} },
  { name: 'GetCardCodeFromUID', args: { UID: '04A1B2C3', reverseByteOrder: true } },
];

for (const op of STRING_OPS) {
  test(`${op.name} результат больше кадра — отказ frame_limit с названием предела и измеренным размером полного кадра (без усечения и страниц); граница: ровно помещается / на 1 байт больше`, async () => {
    const contents = stringResult(op.name, { result: 0, value: 'F'.repeat(6000) });
    const whole = await callOnce({ name: op.name, args: op.args, contents });
    const size = frameBytesOf(whole.run);
    assert.equal(whole.frame.isError, undefined);
    const exact = await callOnce({ responseBudgetTest: true, name: op.name, args: op.args, contents, argv: [`--max-frame-bytes=${size}`] });
    assert.equal(exact.frame.isError, undefined, 'ровно помещается');
    const over = await callOnce({ responseBudgetTest: true, name: op.name, args: op.args, contents, argv: [`--max-frame-bytes=${size - 1}`] });
    const error = over.frame.structuredContent.error!;   // `!`: здесь и ниже у кадров callOnce — тест читает error без проверки ветви выдачи; иначе TypeError, как и раньше
    assert.equal(over.frame.isError, true);
    assert.deepEqual([error.code, error.phase, error.outcome, error.limit], ['frame_limit', 'deliver', null, { name: 'max-frame-bytes', max: size - 1, actual: size }], 'измерено по фактическому кадру');
    assert.equal('data' in over.frame.structuredContent || 'mcp' in over.frame.structuredContent, false, 'ни усечения, ни страниц');
    assert.equal(over.run.posts.length, 3, 'отказ выдачи не повторяет вызов');
  });
}

// ───────────── ─────────────

test('--max-soap-request — запрос метода с подстановкой ключа ровно в пределе проходит, на 1 байт больше отвергается до сети (soap_request_limit, ноль POST и TCP)', async () => {
  for (const [name, arg] of [['GetCardCodeFromUID', 'UID'], ['GetIdentifierExtraData', 'cardCode']] as const) {
    const args = { [arg]: 'U'.repeat(1000), ...(name === 'GetCardCodeFromUID' ? { reverseByteOrder: true } : {}) };
    const contents = name === 'GetCardCodeFromUID' ? stringResult(name, { result: 0, value: 'x' }) : '';
    const base = await callOnce({ name, args, contents });
    const size = base.run.posts[1]!.body.length;   // `!`: у вызова три POST
    assert.ok(size >= 1024, 'опорный запрос не меньше минимального предела');
    const exact = await callOnce({ name, args, contents, argv: [`--max-soap-request=${size}`] });
    assert.equal(exact.run.posts.length, 3, `${name}: ровно в пределе`);
    const over = await callOnce({ name, args, contents, argv: [`--max-soap-request=${size - 1}`] });
    assert.deepEqual([over.frame.isError, over.frame.structuredContent.error!.code, over.frame.structuredContent.error!.limit!.name, over.frame.structuredContent.error!.limit!.max], [true, 'soap_request_limit', 'max-soap-request', size - 1]);
    assert.deepEqual([over.run.counters.tcp, over.run.counters.posts], [0, 0], `${name}: отказ до обращения к службе`);
  }
});

/** Ответ метода заданного объёма: подбирает размер заполнителя под каждую операцию. */
const PADDED = {
  GetPersonIdentifiers: { args: { personID: PERSON }, contents: (n: number) => wrap('GetPersonIdentifiersResult', recordXml('Identifier', plainIdentifierFields({ NAME: 'Z'.repeat(n) }))) },
  GetAllStockIdentifiers: { args: {}, contents: (n: number) => wrap('GetAllStockIdentifiersResult', recordXml('StockIdentifier', identifierFields({ NAME: 'Z'.repeat(n) }))) },
  GetFreeStockIdentifier: { args: { expectedAccessGroupID: G(0) }, contents: (n: number) => stringResult('GetFreeStockIdentifier', { result: 0, value: 'Z'.repeat(n) }) },
  GetUnique4bCardCode: { args: {}, contents: (n: number) => stringResult('GetUnique4bCardCode', { result: 0, value: 'Z'.repeat(n) }) },
  GetCardCodeFromUID: { args: { reverseByteOrder: false }, contents: (n: number) => stringResult('GetCardCodeFromUID', { result: 0, value: 'Z'.repeat(n) }) },
  GetIdentifierExtraData: { args: { cardCode: 'x' }, contents: (n: number) => extraXml(GUIDS(Math.ceil(n / 49))) },
};

for (const [name, { args, contents }] of Object.entries(PADDED)) {
  test(`${name} --max-soap-response — ответ ровно в пределе выдаётся, на 1 байт больше — soap_response_limit без частичной выдачи; три POST (закрытие не пропускается)`, async () => {
    const size = Buffer.byteLength(xmlReply(name, contents(1500)).body, 'utf8');   // длина тела ответа метода, которое отдаст макет
    assert.ok(size > 1024, 'опорный ответ больше минимального предела');
    const tiny = await callOnce({ name, args, contents: contents(1500), argv: ['--max-soap-response=1024'] });
    const refused = tiny.frame.structuredContent.error!;
    assert.deepEqual([tiny.frame.isError, refused.code, refused.limit!.name, refused.limit!.max], [true, 'soap_response_limit', 'max-soap-response', 1024]);
    assert.equal('data' in tiny.frame.structuredContent, false, 'частичной выдачи нет');
    assert.equal(tiny.run.posts.length, 3, 'закрытие внутреннего сеанса выполняется и после отказа по размеру');
    const exact = await callOnce({ name, args, contents: contents(1500), argv: [`--max-soap-response=${size}`] });
    assert.equal(exact.frame.isError, undefined, 'ровно в пределе');
    const less = await callOnce({ name, args, contents: contents(1500), argv: [`--max-soap-response=${size - 1}`] });
    assert.equal(less.frame.structuredContent.error!.code, 'soap_response_limit', 'на 1 байт больше');
  });
}

test('--max-input-bytes — строка запроса ровно в пределе обрабатывается, на 1 байт больше отвергается как «Message too large» (код -32600) до сети (ноль POST)', async () => {
  const args = { UID: 'U'.repeat(1100), reverseByteOrder: true };
  const line = Buffer.byteLength(JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'GetCardCodeFromUID', arguments: args } }), 'utf8');
  const contents = stringResult('GetCardCodeFromUID', { result: 0, value: 'x' });
  const exact = await callOnce({ name: 'GetCardCodeFromUID', args, contents, argv: [`--max-input-bytes=${line}`] });
  assert.deepEqual([exact.frame.isError, exact.run.posts.length], [undefined, 3]);
  const over = await callOnce({ name: 'GetCardCodeFromUID', args, contents, argv: [`--max-input-bytes=${line - 1}`] });
  assert.equal(over.run.frames.some((frame) => frame.error?.code === -32600 && frame.error.message === 'Message too large'), true);
  assert.deepEqual([over.run.counters.tcp, over.run.counters.posts], [0, 0]);
});
