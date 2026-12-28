import assert from 'node:assert/strict';
import test from 'node:test';
import { CASES, FIX, KEY, READER, ZERO, assertClean, contentsOf, payload } from './helpers/person-schedule-fix-kit.ts';
import { CREDENTIALS, S1_ARGV, callOnceFrame as callOnce, frameBytesOf, nilElement, s1Replies, withServer } from './helpers/op-kit.ts';
import type { Failure, ToolResult, Warning } from '../contracts/kernel.d.mts';

/** Страница выдачи (`mcp.page`) в читаемых полях. */
type PageInfo = { readonly mode: string; readonly total: number; readonly start: number; readonly end: number; readonly complete: boolean; readonly cursor?: string };
/** Страница выдачи: успешная ветвь с `mcp.page`; форма `data` — по режиму страницы. */
type Paged<D> = { readonly data: D; readonly mcp: { readonly page: PageInfo } };
/** Выдача вызова: ветви (успех, отказ, ошибка) взаимоисключающи, поэтому `data`, `mcp` и `error` необязательны и читаются через `!` там, где тест ожидает ветвь. */
type Payload<D = unknown> = {
  readonly operation?: string; readonly data?: D; readonly error?: Failure['error'];
  readonly mcp?: { readonly warnings?: readonly Warning[]; readonly page?: PageInfo };
};
/** Данные страницы: срез массива (items) или строка base64 (json-bytes). */
type Fragment = readonly unknown[] | string;

async function invoke(contents: string, argv: readonly string[] = []) {
  const { run, frame } = await callOnce({ name: READER, args: CASES[READER].args, contents, key: KEY, argv });
  assert.deepEqual([run.code, run.posts.length, run.counters.unexpected], [0, 3, 0]);
  assertClean(run.stdout, 'stdout');
  assertClean(run.stderr, 'stderr');
  return { run, frame, value: payload(frame as ToolResult) as Payload };   // `as`: кадр вызова — результат инструмента; ветви выдачи различаются полями, тест читает нужные
}

test(`${READER}: пропуск, пустой массив, nil позиции и отсутствие COMMENT`, async () => {
  const absent = await invoke('');
  assert.deepEqual([absent.frame.isError, absent.value], [undefined, { operation: READER, mcp: { close: 'closed', dataState: 'absent' } }]);
  const { COMMENT, ...without } = FIX;
  for (const data of [[], [FIX, null, without]]) {
    const out = await invoke(contentsOf(READER, data));
    assert.deepEqual([out.frame.isError, out.value.data], [undefined, data]);
  }
  const nil = await invoke(nilElement(`${READER}Result`));
  assert.deepEqual([nil.frame.isError, nil.value.error!.code, nil.value.error!.outcome, 'data' in nil.value], [true, 'bad_receipt', null, false]);
});

test(`${READER}: полная запись, отличие только в TYPE_ID, принимаются обе границы xs:int`, async () => {
  for (const [valid, invalid] of [[-2147483648, -2147483649], [2147483647, 2147483648]] as const) {
    const control = [{ ...FIX, TYPE_ID: valid }];
    const accepted = await invoke(contentsOf(READER, control));
    assert.deepEqual([accepted.frame.isError, accepted.value.data], [undefined, control]);
    const refused = await invoke(contentsOf(READER, [{ ...FIX, TYPE_ID: invalid }]));
    assert.deepEqual([refused.frame.isError, refused.value.error?.code, refused.value.error?.phase, 'data' in refused.value],
      [true, 'xml_invalid', 'method', false]);
  }
});

test(`${READER}: несовпадение ID отмечается без значений; регистр совпавшего ID сохраняется`, async () => {
  const different = { ...FIX, PERSON_ID: ZERO };
  const data = [{ ...FIX, PERSON_ID: FIX.PERSON_ID.toUpperCase() }, different, null];
  const control = await invoke(contentsOf(READER, [data[0]!, null]));   // `!`: первая запись списка задана выше
  assert.deepEqual(control.value, { operation: READER, data: [data[0], null], mcp: { close: 'closed' } });
  const result = await invoke(contentsOf(READER, data));
  assert.deepEqual([result.frame.isError, result.value.data, result.value.mcp!.warnings?.map(({ code }) => code)],
    [undefined, data, ['schedule_fix_person_mismatch']]);
  for (const id of [FIX.PERSON_ID, ZERO]) assert.ok(!JSON.stringify(result.value.mcp!.warnings).includes(id));
});

