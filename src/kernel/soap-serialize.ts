// Вспомогательный модуль soap.ts: писатель конверта SOAP — приёмник событий кодировщика типов (open/text/close) с единым счётчиком фактического XML. Не экспортируется из index.ts.
// Экспорты: createWriter.
// Потребляет: KernelError (errors.ts); KernelErrorCode, QName, SoapVersion (contracts/kernel.d.mts, типы). Единый учёт ДО материализации: байты UTF-8 (экранированный текст и значения атрибутов считаются без построения экранированной строки), узлы (элементы, атрибуты, объявления xmlns,
// непустые текстовые участки — как их считает parseXml) и глубина от Envelope; `max` в ошибках — настроенный предел. Префиксы назначает писатель (xsi → `i`, XSD → `xs`, прочие → `p1`, `p2`…);
// элементы пишутся через объявление пространства по умолчанию, пространство xml — префиксом `xml:`; зарезервированное пространство xmlns отвергается. QName типа без пространства при непустой области по умолчанию записывается сбросом области (xmlns="") на элементе с префиксом имени самого элемента.

import type { KernelErrorCode, QName, SoapVersion } from '../../contracts/kernel.d.mts';
import { KernelError } from './errors.ts';

/** Пределы писателя: байты запроса, глубина и число узлов фактически выпускаемого XML. */
export interface WriterLimits { readonly maxBytes: number; readonly maxDepth: number; readonly maxNodes: number }
/** Писатель конверта: приёмник событий кодировщика (`open`, `text`, `close`; структурно совместим с `Sink` из types-sink.ts, который граф soap не включает) плюс начало и завершение документа. */
export interface Writer {
  begin(): void;
  open(name: QName, attrs: readonly { readonly name: QName; readonly value: string | QName }[]): void;
  text(value: string): void;
  close(): void;
  finish(): Uint8Array;
}
/** Стоимость символа в байтах после экранирования (символ → число; остальные символы — по длине UTF-8). */
type Costs = Readonly<Record<string, number>>;
/** Область имён элемента: префиксы, объявленные на нём, и пространство по умолчанию. */
interface Scope { readonly parent: Scope | null; readonly prefixes: Map<string, string>; defaultNs: string }
/** Назначение префиксов на весь документ. */
interface PrefixState { readonly prefixOf: Map<string, string>; readonly taken: Set<string>; counter: number }
/** Объявление пространства на элементе: `prefix: null` — пространство по умолчанию. */
interface Declaration { readonly prefix: string | null; readonly uri: string }
/** Открытый элемент писателя (`tag` есть у элементов метода и полей, у Envelope и Body его нет). */
interface Frame { readonly tag?: string; readonly scope: Scope; pending: boolean; lastText: boolean }

