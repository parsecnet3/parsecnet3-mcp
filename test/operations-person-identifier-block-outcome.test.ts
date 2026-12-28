// Операции идентификаторов и блокировки субъекта: квитанции, исходы, защита выдачи и жизненный цикл по подтверждённому Result.
import assert from 'node:assert/strict';
import test from 'node:test';
import { D, SESSION_KEY, consumerReply, prepare } from './helpers/d-kit.ts';
import { frameBytesOf } from './helpers/contract-doubles.ts';
import { NS, XSI, fault } from './helpers/expected-xml.ts';
import { CREDENTIALS } from './helpers/op-kit.ts';
import { assertKeyAbsent, assertValueAbsent } from './helpers/leak-detect.ts';
import { completeForms } from './helpers/key-forms.ts';
import { EDIT_KEYS, KINDS, NIL_GUID, OBJECT_ID, OPS, closeEditReply, errorOf, opOf, outcomeOf, sessionCloseReply } from './helpers/editing-sessions-kit.ts';
import type { ToolResult, Warning } from '../contracts/kernel.d.mts';
import type { RigReply } from './helpers/session-kit.ts';

const CLOSE = KINDS.person.close;
/** Структурированный результат, где тест читает `data` и `mcp` (у ToolResult они есть не во всех ветвях). */
type Structured = { readonly data?: Readonly<Record<string, unknown>>; readonly mcp?: { readonly warnings?: readonly Warning[]; readonly dataState?: string } };
type DName = keyof typeof D;
type ReplyOptions = NonNullable<Parameters<typeof consumerReply>[1]>;
// `as`: ветви результата различаются полями; data и mcp читаются там, где тест их ожидает.
const dataOf = (frame: ToolResult) => (frame.structuredContent as Structured).data;
const warningsOf = (frame: ToolResult) => (frame.structuredContent as Structured).mcp?.warnings?.map(({ code }) => code);

function assertSafeCopies(frame: ToolResult) {
  assert.deepEqual(JSON.parse(frame.content[0].text), frame.structuredContent);
  for (const payload of [frame.content[0].text, JSON.stringify(frame.structuredContent)]) {
    assertKeyAbsent(payload, 'ключ редактирования', EDIT_KEYS.first);
    assertKeyAbsent(payload, 'ключ оператора', SESSION_KEY);
    assertValueAbsent(payload, 'пароль', CREDENTIALS.password);
    assertValueAbsent(payload, 'логин', CREDENTIALS.username);
  }
}

