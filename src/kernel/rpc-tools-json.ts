// Вспомогательный файл модуля rpc-tools: строгий разбор JSON-текста результата инструмента и сравнение с structuredContent.
// Экспорты: parseJsonStrict, jsonEquals, assertJsonTree.
// Потребляет: ничего. `content.text` с иным ФОРМАТИРОВАНИЕМ (пробелы, переводы строк, порядок ключей, escape, запись числа), но тем же JSON-значением принимается; повтор ключа (JSON.parse молча оставляет последний),
// иное значение, одиночный суррогат и любой дефект грамматики — нет. Разбор и сравнение ИТЕРАТИВНЫ (явный стек): глубина вложенности не зависит от стека вызовов и не имеет отдельного числового потолка —
// ресурсы ограничивает вызывающий объёмом текста (не больше предела кадра) ДО разбора. Числа сравниваются ТОЧНО: токен приводится к нормализованной паре (знак, цифры без ведущих/хвостовых нулей, десятичный
// порядок) и сопоставляется с канонической записью числа из structuredContent без округления (1, 1.0, 1e0, 10e-1 равны; 1.00000000000000001, 1e-400 и 9007199254740993 — нет). Копия разбора config-file-json.ts
// неизбежна: граф ядра не связывает config и rpc-tools.
// Известное ограничение (проектное решение): перечисление ключей объекта (Reflect.ownKeys) линейно и выполняется однократно для объекта, который уже находится в памяти и ограничен бюджетом исполнителя операций;
// бюджет байтов отсекает объект после первых же ключей сверх текста, но сам список ключей строится целиком (дескрипторы значений до превышения бюджета не запрашиваются).

/** Число промежуточного дерева: знак, значащие цифры и десятичный порядок (см. `normalizeNumber`). */
export interface NumberNode { readonly k: 'n'; readonly neg: boolean; readonly digits: string; readonly exp: number }
/** Объект и массив промежуточного дерева: пополняются при разборе (ключи объекта — в порядке появления). */
export interface ObjectNode { readonly k: 'o'; readonly m: Map<string, JsonNode> }
export interface ArrayNode { readonly k: 'a'; readonly v: JsonNode[] }
/** Промежуточное дерево разбора: контейнеры и числа — узлы, прочее — как есть. */
export type JsonNode = ObjectNode | ArrayNode | NumberNode | string | boolean | null;
/** Открытый контейнер на стеке разбора: `phase` — что ожидается дальше, `key` — ключ значения, разбираемого сейчас (только у объекта). */
interface Frame { readonly node: ObjectNode | ArrayNode; phase: 'first' | 'next' | 'value'; key: string | null }

const OPENED = Symbol('opened');
const NUMBER = /(-?)(0|[1-9][0-9]*)(?:\.([0-9]+))?(?:[eE]([+-]?[0-9]+))?/y;
const ESCAPES: Readonly<Record<string, string>> = { '"': '"', '\\': '\\', '/': '/', b: '\b', f: '\f', n: '\n', r: '\r', t: '\t' };
const MAX_NUMBER_TOKEN = 128;
const MAX_EXPONENT_DIGITS = 7;
// Явная подпись `never`: по ней вызовы отказа сужают типы после проверки.
const bad: () => never = () => { throw new SyntaxError('rpc-tools: недопустимый JSON'); };

/** Нормализованная пара числа: `{digits, exp}` — значение = целое `digits` × 10^exp без ведущих и хвостовых нулей в `digits`; ноль — `digits === ''`. */
function normalizeNumber(int: string, frac: string | undefined, exponent: string): { digits: string; exp: number } {
  if (exponent.replace(/^[+-]/, '').length > MAX_EXPONENT_DIGITS) bad();             // чрезмерный порядок — отказ (экспонента в длинную строку нулей не разворачивается)
  let digits = (int + (frac ?? '')).replace(/^0+/, '');
  let exp = Number(exponent === '' ? 0 : exponent) - (frac ?? '').length;
  const trimmed = digits.replace(/0+$/, '');
  exp += digits.length - trimmed.length;
  digits = trimmed;
  return digits === '' ? { digits: '', exp: 0 } : { digits, exp };
}
const numberToken = (neg: string, int: string, frac: string | undefined, exponent: string): NumberNode => ({ k: 'n', neg: neg === '-', ...normalizeNumber(int, frac, exponent) });

