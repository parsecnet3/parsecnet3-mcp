// События из архива (S2): OpenEventHistorySession на НАСТОЯЩИХ модулях ядра с Post-двойником (session-kit.ts, ссылка сеанса опубликована тестом) — вход и выход по WSDL: точные тела POST обеих версий SOAP,
// девять обязательных nillable-полей EventHistoryQueryParams (значение либо null, опустить нельзя), пропуск ≠ [] ≠ список у шести массивов, точные границы unsignedInt и int, dateTime без пересчёта, неверные аргументы без сети;
// исходы открытия: успех — только reportRef, Result≠0 — rejected без ссылки и с освобождённой ёмкостью, пропуск результата, Fault, HTTP-статус и обрыв — unknown и КАРАНТИН без повторов,
// Result=0 при непригодном ключе или кадре — executed_unreadable и карантин; карантин снимается только подтверждённым закрытием родителя; ключ отчёта и сеанса не выдаётся ни при каком исходе.
// Ожидаемые тела и ответы строятся независимо от кода (event-history-kit.ts, expected-xml.ts). Службы нет: двойник и синтетические значения.
import assert from 'node:assert/strict';
import test from 'node:test';
import { fault } from './helpers/expected-xml.ts';
import { assertKeyAbsent, wholeText } from './helpers/leak-detect.ts';
import { bodyOf, closeReply, opOf, sessionRig } from './helpers/session-kit.ts';
import { G, NIL_GUID as ZERO, NIL_PARAMS, OMIT, REPORT_KEY, SKEYS, VERSIONS, openBody, openReply } from './helpers/event-history-kit.ts';
import { xmlReply } from './helpers/integ-samples.ts';
import type { Failure, Json, JsonObject, LimitInfo, Operation, Warning } from '../contracts/kernel.d.mts';
import type { RigOptions, RigReply } from './helpers/session-kit.ts';

/** Кадр результата так, как его читает тест: `data`, `mcp`, `error` (и `error.limit`) в типе обязательны — тест читает их без проверки ветви выдачи, при отсутствии — TypeError, как и раньше. */
type Frame = {
  readonly isError?: boolean | undefined;
  readonly content: readonly [{ readonly type: string; readonly text: string }];
  readonly structuredContent: {
    readonly data: { readonly reportRef: string; readonly ErrorMessage?: string; readonly [key: string]: unknown };
    readonly mcp: { readonly outcome?: string; readonly dataState?: string; readonly warnings: readonly Warning[] };
    readonly error: Failure['error'] & { readonly limit: LimitInfo };
  };
};
/** Параметры отчёта с произвольным именем поля (годятся и как Json, и как EventParams). */
type Params = { readonly [name: string]: boolean | null | (string | number)[] };
type Kit = Omit<ReturnType<typeof sessionRig>, 'run'> & { readonly run: (op: Operation, args: Readonly<JsonObject>) => Promise<Frame> };

const OPEN = opOf('OpenEventHistorySession');
const CLOSE_SESSION = opOf('CloseSession');
const errorOf = (frame: Frame) => frame.structuredContent.error;
const faultReply = { status: 500, body: fault({ text: 'SYNTH-FAULT-TEXT' }), contentType: 'text/xml; charset=utf-8' };
const REF = /^rpt_[A-Za-z0-9_-]+$/;
const usableReport = (kit: Kit, ref: string) => { try { kit.refs.resolve(ref, 'report'); return true; } catch { return false; } };
/** Исполнитель с опубликованным сеансом; `budgets` — сырые значения бюджетов. */
// `as`: исполнитель возвращает ToolResult; тест читает кадр по форме Frame.
const rigWith = (options: RigOptions) => { const kit = sessionRig(options) as Kit; return { kit, session: kit.openRef() }; };

// ───────────── ─────────────

