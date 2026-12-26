// Пример-тест тестовой оснастки: exerciseOperation (acceptance/helpers/exercise-operation.mjs) на операции ядра GetVersion штатного входа по loopback-HTTP.
// Для образцов ядра (непубликуемые операции) тот же вызов получает `entry` — тестовый вход вне src/.
import assert from 'node:assert/strict';
import test from 'node:test';
import { exerciseOperation } from './helpers/exercise-operation.mjs';
import { request, response } from '../test/helpers/expected-xml.mjs';

const VERSION = '9.9.9.9-test';

test('exerciseOperation: GetVersion — точное тело POST побайтно, кадр ответа, ноль до вызова, счётчики макета', async () => {
  const run = await exerciseOperation({
    op: { name: 'GetVersion' },
    argv: ['--allow-rule=name:GetVersion', '--allow-insecure-http'],
    fixture: { protocol: 'http', replies: [response({ method: 'GetVersion', contents: `<GetVersionResult>${VERSION}</GetVersionResult>` })] },
    calls: [{ arguments: {} }],
    expectedPosts: [Buffer.from(request({ method: 'GetVersion' }), 'utf8')],
    expectedFrames: [(frame) => { assert.equal(frame.isError, undefined); assert.deepEqual(frame.structuredContent, { operation: 'GetVersion', data: VERSION, mcp: {} }); }],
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
