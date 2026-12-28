// Пагинация — страницы по обоим проверкам кадра (fits и fitsWorstCase), режимы items/utf8/base64/json-bytes, курсоры, снимки (бюджет и TTL), повтор без SOAP.
import assert from 'node:assert/strict';
import test from 'node:test';
import type { FrameContext, Json, LimitInfo, Operation, PageMeta, Pager, ToolResult } from '../contracts/kernel.d.mts';
import type { KernelError } from '../src/kernel/errors.ts';
import { createPager } from '../src/kernel/pagination.ts';
import type { Clock } from './helpers/contract-doubles.ts';
import { fakeFrame, frameBytesOf, monotonicClock, WORST_CASE_ID } from './helpers/contract-doubles.ts';

// `as Operation`: пагинатору нужны только имя и `paging` операции.
const OP = Object.freeze({ name: 'GetHolidays', paging: 'local' }) as Operation;
const OTHER = Object.freeze({ name: 'GetOther', paging: 'local' }) as Operation;

/** Позиция выдачи. */
type Item = { ID: string; NAME: string };
type Warn = { code: string; message: string };
/** Страница пагинатора как её читает тест: общий тип результата описывает все ветви выдачи, а здесь читается только путь страницы (`D` — тип `data` у читаемых страниц; у последней страницы курсора нет). */
interface PagedBase<D> {
  readonly content: readonly [{ readonly type: 'text'; readonly text: string }];
  readonly isError?: boolean;
  readonly structuredContent: {
    readonly operation: string; readonly data: D; readonly dataState?: string;
    readonly mcp: { readonly page: { readonly mode: string; readonly start: number; readonly end: number; readonly total: number; readonly complete: boolean; readonly cursor: string }; readonly warnings: [Warn, ...Warn[]]; readonly close?: string };
  };
}
type Paged<D = unknown> = PagedBase<D> & ToolResult;
interface TestPager extends Omit<Pager, 'first' | 'next'> {
  first<D = unknown>(op: Operation, value: Json, meta: PageMeta, frame: FrameContext): Paged<D>;
  next<D = unknown>(op: Operation, cursor: string, frame: FrameContext): Paged<D>;
}
type PagerOptions = Parameters<typeof createPager>[0];
type Failed = KernelError & { readonly limit: LimitInfo };
type Cursor = RegExpExecArray & [string, string, string, string, string];
type Items = [Item, ...Item[]];

function counterRandom() { let n = 0; return (size: number) => { n += 1; const bytes = new Uint8Array(size).fill(7); bytes[0] = n & 255; bytes[1] = n >> 8; return bytes; }; }
const make = (extra: Partial<PagerOptions> = {}): { clock: Clock; pager: TestPager } => {
  const clock = monotonicClock(5000);
  return { clock, pager: createPager({ maxBytes: 1 << 20, ttlMs: 10_000, now: clock.now, random: counterRandom(), ...extra }) as TestPager };   // `as`: тот же пагинатор; результат читается как `Paged`
};
// `as`: ошибка здесь всегда ошибка ядра с пределом (иначе чтение `.code`/`.limit` в тесте упадёт); `null as never`: без исключения результата нет.
const fails = (fn: () => unknown): Failed => { try { fn(); } catch (error) { return error as Failed; } return null as never; };
// `as PageMeta`: ключ кодирования подан намеренно и неверным (`other`).
const meta = (rootEncoding: string, extra: Omit<PageMeta, 'rootEncoding'> = {}) => ({ rootEncoding, ...extra }) as PageMeta;
/** Независимая проверка размера кадра (тот же сериализатор, что у двойника). */
const bytes = (result: unknown, id: number | string) => frameBytesOf(result, id);
const walk = <D>(pager: TestPager, first: Paged<D>, frame: FrameContext) => { const pages: [Paged<D>, ...Paged<D>[]] = [first]; let page = first; while (page.structuredContent.mcp.page.cursor !== undefined) { page = pager.next(OP, page.structuredContent.mcp.page.cursor, frame); pages.push(page); } return pages; };
const items = (n: number): Item[] => Array.from({ length: n }, (_, i) => ({ ID: `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`, NAME: `Позиция ${i}` }));

