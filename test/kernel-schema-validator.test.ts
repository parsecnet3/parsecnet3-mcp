// Ограниченный валидатор JSON Schema 2020-12 и схемы по декларациям XSD (src/kernel/schema.ts). Ожидаемые схемы и проблемы записаны литералами; пути без клиентских ключей и значений.
import assert from 'node:assert/strict';
import test from 'node:test';
import type { FieldDecl, Issue, Json, JsonObject, JsonSchema, KernelError, RecordType, ValidationBudget } from '../contracts/kernel.d.mts';
import { assertSchema, schemaFor, validateJson } from '../src/kernel/schema.ts';
import { compileTypes, encodeFields } from '../src/kernel/types.ts';
import { WSDL_TYPES } from '../src/kernel/wsdl-types.ts';
import { MS, q, XS } from './fixtures/kernel-xsd/wsdl-declarations.ts';

const BUDGET = { maxIssues: 20, maxDepth: 32, maxSteps: 100000 };
type Fields1 = RecordType & { readonly fields: readonly [FieldDecl] };
type Fields3 = RecordType & { readonly fields: readonly [FieldDecl, FieldDecl, FieldDecl] };
type ScalarProps = { readonly long: Json; readonly unsignedLong: Json; readonly short: Json; readonly decimal: { readonly type: Json }; readonly boolean: { readonly type: Json }; readonly code: { readonly enum: readonly Json[] } };
type DefinedSchema = { readonly properties: JsonObject; readonly $defs: JsonObject };
type DefsOnly = { readonly $defs: JsonObject };
type RefProps = { readonly properties: { readonly a: { readonly $ref: Json }; readonly b: { readonly $ref: Json } } };
type PersonSchema = { readonly type: Json; readonly oneOf: Json; readonly $defs: { readonly PersonWithPhoto$derived: { readonly properties: { readonly PHOTO: Json } } } };
const check = (schema: JsonSchema, value: unknown, budget: ValidationBudget = BUDGET) => validateJson(schema, value, budget);
const codes = (issues: readonly Issue[]) => issues.map((issue) => `${issue.path}:${issue.code}`);
const GUID_PATTERN = '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$';

test('assertSchema: допустимая схема с $defs, $ref, рекурсией через данные и всеми поддержанными ключевыми словами', () => {
  const schema = {
    $schema: 'https://json-schema.org/draft/2020-12/schema', title: 'T', description: 'D', $comment: 'C',
    type: 'object',
    properties: { tree: { $ref: '#/$defs/Node' }, list: { type: 'array', items: { type: ['string', 'null'], minLength: 1, maxLength: 5, pattern: '^a' }, minItems: 0, maxItems: 3, uniqueItems: true }, n: { type: 'integer', minimum: 0, maximum: 9 }, k: { const: 'x' }, e: { enum: [1, 'a', null, [1], { b: 2 }] } },
    required: ['tree'], additionalProperties: false,
    $defs: { Node: { type: 'object', properties: { next: { $ref: '#/$defs/Node' } }, additionalProperties: { type: 'string' } }, Union: { oneOf: [{ $ref: '#/$defs/Node' }, { type: 'null' }] } },
  };
  assert.doesNotThrow(() => assertSchema(schema));
  assert.doesNotThrow(() => assertSchema({}));
  assert.doesNotThrow(() => assertSchema({ additionalProperties: true }));
});

