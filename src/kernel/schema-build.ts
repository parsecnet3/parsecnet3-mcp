// Вспомогательный модуль schema.ts: построение JSON Schema по декларации типа. Не экспортируется из index.ts.
// Экспорты: buildSchema.
// Потребляет: замороженную проекцию модели типов 	ypeModelOf (types.ts). Схема замораживается; именованные типы лежат в `$defs`, ссылки — локальные.
// Запись — закрытый объект (`additionalProperties:false`); производные типы — oneOf базовой ветви без `$type` и ветвей наследников с `const $type`; nillable — oneOf со значением и `null`;
// повторяемые поля — массивы с minItems/maxItems; точные числовые и календарные ограничения, не выразимые схемой, дополнительно проверяет кодек.

import type { FieldDecl, Json, JsonObject, JsonSchema, RecordModelEntry, TypeModel, TypeModelEntry, XsdTypeDecl } from '../../contracts/kernel.d.mts';
import { typeModelOf } from './types.ts';

/** Объект схемы в сборке (ключи добавляются по ходу); готовая схема замораживается и отдаётся как `JsonSchema`. */
type Fragment = Record<string, Json>;
/** Запись таблицы типов вида «массив» (проекция модели). */
type ArrayModelEntry = Extract<TypeModelEntry, { readonly kind: 'array' }>;

/** Внутренние имена \ для anyType: имена типов WSDL с ними не пересекаются. */
const RESERVED = new Set(['anyQName', 'anyNode', 'anyValue', 'anyNil']);
const ref = (name: string): { $ref: string } => ({ $ref: `#/$defs/${name.replace(/~/g, '~0').replace(/\//g, '~1')}` });
const NCNAME_PATTERN = '^[^:\\s<>&]+$';

const qnameSchema = (): JsonObject => ({ type: 'object', properties: { uri: { type: 'string' }, local: { type: 'string', pattern: NCNAME_PATTERN } }, required: ['uri', 'local'], additionalProperties: false });
const closed = (properties: Fragment, required: string[]): JsonObject => ({ type: 'object', properties, required, additionalProperties: false });

/** Определения формы anyType: четыре формы значения и рекурсивное дерево. */
function anyDefinitions(withNil: boolean, direction: 'input' | 'output'): JsonObject {
  const attribute = closed({ name: ref('anyQName'), value: { type: 'string' } }, ['name', 'value']);
  const node = { name: ref('anyQName'), attributes: { type: 'array', items: attribute } };
  const children = [{ type: 'string' }, ref('anyNode'), ...(direction === 'output' ? [{ type: 'null' }] : [])];
  return {
    anyQName: qnameSchema(),
    anyNode: { oneOf: [
      closed({ ...node, children: { type: 'array', items: { oneOf: children } } }, ['name', 'children']),
      closed({ ...node, text: { type: 'string' } }, ['name', 'text']),
      closed(node, ['name']),
    ] },
    ...(withNil ? { anyNil: closed({ nil: { const: true } }, ['nil']) } : {}),
    anyValue: { oneOf: [
      closed({ type: { type: 'string' }, lexical: { type: 'string' } }, ['type', 'lexical']),
      closed({ lexical: { type: 'string' } }, ['lexical']),
      ref('anyNode'),
    ] },
  };
}

function freezeDeep<T>(value: T): T {
  if (value !== null && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.values(value).forEach(freezeDeep);
    Object.freeze(value);
  }
  return value;
}

