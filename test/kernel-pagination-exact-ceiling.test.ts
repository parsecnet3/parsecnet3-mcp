// Строгий потолок рабочего счёта планировщика пагинации. Все пробы плана — обычные, стартовая проба следующего представления, диагностика отказа — проходят ОДНУ проверку
// остатка вызовов и байт ДО построения кадра. Граница проверяется счётчиком детерминированного измерителя, а не временем.
import assert from 'node:assert/strict';
import test from 'node:test';
import type { FrameLimitProbe, Operation, PublicResult, ToolResult } from '../contracts/kernel.d.mts';
import { createPager } from '../src/kernel/pagination.ts';
import { createFrameContext } from '../src/kernel/shared.ts';
import { frameBytesOf, monotonicClock, WORST_CASE_ID } from './helpers/contract-doubles.ts';

interface PagerFailure { code: string; limit: { name: string; atLeast: boolean } }

const planOp = { name: 'GetHolidays', paging: 'local' } as Operation;   // `as`: пагинатору из операции нужны только `name` и `paging`
const pagerOf = (maxBytes: number) => { const clock = monotonicClock(1000); return createPager({ maxBytes, ttlMs: 1_000_000, now: clock.now, random: (n: number) => { const b = new Uint8Array(n); for (let i = 0; i < n; i += 1) b[i] = (i * 7 + 3) & 255; return b; } }); };
/** Потолок вызовов плана по формуле шапки pagination.ts, выведенной независимо: 1024 + 12 × (4096 + B / 128), B — исходный размер данных ответа в байтах. */
const callsLimit = (bytes: number) => 1024 + 12 * (4096 + Math.ceil(bytes / 128));

/**
 * Детерминированный измеритель: ёмкость страницы зависит от чётности её начала (размер подсказки всегда неверен, вызовов на страницу больше 12), а после `giveUp` вызовов
 * измеритель отвечает «не помещается» на всё (план заканчивается неудачей в заранее заданный момент). Размер кадра монотонен по длине страницы при фиксированном начале.
 */
function parityFrame(giveUp: number) {
  const stats = { calls: 0 };
  const pad = (result: ToolResult | FrameLimitProbe) => ((result.structuredContent as { mcp: { page: { start: number } } })?.mcp?.page?.start % 2 === 1 ? 100 : 0);   // `as`: тип описывает только читаемый путь; у результата без страницы `undefined % 2 === 1` ложно
  const max = 1550;
  return {
    stats,
    frame: createFrameContext({
      measure: (r) => { stats.calls += 1; return stats.calls > giveUp ? { actual: max + 1000, max } : { actual: frameBytesOf(r, 7) + pad(r), max }; },
      fitsWorstCase: (r) => { stats.calls += 1; return stats.calls <= giveUp && frameBytesOf(r, WORST_CASE_ID) + pad(r) <= max; },
    }),
  };
}
const items = Array.from({ length: 131_072 }, (_, i) => 'a'.padEnd(1 + ((i * 7) % 5), 'b'));
const bytes = JSON.stringify(items).length;
const cap = callsLimit(bytes);
assert.equal(bytes, 786_431);

test('точная граница счёта — при любом моменте отказа измерителя вызовов плана не больше потолка; на границе (переход к json-bytes, диагностика) — frame_limit с atLeast без новой пробы', () => {
  const planCalls: number[] = [];
  for (const shift of [-60, -30, -16, -10, -8, -6, -4, -3, -2, -1, 0, 1]) {
    const giveUp = cap + shift;
    const { stats, frame } = parityFrame(giveUp);
    let error: PagerFailure | undefined;
    let result: PublicResult | undefined;
    try { result = pagerOf(64 << 20).first(planOp, items, { rootEncoding: 'items' }, frame); } catch (e) { error = e as PagerFailure; }   // `as`: перехваченное значение — отказ пагинатора `frame_limit`, его форма проверяется ниже
    assert.ok(result === undefined, `giveUp ${giveUp}: курсор не выдан`);
    assert.equal(error?.code, 'frame_limit', `giveUp ${giveUp}`);
    assert.equal((error as PagerFailure).limit.name, 'max-frame-bytes');
    const inPlan = stats.calls - 1;                                  // первая проба first() «помещается ли ответ целиком» — вне плана и его счёта
    planCalls.push(inPlan);
    assert.ok(inPlan <= cap, `giveUp ${giveUp}: вызовов плана ${inPlan} при потолке ${cap}`);
    // Резерва на измеряемую диагностику (два вызова) нет — отказ без измерения, с нижней границей.
    if (inPlan >= cap - 1) assert.equal((error as PagerFailure).limit.atLeast, true, `giveUp ${giveUp}: у потолка диагностика не измеряет`);
  }
  assert.ok(planCalls.some((calls) => calls >= cap - 1), `границу счёта достигают: ${planCalls.join(',')}`);
});