test('все девять nillable = null, UseLocalTime=false, массивы пропущены — одно поле parameters, точное тело POST обеих версий SOAP; ключ сеанса подставляет MCP (в выдаче его нет); ровно один POST, внутренний цикл не нужен', async () => {
  for (const version of VERSIONS) {
    const { kit, session } = rigWith({ version, replies: [openReply({ version })] });
    const frame = await kit.run(OPEN, { sessionRef: session, parameters: NIL_PARAMS });
    assert.equal(frame.isError, undefined, `SOAP ${version}`);
    assert.equal(kit.calls.length, 1);
    assert.equal(bodyOf(kit), openBody(version, NIL_PARAMS), `SOAP ${version}: тело`);
    assert.match(bodyOf(kit), /<ParentEventID xmlns:i="[^"]+" i:nil="true"\/>/);
    assert.equal((bodyOf(kit).match(/i:nil="true"/g) ?? []).length, 9, 'девять nil-полей');
    assertKeyAbsent(wholeText(frame), 'выдача', SKEYS.session);
  }
});

test('parameters пропущен — в запросе нет элемента parameters (пустой объект не подставляется); пропуск, [] и список у каждого из шести необязательных массивов дают разные тела; порядок и повторы сохраняются; все 16 полей — в порядке WSDL', async () => {
  for (const version of VERSIONS) {
    const bare = rigWith({ version, replies: [openReply({ version })] });
    assert.equal((await bare.kit.run(OPEN, { sessionRef: bare.session })).isError, undefined);
    assert.equal(bodyOf(bare.kit), openBody(version, undefined), `SOAP ${version}: без parameters`);
    assert.ok(!bodyOf(bare.kit).includes('<parameters'), 'элемента parameters нет');
  }
  const seen = new Set();
  const lists = { IDs: [G(3), G(1), G(3)], Territories: [G(9)], Operators: [ZERO, 'AABBCCDD-0E0F-4A0B-8C0D-0E0F0A0B0C0D'], Organizations: [G(7), G(8)], Users: [G(5)], TransactionTypes: [590144, 0, 4294967295, 590144] };
  // `as`: три варианта параметров читаются по имени поля — как EventParams.
  for (const [name, list] of Object.entries(lists)) for (const params of [{ ...NIL_PARAMS }, { ...NIL_PARAMS, [name]: [] }, { ...NIL_PARAMS, [name]: list }] as Params[]) {
    const { kit, session } = rigWith({ replies: [openReply()] });
    assert.equal((await kit.run(OPEN, { sessionRef: session, parameters: params })).isError, undefined, `${name} ${JSON.stringify(params[name])}`);
    assert.equal(bodyOf(kit), openBody('1.1', params), `${name}: ${JSON.stringify(params[name])}`);
    seen.add(`${name}|${bodyOf(kit)}`);
  }
  assert.equal(seen.size, Object.keys(lists).length * 3, 'пропуск, [] и список — разные тела у каждого массива');
  const all = { IDs: [G(1)], ParentEventID: ZERO, StartDate: '2026-09-01T00:00:00Z', EndDate: '2026-09-30T23:59:59.9999999+03:00', StartTime0: '1900-01-01T22:00:00', EndTime0: '1900-01-01T23:59:59', StartTime1: '1900-01-01T00:00:00', EndTime1: '1900-01-01T06:00:00',
    Territories: [G(2)], Operators: [G(3)], TransactionTypes: [590144, 590152], Organizations: [G(4)], Users: [G(5)], EventsWithoutUser: true, MaxResultSize: 5000, UseLocalTime: true };
  for (const version of VERSIONS) {
    const { kit, session } = rigWith({ version, replies: [openReply({ version })] });
    assert.equal((await kit.run(OPEN, { sessionRef: session, parameters: all })).isError, undefined);
    assert.equal(bodyOf(kit), openBody(version, all), `SOAP ${version}: все 16 полей`);
    assert.ok(bodyOf(kit).includes('<EndDate>2026-09-30T23:59:59.9999999+03:00</EndDate>'), 'дробь секунд и пояс — без пересчёта');
  }
});

