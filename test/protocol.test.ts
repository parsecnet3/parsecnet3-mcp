import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { makeServer, send, INIT, READY, req, call, ready, TEST_IDENTITY } from './helpers/server.ts';
import { validate, assertValidSchema } from '../src/schema.ts';
import { LIMITS } from '../src/limits.ts';
import { RPC } from '../src/errors.ts';
import type { LocalTool, Server, ServerIdentity } from '../src/rpc.ts';
import type { SchemaNode } from '../src/schema.ts';

const TAG = 'SYNTHETIC_NORETURN_9001';
const VERSION = { operation: 'GetVersion', version: '9.9.9.9-test' };
const NO_ARGS: SchemaNode = { type: 'object', properties: {}, additionalProperties: false };

/**
 * Синтетические инструменты с обработчиком (форма локального инструмента rpc-слоя, как у matrix_status): «версия» без аргументов с outputSchema и «справочник»
 * с обязательным целым аргументом. Прежние сетевые адаптеры удалены; сети нет — обработчик только записывает вызов.
 */
function adapters() {
  const calls: string[] = [];
  const version = {
    name: 'GetVersion', title: 'Версия службы (синтетика)', description: 'Синтетический инструмент версии для проверки RPC-слоя.',
    annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: true }, inputSchema: NO_ARGS,
    outputSchema: { type: 'object', properties: { operation: { type: 'string' }, version: { type: 'string' } }, required: ['operation', 'version'], additionalProperties: false },
    handler: () => { calls.push('GetVersion'); return { ...VERSION }; },
  } satisfies LocalTool;
  const types = {
    name: 'GetTransactionTypes', title: 'Типы транзакций (синтетика)', description: 'Синтетический справочник с обязательной маской для проверки RPC-слоя.',
    annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
    inputSchema: { type: 'object', properties: { classMask: { type: 'integer', minimum: 1, maximum: Number.MAX_SAFE_INTEGER } }, required: ['classMask'], additionalProperties: false },
    handler: ({ classMask }: { classMask: number }) => { calls.push('GetTransactionTypes'); return { classMask }; },
  } satisfies LocalTool;
  return { calls, registry: [version, types] };
}

/** Инструмент из ответа `tools/list`: поля, которые читают проверки этого файла. */
type Listed = { readonly name: string; readonly description: string; readonly inputSchema: SchemaNode; readonly outputSchema?: SchemaNode; readonly annotations: Readonly<Record<string, boolean>> };

async function listTools(server: Server): Promise<Listed[]> {
  return (await send(server, req(2, 'tools/list', {}))).result.tools;
}

test('initialize: согласование версии и честные capabilities', async () => {
  const { server } = makeServer();
  const r = await send(server, INIT);
  assert.equal(r.jsonrpc, '2.0');
  assert.equal(r.id, 1);
  assert.equal(r.result.protocolVersion, '2025-11-25');
  assert.deepEqual(r.result.capabilities, { tools: { listChanged: false } });
  assert.equal(r.result.serverInfo.name, 'rpc-test');
  assert.equal(r.result.serverInfo.title, 'Проверка RPC');
  assert.equal(typeof r.result.serverInfo.version, 'string');
  assert.equal(r.result.instructions, 'Синтетический экземпляр для проверки RPC.');
});

test('initialize: неподдерживаемая версия клиента — сервер отвечает своей', async () => {
  for (const v of ['2099-01-01', '2024-11-05', '2025-06-18', 'x']) {
    const { server } = makeServer();
    const r = await send(server, { ...INIT, params: { ...INIT.params, protocolVersion: v } });
    assert.equal(r.result.protocolVersion, '2025-11-25', v);
  }
});

test('initialize: неверные параметры → -32602 без отражения', async () => {
  const bads = [
    undefined, {}, { protocolVersion: 5, capabilities: {}, clientInfo: { name: 'a', version: '1' } },
    { protocolVersion: '2025-11-25', clientInfo: { name: 'a', version: '1' } },
    { protocolVersion: '2025-11-25', capabilities: {} },
    { protocolVersion: '2025-11-25', capabilities: [], clientInfo: { name: 'a', version: '1' } },
    { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 5, version: '1' } },
    { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: TAG } },
  ];
  for (const params of bads) {
    const { server } = makeServer();
    const r = await send(server, req(1, 'initialize', params));
    assert.equal(r.error.code, RPC.INVALID_PARAMS, JSON.stringify(params));
    assert.equal(JSON.stringify(r).includes(TAG), false);
  }
});

