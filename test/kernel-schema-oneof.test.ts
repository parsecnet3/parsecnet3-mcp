// Схемный валидатор: oneOf всегда считает число прошедших ветвей; выбор по $type — только после доказательства (закрытые объекты, уникальные обязательные const, закрытая базовая ветвь);
// пробные ветви без накопления проблем; шаги общие (в том числе required); глубина равенства; итеративные $ref и поиск циклов; неблокирующие уточнения.
import assert from 'node:assert/strict';
import test from 'node:test';
import type { Issue, JsonObject, ValidationBudget } from '../contracts/kernel.d.mts';
import { assertSchema, validateJson } from '../src/kernel/schema.ts';

type Chain = { $ref: string; $defs: { [name: string]: JsonObject } };
/** Список проблем, у которого последний элемент (`at(-1)`) в этих проверках всегда есть: тест читает его после отказа по бюджету. */
interface IssueList extends ReadonlyArray<Issue> { at(index: number): Issue }

const BUDGET = { maxIssues: 20, maxDepth: 32, maxSteps: 100000 };
// `as`: `at(-1)` в проверках бюджета всегда находит проблему (список не пуст); у массива по типу результат `Issue | undefined`.
const check = (schema: JsonObject, value: unknown, budget: ValidationBudget = BUDGET) => validateJson(schema, value, budget) as IssueList;
const codes = (issues: readonly Issue[]) => issues.map((issue) => `${issue.path}:${issue.code}`);

test('открытая ветвь {} + const "A": $type "A" проходит ДВЕ ветви — one_of_many; $type "B" — ровно одну', () => {
  const schema = { oneOf: [
    { type: 'object', properties: { $type: { const: 'A' } }, required: ['$type'], additionalProperties: false },
    { type: 'object' },
  ] };
  assert.deepEqual(codes(check(schema, { $type: 'A' })), [':one_of_many'], 'ветвь A и открытая ветвь — две');
  assert.deepEqual(check(schema, { $type: 'B' }), [], 'только открытая ветвь');
  const untyped = { oneOf: [{ properties: { $type: { const: 'A' } }, required: ['$type'] }, {}] };
  assert.deepEqual(codes(check(untyped, { $type: 'A' })), [':one_of_many']);
  const openTagged = { oneOf: [{ type: 'object', properties: { $type: { const: 'A' } }, required: ['$type'] }, { type: 'object', properties: { $type: { const: 'B' } }, required: ['$type'], additionalProperties: false }] };
  assert.deepEqual(codes(check(openTagged, { $type: 'A', x: 1 })), [], 'ветвь A открыта (additionalProperties не false): доказательства нет, считаются прошедшие ветви');
  assert.deepEqual(codes(check(openTagged, { $type: 'C' })), [':one_of_none']);
});

test('доказанный дискриминатор (закрытые объекты, уникальные обязательные const, одна закрытая базовая ветвь) даёт точные проблемы; нарушение любого условия — обычный подсчёт', () => {
  const closed = (extra: JsonObject) => ({ type: 'object', additionalProperties: false, ...extra });
  const base = closed({ properties: { X: { type: 'string' } }, required: ['X'] });
  const d = (name: string) => closed({ properties: { $type: { const: name }, X: { type: 'string' } }, required: ['$type', 'X'] });
  const proven = { oneOf: [base, d('D1'), d('D2')] };
  assert.deepEqual(codes(check(proven, { $type: 'D1' })), ['/X:required']);
  assert.deepEqual(codes(check(proven, { $type: 'Nope' })), [':unknown_discriminator']);
  assert.deepEqual(codes(check(proven, { X: 'a' })), []);
  for (const broken of [
    { oneOf: [base, base, d('D1')] }, { oneOf: [base, d('D1'), d('D1')] }, { oneOf: [base, d('D1'), { ...d('D2'), required: ['X'] }] }, { oneOf: [base, d('D1'), { type: 'object', properties: { $type: { const: 'D2' } }, required: ['$type'] }] },
    { oneOf: [base, d('D1'), { properties: { $type: { const: 'D2' } }, required: ['$type'], additionalProperties: false }] }, { oneOf: [base, d('D1'), { ...d('D2'), properties: { $type: { enum: ['D2'] }, X: { type: 'string' } } }] },
  ]) assert.deepEqual(codes(check(broken, { $type: 'D1' })).includes('/X:required'), false, 'без доказательства подробной диагностики ветви нет');
  assert.deepEqual(codes(check({ oneOf: [base, d('D1'), 5 === 5 ? { $ref: '#/$defs/D2' } : {}], $defs: { D2: d('D2') } }, { $type: 'D2', X: 'x' })), [], 'ветви по $ref тоже доказываются');
});

