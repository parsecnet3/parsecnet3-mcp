// Second contour (needs the SDK contract file, see helpers/sdk-input.ts): the symbolic WSDL references of the registry match the declarations of the file.
// The WSDL is parsed independently of the registry (own tokenizer and regular expressions). Line numbers exist only inside this test, in memory, to order
// the declarations and to find the neighbours of a declaration; no coordinate of the vendor document is published anywhere.
// Checked: portType and both bindings list the same 156 names; per entry the portType, both bindings, the request and response elements and the named
// types are declared under exactly the names the registry gives; SOAP actions agree; field lists of the request and response elements equal the offline facts snapshot.
import assert from 'node:assert/strict';
import test from 'node:test';
import type { RegistryEntry } from '../../contracts/kernel.d.mts';
import { REGISTRY } from '../../src/registry.ts';
import { WSDL_TYPES } from '../../src/kernel/wsdl-types.ts';
import { FACTS } from '../helpers/wsdl-facts.ts';
import { loadWsdl } from './helpers/sdk-input.ts';

const { text } = loadWsdl();
const lines = text.split(/\r?\n/);
const ACTION = 'http://parsec.ru/Parsec3IntergationService/';
const NS = 'http://parsec.ru/Parsec3IntergationService';
const MS = 'http://microsoft.com/wsdl/types/';

// independent check of `types`: tokenizer of the whole WSDL with lines taken from offsets
const lineStarts = [0];
for (let i = 0; i < text.length; i++) if (text[i] === '\n') lineStarts.push(i + 1);
const lineOf = (offset: number) => { let lo = 0, hi = lineStarts.length - 1; while (lo < hi) { const mid = (lo + hi + 1) >> 1; if ((lineStarts[mid] as number) <= offset) lo = mid; else hi = mid - 1; } return lo + 1; };   // `as`: mid lies within 0..lineStarts.length - 1
const schemaStart = text.indexOf('<wsdl:types>'), schemaEnd = text.indexOf('</wsdl:types>');
/** A declaration of the schema (or a node below it); `name` is absent on a node without the attribute. */
type Decl = { qname: string | undefined; name: string | undefined; first: number; last: number; depth: number; refs: string[] };
/** The three tables of declarations by kind; a tag of any other kind finds no table (the index signature). */
type Declarations = { element: Map<string | undefined, Decl>; complexType: Map<string | undefined, Decl>; simpleType: Map<string | undefined, Decl>; [kind: string]: Map<string | undefined, Decl> | undefined };
const declarations: Declarations = { element: new Map(), complexType: new Map(), simpleType: new Map() };
{
  const tag = /<(\/?)([\w:.-]+)((?:\s+[\w:.-]+="[^"]*")*)\s*(\/?)>/g;
  tag.lastIndex = schemaStart;
  const stack: Decl[] = [];
  for (let m = tag.exec(text); m && m.index < schemaEnd; m = tag.exec(text)) {
    const [whole, closing, qname, attrs, selfClose] = m;
    const local = (qname as string).split(':').pop() as string;   // `as`: every group of the pattern takes part in a match (qname, attrs); split gives at least one part
    const at = lineOf(m.index);
    if (closing) {
      const open = stack.pop() as Decl;   // `as`: a closing tag has its opening tag (otherwise the read below fails, as before)
      assert.equal(open.qname, qname);
      open.last = lineOf(m.index + whole.length - 1);
      if (open.depth === 2 && declarations[local]) declarations[local].set(open.name, open);
      continue;
    }
    const attrMap: Readonly<Record<string, string | undefined>> = Object.fromEntries([...(attrs as string).matchAll(/([\w:.-]+)="([^"]*)"/g)].map((a) => [a[1], a[2]]));
    const node: Decl = { qname, name: attrMap.name, first: at, last: at, depth: stack.length, refs: [] };
    for (const key of ['type', 'base']) { const r = /^(?:tns|s1):(.+)$/.exec(attrMap[key] ?? ''); if (r) node.refs.push(r[1] as string); }   // `as`: the group takes part in a match
    // references accumulate in the top-level declaration (depth 2 below wsdl:types: wsdl:types > s:schema > declaration)
    for (const ancestor of stack) if (ancestor.depth === 2) ancestor.refs.push(...node.refs);
    if (selfClose) { if (node.depth === 2 && declarations[local]) { node.refs = [...node.refs]; declarations[local].set(node.name, node); } continue; }
    stack.push(node);
  }
}
/** Names of the named types of the request and the response: transitive closure over element types and bases, ordered by declaration. */
function expectedTypes(operation: string) {
  const seen = new Set<string>(), found: Decl[] = [];
  for (const element of [operation, `${operation}Response`]) assert.ok(declarations.element.has(element), `no element ${element}`);
  const queue = [...(declarations.element.get(operation) as Decl).refs, ...(declarations.element.get(`${operation}Response`) as Decl).refs];   // `as`: both elements are declared (asserted above)
  while (queue.length) {
    const name = queue.shift() as string;   // `as`: the queue is not empty
    if (seen.has(name)) continue;
    seen.add(name);
    const node = declarations.complexType.get(name) ?? declarations.simpleType.get(name);
    assert.ok(node, `no type declaration ${name}`);
    found.push(node);
    queue.push(...node.refs);
  }
  return found.sort((a, b) => a.first - b.first).map((node) => node.name);
}
type Section = { readonly name: string | undefined; readonly first: number; readonly last: number };
function section(startRe: RegExp, endRe: RegExp): Section {
  const start = lines.findIndex((l) => startRe.test(l));
  assert.ok(start >= 0, String(startRe));
  const end = lines.findIndex((l, i) => i > start && endRe.test(l));
  return { name: (/name="([^"]+)"/.exec(lines[start] as string) as RegExpExecArray)[1], first: start + 1, last: end + 1 };   // `as`: the start line is found (asserted above) and holds a name
}
const portType = section(/<wsdl:portType name="IntegrationServiceSoap">/, /<\/wsdl:portType>/);
const bind11 = section(/<wsdl:binding name="IntegrationServiceSoap" /, /<\/wsdl:binding>/);
const bind12 = section(/<wsdl:binding name="IntegrationServiceSoap12" /, /<\/wsdl:binding>/);
const operationNames = (sec: Section) => lines.slice(sec.first, sec.last - 1).flatMap((l) => { const m = /^\s*<wsdl:operation name="([^"]+)">/.exec(l); return m ? [m[1] as string] : []; });   // `as`: the group takes part in a match
/** The lines of the `<wsdl:operation name="…">` block of a section; asserts that the block has the closing tag. */
function operationBlock(sec: Section, name: string) {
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
    assert.match(port[1] as string, new RegExp(`message="tns:${name}SoapIn"`), name);   // `as`: the block has four lines (asserted above)
    assert.match(port[2] as string, new RegExp(`message="tns:${name}SoapOut"`), name);   // `as`: the block has four lines (asserted above)
    for (const [sec, prefix] of [[bind11, 'soap'], [bind12, 'soap12']] satisfies [Section, string][]) {
      const block = operationBlock(sec, wsdl.operation);
      assert.match(block[1] as string, new RegExp(`<${prefix}:operation soapAction="${ACTION}${name}"`), name);   // `as`: the block of an operation has its lines (a missing line fails the match, as before)
    }
  }
});

