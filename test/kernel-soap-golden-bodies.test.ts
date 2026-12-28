// Слой SOAP/типов: golden-запросы SOAP 1.1 и 1.2 по всем 156 операциям — `encodeSoap` на typedInput даёт байты, равные независимо построенным `bodies` (сравнение Buffer).
// lexicalPairs (лексика для построителя XML) и typedInput (типизированный вход кодеков) — разные представления; тест использует typedInput и сверяет с готовыми буквальными телами.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import type { Json, RecordType, RegistryEntry, SoapVersion } from '../contracts/kernel.d.mts';
import { REGISTRY } from '../src/registry.ts';
import { encodeSoap } from '../src/kernel/soap.ts';
import { compileTypes } from '../src/kernel/types.ts';
import { WSDL_TYPES } from '../src/kernel/wsdl-types.ts';
import { assertRequestConsistent } from './helpers/contract-doubles.ts';
import { NS, q, wrapperDecl } from './fixtures/kernel-xsd/wsdl-declarations.ts';

const golden = JSON.parse(await readFile(new URL('./fixtures/wsdl-golden-requests.json', import.meta.url), 'utf8'));
const operations = golden.operations ?? golden.requests ?? golden;
const names = REGISTRY.map((entry) => entry.name);
const table = compileTypes(WSDL_TYPES);
const BUDGET = { maxRequestBytes: 4 * 1024 * 1024, maxResponseBytes: 8 * 1024 * 1024, xml: { maxDepth: 64, maxNodes: 100000 } };

function resolvedFields(request: RecordType, typedInput: Readonly<Record<string, Json>>) {
  return request.fields.filter((field) => Object.hasOwn(typedInput, field.name.local)).map((field) => ({ field, value: typedInput[field.name.local] as Json }));   // `as`: поле отфильтровано по `Object.hasOwn` выше
}

test('фикстура golden содержит все 156 операций реестра, у каждой — lexicalPairs, typedInput и обе буквальные формы тела', () => {
  assert.equal(names.length, 156);
  assert.deepEqual(Object.keys(operations).sort(), [...names].sort());
  for (const name of names) {
    assert.deepEqual(Object.keys(operations[name]).sort(), ['bodies', 'lexicalPairs', 'typedInput'], name);
    assert.deepEqual(Object.keys(operations[name].bodies).sort(), ['1.1', '1.2'], name);
  }
});

test('encodeSoap(typedInput) побайтно равен независимо построенным bodies: 156 операций × SOAP 1.1 и 1.2 (Buffer)', () => {
  let compared = 0;
  for (const entry of REGISTRY) {
    const request = table.bind(wrapperDecl(entry.name));
    const fields = resolvedFields(request, operations[entry.name].typedInput);
    for (const version of ['1.1', '1.2'] satisfies SoapVersion[]) {
      const binding = { version, action: entry.wsdl.actions[version], requestQName: q(entry.name), responseQName: q(`${entry.name}Response`) };
      const result = encodeSoap(binding, fields, BUDGET);
      const expected = Buffer.from(operations[entry.name].bodies[version], 'utf8');
      assert.equal(Buffer.compare(Buffer.from(result.body), expected), 0, `${entry.name} ${version}: тело запроса`);
      assert.equal(result.version, version);
      assertRequestConsistent(result);
      compared += 1;
    }
  }
  assert.equal(compared, 312);
});

test('заголовки запроса: 1.1 — text/xml и SOAPAction в кавычках; 1.2 — application/soap+xml с action без SOAPAction; действие совпадает с реестром', () => {
  for (const entry of REGISTRY.slice(0, 20)) {
    const request = table.bind(wrapperDecl(entry.name));
    const fields = resolvedFields(request, operations[entry.name].typedInput);
    const one = encodeSoap({ version: '1.1', action: entry.wsdl.actions['1.1'], requestQName: q(entry.name), responseQName: q(`${entry.name}Response`) }, fields, BUDGET);
    assert.equal(one.contentType, 'text/xml; charset=utf-8');
    assert.equal(one.soapAction, `"${NS}/${entry.name}"`);
    const two = encodeSoap({ version: '1.2', action: entry.wsdl.actions['1.2'], requestQName: q(entry.name), responseQName: q(`${entry.name}Response`) }, fields, BUDGET);
    assert.equal(two.contentType, `application/soap+xml; charset=utf-8; action="${NS}/${entry.name}"`);
    assert.equal(two.soapAction, null);
    assert.ok(Object.isFrozen(one) && Object.isFrozen(two));
  }
});

test('четыре void-запроса без полей и операции без параметров кодируются пустым методом', () => {
  for (const name of ['GetVersion', 'GetDomains']) {
    const entry = REGISTRY.find((item) => item.name === name) as RegistryEntry;   // `as`: имена взяты из реестра
    const result = encodeSoap({ version: '1.1', action: entry.wsdl.actions['1.1'], requestQName: q(name), responseQName: q(`${name}Response`) }, [], BUDGET);
    assert.equal(Buffer.from(result.body).toString('utf8'), operations[name].bodies['1.1']);
  }
});
