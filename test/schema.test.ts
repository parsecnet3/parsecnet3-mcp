import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validate, describeErrors, assertValidSchema } from '../src/schema.ts';
import type { SchemaNode } from '../src/schema.ts';

const schema: SchemaNode = {
  type: 'object',
  properties: {
    name: { type: 'string', minLength: 1, maxLength: 5, pattern: '^[a-z]+$' },
    n: { type: 'integer', minimum: 1, maximum: 10 },
    kind: { type: 'string', enum: ['a', 'b'] },
    list: { type: 'array', items: { type: 'integer' }, maxItems: 2 },
  },
  required: ['name'],
  additionalProperties: false,
};

test('validate: корректное значение', () => {
  assert.deepEqual(validate(schema, { name: 'abc', n: 3, kind: 'a', list: [1, 2] }), []);
});

test('validate: типы, границы, enum, pattern, required, лишние поля', () => {
  const bad = (v: unknown) => validate(schema, v).map((e) => e.code);
  assert.deepEqual(bad({}), ['required']);
  assert.deepEqual(bad({ name: 5 }), ['type']);
  assert.deepEqual(bad({ name: '' }), ['minLength', 'pattern']);
  assert.deepEqual(bad({ name: 'abcdefg' }), ['maxLength']);
  assert.deepEqual(bad({ name: 'AB' }), ['pattern']);
  assert.deepEqual(bad({ name: 'a', n: 0 }), ['minimum']);
  assert.deepEqual(bad({ name: 'a', n: 11 }), ['maximum']);
  assert.deepEqual(bad({ name: 'a', n: 1.5 }), ['type']);
  assert.deepEqual(bad({ name: 'a', n: Number.MAX_SAFE_INTEGER + 2 }), ['type', 'maximum'].slice(0, 1));
  assert.deepEqual(bad({ name: 'a', kind: 'c' }), ['enum']);
  assert.deepEqual(bad({ name: 'a', list: [1, 2, 3] }), ['maxItems']);
  assert.deepEqual(bad({ name: 'a', list: ['x'] }), ['type']);
  assert.deepEqual(bad({ name: 'a', extra: 1 }), ['additionalProperty']);
  assert.deepEqual(bad(null), ['type']);
  assert.deepEqual(bad([]), ['type']);
});

test('validate: __proto__ как ключ данных не обходит additionalProperties', () => {
  const v = JSON.parse('{"name":"a","__proto__":{"x":1}}');
  assert.deepEqual(validate(schema, v).map((e) => e.code), ['additionalProperty']);
});

test('validate: minProperties/maxProperties', () => {
  const s: SchemaNode = { type: 'object', properties: { a: { type: 'integer' }, b: { type: 'integer' } }, additionalProperties: false, minProperties: 1, maxProperties: 1 };
  assert.equal(validate(s, {}).length, 1);
  assert.equal(validate(s, { a: 1, b: 2 }).length, 1);
  assert.equal(validate(s, { a: 1 }).length, 0);
});

test('describeErrors: значения аргументов и имена неизвестных полей не отражаются', () => {
  const tag = 'SYNTHETIC_NORETURN_42';
  const text = describeErrors(validate(schema, { name: tag, [tag]: tag, kind: tag }));
  assert.ok(text.length > 0);
  assert.equal(text.includes(tag), false);
  assert.ok(text.split(';').length <= 5);
});

test('validate: minLength/maxLength считаются в кодовых точках Unicode, а не в единицах UTF-16', () => {
  const s: SchemaNode = { type: 'string', minLength: 2, maxLength: 3 };
  const ok = (v: unknown) => assert.deepEqual(validate(s, v), [], JSON.stringify(v));
  const err = (v: unknown, code: string) => assert.deepEqual(validate(s, v).map((e) => e.code), [code], JSON.stringify(v));
  ok('😀😀'); // 2 кодовые точки, 4 единицы UTF-16 (раньше maxLength=3 отвергал)
  ok('😀😀😀'); // 3 точки, 6 единиц
  ok('я😀');
  err('😀😀😀😀', 'maxLength');
  err('😀', 'minLength'); // 1 точка, 2 единицы (раньше minLength=2 пропускал)
  err('', 'minLength');
  err('a', 'minLength');
  ok('\ud800a'); // одиночный суррогат считается как одна точка
  err('\ud800', 'minLength');
  const q: SchemaNode = { type: 'string', minLength: 1, maxLength: 64 };
  assert.deepEqual(validate(q, '😀'.repeat(64)), []);
  assert.deepEqual(validate(q, '😀'.repeat(65)).map((e) => e.code), ['maxLength']);
});

test('assertValidSchema: принимает корректную и отвергает некорректные схемы', () => {
  assert.ok(assertValidSchema(schema));
  assert.throws(() => assertValidSchema({ type: 'object', foo: 1 }), /unknown keyword/);
  assert.throws(() => assertValidSchema({ type: 'bogus' }), /bad type/);
  assert.throws(() => assertValidSchema({ type: 'object', required: ['x'], properties: {} }), /required/);
  assert.throws(() => assertValidSchema({ type: 'string', pattern: '(' }));
  assert.throws(() => assertValidSchema({ type: 'string', minLength: -1 }), /minLength/);
  assert.throws(() => assertValidSchema({ enum: [] }), /enum/);
  assert.throws(() => assertValidSchema(null), /not an object/);
});
