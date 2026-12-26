// Generator of the WSDL type library.
// Reads the pinned IntegrationService.wsdl (its SHA-256 is verified; on mismatch it refuses and never updates the pin by itself) and writes
// src/kernel/wsdl-types.generated.mjs: ALL named WSDL types, one declaration per type, in WSDL order. The output is deterministic (LF, no dates, no paths).
// Modes: `--write --wsdl <path>` writes the file; `--check --wsdl <path>` compares with the existing file without writing (exit 1 on difference).
// The server process never reads the WSDL: this script lives outside src/ and is not part of the server; only it uses the file system.
// Exit codes: 0 success, 1 difference in --check mode, 2 input error (file, hash, unsupported construct, arguments).

import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseXml, resolveQName } from '../src/kernel/xml.mjs';

export const WSDL_SHA256 = JSON.parse(readFileSync(new URL('../data/sdk-release.json', import.meta.url), 'utf8')).wsdlSha256;
const XS_NS = 'http://www.w3.org/2001/XMLSchema';
const MS_NS = 'http://microsoft.com/wsdl/types/';
const GUID_PATTERN = '[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}';
export const OUTPUT_PATH = fileURLToPath(new URL('../src/kernel/wsdl-types.generated.mjs', import.meta.url));

class InputError extends Error {}
const fail = (text) => { throw new InputError(text); };