test('пробные ветви не накапливают проблемы — признак несовпадения прекращает пробу на первом отказе (шаги и лимит проблем не тратятся на подробности)', () => {
  const branch = { type: 'array', items: { type: 'string' } };
  const schema = { oneOf: [branch, branch, branch, { type: 'object' }] };
  const value = Array(5000).fill(1);
  const result = check(schema, value, { maxIssues: 2, maxDepth: 8, maxSteps: 400 });
  assert.deepEqual(codes(result), [':one_of_none'], 'проба каждой ветви остановлена на первом элементе; бюджет не исчерпан');
  assert.deepEqual(codes(check(schema, Array(5000).fill('s'), { maxIssues: 2, maxDepth: 8, maxSteps: 100000 })), [':one_of_many']);
});

test('шаги общие и включают перебор required: огромный required исчерпывает бюджет, а не завершается незаметно', () => {
  const required = Array.from({ length: 100000 }, (_, index) => `k${index}`);
  const result = check({ type: 'object', required }, {}, { maxIssues: 1000000, maxDepth: 8, maxSteps: 1000 });
  assert.equal(result.at(-1).code, 'budget_steps');
  const keys = Object.fromEntries(Array.from({ length: 5000 }, (_, index) => [`p${index}`, index]));
  assert.equal(check({ type: 'object', additionalProperties: false }, keys, { maxIssues: 5, maxDepth: 8, maxSteps: 1000 }).at(-1).code, 'budget_steps');
  const many = { oneOf: Array.from({ length: 200 }, (_, index) => ({ type: 'object', required: [`k${index}`, 'z'] })) };
  assert.equal(check(many, { z: 1 }, { maxIssues: 5, maxDepth: 8, maxSteps: 150 }).at(-1).code, 'budget_steps', 'общий счётчик на пробные ветви и их required');
});

test('глубина рекурсивного равенства const/enum ограничена бюджетом; цепочки $ref разрешаются итеративно с ограничением длины', () => {
  let nested: JsonObject = { v: 1 };
  for (let i = 0; i < 40; i += 1) nested = { n: nested };
  assert.deepEqual(check({ const: nested }, nested, { maxIssues: 5, maxDepth: 64, maxSteps: 100000 }), []);
  assert.equal(check({ const: nested }, nested, { maxIssues: 5, maxDepth: 8, maxSteps: 100000 }).at(-1).code, 'budget_depth');
  assert.equal(check({ enum: [nested] }, nested, { maxIssues: 5, maxDepth: 8, maxSteps: 100000 }).at(-1).code, 'budget_depth');
  const chain = (length: number): Chain => ({ $ref: '#/$defs/A0', $defs: { ...Object.fromEntries(Array.from({ length }, (_, i) => [`A${i}`, i === length - 1 ? { type: 'string' } : { $ref: `#/$defs/A${i + 1}` }])) } });
  assert.deepEqual(check(chain(30), 'x'), []);
  assert.deepEqual(codes(check(chain(30), 1)), [':type']);
  assert.equal(check(chain(100), 'x').at(-1).code, 'budget_depth', 'цепочка длиннее предела — штатный отказ');
  const long = chain(50000);
  assert.doesNotThrow(() => assertSchema(long), 'глубокая цепочка ссылок не исчерпывает стек при поиске циклов');
  assert.equal(check(long, 'x').at(-1).code, 'budget_depth');
  const cyclic = chain(50000);
  cyclic.$defs.A49999 = { $ref: '#/$defs/A0' };
  assert.throws(() => assertSchema(cyclic), TypeError, 'цикл в конце длинной цепочки найден итеративно');
});

