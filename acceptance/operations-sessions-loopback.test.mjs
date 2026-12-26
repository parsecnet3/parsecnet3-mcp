// Операторские сеансы (OpenSession, OpenSessionWithInLocale, ContinueSession, CloseSession): четыре операции на НАСТОЯЩЕМ stdio под --permission и наблюдателем Socket.connect, HTTPS-макет на loopback с одноразовым сертификатом (NODE_EXTRA_CA_CERTS), штатный src/server.mjs и
// штатный реестр (набор операторских сеансов принят). Сценарий на обеих версиях SOAP: ноль попыток соединения до первого вызова (барьер — отдельный процесс с теми же аргументами), в списке только выбранные имена, Open → метод S1 по sessionRef
// → Continue → Close — четыре POST с точными телами, ключ сеанса и пароль не попадают в stdout/stderr, закрытая ссылка — ref_invalid без POST; отказ службы при входе (Result=-1) — rejected без ссылки; Fault при
// закрытии — unknown, ссылка сохраняется и закрывается явной второй попыткой; отрицательный TLS без доверия к сертификату — transport_failed/not_sent, ни одного POST. Синтетические значения; службы нет.
// При REQUIRE_LOOPBACK_TLS=1 пропуск TLS — провал.
import assert from 'node:assert/strict';
import test from 'node:test';
import { assertNoAttemptsBeforeCall, call, listAllTools, runKernelStdio } from './helpers/kernel-stdio.mjs';
import { CREDENTIALS, stringResult } from '../test/helpers/op-kit.mjs';
import { fault, request } from '../test/helpers/expected-xml.mjs';
import { xmlReply } from '../test/helpers/integ-samples.mjs';
import { SKEYS, closeReply, continueReply, openReply } from '../test/helpers/session-kit.mjs';
import { FixtureUnavailableError, withSoapFixture } from '../test/helpers/soap-fixture.mjs';

const NAMES = ['OpenSession', 'GetFreeStockIdentifier', 'ContinueSession', 'CloseSession'];
const NIL_GROUP = '00000000-0000-0000-0000-000000000000';
const argvFor = (version, extra = []) => ['--catalog=2026.09', `--username=${CREDENTIALS.username}`, `--password=${CREDENTIALS.password}`, `--allow-rule=name:${NAMES.join(',')}`, `--soap=${version}`, ...extra];
const FORBIDDEN = [SKEYS.session, CREDENTIALS.password];

async function tlsOrSkip(t, body) {
  try { return await body(); } catch (error) { if (error instanceof FixtureUnavailableError) { t.skip(error.message); return undefined; } throw error; }
}
/** Полный прогон: барьер «ноль до вызова», затем интерактивный обмен `script(io)` в том же запуске; возвращает { result, posts, counters }. */
function exchange(version, replies, script, extra = []) {
  return withSoapFixture({ protocol: 'https', version, replies }, async (fx) => {
    const args = [...argvFor(version, extra), `--endpoint=${fx.endpoint}`];
    const barrier = await assertNoAttemptsBeforeCall({ args, cert: fx.caFile, forbidden: FORBIDDEN });
    assert.deepEqual(fx.counters(), { tcp: 0, tls: 0, posts: 0, unexpected: 0, oversize: 0 }, 'до первого вызова макет не видел соединений');
    const frames = [];
    let list;
    const exit = await runKernelStdio({ args, cert: fx.caFile, forbidden: FORBIDDEN, barrier: barrier.barrier, exchange: async (io) => { list = await listAllTools(io); await script({ io, frames }); } });
    return { exit, frames, list };
  });
}
const send = async (io, frames, id, name, args) => { io.send(call(id, name, args)); const frame = (await io.read(id)).result; frames.push(frame); return frame; };

