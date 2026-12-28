// Регрессии пагинатора: предел страниц items, единый потолок вызовов, диагностика отказа без обхода байтовой отсечки. Всё ограничивается СЧЁТЧИКАМИ измерителя (вызовы и байты данных), а не секундами.
import assert from 'node:assert/strict';
import test from 'node:test';
import type { FrameContext, FrameLimitProbe, Json, LimitInfo, Operation, Page, PageMeta, Pager, ToolResult } from '../contracts/kernel.d.mts';
import type { KernelError } from '../src/kernel/errors.ts';
import { createPager } from '../src/kernel/pagination.ts';
import { createFrameContext } from '../src/kernel/shared.ts';
import { fakeFrame, frameBytesOf, monotonicClock, WORST_CASE_ID } from './helpers/contract-doubles.ts';

/** Успешная выдача (без `isError`) и её тело: у ветвей, кроме фрагмента, `mcp.page` отсутствует. */
type Delivered = Extract<ToolResult, { readonly isError?: never }>;
type Content = Delivered['structuredContent'];
type FrameFailure = KernelError & { readonly limit: LimitInfo };

const planOp = { name: 'GetHolidays', paging: 'local' } as Operation;   // `as`: пагинатору нужны только имя и режим; остальные поля операции в сценариях не читаются
const pagerOf = (maxBytes: number) => { const clock = monotonicClock(1000); return createPager({ maxBytes, ttlMs: 1_000_000, now: clock.now, random: (n) => { const b = new Uint8Array(n); for (let i = 0; i < n; i += 1) b[i] = (i * 7 + 3) & 255; return b; } }); };
const jsonLen = (data: unknown) => (typeof data === 'string' ? data.length : JSON.stringify(data).length);
/** Потолок вызовов по формуле шапки pagination.ts, выведенной независимо: 1024 + 12 × (4096 + B / 128), B — ИСХОДНЫЙ размер данных ответа в байтах. */
const callsLimit = (bytes: number) => 1024 + 12 * (4096 + Math.ceil(bytes / 128));
const attempt = (pager: Pager, data: Json, meta: PageMeta, frame: FrameContext): { result: ToolResult; error?: undefined } | { error: KernelError; result?: undefined } => { try { return { result: pager.first(planOp, data, meta, frame) }; } catch (error) { return { error } as { error: KernelError }; } };   // `as`: пагинатор бросает только ошибки ядра
/** Кадр-счётчик: вызовы измерителя и байты данных, переданные ему (кроме первой пробы first() «помещается ли ответ целиком», длина которого — `wholeLength`). */
function counting(frame: FrameContext, wholeLength: number) {
  const stats = { calls: 0, units: 0, widest: 0 };
  // `as` в `note`: `data` есть не у всех ветвей выдачи, у пробы предела кадра его нет.
  const note = (result: ToolResult | FrameLimitProbe) => { const length = jsonLen((result.structuredContent as { readonly data?: unknown } | undefined)?.data ?? ''); stats.calls += 1; stats.units += length; if (length !== wholeLength) stats.widest = Math.max(stats.widest, length); };
  return { stats, measure: (r: ToolResult | FrameLimitProbe) => { note(r); return frame.measure(r); }, fits: (r: ToolResult) => { note(r); return frame.fits(r); }, fitsWorstCase: (r: ToolResult) => { note(r); return frame.fitsWorstCase(r); } };
}
/** Независимый обход по курсорам: каждая страница в кадре при текущем и худшем id; данные собираются заново. */
function walk(pager: Pager, first: Delivered, frame: FrameContext, max: number): [Content, ...Content[]] {
  const pages: Content[] = [];
  for (let page = first; ;) {
    assert.ok(frameBytesOf(page, 7) <= max && (page.structuredContent.mcp.page === undefined || frameBytesOf(page, WORST_CASE_ID) <= max), `страница ${pages.length} в кадре`);
    pages.push(page.structuredContent);
    const cursor = page.structuredContent.mcp.page?.cursor;
    if (cursor === undefined) return pages as [Content, ...Content[]];   // `as`: обход начинается с первой страницы, массив не пуст
    page = pager.next(planOp, cursor, frame) as Delivered;   // `as`: продолжение успешной выдачи по курсору — тоже успешная выдача
  }
}
const fromJsonBytes = (pages: readonly Content[]) => JSON.parse(Buffer.concat(pages.map((page) => Buffer.from(page.data as string, 'base64'))).toString('utf8'));   // `as string`: в режиме json-bytes `data` каждой страницы — строка base64

