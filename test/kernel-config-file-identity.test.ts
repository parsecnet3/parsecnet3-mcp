// readConfigFile на двойнике файловой системы (без реального диска и сети): тип и ИДЕНТИЧНОСТЬ открытого объекта проверяются ДО чтения; dev/ino — BigInt; неизвестный
// ino/dev (0) совпадением не считается; ссылка, устройство, подмена между lstat и открытием, ложный размер и сбои чтения/закрытия — отказ, дескриптор всегда закрыт.
// Локальность тома и отсутствие reparse point в родительских каталогах НЕ проверяются (проектное решение): условие запуска хоста, записано в шапке модуля и в --help.
import assert from 'node:assert/strict';
import test from 'node:test';
import { installFsDouble } from './helpers/config-fs-hook.ts';

installFsDouble();
const { state } = await import('./helpers/config-fs-double.ts');
const { readConfigFile } = await import('../src/kernel/config-file.ts');
const { LaunchRefusal } = await import('../src/kernel/errors.ts');

const LIMIT = 1024 * 1024;
/** Статистика-двойник: `ino`/`dev` нарочно любого типа (не только BigInt), чтобы проверять отказ при неизвестной идентичности. */
interface Stat { readonly isFile: () => boolean; readonly ino: unknown; readonly dev: unknown; readonly size: bigint }
interface Handle { readonly calls: { read: number; close: number; stat: unknown[] }; stat: (options: unknown) => Promise<Stat>; read: (buffer: Buffer, offset: number, length: number) => Promise<{ bytesRead: number }>; close: () => Promise<void> }
const FILE: Stat = { isFile: () => true, ino: 1000n, dev: 7n, size: 2n };
const NOT_FILE: Stat = { isFile: () => false, ino: 1001n, dev: 7n, size: 0n };
/** Дескриптор-двойник: `content` — то, что вернёт read; `stat` — результат fstat; журнал read/close пишется в `calls`. */
function handle({ stat = FILE, content = Buffer.from('{}'), readFails = false, closeFails = false }: { stat?: Stat | undefined; content?: Buffer; readFails?: boolean; closeFails?: boolean } = {}): Handle {
  const calls: Handle['calls'] = { read: 0, close: 0, stat: [] };
  let position = 0;
  return {
    calls,
    async stat(options: unknown) { calls.stat.push(options); return stat; },
    async read(buffer: Buffer, offset: number, length: number) {
      calls.read++;
      if (readFails) throw new Error('SYNTH-IO');
      const n = Math.min(length, content.length - position);
      content.copy(buffer, offset, position, position + n);
      position += n;
      return { bytesRead: n };
    },
    async close() { calls.close++; if (closeFails) throw new Error('SYNTH-CLOSE'); },
  };
}
function setup({ before = FILE, h = handle() }: { before?: Stat | undefined; h?: Handle } = {}): Handle {
  state.log.length = 0;
  state.lstat = async () => before;
  state.open = async () => h;
  return h;
}
const unreadable = (code = 'config_unreadable') => (error: unknown) => error instanceof LaunchRefusal && error.code === code && error.flag === 'config' && !error.message.includes('SYNTH');

test('нормальный путь: lstat и fstat с bigint:true, одинаковая известная идентичность — файл читается, дескриптор закрыт ровно раз; открытие только на чтение', async () => {
  const h = setup();
  assert.deepEqual(await readConfigFile('c.json'), {});
  assert.deepEqual(state.log, [['lstat', { bigint: true }], ['open', 'r']]);
  assert.deepEqual(h.calls.stat, [{ bigint: true }]);
  assert.equal(h.calls.close, 1);
});

test('неизвестная идентичность (ino равен 0n; ino или dev не BigInt или отсутствует) — отказ ДО чтения; дескриптор закрыт; dev = 0n при известном совпавшем ino допустим', async () => {
  const bads: [Stat, Stat][] = [
    [{ ...FILE, ino: 0n }, FILE], [FILE, { ...FILE, ino: 0n }], [{ ...FILE, ino: 0n }, { ...FILE, ino: 0n }],                     // «0 == 0» совпадением не считается
    [{ ...FILE, ino: 5 }, { ...FILE, ino: 5 }], [{ ...FILE, dev: 7 }, { ...FILE, dev: 7 }], [{ ...FILE, ino: undefined }, { ...FILE, ino: undefined }],
    [{ ...FILE, dev: undefined }, { ...FILE, dev: undefined }], [{ ...FILE, ino: '1000' }, { ...FILE, ino: '1000' }], [{ ...FILE, ino: null }, { ...FILE, ino: null }],
  ];
  for (const [before, after] of bads) {
    const h = setup({ before, h: handle({ stat: after }) });
    await assert.rejects(readConfigFile('c.json'), unreadable());
    assert.equal(h.calls.read, 0, 'чтения не было');
    assert.equal(h.calls.close, 1, 'дескриптор закрыт');
  }
});

