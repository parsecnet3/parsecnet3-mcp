// Second contour (needs the SDK contract file, see helpers/sdk-input.mjs): the symbolic WSDL references of the registry match the declarations of the file.
// The WSDL is parsed independently of the registry (own tokenizer and regular expressions). Line numbers exist only inside this test, in memory, to order
// the declarations and to find the neighbours of a declaration; no coordinate of the vendor document is published anywhere.
// Checked: portType and both bindings list the same 156 names; per entry the portType, both bindings, the request and response elements and the named
// types are declared under exactly the names the registry gives; SOAP actions agree; field lists of the request and response elements equal the offline facts snapshot.
import assert from 'node:assert/strict';
import test from 'node:test';
import { REGISTRY } from '../../src/registry.mjs';
import { WSDL_TYPES } from '../../src/kernel/wsdl-types.mjs';
import { FACTS } from '../helpers/wsdl-facts.mjs';
import { loadWsdl } from './helpers/sdk-input.mjs';

const { text } = loadWsdl();
const lines = text.split(/\r?\n/);
const ACTION = 'http://parsec.ru/Parsec3IntergationService/';
const NS = 'http://parsec.ru/Parsec3IntergationService';
const MS = 'http://microsoft.com/wsdl/types/';

// independent check of `types`: tokenizer of the whole WSDL with lines taken from offsets
const lineStarts = [0];
for (let i = 0; i < text.length; i++) if (text[i] === '\n') lineStarts.push(i + 1);
const lineOf = (offset) => { let lo = 0, hi = lineStarts.length - 1; while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (lineStarts[mid] <= offset) lo = mid; else hi = mid - 1; } return lo + 1; };
const schemaStart = text.indexOf('<wsdl:types>'), schemaEnd = text.indexOf('</wsdl:types>');
const declarations = { element: new Map(), complexType: new Map(), simpleType: new Map() };
{
  const tag = /<(\/?)([\w:.-]+)((?:\s+[\w:.-]+="[^"]*")*)\s*(\/?)>/g;
  tag.lastIndex = schemaStart;
  const stack = [];
  for (let m = tag.exec(text); m && m.index < schemaEnd; m = tag.exec(text)) {
    const [whole, closing, qname, attrs, selfClose] = m;
    const local = qname.split(':').pop();
    const at = lineOf(m.index);
    if (closing) {
      const open = stack.pop();
      assert.equal(open.qname, qname);
      open.last = lineOf(m.index + whole.length - 1);
      if (open.depth === 2 && declarations[local]) declarations[local].set(open.name, open);
      continue;
    }
    const attrMap = Object.fromEntries([...attrs.matchAll(/([\w:.-]+)="([^"]*)"/g)].map((a) => [a[1], a[2]]));
    const node = { qname, name: attrMap.name, first: at, last: at, depth: stack.length, refs: [] };
    for (const key of ['type', 'base']) { const r = /^(?:tns|s1):(.+)$/.exec(attrMap[key] ?? ''); if (r) node.refs.push(r[1]); }
    // references accumulate in the top-level declaration (depth 2 below wsdl:types: wsdl:types > s:schema > declaration)
    for (const ancestor of stack) if (ancestor.depth === 2) ancestor.refs.push(...node.refs);
    if (selfClose) { if (node.depth === 2 && declarations[local]) { node.refs = [...node.refs]; declarations[local].set(node.name, node); } continue; }
    stack.push(node);
  }
}
/** Names of the named types of the request and the response: transitive closure over element types and bases, ordered by declaration. */
function expectedTypes(operation) {
  const seen = new Set(), found = [];
  for (const element of [operation, `${operation}Response`]) assert.ok(declarations.element.has(element), `no element ${element}`);
  const queue = [...declarations.element.get(operation).refs, ...declarations.element.get(`${operation}Response`).refs];
  while (queue.length) {
    const name = queue.shift();
    if (seen.has(name)) continue;
    seen.add(name);
    const node = declarations.complexType.get(name) ?? declarations.simpleType.get(name);
    assert.ok(node, `no type declaration ${name}`);
    found.push(node);
    queue.push(...node.refs);
  }
  return found.sort((a, b) => a.first - b.first).map((node) => node.name);
}
function section(startRe, endRe) {
  const start = lines.findIndex((l) => startRe.test(l));
  assert.ok(start >= 0, String(startRe));
  const end = lines.findIndex((l, i) => i > start && endRe.test(l));
  return { name: /name="([^"]+)"/.exec(lines[start])[1], first: start + 1, last: end + 1 };
}
const portType = section(/<wsdl:portType name="IntegrationServiceSoap">/, /<\/wsdl:portType>/);
const bind11 = section(/<wsdl:binding name="IntegrationServiceSoap" /, /<\/wsdl:binding>/);
const bind12 = section(/<wsdl:binding name="IntegrationServiceSoap12" /, /<\/wsdl:binding>/);
const operationNames = (sec) => lines.slice(sec.first, sec.last - 1).flatMap((l) => { const m = /^\s*<wsdl:operation name="([^"]+)">/.exec(l); return m ? [m[1]] : []; });
/** The lines of the `<wsdl:operation name="…">` block of a section; asserts that the block has the closing tag. */
function operationBlock(sec, name) {
  const first = lines.findIndex((l, i) => i >= sec.first && i < sec.last && l.trim() === `<wsdl:operation name="${name}">`);
  assert.ok(first >= 0, `${name}: no operation in ${sec.name}`);
  const last = lines.findIndex((l, i) => i > first && /^\s*<\/wsdl:operation>$/.test(l));
  return lines.slice(first, last + 1);
}
const portTypeNames = operationNames(portType);

test('portType and both bindings list the same 156 unique names; the registry has exactly these names', () => {
  assert.equal(portTypeNames.length, 156);
  assert.equal(new Set(portTypeNames).size, 156);
  assert.deepEqual([...operationNames(bind11)].sort(), [...portTypeNames].sort());
  assert.deepEqual([...operationNames(bind12)].sort(), [...portTypeNames].sort());
  assert.deepEqual(REGISTRY.map((entry) => entry.name).sort(), [...portTypeNames].sort());
  assert.deepEqual(FACTS.operations.map((op) => op.name), portTypeNames, 'the facts snapshot keeps the portType order');
});

test('every entry names its own operation in the portType and both bindings, its request and response elements and its types; SOAP actions agree', () => {
  for (const { name, wsdl } of REGISTRY) {
    assert.deepEqual(wsdl.types, expectedTypes(name), `${name}: types differ from the independent check`);
    assert.deepEqual(Object.keys(wsdl.actions), ['1.1', '1.2']);
    assert.equal(wsdl.actions['1.1'], ACTION + name);
    assert.equal(wsdl.actions['1.2'], ACTION + name);
    assert.deepEqual([wsdl.portType, wsdl.soap11, wsdl.soap12], [portType.name, bind11.name, bind12.name], name);
    assert.equal(wsdl.operation, name);
    assert.equal(wsdl.request, name);
    assert.equal(wsdl.response, `${name}Response`);
    assert.ok(declarations.element.has(wsdl.request) && declarations.element.has(wsdl.response), name);
    const port = operationBlock(portType, wsdl.operation);
    assert.equal(port.length, 4, name);
    assert.match(port[1], new RegExp(`message="tns:${name}SoapIn"`), name);
    assert.match(port[2], new RegExp(`message="tns:${name}SoapOut"`), name);
    for (const [sec, prefix] of [[bind11, 'soap'], [bind12, 'soap12']]) {
      const block = operationBlock(sec, wsdl.operation);
      assert.match(block[1], new RegExp(`<${prefix}:operation soapAction="${ACTION}${name}"`), name);
    }
  }
});

test('sample entries from the interface summary: types by name', () => {
  const by = (n) => REGISTRY.find((entry) => entry.name === n).wsdl;
  assert.deepEqual(by('DeleteOrgUnit').types, ['BaseResult', 'guid'], 'BaseResult and ms:guid');
  assert.deepEqual(by('GetVersion').types, [], '[] — no named declarations');
  assert.ok(by('GetHolidays').types.includes('Holiday'));
  assert.deepEqual([by('GetHolidays').portType, by('GetHolidays').soap12], ['IntegrationServiceSoap', 'IntegrationServiceSoap12']);
});

test('the request and response elements list exactly the fields of the facts snapshot (names, types, occurrence, nillable)', () => {
  const fieldsIn = (element) => {
    const { first, last } = declarations.element.get(element);
    const out = [];
    for (let n = first + 1; n <= last; n += 1) {
      const m = /<s:element ((?:[\w:.-]+="[^"]*"\s*)+)\/>/.exec(lines[n - 1]);
      if (m === null) continue;
      const attrs = Object.fromEntries([...m[1].matchAll(/([\w:.-]+)="([^"]*)"/g)].map((a) => [a[1], a[2]]));
      out.push({ name: attrs.name, type: attrs.type ?? null, min: Number(attrs.minOccurs), max: attrs.maxOccurs === 'unbounded' ? 'unbounded' : Number(attrs.maxOccurs), nillable: attrs.nillable === 'true' });
    }
    return out;
  };
  for (const { name, wsdl } of REGISTRY) {
    assert.deepEqual(fieldsIn(wsdl.request), FACTS.elements[name], `${name}: request fields`);
    assert.deepEqual(fieldsIn(wsdl.response), FACTS.elements[`${name}Response`], `${name}: response fields`);
  }
});

test('the type names of the registry are declared types (WSDL_TYPES); an empty list means no named declarations', () => {
  const declared = new Set(WSDL_TYPES.map((decl) => `${decl.name.uri}|${decl.name.local}`));
  let named = 0;
  for (const entry of REGISTRY) {
    for (const type of entry.wsdl.types) {
      named += 1;
      assert.ok(declared.has(`${NS}|${type}`) || declared.has(`${MS}|${type}`), `${entry.name}: ${type} is outside WSDL_TYPES`);
    }
  }
  assert.ok(named > 100, 'the registry really names types');
});
