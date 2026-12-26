// Оснастка интеграции (интегратор): ВНУТРИПРОЦЕССНЫЙ запуск настоящего parseLaunch + bootstrap на потоках PassThrough и макете SOAP на loopback (HTTP, "allow-insecure-http" для 127.0.0.1).
// Настройки — временный файл (launch-file.mjs), читает его настоящий readConfigFile.
// Те же модули, что штатный запуск; различие — только хост (потоки и, при необходимости, тестовый реестр). Сеть — только loopback макета; реальной службы нет.
import { PassThrough } from 'node:stream';
import { withSoapFixture } from './soap-fixture.mjs';
import { bootstrap, reportLaunchFailure } from '../../src/kernel/bootstrap.mjs';
import { parseLaunch } from '../../src/kernel/config.mjs';
import { readCaFile, readConfigFile } from '../../src/kernel/config-file.mjs';
import { launchArgv } from './launch-file.mjs';

export const PROTOCOL_VERSION = '2025-11-25';
const rpc = (id, method, params) => ({ jsonrpc: '2.0', id, method, ...(params === undefined ? {} : { params }) });
export const HANDSHAKE = [rpc(1, 'initialize', { protocolVersion: PROTOCOL_VERSION, capabilities: {}, clientInfo: { name: 'integ', version: '1' } }), { jsonrpc: '2.0', method: 'notifications/initialized' }];
export const listCall = (id, params) => rpc(id, 'tools/list', params);
export const toolCall = (id, name, args = {}) => rpc(id, 'tools/call', { name, arguments: args });

/**
 * `argv` без --endpoint при заданном макете; `messages` — запросы после handshake.
 * `responseBudgetTest:true` отделяет проверку кадра tools/call от ворот листинга; такой сценарий не проверяет запуск или tools/list.
 */
export async function runKernel({ argv, messages = [], fixture, registry, revision, env = {}, output, input, withEndpoint = true, responseBudgetTest = false }) {
  if (responseBudgetTest && (!messages.some(({ method }) => method === 'tools/call') || messages.some(({ method }) => method === 'tools/list'))) {
    throw new TypeError('responseBudgetTest предназначен только для сценария tools/call без tools/list');
  }
  const execute = async (endpoint) => {
    // настройки — только файл: прежний список `--ключ=значение` теста переводится во временный файл настроек (test/helpers/launch-file.mjs), в parseLaunch идёт `--config=<файл>`
    const { args } = launchArgv([...argv, ...(endpoint === undefined || !withEndpoint ? [] : [`--endpoint=${endpoint}`])]);
    const stdin = input ?? new PassThrough(), stdout = output ?? new PassThrough(), stderr = new PassThrough();
    const chunks = [], errChunks = [];
    stdout.on('data', (c) => chunks.push(c)); stderr.on('data', (c) => errChunks.push(c));
    const host = { env, input: stdin, output: stdout, diagnostics: stderr, ...(registry === undefined ? {} : { registry }), ...(revision === undefined ? {} : { revision }) };
    let code;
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