test('unsignedInt 0 и 4294967295, MaxResultSize −2147483648…2147483647 (знак и границы службы MCP не проверяет), EventsWithoutUser false, нулевой GUID и регистр GUID — как заданы; пропуск ≠ null у необязательных', async () => {
  const cases = [{ TransactionTypes: [0] }, { TransactionTypes: [4294967295] }, { MaxResultSize: 0 }, { MaxResultSize: -2147483648 }, { MaxResultSize: 2147483647 }, { EventsWithoutUser: false }, { ParentEventID: 'aAbBcCdD-0e0F-4A0b-8C0d-0E0f0A0b0C0d' }, { IDs: ['AABBCCDD-0E0F-4A0B-8C0D-0E0F0A0B0C0D', 'aabbccdd-0e0f-4a0b-8c0d-0e0f0a0b0c0d'] }];
  for (const extra of cases) {
    const params = { ...NIL_PARAMS, ...extra };
    const { kit, session } = rigWith({ replies: [openReply()] });
    assert.equal((await kit.run(OPEN, { sessionRef: session, parameters: params })).isError, undefined, JSON.stringify(extra));
    assert.equal(bodyOf(kit), openBody('1.1', params), JSON.stringify(extra));
  }
});

// ───────────── (до сети) ─────────────

test('нет sessionRef, пропуск любого из десяти обязательных полей, UseLocalTime=null, null у необязательного массива (подсказка «опустите поле»), parameters:{} и parameters:null, неизвестное поле, значения вне диапазона и формата — invalid_arguments, исход not_sent, ноль POST; значение клиента в ошибку не попадает', async () => {
  const bad: [label: string, parameters: Json | undefined, extra: JsonObject][] = [['без sessionRef', undefined, { parameters: NIL_PARAMS }], ['parameters: {}', {}, {}], ['parameters: null', null, {}], ['неизвестное поле', { ...NIL_PARAMS, Extra: 1 }, {}], ['UseLocalTime: null', { ...NIL_PARAMS, UseLocalTime: null }, {}],
    ['UseLocalTime: "true"', { ...NIL_PARAMS, UseLocalTime: 'true' }, {}], ['IDs: null', { ...NIL_PARAMS, IDs: null }, {}], ['Users: null', { ...NIL_PARAMS, Users: null }, {}], ['TransactionTypes: -1', { ...NIL_PARAMS, TransactionTypes: [-1] }, {}],
    ['TransactionTypes: 4294967296', { ...NIL_PARAMS, TransactionTypes: [4294967296] }, {}], ['TransactionTypes: 1.5', { ...NIL_PARAMS, TransactionTypes: [1.5] }, {}], ['MaxResultSize: 2147483648', { ...NIL_PARAMS, MaxResultSize: 2147483648 }, {}],
    ['MaxResultSize: "5000"', { ...NIL_PARAMS, MaxResultSize: '5000' }, {}], ['ParentEventID не GUID', { ...NIL_PARAMS, ParentEventID: 'SYNTH-NOT-A-GUID' }, {}], ['IDs: GUID с лишним символом', { ...NIL_PARAMS, IDs: [`${G(1)}0`] }, {}],
    ['StartDate: не дата', { ...NIL_PARAMS, StartDate: 'SYNTH-NOT-A-DATE' }, {}], ['EventsWithoutUser: 1', { ...NIL_PARAMS, EventsWithoutUser: 1 }, {}]];
  // `as`: имена полей берутся из самой таблицы NIL_PARAMS.
  for (const name of Object.keys(NIL_PARAMS) as (keyof typeof NIL_PARAMS)[]) { const { [name]: _dropped, ...rest } = NIL_PARAMS; bad.push([`пропущено ${name}`, rest, {}]); }
  for (const [label, parameters, extra] of bad) {
    const { kit, session } = rigWith({ replies: [openReply()] });
    const args = label === 'без sessionRef' ? extra : { sessionRef: session, ...(parameters === undefined ? {} : { parameters }), ...extra };
    const frame = await kit.run(OPEN, args);
    assert.deepEqual([frame.isError, errorOf(frame)?.code, errorOf(frame)?.outcome, kit.calls.length], [true, 'invalid_arguments', 'not_sent', 0], label);
    assert.ok(!JSON.stringify(frame).includes('SYNTH-NOT-A'), `${label}: значение клиента не отражается`);
  }
  const none = rigWith({ replies: [openReply()] });
  assert.equal(errorOf(await none.kit.run(OPEN, { sessionRef: none.session, parameters: { ...NIL_PARAMS, IDs: null } })).reason, 'omit_field', 'null у необязательного массива — подсказка «опустите поле»');
});

