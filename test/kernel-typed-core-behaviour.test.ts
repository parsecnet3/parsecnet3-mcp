// Behaviour of the typed kernel core (shared, errors, limits) on non-standard input: the typing slice must not change what the untyped modules did. Each case below is a place where an
// earlier typed form differed from the `.mjs` original (a length check after `map`, an optional chaining that swallowed a TypeError, a second read of a getter).
import assert from 'node:assert/strict';
import test from 'node:test';
import { KernelError, LaunchRefusal, TransportFailure, toToolFailure } from '../src/kernel/errors.ts';
import { resolveBudgets } from '../src/kernel/limits.ts';
import { outcomeBeforeSend } from '../src/kernel/shared.ts';

const FOREIGN = new Error('foreign');
/** A launch refusal for the `timeout-ms` flag: the only thing `resolveBudgets` may throw for a malformed triple. */
const refusedTimeout = (error: unknown): boolean => error instanceof LaunchRefusal && error.code === 'invalid_value' && error.flag === 'timeout-ms';

test('timeout-ms: неверная длина тройки отвергается ДО чтения элементов и до вызова map — геттер элемента и собственный map массива не обходят проверку', () => {
  // Один элемент с геттером: прежний код отвергал по длине и геттер не читал; не должно прийти чужое исключение.
  const getter: number[] = [0];
  Object.defineProperty(getter, 0, { get() { throw FOREIGN; } });
  assert.throws(() => resolveBudgets({ 'timeout-ms': getter }), refusedTimeout);
  // Два элемента и собственный map, который возвращает три допустимых числа: длина массива — 2, значит отказ (прежний код map не вызывал).
  const own: number[] = [1, 2];
  let called = 0;
  Object.defineProperty(own, 'map', { value: () => { called += 1; return [1, 2, 3]; } });
  assert.throws(() => resolveBudgets({ 'timeout-ms': own }), refusedTimeout);
  assert.equal(called, 0, 'map не вызывался');
  // Четыре элемента, последний — геттер: отказ по длине, элементы не читаются.
  const four: number[] = [1, 2, 3, 0];
  Object.defineProperty(four, 3, { get() { throw FOREIGN; } });
  assert.throws(() => resolveBudgets({ 'timeout-ms': four }), refusedTimeout);
  // Контроль: настоящая тройка и строка CLI проходят, как прежде.
  assert.deepEqual(resolveBudgets({ 'timeout-ms': [1, 2, 3] })['timeout-ms'], [1, 2, 3]);
  assert.deepEqual(resolveBudgets({ 'timeout-ms': '4,5,6' })['timeout-ms'], [4, 5, 6]);
  assert.throws(() => resolveBudgets({ 'timeout-ms': '4,5' }), refusedTimeout);
  assert.throws(() => resolveBudgets({ 'timeout-ms': [1, 2, 'x'] }), refusedTimeout);
});

test('конструкторы ошибок без аргумента ведут себя как в исходном коде: не бросают при разборе параметра, поля остаются undefined', () => {
  // Публичная сигнатура требует init (проверяется на этапе компиляции: test/helpers/kernel-contract-conformance.ts); нетипизированный вызов идёт через Reflect.
  const kernel: unknown = Reflect.construct(KernelError, []);
  assert.ok(kernel instanceof KernelError);
  assert.deepEqual([kernel.name, kernel.message, kernel.code, kernel.phase, kernel.outcome, kernel.closeState], ['KernelError', 'Внутренняя ошибка ядра.', undefined, undefined, undefined, undefined]);
  assert.deepEqual(Object.keys(kernel), ['name', 'code', 'phase', 'outcome', 'closeState']);
  assert.equal(Object.hasOwn(kernel, 'limit') || Object.hasOwn(kernel, 'reason'), false);
  const transport: unknown = Reflect.construct(TransportFailure, []);
  assert.ok(transport instanceof TransportFailure);
  assert.deepEqual([transport.name, transport.message, transport.code, transport.delivery], ['TransportFailure', 'Внутренняя ошибка ядра.', undefined, undefined]);
  assert.deepEqual(Object.keys(transport), ['name', 'code', 'phase', 'outcome', 'closeState', 'delivery']);
  const launch: unknown = Reflect.construct(LaunchRefusal, []);
  assert.ok(launch instanceof LaunchRefusal);
  assert.deepEqual([launch.name, launch.message, launch.code], ['LaunchRefusal', 'invalid_value', undefined]);
  assert.deepEqual(Object.keys(launch), ['name', 'code']);
});

test('outcomeBeforeSend: разреженный refs из одного элемента бросает TypeError при обращении к элементу, как в исходном коде (не «null»)', () => {
  assert.throws(() => outcomeBeforeSend({ effect: 'read', sessionClass: 'S2', refs: new Array(1) }), TypeError);
  // Контроль: без refs, с пустым refs и с классом сеанса S1 разреженность не достигается.
  assert.equal(outcomeBeforeSend({ effect: 'read', sessionClass: 'S2', refs: [] }), null);
  assert.equal(outcomeBeforeSend({ effect: 'write', sessionClass: 'S2', refs: [] }), 'not_sent');
  assert.equal(outcomeBeforeSend({ effect: 'read', sessionClass: 'S1', refs: new Array(1) }), null);
});

test('toToolFailure: reason читается один раз; значение вне списка причин не выдаётся, даже если свойство-геттер отдаёт при втором чтении другое', () => {
  const init = { code: 'invalid_arguments', phase: 'validate', outcome: 'not_sent', closeState: 'not_attempted' } as const;
  const failureReason = (reasons: readonly string[]): { reads: number; reason: unknown; message: unknown } => {
    const error = new KernelError(init);
    let reads = 0;
    Object.defineProperty(error, 'reason', { get() { reads += 1; return reasons[Math.min(reads - 1, reasons.length - 1)]; }, enumerable: true });
    const body = toToolFailure(error).structuredContent.error;
    return { reads, reason: Reflect.get(body, 'reason'), message: body.message };
  };
  // Первое чтение — допустимое, второе — вне списка: наружу идёт допустимое, чтение одно.
  const listedThenOther = failureReason(['omit_field', 'not_in_the_list']);
  assert.deepEqual([listedThenOther.reads, listedThenOther.reason], [1, 'omit_field']);
  // Первое чтение — вне списка, второе — допустимое: причины нет вовсе, сообщение — базовое.
  const otherThenListed = failureReason(['not_in_the_list', 'omit_field']);
  assert.deepEqual([otherThenListed.reads, otherThenListed.reason], [1, undefined]);
  assert.equal(otherThenListed.message, new KernelError(init).message);
  // Обычное свойство: публичная причина и сообщение прежние.
  const plain = toToolFailure(new KernelError({ ...init, reason: 'omit_field' })).structuredContent.error;
  assert.deepEqual([plain.code, Reflect.get(plain, 'reason')], ['invalid_arguments', 'omit_field']);
  assert.equal(plain.message, new KernelError({ ...init, reason: 'omit_field' }).message);
  const none = toToolFailure(new KernelError(init)).structuredContent.error;
  assert.equal(Object.hasOwn(none, 'reason'), false);
});
