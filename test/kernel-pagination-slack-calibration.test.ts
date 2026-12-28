// Пагинация: учёт работы калибровки запаса худшего id. Калибровочная проба items строит позицию-заполнитель; её цена в счёте плана — БАЙТЫ JSON позиции (единица items), а не число
// символов строки. Здесь считает ТЕСТ: каждый вызов измерителя фиксируется с независимой длиной данных (items — байты JSON позиций без скобок массива; строка — её длина), состав заполнителя
// разбирается из самой пробы, общий расход сверяется с потолком 1 МиБ + 24·B, откат на запасной путь счёт не сбрасывает. Сериализатор кадра — собственный.
import assert from 'node:assert/strict';
import test from 'node:test';
import type { FrameContext, Json, Operation, PageMeta, Pager } from '../contracts/kernel.d.mts';
import type { KernelError } from '../src/kernel/errors.ts';
import { createPager } from '../src/kernel/pagination.ts';
import { createFrameContext } from '../src/kernel/shared.ts';
import { monotonicClock } from './helpers/contract-doubles.ts';

const op = { name: 'GetThings', paging: 'local' } as Operation;   // `as`: пагинатор читает у операции только `name` и `paging`; полное описание тесту не нужно
/** Страница-фрагмент, как её читает калибровка: `data` и `mcp.page` присутствуют там, где к ним обращаются (форму подтверждают утверждения рядом). */
type Shown = { readonly structuredContent: { readonly data: readonly Json[] | string; readonly mcp: { readonly page: { readonly mode: string; readonly start: number; readonly end: number; readonly complete: boolean; readonly cursor?: string } } } };
const WORST = '\u0001'.repeat(128);
const UUID_ID = 'req-9f1c2b7e-0a4d-4a77-bb11-5d9a3c1e6f20';
const pagerOf = (maxBytes = 1 << 30) => { const clock = monotonicClock(1000); return createPager({ maxBytes, ttlMs: 1_000_000, now: clock.now, random: (n) => { const b = new Uint8Array(n); for (let i = 0; i < n; i += 1) b[i] = (i * 7 + 3) & 255; return b; } }); };
const lineBytes = (id: number | string, result: unknown) => Buffer.byteLength(JSON.stringify({ jsonrpc: '2.0', id, result }).replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029'), 'utf8') + 1;
/** Независимая длина данных, переданных измерителю: items — байты JSON позиций (без скобок массива), строка — длина. */
const dataUnits = (data: unknown) => (Array.isArray(data) ? JSON.stringify(data).length - 2 : typeof data === 'string' ? data.length : 0);
const isCalibration = (r: Shown) => { const page = r.structuredContent.mcp.page; const d = r.structuredContent.data; return page?.start === 0 && page.end === 0 && page.complete === true && (typeof d === 'string' || (Array.isArray(d) && d.length === 1 && typeof d[0] === 'string')); };

function recorder(max: number, id: number | string = 7, worstId: string = WORST, quirk: (r: Shown) => number = () => 0) {
  const stats: { calls: number; units: number; probes: { units: number; data: readonly Json[] | string }[] } = { calls: 0, units: 0, probes: [] };
  const note = (r: Shown) => { stats.calls += 1; const units = dataUnits(r.structuredContent?.data); stats.units += units; if (isCalibration(r)) stats.probes.push({ units, data: r.structuredContent.data }); };
  const frame = createFrameContext({ measure: (r) => { note(r as Shown); return { actual: lineBytes(id, r) + quirk(r as Shown), max }; }, fitsWorstCase: (r) => { note(r as Shown); return lineBytes(worstId, r) + quirk(r as Shown) <= max; } });   // `as`: измеритель получает страницы-фрагменты (и пробу предела кадра); читаются только `data` и `mcp.page`
  return { frame, stats };
}
/** Состав заполнителя по самой пробе и его цена в единицах items: 2 + 6·heavy + light + 2·LF (независимая формула сериализатора JSON). */
function fillerOf(data: readonly Json[] | string) {
  const text = (Array.isArray(data) ? data[0] : data) as string;   // `as`: заполнитель калибровки — строка или массив из одной строки
  const heavy = [...text].filter((c) => c === '\u0001').length;
  const lf = [...text].filter((c) => c === '\n').length;
  return { heavy, lf, light: text.length - heavy - lf, text };
}
const itemsOf = (count: number, width: number) => Array.from({ length: count }, (_, i) => ({ n: i, t: 'q'.repeat(width) }));
const jsonBytes = (value: unknown) => Buffer.byteLength(JSON.stringify(value));
const ceilingOf = (bytes: number) => (1 << 20) + 24 * bytes;
function plan(value: Json, meta: PageMeta, env: { frame: FrameContext }, pager: Pager = pagerOf()) {
  const first = pager.first(op, value, meta, env.frame) as Shown;   // `as`: первая страница — фрагмент с `data` и `mcp.page`
  return { pager, first };
}
const asItems: PageMeta = { rootEncoding: 'items' };

test('калибровка: калибровочная проба items — байты JSON позиции равны 2 + 6·heavy + light + 2·LF, число пар проб штатного id — две, строкового id — не больше 12', () => {
  const value = itemsOf(900, 150);                                   // ≈ 150 КБ JSON: при кадре 20 000 Б нужны страницы items
  for (const [id, worstId, maxPairs] of [[7, WORST, 2], [UUID_ID, WORST, 12]] satisfies [number | string, string, number][]) {
    const env = recorder(20_000, id, worstId);
    plan(value, asItems, env);
    const probes = env.stats.probes;
    assert.ok(probes.length >= 3, 'калибровка выполнялась');
    for (const probe of probes) {
      const { heavy, light, lf, text } = fillerOf(probe.data);
      assert.equal(probe.units, jsonBytes([text]) - 2, 'независимая длина JSON позиции');
      assert.equal(probe.units, 2 + 6 * heavy + light + 2 * lf, 'формула состава заполнителя');
    }
    assert.ok((probes.length - 1) / 2 <= maxPairs, `id ${typeof id}: пар проб ${(probes.length - 1) / 2}, ожидалось не больше ${maxPairs}`);   // одна базовая проба заполнителя + пары (мера, fitsWorstCase)
    assert.equal((probes.length - 1) % 2, 0, 'каждая проба — пара: мера и fitsWorstCase');
  }
});

test('калибровка: общий расход байт данных (независимый подсчёт) не превышает 1 МиБ + 24·B на всех путях: items со строковым id при кадрах 20 000 Б / 200 000 Б / 1 МиБ, json-bytes, utf8', () => {
  let seed = 5;
  const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed >> 8; };
  const cases: [readonly Json[] | string, PageMeta, number][] = [];
  for (const max of [20_000, 200_000, 1 << 20]) {
    const value = itemsOf(Math.ceil((max * 0.6) / 120), 100);            // JSON чуть больше половины кадра: целиком не помещается, страницы items
    cases.push([value, asItems, max]);
  }
  cases.push([[{ P: 'p', T: Buffer.from(Array.from({ length: 120_000 }, () => rnd() & 255)).toString('base64') }], asItems, 200_000]);   // json-bytes после items
  cases.push([Buffer.from(Array.from({ length: 80_000 }, () => rnd() & 255)).toString('base64').replace(/[+/=]/g, 'q'), { rootEncoding: 'utf8' }, 100_000]);
  for (const [value, meta, max] of cases) {
    for (const id of [7, UUID_ID]) {
      const env = recorder(max, id);
      let outcome;
      try { plan(value, meta, env); outcome = 'ok'; } catch (e) { outcome = (e as KernelError).code; assert.equal((e as KernelError).code, 'frame_limit'); }   // `as`: пагинатор бросает ошибку ядра `frame_limit`
      const planUnits = env.stats.units - dataUnits(value);               // первая проба first() («помещается ли целиком») вне счёта плана
      const bytes = meta.rootEncoding === 'items' ? jsonBytes(value) : value.length;
      assert.ok(planUnits <= ceilingOf(bytes), `кадр ${max}, id ${typeof id}, ${outcome}: байт данных плана ${planUnits} при потолке ${ceilingOf(bytes)}`);
    }
  }
});

