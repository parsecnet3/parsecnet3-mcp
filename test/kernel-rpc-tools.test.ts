// Слой RPC (src/rpc.ts): toRpcTool (определение, допуск, форма результата), FrameContext на сериализаторе RPC (обе копии данных, U+2028/2029, worst-case id), листинг tools/list постранично по байтам
// (настоящая реализация rpc.ts). Исполнитель операций — двойник; ожидания (байты кадра) строятся вручную, независимо от испытуемого кода.
import assert from 'node:assert/strict';
import test from 'node:test';
import type { Executor, FrameContext, Json, Operation, RpcTool, ToolResult } from '../contracts/kernel.d.mts';
import { serializeLine } from '../src/canonical.ts';
import { createServer } from '../src/rpc.ts';
import { createRpcFrame, LIMIT_PROBE, serializeFrameLine } from '../src/kernel/rpc-tools-frame.ts';
import { frameSlack } from '../src/kernel/shared.ts';
import { toRpcTool } from '../src/kernel/rpc-tools.ts';
import { assertJsonTree } from '../src/kernel/rpc-tools-json.ts';

/** Образец определения инструмента: `toRpcTool` читает только описание и схемы; поля заданы точными типами, чтобы тест мог их менять. */
type Def = { name: string; title: string; description: string; annotations: { title: string; readOnlyHint: boolean; idempotentHint: boolean; destructiveHint: boolean; openWorldHint: boolean }; inputSchema: { type: string; properties: { sessionRef: { type: string }; [key: string]: { type: string } }; additionalProperties: boolean }; outputSchema: { type: string; oneOf: { type: string }[] } };
type Called = Parameters<Executor>;
const OP = () => ({
  name: 'GetHolidays', title: 'Праздники (GetHolidays)', description: 'Читает праздники.', annotations: { title: 'Праздники (GetHolidays)', readOnlyHint: true, idempotentHint: true, destructiveHint: false, openWorldHint: true },
  inputSchema: { type: 'object', properties: { sessionRef: { type: 'string' } }, additionalProperties: false }, outputSchema: { type: 'object', oneOf: [{ type: 'object' }] },
} as Operation & Def);   // `as`: полная операция тесту не нужна — читаются только поля `Def`
const wrap = (structuredContent: unknown, isError?: boolean): ToolResult => ({ content: [{ type: 'text', text: JSON.stringify(structuredContent) }], structuredContent, ...(isError ? { isError: true } : {}) }) as ToolResult;   // `as`: обёртка нарочно строит и недопустимые тела (проверяет `toRpcTool`)
const FRAME: FrameContext = { measure: () => ({ actual: 1, max: 1 << 20 }), fits: () => true, fitsWorstCase: () => true };

test('toRpcTool: определение — копия с замороженными полями; изменение исходной операции его не меняет; неполное описание и не-функция — TypeError', () => {
  const op = OP();
  const tool = toRpcTool(op, async () => wrap({ operation: 'x', data: 1, mcp: {} })) as RpcTool & Pick<Def, 'inputSchema' | 'outputSchema'>;   // `as`: схемы инструмента — копии схем образца `Def`
  assert.deepEqual(Object.keys(tool).sort(), ['annotations', 'description', 'inputSchema', 'invoke', 'name', 'outputSchema', 'title']);
  assert.deepEqual({ name: tool.name, title: tool.title, description: tool.description, annotations: tool.annotations, inputSchema: tool.inputSchema, outputSchema: tool.outputSchema }, {
    name: op.name, title: op.title, description: op.description, annotations: op.annotations, inputSchema: op.inputSchema, outputSchema: op.outputSchema,
  });
  assert.ok(Object.isFrozen(tool) && Object.isFrozen(tool.annotations) && Object.isFrozen(tool.inputSchema) && Object.isFrozen(tool.inputSchema.properties.sessionRef) && Object.isFrozen(tool.outputSchema.oneOf[0]));
  op.inputSchema.properties.extra = { type: 'string' };
  op.annotations.readOnlyHint = false;
  assert.equal('extra' in tool.inputSchema.properties, false);
  assert.equal(tool.annotations.readOnlyHint, true);
  for (const key of ['name', 'title', 'description', 'annotations', 'inputSchema', 'outputSchema']) assert.throws(() => toRpcTool({ ...OP(), [key]: undefined } as never, (async () => {}) as never), TypeError, key);
  assert.throws(() => toRpcTool({ ...OP(), name: '' }, (async () => {}) as never), TypeError);
  assert.throws(() => toRpcTool(null as never, (async () => {}) as never), TypeError);
  assert.throws(() => toRpcTool(OP(), undefined as never), TypeError);
  assert.throws(() => toRpcTool(OP(), {} as never), TypeError);
});

test('invoke: исполнитель получает (op, args, frame) как есть; результат возвращается тем же объектом; исключения исполнителя не превращаются в Failure', async () => {
  const op = OP();
  const calls: Called[] = [];
  const result = wrap({ operation: 'GetHolidays', data: [], mcp: {} });
  const tool = toRpcTool(op, async (...args) => { calls.push(args); return result; });
  const args = { sessionRef: 'r' };
  assert.equal(await tool.invoke(args, FRAME), result);
  assert.equal(calls.length, 1);
  assert.equal((calls[0] as Called)[0], op);   // `as`: сверка длины выше
  assert.equal((calls[0] as Called)[1], args);
  assert.equal((calls[0] as Called)[2], FRAME);
  for (const odd of [undefined, null, 5, 'x', []]) assert.equal(await tool.invoke(odd, FRAME), result, 'схему входа проверяет исполнитель: аргументы не искажаются');
  assert.equal((calls[1] as Called)[1], undefined);
  const boom = new Error('SYNTHETIC-BOOM');
  await assert.rejects(toRpcTool(op, async () => { throw boom; }).invoke({}, FRAME), (error) => error === boom);
  await assert.rejects(toRpcTool(op, () => { throw boom; }).invoke({}, FRAME), (error) => error === boom);
  for (const frame of [undefined, null, {}, { measure() {}, fits() {} }, { fits() {}, fitsWorstCase() {} }, 'f']) await assert.rejects(tool.invoke({}, frame as FrameContext), TypeError);   // `as`: тест нарочно передаёт недопустимые значения
  assert.equal(calls.length, 6, 'без FrameContext исполнитель не вызывается');
});

