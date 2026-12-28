// Слой XML/SOAP/типов: кодеки XSD строго по WSDL (src/kernel/types.ts): таблица, привязка, простые типы, точные числа, состояния optional/nil/""/[], производные типы `$type`.
// Ожидаемые значения заданы литералами и независимыми вычислениями, не кодом испытуемого модуля.
import assert from 'node:assert/strict';
import test from 'node:test';
import type { FieldDecl, Json, KernelErrorCode, KernelReason, QName, RecordType, XmlNode, WireNode, XsdTypeDecl } from '../contracts/kernel.d.mts';
import { KernelError } from '../src/kernel/errors.ts';
import { compileTypes, decodeRecord, encodeFields } from '../src/kernel/types.ts';
import { isDerivedType } from '../src/kernel/types-hierarchy.ts';
import { parseXml } from '../src/kernel/xml.ts';
import { WSDL_TYPES } from '../src/kernel/wsdl-types.ts';
import { bytes, MS, NS, q, XS, XSI } from './fixtures/kernel-xsd/wsdl-declarations.ts';

type One = RecordType & { readonly fields: readonly [FieldDecl] };
type Two = RecordType & { readonly fields: readonly [FieldDecl, FieldDecl] };

const BUDGET = { maxDepth: 64, maxNodes: 100000 };
const parse = (text: string) => parseXml(bytes(text), BUDGET);
const decl = (type: QName, extra: Partial<FieldDecl> = {}): FieldDecl => ({ name: q('F'), type, min: 0, max: 1, nillable: false, ...extra });
const fail = (code: KernelErrorCode, reason?: KernelReason) => (error: unknown) => error instanceof KernelError && error.code === code && (reason === undefined || error.reason === reason) && error.limit === undefined;
const invalid = (reason?: KernelReason) => fail('invalid_arguments', reason);

/** Запись `R` с единственным полем `F`: кодирование значения и декодирование внутренней разметки. */
function single(type: QName, field: Partial<FieldDecl> = {}, extra: readonly XsdTypeDecl[] = []) {
  const table = compileTypes([...WSDL_TYPES, ...extra]);
  const record = table.bind({ kind: 'record', name: q('R'), base: null, fields: [decl(type, field)] }) as One;   // `as`: у записи одно поле
  return {
    table,
    record,
    encode: (value: Json) => encodeFields(record, [{ field: record.fields[0], value }]),
    decode: (inner: string) => decodeRecord(record, parse(`<R xmlns="${NS}" xmlns:i="${XSI}" xmlns:t="${NS}">${inner}</R>`)),
  };
}
const xs = (local: string) => q(local, XS);
const texts = (nodes: readonly WireNode[]) => nodes.map((node) => node.content.join(''));

test('иерархия XSD 1.0: простые, списочные, числовые ветви, WSDL и направление наследования', () => {
  const declOf = (name: QName) => WSDL_TYPES.find((entry) => entry.name.uri === name.uri && entry.name.local === name.local);
  for (const [actual, base] of [
    ['ID', 'token'], ['IDREF', 'Name'], ['ENTITY', 'normalizedString'], ['NMTOKEN', 'string'],
    ['NMTOKENS', 'anySimpleType'], ['IDREFS', 'anySimpleType'], ['ENTITIES', 'anyType'],
    ['negativeInteger', 'decimal'], ['positiveInteger', 'nonNegativeInteger'], ['byte', 'long'],
    ['float', 'anySimpleType'], ['gMonthDay', 'anyType'], ['NOTATION', 'anyType'],
  ] as const) assert.equal(isDerivedType(xs(actual), xs(base), declOf), true, `${actual} → ${base}`);
  assert.equal(isDerivedType(q('guid', MS), xs('anySimpleType'), declOf), true);
  assert.equal(isDerivedType(q('PersonWithPhoto'), q('Person'), declOf), true);
  for (const [actual, base] of [['NMTOKENS', 'NMTOKEN'], ['long', 'int'], ['Unknown', 'Unknown'], ['string', 'decimal']] as const) {
    assert.equal(isDerivedType(xs(actual), xs(base), declOf), false, `${actual} → ${base}`);
  }
});