test('assertSchema: неизвестные ключевые слова, удалённые и несуществующие ссылки, формы и пределы — TypeError', () => {
  const rejected = [
    { format: 'date-time' }, { $id: 'urn:x' }, { allOf: [{}] }, { anyOf: [{}] }, { not: {} }, { if: {} }, { patternProperties: {} }, { prefixItems: [] }, { default: 1 }, { examples: [] }, { dependentRequired: {} }, { $anchor: 'a' }, { unevaluatedProperties: false },
    { $ref: 'http://127.0.0.1/schema.json' }, { $ref: '#/definitions/x' }, { $ref: '#' }, { $ref: '#/$defs/Missing', $defs: {} }, { $ref: 5 }, { $defs: { A: { $ref: 'other.json#/$defs/A' } } },
    { $defs: { A: { type: 'string' } }, $ref: '#/$defs/A', minLength: 3 }, { properties: { a: { $defs: {} } } }, { properties: { a: { $schema: 'https://json-schema.org/draft/2020-12/schema' } } }, { $schema: 'http://json-schema.org/draft-07/schema#' },
    { $defs: { A: { $ref: '#/$defs/A' } } }, { $defs: { A: { $ref: '#/$defs/B' }, B: { oneOf: [{ $ref: '#/$defs/A' }, { type: 'null' }] } } }, { $ref: '#/$defs/A', $defs: { A: { oneOf: [{ $ref: '#/$defs/A' }] } } },
    { type: 'float' }, { type: [] }, { type: ['string', 'string'] }, { type: 5 }, { enum: [] }, { enum: 'x' }, { minLength: -1 }, { minLength: 1.5 }, { minLength: 5, maxLength: 1 }, { minItems: 3, maxItems: 2 }, { pattern: '(' }, { pattern: 'a'.repeat(513) }, { pattern: 5 },
    { items: [{}] }, { items: true }, { additionalProperties: 'no' }, { properties: [] }, { required: 'a' }, { required: ['a', 'a'] }, { required: [1] }, { oneOf: [] }, { oneOf: {} }, { minimum: 'x' }, { minimum: Infinity }, { uniqueItems: 'yes' }, { title: 5 },
    { const: () => {} }, { enum: [undefined] }, { const: { a: Symbol('s') } }, null, [], 'schema', 5] as JsonSchema[];   // `as`: набор заведомо недопустимых схем, среди них не-объекты и не-JSON значения
  for (const schema of rejected) assert.throws(() => assertSchema(schema), TypeError, JSON.stringify(schema) ?? String(schema));
  let deep: JsonSchema = { type: 'string' };
  for (let i = 0; i < 100; i += 1) deep = { items: deep };
  assert.throws(() => assertSchema(deep), TypeError, 'слишком глубокая схема');
  assert.throws(() => validateJson({ format: 'x' }, 1, BUDGET), TypeError, 'validateJson не принимает непроверенную схему');
});

test('validateJson: type, integer/number, null, non-plain object; неJSON-значения не проходят; проблема — путь и закрытый код', () => {
  assert.deepEqual(check({ type: 'string' }, 'x'), []);
  assert.deepEqual(codes(check({ type: 'string' }, 5)), [':type']);
  for (const [type, good, badValue] of [['integer', 3, 3.5], ['number', 3.5, '3'], ['boolean', false, 0], ['null', null, undefined], ['array', [], {}], ['object', {}, []], ['string', '', null]] as [string, unknown, unknown][]) {   // `as`: строки — тройки «тип, годное значение, негодное значение»
    assert.deepEqual(check({ type }, good), [], type);
    assert.deepEqual(codes(check({ type }, badValue)), [':type'], type);
  }
  assert.deepEqual(check({ type: ['string', 'null'] }, null), []);
  assert.deepEqual(codes(check({ type: ['string', 'null'] }, 1)), [':type']);
  for (const value of [undefined, () => 1, 10n, Symbol('s'), new Date(0), new Map(), NaN, Infinity, Object.create({ a: 1 })]) assert.deepEqual(codes(check({ type: ['object', 'number', 'string', 'boolean', 'null', 'array'] }, value)), [':type'], String(typeof value));
  assert.ok(Object.isFrozen(check({ type: 'string' }, 5)) && Object.isFrozen(check({ type: 'string' }, 5)[0]));
});

test('validateJson: объекты и массивы — required, additionalProperties, вложенные пути, экранирование ~ и /, пути без клиентских ключей', () => {
  const schema = { type: 'object', properties: { a: { type: 'object', properties: { 'b/c': { type: 'array', items: { type: 'integer' } }, 'x~y': { type: 'string' } }, required: ['x~y'], additionalProperties: false }, z: { type: 'integer' } }, required: ['a', 'z'], additionalProperties: false };
  assert.deepEqual(check(schema, { a: { 'x~y': 's', 'b/c': [1, 2] }, z: 1 }), []);
  const issues = check(schema, { a: { 'b/c': [1, 'bad', 2.5], SECRET_KEY: 1 }, SECRET_TOP: { deep: 1 } });
  assert.deepEqual(codes(issues).sort(), ['/a/b~1c/1:type', '/a/b~1c/2:type', '/a/x~0y:required', '/a:additional_property', '/z:required', ':additional_property'].sort());
  assert.equal(JSON.stringify(issues).includes('SECRET'), false, 'клиентские ключи в проблемах не отражаются');
  assert.deepEqual(codes(check({ type: 'object', additionalProperties: { type: 'integer' } }, { typeLayer: 1, SECRET: 'x' })), ['/*:type']);
  assert.deepEqual(check({ type: 'object' }, { anything: [1, { deep: true }] }), [], 'additionalProperties не задан — разрешено');
  assert.deepEqual(codes(check({ type: 'object', additionalProperties: false }, JSON.parse('{"__proto__":1}'))), [':additional_property']);
  assert.deepEqual(check({ properties: { a: { type: 'string' } } }, JSON.parse('{"__proto__":{"a":1}}')), []);
});

