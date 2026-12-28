// Библиотека типов WSDL (src/kernel/wsdl-types.generated.ts, scripts/gen-wsdl-types.ts): файл совпадает с независимым разбором закреплённого WSDL (построчный разбор тестовой
// оснастки, не генератор), число типов и полей, детерминизм, замена заглушки, правила опускания ключей, разрешимость всех QName.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import type { ArrayTypeDecl, KeyFieldRule, RecordType, SimpleTypeDecl, XsdTypeDecl } from '../contracts/kernel.d.mts';
import { fileURLToPath } from 'node:url';
import { parseWsdlTypes, WSDL_SHA256 } from '../scripts/gen-wsdl-types.ts';
import { compileTypes } from '../src/kernel/types.ts';
import { moduleReferences } from './helpers/module-syntax.ts';
import type { SchemaDecl, SchemaField } from './helpers/wsdl-golden.ts';
import { KEY_FIELD_RULES, WSDL_TYPES } from '../src/kernel/wsdl-types.ts';
import { independentDecls, MS, NS, q, schema } from './fixtures/kernel-xsd/wsdl-declarations.ts';

const GENERATED = await readFile(new URL('../src/kernel/wsdl-types.generated.ts', import.meta.url), 'utf8');
const SCRIPT = fileURLToPath(new URL('../scripts/gen-wsdl-types.ts', import.meta.url));
const plain = (value: unknown) => JSON.parse(JSON.stringify(value));

test('закреплённый хеш WSDL один: генератор, data/sdk-release.json и шапка сгенерированного файла (сверка самого файла — второй контур)', async () => {
  const pinned = JSON.parse(await readFile(new URL('../data/sdk-release.json', import.meta.url), 'utf8'));
  assert.equal(WSDL_SHA256, pinned.wsdlSha256);
  assert.match(GENERATED, new RegExp(`SHA-256 ${pinned.wsdlSha256}`));
});

test('заглушка заменена: библиотека — 87 объявлений (50 записей, 35 массивов, перечисление XmlTypeCode, встроенный guid), 189 полей, 41 наследование, 42 nillable', async () => {
  assert.equal(WSDL_TYPES.length, 87);
  const kinds = <K extends XsdTypeDecl['kind']>(kind: K) => WSDL_TYPES.filter((decl): decl is Extract<XsdTypeDecl, { kind: K }> => decl.kind === kind);
  assert.equal(kinds('record').length, 50);
  assert.equal(kinds('array').length, 35);
  assert.equal(kinds('simple').length, 2);
  assert.equal(schema.complexType.size, 85, 'независимый разбор: 85 complexType');
  assert.equal(kinds('record').length + kinds('array').length, 85);
  const fields = WSDL_TYPES.reduce((sum, decl) => sum + (decl.kind === 'record' ? decl.fields.length : decl.kind === 'array' ? 1 : 0), 0);
  assert.equal(fields, 189);
  assert.equal([...schema.complexType.values()].reduce((sum, type) => sum + type.fields.length, 0), 189, 'независимый подсчёт полей');
  assert.equal(kinds('record').filter((decl) => decl.base !== null).length, 41);
  assert.equal(WSDL_TYPES.flatMap((decl) => (decl.kind === 'record' ? decl.fields : decl.kind === 'array' ? [decl.item] : [])).filter((field) => field.nillable).length, 42);
  assert.equal([...schema.complexType.values()].filter((type) => type.base !== null).length, 41, 'независимый подсчёт наследований по снимку фактов');
  assert.equal([...schema.complexType.values()].reduce((sum, type) => sum + type.fields.filter((field) => field.nillable).length, 0), 42, 'независимый подсчёт nillable по снимку фактов');
  assert.equal(new Set(WSDL_TYPES.map((decl) => `${decl.name.uri} ${decl.name.local}`)).size, 87, 'каждый тип объявлен один раз');
  assert.ok(!GENERATED.split('\n').slice(0, 3).join('\n').includes('ЗАГЛУШКА'));
  assert.ok(!(await readFile(new URL('../src/kernel/wsdl-types.ts', import.meta.url), 'utf8')).includes('ЗАГЛУШКА'), 'заглушка wsdl-types.ts заменена');
});