// ───────── превышение предела страниц items не завершает перебор ─────────
test('предел страниц items: массив ≈556 КБ с одной непомещающейся позицией, кадр 4096 Б, бюджет 16 МиБ, допустимые warnings: items упирается в предел страниц, json-bytes доставляет (7 тыс. страниц) вместо frame_limit', () => {
  const items = [...Array.from({ length: 5350 }, (_, i) => `a${i}`.padEnd(100, 'x')), 'B'.repeat(5000)];
  const bytes = JSON.stringify(items).length;
  const warnings = Array.from({ length: 2 }, (_, i) => ({ code: `w${i}`, message: 'я'.repeat(308) }));
  const frame = counting(fakeFrame({ maxBytes: 4096 }), bytes);
  const pager = pagerOf(16 << 20);
  const { error, result } = attempt(pager, items, { rootEncoding: 'items', warnings }, frame);
  assert.ok(error === undefined, `отказ ${error?.code}`);
  const pages = walk(pager, result as Delivered, fakeFrame({ maxBytes: 4096 }), 4096);   // `as`: отказа нет (проверено выше), значит выдача успешна
  assert.equal((pages[0].mcp.page as Page).mode, 'json-bytes');   // `as`: первая страница фрагмента несёт `page`
  assert.deepEqual(fromJsonBytes(pages), items);
  assert.ok(pages.length > 4096 + Math.ceil(bytes / 256), `страниц ${pages.length}: больше предела items прежней формулы — сценарий действительно пересекает предел страниц`);
  assert.ok(frame.stats.calls <= callsLimit(bytes), `вызовов ${frame.stats.calls} при потолке ${callsLimit(bytes)}`);
});

test('предел страниц items: патологический ответ (512 КиБ при warnings, страницы 1–2 байта) по-прежнему отказывает — обе попытки укладываются в ОДИН потолок', () => {
  const items = Array.from({ length: 6000 }, (_, i) => `item-${i}`.padEnd(80, '.'));
  const bytes = JSON.stringify(items).length;
  const frame = counting(fakeFrame({ maxBytes: 4096 }), bytes);
  const { error, result } = attempt(pagerOf(16 << 20), items, { rootEncoding: 'items', warnings: Array.from({ length: 2 }, (_, i) => ({ code: `w${i}`, message: 'я'.repeat(330) })) }, frame) as { error: FrameFailure; result?: undefined };   // `as`: сценарий ждёт отказ `frame_limit`, у него есть `limit`
  assert.ok(result === undefined);
  assert.equal(error?.code, 'frame_limit');
  assert.deepEqual([error.limit.name, error.limit.atLeast], ['max-frame-bytes', true]);
  assert.ok(frame.stats.calls <= callsLimit(bytes), `вызовов ${frame.stats.calls} при потолке ${callsLimit(bytes)}`);
});