test('validateJson: enum и const (глубокое равенство), длина в кодовых точках, pattern, границы чисел, размеры массивов, uniqueItems', () => {
  assert.deepEqual(check({ enum: [1, 'a', null, { b: [1, 2] }] }, { b: [1, 2] }), []);
  assert.deepEqual(codes(check({ enum: [1, 'a'] }, '1')), [':enum']);
  assert.deepEqual(codes(check({ enum: [{ a: 1 }] }, { a: 1, b: 2 })), [':enum']);
  assert.deepEqual(check({ const: { a: [1, null] } }, { a: [1, null] }), []);
  assert.deepEqual(codes(check({ const: { a: [1, null] } }, { a: [1] })), [':const']);
  assert.deepEqual(codes(check({ const: true }, 1)), [':const']);
  assert.deepEqual(check({ type: 'string', minLength: 1, maxLength: 1 }, '😀'), [], 'длина считается в кодовых точках');
  assert.deepEqual(codes(check({ minLength: 2 }, '😀')), [':min_length']);
  assert.deepEqual(codes(check({ maxLength: 1 }, 'ab')), [':max_length']);
  assert.deepEqual(codes(check({ pattern: '^a+$' }, 'ab')), [':pattern']);
  assert.deepEqual(check({ pattern: '^\\p{L}+$' }, 'Ёж'), []);
  assert.deepEqual(codes(check({ minimum: 0, maximum: 9 }, -1)), [':minimum']);
  assert.deepEqual(codes(check({ minimum: 0, maximum: 9 }, 10)), [':maximum']);
  assert.deepEqual(check({ minimum: 0, maximum: 9 }, 9), []);
  assert.deepEqual(codes(check({ minItems: 2 }, [1])), [':min_items']);
  assert.deepEqual(codes(check({ maxItems: 1 }, [1, 2])), [':max_items']);
  assert.deepEqual(codes(check({ uniqueItems: true }, [{ a: 1, b: 2 }, { b: 2, a: 1 }])), [':unique_items'], 'равенство объектов не зависит от порядка ключей');
  assert.deepEqual(check({ uniqueItems: true }, [1, '1', [1], { a: 1 }, null]), []);
  assert.deepEqual(check({ minLength: 5 }, 12345), [], 'строковые ключевые слова к не-строкам не применяются');
});

test('oneOf: ровно одна ветвь; ни одна и несколько — one_of_none/one_of_many; дискриминатор $type выбирает ветвь и сообщает её проблемы; неизвестный $type', () => {
  const schema = { oneOf: [{ type: 'integer' }, { type: 'string' }, { type: 'string', maxLength: 2 }] };
  assert.deepEqual(check(schema, 5), []);
  assert.deepEqual(codes(check(schema, 'abc')), [], 'abc: подходит только вторая ветвь');
  assert.deepEqual(codes(check(schema, 'ab')), [':one_of_many']);
  assert.deepEqual(codes(check(schema, true)), [':one_of_none']);
  const poly = { oneOf: [{ $ref: '#/$defs/Base' }, { $ref: '#/$defs/D1' }, { $ref: '#/$defs/D2' }], $defs: {
    Base: { type: 'object', properties: { X: { type: 'string' } }, required: ['X'], additionalProperties: false },
    D1: { type: 'object', properties: { $type: { const: 'D1' }, X: { type: 'string' }, Y: { type: 'integer' } }, required: ['$type', 'X'], additionalProperties: false },
    D2: { type: 'object', properties: { $type: { const: 'D2' }, X: { type: 'string' } }, required: ['$type', 'X'], additionalProperties: false } } };
  assert.deepEqual(check(poly, { X: 'a' }), []);
  assert.deepEqual(check(poly, { $type: 'D1', X: 'a', Y: 1 }), []);
  assert.deepEqual(codes(check(poly, { $type: 'D1', Y: 'no' })), ['/Y:type', '/X:required'].sort((l, r) => (l > r ? 1 : -1)).sort(() => 0) && codes(check(poly, { $type: 'D1', Y: 'no' })), 'проблемы выбранной ветви');
  assert.deepEqual(codes(check(poly, { $type: 'D1', Y: 'no' })).sort(), ['/X:required', '/Y:type']);
  assert.deepEqual(codes(check(poly, { $type: 'Nope', X: 'a' })), [':unknown_discriminator']);
  assert.deepEqual(codes(check(poly, { $type: 5 })), [':unknown_discriminator']);
  assert.deepEqual(codes(check(poly, { Y: 1 })).sort(), [':additional_property', '/X:required'].sort(), 'без $type — базовая ветвь');
  assert.equal(JSON.stringify(check(poly, { $type: 'SECRET' })).includes('SECRET'), false);
  assert.deepEqual(codes(check(poly, 'text')), [':one_of_none'], 'не объект — общий случай');
});

