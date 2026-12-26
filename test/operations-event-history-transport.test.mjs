// События из архива (история событий): пять операций по ШТАТНОМУ bootstrap и макету SOAP на loopback (HTTP, withServer из op-kit; штатный реестр, набор операторских сеансов принят — настоящий OpenSession): листинг без сети с точными
// аннотациями и схемами (sessionRef обязателен у S2, sessionID и eventHistorySessionID в схемах нет, mcpCursor только у GetEvents), полный цикл Open sessionRef → OpenEventHistorySession → Count → Result →
// CloseEventHistorySession → CloseSession в обеих версиях SOAP с точными телами и SOAPAction (шесть POST), ссылки после закрытия, S2 не открывает внутренний сеанс даже при --internal-session=allow,
// GetEvents — три POST без ссылки и один по ссылке, --max-soap-response у GetEventHistoryResult (native, без частичной выдачи), ключи и пароль не выдаются ни в stdout, ни в stderr при всех исходах.
import assert from 'node:assert/strict';
import test from 'node:test';
import { fault, request } from './helpers/expected-xml.mjs';
import { CREDENTIALS, CATALOG_FLAG, S1_ARGV, withServer, xmlReply } from './helpers/op-kit.mjs';
import { assertKeyAbsent } from './helpers/leak-detect.mjs';
import { closeReply, openReply as sessionOpenReply } from './helpers/session-kit.mjs';
import { G, NIL_GUID, NIL_PARAMS, SKEYS, VERSIONS, anyTyped, closeBody, closeReplyEmpty, countBody, countReply, eventObjectXml, eventsReply, openBody, openReply, resultBody, resultReply } from './helpers/event-history-kit.mjs';

const CRED = [`--username=${CREDENTIALS.username}`, `--password=${CREDENTIALS.password}`];
const NAMES = ['OpenSession', 'OpenEventHistorySession', 'GetEventHistoryResultCount', 'GetEventHistoryResult', 'CloseEventHistorySession', 'CloseSession', 'GetEvents'];
const EVENT_HISTORY_OPS = ['OpenEventHistorySession', 'GetEventHistoryResultCount', 'GetEventHistoryResult', 'CloseEventHistorySession', 'GetEvents'];
const argvFor = (names = NAMES, ...extra) => [CATALOG_FLAG, '--allow-insecure-http', ...CRED, `--allow-rule=name:${names.join(',')}`, ...extra];
const ACTION = 'http://parsec.ru/Parsec3IntergationService/';
const errorOf = (frame) => frame.structuredContent.error;
const LEAKS = [SKEYS.session, SKEYS.report, CREDENTIALS.password];
const FIELDS = [G(0x71), G(0x72)];

test('листинг: ноль соединений и POST до вызова; пять операций истории событий с честными аннотациями (Open — все подсказки false, Count/Result/GetEvents — readOnly+idempotent, Close — все false), у S2 sessionRef обязателен, sessionID и eventHistorySessionID в схемах нет, mcpCursor только у GetEvents (у GetEventHistoryResult страниц MCP нет — native); заголовки «Название (Имя)»', async () => {
  const out = await withServer({ argv: [CATALOG_FLAG, '--allow-insecure-http', `--allow-rule=name:${EVENT_HISTORY_OPS.join(',')}`, '--internal-session=allow', ...CRED], replies: [] }, ({ listTools }) => listTools());
  assert.equal(out.code, 0, out.stderr);
  assert.deepEqual([out.counters.tcp, out.counters.posts], [0, 0]);
  const tools = new Map(out.value.map((tool) => [tool.name, tool]));
  assert.deepEqual([...tools.keys()].sort(), [...EVENT_HISTORY_OPS].sort());
  const hints = (name) => ['readOnlyHint', 'idempotentHint', 'destructiveHint', 'openWorldHint'].map((key) => tools.get(name).annotations[key]);
  assert.deepEqual(hints('OpenEventHistorySession'), [false, false, false, true]);
  assert.deepEqual(hints('CloseEventHistorySession'), [false, false, false, true]);
  for (const name of ['GetEventHistoryResultCount', 'GetEventHistoryResult', 'GetEvents']) assert.deepEqual(hints(name), [true, true, false, true], name);
  const required = (name) => [...(tools.get(name).inputSchema.required ?? [])].sort();
  assert.deepEqual(required('OpenEventHistorySession'), ['sessionRef']);
  assert.deepEqual(required('GetEventHistoryResultCount'), ['reportRef', 'sessionRef']);
  assert.deepEqual(required('CloseEventHistorySession'), ['reportRef', 'sessionRef']);
  assert.deepEqual(required('GetEventHistoryResult'), ['count', 'offset', 'reportRef', 'sessionRef']);
  for (const [name, tool] of tools) {
    const props = Object.keys(tool.inputSchema.properties ?? tool.inputSchema.oneOf?.[0]?.properties ?? {});
    for (const forbidden of ['sessionID', 'eventHistorySessionID', 'userName', 'password']) assert.ok(!props.includes(forbidden), `${name}: ${forbidden} в схеме`);
    assert.match(tool.title, new RegExp(`\\(${name}\\)$`));
    assert.equal(props.includes('mcpCursor') || JSON.stringify(tool.inputSchema).includes('mcpCursor'), name === 'GetEvents', `${name}: mcpCursor`);
    assert.ok(tool.description.length > 0 && [...tool.description].length <= 400, `${name}: описание ≤400 кодовых точек`);
  }
  assert.ok(!JSON.stringify(tools.get('GetEvents').inputSchema.required ?? []).includes('sessionRef'), 'у S1 sessionRef необязателен');
  assert.ok(Object.keys(tools.get('OpenEventHistorySession').inputSchema.properties).includes('parameters'));
});

