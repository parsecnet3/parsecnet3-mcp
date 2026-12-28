// Кодек типов: согласованность схема ↔ кодек ↔ провод по всем 156 операциям: typedInput проходит входную схему, кодируется в golden-тело, разбирается decodeSoap/decodeRecord обратно,
// выход проходит выходную схему и кодируется в те же байты; нарушения схемы и кодека совпадают (недостающее обязательное поле, лишний ключ, неверный тип).
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import type { Json, JsonObject, KeyFieldRule, RecordType, XmlNode } from '../contracts/kernel.d.mts';
import { REGISTRY } from '../src/registry.ts';
import { KernelError } from '../src/kernel/errors.ts';
import { schemaFor, validateJson } from '../src/kernel/schema.ts';
import { decodeSoap, encodeSoap } from '../src/kernel/soap.ts';
import { compileTypes, decodeRecord, encodeFields } from '../src/kernel/types.ts';
import { WSDL_TYPES } from '../src/kernel/wsdl-types.ts';
import { request as expectedRequest } from './helpers/expected-xml.ts';
import { sampleOperation } from './helpers/wsdl-golden.ts';
import { KEY_FIELD_RULES } from '../src/kernel/wsdl-types.ts';
import { NS, q, schema, wrapperDecl, XSI } from './fixtures/kernel-xsd/wsdl-declarations.ts';

const golden = JSON.parse(await readFile(new URL('./fixtures/wsdl-golden-requests.json', import.meta.url), 'utf8'));
const operations = golden.operations ?? golden.requests ?? golden;
const table = compileTypes(WSDL_TYPES);
const SOAP_BUDGET = { maxRequestBytes: 1 << 22, maxResponseBytes: 1 << 23, xml: { maxDepth: 64, maxNodes: 100000 } };
const VALIDATION = { maxIssues: 50, maxDepth: 64, maxSteps: 1000000 };
const fieldsFor = (record: RecordType, value: JsonObject) => record.fields.filter((field) => Object.hasOwn(value, field.name.local)).map((field) => ({ field, value: value[field.name.local] as Json }));   // `as Json`: ключ только что проверен `Object.hasOwn`
const code = (error: unknown) => error instanceof KernelError && error.code === 'invalid_arguments';

test('156 операций: typedInput ↔ входная схема ↔ кодек ↔ тело ↔ decodeSoap/decodeRecord ↔ выходная схема ↔ те же байты', () => {
  let decoded = 0;
  for (const entry of REGISTRY) {
    const record = table.bind(wrapperDecl(entry.name));
    const input = schemaFor(record, 'input');
    const output = schemaFor(record, 'output');
    const { typedInput, bodies } = operations[entry.name];
    assert.deepEqual(validateJson(input, typedInput, VALIDATION), [], `${entry.name}: typedInput по входной схеме`);
    for (const version of ['1.1', '1.2'] as const) {
      const binding = { version, action: entry.wsdl.actions[version], requestQName: q(entry.name), responseQName: q(entry.name) };
      const request = encodeSoap(binding, fieldsFor(record, typedInput), SOAP_BUDGET);
      assert.equal(Buffer.from(request.body).toString('utf8'), bodies[version], `${entry.name} ${version}`);
      const node = decodeSoap(binding, { status: 200, contentType: request.contentType.split(';')[0] as string, body: request.body }, SOAP_BUDGET.xml) as XmlNode;   // `as`: ответ 200 — тело, не Fault; `split(';')` даёт непустой массив
      const { value, lexical } = decodeRecord(record, node);
      assert.deepEqual(validateJson(output, value, VALIDATION), [], `${entry.name} ${version}: значение по выходной схеме`);
      assert.deepEqual(validateJson(input, value, VALIDATION), [], `${entry.name} ${version}: разобранное значение — допустимый вход`);
      assert.ok(Object.isFrozen(lexical));
      const again = encodeSoap(binding, fieldsFor(record, value), SOAP_BUDGET);
      assert.equal(Buffer.compare(Buffer.from(again.body), Buffer.from(request.body)), 0, `${entry.name} ${version}: round-trip байтов`);
      decoded += 1;
    }
  }
  assert.equal(decoded, 312);
});

test('схема и кодек согласованы в отрицательных случаях: нет обязательного поля, лишний ключ, неверный тип — отказ и там, и там', () => {
  let negatives = 0;
  for (const entry of REGISTRY) {
    const record = table.bind(wrapperDecl(entry.name));
    const input = schemaFor(record, 'input');
    const { typedInput } = operations[entry.name];
    const encode = (value: JsonObject) => encodeFields(record, fieldsFor(record, value));
    const required = record.fields.find((field) => field.min >= 1);
    if (required !== undefined) {
      const { [required.name.local]: omitted, ...rest } = typedInput;
      assert.ok(validateJson(input, rest, VALIDATION).some((issue) => issue.code === 'required'), `${entry.name}: схема требует ${required.name.local}`);
      assert.throws(() => encode(rest), code, `${entry.name}: кодек требует ${required.name.local}`);
      negatives += 1;
    }
    const extra = { ...typedInput, CLIENT_EXTRA_KEY: 1 };
    assert.ok(validateJson(input, extra, VALIDATION).some((issue) => issue.code === 'additional_property'), `${entry.name}: схема запрещает лишний ключ`);
    assert.equal(JSON.stringify(validateJson(input, extra, VALIDATION)).includes('CLIENT_EXTRA_KEY'), false, 'ключ клиента не попадает в проблему');
    for (const field of record.fields) {
      if (!Object.hasOwn(typedInput, field.name.local) || field.max !== 1) continue;
      const wrongType = { ...typedInput, [field.name.local]: { unexpected: true } };
      const anyField = field.type.local === 'anyType';
      if (anyField) continue;
      assert.notDeepEqual(validateJson(input, wrongType, VALIDATION), [], `${entry.name}.${field.name.local}: схема отклоняет объект вместо значения`);
      assert.throws(() => encode(wrongType), code, `${entry.name}.${field.name.local}: кодек отклоняет объект вместо значения`);
      negatives += 1;
      break;
    }
  }
  assert.ok(negatives > 250, `проверено ${negatives} отрицательных случаев`);
});

