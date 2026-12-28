// Ключи сеансов редактирования: полный не-GUID ключ длиной от 12 знаков (в том числе 12 и 24 знака, ASCII и кириллица) находится во всех формах — открытый текст, регистры, base64 в трёх выравниваниях (обычный, без padding,
// urlsafe), hex в обоих регистрах, процентное кодирование — потому что пороги серий динамически снижаются до кодированной формы самого короткого такого ключа и пересчитываются при добавлении ключа.
// При одних GUID-ключах пороги прежние (32 знака base64 / 48 hex-цифр), безобидные короткие base64/hex-подобные строки не отвергаются. Сравнение — только по полному ключу.
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import test from 'node:test';
import type { JsonObject, Warning } from '../contracts/kernel.d.mts';
import { createKeyIndex, createKeyReflection } from '../src/kernel/session-keys.ts';
import { treatServiceMessage } from '../src/kernel/operation-output.ts';
import { createKeyProof } from '../src/kernel/shared.ts';
import { EDIT_KEYS, KINDS, openEditReply, world } from './helpers/editing-sessions-kit.ts';

const P12 = 'sess-key-A12';                                       // ровно 12 знаков
const P24_ = 'operator-session-key-xyz';                           // ровно 24 знака (длина проверяется ниже)
const PRU = 'КлючСеанса12';                                        // 12 знаков, 22 байта UTF-8
const PSPECIAL = 'a/b+c d=e;f12';                                  // знаки, которые кодируются процентом (13 знаков)
const PLAIN = [P12, P24_, PRU, PSPECIAL];
assert.deepEqual([P12.length, P24_.length, PRU.length, PSPECIAL.length], [12, 24, 12, 13]);
const GUIDS = [EDIT_KEYS.first, '81818181-8181-4181-8181-818181818181'];

type OpenedFrame = { readonly isError?: undefined; readonly structuredContent: { readonly data: Readonly<Record<'personEditRef' | 'orgUnitEditRef', string>>; readonly mcp: { readonly warnings: readonly Warning[] } } };
type CleanFrame = { readonly isError?: undefined; readonly structuredContent: { readonly mcp: { readonly warnings?: readonly Warning[] } } };

/** Все формы ПОЛНОГО ключа: открытый текст (регистры), base64/base64url (padding и без; три выравнивания; хвост 0–2), hex (оба регистра; оба выравнивания), процентное кодирование. */
function forms(key: string): string[] {
  const out = new Set([key, key.toUpperCase(), key.toLowerCase(), encodeURIComponent(key), encodeURIComponent(key.toUpperCase())]);
  for (const variant of [key, key.toUpperCase()]) for (let head = 0; head < 3; head += 1) for (let tail = 0; tail < 3; tail += 1) {
    const bytes = Buffer.from(`${'.'.repeat(head)}${variant}${'.'.repeat(tail)}`);
    const base64 = bytes.toString('base64');
    out.add(base64); out.add(base64.replace(/=+$/, '')); out.add(bytes.toString('base64url'));
    out.add(bytes.toString('hex')); out.add(bytes.toString('hex').toUpperCase());
  }
  const bare = Buffer.from(key);
  out.add(bare.toString('base64')); out.add(bare.toString('hex'));
  out.add(encodeURIComponent(bare.toString('base64')));
  return [...out];
}
const texts = (form: string) => [form, `фраза ${form} конец`, `x${form}y`, `${form}\n`, `начало:\n${form}\nконец`];

test('не-GUID ключи длиной 12 и 24 знака (ASCII, кириллица, со спецзнаками) во всех формах находятся индексом и проверкой отражения; ключ не 12-символьный и не из набора — нет', () => {
  for (const key of PLAIN) {
    const index = createKeyIndex();
    index.add([key]);
    const reflect = createKeyReflection([key]);
    const all = forms(key);
    assert.ok(all.length > 30, `форм: ${all.length}`);
    for (const form of all) for (const text of texts(form)) {
      assert.equal(index.hits(text), true, `индекс: ${key}: ${JSON.stringify(text).slice(0, 60)}`);
      assert.throws(() => reflect([{ path: ['ErrorMessage'], source: 'text', lexical: text }], { ErrorMessage: text }), { code: 'unsafe_output' }, `проверка отражения: ${key}: ${JSON.stringify(text).slice(0, 60)}`);
    }
    const other = `${key.slice(0, -1)}#`;       // последний знак иной (не буква: регистр различие не маскирует)
    for (const form of forms(other)) assert.equal(index.hits(form), false, `другой ключ (последний знак иной): ${form.slice(0, 40)}`);
  }
});

