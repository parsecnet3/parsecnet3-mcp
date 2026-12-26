// Вспомогательный модуль schema.mjs: проверка схем и валидатор значений (JSON Schema 2020-12, ограниченное подмножество). Не экспортируется из index.mjs.
// Экспорты: assertSchemaShape, validateAgainst.
// Потребляет: ничего (лист). Разрешены только перечисленные ключевые слова и локальные `#/$defs/<имя>`; удалённых ссылок и неизвестных ключей нет; рекурсия ограничена глубиной данных и общим счётчиком шагов.
// Исчерпание любого предела — отказ: возвращается проблема `budget_*`, а не пустой список. Путь проблемы строится только по схеме (объявленные имена, индексы массива, `*` для произвольных ключей) и не содержит клиентских ключей и значений.

const TYPES = new Set(['object', 'array', 'string', 'integer', 'number', 'boolean', 'null']);
const ANNOTATIONS = ['title', 'description', '$comment'];
const KEYWORDS = new Set([...ANNOTATIONS, '$schema', '$defs', '$ref', 'type', 'enum', 'const', 'properties', 'required', 'additionalProperties', 'items', 'minItems', 'maxItems', 'uniqueItems',
  'minLength', 'maxLength', 'pattern', 'format', 'minimum', 'maximum', 'oneOf']);
/** Форматы-утверждения, реализованные линейно в валидаторе (без регулярных выражений над значением): base64 XSD — строгая лексика, вариант -xml допускает XML-пробелы. */
const FORMATS = new Set(['xsd-base64', 'xsd-base64-xml']);
const DIALECT = 'https://json-schema.org/draft/2020-12/schema';
const MAX_SCHEMA_DEPTH = 64;
const MAX_SCHEMA_NODES = 200000;
const MAX_PATTERN = 512;
const REF = /^#\/\$defs\/([^/]+)$/;

const bad = (text) => new TypeError(`assertSchema: ${text}`);
const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
/** Значение JSON: объект без прототипа либо обычный; Date, Map и экземпляры классов — не JSON. */
const isPlain = (value) => isObject(value) && (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null);
const isCount = (value) => Number.isSafeInteger(value) && value >= 0;
const unescapePointer = (text) => text.replace(/~1/g, '/').replace(/~0/g, '~');

// ───── проверка формы схемы ─────
function checkJson(value, depth, state) {
  state.nodes += 1;
  if (state.nodes > MAX_SCHEMA_NODES || depth > MAX_SCHEMA_DEPTH) throw bad('схема слишком велика или глубока');
  if (value === null || ['string', 'boolean'].includes(typeof value) || (typeof value === 'number' && Number.isFinite(value))) return;
  if (Array.isArray(value)) value.forEach((item) => checkJson(item, depth + 1, state));
  else if (isObject(value)) Object.values(value).forEach((item) => checkJson(item, depth + 1, state));
  else throw bad('значение не является JSON');
}

function checkType(type) {
  const list = Array.isArray(type) ? type : [type];
  if (list.length === 0 || new Set(list).size !== list.length || !list.every((name) => TYPES.has(name))) throw bad('type');
}

function checkLimits(schema, low, high) {
  for (const key of [low, high]) if (schema[key] !== undefined && !isCount(schema[key])) throw bad(key);
  if (schema[low] !== undefined && schema[high] !== undefined && schema[low] > schema[high]) throw bad(`${low} > ${high}`);
}

/** Пользовательский pattern: компилируется, без обратных ссылок и lookaround и без вложенных неограниченных повторов (признак катастрофического возврата). */
function checkPattern(pattern) {
  try { new RegExp(pattern, 'u'); } catch { throw bad('pattern'); }
  const flat = pattern.replace(/\\./g, 'E').replace(/\[(?:[^\]\\]|\\.)*\]/g, 'C');
  if (/\(\?[=!<]|\\[1-9k]/.test(pattern) || /\([^()]*(?:[*+]|\{\d+,\d*\})[^()]*\)(?:[*+]|\{\d+,\d*\})/.test(flat)) throw bad('pattern — конструкция не поддержана');
}

