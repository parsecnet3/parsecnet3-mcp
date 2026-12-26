// Операторские сеансы (OpenSession, OpenSessionWithInLocale, ContinueSession, CloseSession): четыре операции по ШТАТНОМУ bootstrap и макету SOAP на loopback (HTTP, withServer/runKernel из op-kit): обе версии SOAP с точными телами и заголовками, листинг без сети и без реквизитов
// в схемах, цикл Open → метод S1 по sessionRef → Continue → Close по настоящему stdio-кадру, истечение ссылки по реальным часам (--ref-ttl), образцы S2 тестового реестра при принятом наборе операторских сеансов
// и допуск: набор принят — S2 не blocked_dependency, а без набора в тестовом реестре — blocked. Службы нет: синтетические значения.
import assert from 'node:assert/strict';
import test from 'node:test';
import { request } from './helpers/expected-xml.mjs';
import { CREDENTIALS, xmlReply } from './helpers/integ-samples.mjs';
import { CATALOG_FLAG, runKernel, stringResult, withServer } from './helpers/op-kit.mjs';
import { SKEYS, closeReply, continueReply, openReply } from './helpers/session-kit.mjs';
import { BASE_REGISTRY, SYN_S2_CLOSE, SYN_S2_OPEN, SYN_S2_SCALAR, withOps } from './helpers/synthetic-ops.mjs';
import { REGISTRY } from '../src/registry.mjs';

const CRED = [`--username=${CREDENTIALS.username}`, `--password=${CREDENTIALS.password}`];
const FOUR = ['OpenSession', 'OpenSessionWithInLocale', 'ContinueSession', 'CloseSession'];
const NIL_GROUP = '00000000-0000-0000-0000-000000000000';
const errorOf = (frame) => frame.structuredContent.error;
const ACTION = 'http://parsec.ru/Parsec3IntergationService/';

test('листинг четырёх сеансов: ноль соединений и POST до вызова, четыре имени с честными аннотациями (все подсказки false, openWorld true), в схемах входа нет userName и password, у открывателей нет sessionRef, у Continue/Close sessionRef обязателен', async () => {
  const out = await withServer({ argv: [CATALOG_FLAG, '--allow-insecure-http', ...CRED, `--allow-rule=name:${FOUR.join(',')}`], replies: [] }, ({ listTools }) => listTools());
  assert.equal(out.code, 0);
  assert.deepEqual([out.counters.tcp, out.counters.posts], [0, 0]);
  assert.deepEqual(out.value.map((tool) => tool.name).sort(), [...FOUR].sort());
  for (const tool of out.value) {
    assert.deepEqual([tool.annotations.readOnlyHint, tool.annotations.idempotentHint, tool.annotations.destructiveHint, tool.annotations.openWorldHint], [false, false, false, true], tool.name);
    const props = Object.keys(tool.inputSchema.properties);
    for (const forbidden of ['userName', 'password', 'sessionID']) assert.ok(!props.includes(forbidden), `${tool.name}: ${forbidden} в схеме`);
    assert.equal(props.includes('sessionRef'), tool.name === 'ContinueSession' || tool.name === 'CloseSession', tool.name);
    if (props.includes('sessionRef')) assert.deepEqual(tool.inputSchema.required, ['sessionRef'], tool.name);
    assert.match(tool.title, new RegExp(`\\(${tool.name}\\)$`));
  }
});

