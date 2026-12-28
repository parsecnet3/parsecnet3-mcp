// Склейка и хвост: (склейка) чужой GUID в многострочном base64/hex (переносы LF/CRLF после 16/32/64/76 знаков) оценивается на ДЕКОДИРОВАННОЙ СКЛЕЕННОЙ серии, а не по отдельным строкам: GUID, разорванный
// переносом, не становится «усечённым краем» ключа; (хвост) последние 2–3 знака base64 (неполная группа, с padding и без) декодируются ДО сравнения: различающаяся последняя цифра не теряется.
// Контроли: СОБСТВЕННЫЙ ключ во всех прежних формах (valueNeedles), в тех же переносах и в хвосте без padding по-прежнему не выдаётся; чужой GUID с общим суффиксом в PNG (одна строка, переносы,
// хвост с padding, hex) возвращается побайтно — GetAllBioIdentifiers.BIO_DESCRIPTOR. Данные синтетические.
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import test from 'node:test';
import type { Failure, Present, ToolResult, Warning } from '../contracts/kernel.d.mts';
import { createKeyIndex } from '../src/kernel/session-keys.ts';
import { bioArray, bioFields } from './helpers/bio-kit.ts';
import { assertKeyAbsent, keyForms, valueNeedles } from './helpers/leak-detect.ts';
import { completeForms, guidByteOrders } from './helpers/key-forms.ts';
import { CREDENTIALS, CATALOG_FLAG, withServer } from './helpers/op-kit.ts';
import { registryAfterSubscriptions } from './helpers/selection-after-subscriptions.ts';
import { SKEYS, closeReply, openReply, opOf, sessionRig } from './helpers/session-kit.ts';
import { xmlReply } from './helpers/integ-samples.ts';
import { EDIT_KEYS, KINDS, openEditReply, world } from './helpers/editing-sessions-kit.ts';

const K = EDIT_KEYS.first;                                       // a3b4c5d6-e7f8-4a9b-8c0d-1e2f3a4b5c6d
const F = `12345678${K.slice(8)}`;                               // чужой GUID: те же 24 цифры суффикса, первые 8 иные
const FOREIGN_LAST = `${K.slice(0, -1)}0`;                       // чужой GUID: отличается ТОЛЬКО последней цифрой
assert.notEqual(F, K);
assert.notEqual(FOREIGN_LAST, K);
const WIDTHS = [16, 32, 64, 76];
const EOLS = ['\n', '\r\n'];

type OkFrame<Content extends object> = Omit<Extract<ToolResult, { readonly isError?: never }>, 'structuredContent'> & { readonly structuredContent: Omit<Present, 'data' | 'mcp'> & Content };
type FailFrame = Extract<ToolResult, { readonly structuredContent: Failure }> & { readonly structuredContent: { readonly data?: never } };
type BioRow = { readonly BIO_DESCRIPTOR: string };
type BioFrame = OkFrame<{ readonly data: readonly [BioRow, ...BioRow[]]; readonly mcp: Present['mcp'] & { readonly outcome?: never }; readonly error?: never }> | FailFrame;
type OpenedFrame = OkFrame<{ readonly data: { readonly ErrorMessage?: string }; readonly mcp: Present['mcp'] & { readonly outcome?: never } }>;
type OpenedWarnedFrame = OkFrame<{ readonly data: { readonly ErrorMessage?: string }; readonly mcp: Present['mcp'] & { readonly outcome?: never; readonly warnings: readonly Warning[] } }>;
const wrapAt = (text: string, width: number, eol: string) => text.replace(new RegExp(`(.{${width}})`, 'g'), `$1${eol}`);
const variantsOf = (bytes: Uint8Array) => {
  const base64 = Buffer.from(bytes).toString('base64'), hex = Buffer.from(bytes).toString('hex');
  const out: [string, string][] = [['base64 в одну строку', base64], ['base64 без padding', base64.replace(/=+$/, '')], ['base64url', Buffer.from(bytes).toString('base64url')], ['hex в одну строку', hex]];
  for (const width of WIDTHS) for (const eol of EOLS) out.push([`base64 по ${width}, ${JSON.stringify(eol)}`, wrapAt(base64, width, eol)], [`base64 по ${width} без padding, ${JSON.stringify(eol)}`, wrapAt(base64.replace(/=+$/, ''), width, eol)], [`hex по ${width * 2}, ${JSON.stringify(eol)}`, wrapAt(hex, width * 2, eol)]);
  return out;
};
const index = (...keys: string[]) => { const value = createKeyIndex(); value.add(keys); return value; };

