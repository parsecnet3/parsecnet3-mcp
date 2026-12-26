// Отражением считается только ПОЛНЫЙ ключ; склейка многострочных серий проста и устойчива. Пробелы: пробел или табуляция перед первой строкой base64 (и по краям любой строки), CR —
// строка склеивается; чужой GUID с общим 24-значным суффиксом в PNG на смещении 48 и вокруг него возвращается побайтно в GetAllBioIdentifiers.BIO_DESCRIPTOR. Смена ширины: две записи без
// padding (первая 76 знаков, вторая 64/64/16) — смена ширины не считается усечением GUID: чужой GUID не отражение, свой ключ во второй записи отражение. Правило склейки: подряд идущие строки алфавита
// (любой ширины) до строки с «=» включительно либо до строки вне алфавита (пустая закрывает). Ключи и данные синтетические.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { createKeyIndex } from '../src/kernel/session-keys.mjs';
import { bioArray, bioFields } from './helpers/bio-kit.mjs';
import { assertKeyAbsent } from './helpers/leak-detect.mjs';
import { CREDENTIALS, CATALOG_FLAG, withServer } from './helpers/op-kit.mjs';
import { registryAfterSubscriptions } from './helpers/selection-after-subscriptions.mjs';
import { SKEYS, closeReply, openReply, opOf, sessionRig } from './helpers/session-kit.mjs';
import { xmlReply } from './helpers/integ-samples.mjs';

const K = 'a3b4c5d6-e7f8-4a9b-8c0d-1e2f3a4b5c6d';
const F = `12345678${K.slice(8)}`;                               // чужой GUID: те же 24 цифры суффикса, первые 8 иные
const index = () => { const value = createKeyIndex(); value.add([K]); return value; };
const wrapAt = (text, width, eol) => text.replace(new RegExp(`(.{${width}})`, 'g'), `$1${eol}`);
const lines = (text, widths) => { const out = []; let at = 0; for (const width of widths) { out.push(text.slice(at, at + width)); at += width; } out.push(text.slice(at)); return out.filter((line) => line.length > 0); };
function png(text, offset, size) {
  const out = Buffer.alloc(size);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(out);
  for (let at = 8, counter = 0; at < size; counter += 1, at += 32) createHash('sha256').update(`png-filler-${counter}`).digest().copy(out, at, 0, Math.min(32, size - at));
  Buffer.from(text, 'utf8').copy(out, offset);
  return out;
}
const PADS = [['', ''], [' ', ''], ['\t', ''], ['  \t', ' '], ['', ' \t']];       // что стоит перед ПЕРВОЙ строкой и после каждой строки

test('пробелы: пробел/табуляция перед первой строкой (и краевые пробелы любой строки), LF и CRLF, ширины 16/32/64/76 — PNG с чужим GUID на смещении 48 (и вокруг) НЕ отражение; свой ключ — отражение', () => {
  const guard = index();
  for (const offset of [0, 17, 40, 47, 48, 49, 55, 96]) for (const guid of [F, F.toUpperCase(), F.replaceAll('-', '')]) {
    const file = png(`xmp.did:${guid}`, offset, 12_480), own = png(`xmp.did:${K}`, offset, 12_480);
    for (const width of [16, 32, 64, 76]) for (const eol of ['\n', '\r\n']) for (const [lead, trail] of PADS) {
      const dress = (bytes) => `${lead}${wrapAt(bytes.toString('base64'), width, `${trail}${eol}`)}`;
      assert.equal(guard.hits(dress(file)), false, `чужой: смещение ${offset}, ${width}, ${JSON.stringify(eol)}, пробелы ${JSON.stringify([lead, trail])}`);
      assert.equal(guard.hits(dress(own)), true, `свой: смещение ${offset}, ${width}, ${JSON.stringify(eol)}, пробелы ${JSON.stringify([lead, trail])}`);
    }
  }
});

