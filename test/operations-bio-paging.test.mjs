// Биометрия (S1): крупные данные и технические пределы трёх чтений.
//  • (paging local): массивы BioIdentifier — помещающиеся записи страницами items, непомещающаяся (крупный BIO_DESCRIPTOR) — json-bytes от ПОЛНОГО data; сборка страниц равна исходному data (все поля,
//    nil-позиции, каноническая форма base64 БАЙТ В БАЙТ); каждая страница влезает в кадр; граница `frame.fits` (ровно / на 1 байт больше); продолжение без POST; чужой, подделанный и просроченный курсор;
//    курсор другой операции; 5001 запись как у GetAllStockIdentifiers; шаблон 100 КиБ и 1 МиБ;
//  • --max-soap-response (граница по байту; ответ ≈ 7 МиБ в пределе и ≈ 9 МиБ — отказ без частичной выдачи; закрытие выполняется), снимочный бюджет (второй большой ответ — snapshot_limit).
// Ожидаемые данные строятся из исходных лексических значений независимо от кода; службы нет, макет на loopback.
import assert from 'node:assert/strict';
import test from 'node:test';
import { S1_ARGV, callOnce, frameBytesOf, s1Replies, withServer, xmlReply } from './helpers/op-kit.mjs';
import { G, bioArray, bioArrayData, bioFields } from './helpers/bio-kit.mjs';

const PERSON = G(0xa1);
/** Измерено на этих данных и ядре: страниц для 5001 записи на кадре 200 000 Б; наименьший --snapshot-bytes, при котором один ответ из 150 записей (кадр 4096 Б) помещается в снимок, равен 38 611 — берём 40 000 («один ответ помещается, второй — нет»). */
const PAGES_5001 = 14;
const SNAPSHOT_FITS_ONE = 40_000;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const pageOf = (result) => result.structuredContent.mcp.page;
const argvFor = (names, ...extra) => [...S1_ARGV, `--allow-rule=name:${names.join(',')}`, ...extra];
const READS = [
  { name: 'GetPersonBioIdentifiers', args: { personID: PERSON } },
  { name: 'GetAllBioIdentifiers', args: {} },
  { name: 'GetMultipleBioIdentifiers', args: { personIDs: [PERSON, G(0xa2)] } },
];
const raw = (size, byte = 0x5a) => Buffer.alloc(size, byte).toString('base64');
const small = (i, extra = {}) => bioFields({ IDENTIFIER_ID: G(0x1000 + i), PERSON_ID: G(i % 11), BIO_ID: `BIO-${i}`, BIO_DESCRIPTOR: raw(60 + (i % 7)), ...extra });

/** Обход страниц одним процессом: первый вызов, затем вызовы с `mcpCursor` до `complete`. Возвращает страницы и размеры кадров. */
async function walk(call, name, args) {
  const results = [], sizes = [];
  let step = await call(name, args);
  for (;;) {
    assert.equal(step.result.isError, undefined, JSON.stringify(step.result.structuredContent).slice(0, 300));
    results.push(step.result); sizes.push(step.bytes);
    const page = pageOf(step.result);
    if (page === undefined || page.complete) return { results, sizes };
    step = await call(name, { mcpCursor: page.cursor });
  }
}
const assertContiguous = (results) => {
  let end = 0;
  for (const result of results) { const page = pageOf(result); assert.equal(page.start, end, 'страницы идут встык'); assert.ok(page.end > page.start); end = page.end; }
  assert.equal(end, pageOf(results.at(-1)).total, 'последняя страница заканчивается на total');
  assert.equal(pageOf(results.at(-1)).complete, true);
  assert.equal('cursor' in pageOf(results.at(-1)), false, 'у последней страницы курсора нет');
};
const reassembleBytes = (results) => Buffer.concat(results.map((result) => Buffer.from(result.structuredContent.data, 'base64')));

// ───────────── массивы ─────────────

