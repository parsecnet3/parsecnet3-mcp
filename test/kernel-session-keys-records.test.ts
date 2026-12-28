// Ключи сеансов редактирования в base64-записях. Записи: две самостоятельные base64-записи с завершающим «=» в одном тексте (LF и CRLF; одной строкой и по строкам 16/32/64/76) оцениваются КАЖДАЯ — padding закрывает серию, следующая
// запись начинается заново; многострочная запись MIME (строки одной ширины без padding, последняя короче или с padding) склеивается как прежде. Линейность: поиск границ декодированного текста и все прочие
// проходы линейны — на строках из тысяч подряд идущих «-», «{», «}» и на вложенном JSON глубиной 1024 одна проверка занимает миллисекунды; проверяется РОСТ СТОИМОСТИ НА ЗНАК при росте входа в 85…150 раз
// (с 4 тыс. до 340…600 тыс. знаков; замер — минимум из коротких серий вызовов) и дополнительно потолок времени на самом большом входе, а не абсолютные миллисекунды на малом. Ключи и данные синтетические.
import assert from 'node:assert/strict';
import test from 'node:test';
import { createKeyIndex } from '../src/kernel/session-keys.ts';

const K = 'a3b4c5d6-e7f8-4a9b-8c0d-1e2f3a4b5c6d';
const F = `12345678${K.slice(8)}`;                                // чужой GUID с тем же 24-значным суффиксом
const index = () => { const value = createKeyIndex(); value.add([K]); return value; };
/** base64-запись с обязательным padding «=»: содержимое дополняется, пока длина не перестанет делиться на три. */
function record(text: string) {
  let value = text;
  while (Buffer.byteLength(value) % 3 === 0) value += '.';
  const encoded = Buffer.from(value).toString('base64');
  assert.ok(encoded.endsWith('=') && encoded.length >= 32, 'запись с padding');
  return encoded;
}
const wrapAt = (text: string, width: number, eol: string) => text.replace(new RegExp(`(.{${width}})`, 'g'), `$1${eol}`);
const BENIGN: [string, string] = ['первая запись: безобидное описание документа номер один', 'вторая запись: безобидное описание документа номер два'];
const withKey = (label: string, guid: string) => `${label} запись: идентификатор ${guid} конец записи`;
const shapes = (records: string[]) => {
  const out: [string, string][] = [];
  for (const eol of ['\n', '\r\n']) {
    out.push([`по одной строке, ${JSON.stringify(eol)}`, records.join(eol)], [`в окружении текста, ${JSON.stringify(eol)}`, `начало:${eol}${records.join(eol)}${eol}конец`]);
    for (const width of [16, 32, 64, 76]) out.push([`по строкам ${width}, ${JSON.stringify(eol)}`, records.map((item) => wrapAt(item, width, eol).replace(new RegExp(`${eol}$`), '')).join(eol)]);
  }
  return out;
};

test('записи: две записи с padding в одном тексте (LF/CRLF, одной строкой и по строкам 16/32/64/76) — оцениваются ОБЕ: свой ключ во второй записи (и в первой, и в обеих) отвергается; безобидные и чужой GUID в обеих — нет', () => {
  const guard = index();
  const cases: [string, string[], boolean][] = [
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
    const wrapped = (guid: string) => wrapAt(record(`${'x'.repeat(39)}${guid} Image metadata bytes end.`), width, eol);
    assert.equal(guard.hits(wrapped(F)), false, `чужой, ${width}`);
    assert.equal(guard.hits(wrapped(K)), true, `свой, ${width}`);
    // запись без padding (длина кратна трём), последняя строка короче ширины, затем вторая запись
    const plain = (guid: string) => Buffer.from(`${guid} ровно кратно трём байтам!!`.padEnd(120, '!').slice(0, 120)).toString('base64');
    assert.equal(guard.hits(`${wrapAt(plain(F), width, eol).trimEnd()}${eol}${wrapAt(plain(K), width, eol).trimEnd()}`), true, `две записи без padding, ${width}: вторая не теряется`);
    assert.equal(guard.hits(`${wrapAt(plain(F), width, eol).trimEnd()}${eol}${wrapAt(plain(F), width, eol).trimEnd()}`), false, `две чужие записи без padding, ${width}`);
  }
});