test('invoke: допустимые ветви ToolResult проходят (успех, отказ, отсутствие, Failure, фрагмент); недопустимая форма — TypeError (ошибка сервера, не Failure)', async () => {
  const good: ToolResult[] = [
    wrap({ operation: 'X', data: { Result: 0 }, mcp: {} }), wrap({ operation: 'X', data: { Result: -1 }, mcp: { outcome: 'rejected' } }, true), wrap({ operation: 'X', mcp: { dataState: 'absent' } }),
    wrap({ operation: 'X', mcp: { dataState: 'absent', outcome: 'unknown', warnings: [{ code: 'receipt_absent', message: 'm' }] } }, true),
    wrap({ error: { code: 'busy', phase: 'validate', outcome: 'not_sent', closeState: 'not_attempted', message: 'm' } }, true),
    wrap({ operation: 'X', data: 'абв😀', mcp: { page: { mode: 'utf8', start: 0, end: 3, total: 3, complete: true } } }),
    // Другое форматирование ТОГО ЖЕ JSON-значения — корректный результат не теряется (пробелы, переводы строк, порядок ключей, escape, запись числа)
    { content: [{ type: 'text', text: ' {"operation":"X","data":1,"mcp":{}} ' }], structuredContent: { operation: 'X', data: 1, mcp: {} } },
    { content: [{ type: 'text', text: JSON.stringify({ operation: 'X', data: [1, { b: 2, a: 'я' }], mcp: {} }, null, 2) }], structuredContent: { operation: 'X', data: [1, { a: 'я', b: 2 }], mcp: {} } },
    { content: [{ type: 'text', text: '{"mcp":{},"data":"\\u0061\\u0431","operation":"X"}' }], structuredContent: { operation: 'X', data: 'аб'.replace('а', 'a'), mcp: {} } },
    { content: [{ type: 'text', text: '{"operation":"X","data":1.0,"mcp":{}}' }], structuredContent: { operation: 'X', data: 1, mcp: {} } },
  ];
  for (const result of good) assert.equal(await toRpcTool(OP(), async () => result).invoke({}, FRAME), result);
  const sc = { operation: 'X', data: 1, mcp: {} };
  const failure = { error: { code: 'busy', phase: 'validate', outcome: 'not_sent', closeState: 'not_attempted', message: 'm' } };
  const bad: unknown[] = [
    undefined, null, 'text', [], {}, { content: [], structuredContent: sc }, { content: [{ type: 'text', text: JSON.stringify(sc) }] },
    { content: [{ type: 'text', text: JSON.stringify(sc) }, { type: 'text', text: '{}' }], structuredContent: sc },
    { content: [{ type: 'image', text: JSON.stringify(sc) }], structuredContent: sc }, { content: [{ type: 'text', text: JSON.stringify({ ...sc, data: 2 }) }], structuredContent: sc },
    { content: [{ type: 'text', text: '{' }], structuredContent: sc }, { content: [{ type: 'text', text: JSON.stringify(sc), extra: 1 }], structuredContent: sc },
    { ...wrap(sc), isError: false }, { ...wrap(sc), isError: 'true' }, { ...wrap(sc), jsonrpc: '2.0' }, { ...wrap(sc), error: { code: -32603 } },
    { jsonrpc: '2.0', id: 1, error: { code: -32603, message: 'Internal error' } }, wrap(failure), wrap({ ...failure, operation: 'X' }, true), { ...wrap(sc), structuredContent: [] },
    // дискриминатор ветви и исходный текст: текст — не та же запись JSON, а другой с дублем ключа; нет operation/mcp; absent с data; data и dataState; отказ без outcome; outcome без isError
    { content: [{ type: 'text', text: '{"operation":"X","data":1,"data":2,"mcp":{}}' }], structuredContent: { operation: 'X', data: 2, mcp: {} } },
    { content: [{ type: 'text', text: '{"operation":"X","data":2,"mcp":{}}' }], structuredContent: sc }, { content: [{ type: 'text', text: '{"operation":"X","data":1,"mcp":{},"mcp":{}}' }], structuredContent: sc },
    { content: [{ type: 'text', text: '{"operation":"X","data":1}' }], structuredContent: sc }, { content: [{ type: 'text', text: '{"operation":"X","data":1,"mcp":{},"x":1}' }], structuredContent: sc },
    { content: [{ type: 'text', text: '{"operation":"X","data":1,"mcp":{}} x' }], structuredContent: sc }, { content: [{ type: 'text', text: '{"operation":"X","data":1,"mcp":{},}' }], structuredContent: sc },
    { content: [{ type: 'text', text: '{"operation":"X","data":"1","mcp":{}}' }], structuredContent: sc }, { content: [{ type: 'text', text: '{"operation":"\ud800","data":1,"mcp":{}}' }], structuredContent: sc },
    { content: [{ type: 'text', text: '{"data":1,"data":1,"operation":"X","mcp":{}}' }], structuredContent: sc },
    { content: [{ type: 'text', text: '{"operation":"X","data":{"a":1,"a":1},"mcp":{}}' }], structuredContent: { operation: 'X', data: { a: 1 }, mcp: {} } }, wrap({ data: 1, mcp: {} }), wrap({ operation: 'X', data: 1 }), wrap({ operation: 'X', data: 1, mcp: 5 }), wrap({ operation: 5, data: 1, mcp: {} }),
    wrap({ operation: 'X', data: 1, mcp: { dataState: 'absent' } }), wrap({ operation: 'X', mcp: {} }), wrap({ operation: 'X', data: 1, mcp: {} }, true), wrap({ operation: 'X', data: 1, mcp: { outcome: 'rejected' } }),
    wrap({ operation: 'X', data: 1, mcp: { outcome: 'success' } }, true), wrap({ error: 5 }, true), wrap({ error: { code: 'busy' } }, true), wrap({ error: { code: 1, phase: 'p', outcome: null, closeState: 'c', message: 'm' } }, true),
  ];
  for (const [index, result] of bad.entries()) await assert.rejects(toRpcTool(OP(), async () => result as ToolResult).invoke({}, FRAME), TypeError, `№${index}`);
});