for (const op of READS) {
  test(`${op.name} (а): много небольших записей и nil — страницы items встык, каждая влезает в кадр 4096 Б, сборка равна исходному data; три POST всего`, async () => {
    const specs = [...Array.from({ length: 120 }, (_, i) => small(i)), null, small(999, { BIO_DESCRIPTOR: undefined })];
    const out = await withServer({ responseBudgetTest: true, argv: argvFor([op.name], '--max-frame-bytes=4096'), replies: s1Replies('1.1', op.name, bioArray(op.name, specs)) }, ({ call }) => walk(call, op.name, op.args));
    const { results, sizes } = out.value;
    assert.ok(results.length > 5, 'ответ не помещается в один кадр');
    assert.ok(results.every((result) => pageOf(result).mode === 'items'));
    assertContiguous(results);
    assert.equal(pageOf(results[0]).total, specs.length, 'total — число позиций массива');
    assert.ok(sizes.every((size) => size <= 4096), `кадры в пределе: ${Math.max(...sizes)}`);
    assert.deepEqual(results.flatMap((result) => result.structuredContent.data), bioArrayData(specs), 'склейка items = исходный data, nil на своём месте');
    assert.equal(out.posts.length, 3, 'страницы выдаются из снимка, службу повторно не вызывают');
    assert.equal(out.counters.unexpected, 0);
  });

  test(`${op.name} (а): одна крупная запись (BIO_DESCRIPTOR длиннее кадра) среди обычных и nil — json-bytes от ПОЛНОГО data; сборка байтов равна исходному data, шаблон канонический БАЙТ В БАЙТ`, async () => {
    const bigBytes = Buffer.alloc(9000, 0xa5);
    const specs = [small(1), null, small(2, { BIO_DESCRIPTOR: bigBytes.toString('base64') }), small(3, { BIO_DESCRIPTOR: undefined })];
    const out = await withServer({ responseBudgetTest: true, argv: argvFor([op.name], '--max-frame-bytes=4096'), replies: s1Replies('1.1', op.name, bioArray(op.name, specs)) }, ({ call }) => walk(call, op.name, op.args));
    const { results, sizes } = out.value;
    assert.ok(results.length > 3);
    assert.ok(results.every((result) => pageOf(result).mode === 'json-bytes'), 'запись не помещается — представление json-bytes от всего data');
    assertContiguous(results);
    assert.ok(sizes.every((size) => size <= 4096));
    const expected = bioArrayData(specs);
    const whole = reassembleBytes(results);
    assert.deepEqual(JSON.parse(whole.toString('utf8')), expected, 'сборка байтов = исходный data (все поля, позиция nil)');
    assert.equal(whole.toString('utf8'), JSON.stringify(expected), 'форма WSDL байт в байт');
    assert.equal(pageOf(results[0]).total, whole.length, 'total — байты UTF-8 полного data');
    assert.equal(JSON.parse(whole.toString('utf8'))[2].BIO_DESCRIPTOR, bigBytes.toString('base64'), 'шаблон сохранён целиком в канонической форме');
    assert.equal(out.posts.length, 3);
  });

  test(`${op.name} граница frame.fits — ответ ровно в --max-frame-bytes идёт одним кадром без страниц, на 1 байт меньше — страницы (на реальном кадре, обе копии данных, id и LF)`, async () => {
    const specs = Array.from({ length: 24 }, (_, i) => small(i));
    const contents = bioArray(op.name, specs);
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
    const specs = Array.from({ length: 120 }, (_, i) => small(i));
    const out = await withServer({ responseBudgetTest: true, argv: argvFor([op.name], '--max-frame-bytes=4096'), replies: s1Replies('1.1', op.name, bioArray(op.name, specs)) }, async ({ call }) => {
      const first = await call(op.name, op.args);
      const cursor = pageOf(first.result).cursor;
      const second = await call(op.name, { mcpCursor: cursor });
      const again = await call(op.name, { mcpCursor: cursor });
      const forged = await call(op.name, { mcpCursor: cursor.replace(/.$/, (c) => (c === 'A' ? 'B' : 'A')) });
      const alien = await call(op.name, { mcpCursor: `cur_${'A'.repeat(22)}_1_0_${'A'.repeat(22)}` });
      const nonsense = await call(op.name, { mcpCursor: 'не курсор' });
      const mixed = await call(op.name, { mcpCursor: cursor, ...op.args, лишний: 1 });
      return { second, again, forged, alien, nonsense, mixed };
    });
    const { second, again, forged, alien, nonsense, mixed } = out.value;
    assert.deepEqual(again.result, second.result, 'повтор курсора не сдвигает позицию');
    for (const refused of [forged, alien, nonsense]) assert.deepEqual([refused.result.isError, refused.result.structuredContent.error.code], [true, 'cursor_invalid']);
    assert.equal(mixed.result.structuredContent.error.code, 'invalid_arguments');
    assert.equal(out.posts.length, 3, 'продолжения не обращаются к службе');
  });

  test(`${op.name} просроченный курсор — cursor_expired (--snapshot-ttl=1), без POST`, async () => {
    const specs = Array.from({ length: 120 }, (_, i) => small(i));
    const out = await withServer({ responseBudgetTest: true, argv: argvFor([op.name], '--max-frame-bytes=4096', '--snapshot-ttl=1'), replies: s1Replies('1.1', op.name, bioArray(op.name, specs)) }, async ({ call }) => {
      const first = await call(op.name, op.args);
      await sleep(1300);
      return call(op.name, { mcpCursor: pageOf(first.result).cursor });
    });
    assert.deepEqual([out.value.result.isError, out.value.result.structuredContent.error.code], [true, 'cursor_expired']);
    assert.equal(out.posts.length, 3);
  });

  test(`${op.name} шаблон 100 КиБ при кадре 100 000 Б, шаблон 160 000 Б и 1 МиБ при кадре по умолчанию 200 000 Б — json-bytes, сборка равна записи, шаблон побайтно равен исходному, каждая страница в кадре`, async () => {
    for (const [size, frameBytes, minPages] of [[100 * 1024, 100_000, 4], [160_000, 200_000, 3], [1024 * 1024, 200_000, 19]]) {
      const bytes = Buffer.alloc(size).map((_, i) => (i * 31 + 7) % 256);
      const specs = [small(1), small(2, { BIO_DESCRIPTOR: bytes.toString('base64') })];
      const out = await withServer({ responseBudgetTest: true, argv: argvFor([op.name], `--max-frame-bytes=${frameBytes}`), replies: s1Replies('1.1', op.name, bioArray(op.name, specs)) }, ({ call }) => walk(call, op.name, op.args));
      const { results, sizes } = out.value;
      assert.ok(results.every((result) => pageOf(result).mode === 'json-bytes'), `${size} байт`);
      assert.equal(results.length, minPages, `${size} байт, кадр ${frameBytes}: число страниц — измеренное значение (изменение — повод разобраться)`);
      assertContiguous(results);
      assert.ok(sizes.every((frameSize) => frameSize <= frameBytes), `кадры в пределе ${frameBytes} Б: ${Math.max(...sizes)}`);
      const assembled = JSON.parse(reassembleBytes(results).toString('utf8'));
      assert.deepEqual(assembled, bioArrayData(specs));
      assert.deepEqual(Buffer.from(assembled[1].BIO_DESCRIPTOR, 'base64'), bytes, 'шаблон побайтно равен исходному');
      assert.equal(out.posts.length, 3);
    }
  });

  test(`${op.name} (полоса ядра): одна запись с шаблоном 90 000…145 000 Б при кадре по умолчанию 200 000 Б — результат строго один из двух: страницы json-bytes с ТОЧНОЙ сборкой либо frame_limit (atLeast, предел названия max-frame-bytes) без data и без повтора POST; усечённых или повреждённых данных не бывает`, async () => {
    for (const size of [90_000, 100 * 1024, 145_000]) {
      const bytes = Buffer.alloc(size).map((_, i) => (i * 17 + 3) % 256);
      const specs = [small(1), small(2, { BIO_DESCRIPTOR: bytes.toString('base64') })];
      const out = await withServer({ argv: argvFor([op.name]), replies: s1Replies('1.1', op.name, bioArray(op.name, specs)) }, async ({ call }) => {
        const results = [];
        let step = await call(op.name, op.args);
        while (!step.result.isError) {
          results.push(step.result);
          if (pageOf(step.result) === undefined || pageOf(step.result).complete) return { results };
          step = await call(op.name, { mcpCursor: pageOf(step.result).cursor });
        }
        return { refused: step.result.structuredContent, pagesBefore: results.length };
      });
      if (out.value.refused !== undefined) {
        const refused = out.value.refused;
        assert.deepEqual([refused.error.code, refused.error.limit.name, refused.error.limit.atLeast, 'data' in refused, out.value.pagesBefore], ['frame_limit', 'max-frame-bytes', true, false, 0], `${size} байт`);
      } else assert.deepEqual(JSON.parse(reassembleBytes(out.value.results).toString('utf8')), bioArrayData(specs), `${size} байт`);
      assert.equal(out.posts.length, 3, `${size} байт: служба вызвана один раз (вход, метод, закрытие)`);
    }
  });
}

