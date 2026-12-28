// Чтения территорий (топология, подгруппы доступа, состояние оборудования; S1): крупные данные и технические пределы четырёх чтений.
//  • (paging local): массивы записей — помещающиеся записи страницами items, непомещающаяся (длинный NAME территории, много GUID в Territories) — json-bytes от ПОЛНОГО data; сборка страниц
//    равна исходному data (все поля, nil-позиции, 64-бит строками) независимо от режима; каждая страница влезает в кадр; граница `frame.fits` (ровно / на 1 байт больше); продолжение без POST; чужой,
//    подделанный и просроченный курсор; курсор другой операции; 5001 запись у каждой операции (допустимо 5000+ записей);
//  • КРУПНЫЕ ЧТЕНИЯ — ТОЛЬКО ИНВАРИАНТЫ (полоса «запись немного больше половины кадра» может дать frame_limit, поэтому точное разбиение пагинатора здесь не закрепляется): результат строго один из двух — страницы с ТОЧНОЙ
//    сборкой либо frame_limit (предел max-frame-bytes, atLeast) без data и без повтора POST; усечённых или повреждённых данных не бывает; число страниц и режим для крупного объёма не закрепляются;
//  • --max-soap-response (граница по байту), ответ ≈ 7 МиБ в пределе и ≈ 9 МиБ — отказ без частичной выдачи, снимочный бюджет (предел подбирается лестницей по самому ответу: «один помещается, второй нет»).
// Ожидаемые данные строятся из исходных лексических значений независимо от кода; службы нет, макет на loopback.
import assert from 'node:assert/strict';
import test from 'node:test';
import type { JsonObject } from '../contracts/kernel.d.mts';
import { S1_ARGV, callOnceFrame as callOnce, frameBytesOf, s1Replies, withServer, xmlReply } from './helpers/op-kit.ts';
import type { RpcMessage } from './helpers/integ-run.ts';
import type { CycleFrame } from './helpers/op-cycles.ts';
import { G, NAMES, OPERATIONS, assemble, assertContiguous, dataFor, pageOf, replyFor, syntheticSpecs, walk } from './helpers/territory-reads-kit.ts';
import type { OperationName, PagedFrame, Spec } from './helpers/territory-reads-kit.ts';

// Кадр результата чтения: полям страницы (`mcp.page`) и ветвям выдачи (`error`, `data`) соответствует пересечение двух описаний.
type ReadFrame = CycleFrame & PagedFrame;
// Шаг обхода: ответ `call` сервера, где `result` — кадр результата инструмента (у ответа без ошибки JSON-RPC он есть; иначе TypeError, как и раньше).
type Step = { result: ReadFrame; error: RpcMessage['error']; bytes: number };
type StepCall = (name: string, args?: unknown) => Promise<Step>;
type Walked = { results: ReadFrame[]; sizes: number[]; refused?: undefined; pagesBefore?: undefined } | { refused: ReadFrame['structuredContent']; pagesBefore: number; results?: undefined; sizes?: undefined };

// `as Step`/`as StepCall`: форма ответа `call` (см. `Step`). `as ReadFrame`: кадр `callOnce` читается и как страница. `!`: кадр ветви страниц (`results`), `error` и `limit` проверяемого отказа есть по замыслу теста; иначе TypeError, как и раньше.
// `as Record`: таблица `syntheticSpecs` описывает дополнения записи только строками, а `Territories` у подгрупп — массив GUID.
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const argvFor = (names: string | readonly string[], ...extra: string[]) => [...S1_ARGV, `--allow-rule=name:${[names].flat().join(',')}`, ...extra];
const WITH_BIG = NAMES.filter((name) => name !== 'GetHardwareState');
/** Крупное поле записи: у территорий — NAME длиной `bytes`, у подгрупп — Territories (≈ 39 Б JSON на GUID); у GetHardwareState крупного поля нет (запись ≈ 100 Б). */
const big = (name: OperationName, bytes: number) => (name === 'GetSubAccessGroups' ? { Territories: Array.from({ length: Math.ceil(bytes / 39) }, (_, i) => G(i % 977)) } : { NAME: 'N'.repeat(bytes) }) as Record<string, string | undefined>;

