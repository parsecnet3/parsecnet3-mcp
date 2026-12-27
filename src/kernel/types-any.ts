// Вспомогательный модуль types.ts: кодек xs:anyType. Не экспортируется из index.ts.
// Экспорты: decodeAny, emitAny, emitNil, formatTypeName.
// Потребляет: xml.ts (resolveQName), types-xsd.ts, types-errors.ts, types-sink.ts (тип приёмника) и модель типов (types-table.ts); Json, FieldDecl, LexicalEntry, QName, XmlAttr, XmlNode (contracts/kernel.d.mts, типы). Формы значения: {type,lexical}; {lexical}; дерево {name:{uri,local}, attributes:[{name,value}], children|text}; `null` (xsi:nil) — только на nillable позиции,
// `{nil:true}` на входе — то же состояние и тоже только на nillable позиции. Дерево описывает САМ элемент поля (его `name` равен имени поля); тип в `type` и в xsi:type — `xs:имя` либо `{uri}local` (`{}local` — без пространства).
// Одна политика служебных атрибутов для обеих форм и обоих направлений: xsi:schemaLocation/noNamespaceSchemaLocation запрещены; xsi:nil — булево, при true содержимое пусто; известный xsi:type (xs:*, guid) обязан
// совпадать с содержимым (текст допустим для типа). Лексика типизированного листа собирается одним сборщиком (binary и effectiveType для известного бинарного типа на любой глубине).

// Осознанное ограничение кодека: подготовка атрибутов и склейка текста дерева, а также декодирование base64 при проверке лексики выполняются до списания бюджета и ограничены входным кадром MCP (--max-input-bytes, максимум 16 МиБ).

import type { FieldDecl, Json, LexicalEntry, QName, XmlAttr, XmlNode } from '../../contracts/kernel.d.mts';
import { resolveQName } from './xml.ts';
import type { Sink } from './types-sink.ts';
import type { Entry, TableModel } from './types-table.ts';
import { invalidArguments, invalidResponse } from './types-errors.ts';
import { type LexicalBuild, acceptsExplicitLexical, builtinCodec, collapse, hasExplicitLexicalRule, normalizeExplicitWhitespace, XML_CHAR_INVALID, XML_NCNAME, XS, XSI } from './types-xsd.ts';

/** Приёмник лексики ответа: получает каждую запись LexicalView по мере разбора. */
export type LexicalSink = (entry: LexicalEntry) => void;
/** Путь записи лексики: имена полей и индексы. */
type Path = readonly (string | number)[];
/** Имя и значение атрибута в значении дерева anyType. */
type AttributeValue = { name: { uri: string; local: string }; value: string };
/** Дерево anyType в JSON: `children` либо `text`, не оба. */
type TreeValue = { name: { uri: string; local: string }; attributes: AttributeValue[]; text?: string; children?: (string | Json)[] };
/** Состояние `xsi:nil` и явный `xsi:type` элемента ответа. */
interface ElementMeta { nil: 'absent' | 'false' | 'true'; typeAttr: XmlAttr | undefined; type: QName | null; entry: Entry | undefined }
/** Атрибут, подготовленный к выпуску: значение — строка, у `xsi:type` — QName. */
interface PreparedAttr { readonly name: QName; readonly value: string | QName }
/** Элемент дерева, подготовленный к выпуску; потомки готовятся при выпуске. */
interface PreparedTree { readonly name: QName; readonly attrs: readonly PreparedAttr[]; readonly items: readonly (string | XmlNode)[] }

const XMLNS_URI = 'http://www.w3.org/2000/xmlns/';
const TYPE_TEXT = /^\{([^{}]*)\}(.+)$/;
const SCHEMA_HINTS = new Set(['schemaLocation', 'noNamespaceSchemaLocation']);

const isNode = (item: string | XmlNode): item is XmlNode => typeof item !== 'string';
const textOf = (node: XmlNode): string => (node.content.length === 0 ? '' : node.content.join(''));
const isXsi = (name: QName, local: string): boolean => name.uri === XSI && name.local === local;

