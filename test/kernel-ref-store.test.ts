// Исполнитель операций: хранилище ссылок — резерв/подготовка/публикация/карантин, привязка к виду и родителю, TTL, ёмкость, закрытие и поколения, непрозрачность.
import assert from 'node:assert/strict';
import test from 'node:test';
import type { PrivateLease, RefKind, RefStore, Reservation } from '../contracts/kernel.d.mts';
import type { KernelError } from '../src/kernel/errors.ts';
import { createRefStore } from '../src/kernel/refs.ts';
import { monotonicClock } from './helpers/contract-doubles.ts';
import * as kernelShared from '../src/kernel/shared.ts';

const KEY = 'SYNTH-SERVICE-KEY-0001';
type StoreOptions = Parameters<typeof createRefStore>[0];
/** Детерминированный «CSPRNG»: каждый вызов — новые байты (счётчик в первых байтах). */
function counterRandom() { let n = 0; return (size: number) => { n += 1; const bytes = new Uint8Array(size); bytes[0] = n & 255; bytes[1] = n >> 8; bytes.fill(0xab, 2); return bytes; }; }
const make = (extra: Partial<StoreOptions> = {}) => {
  const clock = monotonicClock(1000);
  const store = createRefStore({ maxRefs: 8, ttlMs: 1000, now: clock.now, random: counterRandom(), ...extra });
  return { store, clock };
};
const fails = (fn: () => unknown): KernelError => { try { fn(); } catch (error) { return error as KernelError; } return null as never; };   // `as`: тест читает поля ожидаемой ошибки ядра; отсутствие ошибки (`null`) проверяется отдельным утверждением
/** Полный открывающий цикл: reserve → prepare → publish. */
function open(store: RefStore, kind: RefKind, parentLease?: PrivateLease, key = KEY) {
  const reservation = store.reserve(kind, parentLease);
  const pending = store.prepare(reservation, key);
  return store.publish(pending);
}

test('refs: токен типизирован, непрозрачен (не содержит ключа), различается у разных открытий; сырой ключ только через keyForWire', () => {
  const { store } = make();
  const ref = open(store, 'session');
  assert.match(ref, /^ses_[A-Za-z0-9_-]{29,}$/);
  assert.ok(!ref.includes(KEY));
  assert.notEqual(open(store, 'session', undefined, 'OTHER'), ref);
  const lease = store.resolve(ref, 'session');
  assert.deepEqual(Object.keys(lease), []);
  assert.equal(JSON.stringify(lease), '{}');
  assert.equal(store.keyForWire(lease), KEY);
  assert.ok(Object.isFrozen(lease));
  assert.match(open(store, 'report', lease), /^rpt_/);
});

test('refs: повтор внедрённой энтропии не оживляет закрытый токен (поколение процесса и номер выдачи входят в токен); слабый random отвергается при создании', () => {
  const { store } = make({ random: () => new Uint8Array(16).fill(0) });
  const first = open(store, 'session');
  assert.match(first, /^ses_A{22}[A-Za-z0-9_-]{7,}$/, 'энтропия, поколение, номер');
  store.invalidate(store.resolve(first, 'session'), 'confirmed_close');
  const second = open(store, 'session', undefined, 'OTHER-KEY');   // тот же random — другой токен
  assert.notEqual(second, first);
  assert.equal(fails(() => store.resolve(first, 'session')).code, 'ref_invalid', 'старый держатель не получает чужой ресурс');
  assert.equal(store.keyForWire(store.resolve(second, 'session')), 'OTHER-KEY');
  const a = make({ random: () => new Uint8Array(16).fill(0) }).store;
  const b = make({ random: () => new Uint8Array(16).fill(0) }).store;
  assert.equal(open(a, 'session'), open(b, 'session'), 'одинаковый random и порядок — детерминированный токен (поколение задаётся внедрённой энтропией)');
  const other = createRefStore({ maxRefs: 4, ttlMs: 1000, now: () => 0, random: () => new Uint8Array(16).fill(1) });
  assert.notEqual(open(other, 'session'), open(a, 'session', undefined, 'K'), 'другое поколение — другой токен');
  assert.throws(() => make({ random: () => new Uint8Array(4) }), TypeError);
});
test('refs.resolve: неизвестная, чужого вида и не строка → ref_invalid; вид проверяется по ссылке', () => {
  const { store } = make();
  const session = open(store, 'session');
  const lease = store.resolve(session, 'session');
  const report = open(store, 'report', lease);
  for (const [ref, kind] of [['ses_nope', 'session'], [session, 'report'], [report, 'session'], [123, 'session'], [undefined, 'session'], ['', 'session']] satisfies [string | number | undefined, RefKind][]) {
    assert.equal(fails(() => store.resolve(ref as string, kind)).code, 'ref_invalid', String(ref));   // `as`: ссылка нарочно не строка (число, `undefined`)
  }
  const error = fails(() => store.resolve('ses_nope', 'session'));
  assert.deepEqual([error.phase, error.closeState], ['resolve', 'not_attempted']);
});