test('независимый разбор WSDL (построчный) = WSDL_TYPES: записи и массивы по порядку WSDL, поля, кратность, nillable, базы; перечисление XmlTypeCode — 55 значений; guid — встроенный', () => {
  const expected = independentDecls();
  const actual = WSDL_TYPES.filter((decl) => decl.kind !== 'simple');
  assert.deepEqual(plain(actual), plain(expected));
  assert.equal(actual.length, 85);
  const [code, guid] = WSDL_TYPES.filter((decl) => decl.kind === 'simple') as [Extract<SimpleTypeDecl, { enumeration: readonly string[] }>, SimpleTypeDecl];   // `as`: в библиотеке ровно два простых типа — перечисление XmlTypeCode и guid (число проверено выше)
  const independent = schema.simpleType.get('XmlTypeCode') as SchemaDecl;   // `as`: тип XmlTypeCode есть в снимке фактов WSDL
  assert.deepEqual(plain(code), { kind: 'simple', name: q('XmlTypeCode'), base: q('string', 'http://www.w3.org/2001/XMLSchema'), enumeration: independent.enumeration });
  assert.equal(code.enumeration.length, 55);
  assert.deepEqual(plain(guid), { kind: 'simple', name: q('guid', MS), base: q('string', 'http://www.w3.org/2001/XMLSchema') });
  assert.equal(WSDL_TYPES.indexOf(guid), 86, 'guid из второй схемы стоит после типов первой, как в WSDL');
  assert.deepEqual(WSDL_TYPES.slice(0, 3).map((decl) => decl.name.local), ['PassageRole', 'BaseObject', 'ScheduleDay'], 'порядок — как в WSDL');
});

test('объявления заморожены целиком, поля с uri tns, элементы массивов — вторичные поля с WSDL-именами; наследники и enum как в WSDL', () => {
  const frozen = (value: unknown): boolean => value === null || typeof value !== 'object' || (Object.isFrozen(value) && Object.values(value).every(frozen));
  assert.ok(WSDL_TYPES.every(frozen) && Object.isFrozen(WSDL_TYPES));
  const person = WSDL_TYPES.find((decl) => decl.name.local === 'PersonWithPhoto');
  assert.deepEqual(plain(person), { kind: 'record', name: q('PersonWithPhoto'), base: q('Person'), fields: [{ name: q('PHOTO'), type: q('base64Binary', 'http://www.w3.org/2001/XMLSchema'), min: 0, max: 1, nillable: false }] });
  const holidays = WSDL_TYPES.find((decl) => decl.name.local === 'ArrayOfHoliday');
  assert.deepEqual(plain(holidays), { kind: 'array', name: q('ArrayOfHoliday'), item: { name: q('Holiday'), type: q('Holiday'), min: 0, max: 'unbounded', nillable: true } });
  const anyArray = WSDL_TYPES.find((decl) => decl.name.local === 'ArrayOfAnyType') as ArrayTypeDecl;   // `as`: тип ArrayOfAnyType есть в библиотеке
  assert.deepEqual(plain(anyArray.item.type), q('anyType', 'http://www.w3.org/2001/XMLSchema'));
  assert.deepEqual(plain(WSDL_TYPES.find((decl) => decl.name.local === 'StockIdentifier')), { kind: 'record', name: q('StockIdentifier'), base: q('IdentifierTemp'), fields: [] });
});

test('все QName разрешимы: библиотека компилируется, каждая декларация привязывается, цепочки наследования и наследники согласованы с WSDL', () => {
  const table = compileTypes(WSDL_TYPES);
  for (const decl of WSDL_TYPES) assert.equal(table.bind(decl).name.local, decl.name.local);
  const info = (name: string) => table.bind(WSDL_TYPES.find((decl) => decl.name.local === name) as RecordType);   // `as`: запрашиваются только записи, объявленные в библиотеке
  assert.equal(info('Person').fields.length, 2);
  const inherited = (name: string) => { let count = 0; for (let t = schema.complexType.get(name); t !== undefined; t = t.base === null ? undefined : schema.complexType.get(t.base)) count += 1; return count - 1; };
  assert.equal(inherited('StockIdentifier'), 4, 'цепочка BaseObject → … → StockIdentifier');
  assert.equal(table.rootKind(q('ArrayOfPerson')), 'array');
});

