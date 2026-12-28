import assert from 'node:assert/strict';
import test from 'node:test';
import type { Failure, Warning } from '../contracts/kernel.d.mts';
import { REGISTRY } from '../src/registry.ts';
import type { CycleFrame } from './helpers/op-cycles.ts';
import type { FixtureReply } from './helpers/soap-fixture.ts';
import { CREDENTIALS, S1_ARGV, callOnceFrame as callOnce, closeReply, frameBytesOf, nilElement, openReply, resultOf, rig, runKernel, s1Posts, s1Replies, stringResult, tag, toolCall, withServer, wrap, xmlReply } from './helpers/op-kit.ts';
import { escapeText, fault, request } from './helpers/expected-xml.ts';
import { assertKeyAbsent, assertValueAbsent } from './helpers/leak-detect.ts';

const KEY = 'abcdef01-abcd-4abc-8def-abcdef012345';
const ZERO = '00000000-0000-0000-0000-000000000000';
const TEXT = '  Строка 😀\n<&>\t\u007f ';
const DONGLE = 'GetLicenseDongleInfo';
const CASES: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  GetLicenseDongleInfo: {},
  GetObjectName: { objectID: ZERO },
  GetPersonExtraFieldValueString: { personID: ZERO, templateID: '00000000-0000-0000-0000-0000000000AB' },
  LicenseGetComponent: { componentKey: ' Компонент <&>\t' },
  LicenseGetComponentInfo: { componentKey: ' Компонент <&>\t' },
};
/** Страница выдачи (`mcp.page`) в читаемых полях. */
type PageInfo = { readonly mode: string; readonly total: number; readonly start: number; readonly end: number; readonly complete: boolean; readonly cursor?: string };
/** Выдача вызова: ветви (успех, отказ, ошибка) взаимоисключающи, поэтому `data`, `mcp` и `error` необязательны и читаются через `!` там, где тест ожидает ветвь. */
type Payload<D = unknown> = {
  readonly operation?: string; readonly data?: D; readonly error?: Failure['error'];
  readonly mcp?: { readonly close?: string; readonly dataState?: string; readonly outcome?: string; readonly warnings?: readonly Warning[]; readonly page?: PageInfo };
};
/** Страница выдачи: успешная ветвь с `mcp.page`; форма `data` — по режиму страницы. */
type Paged<D> = { readonly data: D; readonly mcp: { readonly page: PageInfo } };
type InvokeOptions = { args?: unknown; contents?: string; reply?: Exclude<FixtureReply, string>; flags?: readonly string[]; responseBudgetTest?: boolean };
const xmlOf = (name: string, text: string) => name === DONGLE ? wrap(`${name}Result`, escapeText(text)) : stringResult(name, { result: 0, message: '', value: escapeText(text) });
const dataOf = (name: string, text: string) => name === DONGLE ? text : { Result: 0, ErrorMessage: '', Value: text };
const opOf = (name: string) => {
  const op = REGISTRY.find((entry) => entry.name === name)!.operation;   // `!`: имя взято из реестра (и из ключей CASES)
  assert.ok(op, `${name}: декларация доступна`);
  return op;
};

function payload<D = unknown>(frame: Pick<CycleFrame, 'content'> & { readonly structuredContent: object }) {
  assert.deepEqual(frame.content.map(({ type }) => type), ['text']);
  assert.deepEqual(JSON.parse(frame.content[0].text), frame.structuredContent);
  return frame.structuredContent as Payload<D>;   // `as`: структурированный результат — запись выдачи; ветви различаются полями
}

function assertClean(text: string, name: string) {
  assertKeyAbsent(text, name, KEY);
  for (const value of Object.values(CREDENTIALS)) assertValueAbsent(text, name, value);
}

async function invoke(name: string, { args = CASES[name]!, contents = xmlOf(name, TEXT), reply, flags = [], responseBudgetTest = false }: InvokeOptions = {}) {   // `!`: имена CASES заданы таблицей
  const { run, frame } = await callOnce({ name, args, contents, key: KEY, argv: flags, responseBudgetTest, ...(reply && {
    replies: [openReply('1.1', KEY), reply, closeReply('1.1')],
  }) });
  assert.equal(run.code, 0, run.stderr);
  assertClean(run.stdout, `${name} stdout`);
  assertClean(run.stderr, `${name} stderr`);
  return { frame, value: payload(frame), posts: run.posts, run };
}