test('служебное сообщение с не-GUID ключом (12 и 24 знака) в любой форме опускается (omitted), без ключа — выдаётся; hide удаляет всегда', () => {
  for (const key of PLAIN) {
    const reflect = createKeyReflection([key]);
    const run = (message: string, mode: 'show' | 'hide') => {
      const data = { Result: 0, ErrorMessage: message };
      return treatServiceMessage({ data, lexical: [{ path: ['ErrorMessage'], source: 'text', lexical: message }], mode, maxBytes: 4096, safe: reflect }) as { readonly data: JsonObject; readonly omitted: boolean };   // `as`: сообщение есть — `data` в этих сценариях всегда объект
    };
    for (const form of forms(key)) {
      const shown = run(`сообщение службы: ${form}`, 'show');
      assert.deepEqual([shown.omitted, 'ErrorMessage' in shown.data], [true, false], `show: ${key}: ${form.slice(0, 40)}`);
      const hidden = run(`сообщение службы: ${form}`, 'hide');
      assert.deepEqual([hidden.omitted, 'ErrorMessage' in hidden.data], [false, false], 'hide: сообщения нет');
    }
    for (const clean of ['обычное сообщение службы', Buffer.from('обычное сообщение службы без ключей').toString('base64'), Buffer.from('обычное сообщение службы').toString('hex')]) {
      const shown = run(clean, 'show');
      assert.deepEqual([shown.omitted, shown.data.ErrorMessage], [false, clean], `без ключа выдаётся: ${clean.slice(0, 30)}`);
    }
  }
});

test('через настоящие операции: не-GUID ключ в наборе защиты процесса (ссылка ресурса с таким ключом) — служебный текст открывателя сеанса редактирования с ним в любой форме опускается, ссылка нового открытия не теряется; безобидные base64/hex-подобные тексты выдаются', async () => {
  for (const def of Object.values(KINDS)) {
    for (const key of [P12, P24_, PRU]) for (const form of forms(key)) {
      const w = await world({ replies: [openEditReply(def.open, { value: EDIT_KEYS.second, message: `документ ${form}` })] });
      w.kit.refs.publish(w.kit.refs.prepare(w.kit.refs.reserve('report'), key));      // ключ не-GUID в наборе защиты (вид ссылки значения не имеет)
      const frame = await w.open(def) as OpenedFrame;   // `as`: успешное открытие — ссылка в `data`, предупреждения в `mcp`
      assert.equal(frame.isError, undefined, `${key}: ${form.slice(0, 30)}`);
      assert.match(frame.structuredContent.data[def.refArg], new RegExp(`^${def.prefix}_`));
      assert.ok(frame.structuredContent.mcp.warnings.some((warning) => warning.code === 'service_message_omitted') && !('ErrorMessage' in frame.structuredContent.data), `опущено: ${key}: ${form.slice(0, 30)}`);
      assert.ok(!JSON.stringify(frame).includes(key), 'ключ не выдан');
    }
    const w = await world({ replies: [openEditReply(def.open, { message: Buffer.from('обычная безобидная строка сообщения').toString('base64') })] });
    w.kit.refs.publish(w.kit.refs.prepare(w.kit.refs.reserve('report'), P12));
    const clean = await w.open(def) as CleanFrame;   // `as`: успешный ответ — без предупреждений (читается только `mcp.warnings`)
    assert.deepEqual([clean.isError, clean.structuredContent.mcp.warnings], [undefined, undefined], 'безобидный base64 выдаётся');
  }
});

test('при ОДНИХ GUID-ключах пороги прежние — безобидные короткие base64/hex-подобные строки (16…31 знак base64, 24…47 hex-цифр) не отвергаются, как и длинные; GUID в кодировках по-прежнему находятся', () => {
  const index = createKeyIndex();
  index.add(GUIDS);
  const benign = [];
  for (let size = 12; size <= 40; size += 1) { const bytes = randomBytes(size); benign.push(bytes.toString('base64'), bytes.toString('hex'), bytes.toString('base64url')); }
  benign.push(randomUUID(), `{${randomUUID()}}`, 'A'.repeat(31), 'abcdef0123456789'.repeat(2), Buffer.from('короткая безобидная строка').toString('base64'));
  for (const text of benign) assert.equal(index.hits(text), false, text.slice(0, 40));
  for (const key of GUIDS) for (const text of [Buffer.from(key).toString('base64'), Buffer.from(key).toString('hex'), Buffer.from(`{${key}}`).toString('base64url'), key.toUpperCase()]) assert.equal(index.hits(text), true, `GUID: ${text.slice(0, 40)}`);
});

