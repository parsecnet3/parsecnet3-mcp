// Сеанс: нестандартные значения в отказах (не объекты ошибок, `undefined`) и нестроковые ссылки не ломают разбор исхода. Синтетика: службы нет, POST — двойник.
import assert from 'node:assert/strict';
import test from 'node:test';
import type { KernelError } from '../src/kernel/errors.ts';
import { fakePost, monotonicClock } from './helpers/contract-doubles.ts';
import { bindingFor, codecs, CREDENTIALS, KEYS, kernel, OPS, R } from './helpers/kernel-executor-kit.ts';

const GUID = KEYS.other;

/** Образцы операций выбираются по свойствам, а не по имени: тест не завязан на конкретные операции реестра. */
interface Operation { readonly name: string; readonly effect: string; readonly sessionClass: string; readonly lifecycle?: { readonly action: string; readonly kind: string }; readonly refs: readonly { readonly parentArg?: string }[]; readonly buildRequest: (args: Readonly<Record<string, unknown>>) => unknown }
const pick = (what: string, wanted: (op: Operation) => boolean): Operation => {
  const [first] = Object.values<Operation>(OPS).filter(wanted);
  assert.ok(first !== undefined, `образец: ${what}`);
  return first;
};
const DESTRUCTIVE = pick('значимая операция с внутренним входом', (op) => op.effect === 'destructive' && op.sessionClass === 'S1');
const PLAIN_READ = pick('чтение по сеансу оператора', (op) => op.effect === 'read' && op.sessionClass === 'S1');
const CHILD_READ = pick('чтение по дочерней ссылке', (op) => op.effect === 'read' && op.sessionClass === 'S2' && op.refs.some((ref) => ref.parentArg !== undefined));
const OPENER = pick('открытие сеанса', (op) => op.sessionClass === 'S0' && op.lifecycle?.action === 'open' && op.lifecycle.kind === 'session');
const CLOSER = pick('закрытие сеанса', (op) => op.sessionClass === 'S2' && op.lifecycle?.action === 'close' && op.lifecycle.kind === 'session');

interface Reply { readonly status: number; readonly contentType: string; readonly body: Uint8Array }
interface PostOptions { readonly phase: string; readonly deadlineMs: number }
type Post = (request: unknown, options: PostOptions) => Promise<unknown>;
interface RefsApi { resolve: (ref: unknown, kind: unknown, parent?: unknown) => unknown; reserve: (kind: string, parent: unknown) => unknown; prepare: (reservation: unknown, key: string) => unknown; publish: (pending: unknown) => string }
interface Plan { run: () => Promise<unknown> }
interface Rig { readonly phases: string[]; readonly store: RefsApi; prepare: (op: Operation, args: Readonly<Record<string, unknown>>, requested?: Readonly<Record<string, unknown>>) => Plan }

const isKernelError = (value: unknown): value is KernelError => value instanceof kernel.errors.KernelError;
const shape = (error: unknown): unknown[] => {
  assert.ok(isKernelError(error), 'отказ — ошибка ядра');
  return [error.code, error.phase, error.outcome, error.closeState];
};
const rejects = async (promise: Promise<unknown>): Promise<unknown> => { try { await promise; } catch (error) { return error; } throw new Error('ожидалось отклонение'); };
const sync = (fn: () => unknown): unknown => { try { fn(); } catch (error) { return error; } throw new Error('ожидалось исключение'); };

