import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Readable, Writable } from 'node:stream';
import { LIMITS } from '../src/limits.ts';
import { RPC, ToolError } from '../src/errors.ts';
import type { RpcTool } from '../contracts/kernel.d.mts';
import type { LocalTool, Server } from '../src/rpc.ts';
import type { SchemaNode } from '../src/schema.ts';
import { serveStdio } from '../src/transport.ts';
import { makeServer, ready, send, INIT, req, call } from './helpers/server.ts';

const MAX = LIMITS.maxResponseBytes;
const NO_ARGS: SchemaNode = { type: 'object', properties: {}, additionalProperties: false };
const frameBytes = (line: string) => Buffer.byteLength(line, 'utf8') + 1; // + LF
/** Инструмент без обработчика нужен только листингу: вызванный, он падает (в сценариях файла такие вызовы не происходят). */
const tool = (name: string, handler: () => unknown = () => { throw new Error('обработчик не предусмотрен сценарием'); }, extra: { description?: string } = {}) => ({ name, title: 't', description: 'RPC test tool', annotations: {}, inputSchema: NO_ARGS, handler, ...extra });

async function session(registry: readonly (RpcTool | LocalTool)[], logger?: (message: string) => void) {
  const { server } = await ready({ registry, logger });
  return server;
}
const raw = (server: Server, msg: unknown) => server.handleLine(Buffer.from(JSON.stringify(msg))) as Promise<string>;   // `as`: у каждого запроса файла есть id, значит ответ — строка, не null

/** Запись листинга: поле, которое читают проверки этого файла. */
type Named = { readonly name: string };

test('кадр ответа ограничен по UTF-8 байтам вместе с LF: структурный ответ + дубль в тексте + id + обёртка', async () => {
  let n = 0;
  const server = await session([tool('pad', () => ({ p: 'я'.repeat(n) }))]);
  for (const id of [1, 'x', 'x'.repeat(128), '\u0001'.repeat(128), 'я'.repeat(128), '😀'.repeat(60)]) {
    const attempt = async (len: number) => {
      n = len;
      const line = await raw(server, call(id, 'pad', {}));
      assert.ok(frameBytes(line) <= MAX, `кадр ${frameBytes(line)} > ${MAX} при n=${len}`);
      assert.equal(/[\n\r]/.test(line), false);
      const msg = JSON.parse(line);
      assert.deepEqual(msg.id, id);
      return { msg, line };
    };
    const isFull = (m: { result?: { structuredContent?: unknown } }) => m.result?.structuredContent !== undefined;
    let lo = 0;
    let hi: number = MAX; // верхняя оценка заведомо больше предела
    while (hi - lo > 1) {
      const mid = Math.floor((lo + hi) / 2);
      if (isFull((await attempt(mid)).msg)) lo = mid; else hi = mid;
    }
    assert.ok(lo > 1000, 'допустимый ответ должен быть содержательным');
    const edge = await attempt(lo);
    assert.ok(isFull(edge.msg));
    const over = await attempt(lo + 1);
    assert.equal(over.msg.result.isError, true, 'сверх предела — короткая ошибка выполнения');
    assert.equal(over.msg.result.structuredContent, undefined);
    assert.ok(frameBytes(over.line) < 1200, 'короткий кадр (id до 128 символов в худшем случае экранируется в ~768 байт)');
    assert.match(over.msg.result.content[0].text, /размер/);
  }
});

test('кириллица: ответ ~140 КБ в тексте + столько же в structuredContent не проходит (раньше считалось по UTF-16)', async () => {
  const server = await session([tool('cyr', () => ({ p: 'я'.repeat(70_000) }))]);
  const line = await raw(server, call(5, 'cyr', {}));
  assert.ok(frameBytes(line) <= MAX);
  assert.equal(JSON.parse(line).result.isError, true);
});

test('tools/list: непомещающееся определение не пропускается даже посреди обхода; короткая ошибка, ping доступен', async () => {
  const server = await session([tool('first'), tool('huge', undefined, { description: 'я'.repeat(MAX) }), tool('last')]);
  const cursor = (await send(server, req(6, 'tools/list'))).result?.nextCursor;
  assert.equal(typeof cursor, 'string');
  const line = await raw(server, req(7, 'tools/list', { cursor }));
  assert.ok(frameBytes(line) < 600);
  const msg = JSON.parse(line);
  assert.equal(msg.id, 7);
  assert.equal(msg.error.code, RPC.INTERNAL_ERROR);
  assert.equal(msg.error.message, 'Response too large');
  assert.equal(msg.result, undefined);
  assert.equal(await raw(server, req(7, 'tools/list', { cursor })), line);
  // сервер продолжает работать
  assert.deepEqual(JSON.parse(await raw(server, req(8, 'ping'))).result, {});
});

