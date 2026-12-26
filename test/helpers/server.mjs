// Прямой вход в общий RPC-слой; правила CLI проверяются отдельными тестами stdio.
import { SERVER_VERSION } from '../../src/meta.mjs';
import { createServer } from '../../src/rpc.mjs';

export const TEST_IDENTITY = Object.freeze({
  name: 'rpc-test', title: 'Проверка RPC', version: SERVER_VERSION,
  instructions: 'Синтетический экземпляр для проверки RPC.',
});

export function makeServer({
  registry = [], enabled = registry.map((tool) => tool.name), identity = TEST_IDENTITY, logger = () => {},
} = {}) {
  return { server: createServer({ registry, policy: { enabled }, identity, ctx: {}, logger }) };
}

/** Отправляет объект как строку и возвращает разобранный ответ (или null). */
export async function send(server, message) {
  const line = typeof message === 'string' || Buffer.isBuffer(message) ? Buffer.from(message) : Buffer.from(JSON.stringify(message));
  const out = await server.handleLine(line);
  return out === null ? null : JSON.parse(out);
}

export const INIT = {
  jsonrpc: '2.0', id: 1, method: 'initialize',
  params: { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'test', version: '1' } },
};
export const READY = { jsonrpc: '2.0', method: 'notifications/initialized' };
export const req = (id, method, params) => ({ jsonrpc: '2.0', id, method, ...(params === undefined ? {} : { params }) });
export const call = (id, name, args, extra = {}) => req(id, 'tools/call', { name, ...(args === undefined ? {} : { arguments: args }), ...extra });

export async function ready(opts) {
  const made = makeServer(opts);
  await send(made.server, INIT);
  await send(made.server, READY);
  return made;
}