/** `xs:имя` для встроенного пространства XSD, иначе `{uri}local` (`{}local` — тип без пространства). */
export function formatTypeName(name: QName): string {
  return name.uri === XS ? `xs:${name.local}` : `{${name.uri}}${name.local}`;
}

function parseTypeName(text: string): QName | null {
  const clark = TYPE_TEXT.exec(text);
  if (clark !== null) return clark[1] !== XMLNS_URI && XML_NCNAME.test(clark[2] as string) && !XML_CHAR_INVALID.test(clark[1] as string) ? { uri: clark[1] as string, local: clark[2] as string } : null;
  return text.startsWith('xs:') && XML_NCNAME.test(text.slice(3)) ? { uri: XS, local: text.slice(3) } : null;
}

/** Булево XSD: `true`/`1` → true, `false`/`0` → false, иное → null. */
function flagOf(value: string): boolean | null {
  const flag = collapse(value);
  if (flag === 'true' || flag === '1') return true;
  return flag === 'false' || flag === '0' ? false : null;
}

/** Явный простой тип требует собственного правила; именованные записи и массивы WSDL не имеют смешанного содержимого. */
function compatible(type: QName, items: readonly (string | XmlNode)[], entry: Entry | undefined): boolean {
  if (entry?.kind === 'any') return true;
  if (entry?.kind === 'record' || entry?.kind === 'array') return items.every((item) => isNode(item) || /^[ \t\n\r]*$/.test(item));
  return !items.some(isNode) && acceptsExplicitLexical(type, items.join(''), entry?.codec);
}

// ───── декодирование ─────
/** Политика служебных атрибутов элемента ответа; возвращает состояние nil (absent/false/true), атрибут и раскрытый xsi:type. */
function elementMeta(node: XmlNode, model: TableModel): ElementMeta {
  let nil: XmlAttr | undefined;
  let type: XmlAttr | undefined;
  for (const attr of node.attrs) {
    if (attr.name.uri !== XSI) continue;
    if (SCHEMA_HINTS.has(attr.name.local)) throw invalidResponse();
    if (attr.name.local === 'nil') nil = attr;
    else if (attr.name.local === 'type') type = attr;
  }
  const flag = nil === undefined ? false : flagOf(nil.value);
  if (flag === null || (flag && node.content.length > 0)) throw invalidResponse();
  const typeName = type === undefined ? null : resolveQName(node, type.value);
  const entry = typeName === null ? undefined : model.resolve(typeName);
  if (typeName !== null && (flag ? !supportedType(typeName, entry) : !compatible(typeName, node.content, entry))) throw invalidResponse();
  return { nil: nil === undefined ? 'absent' : flag ? 'true' : 'false', typeAttr: type, type: typeName, entry };
}

/** Общий сборщик лексики листа: фактический тип и байты известного бинарного типа. */
function leafEntry(path: Path, lexical: string, type: QName | null): LexicalBuild {
  const entry: LexicalBuild = { path, source: 'text', lexical };
  if (type === null) return entry;
  entry.effectiveType = type;
  const normalized = normalizeExplicitWhitespace(type, lexical);
  if (normalized !== lexical) entry.normalized = normalized;
  const codec = builtinCodec(type);
  if (codec?.rootKind === 'base64' || codec?.id === 'hexBinary') {
    const parsed = codec.parse(lexical);
    if (parsed === null) throw invalidResponse();
    entry.binary = parsed.binary as Uint8Array;
  }
  return entry;
}

function typeEntry(path: Path, raw: string, type: QName): LexicalEntry {
  return { path, source: 'type-name', lexical: raw, effectiveType: type, qname: type };
}

function attributesOf(node: XmlNode, attrs: readonly XmlAttr[], path: Path, sink: LexicalSink): AttributeValue[] {
  return attrs.map((attr, index) => {
    const here = [...path, 'attributes', index];
    sink({ path: [...here, 'name'], source: 'attribute-name', lexical: attr.name.local, qname: attr.name });
    if (!isXsi(attr.name, 'type')) {
      sink({ path: [...here, 'value'], source: 'attribute', lexical: attr.value });
      return { name: { uri: attr.name.uri, local: attr.name.local }, value: attr.value };
    }
    const type = resolveQName(node, attr.value);
    sink(typeEntry([...here, 'value'], attr.value, type));
    return { name: { uri: attr.name.uri, local: attr.name.local }, value: formatTypeName(type) };
  });
}