test('GetAllBioIdentifiers (карточка: 5000+ записей): 5001 синтетическая запись на кадре по умолчанию — полнота и порядок, total = 5001, страницы встык и в кадре 200 000 Б, три POST всего (повторных нет)', async () => {
  const op = READS[1];
  const specs = Array.from({ length: 5001 }, (_, i) => small(i, { SYSTEM_ID: `SYS-${i % 3}` }));
  const out = await withServer({ argv: argvFor([op.name]), replies: s1Replies('1.1', op.name, bioArray(op.name, specs)) }, ({ call }) => walk(call, op.name, op.args));
  const { results, sizes } = out.value;
  assert.ok(results.every((result) => pageOf(result).mode === 'items'), 'записи небольшие — режим items');
  assertContiguous(results);
  assert.equal(pageOf(results[0]).total, 5001);
  assert.ok(sizes.every((size) => size <= 200_000), `кадры в пределе: ${Math.max(...sizes)}`);
  const collected = results.flatMap((result) => result.structuredContent.data);
  assert.equal(collected.length, 5001, 'полнота');
  assert.deepEqual(collected, bioArrayData(specs), 'порядок и все поля записей');
  assert.deepEqual([out.posts.length, out.counters.unexpected], [3, 0], 'три вызова транспорта на всё: вход, метод, закрытие');
  assert.equal(results.length, PAGES_5001, 'число страниц — измеренное значение для этих данных и кадра 200 000 Б; изменение — повод разобраться, а не подогнать число');
});

