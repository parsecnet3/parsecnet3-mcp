// Контракт проекции модели типов `typeModelOf` (contracts/kernel.d.mts): база с наследниками, регистрация новых типов в `bind`, различие неизвестного и некорректного QName, кодек простого типа.
// Тест идёт в обоих режимах (двойник кодека типов по умолчанию, реальный кодек при REAL_TYPE_LAYER=1): оба обязаны вести себя одинаково. Красный на двойнике до исправления: RangeError (рекурсия база ↔ наследник).
import assert from 'node:assert/strict';
import test from 'node:test';
import type { FieldDecl, JsonObject, QName, RecordModelEntry, RecordType, SimpleTypeDecl, TypeModel, TypeModelEntry, XsdTypeDecl } from '../contracts/kernel.d.mts';
import { loadKernel } from './helpers/kernel-doubles-env.ts';

type Holder = RecordType & { readonly fields: readonly [FieldDecl, FieldDecl] };
type Wrapper = RecordType & { readonly fields: readonly [FieldDecl] };
type SimpleEntry = Extract<TypeModelEntry, { readonly kind: 'simple' }>;
// Изменяемые виды привязанных деклараций: тест пробует их менять, чтобы убедиться, что копия заморожена.
type Name = { uri: string; local: string };
type Field = { name: Name; type: Name; min: number; max: number | 'unbounded'; nillable: boolean };
type FrozenRecord = { kind: 'record'; name: Name; base: Name; fields: [Field, ...Field[]] };
type FrozenColour = { kind: 'simple'; name: Name; base: Name; enumeration: string[] };

const kernel = await loadKernel();
const typeLayer = kernel.typeLayer;
const { q, xsd, field, opt, record, NS } = typeLayer;
const names = (entries: readonly { readonly name: QName }[]) => entries.map((entry) => entry.name.local).sort();
const holder = record('HolderTm', null, [field('Base', q('BaseResult')), field('Str', q('StringResult'))]);
const table = typeLayer.compileTypes([...typeLayer.TYPES, holder]);
const bound = table.bind(holder) as Holder;   // `as`: у привязанной копии те же два поля

test('typeModelOf: поле с типом базы и наследника — без рекурсии; поля базы впереди, наследники согласованы между записями', () => {
  // `as`: проекция у привязанного поля есть; поле с типом записи даёт запись проекции.
  const model = typeLayer.typeModelOf(bound.fields[0]) as TypeModel;
  const base = model.typeOf(bound.fields[0]) as RecordModelEntry;
  const derived = model.typeOf(bound.fields[1]) as RecordModelEntry;
  assert.equal(base.kind, 'record');
  assert.deepEqual(base.fields.map((f) => f.name.local), ['Result', 'ErrorMessage']);
  assert.deepEqual(derived.fields.map((f) => f.name.local), ['Result', 'ErrorMessage', 'Value']);
  assert.deepEqual(names(base.descendants), ['GuidResult', 'SessionResult', 'StringResult']);
  assert.deepEqual(derived.descendants, []);
  assert.ok(base.descendants.includes(derived), 'наследник в списке базы — та же запись проекции');
  assert.equal(model.resolve(q('BaseResult')), base);
  assert.equal((typeLayer.typeModelOf(bound) as TypeModel).resolve(q('StringResult')), derived);
  assert.ok(Object.isFrozen(base) && Object.isFrozen(derived));
});