test('ссылка сеанса другого вида, неизвестная, закрытая и истёкшая — ref_invalid/ref_expired, исход not_sent, ноль POST; внутренний вход невозможен (внутренний цикл S2 не существует)', async () => {
  // `as` (здесь и ниже у `sessionRig`): как у rigWith — кадр читается по форме Frame.
  const kit = sessionRig({ replies: [closeReply()], budgets: { 'ref-ttl': 10 } }) as Kit;
  const session = kit.openRef();
  const child = kit.reportRef(session);
  for (const ref of [child, 'ses_ссылка-которой-не-выдавали', 'rpt_ABCDEFGHIJKLMNOPQRSTUVWX']) {
    const frame = await kit.run(OPEN, { sessionRef: ref, parameters: NIL_PARAMS });
    assert.deepEqual([errorOf(frame)?.code, errorOf(frame)?.outcome, kit.calls.length], ['ref_invalid', 'not_sent', 0], String(ref).slice(0, 12));
  }
  const closed = await kit.run(CLOSE_SESSION, { sessionRef: session });
  assert.equal(closed.isError, undefined);
  const afterClose = await kit.run(OPEN, { sessionRef: session, parameters: NIL_PARAMS });
  assert.deepEqual([errorOf(afterClose).code, kit.calls.length], ['ref_invalid', 1], 'после подтверждённого закрытия — ref_invalid, POST только у закрытия');
  const old = sessionRig({ replies: [openReply()], budgets: { 'ref-ttl': 10 } }) as Kit;
  const ref = old.openRef();
  old.clock.advance(10_000);
  const expired = await old.run(OPEN, { sessionRef: ref, parameters: NIL_PARAMS });
  assert.deepEqual([errorOf(expired).code, errorOf(expired).outcome, old.calls.length], ['ref_expired', 'not_sent', 0]);
});

// ───────────── исходы открытия ─────────────

test('успех: data = {Result:0, reportRef}, Value (ключ отчёта службы) не выдаётся ни в одном канале, reportRef — rpt_…, годен как дочерняя ссылка сеанса; mcp без исхода; ключи сеанса и отчёта в выдаче отсутствуют (все формы GUID)', async () => {
  for (const version of VERSIONS) {
    const { kit, session } = rigWith({ version, replies: [openReply({ version })] });
    const frame = await kit.run(OPEN, { sessionRef: session, parameters: NIL_PARAMS });
    assert.deepEqual(Object.keys(frame.structuredContent.data).sort(), ['Result', 'reportRef'], `SOAP ${version}`);
    assert.equal(frame.structuredContent.data.Result, 0);
    assert.match(frame.structuredContent.data.reportRef, REF);
    assert.deepEqual([frame.isError, frame.structuredContent.mcp], [undefined, {}]);
    assert.equal(frame.content[0].text, JSON.stringify(frame.structuredContent), 'content — полная копия structuredContent');
    assert.ok(usableReport(kit, frame.structuredContent.data.reportRef), 'ссылка годна');
    for (const key of [SKEYS.report, SKEYS.session]) assertKeyAbsent(wholeText(frame), `SOAP ${version}`, key);
    assert.equal(wholeText(frame).includes('"Value"'), false, 'поля Value в выдаче нет');
  }
  const message = rigWith({ replies: [openReply({ message: 'открыто' })] });
  const ok = await message.kit.run(OPEN, { sessionRef: message.session, parameters: NIL_PARAMS });
  assert.deepEqual([ok.structuredContent.data.ErrorMessage, ok.isError], ['открыто', undefined], 'ErrorMessage службы выдаётся, если прислан');
});

test('Result≠0 (−1, 1, 7) с Value: rejected, isError, ссылки нет, Value опущен с service_key_omitted, ErrorMessage выдан; ёмкость освобождена (повторное открытие при max-refs=2 возможно); один POST', async () => {
  for (const result of [-1, 1, 7]) {
    const { kit, session } = rigWith({ budgets: { 'max-refs': 2 }, replies: [openReply({ result, message: 'нет доступа', value: SKEYS.report }), openReply()] });
    const frame = await kit.run(OPEN, { sessionRef: session, parameters: NIL_PARAMS });
    assert.deepEqual([frame.isError, frame.structuredContent.mcp.outcome, frame.structuredContent.data, kit.calls.length], [true, 'rejected', { Result: result, ErrorMessage: 'нет доступа' }, 1], `Result=${result}`);
    assert.deepEqual(frame.structuredContent.mcp.warnings.map((warning) => warning.code), ['service_key_omitted']);
    assertKeyAbsent(wholeText(frame), 'rejected', SKEYS.report);
    const again = await kit.run(OPEN, { sessionRef: session, parameters: NIL_PARAMS });
    assert.equal(again.isError, undefined, `Result=${result}: ёмкость освобождена, повторное открытие возможно`);
  }
});

