// Interface-facts snapshot of the integration service contract (second contour: needs the vendor WSDL passed explicitly).
// Writes or checks test/fixtures/wsdl-facts.json: operation names, SOAP actions, element and type structure (names, types, occurrence, nillable,
// enumeration values). No documentation text of the vendor is copied. The offline test suite reads only this snapshot.
//
//   node scripts/gen-wsdl-facts.mjs --check --wsdl <path-to-IntegrationService.wsdl> [--sha256 <hex>]
//   node scripts/gen-wsdl-facts.mjs --write --wsdl <path-to-IntegrationService.wsdl> [--sha256 <hex>]
//
// Exit codes: 0 success, 1 mismatch in --check mode, 2 bad input (missing file, hash mismatch, bad arguments).
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseSchema } from '../test/helpers/wsdl-golden.mjs';

export const FACTS_FORMAT = 'wsdl-facts/1';
export const FACTS_FILE = fileURLToPath(new URL('../test/fixtures/wsdl-facts.json', import.meta.url));
const RELEASE_FILE = new URL('../data/sdk-release.json', import.meta.url);
const NAMESPACE = 'http://parsec.ru/Parsec3IntergationService';

class InputError extends Error {}
const fail = (text) => { throw new InputError(text); };

const field = (f) => ({ name: f.name, type: f.type, min: f.min, max: f.max === Infinity ? 'unbounded' : f.max, nillable: f.nillable });

/** Facts from the WSDL text (pure). */
export function buildFacts(wsdlText, sha256) {
  const schema = parseSchema(wsdlText);
  const lines = wsdlText.split(/\r?\n/);
  const start = lines.findIndex((line) => /<wsdl:portType name="IntegrationServiceSoap">/.test(line));
  const end = lines.findIndex((line, index) => index > start && /<\/wsdl:portType>/.test(line));
  if (start < 0 || end < 0) fail('portType IntegrationServiceSoap not found');
  const names = lines.slice(start + 1, end).flatMap((line) => { const m = /^\s*<wsdl:operation name="([^"]+)">/.exec(line); return m ? [m[1]] : []; });
  const action = (name, prefix) => {
    const m = new RegExp(`<wsdl:operation name="${name}">\\s*<${prefix}:operation soapAction="([^"]+)"`).exec(wsdlText);
    if (!m) fail(`SOAP action of ${name} (${prefix}) not found`);
    return m[1];
  };
  return {
    format: FACTS_FORMAT,
    wsdlSha256: sha256,
    targetNamespace: NAMESPACE,
    operations: names.map((name) => ({ name, soapAction: { soap11: action(name, 'soap'), soap12: action(name, 'soap12') } })),
    elements: Object.fromEntries([...schema.element.values()].map((e) => [e.name, e.fields.map(field)])),
    complexTypes: [...schema.complexType.values()].map((t) => ({ name: t.name, base: t.base, fields: t.fields.map(field) })),
    simpleTypes: [...schema.simpleType.values()].map((t) => ({ name: t.name, base: t.simpleBase, enumeration: t.enumeration })),
  };
}

/** Deterministic text: one line per field object. */
export function renderFacts(facts) {
  const inline = (value) => JSON.stringify(value);
  const lines = ['{'];
  const entries = Object.entries(facts);
  entries.forEach(([key, value], index) => {
    const comma = index === entries.length - 1 ? '' : ',';
    if (key === 'operations') lines.push('  "operations": [', value.map((op) => `    ${inline(op)}`).join(',\n'), `  ]${comma}`);
    else if (key === 'elements') lines.push('  "elements": {', Object.entries(value).map(([name, fields]) => `    ${inline(name)}: [${fields.map(inline).join(', ')}]`).join(',\n'), `  }${comma}`);
    else if (key === 'complexTypes' || key === 'simpleTypes') lines.push(`  "${key}": [`, value.map((item) => `    ${inline(item)}`).join(',\n'), `  ]${comma}`);
    else lines.push(`  ${inline(key)}: ${inline(value)}${comma}`);
  });
  lines.push('}', '');
  return lines.join('\n');
}

function parseArguments(argv) {
  const options = { mode: null, wsdl: null, sha256: null };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--check' || arg === '--write') options.mode = arg.slice(2);
    else if (arg === '--wsdl' || arg === '--sha256') { const value = argv[i += 1]; if (value === undefined || value.startsWith('--')) fail(`${arg} needs a value`); options[arg.slice(2)] = value; }
    else fail(`unknown argument ${arg}`);
  }
  if (options.mode === null) fail('choose --check or --write');
  if (options.wsdl === null) fail('--wsdl <path> is required: the second contour needs the SDK contract file');
  return options;
}

function main(argv) {
  const options = parseArguments(argv);
  const pinned = options.sha256 ?? JSON.parse(readFileSync(RELEASE_FILE, 'utf8')).wsdlSha256;
  let bytes;
  try { bytes = readFileSync(options.wsdl); } catch { fail('the WSDL file cannot be read'); }
  const actual = createHash('sha256').update(bytes).digest('hex');
  if (actual !== pinned) fail('the SHA-256 of the WSDL differs from the pinned value; review the new SDK release before changing the pin');
  const text = renderFacts(buildFacts(bytes.toString('utf8'), actual));
  if (options.mode === 'write') { writeFileSync(FACTS_FILE, text, 'utf8'); process.stdout.write('wsdl-facts.json written\n'); return 0; }
  let current = '';
  try { current = readFileSync(FACTS_FILE, 'utf8'); } catch { current = ''; }
  process.stdout.write(current === text ? 'wsdl-facts.json matches the WSDL\n' : 'wsdl-facts.json differs from the WSDL\n');
  return current === text ? 0 : 1;
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try { process.exitCode = main(process.argv.slice(2)); } catch (error) {
    process.stderr.write(`${error instanceof InputError ? error.message : 'internal error of the generator'}\n`);
    process.exitCode = 2;
  }
}
