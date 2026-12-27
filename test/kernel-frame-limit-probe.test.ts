// The frame-limit marker `LIMIT_PROBE` is NOT a `ToolResult`: it has no `content` item, and `toRpcTool` passes it to `frame.measure` of the frame it was given, AFTER the executor ran. A measurer
// that reads `content[0].text` must tell the marker apart (by identity); the type of `FrameContext['measure']` says so, and this test runs one synthetic call without a network.
import assert from 'node:assert/strict';
import test from 'node:test';
import type { FrameContext, FrameLimitProbe, Operation, ToolResult } from '../contracts/kernel.d.mts';
import { createRpcFrame, LIMIT_PROBE } from '../src/kernel/rpc-tools-frame.ts';
import { toRpcTool } from '../src/kernel/rpc-tools.ts';

const MAX = 1 << 20;
type Definition = Pick<Operation, 'name' | 'title' | 'description' | 'annotations' | 'inputSchema' | 'outputSchema'>;
// `as`: `toRpcTool` reads only these six fields of the operation to build the public definition (the rest of `Operation` is not used there).
const op = Object.freeze<Definition>({
  name: 'SyntheticProbe', title: 'Синтетическая операция (SyntheticProbe)', description: 'Синтетическая операция для проверки кадра.',
  annotations: { title: 'Синтетическая операция (SyntheticProbe)', readOnlyHint: true, idempotentHint: true, destructiveHint: false, openWorldHint: true },
  inputSchema: { type: 'object', properties: {}, additionalProperties: false }, outputSchema: { type: 'object', oneOf: [{ type: 'object' }] },
}) as Operation;

const structuredContent = { operation: 'SyntheticProbe', data: 1, mcp: {} };
// `as`: a synthetic successful result of the executor double; its shape is what `assertToolResult` of `toRpcTool` accepts.
const good = { content: [{ type: 'text', text: JSON.stringify(structuredContent) }], structuredContent } as ToolResult;

const isProbe = (result: ToolResult | FrameLimitProbe): result is FrameLimitProbe => result === LIMIT_PROBE;

test('the marker is passed to the measurer of the given frame after the executor, and a measurer that tells it apart serves one synthetic call', async () => {
  const events: string[] = [];
  const seen: unknown[] = [];
  const frame: FrameContext = {
    // reads `content[0].text`, as a measurer of a host may: the marker has no such item, so it is answered first
    measure: (result) => {
      if (isProbe(result)) { events.push('measure:marker'); seen.push(result); return { actual: 0, max: MAX }; }
      events.push('measure:result');
      return { actual: result.content[0].text.length, max: MAX };
    },
    fits: () => true,
    fitsWorstCase: () => true,
  };
  const tool = toRpcTool(op, async () => { events.push('execute'); return good; });
  const result = await tool.invoke({}, frame);
  assert.equal(result, good, 'the result of the executor is returned as it is');
  assert.deepEqual(events, ['execute', 'measure:marker'], 'the marker is measured once, after the executor');
  assert.equal(seen[0], LIMIT_PROBE, 'by identity');
});

test('the marker has no content item and is not a result: the executor never sees it, and the frame of the RPC layer measures it as the empty result', async () => {
  assert.equal(LIMIT_PROBE.content.length, 0);
  assert.ok(Object.isFrozen(LIMIT_PROBE) && Object.isFrozen(LIMIT_PROBE.content));
  const frame = createRpcFrame({ maxBytes: 4096, id: 7 });
  const empty = Buffer.byteLength('{"jsonrpc":"2.0","id":7,"result":{"content":[],"structuredContent":{}}}\n', 'utf8');
  assert.deepEqual(frame.measure(LIMIT_PROBE), { actual: empty, max: 4096 });
  const received: unknown[] = [];
  await toRpcTool(op, async (...args) => { received.push(...args); return good; }).invoke({}, frame);
  assert.ok(!received.includes(LIMIT_PROBE), 'the executor receives the operation, the arguments and the frame, never the marker');
});
