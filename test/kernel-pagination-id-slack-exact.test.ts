// Точный запас худшего id (`FrameContext.idSlack`, необязательный метод контракта). Калибровка запаса пробами списывала бы бюджет измерителя (до 12 пар почти полных кадров), и на штатном сериализаторе со
// строковым id (req-UUID) ответ чуть больше половины кадра получал бы frame_limit там, где без калибровки доставка проходит (кадр 200 000 Б с позициями из U+2028; кадры 2 и 4 МиБ с ASCII-позициями). Поэтому запас
// отдаёт сам RPC-слой той же функцией сериализации (без проб), пагинатор использует его, а у сторонних FrameContext без метода — прежний калибратор. Сериализатор страниц и размеры — собственные.
import assert from 'node:assert/strict';
import test from 'node:test';
import type { FrameLimitProbe, Json, Operation, PageMeta, Pager, ToolResult } from '../contracts/kernel.d.mts';
import { createPager } from '../src/kernel/pagination.ts';
import { createRpcFrame } from '../src/kernel/rpc-tools-frame.ts';
import { createFrameContext, frameSlack } from '../src/kernel/shared.ts';
import { fakeFrame, monotonicClock } from './helpers/contract-doubles.ts';

/** Успешная выдача (без `isError`): у ветвей, кроме фрагмента, `mcp.page` отсутствует. */
type Delivered = Extract<ToolResult, { readonly isError?: never }>;

