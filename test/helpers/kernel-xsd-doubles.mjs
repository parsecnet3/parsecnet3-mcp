// Тестовая оснастка: двойники слоя XML/SOAP/кодеков типов (xml, soap, types, schema, wsdl-types) по контракту contracts/kernel.d.mts — только для тестов исполнителя операций. Двойники позволяют
// проверять исполнитель независимо от реальных модулей этого слоя; test/helpers/kernel-doubles-env.mjs подменяет модули этими двойниками (при REAL_TYPE_LAYER=1 подмены нет). Двойники минимальны: простые типы, записи, ArrayOfX,
// nillable, anyType (текст/дерево), SOAP 1.1/1.2, Fault; схемы кодеков простых типов совпадают со схемами реальной реализации (проверяет kernel-type-model-projection.test.mjs в обоих режимах); привязанные копии замораживаются глубоко,
// а повторный bind сравнивает декларации без учёта порядка свойств. Из src/ импортируются только errors.mjs и shared.mjs. Реальных адресов и данных нет.
import { KernelError } from '../../src/kernel/errors.mjs';
import { BUILTIN_NAMES, KEY_RULES_LIKE, MS, NS, q, TYPES, XS, arrayOf, field, ms, opt, record, simpleEnum, xsd } from './kernel-type-decls.mjs';

export { BUILTIN_NAMES, MS, NS, TYPES, XS, arrayOf, field, ms, opt, q, record, simpleEnum, xsd };
const XSI = 'http://www.w3.org/2001/XMLSchema-instance';
const ENVELOPE = { '1.1': 'http://schemas.xmlsoap.org/soap/envelope/', '1.2': 'http://www.w3.org/2003/05/soap-envelope' };
const MIME = { '1.1': /^text\/xml(?:\s*;|$)/i, '1.2': /^application\/soap\+xml(?:\s*;|$)/i };
const keyOf = (name) => `{${name.uri}}${name.local}`;
/** Признак двойника (в режиме реальной реализации у соответствующих функций его нет). */
export const IS_DOUBLE = true;

// ───────── ошибки ─────────
const err = (code, extra = {}) => new KernelError({ code, phase: 'method', outcome: null, closeState: 'not_attempted', ...extra });
const xmlInvalid = () => err('xml_invalid');

