// Просроченный снимок страниц освобождается на ближайшем сроке даже при простое процесса — без нового сохранения и без чтения. Таймер ставится на ближайший срок, не держит
// процесс (unref в штатных таймерах) и внедряется в тест управляемым планировщиком; часы — управляемые (clock.advance), настоящее время не используется.
import assert from 'node:assert/strict';
import test from 'node:test';
import type { Fragment, Operation } from '../contracts/kernel.d.mts';
import type { KernelError } from '../src/kernel/errors.ts';
import { createPager } from '../src/kernel/pagination.ts';
import { fakeFrame, monotonicClock } from './helpers/contract-doubles.ts';

interface Cursored { readonly structuredContent: Fragment & { readonly mcp: { readonly page: { readonly complete: false; readonly cursor: string } } } }
interface Timer { readonly fn: () => void; readonly ms: number }

const OP = Object.freeze({ name: 'GetHolidays', paging: 'local' }) as Operation;   // `as`: заглушка операции — пагинатору хватает `name` и `paging`
const items = (n: number) => Array.from({ length: n }, (_, i) => ({ ID: `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`, NAME: `Позиция ${i}` }));
function counterRandom() { let n = 0; return (size: number) => { n += 1; const bytes = new Uint8Array(size).fill(7); bytes[0] = n & 255; bytes[1] = n >> 8; return bytes; }; }

/** Управляемый планировщик: таймеры не стартуют сами; `fire(i)` вызывает функцию, `pending()` — живые таймеры (с задержкой), `cleared` — отменённые. */
function fakeTimers() {
  const live = new Map<number, Timer>();
  let next = 1;
  const api = {
    cleared: 0,
    set(fn: () => void, ms: number) { const id = next++; live.set(id, { fn, ms }); return id; },
    clear(id: number) { if (live.delete(id)) api.cleared += 1; },
    pending: () => [...live.values()] as [Timer, ...Timer[]],   // `as`: индекс [0] читается только после проверки, что таймер есть (`pending().length`)
    fireAll() { for (const [id, timer] of [...live]) { live.delete(id); timer.fn(); } },
  };
  return api;
}
const make = ({ ttlMs = 10_000, maxBytes = 1 << 20, withTimers = true }: { ttlMs?: number; maxBytes?: number; withTimers?: boolean } = {}) => {
  const clock = monotonicClock(5000);
  const timers = fakeTimers();
  const pager = createPager({ maxBytes, ttlMs, now: clock.now, random: counterRandom(), ...(withTimers ? { timers } : {}) });
  return { clock, timers, pager };
};

test('снимок освобождается по таймеру на ближайшем сроке без нового сохранения и без чтения — занятый объём возвращается к нулю', () => {
  const { pager, clock, timers } = make();
  assert.deepEqual(pager.retained(), { snapshots: 0, bytes: 0 });
  const frame = fakeFrame({ maxBytes: 1500 });
  const first = pager.first(OP, items(40), { rootEncoding: 'items' }, frame) as Cursored;   // `as`: страничный фрагмент с курсором (проверяется следующей строкой)
  assert.ok(first.structuredContent.mcp.page.cursor, 'ответ страничный');
  const held = pager.retained();
  assert.ok(held.snapshots === 1 && held.bytes > 0, 'снимок удерживается');
  assert.equal(timers.pending().length, 1, 'ровно один таймер на ближайший срок');
  assert.equal(timers.pending()[0].ms, 10_000 + 1, 'задержка — остаток срока снимка (+1 мс запаса)');
  clock.advance(9_999);
  timers.fireAll();                                               // таймер сработал рано (дрейф): снимок ещё жив, таймер переставлен на остаток
  assert.deepEqual(pager.retained(), held);
  assert.equal(timers.pending().length, 1);
  clock.advance(1);                                               // срок вышел; нового чтения и сохранения нет
  timers.fireAll();
  assert.deepEqual(pager.retained(), { snapshots: 0, bytes: 0 }, 'объём освобождён без нового обращения');
  assert.equal(timers.pending().length, 0, 'пустой пагинатор не держит таймер');
  assert.equal(pager.next === undefined, false);
  assert.throws(() => pager.next(OP, first.structuredContent.mcp.page.cursor, frame), (error: KernelError) => error.code === 'cursor_expired', 'курсор просроченного снимка — cursor_expired');
});