test('typeModelOf: тип, привязанный после компиляции, разрешается; наследник попадает в descendants предков', () => {
  const wrapper = table.bind(record('WrapperTm', 'StringResult', [opt('Extra', xsd('string'))])) as Wrapper;   // `as`: у записи одно поле
  const model = typeLayer.typeModelOf(wrapper) as TypeModel;   // `as`: проекция у привязанной декларации есть
  const entry = model.resolve(wrapper.name) as RecordModelEntry;   // `as`: тип привязан, запись есть
  assert.equal(entry.kind, 'record');
  assert.deepEqual(entry.fields.map((f) => f.name.local), ['Result', 'ErrorMessage', 'Value', 'Extra']);
  assert.ok(names((model.resolve(q('BaseResult')) as RecordModelEntry).descendants).includes('WrapperTm'));
  assert.ok(names((model.resolve(q('StringResult')) as RecordModelEntry).descendants).includes('WrapperTm'));
  assert.equal(model.typeOf(wrapper.fields[0]).name.local, 'string');
  assert.throws(() => table.bind(record('WrapperTm', null, [])), TypeError, 'имя занято другой декларацией');
});

test('typeModelOf: неизвестное, но корректное имя — undefined; некорректное имя — TypeError; чужое поле отвергается', () => {
  const model = typeLayer.typeModelOf(bound) as TypeModel;   // `as`: проекция у привязанной декларации есть
  assert.equal(model.resolve(q('NoSuchTypeTm')), undefined);
  assert.equal(model.resolve(q('BaseResult', 'urn:other')), undefined);
  for (const bad of [null, undefined, 'BaseResult', {}, { uri: NS }, { uri: NS, local: '' }, { uri: 1, local: 'x' }]) assert.throws(() => model.resolve(bad as QName), TypeError, JSON.stringify(bad));
  const other = typeLayer.compileTypes([...typeLayer.TYPES, holder]).bind(holder) as Holder;
  assert.throws(() => model.typeOf(other.fields[0]), TypeError);
});

// Эталонные схемы кодеков простых типов (значения — по реальному src/kernel/types-xsd.ts; здесь выписаны независимо). Один набор проверяет и двойник, и реальный кодек (REAL_TYPE_LAYER=1).
const SAFE_MAX = 9007199254740991;
const WS = '[ \\t\\n\\r]*';
const DATETIME_BODY = '-?[0-9]{4,}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(\\.[0-9]+)?(Z|[+-][0-9]{2}:[0-9]{2})?';
const DECIMAL_BODY = '[+-]?([0-9]+(\\.[0-9]*)?|\\.[0-9]+)';
const GUID_PATTERN = '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$';
const integer = (minimum: number, maximum: number) => ({ type: 'integer', minimum, maximum });
const wide = (minimum: number, outputPattern: string) => ({
  input: { oneOf: [integer(minimum, SAFE_MAX), { type: 'string', pattern: `^${WS}[+-]?[0-9]+${WS}$` }] },
  output: { type: 'string', pattern: outputPattern, maxLength: 20 },
});
const same = (schema: JsonObject) => ({ input: schema, output: schema });
const SCHEMAS = {
  string: { id: 'string', rootKind: 'string', ...same({ type: 'string' }) },
  int: { id: 'int', rootKind: 'scalar', ...same(integer(-2147483648, 2147483647)) },
  short: { id: 'short', rootKind: 'scalar', ...same(integer(-32768, 32767)) },
  unsignedByte: { id: 'unsignedByte', rootKind: 'scalar', ...same(integer(0, 255)) },
  unsignedInt: { id: 'unsignedInt', rootKind: 'scalar', ...same(integer(0, 4294967295)) },
  long: { id: 'long', rootKind: 'scalar', ...wide(-SAFE_MAX, '^(0|-?[1-9][0-9]*)$') },
  unsignedLong: { id: 'unsignedLong', rootKind: 'scalar', ...wide(0, '^(0|[1-9][0-9]*)$') },
  boolean: { id: 'boolean', rootKind: 'scalar', ...same({ type: 'boolean' }) },
  dateTime: { id: 'dateTime', rootKind: 'scalar', input: { type: 'string', pattern: `^${WS}${DATETIME_BODY}${WS}$` }, output: { type: 'string', pattern: `^${DATETIME_BODY}$` } },
  decimal: { id: 'decimal', rootKind: 'scalar', input: { type: 'string', pattern: `^${WS}${DECIMAL_BODY}${WS}$` }, output: { type: 'string', pattern: `^${DECIMAL_BODY}$` } },
  base64Binary: { id: 'base64Binary', rootKind: 'base64', input: { type: 'string', format: 'xsd-base64-xml' }, output: { type: 'string', pattern: '^[A-Za-z0-9+/]*={0,2}$', format: 'xsd-base64', description: 'base64Binary (XSD): шаблон — только необходимое условие; каноническую форму (длина кратна 4, padding «=» только в конце, нулевые остаточные биты) проверяет K1 по формату xsd-base64, вне K1 строгость схемой не гарантируется.' } },
};

