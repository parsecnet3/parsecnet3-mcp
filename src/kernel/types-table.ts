// Вспомогательный модуль types.ts: таблица кодеков (компиляция деклараций, привязка, разрешение типов). Не экспортируется из index.ts.
// Экспорты: keyOf, infoOf, createTable, typeModelOf; типы Entry, RecordEntry, TableModel, Info.
// Потребляет: types-xsd.ts, types-hierarchy.ts; типы XsdTypeDecl, CodecTable, TypeModel и др. (contracts/kernel.d.mts). Привязанная декларация и её поля — замороженные копии; привязка частная (WeakMap), глобального каталога нет: у каждой таблицы своё содержимое.
// Модель типов отдаётся родственным модулям (soap, schema) только узкой замороженной проекцией `typeModelOf` — единственным дополнительным экспортом types.ts (объявлен в контракте); привязка — закрытый WeakMap.

import type {
  ArrayTypeDecl, CodecTable, FieldDecl, QName, RecordModelEntry, RecordType, RootKind, SimpleTypeDecl, TypeModel, TypeModelEntry, XsdTypeDecl,
} from '../../contracts/kernel.d.mts';
import { type Codec, builtinCodec, enumerationCodec, XS } from './types-xsd.ts';
import { isDerivedType } from './types-hierarchy.ts';

/** Запись таблицы для записи WSDL после связывания: поля (с унаследованными), порядок и поиск по локальному имени заполнены. */
export interface RecordEntry {
  readonly kind: 'record';
  readonly name: QName;
  readonly decl: RecordType;
  readonly key: string;
  readonly base: RecordEntry | null;
  readonly fields: readonly FieldDecl[];
  readonly descendants: RecordEntry[];
  readonly order: Map<FieldDecl, number>;
  readonly byLocal: Map<string, FieldDecl>;
}
/** Запись таблицы для записи WSDL до связывания: `fields` и `order` — `null`, `byLocal` ещё нет. После `createTable` и после `bind` все записи связаны. */
interface RecordSlot {
  readonly kind: 'record';
  readonly name: QName;
  readonly decl: RecordType;
  readonly key: string;
  base: RecordSlot | null;
  fields: readonly FieldDecl[] | null;
  readonly descendants: RecordSlot[];
  order: Map<FieldDecl, number> | null;
  byLocal?: Map<string, FieldDecl>;
}
export interface ArrayEntry { readonly kind: 'array'; readonly name: QName; readonly decl: ArrayTypeDecl; readonly key: string; readonly item: FieldDecl }
/** Простой тип: объявленный в WSDL (есть `decl`) либо встроенный (`decl` нет). */
export interface SimpleEntry { readonly kind: 'simple'; readonly name: QName; readonly decl?: SimpleTypeDecl; readonly codec: Codec }
export interface AnyEntry { readonly kind: 'any'; readonly name: QName; readonly decl?: SimpleTypeDecl }
export type Entry = RecordEntry | ArrayEntry | SimpleEntry | AnyEntry;
/** Запись, зарегистрированная из объявления (в `entries`): `decl` есть всегда; у встроенных записей (вне `entries`) его нет. */
type DeclaredSimple = SimpleEntry & { readonly decl: SimpleTypeDecl };
type DeclaredAny = AnyEntry & { readonly decl: SimpleTypeDecl };
type Slot = RecordSlot | ArrayEntry | DeclaredSimple | DeclaredAny;

/**
 * Таблица кодеков, как её отдаёт `createTable`: то же, что `CodecTable` контракта, но `bind` возвращает каноническую привязанную декларацию того же `kind`, а не произвольный подтип
 * `T` (привязанная копия содержит только поля декларации, лишние поля подтипа в неё не попадают). РАСХОЖДЕНИЕ С КОНТРАКТОМ: `bind<T extends XsdTypeDecl>(decl: T): T` обещает `T`,
 * и честно реализовать это обещание без утверждения типа нельзя; контракт здесь не правится (см. test/helpers/kernel-contract-conformance.ts).
 */
export interface BoundTable extends Omit<CodecTable, 'bind'> {
  bind(decl: RecordType): RecordType;
  bind(decl: ArrayTypeDecl): ArrayTypeDecl;
  bind(decl: SimpleTypeDecl): SimpleTypeDecl;
  bind(decl: XsdTypeDecl): XsdTypeDecl;
}

