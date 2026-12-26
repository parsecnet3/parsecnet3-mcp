// Вспомогательный модуль soap.mjs: писатель конверта SOAP — приёмник событий кодировщика типов (open/text/close) с единым счётчиком фактического XML. Не экспортируется из index.mjs.
// Экспорты: createWriter.
// Потребляет: KernelError (errors.mjs). Единый учёт ДО материализации: байты UTF-8 (экранированный текст и значения атрибутов считаются без построения экранированной строки), узлы (элементы, атрибуты, объявления xmlns,
// непустые текстовые участки — как их считает parseXml) и глубина от Envelope; `max` в ошибках — настроенный предел. Префиксы назначает писатель (xsi → `i`, XSD → `xs`, прочие → `p1`, `p2`…);
// элементы пишутся через объявление пространства по умолчанию, пространство xml — префиксом `xml:`; зарезервированное пространство xmlns отвергается. QName типа без пространства при непустой области по умолчанию записывается сбросом области (xmlns="") на элементе с префиксом имени самого элемента.

import { KernelError } from './errors.mjs';

const XML_NS = 'http://www.w3.org/XML/1998/namespace';
const XMLNS_NS = 'http://www.w3.org/2000/xmlns/';
const PREFERRED = new Map([['http://www.w3.org/2001/XMLSchema-instance', 'i'], ['http://www.w3.org/2001/XMLSchema', 'xs']]);
const ENVELOPE_NS = Object.freeze({ '1.1': 'http://schemas.xmlsoap.org/soap/envelope/', '1.2': 'http://www.w3.org/2003/05/soap-envelope' });
const TEXT_COST = Object.freeze({ '&': 5, '<': 4, '>': 4, '\r': 5 });
const ATTRIBUTE_COST = Object.freeze({ ...TEXT_COST, '"': 6, '\t': 4, '\n': 5 });
const REPLACEMENT = Object.freeze({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', '\t': '&#9;', '\n': '&#10;', '\r': '&#13;' });

const failure = (code, name, max, actual) => new KernelError({ code, phase: 'validate', outcome: 'not_sent', closeState: 'not_attempted', limit: { name, max, actual, atLeast: true } });
const invalid = () => new KernelError({ code: 'invalid_arguments', phase: 'validate', outcome: 'not_sent', closeState: 'not_attempted' });

/** Длина текста в байтах UTF-8 после экранирования, без построения строки; подсчёт прекращается, как только длина превысила `limit`. */
function escapedBytes(text, costs, limit) {
  let total = 0;
  for (let index = 0; index < text.length && total <= limit; index += 1) {
    const unit = text.charCodeAt(index);
    if (unit < 0x80) total += costs[text[index]] ?? 1;
    else if (unit < 0x800) total += 2;
    else if (unit >= 0xd800 && unit <= 0xdbff) total += 4;
    else if (unit < 0xdc00 || unit > 0xdfff) total += 3;
  }
  return total;
}

const escape = (text, costs) => text.replace(costs === TEXT_COST ? /[&<>\r]/g : /[&<>"\t\n\r]/g, (char) => REPLACEMENT[char]);

// ───── пространства имён ─────
function declared(scope, prefix) {
  for (let at = scope; at !== null; at = at.parent) if (at.prefixes.has(prefix)) return true;
  return false;
}

/** Префикс для URI: назначается один раз на документ и объявляется на первом элементе, где нужен в данной ветви. */
function prefixFor(state, scope, decls, uri) {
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
  const prefix = state.prefixOf.get(uri);
  if (!declared(scope, prefix)) {
    scope.prefixes.set(prefix, uri);
    decls.push({ prefix, uri });
  }
  return prefix;
}

function renderQName(state, scope, decls, name) {
  if (name.uri === XMLNS_NS) throw invalid();
  if (name.uri === XML_NS) return `xml:${name.local}`;
  if (name.uri === scope.defaultNs) return name.local;
  return `${prefixFor(state, scope, decls, name.uri)}:${name.local}`;
}

function renderAttributes(state, scope, decls, attrs) {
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
function elementTag(state, scope, decls, name, emptyDefault) {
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
export function createWriter(version, { maxBytes, maxDepth, maxNodes }) {
  const parts = [];
  const stack = [];
  const state = { prefixOf: new Map(), taken: new Set(['s', 'xml', 'xmlns']), counter: 0 };
  let size = 0;
  let nodes = 0;

  const room = () => maxBytes - size;
  const put = (text) => {
    size += Buffer.byteLength(text, 'utf8');
    if (size > maxBytes) throw failure('soap_request_limit', 'max-soap-request', maxBytes, size);
    parts.push(text);
  };
  const putEscaped = (text, costs) => {
    const need = escapedBytes(text, costs, room());
    if (need > room()) throw failure('soap_request_limit', 'max-soap-request', maxBytes, size + need);
    parts.push(escape(text, costs));
    size += need;
  };
  const spend = (count) => {
    if (nodes + count > maxNodes) throw failure('xml_nodes_limit', 'xml-max-nodes', maxNodes, nodes + count);
    nodes += count;
  };
  const closeStart = (entry) => {
    if (!entry.pending) return;
    put('>');
    entry.pending = false;
  };
  const writeAttribute = (name, value) => {
    put(` ${name}="`);
    putEscaped(value, ATTRIBUTE_COST);
    put('"');
  };

  return {
    begin() {
      if (maxDepth < 2) throw failure('xml_depth_limit', 'xml-max-depth', maxDepth, 2);
      spend(3);
      const scope = { parent: null, prefixes: new Map([['s', ENVELOPE_NS[version]]]), defaultNs: '' };
      put(`<?xml version="1.0" encoding="utf-8"?><s:Envelope xmlns:s="${ENVELOPE_NS[version]}"><s:Body>`);
      stack.push({ scope, pending: false, lastText: false }, { scope, pending: false, lastText: false });
    },
    open(name, attrs) {
      const parent = stack[stack.length - 1];
      if (stack.length + 1 > maxDepth) throw failure('xml_depth_limit', 'xml-max-depth', maxDepth, stack.length + 1);
      const scope = { parent: parent.scope, prefixes: new Map(), defaultNs: parent.scope.defaultNs };
      const decls = [];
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
      const top = stack[stack.length - 1];
      closeStart(top);
      if (!top.lastText) spend(1);
      putEscaped(value, TEXT_COST);
      top.lastText = true;
    },
    close() {
      const top = stack.pop();
      put(top.pending ? '/>' : `</${top.tag}>`);
      stack[stack.length - 1].lastText = false;
    },
    finish() {
      put('</s:Body></s:Envelope>');
      const buffer = Buffer.from(parts.join(''), 'utf8');
      return new Uint8Array(buffer.buffer, buffer.byteOffset, buffer.length);
    },
  };
}
