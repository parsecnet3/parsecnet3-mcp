// Единственный ограниченный namespace-aware разборщик XML 1.0 для v2.
// Экспорты: parseXml, resolveQName.
// Потребляет: QName, XmlNode, XmlBudget (contracts/kernel.d.mts); KernelError (errors.ts); xml-text.ts (символьные классы и ссылки).
// Один проход по UTF-8 (fatal) без DTD, внешних сущностей, PI и загрузки схем; пределы глубины и узлов проверяются ДО накопления; ввода-вывода нет.
// Контекст namespace частный (WeakMap), в узле остаются только раскрытые QName, атрибуты (без объявлений xmlns) и содержимое.

import type { QName, XmlAttr, XmlBudget, XmlNode } from '../../contracts/kernel.d.mts';
import {
  collapseSpace, decodeReferences, INVALID_CHAR, normalizeAttributeValue, normalizeLineEnds, NCNAME, QNAME_TOKEN, xmlFail, xmlLimit,
} from './xml-text.ts';

const XML_NS = 'http://www.w3.org/XML/1998/namespace';
const XMLNS_NS = 'http://www.w3.org/2000/xmlns/';
const DECLARATION = /<\?xml[ \t\n\r]+version[ \t\n\r]*=[ \t\n\r]*(["'])1\.0\1(?:[ \t\n\r]+encoding[ \t\n\r]*=[ \t\n\r]*(["'])([A-Za-z][A-Za-z0-9._-]*)\2)?(?:[ \t\n\r]+standalone[ \t\n\r]*=[ \t\n\r]*(["'])(?:yes|no)\4)?[ \t\n\r]*\?>/y;
const SPACE_RUN = /[ \t\n\r]+/y;
/** Кадр объявлений namespace: префикс → URI; цепочка к родителю. */
interface Scope { readonly parent: Scope | null; readonly decls: Map<string, string> }
/** Атрибут до раскрытия имени: лексическое имя и нормализованное значение. */
interface RawAttr { readonly raw: string; readonly value: string }
/** Узел в сборке: содержимое ещё растёт; inish замораживает его и отдаёт как XmlNode. */
interface BuildNode { name: QName; attrs: readonly XmlAttr[]; content: (string | XmlNode)[] }
/** Открытый элемент на стеке разбора. */
interface Entry { readonly node: BuildNode; readonly raw: string; readonly scope: Scope; readonly selfClosing: boolean }
/** Состояние одного разбора. */
interface State { src: string; pos: number; nodes: number; readonly limits: XmlBudget; root: XmlNode | undefined }

const ROOT_SCOPE: Scope = Object.freeze({ parent: null, decls: new Map([['xml', XML_NS]]) });
const decoder = new TextDecoder('utf-8', { fatal: true });
/** Частный контекст namespace: узел → кадр объявлений. */
const scopes = new WeakMap<object, Scope>();

const qname = (uri: string, local: string): QName => Object.freeze({ uri, local });

function checkBudget(budget: XmlBudget): XmlBudget {
  const valid = budget !== null && typeof budget === 'object' && Number.isSafeInteger(budget.maxDepth) && budget.maxDepth >= 1 && Number.isSafeInteger(budget.maxNodes) && budget.maxNodes >= 1;
  if (!valid) throw new TypeError('parseXml: бюджет XML {maxDepth, maxNodes} — положительные целые');
  return { maxDepth: budget.maxDepth, maxNodes: budget.maxNodes };
}

function decodeDocument(bytes: Uint8Array): string {
  if (!(bytes instanceof Uint8Array)) throw new TypeError('parseXml: ожидается Uint8Array');
  let text: string;
  try {
    text = decoder.decode(bytes);
  } catch {
    throw xmlFail();
  }
  text = normalizeLineEnds(text);
  if (INVALID_CHAR.test(text)) throw xmlFail();
  return text;
}

// ───── счётчики: проверка предела предшествует созданию объекта ─────
function bumpNode(st: State): void {
  if (st.nodes >= st.limits.maxNodes) throw xmlLimit('xml_nodes_limit', 'xml-max-nodes', st.limits.maxNodes, st.nodes + 1);
  st.nodes += 1;
}

function checkDepth(st: State, depth: number): void {
  if (depth > st.limits.maxDepth) throw xmlLimit('xml_depth_limit', 'xml-max-depth', st.limits.maxDepth, depth);
}

// ───── лексика ─────
function skipSpace(st: State): boolean {
  SPACE_RUN.lastIndex = st.pos;
  const hit = SPACE_RUN.exec(st.src);
  if (hit === null) return false;
  st.pos += hit[0].length;
  return true;
}

function readName(st: State): string {
  QNAME_TOKEN.lastIndex = st.pos;
  const hit = QNAME_TOKEN.exec(st.src);
  if (hit === null) throw xmlFail();
  st.pos += hit[0].length;
  return hit[0];
}