/** Разбор строго по RFC 8259 в промежуточное дерево: `{k:'o', m:Map}`, `{k:'a', v:[]}`, `{k:'n', neg, digits, exp}`, строки, boolean, null. Повтор ключа и любой дефект — SyntaxError. */
export function parseJsonStrict(text: string): JsonNode {
  let at = 0, root!: JsonNode, done = false;   // `!`: `root` задаёт `attach`, когда закрыт корневой элемент (цикл идёт до `done`)
  const stack: Frame[] = [];
  const skip = () => { while (at < text.length && ' \t\n\r'.includes(text[at]!)) at++; };   // `!`: `at < text.length` проверено
  const expect = (char: string) => { if (text[at] !== char) bad(); at++; };
  const string = (): string => {
    expect('"');
    let out = '';
    for (;;) {
      const char = text[at++];
      if (char === undefined || char < ' ') bad();
      if (char === '"') return out.isWellFormed() ? out : bad();
      if (char !== '\\') { out += char; continue; }
      // `!`: после обратной косой черты в конце текста значение — `undefined`; он не равен 'u' и не является ключом `ESCAPES` (`hasOwn` приводит его к строке) → `bad()`, как и без `!`.
      const next = text[at++]!;
      if (next === 'u') {
        const hex = text.slice(at, at + 4);
        if (!/^[0-9a-fA-F]{4}$/.test(hex)) bad();
        out += String.fromCharCode(Number.parseInt(hex, 16));
        at += 4;
      } else if (Object.hasOwn(ESCAPES, next)) out += ESCAPES[next]; else bad();
    }
  };
  const attach = (value: JsonNode): void => {
    if (stack.length === 0) { root = value; done = true; return; }
    const parent = stack[stack.length - 1]!;   // `!`: стек непуст
    // `!`: у открытого объекта ключ задан перед разбором значения (ветвь `phase: 'value'`).
    if (parent.node.k === 'a') parent.node.v.push(value); else parent.node.m.set(parent.key!, value);
    parent.phase = 'next';
  };
  const scalarOrOpen = (): JsonNode | typeof OPENED => {
    const char = text[at];
    if (char === '{') { at++; stack.push({ node: { k: 'o', m: new Map() }, phase: 'first', key: null }); return OPENED; }
    if (char === '[') { at++; stack.push({ node: { k: 'a', v: [] }, phase: 'first', key: null }); return OPENED; }
    if (char === '"') return string();
    for (const [word, result] of [['true', true], ['false', false], ['null', null]] as const) if (text.startsWith(word, at)) { at += word.length; return result; }
    NUMBER.lastIndex = at;
    const match = NUMBER.exec(text);
    if (match === null || match[0].length > MAX_NUMBER_TOKEN) bad();
    at += match[0].length;
    return numberToken(match[1]!, match[2]!, match[3], match[4] ?? '');   // `!`: группы 1 (знак, возможно пустой) и 2 (целая часть) участвуют в любом совпадении
  };
  while (!done) {
    skip();
    const top = stack[stack.length - 1];
    let value: JsonNode | typeof OPENED;
    if (top === undefined) value = scalarOrOpen();
    else {
      const isArray = top.node.k === 'a';
      const close = isArray ? ']' : '}';
      if (top.phase === 'next') {
        if (text[at] === ',') { at++; top.phase = 'value'; continue; }
        if (text[at] !== close) bad();
        at++; attach(stack.pop()!.node);   // `!`: `top` — вершина стека, он непуст
        continue;
      }
      if (top.phase === 'first' && text[at] === close) { at++; attach(stack.pop()!.node); continue; }   // `!`: `top` — вершина стека, он непуст
      if (!isArray) {
        const key = string();
        if (top.node.m.has(key)) bad();
        skip(); expect(':'); skip();
        top.key = key;
      }
      value = scalarOrOpen();
    }
    if (value !== OPENED) attach(value);
  }
  skip();
  if (at !== text.length) bad();
  return root;
}

/** Каноническая запись числа JS (`String`) как нормализованная пара — то, что видит клиент в structuredContent. */
function canonicalNumber(value: number): NumberNode {
  const match = /^(-?)(0|[1-9][0-9]*)(?:\.([0-9]+))?(?:e([+-]?[0-9]+))?$/.exec(String(value));
  return match === null ? bad() : numberToken(match[1]!, match[2]!, match[3], match[4] ?? '');   // `!`: группы 1 (знак, возможно пустой) и 2 (целая часть) участвуют в любом совпадении
}
const isPlainObject = (value: unknown): value is { readonly [key: string]: unknown } => value !== null && typeof value === 'object' && !Array.isArray(value);

/** Дерево из разбора равно JSON-значению `value` (точные числа, ключи объектов без учёта порядка). Итеративно. */
export function jsonEquals(parsed: JsonNode, value: unknown): boolean {
  const stack: [JsonNode, unknown][] = [[parsed, value]];
  while (stack.length > 0) {
    const [p, v] = stack.pop()!;   // `!`: `stack.length > 0` проверено
    if (p === null || typeof p !== 'object') { if (p !== v) return false; continue; }
    if (p.k === 'n') {
      if (typeof v !== 'number' || !Number.isFinite(v)) return false;
      const c = canonicalNumber(v);
      if (p.digits !== c.digits || p.exp !== c.exp || (p.digits !== '' && p.neg !== c.neg)) return false;
    } else if (p.k === 'a') {
      if (!Array.isArray(v) || v.length !== p.v.length) return false;
      p.v.forEach((item, i) => stack.push([item, v[i]]));
    } else {
      if (!isPlainObject(v) || Object.keys(v).length !== p.m.size) return false;
      for (const [key, item] of p.m) { if (!Object.hasOwn(v, key)) return false; stack.push([item, v[key]]); }
    }
  }
  return true;
}