for (const encoding of ['base64', 'hex'] as const) {
  test(`XML-пробелы: ${encoding} распознаёт полный ключ и сохраняет границы серии`, () => {
    const plain = 'fixture-marker';
    const guard = index(K, plain);
    const encode = (value: string) => Buffer.from(value).toString(encoding);
    const breaks = [' ', '\t', '\r', '\n', ' \t\r\n '];
    for (const gap of breaks) {
      for (const value of [K, plain]) {
        const encoded = encode(value);
        assert.equal(guard.hits([...encoded].join(gap)), true, `${value === K ? 'GUID' : 'не-GUID'}: ${JSON.stringify(gap)}`);
        assert.equal(guard.hits((encoded.match(/.{1,7}/g) as RegExpMatchArray).join(gap)), true, `группы до 7: ${JSON.stringify(gap)}`);
      }
      assert.equal(guard.hits([...encode(F)].join(gap)), false, 'чужой GUID с общим суффиксом');
      assert.equal(guard.hits([...encode(FOREIGN_LAST)].join(gap)), false, 'чужой GUID с иной последней цифрой');
    }
    for (const boundary of [':', '\u00a0', '=']) {
      const encoded = encode(K);
      const split = Math.floor(encoded.length / 2);
      assert.equal(guard.hits(`${encoded.slice(0, split)} ${boundary} ${encoded.slice(split)}`), false, 'серия не проходит через разделитель');
    }
    if (encoding === 'base64') {
      const padded = encode('xx');
      assert.equal(guard.hits(`${padded} ${[...encode(K)].join(' ')}`), true, 'после padding начинается новая серия');
    }
  });
}

test('склейка: контрпример — base64 от «39×x + чужой GUID + текст» с переносом после 16/32/64/76-го знака (LF и CRLF), hex и без padding НЕ отражение ключа; тот же текст со СВОИМ ключом — отражение во всех вариантах', () => {
  const guard = index(K);
  const message = (guid: string) => `${'x'.repeat(39)}${guid} Image metadata bytes end.`;
  for (const [label, text] of variantsOf(Buffer.from(message(F)))) assert.equal(guard.hits(text), false, `чужой: ${label}`);
  for (const [label, text] of variantsOf(Buffer.from(message(K)))) assert.equal(guard.hits(text), true, `свой: ${label}`);
  for (const [label, text] of variantsOf(Buffer.from(message(F)))) assert.equal(guard.hits(`подробности:\n${text}\nконец`), false, `чужой в окружении текста: ${label}`);
  for (const [label, text] of variantsOf(Buffer.from(message(K)))) assert.equal(guard.hits(`подробности:\n${text}\nконец`), true, `свой в окружении текста: ${label}`);
});

test('склейка: смещения — чужой GUID на любом из трёх выравниваний base64 и на любой границе строки не становится усечённым краем; свой ключ находится на каждом смещении', () => {
  const guard = index(K);
  for (let offset = 0; offset < 80; offset += 1) {
    const foreign = Buffer.from(`${'y'.repeat(offset)}${F} хвост`), own = Buffer.from(`${'y'.repeat(offset)}${K} хвост`);
    for (const width of [16, 64, 76]) {
      assert.equal(guard.hits(wrapAt(foreign.toString('base64'), width, '\n')), false, `чужой, смещение ${offset}, строка ${width}`);
      assert.equal(guard.hits(wrapAt(own.toString('base64'), width, '\r\n')), true, `свой, смещение ${offset}, строка ${width}`);
    }
  }
});

test('хвост: контрпример — base64(«id: » + GUID, отличающийся только последней цифрой) НЕ отражение (последняя группа декодируется целиком), как и «id:», «id:  »; со СВОИМ ключом и с хвостом без padding — отражение', () => {
  const guard = index(K);
  for (const prefix of ['id: ', 'id:', 'id:  ', 'идентификатор документа ']) {
    for (const [label, text] of variantsOf(Buffer.from(`${prefix}${FOREIGN_LAST}`))) assert.equal(guard.hits(text), false, `чужой (последняя цифра иная): «${prefix}» ${label}`);
    for (const [label, text] of variantsOf(Buffer.from(`${prefix}${K}`))) assert.equal(guard.hits(text), true, `свой: «${prefix}» ${label}`);
  }
  for (const form of keyForms(K)) for (const prefix of ['', 'i', 'id', 'id:']) for (const padded of [true, false]) {
    const text = Buffer.from(`${prefix}${form}`).toString('base64');
    assert.equal(guard.hits(padded ? text : text.replace(/=+$/, '')), true, `свой, форма ${form.slice(0, 14)}, префикс «${prefix}», ${padded ? 'с padding' : 'без padding'}`);
  }
});