test('жизненный цикл: до initialize разрешён только ping; initialize один раз; нужен notifications/initialized', async () => {
  const { registry, calls } = adapters();
  const { server } = makeServer({ registry });
  assert.equal(server.state, 'new');
  assert.deepEqual((await send(server, req(5, 'ping'))).result, {});
  assert.equal((await send(server, req(6, 'tools/list', {}))).error.code, RPC.INVALID_REQUEST);
  assert.equal((await send(server, call(7, 'GetVersion', {}))).error.code, RPC.INVALID_REQUEST);
  assert.equal(await send(server, READY), null, 'initialized до initialize игнорируется');
  assert.equal(server.state, 'new');
  assert.equal((await send(server, req(6, 'tools/list', {}))).error.code, RPC.INVALID_REQUEST);
  assert.ok((await send(server, INIT)).result);
  assert.equal(server.state, 'initializing');
  assert.equal((await send(server, { ...INIT, id: 2 })).error.code, RPC.INVALID_REQUEST, 'повторный initialize');
  assert.equal((await send(server, req(3, 'tools/list', {}))).error.code, RPC.INVALID_REQUEST, 'ещё нет notifications/initialized');
  assert.equal((await send(server, call(8, 'GetVersion', {}))).error.code, RPC.INVALID_REQUEST);
  assert.deepEqual((await send(server, req(4, 'ping'))).result, {});
  assert.equal(await send(server, READY), null);
  assert.equal(server.state, 'ready');
  assert.deepEqual((await listTools(server)).map((tool) => tool.name), ['GetVersion', 'GetTransactionTypes']);
  assert.deepEqual((await send(server, req(6, 'ping'))).result, {});
  assert.deepEqual(calls, [], 'до разрешённого запроса обработчик не запускается');
});

test('уведомления никогда не получают ответа; неизвестные игнорируются', async () => {
  const { registry, calls } = adapters();
  const { server } = await ready({ registry });
  for (const method of ['notifications/cancelled', 'notifications/progress', 'notifications/roots/list_changed', 'notifications/unknown', 'tools/list', 'tools/call', 'ping']) {
    assert.equal(await send(server, { jsonrpc: '2.0', method, params: {} }), null, method);
  }
  assert.equal(await send(server, { jsonrpc: '2.0', method: 'tools/call', params: 5 }), null);
  assert.equal(await send(server, { jsonrpc: '2.0', method: 'tools/call', params: { name: 'GetVersion', arguments: {} } }), null);
  assert.deepEqual(calls, [], 'уведомление не исполняет инструмент');
});