const visibleAttrs = (node: XmlNode): XmlAttr[] => node.attrs.filter((attr) => !isXsi(attr.name, 'nil'));
const sameName = (left: QName, right: QName): boolean => left.uri === right.uri && left.local === right.local;

/** Непрозрачное дерево получает сведения о nillable только по полному имени поля известного типа WSDL. */
function childField(entry: Entry | undefined, name: QName): FieldDecl | undefined {
  const field = entry?.kind === 'array' ? entry.item : entry?.kind === 'record' ? entry.byLocal.get(name.local) : undefined;
  return field !== undefined && sameName(field.name, name) ? field : undefined;
}

function nilValue(node: XmlNode, path: Path, sink: LexicalSink): null {
  sink({ path: [...path, 'name'], source: 'element-name', lexical: node.name.local, qname: node.name });
  attributesOf(node, visibleAttrs(node), path, sink);
  return null;
}

/** Дерево сохраняет порядок содержимого; nil на объявленной позиции занимает отдельный индекс. */
function tree(node: XmlNode, attrs: readonly XmlAttr[], path: Path, sink: LexicalSink, effectiveType: QName | null, model: TableModel, entry: Entry | undefined): TreeValue {
  sink({ path: [...path, 'name'], source: 'element-name', lexical: node.name.local, qname: node.name });
  const out: TreeValue = { name: { uri: node.name.uri, local: node.name.local }, attributes: attributesOf(node, attrs, path, sink) };
  if (!node.content.some(isNode)) {
    out.text = textOf(node);
    if (out.text !== '' || effectiveType !== null) sink(leafEntry([...path, 'text'], out.text, effectiveType));
    return out;
  }
  out.children = node.content.map((item, index) => {
    const here = [...path, 'children', index];
    if (isNode(item)) return nestedTree(item, here, sink, model, childField(entry, item.name));
    sink({ path: here, source: 'text', lexical: item });
    return item;
  });
  return out;
}

const ANY_TYPE: QName = Object.freeze({ uri: XS, local: 'anyType' });
const supportedType = (type: QName, entry: Entry | undefined): boolean => entry !== undefined || hasExplicitLexicalRule(type);

function nestedTree(node: XmlNode, path: Path, sink: LexicalSink, model: TableModel, field: FieldDecl | undefined): TreeValue | null {
  const meta = elementMeta(node, model);
  if (meta.nil !== 'absent' && !field?.nillable) throw invalidResponse();
  if (meta.type !== null && field !== undefined && !model.isDerived(meta.type, field.type)) throw invalidResponse();
  if (meta.nil === 'true') return nilValue(node, path, sink);
  const entry = meta.type === null && field !== undefined ? model.typeOf(field) : meta.entry;
  const effectiveType = meta.type ?? field?.type ?? null;
  return tree(node, visibleAttrs(node), path, sink, effectiveType, model, entry);
}

/** Элемент с одним атрибутом `xsi:type`: явный тип известен (`typeAttr` и `type` заданы вместе). */
type TypedMeta = ElementMeta & { typeAttr: XmlAttr; type: QName };
function typedValue(node: XmlNode, meta: TypedMeta, path: Path, sink: LexicalSink): { type: string; lexical: string } {
  const lexical = textOf(node);
  sink(typeEntry([...path, 'type'], meta.typeAttr.value, meta.type));
  sink(leafEntry([...path, 'lexical'], lexical, meta.type));
  return { type: formatTypeName(meta.type), lexical };
}

/**
 * Значение элемента-поля anyType: {type,lexical}, {lexical} либо дерево. xsi:nil (§13.14): на не-nillable позиции присутствие атрибута (и false) — xml_invalid; на nillable при true
 * (пустое содержимое; явный xsi:type обязан быть подтверждён таблицей кодеков — встроенный xs:* либо тип WSDL; его лексика, QName и обычные принятые атрибуты уходят в LexicalView по правилам дерева)
 * возвращается null, при false читается обычное значение (атрибут false корня в значение не входит).
 * `sink(entry)` получает лексику для проверок безопасности.
 */
