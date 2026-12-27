// Минимальный валидатор подмножества JSON Schema (2020-12), достаточный для схем инструментов.
// Значения аргументов в сообщениях об ошибках НЕ отражаются: только путь по схеме и ограничения из самой схемы.

/** Имена типов подмножества. */
export type SchemaType = 'object' | 'array' | 'string' | 'integer' | 'number' | 'boolean' | 'null';
/**
 * Узел схемы в том виде, как его читает `validate`. Форму гарантирует `assertValidSchema` (только известные ключевые слова и корректные типы значений) — схемы инструментов проходят её при сборке.
 */
export interface SchemaNode {
  readonly type?: SchemaType | readonly SchemaType[];
  readonly properties?: { readonly [key: string]: SchemaNode };
  readonly required?: readonly string[];
  readonly additionalProperties?: boolean;
  readonly items?: SchemaNode;
  readonly enum?: readonly unknown[];
  readonly const?: unknown;
  readonly minimum?: number;
  readonly maximum?: number;
  readonly minLength?: number;
  readonly maxLength?: number;
  readonly pattern?: string;
  readonly minItems?: number;
  readonly maxItems?: number;
  readonly minProperties?: number;
  readonly maxProperties?: number;
  readonly dependentRequired?: { readonly [key: string]: readonly string[] };
  readonly description?: string;
  readonly title?: string;
  readonly default?: unknown;
  readonly examples?: readonly unknown[];
}
/** Код нарушения схемы. */
export type SchemaErrorCode = 'depth' | 'type' | 'const' | 'enum' | 'minLength' | 'maxLength' | 'pattern' | 'minimum' | 'maximum' | 'minItems' | 'maxItems'
  | 'minProperties' | 'maxProperties' | 'required' | 'dependentRequired' | 'additionalProperty';
/** Нарушение: путь по схеме, код и необязательная подсказка из самой схемы (значения аргументов не входят). */
export interface SchemaError { readonly path: string; readonly code: SchemaErrorCode; readonly hint?: string }

/** Объект с непроверенными значениями ключей: так `assertValidSchema` читает схему до проверки. */
type Unchecked = { readonly [key: string]: unknown };

const MAX_SCHEMA_DEPTH = 8;
const TYPES: Readonly<Record<SchemaType, (v: unknown) => boolean>> = {
  object: (v) => v !== null && typeof v === 'object' && !Array.isArray(v),
  array: (v) => Array.isArray(v),
  string: (v) => typeof v === 'string',
  integer: (v) => typeof v === 'number' && Number.isSafeInteger(v),
  number: (v) => typeof v === 'number' && Number.isFinite(v),
  boolean: (v) => typeof v === 'boolean',
  null: (v) => v === null,
};

const KEYWORDS = new Set([
  'type', 'properties', 'required', 'additionalProperties', 'items', 'enum', 'const', 'minimum', 'maximum',
  'minLength', 'maxLength', 'pattern', 'minItems', 'maxItems', 'minProperties', 'maxProperties', 'dependentRequired',
  'description', 'title', 'default', 'examples',
]);

const regexCache = new Map<string, RegExp>();
function regexFor(pattern: string): RegExp {
  let re = regexCache.get(pattern);
  if (!re) {
    re = new RegExp(pattern, 'u');
    regexCache.set(pattern, re);
  }
  return re;
}

/** Собственное свойство `k`: после проверки оно читается как заданное (значение `undefined` в проверенных JSON-схемах не встречается). */
const own = <O extends object, K extends PropertyKey>(o: O, k: K): o is O & { [P in K]-?: P extends keyof O ? Exclude<O[P], undefined> : unknown } => Object.prototype.hasOwnProperty.call(o, k);

/** Число кодовых точек: пара суррогатов — одна точка, одиночный суррогат — одна. */
function codePointLength(s: string): number {
  let n = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c >= 0xd800 && c <= 0xdbff && i + 1 < s.length) {
      const d = s.charCodeAt(i + 1);
      if (d >= 0xdc00 && d <= 0xdfff) i++;
    }
    n++;
  }
  return n;
}

