// Протокольный слой MCP (2025-11-25) поверх JSON-RPC 2.0. Транспорт (кадрирование) — в transport.ts.
// Сообщения об ошибках — фиксированные строки: значения запроса, имена методов и инструментов не отражаются.
import { randomUUID } from 'node:crypto';
import type { RpcTool } from '../contracts/kernel.d.mts';
import { serializeLine } from './canonical.ts';
import { RPC, RpcError, ToolError } from './errors.ts';
import { LIMITS } from './limits.ts';
import { LATEST_PROTOCOL_VERSION, SUPPORTED_PROTOCOL_VERSIONS } from './meta.ts';
import { describeErrors, validate } from './schema.ts';
import type { SchemaNode } from './schema.ts';
import { createRpcFrame } from './kernel/rpc-tools-frame.ts';

/** Определение инструмента для листинга `tools/list`: общая часть `RpcTool` и локального инструмента. */
export interface ToolDefinition {
  readonly name: string;
  readonly title?: string;
  readonly description: string;
  readonly inputSchema: object;
  readonly outputSchema?: object;
  readonly annotations?: object;
}
/** Локальный инструмент (`matrix_status`): аргументы проверяются схемой, затем вызывается `handler`; результат — объект. Поля `invoke` у него нет. */
export interface LocalTool extends ToolDefinition {
  readonly inputSchema: SchemaNode;
  readonly invoke?: undefined;
  handler(args: unknown, ctx: object): unknown;
}
/** Сведения о сервере для `initialize`. */
export interface ServerIdentity { readonly name: string; readonly title: string; readonly version: string; readonly instructions: string }
/** Параметры `createServer`: `profile` — профиль v2 (предел кадра и проверка листинга). */
export interface ServerDeps {
  readonly registry: readonly (RpcTool | LocalTool)[];
  readonly policy: { readonly enabled: readonly string[] };
  readonly ctx: object;
  readonly identity: ServerIdentity;
  readonly logger?: ((message: string) => void) | undefined;
  readonly profile?: { readonly maxFrameBytes: number; readonly preflightToolList?: boolean | undefined };
}
/** Состояние сеанса протокола. */
export type ServerState = 'new' | 'initializing' | 'ready';
/** Сервер: построчный обработчик (`null` — ответа нет), фиксированные ответы на сверхдлинную строку и внутренний сбой, текущее состояние. */
export interface Server {
  handleLine(buf: Buffer): Promise<string | null>;
  oversize(): string;
  internalError(): string;
  readonly state: ServerState;
}

function publicTool({name, title, description, inputSchema, outputSchema, annotations}: ToolDefinition) {
  return structuredClone({name, ...(title && {title}), description, inputSchema,
    ...(outputSchema && {outputSchema}), ...(annotations && {annotations})});
}

const isObj = (v: unknown): v is { readonly [key: string]: unknown } => v !== null && typeof v === 'object' && !Array.isArray(v);
const isStr = (v: unknown, max: number): boolean => typeof v === 'string' && v.length <= max;
const validNotificationParams = (p: unknown): boolean => p === undefined || (isObj(p) && (!Object.hasOwn(p, '_meta') || isObj(p._meta)));
const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

const errorResponse = (id: unknown, code: number, message: string) => ({ jsonrpc: '2.0', id, error: { code, message } });
const textResult = (text: string, isError?: boolean) => ({
  content: [{ type: 'text', text }],
  ...(isError ? { isError: true } : {}),
});

/** Для допустимого id=0 весь список невозможно дочитать при заданном пределе. */
export class ToolListFrameLimitError extends Error {
  // `declare`: поле только объявлено (стирается без следа); значение задаёт конструктор.
  declare readonly minimumBytes: number;
  constructor(minimumBytes: number) {
    super('tools_list_frame_limit');
    this.minimumBytes = minimumBytes;
  }
}