for (const [name, args] of Object.entries(CASES)) {
  test(`${name}: WSDL-форма результата и точный провод внутреннего сеанса`, async () => {
    const op = opOf(name);
    assert.deepEqual([op.sessionClass, op.effect, op.paging], ['S1', 'read', name === DONGLE ? 'local' : 'none']);
    const { frame, value, posts } = await invoke(name);
    assert.deepEqual([frame.isError, value.operation, value.data, value.mcp!.close], [undefined, name, dataOf(name, TEXT), 'closed']);
    assert.deepEqual(posts.map(({ text }) => text), s1Posts('1.1', name, Object.entries(args), KEY));
  });

  test(`${name}: пропуск, nil, обрыв и действительный SOAP Fault`, async () => {
    const absent = await invoke(name, { contents: '' });
    assert.deepEqual([absent.frame.isError, absent.value.mcp!.dataState, 'data' in absent.value, absent.value.mcp!.close, absent.posts.length],
      [undefined, 'absent', false, 'closed', 3]);
    const nil = await invoke(name, { contents: nilElement(`${name}Result`) });
    assert.deepEqual([nil.frame.isError, nil.value.error!.code, nil.value.error!.outcome, nil.posts.length], [true, 'bad_receipt', null, 3]);
    const body = fault({ text: KEY.toUpperCase(), detail: `${CREDENTIALS.username} ${CREDENTIALS.password}` });
    for (const marker of [KEY.toUpperCase(), ...Object.values(CREDENTIALS)]) assert.ok(body.includes(marker));
    const failed = await invoke(name, { reply: { status: 500, body } });
    assert.deepEqual([failed.frame.isError, failed.value.error!.code, failed.value.error!.outcome, failed.posts.length], [true, 'soap_fault', null, 3]);
    const lost = await invoke(name, { reply: { destroy: true } });
    assert.deepEqual([lost.frame.isError, lost.value.error!.code, lost.value.error!.outcome, lost.value.error!.closeState, lost.posts.length],
      [true, 'transport_failed', null, 'closed', 3]);
    const malformed = await invoke(name, { args: { ...args, sessionID: KEY } });
    assert.deepEqual([malformed.frame.isError, malformed.value.error!.code, malformed.posts.length], [true, 'invalid_arguments', 0]);
  });

  test(`${name}: HTTP без SOAP Fault и дедлайн метода — разные ошибки, без повторного POST`, async () => {
    const body = `${KEY.toUpperCase()} ${CREDENTIALS.password}`;
    const cases: readonly (readonly [code: string, reply: Exclude<FixtureReply, string>, flags: readonly string[]])[] = [
      ['http_status', { status: 500, contentType: 'text/plain', body }, []],
      ['transport_timeout', { ...xmlReply(name, xmlOf(name, TEXT)), delayMs: 2500 }, ['--timeout-ms=5000,1000,5000']],
    ];
    for (const [code, reply, flags] of cases) {
      const { frame, value, posts } = await invoke(name, { reply, flags });
      assert.deepEqual([frame.isError, value.error!.code, value.error!.phase, value.error!.outcome, value.error!.closeState, 'data' in value],
        [true, code, 'method', null, 'closed', false]);
      assert.deepEqual(posts.map(({ text }) => text), s1Posts('1.1', name, Object.entries(args), KEY));
    }
  });

  test(`${name}: sessionRef — один POST, чужая и просроченная ссылки и запрет внутреннего входа — ноль POST`, async () => {
    const op = opOf(name);
    const kit = rig({ replies: [xmlReply(name, xmlOf(name, TEXT))] });
    const sessionRef = kit.openRef(KEY);
    const otherProcessRef = rig({ replies: [] }).openRef();
    assert.equal(payload(await kit.run(op, { ...args, sessionRef: otherProcessRef })).error!.code, 'ref_invalid');
    assert.equal(kit.calls.length, 0);
    assert.deepEqual(payload(await kit.run(op, { ...args, sessionRef })).data, dataOf(name, TEXT));
    assert.deepEqual(kit.calls.map(({ request: post }) => new TextDecoder().decode(post.body)), [
      request({ method: name, fields: [['sessionID', KEY], ...Object.entries(args)] }),
    ]);
    kit.clock.advance(kit.budgets['ref-ttl'] * 1000 + 1);
    assert.equal(payload(await kit.run(op, { ...args, sessionRef })).error!.code, 'ref_expired');
    assert.equal(kit.calls.length, 1);
    const denied = rig({ internalSession: 'deny', replies: [] });
    assert.equal(payload(await denied.run(op, args)).error!.code, 'internal_session_denied');
    assert.equal(denied.calls.length, 0);
  });

  test(`${name}: отказ входа не отправляет метод; потеря закрытия не меняет прочитанные данные`, async () => {
    const message = escapeText(CREDENTIALS.password);
    const denied = await callOnce({ name, args, replies: [xmlReply('OpenSession', '<OpenSessionResult><Result>-1</Result>'
      + tag('ErrorMessage', message) + '</OpenSessionResult>')] });
    assert.equal(denied.run.code, 0, denied.run.stderr);
    assertClean(denied.run.stdout, name);
    assertClean(denied.run.stderr, name);
    const { error } = payload(denied.frame);
    assert.deepEqual([denied.frame.isError, error!.code, error!.phase, error!.outcome, error!.closeState, denied.run.posts.length],
      [true, 'internal_session_denied', 'open', null, 'not_attempted', 1]);
    const lostClose = await callOnce({ name, args, key: KEY,
      replies: [openReply('1.1', KEY), xmlReply(name, xmlOf(name, TEXT)), { destroy: true }] });
    assert.equal(lostClose.run.code, 0, lostClose.run.stderr);
    assertClean(lostClose.run.stdout, name);
    assertClean(lostClose.run.stderr, name);
    const value = payload(lostClose.frame);
    assert.deepEqual([lostClose.frame.isError, value.data, value.mcp!.close, lostClose.run.posts.length],
      [undefined, dataOf(name, TEXT), 'unconfirmed', 3]);
  });

  test(`${name}: отражение ключа и реквизитов отвергается до выдачи данных`, async () => {
    const upperKey = KEY.toUpperCase();
    assert.notEqual(upperKey, KEY);
    assert.throws(() => assertKeyAbsent(upperKey, name, KEY));
    for (const marker of [upperKey, ...Object.values(CREDENTIALS)]) {
      const contents = xmlOf(name, marker);
      assert.ok(contents.includes(marker));
      const reflected = await invoke(name, { contents });
      assert.deepEqual([reflected.frame.isError, reflected.value.error!.code, reflected.value.error!.phase, 'data' in reflected.value, reflected.posts.length],
        [true, 'unsafe_output', 'deliver', false, 3]);
    }
    const ordinary = await invoke(name, { contents: xmlOf(name, 'abcdef01-abcd-4abc-8def-abcdef012346') });
    assert.deepEqual(ordinary.value.data, dataOf(name, 'abcdef01-abcd-4abc-8def-abcdef012346'));
  });

  test(`${name}: строка за прежним пределом, кадр ровно и на байт меньше`, async () => {
    const text = TEXT.repeat(1500);
    assert.ok([...text].length > 16384);
    // Без ErrorMessage: ядро не пытается заменить его предупреждением при превышении кадра.
    const contents = name === DONGLE ? xmlOf(name, text) : stringResult(name, { result: 0, value: escapeText(text) });
    const expected = name === DONGLE ? text : { Result: 0, Value: text };
    const complete = await invoke(name, { contents });
    assert.deepEqual([complete.frame.isError, complete.value.data, complete.posts.length], [undefined, expected, 3]);
    const exact = frameBytesOf(complete.run);
    const atLimit = await invoke(name, { responseBudgetTest: true, contents, flags: [`--max-frame-bytes=${exact}`] });
    assert.deepEqual([frameBytesOf(atLimit.run), atLimit.value.data, atLimit.value.mcp!.page], [exact, expected, undefined]);
    const underLimit = await invoke(name, { responseBudgetTest: true, contents, flags: [`--max-frame-bytes=${exact - 1}`] });
    assert.equal(underLimit.posts.length, 3);
    if (name === DONGLE) {
      assert.equal(underLimit.frame.isError, undefined);
      assert.equal(underLimit.value.mcp!.page!.mode, 'utf8');
      assert.ok(frameBytesOf(underLimit.run) < exact);
    } else {
      assert.deepEqual([underLimit.frame.isError, underLimit.value.error!.code, underLimit.value.error!.outcome, 'data' in underLimit.value],
        [true, 'frame_limit', null, false]);
      assert.deepEqual(underLimit.value.error!.limit, { name: 'max-frame-bytes', max: exact - 1, actual: exact });
    }
  });
}

