// Вспомогательный файл operation.ts: правила опускания служебных ключей и безопасная проекция декодированного ответа.
// Экспорты: parsePointer, toPointer, declOf, fieldsOfDecl, staticOmissions, projectResponse.
// Потребляет: KeyFieldRule, OmittedKey, Parsed, ContextKeyRule, RefReplacement (contracts/kernel.d.mts); types.ts (decodeRecord); wsdl-types.ts (WSDL_TYPES, KEY_FIELD_RULES); shared.ts (ABSENT).
// Два источника правил (решение 12): тип в графе (объявляющий тип, поле, вид) и путь результата конкретной операции (`keyPaths`), плюс источники `replace`. Конкретные пути внутри
// массивов и производных записей определяются по ФАКТИЧЕСКИ ДЕКОДИРОВАННОМУ типу (`$type`), а не перечисляются заранее. Признак «значение похоже на GUID» не используется.
// Ключ удаляется из данных и из лексики (только удалённые узлы); значения удалённых ключей возвращаются отдельно для проверки отражения.

import type { Absent, ContextKeyRule, FieldDecl, Json, JsonObject, KeyFieldRule, LexicalEntry, LexicalView, OmittedKey, Parsed, QName, RecordType, RefKind, RefReplacement, XmlNode, XsdTypeDecl } from '../../contracts/kernel.d.mts';
import { decodeRecord } from './types.ts';
import { KEY_FIELD_RULES, WSDL_TYPES } from './wsdl-types.ts';
import { ABSENT, sealOmission } from './shared.ts';

/** Изменяемый объект JSON: удаление и запись по ключу идут в клоне данных ответа. */
type JsonBag = { [key: string]: Json };
/** Найденный служебный ключ: путь, вид, происхождение правила и значение (для проверки отражения). У дерева anyType без текста значения нет. */
type FoundKey = OmittedKey & { readonly key: Json | undefined };
/** Дерево значения anyType (см. types-any.ts): `{name, attributes, children|text}`; у `children` посторонние элементы (строки) допустимы. */
interface AnyTree {
  readonly name: QName;
  readonly attributes: readonly { readonly name?: QName; readonly value?: unknown }[];
  children?: unknown[];
  readonly text?: unknown;
}
/** Контекст разбора (собирает defineOperation). */
export interface ProjectionContext {
  readonly response: RecordType;
  readonly resultName: string | null;
  readonly resultType: QName | null;
  readonly keyPaths: readonly ContextKeyRule[];
  readonly replace: readonly RefReplacement[];
  readonly replaceKind: RefKind | undefined;
}

const keyOf = (name: QName): string => `{${name.uri}}${name.local}`;
const sameName = (a: QName, b: QName): boolean => a.uri === b.uri && a.local === b.local;
const ORIGIN_RANK: Readonly<Record<OmittedKey['origin'], number>> = { replace: 0, operation: 1, type: 2 };

/** Указатель JSON (RFC 6901) → сегменты; корень `""` и недопустимые формы — TypeError. */
export function parsePointer(pointer: string): string[] {
  if (typeof pointer !== 'string' || !pointer.startsWith('/') || /~(?![01])/.test(pointer)) throw new TypeError('недопустимый указатель JSON');
  return pointer.slice(1).split('/').map((part) => part.replace(/~1/g, '/').replace(/~0/g, '~'));
}
export const toPointer = (segments: readonly (string | number)[]): string => `/${segments.map((part) => String(part).replace(/~/g, '~0').replace(/\//g, '~1')).join('/')}`;

