// Test entry of the launch/config/transport/RPC layer: glues its boundary modules — parseLaunch/compilePolicy, transport and RPC tools — to the real RPC layer src/rpc.ts and a DOUBLE of the operation executor,
// чтобы ворота границы процесса (справка, конфигурация, предпросмотр, коды выхода, ноль соединений до вызова, TLS/CA, HTTP-матрица, версия SOAP, дедлайны, обратное давление,
// полный UTF-8 кадр, листинг по страницам, предел входа) проверялись на настоящем stdio под наблюдателем Socket.connect. Это не bootstrap интегратора и не публикуемый сервер.
// Параметры макета — переменная BENCH_OPTIONS (JSON): `fillers` — число инструментов-наполнителей листинга (по умолчанию 0). Двойник limits.ts подставляется, пока limits.ts — заглушка.
// Двойник исполнителя: BenchPing — один POST через транспорт, ответ (статус, Content-Type, тело в base64 — оснастка не пропускает XML в stdio) выдаётся как есть; BenchBig — строка из n символов заданного вида с проверкой кадра.
// Реквизиты и адреса в вывод не попадают: сообщения отказов фиксированные, предпросмотр не отражает адрес.
import type { Executor, FrozenSelection, HttpReply, JsonObject, KernelConfig, LaunchResult, Operation, Registry, RpcTool, ToolResult } from '../../contracts/kernel.d.mts';
import { installLimitsDouble } from '../../test/helpers/limits-hook.ts';

installLimitsDouble();
const { LaunchRefusal, TransportFailure } = await import('../../src/kernel/errors.ts');
const { registryWithoutLicenseRegister } = await import('../../test/helpers/integ-samples.ts');
const { parseLaunch, compilePolicy } = await import('../../src/kernel/config.ts');
const { readCaFile, readConfigFile } = await import('../../src/kernel/config-file.ts');
const { assertLaunchFit, assertSelectionPin, assertSelectionServable } = await import('../../src/kernel/config-policy.ts');
const { describeRefusal, helpText, launchWarnings } = await import('../../src/kernel/config-help.ts');
const { createTransport } = await import('../../src/kernel/transport.ts');
const { toRpcTool } = await import('../../src/kernel/rpc-tools.ts');
const { createServer } = await import('../../src/rpc.ts');
const { serveStdio } = await import('../../src/transport.ts');
const { NS, request: soapRequest } = await import('../../test/helpers/expected-xml.ts');

const bench: { fillers?: number } = JSON.parse(process.env.BENCH_OPTIONS ?? '{}');
const out = (text: string) => process.stdout.write(`${text}\n`);
const err = (text: string) => process.stderr.write(`${text}\n`);
const exit = (code: number) => { process.exitCode = code; };

// Макет — опубликованный реестр без адаптеров license-register плюс S2 вне набора операторских сеансов (OpenSession, OpenSessionWithInLocale, ContinueSession, CloseSession) для проверки `blocked`.
const SYNTHETIC_S2 = Object.freeze({ name: 'BenchS2Open', wsdl: registryWithoutLicenseRegister[0]!.wsdl,   // `!`: реестр не пуст
  // `as`: макету нужны только класс сеанса, зависимости и lifecycle записи; остальных полей Operation у неё нет (выбор их не читает).
  operation: Object.freeze<Pick<Operation, 'sessionClass' | 'internalDeps' | 'lifecycle'>>({ sessionClass: 'S2', internalDeps: Object.freeze([]), lifecycle: Object.freeze({ action: 'open', kind: 'report' }) }) as Operation });