test('GetLicenseDongleInfo: пустая строка является значением; Result не допускается', async () => {
  const empty = await invoke(DONGLE, { contents: `<${DONGLE}Result/>` });
  assert.deepEqual([empty.frame.isError, empty.value.data, empty.posts.length], [undefined, '', 3]);
  const invalid = await invoke(DONGLE, { contents: wrap(`${DONGLE}Result`, tag('Result', 0)) });
  assert.deepEqual([invalid.frame.isError, invalid.value.error!.code, invalid.posts.length], [true, 'xml_invalid', 3]);
});

for (const name of Object.keys(CASES).filter((method) => method !== DONGLE)) {
  test(`${name}: отсутствие полей, пустые строки и недопустимый nil`, async () => {
    const omitted = await invoke(name, { contents: stringResult(name, { result: 0 }) });
    assert.deepEqual([omitted.frame.isError, omitted.value.data, omitted.posts.length], [undefined, { Result: 0 }, 3]);
    const empty = await invoke(name, { contents: xmlOf(name, '') });
    assert.deepEqual([empty.frame.isError, empty.value.data, empty.posts.length], [undefined, dataOf(name, ''), 3]);
    for (const field of ['ErrorMessage', 'Value']) {
      const nil = await invoke(name, { contents: wrap(`${name}Result`, tag('Result', 0) + nilElement(field)) });
      assert.deepEqual([nil.frame.isError, nil.value.error!.code, nil.value.error!.outcome, nil.posts.length], [true, 'xml_invalid', null, 3]);
    }
    const malformed = await invoke(name, { contents: stringResult(name, { result: 'нет числа' }) });
    assert.deepEqual([malformed.frame.isError, malformed.value.error!.code, malformed.value.error!.outcome, 'data' in malformed.value, malformed.posts.length],
      [true, 'bad_receipt', null, false, 3]);
  });

  test(`${name}: точный ненулевой Result, безопасный ErrorMessage и опускание отражения`, async () => {
    const message = ' Отказ & <текст>\n';
    const refused = await invoke(name, { contents: stringResult(name, { result: ' +007 ', message: escapeText(message), value: '' }) });
    assert.deepEqual([refused.frame.isError, refused.value.mcp!.outcome, refused.value.data, refused.posts.length],
      [true, 'rejected', { Result: 7, ErrorMessage: message, Value: '' }, 3]);
    for (const marker of [KEY.toUpperCase(), ...Object.values(CREDENTIALS)]) {
      const contents = stringResult(name, { result: -7, message: escapeText(marker), value: 'Сохранено' });
      assert.ok(contents.includes(marker));
      const result = await invoke(name, { contents });
      assert.deepEqual([result.frame.isError, result.value.mcp!.outcome, result.value.data, result.posts.length],
        [true, 'rejected', { Result: -7, Value: 'Сохранено' }, 3]);
      assert.deepEqual(result.value.mcp!.warnings!.map(({ code }) => code), ['service_message_omitted']);
    }
    const damaged = await invoke(name, { contents: wrap(`${name}Result`, tag('Result', -7)
      + tag('ErrorMessage', escapeText(message)) + nilElement('Value')) });
    assert.deepEqual([damaged.frame.isError, damaged.value.mcp!.outcome, damaged.value.data, damaged.posts.length],
      [true, 'rejected', { Result: -7, ErrorMessage: message }, 3]);
    assert.deepEqual(damaged.value.mcp!.warnings!.map(({ code }) => code), ['service_result_omitted']);
  });

  test(`${name}: Value не помещается в кадр, подтверждённый отказ сохраняется`, async () => {
    const message = 'safe-message';
    const long = 'x'.repeat(17000);
    const reply = (value: string) => xmlReply(name, stringResult(name, { result: -7, message, value }));
    const kit = rig({ frameBytes: 4096, internalSession: 'deny', replies: [reply('короткое значение'), reply(long)] });
    const sessionRef = kit.openRef(KEY);
    const args = { ...CASES[name], sessionRef };
    const short = await kit.run(opOf(name), args);
    assert.deepEqual([short.isError, payload(short)], [
      true, { operation: name, data: { Result: -7, ErrorMessage: message, Value: 'короткое значение' }, mcp: { outcome: 'rejected' } },
    ]);
    assert.equal(kit.calls.length, 1);
    const frame = await kit.run(opOf(name), args);
    const value = payload(frame);
    assert.deepEqual([frame.isError, value.operation, value.data, value.mcp?.outcome, value.mcp?.warnings!.map(({ code }) => code)],
      [true, name, { Result: -7, ErrorMessage: message }, 'rejected', ['frame_limit']]);
    assert.ok(!JSON.stringify(frame).includes(long));
    assert.equal(kit.calls.length, 2);
    assert.doesNotThrow(() => kit.refs.resolve(sessionRef, 'session'));
  });

  test(`${name}: Value нельзя вернуть клиенту, ошибка unsafe_output сохраняет rejected`, async () => {
    const marker = KEY.toUpperCase();
    assert.notEqual(marker, KEY);
    const contents = stringResult(name, { result: -7, message: 'safe-message', value: marker });
    assert.ok(contents.includes(marker));
    const kit = rig({ frameBytes: 4096, internalSession: 'deny', replies: [xmlReply(name, contents)] });
    const sessionRef = kit.openRef(KEY);
    const frame = await kit.run(opOf(name), { ...CASES[name], sessionRef });
    const value = payload(frame);
    assert.deepEqual([frame.isError, value.error!.code, value.error!.phase, value.error!.outcome, value.error!.closeState, 'data' in value],
      [true, 'unsafe_output', 'deliver', 'rejected', 'not_attempted', false]);
    assertClean(JSON.stringify(frame), name);
    assert.deepEqual(kit.calls.map(({ request: post }) => new TextDecoder().decode(post.body)), [
      request({ method: name, fields: [['sessionID', KEY], ...Object.entries(CASES[name]!)] }),
    ]);
    assert.doesNotThrow(() => kit.refs.resolve(sessionRef, 'session'));
  });
}