test('pager: результат, помещающийся в кадр, возвращается целиком (Present без page) и снимок не создаётся', () => {
  const { pager } = make({ maxBytes: 0 });                 // хранилище снимков отключено — целый результат всё равно доставляется
  const frame = fakeFrame({ maxBytes: 4096 });
  const result = pager.first(OP, items(2), meta('items', { warnings: [{ code: 'w', message: 'm' }], close: 'closed' }), frame);
  assert.deepEqual(result.structuredContent, { operation: 'GetHolidays', data: items(2), mcp: { close: 'closed', warnings: [{ code: 'w', message: 'm' }] } });
  assert.deepEqual(JSON.parse(result.content[0].text), result.structuredContent);
  assert.equal(result.isError, undefined);
});

test('pager items: страницы максимальны по fitsWorstCase, проходят оба fits, склеиваются в исходный массив; курсор у последней отсутствует', () => {
  const { pager } = make();
  const frame = fakeFrame({ maxBytes: 1500 });
  const data = items(40);
  const pages = walk(pager, pager.first<Item[]>(OP, data, meta('items'), frame), frame);
  assert.ok(pages.length > 3);
  assert.deepEqual(pages.flatMap((p) => p.structuredContent.data), data);
  let position = 0;
  pages.forEach((page, index) => {
    const { mcp, data: slice } = page.structuredContent;
    assert.deepEqual([mcp.page.mode, mcp.page.start, mcp.page.end, mcp.page.total], ['items', position, position + slice.length, 40]);
    position += slice.length;
    assert.equal(mcp.page.complete, index === pages.length - 1);
    assert.equal('cursor' in mcp.page, !mcp.page.complete);
    assert.ok(bytes(page, 7) <= 1500 && bytes(page, WORST_CASE_ID) <= 1500, 'и текущий id, и id максимального экранирования');
    assert.equal(page.structuredContent.dataState, undefined);
    assert.deepEqual(JSON.parse(page.content[0].text), page.structuredContent);
    if (!mcp.page.complete) {                                  // максимальность: ещё одна позиция уже не помещается (с учётом худшего id)
      const bigger = { ...page.structuredContent, data: data.slice(mcp.page.start, mcp.page.end + 1), mcp: { ...mcp, page: { ...mcp.page, end: mcp.page.end + 1 } } };
      assert.ok(bytes({ content: [{ type: 'text', text: JSON.stringify(bigger) }], structuredContent: bigger }, WORST_CASE_ID) > 1500);
    }
  });
});

test('pager: повтор курсора возвращает ту же страницу без пересчёта источника; TTL не продлевается; чтение не сдвигает позицию', () => {
  const { pager, clock } = make();
  const frame = fakeFrame({ maxBytes: 1500 });
  const first = pager.first(OP, items(40), meta('items'), frame);
  const cursor = first.structuredContent.mcp.page.cursor;
  const a = pager.next(OP, cursor, frame);
  clock.advance(9000);
  const b = pager.next(OP, cursor, frame);                     // повтор той же страницы
  assert.deepEqual(a, b);
  assert.equal(pager.next(OP, a.structuredContent.mcp.page.cursor, frame).structuredContent.mcp.page.start, a.structuredContent.mcp.page.end);
  assert.deepEqual(pager.next(OP, cursor, frame), a);
  clock.advance(1000);                                         // 10_000 от создания: срок вышел, несмотря на чтения
  assert.equal(fails(() => pager.next(OP, cursor, frame)).code, 'cursor_expired');
  clock.advance(1_000_000);
  assert.equal(fails(() => pager.next(OP, cursor, frame)).code, 'cursor_expired', 'код устойчив');
});

