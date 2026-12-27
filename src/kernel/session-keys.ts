// Вспомогательный файл session.ts: проверка отражения служебных ключей в выдаваемых данных.
// Экспорты: createKeyReflection, createKeyIndex.
// Потребляет: LexicalView, Json (contracts/kernel.d.mts); errors.ts, session-keys-binary.ts.
// Ключи сеанса и ресурсов проверяются ВСЕГДА (в том числе при credential-reflection=off). Источник ключей — ключи текущего вызова И все ключи, известные хранилищу ссылок
// (родительский сеанс, другие живые ссылки, карантин): хранилище отдаёт их только непрозрачными доказательствами, сырой перечень наружу не выходит. Сравнение — по подстроке и по
// GUID-эквивалентам (регистр, скобки, дефисы, `urn:uuid:`, любое окружение из hex-цифр), с нормализацией CR/LF; проверяются лексика (текст, атрибуты, имена, QName, байты бинарных
// полей: как UTF-8-текст по тем же правилам и как 16 байт GUID в обоих порядках) и все декодированные значения вместе с именами свойств. Текстовые кодировки ключа (ключи сеансов редактирования) —
// base64 (четыре сдвига, стандартный/urlsafe) и hex (любой регистр), в том числе с XML-пробелами, проверяются как текст и как 16 байт GUID в обоих порядках. Процентное кодирование и JSON-экранирование
// также распознаются проверкой отражения и накапливаемым индексом.

// Бинарные поля с известным типом также проверяются как UTF-16LE/BE на обоих выравниваниях.
import type { Json, LexicalEntry, LexicalView } from '../../contracts/kernel.d.mts';
import { KernelError } from './errors.ts';
import { utf16TextViews } from './session-keys-binary.ts';

const GUID_RE = /^(?:urn:uuid:)?\{?([0-9a-f]{8})-?([0-9a-f]{4})-?([0-9a-f]{4})-?([0-9a-f]{4})-?([0-9a-f]{12})\}?$/i;
const lf = (text: string): string => text.replace(/\r\n?/g, '\n');
const MIN_RUN = 32;
// Текстовые кодировки ключа (base64 в четырёх сдвигах, стандартный и urlsafe вид; hex в любом регистре; процентное кодирование и JSON-экранирование/JSON-документ): текст декодируется В ПАМЯТИ и
// проверяется теми же правилами. ОТРАЖЕНИЕМ считается только ПОЛНЫЙ ключ: GUID — все 32 цифры (с дефисами или без, в любой из форм защиты), не-GUID ключ длиной от MIN_PLAIN_ENCODED знаков — целиком как
// подстрока декодированного текста. Фрагмент GUID из 24…31 цифр («усечённый край») отражением НЕ считается (проектное решение): служба возвращает ключ целиком, как получила, а совпадение по краю серии
// порождало ложные отказы на легитимных PNG и шаблонах (чужой GUID с общим суффиксом, смена ширины строк, пробел перед первой строкой). Принятый остаток риска: ключ, возвращённый УСЕЧЁННЫМ
// (меньше 32 цифр), не распознаётся. Стоимость проверки текста — линейная по его длине и не зависит от числа ключей.
const MIN_PLAIN_ENCODED = 12;
// Пороги для декодированного текста сохраняются: их снижает самый короткий подходящий не-GUID ключ (base64 — не меньше 16 знаков, hex — 24). Для 16 байт GUID нужны отдельные пороги: 22 знака без
// padding в base64 или 32 hex-цифры. Это пороги отбора кандидатов; сравнение по-прежнему только по полному ключу.
const MIN_BASE64_RUN = 32;
const MIN_HEX_RUN = 48;
const GUID_BASE64_RUN = 22;
const GUID_HEX_RUN = 32;
const FLOOR_BASE64_RUN = 16;
const FLOOR_HEX_RUN = 24;
const PREFIX_MAP_START = 512;
const PREFIX_MAP_BITS = 1 << 20;
const JSON_VARIANT_MAX = 1 << 20; // JSON-документ в тексте разворачивается до 1 МиБ (строки-значения и имена свойств сверяются как отдельные тексты)

/** 16 байт GUID в обоих порядках (RFC 4122 и .NET) по 32 hex-цифрам. */
function byteForms(digits: string): [Buffer, Buffer] {
  const straight = Buffer.from(digits, 'hex');
  const mixed = Buffer.from(straight);
  mixed.subarray(0, 4).reverse(); mixed.subarray(4, 6).reverse(); mixed.subarray(6, 8).reverse();
  return [straight, mixed];
}

