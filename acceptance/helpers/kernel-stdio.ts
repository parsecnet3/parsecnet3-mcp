// Test kit: запуск штатного stdio в дочернем процессе с очищенным
// окружением и интерактивным обменом JSON-RPC. Старую оснастку (observed-child, tcp-attempt-observer) не меняет, а переиспользует.
//   runKernelStdio({ args, cert, exchange })   — интерактивный обмен; возвращает { code, stderr, observer: { attempts } }
//   runKernelObserved({ args, input, cert })   — пакетный запуск с наблюдателем попыток net.Socket.prototype.connect
// Наблюдатель подключён и в интерактивном процессе: `io.attemptsSoFar()` — НИЖНЯЯ ГРАНИЦА числа попыток Socket.connect на текущий момент (канал fd 3,
// строка «C» на попытку; доставка канала асинхронна и не упорядочена относительно stdout), поэтому по нему нуль НЕ утверждается. Утверждение «ноль до
// первого вызова» — барьер `assertNoAttemptsBeforeCall`: отдельный процесс без вызова, завершение которого даёт строгий итоговый отчёт (нуль только
// после закрытия fd 3). Нуль относится только к наблюдаемому пути процессов этой оснастки. Счётчики TCP/TLS/POST макета ведёт withSoapFixture. Вывод процесса — сырой NDJSON: каждая строка проверяется ФАТАЛЬНЫМ UTF-8,
// пустые строки/CR/оборванный кадр — провал; объём stdout/stderr ограничен; уборка ограничена по сроку (без подтверждения close — ошибка).
// Утечки: `forbidden` — запрещённые подстроки (без учёта регистра) в stdout/stderr. Реальных реквизитов нет.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import type { Readable } from 'node:stream';
import { tmpdir } from 'node:os';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { resolveSourcePath } from '../../scripts/lib/source-files.ts';
import { serializeLine } from '../../src/canonical.ts';
import { launchArgv } from '../../test/helpers/launch-file.ts';
import { OBSERVER_FILE, parseObserverReport, runObserved } from './observed-child.ts';
import type { ObserverReport } from './observed-child.ts';
import type { CycleFrame } from '../../test/helpers/op-cycles.ts';

/** Сообщение JSON-RPC, которое тест посылает ребёнку: `id` и `params` проверяют и намеренно неверные значения. */
export type RpcOut = { jsonrpc: '2.0'; id?: unknown; method: string; params?: unknown };
/** Определение инструмента из `tools/list`: читаются имя и поля описания, остальное — как пришло. */
export type WireTool = { readonly name: string; readonly [key: string]: unknown };
/** Результат `tools/list` и `initialize` в объёме, который читает оснастка. */
export type ParsedResult = { capabilities?: { tools?: unknown; [key: string]: unknown }; tools?: WireTool[]; nextCursor?: string; [key: string]: unknown };
/** Разобранный кадр ответа ребёнка (jsonrpc и id проверены `read`). */
export type ParsedFrame = { jsonrpc: string; id: unknown; result?: ParsedResult; error?: { code: number; message: string; data?: unknown }; [key: string]: unknown };
/** Кадр ответа на `tools/call` (тест приводит `read(id)` к нему там, где ждёт результат вызова): `result` — структурированный кадр результата ядра (сценарий, где кадр помещается в предел; текстовый отказ без `structuredContent` при превышении кадра — `TextResult` в exercise-operation.ts), а `ParsedResult` описывает `tools/list` и `initialize`. */
export type ToolCallFrame = ParsedFrame & { result: CycleFrame };
/** Интерактивный обмен с ребёнком (параметр `exchange`). */
export type StdioExchange = {
  send: (...messages: unknown[]) => boolean; sendRaw: (text: string) => boolean; pauseOutput: () => unknown; resumeOutput: () => unknown;
  read: (id: number | string | null) => Promise<ParsedFrame>; attemptsSoFar: () => number; rawFrames: Buffer[];
};
/** Параметры запуска, из которых строится частный снимок (`readFiles`, `cert: null` и `env` уже готовы у самого снимка). */
export type LaunchInput = {
  args: readonly string[]; readFiles?: readonly string[] | undefined; rawArgs?: boolean | undefined; cert?: string | null | undefined; script: string; flags?: readonly string[] | undefined;
  env?: Readonly<Record<string, string>> | undefined;
};
/** Замороженный снимок запуска: проверяется барьером и передаётся spawn. */
export type LaunchSnapshot = Readonly<{
  args: readonly string[]; readFiles: readonly string[]; cert: string | null; script: string; flags: readonly string[]; env: Readonly<Record<string, string>>;
  childEnv: NodeJS.ProcessEnv; cwd: string;
}>;
/** Параметры интерактивного запуска (`runKernelStdio`). */
export type StdioOptions = {
  args: readonly string[]; cert?: string | null | undefined; script?: string; flags?: readonly string[]; env?: Record<string, string>; barrier?: object | undefined; rawArgs?: boolean | undefined;
  exchange?: ((io: StdioExchange) => Promise<unknown>) | undefined; forbidden?: readonly unknown[]; timeoutMs?: number; maxBytes?: number; cleanupMs?: number;
};
type RunOptions = Pick<StdioOptions, 'exchange' | 'forbidden' | 'timeoutMs' | 'maxBytes' | 'cleanupMs'>;
/** Итог интерактивного запуска. */
export type StdioRun = { code: number | null; stderr: string; observer: ObserverReport };

