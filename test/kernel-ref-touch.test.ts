// Продление ссылки операторского сеанса: `RefStore.touch(lease)` и применение его сеансом после подтверждённого `lifecycle.touch`. Хранилище: срок отсчитывается заново только у опубликованной живой ссылки, ёмкость, состояние и
// дочерние ссылки не меняются, у закрытой/истёкшей/чужой аренды — ref_invalid/ref_expired; карантин не продляется и не снимается. Сеанс (session.ts): код 0 продлевает, -1 и неизвестный код — нет, ошибка touch
// на уже непригодной ссылке результата метода не меняет. Часы управляемые; службы нет.
import assert from 'node:assert/strict';
import test from 'node:test';
import { randomFillSync } from 'node:crypto';
import type { PrivateLease, RefKind, RefParent, RefStore } from '../contracts/kernel.d.mts';
import { createRefStore } from '../src/kernel/refs.ts';
import { monotonicClock } from './helpers/contract-doubles.ts';

const store = (ttlMs = 1000, maxRefs = 4) => {
  const clock = monotonicClock(5000);
  return { clock, refs: createRefStore({ maxRefs, ttlMs, now: clock.now, random: (bytes) => randomFillSync(new Uint8Array(bytes)) }) };
};
const publish = (refs: RefStore, kind: RefKind = 'session', parent?: RefParent, key = '11111111-1111-4111-8111-111111111111') => refs.publish(refs.prepare(refs.reserve(kind, parent), key));

test('touch: срок опубликованной ссылки отсчитывается заново; без touch ссылка истекает в срок, с touch — позже; ёмкость и токен прежние', () => {
  const { clock, refs } = store();
  const plain = publish(refs);
  const touched = publish(refs, 'session', undefined, '22222222-2222-4222-8222-222222222222');
  clock.advance(600);
  refs.touch(refs.resolve(touched, 'session'));
  clock.advance(600);
  assert.throws(() => refs.resolve(plain, 'session'), { code: 'ref_expired' });
  assert.doesNotThrow(() => refs.resolve(touched, 'session'));
  clock.advance(600);
  assert.throws(() => refs.resolve(touched, 'session'), { code: 'ref_expired' }, 'продление конечно: ещё один срок — и ссылка истекла');
});

test('touch не трогает дочерние ссылки и состояние: у ребёнка свой срок; закрытая и истёкшая аренда — ref_invalid / ref_expired; чужая аренда — ref_invalid', () => {
  const { clock, refs } = store();
  const parent = publish(refs);
  const lease = refs.resolve(parent, 'session');
  const child = publish(refs, 'report', lease, '33333333-3333-4333-8333-333333333333');
  clock.advance(900);
  refs.touch(refs.resolve(parent, 'session'));
  clock.advance(200);
  assert.throws(() => refs.resolve(child, 'report', refs.resolve(parent, 'session')), { code: 'ref_expired' }, 'срок ребёнка не продлён');
  const closing = refs.resolve(parent, 'session');
  refs.invalidate(closing, 'confirmed_close');
  assert.throws(() => refs.touch(closing), { code: 'ref_invalid' }, 'закрытая аренда');
  assert.throws(() => refs.touch(Object.freeze({}) as PrivateLease), { code: 'ref_invalid' }, 'чужая аренда');   // `as`: «чужая» аренда — объект, не выданный хранилищем
  const { refs: other, clock: clock2 } = store();
  const mine = other.resolve(publish(other), 'session');
  clock2.advance(5000);
  assert.throws(() => other.touch(mine), { code: 'ref_expired' }, 'истёкшая аренда');
});

test('touch не снимает карантин и не занимает ёмкость: карантинная запись остаётся в карантине, ёмкость после touch прежняя', () => {
  const { clock, refs } = store(1000, 2);
  const live = publish(refs);
  const reservation = refs.reserve('session');
  refs.quarantine(reservation);
  refs.touch(refs.resolve(live, 'session'));
  clock.advance(100);
  assert.throws(() => refs.reserve('session'), { code: 'ref_capacity' }, 'ёмкость после touch прежняя (две записи из двух)');
  clock.advance(100_000);                       // живая ссылка истекла, карантинная запись локальным сроком не снимается и продолжает занимать место
  assert.doesNotThrow(() => refs.reserve('session'), 'место живой ссылки освободилось');
  assert.throws(() => refs.reserve('session'), { code: 'ref_capacity' }, 'карантин по-прежнему держит своё место');
});