/** Внутренняя модель одной таблицы: разрешение имён, тип поля, происхождение типа. */
export interface TableModel {
  resolve(name: QName): Entry | undefined;
  typeOf(field: FieldDecl): Entry;
  isDerived(actual: QName, expected: QName): boolean;
}
/** Привязка значения к таблице: модель, владелец поля (для привязанной декларации — `undefined`) и кэш проекции. */
export interface Info {
  readonly model: TableModel;
  readonly owner: RecordType | ArrayTypeDecl | undefined;
  api?: TypeModel;
}
/** Объект, который достраивается после создания (его собственность нужна полям, привязанным к нему): без `readonly`. */
type Building<T> = { -readonly [Key in keyof T]: T[Key] };

/** Привязанная декларация или поле → `{model, owner}`; подделать форму значения нельзя (проверка идёт по WeakMap). */
const BOUND = new WeakMap<object, Info>();
const TNS = 'http://parsec.ru/Parsec3IntergationService';

export const keyOf = (name: QName): string => `${name.uri}\u0000${name.local}`;
export const infoOf = (value: unknown): Info | undefined => (value !== null && typeof value === 'object' ? BOUND.get(value) : undefined);
const ANY_KEY = keyOf({ uri: XS, local: 'anyType' });
const STRING_KEY = keyOf({ uri: XS, local: 'string' });
const bad = (text: string): TypeError => new TypeError(`compileTypes: ${text}`);

function copyName(value: QName, what: string): QName {
  if (value === null || typeof value !== 'object' || typeof value.uri !== 'string' || typeof value.local !== 'string' || value.local === '') throw bad(`${what}: QName {uri, local}`);
  return Object.freeze({ uri: value.uri, local: value.local });
}

function copyField(field: FieldDecl, what: string): FieldDecl {
  const valid = field !== null && typeof field === 'object' && Number.isSafeInteger(field.min) && field.min >= 0
    && (field.max === 'unbounded' || (Number.isSafeInteger(field.max) && field.max >= Math.max(1, field.min))) && typeof field.nillable === 'boolean';
  if (!valid) throw bad(`${what}: поле {name, type, min, max, nillable}`);
  return { name: copyName(field.name, what), type: copyName(field.type, what), min: field.min, max: field.max, nillable: field.nillable };
}

/** Закрытая привязка к модели и замораживание. */
function seal<T extends object>(value: T, model: TableModel, owner: RecordType | ArrayTypeDecl | undefined): Readonly<T> {
  BOUND.set(value, { model, owner });
  return Object.freeze(value);
}

function boundFields(list: readonly FieldDecl[], owner: RecordType | ArrayTypeDecl, model: TableModel, what: string): readonly FieldDecl[] {
  if (!Array.isArray(list)) throw bad(`${what}: fields — массив`);
  return Object.freeze(list.map((field) => seal(copyField(field, what), model, owner)));
}

function buildBound(decl: XsdTypeDecl, model: TableModel): XsdTypeDecl {
  if (decl === null || typeof decl !== 'object') throw bad('декларация — объект');
  const name = copyName(decl.name, 'name');
  const what = name.local;
  if (decl.kind === 'record') {
    const owner = { kind: 'record', name, base: decl.base === null ? null : copyName(decl.base, what) } as Building<RecordType>;
    owner.fields = boundFields(decl.fields, owner, model, what);
    return seal(owner, model, undefined);
  }
  if (decl.kind === 'array') {
    const owner = { kind: 'array', name } as Building<ArrayTypeDecl>;
    owner.item = seal(copyField(decl.item, what), model, owner);
    return seal(owner, model, undefined);
  }
  if (decl.kind !== 'simple') throw bad(`${what}: неизвестный kind`);
  const base = decl.base === null ? null : copyName(decl.base, what);
  const values = decl.enumeration;
  if (values === undefined) return seal({ kind: 'simple', name, base } satisfies SimpleTypeDecl, model, undefined);
  const valid = Array.isArray(values) && values.length > 0 && values.every((value) => typeof value === 'string') && new Set(values).size === values.length;
  if (base === null || !valid) throw bad(`${what}: enumeration требует базу и непустой массив уникальных строк`);
  return seal({ kind: 'simple', name, base, enumeration: Object.freeze([...values]) } satisfies SimpleTypeDecl, model, undefined);
}

