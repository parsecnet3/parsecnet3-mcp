import assert from 'node:assert/strict';
import test from 'node:test';
import type { Failure, Fragment, ToolResult } from '../contracts/kernel.d.mts';
import { ARGS, CASES, KEY, METHODS, assertClean, contentsOf, payload } from './helpers/dictionary-reads-kit.ts';
import type { CaseName } from './helpers/dictionary-reads-kit.ts';
import { S1_ARGV, callOnceFrame as callOnce, frameBytesOf, s1Replies, withServer } from './helpers/op-kit.ts';
import { assemble, assertContiguous, pageOf, walk } from './helpers/territory-reads-kit.ts';

const COUNT = 503;
const LIMIT = 4096;
const ARRAYS = METHODS.filter((name) => CASES[name].element);
type ArrayCase = Extract<(typeof CASES)[CaseName], { element: string }>;
type Row = Exclude<ArrayCase['data'][number], string | null>;
type WalkCall = Parameters<typeof walk>[0];
type Refusal = Failure & { readonly mcp?: unknown };

function sample(name: CaseName) {
  // `as`: sample вызывают только для операций-списков (ARRAYS), у них `data` — массив позиций.
  const { data } = CASES[name] as ArrayCase;
  return Array.from({ length: COUNT }, (_, index) => data[index % data.length]!);   // `!`: индекс по модулю длины непустого образца
}

for (const name of ARRAYS) {
  test(`${name}: 503 позиции, точная сборка и повтор страницы без POST`, async () => {
    const data = sample(name);
    const out = await withServer({
      responseBudgetTest: true,
      argv: [...S1_ARGV, `--allow-rule=name:${name}`, `--max-frame-bytes=${LIMIT}`, '--rate-limit=0'],
      replies: s1Replies('1.1', name, contentsOf(name, data), KEY),
    }, async ({ call }) => {
      // `as`: `result` ответа `tools/call` имеет форму кадра страницы (PagedFrame); ниже то же приведение для всех обходов страниц.
      const { results, sizes } = await walk(call as WalkCall, name, ARGS[name]);
      assert.ok(results.length > 2);
      assertContiguous(results);
      assert.deepEqual(assemble(results), { data, modes: ['items'] });
      assert.equal(pageOf(results[0]!)!.total, COUNT);   // `!`: страницы есть (длина проверена выше), у каждой есть `page`
      assert.ok(sizes.every((size) => size <= LIMIT));
      for (const result of results) {
        payload(result as ToolResult);   // `as`: страницы хранят результат инструмента; форму ToolResult проверяет сам payload
        assertClean(JSON.stringify(result), name);
      }
      const repeated = await call(name, { mcpCursor: pageOf(results[0]!)!.cursor });
      assert.deepEqual(repeated.result, results[1]);
    });
    assert.deepEqual([out.code, out.posts.length, out.counters.unexpected], [0, 3, 0]);
    assertClean(out.stderr, name);
  });

  test(`${name}: полный кадр ровно в пределе, на байт меньше выдаётся страница`, async () => {
    const data = sample(name).slice(0, 100);
    const contents = contentsOf(name, data);
    const read = (argv: readonly string[] = []) => callOnce({ responseBudgetTest: true, name, args: ARGS[name], contents, argv, key: KEY });
    const whole = await read();
    const exact = frameBytesOf(whole.run);
    assert.ok(exact > LIMIT);
    // `as`: кадр `tools/call` по форме — ToolResult (CycleFrame — его узкий вид для чтения); приведение общее для всех payload(...frame) ниже.
    assert.deepEqual(payload(whole.frame as ToolResult), { operation: name, data, mcp: { close: 'closed' } });
    const fits = await read([`--max-frame-bytes=${exact}`]);
    assert.deepEqual([frameBytesOf(fits.run), payload(fits.frame as ToolResult), fits.run.posts.length], [exact, payload(whole.frame as ToolResult), 3]);
    const less = await read([`--max-frame-bytes=${exact - 1}`]);
    // `as`: кадр с усечением — ветвь Fragment, у неё есть `mcp.page`.
    assert.deepEqual([less.frame.isError, (payload(less.frame as ToolResult) as Fragment).mcp.page.complete, less.run.posts.length], [undefined, false, 3]);
    assert.ok(frameBytesOf(less.run) <= exact - 1);
  });
}

for (const name of ARRAYS.filter((method) => CASES[method].element !== 'guid')) {
  test(`${name}: крупная запись требует json-bytes, включая отличия пустой строки от пропуска`, async () => {
    const { data: ordinary } = CASES[name] as ArrayCase;   // `as`: имена отобраны по `element` (ARRAYS) — у них `data` массив
    const data = [...ordinary, { ...(ordinary[0] as Row), NAME: 'Запись <&> 😀'.repeat(850) }];   // `as`: у списка не-guid позиция 0 — запись
    const out = await withServer({
      responseBudgetTest: true,
      argv: [...S1_ARGV, `--allow-rule=name:${name}`, `--max-frame-bytes=${LIMIT}`],
      replies: s1Replies('1.1', name, contentsOf(name, data), KEY),
    }, async ({ call }) => {
      const { results, sizes } = await walk(call as WalkCall, name, ARGS[name]);
      assertContiguous(results);
      assert.deepEqual(assemble(results), { data, modes: ['json-bytes'] });
      assert.ok(sizes.every((size) => size <= LIMIT));
    });
    assert.deepEqual([out.code, out.posts.length], [0, 3]);
  });
}

for (const name of ARRAYS) {
  test(`${name}: ключ в хвосте массива исключает выдачу даже первой страницы`, async () => {
    const data = sample(name);
    const marker = KEY.toUpperCase();
    data.push(CASES[name].element === 'guid' ? marker : { ...(data[0] as Row), NAME: marker });   // `as`: у списка не-guid позиция 0 — запись
    const contents = contentsOf(name, data);
    assert.ok(contents.includes(marker));
    const { frame, run } = await callOnce({ responseBudgetTest: true, name, args: ARGS[name], contents, key: KEY, argv: [`--max-frame-bytes=${LIMIT}`] });
    const value = payload(frame as ToolResult) as Refusal;   // `as`: отказ unsafe_output — ветвь Failure (поле `mcp` читается только для проверки отсутствия)
    assert.deepEqual([frame.isError, value.error.code, value.error.phase, 'data' in value, value.mcp, run.posts.length],
      [true, 'unsafe_output', 'deliver', false, undefined, 3]);
    assertClean(run.stdout, name);
    assertClean(run.stderr, name);
  });
}