test('неблокирующее: Date не равна {} в const/enum, не-JSON значения не совпадают в uniqueItems, длина строки считается без разворота, опасные pattern отклоняются', () => {
  assert.deepEqual(codes(check({ const: {} }, new Date(0))), [':const']);
  assert.deepEqual(codes(check({ enum: [{}] }, new Map())), [':enum']);
  assert.deepEqual(codes(check({ const: {} }, Object.create({ a: 1 }))), [':const']);
  assert.deepEqual(check({ const: {} }, {}), []);
  assert.deepEqual(check({ uniqueItems: true }, [new Date(0), new Date(0)]), [], 'не-JSON значения образов не совпадают');
  const started = performance.now();
  assert.deepEqual(check({ type: 'string', maxLength: 1000000 }, '😀'.repeat(1000000), { maxIssues: 3, maxDepth: 4, maxSteps: 100 }), []);
  assert.ok(performance.now() - started < 1000);
  assert.deepEqual(codes(check({ maxLength: 1 }, '😀😀')), [':max_length']);
  for (const pattern of ['(a+)+$', '(a|b*)*c', '(a{2,})+', '(?=a)b', '(?!a)b', '(?<=a)b', '(a)\\1', '(?<n>a)\\k<n>', '([a-z]+\\d*)*x']) assert.throws(() => assertSchema({ pattern }), TypeError, pattern);
  for (const pattern of ['^a+$', '^(?:[A-Za-z0-9+/]{4})*$', '^(0|[1-9][0-9]*)$', '^[ \\t]*[+-]?[0-9]+[ \\t]*$', '^(a|b)c$']) assert.doesNotThrow(() => assertSchema({ pattern }), pattern);
});

test('кеш проверенных схем — только по глубокой неизменяемости: изменяемая схема перепроверяется при каждом вызове', () => {
  const schema: { type: string; properties: { a: { [key: string]: string } } } = { type: 'object', properties: { a: { type: 'string' } } };
  Object.freeze(schema);
  assert.deepEqual(check(schema, { a: 'x' }), [], 'схема заморожена лишь поверхностно');
  schema.properties.a = { format: 'date' };
  assert.throws(() => check(schema, { a: 'x' }), TypeError, 'подмена вложенной подсхемы обнаружена');
});

test('равенство const/enum получает ТЕКУЩУЮ глубину — глубокая константа внутри свойства, а не только в корне', () => {
  let nested: JsonObject = { v: 1 };
  for (let i = 0; i < 8; i += 1) nested = { n: nested };
  const budget = (maxDepth: number) => ({ maxIssues: 5, maxDepth, maxSteps: 100000 });
  assert.deepEqual(check({ const: nested }, nested, budget(9)), [], 'в корне равенство начинается с глубины 0: достигает 9');
  assert.equal(check({ properties: { p: { const: nested } } }, { p: nested }, budget(9)).at(-1).code, 'budget_depth', 'внутри свойства — с глубины 1: достигает 10');
  assert.deepEqual(check({ properties: { p: { const: nested } } }, { p: nested }, budget(10)), []);
  assert.equal(check({ properties: { p: { enum: [nested] } } }, { p: nested }, budget(9)).at(-1).code, 'budget_depth');
  assert.equal(check({ properties: { a: { properties: { b: { const: nested } } } } }, { a: { b: nested } }, budget(10)).at(-1).code, 'budget_depth', 'на втором уровне вложенности — ещё глубже');
  assert.equal(check({ type: 'array', items: { const: nested } }, [nested], budget(9)).at(-1).code, 'budget_depth', 'элемент массива');
});