const index = new Map(WSDL_TYPES.map((decl: XsdTypeDecl): [string, XsdTypeDecl] => [keyOf(decl.name), decl]));
const lookup = (name: QName): XsdTypeDecl | undefined => index.get(keyOf(name));
/** Поля записи с объявляющим типом (поля базы идут первыми). */
function fieldsWithOwner(decl: RecordType): { field: FieldDecl; owner: QName }[] {
  // `as`: база записи в библиотеке типов WSDL — тоже запись.
  const base = decl.base === null || decl.base === undefined ? [] : (lookup(decl.base) === undefined ? [] : fieldsWithOwner(lookup(decl.base) as RecordType));
  return [...base, ...decl.fields.map((field) => ({ field, owner: decl.name }))];
}
/** Декларация именованного типа из библиотеки типов WSDL (undefined — неизвестный тип). */
export const declOf = lookup;
export const fieldsOfDecl = (decl: RecordType): FieldDecl[] => fieldsWithOwner(decl).map(({ field }) => field);
const ruleFor = (owner: QName, field: QName): KeyFieldRule | undefined => KEY_FIELD_RULES.find((rule) => sameName(rule.declaringType, owner) && sameName(rule.field, field));

/** Статические пути типовых правил по декларации (без массивов и производных типов): то, что известно до чтения ответа. */
function staticTypeKeys(typeName: QName, segments: readonly string[], seen: ReadonlySet<string> = new Set()): OmittedKey[] {
  const decl = lookup(typeName);
  if (decl === undefined || decl.kind !== 'record' || seen.has(keyOf(typeName))) return [];
  const next = new Set(seen).add(keyOf(typeName));
  return fieldsWithOwner(decl).flatMap(({ field, owner }): OmittedKey[] => {
    const rule = ruleFor(owner, field.name);
    if (rule !== undefined) return [{ path: toPointer([...segments, field.name.local]), kind: rule.kind, origin: 'type' }];
    return field.max === 1 ? staticTypeKeys(field.type, [...segments, field.name.local], next) : [];
  });
}

/** `projection.omit`: типовые правила результата + `keyPaths` + источники `replace`; один путь — одна запись (приоритет replace → operation → type). */
export function staticOmissions(resultType: QName | null, { keyPaths = [], replace, replaceKind }: {
  readonly keyPaths?: readonly ContextKeyRule[]; readonly replace: readonly RefReplacement[]; readonly replaceKind: RefKind | undefined;
}): readonly Readonly<OmittedKey>[] {
  const all: OmittedKey[] = [
    ...(resultType === null ? [] : staticTypeKeys(resultType, [])),
    ...keyPaths.map(({ path, kind }): OmittedKey => { parsePointer(path); return { path, kind, origin: 'operation' }; }),
    ...replace.map(({ from }): OmittedKey => ({ path: from, kind: replaceKind!, origin: 'replace' })),   // `!`: replace непуст только у открывателя, вид задан (defineOperation)
  ];
  const best = new Map<string, OmittedKey>();
  for (const item of all) { const known = best.get(item.path); if (known === undefined || ORIGIN_RANK[item.origin] < ORIGIN_RANK[known.origin]) best.set(item.path, item); }
  return Object.freeze([...best.values()].map((item) => Object.freeze(item)));
}

/** Фактический тип записи: `$type` (локальное имя наследника из WSDL) либо заявленный. */
function actualDecl(declared: RecordType, value: { readonly $type?: unknown }): RecordType {
  if (typeof value.$type !== 'string') return declared;
  const found = [...index.values()].find((decl): decl is RecordType => decl.kind === 'record' && decl.name.local === value.$type && decl.name.uri === declared.name.uri);
  return found ?? declared;
}

const XSI_URI = 'http://www.w3.org/2001/XMLSchema-instance';
// `as`: проверяется форма значения неизвестной структуры; поля читаются как необязательные.
const isTree = (value: unknown): value is AnyTree => value !== null && typeof value === 'object' && typeof (value as Partial<AnyTree>).name?.local === 'string' && Array.isArray((value as Partial<AnyTree>).attributes);
/** Фактический тип дерева anyType по xsi:type (`{uri}local`, как его выдаёт декодер): запись из библиотеки типов WSDL либо undefined. */
function treeTypeOf(tree: AnyTree): XsdTypeDecl | undefined {
  const attr = tree.attributes.find((item) => item?.name?.uri === XSI_URI && item.name.local === 'type');
  const match = attr === undefined || typeof attr.value !== 'string' ? null : /^\{([^{}]*)\}(.+)$/.exec(attr.value);
  const decl = match === null ? undefined : lookup({ uri: match[1]!, local: match[2]! });   // `!`: в совпадении обе группы заданы
  return decl;
}
/**
 * Дерево anyType: ключевые поля удаляются из `children` по QName фактического типа и по объявленным типам вложенных полей. Индексы нужны для пересчёта путей лексики.
 */