test('refs.resolve: ссылка другого экземпляра хранилища недействительна; ключ чужой аренды не выдаётся', () => {
  const a = make().store;
  const b = make().store;
  const ref = open(a, 'session');
  assert.equal(fails(() => b.resolve(ref, 'session')).code, 'ref_invalid');
  const lease = a.resolve(ref, 'session');
  assert.equal(fails(() => b.keyForWire(lease)).code, 'ref_invalid');
  assert.throws(() => b.invalidate(lease, 'confirmed_close'), TypeError);
  assert.equal(fails(() => a.keyForWire({} as PrivateLease)).code, 'ref_invalid', 'поддельная аренда по форме');   // `as`: подделка нарочно не соответствует типу
});

test('refs: TTL считается от публикации, resolve его не продлевает; истёкшая — ref_expired (стабильно), ёмкость освобождается', () => {
  const { store, clock } = make();
  const ref = open(store, 'session');
  clock.advance(999);
  store.resolve(ref, 'session');                       // чтение
  clock.advance(1);                                    // 1000 мс от публикации — срок истёк, несмотря на чтение
  assert.equal(fails(() => store.resolve(ref, 'session')).code, 'ref_expired');
  clock.advance(10_000);
  assert.equal(fails(() => store.resolve(ref, 'session')).code, 'ref_expired', 'код не превращается в ref_invalid');
  const lease = (() => { const r = open(store, 'session'); return store.resolve(r, 'session'); })();
  clock.advance(1000);
  assert.equal(fails(() => store.keyForWire(lease)).code, 'ref_expired', 'аренда перепроверяется при подстановке');
});

test('refs: ёмкость — резерв занимает место до отправки; ref_capacity с limit; отказ/not_sent освобождают, TTL освобождает опубликованные', () => {
  const { store, clock } = make({ maxRefs: 2 });
  const first = store.reserve('session');
  const second = store.reserve('session');
  const error = fails(() => store.reserve('session'));
  assert.equal(error.code, 'ref_capacity');
  assert.deepEqual(error.limit, { name: 'max-refs', max: 2, actual: 3 });
  store.finish(first, 'not_sent');
  const r3 = store.reserve('session');                 // место освободилось
  store.finish(second, 'rejected');
  store.publish(store.prepare(r3, KEY));
  store.reserve('session');                            // занято: 2 (опубликованная + резерв)
  assert.equal(fails(() => store.reserve('session')).code, 'ref_capacity');
  clock.advance(1000);                                 // опубликованная истекла
  store.reserve('session');
});

test('refs: карантин (неизвестный исход, finish unknown, quarantine) занимает ёмкость и не снимается по TTL; токен карантина — ref_unconfirmed', () => {
  const { store, clock } = make({ maxRefs: 2 });
  store.finish(store.reserve('session'), 'unknown');
  const pending = store.prepare(store.reserve('session'), KEY);
  store.quarantine(pending);
  clock.advance(10_000_000);
  assert.equal(fails(() => store.reserve('session')).code, 'ref_capacity', 'локальный TTL не подтверждает закрытие на службе');
  assert.equal(fails(() => store.resolve(pending.token, 'session')).code, 'ref_unconfirmed');
  assert.throws(() => store.publish(pending), TypeError, 'после карантина публикация невозможна');
});

test('refs: quarantine(reservation) без PendingRef — резерв остаётся в карантине (положительная квитанция без ключа); завершённый резерв повторно не используется', () => {
  const { store } = make({ maxRefs: 1 });
  const reservation = store.reserve('session');
  store.quarantine(reservation);
  assert.equal(fails(() => store.reserve('session')).code, 'ref_capacity');
  assert.throws(() => store.finish(reservation, 'not_sent'), TypeError);
  assert.throws(() => store.prepare(reservation, KEY), TypeError);
  assert.throws(() => store.quarantine({} as Reservation), TypeError);   // `as`: подделка нарочно не соответствует типу
});

