// Исполнитель операций с двойниками kernel-executor-kit: `frame_limit` после разобранного метода при неподтверждённом внутреннем Close несёт `internal_session_may_remain`.
// Отдельный файл: kernel-executor-kit и сквозная оснастка integ-samples не уживаются в одном процессе (разные привязки деклараций). Парный случай (`unsafe_output`) — kernel-close-reason-output-refusal.test.ts.
import assert from 'node:assert/strict';
import test from 'node:test';
import type { Failure, HttpReply, LimitInfo } from '../contracts/kernel.d.mts';
import { KEYS, OPS, R, rig, sc, xmlReply } from './helpers/kernel-executor-kit.ts';

type FrameLimitError = Failure['error'] & { readonly limit: LimitInfo };

const MAY_REMAIN = 'internal_session_may_remain';
const REMAIN_TEXT = /сеанс оператора на службе мог остаться открытым/u;

test('frame_limit: результат метода не помещается в кадр при неподтверждённом Close — признак есть; при подтверждённом — нет; код, фаза и исход те же', async () => {
  const long = 'я'.repeat(600);
  const method = xmlReply('GetObjectName', `<GetObjectNameResult><Result>0</Result><Value>${long}</Value></GetObjectNameResult>`);
  const run = async (close: HttpReply) => {
    const r = rig({ replies: [R.open(KEYS.internal), method, close], frameBytes: 500 });
    const result = await r.call(OPS.GetObjectName, { objectID: KEYS.other });
    assert.equal(result.isError, true);
    return sc(result).error as FrameLimitError;   // `as`: после `isError` ветвь — отказ; у `frame_limit` предел всегда есть (FrameLimitInit)
  };
  const unconfirmed = await run(xmlReply('CloseSession', '<Junk/>'));   // непустая квитанция Close — закрытие не подтверждено
  assert.deepEqual([unconfirmed.code, unconfirmed.phase, unconfirmed.outcome, unconfirmed.closeState, unconfirmed.reason], ['frame_limit', 'deliver', null, 'unconfirmed', MAY_REMAIN]);
  assert.match(unconfirmed.message, REMAIN_TEXT);
  assert.match(unconfirmed.message, /Результат не помещается в предел кадра/u, 'исходное сообщение кода сохранено');
  assert.deepEqual([unconfirmed.limit.name, unconfirmed.limit.max], ['max-frame-bytes', 500], 'предел сохранён');
  const closed = await run(R.close());
  assert.deepEqual([closed.code, closed.phase, closed.outcome, closed.closeState], ['frame_limit', 'deliver', null, 'closed']);
  assert.equal(Object.hasOwn(closed, 'reason'), false, 'закрытие подтверждено — сеанс не остался');
  assert.doesNotMatch(closed.message, REMAIN_TEXT);
});
