// Вспомогательный модуль types.ts: кодеки встроенных простых типов XSD и Microsoft guid. Не экспортируется из index.ts.
// Экспорты: XS, XSI, MS, XML_CHAR_INVALID, XML_NCNAME, collapse, builtinCodec, enumerationCodec, hasExplicitLexicalRule, acceptsExplicitLexical, normalizeExplicitWhitespace.
// Потребляет: Json, JsonSchema, QName, RootKind, LexicalEntry (contracts/kernel.d.mts, только типы); других модулей нет (лист). Кодек — `{id, rootKind, parse(лексика) → {value, binary?}|null, format(JSON) → лексика|null, schema(direction)}`.
// Числа — только точные (BigInt, без Number на промежуточных значениях); даты и decimal не пересчитываются; base64 — строгая лексика XSD с канонизацией на выходе.

import type { Json, JsonSchema, LexicalEntry, QName, RootKind } from '../../contracts/kernel.d.mts';

/** Результат разбора лексики: значение JSON и, для бинарных типов, байты. */
export interface ParsedValue { readonly value: Json; readonly binary?: Uint8Array }
export type Direction = 'input' | 'output';
/** Кодек простого типа (внутренний вид; в проекцию модели уходят только `id`, `rootKind` и `schema`). */
export interface Codec {
  readonly id: string;
  readonly rootKind: RootKind;
  parse(text: string): ParsedValue | null;
  format(value: unknown): string | null;
  schema(direction: Direction): JsonSchema;
}
/** Запись лексики, которую собирают кодеки: те же поля, что у `LexicalEntry`, но записываемые по мере сборки. */
export type LexicalBuild = { -readonly [Key in keyof LexicalEntry]: LexicalEntry[Key] };

export const XS = 'http://www.w3.org/2001/XMLSchema';
export const XSI = 'http://www.w3.org/2001/XMLSchema-instance';
export const MS = 'http://microsoft.com/wsdl/types/';

