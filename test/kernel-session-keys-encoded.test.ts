// Сеансы редактирования: текстовые кодировки служебного ключа в накапливаемом индексе (createKeyIndex) и проверке отражения (createKeyReflection) — base64 в трёх выравниваниях
// (стандартный и urlsafe вид), hex в нижнем и верхнем регистре, процентное кодирование и JSON-экранирование — распознаются ДО выдачи. Безобидные длинные строки, похожие на base64/hex, не отвергаются
// (ложных отказов нет). Стоимость проверки текста не зависит от числа ключей (отношение времён, не миллисекунды). Ключи — синтетические GUID с буквами a–f.
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import test from 'node:test';
import type { LexicalEntry, LexicalView } from '../contracts/kernel.d.mts';
import { createKeyIndex, createKeyReflection } from '../src/kernel/session-keys.ts';
import { createKeyProof } from '../src/kernel/shared.ts';
import { keyForms } from './helpers/leak-detect.ts';
import { BINARY_GUID, FOREIGN_BINARY_GUID, completeForms, guidByteOrders, spaceEncodedKey, truncatedCores } from './helpers/key-forms.ts';

const KEYS: readonly [string, string, string] = Object.freeze(['a3b4c5d6-e7f8-4a9b-8c0d-1e2f3a4b5c6d', 'B4C5D6E7-F8A9-4B0C-9D1E-2F3A4B5C6D7E', '81818181-8181-4181-8181-818181818181']);
const forms = KEYS.flatMap((key) => completeForms(key));
const lexicalOf = (text: string): readonly [LexicalEntry] => [{ path: ['ErrorMessage'], source: 'text', lexical: text }];

for (const encoding of ['base64', 'hex']) {
  test(`GUID 16 байт: ${encoding}, RFC 4122 и .NET, только полное совпадение`, () => {
    const index = createKeyIndex();
    index.add([BINARY_GUID]);
    const texts = (bytes: Buffer) => {
      if (encoding === 'hex') {
        const hex = bytes.toString('hex');
        return [hex, hex.toUpperCase(), `f${hex}e`];
      }
      const standard = bytes.toString('base64');
      const url = standard.replaceAll('+', '-').replaceAll('/', '_');
      return [standard, url, standard.replace(/=+$/, ''), url.replace(/=+$/, '')];
    };
    const expect = (bytes: Buffer, result: boolean) => {
      for (const text of texts(bytes)) {
        assert.equal(index.hits(text), result, 'непрерывная серия');
        assert.equal(index.hits(`поле: ${spaceEncodedKey(text)}; конец`), result, 'разделённая серия в тексте');
      }
    };
    for (const bytes of guidByteOrders(BINARY_GUID)) {
      for (let offset = 0; offset < 3; offset += 1) expect(Buffer.concat([Buffer.alloc(offset, 0x7f), bytes]), true);
      expect(bytes.subarray(0, 15), false);
      expect(bytes.subarray(1), false);
      const foreign = Buffer.from(bytes) as Buffer & { 15: number };   // `as`: в буфере 16 байт (GUID), индекс 15 существует
      foreign[15] ^= 1;
      expect(foreign, false);
    }
    for (const bytes of guidByteOrders(FOREIGN_BINARY_GUID)) expect(bytes, false);
    expect(randomBytes(16), false);
  });
}

test('GUID 16 байт: повторная проверка учитывает замену и очистку набора ключей', () => {
  const keys = [BINARY_GUID];
  const reflect = createKeyReflection(() => keys);
  const lexical = (key: string) => lexicalOf((guidByteOrders(key) as [Buffer, Buffer, ...Buffer[]])[1].toString('base64url'));   // `as`: порядков байт GUID не меньше двух
  for (let call = 0; call < 2; call += 1) assert.throws(() => reflect(lexical(BINARY_GUID), null), { code: 'unsafe_output' });
  keys[0] = FOREIGN_BINARY_GUID;
  assert.doesNotThrow(() => reflect(lexical(BINARY_GUID), null));
  assert.throws(() => reflect(lexical(FOREIGN_BINARY_GUID), null), { code: 'unsafe_output' });
  keys.length = 0;
  assert.doesNotThrow(() => reflect(lexical(FOREIGN_BINARY_GUID), null));

  const index = createKeyIndex();
  index.add([BINARY_GUID]);
  // Разные префиксы заполняют большой индекс несколькими пакетами.
  index.add(Array.from({ length: 1024 }, (_, n) => `${n.toString(16).padStart(8, '0')}-a9cd-4abc-8def-abcdfefafbff`));
  index.add([FOREIGN_BINARY_GUID]);
  for (const key of [BINARY_GUID, FOREIGN_BINARY_GUID]) assert.equal(index.hits(lexical(key)[0].lexical), true);
});