test('конверт JSON-RPC: ошибки разбора и формы без падений', async () => {
  const { server } = await ready();
  const err = async (msg: unknown, code: number, id: number | null = null) => {
    const r = await send(server, msg);
    assert.equal(r.error.code, code, String(msg).slice(0, 40));
    assert.deepEqual(r.id, id);
    assert.equal(r.jsonrpc, '2.0');
    return r;
  };
  await err('{not json', RPC.PARSE_ERROR);
  await err(Buffer.from([0xff, 0xfe, 0x7b]), RPC.PARSE_ERROR);
  await err('[]', RPC.INVALID_REQUEST);
  await err('[{"jsonrpc":"2.0","id":1,"method":"ping"}]', RPC.INVALID_REQUEST);
  await err('5', RPC.INVALID_REQUEST);
  await err('"x"', RPC.INVALID_REQUEST);
  await err('null', RPC.INVALID_REQUEST);
  await err({ id: 1, method: 'ping' }, RPC.INVALID_REQUEST, 1);
  await err({ jsonrpc: '1.0', id: 1, method: 'ping' }, RPC.INVALID_REQUEST, 1);
  await err({ jsonrpc: '2.0', id: null, method: 'ping' }, RPC.INVALID_REQUEST);
  await err({ jsonrpc: '2.0', id: true, method: 'ping' }, RPC.INVALID_REQUEST);
  await err({ jsonrpc: '2.0', id: {}, method: 'ping' }, RPC.INVALID_REQUEST);
  await err({ jsonrpc: '2.0', id: 1.5, method: 'ping' }, RPC.INVALID_REQUEST);
  await err({ jsonrpc: '2.0', id: 'x'.repeat(129), method: 'ping' }, RPC.INVALID_REQUEST);
  await err({ jsonrpc: '2.0', id: 1, method: 5 }, RPC.INVALID_REQUEST, 1);
  await err({ jsonrpc: '2.0', id: 2, method: 'ping', params: 5 }, RPC.INVALID_PARAMS, 2);
  assert.equal(await send(server, ''), null, 'пустая строка игнорируется');
  assert.equal(await send(server, '   '), null);
  assert.equal(await send(server, { jsonrpc: '2.0', id: 9, result: {} }), null, 'ответы клиента игнорируются');
  assert.equal(await send(server, { jsonrpc: '2.0', id: 9, error: { code: 1, message: 'x' } }), null);
  assert.equal((await send(server, { jsonrpc: '2.0', id: 'abc', method: 'ping' })).id, 'abc');
  assert.equal((await send(server, '{"jsonrpc":"2.0","id":3,"method":"ping"}\r')).id, 3, 'CR в конце строки допустим');
});

test('очень глубокая вложенность не роняет сервер', async () => {
  const { server } = await ready();
  const r = await send(server, Buffer.from('['.repeat(30_000)));
  assert.ok(r.error);
  const second = await send(server, Buffer.from(`{"jsonrpc":"2.0","id":1,"method":"ping","params":${'['.repeat(20_000)}`));
  assert.ok(second.error);
  assert.deepEqual((await send(server, req(1, 'ping'))).result, {});
});

test('неизвестные методы и необъявленные возможности → -32601 без отражения имени', async () => {
  const { server } = await ready();
  for (const m of ['resources/list', 'prompts/list', 'logging/setLevel', 'completion/complete', 'tasks/list', 'resources/read', TAG]) {
    const r = await send(server, req(10, m, {}));
    assert.equal(r.error.code, RPC.METHOD_NOT_FOUND, m);
    assert.equal(JSON.stringify(r).includes(TAG), false);
  }
});

test('tools/list: публичная форма, валидные схемы, уникальные корректные имена', async () => {
  const { registry, calls } = adapters();
  const { server } = await ready({ registry });
  const tools = await listTools(server);
  assert.equal(tools[0]!.name, 'GetVersion');   // `!`: реестр адаптеров не пуст
  assert.deepEqual(tools[0]!.inputSchema, { type: 'object', properties: {}, additionalProperties: false });
  const names = tools.map((t) => t.name);
  assert.equal(new Set(names).size, names.length);
  for (const t of tools) {
    assert.match(t.name, /^[A-Za-z0-9_.-]{1,128}$/);
    assert.ok(typeof t.description === 'string' && t.description.length > 10);
    assert.equal(t.inputSchema.type, 'object');
    assertValidSchema(t.inputSchema);
    if (t.outputSchema) {
      assert.equal(t.outputSchema.type, 'object');
      assertValidSchema(t.outputSchema);
    }
    assert.deepEqual(Object.keys(t).filter((k) => !['name', 'title', 'description', 'inputSchema', 'outputSchema', 'annotations'].includes(k)), [], `лишние поля у ${t.name}`);
    assert.equal(t.inputSchema.additionalProperties, false, `схема ${t.name} закрыта`);
  }
  assert.deepEqual(names, ['GetVersion', 'GetTransactionTypes']);
  for (const t of tools) {
    // Справочник читает данные, но открывает/закрывает сеанс и не обещает отсутствие побочных эффектов.
    assert.equal(t.annotations.readOnlyHint, t.name === 'GetVersion', t.name);
    assert.equal(t.annotations.destructiveHint, false, t.name);
    assert.equal(t.annotations.openWorldHint, true, t.name);
  }
  assert.deepEqual(calls, []);
});

