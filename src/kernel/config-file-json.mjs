// Вспомогательный файл модуля config-file: строгий разбор JSON с обнаружением дублей ключей.
// Экспорты: parseStrictJson.
// Потребляет: errors.mjs (LaunchRefusal). Ввода-вывода нет. Дубли ключей обнаруживаются ДО потери при разборе (стандартный JSON.parse оставляет последнее значение молча):
// ключи сравниваются после декодирования escape-последовательностей, поэтому "a" и "\u0061" — один ключ. Грамматика RFC 8259; глубина вложенности ограничена.
// Одиночные суррогаты после декодирования отвергаются. Ошибка — LaunchRefusal с кодом и флагом config, без фрагментов файла.

import { LaunchRefusal } from './errors.mjs';

const MAX_DEPTH = 64;
const NUMBER_RE = /-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?/y;
const ESCAPES = Object.freeze({ '"': '"', '\\': '\\', '/': '/', b: '\b', f: '\f', n: '\n', r: '\r', t: '\t' });
const fail = (code) => { throw new LaunchRefusal({ code, flag: 'config' }); };
const bad = () => fail('config_invalid_json');

export function parseStrictJson(text) {
  let at = 0;
  const skip = () => { while (at < text.length && ' \t\n\r'.includes(text[at])) at++; };
  const expect = (char) => { if (text[at] !== char) bad(); at++; };

  function string() {
    expect('"');
    let out = '';
    for (;;) {
      if (at >= text.length) bad();
      const char = text[at++];
      if (char === '"') break;
      if (char < ' ') bad();
      if (char !== '\\') { out += char; continue; }
      const next = text[at++];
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

  function object(depth) {
    expect('{');
    const result = {}, seen = new Set();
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

  function array(depth) {
    expect('[');
    const result = [];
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

  function literal(word, result) {
    if (!text.startsWith(word, at)) bad();
    at += word.length;
    return result;
  }

  function number() {
    NUMBER_RE.lastIndex = at;
    const match = NUMBER_RE.exec(text);
    if (match === null) bad();
    at += match[0].length;
    const parsed = Number(match[0]);
    if (!Number.isFinite(parsed)) bad();
    return parsed;
  }

  function value(depth) {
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