test('каждая текстовая форма ключа (сырая, регистр, без дефисов, скобки, urn:uuid, base64 в трёх выравниваниях, hex, JSON-экранирование) — и отдельно, и среди текста — находится индексом и проверкой отражения', () => {
  assert.ok(new Set(forms).size > 200, `форм: ${new Set(forms).size}`);
  const index = createKeyIndex();
  index.add(KEYS);
  const reflect = createKeyReflection(KEYS);
  for (const form of new Set(forms)) {
    for (const text of [form, `начало ${form} конец`, `x${form}y`]) {
      assert.equal(index.hits(text), true, `индекс: ${text.slice(0, 50)}`);
      assert.throws(() => reflect(lexicalOf(text), { ErrorMessage: text }), { code: 'unsafe_output' }, `проверка отражения: ${text.slice(0, 50)}`);
    }
  }
});

test('urlsafe-base64, процентное кодирование (urn:uuid и скобки), JSON-экранирование и смешанный регистр — распознаются; hex верхнего регистра — тоже', () => {
  const index = createKeyIndex();
  index.add([KEYS[0]]);
  const text = `urn:uuid:${KEYS[0]}`;
  for (const [label, value] of [['base64url', Buffer.from(KEYS[0]).toString('base64url')], ['base64url urn', Buffer.from(text).toString('base64url')], ['base64 без padding', Buffer.from(`{${KEYS[0]}}`).toString('base64').replace(/=+$/, '')],
    ['процентное', encodeURIComponent(text)], ['процентное в скобках', encodeURIComponent(`{${KEYS[0]}}`)], ['JSON', JSON.stringify(`{${KEYS[0]}}\n`).slice(1, -1)], ['hex верх', Buffer.from(KEYS[0]).toString('hex').toUpperCase()],
    ['hex низ', Buffer.from(text).toString('hex')]]) assert.equal(index.hits(`сообщение: ${value}.`), true, label);
});

test('без ложных отказов — длинные безобидные строки, похожие на base64 и hex (повторы, фразы, случайные байты, GUID с чужими цифрами), не отвергаются; короткий не-GUID ключ в декодированном тексте не ищется', () => {
  const index = createKeyIndex();
  index.add(KEYS);
  const benign = ['A'.repeat(300), 'QUJD'.repeat(80), 'abcdef0123456789'.repeat(30), '0123456789abcdef'.repeat(8),
    Buffer.from('обычная безобидная строка без каких-либо ключей, достаточно длинная, чтобы образовать серию base64'.repeat(3)).toString('base64'),
    Buffer.from('просто длинная фраза без ключей'.repeat(6)).toString('hex'), Buffer.from('просто длинная фраза без ключей'.repeat(6)).toString('base64url'),
    randomUUID(), `{${randomUUID()}}`, randomUUID().replaceAll('-', '') + randomUUID().replaceAll('-', ''), `${randomUUID()} ${randomUUID()}`, 'Описание графика рабочего времени: '.repeat(30)];
  for (const text of benign) assert.equal(index.hits(text), false, text.slice(0, 40));
  for (let index_ = 0; index_ < 400; index_ += 1) { const bytes = randomBytes(96); for (const text of [bytes.toString('base64'), bytes.toString('hex'), bytes.toString('base64url')]) assert.equal(index.hits(text), false, 'случайные байты'); }
  const short = createKeyIndex();
  short.add(['abc', 'ключ']);
  assert.equal(short.hits(Buffer.from('xxabcxx'.repeat(10)).toString('base64')), false, 'короткий не-GUID ключ в декодированном тексте не ищется');
  assert.equal(short.hits('xx abc xx'), true, 'прямое совпадение короткого ключа прежнее');
  const long = createKeyIndex();
  long.add(['СЕКРЕТНЫЙ-КЛЮЧ-СЕАНСА-1']);
  assert.equal(long.hits(Buffer.from('до СЕКРЕТНЫЙ-КЛЮЧ-СЕАНСА-1 после').toString('base64')), true, 'длинный не-GUID ключ в base64 находится');
  assert.equal(long.hits(Buffer.from('до СЕКРЕТНЫЙ-КЛЮЧ-СЕАНСА-1 после').toString('hex')), true, 'и в hex');
});