test('tools/list: непрозрачный nextCursor продолжает неизменный снимок без пропусков и вызовов', async () => {
  const calls: string[] = [];
  const registry = ['first', 'hidden', 'middle', 'last'].map(name => ({
    ...testTool(name, () => { calls.push(name); return { name }; }),
    description: 'я'.repeat(60_000),
  }));
  const enabled = ['last', 'middle', 'first'];
  const { server } = await ready({ registry, enabled });
  const expected = structuredClone(registry.filter(t => enabled.includes(t.name)).map(({ handler, ...def }) => def));
  // Позднее имя доступно независимо от листинга; запрет не зависит от позиции.
  assert.deepEqual((await send(server, call(2, 'last', {}))).result.structuredContent, { name: 'last' });
  assert.deepEqual((await send(server, call(3, 'hidden', {}))).error, { code: -32602, message: 'Unknown tool' });
  enabled.push('hidden');
  registry[2]!.description = 'после создания сервера';   // `!`: в реестре четыре инструмента
  const list = (id: number, cursor?: unknown) => send(server, req(id, 'tools/list', cursor === undefined ? {} : { cursor }));
  const a = await list(4);
  assert.equal(typeof a.result?.nextCursor, 'string', 'нет nextCursor большого снимка');
  assert.deepEqual(await list(4), a, 'второй обход с начала не меняет первый');
  const b = await list(5, a.result.nextCursor);
  assert.equal(typeof b.result?.nextCursor, 'string');
  assert.deepEqual(await list(5, a.result.nextCursor), b, 'повтор страницы воспроизводим');
  assert.notEqual(b.result.nextCursor, a.result.nextCursor);
  const c = await list(6, b.result.nextCursor);
  assert.deepEqual(Object.keys(c.result), ['tools']);
  assert.deepEqual([...a.result.tools, ...b.result.tools, ...c.result.tools], expected);
  assert.deepEqual(calls, ['last']);
  const other = await ready({ registry, enabled });
  assert.deepEqual((await send(other.server, req(7, 'tools/list', { cursor: a.result.nextCursor }))).error,
    { code: -32602, message: 'Invalid cursor' });
});

test('tools/list: неизвестный или нестроковый курсор → -32602; пустой снимок без nextCursor', async () => {
  const { server } = await ready();
  for (const cursor of ['', 'abc', '0', 5, null, false, {}, []]) {
    assert.deepEqual((await send(server, req(3, 'tools/list', { cursor }))).error, { code: -32602, message: 'Invalid cursor' });
  }
  assert.deepEqual((await send(server, req(3, 'tools/list'))).result, { tools: [] });
  assert.ok((await send(server, req(3, 'tools/list', { _meta: { progressToken: 1 } }))).result.tools);
});

test('tools/call: пустые/опущенные arguments, structuredContent по outputSchema и тот же JSON в тексте', async () => {
  for (const args of [{}, undefined]) {
    const { registry } = adapters();
    const { server } = await ready({ registry });
    const [tool] = await listTools(server);
    const { result } = await send(server, call(20, 'GetVersion', args));
    assert.notEqual(result.isError, true);
    assert.equal(result.content[0].type, 'text');
    assert.deepEqual(result.structuredContent, VERSION);
    assert.deepEqual(JSON.parse(result.content[0].text), VERSION);
    assert.deepEqual(validate(tool!.outputSchema!, result.structuredContent), []);   // `!`: GetVersion идёт первым и объявляет outputSchema
    assert.ok(result.content[0].text.length < LIMITS.maxResponseBytes);
  }
});

test('tools/call: ошибки аргументов — isError, без отражения значений и имён полей', async () => {
  const { registry, calls } = adapters();
  const { server } = await ready({ registry });
  const cases: [string, unknown][] = [
    ['GetVersion', { [TAG]: TAG }],
    ['GetVersion', { unexpected: TAG }],
    ...[{}, { classMask: 0 }, { classMask: -1 }, { classMask: Number.MAX_SAFE_INTEGER + 1 },
      { classMask: 1.5 }, { classMask: TAG }, { classMask: 1, [TAG]: TAG }].map((args): [string, unknown] => ['GetTransactionTypes', args]),
  ];
  for (const [name, args] of cases) {
    const r = await send(server, call(40, name, args));
    assert.equal(r.result?.isError, true, `${name} ${JSON.stringify(args).slice(0, 50)}`);
    assert.equal(r.result.content[0].type, 'text');
    assert.equal(JSON.stringify(r).includes(TAG), false, `${name}: значение отражено`);
    assert.equal(r.result.structuredContent, undefined);
  }
  assert.deepEqual(calls, [], 'невалидная схема проверяется до обработчиков');
});