export const WSDL_TYPES = TYPES;
export const KEY_FIELD_RULES = Object.freeze(KEY_RULES_LIKE.map((rule) => Object.freeze(rule)));
const BUILTIN = BUILTIN_NAMES;
// ───────── таблица кодеков ─────────
const tables = new WeakMap();      // привязанная декларация → таблица
const fieldTables = new WeakMap(); // привязанное поле → таблица
const fieldOwners = new WeakMap(); // привязанное поле → привязанная запись (или массив), которой оно принадлежит
const models = new WeakMap();      // привязанное значение → проекция модели (стабильна, как у реальной реализации)
const modelEntries = new WeakMap(); // таблица → построитель записи проекции (закрыт, в публичную таблицу не выставляется)
/** Поля записи с учётом базовых типов: первыми идут поля базы. */
export function allFields(table, decl) {
  const base = decl.base === null || decl.base === undefined ? [] : allFields(table, table.lookup(decl.base));
  return [...base, ...decl.fields];
}
/** Каноническая запись декларации: свойства объектов — по алфавиту (порядок не значим), порядок элементов массивов сохраняется (он значим: поля, перечисление). */
const canonical = (decl) => JSON.stringify(decl, (key, value) => (value !== null && typeof value === 'object' && !Array.isArray(value) ? Object.fromEntries(Object.keys(value).sort().map((name) => [name, value[name]])) : value));
export function compileTypes(decls) {
  const map = new Map([...BUILTIN, ...decls.map((d) => d.name)].map((name) => [keyOf(name), { kind: 'simple', name, base: null }]));
  for (const decl of decls) map.set(keyOf(decl.name), decl);
  // Запись проекции модели типов (контракт TypeModelEntry): строится лениво и один раз на имя; поля записи — с полями базы впереди, как у реальной реализации.
  // Построение идёт только «вверх» (поля базы берутся из привязанной копии базы) и «вниз» (наследники), а не от наследника обратно к записи базы, — иначе база ↔ наследник зацикливаются.
  // Запись с наследниками сбрасывается из кэша, когда `bind` добавляет нового наследника (у реальной реализации запись пересобирается при росте числа наследников).
  const bounds = new Map();      // ключ → привязанная копия типа (одна на имя, как у реальной реализации)
  const entryViews = new Map();
  const invalidName = (name) => name === null || typeof name !== 'object' || typeof name.uri !== 'string' || typeof name.local !== 'string' || name.local === '';
  /** Привязанная копия — независимая от входной и замороженная ГЛУБОКО (имя, база, массив перечисления, поля и их имена/типы), как у реальной реализации: копия общая и кэшируется. */
  const deepFreeze = (value) => { if (value !== null && typeof value === 'object' && !Object.isFrozen(value)) { Object.freeze(value); for (const item of Object.values(value)) deepFreeze(item); } return value; };
  const bindCopy = (decl) => {
    const copy = structuredClone(decl);
    const register = (f) => { fieldTables.set(f, table); return f; };
    if (copy.kind === 'record') copy.fields = copy.fields.map(register);
    if (copy.kind === 'array') copy.item = register(copy.item);
    deepFreeze(copy);
    tables.set(copy, table);
    if (copy.kind === 'record') for (const f of copy.fields) fieldOwners.set(f, copy);
    if (copy.kind === 'array') fieldOwners.set(copy.item, copy);
    return copy;
  };
  const boundOf = (name) => {
    const key = keyOf(name);
    if (!bounds.has(key)) bounds.set(key, bindCopy(table.lookup(name)));
    return bounds.get(key);
  };
  const baseOf = (decl) => (decl.base === null || decl.base === undefined ? undefined : map.get(keyOf(decl.base)));
  const fieldsOf = (bound) => [...(bound.base === null || bound.base === undefined ? [] : fieldsOf(boundOf(bound.base))), ...bound.fields];
  const codecOf = (bound) => Object.freeze({ id: bound.enumeration === undefined ? bound.name.local : 'enumeration', rootKind: table.rootKind(bound.name),
    schema: (direction) => (bound.enumeration === undefined ? simpleSchema(bound.name.local, direction) : { type: 'string', enum: [...bound.enumeration] }) });
  const modelEntry = (name) => {
    const key = keyOf(name);
    if (!entryViews.has(key)) entryViews.set(key, buildEntry(name));
    return entryViews.get(key);
  };
  const buildEntry = (name) => {
    const bound = boundOf(name);
    if (bound.kind === 'simple') return Object.freeze(keyOf(name) === keyOf({ uri: XS, local: 'anyType' }) ? { kind: 'any', name: bound.name, decl: bound } : { kind: 'simple', name: bound.name, decl: bound, codec: codecOf(bound) });
    if (bound.kind === 'array') return Object.freeze({ kind: 'array', name: bound.name, decl: bound, item: bound.item });
    return Object.freeze({ kind: 'record', name: bound.name, decl: bound, fields: Object.freeze(fieldsOf(bound)), descendants: Object.freeze(table.derivedOf(name).map((d) => modelEntry(d.name))) });
  };
  /** Связи новой декларации (как у реальной реализации): база — запись, типы полей разрешимы (собственное имя допустимо). */
  const checkLinks = (decl) => {
    const own = keyOf(decl.name);
    const need = (name) => { if (keyOf(name) !== own && !map.has(keyOf(name))) throw new TypeError(`${decl.name.local}: неразрешимый тип ${name.local}`); };
    if (decl.kind === 'array') need(decl.item.type);
    if (decl.kind !== 'record') return;
    if (decl.base !== null && decl.base !== undefined) { need(decl.base); if (map.get(keyOf(decl.base))?.kind !== 'record') throw new TypeError(`${decl.name.local}: база не запись`); }
    for (const f of decl.fields) need(f.type);
  };
  const table = {
    derivedOf(name) { const out = []; const visit = (n) => { for (const d of map.values()) if (d.kind === 'record' && d.base && keyOf(d.base) === keyOf(n)) { out.push(d); visit(d.name); } }; visit(name); return out; },
    lookup(name) { const decl = map.get(keyOf(name)); if (decl === undefined) throw new TypeError('неразрешимый QName'); return decl; },
    bind(decl) {
      if (decl === null || typeof decl !== 'object' || !['record', 'array', 'simple'].includes(decl.kind)) throw new TypeError('bind принимает декларацию типа, а не FieldDecl');
      const owner = tables.get(decl);
      if (owner !== undefined) { if (owner !== table) throw new TypeError('bind: декларация привязана к другой таблице'); return decl; }
      if (invalidName(decl.name)) throw new TypeError('bind: имя типа — QName {uri, local}');
      const key = keyOf(decl.name);
      const known = map.get(key);
      if (known !== undefined) {
        if (canonical(known) !== canonical(decl)) throw new TypeError(`${decl.name.local}: имя уже занято другой декларацией`);
        return boundOf(decl.name);
      }
      checkLinks(decl);
      const copy = bindCopy(decl);
      map.set(key, copy);
      bounds.set(key, copy);
      if (copy.kind === 'record') for (let base = baseOf(copy); base !== undefined; base = baseOf(base)) entryViews.delete(keyOf(base.name));
      return copy;
    },
    rootKind(type) {
      const decl = table.lookup(type);
      if (type.uri === NS && type.local === 'GuidResult') return 'guid_result';
      if (type.uri === NS && type.local === 'StringResult') return 'string_result';
      if (decl.kind === 'array') return 'array';
      if (decl.kind === 'record') return 'record';
      return type.local === 'string' ? 'string' : type.local === 'base64Binary' ? 'base64' : 'scalar';
    },
  };
  modelEntries.set(table, {
    entry: modelEntry,
    resolve(name) { if (invalidName(name)) throw new TypeError('resolve: QName {uri, local}'); return map.has(keyOf(name)) ? modelEntry(name) : undefined; },
  });
  return Object.freeze(table);
}
/**
 * Проекция модели типов (контракт `typeModelOf`, contracts/kernel.d.mts): для привязанной декларации или поля ЛЮБОЙ таблицы двойника — замороженная проекция ЕЁ таблицы
 * `{owner, resolve, typeOf}`; копия, непривязанное значение и примитив дают `undefined`. `typeOf` отвергает (TypeError) чужое и непривязанное поле.
 */