test('двоичные поля (бинарный вид лексики) — base64 и hex текст ключа внутри байтов тоже распознаются проверкой отражения', () => {
  const reflect = createKeyReflection([KEYS[0]]);
  const entry = (text: string): LexicalView => [{ path: ['Value'], source: 'text', lexical: 'x', binary: new Uint8Array(Buffer.from(text)) }];
  for (const text of [Buffer.from(KEYS[0]).toString('base64'), Buffer.from(KEYS[0]).toString('hex'), KEYS[0]]) assert.throws(() => reflect(entry(`данные ${text} данные`), null), { code: 'unsafe_output' });
  assert.doesNotThrow(() => reflect(entry('безобидные двоичные данные'.repeat(8)), null));
});

test('производительность — проверка текста не зависит от числа ключей (65 536 против 1 024) и от длины серий: 192 проверки полей, в том числе с длинными base64/hex-подобными полями стоят порядка одной постройки индекса (отношение времён)', () => {
  const build = (count: number) => {
    const keys = Array.from({ length: count }, () => randomUUID());
    const started = performance.now();
    const index = createKeyIndex();
    index.add(keys);
    index.hits('первый текст');
    return { keys, factory: () => index.hits, first: performance.now() - started };
  };
  type Built = ReturnType<typeof build>;
  const fields = (n: number) => [`Праздник ${n}`, `Описание ${n} без ключей`, 'x'.repeat(40), Buffer.from(randomBytes(1500)).toString('base64'), Buffer.from(randomBytes(1500)).toString('hex'), `ИМЯ-${n}`];
  // поля (в том числе случайные base64/hex) готовятся ДО замера: измеряется только проверка
  const batches = Array.from({ length: 32 }, (_, n) => fields(n));
  const run = ({ factory }: Built) => { const started = performance.now(); for (const batch of batches) { const check = factory(); for (const field of batch) assert.equal(check(field), false); } return performance.now() - started; };
  const small = build(1024), big = build(65_536);
  // минимум из нескольких прогонов: один выброс (сборка мусора, пауза планировщика) не считается ростом стоимости проверки
  const fastest = (built: Built) => Math.min(...Array.from({ length: 5 }, () => run(built)));
  const smallTime = fastest(small), bigTime = fastest(big);
  assert.ok(bigTime < big.first * 8 + 20, `проверки растут вместе с индексом: ${bigTime.toFixed(1)} мс против постройки ${big.first.toFixed(1)} мс`);
  assert.ok(bigTime < smallTime * 6 + 15, `стоимость проверки зависит от числа ключей: 65536 — ${bigTime.toFixed(1)} мс, 1024 — ${smallTime.toFixed(1)} мс`);
  const probe = big.keys[40_000] as string;   // `as`: ключей 65 536
  for (const form of [Buffer.from(probe).toString('base64'), Buffer.from(probe).toString('hex'), probe.toUpperCase()]) assert.equal(big.factory()(`поле ${form}`), true, form.slice(0, 12));
});

test('серии base64 и hex, разорванные переносами строк (по 64/76 знаков, LF и CRLF), собираются и распознаются; безобидные многострочные тексты не отвергаются', () => {
  const index = createKeyIndex();
  index.add(KEYS);
  const wrapAt = (text: string, width: number, eol: string) => text.replace(new RegExp(`(.{${width}})`, 'g'), `$1${eol}`);
  for (const key of KEYS) for (const form of keyForms(key)) for (const encoded of [Buffer.from(`док ${form} док`).toString('base64'), Buffer.from(`док ${form} док`).toString('hex')]) {
    for (const [width, eol] of [[16, '\n'], [32, '\r\n'], [64, '\n'], [76, '\r\n']] as [number, string][]) {
      assert.equal(index.hits(wrapAt(encoded, width, eol)), true, `${width}/${JSON.stringify(eol)}: ${form.slice(0, 12)}`);
      assert.equal(index.hits(`письмо:\n${wrapAt(encoded, width, eol)}\nконец`), true, 'в окружении текста');
    }
  }
  const prose = 'Служба сообщила, что обработка запроса завершена без ошибок.\nПодробности: см. журнал администратора ParsecNET.\n'.repeat(20);
  const benignBytes = randomBytes(300);
  for (const text of [prose, wrapAt(benignBytes.toString('base64'), 64, '\n'), wrapAt(benignBytes.toString('hex'), 64, '\r\n'), wrapAt('A'.repeat(500), 76, '\n')]) assert.equal(index.hits(text), false, text.slice(0, 30));
});