// Четыре байта отсекают почти все окна до обращения к индексу полных 16 байт.
const guidPrefix = (bytes: Uint8Array, at: number): number => (bytes[at]! << 24) | (bytes[at + 1]! << 16) | (bytes[at + 2]! << 8) | bytes[at + 3]!;   // `!`: обе формы — 16 байт, окно guidBytesHit — `at + 16 <= length`
const prefixBit = (prefix: number): number => (prefix ^ (prefix >>> 12)) & (PREFIX_MAP_BITS - 1);
function markPrefix(map: Uint32Array, prefix: number): void {
  const bit = prefixBit(prefix);
  map[bit >>> 5]! |= 1 << (bit & 31);   // `!`: битовая карта фиксированного размера, индекс внутри неё
}

/** Образцы проверки: нормализованные GUID (32 hex), их байтовые формы, четырёхбайтовые префиксы (и битовая карта большого набора) и прочие ключи как нижний регистр с LF. */
interface Patterns {
  readonly guids: Set<string>;
  readonly bytes: Set<string>;
  readonly prefixes: Set<number>;
  prefixMap: Uint32Array | undefined;
  readonly plain: string[];
  readonly plainLong: string[];
  readonly limits: { base64: number; hex: number };
}

/** Набор образцов по ключам: нормализованные GUID (32 hex), байтовые формы и прочие ключи как нижний регистр с LF. */
function patternsOf(keys: Iterable<string>, into: Patterns = { guids: new Set(), bytes: new Set(), prefixes: new Set(), prefixMap: undefined, plain: [], plainLong: [], limits: { base64: MIN_BASE64_RUN, hex: MIN_HEX_RUN } }): Patterns {
  const { guids, bytes, prefixes, plain, plainLong, limits } = into;
  for (const key of keys) {
    const match = GUID_RE.exec(key.trim());
    if (match === null) { const low = lf(key).toLowerCase(); plain.push(low); if (low.length >= MIN_PLAIN_ENCODED) { plainLong.push(low); const size = Buffer.byteLength(low); limits.base64 = Math.min(limits.base64, Math.max(FLOOR_BASE64_RUN, Math.ceil((size * 4) / 3))); limits.hex = Math.min(limits.hex, Math.max(FLOOR_HEX_RUN, size * 2)); } continue; }
    const digits = match.slice(1).join('').toLowerCase();
    guids.add(digits);
    for (const form of byteForms(digits)) {
      const prefix = guidPrefix(form, 0);
      bytes.add(form.toString('hex'));
      prefixes.add(prefix);
      if (into.prefixMap !== undefined) markPrefix(into.prefixMap, prefix);
      else if (prefixes.size === PREFIX_MAP_START) {
        // У большого набора битовая карта отсекает большинство окон без обращения к Set.
        into.prefixMap = new Uint32Array(PREFIX_MAP_BITS >>> 5);
        for (const indexed of prefixes) markPrefix(into.prefixMap, indexed);
      }
    }
  }
  return into;
}

/**
 * Накапливаемый индекс ключей для многократных проверок текстов (в продукте не вызывается; оракул общих правил сравнения в тестах): `add` дописывает ключи (набор только растёт), `hits(text)` — отражает ли текст
 * какой-либо ключ (те же правила, что у `createKeyReflection`). Индекс строится один раз; проверка текста от числа ключей почти не зависит.
 */
export function createKeyIndex(): { add(keys: readonly unknown[]): void; hits(text: string): boolean } {
  const patterns = patternsOf([]);
  return {
    add(keys) { patternsOf(keys.filter((key): key is string => typeof key === 'string' && key.length > 0), patterns); },
    hits: (text) => textHit(text, patterns),
  };
}
/** Прямое совпадение: подстрока и GUID-эквиваленты (регистр, скобки, дефисы, `urn:uuid:`, окружение из hex-цифр). */
function directHit(text: string, { guids, plain }: Patterns): boolean {
  const low = lf(text).toLowerCase();
  for (const needle of plain) if (low.includes(needle)) return true;
  if (guids.size === 0) return false;
  const compact = low.replace(/urn:uuid:|[{}-]/g, '');
  for (const run of compact.matchAll(/[0-9a-f]{32,}/g)) {
    for (let at = 0; at + MIN_RUN <= run[0].length; at += 1) if (guids.has(run[0].slice(at, at + MIN_RUN))) return true;
  }
  return false;
}
/**
 * Совпадение в ДЕКОДИРОВАННОМ тексте: подстрока не-GUID ключа длиной от MIN_PLAIN_ENCODED; полный GUID — серия из ≥ 32 hex-цифр (дефисы внутри цифр снимаются), все 32 цифры которой совпали
 * с ключом. Фрагмент из 24…31 цифр отражением не считается.
 */