export function typeModelOf(value) {
  if (value === null || typeof value !== 'object') return undefined;
  const table = tables.get(value) ?? fieldTables.get(value);
  if (table === undefined) return undefined;
  if (!models.has(value)) {
    const { entry, resolve } = modelEntries.get(table);
    models.set(value, Object.freeze({
      owner: fieldOwners.get(value),
      resolve,
      typeOf(field) {
        if (field === null || typeof field !== 'object' || fieldTables.get(field) !== table || !fieldOwners.has(field)) throw new TypeError('typeOf: поле должно быть привязано этой таблицей');
        return entry(field.type);
      },
    }));
  }
  return models.get(value);
}
const tableOf = (bound) => { const table = tables.get(bound) ?? fieldTables.get(bound); if (table === undefined) throw new TypeError('декларация не привязана'); return table; };

// ───────── XML ─────────
/** Пробелы XML/XSD: только #x20, #x9, #xA, #xD (JS `trim()` режет ещё NBSP, U+2028 и другие — двойник обязан вести себя как схема). */
const xmlTrim = (text) => text.replace(/^[ \t\r\n]+|[ \t\r\n]+$/g, '');
const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const decodeEntities = (text) => text.replace(/&(#x[0-9a-fA-F]+|#\d+|\w+);/g, (m, body) => {
  if (body[0] === '#') return String.fromCodePoint(body[1] === 'x' ? parseInt(body.slice(2), 16) : Number(body.slice(1)));
  if (!(body in ENTITIES)) throw xmlInvalid();
  return ENTITIES[body];
});
const scopes = new WeakMap();
const RE_ATTR = /([\w:.-]+)\s*=\s*("([^"]*)"|'([^']*)')/g;

/** Минимальный разбор XML с пространствами имён (комментарии, CDATA, сущности); DOCTYPE запрещён. */
export function parseXml(bytes, budget) {
  let text;
  try { text = new TextDecoder('utf-8', { fatal: true }).decode(bytes); } catch { throw xmlInvalid(); }
  if (/<!DOCTYPE/i.test(text)) throw xmlInvalid();
  const stack = [];
  let root = null;
  let nodes = 0;
  const count = (n) => { nodes += n; if (nodes > budget.maxNodes) throw err('xml_nodes_limit', { limit: { name: 'xml-max-nodes', max: budget.maxNodes, actual: nodes } }); };
  const addText = (value) => { if (stack.length > 0 && value !== '') { count(1); stack.at(-1).node.content.push(value); } else if (xmlTrim(value) !== '') throw xmlInvalid(); };
  let i = 0;
  while (i < text.length) {
    const lt = text.indexOf('<', i);
    if (lt === -1) { addText(decodeEntities(text.slice(i))); break; }
    if (lt > i) addText(decodeEntities(text.slice(i, lt)));
    if (text.startsWith('<?', lt)) { i = text.indexOf('?>', lt) + 2; if (i < 2) throw xmlInvalid(); continue; }
    if (text.startsWith('<!--', lt)) { i = text.indexOf('-->', lt) + 3; if (i < 3) throw xmlInvalid(); continue; }
    if (text.startsWith('<![CDATA[', lt)) { const end = text.indexOf(']]>', lt); if (end < 0) throw xmlInvalid(); addText(text.slice(lt + 9, end)); i = end + 3; continue; }
    const gt = text.indexOf('>', lt);
    if (gt < 0) throw xmlInvalid();
    const inner = text.slice(lt + 1, gt);
    i = gt + 1;
    if (inner[0] === '/') {
      const open = stack.pop();
      if (open === undefined || open.tag !== xmlTrim(inner.slice(1))) throw xmlInvalid();
      continue;
    }
    const selfClosing = inner.endsWith('/');
    const body = selfClosing ? inner.slice(0, -1) : inner;
    const tag = /^[\w:.-]+/.exec(body)?.[0];
    if (tag === undefined) throw xmlInvalid();
    if (stack.length + 1 > budget.maxDepth) throw err('xml_depth_limit', { limit: { name: 'xml-max-depth', max: budget.maxDepth, actual: stack.length + 1 } });
    count(1);
    const scope = new Map(stack.length > 0 ? stack.at(-1).scope : [['xml', 'http://www.w3.org/XML/1998/namespace']]);
    const rawAttrs = [...body.slice(tag.length).matchAll(RE_ATTR)].map((m) => [m[1], decodeEntities(m[3] ?? m[4])]);
    for (const [name, value] of rawAttrs) { if (name === 'xmlns') scope.set('', value); else if (name.startsWith('xmlns:')) scope.set(name.slice(6), value); }
    const split = (name, useDefault) => { const [p, l] = name.includes(':') ? name.split(':') : ['', name]; const uri = scope.get(p) ?? (p === '' ? '' : null); if (uri === null) throw xmlInvalid(); return { uri: p === '' && !useDefault ? '' : uri, local: l }; };
    const attrs = rawAttrs.filter(([name]) => name !== 'xmlns' && !name.startsWith('xmlns:')).map(([name, value]) => { count(1); return { name: split(name, false), value }; });
    const node = { name: split(tag, true), attrs, content: [] };
    scopes.set(node, scope);
    if (stack.length > 0) stack.at(-1).node.content.push(node); else if (root === null) root = node; else throw xmlInvalid();
    if (!selfClosing) stack.push({ tag, node, scope });
  }
  if (root === null || stack.length > 0) throw xmlInvalid();
  return root;
}
export function resolveQName(node, lexical) {
  const scope = scopes.get(node);
  const [p, l] = lexical.includes(':') ? lexical.split(':') : ['', lexical];
  if (scope === undefined || (!scope.has(p) && p !== '')) throw xmlInvalid();
  return { uri: scope.get(p) ?? '', local: l };
}
const children = (node) => node.content.filter((c) => typeof c !== 'string');
const textOf = (node) => node.content.filter((c) => typeof c === 'string').join('');

