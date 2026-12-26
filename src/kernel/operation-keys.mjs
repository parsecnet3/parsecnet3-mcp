// Вспомогательный файл operation.mjs: правила опускания служебных ключей и безопасная проекция декодированного ответа.
// Экспорты: parsePointer, toPointer, declOf, fieldsOfDecl, staticOmissions, projectResponse.
// Потребляет: KeyFieldRule, OmittedKey, Parsed, ContextKeyRule, RefReplacement (contracts/kernel.d.mts); types.mjs (decodeRecord); wsdl-types.mjs (WSDL_TYPES, KEY_FIELD_RULES); shared.mjs (ABSENT).
// Два источника правил (решение 12): тип в графе (объявляющий тип, поле, вид) и путь результата конкретной операции (`keyPaths`), плюс источники `replace`. Конкретные пути внутри
// массивов и производных записей определяются по ФАКТИЧЕСКИ ДЕКОДИРОВАННОМУ типу (`$type`), а не перечисляются заранее. Признак «значение похоже на GUID» не используется.
// Ключ удаляется из данных и из лексики (только удалённые узлы); значения удалённых ключей возвращаются отдельно для проверки отражения.

import { decodeRecord } from './types.mjs';
import { KEY_FIELD_RULES, WSDL_TYPES } from './wsdl-types.mjs';
import { ABSENT, sealOmission } from './shared.mjs';

const keyOf = (name) => `{${name.uri}}${name.local}`;
const sameName = (a, b) => a.uri === b.uri && a.local === b.local;
const ORIGIN_RANK = { replace: 0, operation: 1, type: 2 };

/** Указатель JSON (RFC 6901) → сегменты; корень `""` и недопустимые формы — TypeError. */
export function parsePointer(pointer) {
  if (typeof pointer !== 'string' || !pointer.startsWith('/') || /~(?![01])/.test(pointer)) throw new TypeError('недопустимый указатель JSON');
  return pointer.slice(1).split('/').map((part) => part.replace(/~1/g, '/').replace(/~0/g, '~'));
}
export const toPointer = (segments) => `/${segments.map((part) => String(part).replace(/~/g, '~0').replace(/\//g, '~1')).join('/')}`;

const index = new Map(WSDL_TYPES.map((decl) => [keyOf(decl.name), decl]));
const lookup = (name) => index.get(keyOf(name));
/** Поля записи с объявляющим типом (поля базы идут первыми). */
function fieldsWithOwner(decl) {
  const base = decl.base === null || decl.base === undefined ? [] : (lookup(decl.base) === undefined ? [] : fieldsWithOwner(lookup(decl.base)));
  return [...base, ...decl.fields.map((field) => ({ field, owner: decl.name }))];
}
/** Декларация именованного типа из библиотеки типов WSDL (undefined — неизвестный тип). */
export const declOf = lookup;
export const fieldsOfDecl = (decl) => fieldsWithOwner(decl).map(({ field }) => field);
const ruleFor = (owner, field) => KEY_FIELD_RULES.find((rule) => sameName(rule.declaringType, owner) && sameName(rule.field, field));

/** Статические пути типовых правил по декларации (без массивов и производных типов): то, что известно до чтения ответа. */
function staticTypeKeys(typeName, segments, seen = new Set()) {
  const decl = lookup(typeName);
  if (decl === undefined || decl.kind !== 'record' || seen.has(keyOf(typeName))) return [];
  const next = new Set(seen).add(keyOf(typeName));
  return fieldsWithOwner(decl).flatMap(({ field, owner }) => {
    const rule = ruleFor(owner, field.name);
    if (rule !== undefined) return [{ path: toPointer([...segments, field.name.local]), kind: rule.kind, origin: 'type' }];
    return field.max === 1 ? staticTypeKeys(field.type, [...segments, field.name.local], next) : [];
  });
}

/** `projection.omit`: типовые правила результата + `keyPaths` + источники `replace`; один путь — одна запись (приоритет replace → operation → type). */
export function staticOmissions(resultType, { keyPaths = [], replace, replaceKind }) {
  const all = [
    ...(resultType === null ? [] : staticTypeKeys(resultType, [])),
    ...keyPaths.map(({ path, kind }) => { parsePointer(path); return { path, kind, origin: 'operation' }; }),
    ...replace.map(({ from }) => ({ path: from, kind: replaceKind, origin: 'replace' })),
  ];
  const best = new Map();
  for (const item of all) { const known = best.get(item.path); if (known === undefined || ORIGIN_RANK[item.origin] < ORIGIN_RANK[known.origin]) best.set(item.path, item); }
  return Object.freeze([...best.values()].map((item) => Object.freeze(item)));
}

/** Фактический тип записи: `$type` (локальное имя наследника из WSDL) либо заявленный. */
function actualDecl(declared, value) {
  if (typeof value.$type !== 'string') return declared;
  const found = [...index.values()].find((decl) => decl.kind === 'record' && decl.name.local === value.$type && decl.name.uri === declared.name.uri);
  return found ?? declared;
}