// Чтобы макет показывал `blocked` даже после принятия набора операторских сеансов, у четырёх операторских сеансов снимается operation (в макете они — «нет адаптера»).
const L0_NAMES = ['OpenSession', 'OpenSessionWithInLocale', 'ContinueSession', 'CloseSession'];
const BEFORE_L0 = registryWithoutLicenseRegister.map(({ operation, ...entry }) => (L0_NAMES.includes(entry.name) ? Object.freeze(entry) : Object.freeze({ ...entry, ...(operation === undefined ? {} : { operation }) })));
const BENCH_REGISTRY: Registry = Object.freeze([...BEFORE_L0, SYNTHETIC_S2]);
// Редакция-двойник: все имена макета в одной области (макет проверяет выбор на реестре, а не селекторы SDK).
const REVISION = Object.freeze({ catalog: '2026.09', sha256: 'e'.repeat(64), rowFor: () => ({ domain: 'bench', risk: 'read', data: ['bench'] }), names: () => BENCH_REGISTRY.map((entry) => entry.name) });
async function launchOrExit(): Promise<LaunchResult | null> {
  try {
    return await parseLaunch(process.argv.slice(2), process.env, readConfigFile, readCaFile) as LaunchResult;   // `as`: parseLaunch ещё не типизирован; контракт возвращает LaunchResult
  } catch (error) {
    if (error instanceof LaunchRefusal) { err(describeRefusal(error)); exit(2); } else { err('Внутренняя ошибка MCP'); exit(1); }
    return null;
  }
}

function selectOrExit(config: KernelConfig, serve: boolean): FrozenSelection | null {
  try {
    const selection = compilePolicy(config, BENCH_REGISTRY, REVISION) as FrozenSelection;   // `as`: compilePolicy ещё не типизирован; контракт возвращает FrozenSelection
    if (serve) { assertSelectionServable(selection, config); assertSelectionPin(selection, config); assertLaunchFit(config, selection, BENCH_REGISTRY); }
    return selection;
  } catch (error) {
    if (error instanceof LaunchRefusal) { err(describeRefusal(error)); exit(2); } else { err('Внутренняя ошибка MCP'); exit(1); }
    return null;
  }
}

// `as`: макет строит кадры результата без проверки ветвей ToolResult — их разбирает и проверяет слой RPC процесса под испытанием.
const wrap = (structuredContent: unknown, isError?: boolean) => ({ content: [{ type: 'text', text: JSON.stringify(structuredContent) }], structuredContent, ...(isError ? { isError: true } : {}) }) as ToolResult;
const failure = (code: string, phase: string, outcome: string | null, message: string, limit?: unknown) => wrap({ error: { code, phase, outcome, closeState: 'not_attempted', message, ...(limit === undefined ? {} : { limit }) } }, true);
const schema = (properties: JsonObject) => ({ type: 'object', properties, additionalProperties: false });
const OUTPUT = { type: 'object', oneOf: [{ type: 'object' }] };
/** Макетный инструмент: только имя, описание, схемы и аннотации; остальные поля Operation `toRpcTool` не читает. */
type BenchOperation = Pick<Operation, 'name' | 'title' | 'description' | 'inputSchema' | 'outputSchema' | 'annotations'>;
const definition = (name: string, description: string, properties: JsonObject): BenchOperation => ({
  name, title: `${name} (макет)`, description, inputSchema: schema(properties), outputSchema: OUTPUT,
  annotations: { title: `${name} (макет)`, readOnlyHint: true, idempotentHint: true, destructiveHint: false, openWorldHint: true },
});
/** Аргументы макетных инструментов (схема входа их не ограничивает). */
type BenchArgs = { timeoutMs?: number; n?: number; kind?: string };