// ───────── SOAP ─────────
const escapeText = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/\r/g, '&#13;');
const invalidArgs = () => new KernelError({ code: 'invalid_arguments', phase: 'validate', outcome: 'not_sent', closeState: 'not_attempted' });
const SCALARS = new Set(['string', 'number', 'boolean']);

function encodeValue(table, name, fieldDecl, value) {
  if (value === null) { if (!fieldDecl.nillable) throw invalidArgs(); return `<${name} xmlns:i="${XSI}" i:nil="true"/>`; }
  const decl = table.lookup(fieldDecl.type);
  if (decl.kind === 'array') {
    if (!Array.isArray(value)) throw invalidArgs();
    const inner = value.map((v) => encodeValue(table, decl.item.name.local, decl.item, v)).join('');
    return inner === '' ? `<${name}/>` : `<${name}>${inner}</${name}>`;
  }
  if (decl.kind === 'record') {
    if (value === null || typeof value !== 'object' || Array.isArray(value)) throw invalidArgs();
    const fields = allFields(table, decl);
    if (!Object.keys(value).every((k) => fields.some((f) => f.name.local === k))) throw invalidArgs();
    const inner = fields.filter((f) => Object.hasOwn(value, f.name.local)).map((f) => encodeField(table, f, value[f.name.local])).join('');
    return inner === '' ? `<${name}/>` : `<${name}>${inner}</${name}>`;
  }
  const scalar = fieldDecl.type.local === 'anyType' ? (value !== null && typeof value === 'object' && SCALARS.has(typeof value.lexical) ? value.lexical : null) : value;
  if (scalar === null || !SCALARS.has(typeof scalar)) throw invalidArgs();
  const text = escapeText(scalar);
  return text === '' ? `<${name}/>` : `<${name}>${text}</${name}>`;
}
function encodeField(table, fieldDecl, value) {
  const many = fieldDecl.max !== 1;
  if (many && Array.isArray(value)) return value.map((v) => encodeValue(table, fieldDecl.name.local, fieldDecl, v)).join('');
  return encodeValue(table, fieldDecl.name.local, fieldDecl, value);
}
export function encodeFields(type, fields) {
  return fields.map(({ field: f, value }) => ({ name: f.name, attrs: [], content: [String(value)] }));
}
export function encodeSoap(binding, fields, budget) {
  const inner = fields.map(({ field: f, value }) => {
    if (value !== null && typeof value === 'object' && 'slot' in value) throw new TypeError('ManagedSlot должен быть подставлен ядром');
    return encodeField(tableOf(f), f, value);
  }).join('');
  const { uri, local } = binding.requestQName;
  const open = `<${local} xmlns="${uri}"`;
  const body = `<?xml version="1.0" encoding="utf-8"?><s:Envelope xmlns:s="${ENVELOPE[binding.version]}"><s:Body>${inner === '' ? `${open}/>` : `${open}>${inner}</${local}>`}</s:Body></s:Envelope>`;
  const bytes = new TextEncoder().encode(body);
  if (bytes.length > budget.maxRequestBytes) throw new KernelError({ code: 'soap_request_limit', phase: 'validate', outcome: 'not_sent', closeState: 'not_attempted', limit: { name: 'max-soap-request', max: budget.maxRequestBytes, actual: bytes.length } });
  return binding.version === '1.1'
    ? { version: '1.1', contentType: 'text/xml; charset=utf-8', soapAction: `"${binding.action}"`, body: bytes }
    : { version: '1.2', contentType: `application/soap+xml; charset=utf-8; action="${binding.action}"`, soapAction: null, body: bytes };
}
export function decodeSoap(binding, reply, budget) {
  // Версия и MIME до структуры: MIME чужой версии — soap_version_mismatch, неизвестный MIME — http_status (не 200) либо xml_invalid.
  const mime = typeof reply.contentType === 'string' ? reply.contentType : '';
  if (!MIME[binding.version].test(mime)) {
    if (MIME[binding.version === '1.1' ? '1.2' : '1.1'].test(mime)) throw err('soap_version_mismatch');
    throw err(reply.status !== 200 ? 'http_status' : 'xml_invalid');
  }
  let root;
  try { root = parseXml(reply.body, budget); } catch (error) {
    if (reply.status !== 200 && error.code === 'xml_invalid') throw err('http_status');
    throw error;
  }
  const other = binding.version === '1.1' ? '1.2' : '1.1';
  if (root.name.local !== 'Envelope') { if (reply.status !== 200) throw err('http_status'); throw xmlInvalid(); }
  if (root.name.uri === ENVELOPE[other]) throw err('soap_version_mismatch');
  if (root.name.uri !== ENVELOPE[binding.version]) throw xmlInvalid();
  const parts = children(root);
  const body = parts.find((p) => p.name.local === 'Body' && p.name.uri === root.name.uri);
  const header = parts.find((p) => p.name.local === 'Header');
  if (body === undefined) throw xmlInvalid();
  const [first, ...rest] = children(body);
  if (first === undefined || rest.length > 0) throw xmlInvalid();
  if (first.name.local === 'Fault' && first.name.uri === root.name.uri) return { fault: true, version: binding.version, httpStatus: reply.status };
  if (reply.status !== 200) throw err('http_status');
  if (header !== undefined && children(header).some((h) => h.attrs.some((a) => a.name.local === 'mustUnderstand' && (a.value === '1' || a.value === 'true')))) throw err('soap_header_unsupported');
  if (first.name.uri !== binding.responseQName.uri || first.name.local !== binding.responseQName.local) throw xmlInvalid();
  return first;
}