test('несколько снимков с разными сроками — таймер идёт по ближайшему, затем по следующему; один таймер одновременно; живой снимок остаётся читаемым', () => {
  const { pager, clock, timers } = make();
  const frame = fakeFrame({ maxBytes: 1500 });
  const a = pager.first(OP, items(40), { rootEncoding: 'items' }, frame) as Cursored;
  clock.advance(4_000);
  const b = pager.first(OP, items(41), { rootEncoding: 'items' }, frame) as Cursored;
  assert.equal(pager.retained().snapshots, 2);
  assert.equal(timers.pending().length, 1, 'второе сохранение не плодит таймеров');
  clock.advance(6_000);                                           // срок A (10 000 от начала) вышел, срок B — через 4 000
  timers.fireAll();
  assert.equal(pager.retained().snapshots, 1, 'A освобождён');
  assert.equal(timers.pending().length, 1);
  assert.equal(timers.pending()[0].ms, 4_000 + 1, 'следующий таймер — на срок B');
  assert.ok(pager.next(OP, b.structuredContent.mcp.page.cursor, frame), 'B ещё читается');
  assert.throws(() => pager.next(OP, a.structuredContent.mcp.page.cursor, frame), (error: KernelError) => error.code === 'cursor_expired');
  clock.advance(4_000);
  timers.fireAll();
  assert.deepEqual(pager.retained(), { snapshots: 0, bytes: 0 });
});

test('освобождение по таймеру возвращает бюджет snapshot-bytes: новое сохранение после срока помещается, а без освобождения не вмещалось бы', () => {
  const probe = make({ maxBytes: 1 << 20 });
  probe.pager.first(OP, items(40), { rootEncoding: 'items' }, fakeFrame({ maxBytes: 1500 }));
  const size = probe.pager.retained().bytes;
  const { pager, clock, timers } = make({ maxBytes: size + 10 });                // бюджет вмещает один такой снимок, но не второй (даже в запасном представлении json-bytes)
  const frame = fakeFrame({ maxBytes: 1500 });
  pager.first(OP, items(40), { rootEncoding: 'items' }, frame);
  assert.throws(() => pager.first(OP, items(40), { rootEncoding: 'items' }, frame), (error: KernelError) => error.code === 'snapshot_limit', 'второй снимок пока не помещается');
  clock.advance(10_000);
  timers.fireAll();
  assert.deepEqual(pager.retained(), { snapshots: 0, bytes: 0 });
  assert.ok((pager.first(OP, items(40), { rootEncoding: 'items' }, frame) as Cursored).structuredContent.mcp.page.cursor, 'после освобождения новое сохранение проходит');
});

test('штатный планировщик — настоящий таймер с unref (процесс не держится), без внедрения не падает; целый результат таймер не создаёт', async () => {
  const clock = monotonicClock(5000);
  const pager = createPager({ maxBytes: 1 << 20, ttlMs: 60_000, now: clock.now, random: counterRandom() });
  const frame = fakeFrame({ maxBytes: 1500 });
  pager.first(OP, items(2), { rootEncoding: 'items' }, fakeFrame({ maxBytes: 100_000 }));
  assert.deepEqual(pager.retained(), { snapshots: 0, bytes: 0 }, 'помещающийся результат снимка не создаёт');
  pager.first(OP, items(40), { rootEncoding: 'items' }, frame);
  assert.equal(pager.retained().snapshots, 1);
  // дочерний процесс: создание страничного снимка со сроком в минуту НЕ должно удерживать процесс (unref); выход — сразу
  const { spawnSync } = await import('node:child_process');
  const script = `import { createPager } from ${JSON.stringify(new URL('../src/kernel/pagination.ts', import.meta.url).href)};
const pager = createPager({ maxBytes: 1 << 20, ttlMs: 60000, now: () => performance.now(), random: (n) => crypto.getRandomValues(new Uint8Array(n)) });
const items = Array.from({ length: 40 }, (_, i) => ({ ID: String(i).padStart(36, '0'), NAME: 'Позиция ' + i }));
const frame = { measure: (r) => ({ actual: Buffer.byteLength(JSON.stringify(r)) + 40, max: 1500 }), fits: (r) => Buffer.byteLength(JSON.stringify(r)) + 40 <= 1500, fitsWorstCase: (r) => Buffer.byteLength(JSON.stringify(r)) + 40 + 770 <= 1500 };
pager.first({ name: 'X', paging: 'local' }, items, { rootEncoding: 'items' }, frame);
console.log(pager.retained().snapshots);`;
  const started = Date.now();
  const run = spawnSync(process.execPath, ['--input-type=module', '-e', script], { encoding: 'utf8', timeout: 20_000, windowsHide: true });
  assert.deepEqual([run.status, run.stdout.trim()], [0, '1'], run.stderr);
  assert.ok(Date.now() - started < 15_000, 'процесс не ждал срока снимка (60 с)');
});