/** Нарушения схемы по значению (пустой список — значение допустимо). */
export function validate(schema: SchemaNode, value: unknown, path = '$', errors: SchemaError[] = [], depth = 0): SchemaError[] {
  if (depth > MAX_SCHEMA_DEPTH) {
    errors.push({ path, code: 'depth' });
    return errors;
  }
  if (own(schema, 'type')) {
    const types = ([] as SchemaType[]).concat(schema.type);
    if (!types.some((t) => TYPES[t](value))) {
      errors.push({ path, code: 'type', hint: types.join('|') });
      return errors;
    }
  }
  if (own(schema, 'const') && value !== schema.const) errors.push({ path, code: 'const' });
  if (own(schema, 'enum') && !schema.enum.includes(value)) {
    errors.push({ path, code: 'enum', hint: schema.enum.slice(0, 16).join(',') });
  }
  if (typeof value === 'string') {
    const length = codePointLength(value); // JSON Schema: длина строки — в кодовых точках Unicode, не в единицах UTF-16
    if (own(schema, 'minLength') && length < schema.minLength) errors.push({ path, code: 'minLength', hint: String(schema.minLength) });
    if (own(schema, 'maxLength') && length > schema.maxLength) errors.push({ path, code: 'maxLength', hint: String(schema.maxLength) });
    if (own(schema, 'pattern') && !regexFor(schema.pattern).test(value)) errors.push({ path, code: 'pattern' });
  } else if (typeof value === 'number') {
    if (own(schema, 'minimum') && value < schema.minimum) errors.push({ path, code: 'minimum', hint: String(schema.minimum) });
    if (own(schema, 'maximum') && value > schema.maximum) errors.push({ path, code: 'maximum', hint: String(schema.maximum) });
  } else if (Array.isArray(value)) {
    if (own(schema, 'minItems') && value.length < schema.minItems) errors.push({ path, code: 'minItems', hint: String(schema.minItems) });
    if (own(schema, 'maxItems') && value.length > schema.maxItems) errors.push({ path, code: 'maxItems', hint: String(schema.maxItems) });
    if (own(schema, 'items')) {
      for (let i = 0; i < value.length; i++) validate(schema.items, value[i], `${path}[${i}]`, errors, depth + 1);
    }
  } else if (value !== null && typeof value === 'object') {
    const keys = Object.keys(value);
    if (own(schema, 'minProperties') && keys.length < schema.minProperties) errors.push({ path, code: 'minProperties', hint: String(schema.minProperties) });
    if (own(schema, 'maxProperties') && keys.length > schema.maxProperties) errors.push({ path, code: 'maxProperties', hint: String(schema.maxProperties) });
    const props = schema.properties ?? {};
    for (const req of schema.required ?? []) {
      if (!own(value, req)) errors.push({ path: `${path}.${req}`, code: 'required' });
    }
    // dependentRequired (2020-12): если собственное поле присутствует, обязаны присутствовать перечисленные собственные поля.
    // Ссылки словаря проверены assertValidSchema на объявленные свойства; значения данных не читаются и в ошибки не попадают.
    if (own(schema, 'dependentRequired')) {
      for (const [prop, needed] of Object.entries(schema.dependentRequired)) {
        if (!own(value, prop)) continue;
        for (const dep of needed) if (!own(value, dep)) errors.push({ path: `${path}.${dep}`, code: 'dependentRequired' });
      }
    }
    for (const key of keys) {
      if (own(props, key)) {
        // `!`: собственное свойство `props` (`own`); `as`: ключ получен из `Object.keys(value)`.
        validate(props[key]!, (value as { readonly [key: string]: unknown })[key], `${path}.${key}`, errors, depth + 1);
      } else if (schema.additionalProperties === false) {
        errors.push({ path, code: 'additionalProperty' });
      }
    }
  }
  return errors;
}

const CODE_TEXT: Readonly<Record<SchemaErrorCode, string>> = {
  type: 'недопустимый тип (ожидается {h})',
  const: 'недопустимое значение',
  enum: 'значение вне списка допустимых ({h})',
  minLength: 'слишком короткое значение (минимум {h})',
  maxLength: 'слишком длинное значение (максимум {h})',
  pattern: 'недопустимые символы',
  minimum: 'значение меньше допустимого (минимум {h})',
  maximum: 'значение больше допустимого (максимум {h})',
  minItems: 'слишком мало элементов (минимум {h})',
  maxItems: 'слишком много элементов (максимум {h})',
  minProperties: 'нужно указать больше полей (минимум {h})',
  maxProperties: 'указано слишком много полей (максимум {h})',
  required: 'обязательное поле отсутствует',
  dependentRequired: 'поле должно присутствовать вместе с зависимым полем',
  additionalProperty: 'есть неизвестные поля',
  depth: 'слишком глубокая вложенность',
};

