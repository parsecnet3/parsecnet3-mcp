import assert from 'node:assert/strict';
import test from 'node:test';
import { ARGS, CASES, KEY, METHODS, assertClean, contentsOf, payload } from './helpers/dictionary-reads-kit.mjs';
import { S1_ARGV, callOnce, frameBytesOf, s1Replies, withServer } from './helpers/op-kit.mjs';
import { assemble, assertContiguous, pageOf, walk } from './helpers/territory-reads-kit.mjs';

const COUNT = 503;
const LIMIT = 4096;
const ARRAYS = METHODS.filter((name) => CASES[name].element);

function sample(name) {
  const { data } = CASES[name];
  return Array.from({ length: COUNT }, (_, index) => data[index % data.length]);
}

for (const name of ARRAYS) {
  test(`${name}: 503 позиции, точная сборка и повтор страницы без POST`, async () => {
    const data = sample(name);
    const out = await withServer({
      responseBudgetTest: true,
      argv: [...S1_ARGV, `--allow-rule=name:${name}`, `--max-frame-bytes=${LIMIT}`, '--rate-limit=0'],
      replies: s1Replies('1.1', name, contentsOf(name, data), KEY),
    }, async ({ call }) => {
      const { results, sizes } = await walk(call, name, ARGS[name]);
      assert.ok(results.length > 2);
      assertContiguous(results);
      assert.deepEqual(assemble(results), { data, modes: ['items'] });
      assert.equal(pageOf(results[0]).total, COUNT);
      assert.ok(sizes.every((size) => size <= LIMIT));
      for (const result of results) {
        payload(result);
        assertClean(JSON.stringify(result), name);
      }
      const repeated = await call(name, { mcpCursor: pageOf(results[0]).cursor });
      assert.deepEqual(repeated.result, results[1]);
    });
    assert.deepEqual([out.code, out.posts.length, out.counters.unexpected], [0, 3, 0]);
    assertClean(out.stderr, name);
  });

  test(`${name}: полный кадр ровно в пределе, на байт меньше выдаётся страница`, async () => {
    const data = sample(name).slice(0, 100);
    const contents = contentsOf(name, data);
    const read = (argv = []) => callOnce({ responseBudgetTest: true, name, args: ARGS[name], contents, argv, key: KEY });
    const whole = await read();
    const exact = frameBytesOf(whole.run);
    assert.ok(exact > LIMIT);
    assert.deepEqual(payload(whole.frame), { operation: name, data, mcp: { close: 'closed' } });
    const fits = await read([`--max-frame-bytes=${exact}`]);
    assert.deepEqual([frameBytesOf(fits.run), payload(fits.frame), fits.run.posts.length], [exact, payload(whole.frame), 3]);
    const less = await read([`--max-frame-bytes=${exact - 1}`]);
    assert.deepEqual([less.frame.isError, payload(less.frame).mcp.page.complete, less.run.posts.length], [undefined, false, 3]);
    assert.ok(frameBytesOf(less.run) <= exact - 1);
  });
}

for (const name of ARRAYS.filter((method) => CASES[method].element !== 'guid')) {
  test(`${name}: крупная запись требует json-bytes, включая отличия пустой строки от пропуска`, async () => {
    const { data: ordinary } = CASES[name];
    const data = [...ordinary, { ...ordinary[0], NAME: 'Запись <&> 😀'.repeat(850) }];
    const out = await withServer({
      responseBudgetTest: true,
      argv: [...S1_ARGV, `--allow-rule=name:${name}`, `--max-frame-bytes=${LIMIT}`],
      replies: s1Replies('1.1', name, contentsOf(name, data), KEY),
    }, async ({ call }) => {
      const { results, sizes } = await walk(call, name, ARGS[name]);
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
    data.push(CASES[name].element === 'guid' ? marker : { ...data[0], NAME: marker });
    const contents = contentsOf(name, data);
    assert.ok(contents.includes(marker));
    const { frame, run } = await callOnce({ responseBudgetTest: true, name, args: ARGS[name], contents, key: KEY, argv: [`--max-frame-bytes=${LIMIT}`] });
    const value = payload(frame);
    assert.deepEqual([frame.isError, value.error.code, value.error.phase, 'data' in value, value.mcp, run.posts.length],
      [true, 'unsafe_output', 'deliver', false, undefined, 3]);
    assertClean(run.stdout, name);
    assertClean(run.stderr, name);
  });
}