test('корректный JSON-документ в тексте разворачивается — ключ в строковом значении, в имени свойства, во вложенном массиве, в base64 внутри значения находится; безобидный JSON и повреждённый JSON не отвергаются и не бросают исключений', () => {
  const index = createKeyIndex();
  index.add(KEYS);
  const key = KEYS[0];
  for (const doc of [{ detail: key }, { [key]: 'x' }, { a: { b: [1, 'нет', { c: `сеанс ${key.toUpperCase()}` }] } }, [key], { v: Buffer.from(`{${key}}`).toString('base64') }, { v: Buffer.from(key).toString('hex') }, { v: encodeURIComponent(`urn:uuid:${key}`) }]) {
    assert.equal(index.hits(JSON.stringify(doc)), true, JSON.stringify(doc).slice(0, 50));
    assert.equal(index.hits(`  ${JSON.stringify(doc, null, 2)}`), true, 'с отступами');
  }
  for (const doc of [{ detail: 'всё хорошо', n: 5, ok: true }, { id: randomUUID(), tags: ['a', 'b'] }, []]) assert.equal(index.hits(JSON.stringify(doc)), false, JSON.stringify(doc));
  for (const broken of ['{"a":', '[1,2', '{ не json }', '{"a":"\\u12"}']) assert.doesNotThrow(() => index.hits(broken), broken);
});

test('стоимость проверки больших текстов линейна — PNG-подобные base64 (16 КиБ) и hex (25 КиБ) строки, в том числе с переносами и при 65 536 ключах, проверяются за миллисекунды, а не секунды (защита от квадратичного поиска серий)', () => {
  const keys = Array.from({ length: 65_536 }, () => randomUUID());
  const index = createKeyIndex();
  index.add(keys);
  const bytes = randomBytes(12_480);
  const texts = [bytes.toString('base64'), bytes.toString('hex'), bytes.toString('base64').replace(/(.{76})/g, '$1\n'), bytes.toString('hex').replace(/(.{64})/g, '$1\r\n'), bytes.toString('base64url')];
  const started = performance.now();
  for (let round = 0; round < 8; round += 1) for (const text of texts) assert.equal(index.hits(text), false);
  const elapsed = performance.now() - started;
  assert.ok(elapsed < 8000, `40 проверок больших текстов заняли ${elapsed.toFixed(0)} мс (квадратичный поиск дал бы десятки секунд)`);
});

test('принятый остаток риска — УСЕЧЁННЫЕ ядра кодировок (фрагмент ключа без последних знаков, 24…31 цифр) и сам фрагмент ключа отражением НЕ считаются; полный ключ рядом с фрагментом — считается', () => {
  const index = createKeyIndex();
  index.add(KEYS);
  const cores = KEYS.flatMap((key) => truncatedCores(key));
  assert.ok(cores.length > 20, `ядер: ${cores.length}`);
  for (const core of cores) for (const text of [core, `фраза ${core} конец`, `x${core}y`]) assert.equal(index.hits(text), false, `усечённое ядро не отражение: ${text.slice(0, 40)}`);
  for (const key of KEYS) {
    const digits = key.replaceAll('-', '').toLowerCase();
    for (let length = 24; length <= 31; length += 1) {
      for (const piece of [digits.slice(0, length), digits.slice(32 - length), digits.slice(2, 2 + Math.min(length, 30))]) {
        assert.equal(index.hits(piece), false, `фрагмент из ${piece.length} цифр`);
        assert.equal(index.hits(Buffer.from(`начало: ${piece}: конец записи, достаточно длинный текст`).toString('base64')), false, `фрагмент из ${piece.length} цифр в base64`);
        assert.equal(index.hits(Buffer.from(piece).toString('base64')), false, `фрагмент из ${piece.length} цифр: вся серия — фрагмент`);
      }
    }
    assert.equal(index.hits(Buffer.from(`фрагмент ${digits.slice(0, 27)} и ключ ${key}`).toString('base64')), true, 'полный ключ рядом с фрагментом');
  }
});