const XSI_URI = 'http://www.w3.org/2001/XMLSchema-instance';
const isTree = (value) => value !== null && typeof value === 'object' && typeof value.name?.local === 'string' && Array.isArray(value.attributes);
/** Фактический тип дерева anyType по xsi:type (`{uri}local`, как его выдаёт декодер): запись из библиотеки типов WSDL либо undefined. */
function treeTypeOf(tree) {
  const attr = tree.attributes.find((item) => item?.name?.uri === XSI_URI && item.name.local === 'type');
  const match = attr === undefined || typeof attr.value !== 'string' ? null : /^\{([^{}]*)\}(.+)$/.exec(attr.value);
  const decl = match === null ? undefined : lookup({ uri: match[1], local: match[2] });
  return decl;
}
/**
 * Дерево anyType: ключевые поля удаляются из `children` по QName фактического типа и по объявленным типам вложенных полей. Индексы нужны для пересчёта путей лексики.
 */
function stripTree(tree, declared, segments, found, removals) {
  if (!Array.isArray(tree.children)) return;
  const actual = treeTypeOf(tree) ?? declared;
  const fields = actual?.kind === 'record' ? fieldsWithOwner(actual) : [];
  const kept = [];
  const shifted = [];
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
function stripByTypes(value, typeName, segments, found, removals) {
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
    if (rule !== undefined) { found.push({ path: toPointer([...segments, name]), kind: rule.kind, origin: 'type', key: value[name] }); delete value[name]; continue; }
    const child = value[name];
    if (field.max !== 1 && Array.isArray(child)) child.forEach((item, position) => stripByTypes(item, field.type, [...segments, name, position], found, removals));
    else stripByTypes(child, field.type, [...segments, name], found, removals);
  }
}

/**
 * Удаление по указателю (только ключи объектов); возвращает удалённое значение либо ABSENT. Правило пути относится к СКАЛЯРНОМУ ключу: если по пути стоит запись или массив (например, Value,
 * который у фактического типа — Session, а не GUID), правило не применяется и значение остаётся для типовых правил (корневые GUID сохраняются, удаляется только ключ сеанса).
 */
function removeAt(data, segments) {
  let node = data;
  for (const part of segments.slice(0, -1)) { if (node === null || typeof node !== 'object' || !Object.hasOwn(node, part)) return ABSENT; node = node[part]; }
  const last = segments.at(-1);
  if (node === null || typeof node !== 'object' || Array.isArray(node) || !Object.hasOwn(node, last)) return ABSENT;
  const removed = node[last];
  if (removed !== null && typeof removed === 'object') return ABSENT;
  delete node[last];
  return removed;
}


/**
 * Разбор ответа: `ctx = {response, resultName, resultType, keyPaths, replace, replaceKind}` (собирает defineOperation). Декодирование кодеком типов → значение результата без
 * служебных ключей. Возвращает Parsed; точные удалённые пути и строки ключей запечатаны приватно (`sealOmission`).
 * Лексика приводится к путям относительно `data`, из неё исключаются ТОЛЬКО удалённые узлы.
 */
export function projectResponse(ctx, node) {
  const { value, lexical } = decodeRecord(ctx.response, node);
  const name = ctx.resultName;
  if (name === null) return Object.freeze(sealOmission({ data: ABSENT, evidence: 'empty_receipt', lexical: Object.freeze([]) }, { paths: [], keys: [] }));
  if (!Object.hasOwn(value, name)) return Object.freeze(sealOmission({ data: ABSENT, evidence: 'value', lexical: Object.freeze([]) }, { paths: [], keys: [] }));
  const data = structuredClone(value[name]);
  const found = [];
  // Сначала правила пути операции (replace → operation), затем типовые: один и тот же путь получает происхождение с наибольшим приоритетом.
  for (const rule of [...ctx.replace.map(({ from }) => ({ path: from, kind: ctx.replaceKind, origin: 'replace' })), ...ctx.keyPaths.map(({ path, kind }) => ({ path, kind, origin: 'operation' }))]) {
    const removed = removeAt(data, parsePointer(rule.path));
    if (removed !== ABSENT) found.push({ ...rule, key: removed });
  }
  const removals = new Map();
  stripByTypes(data, ctx.resultType, [], found, removals);
  const unique = new Map();
  for (const item of found) { const known = unique.get(item.path); if (known === undefined || ORIGIN_RANK[item.origin] < ORIGIN_RANK[known.origin]) unique.set(item.path, item); }
  const kept = [];
  for (const entry of lexical) {
    if (entry.path[0] !== name) continue;
    const original = entry.path.slice(1);
    if (unique.size === 0) { kept.push({ ...entry, path: original }); continue; }
    const path = [];
    let pointer = '';
    for (const part of original) {
      const indices = typeof part === 'number' ? removals.get(pointer) : undefined;
      pointer += toPointer([part]);
      if (unique.has(pointer)) break;
      path.push(indices?.[part] ?? part);
    }
    if (path.length === original.length) kept.push({ ...entry, path });
  }
  const parsed = { data, evidence: 'value', lexical: Object.freeze(kept) };
  // Точные пути и значения удалённых ключей — приватный перенос (shared.mjs: WeakMap): не в Parsed, не в JSON, копиях и снимках; читает только сеанс для проверки отражения.
  sealOmission(parsed, { paths: [...unique.values()].map(({ path, kind, origin }) => Object.freeze({ path, kind, origin })), keys: [...unique.values()].map((item) => item.key) });
  return Object.freeze(parsed);
}
