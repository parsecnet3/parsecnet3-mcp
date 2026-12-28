// Приватная привязка типов — без публичных символов реестра; владельца и граф типов отдаёт только узкая замороженная проекция `typeModelOf` (единственное дополнение к контракту).
import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import type { Binding, FieldDecl, Json, QName, RecordModelEntry, RecordType, TypeModel, TypeModelEntry } from '../contracts/kernel.d.mts';
import { schemaFor } from '../src/kernel/schema.ts';
import { encodeSoap } from '../src/kernel/soap.ts';
import { compileTypes, decodeRecord, encodeFields, typeModelOf } from '../src/kernel/types.ts';
import { WSDL_TYPES } from '../src/kernel/wsdl-types.ts';
import { q, wrapperDecl, XS } from './fixtures/kernel-xsd/wsdl-declarations.ts';

const KERNEL = fileURLToPath(new URL('../src/kernel/', import.meta.url));
type WithFields = RecordType & { readonly fields: readonly [FieldDecl, ...FieldDecl[]] };
const decl: RecordType = { kind: 'record', name: q('Req'), base: null, fields: [{ name: q('A'), type: q('string', XS), min: 0, max: 1, nillable: false }] };

test('в модулях кодеков типов (привязка и потребители проекции) нет Symbol.for и невидимых свойств привязки; у привязанных деклараций и полей нет символьных ключей', async () => {
  const typeLayer = (await readdir(KERNEL)).filter((name) => /^(?:types|soap|schema|xml|wsdl-types)(?:[-.][\w.-]*)?\.(?:mjs|ts)$/.test(name));
  assert.ok(typeLayer.includes('types-table.ts') && typeLayer.includes('soap.ts') && typeLayer.includes('schema-build.ts'), 'модуль привязки и оба потребителя проверены');
  for (const name of typeLayer) {
    const text = (await readFile(`${KERNEL}${name}`, 'utf8')).replace(/^\s*\/\/.*$/gm, '');
    assert.doesNotMatch(text, /Symbol\.for|defineProperty\(\s*\w+,\s*LINK/, name);
  }
  const bound = compileTypes(WSDL_TYPES).bind(decl) as WithFields;   // `as`: у декларации одно поле
  for (const value of [bound, bound.fields[0], bound.fields]) assert.deepEqual(Object.getOwnPropertySymbols(value), []);
  assert.deepEqual(Reflect.ownKeys(bound).sort(), ['base', 'fields', 'kind', 'name']);
  assert.equal((bound as WithFields & Record<symbol, unknown>)[Symbol.for('parsec.pn3.kernel.types.link')], undefined);   // `as`: чтение по символьному ключу — именно его отсутствие проверяется
});

test('typeModelOf — копия декларации, непривязанное значение, примитивы и подделка формы дают undefined; чужая таблица — отказ; модель заморожена и не раскрывает таблицу', () => {
  const table = compileTypes(WSDL_TYPES);
  const other = compileTypes(WSDL_TYPES);
  const bound = table.bind(decl) as WithFields;   // `as`: у декларации одно поле
  const model = typeModelOf(bound) as TypeModel;   // `as`: для привязанной записи проекция есть (проверяется ниже)
  assert.deepEqual(Object.keys(model).sort(), ['owner', 'resolve', 'typeOf']);
  assert.equal(model.owner, undefined, 'у декларации владельца нет');
  assert.equal(typeModelOf(bound), model, 'проекция стабильна');
  for (const copy of [decl, { ...bound }, structuredClone(bound), JSON.parse(JSON.stringify(bound)), Object.create(bound), { ...bound, fields: bound.fields }, null, undefined, 5, 'x', [], () => 1]) assert.equal(typeModelOf(copy), undefined);
  const fieldModel = typeModelOf(bound.fields[0]) as TypeModel;   // `as`: для привязанного поля проекция есть
  assert.equal(fieldModel.owner, bound, 'владелец поля — привязанная запись');
  assert.equal(typeModelOf({ ...bound.fields[0] }), undefined, 'копия поля не привязана');
  assert.ok(Object.isFrozen(model) && Object.isFrozen(fieldModel));
  const entry = model.resolve(q('Person')) as RecordModelEntry;   // `as`: Person — запись
  assert.ok(Object.isFrozen(entry) && Object.isFrozen(entry.descendants) && entry.descendants.every(Object.isFrozen) && Object.isFrozen(entry.fields));
  assert.deepEqual(Object.keys(entry).sort(), ['decl', 'descendants', 'fields', 'kind', 'name']);
  assert.throws(() => { (entry as { kind: string }).kind = 'array'; }, TypeError);   // `as`: запись в замороженный объект — именно её отказ проверяется
  assert.throws(() => { (entry.descendants as RecordModelEntry[]).push(entry); }, TypeError);   // `as`: запись в замороженный массив
  assert.throws(() => { (model as { owner: unknown }).owner = 1; }, TypeError);   // `as`: запись в замороженный объект
  const simple = model.resolve(q('string', XS)) as Extract<TypeModelEntry, { readonly kind: 'simple' }>;   // `as`: string — простой тип
  assert.ok(Object.isFrozen(simple.codec) && Object.keys(simple.codec).sort().join() === 'id,rootKind,schema', 'кодек — узкий вид без parse/format');
  assert.equal(model.typeOf(bound.fields[0]).kind, 'simple');
  const foreign = typeModelOf(other.bind(decl).fields[0]);
  assert.ok(foreign);
  assert.notEqual(typeModelOf(other.bind(decl)), model, 'для значения другой таблицы — проекция ЕЁ таблицы (ожидаемой таблицы функция не получает)');
  assert.equal((typeModelOf(other.bind(decl)) as { resolve(name: QName): { kind: string } }).resolve(q('Person')).kind, 'record');   // `as`: проекция и запись Person есть
  assert.throws(() => model.typeOf((other.bind(decl) as WithFields).fields[0]), TypeError, 'поле чужой таблицы');   // `as`: у декларации одно поле
  assert.throws(() => model.typeOf({ ...bound.fields[0] }), TypeError, 'копия поля');
  assert.throws(() => model.typeOf(bound as never), TypeError, 'декларация вместо поля');   // `as`: декларация подана вместо поля намеренно
  assert.throws(() => model.resolve({ uri: 1 } as never), TypeError);   // `as`: неверная форма QName подана намеренно
  assert.equal(model.resolve(q('NoSuchType')), undefined);
});

test('проекция освежается при новых наследниках, прежние снимки не меняются; поведение кодеков и схем не зависит от передачи декларации другим модулям', () => {
  const table = compileTypes(WSDL_TYPES);
  const person = table.bind(WSDL_TYPES.find((item) => item.name.local === 'Person') as RecordType);   // `as`: Person есть в библиотеке и является записью
  const model = typeModelOf(person) as TypeModel;   // `as`: для привязанной записи проекция есть
  const before = model.resolve(q('Person')) as RecordModelEntry;   // `as`: Person — запись
  assert.deepEqual(before.descendants.map((item) => item.name.local), ['PersonWithPhoto']);
  table.bind({ kind: 'record', name: q('PersonSpecial'), base: q('Person'), fields: [] });
  const after = model.resolve(q('Person')) as RecordModelEntry;   // `as`: Person — запись
  assert.deepEqual(after.descendants.map((item) => item.name.local), ['PersonWithPhoto', 'PersonSpecial']);
  assert.deepEqual(before.descendants.map((item) => item.name.local), ['PersonWithPhoto'], 'прежний снимок неизменен');
  const schema = schemaFor(person, 'input');
  assert.equal((schema.oneOf as readonly Json[]).length, 3);   // `as`: у записи с наследниками `oneOf` — массив
  const first = JSON.stringify(schemaFor(table.bind(decl), 'input'));
  typeModelOf(table.bind(decl));
  encodeFields(table.bind(decl), []);
  assert.equal(JSON.stringify(schemaFor(table.bind(decl), 'input')), first, 'передача декларации другому модулю поведения не меняет');
  assert.throws(() => schemaFor(structuredClone(table.bind(decl)), 'input'), TypeError, 'копия не привязана');
  assert.throws(() => decodeRecord(structuredClone(table.bind(decl)), { name: q('Req'), attrs: [], content: [] }), TypeError);
});

test('soap находит запись-запрос только по привязанному полю; подделанное поле и чужая запись — TypeError', () => {
  const table = compileTypes(WSDL_TYPES);
  const record = table.bind(wrapperDecl('GetHolidays')) as WithFields;   // `as`: у обёртки есть поля
  const binding: Binding = { version: '1.1', action: 'urn:a', requestQName: q('GetHolidays'), responseQName: q('GetHolidaysResponse') };
  const budget = { maxRequestBytes: 1 << 20, maxResponseBytes: 1 << 20, xml: { maxDepth: 64, maxNodes: 1000 } };
  const guid = '00000000-0000-4000-8000-000000000001';
  assert.equal(encodeSoap(binding, [{ field: record.fields[0], value: guid }], budget).body.length > 0, true);
  const forged = { name: record.fields[0].name, type: record.fields[0].type, min: 1, max: 1, nillable: false, owner: record };
  assert.throws(() => encodeSoap(binding, [{ field: forged, value: guid }], budget), TypeError);
  const other = compileTypes(WSDL_TYPES).bind(wrapperDecl('GetHolidays')) as WithFields;   // `as`: у обёртки есть поля
  assert.throws(() => encodeFields(record, [{ field: other.fields[0], value: guid }]), TypeError, 'поле чужой таблицы');
  const wrong = table.bind(wrapperDecl('GetHolidaysResponse')) as WithFields;   // `as`: у обёртки есть поля
  assert.throws(() => encodeSoap(binding, [{ field: wrong.fields[0], value: [] }], budget), TypeError, 'запись другого запроса');
});
