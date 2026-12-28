// Пагинатор: запас худшего id кадра (idSlack) и запасной путь без подсказки. Проверяется:
// • точность запаса — он считается по записям ПРИМИТИВНЫХ id; худший id при maxIdLength 1–2 (числовой длиннее строки), подсказка ≥ 0, смена id на продолжении;
// • запасной путь для сторонних FrameContext без подсказки (консервативная граница у большого кадра, калибровка у малого) доставляет там, где допустимое разбиение существует;
// • подсказка хранится в закрытом WeakMap, ключ — контекст штатной фабрики (frameSlack); сторонний объект, копия, обёртка и прототипное наследование подсказки не имеют, вход фабрики вызывается один раз в try;
// • консервативный запас не даёт ложного snapshot_limit на границе бюджета (парные тесты по обе стороны порога 65 536). Размеры и сериализатор страниц — собственные.
import assert from 'node:assert/strict';
import test from 'node:test';
import type { FrameContext, FrameLimitProbe, Json, Operation, PageMeta, Pager, ToolResult } from '../contracts/kernel.d.mts';
import type { KernelError } from '../src/kernel/errors.ts';
import { createPager } from '../src/kernel/pagination.ts';
import { createRpcFrame } from '../src/kernel/rpc-tools-frame.ts';
import { createFrameContext, frameSlack } from '../src/kernel/shared.ts';
import { fakeFrame, monotonicClock } from './helpers/contract-doubles.ts';

/** Страница пагинатора в форме, которую читает файл (у цельного ответа `mcp.page` нет). */
interface PageInfo { readonly mode: string; readonly start: number; readonly end: number; readonly total: number; readonly complete: boolean; readonly cursor?: string }
interface Paged { readonly structuredContent: { readonly data: string | readonly unknown[]; readonly mcp: { readonly page?: PageInfo } } }
/** Ответ-двойник нарочно не по контракту `ToolResult` (пустой `content`, строка вместо данных): измеритель кадра сериализует любое значение. */
interface Probe { readonly content: readonly unknown[]; readonly structuredContent: unknown }
interface Stats { calls: number; units: number; probes: number }
/** Подсказка запаса: 'rpc' — штатная; 'none' — фабрика без подсказки; функция — сторонний объект со свойством idSlack; `{ factory }` — вход фабрики. */
type Hint = 'rpc' | 'none' | (() => unknown) | { readonly factory: () => number };
interface Env { frame: FrameContext; stats: Stats; max: number; id: unknown; worstId: string | number }