const XML_NS = 'http://www.w3.org/XML/1998/namespace';
const XMLNS_NS = 'http://www.w3.org/2000/xmlns/';
const PREFERRED = new Map([['http://www.w3.org/2001/XMLSchema-instance', 'i'], ['http://www.w3.org/2001/XMLSchema', 'xs']]);
const ENVELOPE_NS = Object.freeze({ '1.1': 'http://schemas.xmlsoap.org/soap/envelope/', '1.2': 'http://www.w3.org/2003/05/soap-envelope' });
const TEXT_COST: Costs = Object.freeze({ '&': 5, '<': 4, '>': 4, '\r': 5 });
const ATTRIBUTE_COST: Costs = Object.freeze({ ...TEXT_COST, '"': 6, '\t': 4, '\n': 5 });
const REPLACEMENT: Readonly<Record<string, string>> = Object.freeze({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', '\t': '&#9;', '\n': '&#10;', '\r': '&#13;' });

const failure = (code: KernelErrorCode, name: string, max: number, actual: number): KernelError => new KernelError({ code, phase: 'validate', outcome: 'not_sent', closeState: 'not_attempted', limit: { name, max, actual, atLeast: true } });
const invalid = (): KernelError => new KernelError({ code: 'invalid_arguments', phase: 'validate', outcome: 'not_sent', closeState: 'not_attempted' });

/** Длина текста в байтах UTF-8 после экранирования, без построения строки; подсчёт прекращается, как только длина превысила `limit`. */
function escapedBytes(text: string, costs: Costs, limit: number): number {
  let total = 0;
  for (let index = 0; index < text.length && total <= limit; index += 1) {
    const unit = text.charCodeAt(index);
    if (unit < 0x80) total += costs[text[index] as string] ?? 1;
    else if (unit < 0x800) total += 2;
    else if (unit >= 0xd800 && unit <= 0xdbff) total += 4;
    else if (unit < 0xdc00 || unit > 0xdfff) total += 3;
  }
  return total;
}

const escape = (text: string, costs: Costs): string => text.replace(costs === TEXT_COST ? /[&<>\r]/g : /[&<>"\t\n\r]/g, (char) => REPLACEMENT[char] as string);

// ───── пространства имён ─────
function declared(scope: Scope, prefix: string): boolean {
  for (let at: Scope | null = scope; at !== null; at = at.parent) if (at.prefixes.has(prefix)) return true;
  return false;
}

/** Префикс для URI: назначается один раз на документ и объявляется на первом элементе, где нужен в данной ветви. */
function prefixFor(state: PrefixState, scope: Scope, decls: Declaration[], uri: string): string {
  if (uri === XML_NS) return 'xml';
  if (uri === XMLNS_NS || uri === '') throw invalid();
  if (!state.prefixOf.has(uri)) {
    let prefix = PREFERRED.get(uri);
    if (prefix === undefined || state.taken.has(prefix)) {
      do state.counter += 1; while (state.taken.has(`p${state.counter}`));
      prefix = `p${state.counter}`;
    }
    state.taken.add(prefix);
    state.prefixOf.set(uri, prefix);
  }
  const prefix = state.prefixOf.get(uri) as string;
  if (!declared(scope, prefix)) {
    scope.prefixes.set(prefix, uri);
    decls.push({ prefix, uri });
  }
  return prefix;
}

function renderQName(state: PrefixState, scope: Scope, decls: Declaration[], name: QName): string {
  if (name.uri === XMLNS_NS) throw invalid();
  if (name.uri === XML_NS) return `xml:${name.local}`;
  if (name.uri === scope.defaultNs) return name.local;
  return `${prefixFor(state, scope, decls, name.uri)}:${name.local}`;
}

function renderAttributes(state: PrefixState, scope: Scope, decls: Declaration[], attrs: readonly { readonly name: QName; readonly value: string | QName }[]): { name: string; value: string }[] {
  return attrs.map((attr) => {
    const prefix = attr.name.uri === '' ? '' : `${prefixFor(state, scope, decls, attr.name.uri)}:`;
    const value = typeof attr.value === 'string' ? attr.value : renderQName(state, scope, decls, attr.value);
    return { name: `${prefix}${attr.name.local}`, value };
  });
}

/**
 * Имя элемента и объявление пространства по умолчанию, если оно меняется. Если значение xsi:type — QName без пространства (`uri:""`), его нельзя записать без префикса
 * в непустой области по умолчанию: тогда на этом элементе область сбрасывается (`xmlns=""`), а пространство самого элемента записывается ПРЕФИКСОМ имени элемента.
 */
function elementTag(state: PrefixState, scope: Scope, decls: Declaration[], name: QName, emptyDefault: boolean): string {
  if (name.uri === XMLNS_NS) throw invalid();
  if (emptyDefault && scope.defaultNs !== '') {
    scope.defaultNs = '';
    decls.push({ prefix: null, uri: '' });
  }
  if (name.uri === XML_NS) return `xml:${name.local}`;
  if (emptyDefault && name.uri !== '') return `${prefixFor(state, scope, decls, name.uri)}:${name.local}`;
  if (name.uri !== scope.defaultNs) {
    scope.defaultNs = name.uri;
    decls.push({ prefix: null, uri: name.uri });
  }
  return name.local;
}
/**
 * Писатель конверта версии `version` с пределами `{maxBytes, maxDepth, maxNodes}`: `begin()`, затем события `open/text/close` (метод и поля), затем `finish()` → байты UTF-8.
 * Отказ приходит при первом превышении предела (`soap_request_limit`, `xml_depth_limit`, `xml_nodes_limit`), остаток не собирается.
 */
export function createWriter(version: SoapVersion, { maxBytes, maxDepth, maxNodes }: WriterLimits): Writer {
  const parts: string[] = [];
  const stack: Frame[] = [];
  const state: PrefixState = { prefixOf: new Map<string, string>(), taken: new Set(['s', 'xml', 'xmlns']), counter: 0 };
  let size = 0;
  let nodes = 0;

  const room = (): number => maxBytes - size;
  const put = (text: string): void => {
    size += Buffer.byteLength(text, 'utf8');
    if (size > maxBytes) throw failure('soap_request_limit', 'max-soap-request', maxBytes, size);
    parts.push(text);
  };
  const putEscaped = (text: string, costs: Costs): void => {
    const need = escapedBytes(text, costs, room());
    if (need > room()) throw failure('soap_request_limit', 'max-soap-request', maxBytes, size + need);
    parts.push(escape(text, costs));
    size += need;
  };
  const spend = (count: number): void => {
    if (nodes + count > maxNodes) throw failure('xml_nodes_limit', 'xml-max-nodes', maxNodes, nodes + count);
    nodes += count;
  };
  const closeStart = (entry: Frame): void => {
    if (!entry.pending) return;
    put('>');
    entry.pending = false;
  };
  const writeAttribute = (name: string, value: string): void => {
    put(` ${name}="`);
    putEscaped(value, ATTRIBUTE_COST);
    put('"');
  };

  return {
    begin() {
      if (maxDepth < 2) throw failure('xml_depth_limit', 'xml-max-depth', maxDepth, 2);
      spend(3);
      const scope: Scope = { parent: null, prefixes: new Map([['s', ENVELOPE_NS[version]]]), defaultNs: '' };
      put(`<?xml version="1.0" encoding="utf-8"?><s:Envelope xmlns:s="${ENVELOPE_NS[version]}"><s:Body>`);
      stack.push({ scope, pending: false, lastText: false }, { scope, pending: false, lastText: false });
    },
    open(name, attrs) {
      const parent = stack[stack.length - 1] as Frame;
      if (stack.length + 1 > maxDepth) throw failure('xml_depth_limit', 'xml-max-depth', maxDepth, stack.length + 1);
      const scope: Scope = { parent: parent.scope, prefixes: new Map<string, string>(), defaultNs: parent.scope.defaultNs };
      const decls: Declaration[] = [];
      const tag = elementTag(state, scope, decls, name, attrs.some((attr) => typeof attr.value !== 'string' && attr.value.uri === ''));
      const rendered = renderAttributes(state, scope, decls, attrs);
      for (const text of [tag, ...rendered.map((attr) => attr.name)]) if (text.length > room()) throw failure('soap_request_limit', 'max-soap-request', maxBytes, size + text.length);
      spend(1 + decls.length + rendered.length);
      closeStart(parent);
      put(`<${tag}`);
      for (const decl of decls) writeAttribute(decl.prefix === null ? 'xmlns' : `xmlns:${decl.prefix}`, decl.uri);
      for (const attr of rendered) writeAttribute(attr.name, attr.value);
      parent.lastText = false;
      stack.push({ tag, scope, pending: true, lastText: false });
    },
    text(value) {
      if (value === '') return;
      const top = stack[stack.length - 1] as Frame;
      closeStart(top);
      if (!top.lastText) spend(1);
      putEscaped(value, TEXT_COST);
      top.lastText = true;
    },
    close() {
      const top = stack.pop() as Frame;
      put(top.pending ? '/>' : `</${top.tag}>`);
      (stack[stack.length - 1] as Frame).lastText = false;
    },
    finish() {
      put('</s:Body></s:Envelope>');
      const buffer = Buffer.from(parts.join(''), 'utf8');
      return new Uint8Array(buffer.buffer, buffer.byteOffset, buffer.length);
    },
  };
}