for (const version of VERSIONS) {
  test(`SOAP ${version} по stdio: полный цикл OpenSession → OpenEventHistorySession → Count → Result → CloseEventHistorySession → CloseSession — шесть POST с точными телами, SOAPAction/Content-Type, ключи подставляет MCP, в выдаче только ссылки; ссылки после закрытия — ref_invalid без POST; --internal-session не нужен`, async () => {
    const events = [eventObjectXml([anyTyped('xs:string', 'Тестовый человек'), anyTyped('xs:int', '5')])];
    const replies = [sessionOpenReply({ version }), openReply({ version }), countReply('1', version), resultReply(events, version), closeReplyEmpty(version), closeReply(version)];
    const out = await withServer({ argv: argvFor(), replies, version }, async ({ call }) => {
      const sessionRef = (await call('OpenSession', {})).result.structuredContent.data.Value.sessionRef;
      const opened = (await call('OpenEventHistorySession', { sessionRef, parameters: NIL_PARAMS })).result;
      const reportRef = opened.structuredContent.data.reportRef;
      const frames = { opened };
      frames.count = (await call('GetEventHistoryResultCount', { sessionRef, reportRef })).result;
      frames.result = (await call('GetEventHistoryResult', { sessionRef, reportRef, fields: FIELDS, offset: 0, count: 100 })).result;
      frames.close = (await call('CloseEventHistorySession', { sessionRef, reportRef })).result;
      frames.again = (await call('GetEventHistoryResultCount', { sessionRef, reportRef })).result;
      frames.closeSession = (await call('CloseSession', { sessionRef })).result;
      frames.afterSession = (await call('OpenEventHistorySession', { sessionRef, parameters: NIL_PARAMS })).result;
      return { frames, sessionRef, reportRef };
    });
    assert.equal(out.code, 0, out.stderr);
    const { frames, reportRef } = out.value;
    assert.deepEqual(['opened', 'count', 'result', 'close', 'closeSession'].map((key) => frames[key].isError), [undefined, undefined, undefined, undefined, undefined]);
    assert.match(reportRef, /^rpt_/);
    assert.equal(frames.count.structuredContent.data, 1);
    assert.deepEqual(frames.result.structuredContent.data, [{ Values: [{ type: 'xs:string', lexical: 'Тестовый человек' }, { type: 'xs:int', lexical: '5' }] }]);
    assert.deepEqual([frames.close.structuredContent.mcp.dataState, 'data' in frames.close.structuredContent], ['absent', false]);
    assert.deepEqual([errorOf(frames.again).code, errorOf(frames.afterSession).code], ['ref_invalid', 'ref_invalid'], 'после закрытия отчёта и сеанса — без POST');
    assert.equal(out.posts.length, 6, 'ровно по одному POST на вызов; закрытые ссылки до сети не дошли');
    const cred = [['userName', CREDENTIALS.username], ['password', CREDENTIALS.password]];
    const expected = [request({ version, method: 'OpenSession', fields: [['domain', undefined], ...cred] }), openBody(version, NIL_PARAMS), countBody(version), resultBody(version, { fields: FIELDS, offset: 0, count: 100 }), closeBody(version), request({ version, method: 'CloseSession', fields: [['sessionID', SKEYS.session]] })];
    assert.deepEqual(out.posts.map((post) => post.text), expected);
    for (const [index, name] of ['OpenSession', 'OpenEventHistorySession', 'GetEventHistoryResultCount', 'GetEventHistoryResult', 'CloseEventHistorySession', 'CloseSession'].entries()) {
      const headers = out.posts[index].headers;
      if (version === '1.1') assert.deepEqual([headers['content-type'].split(';')[0], headers.soapaction], ['text/xml', `"${ACTION}${name}"`], name);
      else assert.deepEqual([headers['content-type'].split(';')[0], headers['content-type'].includes(`action="${ACTION}${name}"`), headers.soapaction], ['application/soap+xml', true, undefined], name);
    }
    const text = JSON.stringify(out.value.frames) + out.stderr;
    for (const key of LEAKS) assertKeyAbsent(text, 'выдача', key);
  });
}