/** Обход страниц до конца либо до отказа: { results, sizes } или { refused, pagesBefore } (frame_limit — допустимый исход крупного чтения). */
async function walkOrRefuse(call: StepCall, name: OperationName, args: JsonObject): Promise<Walked> {
  const results: ReadFrame[] = [], sizes: number[] = [];
  let step = await call(name, args);
  while (!step.result.isError) {
    results.push(step.result); sizes.push(step.bytes);
    const page = pageOf(step.result);
    if (page === undefined || page.complete) return { results, sizes };
    step = await call(name, { mcpCursor: page.cursor });
  }
  return { refused: step.result.structuredContent, pagesBefore: results.length };
}
/** Инвариант крупного чтения: либо точная сборка (страницы встык, кадры в пределе, data равно ожидаемому), либо frame_limit без data и без страниц до отказа. Возвращает 'pages' | 'frame_limit'. */
function assertInvariant(out: Walked, expected: unknown, frameBytes: number, text: string) {
  if (out.refused !== undefined) {
    const { error } = out.refused;
    assert.deepEqual([error!.code, error!.limit!.name, error!.limit!.atLeast, 'data' in out.refused, out.pagesBefore], ['frame_limit', 'max-frame-bytes', true, false, 0], text);
    return 'frame_limit';
  }
  if (pageOf(out.results[0]!) !== undefined) assertContiguous(out.results);
  assert.ok(out.sizes.every((size) => size <= frameBytes), `${text}: кадры в пределе ${frameBytes} (максимум ${Math.max(...out.sizes)})`);
  assert.deepEqual(assemble(out.results).data, expected, `${text}: сборка равна исходному data`);
  return 'pages';
}
const walkAll = (name: OperationName, specs: readonly (Spec | null)[], argv: string[] = []) => withServer({ responseBudgetTest: true, argv: argvFor(name, ...argv), replies: s1Replies('1.1', name, replyFor(name, specs)) }, ({ call }) => walkOrRefuse(call as StepCall, name, OPERATIONS[name].args));

// ───────────── ─────────────

