// Подписки на события (EventsSubscribe, EventsUnsubscribe, EventsUnsubscribeUrl и чтения): подтверждение исхода, границы выдачи и защита данных.
import assert from 'node:assert/strict';
import test from 'node:test';
import { frameBytesOf } from './helpers/contract-doubles.ts';
import { NS, XSI, fault } from './helpers/expected-xml.ts';
import { assertKeyAbsent, assertValueAbsent } from './helpers/leak-detect.ts';
import { CREDENTIALS } from './helpers/op-kit.ts';
import { opOf, SKEYS } from './helpers/session-kit.ts';
import type { RigOptions, RigReply } from './helpers/session-kit.ts';
import type { CycleFrame } from './helpers/op-cycles.ts';
import { ARGS, READS, SESSION_KEY, SUBSCRIPTION_ID, WRITES, eventRig, reading, receipt } from './helpers/subscriptions-kit.ts';

// Кадр с полем `mcp.dataState` (у `CycleFrame` его нет).
type EventFrame = Omit<CycleFrame, 'structuredContent'> & { readonly structuredContent: CycleFrame['structuredContent'] & { readonly mcp?: { readonly dataState?: string | undefined } } };
type Receipt = Record<string, unknown>;
type Scenario = readonly [reply: RigReply | undefined, code: string, outcome: string];

// `!`: ветви `mcp`/`error` проверяемого кадра есть по замыслу теста; иначе TypeError, как и раньше. `as`: `data` ответа читается как запись квитанции; `name` — ключ ARGS.
const warningCodes = (payload: EventFrame['structuredContent']) => payload.mcp?.warnings?.map(({ code }) => code);

function assertSafeCopies(frame: CycleFrame) {
  const { structuredContent, content } = frame;
  assert.deepEqual(JSON.parse(content[0].text), structuredContent);
  for (const payload of [content[0].text, JSON.stringify(structuredContent)]) {
    assertKeyAbsent(payload, 'ключ сеанса', SESSION_KEY);
    assertKeyAbsent(payload, 'типизированный ключ квитанции', SKEYS.alphaOwn);
    assertValueAbsent(payload, 'имя оператора', CREDENTIALS.username);
    assertValueAbsent(payload, 'пароль', CREDENTIALS.password);
  }
}

async function call(name: string, reply: RigReply | undefined, options: Omit<RigOptions, 'replies'> = {}): Promise<EventFrame> {
  const kit = eventRig({ replies: reply === undefined ? [] : [reply], ...options });
  const frame = await kit.run(opOf(name), { sessionRef: kit.sessionRef, ...ARGS[name as keyof typeof ARGS] });
  assert.equal(kit.calls.length, 1, 'один POST независимо от исхода');
  assertSafeCopies(frame);
  return frame;
}

for (const name of READS) {
  test(`${name}: пропуск, пустой массив, nil-позиции, ошибочный результат и SOAP Fault`, async () => {
    for (const items of [undefined, [], [null, '']]) {
      const frame = await call(name, reading(name, items));
      const expected = items === undefined ? { operation: name, mcp: { dataState: 'absent' } } : { operation: name, data: items, mcp: {} };
      assert.deepEqual([frame.isError, frame.structuredContent], [undefined, expected]);
    }
    for (const [whole, code] of [
      [`<${name}Result xmlns:i="${XSI}" i:nil="true"/>`, 'bad_receipt'],
      [`<${name}Result><wrong/></${name}Result>`, 'xml_invalid'],
    ]) {
      const frame = await call(name, receipt(name, { whole }));
      assert.deepEqual([frame.isError, frame.structuredContent.error?.code, frame.structuredContent.error?.outcome], [true, code, null]);
    }
    const body = fault({ text: SESSION_KEY.toUpperCase(), detail: CREDENTIALS.password });
    const frame = await call(name, { status: 500, body });
    assert.deepEqual([frame.isError, frame.structuredContent.error?.code, frame.structuredContent.error?.outcome], [true, 'soap_fault', null]);
  });

  test(`${name}: отражения в строках блокируются до выдачи или снимка`, async () => {
    assert.notEqual(SESSION_KEY.toUpperCase(), SESSION_KEY);
    const forms = [
      SESSION_KEY.toUpperCase(),
      Buffer.from(SESSION_KEY).toString('base64'),
      Buffer.from(SESSION_KEY).toString('hex'),
      [...SESSION_KEY].map((ch) => `%${ch.charCodeAt(0).toString(16)}`).join(''),
      [...SESSION_KEY].map((ch) => `\\u${ch.charCodeAt(0).toString(16).padStart(4, '0')}`).join(''),
    ];
    for (const [value, credentialReflection] of [
      ...forms.map((form) => [`{"Resolved":"${form}"}`, 'off'] as const),
      [CREDENTIALS.username, 'exact'] as const,
      [CREDENTIALS.password, 'exact'] as const,
    ]) {
      const reply = reading(name, ['обычное событие'.repeat(250), value]);
      assert.ok(reply.body.includes(value));
      const frame = await call(name, reply, { frameBytes: 2400, credentialReflection });
      assert.deepEqual([frame.isError, frame.structuredContent.error?.code, frame.structuredContent.error?.outcome, 'data' in frame.structuredContent],
        [true, 'unsafe_output', null, false]);
    }
  });
}

