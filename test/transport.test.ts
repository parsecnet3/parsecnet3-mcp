import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PassThrough, Writable } from 'node:stream';
import { serveStdio } from '../src/transport.ts';
import { LIMITS } from '../src/limits.ts';

const MAX = LIMITS.maxMessageBytes;
const OVER = '{"over":1}';

function collector({ slow = false, hwm = 16 * 1024 } = {}) {
  const chunks: string[] = [];
  const state = { needDrainAtCall: [] };
  const out = new Writable({
    highWaterMark: hwm,
    write(chunk, _enc, cb) {
      chunks.push(chunk.toString('utf8'));
      if (slow) setTimeout(cb, 2);
      else cb();
    },
  });
  return { out, chunks, state, lines: () => chunks.join('').split('\n').filter(Boolean) };
}

function run({ handle, out, input = new PassThrough(), max = MAX }: { handle: (line: Buffer) => Promise<string | null>; out: Writable; input?: PassThrough; max?: number }) {
  const done = serveStdio({ input, output: out, handleLine: handle, oversize: () => OVER, internalError: () => '{"internal":1}', maxLineBytes: max });
  return { input, done };
}

const echo = async (buf: Buffer) => (buf.length === 0 ? null : `{"echo":${JSON.stringify(buf.toString('utf8'))}}`);

test('транспорт: строки, разбитые на куски (в т.ч. посреди UTF-8 символа), собираются целиком', async () => {
  const c = collector();
  const { input, done } = run({ handle: echo, out: c.out });
  const bytes = Buffer.from('привет мир\nвторая ✓ строка\n', 'utf8');
  for (let i = 0; i < bytes.length; i++) input.write(bytes.subarray(i, i + 1));
  input.end();
  await done;
  assert.deepEqual(c.lines().map((l) => JSON.parse(l).echo), ['привет мир', 'вторая ✓ строка']);
});

test('транспорт: несколько строк в одном куске; последняя без перевода строки обрабатывается на EOF', async () => {
  const c = collector();
  const { input, done } = run({ handle: echo, out: c.out });
  input.end('a\nb\n\nc');
  await done;
  assert.deepEqual(c.lines().map((l) => JSON.parse(l).echo), ['a', 'b', 'c']);
});

test('транспорт: handleLine вернул null — ничего не пишется', async () => {
  const c = collector();
  const { input, done } = run({ handle: async () => null, out: c.out });
  input.end('x\ny\n');
  await done;
  assert.equal(c.chunks.length, 0);
});

test('транспорт: строка ровно максимального размера принимается, на байт больше — отвергается', async () => {
  const c = collector();
  const seen: number[] = [];
  const { input, done } = run({ handle: async (b) => { seen.push(b.length); return '{"ok":1}'; }, out: c.out });
  input.write(`${'a'.repeat(MAX)}\n`);
  input.write(`${'b'.repeat(MAX + 1)}\n`);
  input.end('tail\n');
  await done;
  assert.deepEqual(seen, [MAX, 4]);
  assert.deepEqual(c.lines(), ['{"ok":1}', OVER, '{"ok":1}']);
});

test('транспорт: бесконечная строка без перевода — одна ошибка, память ограничена, следующая строка обрабатывается', async () => {
  const c = collector();
  const seen: string[] = [];
  const { input, done } = run({ handle: async (b) => { seen.push(b.toString()); return '{"ok":1}'; }, out: c.out });
  const chunk = Buffer.alloc(65_536, 0x61);
  for (let i = 0; i < 160; i++) { // ≈10 МиБ
    if (!input.write(chunk)) await new Promise((r) => input.once('drain', r));
  }
  input.write('\n{"valid":1}\n');
  input.end();
  await done;
  assert.deepEqual(seen, ['{"valid":1}']);
  assert.deepEqual(c.lines(), [OVER, '{"ok":1}']);
});

test('транспорт: порядок ответов и последовательная обработка при асинхронном обработчике', async () => {
  const c = collector();
  let active = 0;
  let maxActive = 0;
  const order: string[] = [];
  const handle = async (b: Buffer) => {
    active++;
    maxActive = Math.max(maxActive, active);
    await new Promise((r) => setTimeout(r, b.toString() === '1' ? 15 : 1));
    active--;
    order.push(b.toString());
    return `{"n":${b}}`;
  };
  const { input, done } = run({ handle, out: c.out });
  input.end('1\n2\n3\n');
  await done;
  assert.equal(maxActive, 1);
  assert.deepEqual(c.lines(), ['{"n":1}', '{"n":2}', '{"n":3}']);
});