// Частный снимок определений в порядке реестра. Один токен на возможную позицию продолжения,
// а не на запрос/обход: никакого подвижного указателя или растущего журнала выданных страниц.
function makeToolListing(definitions: readonly object[], maxBytes: number = LIMITS.maxResponseBytes, preflight = false) {
  // `positions`: ключ — `unknown` (курсор приходит от клиента любой формы; не найденный токен — `undefined`). `!`: `prefix[k]` задан для каждого `k` от 0 до числа определений.
  const prefix: number[] = [0], cursors: string[] = [], positions = new Map<unknown, number>();
  for (const [i, definition] of definitions.entries()) {
    prefix.push(prefix[i]! + Buffer.byteLength(serializeLine(definition), 'utf8'));
    if (i !== 0) {
      let token;
      do { token = randomUUID(); } while (positions.has(token));
      cursors[i] = token;
      positions.set(token, i);
    }
  }
  const last = definitions.length;
  // В [] добавятся определения и ASCII-запятые; обрамление — с фактическим id, курсором и LF.
  const bytes = (start: number, end: number, id: unknown): number => {
    const result = end === last ? { tools: [] } : { tools: [], nextCursor: cursors[end] };
    const overhead = Buffer.byteLength(serializeLine({ jsonrpc: '2.0', id, result }), 'utf8') + 1;
    return overhead + prefix[end]! - prefix[start]! + Math.max(0, end - start - 1);
  };
  if (preflight) {
    // У id=0 минимальная длина JSON. Для каждого начала последней страницы предшествующие
    // определения дешевле всего выдать по одному с курсором. Последняя страница — весь
    // остаток без курсора; иногда она дешевле даже одиночной страницы с курсором.
    let minimum = bytes(0, last, 0), preceding = 0;
    for (let start = 1; start < last; start++) {
      preceding = Math.max(preceding, bytes(start - 1, start, 0));
      minimum = Math.min(minimum, Math.max(preceding, bytes(start, last, 0)));
    }
    if (minimum > maxBytes) throw new ToolListFrameLimitError(minimum);
  }
  return function list(params: unknown, id: unknown): { tools: readonly object[]; nextCursor?: string | undefined } {
    let start: number | undefined = 0;
    if (params !== undefined) {
      if (!isObj(params)) throw new RpcError(RPC.INVALID_PARAMS, 'Invalid params');
      if (Object.hasOwn(params, 'cursor')) {
        start = positions.get(params.cursor);
        if (start === undefined) throw new RpcError(RPC.INVALID_PARAMS, 'Invalid cursor');
      }
    }
    const fits = (end: number) => bytes(start, end, id) <= maxBytes;
    if (fits(last)) return { tools: definitions.slice(start) };
    // Для непоследних страниц все UUID одинаковой длины; размер монотонен по правой границе.
    let lo = start, hi = last;
    while (hi - lo > 1) {
      const mid = Math.floor((lo + hi) / 2);
      if (fits(mid)) lo = mid; else hi = mid;
    }
    if (lo === start) throw new RpcError(RPC.INTERNAL_ERROR, 'Response too large');
    return { tools: definitions.slice(start, lo), nextCursor: cursors[lo] };
  };
}

/**
 * `profile` (профиль v2, только ядро): предел кадра `--max-frame-bytes`; без него — прежний LIMITS.maxResponseBytes и прежняя ветвь без изменений. Инструмент с функцией
 * `invoke` (RpcTool ядра) вызывается по ветви `invokeV2` после общего допуска по имени; локальный инструмент с `handler` (matrix_status) — проверкой схемы и вызовом handler.
 */
