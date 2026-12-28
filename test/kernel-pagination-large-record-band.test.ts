// Полоса недоступности чтений в локальной пагинации (pagination.ts). Чтение с одной крупной записью (base64-шаблон ≈ 90–145 КБ сырых байт) при кадре по умолчанию 200 000 Б давало
// frame_limit с atLeast без данных и курсора, хотя допустимое разбиение существует: повторная сериализация крупных кандидатов исчерпывала рабочий потолок. Теперь конец страницы
// подбирается арифметикой (оболочка измеряется, вклад данных считается), полный кандидат строится для окончательной проверки. Здесь: полоса отсутствует по сетке размеров, страницы собираются
// независимо, максимальны, проходят оба кадра, число проб ограничено. Сериализатор кадра — собственный (независим от испытуемого кода).
import assert from 'node:assert/strict';
import test from 'node:test';
import type { FrameLimitProbe, Json, Operation, PageMeta, Pager, ToolResult } from '../contracts/kernel.d.mts';
import { createPager } from '../src/kernel/pagination.ts';
import { createFrameContext } from '../src/kernel/shared.ts';
import { monotonicClock } from './helpers/contract-doubles.ts';

/** Страница, как её читают проверки: у ответа целиком (без `page`) поле `page` отсутствует — такие ответы проверяются только сравнением с `undefined`. */
type PageInfo = { mode: string; start: number; end: number; total: number; complete: boolean; cursor?: string };
type Paged = { content: [{ type: 'text'; text: string }]; structuredContent: { operation: string; data: Json; mcp: { page: PageInfo } } };
type Pages = [Paged, ...Paged[]];
type FrameEnv = ReturnType<typeof frameOf>;
interface PagerFailure { code: string; limit: { name: string } }

