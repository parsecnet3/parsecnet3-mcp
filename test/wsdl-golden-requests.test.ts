// Golden-запросы из WSDL: 156 операций × SOAP 1.1/1.2, буквальные тела запросов (сравнение Buffer).
// Фикстура test/fixtures/wsdl-golden-requests.json строится независимо от кода ядра (test/helpers/wsdl-golden.ts); слой XML/SOAP сравнивает с ней свой encodeSoap.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import type { SoapVersion } from '../contracts/kernel.d.mts';
import { REGISTRY } from '../src/registry.ts';
import { buildGolden, digestOf, FORMAT, typedToLexical } from './helpers/wsdl-golden.ts';
import type { GoldenEntry, LexicalPair } from './helpers/wsdl-golden.ts';
import { ENVELOPE_NS, expectedHeaders } from './helpers/expected-xml.ts';
import { declaresNamespace } from './helpers/xml-namespaces.ts';
import { FACTS, schema } from './helpers/wsdl-facts.ts';
import type { FactField } from './helpers/wsdl-facts.ts';

// The fixture file: the first test asserts that its operations are exactly the registry names, `GetHolidays` among them.
type Fixture = { format: string; wsdlSha256: string; digest: string; operations: Record<string, GoldenEntry> & { readonly GetHolidays: GoldenEntry } };
const fixture: Fixture = JSON.parse(await readFile(new URL('./fixtures/wsdl-golden-requests.json', import.meta.url), 'utf8'));
const pinned: { wsdlSha256: string } = JSON.parse(await readFile(new URL('../data/sdk-release.json', import.meta.url), 'utf8'));
const NS = 'http://parsec.ru/Parsec3IntergationService';

test('фикстура: формат, закреплённый WSDL, 156 операций = реестру, хеш пересчитывается', () => {
  assert.equal(fixture.format, FORMAT);
  assert.equal(fixture.wsdlSha256, pinned.wsdlSha256, 'хеш WSDL в фикстуре = закреплённый в data/sdk-release.json (сверка с самим файлом — второй контур)');
  assert.equal(FACTS.wsdlSha256, pinned.wsdlSha256);
  assert.deepEqual(Object.keys(fixture.operations), REGISTRY.map((entry) => entry.name));
  assert.equal(fixture.digest, digestOf(fixture.operations));
});

test('фикстура совпадает с независимой пересборкой из снимка фактов побайтно (Buffer) для обеих привязок', () => {
  const rebuilt = buildGolden(schema, REGISTRY.map((entry) => entry.name));
  for (const [name, entry] of Object.entries(fixture.operations)) {
    // `!` on `rebuilt[name]`: the set is rebuilt for the registry names, which are the names of the fixture (the first test).
    assert.deepEqual(entry.lexicalPairs, rebuilt[name]!.lexicalPairs, `${name}: lexicalPairs`);
    assert.deepEqual(entry.typedInput, rebuilt[name]!.typedInput, `${name}: typedInput`);
    for (const version of ['1.1', '1.2'] satisfies SoapVersion[]) {
      assert.ok(Buffer.from(entry.bodies[version], 'utf8').equals(Buffer.from(rebuilt[name]!.bodies[version], 'utf8')), `${name} ${version}: тело`);
    }
  }
});

test('тела: конверт нужной версии, один корень, корректный UTF-8, баланс тегов; 1.1 и 1.2 различаются только пространством конверта; SOAPAction из реестра', () => {
  for (const { name, wsdl } of REGISTRY) {
    const { bodies } = fixture.operations[name] as GoldenEntry;   // as: the fixture has every registry name (the first test)
    assert.equal(bodies['1.1'].replace(ENVELOPE_NS['1.1'], ENVELOPE_NS['1.2']), bodies['1.2'], name);
    for (const version of ['1.1', '1.2'] satisfies SoapVersion[]) {
      const body = bodies[version];
      const buffer = Buffer.from(body, 'utf8');
      assert.equal(new TextDecoder('utf-8', { fatal: true }).decode(buffer), body);
      assert.ok(body.startsWith(`<?xml version="1.0" encoding="utf-8"?><s:Envelope xmlns:s="${ENVELOPE_NS[version]}"><s:Body>`), `${name} ${version}`);
      assert.ok(body.endsWith('</s:Body></s:Envelope>'));
      const stack: (string | undefined)[] = [];
      for (const m of body.replace(/^<\?xml[^>]*\?>/, '').matchAll(/<(\/?)([\w:.-]+)[^>]*?(\/?)>/g)) {
        if (m[3]) continue;
        if (m[1]) assert.equal(stack.pop(), m[2], `${name}: баланс`); else stack.push(m[2]);
      }
      assert.deepEqual(stack, [], `${name}: незакрытые теги`);
      const headers = expectedHeaders({ version, method: name });
      assert.equal(headers.soapAction === null ? headers.actionParameter : headers.soapAction.slice(1, -1), wsdl.actions[version], `${name} ${version}: SOAPAction`);
    }
  }
});

