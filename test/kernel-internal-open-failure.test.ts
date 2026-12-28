// Срыв внутреннего входа. Если внутренний OpenSession мог дойти до службы и сорвался (обрыв, статус, Fault, негодный ответ — неизвестный исход после возможной отправки),
// либо метод сорвался и Close не подтверждён, сеанс оператора на службе мог остаться открытым. Ответ несёт фиксированный `reason: "internal_session_may_remain"` и сообщение с этим смыслом;
// ошибки, после которых запрос доказанно не ушёл или служба явно отказала во входе, этого признака не получают. Метод не отправляется, исход чтения остаётся `null` (запись получила бы `not_sent`).
import assert from 'node:assert/strict';
import test from 'node:test';
import { CREDENTIALS, KEYS, closeReply, holidaysReply, openReply, sampleRegistry, xmlReply } from './helpers/integ-samples.ts';
import { fault } from './helpers/expected-xml.ts';
import { runKernel, toolCall } from './helpers/integ-run.ts';
import type { KernelRun, RpcMessage } from './helpers/integ-run.ts';
import type { FixturePost, FixtureReply } from './helpers/soap-fixture.ts';

const ARGV = ['--catalog=2026.09', '--internal-session=allow', '--allow-insecure-http', `--username=${CREDENTIALS.username}`, `--password=${CREDENTIALS.password}`, '--allow-rule=name:GetHolidays'];
const MAY_REMAIN = 'internal_session_may_remain';
const REMAIN_TEXT = /сеанс оператора на службе мог остаться открытым/u;
/** Тело ошибки в `structuredContent` и кадр инструмента, как их читают проверки (форму подтверждают утверждения: ошибка присутствует в каждом сценарии). */
type ErrorBody = { code: string; phase: string; outcome: string | null; closeState: string; reason?: string; message: string };
type ToolFrame = { isError?: boolean; content: [{ text: string }]; structuredContent: { error: ErrorBody } };
type Framed = RpcMessage & { result: ToolFrame };
const tag = (name: string, text: string | number) => `<${name}>${text}</${name}>`;

async function call(replies: readonly FixtureReply[], extraArgv: string[] = []) {
  const run = await runKernel({ argv: [...ARGV, ...extraArgv], registry: sampleRegistry, messages: [toolCall(2, 'GetHolidays')], fixture: { replies } }) as KernelRun & { posts: FixturePost[] };   // `as`: с макетом запуск несёт принятые POST
  const frame = (run.frames.find((item) => item.id === 2) as Framed).result;   // `as`: кадр с этим `id` есть, `result` — кадр инструмента
  return { run, frame, error: frame.structuredContent?.error };
}

test('обрыв соединения при внутреннем OpenSession после отправки — открытие, исход чтения null, закрытие не предпринято, но признак «сеанс мог остаться» и текст об этом', async () => {
  const { run, frame, error } = await call([{ destroy: true }]);
  assert.equal(frame.isError, true);
  assert.deepEqual([error.code, error.phase, error.outcome, error.closeState, error.reason], ['transport_failed', 'open', null, 'not_attempted', MAY_REMAIN]);
  assert.match(error.message, REMAIN_TEXT);
  assert.match(error.message, /Ошибка транспорта/u, 'исходное сообщение кода сохранено');
  assert.equal(run.posts.length, 1, 'метод и закрытие не отправлялись');
  assert.equal(JSON.parse(frame.content[0].text).error.reason, MAY_REMAIN, 'текстовая копия совпадает со structuredContent');
});

test('статус HTTP, SOAP Fault и негодный ответ внутреннего входа после отправки — тот же признак; метод не отправляется', async () => {
  const cases = [['http_status', [{ status: 500, body: '' }]], ['soap_fault', [{ status: 500, body: fault({ version: '1.1' }) }]], ['xml_invalid', [{ body: '<не-xml' }]],
    ['bad_receipt', [xmlReply('OpenSession', tag('OpenSessionResult', tag('Result', 0)), '1.1')]]] satisfies [string, FixtureReply[]][];
  for (const [code, replies] of cases) {
    const { run, error } = await call(replies);
    assert.equal(error.code, code, code);
    assert.deepEqual([error.phase, error.outcome, error.reason], ['open', null, MAY_REMAIN], code);
    assert.match(error.message, REMAIN_TEXT, code);
    assert.ok(run.posts.length <= 2, `${code}: метод не отправлялся`);
    assert.ok(!run.posts.some((post) => post.text.includes('GetHolidays')), `${code}: нет POST метода`);
  }
});