test('tools/call: формы params — arguments не объект, task, name неверного типа → -32602', async () => {
  const { registry, calls } = adapters();
  const { server } = await ready({ registry });
  for (const params of [undefined, {}, { name: 5 }, { name: 'GetVersion', arguments: 5 }, { name: 'GetVersion', arguments: [] }, { name: 'GetVersion', arguments: null },
    { name: 'GetVersion', task: { ttl: 1 } }, { name: 'x'.repeat(129) }, 'str']) {
    const r = await send(server, req(60, 'tools/call', params));
    assert.equal(r.error?.code, RPC.INVALID_PARAMS, JSON.stringify(params)?.slice(0, 60));
  }
  assert.deepEqual(calls, []);
});

test('точное разрешение имён: неизвестный, ошибочный регистр и скрытый инструмент неотличимы', async () => {
  const { registry, calls } = adapters();
  const active = await ready({ registry });
  const denied = await ready({ registry, enabled: ['GetTransactionTypes'] });
  const empty = await ready({ registry, enabled: [] });
  const a = await send(active.server, call(7, TAG, {}));
  assert.equal(a.error.code, RPC.INVALID_PARAMS);
  for (const [server, name] of [[active.server, 'getVersion'], [active.server, 'GetVersion '],
    [denied.server, 'GetVersion'], [empty.server, 'GetVersion']] satisfies [Server, string][]) {
    assert.deepEqual(await send(server, call(7, name, {})), a);
  }
  assert.equal(JSON.stringify(a).includes(TAG), false);
  assert.deepEqual(await listTools(empty.server), []);
  assert.deepEqual((await listTools(denied.server)).map((t) => t.name), ['GetTransactionTypes']);
  assert.deepEqual(calls, [], 'ошибочное имя и отсутствие допуска не доходят до обработчика');
});

test('params._meta (в т.ч. от OpenCode) не влияет на права, не отражается и не считается лишним аргументом', async () => {
  const { registry, calls } = adapters();
  const { server } = await ready({ registry });
  const meta = { 'example.client/sessionID': TAG, progressToken: 'p1', admin: true, enabled: ['GetTransactionTypes'] };
  const r = await send(server, call(70, 'GetVersion', undefined, { _meta: meta }));
  assert.deepEqual(r.result.structuredContent, VERSION);
  assert.equal(JSON.stringify(r).includes(TAG), false);
  // _meta не расширяет права: скрытый инструмент остаётся недоступным
  const denied = await ready({ registry, enabled: ['GetVersion'] });
  const r3 = await send(denied.server, call(72, 'GetTransactionTypes', { classMask: 1 }, { _meta: meta }));
  assert.equal(r3.error.code, RPC.INVALID_PARAMS);
  // _meta внутри arguments — это уже лишний аргумент, а не служебное поле
  const r4 = await send(server, call(73, 'GetVersion', { _meta: meta }));
  assert.equal(r4.result.isError, true);
  assert.equal(JSON.stringify(r4).includes(TAG), false);
  assert.equal(calls.length, 1);
});

const testTool = (name: string, handler: () => unknown) => ({
  name, title: name, description: `${name} tool for tests`, annotations: {},
  inputSchema: NO_ARGS, handler,
});