test('S2 не открывает внутренний сеанс даже при --internal-session=allow: без sessionRef — invalid_arguments, ноль соединений и POST; со ссылкой от OpenSession GetEvents (S1) — один POST метода, без ссылки при allow — три POST, при deny — internal_session_denied без сети', async () => {
  const bare = await withServer({ argv: [...S1_ARGV, `--allow-rule=name:${EVENT_HISTORY_OPS.join(',')}`], replies: [] }, async ({ call }) => [
    (await call('OpenEventHistorySession', { parameters: NIL_PARAMS })).result, (await call('GetEventHistoryResultCount', { reportRef: 'rpt_x' })).result, (await call('GetEventHistoryResult', { offset: 0, count: 1 })).result, (await call('CloseEventHistorySession', {})).result]);
  assert.deepEqual(bare.value.map((frame) => errorOf(frame).code), ['invalid_arguments', 'invalid_arguments', 'invalid_arguments', 'invalid_arguments']);
  assert.deepEqual([bare.counters.tcp, bare.counters.posts], [0, 0], 'внутренний вход не выполнялся');
  const ARGS = { TerritoryID: G(0xa1), PersNodeID: NIL_GUID, dtFrom: '2026-09-01T00:00:00', dtTo: '2026-09-02T00:00:00' };
  const withRef = await withServer({ argv: argvFor(['OpenSession', 'GetEvents', 'CloseSession']), replies: [sessionOpenReply(), eventsReply({ result: 0 }), closeReply()] }, async ({ call }) => {
    const sessionRef = (await call('OpenSession', {})).result.structuredContent.data.Value.sessionRef;
    return [(await call('GetEvents', { sessionRef, ...ARGS })).result, (await call('CloseSession', { sessionRef })).result];
  });
  assert.deepEqual(withRef.value.map((frame) => frame.isError), [undefined, undefined]);
  assert.equal(withRef.posts.length, 3, 'Open, метод по ссылке (один POST), Close');
  assert.ok(withRef.posts[1].text.includes(`<sessionID>${SKEYS.session}</sessionID>`), 'метод S1 по ссылке несёт ключ сеанса, подставленный MCP');
  const denied = await withServer({ argv: [CATALOG_FLAG, '--allow-insecure-http', '--internal-session=deny', '--allow-rule=name:GetEvents'], replies: [] }, ({ call }) => call('GetEvents', ARGS));
  assert.deepEqual([errorOf(denied.value.result).code, denied.counters.tcp, denied.counters.posts], ['internal_session_denied', 0, 0]);
});