// Штатный вход и тестовый вход — `.mjs` или `.ts` (ровно один файл с логическим именем, иначе ошибка); право чтения ребёнку — на каталог src/ и на найденные файлы, как и раньше.
export const SERVER_FILE = resolveSourcePath(new URL('../../', import.meta.url), 'src/server');
export const SOURCE_DIR = fileURLToPath(new URL('../../src/', import.meta.url));
export const PROTOCOL_VERSION = '2025-11-25';
export const DEFAULT_MAX_BYTES = 4 * 1024 * 1024;
/** Тестовый вход (вне src/): склеивает parseLaunch, compilePolicy, транспорт и RPC-инструменты слоя запуска с двойником исполнителя; для ворот границы процесса. */
export const KERNEL_ENTRY = resolveSourcePath(new URL('../../', import.meta.url), 'acceptance/helpers/kernel-bench-entry');
export const KERNEL_FLAGS = Object.freeze([`--allow-fs-read=${KERNEL_ENTRY}`, `--allow-fs-read=${fileURLToPath(new URL('../../test/helpers/', import.meta.url))}`]);

export const rpc = (id: unknown, method: string, params?: unknown): RpcOut => ({ jsonrpc: '2.0', id, method, ...(params === undefined ? {} : { params }) });
export const initialize = rpc(1, 'initialize', { protocolVersion: PROTOCOL_VERSION, capabilities: {}, clientInfo: { name: 'kernel-stdio', version: '1' } });
export const initialized = { jsonrpc: '2.0', method: 'notifications/initialized' };
export const call = (id: unknown, name: string, args: unknown = {}): RpcOut => rpc(id, 'tools/call', { name, arguments: args });
export const ndjson = (...messages: unknown[]) => messages.map((message) => `${JSON.stringify(message)}\n`).join('');

/** Очищенное окружение ребёнка; extra — явные добавки теста (например, параметры тестового входа), не наследование родительского окружения. */
export function kernelEnv(cert?: string | null, extra: Record<string, string> = {}): NodeJS.ProcessEnv {
  const env = Object.fromEntries(['TEMP', 'TMP', 'SystemRoot', 'WINDIR'].filter((key) => process.env[key]).map((key) => [key, process.env[key]]));
  if (cert) env.NODE_EXTRA_CA_CERTS = cert;
  return { ...env, ...extra };
}
const permissionFlags = (cert: string | null | undefined, extra: readonly string[] = [], files: readonly string[] = []) => [`--allow-fs-read=${SOURCE_DIR}`, ...(cert ? [`--allow-fs-read=${cert}`] : []), ...files.map((file) => `--allow-fs-read=${file}`), ...extra];