function decodedHit(text: string, { guids, plainLong }: Patterns): boolean {
  const low = lf(text).toLowerCase();
  for (const needle of plainLong) if (low.includes(needle)) return true;
  if (guids.size === 0) return false;
  const joined = low.replace(/(?<=[0-9a-f])-(?=[0-9a-f])/g, '');
  for (const run of joined.matchAll(/[0-9a-f]{32,}/g)) {
    for (let at = 0; at + MIN_RUN <= run[0].length; at += 1) if (guids.has(run[0].slice(at, at + MIN_RUN))) return true;
  }
  return false;
}
const isBase64Code = (code: number): boolean => (code >= 48 && code <= 57) || (code >= 65 && code <= 90) || (code >= 97 && code <= 122) || code === 43 || code === 47 || code === 95 || code === 45;
const isHexCode = (code: number): boolean => (code >= 48 && code <= 57) || (code >= 65 && code <= 70) || (code >= 97 && code <= 102);
/** Границы строки без краевых пробелов и табуляций (и без CR перед LF): [from, to). */
function trimmedBounds(text: string, from: number, to: number): [number, number] {
  let start = from, end = to;
  while (start < end && (text.charCodeAt(start) === 32 || text.charCodeAt(start) === 9)) start += 1;
  while (end > start && (text.charCodeAt(end - 1) === 32 || text.charCodeAt(end - 1) === 9 || text.charCodeAt(end - 1) === 13)) end -= 1;
  return [start, end];
}
/** Строка серии (границы уже обрезаны): число знаков алфавита (body) и знаков padding «=» (pad, ≤ 2, только у base64); null — в строке есть знак вне алфавита. */
function classify(text: string, from: number, to: number, inAlphabet: (code: number) => boolean, padding: boolean): { body: number; pad: number } | null {
  let end = to;
  if (padding) while (end > from && to - end < 2 && text.charCodeAt(end - 1) === 61) end -= 1;
  for (let at = from; at < end; at += 1) if (!inAlphabet(text.charCodeAt(at))) return null;
  return { body: end - from, pad: to - end };
}
/**
 * Склеенные серии построчно (линейный проход, без регулярных выражений): строки обрезаются по краевым пробелам и табуляциям; серия начинается строкой из ≥ minFirst знаков алфавита БЕЗ padding и
 * продолжается подряд идущими строками алфавита ЛЮБОЙ ширины до строки с padding «=» (включительно) либо до строки вне алфавита (пустая строка тоже закрывает); следующая запись начинается заново.
 * Возвращает { ranges: [[начало, конец)], glued } — границы в тексте и склеенные значения без переносов.
 */
function wrappedSeries(text: string, inAlphabet: (code: number) => boolean, padding: boolean, minFirst: number): { ranges: [number, number][]; glued: string[] } {
  const ranges: [number, number][] = [];
  const glued: string[] = [];
  if (!text.includes('\n')) return { ranges, glued };
  const lines: [number, number][] = [];
  for (let from = 0; ;) {
    const newline = text.indexOf('\n', from);
    lines.push(trimmedBounds(text, from, newline < 0 ? text.length : newline));
    if (newline < 0) break;
    from = newline + 1;
  }
  for (let index = 0; index + 1 < lines.length;) {
    const head = classify(text, lines[index]![0], lines[index]![1], inAlphabet, padding);   // `!`: index < lines.length
    if (head === null || head.pad > 0 || head.body < minFirst) { index += 1; continue; }
    const parts = [text.slice(lines[index]![0], lines[index]![1])];
    let next = index + 1;
    for (; next < lines.length; next += 1) {
      const line = classify(text, lines[next]![0], lines[next]![1], inAlphabet, padding);   // `!`: next < lines.length
      if (line === null || line.body + line.pad === 0) break;
      parts.push(text.slice(lines[next]![0], lines[next]![1]));
      if (line.pad > 0) { next += 1; break; }
    }
    if (next > index + 1) { ranges.push([lines[index]![0], lines[next - 1]![1]]); glued.push(parts.join('')); index = next; } else index += 1;
  }
  return { ranges, glued };
}
/**
 * Серии одного алфавита: целые серии текста; серия, разорванная переносами строк (MIME-подобные 16…76 знаков в строке и иные ширины), склеивается и оценивается ЦЕЛИКОМ, а её отдельные строки как
 * самостоятельные серии не оцениваются; padding закрывает серию, следующая запись проверяется отдельно.
 */
