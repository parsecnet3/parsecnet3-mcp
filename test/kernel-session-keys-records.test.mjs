// Ключи сеансов редактирования в base64-записях. Записи: две самостоятельные base64-записи с завершающим «=» в одном тексте (LF и CRLF; одной строкой и по строкам 16/32/64/76) оцениваются КАЖДАЯ — padding закрывает серию, следующая
// запись начинается заново; многострочная запись MIME (строки одной ширины без padding, последняя короче или с padding) склеивается как прежде. Линейность: поиск границ декодированного текста и все прочие
// проходы линейны — на строках из 100 000 подряд идущих «-», «{», «}» и на вложенном JSON глубиной 1024 одна проверка занимает миллисекунды; проверяется ОТНОШЕНИЕ времён при удвоении входа,
// а не абсолютные миллисекунды. Ключи и данные синтетические.
import assert from 'node:assert/strict';
import test from 'node:test';
import { createKeyIndex } from '../src/kernel/session-keys.mjs';

const K = 'a3b4c5d6-e7f8-4a9b-8c0d-1e2f3a4b5c6d';
const F = `12345678${K.slice(8)}`;                                // чужой GUID с тем же 24-значным суффиксом
const index = () => { const value = createKeyIndex(); value.add([K]); return value; };
/** base64-запись с обязательным padding «=»: содержимое дополняется, пока длина не перестанет делиться на три. */
function record(text) {
  let value = text;
  while (Buffer.byteLength(value) % 3 === 0) value += '.';
  const encoded = Buffer.from(value).toString('base64');
  assert.ok(encoded.endsWith('=') && encoded.length >= 32, 'запись с padding');
  return encoded;
}
const wrapAt = (text, width, eol) => text.replace(new RegExp(`(.{${width}})`, 'g'), `$1${eol}`);
const BENIGN = ['первая запись: безобидное описание документа номер один', 'вторая запись: безобидное описание документа номер два'];
const withKey = (label, guid) => `${label} запись: идентификатор ${guid} конец записи`;
const shapes = (records) => {
  const out = [];
  for (const eol of ['\n', '\r\n']) {
    out.push([`по одной строке, ${JSON.stringify(eol)}`, records.join(eol)], [`в окружении текста, ${JSON.stringify(eol)}`, `начало:${eol}${records.join(eol)}${eol}конец`]);
    for (const width of [16, 32, 64, 76]) out.push([`по строкам ${width}, ${JSON.stringify(eol)}`, records.map((item) => wrapAt(item, width, eol).replace(new RegExp(`${eol}$`), '')).join(eol)]);
  }
  return out;
};

test('записи: две записи с padding в одном тексте (LF/CRLF, одной строкой и по строкам 16/32/64/76) — оцениваются ОБЕ: свой ключ во второй записи (и в первой, и в обеих) отвергается; безобидные и чужой GUID в обеих — нет', () => {
  const guard = index();
  const cases = [
    ['свой ключ ТОЛЬКО во второй', [record(BENIGN[0]), record(withKey('вторая', K))], true],
    ['свой ключ только в первой', [record(withKey('первая', K)), record(BENIGN[1])], true],
    ['свой ключ в обеих', [record(withKey('первая', K)), record(withKey('вторая', K))], true],
    ['чужой GUID в первой, свой во второй', [record(withKey('первая', F)), record(withKey('вторая', K))], true],
    ['свой в первой, чужой во второй', [record(withKey('первая', K)), record(withKey('вторая', F))], true],
    ['чужой GUID в обеих', [record(withKey('первая', F)), record(withKey('вторая', F))], false],
    ['безобидные в обеих', [record(BENIGN[0]), record(BENIGN[1])], false],
    ['три записи, свой ключ в третьей', [record(BENIGN[0]), record(withKey('вторая', F)), record(withKey('третья', K))], true],
    ['три записи без ключа', [record(BENIGN[0]), record(withKey('вторая', F)), record(BENIGN[1])], false],
  ];
  for (const [label, records, expected] of cases) for (const [shape, text] of shapes(records)) assert.equal(guard.hits(text), expected, `${label}: ${shape}`);
});

test('записи: каждая запись по отдельности декодируется (маркеры [1] и [2] вместе дают оба) — контрольный случай: два «безобидных» и два «ключа» в одном тексте', () => {
  const guard = index();
  const [first, second] = [record(withKey('первая', F)), record(withKey('вторая', K))];
  assert.equal(guard.hits(first), false);
  assert.equal(guard.hits(second), true, 'вторая запись отдельно');
  for (const eol of ['\n', '\r\n']) {
    assert.equal(guard.hits(`${first}${eol}${second}`), true, `обе вместе ${JSON.stringify(eol)}: вторая запись не теряется`);
    assert.equal(guard.hits(`${second}${eol}${first}`), true, `в обратном порядке ${JSON.stringify(eol)}`);
  }
});