/** Создаёт таблицу и её модель типов. Модель мутируется только при `bind` нового типа (новые обёртки операций). */
export function createTable(decls: readonly XsdTypeDecl[]): BoundTable {
  if (!Array.isArray(decls)) throw bad('ожидается массив деклараций');
  const entries = new Map<string, Slot>();
  const declOf = (name: QName): XsdTypeDecl | undefined => entries.get(keyOf(name))?.decl;
  // `resolve` и `typeOf` отдают потребителям связанные записи: связывание завершено до возврата из `createTable` и из `bind`; незавершённой запись видна только `linkRecord`
  // (он читает `kind`, `name`, `decl` и сам связывает базу до чтения её `fields`). Поле любого объявленного типа разрешимо: это проверяет `requireType` при связывании.
  const model: TableModel = {
    resolve: (name) => (entries.get(keyOf(name)) ?? builtinEntry(name)) as Entry | undefined,
    typeOf: (field) => model.resolve(field.type) as Entry,
    isDerived: (actual, expected) => isDerivedType(actual, expected, declOf),
  };
  const builtins = new Map<string, Entry>();

  function builtinEntry(name: QName): Entry | undefined {
    const key = keyOf(name);
    if (key === ANY_KEY) return builtins.get(key) ?? builtins.set(key, Object.freeze({ kind: 'any', name })).get(key);
    const codec = builtinCodec(name);
    if (codec === undefined) return undefined;
    return builtins.get(key) ?? builtins.set(key, Object.freeze({ kind: 'simple', name, codec })).get(key);
  }

  function makeEntry(decl: XsdTypeDecl): Slot {
    const key = keyOf(decl.name);
    if (decl.kind === 'record') return { kind: 'record', name: decl.name, decl, key, base: null, fields: null, descendants: [], order: null };
    if (decl.kind === 'array') return { kind: 'array', name: decl.name, decl, key, item: decl.item };
    if (key === ANY_KEY) return { kind: 'any', name: decl.name, decl };
    if (decl.base !== null && keyOf(decl.base) !== STRING_KEY) throw bad(`${decl.name.local}: поддержана только простая база xs:string`);
    if (decl.enumeration === undefined) {
      const codec = builtinCodec(decl.name);
      if (codec === undefined) throw bad(`${decl.name.local}: неподдерживаемый встроенный тип`);
      return { kind: 'simple', name: decl.name, decl, codec };
    }
    return { kind: 'simple', name: decl.name, decl, codec: enumerationCodec(decl.enumeration) };
  }

  function requireType(name: QName, what: string): Entry {
    const entry = model.resolve(name);
    if (entry === undefined) throw bad(`${what}: неразрешимый тип ${name.local}`);
    return entry;
  }

  /** Связывание записи: база обязана быть записью, поля базы идут первыми, имена полей уникальны, цепочка без циклов. */
  function linkRecord(entry: RecordSlot, visiting: Set<RecordSlot>): void {
    if (entry.fields !== null) return;
    const what = entry.name.local;
    if (visiting.has(entry)) throw bad(`${what}: цикл наследования`);
    visiting.add(entry);
    let inherited: readonly FieldDecl[] = [];
    if (entry.decl.base !== null) {
      const base = requireType(entry.decl.base, what);
      if (base.kind !== 'record') throw bad(`${what}: база не запись`);
      linkRecord(base, visiting);
      entry.base = base;
      inherited = base.fields;
    }
    const fields = [...inherited, ...entry.decl.fields];
    const locals = new Set(fields.map((field) => field.name.local));
    if (locals.size !== fields.length || locals.has('$type') || locals.has('__proto__')) throw bad(`${what}: повторяющееся или зарезервированное имя поля`);
    for (const field of entry.decl.fields) requireType(field.type, what);
    entry.fields = Object.freeze(fields);
    entry.order = new Map(fields.map((field, index): [FieldDecl, number] => [field, index]));
    entry.byLocal = new Map(fields.map((field): [string, FieldDecl] => [field.name.local, field]));
    visiting.delete(entry);
  }

  function link(entry: Slot): void {
    if (entry.kind === 'record') linkRecord(entry, new Set());
    else if (entry.kind === 'array') requireType(entry.item.type, entry.name.local);
  }

  function addDescendants(entry: Slot): void {
    if (entry.kind !== 'record') return;
    for (let base = entry.base; base !== null; base = base.base) base.descendants.push(entry);
  }

  function register(decl: XsdTypeDecl): Slot {
    const key = keyOf(decl.name);
    if (entries.has(key)) throw bad(`${decl.name.local}: повторное объявление`);
    const entry = makeEntry(decl);
    entries.set(key, entry);
    return entry;
  }

  function bind(decl: RecordType): RecordType;
  function bind(decl: ArrayTypeDecl): ArrayTypeDecl;
  function bind(decl: SimpleTypeDecl): SimpleTypeDecl;
  function bind(decl: XsdTypeDecl): XsdTypeDecl;
  function bind(decl: XsdTypeDecl): XsdTypeDecl {
    const info = infoOf(decl);
    if (info !== undefined) {
      if (info.model !== model || info.owner !== undefined) throw new TypeError('bind: декларация привязана к другой таблице либо это поле, а не тип');
      return decl;
    }
    const candidate = buildBound(decl, model);
    const known = entries.get(keyOf(candidate.name));
    if (known !== undefined) {
      if (JSON.stringify(known.decl) !== JSON.stringify(candidate)) throw bad(`${candidate.name.local}: имя уже занято другой декларацией`);
      return known.decl;
    }
    const entry = register(candidate);
    try {
      link(entry);
    } catch (error) {
      entries.delete(keyOf(candidate.name));
      throw error;
    }
    addDescendants(entry);
    return candidate;
  }

  function rootKind(name: QName): RootKind {
    const entry = model.resolve(copyName(name, 'rootKind'));
    if (entry === undefined) throw new TypeError('rootKind: неразрешимый QName');
    if (entry.kind === 'array') return 'array';
    if (entry.kind !== 'record') return entry.kind === 'any' ? 'record' : entry.codec.rootKind;
    if (entry.name.uri === TNS && entry.name.local === 'GuidResult') return 'guid_result';
    return entry.name.uri === TNS && entry.name.local === 'StringResult' ? 'string_result' : 'record';
  }

  for (const decl of decls) register(buildBound(decl, model));
  for (const entry of entries.values()) link(entry);
  for (const entry of entries.values()) addDescendants(entry);
  return Object.freeze({ bind, rootKind });
}