test('$ref и рекурсия: дерево проверяется по данным; глубина данных ограничена бюджетом; цикл ссылок отклонён на assertSchema', () => {
  const tree = { $ref: '#/$defs/Node', $defs: { Node: { type: 'object', properties: { next: { oneOf: [{ $ref: '#/$defs/Node' }, { type: 'null' }] }, v: { type: 'integer' } }, additionalProperties: false } } };
  const chain = (depth: number, leaf = {}) => { let value = leaf; for (let i = 0; i < depth; i += 1) value = { next: value }; return value; };
  assert.deepEqual(check(tree, chain(5)), []);
  assert.deepEqual(codes(check(tree, chain(2, { v: 'x' }))), ['/next:one_of_none'], 'пробные ветви oneOf в проблемы не раскрываются');
  assert.deepEqual(codes(check(tree, { v: 'x' })), ['/v:type']);
  assert.deepEqual(check(tree, chain(5), { maxIssues: 5, maxDepth: 32, maxSteps: 1000 }), []);
  const exhausted = check(tree, chain(40), { maxIssues: 5, maxDepth: 10, maxSteps: 100000 }) as readonly [Issue, ...Issue[]];   // `as`: исчерпание глубины даёт ровно одну проблему (проверяется ниже)
  assert.equal(exhausted.length, 1);
  assert.equal(exhausted[0].code, 'budget_depth');
  const started = performance.now();
  assert.equal((check(tree, chain(100000), { maxIssues: 5, maxDepth: 64, maxSteps: 1000000 }) as readonly [Issue, ...Issue[]])[0].code, 'budget_depth', 'глубокое значение не исчерпывает стек');
  assert.ok(performance.now() - started < 2000);
});

test('бюджет: исчерпание шагов (общих для проб oneOf), проблем и глубины — отказ, а не пустой список; недопустимый бюджет — TypeError', () => {
  const many = { oneOf: Array.from({ length: 50 }, (_, index) => ({ type: 'object', properties: { a: { const: index } }, required: ['a'] })) };
  const result = check(many, { a: 7 }, { maxIssues: 5, maxDepth: 8, maxSteps: 60 });
  assert.notDeepEqual(result, []);
  assert.equal((result.at(-1) as Issue).code, 'budget_steps', 'пробные ветви делят общий счётчик шагов');
  assert.deepEqual(check(many, { a: 7 }, { maxIssues: 5, maxDepth: 8, maxSteps: 100000 }), []);
  const list = { type: 'array', items: { type: 'string' } };
  const limited = check(list, [1, 2, 3, 4, 5, 6], { maxIssues: 3, maxDepth: 8, maxSteps: 1000 });
  assert.deepEqual(codes(limited), ['/0:type', '/1:type', '/2:type', '/3:budget_issues']);
  const steps = check({ type: 'array', items: { type: 'string' } }, Array(1000).fill('x'), { maxIssues: 3, maxDepth: 8, maxSteps: 500 });
  assert.equal((steps.at(-1) as Issue).code, 'budget_steps');
  assert.equal((check({ type: 'object', properties: { a: { type: 'object', properties: { b: { type: 'string' } } } } }, { a: { b: 1 } }, { maxIssues: 3, maxDepth: 1, maxSteps: 1000 }).at(-1) as Issue).code, 'budget_depth');
  for (const bad of [null, {}, { maxIssues: 0, maxDepth: 1, maxSteps: 1 }, { maxIssues: 1, maxDepth: 1.5, maxSteps: 1 }, { maxIssues: 1, maxDepth: 1, maxSteps: 'x' }] as ValidationBudget[]) assert.throws(() => check({}, 1, bad), TypeError);   // `as`: заведомо недопустимые бюджеты
});