for (const version of ['1.1', '1.2']) {
  test(`SOAP ${version} по stdio/TLS: Open → метод S1 по sessionRef → Continue → Close — четыре POST с точными телами, список только выбранных имён, ключ и пароль не выдаются, закрытая ссылка — ref_invalid без POST, код выхода 0`, async (t) => {
    await tlsOrSkip(t, async () => {
      const replies = [openReply({ version }), xmlReply('GetFreeStockIdentifier', stringResult('GetFreeStockIdentifier', { result: 0, value: 'КОД' }), version), continueReply(0, version), closeReply(version)];
      const { result, posts, counters } = await exchange(version, replies, async ({ io, frames }) => {
        const opened = await send(io, frames, 10, 'OpenSession', {});
        const sessionRef = opened.structuredContent.data.Value.sessionRef;
        await send(io, frames, 11, 'GetFreeStockIdentifier', { sessionRef, expectedAccessGroupID: NIL_GROUP });
        await send(io, frames, 12, 'ContinueSession', { sessionRef });
        await send(io, frames, 13, 'CloseSession', { sessionRef });
        await send(io, frames, 14, 'ContinueSession', { sessionRef });
      });
      assert.equal(result.exit.code, 0, result.exit.stderr);
      assert.deepEqual(result.list.map((tool) => tool.name).sort(), [...NAMES].sort());
      assert.deepEqual(result.frames.slice(0, 4).map((frame) => frame.isError), [undefined, undefined, undefined, undefined]);
      assert.deepEqual([result.frames[4].isError, result.frames[4].structuredContent.error.code, result.frames[4].structuredContent.error.outcome], [true, 'ref_invalid', 'not_sent']);
      const cred = [['userName', CREDENTIALS.username], ['password', CREDENTIALS.password]];
      const expected = [request({ version, method: 'OpenSession', fields: [['domain', undefined], ...cred] }), request({ version, method: 'GetFreeStockIdentifier', fields: [['sessionID', SKEYS.session], ['expectedAccessGroupID', NIL_GROUP]] }),
        request({ version, method: 'ContinueSession', fields: [['sessionID', SKEYS.session]] }), request({ version, method: 'CloseSession', fields: [['sessionID', SKEYS.session]] })];
      assert.deepEqual(posts.map((post) => post.body.toString('utf8')), expected);
      assert.deepEqual([counters.posts, counters.unexpected, counters.oversize], [4, 0, 0]);
      assert.ok(!JSON.stringify(result.frames).includes(SKEYS.session) && !result.exit.stderr.includes(SKEYS.session) && !result.exit.stderr.includes(CREDENTIALS.password));
    });
  });
}

test('по stdio/TLS: отказ службы при входе (Result=-1) — rejected без ссылки; Fault при закрытии — unknown, ссылка сохраняется, явная вторая попытка закрывает сеанс; ровно по одному POST на вызов, текст Fault не выдаётся', async (t) => {
  await tlsOrSkip(t, async () => {
    const refused = await exchange('1.1', [openReply({ result: -1, message: 'неверный пароль', value: null })], async ({ io, frames }) => { await send(io, frames, 10, 'OpenSession', {}); });
    assert.equal(refused.result.exit.code, 0);
    assert.deepEqual([refused.result.frames[0].isError, refused.result.frames[0].structuredContent.mcp.outcome, refused.result.frames[0].structuredContent.data.Result, refused.posts.length], [true, 'rejected', -1, 1]);
    const faulty = { status: 500, body: fault({ text: 'SYNTH-FAULT-TEXT' }), contentType: 'text/xml; charset=utf-8' };
    const closing = await exchange('1.1', [openReply(), faulty, closeReply()], async ({ io, frames }) => {
      const sessionRef = (await send(io, frames, 10, 'OpenSession', {})).structuredContent.data.Value.sessionRef;
      await send(io, frames, 11, 'CloseSession', { sessionRef });
      await send(io, frames, 12, 'CloseSession', { sessionRef });
      await send(io, frames, 13, 'CloseSession', { sessionRef });
    });
    const [, first, second, third] = closing.result.frames;
    assert.deepEqual([first.structuredContent.error.code, first.structuredContent.error.outcome, second.isError, third.structuredContent.error.code], ['soap_fault', 'unknown', undefined, 'ref_invalid']);
    assert.equal(closing.posts.length, 3);
    assert.ok(!JSON.stringify(closing.result.frames).includes('SYNTH-FAULT-TEXT'));
  });
});

test('отрицательный TLS: без доверия к сертификату запрос не доставляется — OpenSession даёт transport_failed с исходом not_sent, ссылки нет, ни одного POST; ключ, пароль и адрес не выдаются', async (t) => {
  await tlsOrSkip(t, async () => {
    const { result, posts } = await withSoapFixture({ protocol: 'https', replies: [openReply()] }, async (fx) => {
      let answer;
      const exit = await runKernelStdio({ args: [...argvFor('1.1'), `--endpoint=${fx.endpoint}`], cert: null, forbidden: ['127.0.0.1', ...FORBIDDEN], exchange: async (io) => { await listAllTools(io); io.send(call(5, 'OpenSession', {})); answer = (await io.read(5)).result; } });
      return { exit, answer };
    });
    assert.equal(result.answer.isError, true);
    assert.deepEqual([result.answer.structuredContent.error.code, result.answer.structuredContent.error.outcome], ['transport_failed', 'not_sent']);
    assert.equal(posts.length, 0, 'без доверия POST не дошёл');
    assert.ok(!JSON.stringify(result.answer).includes('sessionRef'));
  });
});