export function decodeAny(node: XmlNode, path: Path, sink: LexicalSink, nillable: boolean, model: TableModel): Json {
  const meta = elementMeta(node, model);
  if (meta.nil !== 'absent' && !nillable) throw invalidResponse();
  if (meta.nil === 'true') {
    if (meta.type !== null && !model.isDerived(meta.type, ANY_TYPE)) throw invalidResponse();
    attributesOf(node, node.attrs.filter((attr) => !isXsi(attr.name, 'nil')), path, sink);
    return null;
  }
  const attrs = visibleAttrs(node);
  const simple = !node.content.some(isNode);
  if (attrs.length === 1 && meta.typeAttr !== undefined && simple) return typedValue(node, meta as TypedMeta, path, sink);
  if (attrs.length === 0 && simple) {
    const lexical = textOf(node);
    sink({ path: [...path, 'lexical'], source: 'text', lexical });
    return { lexical };
  }
  return tree(node, attrs, path, sink, meta.type, model, meta.entry);
}
// ───── кодирование (события в приёмник) ─────
const plain = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value) && [Object.prototype, null].includes(Object.getPrototypeOf(value));
const sameKeys = (value: object, keys: readonly string[]): boolean => { const own = Object.keys(value); return own.length === keys.length && keys.every((key) => Object.hasOwn(value, key)); };
const textOk = (value: unknown): value is string => typeof value === 'string' && !XML_CHAR_INVALID.test(value);
const frozenName = (uri: string, local: string): QName => Object.freeze({ uri, local });
const NIL_ATTR: PreparedAttr = Object.freeze({ name: frozenName(XSI, 'nil'), value: 'true' });

function qnameOk(value: unknown): value is QName {
  return plain(value) && sameKeys(value, ['uri', 'local']) && textOk(value.uri) && textOk(value.local) && XML_NCNAME.test(value.local);
}

/** Элемент с xsi:nil="true". */
export function emitNil(sink: Sink, name: QName): void {
  sink.open(name, [NIL_ATTR]);
  sink.close();
}

function prepareAttribute(entry: unknown, seen: Map<string, Set<string>>): PreparedAttr {
  if (!plain(entry) || !sameKeys(entry, ['name', 'value']) || !qnameOk(entry.name) || !textOk(entry.value)) throw invalidArguments();
  const { uri, local } = entry.name;
  if (uri === XMLNS_URI || (uri === '' && local === 'xmlns') || (uri === XSI && SCHEMA_HINTS.has(local))) throw invalidArguments();
  if (!seen.has(uri)) seen.set(uri, new Set());
  if ((seen.get(uri) as Set<string>).has(local)) throw invalidArguments();
  (seen.get(uri) as Set<string>).add(local);
  const name = frozenName(uri, local);
  if (uri === XSI && local === 'nil' && flagOf(entry.value) === null) throw invalidArguments();
  if (uri !== XSI || local !== 'type') return Object.freeze({ name, value: entry.value });
  const type = parseTypeName(entry.value);
  if (type === null) throw invalidArguments();
  return Object.freeze({ name, value: Object.freeze(type) });
}

/** Элемент дерева: форма, атрибуты и политика xsi:*; потомки подготавливаются при выпуске, когда глубина уже учтена приёмником. xsi:nil — только у корня на nillable позиции (§13.14), у потомков запрещён. */
function prepareTree(value: unknown, model: TableModel, root = false): PreparedTree {
  const allowed = ['name', 'attributes', 'children', 'text'];
  if (!plain(value) || !Object.keys(value).every((key) => allowed.includes(key)) || !qnameOk(value.name) || value.name.uri === XMLNS_URI) throw invalidArguments();
  const shaped = (value.children === undefined || Array.isArray(value.children)) && (value.attributes === undefined || Array.isArray(value.attributes))
    && (value.text === undefined || textOk(value.text)) && !(value.children !== undefined && value.text !== undefined);
  if (!shaped) throw invalidArguments();
  const seen = new Map<string, Set<string>>();
  const attrs = ((value.attributes ?? []) as readonly unknown[]).map((entry) => prepareAttribute(entry, seen));
  if (!root && attrs.some((attr) => isXsi(attr.name, 'nil'))) throw invalidArguments();
  const items = (value.children ?? (value.text === undefined ? [] : [value.text])) as readonly (string | XmlNode)[];
  checkPolicy(attrs, items, model);
  return { name: frozenName(value.name.uri, value.name.local), attrs, items };
}