test('служба явно отказала во входе (Result≠0) и вход не отправлялся (соединение не установлено) — признака «сеанс мог остаться» нет', async () => {
  const rejected = await call([xmlReply('OpenSession', tag('OpenSessionResult', tag('Result', 1)), '1.1')]);
  assert.deepEqual([rejected.error.code, rejected.error.phase, rejected.error.outcome], ['internal_session_denied', 'open', null]);
  assert.equal(Object.hasOwn(rejected.error, 'reason'), false);
  assert.doesNotMatch(rejected.error.message, REMAIN_TEXT);
  assert.equal(rejected.run.posts.length, 1);
  const unreachable = await runKernel({ argv: [...ARGV, '--endpoint=http://127.0.0.1:9/S.asmx'], registry: sampleRegistry, messages: [toolCall(2, 'GetHolidays')], withEndpoint: false });
  const error = (unreachable.frames.find((item) => item.id === 2) as Framed).result.structuredContent.error;
  assert.equal(error.phase, 'open');
  assert.equal(error.outcome, null);
  assert.equal(Object.hasOwn(error, 'reason'), false, 'соединения не было — признака нет');
});

test('метод сорвался, а Close не подтверждён — признак есть (closeState unconfirmed); при подтверждённом Close — признака нет', async () => {
  const unconfirmed = await call([openReply('1.1'), { destroy: true }, { destroy: true }]);
  assert.deepEqual([unconfirmed.error.phase, unconfirmed.error.closeState, unconfirmed.error.reason], ['method', 'unconfirmed', MAY_REMAIN]);
  assert.match(unconfirmed.error.message, REMAIN_TEXT);
  assert.equal(unconfirmed.run.posts.length, 3);
  const closed = await call([openReply('1.1'), { destroy: true }, closeReply('1.1')]);
  assert.deepEqual([closed.error.phase, closed.error.closeState], ['method', 'closed']);
  assert.equal(Object.hasOwn(closed.error, 'reason'), false, 'закрытие подтверждено — сеанс не остался');
  assert.doesNotMatch(closed.error.message, REMAIN_TEXT);
});

test('частичный ответ входа с достоверным ключом: Close подтверждён — признака нет; не подтверждён — признак есть; значения ключей и реквизитов в сообщении нет', async () => {
  // вход подтверждён, ключ однозначен, но Value неполное (нет корневых GUID) — метод не отправляется, выполняется единственная попытка Close
  const partialOpen = xmlReply('OpenSession', tag('OpenSessionResult', tag('Result', 0) + tag('Value', tag('SessionID', KEYS.internal))), '1.1');
  const closedOk = await call([partialOpen, closeReply('1.1')]);
  assert.deepEqual([closedOk.error.code, closedOk.error.phase, closedOk.error.closeState], ['bad_receipt', 'open', 'closed']);
  assert.equal(Object.hasOwn(closedOk.error, 'reason'), false);
  const notClosed = await call([partialOpen, { destroy: true }]);
  assert.deepEqual([notClosed.error.code, notClosed.error.phase, notClosed.error.closeState, notClosed.error.reason], ['bad_receipt', 'open', 'unconfirmed', MAY_REMAIN]);
  const everything = JSON.stringify(notClosed.frame) + notClosed.run.stderr;
  for (const secret of [KEYS.internal, CREDENTIALS.username, CREDENTIALS.password]) assert.ok(!everything.includes(secret), 'ни ключа, ни реквизитов');
  assert.ok(holidaysReply('1.1', []), 'образец ответа метода доступен');
});