test('таблица: компиляция библиотеки WSDL, неразрешимые типы, повторы, базы-не-записи и циклы наследования отклоняются при компиляции', () => {
  assert.equal(WSDL_TYPES.length, 87);
  assert.doesNotThrow(() => compileTypes(WSDL_TYPES));
  const rec = (name: string, base: QName | null, fields: readonly FieldDecl[] = []): RecordType => ({ kind: 'record', name: q(name), base, fields });
  assert.throws(() => compileTypes([rec('A', null, [decl(q('Missing'))])]), TypeError);
  assert.throws(() => compileTypes([rec('A', q('Nope'))]), TypeError);
  assert.throws(() => compileTypes([rec('A', null), rec('A', null)]), TypeError, 'повтор имени');
  assert.throws(() => compileTypes([rec('A', q('B')), rec('B', q('A'))]), TypeError, 'цикл наследования');
  assert.throws(() => compileTypes([rec('A', q('A'))]), TypeError, 'самонаследование');
  assert.throws(() => compileTypes([{ kind: 'array', name: q('X'), item: decl(q('Y')) }, { kind: 'array', name: q('B'), item: decl(q('X')) }, rec('C', q('B'))]), TypeError, 'база — не запись');
  assert.throws(() => compileTypes([rec('A', null, [decl(xs('string')), { ...decl(xs('string')) }])]), TypeError, 'повтор имени поля');
  assert.throws(() => compileTypes([rec('A', null, [decl(xs('string'), { name: q('$type') })])]), TypeError, '$type зарезервировано');
  assert.throws(() => compileTypes([rec('A', null, [decl(xs('duration'))])]), TypeError, 'неподдержанный встроенный тип');
  assert.throws(() => compileTypes([{ kind: 'simple', name: q('S'), base: xs('int'), enumeration: ['1'] }]), TypeError, 'перечисление только поверх string');
  assert.throws(() => compileTypes([{ kind: 'simple', name: q('S'), base: xs('string'), enumeration: ['a', 'a'] }]), TypeError, 'дубли значений');
  assert.throws(() => compileTypes([rec('A', null, [{ ...decl(xs('string')), min: 2, max: 1 }])]), TypeError, 'max < min');
  assert.throws(() => compileTypes('x' as never), TypeError);   // `as never`: нарочно недопустимый вход (не массив деклараций)
  assert.throws(() => compileTypes([{ kind: 'weird', name: q('A') } as never]), TypeError);   // `as never`: нарочно неизвестный вид декларации
  assert.deepEqual(Object.keys(compileTypes([])).sort(), ['bind', 'rootKind']);
});

test('bind: замороженная копия с привязанными полями; FieldDecl не принимается; повтор даёт тот же объект; чужая таблица и конфликт имени — отказ; wrapper доступен rootKind', () => {
  const table = compileTypes(WSDL_TYPES);
  const source: RecordType = { kind: 'record', name: q('GetHolidays'), base: null, fields: [decl(q('guid', MS), { name: q('sessionID'), min: 1 })] };
  const bound = table.bind(source) as One;   // `as`: у записи одно поле
  assert.ok(Object.isFrozen(bound) && Object.isFrozen(bound.fields) && Object.isFrozen(bound.fields[0]));
  assert.notEqual(bound, source);
  assert.deepEqual(JSON.parse(JSON.stringify(bound)), JSON.parse(JSON.stringify(source)), 'копия равна исходной декларации');
  assert.equal(table.bind(source), bound, 'повторная привязка той же декларации');
  assert.equal(table.bind(bound), bound, 'привязанную декларацию bind возвращает как есть');
  assert.throws(() => table.bind(bound.fields[0] as never), TypeError, 'отдельный FieldDecl не принимается');   // `as never`: нарочно поле вместо декларации типа
  assert.throws(() => table.bind({ ...source, fields: [] }), TypeError, 'то же имя с другим содержимым');
  assert.throws(() => compileTypes(WSDL_TYPES).bind(bound), TypeError, 'привязано к другой таблице');
  assert.throws(() => table.bind(null as never), TypeError);   // `as never`: нарочно не декларация
  assert.throws(() => table.bind({ kind: 'record', name: q('Broken'), base: null, fields: [decl(q('Unknown'))] }), TypeError);
  assert.throws(() => table.rootKind(q('Broken')), TypeError, 'неудачная привязка не оставляет следа в таблице');
  assert.equal(table.rootKind(q('GetHolidays')), 'record', 'обёртка, привязанная к таблице, разрешается как запись');
});