function splitName(raw: string): [prefix: string, local: string] {
  const colon = raw.indexOf(':');
  const prefix = colon === -1 ? '' : raw.slice(0, colon);
  const local = colon === -1 ? raw : raw.slice(colon + 1);
  if ((colon !== -1 && !NCNAME.test(prefix)) || !NCNAME.test(local)) throw xmlFail();
  return [prefix, local];
}

function readQuoted(st: State): string {
  const quote = st.src[st.pos];
  if (quote !== '"' && quote !== "'") throw xmlFail();
  const end = st.src.indexOf(quote, st.pos + 1);
  if (end === -1) throw xmlFail();
  const raw = st.src.slice(st.pos + 1, end);
  if (raw.includes('<')) throw xmlFail();
  st.pos = end + 1;
  return raw;
}

function readAttributes(st: State): RawAttr[] {
  const attrs: RawAttr[] = [];
  for (;;) {
    const spaced = skipSpace(st);
    const next = st.src[st.pos];
    if (next === '>' || next === '/') return attrs;
    if (!spaced) throw xmlFail();
    const raw = readName(st);
    bumpNode(st);
    skipSpace(st);
    if (st.src[st.pos++] !== '=') throw xmlFail();
    skipSpace(st);
    attrs.push({ raw, value: normalizeAttributeValue(readQuoted(st)) });
  }
}

// ───── пространства имён ─────
function lookup(frame: Scope | null, prefix: string): string | undefined {
  for (let scope = frame; scope !== null; scope = scope.parent) {
    if (scope.decls.has(prefix)) return scope.decls.get(prefix);
  }
  return undefined;
}

function declare(decls: Map<string, string>, prefix: string, value: string): void {
  if (prefix === 'xmlns') throw xmlFail();
  if (value === XMLNS_NS || (value === XML_NS) !== (prefix === 'xml')) throw xmlFail();
  if (prefix !== '' && value === '') throw xmlFail();
  if (decls.has(prefix)) throw xmlFail();
  decls.set(prefix, value);
}

function splitAttributes(rawAttrs: readonly RawAttr[], parentScope: Scope): { plain: RawAttr[]; scope: Scope } {
  const decls = new Map<string, string>();
  const plain: RawAttr[] = [];
  const seen = new Set<string>();
  for (const attr of rawAttrs) {
    if (seen.has(attr.raw)) throw xmlFail();
    seen.add(attr.raw);
    if (attr.raw === 'xmlns') declare(decls, '', attr.value);
    else if (attr.raw.startsWith('xmlns:')) {
      const prefix = attr.raw.slice(6);
      if (!NCNAME.test(prefix)) throw xmlFail();
      declare(decls, prefix, attr.value);
    } else plain.push(attr);
  }
  return { plain, scope: decls.size === 0 ? parentScope : Object.freeze({ parent: parentScope, decls }) };
}

function expandElementName(raw: string, scope: Scope): QName {
  const [prefix, local] = splitName(raw);
  const uri = lookup(scope, prefix);
  if (prefix !== '' && uri === undefined) throw xmlFail();
  return qname(uri ?? '', local);
}

function expandAttributes(plain: readonly RawAttr[], scope: Scope): XmlAttr[] {
  const seen = new Map<string, Set<string>>();
  return plain.map((attr) => {
    const [prefix, local] = splitName(attr.raw);
    const uri = prefix === '' ? '' : lookup(scope, prefix);
    if (uri === undefined) throw xmlFail();
    if (!seen.has(uri)) seen.set(uri, new Set());
    if ((seen.get(uri) as Set<string>).has(local)) throw xmlFail();
    (seen.get(uri) as Set<string>).add(local);
    return Object.freeze({ name: qname(uri, local), value: attr.value });
  });
}

// ───── разбор элементов ─────
function startElement(st: State, stack: Entry[]): Entry {
  checkDepth(st, stack.length + 1);
  bumpNode(st);
  st.pos += 1;
  const raw = readName(st);
  const rawAttrs = readAttributes(st);
  const parentScope = stack.length === 0 ? ROOT_SCOPE : (stack[stack.length - 1] as Entry).scope;
  const { plain, scope } = splitAttributes(rawAttrs, parentScope);
  const node: BuildNode = { name: expandElementName(raw, scope), attrs: Object.freeze(expandAttributes(plain, scope)), content: [] };
  scopes.set(node, scope);
  const selfClosing = st.src[st.pos] === '/';
  if (selfClosing) st.pos += 1;
  if (st.src[st.pos++] !== '>') throw xmlFail();
  return { node, raw, scope, selfClosing };
}

function endElement(st: State, stack: Entry[]): XmlNode {
  st.pos += 2;
  const raw = readName(st);
  skipSpace(st);
  if (st.src[st.pos++] !== '>' || stack.length === 0 || (stack[stack.length - 1] as Entry).raw !== raw) throw xmlFail();
  return finish(stack.pop() as Entry);
}

function finish(entry: Entry): XmlNode {
  Object.freeze(entry.node.content);
  return Object.freeze(entry.node);
}