const op = { name: 'GetThings', paging: 'local' } as Operation;   // `as`: пагинатору нужны только имя и режим; остальные поля операции в сценариях не читаются
const UUID_ID = 'req-9f1c2b7e-0a4d-4a77-bb11-5d9a3c1e6f20';
const worstOf = (length: number) => '\u0001'.repeat(length);
const pagerOf = () => { const clock = monotonicClock(1000); return createPager({ maxBytes: 1 << 30, ttlMs: 1_000_000, now: clock.now, random: (n) => { const b = new Uint8Array(n); for (let i = 0; i < n; i += 1) b[i] = (i * 7 + 3) & 255; return b; } }); };
const lineBytes = (id: number | string, result: unknown) => Buffer.byteLength(JSON.stringify({ jsonrpc: '2.0', id, result }).replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029'), 'utf8') + 1;
const toolResult = (payload: unknown) => ({ content: [{ type: 'text', text: JSON.stringify(payload) }], structuredContent: payload });
const dataUnits = (data: unknown) => (Array.isArray(data) ? JSON.stringify(data).length - 2 : typeof data === 'string' ? data.length : 0);

/** Кадр штатного сериализатора RPC-слоя со счётчиком; `slack: false` скрывает idSlack (контекст прежней версии контракта). */
function counted({ max, id = 7, maxIdLength = 128, slack = true }: { max: number; id?: number | string; maxIdLength?: number; slack?: boolean }) {
  const inner = createRpcFrame({ maxBytes: max, id, maxIdLength });
  const stats = { calls: 0, units: 0 };
  // `as` в `note`: `data` есть не у всех ветвей выдачи, у пробы предела кадра его нет.
  const note = (r: ToolResult | FrameLimitProbe) => { stats.calls += 1; stats.units += dataUnits((r.structuredContent as { readonly data?: unknown } | undefined)?.data); };
  const frame = createFrameContext({ measure: (r) => { note(r); return inner.measure(r); }, fitsWorstCase: (r) => { note(r); return inner.fitsWorstCase(r); }, ...(slack ? { idSlack: () => frameSlack(inner) as number } : {}) });         // подсказка RPC-слоя — через вход фабрики (обёртка-объект её не наследует)
  return { frame, stats, max, id, worstId: worstOf(maxIdLength) };
}
type Env = ReturnType<typeof counted>;
function walk(pager: Pager, first: ToolResult, env: Env): [Delivered, ...Delivered[]] {
  const pages: Delivered[] = [];
  for (let page = first as Delivered; ;) {   // `as`: первая выдача успешна (отказа в сценариях нет)
    assert.ok(lineBytes(env.id, page) <= env.max && (page.structuredContent.mcp.page === undefined || lineBytes(env.worstId, page) <= env.max), `страница ${pages.length} вне кадра`);
    pages.push(page);
    const cursor = page.structuredContent.mcp.page?.cursor;
    if (cursor === undefined) return pages as [Delivered, ...Delivered[]];   // `as`: обход начинается с первой страницы, массив не пуст
    page = pager.next(op, cursor, env.frame) as Delivered;   // `as`: продолжение успешной выдачи по курсору — тоже успешная выдача
  }
}
function assemble(pages: readonly [Delivered, ...Delivered[]]) {
  const mode = pages[0].structuredContent.mcp.page?.mode ?? 'whole';
  const data = pages.map((p) => p.structuredContent.data);
  if (mode === 'whole') return data[0];
  if (mode === 'items') return data.flat();
  if (mode === 'json-bytes') return JSON.parse(Buffer.concat(data.map((d) => Buffer.from(d as string, 'base64'))).toString('utf8'));
  return data.join('');
}
function deliver(value: Json, meta: PageMeta, env: Env) {
  const pager = pagerOf();
  const first = pager.first(op, value, meta, env.frame);
  const planned = { ...env.stats };
  return { pages: walk(pager, first, env), planned };
}
const asItems: PageMeta = { rootEncoding: 'items' };
const jsonBytes = (value: unknown) => Buffer.byteLength(JSON.stringify(value));
const bytes = (count: number) => { const b = Buffer.alloc(count); let s = 12345; for (let i = 0; i < count; i += 1) { s = (s * 1103515245 + 12345) & 0x7fffffff; b[i] = s >> 16; } return b; };

// ───────── (д) точность метода ─────────
test('idSlack равен разности реальных кадров (худший id − текущий) для любого результата: числовые, UUID, кавычки, управляющие, U+2028/U+2029, суррогаты, не-ASCII; длины 1…128', () => {
  const ids = [0, 7, 123_456_789, -9_007_199_254_740_991, 9_007_199_254_740_991, 'a', UUID_ID, 'q"uote', 'back\\slash', '\u0001ctrl\u001f', 'line\u2028sep\u2029x', '\ud800lone', '\udc00lone', 'é😀', '"'.repeat(128), '\u2028'.repeat(128), '\u0001'.repeat(128), ''];
  const results = [{ content: [], structuredContent: {} }, toolResult({ operation: 'X', data: 'a"b\\c\n\u2028', mcp: {} }), toolResult({ operation: 'Y', data: Array.from({ length: 50 }, (_, i) => ({ i, t: '\u2029"x' })), mcp: { page: { mode: 'items', start: 0, end: 50, total: 50, complete: true } } })];
  for (const id of ids) {
    for (const maxIdLength of [128, 64, 8]) {
      if (typeof id === 'string' && id.length > maxIdLength) continue;
      const frame = createRpcFrame({ maxBytes: 1 << 20, id, maxIdLength });
      const slack = frameSlack(frame) as number;   // `as`: у кадра RPC-слоя запас всегда есть
      assert.ok(Number.isInteger(slack) && slack >= 0, `id ${JSON.stringify(id)}: ${slack}`);
      for (const result of results) assert.equal(slack, lineBytes(worstOf(maxIdLength), result) - lineBytes(id, result), `id ${JSON.stringify(id)}, длина ${maxIdLength}`);
    }
  }
});

test('idSlack согласован с fitsWorstCase: результат на (предел − запас) помещается при худшем id, на байт больше — нет; запас числового id 7 равен 769', () => {
  for (const id of [7, UUID_ID, 'q"u\u2028']) {
    const max = 5000;
    const frame = createRpcFrame({ maxBytes: max, id });
    const slack = frameSlack(frame) as number;   // `as`: у кадра RPC-слоя запас всегда есть
    // Результат без `content` и ветви выдачи: для измерителя и `fitsWorstCase` важны только размер и `data`; тип `unknown` — приведение к `ToolResult` у вызова.
    const filler = (n: number): unknown => ({ content: [], structuredContent: { data: 'x'.repeat(n) } });
    let n = 0;
    while (lineBytes(id, filler(n + 1)) <= max - slack) n += 1;
    assert.equal(frame.fitsWorstCase(filler(n) as ToolResult), true);
    assert.equal(frame.fitsWorstCase(filler(n + 1) as ToolResult), false);
    assert.ok(frame.measure(filler(n) as FrameLimitProbe).actual <= max - slack);
  }
  assert.equal(frameSlack(createRpcFrame({ maxBytes: 100_000, id: 7 })), 769);
});

test('контракт — двойник fakeFrame даёт тот же запас; контекст без метода остаётся прежним; нефункция игнорируется', () => {
  const empty = { content: [], structuredContent: {} };
  const frame = fakeFrame({ maxBytes: 9999, id: UUID_ID });
  assert.equal(frameSlack(frame), lineBytes(worstOf(128), empty) - lineBytes(UUID_ID, empty));
  assert.equal(frameSlack(fakeFrame({ maxBytes: 9999, withSlack: false })), undefined);
  const plain = createFrameContext({ measure: () => ({ actual: 1, max: 2 }), fitsWorstCase: () => true, idSlack: 'нет' as never });   // `as never`: нарочно неверное значение — не функция
  assert.equal('idSlack' in plain, false);
  assert.equal(Object.keys(createFrameContext({ measure: () => ({ actual: 1, max: 2 }), fitsWorstCase: () => true })).join(), 'measure,fits,fitsWorstCase');
});

// ───────── (а) примеры, где калибровка запаса давала ложный frame_limit ─────────
test('кадр 200 000 Б, 374 позиции по 44 символа U+2028, строковый id req-UUID — успешная сборка в 2 страницы', () => {
  const value = Array.from({ length: 374 }, () => '\u2028'.repeat(44));
  const env = counted({ max: 200_000, id: UUID_ID });
  const { pages } = deliver(value, asItems, env);
  assert.equal(pages.length, 2);
  assert.deepEqual(assemble(pages), value);
});

test('кадр 2 МиБ, 1 026 ASCII-позиций по 1 024 Б, строковый id — 2 страницы; кадр 4 МиБ, 2 052 позиции — 2 страницы', () => {
  for (const [max, count] of [[2 << 20, 1026], [4 << 20, 2052]] as const) {
    const value = Array.from({ length: count }, (_, i) => String.fromCharCode(97 + (i % 26)).repeat(1024));
    const env = counted({ max, id: UUID_ID });
    const { pages, planned } = deliver(value, asItems, env);
    assert.equal(pages.length, 2, `кадр ${max}`);
    assert.deepEqual(assemble(pages), value);
    assert.ok(planned.units - jsonBytes(value) <= (1 << 20) + 24 * jsonBytes(value), 'потолок байт');
    assert.ok(planned.calls <= 40, `проб ${planned.calls}`);
  }
});

// ───────── (б) сетка кадров × id × режимы ─────────
function dataFor(mode: string, max: number, factor: number): [Json, PageMeta] {
  const size = Math.ceil(max * factor);                       // чуть больше половины кадра: целиком (две копии) не помещается — самый дорогой для калибровки случай
  if (mode === 'items') return [Array.from({ length: Math.ceil(size / 110) }, (_, i) => ({ n: i, t: 'q'.repeat(100) })), asItems];
  if (mode === 'utf8') return [Array.from({ length: size }, (_, i) => (i % 50 === 0 ? '"' : i % 77 === 0 ? '\n' : 'a')).join(''), { rootEncoding: 'utf8' }];
  if (mode === 'base64') return [bytes(Math.floor((size * 3) / 4)).toString('base64'), { rootEncoding: 'base64' }];
  return [{ Value: { Template: bytes(Math.floor((size * 3) / 4)).toString('base64') } }, { rootEncoding: 'json' }];
}
test('кадры 4096 … 4 МиБ × числовой и строковый id × items/utf8/base64/json-bytes — доставка без frame_limit, страницы в кадре при обоих id, сборка точна', () => {
  for (const max of [4096, 16_384, 65_536, 200_000, 1 << 20, 4 << 20]) {
    for (const id of [7, UUID_ID]) {
      for (const mode of ['items', 'utf8', 'base64', 'json']) {
        for (const factor of [0.505, 0.55]) {
          const [value, meta] = dataFor(mode, max, factor);
          const env = counted({ max, id });
          const { pages } = deliver(value, meta, env);
          assert.ok(pages.length >= 2, `${mode}/${max}: страниц ${pages.length}`);
          assert.deepEqual(assemble(pages), value, `${mode}/${max}/${typeof id}/${factor}`);
        }
      }
    }
  }
});

// ───────── (в), (г) сетка размеров, пробы не хуже калибровки ─────────
const recordWith = (raw: number) => [{ PersonID: 'p-1', Template: bytes(raw).toString('base64') }];
test('размеры 72 000 / 90 000 / 102 400 / 145 000 / 150 000 / 1 048 576 при кадре 200 000 Б — страницы те же, проб не больше, чем при калибровке (1/21/22/25/23/59), для обоих id', () => {
  const expected = [[72_000, 1, 1], [90_000, 2, 21], [102_400, 2, 22], [145_000, 3, 25], [150_000, 3, 23], [1_048_576, 19, 59]] as const;
  for (const id of [7, UUID_ID]) {
    for (const [raw, pages, calls] of expected) {
      const value = recordWith(raw);
      const env = counted({ max: 200_000, id });
      const out = deliver(value, asItems, env);
      assert.equal(out.pages.length, pages, `${raw}`);
      assert.deepEqual(assemble(out.pages), value);
      assert.ok(out.planned.calls <= calls, `${raw}/${typeof id}: проб ${out.planned.calls}, при калибровке ${calls}`);
    }
  }
});

test('сетка 60 000…400 000 (шаг 1000 до 250 000, затем 10 000) для обоих id — без отказов, сборка точна', () => {
  const sizes = [];
  for (let raw = 60_000; raw <= 250_000; raw += 1000) sizes.push(raw);
  for (let raw = 260_000; raw <= 400_000; raw += 10_000) sizes.push(raw);
  for (const id of [7, UUID_ID]) {
    for (const raw of sizes) {
      const value = recordWith(raw);
      const { pages } = deliver(value, asItems, counted({ max: 200_000, id }));
      assert.deepEqual(assemble(pages), value, `${raw}/${typeof id}`);
    }
  }
});

test('границы страниц с idSlack те же, что у запасного пути без метода (калибратор), для числового и строкового id', () => {
  const value = Array.from({ length: 700 }, (_, i) => ({ n: i, t: 'z'.repeat(20 + (i % 50)) }));
  for (const id of [7, UUID_ID]) {
    const withSlack = deliver(value, asItems, counted({ max: 8192, id })).pages.map((p) => p.structuredContent.mcp.page?.end);
    const without = deliver(value, asItems, counted({ max: 8192, id, slack: false })).pages.map((p) => p.structuredContent.mcp.page?.end);
    assert.deepEqual(withSlack, without);
    assert.ok(withSlack.length > 5);
  }
});

test('ложный или неточный idSlack не ломает доставку: нецелое/отрицательное — калибратор; заниженный — финальная проверка и прежний поиск; завышенный — страницы короче, но валидны', () => {
  const value = Array.from({ length: 600 }, (_, i) => ({ n: i, t: 'z'.repeat(30 + (i % 40)) }));
  const max = 6000;
  const real = createRpcFrame({ maxBytes: max, id: 7 });
  for (const bogus of [() => Number.NaN, () => -3, () => 1.5, () => 0, () => 3, () => 5000]) {
    const frame = createFrameContext({ measure: real.measure, fitsWorstCase: real.fitsWorstCase, idSlack: bogus });      // неверная подсказка из фабрики (сторонний объект подсказку установить не может)
    const env = { frame, stats: { calls: 0, units: 0 }, max, id: 7, worstId: worstOf(128) };
    const { pages } = deliver(value, asItems, env);
    assert.deepEqual(assemble(pages), value);
  }
});