function checkPolicy(attrs: readonly PreparedAttr[], items: readonly (string | XmlNode)[], model: TableModel): void {
  const nil = attrs.find((attr) => isXsi(attr.name, 'nil'));
  const type = attrs.find((attr) => isXsi(attr.name, 'type'));
  const nilled = nil !== undefined && flagOf(nil.value as string) === true;
  if (nilled && items.some((item) => item !== '')) throw invalidArguments();
  if (type === undefined) return;
  const entry = model.resolve(type.value as QName);
  if (nilled ? !supportedType(type.value as QName, entry) : !compatible(type.value as QName, items, entry)) throw invalidArguments();
}

function emitElement(sink: Sink, prepared: PreparedTree, model: TableModel): void {
  sink.open(prepared.name, prepared.attrs);
  for (const item of prepared.items) {
    if (typeof item !== 'string') emitElement(sink, prepareTree(item, model), model);
    else if (!textOk(item)) throw invalidArguments();
    else sink.text(item);
  }
  sink.close();
}

/**
 * Корень дерева. xsi:nil на nillable позиции симметричен чтению: false/0 — обычное содержимое (атрибут не выпускается), true/1 — пустой элемент с xsi:nil="true",
 * проверенным явным xsi:type (подтверждён таблицей кодеков) и обычными атрибутами; на не-nillable позиции — invalid_arguments.
 */
function emitRootTree(sink: Sink, field: FieldDecl, value: unknown, model: TableModel): void {
  const prepared = prepareTree(value, model, true);
  if (prepared.name.uri !== field.name.uri || prepared.name.local !== field.name.local) throw invalidArguments();
  const nil = prepared.attrs.find((attr) => isXsi(attr.name, 'nil'));
  if (nil === undefined) return emitElement(sink, prepared, model);
  if (!field.nillable) throw invalidArguments();
  const others = prepared.attrs.filter((attr) => attr !== nil);
  if (flagOf(nil.value as string) === false) return emitElement(sink, { ...prepared, attrs: others }, model);
  const type = others.find((attr) => isXsi(attr.name, 'type'));
  if (prepared.items.some((item) => item !== '') || (type !== undefined && !model.isDerived(type.value as QName, ANY_TYPE))) throw invalidArguments();
  sink.open(prepared.name, [NIL_ATTR, ...others]);
  return sink.close();
}
function emitTypedForm(sink: Sink, field: FieldDecl, value: Record<string, unknown>, model: TableModel): void {
  const type = typeof value.type === 'string' ? parseTypeName(value.type) : null;
  if (type === null || !textOk(value.lexical) || !compatible(type, [value.lexical], model.resolve(type))) throw invalidArguments();
  sink.open(field.name, [Object.freeze({ name: frozenName(XSI, 'type'), value: Object.freeze(type) })]);
  sink.text(value.lexical);
  sink.close();
}

/** Элемент поля anyType из JSON-значения; `{nil:true}` равносильно `null` и допустимо только на nillable поле. */
export function emitAny(sink: Sink, field: FieldDecl, value: unknown, model: TableModel): void {
  if (!plain(value)) throw invalidArguments();
  if (sameKeys(value, ['nil'])) {
    if (value.nil !== true || !field.nillable) throw invalidArguments();
    return emitNil(sink, field.name);
  }
  if (Object.hasOwn(value, 'name')) return emitRootTree(sink, field, value, model);
  if (sameKeys(value, ['type', 'lexical'])) return emitTypedForm(sink, field, value, model);
  if (!sameKeys(value, ['lexical']) || !textOk(value.lexical)) throw invalidArguments();
  sink.open(field.name, []);
  sink.text(value.lexical);
  sink.close();
  return undefined;
}
