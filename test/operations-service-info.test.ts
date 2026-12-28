import assert from 'node:assert/strict';
import test from 'node:test';
import type { Failure, Json, JsonObject, Page } from '../contracts/kernel.d.mts';
import { REGISTRY } from '../src/registry.ts';
import { CREDENTIALS, KEYS, CATALOG_FLAG, S1_ARGV, callOnceFrame as callOnce, closeReply, frameBytesOf, nilElement, openReply, resultOf, rig, runKernel, s1Posts, tag, toolCall, withServer, wrap, xmlReply } from './helpers/op-kit.ts';
import { escapeText, fault, request } from './helpers/expected-xml.ts';
import { assertKeyAbsent, assertValueAbsent } from './helpers/leak-detect.ts';
import type { CycleFrame } from './helpers/op-cycles.ts';
import type { FixtureRun } from './helpers/integ-run.ts';
import type { FixtureReply } from './helpers/soap-fixture.ts';

const SUBSCRIPTION = '11111111-2222-4333-8444-555555555555';
const S0 = [CATALOG_FLAG, '--allow-insecure-http'];
const VERSION = '  Parsec SDK α.01.2.3.4.5.6.7\n<&>\t ';
const DOMAIN = { NAME: ' Организация ', DESCRIPTION: `${'д'.repeat(310)}\n<&>\t`, VISITOR_CONTROL: false, IS_SYSTEM: true };
const domainXml = (record: typeof DOMAIN) => wrap('Domain', Object.entries(record).map(([field, value]) => tag(field, escapeText(value))).join(''));
const dataXml = (name: string, inner: string) => wrap(`${name}Result`, inner);
type CaseName = 'GetVersion' | 'GetDomains' | 'CheckRole' | 'EventsSubscribeCheck';
type Case = { args: Readonly<Record<string, string>>; xml: string; data: Json; s1?: true };
const CASES: Readonly<Record<CaseName, Case>> = {
  GetVersion: { args: {}, xml: escapeText(VERSION), data: VERSION },
  GetDomains: { args: {}, xml: domainXml(DOMAIN) + nilElement('Domain'), data: [DOMAIN, null] },
  CheckRole: { args: { roleName: 'TimesheetReader' }, xml: '<Result>0</Result><ErrorMessage/>', data: { Result: 0, ErrorMessage: '' }, s1: true },
  EventsSubscribeCheck: { args: { subscriptionID: SUBSCRIPTION }, xml: '<Result>0</Result><ErrorMessage>есть</ErrorMessage>', data: { Result: 0, ErrorMessage: 'есть' }, s1: true },
};
const opOf = (name: string) => {
  const op = REGISTRY.find((entry) => entry.name === name)!.operation;   // `!`: имя взято из реестра
  assert.ok(op, `${name}: должен быть доступен контракт`);
  return op;
};

/** Общая форма выдачи: данные или отказ; тесты читают только поля, которые есть в проверяемой ветви (иначе TypeError, как и раньше). */
type Out = { readonly operation: string; readonly data: Json; readonly mcp: { readonly close?: string; readonly outcome?: string; readonly dataState?: string; readonly warnings: readonly { readonly code: string }[]; readonly page?: Page }; readonly error: Failure['error'] };
/** Страница локальной пагинации: `data` — массив (items) или строка (json-bytes, base64). */
type Paged = { readonly data: readonly Json[] | string; readonly mcp: { readonly page: Page } };
function payload(frame: { readonly content: readonly { readonly type: string; readonly text: string }[]; readonly structuredContent: object }): Out {
  assert.deepEqual(frame.content.map(({ type }) => type), ['text']);
  assert.deepEqual(JSON.parse(frame.content[0]!.text), frame.structuredContent);   // `!`: единственный текстовый блок проверен строкой выше
  return frame.structuredContent as Out;   // `as`: форма выдачи — Out, ветвь определяет проверка
}

function assertClean(text: string, name: string) {
  assertKeyAbsent(text, name, KEYS.internal);
  for (const value of Object.values(CREDENTIALS)) assertValueAbsent(text, name, value);
}

