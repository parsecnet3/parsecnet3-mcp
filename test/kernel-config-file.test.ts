// readConfigFile — один дескриптор, обычный локальный файл, предел 1 МиБ (+1 байт при чтении), строгие UTF-8 и JSON, дубли ключей до потери
// (включая эквивалентные escape), устройства/UNC/потоки не принимаются; ошибки без пути и содержимого. Только синтетические файлы во временном каталоге.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import test, { after, before } from 'node:test';
import { LaunchRefusal } from '../src/kernel/errors.ts';
import { readConfigFile } from '../src/kernel/config-file.ts';
import { linkInside, makeTempDir, mkdirInside, removeTempDir, writeInside } from './helpers/temp-tree.ts';

const MARK = 'SYNTH-FILE-MARK-77';
let dir: string;
before(async () => { dir = makeTempDir('pn3-config-file-'); });
after(async () => { removeTempDir(dir); });

const put = async (name: string, content: string | Uint8Array): Promise<string> => writeInside(dir, name, content);
const refuses = (promise: Promise<unknown>, code: string): Promise<void> => assert.rejects(promise, (error) => error instanceof LaunchRefusal && error.code === code && error.flag === 'config' && !JSON.stringify({ ...error, message: error.message }).includes(MARK) && !error.message.includes(dir));

test('корректный файл: корень-объект, вложенные значения, юникод и escape; BOM допускается; обычные дубли разных уровней не конфликтуют', async () => {
  const path = await put('ok.json', JSON.stringify({ a: 1, b: { a: [1, { a: 'x' }] }, 'ключ': 'знач😀', e: '\u2028\n' }));
  assert.deepEqual(await readConfigFile(path), { a: 1, b: { a: [1, { a: 'x' }] }, 'ключ': 'знач😀', e: '\u2028\n' });
  assert.deepEqual(await readConfigFile(await put('bom.json', Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from('{"a":true}')]))), { a: true });
  assert.deepEqual(await readConfigFile(await put('ws.json', ' \t\r\n{ "a" : [ ] , "b" : { } }\n ')), { a: [], b: {} });
  assert.deepEqual(await readConfigFile(await put('num.json', '{"n":[0,-0,1.5,2e3,1E-2,123456789012]}')), { n: [0, -0, 1.5, 2000, 0.01, 123456789012] });
});

test('предел: ровно 1 МиБ принимается; 1 МиБ + 1 и заметно больше — config_too_large (до разбора)', async () => {
  const limit = 1024 * 1024;
  const pad = (size: number): Buffer => Buffer.from(`{"a":"${'x'.repeat(size - 8)}"}`, 'utf8');
  assert.equal(pad(limit).length, limit);
  assert.equal((await readConfigFile(await put('limit.json', pad(limit))) as { readonly a: string }).a.length, limit - 8);
  await refuses(readConfigFile(await put('over.json', pad(limit + 1))), 'config_too_large');
  await refuses(readConfigFile(await put('huge.json', Buffer.alloc(limit * 3, 0x20))), 'config_too_large');
});

test('строгий UTF-8: некорректные последовательности, обрезанный символ, суррогатные кодовые точки, перекодированные NUL — config_invalid_encoding', async () => {
  for (const [name, bytes] of [['bad1', [0x7b, 0x22, 0xc3, 0x28, 0x22, 0x3a, 0x31, 0x7d]], ['bad2', [0x7b, 0xff, 0x7d]], ['cut', [0x7b, 0x22, 0xf0, 0x9f, 0x98]], ['sur', [0x22, 0xed, 0xa0, 0x80, 0x22]], ['overlong', [0x22, 0xc0, 0x80, 0x22]]] satisfies [string, number[]][]) {
    await refuses(readConfigFile(await put(`${name}.json`, Buffer.from(bytes))), 'config_invalid_encoding');
  }
});

test('дубли ключей находятся ДО потери: на любом уровне, в массивах объектов и по эквивалентным escape (\\u0061, \\/ , суррогатные пары)', async () => {
  for (const [name, text] of [['d1', '{"a":1,"a":2}'], ['d2', '{"a":{"b":1,"b":2}}'], ['d3', '{"a":[{"x":1,"x":1}]}'], ['d4', '{"a":1,"\\u0061":2}'], ['d5', '{"\\u0061":1,"a":2}'],
    ['d6', '{"a\\/b":1,"a/b":2}'], ['d7', '{"\\ud83d\\ude00":1,"😀":2}'], ['d8', '{"A":1,"\\u0041":2}'], ['d9', '{"a":1,"b":2,"a":3}'], ['d10', '{"__proto__":1,"__proto__":2}']] satisfies [string, string][]) {
    await refuses(readConfigFile(await put(`${name}.json`, text)), 'config_duplicate_key');
  }
  assert.deepEqual(await readConfigFile(await put('case.json', '{"a":1,"A":2,"a ":3}')), { a: 1, A: 2, 'a ': 3 }, 'регистр и пробел — разные ключи');
});