export function assertNoLeaks(text: string, forbidden: readonly unknown[] = []): void {
  for (const marker of forbidden) assert.ok(!text.toLowerCase().includes(String(marker).toLowerCase()), 'stdio содержит запрещённое синтетическое значение');
  assert.doesNotMatch(text, /<(?:\?xml|\/?(?:s:|soap:)?Envelope\b)/, 'в stdio просочился XML');
}

/** Ожидание с ограниченным сроком; таймер всегда снимается (не удерживает процесс теста). */
function within<T, F>(promise: Promise<T>, ms: number, fallback: F): Promise<T | F> {
  let timer: NodeJS.Timeout | undefined;
  return Promise.race([promise, new Promise<F>((resolve) => { timer = setTimeout(() => resolve(fallback), ms); })]).finally(() => clearTimeout(timer));
}

/** Разбор сырого вывода построчно: фатальный UTF-8, только LF, без пустых строк; хранит сырые кадры. */
export class NdjsonReader {
  #buffer: Buffer = Buffer.alloc(0); #lines: string[] = []; #waiter: (() => void) | null = null; #ended = false; #error: unknown = null;
  rawFrames: Buffer[] = [];
  push(chunk: Buffer): void {
    this.#buffer = Buffer.concat([this.#buffer, chunk]);
    for (let i = this.#buffer.indexOf(0x0a); i >= 0; i = this.#buffer.indexOf(0x0a)) {
      const raw = this.#buffer.subarray(0, i);
      this.#buffer = this.#buffer.subarray(i + 1);
      this.rawFrames.push(Buffer.from(raw));
      try {
        assert.ok(raw.length > 0, 'пустая строка в NDJSON');
        assert.ok(!raw.includes(0x0d), 'CR в кадре NDJSON');
        this.#lines.push(new TextDecoder('utf-8', { fatal: true }).decode(raw));
      } catch (error) { this.#error ??= error; }
    }
    this.#wake();
  }
  /** Принудительное завершение (тайм-аут/предел): будит ожидающего `next()` ошибкой. */
  fail(error: unknown): void { this.#error ??= error; this.#wake(); }
  end(): void {
    this.#ended = true;
    if (this.#buffer.length > 0) this.#error ??= new assert.AssertionError({ message: 'оборванный кадр без LF в stdout' });
    this.#wake();
  }
  #wake(): void { const w = this.#waiter; this.#waiter = null; w?.(); }
  async next(): Promise<{ done: false; value: string } | { done: true; value?: undefined }> {
    for (;;) {
      if (this.#error) throw this.#error;
      if (this.#lines.length) return { done: false, value: this.#lines.shift()! };   // `!`: список только что проверен на непустоту
      if (this.#ended) return { done: true };
      await new Promise<void>((resolve) => { this.#waiter = resolve; });
    }
  }
}

/**
 * Интерактивный запуск: `exchange({send, read, attempts, flush, rawFrames})`; `read(id)` возвращает разобранный ответ с проверкой jsonrpc/id и утечек.
 * После exchange stdin закрывается; лишний вывод — провал. Отсутствие отчёта наблюдателя нулём не подменяется (parseObserverReport строгий).
 */
export async function runKernelStdio({ args, cert, script = SERVER_FILE, flags = [], env: extraEnv = {}, barrier, rawArgs, ...rest }: StdioOptions): Promise<StdioRun> {
  // Параметры запуска снимаются ОДИН раз, частным замороженным снимком ДО проверки барьера и spawn: проверяется и запускается именно он (последующие изменения массивов вызывающим не действуют).
  // Настройки — только файл: список `--ключ=значение` теста переводится во временный файл (`--config=<файл>`), право чтения на него добавляется в снимок; `rawArgs: true` оставляет
  // командную строку как есть (проверки отказа прежних флагов).
  const launch = snapshotLaunch({ args, cert, script, flags, env: extraEnv, rawArgs });
  if (barrier !== undefined) assertBarrierCovers(barrier, launch);
  return runLaunched(launch, rest);
}

async function runLaunched(launch: LaunchSnapshot, { exchange = async () => {}, forbidden = [], timeoutMs = 20_000, maxBytes = DEFAULT_MAX_BYTES, cleanupMs = 3000 }: RunOptions): Promise<StdioRun> {
  const { args, cert, script, flags, readFiles } = launch;
  const proc = spawn(process.execPath, ['--permission', '--allow-net', '--disable-warning=ExperimentalWarning', `--allow-fs-read=${OBSERVER_FILE}`,
    `--import=${pathToFileURL(OBSERVER_FILE).href}`, ...permissionFlags(cert, flags, readFiles), script, ...args],
  { cwd: launch.cwd, env: { ...launch.childEnv }, stdio: ['pipe', 'pipe', 'pipe', 'pipe'], windowsHide: true });
  const reader = new NdjsonReader();
  const report: string[] = [];
  let bytes = 0, stderr = '', reason: Error | null = null, attempts = 0, report3 = '';
  const closed = new Promise<{ code: number | null; signal: NodeJS.Signals | null }>((resolve, reject) => { proc.once('close', (code, signal) => resolve({ code, signal })); proc.once('error', reject); });
  closed.catch(() => {});
  let rejectAborted: (reason: unknown) => void;
  const aborted = new Promise<never>((_, reject) => { rejectAborted = reject; });
  aborted.catch(() => {});
  const abort = (why: string) => {
    if (reason === null) { reason = new Error(why); reader.fail(reason); rejectAborted(reason); }
    try { proc.kill(); } catch { /* закрытие подтвердит только close */ }
  };
  const count = (chunk: Buffer) => { bytes += chunk.length; if (bytes > maxBytes) abort(`вывод процесса превысил предел ${maxBytes} байт`); };
  // `!` у потоков ребёнка: `stdio: 'pipe'` создаёт все четыре канала.
  proc.stdin!.on('error', () => {});
  proc.stdout!.on('data', (chunk: Buffer) => { if (reason !== null) return; count(chunk); if (reason === null) reader.push(chunk); });
  proc.stdout!.on('end', () => reader.end());
  proc.stderr!.setEncoding('utf8');
  proc.stderr!.on('data', (chunk: string) => { if (reason !== null) return; count(Buffer.from(chunk)); if (reason === null) stderr += chunk; });
  // `as Readable`: четвёртый канал — только чтение отчёта наблюдателя, но тип stdio[3] — Readable | Writable.
  (proc.stdio[3] as Readable).setEncoding('utf8');
  (proc.stdio[3] as Readable).on('data', (chunk: string) => {
    if (reason !== null) return; // после превышения накопление останавливается
    report.push(chunk); report3 += chunk; attempts = (report3.match(/^C$/gm) ?? []).length;
    if (report3.length > 4096) abort('служебный отчёт наблюдателя превысил предел');
  });
  const timer = setTimeout(() => abort('процесс не завершился за отведённое время'), timeoutMs);
  try {
    await Promise.race([aborted, exchange({
      send: (...messages: unknown[]) => proc.stdin!.write(ndjson(...messages)),
      /** Сырая запись во вход процесса (строка как есть, без добавления LF): для проверки предела входного кадра и разбора границ. */
      sendRaw: (text: string) => proc.stdin!.write(text),
      /** Приостановка и возобновление чтения stdout ребёнка родителем: при полном pipe запись ребёнка блокируется (обратное давление на его стороне). */
      pauseOutput: () => proc.stdout!.pause(),
      resumeOutput: () => proc.stdout!.resume(),
      read: async (id: number | string | null) => {
        const { done, value } = await reader.next();
        assert.ok(!done, `процесс закрыл stdout до ответа ${id}`);
        assertNoLeaks(value, forbidden);
        const parsed: ParsedFrame = JSON.parse(value!);   // `!`: при done === false значение есть
        assert.equal(parsed.jsonrpc, '2.0');
        assert.equal(parsed.id, id);
        return parsed;
      },
      /** НИЖНЯЯ граница числа попыток Socket.connect на текущий момент (не доказывает нуль; нуль — только строгий итоговый отчёт процесса). */
      attemptsSoFar: () => attempts,
      rawFrames: reader.rawFrames,
    })]);
    proc.stdin!.end();
    const tail = await reader.next();
    const outcome = await within(closed, cleanupMs, null);
    if (outcome === null) { for (const s of [proc.stdout, proc.stderr, proc.stdio[3], proc.stdin]) { try { s!.destroy(); } catch { /* уборка ограничена */ } } abort('закрытие процесса не подтверждено'); throw reason; }
    if (reason) throw reason;
    assert.equal(tail.done, true, 'лишний вывод в stdout');
    assert.equal(outcome.signal, null);
    assertNoLeaks(stderr, forbidden);
    return { code: outcome.code, stderr, observer: parseObserverReport(report.join('')) };
  } finally {
    clearTimeout(timer);
    if (proc.exitCode === null && proc.signalCode === null) {
      abort('процесс остановлен при уборке');
      const done = await within(closed.then(() => true), cleanupMs, false);
      if (!done) for (const s of [proc.stdout, proc.stderr, proc.stdio[3], proc.stdin]) { try { s!.destroy(); } catch { /* уборка ограничена */ } }
    }
  }
}

/** Список инструментов после handshake — ТОЛЬКО первая страница; для полного списка — `listAllTools`. */
export async function listTools(io: StdioExchange): Promise<WireTool[] | undefined> {
  io.send(initialize, initialized, rpc(2, 'tools/list'));
  assert.ok((await io.read(1)).result?.capabilities?.tools);
  return (await io.read(2)).result!.tools;   // `!`: у успешного ответа tools/list есть result
}

/** Все страницы tools/list по nextCursor (курсоры только передаются обратно, не сравниваются). Возвращает определения в порядке выдачи. */
export async function listAllTools(io: StdioExchange, { firstId = 2, maxPages = 64 }: { firstId?: number; maxPages?: number } = {}): Promise<WireTool[]> {
  io.send(initialize, initialized);
  assert.ok((await io.read(1)).result?.capabilities?.tools);
  const tools: WireTool[] = [];
  let cursor: string | undefined;
  for (let page = 0, id = firstId; page < maxPages; page++, id++) {
    io.send(rpc(id, 'tools/list', cursor === undefined ? undefined : { cursor }));
    const { result } = await io.read(id);
    assert.ok(Array.isArray(result?.tools), 'tools/list без списка tools');
    tools.push(...result.tools);
    if (result.nextCursor === undefined) return tools;
    cursor = result.nextCursor;
  }
  assert.fail('tools/list: слишком много страниц');
}

const deepFreeze = <T>(value: T): Readonly<T> => { if (value !== null && typeof value === 'object') for (const child of Object.values(value)) deepFreeze(child); return Object.freeze(value); };
/** Частный замороженный снимок параметров запуска (глубокая копия): единственный источник и для проверки барьера, и для spawn. */
// В снимок входят и ЭФФЕКТИВНЫЕ окружение ребёнка (после очистки и добавок) и рабочий каталог: именно они передаются spawn.
function snapshotLaunch({ args, readFiles, rawArgs, cert, script, flags, env }: LaunchInput): LaunchSnapshot {
  // уже подготовленный снимок (проверка барьера) повторно не переводится: у него есть `readFiles`
  const prepared = readFiles !== undefined || rawArgs === true ? { args: [...args], files: [...(readFiles ?? [])] } : (({ args: list, file }) => ({ args: list, files: file === null ? [] : [file] }))(launchArgv(args));
  return deepFreeze(structuredClone({ args: prepared.args, readFiles: prepared.files, cert: cert ?? null, script, flags: [...(flags ?? [])], env: { ...(env ?? {}) }, childEnv: kernelEnv(cert, env ?? {}), cwd: tmpdir() }));
}
// Барьер — непрозрачный пустой объект; связь со снимком — только в этом WeakMap: копия, клон или поля барьера ничего не доказывают, а снимок вызывающему недоступен.
const BARRIERS = new WeakMap<object, LaunchSnapshot>();
/**
 * Нуль отдельного процесса без вызова — доказательство ТОЛЬКО для запуска с теми же аргументами, сертификатом, сценарием, флагами и окружением: для иного запуска барьер не засчитывается,
 * для чужого, скопированного или подделанного объекта — тоже. Нуль измерен в завершённом процессе без вызова, а не в другом PID с вызовом.
 */
export function assertBarrierCovers(barrier: unknown, launch: LaunchInput): void {
  const own = barrier !== null && typeof barrier === 'object' ? BARRIERS.get(barrier) : undefined;
  assert.ok(own !== undefined, 'нет барьера «ноль до вызова»: его даёт assertNoAttemptsBeforeCall');
  assert.ok(JSON.stringify(own) === JSON.stringify(snapshotLaunch(launch)), 'барьер выдан для другого запуска: нуль одного процесса не доказывает нуль другого');
}

/**
 * Барьер «ноль до первого вызова»: ОТДЕЛЬНЫЙ процесс, запущенный частным снимком параметров, проходит handshake и читает все страницы списка, но не вызывает инструментов; после его завершения
 * строгий итоговый отчёт наблюдателя обязан дать ровно 0 попыток Socket.connect, а код выхода — 0. Возвращает итог запуска и непрозрачный `barrier` (передаётся как `barrier` в runKernelStdio
 * процесса с вызовами: тот обязан иметь ТЕ ЖЕ параметры, иначе отказ).
 */
export async function assertNoAttemptsBeforeCall({ args, cert, script = SERVER_FILE, flags = [], forbidden = [], env = {}, rawArgs }: Omit<StdioOptions, 'barrier' | 'exchange' | 'timeoutMs' | 'maxBytes' | 'cleanupMs'>) {
  const launch = snapshotLaunch({ args, cert, script, flags, env, rawArgs });
  const run = await runLaunched(launch, { forbidden, exchange: async (io) => { await listAllTools(io); } });
  assert.equal(run.code, 0, 'процесс без вызова завершился не нулём');
  assert.equal(run.observer.attempts, 0, 'до первого вызова — ноль попыток Socket.connect (строгий итоговый отчёт)');
  const barrier = Object.freeze({});
  BARRIERS.set(barrier, launch);
  return { ...run, barrier };
}
/** Пакетный запуск с наблюдателем TCP: вход — готовая строка NDJSON; `flags` и `env` — явные добавки (права чтения, окружение тестового входа). */
export function runKernelObserved({ args, input, cert, script = SERVER_FILE, timeout = 20_000, flags = [], env = {}, rawArgs }: {
  args: readonly string[]; input?: string; cert?: string | null | undefined; script?: string; timeout?: number; flags?: readonly string[]; env?: Record<string, string>; rawArgs?: boolean | undefined;
}) {
  const prepared = rawArgs === true ? { args, file: null } : launchArgv(args);
  return runObserved({ flags: permissionFlags(cert, flags, prepared.file === null ? [] : [prepared.file]), script, args: prepared.args, cwd: tmpdir(), env: kernelEnv(cert, env), input, timeout });
}

/** Размер кадра JSON-RPC (id и результат) в байтах с LF по РЕАЛЬНОМУ сериализатору RPC (canonical.ts): U+2028/U+2029 экранируются. */
export const frameBytesRpc = (result: unknown, id: unknown): number => Buffer.byteLength(`${serializeLine({ jsonrpc: '2.0', id, result })}\n`, 'utf8');