test('склейка и хвост, контроль: все прежние формы СОБСТВЕННОГО ключа (valueNeedles) — как есть, в переносах 16/32/64/76 (LF, CRLF), с хвостом без padding — по-прежнему отражение; те же формы ЧУЖОГО GUID — нет', () => {
  const guard = index(K, SKEYS.session);
  const own = [...new Set([K, SKEYS.session].flatMap((key) => completeForms(key)))];
  const foreign = [...new Set([F].flatMap((key) => keyForms(key).flatMap((form) => valueNeedles(form))))];
  assert.ok(own.length > 60 && foreign.length > 35, `форм: свои ${own.length}, чужие ${foreign.length}`);
  for (const needle of own) {
    assert.equal(guard.hits(needle), true, `свой: ${needle.slice(0, 30)}`);
    assert.equal(guard.hits(`фраза ${needle} конец`), true, `свой в фразе: ${needle.slice(0, 30)}`);
    assert.equal(guard.hits(needle.replace(/=+$/, '')), true, 'свой без padding');
  }
  for (const needle of foreign) assert.equal(guard.hits(needle), false, `чужой: ${needle.slice(0, 30)}`);
  const rawForms = new Set([K, SKEYS.session].flatMap((key) => keyForms(key)));       // сырые записи ключа переносом не разрываются: переносами разрываются только КОДИРОВКИ (base64, hex)
  for (const needle of own.filter((item) => !rawForms.has(item) && item.length >= 40)) for (const width of WIDTHS) for (const eol of EOLS) assert.equal(guard.hits(wrapAt(needle, width, eol)), true, `свой в переносах ${width}: ${needle.slice(0, 20)}`);
});

// ───────────── PNG на настоящих путях: BIO_DESCRIPTOR, ErrorMessage открывателя сеанса редактирования ─────────────

/** Синтетический PNG заданного размера: подпись, детерминированный наполнитель, `text` по смещению `offset` (отрицательное — от конца). */
function png(text: string | Buffer, offset: number, size: number): Buffer {
  const out = Buffer.alloc(size);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(out);
  for (let at = 8, counter = 0; at < size; counter += 1, at += 32) createHash('sha256').update(`png-filler-${counter}`).digest().copy(out, at, 0, Math.min(32, size - at));
  Buffer.from(text as string, 'utf8').copy(out, offset < 0 ? size + offset : offset);   // `as`: `text` бывает и Buffer (тогда кодировка игнорируется); перегрузка с кодировкой типизирована под строку
  return out;
}
const SIZES: [number, number, number] = [12_480, 12_481, 12_482];            // кратно трём; хвост «=»; хвост «==»