// ───────── декодирование записей ─────────
const INTS = new Set(['int', 'short', 'unsignedByte', 'unsignedInt']);
const LONGS = new Set(['long', 'unsignedLong']);
const RANGES = { int: [-(2n ** 31n), 2n ** 31n - 1n], short: [-(2n ** 15n), 2n ** 15n - 1n], unsignedByte: [0n, 255n], unsignedInt: [0n, 2n ** 32n - 1n], long: [-(2n ** 63n), 2n ** 63n - 1n], unsignedLong: [0n, 2n ** 64n - 1n] };
function decodeSimple(typeName, text) {
  const t = typeName.local;
  if (t === 'string' || t === 'anyType') return text;
  const trimmed = text.replace(/^[ \t\r\n]+|[ \t\r\n]+$/g, '');                  // пробелы по XSD, не JS trim
  if (t === 'guid' && !/^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/.test(trimmed)) throw xmlInvalid();
  if (INTS.has(t) || LONGS.has(t)) {
    if (!/^[+-]?\d+$/.test(trimmed)) throw xmlInvalid();
    const value = BigInt(trimmed);
    const [low, high] = RANGES[t];
    if (value < low || value > high) throw xmlInvalid();                        // границы xs:int и др.: 2147483648 не xs:int
    return INTS.has(t) ? Number(value) : String(value);
  }
  if (t === 'boolean') { if (!['true', 'false', '1', '0'].includes(trimmed)) throw xmlInvalid(); return trimmed === 'true' || trimmed === '1'; }
  return trimmed;
}
function anyTree(node, path, lexical) {
  lexical.push({ path, source: 'element-name', lexical: node.name.local, qname: node.name });
  const parts = node.content.map((c, i) => { if (typeof c === 'string') { lexical.push({ path: [...path, i], source: 'text', lexical: c }); return c; } return anyTree(c, [...path, i], lexical); });
  return { name: node.name, attributes: node.attrs.map((a) => ({ name: a.name, value: a.value })), children: parts };
}
/** Запись с возможным производным типом: xsi:type должен разрешаться в объявленного наследника (иначе xml_invalid); результат несёт $type (локальное имя). */
function decodeRecordElement(table, decl, node, path, lexical) {
  const attr = node.attrs.find((a) => a.name.uri === XSI && a.name.local === 'type');
  if (attr === undefined) return decodeFields(table, decl, node, path, lexical);
  let actual;
  try { actual = table.lookup(resolveQName(node, xmlTrim(attr.value))); } catch { throw xmlInvalid(); }
  if (actual === decl) return decodeFields(table, decl, node, path, lexical);
  if (actual.kind !== 'record' || !table.derivedOf(decl.name).includes(actual)) throw xmlInvalid();
  return { $type: actual.name.local, ...decodeFields(table, actual, node, path, lexical) };
}
function decodeElement(table, fieldDecl, node, path, lexical) {
  const nil = node.attrs.find((a) => a.name.uri === XSI && a.name.local === 'nil');
  if (nil !== undefined && !['true', 'false', '1', '0'].includes(xmlTrim(nil.value))) throw xmlInvalid();    // xs:boolean по XSD
  if (nil !== undefined && ['true', '1'].includes(xmlTrim(nil.value))) {
    if (!fieldDecl.nillable || node.content.length > 0) throw xmlInvalid();
    return null;
  }
  const decl = table.lookup(fieldDecl.type);
  if (decl.kind === 'record') return decodeRecordElement(table, decl, node, path, lexical);
  if (decl.kind === 'array') return decodeItems(table, decl.item, children(node), path, lexical, node);
  const typeAttr = node.attrs.find((a) => a.name.uri === XSI && a.name.local === 'type');
  if (typeAttr !== undefined && fieldDecl.type.local !== 'anyType') {                       // скаляр: xsi:type обязан разрешаться в объявленный тип
    let named; try { named = resolveQName(node, xmlTrim(typeAttr.value)); } catch { throw xmlInvalid(); }
    if (named.uri !== fieldDecl.type.uri || named.local !== fieldDecl.type.local) throw xmlInvalid();
  }
  if (children(node).length > 0 && fieldDecl.type.local !== 'anyType') throw xmlInvalid();
  if (fieldDecl.type.local === 'anyType') {
    if (children(node).length > 0) return anyTree(node, path, lexical);
    lexical.push({ path, source: 'text', lexical: textOf(node) });
    return { lexical: textOf(node) };
  }
  const text = textOf(node);
  if (decl.enumeration !== undefined && !decl.enumeration.includes(text)) throw xmlInvalid();
  const entry = { path, source: 'text', lexical: text };
  if (fieldDecl.type.local === 'base64Binary') entry.binary = new Uint8Array(Buffer.from(xmlTrim(text), 'base64'));
  lexical.push(entry);
  return decodeSimple(decl.base ?? fieldDecl.type, text);
}
function decodeItems(table, itemField, kids, path, lexical, owner) {
  if (owner.content.some((c) => typeof c === 'string' && xmlTrim(c) !== '')) throw xmlInvalid();
  const same = kids.every((k) => k.name.uri === itemField.name.uri && k.name.local === itemField.name.local);
  if (!same || (itemField.max !== 'unbounded' && kids.length > itemField.max) || kids.length < itemField.min) throw xmlInvalid();
  return kids.map((k, index) => decodeElement(table, itemField, k, [...path, index], lexical));
}
function decodeFields(table, decl, node, path, lexical) {
  if (node.content.some((c) => typeof c === 'string' && xmlTrim(c) !== '')) throw xmlInvalid();
  const kids = children(node);
  const value = {};
  let at = 0;
  for (const f of allFields(table, decl)) {
    const mine = [];
    while (at < kids.length && kids[at].name.uri === f.name.uri && kids[at].name.local === f.name.local) { mine.push(kids[at]); at += 1; }
    if (mine.length < f.min || (f.max !== 'unbounded' && mine.length > f.max)) throw xmlInvalid();
    if (mine.length === 0) continue;
    const sub = [...path, f.name.local];
    value[f.name.local] = f.max === 1 ? decodeElement(table, f, mine[0], sub, lexical) : mine.map((n, index) => decodeElement(table, f, n, [...sub, index], lexical));
  }
  if (at < kids.length) throw xmlInvalid();
  return value;
}
export function decodeRecord(boundRecord, node) {
  const table = tableOf(boundRecord);
  const lexical = [];
  const value = decodeFields(table, boundRecord, node, [], lexical);
  return { value, lexical };
}

