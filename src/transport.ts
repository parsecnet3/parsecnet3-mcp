// Транспорт stdio: сообщения — по одной JSON-строке в UTF-8, разделитель — перевод строки (\n).
// Память ограничена: строка длиннее maxLineBytes отбрасывается без накопления; вход приостанавливается, пока
// выход не освободится (обратное давление); сообщения обрабатываются строго последовательно.
// Любой сбой или закрытие выхода/входа — НЕуспех (ok:false), а не штатное завершение; завершение ждёт подтверждения всех
// записей; собственные обработчики со входа и выхода снимаются.

/** Вход stdio: читаемый поток; `unref` есть у потоков процесса (сокет, tty) и необязателен. */
export type StdioInput = NodeJS.ReadableStream & { unref?: () => void };
/** Итог `serveStdio`: штатное завершение либо причина аварии потока. */
export type StdioOutcome = { readonly ok: true } | { readonly ok: false; readonly reason: 'output_error' | 'output_closed' | 'input_error' | 'input_closed' };
/** Параметры `serveStdio`. */
export interface StdioParams {
  readonly input: StdioInput;
  readonly output: NodeJS.WritableStream;
  readonly handleLine: (line: Buffer) => Promise<string | null>;
  readonly oversize: () => string;
  readonly internalError: () => string;
  readonly maxLineBytes: number;
}

const EMPTY = Buffer.alloc(0);
const noop = () => {};

export function serveStdio({ input, output, handleLine, oversize, internalError, maxLineBytes }: StdioParams): Promise<StdioOutcome> {
  return new Promise((resolve) => {
    let buf: Buffer = EMPTY;
    let skipping = false;
    let busy = false;
    let blocked = false;
    let eof = false;
    let finished = false;
    let pending = 0; // записи, подтверждение которых ещё не получено

    const onData = (chunk: Buffer) => {
      input.pause();
      buf = buf.length > 0 ? Buffer.concat([buf, chunk]) : chunk;
      void pump();
    };
    const onEnd = () => {
      eof = true;
      void pump();
    };
    const onInputError = () => conclude({ ok: false, reason: 'input_error' });
    const onInputClose = () => {
      if (!eof) conclude({ ok: false, reason: 'input_closed' });
    };
    const onOutputError = () => conclude({ ok: false, reason: 'output_error' });
    const onOutputClose = () => conclude({ ok: false, reason: 'output_closed' });
    const onDrain = () => {
      blocked = false;
      void pump();
    };

    function conclude(result: StdioOutcome) {
      if (finished) return;
      finished = true;
      input.removeListener('data', onData);
      input.removeListener('end', onEnd);
      input.removeListener('error', onInputError);
      input.removeListener('close', onInputClose);
      output.removeListener('error', onOutputError);
      output.removeListener('close', onOutputClose);
      output.removeListener('drain', onDrain);
      // Поздняя ошибка выхода после завершения не должна стать необработанным исключением.
      output.once('error', noop);
      if (!result.ok) {
        // Авария потока: собственный stdin не должен удерживать процесс (хост может оставить его открытым).
        // Только пауза и снятие с цикла событий — без destroy/закрытия потока и без process.exit.
        try { input.pause(); } catch { /* ignore */ }
        try { if (typeof input.unref === 'function') input.unref(); } catch { /* ignore */ }
      }
      resolve(result);
    }

    const tryComplete = () => {
      if (!finished && eof && !busy && !blocked && pending === 0) conclude({ ok: true });
    };

    const emit = (line: string) => {
      if (finished) return;
      pending++;
      let ok;
      try {
        ok = output.write(`${line}\n`, (err?: Error | null) => {
          pending--;
          if (err) onOutputError();
          else tryComplete();
        });
      } catch {
        pending--;
        onOutputError();
        return;
      }
      if (!ok && !blocked && !finished) {
        blocked = true;
        output.once('drain', onDrain);
      }
    };

    async function processLine(line: Buffer) {
      let out;
      try {
        out = await handleLine(line);
      } catch {
        out = internalError();
      }
      if (out !== null) emit(out);
    }

    async function pump() {
      if (busy || finished) return;
      busy = true;
      try {
        for (;;) {
          if (blocked || finished) break;
          const nl = buf.indexOf(0x0a);
          if (nl === -1) {
            if (skipping) {
              buf = EMPTY;
            } else if (buf.length > maxLineBytes) {
              emit(oversize());
              skipping = true;
              buf = EMPTY;
            } else if (eof && buf.length > 0) {
              const last = buf;
              buf = EMPTY;
              await processLine(last);
            }
            break;
          }
          const line = buf.subarray(0, nl);
          buf = buf.subarray(nl + 1);
          if (skipping) {
            skipping = false;
            continue;
          }
          if (line.length > maxLineBytes) {
            emit(oversize());
            continue;
          }
          await processLine(line);
        }
      } finally {
        busy = false;
      }
      if (finished || blocked) return;
      if (eof) tryComplete();
      else input.resume();
    }

    input.on('data', onData);
    input.once('end', onEnd);
    input.once('error', onInputError);
    input.once('close', onInputClose);
    output.once('error', onOutputError);
    output.once('close', onOutputClose);
  });
}