function checkLeaf(schema) {
  if (schema.type !== undefined) checkType(schema.type);
  if (schema.enum !== undefined && (!Array.isArray(schema.enum) || schema.enum.length === 0)) throw bad('enum');
  for (const key of ['minimum', 'maximum']) if (schema[key] !== undefined && !Number.isFinite(schema[key])) throw bad(key);
  if (schema.uniqueItems !== undefined && typeof schema.uniqueItems !== 'boolean') throw bad('uniqueItems');
  checkLimits(schema, 'minItems', 'maxItems');
  checkLimits(schema, 'minLength', 'maxLength');
  if (schema.format !== undefined && !FORMATS.has(schema.format)) throw bad('format');
  if (schema.pattern !== undefined) {
    if (typeof schema.pattern !== 'string' || schema.pattern.length > MAX_PATTERN) throw bad('pattern');
    checkPattern(schema.pattern);
  }
  for (const key of ANNOTATIONS) if (schema[key] !== undefined && typeof schema[key] !== 'string') throw bad(key);
}

function checkNode(schema, root, depth, state) {
  state.nodes += 1;
  if (!isObject(schema) || depth > MAX_SCHEMA_DEPTH || state.nodes > MAX_SCHEMA_NODES) throw bad('подсхема');
  for (const key of Object.keys(schema)) if (!KEYWORDS.has(key)) throw bad(`неподдержанное ключевое слово ${key}`);
  if ((schema.$defs !== undefined || schema.$schema !== undefined) && schema !== root) throw bad('$defs и $schema допустимы только в корне');
  if (schema.$ref !== undefined) {
    const target = typeof schema.$ref === 'string' ? REF.exec(schema.$ref) : null;
    if (target === null || !Object.hasOwn(root.$defs ?? {}, unescapePointer(target[1]))) throw bad('$ref — только существующий #/$defs/<имя>');
    if (Object.keys(schema).some((key) => key !== '$ref' && !ANNOTATIONS.includes(key) && key !== '$defs' && key !== '$schema')) throw bad('$ref без соседних ключевых слов проверки');
  }
  checkLeaf(schema);
  for (const key of ['const', 'enum']) if (schema[key] !== undefined) checkJson(schema[key], 0, state);
  checkChildren(schema, root, depth, state);
}

function checkChildren(schema, root, depth, state) {
  if (schema.properties !== undefined) {
    if (!isObject(schema.properties)) throw bad('properties');
    Object.values(schema.properties).forEach((child) => checkNode(child, root, depth + 1, state));
  }
  if (schema.required !== undefined && (!Array.isArray(schema.required) || !schema.required.every((name) => typeof name === 'string') || new Set(schema.required).size !== schema.required.length)) throw bad('required');
  if (schema.additionalProperties !== undefined && typeof schema.additionalProperties !== 'boolean') checkNode(schema.additionalProperties, root, depth + 1, state);
  if (schema.items !== undefined) checkNode(schema.items, root, depth + 1, state);
  if (schema.oneOf !== undefined) {
    if (!Array.isArray(schema.oneOf) || schema.oneOf.length === 0) throw bad('oneOf');
    schema.oneOf.forEach((child) => checkNode(child, root, depth + 1, state));
  }
}

/** Ссылки того же места данных: сама ссылка и ветви oneOf без перехода через properties/items (по ним рекурсия ограничена данными). */
function sameLocationRefs(schema, out) {
  if (schema.$ref !== undefined) out.push(unescapePointer(REF.exec(schema.$ref)[1]));
  for (const branch of schema.oneOf ?? []) sameLocationRefs(branch, out);
  return out;
}

/** Поиск цикла в графе ссылок одного места данных — итеративный обход (глубина не зависит от стека V8). */
function checkCycles(root) {
  const defs = root.$defs ?? {};
  const edges = new Map(Object.entries(defs).map(([name, schema]) => [name, sameLocationRefs(schema, [])]));
  const state = new Map();
  for (const start of [...edges.keys(), ...sameLocationRefs({ ...root, $defs: undefined }, [])]) {
    if (state.get(start) === 'done') continue;
    const stack = [{ name: start, next: 0 }];
    state.set(start, 'active');
    while (stack.length > 0) {
      const top = stack[stack.length - 1];
      const targets = edges.get(top.name);
      if (top.next >= targets.length) {
        state.set(top.name, 'done');
        stack.pop();
        continue;
      }
      const target = targets[top.next];
      top.next += 1;
      if (state.get(target) === 'active') throw bad('циклическая ссылка без продвижения по данным');
      if (state.get(target) !== 'done') {
        state.set(target, 'active');
        stack.push({ name: target, next: 0 });
      }
    }
  }
}
/** Проверяет форму схемы: только разрешённые ключевые слова, локальные ссылки, пределы размера, отсутствие циклов без продвижения. */
export function assertSchemaShape(schema) {
  if (!isObject(schema)) throw bad('схема — объект');
  if (schema.$schema !== undefined && schema.$schema !== DIALECT) throw bad('$schema');
  const state = { nodes: 0 };
  if (schema.$defs !== undefined) {
    if (!isObject(schema.$defs)) throw bad('$defs');
    Object.values(schema.$defs).forEach((child) => checkNode(child, schema, 1, state));
  }
  checkNode(schema, schema, 0, state);
  checkCycles(schema);
}