for (const version of ['1.1', '1.2']) {
  test(`SOAP ${version} по stdio: Open → метод S1 по sessionRef → Continue → Close — четыре POST с точными телами, SOAPAction/Content-Type, ключ подставлен MCP, в выдаче только ссылка; закрытая ссылка — ref_invalid без POST; --internal-session не нужен`, async () => {
    const replies = [openReply({ version }), xmlReply('GetFreeStockIdentifier', stringResult('GetFreeStockIdentifier', { result: 0, value: 'КОД' }), version), continueReply(0, version), closeReply(version)];
    const out = await withServer({ argv: [CATALOG_FLAG, '--allow-insecure-http', ...CRED, '--allow-rule=name:OpenSession,GetFreeStockIdentifier,ContinueSession,CloseSession'], replies, version }, async ({ call }) => {
      const opened = (await call('OpenSession', {})).result;
      const sessionRef = opened.structuredContent.data.Value.sessionRef;
      const frames = [opened];
      frames.push((await call('GetFreeStockIdentifier', { sessionRef, expectedAccessGroupID: NIL_GROUP })).result);
      frames.push((await call('ContinueSession', { sessionRef })).result);
      frames.push((await call('CloseSession', { sessionRef })).result);
      frames.push((await call('ContinueSession', { sessionRef })).result);
      return frames;
    });
    assert.equal(out.code, 0, out.stderr);
    assert.deepEqual(out.value.slice(0, 4).map((frame) => frame.isError), [undefined, undefined, undefined, undefined]);
    assert.equal(errorOf(out.value[4]).code, 'ref_invalid');
    assert.equal(out.posts.length, 4, 'по одному POST на вызов; закрытая ссылка до сети не дошла');
    const cred = [['userName', CREDENTIALS.username], ['password', CREDENTIALS.password]];
    const expected = [request({ version, method: 'OpenSession', fields: [['domain', undefined], ...cred] }), request({ version, method: 'GetFreeStockIdentifier', fields: [['sessionID', SKEYS.session], ['expectedAccessGroupID', NIL_GROUP]] }),
      request({ version, method: 'ContinueSession', fields: [['sessionID', SKEYS.session]] }), request({ version, method: 'CloseSession', fields: [['sessionID', SKEYS.session]] })];
    assert.deepEqual(out.posts.map((post) => post.text), expected);
    for (const [index, name] of ['OpenSession', 'GetFreeStockIdentifier', 'ContinueSession', 'CloseSession'].entries()) {
      const headers = out.posts[index].headers;
      if (version === '1.1') assert.deepEqual([headers['content-type'].split(';')[0], headers.soapaction], ['text/xml', `"${ACTION}${name}"`], name);
      else assert.deepEqual([headers['content-type'].split(';')[0], headers['content-type'].includes(`action="${ACTION}${name}"`), headers.soapaction], ['application/soap+xml', true, undefined], name);
    }
    assert.ok(!JSON.stringify(out.value).includes(SKEYS.session), 'ключ сеанса в выдаче отсутствует');
  });
}

test('истечение ссылки по реальным часам (--ref-ttl=1): через 1,2 с ссылка — ref_expired, исход not_sent, POST не отправляется (локальный срок службе не сообщается); после ref_expired ни Continue, ни Close, ни метод S1 не доходят до сети', async () => {
  const out = await withServer({ argv: [CATALOG_FLAG, '--allow-insecure-http', ...CRED, '--ref-ttl=1', '--allow-rule=name:OpenSession,GetFreeStockIdentifier,ContinueSession,CloseSession'], replies: [openReply()] }, async ({ call }) => {
    const sessionRef = (await call('OpenSession', {})).result.structuredContent.data.Value.sessionRef;
    await new Promise((wake) => setTimeout(wake, 1200));
    return [(await call('ContinueSession', { sessionRef })).result, (await call('CloseSession', { sessionRef })).result, (await call('GetFreeStockIdentifier', { sessionRef, expectedAccessGroupID: NIL_GROUP })).result];
  });
  assert.deepEqual(out.value.map((frame) => [errorOf(frame).code, errorOf(frame).outcome]), [['ref_expired', 'not_sent'], ['ref_expired', 'not_sent'], ['ref_expired', null]]);
  assert.equal(out.posts.length, 1, 'только открытие');
});