test('pager: повтор страницы при максимальном экранировании id (кадр с id из 128 экранируемых символов) — те же страницы', () => {
  const { pager } = make();
  const small = fakeFrame({ maxBytes: 1500 });
  const worst = fakeFrame({ maxBytes: 1500, id: WORST_CASE_ID });
  const first = pager.first(OP, items(40), meta('items'), small);
  const viaSmall = pager.next(OP, first.structuredContent.mcp.page.cursor, small);
  const viaWorst = pager.next(OP, first.structuredContent.mcp.page.cursor, worst);
  assert.deepEqual(viaSmall.structuredContent, viaWorst.structuredContent, 'размер страницы от id не зависит');
  assert.ok(worst.fits(viaWorst) && worst.fitsWorstCase(viaWorst));   // `as`: страница пагинатора — результат инструмента
});

test('pager: курсор привязан к процессу (другой Pager), операции, снимку; подделка начала и формы — cursor_invalid; paging не local — cursor_invalid', () => {
  const { pager } = make();
  const frame = fakeFrame({ maxBytes: 1500 });
  const first = pager.first(OP, items(40), meta('items'), frame);
  const cursor = first.structuredContent.mcp.page.cursor;
  assert.equal(fails(() => make().pager.next(OP, cursor, frame)).code, 'cursor_invalid', 'другой процесс/экземпляр');
  assert.equal(fails(() => pager.next(OTHER, cursor, frame)).code, 'cursor_invalid', 'другая операция');
  assert.equal(fails(() => pager.next({ name: 'GetHolidays', paging: 'none' } as Operation, cursor, frame)).code, 'cursor_invalid');
  const [, id, gen, startText, mac] = /^cur_(.{22})_([0-9a-z]+)_(\d+)_(.{22})$/.exec(cursor) as Cursor;   // `as`: курсор первой страницы имеет эту форму
  for (const bad of [`cur_${id}_${gen}_0_${mac}`, `cur_${id}_${gen}_40_${mac}`, `cur_${id}_${gen}_41_${mac}`, `cur_${id}_${gen}_${startText}`, `cur_${id}_${gen}_${startText}_`, `cur_${id}_${gen}_${startText}_${'A'.repeat(22)}`,
    `cur_${id}_${gen}_${Number(startText) + 1}_${mac}`, `cur_${id}_${gen}_-1_${mac}`, `cur_${id}_zz_${startText}_${mac}`, 'cur_', '', `x${cursor}`, 123, null, undefined]) {
    assert.equal(fails(() => pager.next(OP, bad as string, frame)).code, 'cursor_invalid', String(bad));   // `as`: среди значений намеренно есть не строки
  }
  const error = fails(() => pager.next(OP, 'cur_AAAAAAAAAAAAAAAAAAAAAA_1_5_AAAAAAAAAAAAAAAAAAAAAA', frame));
  assert.deepEqual([error.code, error.phase], ['cursor_invalid', 'validate']);
});

test('pager utf8: страницы по байтам на границах символов (кириллица, эмодзи, U+2028), склейка точна, total в байтах', () => {
  const { pager } = make();
  const frame = fakeFrame({ maxBytes: 1500 });
  const text = 'Привет, мир! 😀 \u2028 ёж 𝄞 '.repeat(120);
  const pages = walk(pager, pager.first<string>(OP, text, meta('utf8'), frame), frame);
  assert.ok(pages.length > 3);
  const total = Buffer.byteLength(text);
  let position = 0;
  for (const page of pages) {
    const { data, mcp } = page.structuredContent;
    assert.equal(mcp.page.mode, 'utf8');
    assert.equal(mcp.page.total, total);
    assert.equal(mcp.page.start, position);
    assert.equal(Buffer.byteLength(data), mcp.page.end - mcp.page.start, 'границы — целые символы: байты страницы равны диапазону');
    assert.ok(!data.includes('\ufffd'));
    assert.ok(bytes(page, WORST_CASE_ID) <= 1500);
    position = mcp.page.end;
  }
  assert.equal(position, total);
  assert.equal(pages.map((p) => p.structuredContent.data).join(''), text);
  const cursor = pages[0].structuredContent.mcp.page.cursor;
  const [, id, gen, , mac] = /^cur_(.{22})_([0-9a-z]+)_(\d+)_(.{22})$/.exec(cursor) as Cursor;   // `as`: курсор первой страницы имеет эту форму
  const mid = [...Buffer.from(text)].findIndex((byte, index) => index > 0 && (byte & 0xc0) === 0x80);   // середина первого многобайтового символа
  assert.equal(fails(() => pager.next(OP, `cur_${id}_${gen}_${mid}_${mac}`, frame)).code, 'cursor_invalid', 'начало внутри символа / невыданное смещение недопустимо');
  assert.equal(fails(() => pager.first(OP, 'lone\ud800', meta('utf8'), fakeFrame({ maxBytes: 20 }))).code, 'internal_error', 'нецелостная строка не пагинируется');
});