test('записи: продолжения одной MIME-записи склеиваются по-прежнему — GUID, разорванный переносом внутри записи, виден целиком (чужой не отражение, свой отражение); короткая строка без padding тоже закрывает запись', () => {
  const guard = index();
  for (const width of [16, 32, 64, 76]) for (const eol of ['\n', '\r\n']) {
    const wrapped = (guid) => wrapAt(record(`${'x'.repeat(39)}${guid} Image metadata bytes end.`), width, eol);
    assert.equal(guard.hits(wrapped(F)), false, `чужой, ${width}`);
    assert.equal(guard.hits(wrapped(K)), true, `свой, ${width}`);
    // запись без padding (длина кратна трём), последняя строка короче ширины, затем вторая запись
    const plain = (guid) => Buffer.from(`${guid} ровно кратно трём байтам!!`.padEnd(120, '!').slice(0, 120)).toString('base64');
    assert.equal(guard.hits(`${wrapAt(plain(F), width, eol).trimEnd()}${eol}${wrapAt(plain(K), width, eol).trimEnd()}`), true, `две записи без padding, ${width}: вторая не теряется`);
    assert.equal(guard.hits(`${wrapAt(plain(F), width, eol).trimEnd()}${eol}${wrapAt(plain(F), width, eol).trimEnd()}`), false, `две чужие записи без padding, ${width}`);
  }
});

/** Минимальное из нескольких измерений (устойчиво к нагрузке машины), мс. */
const best = (action, rounds = 3) => { let min = Infinity; for (let round = 0; round < rounds; round += 1) { const started = performance.now(); action(); min = Math.min(min, performance.now() - started); } return min; };
const nestedObject = (depth) => `${'{"a":'.repeat(depth)}"x"${'}'.repeat(depth)}`;
const nestedArray = (depth) => `${'['.repeat(depth)}"x"${']'.repeat(depth)}`;

test('линейность — строки из подряд идущих «-», «{», «}» (обрамляющие знаки декодированного текста; прямо, в base64 и в hex) и вложенный JSON глубиной 1024: при удвоении входа время растёт не более чем втрое, одна проверка — миллисекунды', () => {
  const guard = index();
  const ratioOk = (label, make, small, large) => {
    const first = best(() => assert.equal(guard.hits(make(small)), false, label));
    const second = best(() => assert.equal(guard.hits(make(large)), false, label));
    assert.ok(second <= first * 3.5 + 8, `${label}: ${small} → ${first.toFixed(2)} мс, ${large} → ${second.toFixed(2)} мс (отношение выше линейного)`);
    assert.ok(second < 2000, `${label}: ${large} — ${second.toFixed(0)} мс`);
  };
  for (const frame of ['-', '{', '}', '-{}']) {
    const body = (n) => frame.repeat(n);
    ratioOk(`base64 от «${frame}»×n и «x»`, (n) => Buffer.from(`${body(n)}x`).toString('base64'), 40_000, 80_000);
    ratioOk(`hex от «${frame}»×n и «x»`, (n) => Buffer.from(`${body(n)}x`).toString('hex'), 20_000, 40_000);
    ratioOk(`прямая строка «${frame}»×n и «x»`, (n) => `${body(n)}x`, 100_000, 200_000);
    ratioOk(`base64 от цифр между знаками набора «${frame}»`, (n) => Buffer.from(`${body(n)}${'ab12'.repeat(8)}${body(n)}x`).toString('base64'), 20_000, 40_000);
  }
  for (const make of [nestedObject, nestedArray]) {
    const first = best(() => assert.equal(guard.hits(make(512)), false), 5), second = best(() => assert.equal(guard.hits(make(1024)), false), 5);
    assert.ok(second <= first * 3.5 + 8 && second < 200, `вложенный JSON: 512 → ${first.toFixed(2)} мс, 1024 → ${second.toFixed(2)} мс`);
  }
  for (const text of [Buffer.from(nestedObject(1024)).toString('base64'), Buffer.from(nestedObject(1024)).toString('hex'), JSON.stringify({ doc: nestedObject(600) })]) assert.ok(best(() => assert.equal(guard.hits(text), false), 3) < 200, 'вложенный JSON в кодировке');
});

test('обрамляющие дефисы и скобки не меняют смысла — полный ключ с «-» и «{» по краям находится, фрагмент ключа и чужой GUID с такими краями — нет', () => {
  const guard = index();
  const digits = K.replaceAll('-', '');
  const b64 = (text) => Buffer.from(text).toString('base64');
  assert.equal(guard.hits(b64(`---${digits}: и далее достаточно длинный текст`)), true);
  assert.equal(guard.hits(b64(`{{${K}}}: и далее достаточно длинный текст`)), true);
  assert.equal(guard.hits(b64(`---${digits.slice(5)}: и далее достаточно длинный текст`)), false, 'фрагмент ключа не отражение');
  assert.equal(guard.hits(b64(`{{${digits.slice(0, 27)}: и далее достаточно длинный текст`)), false);
  assert.equal(guard.hits(b64(`---${F.replaceAll('-', '')}: и далее достаточно длинный текст`)), false);
});