test('refs: непубликованная подготовленная ссылка недействительна до publish (ref_unconfirmed) и действует после; prepare требует непустой ключ', () => {
  const { store } = make();
  const reservation = store.reserve('session');
  assert.throws(() => store.prepare(reservation, ''), TypeError);
  const pending = store.prepare(reservation, KEY);
  assert.match(pending.token, /^ses_/);
  assert.equal(fails(() => store.resolve(pending.token, 'session')).code, 'ref_unconfirmed');
  assert.equal(store.publish(pending), pending.token);
  assert.equal(store.keyForWire(store.resolve(pending.token, 'session')), KEY);
  assert.throws(() => store.publish(pending), TypeError, 'повторная публикация');
});

test('refs: подтверждённое закрытие инвалидирует поколение и дочерние ссылки (и резервы детей); неподтверждённое закрытие ссылку сохраняет', () => {
  const { store } = make();
  const session = open(store, 'session');
  const lease = store.resolve(session, 'session');
  const reportA = open(store, 'report', lease, 'KEY-A');
  const reportB = open(store, 'report', lease, 'KEY-B');
  const orphanReservation = store.reserve('report', lease);
  // неподтверждённое закрытие: исполнитель invalidate не вызывает — всё остаётся рабочим
  assert.equal(store.keyForWire(store.resolve(session, 'session')), KEY);
  assert.equal(store.keyForWire(store.resolve(reportA, 'report', lease)), 'KEY-A');
  store.invalidate(lease, 'confirmed_close');
  for (const [ref, kind] of [[session, 'session'], [reportA, 'report'], [reportB, 'report']] satisfies [string, RefKind][]) assert.equal(fails(() => store.resolve(ref, kind)).code, 'ref_invalid');
  assert.equal(fails(() => store.keyForWire(lease)).code, 'ref_invalid', 'ранее выданная аренда перепроверяется');
  assert.throws(() => store.prepare(orphanReservation, 'X'), TypeError, 'резерв ребёнка закрыт вместе с родителем');
  store.invalidate(lease, 'documented_autoclose');     // повтор безвреден
  assert.throws(() => store.invalidate(lease, 'other' as string as 'confirmed_close'), TypeError);   // `as`: причина нарочно вне допустимых (литерал сначала расширяется до `string`)
});

test('refs: закрытие одного ребёнка не затрагивает родителя и соседей; ссылка ребёнка привязана к родителю', () => {
  const { store } = make();
  const sessionA = open(store, 'session', undefined, 'SA');
  const sessionB = open(store, 'session', undefined, 'SB');
  const leaseA = store.resolve(sessionA, 'session');
  const leaseB = store.resolve(sessionB, 'session');
  const reportA = open(store, 'report', leaseA, 'RA');
  const reportA2 = open(store, 'report', leaseA, 'RA2');
  assert.equal(fails(() => store.resolve(reportA, 'report', leaseB)).code, 'ref_invalid', 'отчёт чужого сеанса');
  assert.equal(fails(() => store.resolve(sessionA, 'session', leaseB)).code, 'ref_invalid', 'у сеанса нет родителя');
  store.invalidate(store.resolve(reportA, 'report', leaseA), 'confirmed_close');
  assert.equal(fails(() => store.resolve(reportA, 'report')).code, 'ref_invalid');
  assert.equal(store.keyForWire(store.resolve(reportA2, 'report')), 'RA2');
  assert.equal(store.keyForWire(store.resolve(sessionA, 'session')), 'SA');
  assert.equal(store.keyForWire(store.resolve(sessionB, 'session')), 'SB');
});

test('refs: закрытый родитель убивает детей и без явного parent; истёкший родитель — ref_expired у ребёнка; reserve на мёртвом родителе отказывает', () => {
  const { store, clock } = make();
  const session = open(store, 'session');
  const lease = store.resolve(session, 'session');
  const report = open(store, 'report', lease);
  clock.advance(500);
  const reportLater = open(store, 'report', lease, 'SYNTH-SERVICE-KEY-0002');
  clock.advance(500);                                  // сеанс истёк (1000), ребёнок 1 истёк, ребёнок 2 живёт ещё 500
  assert.equal(fails(() => store.resolve(reportLater, 'report')).code, 'ref_expired');
  assert.equal(fails(() => store.resolve(report, 'report')).code, 'ref_expired');
  assert.equal(fails(() => store.reserve('report', lease)).code, 'ref_expired');
});