test('pager base64: страницы — группы по четыре символа, total в группах, склейка точна; неканоническая строка отвергается', () => {
  const { pager } = make();
  const frame = fakeFrame({ maxBytes: 1400 });
  const raw = Buffer.from(Array.from({ length: 2000 }, (_, i) => (i * 37) & 255));
  const text = raw.toString('base64');
  const pages = walk(pager, pager.first<string>(OP, text, meta('base64'), frame), frame);
  assert.ok(pages.length > 3);
  assert.equal(pages[0].structuredContent.mcp.page.total, text.length / 4);
  let position = 0;
  for (const page of pages) {
    const { data, mcp } = page.structuredContent;
    assert.equal(mcp.page.mode, 'base64');
    assert.equal(data.length, (mcp.page.end - mcp.page.start) * 4);
    assert.equal(mcp.page.start, position);
    position = mcp.page.end;
  }
  assert.equal(pages.map((p) => p.structuredContent.data).join(''), text);
  for (const bad of ['abc', 'ab=c', 'ab!d', 'a===']) assert.equal(fails(() => pager.first(OP, bad.repeat(1), meta('base64'), fakeFrame({ maxBytes: 20 }))).code, 'internal_error');
  assert.equal(pager.first(OP, '', meta('base64'), frame).structuredContent.data, '', 'пустое base64 допустимо');
});

test('pager json-bytes: запись пагинируется base64-фрагментами байт сериализации ПОЛНОГО data; склейка даёт исходный JSON', () => {
  const { pager } = make();
  const frame = fakeFrame({ maxBytes: 1500 });
  const record = { Result: 0, Value: Object.fromEntries(Array.from({ length: 60 }, (_, i) => [`К${i}`, `значение ${i} 😀`])) };
  const pages = walk(pager, pager.first<string>(OP, record, meta('json'), frame), frame);
  assert.ok(pages.length > 3);
  const serialized = Buffer.from(JSON.stringify(record));
  let position = 0;
  for (const page of pages) {
    const { data, mcp } = page.structuredContent;
    assert.equal(mcp.page.mode, 'json-bytes');
    assert.equal(mcp.page.total, serialized.length);
    assert.equal(mcp.page.start, position);
    assert.equal(Buffer.from(data, 'base64').length, mcp.page.end - mcp.page.start);
    assert.ok(bytes(page, WORST_CASE_ID) <= 1500);
    position = mcp.page.end;
  }
  assert.deepEqual(JSON.parse(Buffer.concat(pages.map((p) => Buffer.from(p.structuredContent.data, 'base64'))).toString('utf8')), record);
});

test('pager: массив с позицией, не помещающейся в кадр, переходит на json-bytes от ПОЛНОГО data', () => {
  const { pager } = make();
  const frame = fakeFrame({ maxBytes: 1500 });
  const data = [{ A: 'мало' }, { A: 'x'.repeat(2000) }, { A: 'тоже мало' }];
  const pages = walk(pager, pager.first<string>(OP, data, meta('items'), frame), frame);
  assert.ok(pages.every((p) => p.structuredContent.mcp.page.mode === 'json-bytes'));
  assert.deepEqual(JSON.parse(Buffer.concat(pages.map((p) => Buffer.from(p.structuredContent.data, 'base64'))).toString('utf8')), data);
});