/** Безопасное описание ошибок (максимум 5 штук) без значений аргументов. */
export function describeErrors(errors: readonly SchemaError[]): string {
  return errors
    .slice(0, 5)
    .map((e) => `${e.path}: ${(CODE_TEXT[e.code] ?? 'ошибка').replace('{h}', e.hint ?? '')}`)
    .join('; ');
}

/**
 * Проверка самой схемы: только известные ключевые слова, корректные типы, required ⊆ properties.
 * Бросает Error с путём при нарушении.
 */
export function assertValidSchema(schema: unknown, path = '$', depth = 0): true {
  // Явная подпись `never`: по ней проверки ниже сужают тип `schema`.
  const fail: (m: string) => never = (m) => {
    throw new Error(`invalid schema at ${path}: ${m}`);
  };
  if (depth > MAX_SCHEMA_DEPTH) fail('too deep');
  if (schema === null || typeof schema !== 'object' || Array.isArray(schema)) fail('not an object');
  for (const key of Object.keys(schema)) if (!KEYWORDS.has(key)) fail(`unknown keyword ${key}`);
  if (own(schema, 'type')) {
    // Значение ключа `type` остаётся `unknown` до проверки. `as PropertyKey` — только для вызова `own`: поиск собственного свойства приводит значение к ключу сам (`hasOwnProperty`), и значение, чьё
    // строковое представление совпало бы с именем типа, проходит так же, как и прежде. Известное прежнее поведение: `{type: null}` принимается (ключ «null» есть в таблице типов); валидатор здесь не менялся.
    for (const t of ([] as unknown[]).concat(schema.type)) if (!own(TYPES, t as PropertyKey)) fail('bad type');
  }
  for (const k of ['minLength', 'maxLength', 'minItems', 'maxItems', 'minProperties', 'maxProperties'] as const) {
    if (own(schema, k) && !(Number.isInteger(schema[k]) && (schema[k] as number) >= 0)) fail(`bad ${k}`);   // `as`: целое число проверено слева
  }
  for (const k of ['minimum', 'maximum'] as const) if (own(schema, k) && typeof schema[k] !== 'number') fail(`bad ${k}`);
  if (own(schema, 'pattern')) {
    if (typeof schema.pattern !== 'string') fail('bad pattern');
    new RegExp(schema.pattern, 'u');
  }
  if (own(schema, 'enum') && !(Array.isArray(schema.enum) && schema.enum.length > 0)) fail('bad enum');
  if (own(schema, 'required')) {
    if (!Array.isArray(schema.required) || new Set(schema.required).size !== schema.required.length) fail('bad required');
    // `as`: `properties` — объект или отсутствует (форму значения проверяет блок `properties` ниже; `own` на не-объекте даёт `false`).
    // `as`: ключи схемы читаются как непроверенные значения; `properties` — объект или отсутствует (форму проверяет блок `properties` ниже; `own` на не-объекте даёт `false`).
    for (const r of schema.required) if (!own(((schema as Unchecked).properties ?? {}) as object, r)) fail('required not in properties');
  }
  if (own(schema, 'dependentRequired')) {
    const map = schema.dependentRequired;
    if (map === null || typeof map !== 'object' || Array.isArray(map)) fail('bad dependentRequired');
    const declared = ((schema as Unchecked).properties ?? {}) as object;   // `as`: см. выше
    for (const [prop, needed] of Object.entries(map)) {
      if (!own(declared, prop)) fail('dependentRequired key not in properties');
      if (!Array.isArray(needed) || new Set(needed).size !== needed.length) fail('bad dependentRequired list');
      for (const dep of needed) {
        if (typeof dep !== 'string') fail('bad dependentRequired list');
        if (!own(declared, dep)) fail('dependentRequired not in properties');
      }
    }
  }
  if (own(schema, 'properties')) {
    if (schema.properties === null || typeof schema.properties !== 'object') fail('bad properties');
    for (const [k, v] of Object.entries(schema.properties)) assertValidSchema(v, `${path}.${k}`, depth + 1);
  }
  if (own(schema, 'items')) assertValidSchema(schema.items, `${path}[]`, depth + 1);
  if (own(schema, 'additionalProperties') && typeof schema.additionalProperties !== 'boolean') fail('bad additionalProperties');
  return true;
}
