// Пагинация: пределы работы проб планировщика. Две группы: предел работы на весь план и линейность по хвосту items. Допущение о монотонном измерителе задокументировано в шапке pagination.ts (теста нет: проектное решение).
// Всё ограничивается СЧЁТЧИКАМИ измерителя (число вызовов и байты данных, переданных ему), а не секундами.
import assert from 'node:assert/strict';
import test from 'node:test';
import type { FrameContext, FrameLimitProbe, Fragment, Json, LimitInfo, Operation, PageMeta, Pager, ToolResult, Warning } from '../contracts/kernel.d.mts';
import type { KernelError } from '../src/kernel/errors.ts';
import { createPager } from '../src/kernel/pagination.ts';
import { fakeFrame, monotonicClock } from './helpers/contract-doubles.ts';

type PagedResult = { readonly structuredContent: Fragment };
type Failed = KernelError & { readonly limit: LimitInfo };
type Attempt = { readonly result: PagedResult; readonly error?: undefined } | { readonly error: Failed; readonly result?: undefined };

// `as`: проба планировщика читает у операции только имя и режим пагинации.
const planOp = { name: 'GetHolidays', paging: 'local' } as Operation;
const KIB = 1024;
const pagerOf = (maxBytes: number) => { const clock = monotonicClock(1000); return createPager({ maxBytes, ttlMs: 1_000_000, now: clock.now, random: (n) => { const b = new Uint8Array(n); for (let i = 0; i < n; i += 1) b[i] = (i * 7 + 3) & 255; return b; } }); };
const jsonLen = (data: unknown) => (typeof data === 'string' ? data.length : JSON.stringify(data).length);
/** Кадр-счётчик: вызовы измерителя, байты данных, переданные ему, и наибольшая длина данных одного кандидата. */
function counting(frame: FrameContext, wholeLength?: number) {
  const stats = { calls: 0, units: 0, widest: 0 };
  // Первая проба irst() — «помещается ли весь ответ»: она нужна всегда и в widest не входит (отдельный вызов, не планировщик).
  // `as`: у кадра-маркера и у отказа поля `data` нет; читается, если есть.
  const note = (result: ToolResult | FrameLimitProbe) => { const length = jsonLen((result.structuredContent as { readonly data?: unknown } | undefined)?.data ?? ''); stats.calls += 1; stats.units += length; if (length !== wholeLength) stats.widest = Math.max(stats.widest, length); };
  return { stats, measure: (r: ToolResult | FrameLimitProbe) => { note(r); return frame.measure(r); }, fits: (r: ToolResult) => { note(r); return frame.fits(r); }, fitsWorstCase: (r: ToolResult) => { note(r); return frame.fitsWorstCase(r); } };
}
// `as`: у успешного плана результат — страница (`Fragment`), у отказа — ошибка ядра с пределом кадра (`limit` задан у `frame_limit`).
const attempt = (pager: Pager, data: Json, meta: PageMeta, frame: FrameContext): Attempt => { try { return { result: pager.first(planOp, data, meta, frame) } as { readonly result: PagedResult }; } catch (error) { return { error } as { readonly error: Failed }; } };
/** Независимо выведенный предел вызовов (формула шапки pagination.ts): 1024 + 12 × (4096 + B / 128), B — исходный размер данных ответа в байтах. */
const callsLimit = (bytes: number) => 1024 + 12 * (4096 + Math.ceil(bytes / 128));
/** Допустимые предупреждения (2 × cyr-текст): кадр с одним байтом данных занимает почти весь кадр 4096 Б, страницы — крошечные. */
const warningsOf = (chars: number): Warning[] => Array.from({ length: 2 }, (_, i) => ({ code: `w${i}`, message: 'я'.repeat(chars) }));

// ───────── предел работы на весь план ─────────
test('предел работы: 512 КиБ ASCII при кадре 4096 Б и бюджете 16 МиБ с допустимыми warnings (страницы по 1–2 байта) — frame_limit за ограниченное число проб ДО сохранения снимка', () => {
  const text = 'a'.repeat(512 * KIB);
  for (const chars of [331, 329, 326]) {
    const pager = pagerOf(16 << 20);
    const frame = counting(fakeFrame({ maxBytes: 4096 }));
    const { error, result } = attempt(pager, text, { rootEncoding: 'utf8', warnings: warningsOf(chars) }, frame);
    assert.ok(result === undefined, `warnings ${chars}: курсор не выдан`);
    assert.equal(error?.code, 'frame_limit', `warnings ${chars}`);
    assert.equal(error.phase, 'deliver');
    assert.deepEqual([error.limit.name, error.limit.max, error.limit.atLeast], ['max-frame-bytes', 4096, true]);
    assert.ok(frame.stats.calls <= callsLimit(text.length), `вызовов ${frame.stats.calls} при пределе ${callsLimit(text.length)}`);
    assert.ok(frame.stats.calls <= 40_000, `вызовов ${frame.stats.calls}`);            // до исправления: 200 тыс. — 925 тыс. вызовов
    assert.ok(frame.stats.units <= 24 * text.length + (1 << 20), `байт данных ${frame.stats.units}`);
  }
});