test('Result≠0 без обязательного GuidResult.Value: сохраняется отказ и сообщение, ссылки нет, ёмкость освобождена', async () => {
  for (const result of [-1, 5]) {
    const { kit, session } = rigWith({ budgets: { 'max-refs': 2 }, replies: [openReply({ result, message: 'нет доступа', value: OMIT }), openReply()] });
    const frame = await kit.run(OPEN, { sessionRef: session, parameters: NIL_PARAMS });
    assert.deepEqual([frame.isError, frame.structuredContent.mcp?.outcome, frame.structuredContent.data, kit.calls.length],
      [true, 'rejected', { Result: result, ErrorMessage: 'нет доступа' }, 1], `Result=${result}`);
    assert.deepEqual(frame.structuredContent.mcp.warnings.map(({ code }) => code), ['service_result_omitted']);
    assert.deepEqual(JSON.parse(frame.content[0].text), frame.structuredContent);
    assert.equal((await kit.run(OPEN, { sessionRef: session, parameters: NIL_PARAMS })).isError, undefined, 'ёмкость освобождена');
  }
});

test('неизвестный исход: пропуск результата (receipt_absent, dataState absent), Fault, HTTP 500/503 и обрыв (нет ответа) — unknown, ссылки нет, запрос НЕ повторяется (один POST), резерв остаётся в карантине (при max-refs=2 второе открытие — ref_capacity ДО отправки); ключи не выдаются', async () => {
  const cases: [label: string, reply: RigReply | undefined, code: string][] = [['пропуск результата', xmlReply('OpenEventHistorySession', ''), 'absent'], ['Fault', faultReply, 'soap_fault'], ['HTTP 503', { status: 503, body: 'x', contentType: 'text/plain' }, 'http_status'], ['обрыв', undefined, 'transport_failed']];
  for (const [label, reply, code] of cases) {
    const { kit, session } = rigWith({ budgets: { 'max-refs': 2 }, replies: reply === undefined ? [] : [reply, openReply()] });
    const frame = await kit.run(OPEN, { sessionRef: session, parameters: NIL_PARAMS });
    if (code === 'absent') {
      assert.deepEqual([frame.isError, frame.structuredContent.mcp.outcome, frame.structuredContent.mcp.dataState, frame.structuredContent.mcp.warnings.map((warning) => warning.code), 'data' in frame.structuredContent], [true, 'unknown', 'absent', ['receipt_absent'], false], label);
    } else assert.deepEqual([errorOf(frame).code, errorOf(frame).outcome, errorOf(frame).phase], [code, 'unknown', 'method'], label);
    assert.equal(kit.calls.length, 1, `${label}: ровно одна попытка отправки`);
    const second = await kit.run(OPEN, { sessionRef: session, parameters: NIL_PARAMS });
    assert.deepEqual([errorOf(second)?.code, errorOf(second)?.outcome, kit.calls.length], ['ref_capacity', 'not_sent', 1], `${label}: карантин держит ёмкость, повтора нет`);
    assert.equal(errorOf(second).limit.name, 'max-refs');
    for (const key of [SKEYS.report, SKEYS.session]) assertKeyAbsent(wholeText(frame) + wholeText(second), label, key);
    assert.ok(!JSON.stringify(frame).includes('SYNTH-FAULT-TEXT'));
  }
});