// ───────── FrameContext ─────────
const hand = (result: unknown, id: unknown) => Buffer.byteLength(`{"jsonrpc":"2.0","id":${JSON.stringify(id)},"result":${JSON.stringify(result)}}`.replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029'), 'utf8') + 1;
const result = (text: string, data: Json = text): ToolResult => ({ content: [{ type: 'text', text: JSON.stringify({ operation: 'X', data, mcp: {} }) }], structuredContent: { operation: 'X', data, mcp: {} } });

test('сериализатор кадра совпадает с canonical.ts на строках с U+2028/U+2029, суррогатами и управляющими символами', () => {
  for (const value of [{ a: 'x\u2028y\u2029z' }, { a: '😀\u0000\u001f"\\' }, [1, 'я'], { jsonrpc: '2.0', id: '\u2028', result: { content: [{ type: 'text', text: 'a\u2029' }] } }]) assert.equal(serializeFrameLine(value), serializeLine(value));
  assert.ok(!serializeFrameLine({ a: '\u2028\u2029' }).includes('\u2028') && !serializeFrameLine({ a: '\n' }).includes('\n'));
});

test('FrameContext: measure — байты кадра с текущим id и LF по обеим копиям данных; U+2028/2029 — по шесть байт; UTF-8 считается в байтах; fits выводится из measure', () => {
  for (const id of [1, 99999999, 'abc', 'я😀', '\u2028', '"q"']) {
    const frame = createRpcFrame({ maxBytes: 100_000, id });
    for (const r of [result('x'), result('абв😀 \u2028\u2029'), result('😀'.repeat(500)), { content: [{ type: 'text', text: '{}' }], structuredContent: {} }] as ToolResult[]) {   // `as`: последний образец нарочно без `operation`/`mcp`
      assert.deepEqual(frame.measure(r), { actual: hand(r, id), max: 100_000 }, `${JSON.stringify(id)}`);
    }
  }
  const frame = createRpcFrame({ maxBytes: 1000, id: 5 });
  const fill = (n: number) => result('x'.repeat(n));
  const biggest = (id: unknown, max: number) => { let n = 0; while (hand(fill(n + 1), id) <= max) n++; return n; };   // каждый символ входит в ОБЕ копии данных (+2 байта)
  const n = biggest(5, 1000);
  assert.ok(hand(fill(n), 5) <= 1000 && hand(fill(n + 1), 5) > 1000);
  assert.equal(frame.fits(fill(n)), true, 'наибольший помещающийся кадр');
  assert.equal(frame.fits(fill(n + 1)), false, 'на символ больше (+2 байта в двух копиях) — нет');
  assert.equal(frame.measure(fill(n)).actual, hand(fill(n), 5));
  assert.equal(frame.measure(fill(n + 1)).actual - frame.measure(fill(n)).actual, 2, 'данные входят в кадр дважды');
  assert.equal(hand(result('\u2028'), 1) - hand(result('a'), 1), 2 * 5 + 0, 'U+2028 в обеих копиях — по шесть байт вместо одного символа (проверка независимого вычисления)');
});

test('FrameContext: fitsWorstCase — id из 128 экранируемых символов (770 байт), строже fits на разницу размера id; границы по обе стороны', () => {
  const frame = createRpcFrame({ maxBytes: 2000, id: 7 });
  const worst = '\u0001'.repeat(128);
  assert.equal(Buffer.byteLength(JSON.stringify(worst)), 770);
  const fill = (n: number) => result('x'.repeat(n));
  const biggest = (id: unknown) => { let n = 0; while (hand(fill(n + 1), id) <= 2000) n++; return n; };
  const nWorst = biggest(worst), nShort = biggest(7);
  assert.ok(nWorst < nShort, 'worst-case id уменьшает страницу');
  assert.equal(frame.fitsWorstCase(fill(nWorst)), true);
  assert.equal(frame.fitsWorstCase(fill(nWorst + 1)), false);
  assert.equal(frame.fits(fill(nWorst + 1)), true, 'с коротким id кадр ещё помещается — страницы обязаны проходить ОБА условия');
  assert.equal(frame.fits(fill(nShort)), true);
  assert.equal(frame.fits(fill(nShort + 1)), false);
  const shortWorst = createRpcFrame({ maxBytes: 2000, id: 7, maxIdLength: 8 });
  assert.equal(shortWorst.fitsWorstCase(fill(biggest('\u0001'.repeat(8)))), true, 'длина id задаётся профилем RPC');
  assert.equal(shortWorst.fitsWorstCase(fill(biggest('\u0001'.repeat(8)) + 1)), false);
  assert.ok(Object.isFrozen(frame));
});

test('createRpcFrame: недопустимые параметры — TypeError (id не безопасное целое/слишком длинный, предел не положительный)', () => {
  for (const bad of [{ maxBytes: 0, id: 1 }, { maxBytes: -1, id: 1 }, { maxBytes: 1.5, id: 1 }, { maxBytes: 10, id: 1.5 }, { maxBytes: 10, id: 2 ** 53 }, { maxBytes: 10, id: null }, { maxBytes: 10, id: {} },
    { maxBytes: 10, id: 'x'.repeat(129) }, { maxBytes: 10, id: 'x', maxIdLength: 0 }, { maxBytes: 10, id: 'x', maxIdLength: 129 }, { maxBytes: 10, id: 'x'.repeat(129), maxIdLength: 200 }, { maxBytes: undefined, id: 1 }]) assert.throws(() => createRpcFrame(bad as Parameters<typeof createRpcFrame>[0]), TypeError, JSON.stringify(bad));   // `as`: параметры нарочно недопустимы
  assert.doesNotThrow(() => createRpcFrame({ maxBytes: 10, id: 'x'.repeat(128) }));
});

// ───────── листинг (настоящий — makeToolListing в src/rpc.ts; отдельного дубля листинга в ядре нет, проверки идут на настоящем сервере) ─────────
const tools = (count: number, descriptionBytes = 900) => Array.from({ length: count }, (_, i): Definition => ({
  name: `Tool${String(i).padStart(3, '0')}`, title: `Инструмент ${i} (Tool${i})`, description: `${'описание \u2028 и \u2029 😀 '.repeat(Math.ceil(descriptionBytes / 30))}`.slice(0, descriptionBytes),
  inputSchema: { type: 'object', properties: { sessionRef: { type: 'string' } }, additionalProperties: false }, outputSchema: { type: 'object', oneOf: [{ type: 'object' }] },
  annotations: { title: `Инструмент ${i}`, readOnlyHint: true, idempotentHint: true, destructiveHint: false, openWorldHint: true },
}));
const names = (list: readonly { name: string }[]) => list.map((tool) => tool.name);
type Definition = { name: string; title: string; description: string; inputSchema: { type: 'object'; properties: { sessionRef: { type: 'string' } }; additionalProperties: boolean }; outputSchema: { type: string; oneOf: { type: string }[] }; annotations: { title: string; readOnlyHint: boolean; idempotentHint: boolean; destructiveHint: boolean; openWorldHint: boolean } };
type ListPage = { readonly tools: Definition[]; readonly nextCursor?: string };
type Listed = { readonly error: { readonly code: number; readonly message: string }; readonly result?: never } | { readonly result: ListPage; readonly error?: never };
type Listing = (params: unknown, id: unknown) => Promise<Listed>;
const CURSOR36 = '0'.repeat(36);    // токен настоящего листинга — UUID (36 символов): ожидаемые размеры считаются по нему
/** Листинг настоящего сервера с пределом кадра `maxBytes`: `list(params, id)` → `{result}` либо `{error:{code,message}}` протокола. */
function serverListing(definitions: Definition[], maxBytes: number): Listing {
  const registry = definitions.map((d) => ({ ...d, handler: () => ({}) }));
  const server = createServer({ registry, policy: { enabled: names(definitions) }, ctx: {}, identity: { name: 's', title: 't', version: '1', instructions: 'i' }, logger: () => {}, profile: { maxFrameBytes: maxBytes, preflightToolList: false } });
  const send = async (message: unknown) => { const line = await server.handleLine(Buffer.from(JSON.stringify(message))); return line === null ? null : JSON.parse(line); };
  let ready: Promise<unknown> | null = null;
  return async (params: unknown, id: unknown): Promise<Listed> => {
    // ответ initialize при малом пределе может не поместиться — состояние сервера от этого не зависит
    ready ??= send({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'c', version: '1' } } })
      .then(() => send({ jsonrpc: '2.0', method: 'notifications/initialized' }));
    await ready;
    const answer = await send({ jsonrpc: '2.0', id, method: 'tools/list', ...(params === undefined ? {} : { params }) });
    return answer.error ? { error: answer.error } : { result: answer.result };
  };
}
async function pages(listing: Listing, id: unknown): Promise<ListPage[]> {
  const out = [];
  let cursor;
  for (let guard = 0; guard < 200; guard++) {
    const answer = await listing(cursor === undefined ? undefined : { cursor }, id);
    assert.ok(answer.result, JSON.stringify(answer));
    out.push(answer.result);
    if (answer.result.nextCursor === undefined) return out;
    cursor = answer.result.nextCursor;
  }
  return assert.fail('слишком много страниц');
}
const publicOf = (d: Definition) => ({ name: d.name, title: d.title, description: d.description, inputSchema: d.inputSchema, outputSchema: d.outputSchema, annotations: d.annotations });

test('листинг: каждая страница ≤ предела по фактическому кадру и максимальна (следующее определение не поместилось бы); порядок сохранён; последняя без курсора; пустых нет; id любой формы', async () => {
  const definitions = tools(60, 600);
  for (const [maxBytes, id] of [[4096, 1], [10_000, 'abc'], [10_000, '\u0001'.repeat(128)], [25_000, 9007199254740991], [10_000, 'я😀'], [10_000, '\u2028\u0001'.repeat(30)]] satisfies [number, number | string][]) {
    const out = await pages(serverListing(definitions, maxBytes), id);
    assert.ok(out.length >= 2, 'несколько страниц');
    assert.deepEqual(out.flatMap((page) => names(page.tools)), names(definitions), 'все определения, порядок выдачи');
    assert.deepEqual(out.flatMap((page) => page.tools), definitions.map(publicOf), 'определения публикуются без искажений');
    assert.ok(out.every((page) => page.tools.length > 0));
    assert.ok(out.slice(0, -1).every((page) => typeof page.nextCursor === 'string') && (out.at(-1) as ListPage).nextCursor === undefined);
    for (const [i, page] of out.entries()) {
      assert.ok(hand(page, id) <= maxBytes, `страница ${i} в пределе`);
      if (i < out.length - 1) {
        const next = (out[i + 1] as ListPage).tools[0];   // `as`: не последняя страница
        assert.ok(hand({ ...page, tools: [...page.tools, next] }, id) > maxBytes, `страница ${i} максимальна`);
      }
    }
  }
});

