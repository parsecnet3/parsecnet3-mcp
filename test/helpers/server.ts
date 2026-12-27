// Прямой вход в общий RPC-слой; правила CLI проверяются отдельными тестами stdio.
import type { JsonObject } from '../../contracts/kernel.d.mts';
import { SERVER_VERSION } from '../../src/meta.ts';
import { createServer } from '../../src/rpc.ts';

export const TEST_IDENTITY = Object.freeze({
  name: 'rpc-test', title: 'Проверка RPC', version: SERVER_VERSION,
  instructions: 'Синтетический экземпляр для проверки RPC.',
});

/** Параметры тестового сервера: реестр инструментов (достаточно имени), включённые имена, идентичность и логгер. */
export type ServerOptions = {
  registry?: readonly { name: string }[]; enabled?: readonly string[]; identity?: typeof TEST_IDENTITY; logger?: (message: string) => void;
};

export function makeServer({
  registry = [], enabled = registry.map((tool) => tool.name), identity = TEST_IDENTITY, logger = () => {},
}: ServerOptions = {}) {
  // `as`: rpc.ts пока не типизирован; выведенный тип параметра требует `profile` (по описанию он необязателен) и даёт логгеру тип `(m) => boolean` (из значения по умолчанию `process.stderr.write`).
  return { server: createServer({ registry, policy: { enabled }, identity, ctx: {}, logger } as Parameters<typeof createServer>[0]) };
}

/** Отправляет объект как строку и возвращает разобранный ответ (или null). */
export async function send(server: ReturnType<typeof makeServer>['server'], message: unknown) {
  const line = typeof message === 'string' || Buffer.isBuffer(message) ? Buffer.from(message) : Buffer.from(JSON.stringify(message));
  const out = await server.handleLine(line);
  return out === null ? null : JSON.parse(out);
}

export const INIT = {
  jsonrpc: '2.0', id: 1, method: 'initialize',
  params: { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'test', version: '1' } },
};
export const READY = { jsonrpc: '2.0', method: 'notifications/initialized' };
export const req = (id: number | string | null, method: string, params?: unknown) => ({ jsonrpc: '2.0', id, method, ...(params === undefined ? {} : { params }) });
export const call = (id: number | string | null, name: string, args?: unknown, extra: JsonObject = {}) => req(id, 'tools/call', { name, ...(args === undefined ? {} : { arguments: args }), ...extra });

export async function ready(opts?: ServerOptions) {
  const made = makeServer(opts);
  await send(made.server, INIT);
  await send(made.server, READY);
  return made;
}