for (const name of ['LicenseGetComponent', 'LicenseGetComponentInfo']) {
  test(`${name}: componentKey — пропуск, пустая строка и nil различаются; 257 символов отправляются`, async () => {
    for (const args of [{}, { componentKey: '' }]) {
      const result = await invoke(name, { args });
      assert.equal(result.frame.isError, undefined);
      assert.deepEqual(result.posts.map(({ text }) => text), s1Posts('1.1', name, Object.entries(args), KEY));
    }
    const nil = await invoke(name, { args: { componentKey: null } });
    assert.deepEqual([nil.frame.isError, nil.value.error!.code, nil.posts.length], [true, 'invalid_arguments', 0]);
    const componentKey = 'K'.repeat(257);
    const kit = rig({ internalSession: 'deny', replies: [xmlReply(name, xmlOf(name, TEXT))] });
    const frame = await kit.run(opOf(name), { componentKey, sessionRef: kit.openRef(KEY) });
    const value = payload(frame);
    assert.equal(frame.isError, undefined, JSON.stringify(value.error));
    assert.deepEqual(value.data, dataOf(name, TEXT));
    assert.deepEqual(kit.calls.map(({ request: post }) => new TextDecoder().decode(post.body)), [
      request({ method: name, fields: [['sessionID', KEY], ['componentKey', componentKey]] }),
    ]);
  });
}

