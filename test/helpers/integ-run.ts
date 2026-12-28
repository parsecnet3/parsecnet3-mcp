// Оснастка интеграции (интегратор): ВНУТРИПРОЦЕССНЫЙ запуск настоящего parseLaunch + bootstrap на потоках PassThrough и макете SOAP на loopback (HTTP, "allow-insecure-http" для 127.0.0.1).
// Настройки — временный файл (launch-file.ts), читает его настоящий readConfigFile.
// Те же модули, что штатный запуск; различие — только хост (потоки и, при необходимости, тестовый реестр). Сеть — только loopback макета; реальной службы нет.
import { PassThrough } from 'node:stream';
import type { Registry, Revision, StartEnv } from '../../contracts/kernel.d.mts';
import { withSoapFixture } from './soap-fixture.ts';
import type { FixtureCounters, FixtureOptions, FixturePost } from './soap-fixture.ts';
import { bootstrap, reportLaunchFailure } from '../../src/kernel/bootstrap.ts';
import { parseLaunch } from '../../src/kernel/config.ts';
import { readCaFile, readConfigFile } from '../../src/kernel/config-file.ts';
import { launchArgv } from './launch-file.ts';

export const PROTOCOL_VERSION = '2025-11-25';
/** Результат JSON-RPC, как его читают тесты: `tools/list` (список и курсор), `tools/call` (кадр инструмента) и прочие поля. */
export type RpcResult = { [key: string]: unknown; tools?: readonly unknown[]; nextCursor?: string | undefined };
/** Кадр JSON-RPC от сервера. */
export type RpcMessage = { jsonrpc?: string; id?: number | string | null; result?: RpcResult; error?: { code: number; message: string; data?: unknown }; method?: string; params?: unknown };
/** Сообщение клиента: запрос (с `id`) или уведомление. */
export type RpcRequest = { jsonrpc: '2.0'; id?: number; method: string; params?: unknown };
const rpc = (id: number, method: string, params?: unknown): RpcRequest => ({ jsonrpc: '2.0', id, method, ...(params === undefined ? {} : { params }) });
export const HANDSHAKE: RpcRequest[] = [rpc(1, 'initialize', { protocolVersion: PROTOCOL_VERSION, capabilities: {}, clientInfo: { name: 'integ', version: '1' } }), { jsonrpc: '2.0', method: 'notifications/initialized' }];
export const listCall = (id: number, params?: unknown) => rpc(id, 'tools/list', params);
export const toolCall = (id: number, name: string, args: unknown = {}) => rpc(id, 'tools/call', { name, arguments: args });

/**
 * `argv` без --endpoint при заданном макете; `messages` — запросы после handshake.
 * `responseBudgetTest:true` отделяет проверку кадра tools/call от ворот листинга; такой сценарий не проверяет запуск или tools/list.
 */
/** Параметры внутрипроцессного запуска: настройки, сообщения после handshake, макет SOAP, реестр и редакция подстановки. */
export type RunKernelOptions = {
  argv: readonly string[]; messages?: readonly RpcRequest[]; fixture?: FixtureOptions | undefined; registry?: Registry | undefined; revision?: Revision | undefined; env?: StartEnv;
  output?: PassThrough | undefined; input?: PassThrough | undefined; withEndpoint?: boolean; responseBudgetTest?: boolean | undefined;
};
/** Итог запуска: код выхода, stdout/stderr и разобранные кадры; с макетом — ещё принятые POST и счётчики. */
export type KernelRun = { code: number; stdout: string; stderr: string; frames: RpcMessage[]; posts?: FixturePost[]; counters?: FixtureCounters };

/** Итог запуска с макетом: принятые POST и счётчики есть всегда. */
export type FixtureRun = KernelRun & { posts: FixturePost[]; counters: FixtureCounters };

export function runKernel(options: RunKernelOptions & { fixture: FixtureOptions }): Promise<FixtureRun>;
export function runKernel(options: RunKernelOptions): Promise<KernelRun>;
export async function runKernel({ argv, messages = [], fixture, registry, revision, env = {}, output, input, withEndpoint = true, responseBudgetTest = false }: RunKernelOptions): Promise<KernelRun> {
  if (responseBudgetTest && (!messages.some(({ method }) => method === 'tools/call') || messages.some(({ method }) => method === 'tools/list'))) {
    throw new TypeError('responseBudgetTest предназначен только для сценария tools/call без tools/list');
  }
  const execute = async (endpoint: string | undefined): Promise<KernelRun> => {
    // настройки — только файл: прежний список `--ключ=значение` теста переводится во временный файл настроек (test/helpers/launch-file.ts), в parseLaunch идёт `--config=<файл>`
    const { args } = launchArgv([...argv, ...(endpoint === undefined || !withEndpoint ? [] : [`--endpoint=${endpoint}`])]);
    const stdin = input ?? new PassThrough(), stdout = output ?? new PassThrough(), stderr = new PassThrough();
    const chunks: Buffer[] = [], errChunks: Buffer[] = [];
    stdout.on('data', (c: Buffer) => chunks.push(c)); stderr.on('data', (c: Buffer) => errChunks.push(c));
    const host = { env, input: stdin, output: stdout, diagnostics: stderr, ...(registry === undefined ? {} : { registry }), ...(revision === undefined ? {} : { revision }) };
    let code: number;
    try {
      const launch = await parseLaunch(args, env, readConfigFile, readCaFile);
      const done = responseBudgetTest ? bootstrap(launch, host, { preflightToolList: false }) : bootstrap(launch, host);
      if (launch.mode === 'serve') { for (const m of [...HANDSHAKE, ...messages]) stdin.write(`${JSON.stringify(m)}\n`); stdin.end(); }
      code = await done;
    } catch (error) { code = reportLaunchFailure(error, host); }
    const text = Buffer.concat(chunks).toString('utf8'), err = Buffer.concat(errChunks).toString('utf8');
    return { code, stdout: text, stderr: err, frames: text.split('\n').filter((l) => l.startsWith('{"jsonrpc"')).map((l) => JSON.parse(l)) };
  };
  if (fixture === undefined) return execute(undefined);
  const { result, posts, counters } = await withSoapFixture({ protocol: 'http', ...fixture }, (fx) => execute(fx.endpoint));
  return { ...result, posts, counters };
}