for (const name of WRITES) {
  const subscribe = name === 'EventsSubscribe';
  const type = subscribe ? undefined : 'GuidResult';
  const value = `<Value>${SUBSCRIPTION_ID}</Value>`;

  test(`${name}: Result с явным xs:short принимается, xs:string отвергается`, async () => {
    const raw = (xsd: string, code: number) => `<Result xmlns:i="${XSI}" xmlns:xs="http://www.w3.org/2001/XMLSchema" i:type="xs:${xsd}">${code}</Result><ErrorMessage>Сообщение службы</ErrorMessage>${subscribe ? value : ''}`;
    for (const result of [0, -37]) {
      const frame = await call(name, receipt(name, { raw: raw('short', result) }));
      const payload = frame.structuredContent;
      assert.deepEqual([frame.isError, payload.mcp?.outcome, payload.data], [
        result === 0 ? undefined : true, result === 0 ? undefined : 'rejected',
        { Result: result, ErrorMessage: 'Сообщение службы', ...(subscribe ? { Value: SUBSCRIPTION_ID } : {}) },
      ]);
    }
    const bad = await call(name, receipt(name, { raw: raw('string', 0) }));
    assert.deepEqual([bad.isError, bad.structuredContent.error?.code, bad.structuredContent.error?.outcome], [true, 'bad_receipt', 'unknown']);
  });

  test(`${name}: S1 — отказ с невыдаваемым Value сохраняет Result и ErrorMessage`, async () => {
    const result = -37;
    const message = 'Отказ службы';
    const restricted = await call(name, receipt(name, { result, message, type, value: `<Value>${SESSION_KEY.toUpperCase()}</Value>` }));
    assert.deepEqual([restricted.isError, restricted.structuredContent.mcp?.outcome, restricted.structuredContent.data, warningCodes(restricted.structuredContent)],
      [true, 'rejected', { Result: result, ErrorMessage: message }, ['service_result_omitted']]);
    if (!subscribe) {
      const huge = await call(name, receipt(name, { result, message, type: 'StringResult', value: `<Value>${'Ж'.repeat(2000)}</Value>` }), { frameBytes: 2400 });
      assert.deepEqual([huge.isError, huge.structuredContent.mcp?.outcome, huge.structuredContent.data, warningCodes(huge.structuredContent)],
        [true, 'rejected', { Result: result, ErrorMessage: message }, ['frame_limit']]);
    }
  });

  test(`${name}: сохраняет точные Result и ErrorMessage при отказе с повреждённым Value`, async () => {
    for (const [result, code] of [['-1', -1], ['1', 1], [' +007 ', 7]] as const) {
      const frame = await call(name, receipt(name, { result, message: 'Отказ службы', type, value }));
      const expected = { Result: code, ErrorMessage: 'Отказ службы', Value: SUBSCRIPTION_ID, ...(type ? { $type: type } : {}) };
      assert.deepEqual([frame.isError, frame.structuredContent.mcp!.outcome, frame.structuredContent.data], [true, 'rejected', expected]);
    }
    for (const malformed of ['', '<Value>not-a-guid</Value>']) {
      const frame = await call(name, receipt(name, { result: -37, message: 'Отказ службы', type, value: malformed }));
      const payload = frame.structuredContent;
      assert.deepEqual([frame.isError, payload.mcp?.outcome, payload.data, warningCodes(payload)],
        [true, 'rejected', { Result: -37, ErrorMessage: 'Отказ службы' }, ['service_result_omitted']]);
    }
  });

  for (const version of ['1.1', '1.2'] as const) {
    test(`${name}, SOAP ${version}: внешняя обёртка проверяется до Result`, async () => {
      const missing = await call(name, receipt(name, { version, whole: '' }), { version });
      assert.deepEqual([missing.isError, missing.structuredContent.mcp!.outcome, missing.structuredContent.mcp!.dataState,
        warningCodes(missing.structuredContent), 'data' in missing.structuredContent],
      [true, 'unknown', 'absent', ['receipt_absent'], false]);
      const good = receipt(name, { version, result: -7, message: 'Отказ службы', value: subscribe ? value : undefined });
      const wrapper = `<${name}Response xmlns="${NS}"`;
      const echo = `${SESSION_KEY.toUpperCase()} ${CREDENTIALS.password}`;
      const scenarios: Scenario[] = [
        [receipt(name, { version, whole: `<${name}Result xmlns:i="${XSI}" i:nil="true"/>` }), 'bad_receipt', 'unknown'],
        [{ ...good, body: good.body.replace(`${wrapper}>`, `${wrapper} xmlns:i="${XSI}" i:nil="true">`) }, 'bad_receipt', 'unknown'],
        [{ ...good, body: good.body.replace(`${wrapper}>`, `${wrapper} unexpected="${echo}">`) }, 'bad_receipt', 'unknown'],
        [{ ...good, body: good.body.replace(`${wrapper}>`, `${wrapper}><Unexpected>${echo}</Unexpected>`) }, 'bad_receipt', 'unknown'],
        [receipt(name, { version, type, value: `<Value>${echo}</Value>` }), 'xml_invalid', 'executed_unreadable'],
        [{ ...good, status: 500, body: fault({ version, text: echo, detail: echo }) }, 'soap_fault', 'unknown'],
        [{ status: 503, body: echo, contentType: 'text/plain' }, 'http_status', 'unknown'],
        [undefined, 'transport_failed', 'unknown'],
      ];
      for (const [reply, code, outcome] of scenarios) {
        assert.notEqual(reply?.body, good.body);
        const frame = await call(name, reply, { version });
        const payload = frame.structuredContent;
        assert.deepEqual([frame.isError, payload.error?.code, payload.error?.outcome, 'data' in payload], [true, code, outcome, false]);
      }
    });
  }

  test(`${name}: безопасная квитанция сохраняется, отражение удаляется или блокируется`, async () => {
    for (const [result, message] of [[0, SESSION_KEY.toUpperCase()], [-37, CREDENTIALS.password], [-37, CREDENTIALS.username]] as const) {
      const reply = receipt(name, { result, message, value: subscribe ? value : undefined });
      assert.ok(reply.body.includes(message));
      const frame = await call(name, reply);
      const payload = frame.structuredContent;
      assert.deepEqual([frame.isError, payload.mcp!.outcome, payload.data, warningCodes(payload)],
        [result === 0 ? undefined : true, result === 0 ? undefined : 'rejected', { Result: result, ...(subscribe ? { Value: SUBSCRIPTION_ID } : {}) }, ['service_message_omitted']]);
    }
    const echoed = await call(name, receipt(name, { type, value: `<Value>${SESSION_KEY.toUpperCase()}</Value>` }), { credentialReflection: 'off' });
    assert.deepEqual([echoed.isError, echoed.structuredContent.error?.code, echoed.structuredContent.error?.outcome], [true, 'unsafe_output', 'executed_unreadable']);
    if (!subscribe) {
      const session = await call(name, receipt(name, { type: 'SessionResult',
        value: `<Value><SessionID>${SKEYS.alphaOwn}</SessionID><RootOrgUnitID>${SKEYS.root}</RootOrgUnitID><RootTerritoryID>${SKEYS.territory}</RootTerritoryID></Value>` }));
      assert.deepEqual([session.isError, session.structuredContent.data, warningCodes(session.structuredContent)],
        [undefined, { $type: 'SessionResult', Result: 0, Value: { RootOrgUnitID: SKEYS.root, RootTerritoryID: SKEYS.territory } }, ['service_key_omitted']]);
    }
  });

  test(`${name}: реальный кадр на границе одного байта`, async () => {
    const text = 'Ж'.repeat(1800);
    const refused = receipt(name, { result: -37, message: text, value: subscribe ? value : undefined });
    const cases: [RigReply, string][] = [[refused, 'ErrorMessage']];
    if (!subscribe) cases.push([receipt(name, { type: 'StringResult', value: `<Value>${text}</Value>` }), 'Value']);
    for (const [reply, field] of cases) {
      const size = frameBytesOf(await call(name, reply), 7);
      const exact = await call(name, reply, { frameBytes: size });
      assert.equal((exact.structuredContent.data as Receipt | undefined)?.[field], text);
      assert.equal(frameBytesOf(exact, 7), size);
      const over = await call(name, reply, { frameBytes: size - 1 });
      const payload = over.structuredContent;
      if (field === 'ErrorMessage') {
        assert.deepEqual([over.isError, payload.mcp!.outcome, (payload.data as Receipt).Result, 'ErrorMessage' in (payload.data as Receipt), warningCodes(payload)],
          [true, 'rejected', -37, false, ['service_message_omitted']]);
      } else {
        assert.deepEqual([over.isError, payload.error!.code, payload.error!.outcome, payload.error!.limit, 'data' in payload],
          [true, 'frame_limit', 'executed_unreadable', { name: 'max-frame-bytes', max: size - 1, actual: size }, false]);
      }
    }
  });
}