/** Строитель схем одной таблицы типов: имена `$defs` назначаются один раз на тип и вариант. */
function createBuilder(model: TypeModel, direction: 'input' | 'output'): { root(entry: TypeModelEntry): JsonSchema } {
  const defs: Fragment = {};
  const names = new Map<string, string>();
  let usesAny = false;
  let usesNil = false;

  function nameFor(entry: TypeModelEntry, variant: string): { name: string; fresh: boolean } {
    const key = `${entry.name.uri}\u0000${entry.name.local}\u0000${variant}`;
    if (names.has(key)) return { name: names.get(key) as string, fresh: false };
    let name = variant === '' ? entry.name.local : `${entry.name.local}$${variant}`;
    while (Object.hasOwn(defs, name) || RESERVED.has(name)) name = `${name}_`;
    names.set(key, name);
    defs[name] = null;
    return { name, fresh: true };
  }

  function define(entry: TypeModelEntry, variant: string, make: () => Json): { $ref: string } {
    const { name, fresh } = nameFor(entry, variant);
    if (fresh) defs[name] = make();
    return ref(name);
  }

  /** nillable позиция: значение либо null; псевдоним {nil:true} — только во ВХОДНОЙ схеме nillable anyType (кодек выдаёт null). */
  function nullable(schema: JsonObject, field: FieldDecl, entry: TypeModelEntry): JsonObject {
    if (!field.nillable) return schema;
    if (entry.kind !== 'any' || direction !== 'input') return { oneOf: [schema, { type: 'null' }] };
    usesNil = true;
    return { oneOf: [schema, ref('anyNil'), { type: 'null' }] };
  }

  function fieldSchema(field: FieldDecl): JsonObject {
    const entry = model.typeOf(field);
    const single = nullable(typeSchema(entry), field, entry);
    if (field.max === 1) return single;
    const out: Fragment = { type: 'array', items: single };
    if (field.min > 0) out.minItems = field.min;
    if (field.max !== 'unbounded') out.maxItems = field.max;
    return out;
  }

  function recordBody(entry: RecordModelEntry, tag: boolean): JsonObject {
    const properties: Fragment = tag ? { $type: { const: entry.name.local } } : {};
    const required: string[] = tag ? ['$type'] : [];
    for (const field of entry.fields) {
      properties[field.name.local] = fieldSchema(field);
      if (field.min >= 1) required.push(field.name.local);
    }
    return closed(properties, required);
  }

  /** Ветви записи с наследниками: базовая (без $type) и по одной на каждого наследника (с const $type). */
  function recordBranches(entry: RecordModelEntry): Json[] {
    return [define(entry, '', () => recordBody(entry, false)), ...entry.descendants.map((child) => define(child, 'derived', () => recordBody(child, true)))];
  }

  function recordSchema(entry: RecordModelEntry): JsonObject {
    if (entry.descendants.length === 0) return define(entry, '', () => recordBody(entry, false));
    return define(entry, 'any', () => ({ oneOf: recordBranches(entry) }));
  }

  function arraySchema(entry: ArrayModelEntry): JsonObject {
    const itemEntry = model.typeOf(entry.item);
    const out: Fragment = { type: 'array', items: nullable(typeSchema(itemEntry), entry.item, itemEntry) };
    if (entry.item.min > 0) out.minItems = entry.item.min;
    if (entry.item.max !== 'unbounded') out.maxItems = entry.item.max;
    return out;
  }

  function typeSchema(entry: TypeModelEntry): JsonObject {
    if (entry.kind === 'simple') return entry.codec.schema(direction);
    if (entry.kind === 'any') {
      usesAny = true;
      return ref('anyValue');
    }
    if (entry.kind === 'array') return define(entry, '', () => arraySchema(entry));
    return recordSchema(entry);
  }

  /** Корневая схема: запись — объект на месте (type:"object" в корне), прочее — по типу; `$defs` — только достижимые типы. */
  function root(entry: TypeModelEntry): JsonSchema {
    let schema: JsonObject;
    if (entry.kind === 'record') schema = entry.descendants.length === 0 ? recordBody(entry, false) : { type: 'object', oneOf: recordBranches(entry) };
    else if (entry.kind === 'array') schema = arraySchema(entry);
    else schema = typeSchema(entry);
    const all = { ...defs, ...(usesAny ? anyDefinitions(usesNil, direction) : {}) };
    return freezeDeep(Object.keys(all).length === 0 ? schema : { ...schema, $defs: all });
  }

  return { root };
}

/** Схема JSON Schema для привязанной декларации типа; `direction` различает вход (допустимые формы клиента) и выход (формы ответа). */
export function buildSchema(type: XsdTypeDecl, direction: 'input' | 'output'): JsonSchema {
  const model = typeModelOf(type);
  if (model === undefined || model.owner !== undefined) throw new TypeError('schemaFor: декларация должна быть привязана через CodecTable.bind');
  if (direction !== 'input' && direction !== 'output') throw new TypeError('schemaFor: direction — "input" или "output"');
  const entry = model.resolve(type.name);
  if (entry === undefined || entry.decl !== type) throw new TypeError('schemaFor: декларация не найдена в своей таблице');
  return createBuilder(model, direction).root(entry);
}