test('при смешанном наборе (GUID и не-GUID) безобидные короткие строки не отвергаются, чужой GUID с общим суффиксом в PNG-подобных данных возвращается, оба вида ключей находятся', () => {
  const index = createKeyIndex();
  index.add([...GUIDS, P12]);
  for (let size = 12; size <= 60; size += 3) { const bytes = randomBytes(size); for (const text of [bytes.toString('base64'), bytes.toString('hex'), bytes.toString('base64url')]) assert.equal(index.hits(text), false, text.slice(0, 40)); }
  const foreign = `12345678${EDIT_KEYS.first.slice(8)}`;
  assert.equal(index.hits(Buffer.from(`${'x'.repeat(39)}${foreign} Image metadata bytes end.`).toString('base64')), false, 'чужой GUID');
  assert.equal(index.hits(Buffer.from(`${'x'.repeat(39)}${EDIT_KEYS.first} Image metadata bytes end.`).toString('base64')), true, 'свой GUID');
  for (const form of forms(P12)) assert.equal(index.hits(form), true, `не-GUID: ${form.slice(0, 40)}`);
});

test('минимум серий пересчитывается при добавлении ключа в общий индекс — GUID-набор не находит 12-символьный ключ в base64 до его добавления, находит после; более короткий ключ снижает порог ещё; ранее добавленные ключи находятся по-прежнему', () => {
  const index = createKeyIndex();
  index.add(GUIDS);
  const short = Buffer.from(P12).toString('base64'), shortHex = Buffer.from(P12).toString('hex');
  assert.equal(index.hits(short) || index.hits(shortHex), false, 'до добавления ключа: короткие серии не декодируются');
  index.add([P24_]);
  assert.equal(index.hits(Buffer.from(P24_).toString('base64')), true, 'после добавления 24-символьного ключа');
  assert.equal(index.hits(short), false, '12-символьный ключ ещё не добавлен');
  index.add([P12]);
  assert.equal(index.hits(short), true, 'после добавления 12-символьного ключа');
  assert.equal(index.hits(shortHex), true);
  assert.equal(index.hits(Buffer.from(P24_).toString('hex')), true, 'ранее добавленный ключ находится');
  for (const key of GUIDS) assert.equal(index.hits(Buffer.from(key).toString('base64')), true, 'GUID находится');
});

/** CPU time of this process in ms: a crowded machine stretches wall-clock time, not the work done, so the cost limits below are not flaky under load. */
const cpuMs = () => { const usage = process.cpuUsage(); return (usage.user + usage.system) / 1000; };
test('линейность и стоимость не ухудшились — 1 МиБ base64/hex при наборе с 12-символьным ключом и 65 536 GUID проверяется за десятки/сотни миллисекунд, 256 обычных проверок — единицы', () => {
  const index = createKeyIndex();
  index.add([...Array.from({ length: 65_536 }, () => randomUUID()), P12]);
  // Linearity, not an absolute time (see the same check in kernel-session-keys-glue-tail): 4x the input costs about 4x the work, a quadratic scan 16x.
  const cost = (text: string) => Math.min(...[0, 1, 2].map(() => { const began = cpuMs(); assert.equal(index.hits(text), false); return cpuMs() - began; }));
  const quarter = randomBytes(1 << 18), whole = randomBytes(1 << 20);
  for (const encoding of ['base64', 'hex'] as const) {
    const small = cost(quarter.toString(encoding)), large = cost(whole.toString(encoding));
    assert.ok(large <= 8 * small + 100, `${encoding}: 256 КиБ — ${small.toFixed(0)} мс, 1 МиБ — ${large.toFixed(0)} мс (ожидается рост примерно вчетверо, не вшестнадцатеро)`);
    assert.ok(large < 15_000, `${encoding}, 1 МиБ: ${large.toFixed(0)} мс`);
  }
  const started = cpuMs();
  for (let n = 0; n < 64; n += 1) for (const field of [`Праздник ${n}`, `Описание ${n} без ключей`, 'x'.repeat(40), `ИМЯ-${n}`]) assert.equal(index.hits(field), false);
  const ordinary = cpuMs() - started;
  assert.ok(ordinary < 60, `256 обычных проверок заняли ${ordinary.toFixed(1)} мс`);
});