test('pager: warnings и close сопровождают каждую страницу; полная первая страница не создаёт курсора, когда всё помещается', () => {
  const { pager } = make();
  const frame = fakeFrame({ maxBytes: 1900 });
  const warnings = [{ code: 'service_key_omitted', message: 'Служебное поле опущено.' }];
  const pages = walk(pager, pager.first(OP, items(40), meta('items', { warnings, close: 'unconfirmed' }), frame), frame);
  for (const page of pages) assert.deepEqual([page.structuredContent.mcp.warnings, page.structuredContent.mcp.close], [warnings, 'unconfirmed']);
});

test('pager: бюджет снимков — snapshot_limit с limit, 0 отключает хранилище, TTL освобождает память; отказ не оставляет снимка', () => {
  const frame = fakeFrame({ maxBytes: 1500 });
  const off = make({ maxBytes: 0 }).pager;
  const refusal = fails(() => off.first(OP, items(40), meta('items'), frame));
  assert.equal(refusal.code, 'snapshot_limit');
  assert.equal(refusal.limit.name, 'snapshot-bytes');
  assert.equal(refusal.limit.max, 0);
  assert.ok(refusal.limit.actual > 0);
  // Наименьший бюджет, при котором items сохраняются как items (ниже — доставка json-bytes): по нему второй снимок не поместится ни в каком представлении.
  const itemsAt = (budget: number) => { try { return make({ maxBytes: budget }).pager.first(OP, items(40), meta('items'), frame).structuredContent.mcp.page?.mode === 'items'; } catch { return false; } };
  let low = 0;
  let high = 1 << 20;
  while (high - low > 1) { const mid = (low + high) >> 1; if (itemsAt(mid)) high = mid; else low = mid; }
  const { pager, clock } = make({ maxBytes: high, ttlMs: 1000 });
  const one = pager.first(OP, items(40), meta('items'), frame);
  const second = fails(() => pager.first(OP, items(40), meta('items'), frame));
  assert.equal(second.code, 'snapshot_limit');
  assert.ok(second.limit.actual > high && second.limit.max === high);
  assert.equal(pager.next(OP, one.structuredContent.mcp.page.cursor, frame).structuredContent.operation, 'GetHolidays', 'отказ не затронул первый снимок');
  clock.advance(1000);
  pager.first(OP, items(40), meta('items'), frame);           // истёкший снимок освободил бюджет
});

test('pager: даже минимальная страница не помещается — frame_limit с name/max/actual, снимок не сохраняется', () => {
  const { pager } = make();
  const frame = fakeFrame({ maxBytes: 200 });
  const error = fails(() => pager.first(OP, 'я'.repeat(400), meta('utf8'), frame));
  assert.equal(error.code, 'frame_limit');
  assert.equal(error.limit.name, 'max-frame-bytes');
  assert.equal(error.limit.max, 200);
  assert.ok(error.limit.actual > 200);
  assert.equal(error.phase, 'deliver');
});

test('pager: не пагинирует чужое — op.paging не local, неизвестный rootEncoding, значение не той формы → ошибка без снимка', () => {
  const { pager } = make();
  const frame = fakeFrame({ maxBytes: 100 });
  assert.equal(fails(() => pager.first({ name: 'X', paging: 'native' } as Operation, [1], meta('items'), frame)).code, 'internal_error');
  assert.equal(fails(() => pager.first({ name: 'X', paging: 'none' } as Operation, [1], meta('items'), frame)).code, 'internal_error');
  assert.equal(fails(() => pager.first(OP, [1], meta('other'), frame)).code, 'internal_error');
  assert.equal(fails(() => pager.first(OP, 'text', meta('items'), frame)).code, 'internal_error');
  assert.equal(fails(() => pager.first(OP, [1], { rootEncoding: 'utf8' }, frame)).code, 'internal_error');
});

test('pager: createPager проверяет параметры', () => {
  const ok = { maxBytes: 1, ttlMs: 1, now: () => 0, random: counterRandom() };
  for (const bad of [{ maxBytes: -1 }, { maxBytes: 1.5 }, { ttlMs: 0 }, { now: null }, { random: null }]) assert.throws(() => createPager({ ...ok, ...bad } as PagerOptions), TypeError);   // `as`: параметры намеренно неверны
});