test('tools/list: на последней странице ровно 200000 байт с LF; ещё байт id требует другую границу', async () => {
  const id = 'ю😀\u2028"\n', mark = '🚪я\u2029\\';
  const registry = [tool('A', undefined, { description: mark }), tool('B')];
  // Эти две короткие записи дают эталон публичной формы и реального обрамления stdio.
  const base = await raw(await session(registry), req(id, 'tools/list'));
  registry[0]!.description += 'x'.repeat(MAX - frameBytes(base));   // `!`: в реестре две записи
  const server = await session(registry);
  const edge = await raw(server, req(id, 'tools/list'));
  assert.equal(frameBytes(edge), MAX);
  assert.deepEqual(Object.keys(JSON.parse(edge).result), ['tools']);
  const over = await raw(server, req(id + 'a', 'tools/list'));
  assert.ok(frameBytes(over) <= MAX);
  const { tools, nextCursor } = JSON.parse(over).result;
  assert.equal(typeof nextCursor, 'string');
  assert.deepEqual(tools.map((t: Named) => t.name), ['A']);
  const tail = await send(server, req(12, 'tools/list', { cursor: nextCursor }));
  assert.deepEqual(tail.result, { tools: [JSON.parse(base).result.tools[1]] });
});

test('tools/list: нефинальная страница измеряется с выданным курсором и меняющимся экранированным id', async () => {
  const stub = (name: string, description: string) => tool(name, undefined, { description });
  const b = stub('B', 'я😀\u2028\n'.repeat(4000)), c = stub('C', 'x');
  const plain = await raw(await session([b, c]), req('', 'tools/list'));
  c.description += 'x'.repeat(MAX - frameBytes(plain) - 320);
  const server = await session([stub('A', 'a'.repeat(180_000)), b, c, stub('D', 'd'.repeat(1000))]);
  const start = (await send(server, req(1, 'tools/list'))).result.nextCursor;
  const page = (id: string) => raw(server, req(id, 'tools/list', { cursor: start }));
  const measured = await page('');
  const expected = JSON.parse(measured).result;
  assert.deepEqual(expected.tools.map((t: Named) => t.name), ['B', 'C']);
  assert.equal(typeof expected.nextCursor, 'string');
  const remaining = MAX - frameBytes(measured);
  assert.ok(remaining > 0 && remaining < 700);
  const id = '\x00'.repeat(Math.floor(remaining / 6)) + 'x'.repeat(remaining % 6);
  const exact = await page(id);
  assert.equal(frameBytes(exact), MAX);
  assert.deepEqual(JSON.parse(exact).result, expected);
  const smallerPage = await page(id + 'z');
  assert.ok(frameBytes(smallerPage) <= MAX);
  const smaller = JSON.parse(smallerPage).result;
  assert.deepEqual(smaller.tools.map((t: Named) => t.name), ['B']);
  assert.notEqual(smaller.nextCursor, expected.nextCursor);
  assert.deepEqual((await send(server, req(4, 'tools/list', { cursor: smaller.nextCursor }))).result.tools.map((t: Named) => t.name), ['C', 'D']);
  assert.deepEqual((await send(server, req('новый id', 'tools/list', { cursor: expected.nextCursor }))).result.tools.map((t: Named) => t.name), ['D']);
});

test('ответы небольших размеров не затронуты: ping, ошибки, обычные вызовы', async () => {
  const server = await session([tool('GetVersion', () => ({ version: '9.9.9.9-test' }))]);
  for (const m of [req(1, 'ping'), req(2, 'nope/method'), call(3, 'GetVersion', {}), req(4, 'tools/list', {})]) {
    const line = await server.handleLine(Buffer.from(JSON.stringify(m))) as string;   // `as`: у каждого запроса есть id — ответ строка
    assert.ok(frameBytes(line) <= MAX);
  }
  assert.deepEqual((await send(server, call(5, 'GetVersion', {}))).result.structuredContent, { version: '9.9.9.9-test' });
});

async function errorCall(thrower: () => unknown, logs: string[]) {
  const server = await session([tool('GetVersion', thrower)], (m) => logs.push(m));
  return send(server, call(1, 'GetVersion', {}));
}

const normalizedMessage = 'Служба версии недоступна или отклонила запрос.';

