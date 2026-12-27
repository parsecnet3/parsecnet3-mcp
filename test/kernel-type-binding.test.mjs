// Приватная привязка типов — без публичных символов реестра; владельца и граф типов отдаёт только узкая замороженная проекция `typeModelOf` (единственное дополнение к контракту).
import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { schemaFor } from '../src/kernel/schema.mjs';
import { encodeSoap } from '../src/kernel/soap.mjs';
import { compileTypes, decodeRecord, encodeFields, typeModelOf } from '../src/kernel/types.mjs';
import { WSDL_TYPES } from '../src/kernel/wsdl-types.mjs';
import { q, wrapperDecl, XS } from './fixtures/kernel-xsd/wsdl-declarations.mjs';

const KERNEL = fileURLToPath(new URL('../src/kernel/', import.meta.url));
const decl = { kind: 'record', name: q('Req'), base: null, fields: [{ name: q('A'), type: q('string', XS), min: 0, max: 1, nillable: false }] };

test('в модулях кодеков типов (привязка и потребители проекции) нет Symbol.for и невидимых свойств привязки; у привязанных деклараций и полей нет символьных ключей', async () => {
  const typeLayer = (await readdir(KERNEL)).filter((name) => /^(?:types|soap|schema|xml|wsdl-types)(?:[-.][\w.-]*)?\.(?:mjs|ts)$/.test(name));
  assert.ok(typeLayer.includes('types-table.mjs') && typeLayer.includes('soap.mjs') && typeLayer.includes('schema-build.mjs'), 'модуль привязки и оба потребителя проверены');
  for (const name of typeLayer) {
    const text = (await readFile(`${KERNEL}${name}`, 'utf8')).replace(/^\s*\/\/.*$/gm, '');
    assert.doesNotMatch(text, /Symbol\.for|defineProperty\(\s*\w+,\s*LINK/, name);
  }
  const bound = compileTypes(WSDL_TYPES).bind(decl);
  for (const value of [bound, bound.fields[0], bound.fields]) assert.deepEqual(Object.getOwnPropertySymbols(value), []);
  assert.deepEqual(Reflect.ownKeys(bound).sort(), ['base', 'fields', 'kind', 'name']);
  assert.equal(bound[Symbol.for('parsec.pn3.kernel.types.link')], undefined);
});

test('typeModelOf — копия декларации, непривязанное значение, примитивы и подделка формы дают undefined; чужая таблица — отказ; модель заморожена и не раскрывает таблицу', () => {
  const table = compileTypes(WSDL_TYPES);
  const other = compileTypes(WSDL_TYPES);
  const bound = table.bind(decl);
  const model = typeModelOf(bound);
  assert.deepEqual(Object.keys(model).sort(), ['owner', 'resolve', 'typeOf']);
  assert.equal(model.owner, undefined, 'у декларации владельца нет');
  assert.equal(typeModelOf(bound), model, 'проекция стабильна');
  for (const copy of [decl, { ...bound }, structuredClone(bound), JSON.parse(JSON.stringify(bound)), Object.create(bound), { ...bound, fields: bound.fields }, null, undefined, 5, 'x', [], () => 1]) assert.equal(typeModelOf(copy), undefined);
  const fieldModel = typeModelOf(bound.fields[0]);
  assert.equal(fieldModel.owner, bound, 'владелец поля — привязанная запись');
  assert.equal(typeModelOf({ ...bound.fields[0] }), undefined, 'копия поля не привязана');
  assert.ok(Object.isFrozen(model) && Object.isFrozen(fieldModel));
  const entry = model.resolve(q('Person'));
  assert.ok(Object.isFrozen(entry) && Object.isFrozen(entry.descendants) && entry.descendants.every(Object.isFrozen) && Object.isFrozen(entry.fields));
  assert.deepEqual(Object.keys(entry).sort(), ['decl', 'descendants', 'fields', 'kind', 'name']);
  assert.throws(() => { entry.kind = 'array'; }, TypeError);
  assert.throws(() => { entry.descendants.push(entry); }, TypeError);
  assert.throws(() => { model.owner = 1; }, TypeError);
  const simple = model.resolve(q('string', XS));
  assert.ok(Object.isFrozen(simple.codec) && Object.keys(simple.codec).sort().join() === 'id,rootKind,schema', 'кодек — узкий вид без parse/format');
  assert.equal(model.typeOf(bound.fields[0]).kind, 'simple');
  const foreign = typeModelOf(other.bind(decl).fields[0]);
  assert.ok(foreign);
  assert.notEqual(typeModelOf(other.bind(decl)), model, 'для значения другой таблицы — проекция ЕЁ таблицы (ожидаемой таблицы функция не получает)');
  assert.equal(typeModelOf(other.bind(decl)).resolve(q('Person')).kind, 'record');
  assert.throws(() => model.typeOf(other.bind(decl).fields[0]), TypeError, 'поле чужой таблицы');
  assert.throws(() => model.typeOf({ ...bound.fields[0] }), TypeError, 'копия поля');
  assert.throws(() => model.typeOf(bound), TypeError, 'декларация вместо поля');
  assert.throws(() => model.resolve({ uri: 1 }), TypeError);
  assert.equal(model.resolve(q('NoSuchType')), undefined);
});

test('проекция освежается при новых наследниках, прежние снимки не меняются; поведение кодеков и схем не зависит от передачи декларации другим модулям', () => {
  const table = compileTypes(WSDL_TYPES);
  const person = table.bind(WSDL_TYPES.find((item) => item.name.local === 'Person'));
  const model = typeModelOf(person);
  const before = model.resolve(q('Person'));
  assert.deepEqual(before.descendants.map((item) => item.name.local), ['PersonWithPhoto']);
  table.bind({ kind: 'record', name: q('PersonSpecial'), base: q('Person'), fields: [] });
  const after = model.resolve(q('Person'));
  assert.deepEqual(after.descendants.map((item) => item.name.local), ['PersonWithPhoto', 'PersonSpecial']);
  assert.deepEqual(before.descendants.map((item) => item.name.local), ['PersonWithPhoto'], 'прежний снимок неизменен');
  const schema = schemaFor(person, 'input');
  assert.equal(schema.oneOf.length, 3);
  const first = JSON.stringify(schemaFor(table.bind(decl), 'input'));
  typeModelOf(table.bind(decl));
  encodeFields(table.bind(decl), []);
  assert.equal(JSON.stringify(schemaFor(table.bind(decl), 'input')), first, 'передача декларации другому модулю поведения не меняет');
  assert.throws(() => schemaFor(structuredClone(table.bind(decl)), 'input'), TypeError, 'копия не привязана');
  assert.throws(() => decodeRecord(structuredClone(table.bind(decl)), { name: q('Req'), attrs: [], content: [] }), TypeError);
});

test('soap находит запись-запрос только по привязанному полю; подделанное поле и чужая запись — TypeError', () => {
  const table = compileTypes(WSDL_TYPES);
  const record = table.bind(wrapperDecl('GetHolidays'));
  const binding = { version: '1.1', action: 'urn:a', requestQName: q('GetHolidays'), responseQName: q('GetHolidaysResponse') };
  const budget = { maxRequestBytes: 1 << 20, maxResponseBytes: 1 << 20, xml: { maxDepth: 64, maxNodes: 1000 } };
  const guid = '00000000-0000-4000-8000-000000000001';
  assert.equal(encodeSoap(binding, [{ field: record.fields[0], value: guid }], budget).body.length > 0, true);
  const forged = { name: record.fields[0].name, type: record.fields[0].type, min: 1, max: 1, nillable: false, owner: record };
  assert.throws(() => encodeSoap(binding, [{ field: forged, value: guid }], budget), TypeError);
  const other = compileTypes(WSDL_TYPES).bind(wrapperDecl('GetHolidays'));
  assert.throws(() => encodeFields(record, [{ field: other.fields[0], value: guid }]), TypeError, 'поле чужой таблицы');
  const wrong = table.bind(wrapperDecl('GetHolidaysResponse'));
  assert.throws(() => encodeSoap(binding, [{ field: wrong.fields[0], value: [] }], budget), TypeError, 'запись другого запроса');
});