test('sample entries from the interface summary: types by name', () => {
  const by = (n: string) => (REGISTRY.find((entry) => entry.name === n) as RegistryEntry).wsdl;   // `as`: the sample names are in the registry (a missing one fails the read, as before)
  assert.deepEqual(by('DeleteOrgUnit').types, ['BaseResult', 'guid'], 'BaseResult and ms:guid');
  assert.deepEqual(by('GetVersion').types, [], '[] — no named declarations');
  assert.ok(by('GetHolidays').types.includes('Holiday'));
  assert.deepEqual([by('GetHolidays').portType, by('GetHolidays').soap12], ['IntegrationServiceSoap', 'IntegrationServiceSoap12']);
});

test('the request and response elements list exactly the fields of the facts snapshot (names, types, occurrence, nillable)', () => {
  const fieldsIn = (element: string) => {
    const { first, last } = declarations.element.get(element) as Decl;   // `as`: the elements of the registry are declared (checked by the test above)
    const out = [];
    for (let n = first + 1; n <= last; n += 1) {
      const m = /<s:element ((?:[\w:.-]+="[^"]*"\s*)+)\/>/.exec(lines[n - 1] as string);   // `as`: n lies within the lines of the element
      if (m === null) continue;
      const attrs: Readonly<Record<string, string | undefined>> = Object.fromEntries([...(m[1] as string).matchAll(/([\w:.-]+)="([^"]*)"/g)].map((a) => [a[1], a[2]]));   // `as`: the pattern has the group 1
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