function stripTree(tree: AnyTree, declared: XsdTypeDecl | undefined, segments: readonly (string | number)[], found: FoundKey[], removals: Map<string, number[]>): void {
  if (!Array.isArray(tree.children)) return;
  const actual = treeTypeOf(tree) ?? declared;
  const fields = actual?.kind === 'record' ? fieldsWithOwner(actual) : [];
  const kept: unknown[] = [];
  const shifted: number[] = [];
  for (const [position, child] of tree.children.entries()) {
    if (!isTree(child)) { shifted[position] = kept.length; kept.push(child); continue; }
    const entry = fields.find(({ field }) => field.name.local === child.name.local && field.name.uri === child.name.uri);
    const rule = entry === undefined ? undefined : ruleFor(entry.owner, entry.field.name);
    if (rule !== undefined) {
      found.push({ path: toPointer([...segments, 'children', position]), kind: rule.kind, origin: 'type', key: typeof child.text === 'string' ? child.text : undefined });
      continue;
    }
    const type = entry?.field.type ?? (actual?.kind === 'array' && sameName(actual.item.name, child.name) ? actual.item.type : undefined);
    stripTree(child, type === undefined ? undefined : lookup(type), [...segments, 'children', position], found, removals);
    shifted[position] = kept.length;
    kept.push(child);
  }
  if (kept.length !== tree.children.length) {
    tree.children = kept;
    removals.set(toPointer([...segments, 'children']), shifted);
  }
}

/** Обход данных по декларации: удаляет поля, подпадающие под типовые правила, и собирает точные пути и значения (только строки). */
function stripByTypes(value: unknown, typeName: QName, segments: readonly (string | number)[], found: FoundKey[], removals: Map<string, number[]>): void {
  const decl = lookup(typeName);
  if (decl === undefined && isTree(value)) { stripTree(value, undefined, segments, found, removals); return; }   // xs:anyType: дерево значения с xsi:type записи WSDL (ObjectResult.Value = Session и т. п.)
  if (decl === undefined || value === null || typeof value !== 'object') return;
  if (decl.kind === 'array') {
    if (Array.isArray(value)) value.forEach((item, position) => stripByTypes(item, decl.item.type, [...segments, position], found, removals));
    return;
  }
  if (decl.kind !== 'record' || Array.isArray(value)) return;
  const actual = actualDecl(decl, value);
  for (const { field, owner } of fieldsWithOwner(actual)) {
    const name = field.name.local;
    if (!Object.hasOwn(value, name)) continue;
    const rule = ruleFor(owner, field.name);
    // `as`: `value` — объект данных без массива (проверено выше); поле читается и удаляется по имени.
    if (rule !== undefined) { found.push({ path: toPointer([...segments, name]), kind: rule.kind, origin: 'type', key: (value as JsonBag)[name] }); delete (value as JsonBag)[name]; continue; }
    const child = (value as JsonBag)[name];
    if (field.max !== 1 && Array.isArray(child)) child.forEach((item, position) => stripByTypes(item, field.type, [...segments, name, position], found, removals));
    else stripByTypes(child, field.type, [...segments, name], found, removals);
  }
}

/**
 * Удаление по указателю (только ключи объектов); возвращает удалённое значение либо ABSENT. Правило пути относится к СКАЛЯРНОМУ ключу: если по пути стоит запись или массив (например, Value,
 * который у фактического типа — Session, а не GUID), правило не применяется и значение остаётся для типовых правил (корневые GUID сохраняются, удаляется только ключ сеанса).
 */
