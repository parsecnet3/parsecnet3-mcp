// GetAnyData и GetHardwareEvents*: локальная пагинация одного ответа, без повторного чтения очереди.
import assert from 'node:assert/strict';
import test from 'node:test';
import { frameBytesOf } from './helpers/contract-doubles.mjs';
import { opOf } from './helpers/session-kit.mjs';
import { ARGS, READS, eventRig, reading } from './helpers/subscriptions-kit.mjs';
import { assemble, assertContiguous, pageOf } from './helpers/territory-reads-kit.mjs';

test('GetAnyData: чужой и истёкший курсоры сохраняют not_sent без POST', async () => {
  const name = 'GetAnyData';
  const op = opOf(name);
  const items = Array.from({ length: 60 }, (_, index) => `Строка ${index}: ${'Ж'.repeat(100)}`);
  const owner = eventRig({ frameBytes: 4096, replies: [reading(name, items)], budgets: { 'snapshot-ttl': 2 } });
  const other = eventRig({ replies: [] });
  const first = await owner.run(op, { sessionRef: owner.sessionRef });
  const page = pageOf(first);
  assert.equal(page?.complete, false);
  const args = { mcpCursor: page.cursor };
  const invalid = await other.run(op, args);
  owner.clock.advance(2001);
  const expired = await owner.run(op, args);
  for (const [result, code] of [[invalid, 'cursor_invalid'], [expired, 'cursor_expired']]) {
    assert.deepEqual([result.isError, result.structuredContent.error?.code, result.structuredContent.error?.outcome],
      [true, code, 'not_sent']);
  }
  assert.deepEqual([owner.calls.length, other.calls.length], [1, 0]);
});

for (const name of READS) {
  const op = opOf(name);
  const small = ['', null, ...Array.from({ length: 60 }, (_, i) => `{"Index":${i},"Resolved":"Тест 🛰️"}`)];
  for (const [mode, items] of [['items', small], ['json-bytes', [...small.slice(0, 3), 'Событие\u2028🛰️'.repeat(800), ...small.slice(3)]]]) {
    test(`${name}: ${mode}, точная сборка и повторы без POST`, async () => {
      const frameBytes = 4096;
      const kit = eventRig({ frameBytes, replies: [reading(name, items)], budgets: { 'snapshot-ttl': 2 } });
      const first = await kit.run(op, { sessionRef: kit.sessionRef, ...ARGS[name] });
      const results = [first];
      assert.equal(pageOf(first)?.mode, mode);
      const cursor = pageOf(first).cursor;
      const next = (mcpCursor) => kit.run(op, { mcpCursor });
      while (!pageOf(results.at(-1)).complete) {
        assert.ok(results.length < 100);
        results.push(await next(pageOf(results.at(-1)).cursor));
      }
      assert.deepEqual(await next(cursor), results[1]);
      assertContiguous(results);
      assert.deepEqual(assemble(results).data, items);
      for (const frame of results) {
        assert.ok(frameBytesOf(frame, 7) <= frameBytes);
        assert.deepEqual(JSON.parse(frame.content[0].text), frame.structuredContent);
      }
      const other = eventRig({ replies: [] });
      const otherOp = opOf(READS.find((otherName) => otherName !== name));
      for (const result of [await other.run(op, { mcpCursor: cursor }), await kit.run(otherOp, { mcpCursor: cursor })]) {
        const { code, outcome } = result.structuredContent.error;
        assert.deepEqual([code, outcome], ['cursor_invalid', null]);
      }
      kit.clock.advance(2001);
      const { code, outcome } = (await next(cursor)).structuredContent.error;
      assert.deepEqual([code, outcome], ['cursor_expired', null]);
      assert.deepEqual([kit.calls.length, other.calls.length], [1, 0]);
    });
  }

  test(`${name}: целый ответ в точной границе кадра, на байт меньше включаются страницы`, async () => {
    async function read(frameBytes) {
      const kit = eventRig({ frameBytes, replies: [reading(name, small)] });
      const frame = await kit.run(op, { sessionRef: kit.sessionRef, ...ARGS[name] });
      assert.equal(kit.calls.length, 1);
      return frame;
    }
    const size = frameBytesOf(await read(), 7);
    const exact = await read(size);
    assert.deepEqual(exact.structuredContent, { operation: name, data: small, mcp: {} });
    assert.equal(frameBytesOf(exact, 7), size);
    const paged = await read(size - 1);
    assert.equal(pageOf(paged)?.complete, false);
    assert.ok(frameBytesOf(paged, 7) <= size - 1);
  });
}