/** Любой символ вне Char XML 1.0 (значение строки не может быть представлено в XML). */
export const XML_CHAR_INVALID = /[^\t\n\r\u0020-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/u;
/** NCName (имя без двоеточия) по XML 1.0, целиком. */
export const XML_NCNAME = /^[A-Z_a-z\u00C0-\u00D6\u00D8-\u00F6\u00F8-\u02FF\u0370-\u037D\u037F-\u1FFF\u200C-\u200D\u2070-\u218F\u2C00-\u2FEF\u3001-\uD7FF\uF900-\uFDCF\uFDF0-\uFFFD\u{10000}-\u{EFFFF}][A-Z_a-z\u00C0-\u00D6\u00D8-\u00F6\u00F8-\u02FF\u0370-\u037D\u037F-\u1FFF\u200C-\u200D\u2070-\u218F\u2C00-\u2FEF\u3001-\uD7FF\uF900-\uFDCF\uFDF0-\uFFFD\u{10000}-\u{EFFFF}\-.0-9\u00B7\u0300-\u036F\u203F-\u2040]*$/u;
/** XSD whiteSpace=collapse. */
export const collapse = (text: string): string => text.replace(/[ \t\n\r]+/g, ' ').replace(/^ | $/g, '');
const NEEDS_COLLAPSE = /[\t\r\n]|^ | $| {2}/;

/** XSD 1.0 §4.3.6: нормализуем только копию значения. Простые типы WSDL здесь ограничивают xs:string без смены whiteSpace. */
export function normalizeExplicitWhitespace(name: QName, text: string): string {
  if (name.uri !== XS || name.local === 'string' || name.local === 'anyType' || name.local === 'anySimpleType') return text;
  if (name.local === 'normalizedString') return text.replace(/[\t\r\n]/g, ' ');
  return NEEDS_COLLAPSE.test(text) ? collapse(text) : text;
}

const INTEGER_LEXICAL = /^([+-]?)([0-9]+)$/;
const DECIMAL_LEXICAL = /^[+-]?(?:[0-9]+(?:\.[0-9]*)?|\.[0-9]+)$/;
const DATETIME_LEXICAL = /^(-?)([0-9]{4,})-([0-9]{2})-([0-9]{2})T([0-9]{2}):([0-9]{2}):([0-9]{2})(\.[0-9]+)?(Z|[+-]([0-9]{2}):([0-9]{2}))?$/;
const DATE_LEXICAL = /^(-?)([0-9]{4,})-([0-9]{2})-([0-9]{2})(Z|[+-]([0-9]{2}):([0-9]{2}))?$/;
const GUID_LEXICAL = /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;
const SAFE_MAX = 2 ** 53 - 1;

const WS = '[ \\t\\n\\r]*';
const DATETIME_BODY = '-?[0-9]{4,}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(\\.[0-9]+)?(Z|[+-][0-9]{2}:[0-9]{2})?';
const DATE_BODY = '-?[0-9]{4,}-[0-9]{2}-[0-9]{2}(Z|[+-][0-9]{2}:[0-9]{2})?';
const DECIMAL_BODY = '[+-]?([0-9]+(\\.[0-9]*)?|\\.[0-9]+)';
/** Входные шаблоны допускают внешний XML whitespace (его схлопывает кодек); выходные — только каноническую форму. */
const PATTERN = Object.freeze({
  decimalInput: `^${WS}${DECIMAL_BODY}${WS}$`,
  decimalOutput: `^${DECIMAL_BODY}$`,
  dateInput: `^${WS}${DATE_BODY}${WS}$`,
  dateOutput: `^${DATE_BODY}$`,
  dateTimeInput: `^${WS}${DATETIME_BODY}${WS}$`,
  dateTimeOutput: `^${DATETIME_BODY}$`,
  guid: '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$',
  integerInput: `^${WS}[+-]?[0-9]+${WS}$`,
  signedOutput: '^(0|-?[1-9][0-9]*)$',
  unsignedOutput: '^(0|[1-9][0-9]*)$',
});
/**
 * Выходная схема base64 публикует ЛИНЕЙНО БЕЗОПАСНЫЙ необходимый шаблон (алфавит, затем до двух `=`): точный канонический шаблон XSD требует повторения группы по 4 символа и исчерпывает стек
 * обычного RegExp на значениях размера допустимого ответа (8 МиБ). Каноническую форму (длина кратна 4, `=` только в конце, нулевые остаточные биты) гарантирует только слой кодеков — формат `xsd-base64`
 * внутреннего валидатора и кодек; вне этого слоя схема строгость НЕ гарантирует (см. description).
 */
const BASE64_OUTPUT_PATTERN = '^[A-Za-z0-9+/]*={0,2}$';
const BASE64_OUTPUT_NOTE = 'base64Binary (XSD): шаблон — только необходимое условие; каноническую форму (длина кратна 4, padding «=» только в конце, нулевые остаточные биты) проверяет K1 по формату xsd-base64, вне K1 строгость схемой не гарантируется.';
const hit = (value: Json, extra?: { readonly binary: Uint8Array }): ParsedValue => (extra === undefined ? { value } : { value, ...extra });
const hasChars = (value: unknown): value is string => typeof value === 'string' && !XML_CHAR_INVALID.test(value);

// ───── целые ─────
/** Точное значение целого по лексике XSD (ведущие нули и `+` допустимы, диапазон не сужают); не более 20 значащих цифр. */
function readInteger(text: string, min: bigint, max: bigint): bigint | null {
  const lexical = INTEGER_LEXICAL.exec(collapse(text));
  if (lexical === null) return null;
  const first = (lexical[2] as string).search(/[1-9]/);
  const digits = first < 0 ? '0' : (lexical[2] as string).slice(first);
  if (digits.length > 20) return null;
  const value = BigInt(`${lexical[1] === '-' ? '-' : ''}${digits}`);
  return value >= min && value <= max ? value : null;
}

function integerInput(value: unknown, wide: boolean, min: bigint, max: bigint): string | null {
  let big: bigint | null = null;
  if (typeof value === 'number') big = Number.isSafeInteger(value) ? BigInt(value) : null;
  else if (wide && typeof value === 'string') big = readInteger(value, min, max);
  return big !== null && big >= min && big <= max ? big.toString() : null;
}

function integerSchema(direction: Direction, min: bigint, max: bigint, wide: boolean): JsonSchema {
  const numeric = { type: 'integer', minimum: wide ? Math.max(Number(min), -SAFE_MAX) : Number(min), maximum: wide ? Math.min(Number(max), SAFE_MAX) : Number(max) };
  if (!wide) return numeric;
  if (direction === 'input') return { oneOf: [numeric, { type: 'string', pattern: PATTERN.integerInput }] };
  return { type: 'string', pattern: min < 0n ? PATTERN.signedOutput : PATTERN.unsignedOutput, maxLength: 20 };
}

function integerCodec(id: string, min: bigint, max: bigint, wide: boolean): Codec {
  return Object.freeze({
    id,
    rootKind: 'scalar',
    parse(text) {
      const value = readInteger(text, min, max);
      return value === null ? null : hit(wide ? value.toString() : Number(value));
    },
    format: (value) => integerInput(value, wide, min, max),
    schema: (direction) => integerSchema(direction, min, max, wide),
  } satisfies Codec);
}

// ───── дата и время (значение не пересчитывается и не нормализуется) ─────
/** Остаток от деления десятичной записи на модуль — без Number для всего года (линейно по цифрам). */
function remainder(digits: string, modulus: number): number {
  let rest = 0;
  for (const digit of digits) rest = (rest * 10 + (digit.charCodeAt(0) - 48)) % modulus;
  return rest;
}

/** Календарь XSD 1.0 по записанному числу года: год 0000 недопустим, ведущие нули допустимы только в четырёх цифрах, високосность — по модулю записанного числа. */
function validDate(parts: RegExpExecArray): boolean {
  const digits = parts[2] as string;
  if (/^0+$/.test(digits) || (digits.length > 4 && digits[0] === '0')) return false;
  const leap = remainder(digits, 4) === 0 && (remainder(digits, 100) !== 0 || remainder(digits, 400) === 0);
  const month = Number(parts[3]);
  const day = Number(parts[4]);
  const days = month === 2 ? (leap ? 29 : 28) : [4, 6, 9, 11].includes(month) ? 30 : 31;
  return month >= 1 && month <= 12 && day >= 1 && day <= days;
}
function validTime(parts: RegExpExecArray): boolean {
  const [hours, minutes, seconds] = [Number(parts[5]), Number(parts[6]), Number(parts[7])];
  if (hours === 24) return minutes === 0 && seconds === 0 && (parts[8] === undefined || /^\.0+$/.test(parts[8]));
  return hours <= 23 && minutes <= 59 && seconds <= 59;
}

function validZone(zone: string | undefined, hh: string | undefined, mm: string | undefined): boolean {
  if (zone === undefined || zone === 'Z') return true;
  const [hours, minutes] = [Number(hh), Number(mm)];
  return hours <= 14 && minutes <= 59 && (hours < 14 || minutes === 0);
}

function dateTimeLexical(text: string): string | null {
  const collapsed = collapse(text);
  const parts = DATETIME_LEXICAL.exec(collapsed);
  return parts !== null && validDate(parts) && validTime(parts) && validZone(parts[9], parts[10], parts[11]) ? collapsed : null;
}

/** xs:date: те же правила года, календаря и пояса, что у dateTime (§13.16), без времени. */
function dateLexical(text: string): string | null {
  const collapsed = collapse(text);
  const parts = DATE_LEXICAL.exec(collapsed);
  return parts !== null && validDate(parts) && validZone(parts[5], parts[6], parts[7]) ? collapsed : null;
}

const dateCodec = Object.freeze({
  id: 'date',
  rootKind: 'scalar',
  parse(text) {
    const lexical = dateLexical(text);
    return lexical === null ? null : hit(lexical);
  },
  format: (value) => (typeof value === 'string' ? dateLexical(value) : null),
  schema: (direction) => ({ type: 'string', pattern: direction === 'input' ? PATTERN.dateInput : PATTERN.dateOutput }),
} satisfies Codec);

const dateTimeCodec = Object.freeze({
  id: 'dateTime',
  rootKind: 'scalar',
  parse(text) {
    const lexical = dateTimeLexical(text);
    return lexical === null ? null : hit(lexical);
  },
  format: (value) => (typeof value === 'string' ? dateTimeLexical(value) : null),
  schema: (direction) => ({ type: 'string', pattern: direction === 'input' ? PATTERN.dateTimeInput : PATTERN.dateTimeOutput }),
} satisfies Codec);

// ───── прочие простые типы ─────
const stringCodec = Object.freeze({
  id: 'string',
  rootKind: 'string',
  parse: (text) => hit(text),
  format: (value) => (hasChars(value) ? value : null),
  schema: () => ({ type: 'string' }),
} satisfies Codec);

const BOOLEAN_VALUES = new Map<string, boolean>([['true', true], ['1', true], ['false', false], ['0', false]]);
const booleanCodec = Object.freeze({
  id: 'boolean',
  rootKind: 'scalar',
  parse(text) {
    const value = BOOLEAN_VALUES.get(collapse(text));
    return value === undefined ? null : hit(value);
  },
  format: (value) => (typeof value === 'boolean' ? String(value) : null),
  schema: () => ({ type: 'boolean' }),
} satisfies Codec);

/** decimal — строка: лексика проверяется и сохраняется как есть (после схлопывания пробелов), числа не пересчитываются. */
const decimalCodec = Object.freeze({
  id: 'decimal',
  rootKind: 'scalar',
  parse(text) {
    const lexical = collapse(text);
    return DECIMAL_LEXICAL.test(lexical) ? hit(lexical) : null;
  },
  format(value) {
    const lexical = typeof value === 'string' ? collapse(value) : '';
    return DECIMAL_LEXICAL.test(lexical) ? lexical : null;
  },
  schema: (direction) => ({ type: 'string', pattern: direction === 'input' ? PATTERN.decimalInput : PATTERN.decimalOutput }),
} satisfies Codec);

/** Алфавит base64: код символа → значение (6 бит) либо -1. */
const BASE64_VALUE = (() => {
  const table = new Int8Array(128).fill(-1);
  'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'.split('').forEach((char, index) => { table[char.charCodeAt(0)] = index; });
  return table;
})();

/**
 * Строгая лексика base64Binary (XSD 1.0): XML-пробелы допустимы где угодно и снимаются; длина кратна 4, `=` только в конце (один или два), неиспользуемые биты нулевые; пустое значение допустимо.
 * Проверка — ЛИНЕЙНЫЙ проход без рекурсии и без регулярного выражения над самим значением (валидное значение до размера ответа не исчерпывает стек).
 */
function canonicalBase64(text: string): string | null {
  const clean = text.replace(/[ \t\n\r]+/g, '');
  const { length } = clean;
  if (length % 4 !== 0) return null;
  let pad = 0;
  while (pad < 2 && pad < length && clean.charCodeAt(length - 1 - pad) === 0x3d) pad += 1;
  const data = length - pad;
  for (let index = 0; index < data; index += 1) {
    const code = clean.charCodeAt(index);
    if (code > 127 || (BASE64_VALUE[code] as number) < 0) return null;
  }
  if (pad === 0) return clean;
  const last = BASE64_VALUE[clean.charCodeAt(data - 1)] as number;
  return (pad === 1 ? last & 3 : last & 15) === 0 ? clean : null;
}
const base64Codec = Object.freeze({
  id: 'base64Binary',
  rootKind: 'base64',
  parse(text) {
    const canonical = canonicalBase64(text);
    return canonical === null ? null : hit(canonical, { binary: new Uint8Array(Buffer.from(canonical, 'base64')) });
  },
  format: (value) => (typeof value === 'string' ? canonicalBase64(value) : null),
  schema: (direction) => (direction === 'input' ? { type: 'string', format: 'xsd-base64-xml' } : { type: 'string', pattern: BASE64_OUTPUT_PATTERN, format: 'xsd-base64', description: BASE64_OUTPUT_NOTE }),
} satisfies Codec);

/** hexBinary: после collapse допустимо чётное число hex-цифр, включая пустое значение. */
function hexLexical(text: string): string | null {
  const lexical = collapse(text);
  return lexical.length % 2 === 0 && !/[^0-9a-fA-F]/.test(lexical) ? lexical : null;
}

const hexCodec = Object.freeze({
  id: 'hexBinary',
  rootKind: 'scalar',
  parse(text) {
    const lexical = hexLexical(text);
    return lexical === null ? null : hit(lexical, { binary: new Uint8Array(Buffer.from(lexical, 'hex')) });
  },
  format: (value) => (typeof value === 'string' ? hexLexical(value) : null),
  schema: (direction) => ({ type: 'string', pattern: direction === 'input' ? `^${WS}[0-9a-fA-F]*${WS}$` : '^[0-9a-fA-F]*$' }),
} satisfies Codec);

const guidCodec = Object.freeze({
  id: 'guid',
  rootKind: 'scalar',
  parse: (text) => (GUID_LEXICAL.test(text) ? hit(text) : null),
  format: (value) => (typeof value === 'string' && GUID_LEXICAL.test(value) ? value : null),
  schema: () => ({ type: 'string', pattern: PATTERN.guid }),
} satisfies Codec);

const BUILTIN = new Map<string, Codec>([
  [`${XS}\u0000string`, stringCodec],
  [`${XS}\u0000boolean`, booleanCodec],
  [`${XS}\u0000dateTime`, dateTimeCodec],
  [`${XS}\u0000date`, dateCodec],
  [`${XS}\u0000decimal`, decimalCodec],
  [`${XS}\u0000base64Binary`, base64Codec],
  [`${XS}\u0000hexBinary`, hexCodec],
  [`${XS}\u0000int`, integerCodec('int', -(2n ** 31n), 2n ** 31n - 1n, false)],
  [`${XS}\u0000short`, integerCodec('short', -(2n ** 15n), 2n ** 15n - 1n, false)],
  [`${XS}\u0000byte`, integerCodec('byte', -128n, 127n, false)],
  [`${XS}\u0000long`, integerCodec('long', -(2n ** 63n), 2n ** 63n - 1n, true)],
  [`${XS}\u0000unsignedByte`, integerCodec('unsignedByte', 0n, 255n, false)],
  [`${XS}\u0000unsignedShort`, integerCodec('unsignedShort', 0n, 65535n, false)],
  [`${XS}\u0000unsignedInt`, integerCodec('unsignedInt', 0n, 2n ** 32n - 1n, false)],
  [`${XS}\u0000unsignedLong`, integerCodec('unsignedLong', 0n, 2n ** 64n - 1n, true)],
  [`${MS}\u0000guid`, guidCodec],
]);

/** Кодек встроенного типа по QName (xs:* и Microsoft guid) либо `undefined`. */
export function builtinCodec(name: QName): Codec | undefined {
  return BUILTIN.get(`${name.uri}\u0000${name.local}`);
}

/** У неограниченного целого значим только знак; большие строки не преобразуются в число. */
function integerSign(text: string): -1 | 0 | 1 | null {
  const lexical = INTEGER_LEXICAL.exec(text);
  if (lexical === null) return null;
  if (!/[1-9]/.test(lexical[2] as string)) return 0;
  return lexical[1] === '-' ? -1 : 1;
}

/** language: первая часть из ASCII-букв, остальные из букв/цифр, каждая длиной 1–8. */
function isLanguage(text: string): boolean {
  let length = 0;
  let first = true;
  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index);
    if (code === 45) {
      if (length === 0) return false;
      length = 0;
      first = false;
    } else {
      const letter = (code >= 65 && code <= 90) || (code >= 97 && code <= 122);
      if (!letter && (first || code < 48 || code > 57)) return false;
      length += 1;
      if (length > 8) return false;
    }
  }
  return length > 0;
}