/** Есть ли `toJSON` в цепочке прототипов (по дескрипторам, БЕЗ вызова геттеров): любое такое свойство — хук сериализации, отказ. */
function inheritedHook(proto: object | null): boolean {
  for (let p = proto; p !== null; p = Object.getPrototypeOf(p)) if (Object.getOwnPropertyDescriptor(p, 'toJSON') !== undefined) return true;
  return false;
}

/**
 * Единая проверка дерева результата (канонический и форматированный пути). Допустимы ТОЛЬКО обычные JSON-значения: строки, конечные числа, boolean, null, массивы (прототип Array.prototype) и объекты
 * (прототип Object.prototype или null). Всё проверяется по ДЕСКРИПТОРАМ (getOwnPropertyDescriptor / Reflect.ownKeys) ДО чтения значений — ни один геттер не вызывается (в том числе `toJSON` и индексы массива):
 * свойство-аксессор (перечислимое или нет), скрытое (неперечислимое) собственное свойство с данными, ключ-символ, унаследованный индекс/дырка массива, лишнее собственное свойство массива и функция
 * `toJSON` (собственная или унаследованная) — единообразный отказ. Принимаются объекты без прототипа и `{toJSON:'строка'}`/`{toJSON:null}` как данные.
 * Бюджет `budget` — число БАЙТОВ текста; списываются нижние границы фактической компактной записи: null/true/false — 4/4/5, число — 1, строка — UTF-8 байты+2, ключ — байты+3 (кавычки и двоеточие),
 * контейнер — 2 скобки и ФАКТИЧЕСКИЕ запятые (n−1); значение оплачивается один раз — при посещении. До помещения детей в стек проверяется только минимум для n значений (n байт), поэтому огромный
 * массив или объект отвергается, не будучи обойдённым. Итеративно. Нарушение — SyntaxError.
 */
export function assertJsonTree(value: unknown, budget: number): void {
  let used = 0;
  const spend = (amount: number): void => { used += amount; if (used > budget) bad(); };
  const need = (minimum: number): void => { if (used + minimum > budget) bad(); };
  const stack: unknown[] = [value];
  while (stack.length > 0) {
    const v = stack.pop();
    if (typeof v === 'string') { need(v.length + 2); const bytes = Buffer.byteLength(v, 'utf8'); if (!v.isWellFormed()) bad(); spend(bytes + 2); continue; }
    if (typeof v === 'number') { if (!Number.isFinite(v)) bad(); spend(1); continue; }
    if (typeof v === 'boolean') { spend(v ? 4 : 5); continue; }
    if (v === null) { spend(4); continue; }
    if (typeof v !== 'object') bad();
    if (Array.isArray(v)) {
      if (Object.getPrototypeOf(v) !== Array.prototype || inheritedHook(Array.prototype)) bad();
      const lengthDescriptor = Object.getOwnPropertyDescriptor(v, 'length');
      const n: number = lengthDescriptor !== undefined && 'value' in lengthDescriptor ? lengthDescriptor.value : bad();
      spend(2 + Math.max(0, n - 1));                                    // скобки и фактические запятые
      need(n);                                                          // минимум для n значений — ДО чтения и помещения элементов
      const items: unknown[] = [];
      for (let i = 0; i < n; i++) {
        const descriptor = Object.getOwnPropertyDescriptor(v, String(i));
        if (descriptor === undefined || !('value' in descriptor) || descriptor.enumerable !== true) bad();   // дырка/унаследованный индекс, аксессор, скрытый элемент
        items.push(descriptor.value);
      }
      if (Reflect.ownKeys(v).length !== n + 1) bad();                   // только индексы и length: лишние свойства и символы — отказ
      for (let i = n - 1; i >= 0; i--) stack.push(items[i]);
      continue;
    }
    const proto = Object.getPrototypeOf(v);
    if ((proto !== Object.prototype && proto !== null) || inheritedHook(proto)) bad();
    spend(2);
    let first = true;
    const keys = Reflect.ownKeys(v);
    for (const key of keys) {
      if (typeof key !== 'string') bad();                               // ключ-символ
      need(key.length + 3 + (first ? 0 : 1) + 1);                       // дешёвый отсев по длине и минимум значения — до дескриптора
      const descriptor = Object.getOwnPropertyDescriptor(v, key);
      if (descriptor === undefined || !('value' in descriptor) || descriptor.enumerable !== true) bad();      // аксессор и скрытое свойство — отказ
      if (key === 'toJSON' && typeof descriptor.value === 'function') bad();
      if (!key.isWellFormed()) bad();
      spend(Buffer.byteLength(key, 'utf8') + 3 + (first ? 0 : 1));       // ключ, кавычки, двоеточие и фактическая запятая
      first = false;
      stack.push(descriptor.value);
    }
  }
}