test('образцы S2 тестового реестра при принятом наборе операторских сеансов: Open → открытие отчёта по sessionRef → метод отчёта → закрытие отчёта → Close — пять POST, ни одного внутреннего цикла, ключи сеанса и отчёта в выдаче нет; предпросмотр — состояние, а не blocked_dependency', async () => {
  const registry = withOps(REGISTRY, [SYN_S2_OPEN, SYN_S2_SCALAR, SYN_S2_CLOSE]);
  const names = ['OpenSession', 'CloseSession', 'OpenEventHistorySession', 'GetEventHistoryResultCount', 'CloseEventHistorySession'];
  const preview = JSON.parse((await runKernel({ argv: [CATALOG_FLAG, '--preview', `--allow-rule=name:${names.join(',')}`], registry })).stdout);
  assert.deepEqual([preview.blocked ?? 0, preview.selected.length], [0, 5]);
  assert.deepEqual(preview.selected, [...names].sort(), 'выбор — отсортированный список имён');
  assert.deepEqual(preview.rows.map((row) => row.state), ['ready', 'ready', 'ready', 'ready', 'ready']);
  const guid = (name) => xmlReply(name, `<${name}Result><Result>0</Result><Value>${SKEYS.report}</Value></${name}Result>`);
  const replies = [openReply(), guid('OpenEventHistorySession'), xmlReply('GetEventHistoryResultCount', '<GetEventHistoryResultCountResult>3</GetEventHistoryResultCountResult>'), xmlReply('CloseEventHistorySession', ''), closeReply()];
  const out = await withServer({ argv: [CATALOG_FLAG, '--allow-insecure-http', ...CRED, `--allow-rule=name:${names.join(',')}`], replies, registry }, async ({ call }) => {
    const sessionRef = (await call('OpenSession', {})).result.structuredContent.data.Value.sessionRef;
    const report = (await call('OpenEventHistorySession', { sessionRef })).result;
    const reportRef = report.structuredContent.data.reportRef;
    const frames = [report];
    frames.push((await call('GetEventHistoryResultCount', { sessionRef, reportRef })).result, (await call('CloseEventHistorySession', { sessionRef, reportRef })).result, (await call('CloseSession', { sessionRef })).result);
    return frames;
  });
  assert.equal(out.code, 0, out.stderr);
  assert.deepEqual(out.value.map((frame) => frame.isError), [undefined, undefined, undefined, undefined]);
  assert.equal(out.value[1].structuredContent.data, 3);
  assert.equal(out.posts.length, 5);
  const text = JSON.stringify(out.value);
  assert.ok(!text.includes(SKEYS.session) && !text.includes(SKEYS.report), 'ключи сеанса и отчёта не выдаются');
  // без набора операторских сеансов (тестовый реестр на базе без операций) те же S2-образцы остаются blocked
  const noSessionSet = withOps(BASE_REGISTRY, [SYN_S2_OPEN, SYN_S2_SCALAR, SYN_S2_CLOSE]);
  const blocked = JSON.parse((await runKernel({ argv: [CATALOG_FLAG, '--preview', '--allow-rule=name:OpenEventHistorySession,GetEventHistoryResultCount'], registry: noSessionSet })).stdout);
  assert.deepEqual([blocked.rows.filter((row) => row.state === 'blocked').map((row) => row.name).sort(), blocked.selected.length], [['GetEventHistoryResultCount', 'OpenEventHistorySession'], 0]);
});

test('--preview: все четыре сеанса — контракт, blocked 0; без операций ядра (тестовая база) они не выбираются; набор операторских сеансов принят в штатном реестре', async () => {
  const preview = JSON.parse((await runKernel({ argv: [CATALOG_FLAG, '--preview', `--allow-rule=name:${FOUR.join(',')}`] })).stdout);
  assert.deepEqual(preview.selected, ['CloseSession', 'ContinueSession', 'OpenSession', 'OpenSessionWithInLocale']);
  assert.deepEqual([preview.blocked ?? 0, preview.missing ?? 0], [0, 0]);
  const without = withOps(BASE_REGISTRY, []);
  const old = JSON.parse((await runKernel({ argv: [CATALOG_FLAG, '--preview', `--allow-rule=name:${FOUR.join(',')}`], registry: without })).stdout);
  assert.deepEqual([old.selected, old.rows.filter((row) => FOUR.includes(row.name)).map((row) => row.state)], [[], ['missing', 'missing', 'missing', 'missing']], 'без операций ядра — нет адаптера (отката нет)');
});
