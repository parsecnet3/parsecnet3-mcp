// УПРАВЛЯЕМЫЙ тест обратного давления stdio на штатном serveStdio (src/transport.ts), которым пользуется стек запуска и транспорта: пока write() вернул false, ни одно следующее сообщение
// не обрабатывается (нет dispatch) до события drain; вход приостановлен; порядок сохранён; закрытие выхода — авария, а не штатное завершение. Потоки — двойники без процессов и сети.
// Процессный тест (acceptance/kernel-process-boundary.test.ts) отдельно приостанавливает чтение pipe родителем. Коды выхода 1 и 4 — зона bootstrap интегратора и здесь не проверяются.
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import test from 'node:test';
import type { StdioInput } from '../src/transport.ts';
import { serveStdio } from '../src/transport.ts';

function streams({ writeResults = [] }: { readonly writeResults?: boolean[] } = {}) {
  // `as`: двойники несут только то, что читает serveStdio (события, pause/resume, write); остальной интерфейс потоков не нужен.
  const input = Object.assign(new EventEmitter(), { paused: 0, resumed: 0, pause() { this.paused++; }, resume() { this.resumed++; } }) as StdioInput & { paused: number; resumed: number };
  const written: string[] = [];
  const output = Object.assign(new EventEmitter(), {
    write(text: string, callback?: () => void) { written.push(text); const result = writeResults.length > 0 ? writeResults.shift() : true; queueMicrotask(() => callback?.()); return result; },
  }) as NodeJS.WritableStream;
  return { input, output, written };
}
const tick = () => new Promise((resolve) => setImmediate(resolve));
const lines = (...texts: string[]) => Buffer.from(`${texts.join('\n')}\n`);

test('write() === false: ни одного следующего dispatch до drain; после drain — строго по порядку; вход приостановлен на время обработки', async () => {
  const { input, output, written } = streams({ writeResults: [false, true, true] });
  const dispatched: string[] = [];
  const done = serveStdio({ input, output, maxLineBytes: 1000, oversize: () => 'OVERSIZE', internalError: () => 'INTERNAL', handleLine: async (line) => { dispatched.push(line.toString()); return `R:${line}`; } });
  input.emit('data', lines('A', 'B', 'C'));
  await tick();
  assert.deepEqual(dispatched, ['A'], 'после write()===false следующий dispatch не начат');
  assert.deepEqual(written, ['R:A\n']);
  await tick(); await tick();
  assert.deepEqual(dispatched, ['A'], 'сколько бы ни ждали без drain — B не обрабатывается');
  assert.ok(input.paused >= 1, 'вход приостановлен');
  output.emit('drain');
  await tick();
  assert.deepEqual(dispatched, ['A', 'B', 'C'], 'после drain — все остальные, по порядку');
  assert.deepEqual(written, ['R:A\n', 'R:B\n', 'R:C\n']);
  input.emit('end');
  assert.deepEqual(await done, { ok: true });
});

test('повторная блокировка: каждый write()===false удерживает следующий dispatch до собственного drain; без блокировки обработка идёт подряд', async () => {
  const { input, output, written } = streams({ writeResults: [false, false, true, true] });
  const dispatched: string[] = [];
  const done = serveStdio({ input, output, maxLineBytes: 1000, oversize: () => 'O', internalError: () => 'I', handleLine: async (line) => { dispatched.push(line.toString()); return `R:${line}`; } });
  input.emit('data', lines('1', '2', '3', '4'));
  await tick();
  assert.deepEqual(dispatched, ['1']);
  output.emit('drain'); await tick();
  assert.deepEqual(dispatched, ['1', '2'], 'второй write снова вернул false');
  output.emit('drain'); await tick();
  assert.deepEqual(dispatched, ['1', '2', '3', '4']);
  assert.deepEqual(written, ['R:1\n', 'R:2\n', 'R:3\n', 'R:4\n']);
  input.emit('end');
  assert.deepEqual(await done, { ok: true });
});

test('закрытие выхода во время блокировки — авария (ok:false), а не штатное завершение и не потеря; поздние ошибки выхода не становятся необработанными', async () => {
  const { input, output } = streams({ writeResults: [false] });
  const done = serveStdio({ input, output, maxLineBytes: 1000, oversize: () => 'O', internalError: () => 'I', handleLine: async (line) => `R:${line}` });
  input.emit('data', lines('A', 'B'));
  await tick();
  output.emit('close');
  assert.deepEqual(await done, { ok: false, reason: 'output_closed' });
  assert.doesNotThrow(() => output.emit('error', new Error('late')));
});

test('предел строки при блокировке: сообщение сверх предела не копится и не обрабатывается, ответ о превышении — по порядку после drain', async () => {
  const { input, output, written } = streams({ writeResults: [false] });
  const dispatched: string[] = [];
  const done = serveStdio({ input, output, maxLineBytes: 5, oversize: () => 'OVERSIZE', internalError: () => 'I', handleLine: async (line) => { dispatched.push(line.toString()); return `R:${line}`; } });
  input.emit('data', lines('ok', 'toolongline', 'fine'));
  await tick();
  assert.deepEqual(dispatched, ['ok']);
  output.emit('drain'); await tick();
  assert.deepEqual(dispatched, ['ok', 'fine']);
  assert.deepEqual(written, ['R:ok\n', 'OVERSIZE\n', 'R:fine\n']);
  input.emit('end');
  assert.deepEqual(await done, { ok: true });
});