test('KEY_FIELD_RULES: Session.SessionID — ключ сеанса; RootOrgUnitID и RootTerritoryID не скрываются; тип Session и поле объявлены в WSDL', () => {
  assert.deepEqual(plain(KEY_FIELD_RULES), [{ declaringType: q('Session'), field: q('SessionID'), kind: 'session' }]);
  assert.ok(Object.isFrozen(KEY_FIELD_RULES) && KEY_FIELD_RULES.every((rule) => Object.isFrozen(rule) && Object.isFrozen(rule.declaringType) && Object.isFrozen(rule.field)));
  const session = WSDL_TYPES.find((decl) => decl.name.local === 'Session') as RecordType;   // `as`: тип Session есть в библиотеке и является записью
  assert.deepEqual(session.fields.map((field) => field.name.local), ['SessionID', 'RootOrgUnitID', 'RootTerritoryID']);
  assert.ok(!KEY_FIELD_RULES.some((rule) => ['RootOrgUnitID', 'RootTerritoryID'].includes(rule.field.local)));
  assert.equal((schema.complexType.get('SessionResult') as SchemaDecl & { fields: [SchemaField, ...SchemaField[]] }).fields[0].type, 'tns:Session', 'Value результата сеанса имеет тип Session');
  assert.equal((KEY_FIELD_RULES as readonly [KeyFieldRule, ...KeyFieldRule[]])[0].declaringType.uri, NS);   // `as`: правило непусто — выше сверено точное содержимое
});

test('сгенерированный файл: LF без CR; без дат, путей и абсолютных адресов; лист без импортов; генератор без WSDL и с лишними флагами — код 2 (сравнение с пересборкой — второй контур)', () => {
  assert.ok(!GENERATED.includes('\r') && GENERATED.endsWith('\n') && !GENERATED.endsWith('\n\n'));
  assert.doesNotMatch(GENERATED, /[A-Za-z]:\\\\|\/Users\/|\b20\d\d-\d\d-\d\d\b|node_modules/, 'ни путей, ни дат');
  assert.deepEqual(moduleReferences(GENERATED), [], 'сгенерированный файл — лист без импортов, реэкспортов, import() и require');
  assert.doesNotMatch(GENERATED, /\bimport\b/, 'сгенерированный файл — лист без импортов (прежнее текстовое правило)');
  const missing = spawnSync(process.execPath, [SCRIPT, '--check'], { encoding: 'utf8' });
  assert.equal(missing.status, 2);
  assert.match(missing.stderr, /--wsdl <path> is required/);
  const refused = spawnSync(process.execPath, [SCRIPT, '--write-everything'], { encoding: 'utf8' });
  assert.equal(refused.status, 2);
  assert.match(refused.stderr, /allowed flags: --check or --write/);
  const unreadable = spawnSync(process.execPath, [SCRIPT, '--check', '--wsdl', 'no-such-file.wsdl'], { encoding: 'utf8' });
  assert.equal(unreadable.status, 2);
  assert.match(unreadable.stderr, /the WSDL file is not available/);
});

test('генератор отказывает неподдержанным конструкциям, а не пропускает их молча', () => {
  const wrap = (inner: string) => Buffer.from(`<?xml version="1.0"?><w:definitions xmlns:w="http://schemas.xmlsoap.org/wsdl/" xmlns:s="http://www.w3.org/2001/XMLSchema" xmlns:tns="urn:t"><w:types><s:schema elementFormDefault="qualified" targetNamespace="urn:t">${inner}</s:schema></w:types></w:definitions>`);
  assert.doesNotThrow(() => parseWsdlTypes(wrap('<s:complexType name="A"><s:sequence><s:element name="x" type="s:string"/></s:sequence></s:complexType>')));
  for (const inner of ['<s:complexType name="A"><s:choice/></s:complexType>', '<s:complexType name="A"><s:sequence><s:element ref="tns:b"/></s:sequence></s:complexType>',
    '<s:complexType name="A"><s:sequence><s:any/></s:sequence></s:complexType>', '<s:complexType name="A" abstract="true"/>', '<s:complexType name="A"><s:sequence/><s:attribute name="x"/></s:complexType>',
    '<s:simpleType name="S"><s:restriction base="s:string"><s:pattern value="a"/></s:restriction></s:simpleType>', '<s:attribute name="a"/>',
    '<s:complexType name="A"/><s:complexType name="A"/>', '<s:complexType name="A"><s:complexContent mixed="true"><s:extension base="tns:B"/></s:complexContent></s:complexType>',
    '<s:complexType name="A"><s:sequence><s:element name="x" type="s:string" minOccurs="x"/></s:sequence></s:complexType>']) {
    assert.throws(() => parseWsdlTypes(wrap(inner)), (error) => error instanceof Error, inner);
  }
});