function* seriesOf(text: string, plain: RegExp, inAlphabet: (code: number) => boolean, padding: boolean, minimum: number): Generator<string, void, undefined> {
  const { ranges, glued } = wrappedSeries(text, inAlphabet, padding, Math.min(16, minimum));
  for (const item of glued) if (item.length >= minimum) yield item;
  let at = 0;
  for (const found of text.matchAll(plain)) {
    while (at < ranges.length && ranges[at]![1] <= found.index) at += 1;   // `!`: at < ranges.length
    if (at < ranges.length && found.index >= ranges[at]![0]) continue;       // строка склеенной серии
    yield found[0];
  }
  yield* spacedSeries(text, inAlphabet, minimum);
}

const isXmlSpace = (code: number): boolean => code === 32 || code === 9 || code === 13 || code === 10;

/** Собираем только серии из нескольких групп (от одного знака); любой другой символ, включая padding, закрывает серию. */
function* spacedSeries(text: string, inAlphabet: (code: number) => boolean, minimum: number): Generator<string, void, undefined> {
  if (!/[ \t\r\n]/.test(text)) return;
  let start = 0, end = 0, digits = 0;
  for (let at = 0; at <= text.length; at += 1) {
    const code = text.charCodeAt(at);
    if (inAlphabet(code)) {
      if (digits === 0) start = at;
      digits += 1;
      end = at + 1;
    } else if (!isXmlSpace(code)) {
      // Диапазоны не перекрываются. Пробелы снимаем один раз и только у достаточно длинной разделённой серии.
      if (digits >= minimum && end - start > digits) yield text.slice(start, end).replace(/[ \t\r\n]/g, '');
      digits = 0;
    }
  }
}
/** Регулярные выражения серий с динамическим минимумом (кэш по минимуму): одиночный проход, без вложенных квантификаторов. */
const SERIES_CACHE = new Map<string, RegExp>();
function seriesPattern(kind: 'base64' | 'hex', minimum: number): RegExp {
  const key = `${kind}:${minimum}`;
  let pattern = SERIES_CACHE.get(key);
  if (pattern === undefined) { pattern = kind === 'base64' ? new RegExp(`[A-Za-z0-9+/_-]{${minimum},}={0,2}`, 'g') : new RegExp(`[0-9a-fA-F]{${minimum},}`, 'g'); SERIES_CACHE.set(key, pattern); }
  return pattern;
}
/**
 * Декодирование base64-подобных серий (стандартный и urlsafe алфавит, четыре сдвига по знакам, ВСЕ байты последней неполной группы, с padding и без) и hex-серий (два сдвига по цифрам) текста;
 * до преобразования в UTF-8 проверяются полные 16 байт GUID; строковые формы проверяются при прежних текстовых порогах.
 */
