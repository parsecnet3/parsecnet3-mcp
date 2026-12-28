import assert from 'node:assert/strict';
import test from 'node:test';
import type { Failure, Fragment, Json, Page, ToolResult, Warning } from '../contracts/kernel.d.mts';
import { CASES, KEY, assertClean, contentsOf, payload } from './helpers/schedule-visitor-reads-kit.ts';
import type { ListName, Row } from './helpers/schedule-visitor-reads-kit.ts';
import { S1_ARGV, callOnceFrame as callOnce, frameBytesOf, s1Replies, withServer } from './helpers/op-kit.ts';

// `as`: фильтр по `item` оставляет случаи-списки (ListName), у них `data` — массив записей.
const arrays = Object.entries(CASES).filter(([, { item }]) => item) as [ListName, (typeof CASES)[ListName]][];
const MAX_BYTES = 8192;
type ItemName = 'Holiday' | 'Schedule' | 'ScheduleDay' | 'TimeInterval' | 'VisitorRequest';
/** Выдача с данными: `page` есть только у страниц локальной пагинации (`as` от общего payload, ветвь определяет проверка). */
type Paged = { readonly data: readonly Json[] | string; readonly mcp: { readonly close?: string; readonly page?: Page; readonly warnings?: readonly Warning[] } };

function recordsOf(item: string, example: Row) {
  const field = {
    Holiday: 'NAME', Schedule: 'NAME', ScheduleDay: 'INDEX',
    TimeInterval: 'START', VisitorRequest: 'NUMBER',
  }[item as ItemName];   // `as`: `item` случая-списка — одно из пяти имён записей
  return Array.from({ length: 503 }, (_, index) => {
    if (index === 250) return null;
    const value = typeof example[field] === 'number' ? index
      : item === 'TimeInterval' ? `2026-04-03T05:06:07.${String(index).padStart(3, '0')}-03:30` : `Запись ${index}`;
    return { ...example, [field]: value };
  });
}

async function walk(name: ListName, records: readonly (Row | null)[], mode: 'items' | 'json-bytes') {
  const out = await withServer({
    responseBudgetTest: true,
    argv: [...S1_ARGV, `--allow-rule=name:${name}`, `--max-frame-bytes=${MAX_BYTES}`],
    replies: s1Replies('1.1', name, contentsOf(name, records), KEY),
  }, async ({ call }) => {
    let response = await call(name, CASES[name].args);
    const collected: unknown[] = [];
    const total = mode === 'items' ? records.length : Buffer.byteLength(JSON.stringify(records));
    let end = 0;
    let pages = 0;
    for (;;) {
      // `!`: ответ на tools/call есть (withServer ждёт ответ); `as`: `result` — ToolResult, `payload` читаем как Fragment (страница), отказ — Failure.
      assert.equal(response.result!.isError, undefined, JSON.stringify(response.result!.structuredContent));
      assert.ok(response.bytes <= MAX_BYTES);
      assertClean(JSON.stringify(response.result), name);
      const { data, mcp } = payload(response.result as ToolResult) as Fragment;
      const part = mode === 'items' ? data : Buffer.from(data as string, 'base64');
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
        assert.deepEqual([invalid.result!.isError, (payload(invalid.result as ToolResult) as Failure).error.code], [true, 'cursor_invalid']);
      }
    }
    assert.ok(pages > 1);
    return mode === 'items' ? collected.flat() : JSON.parse(Buffer.concat(collected as Buffer[]).toString('utf8'));
  });
  assert.deepEqual([out.code, out.posts.length, out.counters.unexpected, out.value], [0, 3, 0, records]);
  assertClean(out.stderr, name);
}