function buildTools(config: KernelConfig) {
  const { budgets } = config;
  const post = config.endpoint === undefined ? null : createTransport({ endpoint: config.endpoint, soap: config.soap, 'allow-insecure-http': config['allow-insecure-http'], 'allow-remote-http': config['allow-remote-http'],
    ...(config.tlsCa === undefined ? {} : { tlsCa: config.tlsCa }),
    budgets: { 'max-soap-request': budgets['max-soap-request'], 'max-soap-response': budgets['max-soap-response'], 'timeout-ms': budgets['timeout-ms'] } });
  const ping: Executor = async (op, args) => {
    if (post === null) return failure('transport_failed', 'method', 'not_sent', 'нет адреса');
    const version = config.soap;
    const body = new Uint8Array(Buffer.from(soapRequest({ version, method: 'GetVersion' }), 'utf8'));
    const request = version === '1.1' ? { version, contentType: 'text/xml; charset=utf-8', soapAction: `"${NS}/GetVersion"`, body }
      : { version, contentType: `application/soap+xml; charset=utf-8; action="${NS}/GetVersion"`, soapAction: null, body };
    try {
      const reply = await post(request, { phase: 'method', deadlineMs: performance.now() + ((args as BenchArgs).timeoutMs ?? budgets['timeout-ms'][1]) }) as HttpReply;   // `as`: createTransport ещё не типизирован; контракт возвращает Post с ответом HttpReply
      return wrap({ operation: op.name, data: { status: reply.status, contentType: reply.contentType, base64: Buffer.from(reply.body).toString('base64') }, mcp: {} });
    } catch (error) {
      if (!(error instanceof TransportFailure)) throw error;
      return failure(error.code, error.phase, error.outcome, `доставка: ${error.delivery}`, error.limit);
    }
  };
  const KINDS: Record<string, string> = { bmp: 'я', emoji: '😀', sep: '\u2028\u2029', ascii: 'x' };
  const big: Executor = async (op, args, frame) => {
    const result = wrap({ operation: op.name, data: (KINDS[(args as BenchArgs).kind ?? 'ascii'] ?? 'x').repeat((args as BenchArgs).n ?? 0), mcp: {} });
    if (frame.fits(result) && frame.fitsWorstCase(result)) return result;
    const { actual, max } = frame.measure(result);
    return failure('frame_limit', 'deliver', null, 'кадр не помещается', { name: 'max-frame-bytes', max, actual });
  };
  const ops: [BenchOperation, Executor][] = [
    [definition('BenchPing', 'Один POST через транспорт.', { timeoutMs: { type: 'integer' } }), ping],
    [definition('BenchBig', 'Строка из n символов (bmp, emoji, sep, ascii) с проверкой кадра.', { n: { type: 'integer' }, kind: { type: 'string' } }), big],
    ...Array.from({ length: bench.fillers ?? 0 }, (_, i): [BenchOperation, Executor] => [definition(`Filler${String(i).padStart(3, '0')}`, `Наполнитель листинга ${i}. ${'Описание с символами \u2028 \u2029 😀 и текстом. '.repeat(18)}`, {}), async (op) => wrap({ operation: op.name, data: null, mcp: {} })]),
  ];
  // `as`: BenchOperation — часть Operation, которую читает toRpcTool.
  return new Map(ops.map(([op, execute]): [string, RpcTool] => [op.name, toRpcTool(op as Operation, execute)]));
}

/** Настоящий RPC-слой (src/rpc.ts, профиль v2 с пределом кадра из настроек): макет не держит своего листинга и своей диспетчеризации. */
function createRpc(config: KernelConfig) {
  const tools = buildTools(config);
  return createServer({ registry: [...tools.values()], policy: { enabled: [...tools.keys()] }, ctx: {}, logger: err,
    identity: { name: 'kernel-bench', title: 'Макет', version: '0', instructions: 'Макет: только проверка границы процесса.' },
    profile: { maxFrameBytes: config.budgets['max-frame-bytes'], preflightToolList: false } });
}
const launch = await launchOrExit();
let served = null;
if (launch !== null) {
  if (launch.mode === 'help') out(helpText());
  else if (launch.mode === 'preview') {
    const selection = selectOrExit(launch.config, false);
    if (selection !== null) out(JSON.stringify({ mode: 'preview', hash: selection.hash, requiresPin: selection.requiresPin, selected: selection.selected.length, blocked: selection.rows.filter((row) => row.state === 'blocked').length, missing: selection.rows.filter((row) => row.state === 'missing').length, delta: selection.delta }));
  } else if ((served = selectOrExit(launch.config, true)) !== null) {
    for (const warning of launchWarnings(launch.config, served)) err(warning);
    const rpc = createRpc(launch.config);
    const outcome = await serveStdio({ input: process.stdin, output: process.stdout, handleLine: rpc.handleLine, oversize: rpc.oversize, internalError: rpc.internalError, maxLineBytes: launch.config.budgets['max-input-bytes'] }) as { ok: boolean };   // `as`: serveStdio ещё не типизирован
    exit(outcome.ok ? 0 : 4);
  }
}
