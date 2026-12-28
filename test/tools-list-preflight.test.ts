import assert from 'node:assert/strict';
import test from 'node:test';
import { createServer } from '../src/rpc.ts';
import type { LocalTool } from '../src/rpc.ts';

test('предзапуск: полная последняя страница может быть меньше одиночной страницы с nextCursor', async () => {
  const refuse = (): never => { throw new Error('this scenario lists the tools and never calls one'); };
  const definitions = [
    { name: 'A', description: 'я'.repeat(250) + '\u2028', inputSchema: {}, handler: refuse },
    { name: 'B', description: '', inputSchema: {}, handler: refuse },
  ] satisfies readonly LocalTool[];
  const frame = JSON.stringify({ jsonrpc: '2.0', id: 0, result: { tools: definitions } }).replaceAll('\u2028', '\\u2028');
  const cursorFrame = JSON.stringify({ jsonrpc: '2.0', id: 0, result: { tools: definitions.slice(0, 1), nextCursor: '-'.repeat(36) } })
    .replaceAll('\u2028', '\\u2028');
  const minimum = Buffer.byteLength(frame + '\n');
  assert.ok(minimum < Buffer.byteLength(cursorFrame + '\n'), 'обязательное место под курсор дало бы ложный отказ');
  const boot = (maxFrameBytes: number) => createServer({
    registry: definitions, policy: { enabled: ['A', 'B'] }, ctx: {},
    identity: { name: 'synthetic', title: '', version: '1', instructions: '' }, profile: { maxFrameBytes, preflightToolList: true },
  });
  assert.throws(() => boot(minimum - 1), { minimumBytes: minimum });
  const server = boot(minimum);
  const send = (method: string, params?: unknown, id?: number) => server.handleLine(Buffer.from(JSON.stringify({ jsonrpc: '2.0', method, params, id })));
  const init = await send('initialize', { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'synthetic', version: '1' } }, 1);
  assert.ok(JSON.parse(init!).result.capabilities.tools);
  assert.equal(await send('notifications/initialized'), null);
  assert.equal(await send('tools/list', undefined, 0), frame);
});