async function invoke(name: CaseName, { args = CASES[name].args, contents = dataXml(name, CASES[name].xml), reply, flags = [], responseBudgetTest = false }: { args?: JsonObject; contents?: string; reply?: Exclude<FixtureReply, string>; flags?: readonly string[]; responseBudgetTest?: boolean } = {}) {
  let run: FixtureRun;
  if (CASES[name].s1) {
    run = (await callOnce({ name, args, contents, argv: flags, responseBudgetTest, ...(reply && { replies: [
      openReply('1.1', KEYS.internal), reply, closeReply('1.1'),
    ] }) })).run;
  } else {
    run = await runKernel({ argv: [...S0, `--allow-rule=name:${name}`, ...flags], responseBudgetTest, messages: [toolCall(2, name, args)], fixture: { replies: [reply ?? xmlReply(name, contents)] } });
  }
  assert.equal(run.code, 0, run.stderr);
  assertClean(run.stdout, `${name} stdout`);
  assertClean(run.stderr, `${name} stderr`);
  const frame = resultOf(run) as CycleFrame;   // `as`: форма `result` ответа `tools/call` — CycleFrame (как в callOnce)
  return { frame, value: payload(frame), posts: run.posts, run };
}

// `as`: ключи Object.entries(CASES) — именно имена случаев CASES.
for (const [name, { data, args, s1 }] of Object.entries(CASES) as [CaseName, Case][]) {
  test(`${name}: WSDL-форма результата в обеих копиях, точный запрос и число POST`, async () => {
    assert.equal(opOf(name).sessionClass, s1 ? 'S1' : 'S0');
    const result = await invoke(name);
    assert.equal(result.frame.isError, undefined);
    assert.equal(result.value.operation, name);
    assert.deepEqual(result.value.data, data);
    assert.deepEqual(result.posts.map((post) => post.text), s1 ? s1Posts('1.1', name, Object.entries(args)) : [request({ method: name })]);
  });

  test(`${name}: пропуск результата, недопустимый nil, SOAP Fault и неверный вход`, async () => {
    const count = s1 ? 3 : 1;
    const absent = await invoke(name, { contents: '' });
    assert.deepEqual([absent.frame.isError, absent.value.mcp.dataState, 'data' in absent.value, absent.posts.length], [undefined, 'absent', false, count]);
    const nil = await invoke(name, { contents: nilElement(`${name}Result`) });
    assert.deepEqual([nil.frame.isError, nil.value.error.code, nil.value.error.outcome, nil.posts.length], [true, 'bad_receipt', null, count]);
    const failed = await invoke(name, { reply: { status: 500, body: fault({ text: KEYS.internal, detail: CREDENTIALS.password }) } });
    assert.deepEqual([failed.frame.isError, failed.value.error.code, failed.value.error.outcome, failed.posts.length], [true, 'soap_fault', null, count]);
    const lost = await invoke(name, { reply: { destroy: true } });
    assert.deepEqual([lost.frame.isError, lost.value.error.code, lost.value.error.outcome, lost.value.error.closeState, lost.posts.length],
      [true, 'transport_failed', null, s1 ? 'closed' : 'not_attempted', count]);
    const invalid = await invoke(name, { args: { ...args, [s1 ? 'sessionID' : 'sessionRef']: KEYS.internal } });
    assert.deepEqual([invalid.frame.isError, invalid.value.error.code, invalid.value.error.outcome, invalid.posts.length], [true, 'invalid_arguments', null, 0]);
  });
}

test('GetVersion и GetDomains: пустая строка и пустой массив — разные успешные ответы', async () => {
  for (const [name, expected] of [['GetVersion', ''], ['GetDomains', []]] as const) {
    const result = await invoke(name, { contents: `<${name}Result/>` });
    assert.deepEqual([result.frame.isError, result.value.data, result.posts.length], [undefined, expected, 1]);
  }
});

test('GetVersion: строка свыше старого бюджета 8 КиБ выдаётся полностью', async () => {
  const text = VERSION.repeat(250);
  assert.ok(Buffer.byteLength(text) > 8192);
  const result = await invoke('GetVersion', { contents: dataXml('GetVersion', escapeText(text)) });
  assert.deepEqual([result.frame.isError, result.value.data, result.posts.length], [undefined, text, 1]);
});