// ───── валидатор ─────
class Exhausted extends Error {
  constructor(code, path) {
    super(code);
    this.issue = Object.freeze({ path, code });
  }
}

/** Признак несовпадения пробной ветви oneOf: проблемы пробы не накапливаются, проба прекращается на первой. */
const MISMATCH = Object.freeze({ mismatch: true });
const TRIAL = Object.freeze({ trial: true });
const MAX_REF_CHAIN = 64;

const escapeSegment = (segment) => String(segment).replace(/~/g, '~0').replace(/\//g, '~1');
const join = (path, segment) => `${path}/${escapeSegment(segment)}`;
const kindOf = (value) => (value === null ? 'null' : Array.isArray(value) ? 'array' : typeof value);

function matchesType(type, value) {
  const kind = kindOf(value);
  if (type === 'integer') return kind === 'number' && Number.isInteger(value);
  if (type === 'number') return kind === 'number' && Number.isFinite(value);
  return kind === type && (type !== 'object' || isPlain(value));
}

function step(state, path) {
  state.steps += 1;
  if (state.steps > state.budget.maxSteps) throw new Exhausted('budget_steps', path);
}

/** Глубокое равенство JSON: оба значения обязаны быть обычным JSON (Date, Map и классы не равны {}); глубина ограничена бюджетом. */
function equalJson(value, expected, state, path, depth) {
  step(state, path);
  if (depth > state.budget.maxDepth) throw new Exhausted('budget_depth', path);
  if (expected === null || typeof expected !== 'object') return value === expected;
  if (Array.isArray(expected)) return Array.isArray(value) && value.length === expected.length && expected.every((item, index) => equalJson(value[index], item, state, path, depth + 1));
  if (!isPlain(value) || !isPlain(expected)) return false;
  const keys = Object.keys(expected);
  return Object.keys(value).length === keys.length && keys.every((key) => Object.hasOwn(value, key) && equalJson(value[key], expected[key], state, path, depth + 1));
}

function push(sink, state, path, code) {
  if (sink === TRIAL) throw MISMATCH;
  if (sink === state.issues && sink.length >= state.budget.maxIssues) throw new Exhausted('budget_issues', path);
  sink.push(Object.freeze({ path, code }));
}

/** Итеративное разрешение цепочки локальных `$ref` с ограничением длины: отказ штатный и не зависит от стека V8. */
function deref(schema, state, path) {
  let current = schema;
  for (let hops = 0; current.$ref !== undefined; hops += 1) {
    if (hops >= MAX_REF_CHAIN) throw new Exhausted('budget_depth', path);
    step(state, path);
    current = state.root.$defs[unescapePointer(REF.exec(current.$ref)[1])];
  }
  return current;
}

// ───── проверка по ключевым словам ─────
const BASE64_VALUE = (() => {
  const table = new Int8Array(128).fill(-1);
  'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'.split('').forEach((char, index) => { table[char.charCodeAt(0)] = index; });
  return table;
})();

/** Лексика base64Binary XSD 1.0 линейным проходом: кратность 4, `=` только в конце (1–2), неиспользуемые биты нулевые; `lax` снимает XML-пробелы. */
function isBase64(value, lax) {
  const text = lax ? value.replace(/[ \t\n\r]+/g, '') : value;
  const { length } = text;
  if (length % 4 !== 0) return false;
  let pad = 0;
  while (pad < 2 && pad < length && text.charCodeAt(length - 1 - pad) === 0x3d) pad += 1;
  const data = length - pad;
  for (let index = 0; index < data; index += 1) {
    const code = text.charCodeAt(index);
    if (code > 127 || BASE64_VALUE[code] < 0) return false;
  }
  if (pad === 0) return true;
  const last = BASE64_VALUE[text.charCodeAt(data - 1)];
  return (pad === 1 ? last & 3 : last & 15) === 0;
}

function codePointLength(text) {
  let length = 0;
  for (let index = 0; index < text.length; index += 1) {
    const unit = text.charCodeAt(index);
    if (unit < 0xdc00 || unit > 0xdfff) length += 1;
  }
  return length;
}

function checkScalar(schema, value, path, depth, state, sink) {
  if (schema.type !== undefined && !(Array.isArray(schema.type) ? schema.type : [schema.type]).some((type) => matchesType(type, value))) push(sink, state, path, 'type');
  if (schema.const !== undefined && !equalJson(value, schema.const, state, path, depth)) push(sink, state, path, 'const');
  if (schema.enum !== undefined && !schema.enum.some((option) => equalJson(value, option, state, path, depth))) push(sink, state, path, 'enum');
  if (typeof value === 'string') checkString(schema, value, path, state, sink);
  if (typeof value === 'number') {
    if (schema.minimum !== undefined && value < schema.minimum) push(sink, state, path, 'minimum');
    if (schema.maximum !== undefined && value > schema.maximum) push(sink, state, path, 'maximum');
  }
}

function checkString(schema, value, path, state, sink) {
  if (schema.minLength !== undefined || schema.maxLength !== undefined) {
    const length = codePointLength(value);
    if (schema.minLength !== undefined && length < schema.minLength) push(sink, state, path, 'min_length');
    if (schema.maxLength !== undefined && length > schema.maxLength) push(sink, state, path, 'max_length');
  }
  if (schema.format !== undefined) {
    step(state, path);
    if (!isBase64(value, schema.format === 'xsd-base64-xml')) push(sink, state, path, 'pattern');
  }
  if (schema.pattern !== undefined) {
    step(state, path);
    if (!compiled(state, schema.pattern).test(value)) push(sink, state, path, 'pattern');
  }
}

function compiled(state, pattern) {
  if (!state.patterns.has(pattern)) state.patterns.set(pattern, new RegExp(pattern, 'u'));
  return state.patterns.get(pattern);
}

/** Каноническая запись для uniqueItems; не-JSON значения (Date, Map…) получают уникальный образ и никогда не совпадают. */
function canonical(value, state, path, depth) {
  step(state, path);
  if (depth > state.budget.maxDepth) throw new Exhausted('budget_depth', path);
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'undefined';
  if (Array.isArray(value)) return `[${value.map((item) => canonical(item, state, path, depth + 1)).join(',')}]`;
  if (!isPlain(value)) {
    state.opaque += 1;
    return `<opaque ${state.opaque}>`;
  }
  return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${canonical(value[key], state, path, depth + 1)}`).join(',')}}`;
}

function checkArray(schema, value, path, depth, state, sink, canHint) {
  if (schema.minItems !== undefined && value.length < schema.minItems) push(sink, state, path, 'min_items');
  if (schema.maxItems !== undefined && value.length > schema.maxItems) push(sink, state, path, 'max_items');
  if (schema.uniqueItems === true && new Set(value.map((item) => canonical(item, state, path, depth + 1))).size !== value.length) push(sink, state, path, 'unique_items');
  if (schema.items !== undefined) value.forEach((item, index) =>
    visit(schema.items, item, join(path, index), depth + 1, state, sink, canHint && schema.uniqueItems !== true));
}

function checkObject(schema, value, path, depth, state, sink, canHint) {
  const properties = schema.properties ?? {};
  const required = schema.required ?? [];
  for (const name of required) {
    step(state, path);
    if (!Object.hasOwn(value, name)) push(sink, state, join(path, name), 'required');
  }
  let extra = false;
  for (const key of Object.keys(value)) {
    step(state, path);
    if (Object.hasOwn(properties, key)) {
      const childPath = join(path, key);
      const item = value[key];
      const before = canHint && item === null ? sink.length : -1;
      const provedNull = visit(properties[key], item, childPath, depth + 1, state, sink, canHint);
      // Отмечаем ошибку типа либо отказ доказанного союза объектов у объявленного необязательного свойства.
      // Пробы oneOf, позиции массивов и динамические поля сюда не попадают.
      if (before >= 0 && sink.length === before + 1 && (sink[before].code === 'type' || sink[before] === provedNull)
          && sink[before].path === childPath && !required.includes(key)) state.omittableNullIssues.add(sink[before]);
    } else if (schema.additionalProperties === false) extra = true;
    else if (isObject(schema.additionalProperties)) visit(schema.additionalProperties, value[key], join(path, '*'), depth + 1, state, sink, false);
  }
  if (extra) push(sink, state, path, 'additional_property');
}

// ───── oneOf ─────
/**
 * Доказательство дискриминатора: все ветви — закрытые объекты (`type:"object"`, `additionalProperties:false`); у каждой помеченной ветви `$type` — уникальная строковая константа и обязателен;
 * ветвь без `$type` не более одной (закрытая базовая). Тогда значение проходит не более одной ветви, и выбор ветви по `$type` равносилен подсчёту. Иначе — `null` (обычный oneOf с подсчётом).
 */
function proof(schema, state, path) {
  if (state.proofs.has(schema)) return state.proofs.get(schema);
  const tagged = new Map();
  let base = null;
  let valid = true;
  for (const branch of schema.oneOf) {
    const resolved = deref(branch, state, path);
    const closed = resolved.type === 'object' && resolved.additionalProperties === false && isObject(resolved.properties);
    const tag = closed ? resolved.properties.$type : undefined;
    if (!closed) valid = false;
    else if (tag === undefined) {
      if (base !== null) valid = false;
      base = branch;
    } else if (typeof tag.const !== 'string' || tagged.has(tag.const) || !(resolved.required ?? []).includes('$type')) valid = false;
    else tagged.set(tag.const, branch);
    if (!valid) break;
  }
  const result = valid && tagged.size > 0 ? { tagged, base } : null;
  state.proofs.set(schema, result);
  return result;
}

function checkDiscriminated(found, value, path, depth, state, sink, canHint) {
  if (!isPlain(value)) {
    push(sink, state, path, 'one_of_none');
    // proof уже подтвердил, что каждая ветвь — закрытый объект; для null ветвь выбирать не нужно.
    return canHint && value === null ? sink.at(-1) : undefined;
  }
  if (Object.hasOwn(value, '$type')) {
    const branch = typeof value.$type === 'string' ? found.tagged.get(value.$type) : undefined;
    return branch === undefined ? push(sink, state, path, 'unknown_discriminator') : visit(branch, value, path, depth, state, sink, canHint);
  }
  return found.base === null ? push(sink, state, path, 'one_of_none') : visit(found.base, value, path, depth, state, sink, canHint);
}

/** Число прошедших ветвей определяется всегда; пробы не накапливают проблем (признак несовпадения), шаги общие. */
function countMatches(schema, value, path, depth, state) {
  let matched = 0;
  for (const branch of schema.oneOf) {
    try {
      visit(branch, value, path, depth, state, TRIAL, false);
      matched += 1;
    } catch (error) {
      if (error !== MISMATCH) throw error;
    }
    if (matched > 1) break;
  }
  return matched;
}

function checkOneOf(schema, value, path, depth, state, sink, canHint) {
  const found = proof(schema, state, path);
  if (found !== null) return checkDiscriminated(found, value, path, depth, state, sink, canHint);
  const matched = countMatches(schema, value, path, depth, state);
  if (matched === 0) push(sink, state, path, 'one_of_none');
  else if (matched > 1) push(sink, state, path, 'one_of_many');
  return undefined;
}

function visit(schema, value, path, depth, state, sink, canHint) {
  step(state, path);
  if (depth > state.budget.maxDepth) throw new Exhausted('budget_depth', path);
  const target = deref(schema, state, path);
  checkScalar(target, value, path, depth, state, sink);
  // Общие ограничения на весь контейнер могут сделать пропуск неверным советом, даже когда его поле необязательно.
  const hint = canHint && target.const === undefined && target.enum === undefined;
  const directHint = hint && target.oneOf === undefined;
  if (Array.isArray(value)) checkArray(target, value, path, depth, state, sink, directHint);
  else if (isObject(value)) checkObject(target, value, path, depth, state, sink, directHint);
  if (target.oneOf !== undefined) return checkOneOf(target, value, path, depth, state, sink, hint &&
    target.properties === undefined && target.required === undefined && target.additionalProperties === undefined);
  return undefined;
}

function checkBudget(budget) {
  const valid = budget !== null && typeof budget === 'object' && [budget.maxIssues, budget.maxDepth, budget.maxSteps].every((limit) => Number.isSafeInteger(limit) && limit >= 1);
  if (!valid) throw new TypeError('validateJson: бюджет {maxIssues, maxDepth, maxSteps} — положительные целые');
}

/** Значение против проверенной схемы: список проблем (пустой — значение допустимо); исчерпание предела — проблема `budget_issues|budget_depth|budget_steps`. */
export function validateAgainst(schema, value, budget, omittableNullIssues) {
  checkBudget(budget);
  const state = { root: schema, budget, steps: 0, issues: [], proofs: new Map(), patterns: new Map(), opaque: 0, omittableNullIssues };
  try {
    visit(schema, value, '', 0, state, state.issues, omittableNullIssues !== undefined);
  } catch (error) {
    if (!(error instanceof Exhausted)) throw error;
    return Object.freeze([...state.issues, error.issue]);
  }
  return Object.freeze(state.issues);
}
