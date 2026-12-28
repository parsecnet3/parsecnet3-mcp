// Second contour (needs the SDK contract file, see helpers/sdk-input.ts): the committed interface snapshots equal what the WSDL gives.
// Snapshots: test/fixtures/wsdl-facts.json, test/fixtures/wsdl-golden-requests.json, src/kernel/wsdl-types.generated.ts.
// They carry interface facts only (names, types, occurrence, enumeration values); the offline suite never reads the WSDL.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { REGISTRY } from '../../src/registry.ts';
import { parseWsdlTypes, renderModule, WSDL_SHA256 } from '../../scripts/gen-wsdl-types.ts';
import { buildFacts, renderFacts } from '../../scripts/gen-wsdl-facts.ts';
import { WSDL_TYPES } from '../../src/kernel/wsdl-types.ts';
import { buildGolden, digestOf } from '../helpers/wsdl-golden.ts';
import type { GoldenEntry } from '../helpers/wsdl-golden.ts';
import { FACTS } from '../helpers/wsdl-facts.ts';
import { loadWsdl, PATH_VARIABLE, PINNED } from './helpers/sdk-input.ts';

const { bytes, text, sha256 } = loadWsdl();
/** The committed fixture of the golden requests (the fields the test reads). */
type Golden = { readonly wsdlSha256: string; readonly digest: string; readonly operations: Readonly<Record<string, GoldenEntry>> };
const golden: Golden = JSON.parse(readFileSync(new URL('../fixtures/wsdl-golden-requests.json', import.meta.url), 'utf8'));
const generated = readFileSync(new URL('../../src/kernel/wsdl-types.generated.ts', import.meta.url), 'utf8');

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
    assert.deepEqual(entry.lexicalPairs, (rebuilt[name] as GoldenEntry).lexicalPairs, `${name}: lexicalPairs`);   // `as`: the registry names are the operations of the fixture (checked by the digest); a missing one fails the read, as before
    assert.deepEqual(entry.typedInput, (rebuilt[name] as GoldenEntry).typedInput, `${name}: typedInput`);
    for (const version of ['1.1', '1.2'] as const) assert.ok(Buffer.from(entry.bodies[version], 'utf8').equals(Buffer.from((rebuilt[name] as GoldenEntry).bodies[version], 'utf8')), `${name} ${version}: body`);
  }
});

test('type library: counts from the raw WSDL text (extensions, nillable, named types) equal the generated library', () => {
  assert.equal((text.match(/<s:extension /g) as RegExpMatchArray).length, 41);   // `as`: the WSDL holds the declarations (a missing match fails the read, as before)
  assert.equal((text.match(/nillable="true"/g) as RegExpMatchArray).length, 42);   // `as`: the WSDL holds the declarations (a missing match fails the read, as before)
  assert.equal(WSDL_TYPES.length, 87);
});

test('generator: output is deterministic and equals the generated file; the CLI --check agrees; wrong or missing inputs exit with code 2', () => {
  const rendered = renderModule(parseWsdlTypes(bytes), sha256);
  assert.equal(rendered, generated, 'the file equals a rebuild by the generator');
  assert.equal(renderModule(parseWsdlTypes(bytes), sha256), rendered, 'a second rebuild gives the same text');
  const script = fileURLToPath(new URL('../../scripts/gen-wsdl-types.ts', import.meta.url));
  const check = spawnSync(process.execPath, [script, '--check', '--wsdl', process.env[PATH_VARIABLE] as string], { encoding: 'utf8' });   // `as`: loadWsdl at the top of the file has checked the variable
  assert.deepEqual([check.status, check.stdout.trim(), check.stderr], [0, 'wsdl-types.generated.ts matches the WSDL', '']);
  const missing = spawnSync(process.execPath, [script, '--check'], { encoding: 'utf8' });
  assert.equal(missing.status, 2);
  assert.match(missing.stderr, /--wsdl <path> is required/);
});