// ───────── потолок фиксирован по исходным данным ─────────
test('потолок вызовов вычислен ОДИН раз по исходному размеру ответа: при переходе items → json-bytes расширение base64 — расход, а не прибавка (счётчик достигает потолка и не превышает его)', () => {
  // Ёмкость страницы зависит от чётности её начала (подсказка размера всегда неверна): обе попытки (items, затем json-bytes) упираются в предел работы.
  // Первая позиция не помещается ни в какую страницу items (доказано без пробы), поэтому ВСЮ работу делает вторая попытка — json-bytes с расширением base64.
  const items = ['B'.repeat(5000), ...Array.from({ length: 131_072 }, (_, i) => 'a'.padEnd(1 + (i % 3), 'b'))];
  const bytes = JSON.stringify(items).length;
  // `as`: у проб без `page` (целый ответ) `start` нет: `undefined % 2` даёт NaN, ветвь 0.
  const pad = (result: ToolResult | FrameLimitProbe) => ((result.structuredContent as { readonly mcp: { readonly page: { readonly start: number } } })?.mcp?.page?.start % 2 === 1 ? 60 : 0);
  const stats = { calls: 0 };
  const frame = createFrameContext({
    measure: (r) => { stats.calls += 1; return { actual: frameBytesOf(r, 7) + pad(r), max: 1500 }; },
    fitsWorstCase: (r) => { stats.calls += 1; return frameBytesOf(r, WORST_CASE_ID) + pad(r) <= 1500; },
  });
  // Бюджет 64 МиБ: представление items (цена дерева) в него помещается, и ОБЕ попытки доходят до планирования.
  const { error, result } = attempt(pagerOf(64 << 20), items, { rootEncoding: 'items' }, frame);
  assert.ok(result === undefined);
  assert.equal(error?.code, 'frame_limit');
  const limit = callsLimit(bytes);
  assert.equal(limit, 1024 + 12 * (4096 + Math.ceil(bytes / 128)));
  const probeWhole = 1;                                          // первая проба first() «помещается ли ответ целиком» не относится к плану и вне его счёта
  assert.ok(stats.calls <= limit + probeWhole, `вызовов ${stats.calls} при потолке ${limit} + 1 (до исправления потолок json-bytes рос по длине base64)`);
  assert.ok(stats.calls >= limit - 8 + probeWhole, `вызовов ${stats.calls}: сценарий исчерпывает потолок (иначе регрессия ничего не доказывает)`);
});

// ───────── диагностика не обходит байтовую отсечку ─────────
const withHugeTail = () => [...Array.from({ length: 20 }, (_, i) => `s${i}`), 'H'.repeat(100_000)];
const emptyFinalBytes = (id: number | string) => { const page = { operation: 'GetHolidays', data: [], mcp: { page: { mode: 'items', start: 0, end: 0, total: 21, complete: true } } }; return frameBytesOf({ content: [{ type: 'text', text: JSON.stringify(page) }], structuredContent: page }, id); };

test('диагностика отказа: непомещающийся крупный последний элемент — отказ с atLeast БЕЗ построения и измерения кандидата: самый длинный измеренный кандидат — мелкая страница, а не 100 КБ элемент', () => {
  const items = withHugeTail();
  const tight = emptyFinalBytes(WORST_CASE_ID) + 200;           // на данные при худшем id — 200 байт: мелкие позиции помещаются, последняя — нет
  const frame = counting(fakeFrame({ maxBytes: tight }), JSON.stringify(items).length);
  const { error, result } = attempt(pagerOf(16 << 20), items, { rootEncoding: 'items' }, frame) as { error: FrameFailure; result?: undefined };   // `as`: сценарий ждёт отказ `frame_limit`, у него есть `limit`
  assert.ok(result === undefined);
  assert.deepEqual([error?.code, error.limit.name, error.limit.max, error.limit.atLeast], ['frame_limit', 'max-frame-bytes', tight, true]);
  assert.ok(frame.stats.widest <= 100, `самый длинный измеренный кандидат ${frame.stats.widest} Б`);        // до исправления: диагностика строила и измеряла весь элемент (100 004 Б)
});

test('диагностика отказа: когда минимальная страница прошла нижнюю границу, но не помещается, отказ несёт ИЗМЕРЕННОЕ значение (без atLeast), а вызовы диагностики идут через счёт; хвост по-прежнему не сериализуется', () => {
  const items = withHugeTail();
  const tight = emptyFinalBytes(7) + 100;                         // место для 100 байт данных при текущем id, но страница с курсором и худший id уже не помещаются
  const frame = counting(fakeFrame({ maxBytes: tight }), JSON.stringify(items).length);
  const { error, result } = attempt(pagerOf(16 << 20), items, { rootEncoding: 'items' }, frame) as { error: FrameFailure; result?: undefined };   // `as`: сценарий ждёт отказ `frame_limit`, у него есть `limit`
  assert.ok(result === undefined);
  assert.equal(error?.code, 'frame_limit');
  assert.equal(error.limit.atLeast, undefined);
  assert.ok(error.limit.actual > error.limit.max, `измерено ${error.limit.actual} при пределе ${error.limit.max}`);
  assert.ok(frame.stats.widest <= 100, `самый длинный измеренный кандидат ${frame.stats.widest} Б`);
});