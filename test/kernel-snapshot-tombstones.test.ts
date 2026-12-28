// Хранилище снимков: различие «срок снимка истёк» / «курсор неверен» для ВСЕХ очищенных снимков в пределах бюджета. Фоновая очистка (таймер простоя) освобождает все просроченные снимки разом;
// таблица «надгробий» (только идентификаторы, без содержимого) раньше держала последние 256 → после простого при более чем 256 снимках первый курсор получал `cursor_invalid` вместо `cursor_expired`.
// Решение: вместимость таблицы = max(256, бюджет снимков / минимальный учтённый размер снимка) — столько снимков не могли бы жить одновременно, значит одна пачка просроченных всегда помещается целиком;
// таблица остаётся ограниченной тем же бюджетом (память — идентификаторы, не данные), а при вытеснении древнейших (много пачек подряд) курсор честно становится `cursor_invalid`.
import assert from 'node:assert/strict';
import test from 'node:test';
import type { Operation, PageMeta } from '../contracts/kernel.d.mts';
import type { KernelError } from '../src/kernel/errors.ts';
import { createPager } from '../src/kernel/pagination.ts';
import { fakeFrame, monotonicClock } from './helpers/contract-doubles.ts';

/** Страница пагинатора в форме, которую читает файл. */
interface Paged { readonly structuredContent: { readonly mcp: { readonly page: { readonly cursor: string } } } }
const OP = Object.freeze({ name: 'GetHolidays', paging: 'local' }) as Operation;   // `as`: пагинатору нужны только имя и режим; остальные поля описания операции здесь не читаются
const META: PageMeta = { rootEncoding: 'items' };
const items = (n: number) => Array.from({ length: n }, (_, i) => ({ ID: `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`, NAME: `Позиция ${i}` }));
function counterRandom() { let n = 0; return (size: number) => { n += 1; const bytes = new Uint8Array(size).fill(7); bytes[0] = n & 255; bytes[1] = (n >> 8) & 255; bytes[2] = n >> 16; return bytes; }; }
function fakeTimers() {
  const live = new Map<number, { fn: () => void; ms: number }>();
  let next = 1;
  return { set(fn: () => void, ms: number) { const id = next++; live.set(id, { fn, ms }); return id; }, clear(id: number) { live.delete(id); }, fireAll() { for (const [id, timer] of [...live]) { live.delete(id); timer.fn(); } } };
}
const codeOf = (fn: () => unknown) => { try { fn(); return 'ok'; } catch (error) { return (error as KernelError).code; } };   // `as`: пагинатор отказывает ошибкой ядра с полем `code`

test('idle_sweep_257: более 256 снимков истекли и очищены фоновой очисткой — первый курсор каждого снимка остаётся cursor_expired', () => {
  const clock = monotonicClock(5000), timers = fakeTimers();
  const pager = createPager({ maxBytes: 1 << 26, ttlMs: 10_000, now: clock.now, random: counterRandom(), timers });
  const frame = fakeFrame({ maxBytes: 1500 });
  const cursors: string[] = [];
  for (let i = 0; i < 300; i += 1) cursors.push((pager.first(OP, items(40 + (i % 3)), META, frame) as Paged).structuredContent.mcp.page.cursor);   // `as`: успешный результат пагинатора — страница с курсором
  assert.equal(pager.retained().snapshots, 300, 'все снимки живут одновременно');
  assert.equal(codeOf(() => pager.next(OP, cursors[0] as string, frame)), 'ok', 'пока срок не вышел, курсор читается');
  clock.advance(10_000);
  timers.fireAll();                                                      // простой: очистка без нового обращения
  assert.deepEqual(pager.retained(), { snapshots: 0, bytes: 0 });
  assert.equal(cursors.length, 300);
  const codes = cursors.map((cursor) => codeOf(() => pager.next(OP, cursor, frame)));
  assert.deepEqual(codes.filter((code) => code !== 'cursor_expired'), [], 'все 300 — cursor_expired (включая первые 44, которые раньше вытеснялись)');
  // контроль различия: никогда не выданный курсор — cursor_invalid
  assert.equal(codeOf(() => pager.next(OP, 'cur_AAAAAAAAAAAAAAAAAAAAAA_1_5_AAAAAAAAAAAAAAAAAAAAAA', frame)), 'cursor_invalid');
});

test('bound: таблица ограничена бюджетом — при малом snapshot-bytes помнится не более 256 последних очищенных; старейший становится cursor_invalid, новейший — cursor_expired', () => {
  const clock = monotonicClock(5000);
  const pager = createPager({ maxBytes: 1 << 16, ttlMs: 10, now: clock.now, random: counterRandom() });
  const frame = fakeFrame({ maxBytes: 1500 });
  const cursors: string[] = [];
  for (let i = 0; i < 600; i += 1) { cursors.push((pager.first(OP, items(40), META, frame) as Paged).structuredContent.mcp.page.cursor); clock.advance(11); }
  assert.equal(codeOf(() => pager.next(OP, cursors[599] as string, frame)), 'cursor_expired', 'новейший — expired');
  assert.equal(codeOf(() => pager.next(OP, cursors[599 - 255] as string, frame)), 'cursor_expired', '256-й с конца помнится');
  assert.equal(codeOf(() => pager.next(OP, cursors[0] as string, frame)), 'cursor_invalid', 'старейший вытеснен: память ограничена');
});