const op = { name: 'GetFingerprints', paging: 'local' } as Operation;   // `as`: пагинатору из операции нужны только `name` и `paging`
const FRAME = 200_000;
const WORST = '\u0001'.repeat(128);
const pagerOf = (maxBytes = 16 << 20) => { const clock = monotonicClock(1000); return createPager({ maxBytes, ttlMs: 1_000_000, now: clock.now, random: (n: number) => { const b = new Uint8Array(n); for (let i = 0; i < n; i += 1) b[i] = (i * 7 + 3) & 255; return b; } }); };
/** Размер кадра JSON-RPC (строка + LF), собственный сериализатор теста: U+2028/U+2029 экранируются, как в RPC-слое. */
const lineBytes = (id: number | string, result: unknown) => Buffer.byteLength(JSON.stringify({ jsonrpc: '2.0', id, result }).replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029'), 'utf8') + 1;
const toolResult = (payload: unknown) => ({ content: [{ type: 'text', text: JSON.stringify(payload) }], structuredContent: payload });
function frameOf(max: number, id: number | string = 7, worstId = WORST) {
  const stats = { calls: 0, units: 0 };
  const note = (r: ToolResult | FrameLimitProbe) => { const d = (r.structuredContent as { data?: unknown })?.data; stats.calls += 1; stats.units += typeof d === 'string' ? d.length : JSON.stringify(d ?? '').length; };
  // Большие кадры — как у штатного RPC-слоя (подсказка запаса худшего id через вход фабрики, максимальные страницы); малые — сторонний контекст без подсказки (запасной путь: калибровка).
  const empty = { content: [], structuredContent: {} };
  const frame = createFrameContext({ measure: (r) => { note(r); return { actual: lineBytes(id, r), max }; }, fitsWorstCase: (r) => { note(r); return lineBytes(worstId, r) <= max; }, ...(max > 65_536 ? { idSlack: () => lineBytes(worstId, empty) - lineBytes(id, empty) } : {}) });
  // Ответ целиком (без page) проверяется только при фактическом id; страницы — и при худшем.
  return { frame, stats, check: (r: Paged) => lineBytes(id, r) <= max && (r.structuredContent.mcp.page === undefined || lineBytes(worstId, r) <= max) };
}
/** Детерминированные «биометрические» байты (в base64 встречаются + и /). */
function bytes(count: number) { const b = Buffer.alloc(count); let s = 12345; for (let i = 0; i < count; i += 1) { s = (s * 1103515245 + 12345) & 0x7fffffff; b[i] = s >> 16; } return b; }
const recordWith = (raw: number) => [{ PersonID: 'p-1', Template: bytes(raw).toString('base64') }];

/** Независимая сборка: страницы по курсорам, каждая проверяется собственным сериализатором при текущем и худшем id. */
function walk(pager: Pager, first: Paged, env: FrameEnv): Pages {
  const pages: Paged[] = [];
  for (let page = first; ;) {
    assert.ok(env.check(page), `страница ${pages.length} вне кадра`);
    pages.push(page);
    const cursor = page.structuredContent.mcp.page?.cursor;
    if (cursor === undefined) return pages as Pages;   // `as`: первая страница уже добавлена в `pages`
    page = pager.next(op, cursor, env.frame) as Paged;   // `as`: страница фрагмента, а не отказ
  }
}
const fragments = (pages: Paged[]) => pages.map((p) => p.structuredContent.data);
function assemble(pages: Pages) {
  const { mode } = pages[0].structuredContent.mcp.page ?? { mode: 'whole' };
  const data = fragments(pages);
  if (mode === 'whole') return data[0];
  if (mode === 'items') return data.flat();
  if (mode === 'json-bytes') return JSON.parse(Buffer.concat((data as string[]).map((d) => Buffer.from(d, 'base64'))).toString('utf8'));
  return data.join('');
}
/** Максимальность: следующая единица режима уже не проходит при худшем id (для завершающей — без курсора). Единицы строятся из исходного значения, а не из ответа пагинатора. */
function assertMaximal(pages: Pages, value: string | Json[], env: { max: number }, label: string) {
  const rootMode = pages[0].structuredContent.mcp.page?.mode;
  const text = (rootMode === 'utf8' ? Buffer.from(value as string, 'utf8') : rootMode === 'json-bytes' ? Buffer.from(JSON.stringify(value), 'utf8') : undefined) as Buffer;   // `as`: `text` читается только в режимах utf8 и json-bytes; `value` в режиме utf8 — строка
  const total = rootMode === 'items' ? value.length : rootMode === 'base64' ? value.length / 4 : text.length;
  for (const page of pages.slice(0, -1)) {
    const { start, end } = page.structuredContent.mcp.page;
    let next = end + 1;
    while (rootMode === 'utf8' && next < total && ((text[next] as number) & 0xc0) === 0x80) next += 1;   // `as`: индекс проверен условием `next < total`
    const data = rootMode === 'items' ? value.slice(start, next) : rootMode === 'base64' ? value.slice(start * 4, next * 4) : rootMode === 'json-bytes' ? text.subarray(start, next).toString('base64') : text.subarray(start, next).toString('utf8');
    const { cursor, ...rest } = page.structuredContent.mcp.page;
    const complete = next === total;
    const candidate = toolResult({ operation: op.name, data, mcp: { ...page.structuredContent.mcp, page: { ...rest, end: next, complete, ...(complete ? {} : { cursor }) } } });
    assert.equal(lineBytes(WORST, candidate) <= FRAME_OF(env), false, `${label}: страница [${start},${end}) не максимальна`);
  }
}
const FRAME_OF = (env: { max: number }) => env.max;

function deliver(value: Json, meta: PageMeta, max = FRAME, { id, worstId, budget }: { id?: number | string; worstId?: string; budget?: number } = {}) {
  const env = { ...frameOf(max, id, worstId), max };
  const pager = pagerOf(budget);
  const first = pager.first(op, value, meta, env.frame) as Paged;   // `as`: чтение с `paging: 'local'` отдаёт фрагмент
  const planned = { ...env.stats };
  const pages = walk(pager, first, env);
  return { pages, planned, env };
}
const asItems: PageMeta = { rootEncoding: 'items' };

// ───────── полоса: контрольные сырые значения при кадре 200 000 Б ─────────
test('запись с base64-шаблоном 72 000 / 90 000 / 102 400 / 145 000 / 150 000 / 1 048 576 сырых байт при кадре 200 000 Б — ВСЕГДА точная сборка (не «успех или отказ»)', () => {
  const expectedMinPages = new Map([[72_000, 1], [90_000, 2], [102_400, 2], [145_000, 3], [150_000, 3], [1_048_576, 19]]);
  for (const [raw, count] of expectedMinPages) {
    const value = recordWith(raw);
    const { pages, planned } = deliver(value, asItems);
    assert.deepEqual(assemble(pages), value, `${raw} Б: сборка точна`);
    if (count === 1) assert.equal(pages[0].structuredContent.mcp.page, undefined, `${raw} Б: один кадр без страниц`);
    else { assert.equal(pages[0].structuredContent.mcp.page.mode, 'json-bytes'); assertMaximal(pages, value, { max: FRAME }, `${raw} Б`); }
    assert.equal(pages.length, count, `${raw} Б: число страниц`);               // совпадает с контрольными замерами (3 при 150 000, 19 при 1 МиБ): максимальные страницы дают минимальное число
    assert.ok(planned.calls <= 60 + 6 * pages.length, `${raw} Б: проб плана ${planned.calls} на ${pages.length} страниц (до исправления — десятки проб на одну страницу и отказ)`);
  }
});

test('тот же шаблон корнем-объектом (json), записью рядом с мелкими позициями и корневой строкой base64/utf8 — без полосы на тех же размерах', () => {
  for (const raw of [72_000, 80_000, 90_000, 102_400, 120_000, 145_000, 150_000]) {
    const template = bytes(raw).toString('base64');
    const small = Array.from({ length: 30 }, (_, i) => ({ ID: `a${i}`, Name: 'n'.repeat(40) }));
    for (const [value, meta] of [[{ Value: { Template: template } }, { rootEncoding: 'json' }], [[...small, { PersonID: 'p-1', Template: template }], asItems], [template, { rootEncoding: 'base64' }], [template.replace(/[+/=]/g, 'q'), { rootEncoding: 'utf8' }]] satisfies [Json, PageMeta][]) {
      const { pages } = deliver(value, meta);
      assert.deepEqual(assemble(pages), value, `${raw} Б, режим ${meta.rootEncoding}`);
    }
  }
});

test('сетка размеров 60 000…400 000 (шаг 1000 до 250 000, затем 10 000) и границы порога «целиком помещается» — полосы нет, каждая страница в кадре, сборка точна', () => {
  const wholeFits = (raw: number) => lineBytes(7, toolResult({ operation: op.name, data: recordWith(raw), mcp: {} })) <= FRAME;
  let lo = 1000; let hi = 400_000;
  while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (wholeFits(mid)) lo = mid; else hi = mid; }
  const threshold = lo;                                       // наибольшее сырое значение, при котором ответ помещается в кадр (текущий id)
  assert.ok(threshold > 70_000 && threshold < 100_000, `порог ${threshold}`);
  const sizes = new Set([threshold - 3, threshold - 1, threshold, threshold + 1, threshold + 2, threshold + 3, threshold + 50]);
  for (let raw = 60_000; raw <= 250_000; raw += 1000) sizes.add(raw);
  for (let raw = 260_000; raw <= 400_000; raw += 10_000) sizes.add(raw);
  for (const raw of sizes) {
    const value = recordWith(raw);
    const { pages } = deliver(value, asItems);
    assert.deepEqual(assemble(pages), value, `${raw} Б`);
  }
});