test('листинг: курсор повторяем (повтор не сдвигает); неверный курсор — ошибка ПРОТОКОЛА; одно определение больше предела — Response too large; курсор чужого экземпляра не принимается', async () => {
  const definitions = tools(40, 600);
  const listing = serverListing(definitions, 8000);
  const first = (await listing(undefined, 1)).result as ListPage;   // `as`: успешный листинг несёт `result`
  assert.ok(first.nextCursor);
  const again = (await listing({ cursor: first.nextCursor }, 2)).result as ListPage;
  assert.deepEqual((await listing({ cursor: first.nextCursor }, 2)).result, again, 'повтор курсора даёт ту же страницу');
  assert.deepEqual((await listing(undefined, 1)).result, first, 'первая страница стабильна');
  assert.notDeepEqual(names(again.tools), names(first.tools));
  assert.deepEqual((await listing({}, 1)).result, first, 'пустые params — первая страница');
  for (const params of [{ cursor: 'nope' }, { cursor: 5 }, { cursor: null }, { cursor: '' }]) {
    assert.deepEqual(await listing(params, 1), { error: { code: -32602, message: 'Invalid cursor' } }, JSON.stringify(params));
  }
  assert.deepEqual(await serverListing(tools(1, 5000), 4000)(undefined, 1), { error: { code: -32603, message: 'Response too large' } });
  assert.deepEqual((await serverListing(tools(3, 3000), 4000)(undefined, 1)).error, { code: -32603, message: 'Response too large' }, 'ни одно определение не помещается');
  const other = serverListing(definitions, 8000);
  assert.deepEqual(await other({ cursor: first.nextCursor }, 1), { error: { code: -32602, message: 'Invalid cursor' } }, 'курсор чужого экземпляра не принимается');
});

test('листинг: малый список — одна страница без курсора; пустой список; токены продолжения различны', async () => {
  assert.deepEqual(await pages(serverListing(tools(2, 100), 100_000), 1), [{ tools: tools(2, 100).map(publicOf) }]);
  assert.deepEqual(await pages(serverListing([], 1000), 1), [{ tools: [] }]);
  const out = await pages(serverListing(tools(30, 800), 5000), 1);
  const cursors = out.flatMap((page) => (page.nextCursor === undefined ? [] : [page.nextCursor]));
  assert.ok(cursors.length >= 2);
  assert.equal(new Set(cursors).size, cursors.length);
});

test('листинг: побайтная точность границы — перебор каждого значения предела (запятые между определениями и nextCursor учтены): страница в пределе и максимальна при любом max', async () => {
  const definitions = tools(5, 120);
  const all = definitions.map(publicOf);
  let refused = 0, multi = 0;
  for (const id of [1, 'abcdef']) {
    for (let maxBytes = 300; maxBytes <= 1700; maxBytes++) {
      const answer = await serverListing(definitions, maxBytes)(undefined, id);
      if (answer.error) {
        refused++;
        assert.ok(hand({ tools: [all[0]], nextCursor: CURSOR36 }, id) > maxBytes, `max ${maxBytes}: отказ при том, что одно определение помещалось`);
        continue;
      }
      const page = answer.result;
      if (page.tools.length > 1) multi++;
      assert.ok(hand(page, id) <= maxBytes, `max ${maxBytes}: страница из ${page.tools.length} определений больше предела`);
      if (page.nextCursor !== undefined) assert.ok(hand({ tools: all.slice(0, page.tools.length + 1), nextCursor: CURSOR36 }, id) > maxBytes, `max ${maxBytes}: страница не максимальна`);
    }
  }
  assert.ok(refused > 0 && multi > 0, 'перебор охватил и отказ, и многоэлементные страницы');
});

// ───────── точные числа, глубина без зависимости от пробела, единые проверки обеих форм ─────────
const BIG = createRpcFrame({ maxBytes: 4 * 1024 * 1024, id: 1 });
// `as`: результат и кадр нарочно произвольные — их проверяет `invoke`
const outcome = async (result: unknown, frame: unknown = BIG) => { try { await toRpcTool(OP(), async () => result as ToolResult).invoke({}, frame as FrameContext); return 'ok'; } catch (error) { if (error instanceof TypeError) return 'rejected'; throw error; } };
const withData = (token: string, data: unknown) => ({ content: [{ type: 'text', text: `{"operation":"X","data":${token},"mcp":{}}` }], structuredContent: { operation: 'X', data, mcp: {} } });

test('числа сравниваются ТОЧНО, без округления: эквивалентные записи принимаются; округляемые к другому значению, дробь, ноль из экспоненты и порядок вне предела — нет', async () => {
  const equal = [['1', 1], ['1.0', 1], ['1.000e0', 1], ['1e0', 1], ['10e-1', 1], ['0.1e1', 1], ['100', 100], ['1E2', 100], ['1e+2', 100], ['-0', 0], ['0.0', 0], ['0e5', 0], ['-0.0e-3', 0], ['1.5e3', 1500], ['15e2', 1500],
    ['0.30000000000000004', 0.1 + 0.2], ['9007199254740992', 9007199254740992], ['1000000000000000000000', 1e21], ['1e21', 1e21], ['1.5e-7', 1.5e-7], ['0.00000015', 1.5e-7], ['-12.50', -12.5], ['5e-324', 5e-324], ['1.7976931348623157e308', Number.MAX_VALUE]] satisfies [string, number][];
  for (const [token, value] of equal) assert.equal(await outcome(withData(token, value)), 'ok', `${token} == ${value}`);
  const different = [['1.00000000000000001', 1], ['1e-400', 0], ['9007199254740993', 9007199254740992], ['0.1', 0.1 + 0.2], ['1.0000000000000002', 1], ['-1', 1], ['1', -1], ['1e1', 1], ['10', 1], ['1', 10], ['0.5', 0], ['1', 0], ['0', 1e-300],
    ['1e-324', 0], ['0.30000000000000004', 0.3], ['5e-324', 0], ['1.7976931348623158e308', Number.MAX_VALUE], ['123456789012345678', 123456789012345680], ['2', 2.0000000000000004]] satisfies [string, number][];
  for (const [token, value] of different) assert.equal(await outcome(withData(token, value)), 'rejected', `${token} != ${value}`);
  // чрезмерные токен и порядок — отказ без разворачивания в строку нулей
  const started = performance.now();
  for (const token of ['1e9999999', '1e-9999999', `1${'0'.repeat(200)}`, `0.${'0'.repeat(200)}1`, '1e99999999999999999999']) assert.equal(await outcome(withData(token, 1)), 'rejected', token.slice(0, 20));
  assert.ok(performance.now() - started < 500, 'без разворачивания порядка');
  // числа внутри массивов и вложенных объектов; не число против числа
  assert.equal(await outcome({ content: [{ type: 'text', text: '{"operation":"X","data":[1.0,{"a":2e0},[3.00]],"mcp":{}}' }], structuredContent: { operation: 'X', data: [1, { a: 2 }, [3]], mcp: {} } }), 'ok');
  assert.equal(await outcome({ content: [{ type: 'text', text: '{"operation":"X","data":[1.0,{"a":2e0},[3.0000000000000001]],"mcp":{}}' }], structuredContent: { operation: 'X', data: [1, { a: 2 }, [3.0000000000000002]], mcp: {} } }), 'rejected');
  assert.equal(await outcome(withData('"1"', 1)), 'rejected');
  assert.equal(await outcome(withData('1', '1')), 'rejected');
  assert.equal(await outcome(withData('true', 1)), 'rejected');
  // structuredContent не-JSON значения (NaN/Infinity/BigInt/undefined) — отказ даже при совпавшем тексте (null)
  for (const value of [Number.NaN, Number.POSITIVE_INFINITY, 1n, undefined, () => 1, Symbol('s')]) assert.equal(await outcome({ content: [{ type: 'text', text: JSON.stringify({ operation: 'X', data: value === undefined ? null : null, mcp: {} }) }], structuredContent: { operation: 'X', data: value, mcp: {} } }), 'rejected', String(typeof value));
});