test('dev = 0n (настоящий номер тома) при одинаковом известном ino и dev принимается; разный dev при нулевом — нет', async () => {
  const zero = { ...FILE, dev: 0n };
  setup({ before: zero, h: handle({ stat: zero }) });
  assert.deepEqual(await readConfigFile('c.json'), {});
  const h = setup({ before: zero, h: handle({ stat: { ...FILE, dev: 1n } }) });
  await assert.rejects(readConfigFile('c.json'), unreadable());
  assert.deepEqual([h.calls.read, h.calls.close], [0, 1]);
});

test('подмена объекта между lstat и открытием: другой ino или dev (в том числе различимые только в BigInt) — отказ до чтения', async () => {
  const big = 2n ** 63n;
  for (const [before, after] of [[FILE, { ...FILE, ino: 1001n }], [FILE, { ...FILE, dev: 8n }], [{ ...FILE, ino: big }, { ...FILE, ino: big + 1n }], [{ ...FILE, dev: big }, { ...FILE, dev: big + 1n }]]) {
    const h = setup({ before, h: handle({ stat: after }) });
    await assert.rejects(readConfigFile('c.json'), unreadable());
    assert.deepEqual([h.calls.read, h.calls.close], [0, 1]);
  }
  setup({ before: { ...FILE, ino: big + 1n }, h: handle({ stat: { ...FILE, ino: big + 1n } }) });
  assert.deepEqual(await readConfigFile('c.json'), {}, 'одинаковые 64-битные значения принимаются');
});

test('тип проверяется дважды: lstat не обычный файл (каталог, ссылка, устройство) — open не вызывается; fstat открытого объекта не обычный файл — отказ до чтения', async () => {
  const h1 = setup({ before: NOT_FILE });
  await assert.rejects(readConfigFile('c.json'), unreadable());
  assert.deepEqual(state.log.map(([name]) => name), ['lstat'], 'открытие не выполнялось');
  assert.equal(h1.calls.close, 0);
  const h2 = setup({ h: handle({ stat: { ...NOT_FILE, ino: FILE.ino, dev: FILE.dev } }) });
  await assert.rejects(readConfigFile('c.json'), unreadable());
  assert.deepEqual([h2.calls.read, h2.calls.close], [0, 1]);
});

test('размер и содержимое: заявленный размер больше предела — config_too_large до чтения; ложный нулевой размер, но данных больше предела — config_too_large после ограниченного чтения; всегда закрыто', async () => {
  const h1 = setup({ h: handle({ stat: { ...FILE, size: BigInt(LIMIT) + 1n } }) });
  await assert.rejects(readConfigFile('c.json'), unreadable('config_too_large'));
  assert.deepEqual([h1.calls.read, h1.calls.close], [0, 1]);
  const h2 = setup({ h: handle({ stat: { ...FILE, size: 0n }, content: Buffer.alloc(LIMIT * 3, 0x20) }) });
  await assert.rejects(readConfigFile('c.json'), unreadable('config_too_large'));
  assert.equal(h2.calls.close, 1);
  assert.ok(h2.calls.read <= 2, `чтение остановлено у предела: ${h2.calls.read} вызовов`);
  const exact = Buffer.from(`{"a":"${'x'.repeat(LIMIT - 8)}"}`);
  setup({ h: handle({ stat: { ...FILE, size: BigInt(LIMIT) }, content: exact }) });
  assert.equal(((await readConfigFile('c.json')) as { a: string }).a.length, LIMIT - 8);   // `as`: разобранный файл — произвольный JSON, форму `{ a: string }` задаёт содержимое этого теста
});

test('сбои ввода-вывода: ошибка чтения, закрытия и lstat/open — config_unreadable без текста исходной ошибки; дескриптор закрыт и после сбоя чтения', async () => {
  const h1 = setup({ h: handle({ readFails: true }) });
  await assert.rejects(readConfigFile('c.json'), unreadable());
  assert.equal(h1.calls.close, 1);
  setup({ h: handle({ closeFails: true }) });
  await assert.rejects(readConfigFile('c.json'), unreadable());
  state.lstat = async () => { throw new Error('SYNTH-LSTAT'); };
  await assert.rejects(readConfigFile('c.json'), unreadable());
  setup();
  state.open = async () => { throw new Error('SYNTH-OPEN'); };
  await assert.rejects(readConfigFile('c.json'), unreadable());
});

test('путь проверяется до обращения к файловой системе: UNC, префиксы устройств, потоки — lstat не вызывается', async () => {
  setup();
  for (const path of ['\\\\host\\share\\c.json', '//host/share/c.json', '\\\\.\\C:\\c.json', 'CON', 'c.json:stream', '']) await assert.rejects(readConfigFile(path), unreadable());
  assert.deepEqual(state.log, []);
});