test('предел работы: неудача планирования не оставляет снимка: после отказа в хранилище по-прежнему помещается ответ того же размера', () => {
  const text = 'a'.repeat(512 * KIB);
  const pager = pagerOf(1_000_000);                              // два снимка по 512 КиБ в бюджет не помещаются
  assert.equal(attempt(pager, text, { rootEncoding: 'utf8', warnings: warningsOf(329) }, fakeFrame({ maxBytes: 4096 })).error?.code, 'frame_limit');
  const second = attempt(pager, text, { rootEncoding: 'utf8' }, fakeFrame({ maxBytes: 4096 }));
  assert.equal(second.error, undefined);
  assert.equal(second.result.structuredContent.mcp.page.complete, false);
});

test('предел работы: items — обе попытки (items → json-bytes) делят ОДИН счёт работы: сумма вызовов не превышает предела на ответ целиком', () => {
  const items = Array.from({ length: 6000 }, (_, i) => `item-${i}`.padEnd(80, '.'));      // ≈ 500 КиБ JSON
  const bytes = JSON.stringify(items).length;
  const pager = pagerOf(16 << 20);
  const frame = counting(fakeFrame({ maxBytes: 4096 }));
  const { error, result } = attempt(pager, items, { rootEncoding: 'items', warnings: warningsOf(330) }, frame);
  assert.equal(result, undefined);
  assert.equal(error?.code, 'frame_limit');
  assert.ok(frame.stats.calls <= callsLimit(bytes), `вызовов ${frame.stats.calls} при пределе ${callsLimit(bytes)}`);
  assert.ok(frame.stats.units <= 24 * bytes + (1 << 20), `байт данных ${frame.stats.units}`);
});

test('предел работы: штатные случаи не отказывают: 8 МиБ UTF-8 при кадре 4096 Б (≈24 тыс. вызовов), 512 КиБ со средними warnings, 41 КиБ items', () => {
  const big = 'abcdefghij'.repeat(Math.ceil((8 << 20) / 10)).slice(0, 8 << 20);
  const frame = counting(fakeFrame({ maxBytes: 4096 }));
  const out = attempt(pagerOf(16 << 20), big, { rootEncoding: 'utf8' }, frame);
  assert.equal(out.error, undefined);
  assert.ok(frame.stats.calls <= 40_000 && frame.stats.calls >= 5000, `вызовов ${frame.stats.calls}`);
  const mid = counting(fakeFrame({ maxBytes: 4096 }));
  const some = attempt(pagerOf(16 << 20), 'a'.repeat(512 * KIB), { rootEncoding: 'utf8', warnings: warningsOf(300) }, mid);
  assert.equal(some.error, undefined);
  assert.ok(mid.stats.calls <= 30_000, `вызовов ${mid.stats.calls}`);
  const small = Array.from({ length: 500 }, (_, i) => (i % 5 === 0 ? { id: i, text: 'z'.repeat(300) } : `value-${i}`));
  assert.equal(attempt(pagerOf(16 << 20), small, { rootEncoding: 'items' }, counting(fakeFrame({ maxBytes: 4096 }))).error, undefined);
});

// ───────── хвост items не сериализуется повторно ─────────
test('хвост items: завершающая страница items — заведомо непомещающийся по байтам остаток не строится и не измеряется: ни один кандидат не длиннее кадра, суммарный объём ограничен', () => {
  const items = []; let size = 0;
  for (let i = 0; size < 41_201; i += 1) { const item = i % 5 === 0 ? { id: i, text: 'z'.repeat(300) } : i % 3 === 0 ? { id: i, tags: ['a', 'b', 'c'] } : `value-${i}`; items.push(item); size += JSON.stringify(item).length + 1; }
  const bytes = JSON.stringify(items).length;
  const frame = counting(fakeFrame({ maxBytes: 4096 }), bytes);
  const out = attempt(pagerOf(16 << 20), items, { rootEncoding: 'items' }, frame);
  assert.equal(out.error, undefined);
  assert.equal(out.result.structuredContent.mcp.page.mode, 'items');
  assert.ok(frame.stats.widest <= 4096, `самый длинный кандидат ${frame.stats.widest} Б при кадре 4096`);     // до исправления: остаток до 512 позиций (десятки КиБ)
  assert.ok(frame.stats.units <= 8 * bytes, `байт данных ${frame.stats.units} при размере ответа ${bytes}`);    // до исправления: ≈ 22 ×
});

test('хвост items: разнородные items (крупные позиции вперемешку с мелкими) — объём измеренных данных линеен по размеру ответа', () => {
  const items = Array.from({ length: 800 }, (_, i) => (i % 40 === 0 ? { blob: 'q'.repeat(1500) } : i % 7 === 0 ? [i, i + 1, { k: 'v'.repeat(20) }] : i));
  const bytes = JSON.stringify(items).length;
  const frame = counting(fakeFrame({ maxBytes: 4096 }), bytes);
  const out = attempt(pagerOf(16 << 20), items, { rootEncoding: 'items' }, frame);
  assert.equal(out.error, undefined);
  assert.ok(frame.stats.widest <= 4096, `самый длинный кандидат ${frame.stats.widest}`);
  assert.ok(frame.stats.units <= 8 * bytes, `байт данных ${frame.stats.units} при размере ответа ${bytes}`);
});
