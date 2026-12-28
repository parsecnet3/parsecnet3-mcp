import assert from 'node:assert/strict';
import test from 'node:test';
import type { ExecutorDeps, Failure, FrameContext, Json, JsonObject, JsonSchema, Operation, RawBudgets, RefStore } from '../contracts/kernel.d.mts';
import { KernelError } from '../src/kernel/errors.ts';
import { resolveBudgets } from '../src/kernel/limits.ts';
import { makeExecutor } from '../src/kernel/operation-exec.ts';
import { validateJson } from '../src/kernel/schema.ts';
import { SYN_S1_BASE } from './helpers/synthetic-ops.ts';

const string = { type: 'string' };
const integer = { type: 'integer' };
const nilText = { type: ['string', 'null'] };
const obj = (properties: JsonObject, required: string[] = []) => ({ type: 'object', additionalProperties: false, properties, required });
const ref = (name: string) => ({ $ref: `#/$defs/${name}` });
const list = (items: Json) => ({ type: 'array', items });
const tagged = (tag: string, properties: JsonObject, required: string[] = []) => obj({ $type: { const: tag }, ...properties }, ['$type', ...required]);
const plain = obj({ caption: string, count: integer, optional: string });
const shape = {
  oneOf: [ref('Required'), ref('Optional'), ref('Nullable'), ref('Base')],
};
const defs = {
  Plain: plain,
  Shape: shape,
  Required: tagged('Required', { caption: string }, ['caption']),
  Optional: tagged('Optional', { caption: string, count: integer }),
  Nullable: tagged('Nullable', { caption: nilText }),
  Base: obj({ caption: string }),
};
const nested = (member: JsonObject = ref('Shape')) => ({ ...obj({ entry: member }, ['entry']), $defs: defs });
const direct = (member: JsonObject) => ({
  type: 'object', oneOf: [obj({ entry: member }, ['entry']), obj({ mcpCursor: string }, ['mcpCursor'])], $defs: defs,
});
const guard = new KernelError({ code: 'busy', phase: 'validate', outcome: 'not_sent', closeState: 'not_attempted' });
const normalError = { code: 'invalid_arguments', phase: 'validate', outcome: 'not_sent', closeState: 'not_attempted',
  message: 'Недопустимые аргументы инструмента.' };
const omitError = { ...normalError, reason: 'omit_field',
  message: 'Недопустимый аргумент: JSON null допустим только у nillable-полей; опустите поле.' };

// Реальный входной путь исполнителя операций. Проверка останавливается в check.input при принятом входе.
// Нет реального плана сеанса, построения запроса, допуска, постраничного чтения или транспорта.
async function validateInput(inputSchema: JsonSchema, args: unknown, { local = false, limits = {} }: { local?: boolean; limits?: RawBudgets } = {}) {
  let observed: unknown;
  let afterValidation = 0;
  const forbidden = () => { afterValidation += 1; throw new Error('left synthetic validation boundary'); };
  // Полные двойники зависимостей, хранилища ссылок и кадра: каждый метод за границей сценария бросает и считается в `afterValidation` (проверяется равенство нулю).
  const refs = {
    reserve: forbidden, prepare: forbidden, publish: forbidden, quarantine: forbidden, resolve: forbidden, knownKeyProofs: forbidden, protectedKeyProofs: forbidden,
    holdKeySlot: forbidden, retainKey: forbidden, releaseKeySlot: forbidden, keyForWire: forbidden, finish: forbidden, invalidate: forbidden, touch: forbidden,
  } satisfies RefStore;
  const frame = { measure: forbidden, fits: forbidden, fitsWorstCase: forbidden } satisfies FrameContext;
  const execute = makeExecutor({
    session: { prepare: forbidden, execute: forbidden }, refs, pager: { first: forbidden, next: forbidden, retained: forbidden }, admission: { enter: forbidden },
    budgets: resolveBudgets(limits), serviceMessages: 'hide', credentialReflection: 'exact', credentials: { username: 'SYNTH-OPERATOR', password: 'SYNTH-PASSWORD-9' },
  } satisfies ExecutorDeps);
  // Настоящая синтетическая операция: меняются только поля, которые читает проверка входа; остальное — из образца и до проверки не читается.
  const op: Operation = {
    ...SYN_S1_BASE, name: 'SyntheticInput', effect: 'write', sessionClass: 'S0', paging: local ? 'local' : 'none', inputSchema,
    check: { input(value) { observed = structuredClone(value); throw guard; } },
    buildRequest: forbidden,
  };
  const before = structuredClone(args);
  const result = await execute(op, args, frame);
  assert.equal(afterValidation, 0);
  assert.deepEqual(args, before);
  assert.equal(result.isError, true);
  assert.deepEqual(JSON.parse(result.content[0].text), result.structuredContent);
  return { error: (result.structuredContent as Failure).error, observed };   // `as`: проверено `isError`, ветвь — отказ
}
async function rejected(schema: JsonSchema, args: unknown, hint: boolean, options?: { local?: boolean; limits?: RawBudgets }) {
  const { error, observed } = await validateInput(schema, args, options);
  assert.equal(observed, undefined);
  assert.deepEqual(error, hint ? omitError : normalError);
}
async function accepted(schema: JsonSchema, args: unknown) {
  const { error, observed } = await validateInput(schema, args);
  assert.equal(error.code, 'busy'); // Наш ограничитель после входной валидации, не квитанция.
  assert.equal(Object.hasOwn(error, 'reason'), false);
  assert.deepEqual(observed, args);
}