/** Дерево anyType: объект + массив children — два уровня JSON на узел; листовое значение `leaf`. Компактная и форматированная записи строятся вручную (без рекурсии JSON.stringify). */
function anyTree(depth: number, leaf = '{"x":1}', leafValue: unknown = { x: 1 }) {
  const open = '{"name":{"uri":"u","local":"n"},"attributes":[],"children":[', close = ']}';
  let node = leafValue;
  for (let i = 0; i < depth; i++) node = { name: { uri: 'u', local: 'n' }, attributes: [], children: [node] };
  const compactTree = open.repeat(depth) + leaf + close.repeat(depth);
  const wrap = (tree: string) => `{"operation":"X","data":${tree},"mcp":{}}`;
  const forms = { compact: wrap(compactTree), oneSpace: wrap(compactTree.replaceAll(':', ': ').replaceAll(',', ', ')), pretty: wrap(compactTree.replaceAll(',', ',\n  ').replaceAll('[', '[\n ').replaceAll(']', '\n]')), outer: ` ${wrap(compactTree)}\n` };
  return { sc: { operation: 'X', data: node, mcp: {} }, forms };
}

test('глубина не зависит от пробела: обе записи дерева anyType (и ещё две формы) принимаются одинаково на любой глубине, включая 33/34 узла и глубины за пределом рекурсии; итеративный разбор', async () => {
  for (const depth of [1, 10, 32, 33, 34, 64, 100, 1000, 6000]) {
    const { sc, forms } = anyTree(depth);
    for (const [name, text] of Object.entries(forms)) assert.equal(await outcome({ content: [{ type: 'text', text }], structuredContent: sc }), 'ok', `глубина ${depth}, форма ${name}`);
  }
  // парный отказ: тот же дефект в листе отвергается в обеих формах одинаково — повтор ключа, другое значение, одиночный суррогат
  for (const depth of [10, 33, 34, 1000]) {
    for (const [leafText, leafValue] of [['{"x":1,"x":1}', { x: 1 }], ['{"x":2}', { x: 1 }], ['{"x":1.00000000000000001}', { x: 1 }], ['{"x":"\\ud800"}', { x: '\ud800' }], ['{"x":1}', { x: '\ud800' }]] satisfies [string, unknown][]) {
      const { sc, forms } = anyTree(depth, leafText, leafValue);
      for (const [name, text] of Object.entries(forms)) assert.equal(await outcome({ content: [{ type: 'text', text }], structuredContent: sc }), 'rejected', `глубина ${depth}, форма ${name}, лист ${leafText}`);
    }
  }
});

test('единый предел ресурсов — предел кадра из FrameContext: обе записи одного дерева принимаются при достаточном кадре и отвергаются при недостаточном по одному правилу (объём текста), независимо от глубины', async () => {
  for (const depth of [33, 34, 200]) {
    const { sc, forms } = anyTree(depth);
    const lengths = Object.values(forms).map((text) => text.length);
    const tight = createRpcFrame({ maxBytes: Math.min(...lengths) - 1, id: 1 });
    const exactCompact = createRpcFrame({ maxBytes: forms.compact.length, id: 1 });
    for (const [name, text] of Object.entries(forms)) {
      assert.equal(await outcome({ content: [{ type: 'text', text }], structuredContent: sc }, tight), 'rejected', `${depth}/${name}: кадра не хватает`);
      assert.equal(await outcome({ content: [{ type: 'text', text }], structuredContent: sc }, createRpcFrame({ maxBytes: text.length, id: 1 })), 'ok', `${depth}/${name}: ровно предел`);
      assert.equal(await outcome({ content: [{ type: 'text', text }], structuredContent: sc }, exactCompact), text.length <= forms.compact.length ? 'ok' : 'rejected', `${depth}/${name}: правило — объём`);
    }
  }
});

test('единые проверки канонической и форматированной записи: одиночный суррогат в значении и в ключе, число узлов и объём — отказ в обеих формах; текст сверх кадра отвергается ДО разбора (быстро)', async () => {
  const lone = '\ud800', loneKey = `k${'\udc00'}`;
  for (const sc of [{ operation: 'X', data: lone, mcp: {} }, { operation: 'X', data: { [loneKey]: 1 }, mcp: {} }, { operation: 'X', data: [`a${lone}b`], mcp: {} }, { operation: 'X', data: 1, mcp: { warnings: [{ code: 'c', message: lone }] } }]) {
    for (const text of [JSON.stringify(sc), JSON.stringify(sc, null, 2), JSON.stringify(sc, null, 1).replace(/\n/g, ' ')]) {
      assert.equal(await outcome({ content: [{ type: 'text', text }], structuredContent: sc }), 'rejected', text.slice(0, 50));
    }
  }
  // допустимая пара (корректный суррогат) — обе формы принимаются
  const pairSc = { operation: 'X', data: '😀я', mcp: {} };
  for (const text of [JSON.stringify(pairSc), JSON.stringify(pairSc, null, 2)]) assert.equal(await outcome({ content: [{ type: 'text', text }], structuredContent: pairSc }), 'ok');
  // ресурсы: очень длинный текст отвергается по объёму до построения деревьев; число узлов structuredContent больше длины текста — отказ
  const valid = JSON.stringify({ operation: 'X', data: 1, mcp: {} });
  const started = performance.now();
  assert.equal(await outcome({ content: [{ type: 'text', text: `${' '.repeat(30_000_000)}${valid}` }], structuredContent: { operation: 'X', data: 1, mcp: {} } }), 'rejected');
  assert.ok(performance.now() - started < 300, `объём проверен до разбора: ${Math.round(performance.now() - started)} мс`);
  const many = { operation: 'X', data: Array.from({ length: 50 }, () => 1), mcp: {} };
  assert.equal(await outcome({ content: [{ type: 'text', text: '{}' }], structuredContent: many }), 'rejected', 'узлов больше, чем символов текста');
  // предел кадра берётся из FrameContext: без числового предела он недопустим
  for (const frame of [{ measure: () => ({ actual: 1, max: Number.NaN }), fits: () => true, fitsWorstCase: () => true }, { measure: () => ({ actual: 1 }), fits: () => true, fitsWorstCase: () => true }]) {
    assert.equal(await outcome({ content: [{ type: 'text', text: valid }], structuredContent: { operation: 'X', data: 1, mcp: {} } }, frame), 'rejected');
  }
});