test('курсор одной операции в другой операции того же процесса — cursor_invalid (курсор привязан к операции и снимку)', async () => {
  const [first, second] = READS;
  const specs = Array.from({ length: 120 }, (_, i) => small(i));
  const out = await withServer({ responseBudgetTest: true, argv: argvFor([first.name, second.name], '--max-frame-bytes=4096'), replies: s1Replies('1.1', first.name, bioArray(first.name, specs)) }, async ({ call }) => {
    const page = await call(first.name, first.args);
    return call(second.name, { mcpCursor: pageOf(page.result).cursor });
  });
  assert.equal(out.value.result.structuredContent.error.code, 'cursor_invalid');
});

// ───────────── ─────────────

/** Ответ метода заданного объёма: подбирает размер заполнителя под каждую операцию. */
for (const op of READS) {
  test(`${op.name} --max-soap-response — ответ ровно в пределе выдаётся, на 1 байт больше — soap_response_limit без частичной выдачи; три POST (закрытие не пропускается)`, async () => {
    const contents = bioArray(op.name, [small(1, { BIO_DESCRIPTOR: raw(1200) })]);
    const size = Buffer.byteLength(xmlReply(op.name, contents).body, 'utf8');
    assert.ok(size > 1024, 'опорный ответ больше минимального предела');
    const tiny = await callOnce({ name: op.name, args: op.args, contents, argv: ['--max-soap-response=1024'] });
    const refused = tiny.frame.structuredContent.error;
    assert.deepEqual([tiny.frame.isError, refused.code, refused.limit.name, refused.limit.max], [true, 'soap_response_limit', 'max-soap-response', 1024]);
    assert.equal('data' in tiny.frame.structuredContent, false, 'частичной выдачи нет');
    assert.equal(tiny.run.posts.length, 3, 'закрытие внутреннего сеанса выполняется и после отказа по размеру');
    const exact = await callOnce({ name: op.name, args: op.args, contents, argv: [`--max-soap-response=${size}`] });
    assert.equal(exact.frame.isError, undefined, 'ровно в пределе');
    const less = await callOnce({ name: op.name, args: op.args, contents, argv: [`--max-soap-response=${size - 1}`] });
    assert.equal(less.frame.structuredContent.error.code, 'soap_response_limit', 'на 1 байт больше');
  });
}