test('rootKind: тип спроецированного результата — GuidResult/StringResult, запись, массив, скаляры по типу; неразрешимый QName — ошибка', () => {
  const table = compileTypes(WSDL_TYPES);
  const cases = [['GuidResult', 'guid_result'], ['StringResult', 'string_result'], ['BaseResult', 'record'], ['SessionResult', 'record'], ['ArrayOfHoliday', 'array'], ['Holiday', 'record']] as const;
  for (const [name, kind] of cases) assert.equal(table.rootKind(q(name)), kind, name);
  assert.equal(table.rootKind(q('string', XS)), 'string');
  assert.equal(table.rootKind(q('base64Binary', XS)), 'base64');
  for (const name of ['int', 'long', 'boolean', 'dateTime', 'decimal', 'unsignedByte']) assert.equal(table.rootKind(q(name, XS)), 'scalar', name);
  assert.equal(table.rootKind(q('guid', MS)), 'scalar');
  assert.equal(table.rootKind(q('XmlTypeCode')), 'scalar');
  assert.equal(table.rootKind(q('anyType', XS)), 'record');
  assert.throws(() => table.rootKind(q('NoSuchType')), TypeError);
  assert.throws(() => table.rootKind({ uri: NS } as QName), TypeError);   // `as`: нарочно имя без локальной части
  assert.throws(() => table.rootKind(q('GuidResult', 'urn:other')), TypeError, 'QName учитывает пространство');
});

test('encodeFields/decodeRecord принимают только привязанные записи и поля этого типа; нарушения порядка и повторы — программная ошибка', () => {
  const { record, table } = single(xs('string'));
  const other = compileTypes(WSDL_TYPES).bind({ kind: 'record', name: q('R'), base: null, fields: [decl(xs('string'))] }) as One;   // `as`: у записи одно поле
  assert.throws(() => encodeFields({ kind: 'record', name: q('R'), base: null, fields: [decl(xs('string'))] }, []), TypeError, 'непривязанная запись');
  assert.throws(() => encodeFields(record, [{ field: other.fields[0], value: 'x' }]), TypeError, 'поле другой таблицы');
  assert.throws(() => encodeFields(record, [{ field: decl(xs('string')), value: 'x' }]), TypeError, 'непривязанное поле');
  assert.throws(() => encodeFields(record, [{ field: record.fields[0], value: 'x' }, { field: record.fields[0], value: 'y' }]), TypeError, 'повтор поля');
  assert.throws(() => encodeFields(record, 'x' as never), TypeError);   // `as never`: нарочно не список полей
  assert.throws(() => encodeFields(record.fields[0] as never, []), TypeError, 'поле вместо записи');   // `as never`: нарочно поле вместо записи
  assert.throws(() => decodeRecord(other.fields[0] as never, parse(`<R xmlns="${NS}"/>`)), TypeError);   // `as never`: нарочно поле вместо записи
  assert.throws(() => decodeRecord(record, { name: q('R') } as XmlNode), TypeError, 'узел не от parseXml');   // `as`: нарочно узел без атрибутов и содержимого
  const two = table.bind({ kind: 'record', name: q('Two'), base: null, fields: [decl(xs('string'), { name: q('A'), min: 1 }), decl(xs('string'), { name: q('B') })] }) as Two;   // `as`: у записи два поля
  assert.throws(() => encodeFields(two, [{ field: two.fields[1], value: 'b' }, { field: two.fields[0], value: 'a' }]), TypeError, 'порядок WSDL обязателен');
  assert.throws(() => encodeFields(two, [{ field: two.fields[1], value: 'b' }]), invalid(), 'обязательное поле A не передано');
});