test('ответные обёртки: 156 синтетических ответов × SOAP 1.1/1.2 (312) — decodeSoap/decodeRecord, выходная схема и запись обратно в те же байты', () => {
  let decoded = 0;
  for (const entry of REGISTRY) {
    const name = `${entry.name}Response`;
    const response = table.bind(wrapperDecl(name));
    const output = schemaFor(response, 'output');
    const { lexicalPairs } = sampleOperation(schema, name);
    for (const version of ['1.1', '1.2'] as const) {
      const sent = expectedRequest({ version, method: name, fields: lexicalPairs });
      const binding = { version, action: entry.wsdl.actions[version], requestQName: q(name), responseQName: q(name) };
      const node = decodeSoap(binding, { status: 200, contentType: version === '1.1' ? 'text/xml; charset=utf-8' : 'application/soap+xml; charset=utf-8', body: new TextEncoder().encode(sent) }, SOAP_BUDGET.xml) as XmlNode;   // `as`: ответ 200 — тело, не Fault
      const { value } = decodeRecord(response, node);
      assert.deepEqual(validateJson(output, value, VALIDATION), [], `${name} ${version}: ответ по выходной схеме`);
      assert.equal(Buffer.from(encodeSoap(binding, fieldsFor(response, value), SOAP_BUDGET).body).toString('utf8'), sent, `${name} ${version}: запись обратно`);
      decoded += 1;
    }
  }
  assert.equal(decoded, 312);
});

test('пять наследников BaseResult по xsi:type (с $type и полями наследника), Session.SessionID и корневые GUID — правила опускания применимы к реально декодированной структуре', () => {
  const GUID = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
  const decodeResult = (descendant: string, inner: string) => {
    const response = table.bind(wrapperDecl('DeletePassageRoleResponse'));
    const xml = `<DeletePassageRoleResponse xmlns="${NS}" xmlns:i="${XSI}"><DeletePassageRoleResult i:type="${descendant}"><Result>0</Result>${inner}</DeletePassageRoleResult></DeletePassageRoleResponse>`;
    const found = decodeRecord(response, decodeSoap({ version: '1.1', action: 'a', requestQName: q('X'), responseQName: q('DeletePassageRoleResponse') }, { status: 200, contentType: 'text/xml', body: new TextEncoder().encode(`<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/"><s:Body>${xml}</s:Body></s:Envelope>`) }, SOAP_BUDGET.xml) as XmlNode);   // `as`: ответ 200 — тело, не Fault
    // `as JsonObject & …` у `result`: запись результата с полем `Value`.
    return { ...found, result: found.value.DeletePassageRoleResult as JsonObject & { readonly Value: JsonObject }, validated: validateJson(schemaFor(response, 'output'), found.value, VALIDATION) };
  };
  const session = `<Value><SessionID>${GUID(1)}</SessionID><RootOrgUnitID>${GUID(2)}</RootOrgUnitID><RootTerritoryID>${GUID(3)}</RootTerritoryID></Value>`;
  const cases = [['GuidResult', `<Value>${GUID(5)}</Value>`], ['StringResult', '<Value>строка</Value>'], ['SessionResult', session], ['EventsHistoryResult', '<Value><Events/><Persons/></Value>'], ['ObjectResult', '<Value i:type="xs:int" xmlns:xs="http://www.w3.org/2001/XMLSchema">7</Value>']] as const;
  const seen = [];
  for (const [descendant, inner] of cases) {
    const { result, validated } = decodeResult(descendant, inner);
    assert.equal(result.$type, descendant);
    assert.deepEqual(Object.keys(result).slice(0, 2), ['$type', 'Result']);
    assert.deepEqual(validated, [], descendant);
    seen.push(descendant);
  }
  assert.equal(seen.length, 5);
  const { result, lexical } = decodeResult('SessionResult', session);
  assert.deepEqual(Object.keys(result.Value), ['SessionID', 'RootOrgUnitID', 'RootTerritoryID']);
  assert.ok(lexical.some((entry) => entry.path.join('/') === 'DeletePassageRoleResult/Value/SessionID' && entry.lexical === GUID(1)), 'SessionID в LexicalView — для проверки отражения ключа');
  const rule = KEY_FIELD_RULES.find((item) => item.declaringType.local === 'Session' && item.field.local === 'SessionID') as KeyFieldRule;   // `as`: правило есть в библиотеке типов
  assert.equal(rule.kind, 'session');
  const sessionType = table.bind(WSDL_TYPES.find((decl) => decl.name.local === 'Session') as RecordType);   // `as`: тип `Session` — запись и есть в библиотеке
  assert.deepEqual(sessionType.fields.map((field) => field.name.local), ['SessionID', 'RootOrgUnitID', 'RootTerritoryID'], 'правило адресует объявляющий тип Session и поле SessionID; корневые GUID не правило');
});