// ───── schema parsing ─────
const kids = (node) => node.content.filter((item) => typeof item !== 'string');
const isXs = (node, local) => node.name.uri === XS_NS && node.name.local === local;
const attrOf = (node, local) => node.attrs.find((attr) => attr.name.uri === '' && attr.name.local === local)?.value;
const quote = (value) => `'${value.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;

function expectAttributes(node, allowed, label) {
  for (const attr of node.attrs) if (attr.name.uri !== '' || !allowed.includes(attr.name.local)) fail(`${label}: unsupported attribute`);
}

function parseOccurs(value, fallback) {
  if (value === undefined) return fallback;
  if (value === 'unbounded') return 'unbounded';
  if (!/^[0-9]+$/.test(value)) fail('invalid occurrence');
  return Number(value);
}

function parseElement(node, namespace, label) {
  if (!isXs(node, 'element')) fail(`${label}: only s:element is supported in a sequence`);
  expectAttributes(node, ['name', 'type', 'minOccurs', 'maxOccurs', 'nillable'], label);
  const name = attrOf(node, 'name');
  const type = attrOf(node, 'type');
  if (name === undefined || kids(node).length > 0) fail(`${label}: field without a name or with a nested schema`);
  const nillable = attrOf(node, 'nillable');
  return {
    name: { uri: namespace, local: name },
    type: type === undefined ? { uri: XS_NS, local: 'anyType' } : resolveQName(node, type),
    min: parseOccurs(attrOf(node, 'minOccurs'), 1),
    max: parseOccurs(attrOf(node, 'maxOccurs'), 1),
    nillable: nillable === 'true' || nillable === '1',
  };
}

function parseSequence(node, namespace, label) {
  if (!isXs(node, 'sequence') || node.attrs.length > 0) fail(`${label}: only s:sequence is supported`);
  return kids(node).map((item) => parseElement(item, namespace, label));
}

function parseContent(node, namespace, label) {
  const content = kids(node);
  if (content.length === 0) return { base: null, fields: [] };
  if (content.length !== 1) fail(`${label}: unsupported content`);
  const [only] = content;
  if (isXs(only, 'sequence')) return { base: null, fields: parseSequence(only, namespace, label) };
  if (!isXs(only, 'complexContent')) fail(`${label}: unsupported content`);
  expectAttributes(only, ['mixed'], label);
  if (attrOf(only, 'mixed') === 'true') fail(`${label}: mixed content is not supported`);
  const [extension, ...rest] = kids(only);
  if (extension === undefined || rest.length > 0 || !isXs(extension, 'extension')) fail(`${label}: only s:extension is supported`);
  expectAttributes(extension, ['base'], label);
  const extra = kids(extension);
  if (extra.length > 1) fail(`${label}: unsupported extension`);
  return { base: resolveQName(extension, attrOf(extension, 'base')), fields: extra.length === 0 ? [] : parseSequence(extra[0], namespace, label) };
}

function parseComplexType(node, namespace) {
  const name = attrOf(node, 'name');
  expectAttributes(node, ['name'], name ?? '?');
  const { base, fields } = parseContent(node, namespace, name);
  const typeName = { uri: namespace, local: name };
  const wrapsList = base === null && fields.length === 1 && (fields[0].max === 'unbounded' || fields[0].max > 1);
  return wrapsList ? { kind: 'array', name: typeName, item: fields[0] } : { kind: 'record', name: typeName, base, fields };
}

function parseSimpleType(node, namespace) {
  const name = attrOf(node, 'name');
  const [restriction, ...rest] = kids(node);
  if (restriction === undefined || rest.length > 0 || !isXs(restriction, 'restriction')) fail(`${name}: only s:restriction is supported`);
  const base = resolveQName(restriction, attrOf(restriction, 'base'));
  const facets = kids(restriction);
  const typeName = { uri: namespace, local: name };
  if (namespace === MS_NS && name === 'guid' && facets.length === 1 && isXs(facets[0], 'pattern') && attrOf(facets[0], 'value') === GUID_PATTERN) return { kind: 'simple', name: typeName, base };
  if (facets.length === 0 || !facets.every((facet) => isXs(facet, 'enumeration'))) fail(`${name}: only enumerations are supported`);
  return { kind: 'simple', name: typeName, base, enumeration: facets.map((facet) => attrOf(facet, 'value')) };
}

function parseSchema(schema) {
  const namespace = attrOf(schema, 'targetNamespace');
  if (namespace === undefined || attrOf(schema, 'elementFormDefault') !== 'qualified') fail('schema without targetNamespace or not qualified');
  const decls = [];
  for (const node of kids(schema)) {
    if (isXs(node, 'complexType')) decls.push(parseComplexType(node, namespace));
    else if (isXs(node, 'simpleType')) decls.push(parseSimpleType(node, namespace));
    else if (!isXs(node, 'element') && !isXs(node, 'import')) fail('unsupported top-level schema element');
  }
  return decls;
}

/** All named WSDL types in document order (complex and simple types of both schemas). */
export function parseWsdlTypes(bytes) {
  const root = parseXml(bytes, { maxDepth: 64, maxNodes: 1000000 });
  const types = kids(root).find((node) => node.name.local === 'types');
  if (types === undefined) fail('no wsdl:types in the WSDL');
  const decls = kids(types).filter((node) => isXs(node, 'schema')).flatMap(parseSchema);
  const names = new Set(decls.map((decl) => `${decl.name.uri}\u0000${decl.name.local}`));
  if (names.size !== decls.length) fail('duplicate type names');
  return decls;
}

// ───── output ─────
const typeRef = (name) => (name.uri === XS_NS ? `xs(${quote(name.local)})` : name.uri === MS_NS ? `ms(${quote(name.local)})` : `tn(${quote(name.local)})`);
const fieldLine = (field) => `f(${quote(field.name.local)}, ${typeRef(field.type)}, ${field.min}, ${field.max === 'unbounded' ? quote('unbounded') : field.max}${field.nillable ? ', true' : ''})`;

function declLines(decl) {
  const name = quote(decl.name.local);
  if (decl.kind === 'array') return [`  array(${name}, ${fieldLine(decl.item)}),`];
  if (decl.kind === 'simple') {
    const type = typeRef(decl.name);
    const base = typeRef(decl.base);
    if (decl.enumeration === undefined) return [`  simple(${type}, ${base}),`];
    return [`  simple(${type}, ${base}, [`, ...decl.enumeration.map((value) => `    ${quote(value)},`), '  ]),'];
  }
  const base = decl.base === null ? 'null' : typeRef(decl.base);
  if (decl.fields.length === 0) return [`  record(${name}, ${base}, []),`];
  return [`  record(${name}, ${base}, [`, ...decl.fields.map((field) => `    ${fieldLine(field)},`), '  ]),'];
}

const SPACES = { [XS_NS]: 'xs', [MS_NS]: 'ms' };
const nsOf = (decl) => SPACES[decl.name.uri] ?? 'tn';

/** Text of the generated module. `nsOf` tells the namespaces apart (Microsoft simple types are `ms`). */
export function renderModule(decls, sha256) {
  const tns = decls.find((decl) => nsOf(decl) === 'tn').name.uri;
  const head = [
    '// Generated by scripts/gen-wsdl-types.mjs; do not edit by hand. Library of ALL named types of the ParsecNET 3 integration service contract (release 2026.09), once per type, in WSDL order.',
    `// Source: IntegrationService.wsdl, SHA-256 ${sha256}. Rebuild: node scripts/gen-wsdl-types.mjs --write --wsdl <path>; check without writing: node scripts/gen-wsdl-types.mjs --check --wsdl <path>.`,
    `// Content: ${decls.filter((decl) => decl.kind === 'record').length} records, ${decls.filter((decl) => decl.kind === 'array').length} arrays, ${decls.filter((decl) => decl.kind === 'simple').length} simple types (the XmlTypeCode enumeration and the built-in Microsoft guid). Interface facts only. The server process never reads the WSDL.`,
    '',
    `const NS = ${quote(tns)};`,
    `const XS = ${quote(XS_NS)};`,
    `const MS = ${quote(MS_NS)};`,
    'const q = (uri, local) => Object.freeze({ uri, local });',
    'const tn = (local) => q(NS, local);',
    'const xs = (local) => q(XS, local);',
    'const ms = (local) => q(MS, local);',
    "const f = (local, type, min, max, nillable = false) => Object.freeze({ name: tn(local), type, min, max, nillable });",
    "const record = (name, base, fields) => Object.freeze({ kind: 'record', name: tn(name), base, fields: Object.freeze(fields) });",
    "const array = (name, item) => Object.freeze({ kind: 'array', name: tn(name), item });",
    "const simple = (name, base, enumeration) => Object.freeze({ kind: 'simple', name, base, ...(enumeration === undefined ? {} : { enumeration: Object.freeze(enumeration) }) });",
    '',
    'export const WSDL_TYPE_DECLS = Object.freeze([',
  ];
  return `${[...head, ...decls.flatMap(declLines), ']);', ''].join('\n')}`;
}

function parseArguments(argv) {
  const options = { mode: null, wsdl: null };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--check' || arg === '--write') options.mode = arg.slice(2);
    else if (arg === '--wsdl') { const value = argv[i += 1]; if (value === undefined || value.startsWith('--')) fail('--wsdl needs a path'); options.wsdl = value; }
    else fail('allowed flags: --check or --write, and --wsdl <path>');
  }
  if (options.mode === null) fail('allowed flags: --check or --write, and --wsdl <path>');
  if (options.wsdl === null) fail('--wsdl <path> is required: the generator reads the SDK contract file from the path you give');
  return options;
}

function build(path) {
  let bytes;
  try {
    bytes = readFileSync(path);
  } catch {
    return fail('the WSDL file is not available');
  }
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  if (sha256 !== WSDL_SHA256) fail('the SHA-256 of the WSDL differs from the pinned value; the pin is never updated automatically, review the source first');
  return renderModule(parseWsdlTypes(bytes), sha256);
}

function main(argv) {
  const { mode, wsdl } = parseArguments(argv);
  const text = build(wsdl);
  if (mode === 'write') {
    writeFileSync(OUTPUT_PATH, text, { encoding: 'utf8' });
    process.stdout.write('wsdl-types.generated.mjs written\n');
    return 0;
  }
  let current = '';
  try {
    current = readFileSync(OUTPUT_PATH, 'utf8');
  } catch {
    current = '';
  }
  process.stdout.write(current === text ? 'wsdl-types.generated.mjs matches the WSDL\n' : 'wsdl-types.generated.mjs differs from the WSDL\n');
  return current === text ? 0 : 1;
}

if (process.argv[1] !== undefined && fileURLToPath(import.meta.url) === process.argv[1]) {
  try {
    process.exitCode = main(process.argv.slice(2));
  } catch (error) {
    process.stderr.write(`${error instanceof InputError ? error.message : 'internal error of the generator'}\n`);
    process.exitCode = 2;
  }
}