for (const name of NAMES) {
  const args = OPERATIONS[name].args;
  test(`${name} много небольших записей и nil — страницы встык, каждая влезает в кадр 4096 Б, сборка равна исходному data; три POST всего, служба повторно не вызывается`, async () => {
    const specs = [...syntheticSpecs(name, 200), null, ...syntheticSpecs(name, 3)];
    const out = await withServer({ responseBudgetTest: true, argv: argvFor(name, '--max-frame-bytes=4096'), replies: s1Replies('1.1', name, replyFor(name, specs)) }, ({ call }) => walk(call as StepCall, name, args));
    const { results, sizes } = out.value;
    assert.ok(results.length > 5, 'ответ не помещается в один кадр');
    assertContiguous(results);
    assert.equal(pageOf(results[0]!)!.total >= specs.length, true, 'total не меньше числа позиций (items — число позиций, json-bytes — байты)');
    assert.ok(sizes.every((size) => size <= 4096), `кадры в пределе: ${Math.max(...sizes)}`);
    const { data, modes } = assemble(results);
    assert.deepEqual(data, dataFor(name, specs), `сборка (${modes}) равна исходному data, nil на своём месте`);
    if (modes[0] === 'items') assert.equal(pageOf(results[0]!)!.total, specs.length, 'items: total — число позиций массива');
    assert.equal(out.posts.length, 3, 'страницы выдаются из снимка, службу повторно не вызывают');
    assert.equal(out.counters.unexpected, 0);
  });

  test(`${name} граница frame.fits — ответ ровно в --max-frame-bytes идёт одним кадром без страниц, на 1 байт меньше — страницы (на реальном кадре, обе копии данных, id и LF)`, async () => {
    const specs = syntheticSpecs(name, 60);
    const contents = replyFor(name, specs);
    const whole = await callOnce({ name, args, contents });
    const size = frameBytesOf(whole.run);
    assert.ok(size > 4096 && pageOf(whole.frame as ReadFrame) === undefined, 'опорный кадр — одним сообщением и больше минимального предела');
    const exact = await callOnce({ responseBudgetTest: true, name, args, contents, argv: [`--max-frame-bytes=${size}`] });
    assert.equal(pageOf(exact.frame as ReadFrame), undefined, 'кадр ровно помещается');
    assert.equal(frameBytesOf(exact.run), size);
    const less = await callOnce({ responseBudgetTest: true, name, args, contents, argv: [`--max-frame-bytes=${size - 1}`] });
    assert.equal(pageOf(less.frame as ReadFrame)!.complete, false, 'на 1 байт больше — страницы');
    assert.ok(frameBytesOf(less.run) <= size - 1);
  });

  test(`${name} повтор страницы по тому же курсору — та же страница без POST; чужой, подделанный и бессмысленный курсор — cursor_invalid; курсор вместе с другими аргументами отвергается`, async () => {
    const specs = syntheticSpecs(name, 120);
    const out = await withServer({ responseBudgetTest: true, argv: argvFor(name, '--max-frame-bytes=4096'), replies: s1Replies('1.1', name, replyFor(name, specs)) }, async ({ call }) => {
      const first = await call(name, args) as Step;
      const cursor = pageOf(first.result)!.cursor!;
      const second = await call(name, { mcpCursor: cursor }) as Step;
      const again = await call(name, { mcpCursor: cursor }) as Step;
      const forged = await call(name, { mcpCursor: cursor.replace(/.$/, (c) => (c === 'A' ? 'B' : 'A')) }) as Step;
      const alien = await call(name, { mcpCursor: `cur_${'A'.repeat(22)}_1_0_${'A'.repeat(22)}` }) as Step;
      const nonsense = await call(name, { mcpCursor: 'не курсор' }) as Step;
      const mixed = await call(name, { mcpCursor: cursor, ...args, лишний: 1 }) as Step;
      return { second, again, forged, alien, nonsense, mixed };
    });
    const { second, again, forged, alien, nonsense, mixed } = out.value;
    assert.deepEqual(again.result, second.result, 'повтор курсора не сдвигает позицию');
    for (const refused of [forged, alien, nonsense]) assert.deepEqual([refused.result.isError, refused.result.structuredContent.error!.code], [true, 'cursor_invalid']);
    assert.equal(mixed.result.structuredContent.error!.code, 'invalid_arguments');
    assert.equal(out.posts.length, 3, 'продолжения не обращаются к службе');
  });

  test(`${name} просроченный курсор — cursor_expired (--snapshot-ttl=1), без POST`, async () => {
    const specs = syntheticSpecs(name, 120);
    const out = await withServer({ responseBudgetTest: true, argv: argvFor(name, '--max-frame-bytes=4096', '--snapshot-ttl=1'), replies: s1Replies('1.1', name, replyFor(name, specs)) }, async ({ call }) => {
      const first = await call(name, args) as Step;
      await sleep(1300);
      return call(name, { mcpCursor: pageOf(first.result)!.cursor }) as Promise<Step>;
    });
    assert.deepEqual([out.value.result.isError, out.value.result.structuredContent.error!.code], [true, 'cursor_expired']);
    assert.equal(out.posts.length, 3);
  });

  test(`${name} (карточка: 5000+ записей): 5001 синтетическая запись на кадре по умолчанию 200 000 Б — полнота и порядок, страницы встык и в кадре, три POST всего (повторных нет)`, async () => {
    const specs = syntheticSpecs(name, 5001);
    const out = await walkAll(name, specs);
    assert.equal(out.value.refused, undefined, 'записи небольшие — отказа нет');
    assert.ok(out.value.results!.length > 1, 'ответ не помещается в один кадр');
    assertInvariant(out.value, dataFor(name, specs), 200_000, name);
    assert.deepEqual(assemble(out.value.results!).data.length, 5001, 'полнота');
    assert.deepEqual([out.posts.length, out.counters.unexpected], [3, 0], 'три вызова транспорта на всё: вход, метод, закрытие');
  });
}