test('внутренняя ошибка обработчика: -32603 без текста исключения; в журнал — только имя класса', async () => {
  const logged: string[] = [];
  const registry = [
    testTool('boom', () => { throw new TypeError(`SECRET_${TAG}`); }),
    testTool('big', () => ({ blob: 'x'.repeat(LIMITS.maxResponseBytes) })),
    testTool('nonobj', () => 'text'),
    testTool('asyncok', async () => ({ ok: true })),
  ];
  const { server } = await ready({ registry, logger: (m) => logged.push(m) });
  const r = await send(server, call(1, 'boom', {}));
  assert.equal(r.error.code, RPC.INTERNAL_ERROR);
  assert.equal(JSON.stringify(r).includes('SECRET'), false);
  assert.ok(logged.length === 1 && !logged[0]!.includes('SECRET') && logged[0]!.includes('TypeError'));   // `!`: длина проверена первой частью условия
  const big = await send(server, call(2, 'big', {}));
  assert.equal(big.result.isError, true);
  assert.ok(JSON.stringify(big).length < 2000);
  assert.equal((await send(server, call(3, 'nonobj', {}))).error.code, RPC.INTERNAL_ERROR);
  assert.deepEqual((await send(server, call(4, 'asyncok', {}))).result.structuredContent, { ok: true });
});

test('итоговый policy.enabled действует одинаково в tools/list и tools/call; пустой набор закрывает всё', async () => {
  const names = ['GetVersion', 'GetDomains', 'GetTransactionClasses'];
  const registry = names.map((name) => testTool(name, () => ({ ok: name })));
  const cases: [string[], string[]][] = [
    [['GetTransactionClasses', 'GetVersion'], ['GetVersion', 'GetTransactionClasses']],
    [['GetDomains', 'GetDomains'], ['GetDomains']],
    [[], []],
    [names, names],
  ];
  for (const [enabled, want] of cases) {
    const { server } = await ready({ registry, enabled });
    assert.deepEqual((await listTools(server)).map((t) => t.name), want, JSON.stringify(enabled));
    for (const n of names) {
      const r = await send(server, call(10, n, {}));
      if (want.includes(n)) assert.deepEqual(r.result.structuredContent, { ok: n }, `${n} вызывается`);
      else assert.equal(r.error.code, RPC.INVALID_PARAMS, `${n} не вызывается`);
    }
  }
});

test('версии: общая meta, package.json и версия в initialize согласованы', async () => {
  const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  const { SERVER_VERSION } = await import('../src/meta.ts');
  assert.equal(SERVER_VERSION, '1.0.1');
  assert.equal(pkg.version, SERVER_VERSION);
  const { server } = makeServer();
  assert.equal((await send(server, INIT)).result.serverInfo.version, SERVER_VERSION);
});

test('oversize(): ошибка с id null и фиксированным текстом', async () => {
  const { server } = makeServer();
  const r = JSON.parse(server.oversize());
  assert.equal(r.id, null);
  assert.equal(r.error.code, RPC.INVALID_REQUEST);
  assert.ok(r.error.message.length < 100);
});

test('ответ всегда одна строка без переводов строк и с экранированием U+2028/2029', async () => {
  const registry = [testTool('ls', () => ({ text: 'a\u2028b\u2029c\nd' }))];
  const { server } = await ready({ registry });
  const line = await server.handleLine(Buffer.from(JSON.stringify(call(1, 'ls', {})))) as string;   // `as`: у запроса с id ответ всегда есть (не null)
  assert.equal(/[\n\r\u2028\u2029]/.test(line), false);
  assert.equal(JSON.parse(line).result.structuredContent.text, 'a\u2028b\u2029c\nd');
});

test('допуск и инструкции захватываются при создании: поздние изменения не меняют листинг и вызов', async () => {
  const { registry, calls } = adapters();
  const enabled = ['GetVersion'];
  const identity: { -readonly [K in keyof ServerIdentity]: ServerIdentity[K] } = { ...TEST_IDENTITY };
  const { server } = makeServer({ registry, enabled, identity });
  enabled[0] = 'GetTransactionTypes';
  identity.instructions = TAG;
  assert.equal((await send(server, INIT)).result.instructions, TEST_IDENTITY.instructions);
  await send(server, READY);
  assert.deepEqual((await listTools(server)).map((t) => t.name), ['GetVersion']);
  assert.equal((await send(server, call(2, 'GetTransactionTypes', { classMask: 1 }))).error.code, RPC.INVALID_PARAMS);
  assert.deepEqual(calls, []);
  assert.deepEqual((await send(server, call(3, 'GetVersion'))).result.structuredContent, VERSION);
});