const NAME_EXTRA = /^[.\-0-9\u00B7\u0300-\u036F\u203F-\u2040]$/u;

/** XML Name/NCName/NMTOKEN; регулярные выражения применяются к одному символу. */
function isXmlName(text: string, colon: boolean, requireStart: boolean): boolean {
  if (text === '') return false;
  for (const char of text) {
    if (!XML_NCNAME.test(char) && !(colon && char === ':') && (requireStart || !NAME_EXTRA.test(char))) return false;
    requireStart = false;
  }
  return true;
}

const isNCName = (text: string): boolean => isXmlName(text, false, true);
const EXPLICIT_RULES = Object.freeze(new Map<string, (text: string) => boolean>([
  ['integer', (text) => integerSign(text) !== null],
  ['nonNegativeInteger', (text) => { const sign = integerSign(text); return sign === 0 || sign === 1; }],
  ['positiveInteger', (text) => integerSign(text) === 1],
  ['nonPositiveInteger', (text) => { const sign = integerSign(text); return sign === 0 || sign === -1; }],
  ['negativeInteger', (text) => integerSign(text) === -1],
  ['normalizedString', hasChars],
  ['token', hasChars],
  ['language', isLanguage],
  ['Name', (text) => isXmlName(text, true, true)],
  ['NMTOKEN', (text) => isXmlName(text, true, false)],
  ['NCName', isNCName],
  ['ID', isNCName],
  ['IDREF', isNCName],
  ['ENTITY', isNCName],
]));

export const hasExplicitLexicalRule = (name: QName): boolean => name.uri === XS && EXPLICIT_RULES.has(name.local);

/** Без собственного кодека, перечисления WSDL или явного правила тип не поддержан. */
export function acceptsExplicitLexical(name: QName, text: string, codec: Codec | undefined = builtinCodec(name), enumeration?: readonly string[]): boolean {
  if (codec !== undefined) return codec.parse(text) !== null;   // встроенные кодеки уже применяют свой whiteSpace
  if (enumeration !== undefined) return enumeration.includes(text);
  return name.uri === XS && EXPLICIT_RULES.get(name.local)?.(normalizeExplicitWhitespace(name, text)) === true;
}

/** Кодек перечисления поверх xs:string: значение — ровно одно из объявленных. */
export function enumerationCodec(values: readonly string[]): Codec {
  const allowed = new Set(values);
  return Object.freeze({
    id: 'enumeration',
    rootKind: 'scalar',
    parse: (text) => (allowed.has(text) ? hit(text) : null),
    format: (value) => (typeof value === 'string' && allowed.has(value) ? value : null),
    schema: () => ({ type: 'string', enum: [...values] }),
  } satisfies Codec);
}