/** Исполнитель сеанса на реальном хранилище ссылок: `phases` — фазы реально вызванного POST; `post` заменяет ответы очереди; `wrapRefs` оборачивает хранилище, переданное сеансу. */
function rig({ replies = [], post, wrapRefs }: { readonly replies?: readonly Reply[]; readonly post?: Post; readonly wrapRefs?: (store: RefsApi) => RefsApi } = {}): Rig {
  const clock = monotonicClock(10_000);
  const budgets = kernel.limits.resolveBudgets({});
  const double = fakePost({ replies, clock, onRequest: undefined });
  const phases: string[] = [];
  const send: Post = async (request, options) => { phases.push(options.phase); return post === undefined ? double.post(request, options) : post(request, options); };
  let counter = 0;
  const random = (size: number): Uint8Array => { counter += 1; const out = new Uint8Array(size).fill(0x5a); out[0] = counter & 255; out[1] = (counter >> 8) & 255; return out; };
  const store = kernel.refs.createRefStore({ maxRefs: 16, ttlMs: budgets['ref-ttl'] * 1000, now: clock.now, random });
  const engine = kernel.session.createSessionEngine({ post: send, codecs, refs: wrapRefs?.(store) ?? store, budgets, credentials: CREDENTIALS, domain: undefined, now: clock.now, bindingFor: bindingFor('1.1'), internalSession: 'allow', internalOps: { open: OPENER, close: CLOSER } });
  return { phases, store, prepare: (op, args, requested = args) => engine.prepare(op, op.buildRequest(requested), args) };
}
const sessionRefFor = (r: Rig): string => r.store.publish(r.store.prepare(r.store.reserve('session', undefined), KEYS.session));
const destructive = (args: Readonly<Record<string, unknown>> = {}): Readonly<Record<string, unknown>> => ({ orgUnitID: GUID, ...args });
/** Значимая операция, у которой сверка значения квитанции бросает заданное значение до отправки. */
const throwingCheck = (thrown: unknown): Operation & Record<string, unknown> => ({ ...DESTRUCTIVE, check: { captureValueReceipt() { throw thrown; } } });
const refusingWith = (thrown: unknown): Post => async () => { throw thrown; };

test('сверка значения квитанции бросает не-объект (null, undefined, строка, число) или объект с нестроковым `code`: ошибка ядра `not_sent`, POST не уходит', async () => {
  for (const thrown of [null, undefined, 'текст', 0, false, { code: 42 }]) {
    const r = rig({ replies: [R.base(DESTRUCTIVE.name, 0, undefined)] });
    const error = await rejects(r.prepare(throwingCheck(thrown), destructive({ sessionRef: sessionRefFor(r) })).run());
    assert.deepEqual(shape(error), ['internal_error', 'method', 'not_sent', 'not_attempted'], `бросок ${String(thrown)}`);
    assert.deepEqual(r.phases, []);
  }
});

test('сверка значения бросает null во внутреннем цикле: целевой метод не отправлен (`not_sent`), внутренний Close выполнен ровно один раз', async () => {
  const r = rig({ replies: [R.open(KEYS.internal), R.close()] });
  const error = await rejects(r.prepare(throwingCheck(null), destructive()).run());
  assert.deepEqual(shape(error), ['internal_error', 'method', 'not_sent', 'closed']);
  assert.deepEqual(r.phases, ['open', 'close'], 'целевой метод не отправлялся');
});

test('прежние результаты для обычных отказов сверки сохранены: ошибка ядра с кодом ссылки — фаза resolve; прочие ошибки и объекты с чужим `code` — как раньше', async () => {
  const cases: [unknown, unknown[]][] = [
    [new kernel.errors.KernelError({ code: 'ref_expired', phase: 'resolve', outcome: null, closeState: 'not_attempted' }), ['ref_expired', 'resolve', 'not_sent', 'not_attempted']],
    [new kernel.errors.KernelError({ code: 'invalid_arguments', phase: 'validate', outcome: null, closeState: 'not_attempted' }), ['invalid_arguments', 'method', 'not_sent', 'not_attempted']],
    [new TypeError('синтетика'), ['internal_error', 'method', 'not_sent', 'not_attempted']],
    [{ code: 'ref_foreign' }, ['internal_error', 'resolve', 'not_sent', 'not_attempted']],
    [{ message: 'без code' }, ['internal_error', 'method', 'not_sent', 'not_attempted']],
  ];
  for (const [thrown, expected] of cases) {
    const r = rig({ replies: [R.base(DESTRUCTIVE.name, 0, undefined)] });
    const error = await rejects(r.prepare(throwingCheck(thrown), destructive({ sessionRef: sessionRefFor(r) })).run());
    assert.deepEqual(shape(error), expected);
    assert.deepEqual(r.phases, []);
  }
});