test('typeModelOf: у простого типа есть кодек контракта {id, rootKind, schema()} — схемы точно такие же, как у реального кодека типов; anyType — вид any', () => {
  const model = typeLayer.typeModelOf(bound) as TypeModel;   // `as`: проекция у привязанной декларации есть
  // `as SimpleEntry` и `as TypeModelEntry`: названные типы библиотеки разрешаются; у простых типов кодек есть.
  const text = model.resolve(xsd('string')) as SimpleEntry;
  assert.equal(text.kind, 'simple');
  assert.deepEqual(text.codec.schema('input'), { type: 'string' });
  assert.deepEqual(text.codec.schema('output'), { type: 'string' });
  assert.deepEqual((model.resolve(xsd('int')) as SimpleEntry).codec.schema('input'), { type: 'integer', minimum: -2147483648, maximum: 2147483647 }, 'xs:int ограничен 32 битами, а не просто integer');
  assert.deepEqual((model.resolve(xsd('int')) as SimpleEntry).codec.schema('output'), { type: 'integer', minimum: -2147483648, maximum: 2147483647 });
  for (const [local, expected] of Object.entries(SCHEMAS)) {
    const codec = (model.resolve(xsd(local)) as SimpleEntry).codec;
    assert.deepEqual([codec.id, codec.rootKind], [expected.id, expected.rootKind], local);
    for (const direction of ['input', 'output'] as const) assert.deepEqual(codec.schema(direction), expected[direction], `${local}: схема ${direction}`);
  }
  const guid = (model.resolve(q('guid', 'http://microsoft.com/wsdl/types/')) as SimpleEntry).codec;
  assert.deepEqual([guid.id, guid.rootKind, guid.schema('input'), guid.schema('output')], ['guid', 'scalar', { type: 'string', pattern: GUID_PATTERN }, { type: 'string', pattern: GUID_PATTERN }]);
  assert.equal((model.resolve(xsd('anyType')) as TypeModelEntry).kind, 'any');
});

test('typeModelOf: кодек перечисления — {id: enumeration, rootKind scalar, схема string+enum}; значения копируются в схему', () => {
  const colour = table.bind({ kind: 'simple', name: q('ColourTm'), base: xsd('string'), enumeration: ['red', 'green'] });
  const codec = ((typeLayer.typeModelOf(colour) as TypeModel).resolve(colour.name) as SimpleEntry).codec;
  assert.deepEqual([codec.id, codec.rootKind, codec.schema('input'), codec.schema('output')], ['enumeration', 'scalar', { type: 'string', enum: ['red', 'green'] }, { type: 'string', enum: ['red', 'green'] }]);
  (codec.schema('input').enum as string[]).push('blue');   // `as`: у схемы перечисления `enum` — массив строк
  assert.deepEqual(codec.schema('output').enum, ['red', 'green'], 'правка выданной схемы не меняет кодек');
});

test('bind: повторная привязка той же декларации таблицы возвращает ту же привязанную копию', () => {
  assert.equal(table.bind(holder), bound);
  assert.equal(table.bind(bound), bound);
});

/** Копия декларации с обратным порядком свойств в каждом объекте (порядок элементов массивов не меняется): та же декларация по смыслу. */
// `as`: функция обходит и вложенные части декларации (массивы, объекты, строки); снаружи она вызывается только для деклараций типов.
const reordered = (value: unknown): XsdTypeDecl => (Array.isArray(value) ? value.map(reordered)
  : value !== null && typeof value === 'object' ? Object.fromEntries(Object.keys(value).reverse().map((key) => [key, reordered((value as Record<string, unknown>)[key])])) : value) as XsdTypeDecl;