test('пробелы: пробелы перед каждой строкой, пробел перед первой строкой после текста, табуляция и CR по краям — склеивается; hex тоже', () => {
  const guard = index();
  const foreign = Buffer.from(`${'x'.repeat(39)}${F} Image metadata bytes end.`), own = Buffer.from(`${'x'.repeat(39)}${K} Image metadata bytes end.`);
  for (const [label, bytes, expected] of [['чужой', foreign, false], ['свой', own, true]]) {
    for (const width of [16, 32, 64, 76]) {
      const base64 = bytes.toString('base64'), hex = bytes.toString('hex');
      const pieces = (text, size) => text.match(new RegExp(`.{1,${size}}`, 'g'));
      assert.equal(guard.hits(` ${pieces(base64, width).join('\n ')}`), expected, `${label}: пробел перед каждой строкой, ${width}`);
      assert.equal(guard.hits(`письмо:\n \t${pieces(base64, width).join('\t \r\n\t')}\nконец`), expected, `${label}: табуляции и CR по краям, ${width}`);
      assert.equal(guard.hits(`${pieces(hex, width * 2).map((line) => ` ${line} `).join('\r\n')}`), expected, `${label}: hex, ${width * 2}`);
    }
  }
});

test('смена ширины: две записи без padding — первая 76 знаков, вторая 64/64/16 с 39 «x» перед чужим GUID — НЕ отражение (смена ширины не усечение); свой ключ во второй (и в первой) — отражение; LF и CRLF', () => {
  const guard = index();
  const first = (guid) => Buffer.from(`${guid} first record without padding`.padEnd(57, '.').slice(0, 57));      // ASCII: 57 байт = 76 знаков base64
  const second = (guid) => Buffer.from(`${'x'.repeat(39)}${guid} Image metadata bytes end.`.padEnd(108, '.').slice(0, 108));
  for (const eol of ['\n', '\r\n']) {
    const record = (bytes, widths) => { const text = bytes.toString('base64'); assert.ok(!text.includes('='), 'без padding'); return lines(text, widths).join(eol); };
    const text = (a, b) => `${record(first(a), [76])}${eol}${record(second(b), [64, 64])}`;
    assert.equal(record(first(F), [76]).length, 76, 'первая запись — 76 знаков');
    assert.equal(record(second(F), [64, 64]).split(eol).map((line) => line.length).join('/'), '64/64/16', 'форма второй записи 64/64/16');
    assert.equal(guard.hits(text(F, F)), false, `чужой в обеих ${JSON.stringify(eol)}`);
    assert.equal(guard.hits(text('0fa1c2d3-4b5e-4f60-9a7b-8c9d0e1f2a3b', F)), false, 'безобидная первая, чужой во второй');
    assert.equal(guard.hits(text(F, K)), true, `свой во второй ${JSON.stringify(eol)}`);
    assert.equal(guard.hits(text(K, F)), true, 'свой в первой');
    assert.equal(guard.hits(`${record(first(F), [76])}`), false, 'первая запись отдельно (чужой)');
    assert.equal(guard.hits(record(second(F), [64, 64])), false, 'вторая запись отдельно (чужой)');
    assert.equal(guard.hits(record(second(K), [64, 64])), true, 'вторая запись отдельно (свой)');
  }
});