/**
 * Время ОДНОГО вызова (мс), устойчивое к шуму машины. После прогрева число повторов подбирается так, чтобы один замер длился около `targetMs`, затем берётся МИНИМУМ из `rounds` замеров.
 * Замер короткий (около миллисекунды, меньше кванта планировщика): среди многих замеров всегда находится не прерванный паузой процесса или сборкой мусора, а минимум их не учитывает.
 * Прежний вариант сравнивал минимумы из трёх одиночных вызовов малого времени; на общей машине такое отношение «росло» быстрее линейного (4,4× на удвоении входа), хотя алгоритм линеен.
 * Стоимость на знак у линейного кода не строго постоянна: сборщик мусора и кэши процессора ступенчато удорожают знак на больших входах (измерено: на этой машине до 1,45 раза, на раннере Linux
 * при росте входа в 16 раз — свыше 2 раз). Такой рост ОГРАНИЧЕН константой, а у квадратичного кода стоимость на знак растёт пропорционально размеру входа без предела — поэтому сравниваются крайние размеры
 * (в 85…150 раз) и допускается рост стоимости на знак в `PER_CHAR_GROWTH` раз.
 */
const perCall = (action: () => unknown, rounds = 15, targetMs = 1) => {
  action();
  let reps = 1;
  for (;;) {
    const started = performance.now();
    for (let n = 0; n < reps; n += 1) action();
    if (performance.now() - started >= targetMs || reps >= 65_536) break;
    reps *= 2;
  }
  let min = Infinity;
  for (let round = 0; round < rounds; round += 1) {
    const started = performance.now();
    for (let n = 0; n < reps; n += 1) action();
    min = Math.min(min, (performance.now() - started) / reps);
  }
  return min;
};
/**
 * Измеряет малый и большой входы и возвращает минимумы времён. Если отношение или потолок `ceiling` (тот же, что проверяется потом) не выполнены, замер повторяется (до 5 попыток), а минимум берётся по всем попыткам:
 * пауза машины даёт случайный выброс, и повтор его не воспроизводит, а настоящая квадратичная стоимость присутствует в каждой попытке и результат не меняется.
 * На спокойной машине первая же попытка проходит, повторов нет.
 */
const BIG_MS = 400, NESTED_MS = 200, LARGE_ROUNDS = 5, ATTEMPTS = 5;
const measure = (smallAction: () => unknown, largeAction: () => unknown, limit: number, ceiling: number) => {
  let first = Infinity, second = Infinity;
  for (let attempt = 0; attempt < ATTEMPTS; attempt += 1) {
    first = Math.min(first, perCall(smallAction));
    second = Math.min(second, perCall(largeAction, LARGE_ROUNDS));
    if (second <= first * limit && second < ceiling) break;
  }
  return { first, second };
};
const nestedObject = (depth: number) => `${'{"a":'.repeat(depth)}"x"${'}'.repeat(depth)}`;
const nestedArray = (depth: number) => `${'['.repeat(depth)}"x"${']'.repeat(depth)}`;