test('типизированный ToolError → безопасное isError, без результата, RPC-ошибки и записи в журнал', async () => {
  for (const detail of [undefined, 'Повтор не выполнялся.']) {
    const logs: string[] = [];
    const r = await errorCall(() => { throw new ToolError('version_unavailable', detail); }, logs);
    assert.deepEqual(r, {
      jsonrpc: '2.0', id: 1, result: {
        isError: true, content: [{ type: 'text', text: detail ? `${normalizedMessage} ${detail}` : normalizedMessage }],
      },
    });
    assert.deepEqual(logs, []);
  }
});

test('неизвестные ошибки маскируются как Internal error даже при совпадающем сообщении; лог без содержания', async () => {
  const secret = 'SYNTHETIC_SECRET_ERROR';
  const variants = [
    () => { throw new Error(secret); },
    () => { throw new Error(normalizedMessage); },
    () => { throw new Error(`${normalizedMessage} ${secret}`); },
    () => { throw new TypeError(normalizedMessage); },
    () => { throw new RangeError(secret); },
    () => { class Sub extends Error {} throw new Sub(normalizedMessage); },
    () => { throw secret; },
    () => { throw { name: 'ToolError', message: normalizedMessage, detail: secret }; },
    () => { throw null; },
  ];
  for (const thrower of variants) {
    const logs: string[] = [];
    const r = await errorCall(thrower, logs);
    assert.deepEqual(r, { jsonrpc: '2.0', id: 1, error: { code: RPC.INTERNAL_ERROR, message: 'Internal error' } });
    assert.equal(JSON.stringify(r).includes('SYNTHETIC'), false);
    assert.equal(logs.length, 1);
    assert.equal(logs[0]!.includes('SYNTHETIC'), false);   // `!`: длина проверена строкой выше
    assert.equal(logs[0]!.includes(normalizedMessage), false);
  }
});

test('notifications/initialized: неверная форма params не переводит в ready; _meta допустим', async () => {
  for (const params of [5, 'x', [], [{}], null, true, { _meta: 5 }, { _meta: [] }, { _meta: null }, { _meta: 'x' }]) {
    const { server } = makeServer();
    await send(server, INIT);
    assert.equal(await send(server, { jsonrpc: '2.0', method: 'notifications/initialized', params }), null, JSON.stringify(params));
    assert.equal((await send(server, req(2, 'tools/list', {}))).error.code, RPC.INVALID_REQUEST, `не должен стать ready: ${JSON.stringify(params)}`);
    assert.equal(await send(server, { jsonrpc: '2.0', method: 'notifications/initialized', params: { _meta: { 'example.client/sessionID': 'x' } } }), null);
    assert.deepEqual((await send(server, req(3, 'tools/list', {}))).result.tools, [], 'корректное уведомление работает');
  }
  for (const params of [undefined, {}, { _meta: {} }, { _meta: { progressToken: 1 }, extra: 1 }]) {
    const { server } = makeServer();
    await send(server, INIT);
    await send(server, { jsonrpc: '2.0', method: 'notifications/initialized', ...(params === undefined ? {} : { params }) });
    assert.deepEqual((await send(server, req(2, 'tools/list', {}))).result.tools, [], JSON.stringify(params));
  }
});

test('входной stdio-кадр: ровно предел UTF-8 допустим, лишний кадр отбрасывается до LF, следующий читается', async () => {
  const { server } = makeServer();
  const limit = LIMITS.maxMessageBytes;
  const frame = Buffer.from('{"jsonrpc":"2.0","id":9,"method":"ping","params":{"tag":"я"}}');
  const edge = Buffer.concat([frame, Buffer.alloc(limit - frame.length, 0x20)]);
  const input = Readable.from([edge, Buffer.from('\n'), edge, Buffer.from(' '), Buffer.from('\n'), Buffer.from('{"jsonrpc":"2.0","id":10,"method":"ping"}\n')]);
  const chunks: Buffer[] = [];
  const output = new Writable({ write(chunk, _encoding, done) { chunks.push(chunk); done(); } });
  const result = await serveStdio({ input, output, handleLine: server.handleLine, oversize: server.oversize, internalError: server.internalError, maxLineBytes: limit });
  assert.deepEqual(result, { ok: true });
  const replies = Buffer.concat(chunks).toString('utf8').trimEnd().split('\n').map((line) => JSON.parse(line));
  assert.deepEqual(replies, [
    { jsonrpc: '2.0', id: 9, result: {} },
    { jsonrpc: '2.0', id: null, error: { code: RPC.INVALID_REQUEST, message: 'Message too large' } },
    { jsonrpc: '2.0', id: 10, result: {} },
  ]);
});