test('рабочий счёт не растёт из-за исправления: на контрольных размерах объём данных, переданных измерителю, во много раз меньше потолка (1 МиБ + 24·B), без сброса при переходе к json-bytes', () => {
  for (const raw of [90_000, 102_400, 145_000]) {
    const value = recordWith(raw);
    const bytesTotal = JSON.stringify(value).length;
    const { planned } = deliver(value, asItems);
    assert.ok(planned.units <= (1 << 20) + 24 * bytesTotal, `${raw} Б: единиц ${planned.units}`);
    assert.ok(planned.units <= 12 * bytesTotal, `${raw} Б: единиц ${planned.units} при ответе ${bytesTotal} Б (прежде — вплоть до потолка)`);
  }
});

// ───────── малый кадр и разные режимы: точная арифметика ─────────
test('кадр 4096 Б — items, utf8 (кавычки, \\n, управляющие, U+2028/U+2029, эмодзи) и base64: страницы максимальны, собираются точно, проб около двух на страницу', () => {
  const alphabet = ['a', 'b', 'Z', '"', '\\', '\n', '\t', '\u0001', '\u001f', '\u2028', '\u2029', 'я', '😀', '/', ' ', '\u007f', 'é'];
  let seed = 11;
  const rnd = (n: number) => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return (seed >> 8) % n; };
  const rstr = (len: number) => Array.from({ length: len }, () => alphabet[rnd(alphabet.length)]).join('');
  const cases: [Json, PageMeta][] = [
    [Array.from({ length: 400 }, (_, i) => (i % 3 === 0 ? { id: i, text: rstr(10 + (i % 40)) } : i % 3 === 1 ? rstr(25) : [i, { k: rstr(5) }])), asItems],
    [rstr(40_000), { rootEncoding: 'utf8' }],
    ['abc def "x" \\ '.repeat(3000), { rootEncoding: 'utf8' }],
    [Buffer.from(rstr(20_000)).toString('base64'), { rootEncoding: 'base64' }],
    [{ a: rstr(8000), b: [1, 2, { c: rstr(100) }] }, { rootEncoding: 'json' }],
  ];
  for (const [value, meta] of cases) {
    const { pages, planned } = deliver(value, meta, 4096);
    assert.deepEqual(assemble(pages), value, meta.rootEncoding);
    assertMaximal(pages, value as string | Json[], { max: 4096 }, meta.rootEncoding);   // `as`: в режиме json значение — объект, но проверка читает его только через JSON.stringify
    assert.ok(planned.calls <= 4 * pages.length + 80, `${meta.rootEncoding}: проб ${planned.calls} на ${pages.length} страниц`);
  }
});