test('линейность — строки из подряд идущих «-», «{», «}» (обрамляющие знаки декодированного текста; прямо, в base64 и в hex) и вложенный JSON глубиной до 1024: при росте входа в 85…150 раз (4 тыс. → 340…600 тыс. знаков) стоимость на знак растёт не более чем в 10 раз (линейный код — 1, квадратичный — до 150), одна проверка самого большого входа — десятки миллисекунд', () => {
  const guard = index();
  // Вход строится ВНЕ замера (измеряется только проверка). Размеры — в знаках строки, которую получает проверка: прямая строка 4k…600k, base64 3k…256k байт и hex 2k…170k байт (по 4k…340k знаков).
  // Исходный тест (до этой правки) повторял знак обрамления n раз: для «-{}» это втрое больше знаков, чем для «-» (прямо до 600k, base64 до 320k, hex до 240k знаков). Здесь «-{}» и остальные обрамления берутся
  // тех же размеров или больше: прямая строка — те же 600k знаков для ВСЕХ обрамлений, base64 — 341k знаков (было 320k), hex — 340k (было 240k).
  // Критерий — стоимость на знак на большом входе против малого: PER_CHAR_GROWTH = 10 (предел отношения времён = 10 × рост входа). Линейный код даёт 0,6…1,2 (GC при малом пространстве молодого поколения —
  // до 1,5 на «-» прямо); на чистом раннере Linux профиль плоский от 1k до 256k знаков, так что прежний 5-кратный рост на CI был шумом однократного замера (минимум трёх одиночных вызовов, в замере строился и сам вход),
  // а минимум из нескольких окон такого не даёт. Запас над измеренным на Windows — ≥ 6,5 раза.
  // Квадратичный код растёт без предела: при T(n) = a·n + b·n² стоимость на знак на большом входе N = (a + b·N) / (a + b·n₀). Граница чувствительности b ≈ 9·a / (N − 10·n₀):
  // «{» и «-{}» прямо (a ≈ 1,4…1,65·10⁻⁵ мс на знак, N = 600k) — b ≈ 2,3…2,7·10⁻¹⁰ мс на знак² (прежний тест: ≈ 3,4·10⁻¹⁰ на «-{}»); «-» прямо — 1,2·10⁻⁹; base64 (a ≈ 5,2·10⁻⁵, N = 341k) — 1,6·10⁻⁹ (прежний: 1,6·10⁻⁹);
  // hex (a ≈ 1,0·10⁻⁴, N = 340k) — 3,0·10⁻⁹ (прежний: 3,6·10⁻⁹). Смесь b = 4,5·10⁻¹⁰ на «-{}» прямо (171,9 мс на 600k знаков) даёт рост ≈ 15 против 10; b = 5·10⁻⁹ на любом обрамлении — ≈ 20…40.
  // Потолок BIG_MS на самом большом входе (обычное время 9…45 мс) ловит грубое замедление, одинаковое на всех размерах.
  const PER_CHAR_GROWTH = 10;
  const ratioOk = (label: string, make: (size: number) => string, small: number, large: number) => {
    const smallText = make(small), largeText = make(large);
    const growth = large / small, limit = PER_CHAR_GROWTH * growth;
    const { first, second } = measure(() => assert.equal(guard.hits(smallText), false, label), () => assert.equal(guard.hits(largeText), false, label), limit, BIG_MS);
    assert.ok(second <= first * limit, `${label}: ${small} → ${first.toFixed(3)} мс, ${large} → ${second.toFixed(3)} мс (стоимость на знак выросла в ${(second / first / growth).toFixed(2)} раза, предел ${PER_CHAR_GROWTH}; линейный код — 1)`);
    assert.ok(second < BIG_MS, `${label}: ${large} — ${second.toFixed(1)} мс (потолок ${BIG_MS} мс)`);
  };
  for (const frame of ['-', '{', '}', '-{}']) {
    const body = (bytes: number) => frame.repeat(Math.ceil(bytes / frame.length));
    ratioOk(`base64 от «${frame}»×n и «x»`, (bytes) => Buffer.from(`${body(bytes)}x`).toString('base64'), 3_000, 256_000);
    ratioOk(`hex от «${frame}»×n и «x»`, (bytes) => Buffer.from(`${body(bytes)}x`).toString('hex'), 2_000, 170_000);
    ratioOk(`прямая строка «${frame}»×n и «x»`, (bytes) => `${body(bytes)}x`, 4_000, 600_000);
    ratioOk(`base64 от цифр между знаками набора «${frame}»`, (bytes) => Buffer.from(`${body(bytes / 2)}${'ab12'.repeat(8)}${body(bytes / 2)}x`).toString('base64'), 3_000, 256_000);
  }
  for (const make of [nestedObject, nestedArray]) {
    const shallow = make(128), deep = make(1024), limit = 14;
    const { first, second } = measure(() => assert.equal(guard.hits(shallow), false), () => assert.equal(guard.hits(deep), false), limit, NESTED_MS);
    assert.ok(second <= first * limit && second < NESTED_MS, `вложенный JSON: глубина 128 → ${first.toFixed(3)} мс, 1024 → ${second.toFixed(3)} мс (отношение ${(second / first).toFixed(1)}, предел ${limit}; линейное — 8; потолок ${NESTED_MS} мс)`);
  }
  for (const text of [Buffer.from(nestedObject(1024)).toString('base64'), Buffer.from(nestedObject(1024)).toString('hex'), JSON.stringify({ doc: nestedObject(600) })]) assert.ok(perCall(() => assert.equal(guard.hits(text), false), 5) < NESTED_MS, 'вложенный JSON в кодировке');
});

test('обрамляющие дефисы и скобки не меняют смысла — полный ключ с «-» и «{» по краям находится, фрагмент ключа и чужой GUID с такими краями — нет', () => {
  const guard = index();
  const digits = K.replaceAll('-', '');
  const b64 = (text: string) => Buffer.from(text).toString('base64');
  assert.equal(guard.hits(b64(`---${digits}: и далее достаточно длинный текст`)), true);
  assert.equal(guard.hits(b64(`{{${K}}}: и далее достаточно длинный текст`)), true);
  assert.equal(guard.hits(b64(`---${digits.slice(5)}: и далее достаточно длинный текст`)), false, 'фрагмент ключа не отражение');
  assert.equal(guard.hits(b64(`{{${digits.slice(0, 27)}: и далее достаточно длинный текст`)), false);
  assert.equal(guard.hits(b64(`---${F.replaceAll('-', '')}: и далее достаточно длинный текст`)), false);
});