// ───────── предел кадра в БАЙТАХ, бюджет до помещения детей в стек, только обычные JSON-значения ─────────
const bytesOf = (text: string) => Buffer.byteLength(text, 'utf8');
/** Данные из `filler`-символов ровно подобранной длины, чтобы ВЕСЬ текст имел заданное число байт (двухбайтные 'я' + ASCII для чётности). */
function textWithBytes(total: number, shape: (data: string) => string, unit = 'я') {
  const unitBytes = bytesOf(unit);
  for (let ascii = 0; ascii < unitBytes; ascii++) {
    const probe = shape('');
    const rest = total - bytesOf(probe) - ascii;
    if (rest >= 0 && rest % unitBytes === 0) { const data = unit.repeat(rest / unitBytes) + 'a'.repeat(ascii); const text = shape(data); assert.equal(bytesOf(text), total); return { text, data }; }
  }
  return assert.fail('не удалось подобрать длину');
}
const compactShape = (data: string) => `{"operation":"X","data":${JSON.stringify(data)},"mcp":{}}`;
const spacedShape = (data: string) => `{ "operation": "X",\n  "data": ${JSON.stringify(data)},\n  "mcp": {} }`;

test('предел кадра в БАЙТАХ: на границе 4096/4097 байт с не-ASCII (2- и 4-байтовые символы) обе формы — каноническая и с пробелами — принимаются на 4096 и отвергаются на 4097, хотя символов заметно меньше', async () => {
  const frame = createRpcFrame({ maxBytes: 4096, id: 1 });
  for (const unit of ['я', '😀', 'я😀']) {
    for (const [name, shape] of [['каноническая', compactShape], ['с пробелами', spacedShape]] satisfies [string, (data: string) => string][]) {
      for (const [bytes, verdict] of [[4096, 'ok'], [4097, 'rejected'], [4098, 'rejected'], [4095, 'ok']] satisfies [number, string][]) {
        const { text, data } = textWithBytes(bytes, shape, unit);
        assert.ok(text.length < bytes - 500, `символов (${text.length}) заметно меньше байт (${bytes})`);
        assert.equal(await outcome({ content: [{ type: 'text', text }], structuredContent: { operation: 'X', data, mcp: {} } }, frame), verdict, `${name}/${unit}/${bytes} Б`);
      }
    }
  }
  // ASCII: байты и символы совпадают — то же правило
  const ascii = textWithBytes(4097, compactShape, 'a');
  assert.equal(await outcome({ content: [{ type: 'text', text: ascii.text }], structuredContent: { operation: 'X', data: ascii.data, mcp: {} } }, frame), 'rejected');
});

test('бюджет — до помещения детей в стек: массив/объект из 20 000 элементов при малом бюджете отвергается БЕЗ обхода элементов; строки и ключи считаются при обходе', async () => {
  const text = `{"operation":"X","data":${'0'.repeat(40)},"mcp":{}}`;          // небольшой текст (~70 Б)
  const reads = { index: 0, descriptors: 0 };
  const hugeArray = new Proxy(Array.from({ length: 20_000 }, () => 1), { get(target, key, receiver) { if (typeof key === 'string' && /^\d+$/.test(key)) reads.index++; return Reflect.get(target, key, receiver); } });
  const hugeObject = new Proxy(Object.fromEntries(Array.from({ length: 20_000 }, (_, i) => [`k${i}`, 1])), { getOwnPropertyDescriptor(target, key) { reads.descriptors++; return Reflect.getOwnPropertyDescriptor(target, key); } });
  assert.equal(await outcome({ content: [{ type: 'text', text }], structuredContent: { operation: 'X', data: hugeArray, mcp: {} } }), 'rejected');
  assert.equal(reads.index, 0, `элементы массива не читались: ${reads.index}`);
  assert.equal(await outcome({ content: [{ type: 'text', text }], structuredContent: { operation: 'X', data: hugeObject, mcp: {} } }), 'rejected');
  assert.ok(reads.descriptors < 100, `объект не обходился целиком: ${reads.descriptors} из 20000`);
  // строка и ключ учитываются в байтах при обходе (а не после JSON.stringify): мегабайтные значения при коротком тексте — отказ
  const started = performance.now();
  assert.equal(await outcome({ content: [{ type: 'text', text }], structuredContent: { operation: 'X', data: 'x'.repeat(5_000_000), mcp: {} } }), 'rejected');
  assert.equal(await outcome({ content: [{ type: 'text', text }], structuredContent: { operation: 'X', data: { ['k'.repeat(5_000_000)]: 1 }, mcp: {} } }), 'rejected');
  assert.ok(performance.now() - started < 300, 'без полного прохода по строке');
  // допустимое: достаточный текст — принимается (бюджет — нижняя граница, корректные результаты не теряются)
  const good = { operation: 'X', data: [1, 'я😀', { 'ключ': [true, null, 2.5] }], mcp: { warnings: [] } };
  for (const body of [JSON.stringify(good), JSON.stringify(good, null, 2), JSON.stringify(good, null, '\t')]) assert.equal(await outcome({ content: [{ type: 'text', text: body }], structuredContent: good }), 'ok');
});

test('только обычные JSON-значения: Date, Map, Set, классы, типизированные массивы, объекты и массивы с toJSON, аксессоры, унаследованные перечислимые — отказ ОДИНАКОВО в канонической и форматированной записи; обычные объекты (в т.ч. без прототипа) — принимаются', async () => {
  class Point { declare x: number; constructor() { this.x = 1; } }
  const withHook = { a: 1, toJSON() { return { a: 1 }; } };
  const hookedArray = Object.assign([1, 2], { toJSON() { return [1, 2]; } });
  const accessor = Object.defineProperty({}, 'v', { enumerable: true, get() { return 1; } });
  const inherited = Object.create({ inheritedKey: 1 });
  const rejectedData = [new Date(0), new Map([['a', 1]]), new Set([1]), new Point(), new Uint8Array([1, 2]), new String('x'), new Number(1), withHook, hookedArray, accessor, inherited, { nested: [new Date(0)] }, { toJSON: () => 1 },
    Object.create(Point.prototype), Object.assign(Object.create(null), { toJSON() { return 1; } })];
  for (const data of rejectedData) {
    const sc = { operation: 'X', data, mcp: {} };
    for (const text of [JSON.stringify(sc), JSON.stringify(sc, null, 2), JSON.stringify(sc, null, 1).replace(/\n/g, ' ')]) {
      assert.equal(await outcome({ content: [{ type: 'text', text }], structuredContent: sc }), 'rejected', `${Object.prototype.toString.call(data)} ${text.slice(0, 40)}`);
    }
  }
  const nullProto = Object.assign(Object.create(null), { a: 1, b: [Object.assign(Object.create(null), { c: 'я' })] });
  for (const data of [nullProto, { a: 1, toJSON: 'строка, не функция' }, { toJSON: null }, [], {}, [[], {}]]) {
    const sc = { operation: 'X', data, mcp: {} };
    for (const text of [JSON.stringify(sc), JSON.stringify(sc, null, 2)]) assert.equal(await outcome({ content: [{ type: 'text', text }], structuredContent: sc }), 'ok', text.slice(0, 50));
  }
  // корень structuredContent тоже только обычный объект
  const rootDate = Object.assign(new Date(0), { operation: 'X', mcp: {}, data: 1 });
  assert.equal(await outcome({ content: [{ type: 'text', text: JSON.stringify({ operation: 'X', mcp: {}, data: 1 }) }], structuredContent: rootDate }), 'rejected');
});

