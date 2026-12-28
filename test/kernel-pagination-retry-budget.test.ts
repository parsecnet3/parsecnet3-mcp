// Повтор плана с калибровкой запаса при «мягком» отказе консервативного плана запускается ТОЛЬКО если план уместился бы при нулевом запасе (арифметика, без проб); иначе
// следующее представление (items → json-bytes) пробуется с нетронутым счётом, как до повтора. Раньше повтор тратил общий счёт: ответ из 374 позиций по 44 символа U+2028 (кадр 200 000 Б, бюджет снимка
// 98 746 Б) и 1 026 ASCII-строк по 1 024 Б (кадр 2 МиБ, бюджет 1 185 414 Б) со строковым id и КОРРЕКТНЫМ контекстом без подсказки получали frame_limit там, где доставка существует, а обоснованный
// snapshot_limit стоил в 4–6 раз больше проб. Размеры и сериализатор страниц — собственные.
import assert from 'node:assert/strict';
import test from 'node:test';
import type { FrameLimitProbe, Fragment, Json, Operation, PageMeta, ToolResult } from '../contracts/kernel.d.mts';
import type { KernelError } from '../src/kernel/errors.ts';
import { createPager } from '../src/kernel/pagination.ts';
import { createRpcFrame } from '../src/kernel/rpc-tools-frame.ts';
import { createFrameContext, frameSlack } from '../src/kernel/shared.ts';

type Paged = { readonly structuredContent: Fragment };
type Pages = [Paged, ...Paged[]];
type Env = ReturnType<typeof framed>;
type Attempt = { readonly pages: Pages; readonly error?: undefined } | { readonly pages?: undefined; readonly error: KernelError };