test('склейка и хвост: GetAllBioIdentifiers.BIO_DESCRIPTOR — PNG с чужим GUID (общий суффикс с ключом сеанса) возвращается байт в байт при любых размерах (хвост padding), в конце файла и в середине, в одну строку и с переносами 16/32/64/76 (LF, CRLF); со СВОИМ ключом сеанса — unsafe_output', async () => {
  const KEY = SKEYS.alpha;
  const foreign = `12345678${KEY.slice(8)}`;
  const run = async (file: Buffer, wire: string) => {
    const kit = sessionRig({ replies: [openReply({ key: KEY }), xmlReply('GetAllBioIdentifiers', bioArray('GetAllBioIdentifiers', [bioFields({ BIO_DESCRIPTOR: wire })]))] });
    const sessionRef = ((await kit.run(opOf('OpenSession'), {})).structuredContent as { data: { Value: { sessionRef: string } } }).data.Value.sessionRef;   // `as`: открытие сеанса успешно — ссылка в `Value.sessionRef`
    return kit.run(opOf('GetAllBioIdentifiers'), { sessionRef }) as Promise<BioFrame>;   // `as`: читается либо `data[0].BIO_DESCRIPTOR` (успех), либо `error` (отказ)
  };
  for (const bytes of guidByteOrders(foreign)) {
    const file = png(bytes, 431, SIZES[1]);
    const frame = await run(file, wrapAt(file.toString('base64'), 76, '\r\n'));
    assert.equal(frame.isError, undefined, 'бинарный чужой GUID внутри шаблона');
    assert.deepEqual(Buffer.from(frame.structuredContent.data[0].BIO_DESCRIPTOR, 'base64'), file);
  }
  for (const size of SIZES) for (const place of [-`xmp.did:${foreign}`.length, 5001]) {
    const file = png(`xmp.did:${foreign}`, place, size);
    const base64 = file.toString('base64');
    for (const wire of [base64, ...WIDTHS.flatMap((width) => EOLS.map((eol) => wrapAt(base64, width, eol)))]) {
      const frame = await run(file, wire);
      assert.equal(frame.isError, undefined, `чужой GUID не отвергается: размер ${size}, место ${place}, ${JSON.stringify(wire.slice(60, 80))} → ${JSON.stringify(frame.structuredContent?.error ?? null)}`);
      assert.equal(Buffer.compare(Buffer.from(frame.structuredContent.data[0].BIO_DESCRIPTOR, 'base64'), file), 0, 'байты без изменений');
    }
    const ownFile = png(`xmp.did:${KEY}`, place, size);
    for (const wire of [ownFile.toString('base64'), wrapAt(ownFile.toString('base64'), 64, '\r\n'), wrapAt(ownFile.toString('base64'), 16, '\n')]) {
      const own = await run(ownFile, wire);
      assert.deepEqual([own.isError, own.structuredContent.error?.code], [true, 'unsafe_output'], `свой ключ в шаблоне: размер ${size}, место ${place}`);
      assertKeyAbsent(JSON.stringify(own), 'выдача', KEY);
    }
  }
});

test('склейка и хвост, ErrorMessage открывателей сеансов редактирования: сообщение с base64/hex (одна строка, переносы, без padding) от «39×x + чужой GUID» и от «id: » + GUID с иной последней цифрой выдаётся целиком; со СВОИМ ключом (редактирования или сеанса) — опускается, ссылка не теряется', async () => {
  for (const def of Object.values(KINDS)) {
    const open = async (message: string) => (await world({ replies: [openEditReply(def.open, { message })] })).open(def) as Promise<OpenedFrame>;   // `as`: успешное открытие — `data.ErrorMessage` и `mcp.warnings` читаются как есть
    const texts = (guid: string) => [...variantsOf(Buffer.from(`${'x'.repeat(39)}${guid} Image metadata bytes end.`)), ...variantsOf(Buffer.from(`id: ${guid}`)), ...variantsOf(Buffer.from(`id:${guid}`))];
    for (const guid of [F, FOREIGN_LAST, `12345678${SKEYS.session.slice(8)}`]) for (const [label, message] of texts(guid)) {
      if (Buffer.byteLength(message) > 4000) continue;
      const frame = await open(message);
      assert.deepEqual([frame.isError, frame.structuredContent.data.ErrorMessage, frame.structuredContent.mcp.warnings], [undefined, message.replace(/\r\n?/g, '\n'), undefined], `чужой выдан целиком (CRLF в XML читается как LF): ${label}`);
    }
    for (const guid of [EDIT_KEYS.first, SKEYS.session]) for (const [label, message] of texts(guid)) {
      if (Buffer.byteLength(message) > 4000) continue;
      const frame = await (await world({ replies: [openEditReply(def.open, { message, value: EDIT_KEYS.first })] })).open(def) as OpenedWarnedFrame;   // `as`: ключ опущен — предупреждения есть
      assert.equal(frame.isError, undefined, `свой: ссылка не теряется: ${label}`);
      assert.ok(frame.structuredContent.mcp.warnings.some((warning) => warning.code === 'service_message_omitted') && !('ErrorMessage' in frame.structuredContent.data), `свой опущен: ${label}`);
      assertKeyAbsent(JSON.stringify(frame), 'выдача', guid);
    }
  }
});