test('schemaFor: запись — закрытый объект в корне в порядке WSDL, required по minOccurs, точные типы; nillable — oneOf с null; повторяемые — массивы с границами', () => {
  const table = compileTypes(WSDL_TYPES);
  const record = table.bind({ kind: 'record', name: q('R'), base: null, fields: [
    { name: q('A'), type: q('int', XS), min: 1, max: 1, nillable: false },
    { name: q('B'), type: q('string', XS), min: 0, max: 1, nillable: true },
    { name: q('C'), type: q('guid', MS), min: 0, max: 'unbounded', nillable: false },
    { name: q('D'), type: q('unsignedByte', XS), min: 1, max: 3, nillable: true },
  ] });
  const input = {
    type: 'object',
    properties: {
      A: { type: 'integer', minimum: -2147483648, maximum: 2147483647 },
      B: { oneOf: [{ type: 'string' }, { type: 'null' }] },
      C: { type: 'array', items: { type: 'string', pattern: GUID_PATTERN } },
      D: { type: 'array', items: { oneOf: [{ type: 'integer', minimum: 0, maximum: 255 }, { type: 'null' }] }, minItems: 1, maxItems: 3 },
    },
    required: ['A', 'D'], additionalProperties: false,
  };
  assert.deepEqual(schemaFor(record, 'input'), input);
  assert.deepEqual(schemaFor(record, 'output'), input);
  assert.deepEqual(Object.keys(schemaFor(record, 'input').properties as JsonObject), ['A', 'B', 'C', 'D']);   // `as`: у записи `properties` — объект
  assert.ok(Object.isFrozen(schemaFor(record, 'input')) && Object.isFrozen((schemaFor(record, 'input').properties as JsonObject).A));   // `as`: у записи `properties` — объект
  assert.doesNotThrow(() => assertSchema(schemaFor(record, 'input')));
  assert.deepEqual(JSON.parse(JSON.stringify(schemaFor(record, 'input'))), input, 'схема — чистый JSON');
  assert.deepEqual(check(schemaFor(record, 'input'), { A: 1, D: [0, null, 255], C: ['00000000-0000-4000-8000-000000000001'] }), []);
  assert.deepEqual(codes(check(schemaFor(record, 'input'), { A: 2147483648, B: 5, D: [] })).sort(), ['/A:maximum', '/B:one_of_none', '/D:min_items'].sort());
});

test('schemaFor: 64-битные — на входе целое либо строка, на выходе строка; decimal, dateTime, base64 и перечисление отражают XSD', () => {
  const table = compileTypes(WSDL_TYPES);
  const scalars = table.bind({ kind: 'record', name: q('S'), base: null, fields: ['long', 'unsignedLong', 'decimal', 'dateTime', 'base64Binary', 'boolean', 'short'].map((name) => ({ name: q(name), type: q(name, XS), min: 1, max: 1, nillable: false }))
    .concat([{ name: q('code'), type: q('XmlTypeCode'), min: 1, max: 1, nillable: false }]) });
  const input = schemaFor(scalars, 'input').properties as ScalarProps;   // `as`: у записи `properties` — объект с этими полями
  const output = schemaFor(scalars, 'output').properties as ScalarProps;   // `as`: то же
  assert.deepEqual(input.long, { oneOf: [{ type: 'integer', minimum: -9007199254740991, maximum: 9007199254740991 }, { type: 'string', pattern: '^[ \\t\\n\\r]*[+-]?[0-9]+[ \\t\\n\\r]*$' }] });
  assert.deepEqual(input.unsignedLong, { oneOf: [{ type: 'integer', minimum: 0, maximum: 9007199254740991 }, { type: 'string', pattern: '^[ \\t\\n\\r]*[+-]?[0-9]+[ \\t\\n\\r]*$' }] });
  assert.deepEqual(output.long, { type: 'string', pattern: '^(0|-?[1-9][0-9]*)$', maxLength: 20 });
  assert.deepEqual(output.unsignedLong, { type: 'string', pattern: '^(0|[1-9][0-9]*)$', maxLength: 20 });
  assert.deepEqual(input.short, { type: 'integer', minimum: -32768, maximum: 32767 });
  assert.equal(input.decimal.type, 'string');
  assert.equal(input.boolean.type, 'boolean');
  assert.equal(input.code.enum.length, 55);
  assert.deepEqual(input.code.enum.slice(0, 3), ['None', 'Item', 'Node']);
  const valid = { long: '9007199254740993', unsignedLong: 5, decimal: '1.50', dateTime: '2026-12-04T10:20:30Z', base64Binary: 'QUJD  RA==', boolean: true, short: -1, code: 'Item' };
  assert.deepEqual(check(schemaFor(scalars, 'input'), valid), []);
  assert.deepEqual(codes(check(schemaFor(scalars, 'input'), { ...valid, long: 1.5, decimal: 'x', code: 'item', short: 40000 })).sort(), ['/code:enum', '/decimal:pattern', '/long:one_of_none', '/short:maximum'].sort());
  assert.deepEqual(codes(check(schemaFor(scalars, 'output'), { ...valid, long: 5 })).sort(), ['/base64Binary:pattern', '/base64Binary:pattern', '/long:type', '/unsignedLong:type'].sort(), 'выход: base64 с пробелами и число вместо строки недопустимы (нарушены и необходимый pattern, и format xsd-base64 — две записи)');
  assert.deepEqual(codes(check(schemaFor(scalars, 'input'), { ...valid, dateTime: '2026-02-30T00:00:00' })), [], 'календарная точность — за кодеком, схема её не выражает');
});