test('калибровка: откат на запасной путь (размер зависит от чётности начала) не сбрасывает счёт: калибровка + прежний поиск вместе в потолке байт и вызовов; страницы валидны, сборка точна', () => {
  const quirk = (r: Shown) => (r.structuredContent?.mcp?.page?.start % 2 === 1 ? 90 : 0);
  const value = itemsOf(1500, 100);
  const bytes = jsonBytes(value);
  const env = recorder(40_000, UUID_ID, WORST, quirk);
  const { pager, first } = plan(value, asItems, env);
  const planned = { ...env.stats };
  assert.ok(planned.probes.length >= 3, 'калибровка выполнялась до отката');
  assert.ok(planned.units - jsonBytes(value) + 1 <= ceilingOf(bytes), `байт данных плана ${planned.units}`);
  const calls = planned.calls - 1;
  assert.ok(calls <= 1024 + 12 * (4096 + Math.ceil(bytes / 128)), `вызовов плана ${calls}`);
  const got = [];
  for (let page = first; ;) {
    assert.ok(lineBytes(7, page) + quirk(page) <= 40_000 && lineBytes(WORST, page) + quirk(page) <= 40_000);
    got.push(...page.structuredContent.data);
    const cursor = page.structuredContent.mcp.page?.cursor;
    if (cursor === undefined) break;
    page = pager.next(op, cursor, env.frame) as Shown;   // `as`: следующая страница — фрагмент
  }
  assert.deepEqual(got, value);
});

test('калибровка: у большого кадра запасного пути калибровки нет: синтетический кадр 16 МиБ, ответ чуть больше половины кадра, строковый id — консервативная граница без проб, независимый расход не выше 1 МиБ + 24·B, ответ доставлен', () => {
  // Честная цена 12 пар проб (≈ 6/13 кадра на пробу) выходила бы к потолку; поэтому у кадра больше 65 536 Б калибровки нет: проб-заполнителей ноль, страницы валидны.
  const max = 16 << 20;
  const value = itemsOf(Math.ceil((max * 0.505) / 130), 110);
  const bytes = jsonBytes(value);
  const env = recorder(max, UUID_ID);
  let error;
  let result;
  try { result = plan(value, asItems, env).first; } catch (e) { error = e; }
  const planUnits = env.stats.units - dataUnits(value);
  assert.ok(planUnits <= ceilingOf(bytes), `байт данных плана ${planUnits} при потолке ${ceilingOf(bytes)}`);
  assert.equal(env.stats.probes.length, 0, 'калибровочных проб нет');
  assert.equal(error, undefined, 'ответ доставлен, а не frame_limit');
  assert.ok((result as Shown).structuredContent.mcp.page.mode === 'items');   // `as`: при `error === undefined` (проверено выше) результат присвоен
});
