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
import { tmpdir } from 'node:os';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { resolveSourcePath } from '../../scripts/lib/source-files.ts';
import { serializeLine } from '../../src/canonical.mjs';
import { launchArgv } from '../../test/helpers/launch-file.mjs';
import { OBSERVER_FILE, parseObserverReport, runObserved } from './observed-child.mjs';

// Штатный вход и тестовый вход — `.mjs` или `.ts` (ровно один файл с логическим именем, иначе ошибка); право чтения ребёнку — на каталог src/ и на найденные файлы, как и раньше.
export const SERVER_FILE = resolveSourcePath(new URL('../../', import.meta.url), 'src/server');
export const SOURCE_DIR = fileURLToPath(new URL('../../src/', import.meta.url));
export const PROTOCOL_VERSION = '2025-11-25';
export const DEFAULT_MAX_BYTES = 4 * 1024 * 1024;
/** Тестовый вход (вне src/): склеивает parseLaunch, compilePolicy, транспорт и RPC-инструменты слоя запуска с двойником исполнителя; для ворот границы процесса. */
export const KERNEL_ENTRY = resolveSourcePath(new URL('../../', import.meta.url), 'acceptance/helpers/kernel-bench-entry');
export const KERNEL_FLAGS = Object.freeze([`--allow-fs-read=${KERNEL_ENTRY}`, `--allow-fs-read=${fileURLToPath(new URL('../../test/helpers/', import.meta.url))}`]);

export const rpc = (id, method, params) => ({ jsonrpc: '2.0', id, method, ...(params === undefined ? {} : { params }) });
export const initialize = rpc(1, 'initialize', { protocolVersion: PROTOCOL_VERSION, capabilities: {}, clientInfo: { name: 'kernel-stdio', version: '1' } });
export const initialized = { jsonrpc: '2.0', method: 'notifications/initialized' };
export const call = (id, name, args = {}) => rpc(id, 'tools/call', { name, arguments: args });
export const ndjson = (...messages) => messages.map((message) => `${JSON.stringify(message)}\n`).join('');

/** Очищенное окружение ребёнка; extra — явные добавки теста (например, параметры тестового входа), не наследование родительского окружения. */
export function kernelEnv(cert, extra = {}) {
  const env = Object.fromEntries(['TEMP', 'TMP', 'SystemRoot', 'WINDIR'].filter((key) => process.env[key]).map((key) => [key, process.env[key]]));
  if (cert) env.NODE_EXTRA_CA_CERTS = cert;
  return { ...env, ...extra };
}
const permissionFlags = (cert, extra = [], files = []) => [`--allow-fs-read=${SOURCE_DIR}`, ...(cert ? [`--allow-fs-read=${cert}`] : []), ...files.map((file) => `--allow-fs-read=${file}`), ...extra];

export function assertNoLeaks(text, forbidden = []) {
  for (const marker of forbidden) assert.ok(!text.toLowerCase().includes(String(marker).toLowerCase()), 'stdio содержит запрещённое синтетическое значение');
  assert.doesNotMatch(text, /<(?:\?xml|\/?(?:s:|soap:)?Envelope\b)/, 'в stdio просочился XML');
}

/** Ожидание с ограниченным сроком; таймер всегда снимается (не удерживает процесс теста). */
function within(promise, ms, fallback) {
  let timer;
  return Promise.race([promise, new Promise((resolve) => { timer = setTimeout(() => resolve(fallback), ms); })]).finally(() => clearTimeout(timer));
}