export function createServer({ registry, policy, ctx, identity, logger = (m) => process.stderr.write(`${m}\n`), profile }: ServerDeps): Server {
  // Матрица уже скомпилирована. Один снимок имён для листинга и прямого вызова.
  const enabled = new Set(policy.enabled);
  const tools = new Map(registry.filter((t) => enabled.has(t.name)).map((t): [string, RpcTool | LocalTool] => [t.name, t]));
  const frameLimit = profile === undefined ? LIMITS.maxResponseBytes : profile.maxFrameBytes;
  const handleList = makeToolListing([...tools.values()].map(publicTool), frameLimit, profile?.preflightToolList);
  const {name, title, version, instructions} = identity;
  let state: ServerState = 'new'; // new → initializing → ready

  /** Единственная точка выдачи кадра: итоговый UTF-8 JSON-кадр вместе с LF не превышает maxResponseBytes. */
  function bound(obj: unknown, id: unknown, isCall: boolean): string {
    const fits = (line: string) => Buffer.byteLength(line, 'utf8') + 1 <= frameLimit;
    let line = serializeLine(obj);
    if (fits(line)) return line;
    const fallback = isCall
      ? { jsonrpc: '2.0', id, result: textResult(new ToolError('response_too_large').message, true) }
      : errorResponse(id, RPC.INTERNAL_ERROR, 'Response too large');
    line = serializeLine(fallback);
    if (fits(line)) return line;
    return serializeLine(errorResponse(null, RPC.INTERNAL_ERROR, 'Response too large'));
  }

  function handleInitialize(params: unknown) {
    if (!isObj(params) || typeof params.protocolVersion !== 'string' || params.protocolVersion.length > 64 ||
      !isObj(params.capabilities) || !isObj(params.clientInfo) || !isStr(params.clientInfo.name, 256) || !isStr(params.clientInfo.version, 256)) {
      throw new RpcError(RPC.INVALID_PARAMS, 'Invalid params');
    }
    if (state !== 'new') throw new RpcError(RPC.INVALID_REQUEST, 'Already initialized');
    state = 'initializing';
    const requested = params.protocolVersion;
    return {
      protocolVersion: SUPPORTED_PROTOCOL_VERSIONS.includes(requested) ? requested : LATEST_PROTOCOL_VERSION,
      capabilities: { tools: { listChanged: false } },
      serverInfo: {name, title, version},
      instructions,
    };
  }

  /** Ветвь v2: результат исполнителя — готовый ToolResult (успех, прикладной отказ, Failure); неверная форма — Internal error (общий catch), а не подмена Failure. */
  async function invokeV2(tool: RpcTool, args: unknown, id: unknown) {
    const result = await tool.invoke(args, createRpcFrame({ maxBytes: frameLimit, id }));
    if (!isObj(result)) throw new Error('tool result is not an object');
    return result;
  }

  async function handleCall(params: unknown, id: unknown) {
    if (!isObj(params) || typeof params.name !== 'string' || params.name.length > LIMITS.maxToolNameLength ||
      ('arguments' in params && !isObj(params.arguments)) || 'task' in params) {
      throw new RpcError(RPC.INVALID_PARAMS, 'Invalid params');
    }
    // params._meta (в т.ч. служебные поля клиента) сознательно не читается и не передаётся дальше.
    const tool = tools.get(params.name);
    if (!tool) throw new RpcError(RPC.INVALID_PARAMS, 'Unknown tool');
    const args = 'arguments' in params ? params.arguments : {};
    if (typeof tool.invoke === 'function') return invokeV2(tool, args, id);
    const problems = validate(tool.inputSchema, args);
    if (problems.length > 0) return textResult(`Недопустимые аргументы. ${describeErrors(problems)}`, true);

    let value: unknown;
    try {
      value = await tool.handler(args, ctx);
    } catch (e) {
      // Только типизированные безопасные отказы; любое другое исключение — Internal error.
      if (e instanceof ToolError) return textResult(e.detail ? `${e.message} ${e.detail}` : e.message, true);
      throw e;
    }
    if (!isObj(value)) throw new Error('tool result is not an object');
    const text = JSON.stringify(value);
    // Дешёвая предварительная отсечка (байтов не меньше, чем символов); окончательный предел — по кадру в bound().
    if (text.length > LIMITS.maxResponseBytes) return textResult(new ToolError('response_too_large').message, true);
    return { content: [{ type: 'text', text }], structuredContent: value };
  }

  async function dispatch(method: string, params: unknown, id: unknown): Promise<unknown> {
    switch (method) {
      case 'initialize':
        return handleInitialize(params);
      case 'ping':
        return {};
      case 'tools/list':
      case 'tools/call':
        if (state !== 'ready') throw new RpcError(RPC.INVALID_REQUEST, 'Server not initialized');
        return method === 'tools/list' ? handleList(params, id) : handleCall(params, id);
      default:
        if (state !== 'ready') throw new RpcError(RPC.INVALID_REQUEST, 'Server not initialized');
        throw new RpcError(RPC.METHOD_NOT_FOUND, 'Method not found');
    }
  }

  function handleNotification(method: string, params: unknown): void {
    // notifications/initialized: params — либо нет, либо объект с необязательным объектом _meta; иная форма состояние не меняет.
    if (method === 'notifications/initialized' && state === 'initializing' && validNotificationParams(params)) state = 'ready';
    // notifications/cancelled и прочие: запросы выполняются последовательно и неотменяемы; игнорируются.
  }

  /** Строка ответа без перевода строки либо `null`. */
  async function handleLine(buf: Buffer): Promise<string | null> {
    let text: string;
    try {
      text = decoder.decode(buf);
    } catch {
      return serializeLine(errorResponse(null, RPC.PARSE_ERROR, 'Parse error'));
    }
    if (text.endsWith('\r')) text = text.slice(0, -1);
    if (text.trim() === '') return null;
    let msg: unknown;
    try {
      msg = JSON.parse(text);
    } catch {
      return serializeLine(errorResponse(null, RPC.PARSE_ERROR, 'Parse error'));
    }
    if (!isObj(msg)) return serializeLine(errorResponse(null, RPC.INVALID_REQUEST, 'Invalid Request'));

    const hasId = Object.hasOwn(msg, 'id');
    const idOk = typeof msg.id === 'string' ? msg.id.length <= LIMITS.maxRequestIdLength : typeof msg.id === 'number' && Number.isSafeInteger(msg.id);
    const echoId = hasId && idOk ? msg.id : null;

    if (msg.jsonrpc !== '2.0') return serializeLine(errorResponse(echoId, RPC.INVALID_REQUEST, 'Invalid Request'));
    if (!Object.hasOwn(msg, 'method')) {
      // Ответы клиента серверу не нужны (сервер запросов не отправляет): игнорируем; прочее — невалидно.
      if (Object.hasOwn(msg, 'result') || Object.hasOwn(msg, 'error')) return null;
      return serializeLine(errorResponse(echoId, RPC.INVALID_REQUEST, 'Invalid Request'));
    }
    if (typeof msg.method !== 'string' || msg.method.length > 128) return serializeLine(errorResponse(echoId, RPC.INVALID_REQUEST, 'Invalid Request'));

    if (!hasId) {
      handleNotification(msg.method, Object.hasOwn(msg, 'params') ? msg.params : undefined);
      return null;
    }
    if (!idOk) return serializeLine(errorResponse(null, RPC.INVALID_REQUEST, 'Invalid Request'));

    const isCall = msg.method === 'tools/call';
    try {
      if (Object.hasOwn(msg, 'params') && !isObj(msg.params)) throw new RpcError(RPC.INVALID_PARAMS, 'Invalid params');
      const result = await dispatch(msg.method, msg.params, msg.id);
      return bound({ jsonrpc: '2.0', id: msg.id, result }, msg.id, isCall);
    } catch (e) {
      if (e instanceof RpcError) return bound(errorResponse(msg.id, e.rpcCode, e.message), msg.id, false);
      logger(`internal error: ${e instanceof Error ? e.constructor.name : 'unknown'}`);
      return bound(errorResponse(msg.id, RPC.INTERNAL_ERROR, 'Internal error'), msg.id, false);
    }
  }

  return {
    handleLine,
    oversize: () => serializeLine(errorResponse(null, RPC.INVALID_REQUEST, 'Message too large')),
    internalError: () => serializeLine(errorResponse(null, RPC.INTERNAL_ERROR, 'Internal error')),
    get state() {
      return state;
    },
  };
}