test('POST отклонён значением `undefined`: ошибка обмена (`internal_error`, исход `unknown`), а не `bad_receipt` из разбора несуществующего узла', async () => {
  const r = rig({ post: refusingWith(undefined) });
  const error = await rejects(r.prepare(DESTRUCTIVE, destructive({ sessionRef: sessionRefFor(r) })).run());
  assert.deepEqual(shape(error), ['internal_error', 'method', 'unknown', 'not_attempted']);
});

test('POST отклонён `undefined` у чтения: ошибка обмена с исходом null; квитанция не разбирается', async () => {
  const r = rig({ post: refusingWith(undefined) });
  const error = await rejects(r.prepare(PLAIN_READ, { sessionRef: sessionRefFor(r) }).run());
  assert.deepEqual(shape(error), ['internal_error', 'method', null, 'not_attempted']);
});

test('внутренний Open отклонён `undefined`: целевой метод не отправлен, исход `not_sent`, код — ошибка обмена; вход мог дойти до службы', async () => {
  const r = rig({ post: refusingWith(undefined) });
  const error = await rejects(r.prepare(DESTRUCTIVE, destructive()).run());
  assert.ok(isKernelError(error));
  assert.deepEqual([error.code, error.phase, error.outcome, error.reason], ['internal_error', 'open', 'not_sent', 'internal_session_may_remain']);
});

test('POST по-прежнему отклонён обычной ошибкой: прежняя классификация (internal_error, `unknown`) и ошибка транспорта `not_sent` сохранены', async () => {
  const plain = rig({ post: refusingWith(new TypeError('синтетика')) });
  const error = await rejects(plain.prepare(DESTRUCTIVE, destructive({ sessionRef: sessionRefFor(plain) })).run());
  assert.deepEqual(shape(error), ['internal_error', 'method', 'unknown', 'not_attempted']);
  const unsent = rig({ post: async (_request, options) => { throw new kernel.errors.TransportFailure({ code: 'connect_failed', phase: options.phase, outcome: 'not_sent', closeState: 'not_attempted', delivery: 'not_sent' }); } });
  const refused = await rejects(unsent.prepare(DESTRUCTIVE, destructive({ sessionRef: sessionRefFor(unsent) })).run());
  assert.ok(isKernelError(refused));
  assert.equal(refused.outcome, 'not_sent');
});

test('нестроковое значение ссылки не доходит до внедрённого хранилища: ref_invalid в фазе resolve, `not_sent`; строка по-прежнему разрешается', async () => {
  const seen: unknown[] = [];
  const r = rig({ replies: [R.base(DESTRUCTIVE.name, 0, undefined)], wrapRefs: (store) => ({ ...store, resolve: (ref, kind, parent) => { seen.push(ref); if (typeof ref !== 'string') throw new TypeError('контракт: ссылка — строка'); return store.resolve(ref, kind, parent); } }) });
  for (const value of [5, null, undefined, true, {}, ['ses_x']]) {
    const error = sync(() => r.prepare(DESTRUCTIVE, destructive({ sessionRef: value })));
    assert.deepEqual(shape(error), ['ref_invalid', 'resolve', 'not_sent', 'not_attempted']);
  }
  assert.deepEqual(seen, [], 'в хранилище не передано ни одного нестрокового значения');
  assert.deepEqual(r.phases, []);
  const ok = r.prepare(DESTRUCTIVE, destructive({ sessionRef: sessionRefFor(r) }));
  assert.deepEqual(seen.map((ref) => typeof ref), ['string']);
  await ok.run();
  assert.deepEqual(r.phases, ['method']);
});

