// Вспомогательный модуль types.ts: декодирование узлов XmlNode в JSON строго по декларациям WSDL. Не экспортируется из index.ts.
// Экспорты: decodeTopRecord.
// Потребляет: xml.ts (resolveQName), types-table.ts, types-any.ts, types-xsd.ts, types-errors.ts; FieldDecl, Json, JsonObject, LexicalEntry, LexicalView, QName, RecordType, XmlAttr, XmlNode (contracts/kernel.d.mts, типы). Последовательность полей обязательна по порядку и кратности; лишние элементы,
// неизвестные атрибуты, нетипизированный текст и xsi:nil у не-nillable поля — `xml_invalid` без данных ответа. Лексика всех листьев собирается в LexicalView.

import type { FieldDecl, Json, JsonObject, LexicalEntry, LexicalView, QName, RecordType, XmlAttr, XmlNode } from '../../contracts/kernel.d.mts';
import { resolveQName } from './xml.ts';
import { type LexicalSink, decodeAny } from './types-any.ts';
import { invalidResponse } from './types-errors.ts';
import { type ArrayEntry, type Entry, type Info, type RecordEntry, type SimpleEntry, type TableModel, infoOf } from './types-table.ts';
import { type Codec, type LexicalBuild, acceptsExplicitLexical, collapse, hasExplicitLexicalRule, normalizeExplicitWhitespace, XSI } from './types-xsd.ts';

/** Путь записи лексики: имена полей и индексы. */
type Path = readonly (string | number)[];

const isNode = (item: string | XmlNode): item is XmlNode => typeof item !== 'string';
const isSpace = /^[ \t\n\r]*$/;
const sameName = (left: QName, right: QName): boolean => left.uri === right.uri && left.local === right.local;
const attrOf = (node: XmlNode, local: string): XmlAttr | undefined => node.attrs.find((attr) => attr.name.uri === XSI && attr.name.local === local);

/** Элементы-потомки; текст между ними допустим только из XML-пробелов (запись не смешанная). */
function elementChildren(node: XmlNode): XmlNode[] {
  const kids: XmlNode[] = [];
  for (const item of node.content) {
    if (isNode(item)) kids.push(item);
    else if (!isSpace.test(item)) throw invalidResponse();
  }
  return kids;
}

function assertTypedAttributes(node: XmlNode): void {
  if (node.attrs.some((attr) => attr.name.uri !== XSI || (attr.name.local !== 'nil' && attr.name.local !== 'type'))) throw invalidResponse();
}

/** Три состояния xsi:nil: атрибута нет / false / true; недопустимая лексика — xml_invalid. */
function nilState(node: XmlNode): 'absent' | 'true' | 'false' {
  const attr = attrOf(node, 'nil');
  if (attr === undefined) return 'absent';
  const value = collapse(attr.value);
  if (value === 'true' || value === '1') return 'true';
  if (value === 'false' || value === '0') return 'false';
  throw invalidResponse();
}
/** Явный тип должен совпадать с объявленным или происходить от него. */
function actualType(model: TableModel, node: XmlNode, entry: Entry, attr: XmlAttr): QName;
function actualType(model: TableModel, node: XmlNode, entry: Entry): QName | null;
function actualType(model: TableModel, node: XmlNode, entry: Entry, attr: XmlAttr | undefined = attrOf(node, 'type')): QName | null {
  if (attr === undefined) return null;
  const type = resolveQName(node, attr.value);
  if (!model.isDerived(type, entry.name)) throw invalidResponse();
  return type;
}

function decodeSimple(model: TableModel, entry: SimpleEntry, node: XmlNode, path: Path, sink: LexicalSink): Json {
  const type = actualType(model, node, entry);
  if (node.content.some(isNode)) throw invalidResponse();
  const lexical = node.content.join('');
  const actualCodec = type === null ? undefined : (model.resolve(type) as { readonly codec?: Codec } | undefined)?.codec;
  if (type !== null && actualCodec !== entry.codec && !acceptsExplicitLexical(type, lexical, actualCodec)) throw invalidResponse();
  // Формат JSON определяется объявленным типом поля, даже если на проводе указан более узкий тип.
  const parsed = entry.codec.parse(lexical);
  if (parsed === null) throw invalidResponse();
  const view: LexicalBuild = parsed.binary === undefined ? { path, source: 'text', lexical } : { path, source: 'text', lexical, binary: parsed.binary };
  if (type !== null) {
    const normalized = normalizeExplicitWhitespace(type, lexical);
    if (normalized !== lexical) view.normalized = normalized;
  }
  sink(view);
  return parsed.value;
}

