// Second contour (needs the SDK contract file, see helpers/sdk-input.mjs): the committed interface snapshots equal what the WSDL gives.
// Snapshots: test/fixtures/wsdl-facts.json, test/fixtures/wsdl-golden-requests.json, src/kernel/wsdl-types.generated.mjs.
// They carry interface facts only (names, types, occurrence, enumeration values); the offline suite never reads the WSDL.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { REGISTRY } from '../../src/registry.mjs';
import { parseWsdlTypes, renderModule, WSDL_SHA256 } from '../../scripts/gen-wsdl-types.mjs';
import { buildFacts, renderFacts } from '../../scripts/gen-wsdl-facts.mjs';
import { WSDL_TYPES } from '../../src/kernel/wsdl-types.mjs';
import { buildGolden, digestOf } from '../helpers/wsdl-golden.mjs';
import { FACTS } from '../helpers/wsdl-facts.mjs';
import { loadWsdl, PATH_VARIABLE, PINNED } from './helpers/sdk-input.mjs';

const { bytes, text, sha256 } = loadWsdl();
const golden = JSON.parse(readFileSync(new URL('../fixtures/wsdl-golden-requests.json', import.meta.url), 'utf8'));
const generated = readFileSync(new URL('../../src/kernel/wsdl-types.generated.mjs', import.meta.url), 'utf8');

test('one pin everywhere: data/sdk-release.json, facts, golden fixture, type generator and the generated file name the same SHA-256', () => {
  assert.equal(PINNED.release, '2026.09');
  assert.equal(PINNED.operationCount, 156);
  for (const value of [PINNED.wsdlSha256, FACTS.wsdlSha256, golden.wsdlSha256, WSDL_SHA256]) assert.equal(value, sha256);
  assert.match(generated, new RegExp(`SHA-256 ${sha256}`));
});

test('facts snapshot: byte-identical to a rebuild from the WSDL', () => {
  assert.equal(readFileSync(new URL('../fixtures/wsdl-facts.json', import.meta.url), 'utf8'), renderFacts(buildFacts(text, sha256)));
});

test('golden requests: the fixture equals an independent rebuild from the WSDL for both SOAP bindings (bytes), digest recomputes', () => {
  const rebuilt = buildGolden(text, REGISTRY.map((entry) => entry.name));
  assert.equal(golden.digest, digestOf(rebuilt));
  for (const [name, entry] of Object.entries(golden.operations)) {
    assert.deepEqual(entry.lexicalPairs, rebuilt[name].lexicalPairs, `${name}: lexicalPairs`);
    assert.deepEqual(entry.typedInput, rebuilt[name].typedInput, `${name}: typedInput`);
    for (const version of ['1.1', '1.2']) assert.ok(Buffer.from(entry.bodies[version], 'utf8').equals(Buffer.from(rebuilt[name].bodies[version], 'utf8')), `${name} ${version}: body`);
  }
});

test('type library: counts from the raw WSDL text (extensions, nillable, named types) equal the generated library', () => {
  assert.equal(text.match(/<s:extension /g).length, 41);
  assert.equal(text.match(/nillable="true"/g).length, 42);
  assert.equal(WSDL_TYPES.length, 87);
});

test('generator: output is deterministic and equals the generated file; the CLI --check agrees; wrong or missing inputs exit with code 2', () => {
  const rendered = renderModule(parseWsdlTypes(bytes), sha256);
  assert.equal(rendered, generated, 'the file equals a rebuild by the generator');
  assert.equal(renderModule(parseWsdlTypes(bytes), sha256), rendered, 'a second rebuild gives the same text');
  const script = fileURLToPath(new URL('../../scripts/gen-wsdl-types.mjs', import.meta.url));
  const check = spawnSync(process.execPath, [script, '--check', '--wsdl', process.env[PATH_VARIABLE]], { encoding: 'utf8' });
  assert.deepEqual([check.status, check.stdout.trim(), check.stderr], [0, 'wsdl-types.generated.mjs matches the WSDL', '']);
  const missing = spawnSync(process.execPath, [script, '--check'], { encoding: 'utf8' });
  assert.equal(missing.status, 2);
  assert.match(missing.stderr, /--wsdl <path> is required/);
});