// ───────── бюджет без двойной оплаты и UTF-8, дескрипторы без вызова геттеров ─────────
const nestedArrays = (depth: number) => { let node: unknown = [0]; for (let i = 1; i < depth; i++) node = [node]; return node; };
const arrayForms = (depth: number) => {
  const compact = `{"operation":"X","data":${'['.repeat(depth)}0${']'.repeat(depth)},"mcp":{}}`;
  const spaced = `{ "operation": "X", "data": ${'[ '.repeat(depth)}0${' ]'.repeat(depth)}, "mcp": {} }`;
  return { sc: { operation: 'X', data: nestedArrays(depth), mcp: {} }, forms: { compact, spaced, tab: compact.replaceAll('[', '[\n\t').replaceAll(']', '\n]') } };
};

test('бюджет без двойной оплаты: [[[0]]] и глубины 3, 64, 12000 — обе записи принимаются одинаково при достаточном лимите и отвергаются одинаково при недостаточном; в 4096-байтовом кадре компактные 41 Б принимаются', async () => {
  const small = arrayForms(3);
  assert.equal(bytesOf(small.forms.compact), 41, 'компактный текст результата с [[[0]]] занимает ровно 41 байт');
  for (const [name, text] of Object.entries(small.forms)) assert.equal(await outcome({ content: [{ type: 'text', text }], structuredContent: small.sc }, createRpcFrame({ maxBytes: 4096, id: 1 })), 'ok', `[[[0]]] ${name} при лимите 4096`);
  for (const depth of [1, 2, 3, 64, 12_000]) {
    const { sc, forms } = arrayForms(depth);
    const lengths = Object.values(forms).map(bytesOf);
    for (const [name, text] of Object.entries(forms)) {
      assert.equal(await outcome({ content: [{ type: 'text', text }], structuredContent: sc }), 'ok', `глубина ${depth}, ${name}: достаточный лимит`);
      assert.equal(await outcome({ content: [{ type: 'text', text }], structuredContent: sc }, createRpcFrame({ maxBytes: bytesOf(text), id: 1 })), 'ok', `глубина ${depth}, ${name}: ровно предел`);
      assert.equal(await outcome({ content: [{ type: 'text', text }], structuredContent: sc }, createRpcFrame({ maxBytes: Math.min(...lengths) - 1, id: 1 })), 'rejected', `глубина ${depth}, ${name}: недостаточный лимит`);
    }
  }
});

test('нижняя граница бюджета не превышает фактический размер компактной записи ни для каких значений (псевдослучайные структуры, юникод, числа, пустые контейнеры); точное значение принимается, на байт меньше с рядом значений — нет', () => {
  let seed = 12345;
  const rnd = (n: number) => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed % n; };
  const strings = ['', 'a', 'я', '😀', 'ab\ncd', 'q"uote', 'back\\slash', '\u0000\u001f', 'длинная строка с юникодом ✓', '😀'.repeat(5)];
  const make = (depth: number): unknown => {
    const kind = rnd(depth > 5 ? 6 : 9);
    if (kind === 0) return null;
    if (kind === 1) return rnd(2) === 0;
    if (kind === 2) return [0, 1, -1, 1.5, 1e21, 5e-324, 123456789][rnd(7)];
    if (kind <= 5) return strings[rnd(strings.length)];
    if (kind <= 7) return Array.from({ length: rnd(5) }, () => make(depth + 1));
    return Object.fromEntries(Array.from({ length: rnd(5) }, (_, i) => [`${strings[rnd(strings.length)]}${i}`, make(depth + 1)]));
  };
  for (let i = 0; i < 400; i++) {
    const value = make(0);
    const bytes = bytesOf(JSON.stringify(value));
    assert.doesNotThrow(() => assertJsonTree(value, bytes), JSON.stringify(value).slice(0, 60));
    assert.doesNotThrow(() => assertJsonTree(value, bytes + 7));
  }
  assert.doesNotThrow(() => assertJsonTree([[[0]]], 7), '[[[0]]] — ровно 7 байт: скобки, запятых нет');
  assert.throws(() => assertJsonTree([[[0]]], 6), SyntaxError);
  assert.doesNotThrow(() => assertJsonTree([0, 1, 2], 7), '[0,1,2]: две запятые');
  assert.throws(() => assertJsonTree([0, 1, 2], 6), SyntaxError);
  assert.doesNotThrow(() => assertJsonTree({ a: 1, b: 2 }, 13), '{"a":1,"b":2}');
  assert.throws(() => assertJsonTree({ a: 1, b: 2 }, 12), SyntaxError);
  // строки и ключи — в байтах UTF-8, не в кодовых единицах
  assert.throws(() => assertJsonTree('😀'.repeat(100), 300), SyntaxError, '200 единиц+2 помещаются, 400 байт — нет');
  assert.doesNotThrow(() => assertJsonTree('😀'.repeat(100), 402));
  assert.throws(() => assertJsonTree({ ['😀'.repeat(50)]: 1 }, 150), SyntaxError, 'ключ: 200 байт+3, не 100 единиц');
  assert.doesNotThrow(() => assertJsonTree({ ['😀'.repeat(50)]: 1 }, 206));
});

/** Счётчик вызовов: геттеры и хуки увеличивают `calls`; сбрасывается ПОСЛЕ построения текста (JSON.stringify теста сам вызывает геттеры). */
function probes() {
  const calls = { n: 0 };
  const getter = (value: unknown) => function probe() { calls.n++; return value; };
  const hidden = <T extends object>(target: T, key: PropertyKey, descriptor: PropertyDescriptor): T => Object.defineProperty(target, key, descriptor);
  return { calls, getter, hidden };
}

test('дескрипторы ДО значений: геттеры (элемент массива, toJSON, скрытый, перечислимый) не вызываются ни в одной форме; аксессоры, скрытые свойства, символы, дырки и лишние свойства массива — единообразный отказ', async () => {
  const { calls, getter, hidden } = probes();
  const build = {
    'геттер элемента массива': () => hidden([1, 2], '0', { get: getter(1), enumerable: true, configurable: true }),
    'скрытый геттер элемента': () => hidden([1, 2], '1', { get: getter(2), enumerable: false, configurable: true }),
    'toJSON-геттер, возвращающий undefined': () => hidden({ a: 1 }, 'toJSON', { get: getter(undefined), enumerable: true, configurable: true }),
    'скрытый toJSON-геттер': () => hidden({ a: 1 }, 'toJSON', { get: getter(undefined), enumerable: false, configurable: true }),
    'перечислимый геттер': () => hidden({ a: 1 }, 'b', { get: getter(2), enumerable: true, configurable: true }),
    'неперечислимый геттер': () => hidden({ a: 1 }, 'h', { get: getter(2), enumerable: false, configurable: true }),
    'скрытое свойство с данными': () => hidden({ a: 1 }, 'h', { value: 2, enumerable: false }),
    'ключ-символ': () => ({ a: 1, [Symbol('s')]: 2 }),
    'неперечислимый символ': () => hidden({ a: 1 }, Symbol('s'), { value: 1, enumerable: false }),
    'дырка в массиве': () => [1, , 3],                                                 // eslint-disable-line no-sparse-arrays
    'лишнее свойство массива': () => Object.assign([1, 2], { extra: 1 }),
    'toJSON-функция в массиве': () => Object.assign([1], { toJSON() { return [1]; } }),
    'скрытое свойство массива': () => hidden([1], 'h', { value: 1, enumerable: false }),
    'символ в массиве': () => Object.assign([1], { [Symbol('s')]: 1 }),
    'унаследованный индекс (дырка закрыта прототипом)': () => { const a = [1, , 3]; return Object.setPrototypeOf(a, Object.assign(Object.create(Array.prototype), { 1: 2 })); },
    'вложенный аксессор': () => ({ list: [{ deep: hidden({}, 'g', { get: getter(1), enumerable: true }) }] }),
    'сеттер без геттера': () => hidden({ a: 1 }, 's', { set() { calls.n++; }, enumerable: true }),
  };
  for (const [name, make] of Object.entries(build)) {
    const data = make();
    const sc = { operation: 'X', data, mcp: {} };
    const shapes = [() => JSON.stringify(sc), () => JSON.stringify(sc, null, 2), () => JSON.stringify(sc, null, 1).replace(/\n/g, ' ')];
    for (const shape of shapes) {
      const text = shape();
      calls.n = 0;                                                                    // JSON.stringify теста уже вызвал геттеры — считаем только invoke
      assert.equal(await outcome({ content: [{ type: 'text', text }], structuredContent: sc }), 'rejected', `${name}: ${text.slice(0, 40)}`);
      assert.equal(calls.n, 0, `${name}: геттеры не вызывались`);
    }
  }
  // принимаются обычные значения, объекты без прототипа и toJSON как данные; геттеров нет
  const nullProto = Object.assign(Object.create(null), { a: 1, list: [Object.assign(Object.create(null), { c: 'я' })] });
  for (const data of [nullProto, { toJSON: 'строка' }, { toJSON: null }, { toJSON: [] }, { a: { toJSON: 5 } }, [[1], { b: [true] }], { 'ключ': 'знач😀' }]) {
    const sc = { operation: 'X', data, mcp: {} };
    for (const text of [JSON.stringify(sc), JSON.stringify(sc, null, 2)]) assert.equal(await outcome({ content: [{ type: 'text', text }], structuredContent: sc }), 'ok', text.slice(0, 50));
  }
});