for (const [name, { item, args, data }] of arrays) {
  const records = recordsOf(item, data.find((record) => record !== null)!);   // `!`: в данных случая есть непустая запись
  test(`${name}: 503 позиции, точная сборка items и повтор без POST`, async () => {
    await walk(name, records, 'items');
  });

  test(`${name}: обе копии, ID и LF ровно в кадре; при минус байте — страницы`, async () => {
    const sample = records.slice(0, 120);
    const invoke = (flags: readonly string[]) => callOnce({ responseBudgetTest: true, name, args, contents: contentsOf(name, sample), key: KEY, argv: flags });
    const whole = await invoke([]);
    // `as`: `frame` — результат `tools/call` (CycleFrame совместим с ToolResult); выдачу с данными читаем как Paged, `!` у `page`: у страницы он есть, иначе TypeError, как и раньше.
    assert.deepEqual([whole.frame.isError, (payload(whole.frame as ToolResult) as Paged).data], [undefined, sample]);
    const limit = frameBytesOf(whole.run);
    assert.ok(limit > 4096);
    const exact = await invoke([`--max-frame-bytes=${limit}`]);
    assert.deepEqual([exact.frame.isError, (payload(exact.frame as ToolResult) as Paged).data, (payload(exact.frame as ToolResult) as Paged).mcp.page, frameBytesOf(exact.run)],
      [undefined, sample, undefined, limit]);
    const smaller = await invoke([`--max-frame-bytes=${limit - 1}`]);
    assert.deepEqual([smaller.frame.isError, (payload(smaller.frame as ToolResult) as Paged).mcp.page!.mode, (payload(smaller.frame as ToolResult) as Paged).mcp.page!.complete], [undefined, 'items', false]);
    assert.ok(frameBytesOf(smaller.run) <= limit - 1);
    for (const { run } of [whole, exact, smaller]) {
      assert.deepEqual([run.code, run.posts.length], [0, 3]);
      assertClean(run.stdout, `${name} stdout`);
      assertClean(run.stderr, `${name} stderr`);
    }
  });

  test(`${name}: одна запись больше кадра, точная сборка json-bytes без повторного POST`, async () => {
    const entry = data.find((record) => record !== null)!;   // `!`: в данных случая есть непустая запись
    const largeText = 'Я<&>'.repeat(2500);
    const large = {
      Holiday: () => ({ ...entry, NAME: largeText }),
      Schedule: () => ({ ...entry, NAME: largeText }),
      ScheduleDay: () => ({ ...entry, INTERVALS: Array(200).fill(CASES.GetScheduleIntervals.data[0]) }),
      TimeInterval: () => ({ ...entry, START: (entry.START as string).replace('-03:30', '7'.repeat(MAX_BYTES) + '-03:30') }),
      VisitorRequest: () => ({ ...entry, PURPOSE: largeText }),
    }[item as ItemName]();
    await walk(name, [entry, null, large, ...data], 'json-bytes');
  });
}

test('GetVisitorRequests: предупреждение о записи за первой страницей; отражение в последней блокирует весь снимок', async () => {
  const name = 'GetVisitorRequests';
  const { args, data } = CASES[name];
  const records = [...recordsOf('VisitorRequest', data[0]!), { ...data[1], STATUS: -2 }];   // `!`: у случая GetVisitorRequests есть первая запись
  const invoke = (items: readonly (Row | null)[]) => callOnce({ responseBudgetTest: true, name, args, contents: contentsOf(name, items), key: KEY, argv: [`--max-frame-bytes=${MAX_BYTES}`] });
  const first = await invoke(records);
  const page = payload(first.frame as ToolResult) as Paged;
  assert.deepEqual([first.frame.isError, page.mcp.page!.mode, page.mcp.page!.complete, page.mcp.warnings!.map(({ code }) => code), first.run.posts.length],
    [undefined, 'items', false, ['visitor_selection_mismatch'], 3]);
  assert.ok(page.mcp.page!.end < records.length);
  records[records.length - 1] = { ...data[1], REVISOR_COMMENTS: KEY.toUpperCase() };
  const refused = await invoke(records);
  const out = payload(refused.frame as ToolResult) as Failure;
  assert.deepEqual([refused.frame.isError, out.error.code, out.error.phase, 'data' in out, 'mcp' in out, refused.run.posts.length],
    [true, 'unsafe_output', 'deliver', false, false, 3]);
  assertClean(refused.run.stdout, `${name} stdout`);
  assertClean(refused.run.stderr, `${name} stderr`);
});