test('нестроковая дочерняя ссылка тоже отклоняется до хранилища; родитель разрешается как обычно', () => {
  const seen: unknown[] = [];
  const r = rig({ wrapRefs: (store) => ({ ...store, resolve: (ref, kind, parent) => { seen.push(ref); return store.resolve(ref, kind, parent); } }) });
  const error = sync(() => r.prepare(CHILD_READ, { sessionRef: sessionRefFor(r), reportRef: 7 }));
  assert.deepEqual(shape(error), ['ref_invalid', 'resolve', null, 'not_attempted'], 'у чтения до отправки исход null (как у прочих отказов ссылки)');
  assert.deepEqual(seen.map((ref) => typeof ref), ['string'], 'только сеанс-родитель дошёл до хранилища');
});

test('сверка значения бросает объект с геттером `code`: `code` читается один раз; меняющийся геттер не ломает исход, бросающий — `not_sent` в фазе method', async () => {
  const cases: [string, () => { reads: () => number; thrown: unknown }, unknown[]][] = [
    ['стабильный ref_', () => { let reads = 0; return { reads: () => reads, thrown: { get code() { reads += 1; return 'ref_stable'; } } }; }, ['internal_error', 'resolve', 'not_sent', 'not_attempted']],
    ['стабильный прочий', () => { let reads = 0; return { reads: () => reads, thrown: { get code() { reads += 1; return 'other'; } } }; }, ['internal_error', 'method', 'not_sent', 'not_attempted']],
    ['меняющийся: ref_ и затем число', () => { let reads = 0; return { reads: () => reads, thrown: { get code() { reads += 1; return reads === 1 ? 'ref_once' : 42; } } }; }, ['internal_error', 'resolve', 'not_sent', 'not_attempted']],
    ['меняющийся: число и затем ref_', () => { let reads = 0; return { reads: () => reads, thrown: { get code() { reads += 1; return reads === 1 ? 42 : 'ref_later'; } } }; }, ['internal_error', 'method', 'not_sent', 'not_attempted']],
    ['бросающий', () => { let reads = 0; return { reads: () => reads, thrown: { get code(): string { reads += 1; throw new RangeError('синтетика'); } } }; }, ['internal_error', 'method', 'not_sent', 'not_attempted']],
  ];
  for (const [label, make, expected] of cases) {
    const { reads, thrown } = make();
    const r = rig({ replies: [R.base(DESTRUCTIVE.name, 0, undefined)] });
    const error = await rejects(r.prepare(throwingCheck(thrown), destructive({ sessionRef: sessionRefFor(r) })).run());
    assert.deepEqual(shape(error), expected, label);
    assert.equal(reads(), 1, `${label}: код прочитан один раз`);
    assert.deepEqual(r.phases, [], `${label}: POST не уходил`);
  }
});

test('геттер ссылки: бросающий — ошибка ссылки `internal_error` в фазе resolve (`not_sent`), prepare не выпускает исключение геттера; стабильный и меняющийся читаются один раз', async () => {
  const thrownBy = new RangeError('синтетика');
  const throwing = rig();
  const args = destructive();
  Object.defineProperty(args, 'sessionRef', { enumerable: true, get() { throw thrownBy; } });
  const error = sync(() => throwing.prepare(DESTRUCTIVE, args, destructive({ sessionRef: 'x' })));
  assert.notEqual(error, thrownBy, 'исключение геттера не выходит наружу');
  assert.deepEqual(shape(error), ['internal_error', 'resolve', 'not_sent', 'not_attempted']);
  assert.deepEqual(throwing.phases, []);
  for (const changing of [false, true]) {
    const r = rig({ replies: [R.base(DESTRUCTIVE.name, 0, undefined)] });
    const ref = sessionRefFor(r);
    let reads = 0;
    const getterArgs = destructive();
    Object.defineProperty(getterArgs, 'sessionRef', { enumerable: true, get() { reads += 1; return changing && reads > 1 ? 5 : ref; } });
    await r.prepare(DESTRUCTIVE, getterArgs, destructive({ sessionRef: ref })).run();
    assert.equal(reads, 1, changing ? 'меняющийся геттер' : 'стабильный геттер');
    assert.deepEqual(r.phases, ['method']);
  }
});