test('атрибут, xsi:nil или лишнее поле внешней обёртки → bad_receipt/unknown и карантин при Result=0 и Result≠0', async () => {
  for (const result of [0, -1]) {
    const reply = openReply({ result, value: ZERO });
    for (const body of [
      reply.body.replace('<OpenEventHistorySessionResponse ', '<OpenEventHistorySessionResponse broken="1" '),
      reply.body.replace('<OpenEventHistorySessionResponse ', '<OpenEventHistorySessionResponse xmlns:i="http://www.w3.org/2001/XMLSchema-instance" i:nil="true" '),
      reply.body.replace('</OpenEventHistorySessionResponse>', '<Unexpected/></OpenEventHistorySessionResponse>'),
    ]) {
      assert.notEqual(body, reply.body);
      const { kit, session } = rigWith({ budgets: { 'max-refs': 2 }, replies: [{ ...reply, body }, openReply()] });
      const input = { sessionRef: session, parameters: NIL_PARAMS };
      const frame = await kit.run(OPEN, input);
      assert.deepEqual([frame.isError, errorOf(frame)?.code, errorOf(frame)?.outcome, 'data' in frame.structuredContent], [true, 'bad_receipt', 'unknown', false]);
      assert.deepEqual([errorOf(await kit.run(OPEN, input))?.code, kit.calls.length], ['ref_capacity', 1]);
    }
  }
});

test('корректный отказ с Guid.Empty в Value выдаёт только Result и ErrorMessage', async () => {
  const { kit, session } = rigWith({ replies: [openReply({ result: -1, message: 'отказ', value: ZERO })] });
  const frame = await kit.run(OPEN, { sessionRef: session });
  assert.deepEqual([frame.isError, frame.structuredContent.mcp.outcome, frame.structuredContent.data], [true, 'rejected', { Result: -1, ErrorMessage: 'отказ' }]);
  assertKeyAbsent(wholeText(frame), 'Guid.Empty в Value', ZERO);
});

test('Result=0, но ключ непригоден (не GUID, пустой, xsi:nil, пропуск, лишний элемент) — executed_unreadable, ссылки нет, резерв в карантине (ref_capacity для следующего открытия), ключ не выдаётся; один POST', async () => {
  const bad: [label: string, reply: RigReply][] = [['не GUID', openReply({ value: 'SYNTH-NOT-A-GUID' })], ['пустой', openReply({ value: '' })], ['xsi:nil', openReply({ value: null })], ['пропуск Value', openReply({ value: OMIT })],
    ['лишний элемент', xmlReply('OpenEventHistorySession', `<OpenEventHistorySessionResult><Result>0</Result><Value>${SKEYS.report}</Value><Junk/></OpenEventHistorySessionResult>`)]];
  for (const [label, reply] of bad) {
    const { kit, session } = rigWith({ budgets: { 'max-refs': 2 }, replies: [reply, openReply()] });
    const frame = await kit.run(OPEN, { sessionRef: session, parameters: NIL_PARAMS });
    assert.deepEqual([frame.isError, errorOf(frame)?.outcome, errorOf(frame)?.code, 'data' in frame.structuredContent, kit.calls.length], [true, 'executed_unreadable', 'xml_invalid', false, 1], label);
    const second = await kit.run(OPEN, { sessionRef: session, parameters: NIL_PARAMS });
    assert.deepEqual([errorOf(second).code, kit.calls.length], ['ref_capacity', 1], `${label}: карантин`);
    assertKeyAbsent(wholeText(frame), label, SKEYS.report);
    assert.ok(!wholeText(frame).includes('SYNTH-NOT-A-GUID'));
  }
});

test('Result=0 и ответ не помещается в кадр — frame_limit с измеренным размером, исход executed_unreadable, ссылка не выдана, карантин; ключ отчёта не выдаётся', async () => {
  const { kit, session } = rigWith({ frameBytes: 120, budgets: { 'max-refs': 2 }, replies: [openReply(), openReply()] });
  const frame = await kit.run(OPEN, { sessionRef: session, parameters: NIL_PARAMS });
  assert.deepEqual([errorOf(frame).code, errorOf(frame).outcome, errorOf(frame).limit.name, errorOf(frame).limit.actual > errorOf(frame).limit.max], ['frame_limit', 'executed_unreadable', 'max-frame-bytes', true]);
  assertKeyAbsent(wholeText(frame), 'frame_limit', SKEYS.report);
  assert.equal(errorOf(await kit.run(OPEN, { sessionRef: session, parameters: NIL_PARAMS })).code, 'ref_capacity', 'карантин');
});