// ───────── схемы ─────────
// Схемы простых типов — те же, что публикует реальный types-xsd.mjs (src/kernel/types-xsd.mjs): значения выписаны сюда, модуль не импортируется (двойник не зависит от реального кода).
// Целые узкие — с границами типа; широкие (long, unsignedLong) — на входе число в безопасном диапазоне JS либо строка-лексика, на выходе строка (число теряло бы точность).
const GUID_RE = '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$';
const SAFE_MAX = 2 ** 53 - 1;
const WS_RE = '[ \\t\\n\\r]*';
const DATETIME_BODY = '-?[0-9]{4,}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(\\.[0-9]+)?(Z|[+-][0-9]{2}:[0-9]{2})?';
const DECIMAL_BODY = '[+-]?([0-9]+(\\.[0-9]*)?|\\.[0-9]+)';
const BASE64_OUTPUT_NOTE = 'base64Binary (XSD): шаблон — только необходимое условие; каноническую форму (длина кратна 4, padding «=» только в конце, нулевые остаточные биты) проверяет K1 по формату xsd-base64, вне K1 строгость схемой не гарантируется.';
function simpleSchema(local, direction) {
  const input = direction === 'input';
  if (INTS.has(local)) return { type: 'integer', minimum: Number(RANGES[local][0]), maximum: Number(RANGES[local][1]) };
  if (LONGS.has(local)) {
    const [low, high] = RANGES[local];
    if (!input) return { type: 'string', pattern: low < 0n ? '^(0|-?[1-9][0-9]*)$' : '^(0|[1-9][0-9]*)$', maxLength: 20 };
    return { oneOf: [{ type: 'integer', minimum: Math.max(Number(low), -SAFE_MAX), maximum: Math.min(Number(high), SAFE_MAX) }, { type: 'string', pattern: `^${WS_RE}[+-]?[0-9]+${WS_RE}$` }] };
  }
  if (local === 'boolean') return { type: 'boolean' };
  if (local === 'guid') return { type: 'string', pattern: GUID_RE };
  if (local === 'anyType') return { type: 'object' };
  if (local === 'dateTime') return { type: 'string', pattern: input ? `^${WS_RE}${DATETIME_BODY}${WS_RE}$` : `^${DATETIME_BODY}$` };
  if (local === 'decimal') return { type: 'string', pattern: input ? `^${WS_RE}${DECIMAL_BODY}${WS_RE}$` : `^${DECIMAL_BODY}$` };
  if (local === 'base64Binary') return input ? { type: 'string', format: 'xsd-base64-xml' } : { type: 'string', pattern: '^[A-Za-z0-9+/]*={0,2}$', format: 'xsd-base64', description: BASE64_OUTPUT_NOTE };
  return { type: 'string' };
}
export function schemaFor(boundDecl, direction) {
  const table = tableOf(boundDecl);
  const defs = {};
  const typeSchema = (name) => {
    const decl = table.lookup(name);
    if (decl.kind === 'simple') return decl.enumeration === undefined ? simpleSchema(name.local, direction) : { type: 'string', enum: [...decl.enumeration] };
    if (!(name.local in defs)) {
      defs[name.local] = null;
      defs[name.local] = decl.kind === 'record' ? objectSchema(decl) : { type: 'array', items: fieldSchema({ ...decl.item, max: 1 }) };
    }
    const base = { $ref: `#/$defs/${name.local}` };
    const derived = decl.kind === 'record' ? table.derivedOf(name) : [];
    if (derived.length === 0) return base;
    // Полиморфное поле (разрешён наследник по xsi:type): базовый вариант без $type, наследники — с обязательным $type (const — локальное имя типа).
    return { oneOf: [base, ...derived.map((d) => variant(d))] };
  };
  const variant = (d) => {
    const key = `${d.name.local}__t`;
    if (!(key in defs)) {
      defs[key] = null;
      const body = objectSchema(d);
      defs[key] = { ...body, properties: { $type: { const: d.name.local }, ...body.properties }, required: ['$type', ...body.required] };
    }
    return { $ref: `#/$defs/${key}` };
  };
  const fieldSchema = (f) => {
    let sub = typeSchema(f.type);
    if (f.nillable) sub = { oneOf: [sub, { type: 'null' }] };
    return f.max === 1 ? sub : { type: 'array', items: sub };
  };
  const objectSchema = (decl) => {
    const fields = allFields(table, decl);
    return { type: 'object', properties: Object.fromEntries(fields.map((f) => [f.name.local, fieldSchema(f)])), required: fields.filter((f) => f.min >= 1).map((f) => f.name.local), additionalProperties: false };
  };
  if (boundDecl.kind === 'record') return { ...objectSchema(boundDecl), $defs: defs };
  if (boundDecl.kind === 'array') return { type: 'array', items: fieldSchema({ ...boundDecl.item, max: 1 }), $defs: defs };
  return { ...typeSchema(boundDecl.name), $defs: defs };
}
const KEYWORDS = new Set(['type', 'properties', 'required', 'additionalProperties', 'items', 'oneOf', 'const', 'enum', 'pattern', 'format', 'minLength', 'maxLength', 'minimum', 'maximum', 'minItems', 'maxItems', 'uniqueItems', '$ref', '$defs', 'description', 'title']);
const FORMATS = new Set(['xsd-base64', 'xsd-base64-xml']);
export function assertSchema(schema) {
  const root = schema;
  if (schema === null || typeof schema !== 'object' || Array.isArray(schema)) throw new TypeError('схема — объект');
  const walk = (s) => {
    if (s === null || typeof s !== 'object') throw new TypeError('схема — объект');
    for (const key of Object.keys(s)) if (!KEYWORDS.has(key)) throw new TypeError(`ключевое слово ${key} не поддержано`);
    if (s.format !== undefined && !FORMATS.has(s.format)) throw new TypeError(`формат ${s.format} не поддержан`);   // как у реальной реализации: только форматы base64 XSD (проверку выполняет сам кодек типов)
    if (s.$ref !== undefined) { const name = /^#\/\$defs\/(.+)$/.exec(s.$ref)?.[1]; if (name === undefined || root.$defs?.[name] === undefined) throw new TypeError('ссылка'); }
    for (const sub of Object.values(s.properties ?? {})) walk(sub);
    for (const sub of s.oneOf ?? []) walk(sub);
    if (s.items !== undefined) walk(s.items);
    if (s.additionalProperties !== undefined && typeof s.additionalProperties === 'object') walk(s.additionalProperties);
  };
  walk(root);
  for (const sub of Object.values(root.$defs ?? {})) walk(sub);
}
class BudgetStop extends Error { constructor(code) { super(code); this.code = code; } }
const ptr = (path, key) => `${path}/${String(key).replace(/~/g, '~0').replace(/\//g, '~1')}`;
const typeOk = (t, v) => (t === 'integer' ? Number.isInteger(v) : t === 'number' ? typeof v === 'number' : t === 'string' ? typeof v === 'string' : t === 'boolean' ? typeof v === 'boolean'
  : t === 'null' ? v === null : t === 'object' ? v !== null && typeof v === 'object' && !Array.isArray(v) : t === 'array' ? Array.isArray(v) : false);
export function validateJson(schema, value, budget, omittableNullIssues) {
  let steps = 0;
  const check = (s, v, path, depth, marks) => {
    steps += 1;
    if (steps > budget.maxSteps) throw new BudgetStop('budget_steps');
    if (depth > budget.maxDepth) throw new BudgetStop('budget_depth');
    if (s.$ref !== undefined) return check(schema.$defs[/^#\/\$defs\/(.+)$/.exec(s.$ref)[1]], v, path, depth + 1, marks);
    const issues = [];
    const bad = (code, at = path) => issues.push({ path: at, code });
    if (s.type !== undefined && !(Array.isArray(s.type) ? s.type : [s.type]).some((t) => typeOk(t, v))) { bad('type'); return issues; }
    if (s.const !== undefined && s.const !== v) bad('const');
    if (s.enum !== undefined && !s.enum.includes(v)) bad('enum');
    if (typeof v === 'string') {
      const length = [...v].length;
      if (s.minLength !== undefined && length < s.minLength) bad('min_length');
      if (s.maxLength !== undefined && length > s.maxLength) bad('max_length');
      if (s.pattern !== undefined && !new RegExp(s.pattern, 'u').test(v)) bad('pattern');
    }
    if (typeof v === 'number') { if (s.minimum !== undefined && v < s.minimum) bad('minimum'); if (s.maximum !== undefined && v > s.maximum) bad('maximum'); }
    if (Array.isArray(v)) {
      if (s.minItems !== undefined && v.length < s.minItems) bad('min_items');
      if (s.maxItems !== undefined && v.length > s.maxItems) bad('max_items');
      if (s.items !== undefined) v.forEach((item, index) => issues.push(...check(s.items, item, ptr(path, index), depth + 1, s.uniqueItems ? undefined : marks)));
    }
    if (v !== null && typeof v === 'object' && !Array.isArray(v)) {
      for (const key of s.required ?? []) if (!Object.hasOwn(v, key)) bad('required', ptr(path, key));
      for (const [key, item] of Object.entries(v)) {
        if (s.properties !== undefined && Object.hasOwn(s.properties, key)) {
          const at = ptr(path, key), child = check(s.properties[key], item, at, depth + 1, marks);
          // Узкий контракт тестовой оснастки: существующий отказ типа у объявленного опускаемого поля.
          // Пробы oneOf идут без marks; выбор полиморфной ветви проверяется на реальном кодеке типов.
          if (marks && item === null && !s.required?.includes(key) && child.length === 1 && child[0].code === 'type' && child[0].path === at)
            marks.add(child[0]);
          issues.push(...child);
        }
        else if (s.additionalProperties === false) bad('additional_property');
      }
    }
    if (s.oneOf !== undefined) {
      const matched = s.oneOf.filter((branch) => check(branch, v, path, depth + 1).length === 0).length;
      if (matched === 0) bad('one_of_none'); else if (matched > 1) bad('one_of_many');
    }
    if (issues.length > budget.maxIssues) throw new BudgetStop('budget_issues');
    return issues;
  };
  try { return check(schema, value, '', 0, omittableNullIssues); } catch (error) { if (error instanceof BudgetStop) return [{ path: '', code: error.code }]; throw error; }
}