const op = { name: 'GetThings', paging: 'local' } as Operation;   // `as`: пагинатору нужны только имя и режим; остальные поля описания операции здесь не читаются
const UUID_ID = 'req-9f1c2b7e-0a4d-4a77-bb11-5d9a3c1e6f20';
const MIN_SAFE = Number.MIN_SAFE_INTEGER;
const pagerOf = (maxBytes = 1 << 30) => { const clock = monotonicClock(1000); return createPager({ maxBytes, ttlMs: 1_000_000, now: clock.now, random: (n) => { const b = new Uint8Array(n); for (let i = 0; i < n; i += 1) b[i] = (i * 7 + 3) & 255; return b; } }); };
const lineBytes = (id: unknown, result: unknown) => Buffer.byteLength(JSON.stringify({ jsonrpc: '2.0', id, result }).replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029'), 'utf8') + 1;
const toolResult = (payload: unknown) => ({ content: [{ type: 'text', text: JSON.stringify(payload) }], structuredContent: payload });
const idJsonBytes = (id: unknown) => Buffer.byteLength(JSON.stringify(id).replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029'));
/** Независимый выбор худшего id: более длинная запись из «L × \u0001» и MIN_SAFE_INTEGER. */
const worstIdOf = (length: number) => (idJsonBytes('\u0001'.repeat(length)) >= idJsonBytes(MIN_SAFE) ? '\u0001'.repeat(length) : MIN_SAFE);
const EMPTY = { content: [], structuredContent: {} };
const dataUnits = (data: unknown) => (Array.isArray(data) ? JSON.stringify(data).length - 2 : typeof data === 'string' ? data.length : 0);
const isCalibration = (r: Paged) => { const page = r.structuredContent.mcp.page; const d = r.structuredContent.data; return page?.start === 0 && page.end === 0 && page.complete === true && (typeof d === 'string' || (Array.isArray(d) && d.length === 1 && typeof d[0] === 'string')); };

/**
 * Кадр на реальном сериализаторе RPC-слоя со счётчиком. `hint`: 'rpc' — подсказка штатной фабрики (число RPC-слоя через вход createFrameContext); 'none' — контекст фабрики без подсказки; функция — СТОРОННИЙ объект
 * (не из фабрики) со свойством idSlack; { factory: f } — вход idSlack фабрики createFrameContext произвольной функцией.
 */
function framed({ max, id = 7, maxIdLength = 128, hint = 'rpc' }: { max: number; id?: unknown; maxIdLength?: number; hint?: Hint }): Env {
  const inner = createRpcFrame({ maxBytes: max, id, maxIdLength });
  const stats = { calls: 0, units: 0, probes: 0 };
  // `as`: счётчик читает только результаты пагинатора (страницы с `data` и `mcp`); сторожевую пробу предела кадра пагинатор в измеритель не передаёт
  const note = (r: ToolResult | FrameLimitProbe) => { stats.calls += 1; stats.units += dataUnits((r as Paged).structuredContent?.data); if (isCalibration(r as Paged)) stats.probes += 1; };
  const parts = { measure: (r: ToolResult | FrameLimitProbe) => { note(r); return inner.measure(r); }, fitsWorstCase: (r: ToolResult) => { note(r); return inner.fitsWorstCase(r); } };
  let frame: FrameContext & { idSlack?: unknown };
  if (typeof hint === 'function') frame = { ...parts, fits: (r: ToolResult) => { note(r); return inner.fits(r); }, idSlack: hint };
  else frame = createFrameContext({ ...parts, ...(hint === 'rpc' ? { idSlack: () => frameSlack(inner) as number } : hint === 'none' ? {} : { idSlack: hint.factory }) });   // `as`: контекст штатной фабрики `createRpcFrame` всегда несёт подсказку
  return { frame, stats, max, id, worstId: worstIdOf(maxIdLength) };
}
function walk(pager: Pager, first: Paged, env: Env): [Paged, ...Paged[]] {
  const pages: Paged[] = [];
  for (let page = first; ;) {
    assert.ok(lineBytes(env.id, page) <= env.max && (page.structuredContent.mcp.page === undefined || lineBytes(env.worstId, page) <= env.max), `страница ${pages.length} вне кадра`);
    pages.push(page);
    const cursor = page.structuredContent.mcp.page?.cursor;
    if (cursor === undefined) return pages as [Paged, ...Paged[]];   // `as`: первая страница добавлена в `pages` до выхода из цикла
    page = pager.next(op, cursor, env.frame) as Paged;   // `as`: успешный результат пагинатора — `data` и `mcp` (форму читают проверки файла)
  }
}
function assemble(pages: [Paged, ...Paged[]]) {
  const mode = pages[0].structuredContent.mcp.page?.mode ?? 'whole';
  const data = pages.map((p) => p.structuredContent.data);
  if (mode === 'whole') return data[0];
  if (mode === 'items') return data.flat();
  if (mode === 'json-bytes') return JSON.parse(Buffer.concat(data.map((d) => Buffer.from(d as string, 'base64'))).toString('utf8'));
  return data.join('');
}
function deliver(value: Json, meta: PageMeta, env: Env, budget?: number) {
  const pager = pagerOf(budget);
  const first = pager.first(op, value, meta, env.frame) as Paged;   // `as`: успешный результат пагинатора — `data` и `mcp` (форму читают проверки файла)
  const planned = { ...env.stats };
  return { pages: walk(pager, first, env), planned };
}
const asItems: PageMeta = { rootEncoding: 'items' };
const jsonBytes = (value: unknown) => Buffer.byteLength(JSON.stringify(value));
const ceilingOf = (bytes: number) => (1 << 20) + 24 * bytes;
const bytes = (count: number) => { const b = Buffer.alloc(count); let s = 12345; for (let i = 0; i < count; i += 1) { s = (s * 1103515245 + 12345) & 0x7fffffff; b[i] = s >> 16; } return b; };

// ───────── Точность запаса по записям примитивных id ─────────
const IDS = [0, 1, 7, 123_456_789, MIN_SAFE, Number.MAX_SAFE_INTEGER, -1, 'a', 'ab', UUID_ID, 'q"uote', 'back\\slash', '\u0001ctrl\u001f', 'line\u2028sep\u2029x', '\ud800lone', '\udc00lone', 'é😀', '"'.repeat(128), '\u2028'.repeat(128), '\u0001'.repeat(128), ''];
test('idSlack равен разности реальных кадров (худший id − текущий) для любого результата и любых допустимых id, maxIdLength 1, 2, 3, 8, 64, 128; всегда целое ≥ 0', () => {
  const results = [EMPTY, toolResult({ operation: 'X', data: 'a"b\\c\n\u2028', mcp: {} }), toolResult({ operation: 'Y', data: Array.from({ length: 30 }, (_, i) => ({ i, t: '\u2029"x' })), mcp: { page: { mode: 'items', start: 0, end: 30, total: 30, complete: true } } })];
  let checked = 0;
  for (const maxIdLength of [1, 2, 3, 8, 64, 128]) {
    for (const id of IDS) {
      if (typeof id === 'string' && id.length > maxIdLength) continue;
      const frame = createRpcFrame({ maxBytes: 1 << 20, id, maxIdLength });
      const slack = frameSlack(frame) as number;   // `as`: контекст штатной фабрики `createRpcFrame` всегда несёт подсказку
      assert.ok(Number.isInteger(slack) && slack >= 0 && slack < 770, `id ${JSON.stringify(id)}, L=${maxIdLength}: ${slack}`);
      for (const result of results) { assert.equal(slack, lineBytes(worstIdOf(maxIdLength), result) - lineBytes(id, result), `id ${JSON.stringify(id)}, L=${maxIdLength}`); checked += 1; }
    }
  }
  assert.ok(checked > 200);
});

test('при maxIdLength 1 и 2 худший id — числовой MIN_SAFE_INTEGER (17 байт), при 3 и больше — строка; fitsWorstCase согласован с записью худшего id', () => {
  for (const [maxIdLength, expectNumber] of [[1, true], [2, true], [3, false], [8, false]] as [number, boolean][]) {
    const frame = createRpcFrame({ maxBytes: 3000, id: 5, maxIdLength });
    const worst = worstIdOf(maxIdLength);
    assert.equal(typeof worst === 'number', expectNumber);
    const filler = (n: number): Probe => ({ content: [], structuredContent: { data: 'x'.repeat(n) } });
    let n = 0;
    while (lineBytes(worst, filler(n + 1)) <= 3000) n += 1;
    assert.equal(frame.fitsWorstCase(filler(n) as ToolResult), true, `L=${maxIdLength}`);   // `as`: заполнитель нарочно не по контракту (пустой `content`): измеряется размер кадра, а не форма результата
    assert.equal(frame.fitsWorstCase(filler(n + 1) as ToolResult), false, `L=${maxIdLength}`);
  }
  assert.equal(frameSlack(createRpcFrame({ maxBytes: 3000, id: 5, maxIdLength: 1 })), 16);          // 17 − 1
  assert.equal(frameSlack(createRpcFrame({ maxBytes: 3000, id: MIN_SAFE, maxIdLength: 2 })), 0);
});

test('смена id на продолжении (maxIdLength 1, 2, 3; числовые id, в том числе MIN_SAFE_INTEGER) — страницы плана помещаются при любом допустимом id следующего запроса, без frame_limit', () => {
  const value = Array.from({ length: 250 }, (_, i) => `v${i}`.padEnd(15 + (i % 9), '.'));
  const max = 1200;
  for (const maxIdLength of [1, 2, 3]) {
    const firstIds = [0, 5, 'a'];
    const laterIds = [MIN_SAFE, 0, 123_456, Number.MAX_SAFE_INTEGER, 'a'];
    for (const firstId of firstIds) {
      const a = framed({ max, id: firstId, maxIdLength });
      const pager = pagerOf();
      let page = pager.first(op, value, asItems, a.frame) as Paged;   // `as`: успешный результат пагинатора — `data` и `mcp` (форму читают проверки файла)
      const got = [...page.structuredContent.data];
      for (const laterId of laterIds) {
        const b = framed({ max, id: laterId, maxIdLength });
        const cursor = page.structuredContent.mcp.page?.cursor;
        if (cursor === undefined) break;
        page = pager.next(op, cursor, b.frame) as Paged;                     // frame_limit здесь — дефект худшего id
        assert.ok(lineBytes(laterId, page) <= max && (page.structuredContent.mcp.page === undefined || lineBytes(b.worstId, page) <= max));
        got.push(...page.structuredContent.data);
      }
      assert.deepEqual(got, value.slice(0, got.length));
    }
  }
});

// ───────── Запасной путь без подсказки ─────────
test('конс. граница запаса выведена из сериализации: 770 − 1 = 769 Б — максимум разности худшего и любого допустимого id', () => {
  const worst = idJsonBytes('\u0001'.repeat(128));
  assert.equal(worst, 770);
  let largest = 0;
  for (const id of [0, 7, 9, -1, MIN_SAFE, 'a', '', UUID_ID, '\u0001'.repeat(64)]) largest = Math.max(largest, worst - idJsonBytes(id));
  assert.equal(largest, 769);
});

function astraCases(): [Json, number, number][] {
  return [
    [Array.from({ length: 374 }, () => '\u2028'.repeat(44)), 200_000, 2],
    [Array.from({ length: 1026 }, (_, i) => String.fromCharCode(97 + (i % 26)).repeat(1024)), 2 << 20, 2],
    [Array.from({ length: 2052 }, (_, i) => String.fromCharCode(97 + (i % 26)).repeat(1024)), 4 << 20, 2],
  ];
}
test('три контрольных размера со строковым id БЕЗ подсказки (сторонний контекст) — доставка в ≤ +1 страницу от точного пути, без калибровочных проб, расход ≤ потолка', () => {
  for (const [value, max, exactPages] of astraCases()) {
    const exact = deliver(value, asItems, framed({ max, id: UUID_ID }));
    assert.equal(exact.pages.length, exactPages);
    const env = framed({ max, id: UUID_ID, hint: 'none' });
    const { pages, planned } = deliver(value, asItems, env);
    assert.deepEqual(assemble(pages), value);
    assert.ok(pages.length >= exact.pages.length && pages.length <= exact.pages.length + 1, `кадр ${max}: ${pages.length} страниц, точный путь ${exact.pages.length}`);
    assert.equal(env.stats.probes, 0, 'у большого кадра калибровки нет');
    assert.ok(planned.units - jsonBytes(value) <= ceilingOf(jsonBytes(value)), 'потолок байт');
    assert.ok(planned.calls <= 60, `проб ${planned.calls}`);
  }
});

function dataFor(mode: string, max: number, factor: number): [Json, PageMeta] {
  const size = Math.ceil(max * factor);
  if (mode === 'items') return [Array.from({ length: Math.ceil(size / 110) }, (_, i) => ({ n: i, t: 'q'.repeat(100) })), asItems];
  if (mode === 'utf8') return [Array.from({ length: size }, (_, i) => (i % 50 === 0 ? '"' : i % 77 === 0 ? '\n' : 'a')).join(''), { rootEncoding: 'utf8' }];
  if (mode === 'base64') return [bytes(Math.floor((size * 3) / 4)).toString('base64'), { rootEncoding: 'base64' }];
  return [{ Value: { Template: bytes(Math.floor((size * 3) / 4)).toString('base64') } }, { rootEncoding: 'json' }];
}
test('сетка кадров 4096 … 4 МиБ × числовой/строковый id × items/utf8/base64/json × доли — БЕЗ подсказки доставка там же, где с подсказкой, разница ≤ +1 страница (малые кадры — равное число)', () => {
  for (const max of [4096, 16_384, 65_536, 200_000, 1 << 20, 4 << 20]) {
    for (const id of [7, UUID_ID]) {
      for (const mode of ['items', 'utf8', 'base64', 'json']) {
        for (const factor of [0.505, 0.55]) {
          const [value, meta] = dataFor(mode, max, factor);
          const exact = deliver(value, meta, framed({ max, id }));
          const third = deliver(value, meta, framed({ max, id, hint: 'none' }));
          const label = `${mode}/${max}/${typeof id}/${factor}`;
          assert.deepEqual(assemble(third.pages), value, label);
          assert.ok(third.pages.length >= exact.pages.length && third.pages.length <= exact.pages.length + 1, `${label}: ${third.pages.length} против ${exact.pages.length}`);
          if (max <= 65_536) assert.equal(third.pages.length, exact.pages.length, `${label}: калибровка даёт максимальные страницы`);
        }
      }
    }
  }
});

test('размеры 72 000 … 1 048 576 и сетка 60 000–400 000 при кадре 200 000 Б без подсказки со строковым id — без отказов, ≤ +1 страница', () => {
  const sizes = [72_000, 90_000, 102_400, 145_000, 150_000, 1_048_576];
  for (let raw = 60_000; raw <= 400_000; raw += 10_000) sizes.push(raw);
  for (const raw of sizes) {
    const value = [{ PersonID: 'p-1', Template: bytes(raw).toString('base64') }];
    const exact = deliver(value, asItems, framed({ max: 200_000, id: UUID_ID }));
    const third = deliver(value, asItems, framed({ max: 200_000, id: UUID_ID, hint: 'none' }));
    assert.deepEqual(assemble(third.pages), value, `${raw}`);
    assert.ok(third.pages.length <= exact.pages.length + 1, `${raw}: ${third.pages.length} против ${exact.pages.length}`);
  }
});

test('у малого кадра без подсказки работает калибровка (проб-заполнителей > 0, страницы максимальны), у большого — нет', () => {
  const [small] = dataFor('items', 20_000, 0.6);
  const s = framed({ max: 20_000, id: UUID_ID, hint: 'none' });
  deliver(small, asItems, s);
  assert.ok(s.stats.probes >= 3, 'калибровка у малого кадра');
  const [large] = dataFor('items', 200_000, 0.6);
  const l = framed({ max: 200_000, id: UUID_ID, hint: 'none' });
  deliver(large, asItems, l);
  assert.equal(l.stats.probes, 0, 'у большого кадра калибровки нет');
});

// ───────── Подсказка — закрытый WeakMap, ключ — контекст штатной фабрики ─────────
test('у контекста нет свойства idSlack и установить его нельзя; подсказка не переносится на копию, обёртку, наследника, Object.assign и сторонний объект; frameSlack безопасен для любых аргументов', () => {
  const inner = createRpcFrame({ maxBytes: 5000, id: 7 });
  assert.equal('idSlack' in inner, false);
  assert.equal(Object.isFrozen(inner), true);
  assert.equal(frameSlack(inner), 769);
  assert.throws(() => { (inner as FrameContext & { idSlack: unknown }).idSlack = () => 1; }, TypeError);   // `as`: попытка нарочно записать свойство, которого в типе контекста нет
  assert.equal(frameSlack(inner), 769);
  const foreign = [{ ...inner }, Object.create(inner), Object.assign({}, inner), createFrameContext({ measure: inner.measure, fitsWorstCase: inner.fitsWorstCase }), { measure: inner.measure, fits: inner.fits, fitsWorstCase: inner.fitsWorstCase, idSlack: () => 5 },
    new Proxy(inner, {})];
  for (const frame of foreign) assert.equal(frameSlack(frame), undefined);
  for (const junk of [undefined, null, 5, 'text', Symbol('s'), () => 1] as unknown[]) assert.equal(frameSlack(junk as FrameContext), undefined);   // `as`: проверка безопасности — функция получает произвольные значения вместо контекста
  assert.equal(frameSlack(fakeFrame({ maxBytes: 9999 })), 769);
  assert.equal(frameSlack(fakeFrame({ maxBytes: 9999, withSlack: false })), undefined);
});

test('вход idSlack фабрики вызывается ОДИН раз за создание и в try; исключение, нецелое, отрицательное, ≥ 770, не число — «подсказки нет»; геттер входа читается один раз и не ломает создание', () => {
  const parts = createRpcFrame({ maxBytes: 5000, id: 7 });
  const make = (idSlack: unknown) => createFrameContext({ measure: parts.measure, fitsWorstCase: parts.fitsWorstCase, idSlack } as Parameters<typeof createFrameContext>[0]);   // `as`: вход нарочно получает значения вне типа (не функцию, нечисло, исключение)
  for (const [value, expected] of [[0, 0], [1, 1], [769, 769], [770, undefined], [-1, undefined], [2.5, undefined], [Number.NaN, undefined], [Infinity, undefined], ['5', undefined], [null, undefined], [undefined, undefined], [10n, undefined], [199_000, undefined]]) {
    let calls = 0;
    const frame = make(() => { calls += 1; return value; });
    assert.equal(frameSlack(frame), expected, String(value));
    assert.equal(frameSlack(frame), expected, 'повторное чтение — то же число без нового вызова');
    assert.equal(calls, 1, `вызовов входа ${calls}`);
  }
  let thrown = 0;
  assert.equal(frameSlack(make(() => { thrown += 1; throw new Error('boom'); })), undefined);
  assert.equal(thrown, 1);
  let reads = 0;
  const getterInput = { measure: parts.measure, fitsWorstCase: parts.fitsWorstCase, get idSlack(): () => number { reads += 1; throw new Error('геттер'); } };
  assert.doesNotThrow(() => createFrameContext(getterInput));
  assert.equal(reads, 1);
  assert.equal(frameSlack(createFrameContext(getterInput)), undefined);
  assert.equal(frameSlack(make('не функция')), undefined);
});

test('вход подсказки вызван один раз за кадр даже при переходе items → json-bytes (раньше запечатанная функция вызывалась дважды); пагинатор свойство idSlack не читает и не вызывает', () => {
  const big = [{ PersonID: 'p', Template: bytes(120_000).toString('base64') }];          // запись не помещается в items: план переходит к json-bytes
  const inner = createRpcFrame({ maxBytes: 200_000, id: UUID_ID });
  let calls = 0;
  const frame = createFrameContext({ measure: inner.measure, fitsWorstCase: inner.fitsWorstCase, idSlack: () => { calls += 1; return frameSlack(inner) as number; } });   // `as`: контекст штатной фабрики `createRpcFrame` всегда несёт подсказку
  assert.equal(calls, 1);
  const env = { frame, stats: { calls: 0, units: 0, probes: 0 }, max: 200_000, id: UUID_ID, worstId: worstIdOf(128) };
  const { pages } = deliver(big, asItems, env);
  assert.equal((pages[0].structuredContent.mcp.page as PageInfo).mode, 'json-bytes');   // `as`: у перехода к json-bytes страница непременно есть
  assert.deepEqual(assemble(pages), big);
  assert.equal(calls, 1, 'вход не вызывался при планировании');
  // сторонний объект: свойство idSlack (геттер, бросающий и считающий чтения) пагинатор не читает вообще
  let reads = 0;
  const plain = { measure: inner.measure, fits: inner.fits, fitsWorstCase: inner.fitsWorstCase, get idSlack() { reads += 1; throw new Error('не читать'); } };
  const third = deliver(big, asItems, { frame: plain, stats: { calls: 0, units: 0, probes: 0 }, max: 200_000, id: UUID_ID, worstId: worstIdOf(128) });
  assert.deepEqual(assemble(third.pages), big);
  assert.equal(reads, 0, 'свойство стороннего объекта не читалось');
});

test('сторонние объекты с любым idSlack (бросающий, NaN, −5, 2.5, 1e9, 769, Infinity, 199 000, 0, 3) подсказкой не считаются: доставка та же, что без подсказки; функция не вызывается — на кадрах 4096 и 200 000', () => {
  const value = Array.from({ length: 300 }, (_, i) => ({ n: i, t: 'z'.repeat(20 + (i % 30)) }));
  const reference = deliver(value, asItems, framed({ max: 4096, hint: 'none' })).pages.map((p) => p.structuredContent.mcp.page?.end);
  assert.ok(reference.length > 5);
  const big = [{ PersonID: 'p', Template: bytes(150_000).toString('base64') }];
  const bigReference = deliver(big, asItems, framed({ max: 200_000, hint: 'none' })).pages.map((p) => p.structuredContent.mcp.page?.end);
  for (const bogus of [() => { throw new Error('сторонний idSlack бросил'); }, () => Number.NaN, () => -5, () => 2.5, () => 1e9, () => 769, () => Infinity, () => '769', () => 199_000, () => 0, () => 3]) {
    let called = 0;
    const small = deliver(value, asItems, framed({ max: 4096, hint: () => { called += 1; return bogus(); } }));
    assert.deepEqual(small.pages.map((p) => p.structuredContent.mcp.page?.end), reference);
    const large = deliver(big, asItems, framed({ max: 200_000, hint: () => { called += 1; return bogus(); } }));
    assert.deepEqual(large.pages.map((p) => p.structuredContent.mcp.page?.end), bigReference);
    assert.equal(called, 0, 'функция стороннего объекта не вызывается');
  }
});

test('заниженная подсказка ИЗ ФАБРИКИ (0, 3; внутренний вход, не сторонний объект) не ломает доставку: финальная проверка её отвергает — 20 000 ASCII-байт при кадре 4096 и бюджете 20 543; 1 132 463 ASCII-байта при кадре 2 МиБ (там же 769)', () => {
  const text = 'a'.repeat(20_000);
  const meta: PageMeta = { rootEncoding: 'utf8' };
  const reference = deliver(text, meta, framed({ max: 4096, hint: 'none' }), 20_543);
  assert.ok(reference.pages.length >= 5);
  for (const lie of [0, 3]) {
    const out = deliver(text, meta, framed({ max: 4096, hint: { factory: () => lie } }), 20_543);
    assert.deepEqual(assemble(out.pages), text);
    assert.equal(out.pages.length, reference.pages.length, `подсказка ${lie}`);
  }
  const large = 'a'.repeat(1_132_463);
  const exact = deliver(large, meta, framed({ max: 2 << 20 }));
  for (const lie of [0, 3, 769]) {
    const out = deliver(large, meta, framed({ max: 2 << 20, hint: { factory: () => lie } }));
    assert.deepEqual(assemble(out.pages), large);
    assert.ok(out.pages.length <= exact.pages.length + 1);
  }
});

// ───────── Порог 65 536 и граница бюджета снимка ─────────
test('граничные примеры (63 600 Б / бюджет 63 935; 64 000 ASCII-байт / бюджет 64 335) при кадрах 65 535, 65 536, 65 537 — без ложного snapshot_limit, 2 страницы при любом id, с подсказкой и без', () => {
  for (const [length, budget] of [[63_600, 63_935], [64_000, 64_335]] as [number, number][]) {
    const text = 'a'.repeat(length);
    for (const max of [65_535, 65_536, 65_537]) {
      for (const id of [7, UUID_ID, '\u0001'.repeat(128)]) {
        const withHint = deliver(text, { rootEncoding: 'utf8' }, framed({ max, id }), budget);
        assert.equal(withHint.pages.length, 2, `${length}/${max}/${typeof id}: с подсказкой`);
        for (const hint of ['none', () => 0, () => 769] as const) {                                 // без подсказки, сторонний объект с ложной подсказкой 0, сторонний с 769 (не принимаются)
          const out = deliver(text, { rootEncoding: 'utf8' }, framed({ max, id, hint }), budget);
          assert.deepEqual(assemble(out.pages), text);
          assert.equal(out.pages.length, 2, `${length}/${max}/${typeof id}: ${typeof hint === 'string' ? hint : typeof hint}`);
        }
      }
    }
  }
});

test('парные кадры 65 535 / 65 536 / 65 537 на сетке ответов около половины кадра (items, utf8, base64, json) и бюджетов снимка у границы — одинаковый исход с подсказкой и без, ≤ +1 страница; нет отказа там, где доставляет точный путь', () => {
  for (const max of [65_535, 65_536, 65_537]) {
    for (const id of [7, UUID_ID, '\u0001'.repeat(128)]) {                           // последний — запас худшего id равен нулю: точный путь вмещает на 769 Б больше консервативного
      for (const mode of ['items', 'utf8', 'base64', 'json']) {
        for (const factor of [0.505, 0.55, 0.9]) {
          const [value, meta] = dataFor(mode, max, factor);
          const exact = deliver(value, meta, framed({ max, id }));
          const third = deliver(value, meta, framed({ max, id, hint: 'none' }));
          const label = `${mode}/${max}/${typeof id}/${factor}`;
          assert.deepEqual(assemble(third.pages), value, label);
          assert.ok(third.pages.length >= exact.pages.length && third.pages.length <= exact.pages.length + 1, `${label}: ${third.pages.length} против ${exact.pages.length}`);
        }
      }
    }
  }
});

test('тесный бюджет снимка у большого кадра: ответ чуть больше половины кадра 200 000 Б и бюджет на пару записей индекса сверх точного плана — без подсказки доставка как с подсказкой (план повторяется с калиброванным запасом)', () => {
  for (const id of [7, UUID_ID]) {
    const text = 'a'.repeat(100_500);                                                // 2 страницы по кадру 200 000: целиком (две копии) не помещается
    const exact = deliver(text, { rootEncoding: 'utf8' }, framed({ max: 200_000, id }), 1 << 30);
    assert.equal(exact.pages.length, 2);
    for (const extra of [0, 16, 335, 400]) {
      const budget = 100_500 + 335 + extra;                                          // данные + служебные байты снимка + две записи индекса
      let exactOk = true;
      try { deliver(text, { rootEncoding: 'utf8' }, framed({ max: 200_000, id }), budget); } catch (e) { exactOk = false; assert.equal((e as KernelError).code, 'snapshot_limit'); }
      if (!exactOk) continue;                                                        // точный путь тоже отказывает — сравнивать нечего
      const third = deliver(text, { rootEncoding: 'utf8' }, framed({ max: 200_000, id, hint: 'none' }), budget);
      assert.deepEqual(assemble(third.pages), text, `запас ${extra}/${typeof id}`);
      assert.ok(third.pages.length <= 3);
    }
  }
});