test('транспорт: обратное давление — пока выход не освободился, следующие строки не обрабатываются и вход приостановлен', async () => {
  const c = collector({ slow: true, hwm: 1 });
  const flags: boolean[] = [];
  const handle = async (b: Buffer) => {
    flags.push(c.out.writableNeedDrain);
    return `{"n":${b}}`;
  };
  const input = new PassThrough({ highWaterMark: 16 });
  let pausedSeen = false;
  const origPause = input.pause.bind(input);
  input.pause = () => { pausedSeen = true; return origPause(); };
  const { done } = run({ handle, out: c.out, input });
  input.end(Array.from({ length: 30 }, (_, i) => String(i)).join('\n') + '\n');
  await done;
  assert.equal(c.lines().length, 30);
  assert.deepEqual(c.lines().map((l) => JSON.parse(l).n), Array.from({ length: 30 }, (_, i) => i));
  assert.ok(flags.every((f) => f === false), 'обработка продолжалась при переполненном выходе');
  assert.ok(pausedSeen);
});

test('транспорт: исключение обработчика не обрывает обмен', async () => {
  const c = collector();
  const handle = async (b: Buffer) => { if (b.toString() === 'bad') throw new Error('x'); return '{"ok":1}'; };
  const { input, done } = run({ handle, out: c.out });
  input.end('bad\ngood\n');
  await done;
  assert.deepEqual(c.lines(), ['{"internal":1}', '{"ok":1}']);
});

test('транспорт: ошибка выхода или входа завершает обмен без зависания', async () => {
  const broken = new Writable({ write(_c, _e, cb) { cb(new Error('EPIPE')); } });
  const a = run({ handle: echo, out: broken });
  a.input.write('x\n');
  await a.done;
  const c = collector();
  const b = run({ handle: echo, out: c.out });
  b.input.destroy(new Error('boom'));
  await b.done;
});

test('транспорт: вход закрыт сразу — завершение без вывода', async () => {
  const c = collector();
  const { input, done } = run({ handle: echo, out: c.out });
  input.end();
  await done;
  assert.equal(c.chunks.length, 0);
});

const withTimeout = <T>(p: Promise<T>, ms = 2000) => Promise.race([p, new Promise<never>((_, rej) => setTimeout(() => rej(new Error('зависание: обмен не завершился')), ms))]);
const counts = (s: NodeJS.EventEmitter, events: readonly string[]) => Object.fromEntries(events.map((e) => [e, s.listenerCount(e)]));

test('транспорт: успешный обмен возвращает {ok:true}', async () => {
  const c = collector();
  const { input, done } = run({ handle: echo, out: c.out });
  input.end('a\n');
  assert.deepEqual(await withTimeout(done), { ok: true });
});

test('транспорт: асинхронная ошибка записи, пришедшая после EOF входа, — неуспех, а не штатное завершение', async () => {
  const out = new Writable({ write(_c, _e, cb) { setTimeout(() => cb(new Error('EPIPE')), 10); } });
  const { input, done } = run({ handle: echo, out });
  input.end('a\n');
  const r = await withTimeout(done);
  assert.equal(r.ok, false);
  assert.equal(r.reason, 'output_error');
});

test('транспорт: завершение ждёт подтверждения всех записей (EOF не обгоняет запись)', async () => {
  let flushed = 0;
  const out = new Writable({ highWaterMark: 1 << 20, write(_c, _e, cb) { setTimeout(() => { flushed++; cb(); }, 15); } });
  const { input, done } = run({ handle: echo, out });
  input.end('a\nb\nc\n');
  const r = await withTimeout(done);
  assert.equal(r.ok, true);
  assert.equal(flushed, 3, 'результат выдан только после записи всех ответов');
});

test('транспорт: ошибка записи посреди обмена — неуспех, обработчик больше не вызывается после обнаружения', async () => {
  let calls = 0;
  const out = new Writable({ write(_c, _e, cb) { cb(new Error('EPIPE')); } });
  const { input, done } = run({ handle: async (b) => { calls++; await new Promise((r) => setTimeout(r, 5)); return `{"n":${b}}`; }, out });
  input.end(Array.from({ length: 20 }, (_, i) => i).join('\n') + '\n');
  const r = await withTimeout(done);
  assert.equal(r.ok, false);
  assert.ok(calls < 20, `обработка продолжилась после отказа выхода: ${calls}`);
});

test('транспорт: закрытие выхода во время ожидания drain не вешает обмен', async () => {
  const out = new Writable({ highWaterMark: 1, write() { /* подтверждение никогда не приходит */ } });
  const { input, done } = run({ handle: echo, out });
  input.write('a\nb\nc\n');
  await new Promise((r) => setTimeout(r, 20));
  out.destroy();
  const r = await withTimeout(done);
  assert.equal(r.ok, false);
  assert.match(r.reason, /output_(closed|error)/);
});

