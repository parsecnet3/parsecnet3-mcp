// Тестовая оснастка, сторона родителя: запуск дочернего процесса Node под --permission с наблюдателем попыток исходящего TCP
// (tcp-attempt-observer.ts, подключается через --import до основного скрипта) и разбор отчёта наблюдателя по отдельному каналу fd 3.
// Прикладной код, stdout и stderr ребёнка не меняются; --allow-net не отключается. Отчёт содержит только метку загрузки, число
// попыток и метку завершения: ни адресов, ни содержимого пакетов, ни реквизитов. Отсутствие или поломка измерителя — ошибка.
// Нуль попыток относится только к наблюдаемому пути (net.Socket.prototype.connect) у процессов Node, запущенных этой оснасткой.
import { spawn } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import type { Server, Socket } from 'node:net';
import type { Readable, Writable } from 'node:stream';
import { pathToFileURL } from 'node:url';
import { resolveSourcePath } from '../../scripts/lib/source-files.ts';

// Наблюдатель — `.mjs` или `.ts` (ровно один файл); ребёнку выдаётся право чтения именно на найденный файл.
export const OBSERVER_FILE = resolveSourcePath(new URL('../../', import.meta.url), 'acceptance/helpers/tcp-attempt-observer');
// Фиксированный признак отказа начальной записи в канал отчёта (наблюдатель завершается этим кодом и этой строкой stderr).
export const CHANNEL_UNAVAILABLE = Object.freeze({ code: 71, stderr: 'tcp-attempt-observer: channel-unavailable\n' });

/** Отчёт наблюдателя после строгого разбора. */
export type ObserverReport = { loaded: true; attempts: number; completed: true };
/** Параметры запуска наблюдаемого ребёнка (см. `runObserved`). */
export type ObservedOptions = {
  flags?: readonly string[]; script: string; args?: readonly string[]; cwd?: string | undefined; env: NodeJS.ProcessEnv; input?: string | undefined; timeout?: number;
  maxBytes?: number; maxReportBytes?: number; observerFile?: string; cleanupMs?: number; spawnChild?: typeof spawn;
};
export type ObservedResult = { code: number; stdout: string; stderr: string; observer: ObserverReport };
/** Ребёнок со всеми тремя потоками: `stdio: 'pipe'` их создаёт. */
type PipedChild = ChildProcess & { stdin: Writable; stdout: Readable; stderr: Readable };

const fail: (what: string) => never = (what) => { throw new Error(`измеритель TCP: ${what}`); };

/**
 * Строгий разбор отчёта: «L», затем ноль и более «C» (по одной на попытку), затем «E <число>», равное числу «C». Всё остальное — ошибка.
 * Пустой, оборванный, повторённый или противоречивый отчёт никогда не превращается в «0 попыток».
 */
export function parseObserverReport(text: unknown): ObserverReport {
  if (typeof text !== 'string' || text === '' || !text.endsWith('\n')) fail('отчёт отсутствует или оборван');
  const lines = text.slice(0, -1).split('\n');
  if (lines[0] !== 'L') fail('нет метки загрузки');
  const end = /^E (0|[1-9][0-9]*)$/.exec(lines.length > 1 ? lines.at(-1)! : '');   // `!`: при lines.length > 1 последний элемент есть
  if (!end) fail('нет метки завершения');
  const attempts = lines.slice(1, -1);
  if (attempts.some((line) => line !== 'C')) fail('посторонние данные в отчёте');
  if (Number(end[1]) !== attempts.length) fail('число попыток не совпадает с метками');
  return { loaded: true, attempts: attempts.length, completed: true };
}

/**
 * Окружение ребёнка передаётся явно (очищенное, без наследования родительского): без `env` вызов отвергается.
 * Три разных предела с разными сообщениями: тайм-аут, предел stdout+stderr (maxBytes) и предел служебного отчёта (maxReportBytes).
 * Превышение предела или времени — ошибка измерения без вывода содержимого; лишние данные после превышения не удерживаются.
 * Завершение по пределу/времени подтверждается ТОЛЬКО событием close собственного ChildProcess: сигнал отправляется лишь этому объекту
 * (не PID по имени и не группе), причина сохраняется и выдаётся после close. Если close не подтверждён за cleanupMs, потоки уничтожаются,
 * а ошибка называет и причину, и неподтверждённое закрытие (отдельная ограниченная ошибка уборки).
 * spawnChild — только для тестов модели событий: подставной ChildProcess.
 * @param {{flags?: string[], script: string, args?: string[], cwd?: string, env: object, input?: string, timeout?: number,
 *   maxBytes?: number, maxReportBytes?: number, observerFile?: string, cleanupMs?: number, spawnChild?: typeof spawn}} options
 * @returns {Promise<{code: number, stdout: string, stderr: string, observer: {loaded: true, attempts: number, completed: true}}>}
 */