test('бюджет до обхода сохранён вместе с дескрипторами: массив/объект из 20 000 элементов отвергается без чтения элементов и без вызова геттеров; унаследованный toJSON (Object.prototype/Array.prototype) — отказ', async () => {
  const reads = { elements: 0, descriptors: 0 };
  const hugeArray = new Proxy(Array.from({ length: 20_000 }, () => 1), { getOwnPropertyDescriptor(target, key) { if (typeof key === 'string' && /^\d+$/.test(key)) reads.elements++; return Reflect.getOwnPropertyDescriptor(target, key); } });
  const hugeObject = new Proxy(Object.fromEntries(Array.from({ length: 20_000 }, (_, i) => [`k${i}`, 1])), { getOwnPropertyDescriptor(target, key) { reads.descriptors++; return Reflect.getOwnPropertyDescriptor(target, key); } });
  const text = `{"operation":"X","data":${'0'.repeat(40)},"mcp":{}}`;
  assert.equal(await outcome({ content: [{ type: 'text', text }], structuredContent: { operation: 'X', data: hugeArray, mcp: {} } }), 'rejected');
  assert.equal(reads.elements, 0, 'дескрипторы элементов не запрашивались');
  assert.equal(await outcome({ content: [{ type: 'text', text }], structuredContent: { operation: 'X', data: hugeObject, mcp: {} } }), 'rejected');
  assert.ok(reads.descriptors < 100, `объект не обходился целиком: ${reads.descriptors}`);
  // унаследованный хук сериализации: сериализация меняется глобально — отказ БЕЗ вызова геттера и со ШТАТНЫМ createRpcFrame (не двойником): предел кадра берётся по константному LIMIT_PROBE
  let hookCalls = 0;
  const realBefore = createRpcFrame({ maxBytes: 4096, id: 1 });                    // создан до хука
  for (const proto of [Object.prototype, Array.prototype]) {
    Object.defineProperty(proto, 'toJSON', { get() { hookCalls++; return undefined; }, configurable: true, enumerable: false });
    try {
      hookCalls = 0;
      const realAfter = createRpcFrame({ maxBytes: 4096, id: 'req-1' });           // и создан после хука
      const created = [realAfter, createRpcFrame({ maxBytes: 4096, id: '\u2028я' })];
      // СОЗДАНИЕ кадра (включая idSlack) не обращается к хукам сериализации — счётчик проверяется до любого сброса, для id разных видов и длин и разных maxIdLength
      for (const spec of [{ id: 0 }, { id: Number.MIN_SAFE_INTEGER }, { id: Number.MAX_SAFE_INTEGER }, { id: 'a' }, { id: '"\\\u0001' }, { id: '\u2028\u2029' }, { id: '\ud800' }, { id: 'я😀' }, { id: '\u0001'.repeat(128) }, { id: 1, maxIdLength: 1 }, { id: 1, maxIdLength: 2 }, { id: 'ab', maxIdLength: 3 }]) {
        created.push(createRpcFrame({ maxBytes: 4096, ...spec }));
      }
      assert.equal(hookCalls, 0, `createRpcFrame не обращается к унаследованному toJSON (${proto === Array.prototype ? 'Array' : 'Object'}.prototype)`);
      for (const frame of created) assert.equal(Number.isInteger(frameSlack(frame)) && (frameSlack(frame) as number) >= 0 && (frameSlack(frame) as number) < 770, true);   // `as`: число подтверждено первым операндом
      assert.equal(hookCalls, 0, 'подсказка запаса не сериализует объекты');
      const data = proto === Array.prototype ? [1] : { a: 1 };
      const sc = { operation: 'X', data, mcp: {} };
      for (const frame of [realBefore, realAfter, createRpcFrame({ maxBytes: 4096, id: '\u2028я' })]) {
        hookCalls = 0;
        assert.equal(await outcome({ content: [{ type: 'text', text: '{"operation":"X","data":0,"mcp":{}}' }], structuredContent: sc }, frame), 'rejected');
        assert.equal(hookCalls, 0, `унаследованный геттер toJSON не вызывался (${proto === Array.prototype ? 'Array' : 'Object'}.prototype, штатный createRpcFrame)`);
      }
      hookCalls = 0;
      assert.equal(realAfter.measure(LIMIT_PROBE).max, 4096);
      assert.equal(hookCalls, 0, 'measure(LIMIT_PROBE) не сериализует объекты');
    } finally { delete (proto as { toJSON?: unknown }).toJSON; }
  }
  // размер пустого результата без сериализации равен независимому подсчёту по обычному сериализатору
  for (const id of [1, 123456, 'abc', 'я😀', '\u2028x', '"q"', '\u0001'.repeat(128)]) {
    const frame = createRpcFrame({ maxBytes: 4096, id });
    assert.deepEqual(frame.measure(LIMIT_PROBE), { actual: hand(LIMIT_PROBE, id), max: 4096 }, JSON.stringify(id).slice(0, 20));
  }
  // геттеры индексов массива и toJSON при ШТАТНОМ кадре (общий путь outcome) тоже не вызываются
  const { calls, getter, hidden } = probes();
  const real = createRpcFrame({ maxBytes: 1 << 16, id: 2 });
  for (const data of [hidden([1, 2], '0', { get: getter(1), enumerable: true }), hidden({ a: 1 }, 'toJSON', { get: getter(undefined), enumerable: true })]) {
    const sc = { operation: 'X', data, mcp: {} };
    const text = JSON.stringify(sc);
    calls.n = 0;
    assert.equal(await outcome({ content: [{ type: 'text', text }], structuredContent: sc }, real), 'rejected');
    assert.equal(calls.n, 0);
  }
});