test('правило склейки: строки любой ширины склеиваются до строки с «=» (включительно) либо строки вне алфавита (пустая закрывает); ключ, разорванный переносом между строками РАЗНОЙ ширины, виден целиком; padding и пустая строка разделяют записи', () => {
  const guard = index();
  const bytes = (guid) => Buffer.from(`${'x'.repeat(39)}${guid} Image metadata bytes end.`);
  const split = (base64, widths) => lines(base64, widths);
  for (const [label, widths] of [['76/76/хвост', [76, 76]], ['64/16/48/хвост', [64, 16, 48]], ['20/40/20/хвост', [20, 40, 20]], ['16/16/16/16/хвост', [16, 16, 16, 16]]]) {
    for (const [guid, expected] of [[F, false], [K, true]]) {
      const text = split(bytes(guid).toString('base64'), widths);
      assert.equal(guard.hits(text.join('\n')), expected, `${label}: разная ширина`);
      assert.equal(guard.hits(` ${text.join('\r\n ')}`), expected, `${label}: разная ширина, пробелы, CRLF`);
    }
  }
  const padded = (guid) => { let value = `${guid} запись с padding`; while (Buffer.byteLength(value) % 3 === 0) value += '.'; return Buffer.from(value).toString('base64'); };      // длина не кратна трём → «=»
  assert.ok(padded(K).endsWith('=') && padded(F).endsWith('='));
  assert.equal(guard.hits(`${padded(F)}\n${padded(K)}`), true, 'padding закрывает серию: вторая запись проверяется отдельно');
  assert.equal(guard.hits(`${padded(K)}\n${padded(F)}`), true);
  assert.equal(guard.hits(`${padded(F)}\n${padded(F)}`), false);
  const plain = (guid) => Buffer.from(`${guid} ровно кратно трём байтам, без padding!`.padEnd(114, '!').slice(0, 114)).toString('base64');
  assert.equal(guard.hits(`${plain(F)}\n\n${plain(K)}`), true, 'пустая строка закрывает серию, вторая запись оценивается отдельно');
  assert.equal(guard.hits(`${plain(F)}\nпростая строка текста\n${plain(F)}`), false);
  assert.equal(guard.hits(`${wrapAt(Buffer.from(F.replaceAll('-', '')).toString('hex'), 40, '\n')}\n${wrapAt(Buffer.from(K.replaceAll('-', '')).toString('hex'), 33, '\r\n')}`), true, 'hex: подряд идущие hex-строки склеиваются; ключ, разорванный строками разной ширины, виден');
});

test('пробелы: GetAllBioIdentifiers.BIO_DESCRIPTOR — PNG с чужим GUID (смещения 40…60, в том числе 48) с пробелом/табуляцией перед первой строкой, LF/CRLF, ширины 16/32/64/76 возвращается побайтно; свой ключ — unsafe_output', async () => {
  const KEY = SKEYS.alpha, foreign = `12345678${KEY.slice(8)}`;
  const run = async (wire) => {
    const kit = sessionRig({ replies: [openReply({ key: KEY }), xmlReply('GetAllBioIdentifiers', bioArray('GetAllBioIdentifiers', [bioFields({ BIO_DESCRIPTOR: wire })]))] });
    const sessionRef = (await kit.run(opOf('OpenSession'), {})).structuredContent.data.Value.sessionRef;
    return kit.run(opOf('GetAllBioIdentifiers'), { sessionRef });
  };
  for (const offset of [40, 47, 48, 49, 55, 60]) for (const width of [16, 32, 64, 76]) for (const [eol, lead] of [['\n', ' '], ['\r\n', '\t'], ['\n', '  '], ['\r\n', '']]) {
    const file = png(`xmp.did:${foreign}`, offset, 12_480);
    const frame = await run(`${lead}${wrapAt(file.toString('base64'), width, eol)}`);
    assert.equal(frame.isError, undefined, `чужой: смещение ${offset}, ${width}, ${JSON.stringify(eol)}, ${JSON.stringify(lead)} → ${JSON.stringify(frame.structuredContent?.error ?? null)}`);
    assert.equal(Buffer.compare(Buffer.from(frame.structuredContent.data[0].BIO_DESCRIPTOR, 'base64'), file), 0, 'байты без изменений');
  }
  for (const [eol, lead] of [['\n', ' '], ['\r\n', '\t']]) {
    const own = await run(`${lead}${wrapAt(png(`xmp.did:${KEY}`, 48, 12_480).toString('base64'), 64, eol)}`);
    assert.deepEqual([own.isError, own.structuredContent.error?.code], [true, 'unsafe_output'], 'свой ключ с пробелом перед первой строкой');
    assertKeyAbsent(JSON.stringify(own), 'выдача', KEY);
  }
});
