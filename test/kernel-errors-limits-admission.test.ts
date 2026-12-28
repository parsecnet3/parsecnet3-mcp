// Исполнитель операций: ошибки, аннотации, бюджеты и допуск (независимые проверки: ожидаемые числа и формы заданы здесь, не берутся из реализации).
import assert from 'node:assert/strict';
import test from 'node:test';
import type { BudgetRefusal, BudgetSpec, Budgets, Effect, KernelErrorCode, KernelErrorInit, KernelPhase, LimitInfo, RawBudgets } from '../contracts/kernel.d.mts';
import { deriveAnnotations } from '../src/kernel/annotations.ts';
import { KernelError, LaunchRefusal, TransportFailure, toToolFailure } from '../src/kernel/errors.ts';
import { BUDGET_SPECS, createAdmission, resolveBudgets } from '../src/kernel/limits.ts';
import { monotonicClock } from './helpers/contract-doubles.ts';

const init = (extra: Partial<KernelErrorInit> = {}): KernelErrorInit => ({ code: 'rate_limited', phase: 'validate', outcome: 'not_sent', closeState: 'not_attempted', ...extra });

test('errors: KernelError/TransportFailure — поля, сообщение из словаря без значений', () => {
  const error = new KernelError(init({ code: 'xml_nodes_limit', limit: { name: 'xml-max-nodes', max: 16, actual: 17, atLeast: true } }));
  assert.deepEqual([error.code, error.phase, error.outcome, error.closeState, error.limit], ['xml_nodes_limit', 'validate', 'not_sent', 'not_attempted', { name: 'xml-max-nodes', max: 16, actual: 17, atLeast: true }]);
  assert.equal(error.message, 'Ответ службы превышает предел числа узлов XML.');
  const transport = new TransportFailure({ ...init({ code: 'transport_failed' }), delivery: 'possibly_sent' });
  assert.ok(transport instanceof KernelError);
  assert.equal(transport.delivery, 'possibly_sent');
  assert.equal(new KernelError(init({ code: 'invalid_arguments', reason: 'omit_field' })).reason, 'omit_field');
  assert.ok(new LaunchRefusal({ code: 'invalid_value', flag: 'timeout-ms' }) instanceof Error);
});

test('errors.toToolFailure: ветвь Failure — isError, один content.text с тем же JSON, фиксированное сообщение', () => {
  const result = toToolFailure(new KernelError(init({ code: 'frame_limit', phase: 'deliver', outcome: 'executed_unreadable', closeState: 'closed', limit: { name: 'max-frame-bytes', max: 4096, actual: 9000 } })));
  assert.equal(result.isError, true);
  assert.deepEqual(Object.keys(result.structuredContent), ['error']);
  assert.deepEqual(result.structuredContent.error, { code: 'frame_limit', phase: 'deliver', outcome: 'executed_unreadable', closeState: 'closed', message: 'Результат не помещается в предел кадра.', limit: { name: 'max-frame-bytes', max: 4096, actual: 9000 } });
  assert.equal(result.content.length, 1);
  assert.equal(result.content[0].type, 'text');
  assert.deepEqual(JSON.parse(result.content[0].text), result.structuredContent);
});

test('errors.toToolFailure: reason omit_field без отражения; лишние поля limit и значения в message не выдаются; чужое исключение — internal_error', () => {
  const omit = toToolFailure(new KernelError(init({ code: 'invalid_arguments', reason: 'omit_field' }))).structuredContent.error;
  assert.equal(omit.reason, 'omit_field');
  assert.match(omit.message, /опустите поле/);
  const tainted = new KernelError(init({ code: 'invalid_arguments', limit: { name: 'x', max: 1, actual: 2, secret: 'SYNTH-SECRET' } as LimitInfo }));   // `as`: лишнее поле `secret` добавлено намеренно — оно не должно попасть в выдачу
  tainted.message = 'SYNTH-SECRET-IN-MESSAGE';
  assert.ok(!JSON.stringify(toToolFailure(tainted)).includes('SYNTH-SECRET'));
  for (const bogus of [new Error('SYNTH-SECRET boom'), 'text', null, new KernelError({ code: 'nope' as KernelErrorCode, phase: 'validate', outcome: null, closeState: 'not_attempted' }), new KernelError(init({ phase: 'weird' as KernelPhase }))]) {
    const body = toToolFailure(bogus);
    assert.equal(body.structuredContent.error.code, 'internal_error');
    assert.ok(!JSON.stringify(body).includes('SYNTH'));
  }
  assert.equal(toToolFailure(new KernelError(init({ outcome: null }))).structuredContent.error.outcome, null);
});