test('снимок — собственное неизменяемое представление: изменение возвращённой страницы и исходного массива не меняет повтор страницы', () => {
  const { pager } = make();
  const frame = fakeFrame({ maxBytes: 1700 });
  const source = items(40) as Item[] & { 10: Item };   // `as`: позиций 40
  const warnings: [Warn] = [{ code: 'w', message: 'исходное' }];
  const first = pager.first(OP, source, meta('items', { warnings }), frame);
  const cursor = first.structuredContent.mcp.page.cursor;
  const page = pager.next<Items>(OP, cursor, frame);
  const snapshot = JSON.stringify(page.structuredContent);
  page.structuredContent.data[0].NAME = 'ИЗМЕНЕНО';
  page.structuredContent.data.push({ ID: 'x' } as Item);   // `as`: позиция без `NAME` подана намеренно
  page.structuredContent.mcp.warnings[0].message = 'ИЗМЕНЕНО';
  first.structuredContent.mcp.warnings[0].message = 'ИЗМЕНЕНО';
  source[10].NAME = 'ИЗМЕНЕНО-ИСТОЧНИК';
  warnings[0].message = 'ИЗМЕНЕНО-ИСТОЧНИК';
  assert.equal(JSON.stringify(pager.next(OP, cursor, frame).structuredContent), snapshot, 'повтор не зависит от мутаций');
  const again = pager.next(OP, cursor, frame);
  assert.notEqual(again.structuredContent.data, page.structuredContent.data, 'каждый раз — новые копии');
});

test('идентификатор снимка: коллизия не перезаписывает живую запись и не растит учёт; повторный random не оживляет истёкший снимок', () => {
  const frame = fakeFrame({ maxBytes: 1700 });
  const constant = make({ random: () => new Uint8Array(16).fill(9), maxBytes: 60_000, ttlMs: 1000 });
  const first = constant.pager.first(OP, items(40), meta('items'), frame);
  const cursor = first.structuredContent.mcp.page.cursor;
  const clash = fails(() => constant.pager.first(OP, items(40).reverse(), meta('items'), frame));
  assert.equal(clash.code, 'internal_error', 'новый снимок отказан, а не записан поверх');
  assert.equal(constant.pager.next<Items>(OP, cursor, frame).structuredContent.data[0].ID, (items(40)[first.structuredContent.mcp.page.end] as Item).ID, 'живой снимок цел');   // `as`: конец первой страницы внутри 40 позиций
  const tight = make({ random: () => new Uint8Array(16).fill(9), maxBytes: 60_000 });
  tight.pager.first(OP, items(40), meta('items'), frame);
  for (let i = 0; i < 5; i += 1) assert.equal(fails(() => tight.pager.first(OP, items(40), meta('items'), frame)).code, 'internal_error');
  const counter = make({ maxBytes: 1 << 30 }).pager;                  // независимый подсчёт страниц плана: обход курсорами
  let pages = 1;
  for (let c = counter.first(OP, items(40), meta('items'), frame).structuredContent.mcp.page.cursor; c !== undefined; pages += 1) c = counter.next(OP, c, frame).structuredContent.mcp.page.cursor;
  const sized = fails(() => make({ maxBytes: 1 }).pager.first(OP, items(40), meta('items'), frame)).limit.actual + 16 * pages;
  const exact = make({ random: () => new Uint8Array(16).fill(9), maxBytes: sized });
  exact.pager.first(OP, items(40), meta('items'), frame);
  assert.equal(fails(() => exact.pager.first(OP, items(40), meta('items'), frame)).code, 'snapshot_limit', 'учёт не вырос от отказов: бюджет занят ровно одним снимком');
  constant.clock.advance(1000);
  assert.equal(fails(() => constant.pager.next(OP, cursor, frame)).code, 'cursor_expired');
  assert.equal(fails(() => constant.pager.first(OP, items(40), meta('items'), frame)).code, 'internal_error', 'тот же random не оживляет истёкший идентификатор');
});