const records = Array.from({ length: 503 }, (_, index) => index === 250 ? null : { ...FIX, COMMENT: `Поправка №${index}` });

test(`${READER}: отражение в последней полной записи не выпускает первую страницу`, async () => {
  const control = await invoke(contentsOf(READER, records), ['--max-frame-bytes=8192']);
  assert.deepEqual([control.frame.isError, control.value.mcp!.page!.mode, control.value.mcp!.page!.complete], [undefined, 'items', false]);
  for (const marker of [KEY.toUpperCase(), ...Object.values(CREDENTIALS)]) {
    const contents = contentsOf(READER, [...records.slice(0, -1), { ...records.at(-1), COMMENT: marker }]);
    assert.ok(contents.includes(marker));
    const out = await invoke(contents, ['--max-frame-bytes=8192']);
    assert.deepEqual([out.frame.isError, out.value.error!.code, out.value.error!.phase, 'data' in out.value, 'mcp' in out.value],
      [true, 'unsafe_output', 'deliver', false, false]);
  }
});

for (const mode of ['items', 'json-bytes'] as const) {
  test(`${READER}: ${mode} — точная сборка и повтор страницы без POST`, async () => {
    const data = mode === 'items' ? records : [{ ...FIX, COMMENT: 'Я <&>'.repeat(4000) }, null, FIX];
    const limit = 8192;
    const out = await withServer({ argv: [...S1_ARGV, `--allow-rule=name:${READER}`, `--max-frame-bytes=${limit}`],
      replies: s1Replies('1.1', READER, contentsOf(READER, data), KEY) }, async ({ call }) => {
      let step = await call(READER, CASES[READER].args);
      let offset = 0;
      const collected: (readonly unknown[] | Buffer)[] = [];
      const total = mode === 'items' ? data.length : Buffer.byteLength(JSON.stringify(data));
      for (;;) {
        assert.ok(step.bytes <= limit);
        assert.equal(step.result!.isError, undefined, JSON.stringify((step.result!.structuredContent as { readonly error?: unknown }).error));   // `!`: на каждый вызов приходит ответ с result; `as`: ветвь отказа несёт error
        assertClean(JSON.stringify(step.result), mode);
        const { data: fragment, mcp: { page } } = payload(step.result as ToolResult) as Paged<Fragment>;   // `as`: result вызова — результат инструмента со страницей
        const part = mode === 'items' ? fragment as readonly unknown[] : Buffer.from(fragment as string, 'base64');   // `as`: форма data следует за режимом страницы
        assert.ok(part.length > 0);
        assert.deepEqual([page.mode, page.total, page.start, page.end], [mode, total, offset, offset + part.length]);
        offset = page.end;
        collected.push(part);
        if (page.complete) {
          assert.deepEqual([page.cursor, offset], [undefined, total]);
          break;
        }
        step = await call(READER, { mcpCursor: page.cursor });
        if (collected.length === 1) {
          assert.deepEqual((await call(READER, { mcpCursor: page.cursor })).result, step.result);
          const invalid = await call(READER, { mcpCursor: `${page.cursor}A` });
          assert.deepEqual([invalid.result!.isError, (payload(invalid.result as ToolResult) as Payload).error!.code], [true, 'cursor_invalid']);   // `!`, `as`: ответ с result — отказ ядра
        }
      }
      assert.ok(collected.length > 1);
      return mode === 'items' ? collected.flat() : JSON.parse(Buffer.concat(collected as Buffer[]).toString('utf8'));   // `as`: в режиме json-bytes страницы — Buffer
    });
    assert.deepEqual([out.code, out.value, out.posts.length, out.counters.unexpected], [0, data, 3, 0]);
    assertClean(out.stderr, mode);
  });
}

test(`${READER}: целый кадр ровно в пределе, минус байт даёт страницы`, async () => {
  const data = records.slice(0, 100);
  const contents = contentsOf(READER, data);
  const first = await invoke(contents);
  assert.deepEqual(first.value.data, data);
  const size = frameBytesOf(first.run);
  assert.ok(size > 4096);
  const exact = await invoke(contents, [`--max-frame-bytes=${size}`]);
  assert.deepEqual([frameBytesOf(exact.run), exact.value.data, exact.value.mcp!.page], [size, data, undefined]);
  const under = await invoke(contents, [`--max-frame-bytes=${size - 1}`]);
  assert.deepEqual([under.frame.isError, under.value.mcp!.page!.mode, under.value.mcp!.page!.complete], [undefined, 'items', false]);
  assert.ok(frameBytesOf(under.run) < size);
});