function removeAt(data: unknown, segments: readonly string[]): Json | Absent {
  // `as`: узел — объект данных (проверено typeof/hasOwn рядом); значение клона правится по ключу.
  let node: unknown = data;
  for (const part of segments.slice(0, -1)) { if (node === null || typeof node !== 'object' || !Object.hasOwn(node, part)) return ABSENT; node = (node as JsonBag)[part]; }
  const last = segments.at(-1)!;   // `!`: Object.hasOwn(node, undefined) ищет ключ «undefined», как и без `!`
  if (node === null || typeof node !== 'object' || Array.isArray(node) || !Object.hasOwn(node, last)) return ABSENT;
  const removed = (node as JsonBag)[last]!;   // `!`: ключ есть (hasOwn)
  if (removed !== null && typeof removed === 'object') return ABSENT;
  delete (node as JsonBag)[last];
  return removed;
}


/**
 * Разбор ответа: `ctx = {response, resultName, resultType, keyPaths, replace, replaceKind}` (собирает defineOperation). Декодирование кодеком типов → значение результата без
 * служебных ключей. Возвращает Parsed; точные удалённые пути и строки ключей запечатаны приватно (`sealOmission`).
 * Лексика приводится к путям относительно `data`, из неё исключаются ТОЛЬКО удалённые узлы.
 */
export function projectResponse(ctx: ProjectionContext, node: XmlNode): Readonly<Parsed> {
  const { value, lexical }: { value: JsonObject; lexical: LexicalView } = decodeRecord(ctx.response, node);   // форма результата — по контракту decodeRecord (types.ts пока не типизирован)
  const name = ctx.resultName;
  if (name === null) return Object.freeze(sealOmission<Parsed>({ data: ABSENT, evidence: 'empty_receipt', lexical: Object.freeze([]) }, { paths: [], keys: [] }));
  if (!Object.hasOwn(value, name)) return Object.freeze(sealOmission<Parsed>({ data: ABSENT, evidence: 'value', lexical: Object.freeze([]) }, { paths: [], keys: [] }));
  const data = structuredClone(value[name]!);   // `!`: поле есть (hasOwn)
  const found: FoundKey[] = [];
  // Сначала правила пути операции (replace → operation), затем типовые: один и тот же путь получает происхождение с наибольшим приоритетом.
  for (const rule of [...ctx.replace.map(({ from }) => ({ path: from, kind: ctx.replaceKind!, origin: 'replace' as const })), ...ctx.keyPaths.map(({ path, kind }) => ({ path, kind, origin: 'operation' as const }))]) {   // `!`: replace непуст только у открывателя, вид задан
    const removed = removeAt(data, parsePointer(rule.path));
    if (removed !== ABSENT) found.push({ ...rule, key: removed });
  }
  const removals = new Map<string, number[]>();
  stripByTypes(data, ctx.resultType!, [], found, removals);   // `!`: resultName !== null ⇒ тип результата задан
  const unique = new Map<string, FoundKey>();
  for (const item of found) { const known = unique.get(item.path); if (known === undefined || ORIGIN_RANK[item.origin] < ORIGIN_RANK[known.origin]) unique.set(item.path, item); }
  const kept: LexicalEntry[] = [];
  for (const entry of lexical) {
    if (entry.path[0] !== name) continue;
    const original = entry.path.slice(1);
    if (unique.size === 0) { kept.push({ ...entry, path: original }); continue; }
    const path: (string | number)[] = [];
    let pointer = '';
    for (const part of original) {
      const indices = typeof part === 'number' ? removals.get(pointer) : undefined;
      pointer += toPointer([part]);
      if (unique.has(pointer)) break;
      path.push(indices?.[part as number] ?? part);   // `as`: индексы заданы только для числового части (`typeof part === 'number'`)
    }
    if (path.length === original.length) kept.push({ ...entry, path });
  }
  const parsed: Parsed = { data, evidence: 'value', lexical: Object.freeze(kept) };
  // Точные пути и значения удалённых ключей — приватный перенос (shared.ts: WeakMap): не в Parsed, не в JSON, копиях и снимках; читает только сеанс для проверки отражения.
  sealOmission(parsed, { paths: [...unique.values()].map(({ path, kind, origin }) => Object.freeze({ path, kind, origin })), keys: [...unique.values()].map((item) => item.key) as string[] });   // `as`: значение ключа — Json либо undefined; sealOmission оставляет только непустые строки
  return Object.freeze(parsed);
}