for (const name of WITH_BIG) {
  test(`${name} одна крупная запись (длиннее кадра 4096 Б) среди обычных и nil — результат строго «страницы с точной сборкой» либо frame_limit без data; три POST`, async () => {
    const specs = [...syntheticSpecs(name, 3), null, ...syntheticSpecs(name, 1, () => big(name, 9000)), ...syntheticSpecs(name, 2)];
    const out = await walkAll(name, specs, ['--max-frame-bytes=4096']);
    const kind = assertInvariant(out.value, dataFor(name, specs), 4096, name);
    if (kind === 'pages') assert.ok(out.value.results!.length > 3 && pageOf(out.value.results![0]!)!.mode === 'json-bytes', 'запись не помещается — json-bytes от всего data');
    assert.equal(out.posts.length, 3, 'служба вызвана один раз (вход, метод, закрытие)');
    assert.equal(out.counters.unexpected, 0);
  });

  test(`${name} (полоса ядра): одна запись 70 000…145 000 Б при кадре по умолчанию 200 000 Б — результат строго один из двух: страницы с ТОЧНОЙ сборкой либо frame_limit (atLeast, предел max-frame-bytes) без data и без повтора POST`, async (t) => {
    for (const size of [70_000, 90_000, 100 * 1024, 120_000, 145_000]) {
      const specs = [...syntheticSpecs(name, 1), ...syntheticSpecs(name, 1, () => big(name, size))];
      const out = await walkAll(name, specs);
      t.diagnostic(`${name} ${size} Б: ${assertInvariant(out.value, dataFor(name, specs), 200_000, `${name} ${size} Б`)}`);
      assert.equal(out.posts.length, 3, `${size} Б: служба вызвана один раз`);
    }
  });

  test(`${name} запись 100 КиБ при кадре 100 000 Б, 160 000 Б и 1 МиБ при кадре по умолчанию — страницы с ТОЧНОЙ сборкой либо frame_limit без data (число страниц и режим не закрепляются)`, async (t) => {
    for (const [size, frameBytes] of [[100 * 1024, 100_000], [160_000, 200_000], [1024 * 1024, 200_000]] as const) {
      const specs = [...syntheticSpecs(name, 1), ...syntheticSpecs(name, 1, () => big(name, size))];
      const out = await walkAll(name, specs, [`--max-frame-bytes=${frameBytes}`]);
      t.diagnostic(`${name} ${size} Б, кадр ${frameBytes}: ${assertInvariant(out.value, dataFor(name, specs), frameBytes, `${name} ${size} Б`)}`);
      assert.equal(out.posts.length, 3, `${size} Б: служба вызвана один раз`);
    }
  });
}

test('курсор одной операции в другой операции того же процесса — cursor_invalid (курсор привязан к операции и снимку)', async () => {
  const [first, second] = ['GetTerritoriesHierarhy', 'GetHardwareState'] as const;
  const specs = syntheticSpecs(first, 120);
  const out = await withServer({ responseBudgetTest: true, argv: argvFor([first, second], '--max-frame-bytes=4096'), replies: s1Replies('1.1', first, replyFor(first, specs)) }, async ({ call }) => {
    const page = await call(first, OPERATIONS[first].args) as Step;
    return call(second, { mcpCursor: pageOf(page.result)!.cursor }) as Promise<Step>;
  });
  assert.equal(out.value.result.structuredContent.error!.code, 'cursor_invalid');
});

// ───────────── ─────────────

for (const name of NAMES) {
  test(`${name} --max-soap-response — ответ ровно в пределе выдаётся, на 1 байт больше — soap_response_limit без частичной выдачи; три POST (закрытие не пропускается)`, async () => {
    const contents = replyFor(name, syntheticSpecs(name, 30));
    const size = Buffer.byteLength(xmlReply(name, contents).body, 'utf8');
    assert.ok(size > 1024, 'опорный ответ больше минимального предела');
    const tiny = await callOnce({ name, args: OPERATIONS[name].args, contents, argv: ['--max-soap-response=1024'] });
    const refused = tiny.frame.structuredContent.error!;
    assert.deepEqual([tiny.frame.isError, refused.code, refused.outcome, refused.limit!.name, refused.limit!.max], [true, 'soap_response_limit', null, 'max-soap-response', 1024]);
    assert.equal('data' in tiny.frame.structuredContent, false, 'частичной выдачи нет');
    assert.equal(tiny.run.posts.length, 3, 'закрытие внутреннего сеанса выполняется и после отказа по размеру');
    const exact = await callOnce({ name, args: OPERATIONS[name].args, contents, argv: [`--max-soap-response=${size}`] });
    assert.equal(exact.frame.isError, undefined, 'ровно в пределе');
    const less = await callOnce({ name, args: OPERATIONS[name].args, contents, argv: [`--max-soap-response=${size - 1}`] });
    assert.equal(less.frame.structuredContent.error!.code, 'soap_response_limit', 'на 1 байт больше');
  });
}