test('карантин снимается подтверждённым закрытием родительского сеанса: Fault его не снимает, подтверждение освобождает ёмкость для нового отчёта', async () => {
  const kit = sessionRig({ budgets: { 'max-refs': 2, 'ref-ttl': 60 }, replies: [xmlReply('OpenEventHistorySession', ''), faultReply, closeReply(), openReply()] }) as Kit;
  const session = kit.openRef();
  assert.equal((await kit.run(OPEN, { sessionRef: session, parameters: NIL_PARAMS })).structuredContent.mcp.outcome, 'unknown');
  assert.equal(errorOf(await kit.run(OPEN, { sessionRef: session, parameters: NIL_PARAMS })).code, 'ref_capacity');
  const unconfirmed = await kit.run(CLOSE_SESSION, { sessionRef: session });
  assert.equal(errorOf(unconfirmed).outcome, 'unknown', 'Fault при закрытии — закрытие не подтверждено');
  assert.equal(errorOf(await kit.run(OPEN, { sessionRef: session, parameters: NIL_PARAMS })).code, 'ref_capacity', 'неподтверждённое закрытие карантин не снимает');
  const confirmed = await kit.run(CLOSE_SESSION, { sessionRef: session });
  assert.equal(confirmed.isError, undefined);
  assert.equal(kit.calls.length, 3, 'открытие, неудачное закрытие, подтверждённое закрытие — повторов открытия нет');
  const fresh = kit.openRef();
  const next = await kit.run(OPEN, { sessionRef: fresh });
  assert.equal(next.isError, undefined);
  assert.match(next.structuredContent.data.reportRef, REF, 'после закрытия родителя доступно место именно для дочерней ссылки');
});

test('истечение локального срока родителя не освобождает карантин отчёта', async () => {
  const { kit, session } = rigWith({ budgets: { 'max-refs': 2, 'ref-ttl': 1 }, replies: [xmlReply('OpenEventHistorySession', ''), openReply()] });
  assert.equal((await kit.run(OPEN, { sessionRef: session })).structuredContent.mcp.outcome, 'unknown');
  kit.clock.advance(1000);
  assert.equal(errorOf(await kit.run(CLOSE_SESSION, { sessionRef: session }))?.code, 'ref_expired');
  const fresh = kit.openRef(SKEYS.second);
  assert.deepEqual([errorOf(await kit.run(OPEN, { sessionRef: fresh }))?.code, kit.calls.length], ['ref_capacity', 1]);
});

test('ключ отчёта и ключ сеанса службы в ErrorMessage отказа (точная, верхняя форма, в фигурных скобках, внутри фразы) — ErrorMessage опускается с service_message_omitted, Result и исход rejected сохраняются, ключ не выдаётся ни в data, ни в content; обычный текст ErrorMessage без ключей проходит', async () => {
  const upper = REPORT_KEY.toUpperCase();
  assert.notEqual(upper, REPORT_KEY, 'форма в верхнем регистре отличается от ключа в Value');
  const encoded = Buffer.from(`\u00ff${REPORT_KEY}`).toString('base64');
  for (const key of [REPORT_KEY, upper, SKEYS.session, `{${REPORT_KEY}}`, encoded]) {
    const { kit, session } = rigWith({ replies: [openReply({ result: -1, message: `отказ для ${key} в тексте`, value: REPORT_KEY })] });
    const frame = await kit.run(OPEN, { sessionRef: session, parameters: NIL_PARAMS });
    assert.deepEqual([frame.isError, frame.structuredContent.mcp.outcome, frame.structuredContent.data], [true, 'rejected', { Result: -1 }], key);
    assert.ok(frame.structuredContent.mcp.warnings.some((warning) => warning.code === 'service_message_omitted'), `${key}: сообщение опущено`);
    assertKeyAbsent(wholeText(frame), key, REPORT_KEY);
    assertKeyAbsent(wholeText(frame), key, SKEYS.session);
    assert.ok(!wholeText(frame).includes(encoded));
  }
  const { kit, session } = rigWith({ replies: [openReply({ result: -1, message: 'Нет прав на отчёт', value: SKEYS.report })] });
  const plain = await kit.run(OPEN, { sessionRef: session, parameters: NIL_PARAMS });
  assert.deepEqual([plain.structuredContent.mcp.outcome, plain.structuredContent.data.ErrorMessage], ['rejected', 'Нет прав на отчёт']);
});
