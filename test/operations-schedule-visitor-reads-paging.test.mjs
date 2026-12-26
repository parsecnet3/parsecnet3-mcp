import assert from 'node:assert/strict';
import test from 'node:test';
import { CASES, KEY, assertClean, contentsOf, payload } from './helpers/schedule-visitor-reads-kit.mjs';
import { S1_ARGV, callOnce, frameBytesOf, s1Replies, withServer } from './helpers/op-kit.mjs';

const arrays = Object.entries(CASES).filter(([, { item }]) => item);
const MAX_BYTES = 8192;

function recordsOf(item, example) {
  const field = {
    Holiday: 'NAME', Schedule: 'NAME', ScheduleDay: 'INDEX',
    TimeInterval: 'START', VisitorRequest: 'NUMBER',
  }[item];
  return Array.from({ length: 503 }, (_, index) => {
    if (index === 250) return null;
    const value = typeof example[field] === 'number' ? index
      : item === 'TimeInterval' ? `2026-04-03T05:06:07.${String(index).padStart(3, '0')}-03:30` : `Запись ${index}`;
    return { ...example, [field]: value };
  });
}

async function walk(name, records, mode) {
  const out = await withServer({
    responseBudgetTest: true,
    argv: [...S1_ARGV, `--allow-rule=name:${name}`, `--max-frame-bytes=${MAX_BYTES}`],
    replies: s1Replies('1.1', name, contentsOf(name, records), KEY),
  }, async ({ call }) => {
    let response = await call(name, CASES[name].args);
    const collected = [];
    const total = mode === 'items' ? records.length : Buffer.byteLength(JSON.stringify(records));
    let end = 0;
    let pages = 0;
    for (;;) {
      assert.equal(response.result.isError, undefined, JSON.stringify(response.result.structuredContent));
      assert.ok(response.bytes <= MAX_BYTES);
      assertClean(JSON.stringify(response.result), name);
      const { data, mcp } = payload(response.result);
      const part = mode === 'items' ? data : Buffer.from(data, 'base64');
      assert.equal(mcp.close, 'closed');
      assert.deepEqual([mcp.page.mode, mcp.page.total, mcp.page.start, mcp.page.end], [mode, total, end, end + part.length]);
      end += part.length;
      collected.push(part);
      pages += 1;
      if (mcp.page.complete) {
        assert.equal(mcp.page.cursor, undefined);
        assert.equal(end, total);
        break;
      }
      assert.ok(part.length > 0);
      response = await call(name, { mcpCursor: mcp.page.cursor });
      if (pages === 1) {
        const replay = await call(name, { mcpCursor: mcp.page.cursor });
        assert.deepEqual(replay.result, response.result);
        const invalid = await call(name, { mcpCursor: `${mcp.page.cursor}A` });
        assert.deepEqual([invalid.result.isError, payload(invalid.result).error.code], [true, 'cursor_invalid']);
      }
    }
    assert.ok(pages > 1);
    return mode === 'items' ? collected.flat() : JSON.parse(Buffer.concat(collected).toString('utf8'));
  });
  assert.deepEqual([out.code, out.posts.length, out.counters.unexpected, out.value], [0, 3, 0, records]);
  assertClean(out.stderr, name);
}

for (const [name, { item, args, data }] of arrays) {
  const records = recordsOf(item, data.find((record) => record !== null));
  test(`${name}: 503 позиции, точная сборка items и повтор без POST`, async () => {
    await walk(name, records, 'items');
  });

  test(`${name}: обе копии, ID и LF ровно в кадре; при минус байте — страницы`, async () => {
    const sample = records.slice(0, 120);
    const invoke = (flags) => callOnce({ responseBudgetTest: true, name, args, contents: contentsOf(name, sample), key: KEY, argv: flags });
    const whole = await invoke([]);
    assert.deepEqual([whole.frame.isError, payload(whole.frame).data], [undefined, sample]);
    const limit = frameBytesOf(whole.run);
    assert.ok(limit > 4096);
    const exact = await invoke([`--max-frame-bytes=${limit}`]);
    assert.deepEqual([exact.frame.isError, payload(exact.frame).data, payload(exact.frame).mcp.page, frameBytesOf(exact.run)],
      [undefined, sample, undefined, limit]);
    const smaller = await invoke([`--max-frame-bytes=${limit - 1}`]);
    assert.deepEqual([smaller.frame.isError, payload(smaller.frame).mcp.page.mode, payload(smaller.frame).mcp.page.complete], [undefined, 'items', false]);
    assert.ok(frameBytesOf(smaller.run) <= limit - 1);
    for (const { run } of [whole, exact, smaller]) {
      assert.deepEqual([run.code, run.posts.length], [0, 3]);
      assertClean(run.stdout, `${name} stdout`);
      assertClean(run.stderr, `${name} stderr`);
    }
  });

  test(`${name}: одна запись больше кадра, точная сборка json-bytes без повторного POST`, async () => {
    const entry = data.find((record) => record !== null);
    const largeText = 'Я<&>'.repeat(2500);
    const large = {
      Holiday: () => ({ ...entry, NAME: largeText }),
      Schedule: () => ({ ...entry, NAME: largeText }),
      ScheduleDay: () => ({ ...entry, INTERVALS: Array(200).fill(CASES.GetScheduleIntervals.data[0]) }),
      TimeInterval: () => ({ ...entry, START: entry.START.replace('-03:30', '7'.repeat(MAX_BYTES) + '-03:30') }),
      VisitorRequest: () => ({ ...entry, PURPOSE: largeText }),
    }[item]();
    await walk(name, [entry, null, large, ...data], 'json-bytes');
  });
}

test('GetVisitorRequests: предупреждение о записи за первой страницей; отражение в последней блокирует весь снимок', async () => {
  const name = 'GetVisitorRequests';
  const { args, data } = CASES[name];
  const records = [...recordsOf('VisitorRequest', data[0]), { ...data[1], STATUS: -2 }];
  const invoke = (items) => callOnce({ responseBudgetTest: true, name, args, contents: contentsOf(name, items), key: KEY, argv: [`--max-frame-bytes=${MAX_BYTES}`] });
  const first = await invoke(records);
  const page = payload(first.frame);
  assert.deepEqual([first.frame.isError, page.mcp.page.mode, page.mcp.page.complete, page.mcp.warnings.map(({ code }) => code), first.run.posts.length],
    [undefined, 'items', false, ['visitor_selection_mismatch'], 3]);
  assert.ok(page.mcp.page.end < records.length);
  records[records.length - 1] = { ...data[1], REVISOR_COMMENTS: KEY.toUpperCase() };
  const refused = await invoke(records);
  const out = payload(refused.frame);
  assert.deepEqual([refused.frame.isError, out.error.code, out.error.phase, 'data' in out, 'mcp' in out, refused.run.posts.length],
    [true, 'unsafe_output', 'deliver', false, false, 3]);
  assertClean(refused.run.stdout, `${name} stdout`);
  assertClean(refused.run.stderr, `${name} stderr`);
});
