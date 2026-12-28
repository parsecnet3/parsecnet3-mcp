// dependentRequired (JSON Schema 2020-12) в проектном валидаторе: действует только в схемах с этим словом.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validate, describeErrors, assertValidSchema } from '../src/schema.ts';
import type { SchemaNode } from '../src/schema.ts';

const pairSchema: SchemaNode = {
  type: 'object',
  properties: { id: { type: 'string' }, a: { type: 'string' }, b: { type: 'string' } },
  required: ['id'],
  additionalProperties: false,
  dependentRequired: { a: ['b'], b: ['a'] },
};
const plain = { ...pairSchema };
delete plain.dependentRequired;
const codes = (schema: SchemaNode, value: unknown) => validate(schema, value).map((e) => `${e.path}:${e.code}`);

test('dependentRequired: двусторонняя зависимость присутствия — обычный и полный объект проходят, одиночные поля отклоняются', () => {
  assert.deepEqual(codes(pairSchema, { id: 'x' }), []);
  assert.deepEqual(codes(pairSchema, { id: 'x', a: '1', b: '2' }), []);
  assert.deepEqual(codes(pairSchema, { id: 'x', a: '1' }), ['$.b:dependentRequired']);
  assert.deepEqual(codes(pairSchema, { id: 'x', b: '2' }), ['$.a:dependentRequired']);
  // Присутствие — наличие собственного ключа: пустая строка и null-подобные значения тоже «присутствуют».
  assert.deepEqual(codes(pairSchema, { id: 'x', a: '' }), ['$.b:dependentRequired']);
  assert.deepEqual(codes(pairSchema, { id: 'x', a: '', b: '' }), []);
});

test('dependentRequired: считаются только собственные поля, __proto__ и унаследованные ключи не удовлетворяют зависимость', () => {
  const inherited = Object.create({ b: '2' });
  Object.assign(inherited, { id: 'x', a: '1' });
  assert.deepEqual(codes(pairSchema, inherited), ['$.b:dependentRequired']);
  const proto = JSON.parse('{"id":"x","a":"1","__proto__":{"b":"2"}}');
  assert.deepEqual(codes(pairSchema, proto).sort(), ['$.b:dependentRequired', '$:additionalProperty'].sort());
  const s: SchemaNode = { type: 'object', properties: { toString: { type: 'string' } satisfies SchemaNode, v: { type: 'string' } }, dependentRequired: { v: ['toString'] } };
  assert.deepEqual(codes(s, { v: '1' }), ['$.toString:dependentRequired'], 'toString как имя поля — не унаследованный метод');
});

test('dependentRequired: без слова поведение прежнее; слово не действует на не-объекты и вложенные схемы без него', () => {
  assert.deepEqual(codes(plain, { id: 'x', a: '1' }), []);
  assert.deepEqual(codes(plain, { id: 'x', b: '2' }), []);
  assert.deepEqual(codes(pairSchema, null), ['$:type']);
  assert.deepEqual(codes(pairSchema, 'a'), ['$:type']);
  const nested: SchemaNode = { type: 'object', properties: { item: pairSchema, other: plain }, additionalProperties: false };
  assert.deepEqual(codes(nested, { item: { id: 'x' }, other: { id: 'y', a: '1' } }), []);
  assert.deepEqual(codes(nested, { item: { id: 'x', a: '1' }, other: { id: 'y', a: '1' } }), ['$.item.b:dependentRequired']);
  const listed: SchemaNode = { type: 'array', items: pairSchema };
  assert.deepEqual(codes(listed, [{ id: 'x' }, { id: 'y', b: '2' }]), ['$[1].a:dependentRequired']);
});

test('dependentRequired: ошибки не содержат значений данных и имён неизвестных полей', () => {
  const tag = 'SYNTHETIC_NORETURN_77';
  const text = describeErrors(validate(pairSchema, { id: tag, a: tag, [tag]: tag }));
  assert.ok(text.length > 0);
  assert.equal(text.includes(tag), false);
  assert.match(describeErrors(validate(pairSchema, { id: tag, a: tag })), /вместе с зависимым полем/);
});

test('assertValidSchema: словарь зависимостей — объект со ссылками на объявленные свойства и массивы уникальных строк', () => {
  assert.equal(assertValidSchema(pairSchema), true);
  assert.equal(assertValidSchema({ type: 'object', properties: { a: {}, b: {} }, dependentRequired: { a: [] } }), true);
  const bad = (dependentRequired: unknown, properties: unknown = { a: {}, b: {} }, pattern?: RegExp) => assert.throws(
    () => assertValidSchema({ type: 'object', properties, dependentRequired }), pattern ?? /dependentRequired/);
  bad(null);
  bad([]);
  bad('a');
  bad(1);
  bad({ a: 'b' });
  bad({ a: null });
  bad({ a: { b: true } });
  bad({ a: ['b', 'b'] });
  bad({ a: [1] });
  bad({ a: [null] });
  bad({ a: [['b']] });
  bad({ c: ['a'] });            // ключ не объявлен
  bad({ a: ['c'] });            // ссылка не объявлена
  bad({ __proto__x: ['a'] });
  bad({ toString: ['a'] });     // унаследованное имя не считается объявленным
  bad({ a: ['toString'] });
  assert.throws(() => assertValidSchema({ type: 'object', dependentRequired: { a: ['b'] } }), /dependentRequired/, 'без properties ссылаться не на что');
  assert.throws(() => assertValidSchema({ type: 'object', properties: { a: {} }, dependentRequired: { a: ['b'] } }), /dependentRequired/);
  // Прежние правила проверки схемы не изменились.
  assert.throws(() => assertValidSchema({ type: 'object', foo: 1 }), /unknown keyword/);
  assert.throws(() => assertValidSchema({ type: 'object', dependentRequire: {} }), /unknown keyword/);
  assert.throws(() => assertValidSchema({ type: 'object', required: ['x'], properties: {} }), /required/);
});