/** Разбор сырого вывода построчно: фатальный UTF-8, только LF, без пустых строк; хранит сырые кадры. */
export class NdjsonReader {
  #buffer = Buffer.alloc(0); #lines = []; #waiter = null; #ended = false; #error = null;
  rawFrames = [];
  push(chunk) {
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
  fail(error) { this.#error ??= error; this.#wake(); }
  end() {
    this.#ended = true;
    if (this.#buffer.length > 0) this.#error ??= new assert.AssertionError({ message: 'оборванный кадр без LF в stdout' });
    this.#wake();
  }
  #wake() { const w = this.#waiter; this.#waiter = null; w?.(); }
  async next() {
    for (;;) {
      if (this.#error) throw this.#error;
      if (this.#lines.length) return { done: false, value: this.#lines.shift() };
      if (this.#ended) return { done: true };
      await new Promise((resolve) => { this.#waiter = resolve; });
    }
  }
}

/**
 * Интерактивный запуск: `exchange({send, read, attempts, flush, rawFrames})`; `read(id)` возвращает разобранный ответ с проверкой jsonrpc/id и утечек.
 * После exchange stdin закрывается; лишний вывод — провал. Отсутствие отчёта наблюдателя нулём не подменяется (parseObserverReport строгий).
 * @typedef {{ send: (...messages: unknown[]) => unknown, read: (id: number) => Promise<{ result?: unknown }> }} StdioExchange
 * @param {{ args: string[], cert?: string, script?: string, flags?: string[], env?: Record<string, string>, barrier?: object, rawArgs?: boolean, exchange?: (io: StdioExchange) => Promise<unknown>,
 *   forbidden?: string[], timeoutMs?: number, maxBytes?: number, cleanupMs?: number }} options
 * @returns {Promise<{ code: number | null, stderr: string, observer: { loaded: true, attempts: number, completed: true } }>}
 */
export async function runKernelStdio({ args, cert, script = SERVER_FILE, flags = [], env: extraEnv = {}, barrier, rawArgs, ...rest }) {
  // Параметры запуска снимаются ОДИН раз, частным замороженным снимком ДО проверки барьера и spawn: проверяется и запускается именно он (последующие изменения массивов вызывающим не действуют).
  // Настройки — только файл: список `--ключ=значение` теста переводится во временный файл (`--config=<файл>`), право чтения на него добавляется в снимок; `rawArgs: true` оставляет
  // командную строку как есть (проверки отказа прежних флагов).
  const launch = snapshotLaunch({ args, cert, script, flags, env: extraEnv, rawArgs });
  if (barrier !== undefined) assertBarrierCovers(barrier, launch);
  return runLaunched(launch, rest);
}

async function runLaunched(launch, { exchange = async () => {}, forbidden = [], timeoutMs = 20_000, maxBytes = DEFAULT_MAX_BYTES, cleanupMs = 3000 }) {
  const { args, cert, script, flags, readFiles } = launch;
  const proc = spawn(process.execPath, ['--permission', '--allow-net', '--disable-warning=ExperimentalWarning', `--allow-fs-read=${OBSERVER_FILE}`,
    `--import=${pathToFileURL(OBSERVER_FILE).href}`, ...permissionFlags(cert, flags, readFiles), script, ...args],
  { cwd: launch.cwd, env: { ...launch.childEnv }, stdio: ['pipe', 'pipe', 'pipe', 'pipe'], windowsHide: true });
  const reader = new NdjsonReader();
  const report = [];
  let bytes = 0, stderr = '', reason = null, attempts = 0, report3 = '';
  const closed = new Promise((resolve, reject) => { proc.once('close', (code, signal) => resolve({ code, signal })); proc.once('error', reject); });
  closed.catch(() => {});
  let rejectAborted;
  const aborted = new Promise((_, reject) => { rejectAborted = reject; });
  aborted.catch(() => {});
  const abort = (why) => {
    if (reason === null) { reason = new Error(why); reader.fail(reason); rejectAborted(reason); }
    try { proc.kill(); } catch { /* закрытие подтвердит только close */ }
  };
  const count = (chunk) => { bytes += chunk.length; if (bytes > maxBytes) abort(`вывод процесса превысил предел ${maxBytes} байт`); };
  proc.stdin.on('error', () => {});
  proc.stdout.on('data', (chunk) => { if (reason !== null) return; count(chunk); if (reason === null) reader.push(chunk); });
  proc.stdout.on('end', () => reader.end());
  proc.stderr.setEncoding('utf8');
  proc.stderr.on('data', (chunk) => { if (reason !== null) return; count(Buffer.from(chunk)); if (reason === null) stderr += chunk; });
  proc.stdio[3].setEncoding('utf8');
  proc.stdio[3].on('data', (chunk) => {
    if (reason !== null) return; // после превышения накопление останавливается
    report.push(chunk); report3 += chunk; attempts = (report3.match(/^C$/gm) ?? []).length;
    if (report3.length > 4096) abort('служебный отчёт наблюдателя превысил предел');
  });
  const timer = setTimeout(() => abort('процесс не завершился за отведённое время'), timeoutMs);
  try {
    await Promise.race([aborted, exchange({
      send: (...messages) => proc.stdin.write(ndjson(...messages)),
      /** Сырая запись во вход процесса (строка как есть, без добавления LF): для проверки предела входного кадра и разбора границ. */
      sendRaw: (text) => proc.stdin.write(text),
      /** Приостановка и возобновление чтения stdout ребёнка родителем: при полном pipe запись ребёнка блокируется (обратное давление на его стороне). */
      pauseOutput: () => proc.stdout.pause(),
      resumeOutput: () => proc.stdout.resume(),
      read: async (id) => {
        const { done, value } = await reader.next();
        assert.ok(!done, `процесс закрыл stdout до ответа ${id}`);
        assertNoLeaks(value, forbidden);
        const parsed = JSON.parse(value);
        assert.equal(parsed.jsonrpc, '2.0');
        assert.equal(parsed.id, id);
        return parsed;
      },
      /** НИЖНЯЯ граница числа попыток Socket.connect на текущий момент (не доказывает нуль; нуль — только строгий итоговый отчёт процесса). */
      attemptsSoFar: () => attempts,
      rawFrames: reader.rawFrames,
    })]);
    proc.stdin.end();
    const tail = await reader.next();
    const outcome = await within(closed, cleanupMs, null);
    if (outcome === null) { for (const s of [proc.stdout, proc.stderr, proc.stdio[3], proc.stdin]) { try { s.destroy(); } catch { /* уборка ограничена */ } } abort('закрытие процесса не подтверждено'); throw reason; }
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
      if (!done) for (const s of [proc.stdout, proc.stderr, proc.stdio[3], proc.stdin]) { try { s.destroy(); } catch { /* уборка ограничена */ } }
    }
  }
}

/** Список инструментов после handshake — ТОЛЬКО первая страница; для полного списка — `listAllTools`. */
export async function listTools(io) {
  io.send(initialize, initialized, rpc(2, 'tools/list'));
  assert.ok((await io.read(1)).result?.capabilities?.tools);
  return (await io.read(2)).result.tools;
}

/** Все страницы tools/list по nextCursor (курсоры только передаются обратно, не сравниваются). Возвращает определения в порядке выдачи. */
export async function listAllTools(io, { firstId = 2, maxPages = 64 } = {}) {
  io.send(initialize, initialized);
  assert.ok((await io.read(1)).result?.capabilities?.tools);
  const tools = [];
  let cursor;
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

const deepFreeze = (value) => { if (value !== null && typeof value === 'object') for (const child of Object.values(value)) deepFreeze(child); return Object.freeze(value); };
/** Частный замороженный снимок параметров запуска (глубокая копия): единственный источник и для проверки барьера, и для spawn. */
// В снимок входят и ЭФФЕКТИВНЫЕ окружение ребёнка (после очистки и добавок) и рабочий каталог: именно они передаются spawn.
function snapshotLaunch({ args, readFiles, rawArgs, cert, script, flags, env }) {
  // уже подготовленный снимок (проверка барьера) повторно не переводится: у него есть `readFiles`
  const prepared = readFiles !== undefined || rawArgs === true ? { args: [...args], files: [...(readFiles ?? [])] } : (({ args: list, file }) => ({ args: list, files: file === null ? [] : [file] }))(launchArgv(args));
  return deepFreeze(structuredClone({ args: prepared.args, readFiles: prepared.files, cert: cert ?? null, script, flags: [...(flags ?? [])], env: { ...(env ?? {}) }, childEnv: kernelEnv(cert, env ?? {}), cwd: tmpdir() }));
}
// Барьер — непрозрачный пустой объект; связь со снимком — только в этом WeakMap: копия, клон или поля барьера ничего не доказывают, а снимок вызывающему недоступен.
const BARRIERS = new WeakMap();
/**
 * Нуль отдельного процесса без вызова — доказательство ТОЛЬКО для запуска с теми же аргументами, сертификатом, сценарием, флагами и окружением: для иного запуска барьер не засчитывается,
 * для чужого, скопированного или подделанного объекта — тоже. Нуль измерен в завершённом процессе без вызова, а не в другом PID с вызовом.
 */
export function assertBarrierCovers(barrier, launch) {
  const own = barrier !== null && typeof barrier === 'object' ? BARRIERS.get(barrier) : undefined;
  assert.ok(own !== undefined, 'нет барьера «ноль до вызова»: его даёт assertNoAttemptsBeforeCall');
  assert.ok(JSON.stringify(own) === JSON.stringify(snapshotLaunch(launch)), 'барьер выдан для другого запуска: нуль одного процесса не доказывает нуль другого');
}

/**
 * Барьер «ноль до первого вызова»: ОТДЕЛЬНЫЙ процесс, запущенный частным снимком параметров, проходит handshake и читает все страницы списка, но не вызывает инструментов; после его завершения
 * строгий итоговый отчёт наблюдателя обязан дать ровно 0 попыток Socket.connect, а код выхода — 0. Возвращает итог запуска и непрозрачный `barrier` (передаётся как `barrier` в runKernelStdio
 * процесса с вызовами: тот обязан иметь ТЕ ЖЕ параметры, иначе отказ).
 */
export async function assertNoAttemptsBeforeCall({ args, cert, script = SERVER_FILE, flags = [], forbidden = [], env = {}, rawArgs }) {
  const launch = snapshotLaunch({ args, cert, script, flags, env, rawArgs });
  const run = await runLaunched(launch, { forbidden, exchange: async (io) => { await listAllTools(io); } });
  assert.equal(run.code, 0, 'процесс без вызова завершился не нулём');
  assert.equal(run.observer.attempts, 0, 'до первого вызова — ноль попыток Socket.connect (строгий итоговый отчёт)');
  const barrier = Object.freeze({});
  BARRIERS.set(barrier, launch);
  return { ...run, barrier };
}
/** Пакетный запуск с наблюдателем TCP: вход — готовая строка NDJSON; `flags` и `env` — явные добавки (права чтения, окружение тестового входа). */
export function runKernelObserved({ args, input, cert, script = SERVER_FILE, timeout = 20_000, flags = [], env = {}, rawArgs }) {
  const prepared = rawArgs === true ? { args, file: null } : launchArgv(args);
  return runObserved({ flags: permissionFlags(cert, flags, prepared.file === null ? [] : [prepared.file]), script, args: prepared.args, cwd: tmpdir(), env: kernelEnv(cert, env), input, timeout });
}

/** Размер кадра JSON-RPC (id и результат) в байтах с LF по РЕАЛЬНОМУ сериализатору RPC (canonical.mjs): U+2028/U+2029 экранируются. */
export const frameBytesRpc = (result, id) => Buffer.byteLength(`${serializeLine({ jsonrpc: '2.0', id, result })}\n`, 'utf8');