for (const [name, { consume }] of Object.entries(D) as [DName, (typeof D)[DName]][]) {
  test(`${name}: расход или явное закрытие, родитель остаётся жив`, async () => {
    const replies = [consumerReply(name), ...(consume ? [] : [consumerReply(name), closeEditReply(CLOSE)]), sessionCloseReply()];
    const p = await prepare(name, { replies });
    const frame = await p.call();
    assert.deepEqual([frame.isError, frame.structuredContent, p.sent(), p.alive()], [undefined, { operation: name, data: { Result: 0 }, mcp: {} }, 1, !consume]);
    assertSafeCopies(frame);
    const again = await p.call();
    const close = await p.w.close(KINDS.person, p.ref);
    if (consume) {
      for (const out of [again, close]) assert.deepEqual([out.isError, errorOf(out)!.code, outcomeOf(out)], [true, 'ref_invalid', 'not_sent']);   // `!`: errorOf вызывается только там, где по замыслу теста ответ — отказ ядра
    } else {
      assert.deepEqual([again.isError, close.isError], [undefined, undefined]);
    }
    assert.deepEqual([p.sent(), p.alive()], [consume ? 1 : 3, false]);
    assert.equal((await p.w.kit.run(OPS.closeSession, { sessionRef: p.w.sessionRef })).isError, undefined);
    assert.equal(p.sent(), consume ? 2 : 4);
  });

  test(`${name}: отказ с точными Result и ErrorMessage, в том числе при повреждённом Value`, async () => {
    for (const options of [
      { result: -37, message: 'Отказ службы' },
      { type: 'GuidResult', raw: '<Result>-37</Result><ErrorMessage>Отказ службы</ErrorMessage><Value>not-a-guid</Value>' },
      { type: 'GuidResult', raw: '<Result>-37</Result><ErrorMessage>Отказ службы</ErrorMessage>' },
    ] as ReplyOptions[]) {   // `as`: параметры ответа — одна форма с необязательными полями
      const p = await prepare(name, { replies: [consumerReply(name, options)] });
      const frame = await p.call();
      assert.deepEqual([frame.isError, outcomeOf(frame), dataOf(frame), p.sent(), p.alive()], [true, 'rejected', { Result: -37, ErrorMessage: 'Отказ службы' }, 1, true]);
      assert.deepEqual(warningsOf(frame), options.type ? ['service_result_omitted'] : undefined);
      assertSafeCopies(frame);
    }
    for (const [lexical, result] of [['-1', -1], ['1', 1], [' +007 ', 7]] as const) {
      const p = await prepare(name, { replies: [consumerReply(name, { result: lexical, message: '' })] });
      const frame = await p.call();
      assert.deepEqual([frame.isError, outcomeOf(frame), dataOf(frame), p.sent(), p.alive()], [true, 'rejected', { Result: result, ErrorMessage: '' }, 1, true]);
    }
  });

  for (const version of ['1.1', '1.2'] as const) {
    test(`${name}, SOAP ${version}: пропуск, негодная обёртка, SOAP Fault и обрыв не расходуют ссылку`, async () => {
      const echo = `${EDIT_KEYS.first.toUpperCase()} ${SESSION_KEY} ${CREDENTIALS.password}`;
      const reply = (options: ReplyOptions = {}) => consumerReply(name, { version, ...options });
      const good = reply();
      const wrapper = `<${name}Response xmlns="${NS}"`;
      const scenarios: readonly (readonly [response: RigReply | undefined, code: string | undefined])[] = [
        [reply({ whole: '' }), undefined],
        [reply({ whole: `<${name}Result xmlns:i="${XSI}" i:nil="true"/>` }), 'bad_receipt'],
        [reply({ raw: `<Result>${EDIT_KEYS.first}</Result>` }), 'bad_receipt'],
        [reply({ type: 'Holiday' }), 'bad_receipt'],
        [{ ...good, body: good.body.replace(`${wrapper}>`, `${wrapper} xmlns:i="${XSI}" i:nil="true">`) }, 'bad_receipt'],
        [{ ...good, body: good.body.replace(`${wrapper}>`, `${wrapper}><Unexpected>${echo}</Unexpected>`) }, 'bad_receipt'],
        [{ ...good, status: 500, body: fault({ version, text: echo, detail: `<echo>${echo}</echo>` }) }, 'soap_fault'],
        [{ status: 503, body: echo, contentType: 'text/plain' }, 'http_status'],
        [undefined, 'transport_failed'],
      ];
      for (const [response, code] of scenarios) {
        if (response && code === 'bad_receipt') assert.notEqual(response.body, good.body);
        const p = await prepare(name, { version, replies: response === undefined ? [] : [response] });
        const frame = await p.call();
        assert.deepEqual([frame.isError, errorOf(frame)?.code, outcomeOf(frame), 'data' in frame.structuredContent, p.sent(), p.alive()], [true, code, 'unknown', false, 1, true]);
        if (code === undefined) assert.deepEqual([(frame.structuredContent as Structured).mcp!.dataState, warningsOf(frame)], ['absent', ['receipt_absent']]);   // `!`: у ответа без квитанции есть mcp
        assertSafeCopies(frame);
      }
    });
  }

  test(`${name}: опускание ErrorMessage и запрет эха в Value при подтверждённой записи`, async () => {
    const marker = Buffer.from(EDIT_KEYS.first).toString('base64');
    const echo = `${marker} ${SESSION_KEY.toUpperCase()} ${CREDENTIALS.password}`;
    for (const result of [0, -37]) {
      const reply = consumerReply(name, { result, message: echo });
      assert.ok(reply.body.includes(echo));
      const p = await prepare(name, { credentialReflection: 'off', replies: [reply] });
      const frame = await p.call();
      assert.deepEqual([frame.isError, outcomeOf(frame), dataOf(frame), warningsOf(frame), p.sent(), p.alive()],
        [result === 0 ? undefined : true, result === 0 ? null : 'rejected', { Result: result }, ['service_message_omitted'], 1, result !== 0 || !consume]);
      assertSafeCopies(frame);
    }
    for (const [raw, type, code] of [
      [`<Result>0</Result><Value>${echo}</Value>`, 'StringResult', 'unsafe_output'],
      [`<Result>0</Result><Extra>${echo}</Extra>`, undefined, 'xml_invalid'],
    ] as const) {
      const p = await prepare(name, { replies: [consumerReply(name, { raw, type })] });
      const frame = await p.call();
      assert.deepEqual([frame.isError, errorOf(frame)!.code, outcomeOf(frame), dataOf(frame), p.sent(), p.alive()],
        [true, code, 'executed_unreadable', undefined, 1, !consume]);
      assertSafeCopies(frame);
    }
  });

  test(`${name}: независимые отражения ключей и реквизитов в ErrorMessage`, async () => {
    const markers = [EDIT_KEYS.first, SESSION_KEY].flatMap((key) => [
      ...completeForms(key),
      [...key].map((char) => `%${char.charCodeAt(0).toString(16)}`).join(''),
      [...key].map((char) => `\\u${char.charCodeAt(0).toString(16).padStart(4, '0')}`).join(''),
    ]);
    assert.ok(markers.length > 60);
    for (const [mode, messages] of [
      ['off', markers],
      ['exact', [CREDENTIALS.username, CREDENTIALS.password]],
      ['substring', [`отказ ${CREDENTIALS.username}`, `отказ ${CREDENTIALS.password}`]],
    ] as const) {
      for (const message of messages) {
        const reply = consumerReply(name, { result: -37, message });
        const p = await prepare(name, { credentialReflection: mode, replies: [reply] });
        const frame = await p.call();
        assert.deepEqual([frame.isError, outcomeOf(frame), dataOf(frame), warningsOf(frame), p.sent(), p.alive()],
          [true, 'rejected', { Result: -37 }, ['service_message_omitted'], 1, true], mode);
        assertSafeCopies(frame);
      }
    }
  });

  test(`${name}: истёкший или закрытый родитель прекращает доступ к дочерней ссылке`, async () => {
    const editDelayMs = 10_000;
    const expired = await prepare(name, { editDelayMs, replies: [consumerReply(name)] });
    const { clock, budgets, calls } = expired.w.kit;
    const ttlMs = budgets['ref-ttl'] * 1000;
    clock.advance(ttlMs - editDelayMs + 1);
    assert.equal(clock.now() - calls[0]!.at!, ttlMs + 1, 'истёк только родитель');   // `!`: до этого места выполнены открытие сеанса и редактора — два POST; у двойника с часами `at` задан
    assert.ok(clock.now() - calls[1]!.at! < ttlMs, 'собственный срок редактора ещё не истёк');
    const late = await expired.call();
    assert.deepEqual([late.isError, errorOf(late)?.code, outcomeOf(late), expired.sent()], [true, 'ref_expired', 'not_sent', 0]);
    const closed = await prepare(name, { replies: [sessionCloseReply()] });
    assert.equal((await closed.w.kit.run(OPS.closeSession, { sessionRef: closed.w.sessionRef })).isError, undefined);
    const again = await closed.call();
    assert.deepEqual([errorOf(again)!.code, outcomeOf(again), closed.sent()], ['ref_invalid', 'not_sent', 1]);
  });

  test(`${name}: фактический тип и безопасные поля наследника, ключ SessionResult опущен`, async () => {
    const guid = consumerReply(name, { type: 'GuidResult', raw: `<Result>0</Result><Value>${OBJECT_ID}</Value>` });
    const session = consumerReply(name, { type: 'SessionResult', raw: `<Result>0</Result><Value><SessionID>${SESSION_KEY}</SessionID><RootOrgUnitID>${NIL_GUID}</RootOrgUnitID><RootTerritoryID>${OBJECT_ID}</RootTerritoryID></Value>` });
    for (const [reply, expected, warnings] of [
      [guid, { Result: 0, Value: OBJECT_ID, $type: 'GuidResult' }, undefined],
      [session, { Result: 0, Value: { RootOrgUnitID: NIL_GUID, RootTerritoryID: OBJECT_ID }, $type: 'SessionResult' }, ['service_key_omitted']],
    ] as const) {
      const p = await prepare(name, { replies: [reply] });
      const frame = await p.call();
      assert.deepEqual([frame.isError, dataOf(frame), warningsOf(frame), p.sent(), p.alive()], [undefined, expected, warnings, 1, !consume]);
      assertSafeCopies(frame);
    }
  });

  test(`${name}: реальный кадр на границе одного байта; Result сохраняется, Value не усекается`, async () => {
    const text = 'Ж'.repeat(1800);
    const refused = consumerReply(name, { result: -37, message: text });
    const derived = consumerReply(name, { type: 'StringResult', raw: `<Result>0</Result><Value>${text}</Value>` });
    for (const [reply, result, field] of [[refused, -37, 'ErrorMessage'], [derived, 0, 'Value']] as const) {
      const sizing = await prepare(name, { replies: [reply] });
      const size = frameBytesOf(await sizing.call(), 7);
      const exact = await prepare(name, { frameBytes: size, replies: [reply] });
      const kept = await exact.call();
      assert.deepEqual([dataOf(kept)?.[field], exact.sent()], [text, 1]);
      assert.equal(frameBytesOf(kept, 7), size);
      const over = await prepare(name, { frameBytes: size - 1, replies: [reply] });
      const frame = await over.call();
      assert.deepEqual([frame.isError, over.sent(), over.alive()], [true, 1, result !== 0 || !consume]);
      if (result !== 0) {
        assert.deepEqual([outcomeOf(frame), dataOf(frame), warningsOf(frame)], ['rejected', { Result: -37 }, ['service_message_omitted']]);
      } else {
        assert.deepEqual([errorOf(frame)!.code, outcomeOf(frame), dataOf(frame)], ['frame_limit', 'executed_unreadable', undefined]);
      }
    }
  });
}

test('сеансы редактирования ↔ операции идентификаторов: одна ссылка принимает Add/Change и запись по ключу редактирования, расход Block прекращает и эти вызовы', async () => {
  const scheduleOp = 'SetPersonWorktimeSchedule';
  const p = await prepare('AddPersonIdentifier', { replies: [
    consumerReply('AddPersonIdentifier'), consumerReply('ChangePersonIdentifier'), consumerReply(scheduleOp), consumerReply('BlockPerson'),
  ] });
  assert.equal((await p.call()).isError, undefined);
  for (const [name, args] of [['ChangePersonIdentifier', {}], [scheduleOp, { scheduleID: NIL_GUID }], ['BlockPerson', { typeBlock: 1 }], [scheduleOp, { scheduleID: NIL_GUID }]] as const) {
    const frame = await p.w.kit.run(opOf(name), { personEditRef: p.ref, ...args });
    if (p.sent() === 4 && name === scheduleOp) assert.deepEqual([errorOf(frame)?.code, outcomeOf(frame)], ['ref_invalid', 'not_sent']);
    else assert.equal(frame.isError, undefined);
  }
  assert.deepEqual([p.sent(), p.alive()], [4, false]);
});