function encodedHit(text: string, patterns: Patterns): boolean {
  if (patterns.guids.size === 0 && patterns.plainLong.length === 0) return false;
  const { base64: textBase64, hex: textHex } = patterns.limits;
  const minBase64 = patterns.guids.size === 0 ? textBase64 : Math.min(textBase64, GUID_BASE64_RUN);
  const minHex = patterns.guids.size === 0 ? textHex : Math.min(textHex, GUID_HEX_RUN);
  for (const series of seriesOf(text, seriesPattern('base64', minBase64), isBase64Code, true, minBase64)) {
    let bodyEnd = series.length;
    while (bodyEnd > 0 && series.charCodeAt(bodyEnd - 1) === 61) bodyEnd -= 1;
    const body = series.slice(0, bodyEnd).replaceAll('-', '+').replaceAll('_', '/');
    for (let shift = 0; shift < 4 && body.length - shift >= minBase64; shift += 1) {
      const bytes = Buffer.from(body.slice(shift), 'base64');
      if (guidBytesHit(bytes, patterns) || (body.length - shift >= textBase64 && decodedHit(bytes.toString('utf8'), patterns))) return true;
    }
  }
  for (const series of seriesOf(text, seriesPattern('hex', minHex), isHexCode, false, minHex)) {
    for (let shift = 0; shift < 2 && series.length - shift >= minHex; shift += 1) {
      const bytes = Buffer.from(series.slice(shift), 'hex');
      if (guidBytesHit(bytes, patterns) || (series.length - shift >= textHex && decodedHit(bytes.toString('utf8'), patterns))) return true;
    }
  }
  return false;
}
/** Процентно-декодированный и JSON-развёрнутый варианты текста (если они отличаются от исходного). */
function variantsOf(text: string): string[] {
  const out: string[] = [];
  if (text.includes('%') && /%[0-9a-fA-F]{2}/.test(text)) {
    try { out.push(decodeURIComponent(text)); } catch { /* неполная последовательность: остаётся байтовая замена ниже */ }
    out.push(text.replace(/%([0-9a-fA-F]{2})/g, (_: string, hex: string) => String.fromCharCode(Number.parseInt(hex, 16))));
  }
  if (text.includes('\\')) { try { out.push(JSON.parse(`"${text}"`)); } catch { /* не JSON-экранирование строки */ } }
  const head = text.trimStart()[0];
  if ((head === '{' || head === '[') && text.length <= JSON_VARIANT_MAX) {
    try { for (const leaf of strings(JSON.parse(text))) out.push(leaf); } catch { /* не JSON-документ */ }
  }
  return out.filter((variant) => variant !== text);
}
function textHit(text: string, patterns: Patterns): boolean {
  if (directHit(text, patterns)) return true;
  if (encodedHit(text, patterns)) return true;
  for (const variant of variantsOf(text)) if (directHit(variant, patterns) || encodedHit(variant, patterns)) return true;
  return false;
}
function guidBytesHit(binary: Uint8Array, { bytes, prefixes, prefixMap }: Patterns): boolean {
  if (bytes.size === 0) return false;
  for (let at = 0; at + 16 <= binary.length; at += 1) {
    const prefix = guidPrefix(binary, at);
    if (prefixMap !== undefined) {
      const bit = prefixBit(prefix);
      if ((prefixMap[bit >>> 5]! & (1 << (bit & 31))) === 0) continue;   // `!`: индекс внутри битовой карты
    }
    if (prefixes.has(prefix) && bytes.has(Buffer.from(binary.subarray(at, at + 16)).toString('hex'))) return true;
  }
  return false;
}

function bytesHit(binary: Uint8Array, patterns: Patterns): boolean {
  if (guidBytesHit(binary, patterns) || textHit(Buffer.from(binary).toString('utf8'), patterns)) return true;
  for (const text of utf16TextViews(binary)) if (directHit(text, patterns)) return true;
  return false;
}

function* strings(value: unknown): Generator<string, void, undefined> {
  const stack: unknown[] = [value];
  while (stack.length > 0) {
    const item = stack.pop();
    if (typeof item === 'string') yield item;
    else if (Array.isArray(item)) { for (const child of item) stack.push(child); }
    else if (item !== null && typeof item === 'object') for (const [name, child] of Object.entries(item)) { yield name; stack.push(child); }
  }
}
function* lexicalStrings(entry: LexicalEntry): Generator<string, void, undefined> {
  yield entry.lexical;
  if (entry.normalized !== undefined) yield entry.normalized;
  if (entry.qname !== undefined) { yield entry.qname.uri; yield entry.qname.local; }
  // effectiveType текстового листа может быть константой WSDL; байты листа проверяются отдельно.
  if (entry.source === 'type-name' && entry.effectiveType !== undefined) { yield entry.effectiveType.uri; yield entry.effectiveType.local; }
}

/**
 * Проверка отражения: `source` — массив ключей либо функция, возвращающая их на момент проверки (так учитываются ключи, ставшие известными за время вызова).
 * Возвращает `(lexical, value) => void`, бросающую `unsafe_output` без значений. Пустые ключи игнорируются.
 */
export function createKeyReflection(source: readonly string[] | (() => readonly string[])): (lexical: LexicalView, value: Json) => void {
  const unsafe = () => new KernelError({ code: 'unsafe_output', phase: 'deliver', outcome: null, closeState: 'not_attempted' });
  let indexedKeys: string[] = [];
  let patterns = patternsOf(indexedKeys);
  return (lexical, value) => {
    const keys = [...new Set((typeof source === 'function' ? source() : source).filter((key) => typeof key === 'string' && key.length > 0))];
    if (keys.length !== indexedKeys.length || keys.some((key, at) => key !== indexedKeys[at])) {
      indexedKeys = keys;
      patterns = patternsOf(indexedKeys);
    }
    if (keys.length === 0) return;
    for (const entry of lexical ?? []) {
      for (const text of lexicalStrings(entry)) if (textHit(text, patterns)) throw unsafe();
      if (entry.binary !== undefined && bytesHit(entry.binary, patterns)) throw unsafe();
    }
    for (const text of strings(value)) if (textHit(text, patterns)) throw unsafe();
  };
}