/** CPU time of this process in ms: a crowded machine stretches wall-clock time, not the work done, so the cost limits below are not flaky under load. */
const cpuMs = () => { const usage = process.cpuUsage(); return (usage.user + usage.system) / 1000; };
test('склейка: производительность — 1 МиБ base64 и hex (в одну строку и с переносами) проверяются за десятки/сотни миллисекунд, без квадратичности; 256 обычных проверок при 65 536 ключах — единицы миллисекунд', () => {
  const guard = createKeyIndex();
  const keys = Array.from({ length: 65_536 }, (_, n) => createHash('sha256').update(`key-${n}`).digest('hex').replace(/^(.{8})(.{4})(.{4})(.{4})(.{12}).*$/, '$1-$2-$3-$4-$5'));
  guard.add(keys);
  const textsOf = (size: number) => { const bytes = randomBytes(size); return [bytes.toString('base64'), wrapAt(bytes.toString('base64'), 76, '\r\n'), bytes.toString('hex'), wrapAt(bytes.toString('hex'), 64, '\n')]; };
  // Linearity, not an absolute time: four times the input costs about four times the work (a quadratic scan would cost sixteen times); the best of three runs
  // of each size discards a stall of a crowded machine. A loose absolute bound stays as a backstop.
  const cost = (texts: string[]) => Math.min(...[0, 1, 2].map(() => { const began = cpuMs(); for (const text of texts) assert.equal(guard.hits(text), false); return cpuMs() - began; }));
  const quarter = cost(textsOf(1 << 18)), large = cost(textsOf(1 << 20));
  assert.ok(large <= 8 * quarter + 100, `4 проверки: 256 КиБ — ${quarter.toFixed(0)} мс, 1 МиБ — ${large.toFixed(0)} мс (ожидается рост примерно вчетверо, не вшестнадцатеро)`);
  assert.ok(large < 30_000, `4 проверки текстов по 1 МиБ заняли ${large.toFixed(0)} мс`);
  const small = cpuMs();
  for (let n = 0; n < 64; n += 1) for (const field of [`Праздник ${n}`, `Описание ${n} без ключей`, 'x'.repeat(40), `ИМЯ-${n}`]) assert.equal(guard.hits(field), false);
  const ordinary = cpuMs() - small;
  assert.ok(ordinary < 50, `256 обычных проверок заняли ${ordinary.toFixed(1)} мс`);
});


// Сканирование смещений: у каждой ширины строки (width знаков = 3·width/4 байт) перебираются ВСЕ взаимные смещения GUID и границ строк, поэтому перенос обязательно попадает и сразу после первых 8 цифр
// чужого GUID (после 'xmp.did:12345678-'), оставляя 24-значный суффикс в начале следующей строки, — ровно случай склейки.
test('склейка: сканирование всех смещений — BIO_DESCRIPTOR с чужим GUID при каждом взаимном положении GUID и границ строк (16/32/64/76, LF) возвращается побайтно; свой ключ — unsafe_output при каждом', async () => {
  const KEY = SKEYS.alpha, foreign = `12345678${KEY.slice(8)}`;
  const run = async (wire: string) => {
    const kit = sessionRig({ replies: [openReply({ key: KEY }), xmlReply('GetAllBioIdentifiers', bioArray('GetAllBioIdentifiers', [bioFields({ BIO_DESCRIPTOR: wire })]))] });
    const sessionRef = ((await kit.run(opOf('OpenSession'), {})).structuredContent as { data: { Value: { sessionRef: string } } }).data.Value.sessionRef;   // `as`: открытие сеанса успешно — ссылка в `Value.sessionRef`
    return kit.run(opOf('GetAllBioIdentifiers'), { sessionRef }) as Promise<BioFrame>;   // `as`: читается либо `data[0].BIO_DESCRIPTOR` (успех), либо `error` (отказ)
  };
  for (const width of WIDTHS) {
    const perLine = (width / 4) * 3;
    for (let place = 5000; place < 5000 + perLine; place += 1) {
      const file = png(`xmp.did:${foreign}`, place, 12_481);
      const frame = await run(wrapAt(file.toString('base64'), width, '\n'));
      assert.equal(frame.isError, undefined, `чужой: строка ${width}, смещение ${place} → ${JSON.stringify(frame.structuredContent?.error ?? null)}`);
      assert.equal(Buffer.compare(Buffer.from(frame.structuredContent.data[0].BIO_DESCRIPTOR, 'base64'), file), 0);
    }
    for (const place of [5000, 5000 + Math.floor(perLine / 2)]) {
      const own = await run(wrapAt(png(`xmp.did:${KEY}`, place, 12_481).toString('base64'), width, '\n'));
      assert.deepEqual([own.isError, own.structuredContent.error?.code], [true, 'unsafe_output'], `свой: строка ${width}, смещение ${place}`);
    }
  }
});