function decodeBody(model: TableModel, entry: RecordEntry, node: XmlNode, path: Path, sink: LexicalSink): JsonObject {
  const kids = elementChildren(node);
  const out: Record<string, Json> = {};
  let at = 0;
  for (const field of entry.fields) {
    const matched: XmlNode[] = [];
    while (at < kids.length && sameName((kids[at] as XmlNode).name, field.name) && (field.max === 'unbounded' || matched.length < field.max)) matched.push(kids[at++] as XmlNode);
    if (matched.length < field.min) throw invalidResponse();
    if (matched.length === 0) continue;
    const key = field.name.local;
    out[key] = field.max === 1
      ? decodeItem(model, field, matched[0] as XmlNode, [...path, key], sink)
      : matched.map((kid, index) => decodeItem(model, field, kid, [...path, key, index], sink));
  }
  if (at !== kids.length) throw invalidResponse();
  return out;
}

function decodeRecordNode(model: TableModel, declared: RecordEntry, node: XmlNode, path: Path, sink: LexicalSink): JsonObject {
  const type = actualType(model, node, declared);
  const entry = type === null ? declared : model.resolve(type) as RecordEntry;
  const body = decodeBody(model, entry, node, path, sink);
  return entry === declared ? body : { $type: entry.name.local, ...body };
}

function decodeArray(model: TableModel, entry: ArrayEntry, node: XmlNode, path: Path, sink: LexicalSink): Json[] {
  actualType(model, node, entry);
  const kids = elementChildren(node);
  const { item } = entry;
  const valid = kids.length >= item.min && (item.max === 'unbounded' || kids.length <= item.max) && kids.every((kid) => sameName(kid.name, item.name));
  if (!valid) throw invalidResponse();
  return kids.map((kid, index) => decodeItem(model, item, kid, [...path, index], sink));
}

/** xsi:nil="true" на nillable позиции: содержимое пусто, явный xsi:type разрешим и совместим с объявленным типом (его лексика и QName — в служебный LexicalView), затем null. */
function decodeNil(model: TableModel, entry: Entry, node: XmlNode, path: Path, sink: LexicalSink): null {
  if (node.content.length > 0) throw invalidResponse();
  const attr = attrOf(node, 'type');
  if (attr === undefined) return null;
  const type = actualType(model, node, entry, attr);
  if (model.resolve(type) === undefined && !hasExplicitLexicalRule(type)) throw invalidResponse();
  sink({ path: [...path, 'type'], source: 'type-name', lexical: attr.value, effectiveType: type, qname: type });
  return null;
}

/** Позиция, на которой xsi:nil вообще допустим, — только nillable (§13.14): присутствие атрибута на не-nillable (в том числе false) — xml_invalid; при false на nillable читается обычное значение. */
function decodeItem(model: TableModel, field: FieldDecl, node: XmlNode, path: Path, sink: LexicalSink): Json {
  const entry = model.typeOf(field);
  if (entry.kind === 'any') return decodeAny(node, path, sink, field.nillable, model);
  assertTypedAttributes(node);
  const nil = nilState(node);
  if (nil !== 'absent' && !field.nillable) throw invalidResponse();
  if (nil === 'true') return decodeNil(model, entry, node, path, sink);
  if (entry.kind === 'simple') return decodeSimple(model, entry, node, path, sink);
  if (entry.kind === 'array') return decodeArray(model, entry, node, path, sink);
  return decodeRecordNode(model, entry, node, path, sink);
}
/** Запись `type` из узла `node` (имя узла проверяет вызывающий): значение и лексика; пути лексики — относительно возвращаемого значения. */
export function decodeTopRecord(type: RecordType, node: XmlNode): { value: JsonObject; lexical: LexicalView } {
  const info = infoOf(type);
  const entry = info === undefined || info.owner !== undefined ? undefined : info.model.resolve(type.name);
  const shaped = node !== null && typeof node === 'object' && Array.isArray(node.content) && Array.isArray(node.attrs);
  if (entry === undefined || entry.kind !== 'record' || entry.decl !== type || !shaped) throw new TypeError('decodeRecord: type — привязанная запись, node — узел parseXml');
  assertTypedAttributes(node);
  if (nilState(node) !== 'absent') throw invalidResponse();
  const lexical: LexicalEntry[] = [];
  const sink: LexicalSink = (item) => lexical.push(Object.freeze(item));
  const value = decodeRecordNode((info as Info).model, entry, node, [], sink);
  return { value, lexical: Object.freeze(lexical) };
}