test('GetLicenseDongleInfo: несколько utf8-страниц, повтор курсора без POST и точная сборка', async () => {
  const text = TEXT.repeat(1500);
  const maxBytes = 8192;
  const out = await withServer({
    responseBudgetTest: true,
    argv: [...S1_ARGV, `--allow-rule=name:${DONGLE}`, `--max-frame-bytes=${maxBytes}`],
    replies: s1Replies('1.1', DONGLE, xmlOf(DONGLE, text), KEY),
  }, async ({ call }) => {
    let response = await call(DONGLE);
    let collected = '';
    let pages = 0;
    for (;;) {
      assert.equal(response.result!.isError, undefined);   // `!`: на каждый вызов приходит ответ с result
      assert.ok(response.bytes <= maxBytes);
      assertClean(JSON.stringify(response.result), DONGLE);
      const { data, mcp: { page } } = payload<string>(response.result as CycleFrame) as Paged<string>;   // `as`: result ответа tools/call имеет форму кадра результата
      assert.deepEqual([page.mode, page.total, page.start], ['utf8', Buffer.byteLength(text), Buffer.byteLength(collected)]);
      collected += data;
      pages += 1;
      assert.equal(page.end, Buffer.byteLength(collected));
      if (page.complete) {
        assert.equal(page.cursor, undefined);
        break;
      }
      assert.ok(data!.length > 0);
      response = await call(DONGLE, { mcpCursor: page.cursor });
      assert.deepEqual((await call(DONGLE, { mcpCursor: page.cursor })).result, response.result);
    }
    assert.ok(pages > 1);
    return collected;
  });
  assert.deepEqual([out.code, out.posts.length, out.value], [0, 3, text]);
  assertClean(out.stderr, DONGLE);
});

test('GetLicenseDongleInfo: ключ в хвосте длинной строки не даёт выдать первую страницу', async () => {
  const contents = xmlOf(DONGLE, TEXT.repeat(1500) + KEY.toUpperCase());
  assert.ok(contents.includes(KEY.toUpperCase()));
  const reflected = await invoke(DONGLE, { responseBudgetTest: true, contents, flags: ['--max-frame-bytes=8192'] });
  assert.deepEqual([reflected.frame.isError, reflected.value.error!.code, 'data' in reflected.value, reflected.value.mcp, reflected.posts.length],
    [true, 'unsafe_output', false, undefined, 3]);
});