test('GetAllBioIdentifiers: ответ ≈ 7 МиБ (шаблоны по 5 КБ, ≈ 1000 записей) в пределе 8 МиБ выдаётся страницами из снимка, полнота и точность данных сохранены; ответ ≈ 9 МиБ — soap_response_limit без частичной выдачи, закрытие выполняется', async () => {
  const op = READS[1];
  const record = (i) => small(i, { BIO_DESCRIPTOR: raw(5120, i % 251) });
  const count = (mib) => Math.round((mib * 1024 * 1024) / (4 * Math.ceil(5120 / 3) + 330));
  const inside = Array.from({ length: count(7) }, (_, i) => record(i));
  const ok = bioArray(op.name, inside);
  const okBytes = Buffer.byteLength(xmlReply(op.name, ok).body, 'utf8');
  assert.ok(okBytes > 6.8 * 1024 * 1024 && okBytes < 8 * 1024 * 1024, `ответ в пределах: ${okBytes}`);
  const passed = await withServer({ argv: argvFor([op.name]), timeoutMs: 120_000, replies: s1Replies('1.1', op.name, ok) }, async ({ call }) => {
    const walked = await walk(call, op.name, op.args);
    return { count: walked.results.reduce((sum, result) => sum + result.structuredContent.data.length, 0), first: walked.results[0].structuredContent.data[0], last: walked.results.at(-1).structuredContent.data.at(-1), mode: pageOf(walked.results[0]).mode };
  });
  assert.deepEqual([passed.value.count, passed.value.mode], [inside.length, 'items']);
  assert.deepEqual([passed.value.first, passed.value.last], [bioArrayData([inside[0]])[0], bioArrayData([inside.at(-1)])[0]], 'первая и последняя запись равны исходным');
  const over = Array.from({ length: count(9) }, (_, i) => record(i));
  const refused = await callOnce({ name: op.name, args: op.args, contents: bioArray(op.name, over) });
  const error = refused.frame.structuredContent.error;
  assert.deepEqual([refused.frame.isError, error.code, error.limit.name, error.limit.max], [true, 'soap_response_limit', 'max-soap-response', 8 * 1024 * 1024]);
  assert.equal('data' in refused.frame.structuredContent, false, 'частичной выдачи нет');
  assert.equal(refused.run.posts.length, 3, 'закрытие выполняется и после отказа');
});

test('снимочный бюджет: второй большой ответ при заполненном --snapshot-bytes — snapshot_limit с названием предела (без частичной выдачи и без нового снимка), первый курсор остаётся рабочим; при --snapshot-bytes=0 снимок невозможен', async () => {
  const op = READS[1];
  const specs = Array.from({ length: 150 }, (_, i) => small(i));
  const replies = [...s1Replies('1.1', op.name, bioArray(op.name, specs)), ...s1Replies('1.1', op.name, bioArray(op.name, specs))];
  const out = await withServer({ responseBudgetTest: true, argv: argvFor([op.name], '--max-frame-bytes=4096', `--snapshot-bytes=${SNAPSHOT_FITS_ONE}`), replies }, async ({ call }) => {
    const first = await call(op.name, op.args);
    const second = await call(op.name, op.args);
    const resumed = await call(op.name, { mcpCursor: pageOf(first.result).cursor });
    return { first, second, resumed };
  });
  assert.equal(out.value.first.result.isError, undefined, 'первый ответ поместился в бюджет');
  const refused = out.value.second.result.structuredContent.error;
  assert.deepEqual([out.value.second.result.isError, refused.code, refused.limit.name, refused.limit.max], [true, 'snapshot_limit', 'snapshot-bytes', SNAPSHOT_FITS_ONE]);
  assert.equal('data' in out.value.second.result.structuredContent, false);
  assert.equal(out.value.resumed.result.isError, undefined, 'первый курсор жив');
  const zero = await callOnce({ responseBudgetTest: true, name: op.name, args: op.args, contents: bioArray(op.name, specs), argv: ['--max-frame-bytes=4096', '--snapshot-bytes=0'] });
  assert.equal(zero.frame.structuredContent.error.code, 'snapshot_limit');
});