test('обычное вложенное необязательное поле через ref сохраняет фиксированную подсказку', async () => {
  await rejected(nested(ref('Plain')), { entry: { caption: null } }, true);
});
test('выбранная непервая ветвь с тегом: необязательный вложенный null получает подсказку', async () => {
  const schema = nested();
  assert.deepEqual(validateJson(schema, { entry: { $type: 'Optional', caption: null } },
    { maxIssues: 16, maxDepth: 64, maxSteps: 1024 }), [{ path: '/entry/caption', code: 'type' }]);
  await rejected(schema, { entry: { $type: 'Optional', caption: null } }, true);
});
test('выбранная базовая ветвь без тега: необязательный вложенный null получает подсказку', async () => {
  await rejected(nested(), { entry: { caption: null } }, true);
});
test('обязательность определяется выбранной ветвью, не соседним вариантом', async () => {
  await rejected(nested(), { entry: { $type: 'Required', caption: null } }, false);
});
test('допустимый nil сохраняется, а пропуск не материализуется', async () => {
  await accepted(nested(), { entry: { $type: 'Nullable', caption: null } });
  await accepted(nested(), { entry: { $type: 'Optional' } });
});
test('null обязательного неполиморфного поля отвергнут без подсказки', async () => {
  await rejected(nested(obj({ caption: string }, ['caption'])), { entry: { caption: null } }, false);
});
test('позиция null в массиве не является опускаемым полем', async () => {
  await rejected(nested(list(string)), { entry: [null] }, false);
});
test('вложенное необязательное поле выбранной ветви внутри позиции массива получает подсказку', async () => {
  await rejected(nested(list(ref('Shape'))), { entry: [{ $type: 'Optional', caption: null }] }, true);
});
test('независимая соседняя ошибка исключает одиночную подсказку', async () => {
  await rejected(nested(ref('Plain')), { entry: { caption: null, count: 'synthetic wrong type' } }, false);
});
test('при двух ошибочных null нельзя подсказать опустить одно неопределённое поле', async () => {
  await rejected(nested(ref('Plain')), { entry: { caption: null, optional: null } }, false);
});
test('неизвестный тег не подставляет первую или базовую ветвь', async () => {
  await rejected(nested(), { entry: { $type: 'Unknown', caption: null } }, false);
});
test('у общего oneOf без применимого дискриминатора нет подсказки первой ветви', async () => {
  const schema = { oneOf: [obj({ caption: string }), obj({ caption: string }, ['caption'])] };
  await rejected(schema, { caption: null }, false);
});
test('без курсора ветвь продолжения исключена; подсказка идёт из выбранной ветви прямого ввода', async () => {
  await rejected(direct(ref('Shape')), { entry: { $type: 'Optional', caption: null } }, true, { local: true });
});
test('null курсора и прямой аргумент не дают заведомо неверной подсказки прямой ветви', async () => {
  await rejected(direct(ref('Plain')), { mcpCursor: null, entry: { caption: null } }, false, { local: true });
});
test('после исчерпания общего бюджета валидации подсказки нет', async () => {
  const schema = obj({ caption: string, items: list(integer) });
  const args = { caption: null, items: Array.from({ length: 1_100 }, () => 0) };
  const issues = validateJson(schema, args, { maxIssues: 16, maxDepth: 64, maxSteps: 1024 });
  assert.ok(issues.some(({ code }) => code === 'budget_steps'));
  await rejected(schema, args, false, { limits: { 'max-input-bytes': 1024 } });
});
test('соседнее ограничение композиции не позволяет советовать опустить обязательное поле', async () => {
  const schema = nested({ type: 'object', required: ['caption'], ...shape });
  await rejected(schema, { entry: { $type: 'Optional', caption: null } }, false);
});
test('не советуем опустить поле, если ограничение уникальности охватывает запись', async () => {
  await rejected(nested({ ...list(ref('Plain')), uniqueItems: true }), { entry: [{ caption: null }, {}] }, false);
});
const optionalRecord = { ...obj({ entry: ref('Shape') }), $defs: defs };
test('null опускаемой записи: доказанный союз закрытых объектов даёт подсказку, Issue прежний', async () => {
  const args = { entry: null };
  assert.deepEqual(validateJson(optionalRecord, args, { maxIssues: 16, maxDepth: 64, maxSteps: 1024 }),
    [{ path: '/entry', code: 'one_of_none' }]);
  await rejected(optionalRecord, args, true);
});
test('подсказка не относится к обязательной записи, динамическому полю или позиции массива', async () => {
  await rejected(nested(), { entry: null }, false);
  await rejected({ type: 'object', additionalProperties: ref('Shape'), $defs: defs }, { key: null }, false);
  await rejected(nested(list(ref('Shape'))), { entry: [null] }, false);
});
test('общие one_of_none и one_of_many и неизвестный тег не доказывают опускаемость записи', async () => {
  await rejected(obj({ entry: { oneOf: [string, integer] } }), { entry: null }, false);
  await rejected(obj({ entry: { oneOf: [nilText, { type: 'null' }] } }), { entry: null }, false);
  await rejected(optionalRecord, { entry: { $type: 'Unknown' } }, false);
  await rejected({ ...shape, $defs: defs }, null, false);
});
test('enum родителя может запретить пропуск поля даже при доказанном союзе записей', async () => {
  await rejected({ ...optionalRecord, enum: [{ entry: null }] }, { entry: null }, false);
});
test('uniqueItems родителя может запретить пропуск поля из записи в массиве', async () => {
  const schema = nested({ ...list(obj({ item: ref('Shape') })), uniqueItems: true });
  await rejected(schema, { entry: [{ item: null }, {}] }, false);
});
test('соседняя ошибка или исчерпание бюджета исключает подсказку для целой записи', async () => {
  const schema = { ...obj({ entry: ref('Shape'), list: list(integer) }), $defs: defs };
  await rejected(schema, { entry: null, list: ['wrong'] }, false);
  const args = { entry: null, list: Array.from({ length: 1_100 }, () => 0) };
  const issues = validateJson(schema, args, { maxIssues: 16, maxDepth: 64, maxSteps: 1024 });
  assert.deepEqual(issues[0], { path: '/entry', code: 'one_of_none' });
  assert.ok(issues.some(({ code }) => code === 'budget_steps'));
  await rejected(schema, args, false, { limits: { 'max-input-bytes': 1024 } });
});
test('nullable-запись принимает nil, а необязательная запись принимает пропуск и объект', async () => {
  await accepted({ ...obj({ entry: { oneOf: [ref('Shape'), { type: 'null' }] } }), $defs: defs }, { entry: null });
  await accepted(optionalRecord, {});
  await accepted(optionalRecord, { entry: {} });
});
