// Пример-тест тестовой оснастки: exerciseOperation (acceptance/helpers/exercise-operation.ts) на операции ядра GetVersion штатного входа по loopback-HTTP.
// Для образцов ядра (непубликуемые операции) тот же вызов получает `entry` — тестовый вход вне src/.
import assert from 'node:assert/strict';
import test from 'node:test';
import { exerciseOperation } from './helpers/exercise-operation.ts';
import type { FrameExpectation } from './helpers/exercise-operation.ts';
import { request, response } from '../test/helpers/expected-xml.ts';

const VERSION = '9.9.9.9-test';

test('exerciseOperation: GetVersion — точное тело POST побайтно, кадр ответа, ноль до вызова, счётчики макета', async () => {
  const run = await exerciseOperation({
    op: { name: 'GetVersion' },
    argv: ['--allow-rule=name:GetVersion', '--allow-insecure-http'],
    fixture: { protocol: 'http', replies: [response({ method: 'GetVersion', contents: `<GetVersionResult>${VERSION}</GetVersionResult>` })] },
    calls: [{ arguments: {} }],
    expectedPosts: [Buffer.from(request({ method: 'GetVersion' }), 'utf8')],
    expectedFrames: [(frame) => { assert.equal(frame!.isError, undefined); assert.deepEqual(frame!.structuredContent, { operation: 'GetVersion', data: VERSION, mcp: {} }); }],
  });
  assert.equal(run.posts.length, 1);
  assert.deepEqual(run.counters, { tcp: 1, tls: 0, posts: 1, unexpected: 0, oversize: 0 });
  assert.equal(run.exit.code, 0);
  assert.equal(run.exit.observer.attempts, 1);
});

test('exerciseOperation: расхождение тела POST по одному байту — провал; неопубликованное имя — провал', async () => {
  const args = {
    op: { name: 'GetVersion' }, argv: ['--allow-rule=name:GetVersion', '--allow-insecure-http'], calls: [{ arguments: {} }],
    fixture: { replies: [response({ method: 'GetVersion', contents: `<GetVersionResult>${VERSION}</GetVersionResult>` })] },
  };
  await assert.rejects(exerciseOperation({ ...args, expectedPosts: [request({ method: 'GetVersion' }).replace('GetVersion', 'GetVersiom')] }), /не совпало побайтно/);
  await assert.rejects(exerciseOperation({ ...args, op: { name: 'GetDomains' } }), /не опубликован/);
});

test('exerciseOperation: arguments null передаётся как есть — ответ JSON-RPC без result, проверочная функция получает undefined, тип её параметра допускает отсутствие кадра, POST нет', async () => {
  // Типовая проверка: на прежнем `(result: CycleFrame) => void` присваивание не компилируется (`undefined extends CycleFrame` — ложь).
  const accepts: undefined extends Parameters<Extract<FrameExpectation, (...args: never[]) => void>>[0] ? true : false = true;
  assert.equal(accepts, true);
  let received = 'не вызвана';
  const run = await exerciseOperation({
    op: { name: 'GetVersion' }, argv: ['--allow-rule=name:GetVersion', '--allow-insecure-http'], calls: [{ arguments: null }],
    fixture: { protocol: 'http', replies: [] },
    expectedFrames: [(frame) => { received = frame === undefined ? 'undefined' : 'кадр'; }],
  });
  assert.equal(received, 'undefined');
  assert.deepEqual(run.frames, [undefined]);
  assert.equal(run.posts.length, 0);
  assert.deepEqual(run.counters, { tcp: 0, tls: 0, posts: 0, unexpected: 0, oversize: 0 });
});