for (const name of ['CheckRole', 'EventsSubscribeCheck'] as const) {
  test(`${name}: числовой отказ производного BaseResult сохраняет Result, ErrorMessage, $type и Value`, async () => {
    const expected = { $type: 'GuidResult', Result: -7, ErrorMessage: ' отказ & <точный>\n', Value: SUBSCRIPTION };
    const inner = tag('Result', ' -007 ') + tag('ErrorMessage', escapeText(expected.ErrorMessage)) + tag('Value', SUBSCRIPTION);
    const contents = `<${name}Result xmlns:i="http://www.w3.org/2001/XMLSchema-instance" i:type="GuidResult">${inner}</${name}Result>`;
    const refused = await invoke(name, { contents });
    assert.deepEqual([refused.frame.isError, refused.value.mcp.outcome, refused.value.data, refused.posts.length], [true, 'rejected', expected, 3]);
  });

  test(`${name}: ссылка сеанса — один целевой POST, недействительная ссылка не запускает вход`, async () => {
    const op = opOf(name);
    const kit = rig({ replies: [xmlReply(name, dataXml(name, CASES[name].xml))] });
    const sessionRef = kit.openRef(KEYS.internal);
    const otherProcessRef = rig({ replies: [] }).openRef();
    const bad = payload(await kit.run(op, { ...CASES[name].args, sessionRef: otherProcessRef }));
    assert.equal(bad.error.code, 'ref_invalid');
    assert.equal(kit.calls.length, 0);
    const ok = payload(await kit.run(op, { ...CASES[name].args, sessionRef }));
    assert.deepEqual(ok.data, CASES[name].data);
    assert.equal(kit.calls.length, 1);
    const expected = request({ method: name, fields: [['sessionID', KEYS.internal], ...Object.entries(CASES[name].args)] });
    assert.equal(new TextDecoder().decode(kit.calls[0]!.request.body), expected);   // `!`: был один POST
    const denied = rig({ internalSession: 'deny', replies: [] });
    assert.equal(payload(await denied.run(op, CASES[name].args)).error.code, 'internal_session_denied');
    assert.equal(denied.calls.length, 0);
  });

  test(`${name}: эхо ключа/реквизитов в ErrorMessage удаляется, отказ службы сохраняется`, async () => {
    for (const secret of [KEYS.internal, CREDENTIALS.username, CREDENTIALS.password]) {
      const { frame, value, posts } = await invoke(name, { contents: dataXml(name, tag('Result', -1) + tag('ErrorMessage', secret)) });
      assert.deepEqual([frame.isError, value.mcp.outcome, value.data, posts.length], [true, 'rejected', { Result: -1 }, 3]);
      assert.ok(value.mcp.warnings.some(({ code }) => code === 'service_message_omitted'));
    }
  });

  test(`${name}: поле наследника, не читаемое после положительного Result; ошибка внутреннего входа не отправляет метод`, async () => {
    const contents = `<${name}Result xmlns:i="http://www.w3.org/2001/XMLSchema-instance" i:type="GuidResult"><Result>0</Result><Value>не GUID</Value></${name}Result>`;
    const result = await invoke(name, { contents });
    assert.deepEqual([result.frame.isError, result.value.error.code, result.value.error.outcome, result.value.error.closeState, result.posts.length],
      [true, 'xml_invalid', null, 'closed', 3]);
    const opened = await callOnce({ name, args: CASES[name].args, replies: [xmlReply('OpenSession', '<OpenSessionResult><Result>-1</Result></OpenSessionResult>')] });
    assertClean(opened.run.stdout + opened.run.stderr, name);
    const rejected = payload(opened.frame).error;
    assert.deepEqual([rejected.code, rejected.phase, rejected.outcome, rejected.closeState, opened.run.posts.length],
      ['internal_session_denied', 'open', null, 'not_attempted', 1]);
    const unclosed = await callOnce({ name, args: CASES[name].args, replies: [openReply('1.1'), xmlReply(name, dataXml(name, CASES[name].xml)), { destroy: true }] });
    assertClean(unclosed.run.stdout + unclosed.run.stderr, name);
    const value = payload(unclosed.frame);
    assert.deepEqual([unclosed.frame.isError, value.data, value.mcp.close, unclosed.run.posts.length],
      [undefined, CASES[name].data, 'unconfirmed', 3]);
  });
}

test('CheckRole: пропуск, пустая строка и nil различаются; допустимая строка >256 доходит до одного целевого POST', async () => {
  for (const args of [{}, { roleName: '' }]) {
    const result = await invoke('CheckRole', { args });
    assert.equal(result.frame.isError, undefined);
    assert.equal(result.posts[1]!.text, s1Posts('1.1', 'CheckRole', Object.entries(args))[1]);
  }
  const nil = await invoke('CheckRole', { args: { roleName: null } });
  assert.deepEqual([nil.value.error.code, nil.posts.length], ['invalid_arguments', 0]);
  const roleName = 'R'.repeat(257);
  const kit = rig({ internalSession: 'deny', replies: [xmlReply('CheckRole', dataXml('CheckRole', '<Result>0</Result>'))] });
  assert.deepEqual(payload(await kit.run(opOf('CheckRole'), { roleName, sessionRef: kit.openRef(KEYS.internal) })).data, { Result: 0 });
  assert.deepEqual(kit.calls.map(({ request: post }) => new TextDecoder().decode(post.body)), [
    request({ method: 'CheckRole', fields: [['sessionID', KEYS.internal], ['roleName', roleName]] }),
  ]);
});