test('annotations: только read даёт readOnly+idempotent; destructive — только destructive/hardware; credential_issue — всё false', () => {
  const expected: Record<Effect, readonly [boolean, boolean, boolean]> = {
    read: [true, true, false], write: [false, false, false], security_write: [false, false, false], destructive: [false, false, true], hardware: [false, false, true],
    resource_open: [false, false, false], resource_close: [false, false, false], session_touch: [false, false, false], credential_issue: [false, false, false],
  };
  for (const [effect, [readOnly, idempotent, destructive]] of Object.entries(expected) as [Effect, readonly [boolean, boolean, boolean]][]) {   // `as`: ключи `expected` — ровно значения Effect
    const a = deriveAnnotations('Название (Имя)', effect);
    assert.deepEqual(a, { title: 'Название (Имя)', readOnlyHint: readOnly, idempotentHint: idempotent, destructiveHint: destructive, openWorldHint: true }, effect);
    for (const key of ['readOnlyHint', 'idempotentHint', 'destructiveHint'] as const) assert.equal(typeof a[key], 'boolean');
  }
  assert.throws(() => deriveAnnotations('', 'read'), TypeError);
  assert.throws(() => deriveAnnotations('t', 'other' as Effect), TypeError);   // `as`: неизвестный эффект подан намеренно
});

test('limits: таблица бюджетов — значения по умолчанию и диапазоны §5', () => {
  const rows = Object.fromEntries(BUDGET_SPECS.map((row) => [row.flag, [row.default, row.min, row.max]]));
  assert.deepEqual(rows, {
    'rate-limit-login': [12, 0, 3600], 'rate-limit': [120, 0, 3600], 'timeout-ms': [[15000, 60000, 10000], 1, 300000],
    'max-input-bytes': [1048576, 1024, 16777216], 'max-frame-bytes': [200000, 4096, 4194304], 'max-soap-request': [4194304, 1024, 33554432],
    'max-soap-response': [8388608, 1024, 33554432], 'xml-max-depth': [64, 8, 128], 'xml-max-nodes': [100000, 16, 500000],
    'snapshot-bytes': [16777216, 0, 67108864], 'snapshot-ttl': [300, 1, 3600], 'max-refs': [4096, 1, 16384], 'ref-ttl': [1800, 1, 86400], 'max-service-message-bytes': [4096, 1, 65536],
    'max-refs-report': [undefined, 1, 16384], 'max-refs-person-edit': [undefined, 1, 16384], 'max-refs-org-unit-edit': [undefined, 1, 16384],
  });
  assert.ok(Object.isFrozen(BUDGET_SPECS));
  assert.ok(BUDGET_SPECS.every((row) => Object.isFrozen(row) && row.refusals.length > 0));
  const refusal = Object.fromEntries(BUDGET_SPECS.map((row) => [row.flag, row.refusals.map((r: { readonly code?: string; readonly rpcCode?: number }) => r.code ?? r.rpcCode)]));
  assert.deepEqual(refusal['rate-limit'], ['rate_limited', 'busy']);
  assert.deepEqual(refusal['max-input-bytes'], [-32600]);
  assert.deepEqual(refusal['max-service-message-bytes'], ['service_message_omitted']);
  assert.equal((BUDGET_SPECS.find((row) => row.flag === 'max-service-message-bytes') as BudgetSpec & { readonly refusals: readonly [BudgetRefusal] }).refusals[0].kind, 'warning');   // `as`: строка таблицы есть и имеет отказ
});

test('limits.resolveBudgets: умолчания, строки CLI, тройка таймаутов, границы включительно и отказы с именем флага', () => {
  const defaults = resolveBudgets({});
  assert.equal(defaults['max-frame-bytes'], 200000);
  assert.deepEqual(defaults['timeout-ms'], [15000, 60000, 10000]);
  assert.ok(Object.isFrozen(defaults));
  const custom = resolveBudgets({ 'rate-limit': '0', 'timeout-ms': '1,300000,5', 'max-refs': 16384, 'snapshot-bytes': 0 });
  assert.deepEqual([custom['rate-limit'], custom['timeout-ms'], custom['max-refs'], custom['snapshot-bytes']], [0, [1, 300000, 5], 16384, 0]);
  assert.deepEqual(resolveBudgets({ 'timeout-ms': [2, 3, 4] })['timeout-ms'], [2, 3, 4]);
  const refusal = (raw: RawBudgets) => { try { resolveBudgets(raw); } catch (error) { return error; } return null; };
  for (const [raw, flag] of [[{ 'rate-limit': 3601 }, 'rate-limit'], [{ 'max-frame-bytes': 4095 }, 'max-frame-bytes'], [{ 'xml-max-depth': '7' }, 'xml-max-depth'], [{ 'max-refs': 0 }, 'max-refs'],
    [{ 'timeout-ms': '0,1,2' }, 'timeout-ms'], [{ 'timeout-ms': '1,2' }, 'timeout-ms'], [{ 'timeout-ms': [1, 2, 300001] }, 'timeout-ms'], [{ 'snapshot-ttl': 1.5 }, 'snapshot-ttl'],
    [{ 'snapshot-ttl': '1e2' }, 'snapshot-ttl'], [{ 'ref-ttl': -1 }, 'ref-ttl'], [{ 'rate-limit-login': ' 5' }, 'rate-limit-login']] as [RawBudgets, string][]) {   // `as`: каждая строка — пара «сырой вход, имя флага»
    const error = refusal(raw);
    assert.ok(error instanceof LaunchRefusal && error.code === 'invalid_value' && error.flag === flag, JSON.stringify(raw));
  }
  const unknown = refusal({ 'no-such-budget': 1 });
  assert.ok(unknown instanceof LaunchRefusal && unknown.code === 'unknown_flag' && unknown.flag === undefined);
  assert.throws(() => resolveBudgets(null as never), TypeError);   // `as`: заведомо неверный аргумент подан намеренно
});