test('GetTerritoriesHierarhy: ответ ≈ 7 МиБ (NAME по 5000 Б, ≈ 1300 записей) в пределе 8 МиБ — страницы с ТОЧНОЙ сборкой либо frame_limit (инвариант), служба вызвана один раз; ответ ≈ 9 МиБ — soap_response_limit без частичной выдачи, закрытие выполняется', async () => {
  const name = 'GetTerritoriesHierarhy';
  const count = (mib: number) => Math.round((mib * 1024 * 1024) / (5000 + 330));
  const inside = syntheticSpecs(name, count(7), () => ({ NAME: 'N'.repeat(5000) }));
  const okBytes = Buffer.byteLength(xmlReply(name, replyFor(name, inside)).body, 'utf8');
  assert.ok(okBytes > 6.8 * 1024 * 1024 && okBytes < 8 * 1024 * 1024, `ответ в пределах: ${okBytes}`);
  const passed = await withServer({ argv: argvFor(name), timeoutMs: 180_000, replies: s1Replies('1.1', name, replyFor(name, inside)) }, ({ call }) => walkOrRefuse(call as StepCall, name, {}));
  assertInvariant(passed.value, dataFor(name, inside), 200_000, '7 МиБ');
  assert.equal(passed.posts.length, 3);
  const over = syntheticSpecs(name, count(9), () => ({ NAME: 'N'.repeat(5000) }));
  const refused = await callOnce({ name, args: {}, contents: replyFor(name, over) });
  const error = refused.frame.structuredContent.error!;
  assert.deepEqual([refused.frame.isError, error.code, error.limit!.name, error.limit!.max], [true, 'soap_response_limit', 'max-soap-response', 8 * 1024 * 1024]);
  assert.equal('data' in refused.frame.structuredContent, false, 'частичной выдачи нет');
  assert.equal(refused.run.posts.length, 3, 'закрытие выполняется и после отказа');
});

for (const name of NAMES) {
  test(`${name} снимочный бюджет: второй большой ответ при заполненном --snapshot-bytes — snapshot_limit с названием предела (без частичной выдачи и без нового снимка), первый курсор остаётся рабочим; при --snapshot-bytes=0 снимок невозможен`, async () => {
    const specs = syntheticSpecs(name, 150);
    const contents = replyFor(name, specs);
    const args = OPERATIONS[name].args;
    // Лестница пределов: каждый вдвое больше предыдущего; первый, при котором ОДИН ответ помещается, меньше двух размеров ответа — второй гарантированно не помещается.
    let budget: number | undefined;
    for (const candidate of [4096, 8192, 16_384, 32_768, 65_536, 131_072, 262_144, 524_288, 1_048_576]) {
      const probe = await callOnce({ responseBudgetTest: true, name, args, contents, argv: ['--max-frame-bytes=4096', `--snapshot-bytes=${candidate}`] });
      if (probe.frame.isError === undefined) { budget = candidate; break; }
      assert.equal(probe.frame.structuredContent.error!.code, 'snapshot_limit', `предел ${candidate}: отказ именно по снимку`);
    }
    assert.notEqual(budget, undefined, 'ответ помещается в какой-то предел лестницы');
    const replies = [...s1Replies('1.1', name, contents), ...s1Replies('1.1', name, contents)];
    const out = await withServer({ responseBudgetTest: true, argv: argvFor(name, '--max-frame-bytes=4096', `--snapshot-bytes=${budget}`), replies }, async ({ call }) => {
      const first = await call(name, args) as Step;
      const second = await call(name, args) as Step;
      const resumed = await call(name, { mcpCursor: pageOf(first.result)!.cursor }) as Step;
      return { first, second, resumed };
    });
    assert.equal(out.value.first.result.isError, undefined, 'первый ответ поместился в бюджет');
    const refused = out.value.second.result.structuredContent.error!;
    assert.deepEqual([out.value.second.result.isError, refused.code, refused.limit!.name, refused.limit!.max], [true, 'snapshot_limit', 'snapshot-bytes', budget]);
    assert.equal('data' in out.value.second.result.structuredContent, false);
    assert.equal(out.value.resumed.result.isError, undefined, 'первый курсор жив');
    const zero = await callOnce({ responseBudgetTest: true, name, args, contents, argv: ['--max-frame-bytes=4096', '--snapshot-bytes=0'] });
    assert.equal(zero.frame.structuredContent.error!.code, 'snapshot_limit');
  });
}