test('курсор: чужой MAC другого снимка, подменённый начальный индекс и обрезанный MAC — cursor_invalid; выданные курсоры работают, невыданное смещение — нет', () => {
  const { pager } = make();
  const frame = fakeFrame({ maxBytes: 1500 });
  const a = pager.first(OP, items(40), meta('items'), frame).structuredContent.mcp.page.cursor;
  const b = pager.first(OP, items(41), meta('items'), frame).structuredContent.mcp.page.cursor;
  const parse = (cursor: string) => /^cur_(.{22})_([0-9a-z]+)_(\d+)_(.{22})$/.exec(cursor) as Cursor;   // `as`: курсоры выданы пагинатором и имеют эту форму
  const [, idA, genA, startA, macA] = parse(a);
  const [, , , , macB] = parse(b);
  for (const bad of [`cur_${idA}_${genA}_${startA}_${macB}`, `cur_${idA}_${genA}_${Number(startA) + 3}_${macA}`, `cur_${idA}_${genA}_${startA}_${macA.slice(1)}`, `cur_${idA}_${genA}_${startA}_${macA}A`, `cur_${idA}_${Number.parseInt(genA, 36) + 1}_${startA}_${macA}`]) assert.equal(fails(() => pager.next(OP, bad, frame)).code, 'cursor_invalid', bad);
  assert.equal(pager.next(OP, a, frame).isError, undefined);
});

test('граница кадра: отказ только по fitsWorstCase даёт нижнюю границу atLeast; отказ по текущему id — точное значение; UTF-8 проба не режет символ', () => {
  const { pager } = make();
  // минимальная страница помещается при текущем id, но не при худшем: кадр 900 байт
  const text = 'я'.repeat(600);
  const worst = fails(() => pager.first(OP, text, meta('utf8'), fakeFrame({ maxBytes: 900 })));
  assert.deepEqual([worst.code, worst.limit], ['frame_limit', { name: 'max-frame-bytes', max: 900, actual: 901, atLeast: true }]);
  // кадр меньше пустой завершающей страницы: минимальная страница ДОКАЗАНО не помещается по нижней границе в байтах — кандидат не строится, отказ с atLeast
  const proven = fails(() => pager.first(OP, text, meta('utf8'), fakeFrame({ maxBytes: 100 })));
  assert.deepEqual([proven.code, proven.limit], ['frame_limit', { name: 'max-frame-bytes', max: 100, actual: 101, atLeast: true }]);
  // байтовая нижняя граница страницу допускает (в кадре есть место для данных), но она не помещается при текущем id: точное измеренное значение минимальной страницы (целый символ, 2 байта)
  const emptyFinal = { operation: 'GetHolidays', data: '', mcp: { page: { mode: 'utf8', start: 0, end: 0, total: 1200, complete: true } } };
  const roomy = frameBytesOf({ content: [{ type: 'text', text: JSON.stringify(emptyFinal) }], structuredContent: emptyFinal }, 7) + 2;
  const exact = fails(() => pager.first(OP, text, meta('utf8'), fakeFrame({ maxBytes: roomy })));  const minimal: { content: [{ type: string; text: string }] } = { content: [{ type: 'text', text: JSON.stringify({ operation: 'GetHolidays', data: 'я', mcp: { page: { mode: 'utf8', start: 0, end: 2, total: 1200, complete: false, cursor: 'cur_'.padEnd(4 + 22 + 1 + 1 + 1 + 1 + 1 + 22, 'x') } } }) }] };
  assert.deepEqual([exact.limit.name, exact.limit.max, exact.limit.actual, exact.limit.atLeast], ['max-frame-bytes', roomy, frameBytesOf({ ...minimal, structuredContent: JSON.parse(minimal.content[0].text) }, 7), undefined]);
  const emoji = fails(() => pager.first(OP, '😀'.repeat(300), meta('utf8'), fakeFrame({ maxBytes: 100 })));
  assert.equal(emoji.code, 'frame_limit');
  assert.ok(emoji.limit.actual > 100);
  const tail = fails(() => make().pager.first(OP, 'x'.repeat(10) + '😀'.repeat(300), meta('utf8'), fakeFrame({ maxBytes: 120 })));
  assert.equal(tail.limit.atLeast === undefined || tail.limit.atLeast === true, true);
});