test('транспорт: ошибка выхода во время ожидания drain и выход, закрытый заранее, — неуспех', async () => {
  const stalled = new Writable({ highWaterMark: 1, write() {} });
  const a = run({ handle: echo, out: stalled });
  a.input.write('a\nb\n');
  await new Promise((r) => setTimeout(r, 20));
  stalled.destroy(new Error('EPIPE'));
  assert.equal((await withTimeout(a.done)).ok, false);

  const closed = new Writable({ write(_c, _e, cb) { cb(); } });
  closed.destroy();
  const b = run({ handle: echo, out: closed });
  b.input.end('x\n');
  assert.equal((await withTimeout(b.done)).ok, false);
});

test('транспорт: сбой/закрытие входа без EOF — неуспех', async () => {
  const c1 = collector();
  const a = run({ handle: echo, out: c1.out });
  a.input.destroy(new Error('boom'));
  const ra = await withTimeout(a.done);
  assert.equal(ra.ok, false);
  assert.equal(ra.reason, 'input_error');
  const c2 = collector();
  const b = run({ handle: echo, out: c2.out });
  b.input.destroy();
  assert.equal((await withTimeout(b.done)).ok, false);
});

test('транспорт: после завершения собственные обработчики со входа и выхода удалены', async () => {
  const inEvents = ['data', 'end', 'error', 'close', 'readable'];
  const outEvents = ['drain', 'close', 'finish'];
  const c = collector();
  const input = new PassThrough();
  const inBefore = counts(input, inEvents);
  const outBefore = counts(c.out, outEvents);
  const errBefore = c.out.listenerCount('error');
  const { done } = run({ handle: echo, out: c.out, input });
  input.end('a\n');
  assert.equal((await withTimeout(done)).ok, true);
  assert.deepEqual(counts(input, inEvents), inBefore);
  assert.deepEqual(counts(c.out, outEvents), outBefore);
  assert.ok(c.out.listenerCount('error') <= errBefore + 1, 'допускается один одноразовый гасящий обработчик');
  // и в случае отказа
  const broken = new Writable({ write(_c, _e, cb) { cb(new Error('x')); } });
  const input2 = new PassThrough();
  const before2 = counts(input2, inEvents);
  const r = run({ handle: echo, out: broken, input: input2 });
  input2.end('a\n');
  assert.equal((await withTimeout(r.done)).ok, false);
  assert.deepEqual(counts(input2, inEvents), before2);
  assert.deepEqual(counts(broken, outEvents), counts(new Writable(), outEvents));
});

test('транспорт: поздняя ошибка выхода после завершения не приводит к необработанному исключению', async () => {
  const c = collector();
  const { input, done } = run({ handle: echo, out: c.out });
  input.end('a\n');
  await withTimeout(done);
  c.out.emit('error', new Error('late'));
  await new Promise((r) => setTimeout(r, 10));
});

test('транспорт: при аварии выхода собственный stdin приостанавливается и снимается с цикла событий (pause + unref), хост-поток не закрывается', async () => {
  let unrefs = 0;
  const input: PassThrough & { unref?: () => PassThrough } = new PassThrough();
  input.unref = () => { unrefs++; return input; }; // как у process.stdin-сокета
  const broken = new Writable({ write(_c, _e, cb) { cb(new Error('EPIPE')); } });
  const { done } = run({ handle: echo, out: broken, input });
  input.write('a\n'); // вход остаётся открытым: хост EOF не присылает
  const r = await withTimeout(done);
  assert.equal(r.ok, false);
  assert.equal(unrefs, 1, 'unref вызван ровно один раз');
  assert.equal(input.isPaused(), true);
  assert.equal(input.destroyed, false, 'входной поток не разрушается и не закрывается принудительно');
  assert.equal(input.readableEnded, false);
});

test('транспорт: входной поток без unref (файл/тест) при аварии только приостанавливается', async () => {
  const input = new PassThrough();
  const broken = new Writable({ write(_c, _e, cb) { cb(new Error('EPIPE')); } });
  const { done } = run({ handle: echo, out: broken, input });
  input.write('a\n');
  assert.equal((await withTimeout(done)).ok, false);
  assert.equal(input.isPaused(), true);
});

test('транспорт: уже записанные корректные ответы не теряются при штатном завершении, а unref не мешает EOF', async () => {
  const c = collector();
  let unrefs = 0;
  const input: PassThrough & { unref?: () => PassThrough } = new PassThrough();
  input.unref = () => { unrefs++; return input; };
  const { done } = run({ handle: echo, out: c.out, input });
  input.end('a\nb\n');
  assert.deepEqual(await withTimeout(done), { ok: true });
  assert.deepEqual(c.lines().map((l) => JSON.parse(l).echo), ['a', 'b']);
  assert.equal(unrefs, 0, 'unref только при аварии');
});