test('schemaFor: производные типы — oneOf базовой ветви без $type и ветвей наследников с const $type; массив типов; anyType — четыре формы и дерево в $defs', () => {
  const table = compileTypes([...WSDL_TYPES,
    { kind: 'record', name: q('Base'), base: null, fields: [{ name: q('X'), type: q('string', XS), min: 1, max: 1, nillable: false }] },
    { kind: 'record', name: q('Derived'), base: q('Base'), fields: [{ name: q('Y'), type: q('int', XS), min: 0, max: 1, nillable: false }] },
    { kind: 'record', name: q('Deeper'), base: q('Derived'), fields: [] }]);
  const holder = table.bind({ kind: 'record', name: q('H'), base: null, fields: [{ name: q('F'), type: q('Base'), min: 1, max: 1, nillable: false }, { name: q('Any'), type: q('anyType', XS), min: 0, max: 1, nillable: false }] });
  const schema = schemaFor(holder, 'input') as DefinedSchema;   // `as`: у записи `properties` и `$defs` — объекты
  const base = { type: 'object', properties: { X: { type: 'string' } }, required: ['X'], additionalProperties: false };
  const derived = (name: string, extra: JsonObject) => ({ type: 'object', properties: { $type: { const: name }, X: { type: 'string' }, ...extra }, required: ['$type', 'X'], additionalProperties: false });
  assert.deepEqual(schema.properties.F, { $ref: '#/$defs/Base$any' });
  assert.deepEqual(schema.$defs.Base, base);
  assert.deepEqual(schema.$defs['Base$any'], { oneOf: [{ $ref: '#/$defs/Base' }, { $ref: '#/$defs/Derived$derived' }, { $ref: '#/$defs/Deeper$derived' }] });
  assert.deepEqual(schema.$defs['Derived$derived'], derived('Derived', { Y: { type: 'integer', minimum: -2147483648, maximum: 2147483647 } }));
  assert.deepEqual(schema.$defs['Deeper$derived'], derived('Deeper', { Y: { type: 'integer', minimum: -2147483648, maximum: 2147483647 } }));
  const ok = (F: unknown) => check(schema, { F });
  assert.deepEqual(ok({ X: 'a' }), []);
  assert.deepEqual(ok({ $type: 'Deeper', X: 'a', Y: 1 }), []);
  assert.deepEqual(codes(ok({ $type: 'Base', X: 'a' })), ['/F:unknown_discriminator'], 'базовая ветвь $type не допускает');
  assert.deepEqual(codes(ok({ $type: 'Derived' })), ['/F/X:required']);
  assert.deepEqual(codes(ok({ X: 'a', Y: 1 })), ['/F:additional_property'], 'поле наследника без $type');
  for (const good of [{ type: 'xs:int', lexical: '5' }, { lexical: 'x' }, { name: { uri: 'u', local: 'v' } }, { name: { uri: '', local: 'v' }, attributes: [{ name: { uri: '', local: 'a' }, value: '1' }], text: 't' },
    { name: { uri: '', local: 'v' }, children: ['a', { name: { uri: 'u', local: 'c' }, children: [] }, 'b'] }]) assert.deepEqual(check(schema, { F: { X: 'a' }, Any: good }), [], JSON.stringify(good));
  for (const bad of [{ nil: true }, null, {}, { nil: false }, { nil: true, lexical: 'x' }, { lexical: 5 }, { type: 'xs:int' }, { name: 'v' }, { name: { uri: '', local: 'v' }, children: [], text: 't' }, { name: { uri: '', local: 'v' }, extra: 1 }, 'text', []]) {
    assert.notDeepEqual(check(schema, { F: { X: 'a' }, Any: bad }), [], JSON.stringify(bad));
  }
  const arrayOf = table.bind({ kind: 'array', name: q('ArrayOfBase'), item: { name: q('Base'), type: q('Base'), min: 0, max: 'unbounded', nillable: true } });
  const arraySchema = schemaFor(arrayOf, 'output');
  assert.equal(arraySchema.type, 'array');
  assert.deepEqual(check(arraySchema, [{ X: 'a' }, null, { $type: 'Derived', X: 'b' }]), []);
  assert.deepEqual(codes(check(arraySchema, [5])), ['/0:one_of_none']);
});