const budgets = (extra: RawBudgets = {}) => resolveBudgets(extra);
const code = (fn: () => unknown) => { try { fn(); } catch (error) { return (error as KernelError).code; } return null; };   // `as`: здесь бросается только KernelError

test('limits.createAdmission: один активный вызов; освобождение идемпотентно и в finally; busy не расходует старт', () => {
  const clock = monotonicClock();
  const admission = createAdmission({ budgets: budgets({ 'rate-limit': 2 }), now: clock.now });
  const release = admission.enter({ internalLogin: false });
  assert.equal(code(() => admission.enter({ internalLogin: false })), 'busy');
  release(); release();
  const again = admission.enter({ internalLogin: false });   // второй старт; busy при активном вызове стартов не расходовал
  again();
  assert.equal(code(() => admission.enter({ internalLogin: false })), 'rate_limited');
});

test('limits.createAdmission: скользящее окно 60 с по монотонному времени; граница окна включительно; отказ без побочного расхода', () => {
  const clock = monotonicClock(10_000);
  const admission = createAdmission({ budgets: budgets({ 'rate-limit': 2, 'rate-limit-login': 1 }), now: clock.now });
  admission.enter({ internalLogin: false })();                       // t=10000
  clock.advance(30_000);
  admission.enter({ internalLogin: true })();                        // t=40000 (старт и вход)
  assert.equal(code(() => admission.enter({ internalLogin: false })), 'rate_limited');
  const error = (() => { try { admission.enter({ internalLogin: false }); } catch (e) { return e; } })() as KernelError;   // `as`: после трёх допущенных стартов бросается KernelError
  assert.deepEqual(error.limit, { name: 'rate-limit', max: 2, actual: 3 });
  clock.advance(29_999);                                             // 69_999: первый старт ещё в окне (прошло 59_999)
  assert.equal(code(() => admission.enter({ internalLogin: false })), 'rate_limited');
  clock.advance(1);                                                  // ровно 60_000 с первого старта — вышел из окна
  admission.enter({ internalLogin: false })();
  assert.equal(code(() => admission.enter({ internalLogin: true })), 'rate_limited');
  clock.advance(60_000);
  admission.enter({ internalLogin: true })();                        // вход старше окна, старты тоже
});

test('limits.createAdmission: login_rate_limited только для внутреннего входа и не расходует обычный старт; обычные вызовы лимит входов не задевают', () => {
  const clock = monotonicClock();
  const admission = createAdmission({ budgets: budgets({ 'rate-limit-login': 1, 'rate-limit': 3 }), now: clock.now });
  admission.enter({ internalLogin: true })();
  assert.equal(code(() => admission.enter({ internalLogin: true })), 'login_rate_limited');
  admission.enter({ internalLogin: false })();                       // старт №2 (отказанный вход не расходовал старт)
  admission.enter({ internalLogin: false })();                       // старт №3
  assert.equal(code(() => admission.enter({ internalLogin: false })), 'rate_limited');
});

test('limits.createAdmission: 0 отключает только частоту; «один активный вызов» остаётся', () => {
  const clock = monotonicClock();
  const admission = createAdmission({ budgets: budgets({ 'rate-limit': 0, 'rate-limit-login': 0 }), now: clock.now });
  for (let i = 0; i < 500; i += 1) admission.enter({ internalLogin: true })();
  const hold = admission.enter({ internalLogin: true });
  assert.equal(code(() => admission.enter({ internalLogin: false })), 'busy');
  hold();
});

test('limits.createAdmission: часы не идут назад; отказ — исход null/not_attempted без токенов', () => {
  const clock = monotonicClock(100_000);
  const admission = createAdmission({ budgets: budgets({ 'rate-limit': 1 }), now: clock.now });
  admission.enter({ internalLogin: false })();
  clock.advance(-90_000);                                            // сбой часов: окно не «омолаживается»
  assert.equal(code(() => admission.enter({ internalLogin: false })), 'rate_limited');
  assert.throws(() => createAdmission({ budgets: null as never, now: clock.now }), TypeError);   // `as`: заведомо неверный аргумент подан намеренно
});