test('refs: reserve проверяет аренду родителя и вид; неизвестный вид — TypeError; закрытие ресурса-ребёнка не требует подтверждения родителя', () => {
  const { store } = make();
  assert.throws(() => store.reserve('nope' as string as RefKind), TypeError);   // `as`: вид нарочно неизвестный (литерал сначала расширяется до `string`)
  assert.equal(fails(() => store.reserve('report', {} as PrivateLease)).code, 'ref_invalid');   // `as`: подделка нарочно не соответствует типу
  const session = open(store, 'session');
  const lease = store.resolve(session, 'session');
  for (const kind of ['personEdit', 'orgUnitEdit'] satisfies RefKind[]) assert.match(open(store, kind, lease), new RegExp(`^${kind === 'personEdit' ? 'ped' : 'oed'}_`));
});

test('refs: createRefStore проверяет параметры', () => {
  const ok = { maxRefs: 1, ttlMs: 1, now: () => 0, random: counterRandom() };
  for (const bad of [{ maxRefs: 0 }, { maxRefs: 1.5 }, { ttlMs: 0 }, { now: null }, { random: null }]) assert.throws(() => createRefStore({ ...ok, ...bad } as StoreOptions), TypeError);   // `as`: параметры нарочно недопустимы (ноль, дробь, `null`)
});

test('refs.publish перепроверяет родителя ДО смены состояния: истёк или закрыт во время запроса — карантин и ошибка, ссылка не публикуется', () => {
  const { store, clock } = make({ maxRefs: 4 });
  const session = open(store, 'session');
  const lease = store.resolve(session, 'session');
  const pending = store.prepare(store.reserve('report', lease), 'REPORT-KEY');
  clock.advance(1000);                                          // родитель истёк, пока «шёл POST»
  assert.equal(fails(() => store.publish(pending)).code, 'ref_expired');
  assert.notEqual(fails(() => store.resolve(pending.token, 'report')), null, 'ссылка не стала действующей');
  assert.throws(() => store.publish(pending), TypeError, 'повторная публикация невозможна');
  const closed = make({ maxRefs: 4 });
  const s2 = open(closed.store, 'session');
  const l2 = closed.store.resolve(s2, 'session');
  const p2 = closed.store.prepare(closed.store.reserve('report', l2), 'SYNTH-SERVICE-KEY-0002');
  closed.store.invalidate(l2, 'confirmed_close');
  assert.throws(() => closed.store.publish(p2), TypeError, 'закрытый родитель инвалидировал и резерв ребёнка');
});

test('refs: завершённый резерв терминален — повторное finish/prepare/quarantine/publish невозможны; освобождение не затрагивает чужую запись', () => {
  const { store } = make({ maxRefs: 2 });
  for (const outcome of ['not_sent', 'rejected', 'unknown'] satisfies ('not_sent' | 'rejected' | 'unknown')[]) {
    const reservation = store.reserve('session');
    store.finish(reservation, outcome);
    assert.throws(() => store.finish(reservation, 'not_sent'), TypeError, outcome);
    assert.throws(() => store.prepare(reservation, 'K'), TypeError);
    assert.throws(() => store.quarantine(reservation), TypeError);
    if (outcome === 'unknown') store.invalidate(store.resolve(open(store, 'session'), 'session'), 'confirmed_close');
  }
  const only = store.reserve('session');
  store.finish(only, 'not_sent');
  const live = open(store, 'session', undefined, 'LIVE');
  assert.throws(() => store.finish(only, 'rejected'), TypeError, 'повторное finish не освобождает чужое место');
  assert.equal(store.keyForWire(store.resolve(live, 'session')), 'LIVE');
});

test('refs.knownKeyProofs: непрозрачные доказательства ключей известных ресурсов (родитель, дети, карантин), без закрытых; сырых ключей в объектах нет', () => {
  const { store } = make({ maxRefs: 8 });
  const { openKeyProof } = kernelShared;
  const s = open(store, 'session', undefined, 'SESSION-KEY');
  const lease = store.resolve(s, 'session');
  open(store, 'report', lease, 'REPORT-KEY');
  store.quarantine(store.prepare(store.reserve('report', lease), 'QUARANTINE-KEY'));
  const proofs = store.knownKeyProofs();
  assert.deepEqual(proofs.map(openKeyProof).sort(), ['QUARANTINE-KEY', 'REPORT-KEY', 'SESSION-KEY']);
  assert.ok(proofs.every((proof) => JSON.stringify(proof) === '{}'));
  store.invalidate(lease, 'confirmed_close');
  assert.deepEqual(store.knownKeyProofs(), []);
});