test('GetEventHistoryResult (native) и --max-soap-response: ответ больше предела — soap_response_limit без усечения и без data, ровно один POST метода, повтор не выполняется; ссылка отчёта сохраняется и годится для следующего вызова; ключи не выдаются', async () => {
  const big = resultReply([eventObjectXml([anyTyped('xs:string', 'x'.repeat(4000))])]);
  const small = resultReply([eventObjectXml([anyTyped('xs:string', 'ok')])]);
  const out = await withServer({ argv: argvFor(['OpenSession', 'OpenEventHistorySession', 'GetEventHistoryResult'], '--max-soap-response=1024'), replies: [sessionOpenReply(), openReply(), big, small] }, async ({ call }) => {
    const sessionRef = (await call('OpenSession', {})).result.structuredContent.data.Value.sessionRef;
    const reportRef = (await call('OpenEventHistorySession', { sessionRef, parameters: NIL_PARAMS })).result.structuredContent.data.reportRef;
    const refused = (await call('GetEventHistoryResult', { sessionRef, reportRef, fields: [G(1)], offset: 0, count: 1000 })).result;
    const next = (await call('GetEventHistoryResult', { sessionRef, reportRef, fields: [G(1)], offset: 0, count: 1 })).result;
    return { refused, next };
  });
  const { refused, next } = out.value;
  assert.deepEqual([refused.isError, errorOf(refused).code, 'data' in refused.structuredContent, errorOf(refused).outcome], [true, 'soap_response_limit', false, null]);
  assert.equal(out.posts.length, 4, 'повторного запроса после отказа нет: Open, Open отчёта, большой, маленький');
  assert.equal(next.structuredContent.data[0].Values[0].lexical, 'ok', 'ссылка жива');
  assert.ok(!JSON.stringify(out.value).includes('xxxxxxxx'), 'частичной выдачи нет');
  for (const key of LEAKS) assertKeyAbsent(JSON.stringify(out.value) + out.stderr, 'выдача', key);
});

test('по stdio при всех исходах: отказ и неизвестный исход открытия, Fault при закрытии отчёта, значение Values с ключом — ключи сеанса и отчёта и пароль не выдаются ни в кадрах, ни в stderr; повторов Open и Close нет', async () => {
  const marker = 'SYNTH-REPORT-FAULT-PRIVATE';
  const faultReply = { status: 500, body: fault({ text: `${marker} ${SKEYS.report}` }), contentType: 'text/xml' };
  assert.ok(faultReply.body.includes(marker), 'маркер передаётся в SOAP Fault');
  const replies = [sessionOpenReply(), openReply({ result: -1, message: `нет доступа ${SKEYS.report}` }), xmlReply('OpenEventHistorySession', ''), openReply(), resultReply([eventObjectXml([anyTyped('xs:string', SKEYS.session)])]), faultReply, closeReplyEmpty(), closeReply()];
  const out = await withServer({ argv: argvFor(), replies }, async ({ call }) => {
    const sessionRef = (await call('OpenSession', {})).result.structuredContent.data.Value.sessionRef;
    const frames = [];
    frames.push((await call('OpenEventHistorySession', { sessionRef, parameters: NIL_PARAMS })).result);
    frames.push((await call('OpenEventHistorySession', { sessionRef, parameters: NIL_PARAMS })).result);
    const opened = (await call('OpenEventHistorySession', { sessionRef, parameters: NIL_PARAMS })).result;
    frames.push(opened);
    const reportRef = opened.structuredContent.data.reportRef;
    frames.push((await call('GetEventHistoryResult', { sessionRef, reportRef, fields: [G(1)], offset: 0, count: 1 })).result);
    frames.push((await call('CloseEventHistorySession', { sessionRef, reportRef })).result);
    frames.push((await call('CloseEventHistorySession', { sessionRef, reportRef })).result);
    frames.push((await call('CloseSession', { sessionRef })).result);
    return frames;
  });
  const frames = out.value;
  assert.deepEqual(frames.map((frame) => frame.structuredContent.mcp?.outcome ?? errorOf(frame)?.outcome ?? errorOf(frame)?.code ?? null), ['rejected', 'unknown', null, 'unsafe_output', 'unknown', null, null]);
  assert.equal(out.posts.length, 8, 'по одному POST на вызов: повторов нет');
  const refused = frames[4];
  assert.deepEqual([refused.isError, errorOf(refused).code, errorOf(refused).outcome, errorOf(refused).phase], [true, 'soap_fault', 'unknown', 'method']);
  for (const channel of [JSON.stringify(refused.structuredContent), refused.content[0].text, out.stderr]) assert.ok(!channel.includes(marker));
  const text = JSON.stringify(frames) + out.stderr;
  for (const key of LEAKS) assertKeyAbsent(text, 'выдача', key);
});