function appendText(entry: Entry, text: string): void {
  if (text === '') return;
  const { content } = entry.node;
  const last = content.length - 1;
  if (last >= 0 && typeof content[last] === 'string') content[last] += text;
  else content.push(text);
}

function readComment(st: State): void {
  bumpNode(st);
  const end = st.src.indexOf('-->', st.pos + 4);
  if (end === -1) throw xmlFail();
  const body = st.src.slice(st.pos + 4, end);
  if (body.includes('--') || body.endsWith('-')) throw xmlFail();
  st.pos = end + 3;
}

function readCdata(st: State, entry: Entry): void {
  bumpNode(st);
  const end = st.src.indexOf(']]>', st.pos + 9);
  if (end === -1) throw xmlFail();
  appendText(entry, st.src.slice(st.pos + 9, end));
  st.pos = end + 3;
}

function readText(st: State, entry: Entry): void {
  const end = st.src.indexOf('<', st.pos);
  if (end === -1) throw xmlFail();
  const raw = st.src.slice(st.pos, end);
  if (raw.includes(']]>')) throw xmlFail();
  bumpNode(st);
  appendText(entry, decodeReferences(raw));
  st.pos = end;
}

/** Один шаг содержимого открытого элемента; возвращает готовый корень, когда он закрыт, иначе `null`. */
function contentStep(st: State, stack: Entry[]): XmlNode | null {
  const entry = stack[stack.length - 1] as Entry;
  const { src, pos } = st;
  if (pos >= src.length) throw xmlFail();
  if (src[pos] !== '<') readText(st, entry);
  else if (src.startsWith('</', pos)) {
    const done = endElement(st, stack);
    return stack.length === 0 ? done : appendChild(stack, done);
  } else if (src.startsWith('<!--', pos)) readComment(st);
  else if (src.startsWith('<![CDATA[', pos)) readCdata(st, entry);
  else if (src[pos + 1] === '!' || src[pos + 1] === '?') throw xmlFail();
  else openChild(st, stack);
  return null;
}

function appendChild(stack: Entry[], node: XmlNode): null {
  (stack[stack.length - 1] as Entry).node.content.push(node);
  return null;
}

function openChild(st: State, stack: Entry[]): void {
  const entry = startElement(st, stack);
  if (!entry.selfClosing) {
    stack.push(entry);
    return;
  }
  const done = finish(entry);
  if (stack.length > 0) appendChild(stack, done);
  else st.root = done;
}

function parseRoot(st: State): XmlNode {
  const stack: Entry[] = [];
  openChild(st, stack);
  if (st.root !== undefined) return st.root;
  for (;;) {
    const done = contentStep(st, stack);
    if (done !== null) return done;
  }
}

function parseProlog(st: State): void {
  if (/^<\?xml(?=[ \t\n\r?])/.test(st.src)) {
    DECLARATION.lastIndex = 0;
    const decl = DECLARATION.exec(st.src);
    if (decl === null || (decl[3] !== undefined && decl[3].toLowerCase() !== 'utf-8')) throw xmlFail();
    st.pos = decl[0].length;
  }
  for (;;) {
    skipSpace(st);
    if (!st.src.startsWith('<!--', st.pos)) break;
    readComment(st);
  }
  if (st.src[st.pos] !== '<' || st.src[st.pos + 1] === '!' || st.src[st.pos + 1] === '?' || st.src[st.pos + 1] === '/') throw xmlFail();
}

function parseEpilog(st: State): void {
  for (;;) {
    skipSpace(st);
    if (st.pos >= st.src.length) return;
    if (!st.src.startsWith('<!--', st.pos)) throw xmlFail();
    readComment(st);
  }
}

/**
 * Разбор байтов в дерево `{name, attrs, content}`. Ошибки — `KernelError` с кодами `xml_invalid`, `xml_depth_limit`, `xml_nodes_limit`;
 * сообщения и поля не содержат фрагментов входа. Узлы бюджета: элементы, атрибуты, объявления xmlns, текстовые, CDATA- и комментарные участки.
 */
export function parseXml(bytes: Uint8Array, budget: XmlBudget): XmlNode {
  const limits = checkBudget(budget);
  const st: State = { src: decodeDocument(bytes), pos: 0, nodes: 0, limits, root: undefined };
  parseProlog(st);
  const root = parseRoot(st);
  parseEpilog(st);
  return root;
}

/**
 * QName из лексического значения (например, `xsi:type`) в контексте объявлений узла: префикс — по объявлениям, без префикса — пространство
 * по умолчанию (`uri:""`, если оно не задано). Неразрешимый префикс и неверный синтаксис — `xml_invalid`.
 */
export function resolveQName(node: XmlNode, lexical: string): QName {
  const scope = scopes.get(node);
  if (scope === undefined || typeof lexical !== 'string') throw new TypeError('resolveQName: узел должен быть получен от parseXml, значение — строкой');
  const [prefix, local] = splitName(collapseSpace(lexical));
  const uri = lookup(scope, prefix);
  if (prefix !== '' && uri === undefined) throw xmlFail();
  return qname(uri ?? '', local);
}
