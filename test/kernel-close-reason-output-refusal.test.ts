// Признак `internal_session_may_remain` и на путях отказа ВЫДАЧИ. Метод разобран, внутренний Close не подтверждён (`closeState: "unconfirmed"`), затем проверка выдачи отказывает
// (`unsafe_output` — отражение реквизита оператора; `frame_limit` — результат не помещается в кадр). Сеанс оператора мог остаться открытым — ответ несёт фиксированный `reason` и текст об этом;
// код отказа, фаза и исход метода не меняются. Контроль: при подтверждённом Close признака нет.
import assert from 'node:assert/strict';
import test from 'node:test';
import { CREDENTIALS, closeReply, holidaysReply, openReply, sampleRegistry } from './helpers/integ-samples.ts';
import { runKernel, toolCall } from './helpers/integ-run.ts';
import type { FixtureReply } from './helpers/soap-fixture.ts';

const ARGV = ['--catalog=2026.09', '--internal-session=allow', '--allow-insecure-http', `--username=${CREDENTIALS.username}`, `--password=${CREDENTIALS.password}`, '--allow-rule=name:GetHolidays'];
const MAY_REMAIN = 'internal_session_may_remain';
const REMAIN_TEXT = /сеанс оператора на службе мог остаться открытым/u;

type ToolFailure = { code: string; phase: string; closeState: string; reason: string; message: string; outcome: unknown };
type ToolFrame = { isError: boolean; structuredContent: { error: ToolFailure }; content: [{ text: string }] };

async function call(replies: readonly FixtureReply[], names: readonly string[]) {
  const run = await runKernel({ argv: ARGV, registry: sampleRegistry, messages: [toolCall(2, 'GetHolidays')], fixture: { replies: [openReply('1.1'), holidaysReply('1.1', names), ...replies] } });
  const frame = (run.frames.find((item) => item.id === 2) as { result: ToolFrame }).result;   // `as`: кадр с id 2 есть всегда (иначе тест упадёт ниже), `result` — кадр инструмента
  return { run, frame, error: frame.structuredContent?.error };
}

test('unsafe_output: метод разобран, Close не подтверждён — отказ выдачи несёт internal_session_may_remain; код, фаза, исход не меняются', async () => {
  const unconfirmed = await call([{ destroy: true }], [CREDENTIALS.password]);
  assert.equal(unconfirmed.frame.isError, true);
  assert.deepEqual([unconfirmed.error.code, unconfirmed.error.phase, unconfirmed.error.closeState, unconfirmed.error.reason], ['unsafe_output', 'deliver', 'unconfirmed', MAY_REMAIN]);
  assert.match(unconfirmed.error.message, REMAIN_TEXT);
  assert.match(unconfirmed.error.message, /Выдача отклонена проверкой безопасности/u, 'исходное сообщение кода сохранено');
  assert.equal(JSON.parse(unconfirmed.frame.content[0].text).error.reason, MAY_REMAIN, 'текстовая копия совпадает со structuredContent');
  assert.ok(!JSON.stringify(unconfirmed.frame).includes(CREDENTIALS.password), 'реквизит не выдан');
  // контроль: Close подтверждён — признака нет, остальное то же
  const closed = await call([closeReply('1.1')], [CREDENTIALS.password]);
  assert.deepEqual([closed.error.code, closed.error.phase, closed.error.closeState], ['unsafe_output', 'deliver', 'closed']);
  assert.equal(Object.hasOwn(closed.error, 'reason'), false, 'закрытие подтверждено — сеанс не остался');
  assert.doesNotMatch(closed.error.message, REMAIN_TEXT);
  assert.equal(closed.error.outcome, unconfirmed.error.outcome, 'исход метода не зависит от Close');
});