test('порядок обращений к хранилищу ссылок: метод `resolve` извлекается ДО чтения аргумента и вызывается с исходным `this`; бросающее извлечение — ошибка ссылки без чтения аргумента', async () => {
  const events: string[] = [];
  let resolveRead = false;
  const instrumented = (store: RefsApi): RefsApi => {
    const copy: RefsApi = { ...store };
    Object.defineProperty(copy, 'resolve', {
      enumerable: true,
      get: () => {
        events.push('get resolve');
        resolveRead = true;
        return function (this: unknown, ref: unknown, kind: unknown, parent?: unknown): unknown { events.push(this === copy ? 'call with store' : 'call with foreign this'); return store.resolve(ref, kind, parent); };
      },
    });
    return copy;
  };
  const r = rig({ replies: [R.base(DESTRUCTIVE.name, 0, undefined)], wrapRefs: instrumented });
  const ref = sessionRefFor(r);
  const args = destructive();
  Object.defineProperty(args, 'sessionRef', { enumerable: true, get() { events.push('get arg'); return resolveRead ? ref : 5; } });
  await r.prepare(DESTRUCTIVE, args, destructive({ sessionRef: ref })).run();
  assert.deepEqual(events, ['get resolve', 'get arg', 'call with store']);
  assert.deepEqual(r.phases, ['method']);

  const refused = new RangeError('синтетика');
  const arg: string[] = [];
  const failing = rig({ wrapRefs: (store) => { const copy: RefsApi = { ...store }; Object.defineProperty(copy, 'resolve', { enumerable: true, get() { throw refused; } }); return copy; } });
  const failingArgs = destructive();
  Object.defineProperty(failingArgs, 'sessionRef', { enumerable: true, get() { arg.push('get arg'); return 'ses_x'; } });
  const error = sync(() => failing.prepare(DESTRUCTIVE, failingArgs, destructive({ sessionRef: 'x' })));
  assert.notEqual(error, refused);
  assert.deepEqual(shape(error), ['internal_error', 'resolve', 'not_sent', 'not_attempted']);
  assert.deepEqual(arg, [], 'аргумент не читался: метод не удалось извлечь');
});

test('вызов `resolve` не читает его свойство `call`: бросающий геттер, отсутствующее и подменённое значение не мешают отправке; `this` — хранилище, аргументы прежние', async () => {
  const hidings: [string, PropertyDescriptor][] = [
    ['геттер бросает', { get() { throw new RangeError('синтетика'); } }],
    ['`call` отсутствует', { value: undefined }],
    ['`call` подменён', { value: () => { throw new RangeError('подменённый call не должен вызываться'); } }],
  ];
  for (const [label, descriptor] of hidings) {
    const seen: unknown[][] = [];
    let owner: unknown;
    let wrapped: unknown;
    const r = rig({ replies: [R.base(DESTRUCTIVE.name, 0, undefined)], wrapRefs: (store) => {
      const copy: RefsApi = { ...store };
      wrapped = copy;
      const resolve = function (this: unknown, ref: unknown, kind: unknown, parent?: unknown): unknown { owner = this; seen.push([ref, kind, parent]); return store.resolve(ref, kind, parent); };
      Object.defineProperty(resolve, 'call', descriptor);
      copy.resolve = resolve;
      return copy;
    } });
    const ref = sessionRefFor(r);
    await r.prepare(DESTRUCTIVE, destructive({ sessionRef: ref })).run();
    assert.deepEqual(r.phases, ['method'], label);
    assert.equal(seen.length, 1, label);
    assert.deepEqual(seen[0]?.slice(0, 2), [ref, 'session'], label);
    assert.equal(seen[0]?.[2], undefined, `${label}: родителя у сеанса нет`);
    assert.equal(owner, wrapped, `${label}: this — переданное сеансу хранилище`);
  }
});