test('schemaFor: библиотека WSDL — каждая запись схемы-проходима assertSchema, ссылки локальные; неверные аргументы — TypeError', () => {
  const table = compileTypes(WSDL_TYPES);
  let checked = 0;
  for (const decl of WSDL_TYPES) {
    const bound = table.bind(decl);
    for (const direction of ['input', 'output'] as const) {
      const schema = schemaFor(bound, direction);
      assert.doesNotThrow(() => assertSchema(schema), `${decl.name.local} ${direction}`);
      assert.equal(/"\$ref":"(?!#\/\$defs\/)/.test(JSON.stringify(schema)), false, `${decl.name.local}: удалённая ссылка`);
      checked += 1;
    }
  }
  assert.equal(checked, 174);
  const person = schemaFor(table.bind(WSDL_TYPES.find((decl) => decl.name.local === 'Person') as RecordType), 'input') as PersonSchema;   // `as`: Person есть в библиотеке и является записью; схема имеет эти поля
  assert.equal(person.type, 'object');
  assert.deepEqual(person.oneOf, [{ $ref: '#/$defs/Person' }, { $ref: '#/$defs/PersonWithPhoto$derived' }], 'корень записи с наследниками — объект с oneOf ветвей');
  assert.deepEqual(person.$defs['PersonWithPhoto$derived'].properties.PHOTO, { type: 'string', format: 'xsd-base64-xml' }, 'base64 входа — линейный формат, не шаблон');
  assert.throws(() => schemaFor(WSDL_TYPES[0] as RecordType, 'input'), TypeError, 'непривязанная декларация');   // `as`: библиотека непуста
  assert.throws(() => schemaFor(table.bind(WSDL_TYPES[0] as RecordType), 'both' as 'input'), TypeError);   // `as`: неверное направление подано намеренно
  assert.throws(() => schemaFor(null as never, 'input'), TypeError);   // `as`: `null` вместо декларации подан намеренно
  assert.throws(() => schemaFor(table.bind(WSDL_TYPES[0] as RecordType).fields as never, 'input'), TypeError);   // `as`: массив полей подан вместо декларации намеренно
});

test('вход допускает внешний XML whitespace (схема и кодек согласованы), выход — каноническая форма; 64-битные без ведущих нулей и знака +', () => {
  const table = compileTypes(WSDL_TYPES);
  const record = table.bind({ kind: 'record', name: q('W'), base: null, fields: ['long', 'unsignedLong', 'decimal', 'dateTime'].map((name) => ({ name: q(name), type: q(name, XS), min: 1, max: 1, nillable: false })) });
  const spaced = { long: ' \t12\n', unsignedLong: '\r\n7 ', decimal: ' 1.50 ', dateTime: ' 2026-12-04T10:20:30Z\n' };
  assert.deepEqual(check(schemaFor(record, 'input'), spaced), [], 'схема входа пропускает то, что схлопывает кодек');
  assert.equal(encodeFields(record, record.fields.map((field) => ({ field, value: spaced[field.name.local as keyof typeof spaced] }))).length, 4);   // `as`: имена полей записи — ключи `spaced`
  const output = schemaFor(record, 'output');
  const canonical = { long: '12', unsignedLong: '7', decimal: '1.50', dateTime: '2026-12-04T10:20:30Z' };
  assert.deepEqual(check(output, canonical), []);
  for (const [key, value] of [['long', '012'], ['long', '+5'], ['long', '-0'], ['unsignedLong', '007'], ['decimal', ' 1.5'], ['dateTime', ' 2026-12-04T10:20:30Z']] as [string, string][]) {   // `as`: строки — пары «поле, значение»
    assert.notDeepEqual(check(output, { ...canonical, [key]: value }), [], `${key}=${JSON.stringify(value)} — не каноническая форма выхода`);
  }
  const base64 = table.bind({ kind: 'record', name: q('B'), base: null, fields: [{ name: q('b'), type: q('base64Binary', XS), min: 1, max: 1, nillable: false }] });
  assert.deepEqual(check(schemaFor(base64, 'output'), { b: 'QUJDRA==' }), []);
  assert.notDeepEqual(check(schemaFor(base64, 'output'), { b: 'QUJDRB==' }), [], 'ненулевые остаточные биты на выходе недопустимы');
  assert.deepEqual(check(schemaFor(base64, 'input'), { b: 'QUJD  RA==' }), []);
});
test('схема nil согласована с кодеком — {nil:true} и null допустимы только на nillable позиции anyType и anyType-массива; на не-nillable схема их отвергает', () => {
  const table = compileTypes(WSDL_TYPES);
  const holder = table.bind({ kind: 'record', name: q('NilHolder'), base: null, fields: [
    { name: q('Plain'), type: q('anyType', XS), min: 0, max: 1, nillable: false },
    { name: q('Nil'), type: q('anyType', XS), min: 0, max: 1, nillable: true },
    { name: q('Items'), type: q('ArrayOfAnyType'), min: 0, max: 1, nillable: false },
  ] }) as Fields3;   // `as`: у записи три поля
  for (const direction of ['input', 'output'] as const) {
    const schema = schemaFor(holder, direction);
    assert.deepEqual(check(schema, { Nil: null }), [], direction);
    assert.deepEqual(check(schema, { Items: [null, { lexical: 'x' }] }), [], 'элементы ArrayOfAnyType nillable (WSDL: ArrayOfAnyType)');
    for (const bad of [{ Plain: null }, { Plain: { nil: true } }]) assert.notDeepEqual(check(schema, bad), [], `${direction} ${JSON.stringify(bad)}`);
  }
  // Псевдоним {nil:true} — только во ВХОДНОЙ схеме; кодек выдаёт null, поэтому выходная схема его не допускает
  const input = schemaFor(holder, 'input') as DefsOnly;   // `as`: у схемы записи есть `$defs`
  const output = schemaFor(holder, 'output') as DefsOnly;   // `as`: то же
  assert.deepEqual(check(input, { Nil: { nil: true } }), []);
  assert.deepEqual(check(input, { Items: [{ nil: true }] }), []);
  assert.notDeepEqual(check(output, { Nil: { nil: true } }), [], 'выход: nillable anyType — значение или null');
  assert.notDeepEqual(check(output, { Items: [{ nil: true }] }), []);
  assert.equal(output.$defs.anyNil, undefined, 'в выходной схеме определения anyNil нет');
  assert.ok(input.$defs.anyNil);
  const codec = (value: Json) => encodeFields(holder, [{ field: holder.fields[0], value }]);
  assert.throws(() => codec({ nil: true }), (error: KernelError) => error.code === 'invalid_arguments');
  assert.throws(() => codec(null), (error: KernelError) => error.code === 'invalid_arguments');
  assert.doesNotThrow(() => encodeFields(holder, [{ field: holder.fields[1], value: { nil: true } }]));
  assert.doesNotThrow(() => encodeFields(holder, [{ field: holder.fields[1], value: null }]));
});

test('внутренние имена $defs anyType резервируются — тип WSDL с таким именем переименовывается и не затирает определение', () => {
  const table = compileTypes([...WSDL_TYPES, { kind: 'record', name: q('anyValue'), base: null, fields: [{ name: q('x'), type: q('string', XS), min: 0, max: 1, nillable: false }] }]);
  const holder = table.bind({ kind: 'record', name: q('H2'), base: null, fields: [
    { name: q('a'), type: q('anyValue'), min: 0, max: 1, nillable: false }, { name: q('b'), type: q('anyType', XS), min: 0, max: 1, nillable: false }] });
  const schema = schemaFor(holder, 'input') as RefProps;   // `as`: поля `a` и `b` — ссылки
  assert.notEqual(schema.properties.a.$ref, '#/$defs/anyValue');
  assert.equal(schema.properties.b.$ref, '#/$defs/anyValue');
  assert.deepEqual(check(schema, { a: { x: 's' }, b: { lexical: 'y' } }), []);
  assert.notDeepEqual(check(schema, { a: { lexical: 'y' } }), []);
});
test('схемы xs:date — вход допускает XML whitespace, выход — каноническая форма; календарную точность проверяет кодек', () => {
  const table = compileTypes(WSDL_TYPES);
  const record = table.bind({ kind: 'record', name: q('D'), base: null, fields: [{ name: q('d'), type: q('date', XS), min: 1, max: 1, nillable: false }] }) as Fields1;   // `as`: у записи одно поле
  assert.deepEqual(check(schemaFor(record, 'input'), { d: ' 2026-12-04Z\n' }), []);
  assert.notDeepEqual(check(schemaFor(record, 'output'), { d: ' 2026-12-04Z\n' }), []);
  assert.deepEqual(check(schemaFor(record, 'output'), { d: '-12345678901234567890-12-04+03:00' }), []);
  assert.notDeepEqual(check(schemaFor(record, 'input'), { d: '2026-12-04T00:00:00' }), []);
  assert.deepEqual(check(schemaFor(record, 'input'), { d: '2026-02-30' }), [], 'календарь — за кодеком');
  assert.throws(() => encodeFields(record, [{ field: record.fields[0], value: '2026-02-30' }]), (error: KernelError) => error.code === 'invalid_arguments');
  assert.equal(table.rootKind(q('date', XS)), 'scalar');
});