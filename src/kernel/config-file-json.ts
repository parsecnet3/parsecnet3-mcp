// Вспомогательный файл модуля config-file: строгий разбор JSON с обнаружением дублей ключей.
// Экспорты: parseStrictJson.
// Потребляет: errors.ts (LaunchRefusal). Ввода-вывода нет. Дубли ключей обнаруживаются ДО потери при разборе (стандартный JSON.parse оставляет последнее значение молча):
// ключи сравниваются после декодирования escape-последовательностей, поэтому "a" и "\u0061" — один ключ. Грамматика RFC 8259; глубина вложенности ограничена.
// Одиночные суррогаты после декодирования отвергаются. Ошибка — LaunchRefusal с кодом и флагом config, без фрагментов файла.

import type { LaunchRefusalCode } from '../../contracts/kernel.d.mts';
import { LaunchRefusal } from './errors.ts';

/** Результат разбора: обычные изменяемые JSON-значения (объекты с собственными ключами, в том числе `__proto__`, как данные). */
export type ParsedJson = null | boolean | number | string | ParsedJson[] | { [key: string]: ParsedJson };

const MAX_DEPTH = 64;
const NUMBER_RE = /-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?/y;
const ESCAPES: Readonly<Record<string, string>> = Object.freeze({ '"': '"', '\\': '\\', '/': '/', b: '\b', f: '\f', n: '\n', r: '\r', t: '\t' });
// Явная подпись `never`: по ней вызовы отказа сужают типы после проверки.
const fail: (code: LaunchRefusalCode) => never = (code) => { throw new LaunchRefusal({ code, flag: 'config' }); };
const bad: () => never = () => fail('config_invalid_json');

export function parseStrictJson(text: string): ParsedJson {
  let at = 0;
  const skip = () => { while (at < text.length && ' \t\n\r'.includes(text[at]!)) at++; };   // `!`: `at < text.length` проверено
  const expect = (char: string) => { if (text[at] !== char) bad(); at++; };

  function string(): string {
    expect('"');
    let out = '';
    for (;;) {
      if (at >= text.length) bad();
      const char = text[at++]!;   // `!`: `at < text.length` проверено строкой выше
      if (char === '"') break;
      if (char < ' ') bad();
      if (char !== '\\') { out += char; continue; }
      // `!`: после обратной косой черты в конце текста значение — `undefined`; он не равен 'u' и не является ключом `ESCAPES` (`hasOwn` приводит его к строке) → `bad()`, как и без `!`.
      const next = text[at++]!;
      if (next === 'u') {
        const hex = text.slice(at, at + 4);
        if (!/^[0-9a-fA-F]{4}$/.test(hex)) bad();
        out += String.fromCharCode(Number.parseInt(hex, 16));
        at += 4;
      } else if (Object.hasOwn(ESCAPES, next)) out += ESCAPES[next];
      else bad();
    }
    if (!out.isWellFormed()) bad();
    return out;
  }

  function object(depth: number): { [key: string]: ParsedJson } {
    expect('{');
    const result: { [key: string]: ParsedJson } = {}, seen = new Set<string>();
    skip();
    if (text[at] === '}') { at++; return result; }
    for (;;) {
      skip();
      const key = string();
      if (seen.has(key)) fail('config_duplicate_key');
      seen.add(key);
      skip(); expect(':'); skip();
      Object.defineProperty(result, key, { value: value(depth + 1), enumerable: true, writable: true, configurable: true });
      skip();
      if (text[at] === ',') { at++; continue; }
      expect('}');
      return result;
    }
  }

  function array(depth: number): ParsedJson[] {
    expect('[');
    const result: ParsedJson[] = [];
    skip();
    if (text[at] === ']') { at++; return result; }
    for (;;) {
      skip();
      result.push(value(depth + 1));
      skip();
      if (text[at] === ',') { at++; continue; }
      expect(']');
      return result;
    }
  }

  function literal<T extends boolean | null>(word: string, result: T): T {
    if (!text.startsWith(word, at)) bad();
    at += word.length;
    return result;
  }

  function number(): number {
    NUMBER_RE.lastIndex = at;
    const match = NUMBER_RE.exec(text);
    if (match === null) bad();
    at += match[0].length;
    const parsed = Number(match[0]);
    if (!Number.isFinite(parsed)) bad();
    return parsed;
  }

  function value(depth: number): ParsedJson {
    if (depth > MAX_DEPTH) bad();
    const char = text[at];
    if (char === '{') return object(depth);
    if (char === '[') return array(depth);
    if (char === '"') return string();
    if (char === 't') return literal('true', true);
    if (char === 'f') return literal('false', false);
    if (char === 'n') return literal('null', null);
    return number();
  }

  skip();
  const root = value(0);
  skip();
  if (at !== text.length) bad();
  return root;
}