// ───── узкая замороженная проекция модели (для soap.ts и schema.ts) ─────
type CodecView = Extract<TypeModelEntry, { readonly kind: 'simple' }>['codec'];
const VIEWS = new WeakMap<object, { readonly size: number; readonly view: TypeModelEntry }>();
const CODEC_VIEWS = new WeakMap<Codec, CodecView>();

function codecView(codec: Codec): CodecView {
  if (!CODEC_VIEWS.has(codec)) CODEC_VIEWS.set(codec, Object.freeze({ id: codec.id, rootKind: codec.rootKind, schema: codec.schema }));
  return CODEC_VIEWS.get(codec) as CodecView;
}

function buildView(entry: Entry): TypeModelEntry {
  if (entry.kind === 'record') return { kind: 'record', name: entry.name, decl: entry.decl, fields: entry.fields, descendants: Object.freeze(entry.descendants.map(entryView) as RecordModelEntry[]) };
  if (entry.kind === 'array') return { kind: 'array', name: entry.name, decl: entry.decl, item: entry.item };
  if (entry.kind === 'any') return { kind: 'any', name: entry.name, decl: entry.decl };
  return { kind: 'simple', name: entry.name, decl: entry.decl, codec: codecView(entry.codec) };
}

/** Замороженный снимок записи таблицы; пересобирается, когда у записи появились новые наследники (привязка обёртки-наследника). */
function entryView(entry: Entry): TypeModelEntry {
  const size = entry.kind === 'record' ? entry.descendants.length : 0;
  const cached = VIEWS.get(entry);
  if (cached !== undefined && cached.size === size) return cached.view;
  const view = Object.freeze(buildView(entry));
  VIEWS.set(entry, { size, view });
  return view;
}

/**
 * Проекция модели типов привязанной декларации или поля: `{owner, resolve(QName), typeOf(field)}` — замороженная, без доступа к таблице и её изменению.
 * Для поля `owner` — привязанная запись (или массив), которой оно принадлежит; для декларации — `undefined`. Ожидаемой таблицы функция не получает: для привязанного значения любой таблицы это проекция
 * ЕЁ таблицы; копия и непривязанное значение дают `undefined`; чужое поле отвергает `typeOf` проекции.
 */
export function typeModelOf(value: unknown): TypeModel | undefined {
  const info = infoOf(value);
  if (info === undefined) return undefined;
  if (info.api === undefined) {
    const { model } = info;
    info.api = Object.freeze({
      owner: info.owner,
      resolve(name: QName): TypeModelEntry | undefined {
        const entry = model.resolve(copyName(name, 'resolve'));
        return entry === undefined ? undefined : entryView(entry);
      },
      typeOf(field: FieldDecl): TypeModelEntry {
        if (infoOf(field)?.model !== model || (infoOf(field) as Info).owner === undefined) throw new TypeError('typeOf: поле должно быть привязано этой таблицей');
        return entryView(model.typeOf(field));
      },
    });
  }
  return info.api;
}