test('строковый id запроса (запас худшего id меньше штатного) и предупреждения — страницы максимальны при своём id', () => {
  const id = 'req-9f1c2b7e-0a4d-4a77-bb11-5d9a3c1e6f20';
  const worstId = '\u0001'.repeat(100);
  const value = Array.from({ length: 300 }, (_, i) => ({ i, t: 'z'.repeat(30 + (i % 17)) }));
  const meta: PageMeta = { rootEncoding: 'items', warnings: [{ code: 'w_one', message: 'допустимое предупреждение' }], close: 'closed' };
  const env = { ...frameOf(4096, id, worstId), max: 4096 };
  const pager = pagerOf();
  const pages = walk(pager, pager.first(op, value, meta, env.frame) as Paged, env);   // `as`: чтение с `paging: 'local'` отдаёт фрагмент
  assert.deepEqual(assemble(pages), value);
  assert.ok(pages.length > 5);
  for (const page of pages.slice(0, -1)) {
    const { start, end } = page.structuredContent.mcp.page;
    const { cursor, ...rest } = page.structuredContent.mcp.page;
    const next = end + 1;
    const candidate = toolResult({ operation: op.name, data: value.slice(start, next), mcp: { ...page.structuredContent.mcp, page: { ...rest, end: next, complete: next === value.length, ...(next === value.length ? {} : { cursor }) } } });
    assert.equal(lineBytes(worstId, candidate) <= 4096 && lineBytes(id, candidate) <= 4096, false, `страница [${start},${end}) не максимальна`);
  }
});

test('измеритель, не следующий модели (размер зависит от чётности начала), — прежний поиск по пробам: страницы валидны, сборка точна', () => {
  const quirk = (r: { structuredContent: object }) => ((r.structuredContent as { mcp: { page: { start: number } } })?.mcp?.page?.start % 2 === 1 ? 90 : 0);   // `as`: у результата без страницы `undefined % 2 === 1` ложно; тип описывает только читаемый путь
  const frame = createFrameContext({ measure: (r) => ({ actual: lineBytes(7, r) + quirk(r), max: 3000 }), fitsWorstCase: (r) => lineBytes(WORST, r) + quirk(r) <= 3000 });
  const value = Array.from({ length: 300 }, (_, i) => `v${i}`.padEnd(20 + (i % 9), '.'));
  const pager = pagerOf();
  const pages: Paged[] = [];
  for (let page = pager.first(op, value, asItems, frame) as Paged; ;) {   // `as`: чтение с `paging: 'local'` отдаёт фрагмент
    assert.ok(lineBytes(7, page) + quirk(page) <= 3000 && lineBytes(WORST, page) + quirk(page) <= 3000);
    pages.push(page);
    const cursor = page.structuredContent.mcp.page?.cursor;
    if (cursor === undefined) break;
    page = pager.next(op, cursor, frame) as Paged;
  }
  assert.deepEqual(pages.flatMap((p) => p.structuredContent.data), value);
});

test('настоящая невозможность остаётся frame_limit: кадр уже оболочки страницы — отказ без курсора и без данных', () => {
  const env = { ...frameOf(400), max: 400 };
  let error: PagerFailure | undefined;
  try { pagerOf().first(op, recordWith(3000), asItems, env.frame); } catch (e) { error = e as PagerFailure; }   // `as`: перехвачен отказ пагинатора `frame_limit`, его форма проверяется ниже
  assert.equal(error?.code, 'frame_limit');
  assert.equal((error as PagerFailure).limit.name, 'max-frame-bytes');
});