export function runObserved({ flags = [], script, args = [], cwd, env, input = '', timeout = 15_000, maxBytes = 1_000_000, maxReportBytes = 4096,
  observerFile = OBSERVER_FILE, cleanupMs = 3000, spawnChild = spawn }: ObservedOptions): Promise<ObservedResult> {
  if (env === undefined || env === null || typeof env !== 'object') throw new Error('измеритель TCP: окружение ребёнка должно быть передано явно (очищенное)');
  return new Promise<ObservedResult>((resolve, reject) => {
    // `as`: четыре канала `pipe` дают stdin, stdout и stderr; у двойника для тестов модели событий они тоже заданы.
    const child = spawnChild(process.execPath, ['--permission', '--allow-net', '--disable-warning=ExperimentalWarning',
      `--allow-fs-read=${observerFile}`, `--import=${pathToFileURL(observerFile).href}`, ...flags, script, ...args],
    { cwd, env, stdio: ['pipe', 'pipe', 'pipe', 'pipe'], windowsHide: true }) as PipedChild;
    const chunks: { stdout: Buffer[]; stderr: Buffer[]; report: Buffer[] } = { stdout: [], stderr: [], report: [] };
    let size = 0, reportSize = 0;
    let state = 'running'; // running → aborting → done | done
    let cause: Error | undefined, cleanupTimer: ReturnType<typeof setTimeout> | undefined;
    const done = (error: unknown, value?: ObservedResult): void => {
      if (state === 'done') return;
      state = 'done';
      clearTimeout(timer);
      clearTimeout(cleanupTimer);
      if (error) reject(error); else resolve(value!);   // `!`: без ошибки значение передано
    };
    // Остановка по пределу или времени: данные не удерживаются, сигнал только своему ребёнку, итог — после close либо по сроку уборки.
    const abort = (error: Error): void => {
      if (state !== 'running') return;
      state = 'aborting';
      cause = error;
      clearTimeout(timer);
      chunks.stdout.length = chunks.stderr.length = chunks.report.length = 0;
      try { child.kill(); } catch { /* закрытие подтвердит только close */ }
      if (state !== 'aborting') return; // двойник или процесс мог закрыться синхронно при kill: срок уборки не нужен, таймер не создаётся
      cleanupTimer = setTimeout(() => {
        for (const stream of [child.stdout, child.stderr, child.stdio?.[3], child.stdin]) { try { stream?.destroy(); } catch { /* уборка ограничена */ } }
        done(new Error(`${cause!.message}; закрытие дочернего процесса не подтверждено за ${cleanupMs} мс`));
      }, cleanupMs);
    };
    const timer = setTimeout(() => abort(new Error('штатный процесс stdio не завершился с кодом выхода (тайм-аут)')), timeout);
    const collect = (key: 'stdout' | 'stderr') => (data: Buffer): void => {
      if (state !== 'running') return;
      size += data.length;
      if (size > maxBytes) abort(new Error(`штатный процесс stdio: вывод превысил предел ${maxBytes} байт`));
      else chunks[key].push(data);
    };
    child.stdout.on('data', collect('stdout'));
    child.stderr.on('data', collect('stderr'));
    child.stdio[3]!.on('data', (data: Buffer) => {   // `!`: канал отчёта fd 3 создан четвёртым `pipe`
      if (state !== 'running') return;
      reportSize += data.length;
      if (reportSize > maxReportBytes) abort(new Error(`измеритель TCP: служебный отчёт превысил предел ${maxReportBytes} байт`));
      else chunks.report.push(data);
    });
    child.stdin.on('error', () => {});
    // Ошибка запуска (до остановки) и ошибка при остановке различаются: во время aborting событие error (например, неудачный kill) не
    // завершает обещание и не стирает первую причину; итог определяет close либо конечный срок уборки.
    child.on('error', () => { if (state === 'running') done(new Error('штатный процесс stdio не удалось запустить')); });
    child.on('close', (code: number | null) => {
      if (state === 'aborting') { done(cause); return; } // причина сохраняется, даже если процесс успел завершиться «нормально»
      if (state !== 'running') return;
      if (typeof code !== 'number') { done(new Error('штатный процесс stdio не завершился с кодом выхода')); return; }
      let observer: ObserverReport;
      try { observer = parseObserverReport(Buffer.concat(chunks.report).toString('utf8')); } catch (error) { done(error); return; }
      done(null, { code, stdout: Buffer.concat(chunks.stdout).toString('utf8'), stderr: Buffer.concat(chunks.stderr).toString('utf8'), observer });
    });
    child.stdin.end(input);
  });
}

const LOOPBACK_ADDRESSES = new Set<string | undefined>(['127.0.0.1', '::ffff:127.0.0.1']);

/**
 * Учёт принятых соединений СОБСТВЕННОГО слушателя теста: события только в памяти (порт клиента и признак loopback, без адресов и данных).
 * mark() открывает окно опыта; accepted(mark, port) — было ли в этом окне принято соединение клиента с этим конечным портом (события более
 * раннего времени не учитываются); since(mark) — число принятых в окне соединений (только для диагностики). closeAll() уничтожает
 * принятые сокеты и закрывает слушатель, не дожидаясь FIN от клиента; срок ограничен (у net.Server нет closeAllConnections).
 */
export function trackConnections(server: Server) {
  const sockets = new Set<Socket>(), events: { port: number | undefined; loopback: boolean }[] = [];
  server.on('connection', (socket: Socket) => {
    sockets.add(socket);
    socket.once('close', () => sockets.delete(socket));
    events.push({ port: socket.remotePort, loopback: LOOPBACK_ADDRESSES.has(socket.remoteAddress) });
  });
  return {
    mark: (): number => events.length,
    since: (mark: number): number => events.length - mark,
    accepted: (mark: number, port: unknown): boolean => Number.isInteger(port) && events.slice(mark).some((event) => event.loopback && event.port === port),
    async closeAll(ms = 3000): Promise<void> {
      for (const socket of [...sockets]) socket.destroy();
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('слушатель теста не закрылся за отведённый срок')), ms);
        server.close((error) => {
          clearTimeout(timer);
          if (error && (error as NodeJS.ErrnoException).code !== 'ERR_SERVER_NOT_RUNNING') reject(error); else resolve();   // `as`: у ошибки закрытия Node есть код
        });
      });
    },
  };
}