const op = { name: 'GetThings', paging: 'local' } as Operation;   // `as`: заглушка операции — пагинатору хватает `name` и `paging`
const UUID_ID = 'req-9f1c2b7e-0a4d-4a77-bb11-5d9a3c1e6f20';
const WORST128 = '\u0001'.repeat(128);
const pagerOf = (maxBytes: number) => createPager({ maxBytes, ttlMs: 1_000_000, now: () => 1000, random: (n) => { const b = new Uint8Array(n); for (let i = 0; i < n; i += 1) b[i] = (i * 7 + 3) & 255; return b; } });
const lineBytes = (id: number | string, result: unknown) => Buffer.byteLength(JSON.stringify({ jsonrpc: '2.0', id, result }).replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029'), 'utf8') + 1;
const worstOf = (id: number | string) => WORST128;
const asItems: PageMeta = { rootEncoding: 'items' };

/** Кадр штатного сериализатора кадра со счётчиком; `hint` — подсказка штатной фабрики (иначе корректный контекст без неё). */
function framed({ max, id, hint }: { max: number; id: number | string; hint: boolean }) {
  const inner = createRpcFrame({ maxBytes: max, id });
  const stats = { calls: 0 };
  const parts = { measure: (r: ToolResult | FrameLimitProbe) => { stats.calls += 1; return inner.measure(r); }, fitsWorstCase: (r: ToolResult) => { stats.calls += 1; return inner.fitsWorstCase(r); } };
  return { frame: createFrameContext(hint ? { ...parts, idSlack: () => frameSlack(inner) as number } : parts), stats, max, id };
}
function deliver(value: Json, meta: PageMeta, env: Env, budget: number) {
  const pager = pagerOf(budget);
  let page = pager.first(op, value, meta, env.frame) as Paged;   // `as`: значения этих проверок не помещаются в кадр целиком — результат страничный
  const pages: Paged[] = [];
  for (;;) {
    assert.ok(lineBytes(env.id, page) <= env.max && (page.structuredContent.mcp.page === undefined || lineBytes(worstOf(env.id), page) <= env.max), `страница ${pages.length} вне кадра`);
    pages.push(page);
    const cursor = page.structuredContent.mcp.page?.cursor;
    if (cursor === undefined) return pages as Pages;   // `as`: доставка всегда содержит первую страницу
    page = pager.next(op, cursor, env.frame) as Paged;   // `as`: курсор выдан страничным результатом
  }
}
function assemble(pages: Pages) {
  const mode: string = pages[0].structuredContent.mcp.page?.mode ?? 'whole';
  const data = pages.map((p) => p.structuredContent.data);
  if (mode === 'whole') return data[0];
  if (mode === 'items') return data.flat();
  if (mode === 'json-bytes') return JSON.parse(Buffer.concat(data.map((d) => Buffer.from(d as string, 'base64'))).toString('utf8'));
  return data.join('');
}
const attempt = (value: Json, meta: PageMeta, env: Env, budget: number): Attempt => { try { return { pages: deliver(value, meta, env, budget) }; } catch (error) { return { error } as { error: KernelError }; } };   // `as`: `deliver` бросает только отказы пагинатора

const exampleA = () => Array.from({ length: 374 }, () => '\u2028'.repeat(44));
const exampleB = () => Array.from({ length: 1026 }, (_, i) => String.fromCharCode(97 + (i % 26)).repeat(1024));

test('пример А: 374 строки по 44 символа U+2028, кадр 200 000 Б, строковый id, бюджет снимка 98 746 Б — ПОЛНАЯ точная сборка json-bytes и без подсказки, и с нею (до исправления frame_limit без данных)', () => {
  const value = exampleA();
  for (const hint of [false, true]) {
    const env = framed({ max: 200_000, id: UUID_ID, hint });
    const pages = deliver(value, asItems, env, 98_746);
    assert.equal(pages[0].structuredContent.mcp.page.mode, 'json-bytes', `подсказка ${hint}`);
    assert.deepEqual(assemble(pages), value, `подсказка ${hint}`);
    assert.ok(env.stats.calls <= 13, `проб ${env.stats.calls}`);
  }
});

test('пример Б: 1 026 ASCII-строк по 1 024 Б, кадр 2 МиБ, строковый id, бюджет снимка 1 185 414 Б — две страницы, полная точная сборка без подсказки и с нею', () => {
  const value = exampleB();
  for (const hint of [false, true]) {
    const env = framed({ max: 2 << 20, id: UUID_ID, hint });
    const pages = deliver(value, asItems, env, 1_185_414);
    assert.equal(pages.length, 2, `подсказка ${hint}`);
    assert.deepEqual(assemble(pages), value, `подсказка ${hint}`);
    assert.ok(env.stats.calls <= 20, `проб ${env.stats.calls}`);
  }
});

test('обоснованный snapshot_limit на 80 000 ASCII-байт (кадр 100 000 Б) стоит столько же проб, как до повтора плана (6 и 2; до исправления — 33 и 2), с подсказкой и без', () => {
  const text = 'a'.repeat(80_000);
  for (const [budget, maxCalls] of [[80_319, 6], [80_303, 2]] as const) {
    for (const hint of [false, true]) {
      const env = framed({ max: 100_000, id: UUID_ID, hint });
      const { error, pages } = attempt(text, { rootEncoding: 'utf8' }, env, budget);
      assert.equal(pages, undefined);
      assert.equal(error?.code, 'snapshot_limit', `бюджет ${budget}`);
      assert.ok(env.stats.calls <= maxCalls * 1.05, `бюджет ${budget}, подсказка ${hint}: проб ${env.stats.calls}, до повтора ${maxCalls}`);
    }
  }
});

test('повтор с калибровкой остаётся там, где консервативный запас — причина отказа: граница бюджета у кадров 65 537 и 200 000 Б, id с нулевым запасом, без подсказки доставка как с подсказкой', () => {
  for (const max of [65_537, 100_000, 200_000]) {
    const length = Math.floor(max * 0.98);
    const text = 'a'.repeat(length);
    const probe = deliver(text, { rootEncoding: 'utf8' }, framed({ max, id: WORST128, hint: true }), 1 << 30);
    assert.equal(probe.length, 2, `${max}: две страницы при нулевом запасе`);
    const own = length + 'GetThings'.length + 22 + 16 + 256;
    const budget = own + 16 * 2;                                                         // ровно две записи индекса: консервативный план из трёх страниц не помещается
    const exact = attempt(text, { rootEncoding: 'utf8' }, framed({ max, id: WORST128, hint: true }), budget);
    const third = attempt(text, { rootEncoding: 'utf8' }, framed({ max, id: WORST128, hint: false }), budget);
    assert.equal(exact.error, undefined, `${max}: с подсказкой доставка`);
    assert.equal(third.error, undefined, `${max}: без подсказки доставка (повтор с калибровкой)`);
    assert.deepEqual(assemble(third.pages), text);
  }
});

test('парные сетки бюджетов снимка у границы (шаг 25 и 250 Б, кадры 200 000 и 65 537) для обоих примеров и трёх id — исход без подсказки совпадает с исходом с подсказкой (доставка ⇔ доставка), страниц не больше +1', () => {
  const cases: [Json, PageMeta, number, number, number, number][] = [
    [exampleA(), asItems, 200_000, 97_900, 99_300, 25],
    [Array.from({ length: 300 }, (_, i) => 'x'.repeat(200 + (i % 7))), asItems, 65_537, 60_000, 66_000, 250],
  ];
  for (const [value, meta, max, from, to, step] of cases) {
    for (const id of [7, UUID_ID, WORST128]) {
      for (let budget = from; budget <= to; budget += step) {
        const exact = attempt(value, meta, framed({ max, id, hint: true }), budget);
        const third = attempt(value, meta, framed({ max, id, hint: false }), budget);
        const label = `${max}/${typeof id === 'number' ? 'num' : id.length}/${budget}`;
        assert.equal(third.error === undefined, exact.error === undefined, `${label}: исход ${third.error?.code} против ${exact.error?.code}`);
        if (exact.error === undefined) {
          assert.deepEqual(assemble(third.pages as Pages), value, label);
          assert.ok((third.pages as Pages).length <= exact.pages.length + 1, `${label}: страниц ${(third.pages as Pages).length} против ${exact.pages.length}`);
        }
      }
    }
  }
});