test('bind: та же декларация с переставленными свойствами — не «другая»: возвращается та же привязанная копия (и для типа из компиляции, и для привязанного позже); иное содержимое отвергается', () => {
  const fresh = typeLayer.compileTypes([...typeLayer.TYPES, holder]);
  assert.notDeepEqual(Object.keys(reordered(holder)), Object.keys(holder), 'контроль: порядок свойств действительно изменён');
  assert.equal(fresh.bind(reordered(holder)), fresh.bind(holder), 'тип из compileTypes');
  const wrapper = record('ReorderTm', 'StringResult', [opt('Extra', xsd('string'))]);
  const first = fresh.bind(wrapper);
  assert.equal(fresh.bind(reordered(wrapper)), first, 'тип, привязанный после компиляции');
  assert.equal(fresh.bind(wrapper), first);
  const colour: SimpleTypeDecl = { kind: 'simple', name: q('ReorderEnumTm'), base: xsd('string'), enumeration: ['a', 'b'] };
  assert.equal(fresh.bind(reordered(colour)), fresh.bind(colour), 'перечисление');
  assert.throws(() => fresh.bind(reordered(record('ReorderTm', 'StringResult', [opt('Other', xsd('string'))]))), TypeError, 'другое поле — другая декларация');
  assert.throws(() => fresh.bind(reordered({ ...colour, enumeration: ['b', 'a'] })), TypeError, 'порядок значений перечисления значим');
});

test('bind: привязанная копия заморожена глубоко (имя, база, перечисление, поля); правка входной декларации после привязки её не меняет', () => {
  const fresh = typeLayer.compileTypes([...typeLayer.TYPES, holder]);
  const wrapper = fresh.bind(record('FrozenTm', 'StringResult', [opt('Extra', xsd('string'))])) as FrozenRecord;   // `as`: изменяемый вид: у записи есть база и одно поле
  const input: FrozenColour = { kind: 'simple', name: q('FrozenEnumTm'), base: xsd('string'), enumeration: ['a', 'b'] };
  const colour = fresh.bind(input) as FrozenColour;   // `as`: изменяемый вид привязанного перечисления
  const attempts = {
    'имя записи': () => { wrapper.name.local = 'X'; },
    'пространство имени записи': () => { wrapper.name.uri = 'urn:x'; },
    'база записи': () => { wrapper.base.local = 'X'; },
    'массив полей': () => { wrapper.fields.push({} as Field); },   // `as`: нарочно неполное поле
    'имя поля': () => { wrapper.fields[0].name.local = 'X'; },
    'тип поля': () => { wrapper.fields[0].type.local = 'X'; },
    'имя перечисления': () => { colour.name.local = 'X'; },
    'база перечисления': () => { colour.base.local = 'X'; },
    'добавление в перечисление': () => { colour.enumeration.push('c'); },
    'замена значения перечисления': () => { colour.enumeration[0] = 'z'; },
  };
  for (const [what, mutate] of Object.entries(attempts)) assert.throws(mutate, TypeError, `${what}: мутация запрещена (строгий режим ESM)`);
  assert.deepEqual([wrapper.name.local, wrapper.base.local, wrapper.fields[0].name.local, wrapper.fields.length, colour.name.local, colour.base.local, [...colour.enumeration]], ['FrozenTm', 'StringResult', 'Extra', 1, 'FrozenEnumTm', 'string', ['a', 'b']]);
  input.enumeration.push('c'); input.name.local = 'Changed';
  assert.deepEqual([colour.name.local, [...colour.enumeration]], ['FrozenEnumTm', ['a', 'b']], 'привязанная копия независима от входного объекта');
  assert.equal(fresh.bind(colour), colour);
});