test('порядок и состав верхних полей запроса совпадают с последовательностью элемента запроса в снимке фактов; необязательные включены', () => {
  for (const { name } of REGISTRY) {
    const declared = FACTS.elements[name] as FactField[];   // as: the snapshot has an element for every registry name
    const body = (fixture.operations[name] as GoldenEntry).bodies['1.1'];   // as: the fixture has every registry name (the first test)
    const inner = body.slice(body.indexOf('<s:Body>') + 8, body.indexOf('</s:Body>'));
    // имена детей корневого элемента запроса: разбор глубины по тегам
    const children: (string | undefined)[] = [];
    let depth = 0;
    for (const m of inner.matchAll(/<(\/?)([\w:.-]+)[^>]*?(\/?)>/g)) {
      if (m[1]) { depth--; continue; }
      if (depth === 1) children.push(m[2]);
      if (!m[3]) depth++;
    }
    const unique = <T>(list: readonly T[]) => list.filter((v, i) => list.indexOf(v) === i);
    assert.deepEqual(unique(children), declared.map((f) => f.name), `${name}: порядок верхних полей`);
  }
});

test('чувствительность: любое изменение одного байта тела отличается при сравнении Buffer', () => {
  const body = Buffer.from(fixture.operations.GetHolidays.bodies['1.1'], 'utf8');
  for (let i = 0; i < body.length; i += 7) {
    const copy = Buffer.from(body);
    (copy[i] as number) ^= 0x01;   // as: `i` is below the length of the copy
    assert.equal(copy.equals(body), false);
  }
  assert.equal(declaresNamespace(fixture.operations.GetHolidays.bodies['1.1'], NS), true);
  // the lookup is by declaration, not by substring: a longer URI, a mere mention and a different attribute do not count
  assert.equal(declaresNamespace(`<a xmlns="${NS}/other"/>`, NS), false);
  assert.equal(declaresNamespace(`<a note="${NS}">${NS}</a>`, NS), false);
  assert.equal(declaresNamespace(`<a xmlns:p='${NS}'/>`, NS), true);
});

test('два представления запроса разделены и согласованы: lexicalPairs — лексика для XML (строки), typedInput — типизированный JSON-вход кодеков; тела строятся из lexicalPairs', () => {
  const decl = schema;
  const kinds = new Set();
  const walk = (value: unknown): void => { if (Array.isArray(value)) value.forEach(walk); else if (value !== null && typeof value === 'object') Object.values(value).forEach(walk); else kinds.add(value === null ? 'null' : typeof value); };
  for (const [name, entry] of Object.entries(fixture.operations)) {
    assert.deepEqual(typedToLexical(decl, name, entry.typedInput), entry.lexicalPairs, `${name}: typedInput ↔ lexicalPairs`);
    assert.ok(typeof entry.typedInput === 'object' && !Array.isArray(entry.typedInput), `${name}: typedInput — объект полей`);
    walk(entry.typedInput);
  }
  // типизированный вход содержит числа, boolean, null и строки; лексические пары — только строки и null
  for (const kind of ['number', 'boolean', 'null', 'string']) assert.ok(kinds.has(kind), kind);
  const lexKinds = new Set();
  const walkLex = (pairs: readonly LexicalPair[]): void => { for (const [, v] of pairs) { if (Array.isArray(v)) walkLex(v); else lexKinds.add(v === null ? 'null' : typeof v); } };
  for (const entry of Object.values(fixture.operations)) walkLex(entry.lexicalPairs);
  assert.deepEqual([...lexKinds].sort(), ['null', 'string'], 'в лексических парах нет чисел и boolean');
  // точные числа: небезопасные xs:long и xs:unsignedLong — десятичные строки в typedInput, а не Number
  const unsafe = Object.values(fixture.operations).flatMap((entry) => JSON.stringify(entry.typedInput).match(/"(?:9007199254740993|18446744073709551615)"/g) ?? []);
  assert.ok(unsafe.length > 0, 'небезопасные 64-битные значения представлены строками');
  assert.ok(!Object.values(fixture.operations).some((entry) => /(?:9007199254740993|18446744073709551615)[,}\]]/.test(JSON.stringify(entry.typedInput))), 'без Number для небезопасных');
  assert.ok(Object.values(fixture.operations).some((entry) => /:-2147483648[,}\]]/.test(JSON.stringify(entry.typedInput))), 'xs:int — числом');
  // конкретный пример
  assert.deepEqual(fixture.operations.GetHolidays.typedInput, { sessionID: '00000000-0000-4000-8000-000000000001' });
  assert.deepEqual(fixture.operations.GetHolidays.lexicalPairs, [['sessionID', '00000000-0000-4000-8000-000000000001']]);
});