test('EventsSubscribeCheck: пропуск, пустая строка и nil обязательного GUID отклоняются до сети', async () => {
  for (const args of [{}, { subscriptionID: '' }, { subscriptionID: null }]) {
    const result = await invoke('EventsSubscribeCheck', { args });
    assert.deepEqual([result.value.error.code, result.posts.length], ['invalid_arguments', 0]);
  }
});

test('GetDomains: 503 записи, точная сборка страниц items, предел кадра и повтор курсора без POST', async () => {
  const records = Array.from({ length: 503 }, (_, index) => ({ ...DOMAIN, NAME: `Организация ${index}` }));
  const name = 'GetDomains';
  const maxBytes = 8192;
  const out = await withServer({
    responseBudgetTest: true,
    argv: [...S0, '--rate-limit=0', `--allow-rule=name:${name}`, `--max-frame-bytes=${maxBytes}`],
    replies: [xmlReply(name, dataXml(name, records.map(domainXml).join('')))],
  }, async ({ call }) => {
    const collected: Json[] = [];
    let response = await call(name);
    for (;;) {
      assert.ok(response.bytes <= maxBytes);
      // `as`: `result` — результат `tools/call` (CycleFrame), выдачу страницы читаем как Paged.
      const { data, mcp: { page } } = payload(response.result as CycleFrame) as Paged;
      assert.deepEqual([page.mode, page.total, page.start], ['items', records.length, collected.length]);
      collected.push(...data);
      assert.equal(page.end, collected.length);
      if (page.complete) break;
      assert.ok(data.length > 0);
      response = await call(name, { mcpCursor: page.cursor });
      const repeat = await call(name, { mcpCursor: page.cursor });
      assert.deepEqual(repeat.result, response.result);
    }
    return collected;
  });
  assert.deepEqual(out.value, records);
  assert.equal(out.posts.length, 1);
  assertClean(out.stderr, name);
});

test('GetDomains: точная граница кадра, запасной json-bytes для слишком большой записи, без усечения', async () => {
  const records = [{ ...DOMAIN, DESCRIPTION: '𐐷 Я\n<&>'.repeat(800) }, null];
  const name = 'GetDomains';
  const contents = dataXml(name, domainXml(records[0]!) + nilElement('Domain'));   // `!`: первая запись непуста
  const complete = await invoke(name, { contents });
  const exact = frameBytesOf(complete.run);
  const atLimit = await invoke(name, { responseBudgetTest: true, contents, flags: [`--max-frame-bytes=${exact}`] });
  assert.deepEqual([frameBytesOf(atLimit.run), atLimit.value.data, atLimit.value.mcp.page], [exact, records, undefined]);
  const underLimit = await invoke(name, { responseBudgetTest: true, contents, flags: [`--max-frame-bytes=${exact - 1}`] });
  assert.ok(frameBytesOf(underLimit.run) < exact);
  assert.ok(underLimit.value.mcp.page, 'одного байта не хватило для полного результата');

  const maxBytes = 8192;
  const result = await withServer({ responseBudgetTest: true, argv: [...S0, `--allow-rule=name:${name}`, `--max-frame-bytes=${maxBytes}`], replies: [xmlReply(name, contents)] }, async ({ call }) => {
    let response = await call(name);
    const chunks: Buffer[] = [];
    let end = 0;
    for (;;) {
      assert.ok(response.bytes <= maxBytes);
      const { data, mcp: { page } } = payload(response.result as CycleFrame) as Paged;
      assert.deepEqual([page.mode, page.start], ['json-bytes', end]);
      const body = Buffer.from(data as string, 'base64');   // `as`: у json-bytes `data` — base64-строка
      end += body.length;
      assert.equal(page.end, end);
      chunks.push(body);
      if (page.complete) return JSON.parse(Buffer.concat(chunks).toString('utf8'));
      response = await call(name, { mcpCursor: page.cursor });
    }
  });
  assert.deepEqual([result.posts.length, result.value], [1, records]);
});

test('GetDomains: ошибка в поздней записи не выдаёт допустимый префикс или курсор', async () => {
  const name = 'GetDomains';
  const records = domainXml(DOMAIN).repeat(502) + '<Domain><IS_SYSTEM>true</IS_SYSTEM></Domain>';
  const { frame, value, posts } = await invoke(name, { responseBudgetTest: true, contents: dataXml(name, records), flags: ['--max-frame-bytes=8192'] });
  assert.deepEqual([frame.isError, value.error.code, value.error.outcome, 'data' in value, value.mcp, posts.length], [true, 'xml_invalid', null, false, undefined, 1]);
});