test('ключ __proto__ — обычное собственное свойство: прототип не загрязняется', async () => {
  const parsed = await readConfigFile(await put('proto.json', '{"__proto__":{"polluted":true},"constructor":1}'));
  assert.deepEqual(Object.keys(parsed), ['__proto__', 'constructor']);
  assert.equal(Object.getPrototypeOf(parsed), Object.prototype);
  assert.equal(({} as { polluted?: unknown }).polluted, undefined);
  assert.equal(parsed.polluted, undefined);
});

test('строгий JSON: комментарии, хвостовая запятая, одинарные кавычки, NaN, ведущие нули, управляющие символы, одиночные суррогаты, мусор после значения, глубина — config_invalid_json', async () => {
  const cases = ['', ' ', '{', '{"a":1,}', '{,}', '{"a" 1}', '{a:1}', "{'a':1}", '{"a":1}//c', '/*c*/{"a":1}', '{"a":NaN}', '{"a":Infinity}', '{"a":01}', '{"a":+1}', '{"a":.5}', '{"a":1.}', '{"a":1e}',
    '{"a":"\t"}', '{"a":"\n"}', '{"a":"\\x"}', '{"a":"\\u00zz"}', '{"a":"\\ud800"}', '{"a":"\\udc00x"}', '{"a":1}{"b":2}', '{"a":1} x', '{"a":tru}', '{"a":nul}', '{"a":1e999}', '["x"]', '1', '"s"', 'null', 'true',
    `{"a":${'['.repeat(70)}${']'.repeat(70)}}`, '{"a":[1,]}', '{"a":"unterminated}', '\u0000{}'];
  for (const [index, text] of cases.entries()) await refuses(readConfigFile(await put(`j${index}.json`, text)), 'config_invalid_json');
  assert.deepEqual(await readConfigFile(await put('deep.json', `{"a":${'['.repeat(60)}${']'.repeat(60)}}`)), { a: JSON.parse(`${'['.repeat(60)}${']'.repeat(60)}`) });
});

test('не обычный локальный файл: каталог, отсутствующий, пустой путь, NUL, UNC, префиксы устройств, имена устройств Windows, потоки NTFS — config_unreadable без пути в ошибке', async () => {
  mkdirInside(dir, 'sub');
  const bad = [join(dir, 'sub'), join(dir, 'missing.json'), '', `${dir}\0x`, '\\\\host\\share\\c.json', '//host/share/c.json', '\\\\.\\C:\\c.json', '\\\\?\\C:\\c.json', 'CON', 'con.json', 'NUL', 'nul.txt', 'C:\\temp\\aux.json',
    'COM1', 'lpt1.cfg', 'COM\u00b9', join(dir, 'ok.json:stream'), `${dir}\\x.json::$DATA`, 'x'.repeat(5000), 5, undefined, null, {}];
  for (const path of bad) await refuses(readConfigFile(path as string), 'config_unreadable');   // `as`: тест нарочно подаёт не-строки (число, undefined, null, объект)
  assert.deepEqual(await readConfigFile(join(dir, '.', 'ok.json')), JSON.parse(await (await import('node:fs/promises')).readFile(join(dir, 'ok.json'), 'utf8')));
});

test('ссылка на файл не принимается (обычный файл, а не символическая ссылка); если платформа не даёт создать ссылку — тест ЯВНО пропускается с причиной, а при REQUIRE_LOOPBACK_TLS=1 падает', async (t) => {
  const target = await put('link-target.json', '{"a":1}');
  const link = join(dir, 'link.json');
  if (!linkInside(dir, 'link.json', target, 'file', t)) {   // причину отказа помощник пишет в диагностику теста
    const reason = 'нельзя создать символическую ссылку';
    if (process.env.REQUIRE_LOOPBACK_TLS === '1') assert.fail(`обязательная проверка ссылки: ${reason}`);
    t.skip(reason);
    return;
  }
  await refuses(readConfigFile(link), 'config_unreadable');
  assert.deepEqual(await readConfigFile(target), { a: 1 });
});
test('ошибки не содержат путь и содержимое файла; повторное чтение независимо (нет общего состояния)', async () => {
  const path = await put('mark.json', `{"${MARK}":1,"${MARK}":2}`);
  await refuses(readConfigFile(path), 'config_duplicate_key');
  await refuses(readConfigFile(await put('mark2.json', `{"k":"${MARK}`)), 'config_invalid_json');
  await refuses(readConfigFile(path), 'config_duplicate_key');
  assert.deepEqual(await readConfigFile(await put('after.json', '{"z":0}')), { z: 0 });
});
