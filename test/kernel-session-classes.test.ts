// Исполнитель операций: сеанс — точное число запросов по классам S0–S3, внутренний цикл Open → метод → Close, фазы и исходы, закрытие, резерв ссылок, отражение ключей, preflight.
import assert from 'node:assert/strict';
import test from 'node:test';
import type { HttpReply, Json, JsonObject, KernelErrorCode, LexicalView, Operation, Request, SessionDeps, SessionResult } from '../contracts/kernel.d.mts';
import type { KernelError as KernelFailure } from '../src/kernel/errors.ts';
import { createKeyReflection } from '../src/kernel/session-keys.ts';
import type { PostOptions } from './helpers/contract-doubles.ts';
import type { PostDouble } from './helpers/kernel-executor-kit.ts';
import { bindingFor, codecs, CREDENTIALS, expectBody, faultReply, KEYS, kernel, OPS, phases, publish, R, rig, sessionRefFor, textOf, xmlReply } from './helpers/kernel-executor-kit.ts';

const { TransportFailure, KernelError } = kernel.errors;
const GUID = KEYS.other;
type Rig = ReturnType<typeof rig>;
type Call = Rig['calls'][number];
/** Итог открывателя: ссылка подготовлена (`replacement` задан); `omittedKeys` в контракте `SessionResult` нет — тест читает его необязательно. */
type Opened = SessionResult & { readonly replacement: NonNullable<SessionResult['replacement']>; readonly omittedKeys?: readonly string[] };
// `as`: пойманное исключение в этих проверках — ошибка ядра.
const rejects = async (promise: Promise<unknown>): Promise<KernelFailure> => { try { await promise; } catch (error) { return error as KernelFailure; } throw new Error('ожидалось отклонение'); };
const sync = (fn: () => unknown): KernelFailure => { try { fn(); } catch (error) { return error as KernelFailure; } throw new Error('ожидалось исключение'); };
const plan = (r: Rig, op: Operation, args: JsonObject) => r.engine.prepare(op, op.buildRequest(args), args);
const bodies = (r: Rig, version = '1.1') => r.calls.map((c) => textOf(c));
const shape = (error: KernelFailure) => [error.code, error.phase, error.outcome, error.closeState];

test('S0 OpenSession: один запрос; реквизиты и домен — из argv/аргументов в позиции WSDL; ключ квитанции удалён, ссылка подготовлена, не опубликована', async () => {
  const r = rig({ replies: [R.open(KEYS.session)] });
  const result = await plan(r, OPS.OpenSession, { domain: 'ДОМЕН' }).run() as Opened;   // `as`: у открывателя ссылка подготовлена
  assert.deepEqual(phases(r.calls), ['method']);
  assert.equal(textOf(r.calls[0] as Call), expectBody('1.1', 'OpenSession', [['domain', 'ДОМЕН'], ['userName', CREDENTIALS.username], ['password', CREDENTIALS.password]]));
  assert.deepEqual(result.parsed.data, { Result: 0, Value: { RootOrgUnitID: KEYS.root, RootTerritoryID: KEYS.territory } });
  assert.deepEqual(result.omitted, [{ path: '/Value/SessionID', kind: 'session', origin: 'replace' }]);
  assert.equal(result.receipt, 'confirmed');
  assert.equal(result.close, undefined, 'close — только внутренний цикл');
  assert.equal(result.replacement.to, '/Value/sessionRef');
  assert.match(result.replacement.ref.token, /^ses_/);
  assert.equal(r.store.publish(result.replacement.ref), result.replacement.ref.token);
  assert.equal(r.store.keyForWire(r.store.resolve(result.replacement.ref.token, 'session')), KEYS.session);
  assert.ok(!JSON.stringify(result.parsed).includes(KEYS.session));
});

test('S0 OpenSession SOAP 1.2: тот же состав запроса; пропуск domain — нет элемента', async () => {
  const r = rig({ replies: [R.open(KEYS.session)], version: '1.2' });
  await plan(r, OPS.OpenSession, {}).run();
  assert.equal(textOf(r.calls[0] as Call), expectBody('1.2', 'OpenSession', [['userName', CREDENTIALS.username], ['password', CREDENTIALS.password]]));
  assert.equal((r.calls[0] as Call).request.soapAction, null);
});

test('S1 с явной ссылкой: один запрос (только метод), ключ подставлен в позицию sessionID, ссылка не превращается во внутренний вход', async () => {
  const r = rig({ replies: [R.base('DeleteOrgUnit')] });
  const ref = sessionRefFor(r.store);
  const result = await plan(r, OPS.DeleteOrgUnit, { sessionRef: ref, orgUnitID: GUID }).run();
  assert.deepEqual(phases(r.calls), ['method']);
  assert.equal(textOf(r.calls[0] as Call), expectBody('1.1', 'DeleteOrgUnit', [['sessionID', KEYS.session], ['orgUnitID', GUID]]));
  assert.deepEqual([result.receipt, result.close], ['confirmed', undefined]);
  assert.deepEqual(result.parsed.data, { Result: 0 });
});

test('S1 без ссылки при allow: три запроса Open → метод → Close, у каждой фазы свой абсолютный дедлайн (15000/60000/10000), тот же SOAP', async () => {
  for (const version of ['1.1', '1.2'] as const) {
    const r = rig({ replies: [R.open(KEYS.internal), R.base('DeleteOrgUnit'), R.close()], version });
    const result = await plan(r, OPS.DeleteOrgUnit, { orgUnitID: GUID }).run();
    assert.deepEqual(phases(r.calls), ['open', 'method', 'close']);
    assert.deepEqual(r.calls.map((c) => c.options.deadlineMs), [10_000 + 15_000, 10_000 + 60_000, 10_000 + 10_000]);
    assert.deepEqual(bodies(r), [expectBody(version, 'OpenSession', [['userName', CREDENTIALS.username], ['password', CREDENTIALS.password]]),
      expectBody(version, 'DeleteOrgUnit', [['sessionID', KEYS.internal], ['orgUnitID', GUID]]), expectBody(version, 'CloseSession', [['sessionID', KEYS.internal]])]);
    assert.deepEqual([result.receipt, result.close], ['confirmed', 'closed']);
  }
});

test('S1 внутренний цикл: --domain идёт только во внутренний Open; дедлайны считаются от текущего момента каждой фазы', async () => {
  const r = rig({ replies: [R.open(KEYS.internal), R.holidays(), R.close()], domain: 'ДОМЕН', budgets: { 'timeout-ms': '100,200,300' }, post: (double) => async (request, options) => { r.clock.advance(7); return double.post(request, options); } });
  await plan(r, OPS.GetHolidays, {}).run();
  assert.equal(textOf(r.calls[0] as Call), expectBody('1.1', 'OpenSession', [['domain', 'ДОМЕН'], ['userName', CREDENTIALS.username], ['password', CREDENTIALS.password]]));
  assert.ok(!textOf(r.calls[1] as Call).includes('ДОМЕН') && !textOf(r.calls[2] as Call).includes('ДОМЕН'));
  assert.deepEqual(r.calls.map((c) => c.options.deadlineMs), [10_000 + 100, 10_007 + 200, 10_014 + 300], 'абсолютный момент = текущее время фазы + её таймаут');
});

test('S1 без ссылки при deny (или без реквизитов): internal_session_denied до POST; допуск и резерв не расходуются', async () => {
  for (const options of [{ internalSession: 'deny' }, { credentials: null }] as const) {
    const r = rig({ replies: [], ...options });
    const error = sync(() => plan(r, OPS.DeleteOrgUnit, { orgUnitID: GUID }));
    assert.deepEqual(shape(error), ['internal_session_denied', 'validate', 'not_sent', 'not_attempted']);
    assert.equal(r.calls.length, 0);
  }
  const read = rig({ internalSession: 'deny' });
  assert.equal(sync(() => plan(read, OPS.GetHolidays, {})).outcome, null, 'у чтения исход null');
  // явная ссылка от allow/deny не зависит
  const explicit = rig({ internalSession: 'deny', replies: [R.holidays()] });
  await plan(explicit, OPS.GetHolidays, { sessionRef: sessionRefFor(explicit.store) }).run();
  assert.equal(explicit.calls.length, 1);
});

test('S1 с чужой или просроченной ссылкой: ошибка ссылки, внутренний вход НЕ запускается', async () => {
  const r = rig({ replies: [R.open(), R.base('DeleteOrgUnit'), R.close()] });
  for (const ref of ['ses_unknown', sessionRefFor(rig().store), 5]) {
    const error = sync(() => plan(r, OPS.DeleteOrgUnit, { sessionRef: ref, orgUnitID: GUID }));
    assert.deepEqual(shape(error), ['ref_invalid', 'resolve', 'not_sent', 'not_attempted']);
  }
  const ref = sessionRefFor(r.store);
  r.clock.advance(1_800_000);
  assert.equal(sync(() => plan(r, OPS.DeleteOrgUnit, { sessionRef: ref, orgUnitID: GUID })).code, 'ref_expired');
  const wrongKind = publish(r.store, 'report', KEYS.report, r.store.resolve(sessionRefFor(r.store), 'session'));
  assert.equal(sync(() => plan(r, OPS.DeleteOrgUnit, { sessionRef: wrongKind, orgUnitID: GUID })).code, 'ref_invalid');
  assert.equal(r.calls.length, 0);
});

test('S2: обязательный sessionRef (и дочерняя ссылка, привязанная к родителю); внутренний цикл не допускается даже при allow; один запрос', async () => {
  const r = rig({ replies: [R.guid('OpenEventHistorySession', KEYS.report), xmlReply('GetEventHistoryResultCount', '<GetEventHistoryResultCountResult>4</GetEventHistoryResultCountResult>')] });
  assert.equal(sync(() => plan(r, OPS.OpenEventHistorySession, {})).code, 'invalid_arguments');
  const session = sessionRefFor(r.store);
  const opened = await plan(r, OPS.OpenEventHistorySession, { sessionRef: session }).run() as Opened;   // `as`: у открывателя ссылка подготовлена
  assert.deepEqual(phases(r.calls), ['method']);
  assert.equal(textOf(r.calls[0] as Call), expectBody('1.1', 'OpenEventHistorySession', [['sessionID', KEYS.session]]));
  r.store.publish(opened.replacement.ref);
  const report = opened.replacement.ref.token;
  assert.equal(sync(() => plan(r, OPS.GetEventHistoryResultCount, { sessionRef: session })).code, 'invalid_arguments', 'нет reportRef');
  const otherSession = sessionRefFor(r.store, KEYS.other);
  assert.equal(sync(() => plan(r, OPS.GetEventHistoryResultCount, { sessionRef: otherSession, reportRef: report })).code, 'ref_invalid', 'отчёт чужого сеанса');
  await plan(r, OPS.GetEventHistoryResultCount, { sessionRef: session, reportRef: report }).run();
  assert.equal(textOf(r.calls[1] as Call), expectBody('1.1', 'GetEventHistoryResultCount', [['sessionID', KEYS.session], ['eventHistorySessionID', KEYS.report]]));
  assert.equal(r.calls.length, 2);
});

test('S3: только ключ редактирования, родитель проверяется локально; без ключа — ошибка до POST; один запрос с ключом в позиции sessionID', async () => {
  const r = rig({ replies: [R.base('SaveOrgUnit')] });
  assert.equal(sync(() => plan(r, OPS.SaveOrgUnit, { orgUnit: { ID: GUID, NAME: 'Отдел' } })).code, 'invalid_arguments');
  const parent = r.store.resolve(sessionRefFor(r.store), 'session');
  const edit = publish(r.store, 'orgUnitEdit', KEYS.edit, parent);
  const result = await plan(r, OPS.SaveOrgUnit, { orgUnitEditRef: edit, orgUnit: { ID: GUID, NAME: 'Отдел' } }).run();
  assert.deepEqual(phases(r.calls), ['method']);
  assert.equal(textOf(r.calls[0] as Call), expectBody('1.1', 'SaveOrgUnit', [['orgUnitEditSessionID', KEYS.edit], ['orgUnit', [['ID', GUID], ['NAME', 'Отдел']]]]));
  assert.equal(result.receipt, 'confirmed');
  r.store.invalidate(r.store.resolve(sessionRefFor(r.store, KEYS.session), 'session'), 'confirmed_close');
  r.store.invalidate(parent, 'confirmed_close');
  assert.equal(sync(() => plan(r, OPS.SaveOrgUnit, { orgUnitEditRef: edit })).code, 'ref_invalid', 'закрытый родитель убивает ключ редактирования');
});

test('план одноразовый и перепроверяет аренду перед отправкой: закрытая между prepare и run ссылка — ref_invalid, POST не уходит', async () => {
  const r = rig({ replies: [R.base('DeleteOrgUnit')] });
  const ref = sessionRefFor(r.store);
  const p = plan(r, OPS.DeleteOrgUnit, { sessionRef: ref, orgUnitID: GUID });
  r.store.invalidate(r.store.resolve(ref, 'session'), 'confirmed_close');
  const error = await rejects(p.run());
  assert.deepEqual(shape(error), ['ref_invalid', 'resolve', 'not_sent', 'not_attempted']);
  assert.equal(r.calls.length, 0);
  assert.throws(() => p.run(), TypeError);
  const again = rig({ replies: [R.base('DeleteOrgUnit')] });
  const ok = plan(again, OPS.DeleteOrgUnit, { sessionRef: sessionRefFor(again.store), orgUnitID: GUID });
  await ok.run();
  assert.throws(() => ok.run(), TypeError, 'повторный run');
  assert.equal(again.calls.length, 1);
});

test('execute — делегат prepare(...).run() без допуска', async () => {
  const r = rig({ replies: [R.holidays()] });
  const result = await r.engine.execute(OPS.GetHolidays, OPS.GetHolidays.buildRequest({ sessionRef: sessionRefFor(r.store) }), { sessionRef: sessionRefFor(r.store, KEYS.session) }).catch((e) => e);
  assert.ok(result instanceof KernelError || result.receipt === 'none', 'другая ссылка → ref_invalid либо успех');
});

test('preflight до допуска и POST: точные кодеки, размер запроса с подстановкой GUID, запросы внутренних Open/Close', async () => {
  const one = expectBody('1.1', 'SetNote', [['sessionID', KEYS.internal], ['TEXT', 'x']]);
  const text = 'x'.repeat(1024 - Buffer.byteLength(one) + 1);
  const fits = rig({ replies: [R.open(), R.base('SetNote'), R.close()], budgets: { 'max-soap-request': 1024 } });
  const p = plan(fits, OPS.SetNote, { TEXT: text });                       // ровно предел с GUID длиной 36
  await p.run();
  assert.equal((fits.calls[1] as Call).request.body.length, 1024);
  const over = rig({ replies: [], budgets: { 'max-soap-request': 1024 } });
  const error = sync(() => plan(over, OPS.SetNote, { TEXT: `${text}x` }));
  // настоящий кодек SOAP/типов прекращает измерение на пределе и честно помечает `atLeast` (дефект двойника, не кодека: интеграция кодека и исполнителя); двойник кодека даёт точное число
  assert.deepEqual([error.code, error.phase, error.outcome, error.limit], ['soap_request_limit', 'validate', 'not_sent', { name: 'max-soap-request', max: 1024, actual: 1025, ...(kernel.realTypeLayer ? { atLeast: true } : {}) }]);
  assert.equal(over.calls.length, 0);
  // со ссылкой ключ той же длины — тот же предел
  const explicit = rig({ replies: [], budgets: { 'max-soap-request': 1024 } });
  assert.equal(sync(() => plan(explicit, OPS.SetNote, { sessionRef: sessionRefFor(explicit.store), TEXT: `${text}x` })).code, 'soap_request_limit');
  // точные кодеки: значение не того типа и null у не-nillable поля отвергаются в prepare
  const typed = rig({ replies: [] });
  assert.equal(sync(() => plan(typed, OPS.SetNote, { TEXT: { a: 1 } })).code, 'invalid_arguments');
  assert.equal(sync(() => plan(typed, OPS.SetNote, { TEXT: null })).code, 'invalid_arguments');
  // запрос внутреннего Open (реквизиты) проверяется до допуска: он больше предела, а сам метод — нет
  const bigPassword = rig({ replies: [], credentials: { username: 'u', password: 'p'.repeat(1100) }, budgets: { 'max-soap-request': 1024 } });
  assert.equal(sync(() => plan(bigPassword, OPS.GetHolidays, {})).code, 'soap_request_limit');
  const withRef = rig({ replies: [R.holidays()], credentials: { username: 'u', password: 'p'.repeat(1100) }, budgets: { 'max-soap-request': 1024 } });
  await plan(withRef, OPS.GetHolidays, { sessionRef: sessionRefFor(withRef.store) }).run();
});

test('Open внутреннего цикла: транспорт (возможно ушёл) — целевой метод НЕ отправляется, not_sent, один запрос, закрывать нечем; чтение — исход null', async () => {
  const failing = (delivery: 'possibly_sent' | 'not_sent', code: KernelErrorCode = 'transport_failed') => (double: PostDouble) => async (request: Request, options: PostOptions): Promise<HttpReply> => { throw new TransportFailure({ code, phase: options.phase, outcome: delivery === 'not_sent' ? 'not_sent' : 'unknown', closeState: 'not_attempted', delivery }); };
  for (const delivery of ['possibly_sent', 'not_sent'] as const) {
    const r = rig({ replies: [], post: failing(delivery) });
    const error = await rejects(plan(r, OPS.DeleteOrgUnit, { orgUnitID: GUID }).run());
    assert.deepEqual(shape(error), ['transport_failed', 'open', 'not_sent', 'not_attempted'], delivery);
    const read = rig({ replies: [], post: failing(delivery, 'transport_timeout') });
    const readError = await rejects(plan(read, OPS.GetHolidays, {}).run());
    assert.deepEqual(shape(readError), ['transport_timeout', 'open', null, 'not_attempted']);
  }
});

test('Open: Fault, отказ службы, мусор, ответ без результата — метод не отправляется (not_sent); очистки нет без ключа', async () => {
  const cases: [HttpReply, string][] = [[faultReply(), 'soap_fault'], [R.openRejected(), 'internal_session_denied'], [xmlReply('OpenSession', 'мусор'), 'bad_receipt'], [R.noResult('OpenSession'), 'bad_receipt'], [xmlReply('OpenSession', '<Other/>'), 'bad_receipt']];
  for (const [reply, code] of cases) {
    const r = rig({ replies: [reply, R.base('DeleteOrgUnit'), R.close()] });
    const error = await rejects(plan(r, OPS.DeleteOrgUnit, { orgUnitID: GUID }).run());
    assert.deepEqual(shape(error), [code, 'open', 'not_sent', 'not_attempted'], code);
    assert.deepEqual(phases(r.calls), ['open'], 'ни метода, ни Close');
  }
  const status = rig({ replies: [{ status: 502, contentType: 'text/html', body: new TextEncoder().encode('<html/>') }] });
  assert.deepEqual(shape(await rejects(plan(status, OPS.DeleteOrgUnit, { orgUnitID: GUID }).run())), ['http_status', 'open', 'not_sent', 'not_attempted']);
});

test('частичный внутренний Open: однозначный ключ — единственная очистка по KeyProof (метод не отправлен, closeState closed); неоднозначный — не закрываем', async () => {
  const partial = (inner: string) => xmlReply('OpenSession', `<OpenSessionResult><Result>0</Result><Value>${inner}</Value></OpenSessionResult>`);
  const unique = rig({ replies: [partial(`<SessionID>${KEYS.internal}</SessionID>`), R.close()] });
  const error = await rejects(plan(unique, OPS.DeleteOrgUnit, { orgUnitID: GUID }).run());
  assert.deepEqual(shape(error), ['bad_receipt', 'open', 'not_sent', 'closed']);
  assert.deepEqual(phases(unique.calls), ['open', 'close']);
  assert.equal(textOf(unique.calls[1] as Call), expectBody('1.1', 'CloseSession', [['sessionID', KEYS.internal]]));
  const unclear = rig({ replies: [partial(`<SessionID>${KEYS.internal}</SessionID>`), faultReply()] });
  assert.equal((await rejects(plan(unclear, OPS.DeleteOrgUnit, { orgUnitID: GUID }).run())).closeState, 'unconfirmed');
  const ambiguous = rig({ replies: [partial(`<SessionID>${KEYS.internal}</SessionID><SessionID>${KEYS.other}</SessionID>`), R.close()] });
  const ambiguousError = await rejects(plan(ambiguous, OPS.DeleteOrgUnit, { orgUnitID: GUID }).run());
  assert.deepEqual(shape(ambiguousError), ['bad_receipt', 'open', 'not_sent', 'not_attempted']);
  assert.deepEqual(phases(ambiguous.calls), ['open'], 'неоднозначный ключ не закрывается');
});

test('метод внутреннего цикла: Fault 500 обеих версий SOAP → unknown (значимая) / null (чтение); Close всё равно выполняется ровно один раз', async () => {
  for (const version of ['1.1', '1.2'] as const) {
    const r = rig({ replies: [R.open(KEYS.internal), faultReply(version), R.close()], version });
    const error = await rejects(plan(r, OPS.DeleteOrgUnit, { orgUnitID: GUID }).run());
    assert.deepEqual(shape(error), ['soap_fault', 'method', 'unknown', 'closed'], version);
    assert.deepEqual(phases(r.calls), ['open', 'method', 'close']);
    const read = rig({ replies: [R.open(KEYS.internal), faultReply(version), R.close()], version });
    assert.deepEqual(shape(await rejects(plan(read, OPS.GetHolidays, {}).run())), ['soap_fault', 'method', null, 'closed']);
  }
  const explicit = rig({ replies: [faultReply()] });
  const error = await rejects(plan(explicit, OPS.DeleteOrgUnit, { sessionRef: sessionRefFor(explicit.store), orgUnitID: GUID }).run());
  assert.deepEqual(shape(error), ['soap_fault', 'method', 'unknown', 'not_attempted'], 'явный сеанс: закрытия нет');
});

test('метод: возможная отправка без подтверждения — unknown; доказанно не ушёл — not_sent; код ошибки транспорта и предел сохраняются; Close выполняется', async () => {
  const method = (delivery: 'possibly_sent' | 'not_sent') => (double: PostDouble) => async (request: Request, options: PostOptions): Promise<HttpReply> => {
    if (options.phase !== 'method') return double.post(request, options);
    throw new TransportFailure({ code: 'transport_timeout', phase: 'method', outcome: 'unknown', closeState: 'not_attempted', delivery, limit: { name: 'timeout-ms', max: 60000, actual: 60001 } });
  };
  const sent = rig({ replies: [R.open(KEYS.internal), R.close()], post: method('possibly_sent') });
  const unknown = await rejects(plan(sent, OPS.DeleteOrgUnit, { orgUnitID: GUID }).run());
  assert.deepEqual(shape(unknown), ['transport_timeout', 'method', 'unknown', 'closed']);
  assert.deepEqual(unknown.limit, { name: 'timeout-ms', max: 60000, actual: 60001 });
  const notSent = rig({ replies: [R.open(KEYS.internal), R.close()], post: method('not_sent') });
  assert.deepEqual(shape(await rejects(plan(notSent, OPS.DeleteOrgUnit, { orgUnitID: GUID }).run())), ['transport_timeout', 'method', 'not_sent', 'closed']);
  const garbage = rig({ replies: [R.open(KEYS.internal), { status: 200, contentType: 'text/xml', body: new TextEncoder().encode('не xml') }, R.close()] });
  assert.deepEqual(shape(await rejects(plan(garbage, OPS.DeleteOrgUnit, { orgUnitID: GUID }).run())), ['xml_invalid', 'method', 'unknown', 'closed']);
  const wrongVersion = rig({ replies: [R.open(KEYS.internal), xmlReply('DeleteOrgUnit', '', 200, '1.2'), R.close()] });
  assert.deepEqual(shape(await rejects(plan(wrongVersion, OPS.DeleteOrgUnit, { orgUnitID: GUID }).run())), ['soap_version_mismatch', 'method', 'unknown', 'closed']);
});

test('неясный Close результат метода НЕ подменяет: Fault, мусор, обрыв транспорта, неверная квитанция → close:"unconfirmed", попытка одна', async () => {
  const closes = [faultReply(), { status: 200, contentType: 'text/xml', body: new TextEncoder().encode('мусор') }, xmlReply('CloseSession', 'лишнее'), { status: 500, contentType: 'text/html', body: new TextEncoder().encode('x') }];
  for (const reply of closes) {
    const r = rig({ replies: [R.open(KEYS.internal), R.base('DeleteOrgUnit'), reply] });
    const result = await plan(r, OPS.DeleteOrgUnit, { orgUnitID: GUID }).run();
    assert.deepEqual([result.receipt, result.close, result.parsed.data], ['confirmed', 'unconfirmed', { Result: 0 }]);
    assert.equal(r.calls.length, 3);
  }
  const dropped = rig({ replies: [R.open(KEYS.internal), R.base('DeleteOrgUnit')] });   // третьего ответа нет: транспорт обрывается
  const result = await plan(dropped, OPS.DeleteOrgUnit, { orgUnitID: GUID }).run();
  assert.deepEqual([result.close, result.parsed.data], ['unconfirmed', { Result: 0 }]);
  const timeoutClose = rig({ replies: [R.open(KEYS.internal), R.base('DeleteOrgUnit'), R.close()], post: (double) => async (request, options) => { if (options.phase === 'close') throw new TransportFailure({ code: 'transport_timeout', phase: 'close', outcome: 'unknown', closeState: 'unconfirmed', delivery: 'possibly_sent' }); return double.post(request, options); } });
  assert.equal((await plan(timeoutClose, OPS.DeleteOrgUnit, { orgUnitID: GUID }).run()).close, 'unconfirmed');
  assert.equal(timeoutClose.calls.length, 2);
});

test('отказ службы значимой операции в внутреннем цикле: квитанция rejected, Close выполнен; ответ без …Result — absent_result (не подменяется)', async () => {
  const r = rig({ replies: [R.open(KEYS.internal), R.base('DeleteOrgUnit', -4, 'нет прав'), R.close()] });
  const result = await plan(r, OPS.DeleteOrgUnit, { orgUnitID: GUID }).run();
  assert.deepEqual([result.receipt, result.close, result.parsed.data], ['rejected', 'closed', { Result: -4, ErrorMessage: 'нет прав' }]);
  const absent = rig({ replies: [R.open(KEYS.internal), R.noResult('DeleteOrgUnit'), R.close()] });
  const a = await plan(absent, OPS.DeleteOrgUnit, { orgUnitID: GUID }).run();
  assert.deepEqual([a.receipt, a.parsed.data === kernel.shared.ABSENT, a.close], ['absent_result', true, 'closed']);
});

test('положительная квитанция с непригодной выдачей: executed_unreadable (значимая), код чтения сохраняется; повреждённая квитанция — bad_receipt unknown', async () => {
  const unreadable = rig({ replies: [R.open(KEYS.internal), xmlReply('DeleteOrgUnit', '<DeleteOrgUnitResult><Result>0</Result><Unexpected>1</Unexpected></DeleteOrgUnitResult>'), R.close()] });
  const error = await rejects(plan(unreadable, OPS.DeleteOrgUnit, { orgUnitID: GUID }).run());
  assert.deepEqual(shape(error), ['xml_invalid', 'method', 'executed_unreadable', 'closed']);
  const corrupt = rig({ replies: [R.open(KEYS.internal), xmlReply('DeleteOrgUnit', '<DeleteOrgUnitResult><Result>x</Result></DeleteOrgUnitResult>'), R.close()] });
  assert.deepEqual(shape(await rejects(plan(corrupt, OPS.DeleteOrgUnit, { orgUnitID: GUID }).run())), ['bad_receipt', 'method', 'unknown', 'closed']);
  const rejected = rig({ replies: [R.open(KEYS.internal), xmlReply('DeleteOrgUnit', '<DeleteOrgUnitResult><Result>-1</Result><Bad/></DeleteOrgUnitResult>'), R.close()] });
  const partial = await plan(rejected, OPS.DeleteOrgUnit, { orgUnitID: GUID }).run();
  assert.deepEqual([partial.receipt, partial.parsed.data, partial.serviceResultOmitted, partial.close], ['rejected', { Result: -1 }, true, 'closed']);
  const read = rig({ replies: [R.open(KEYS.internal), xmlReply('GetHolidays', '<GetHolidaysResult><Holiday><NAME>x</NAME></Holiday></GetHolidaysResult>'), R.close()] });
  assert.deepEqual(shape(await rejects(plan(read, OPS.GetHolidays, {}).run())), ['xml_invalid', 'method', null, 'closed']);
});

test('частичный отказ: кандидат из Value при эхе в ErrorMessage не попадает в общий сторож; известный ключ по-прежнему проверяется', async () => {
  const raw = `<DeleteOrgUnitResult><Result>-1</Result><ErrorMessage>${KEYS.report}</ErrorMessage><Value><SessionID>${KEYS.report}</SessionID></Value></DeleteOrgUnitResult>`;
  const r = rig({ replies: [xmlReply('DeleteOrgUnit', raw)] });
  const result = await plan(r, OPS.DeleteOrgUnit, { sessionRef: sessionRefFor(r.store), orgUnitID: GUID }).run();
  assert.deepEqual([result.receipt, result.parsed.data, result.serviceResultOmitted], ['rejected', { Result: -1, ErrorMessage: KEYS.report }, true]);
  assert.doesNotThrow(() => result.checkKeyReflection([], { Value: KEYS.report }), 'кандидат используется только для ErrorMessage');
  assert.throws(() => result.checkKeyReflection([], { Value: KEYS.session }), { code: 'unsafe_output' });
});

test('резерв ссылки открывателя: not_sent и отказ освобождают ёмкость; неизвестный исход — карантин (место остаётся занятым); ёмкость берётся ДО отправки', async () => {
  const full = rig({ replies: [R.guid('OpenEventHistorySession', KEYS.report)], maxRefs: 1 });
  const session = sessionRefFor(full.store);
  const capacity = await rejects(plan(full, OPS.OpenEventHistorySession, { sessionRef: session }).run());
  assert.deepEqual(shape(capacity), ['ref_capacity', 'resolve', 'not_sent', 'not_attempted']);
  assert.equal(full.calls.length, 0, 'резерв до отправки: запрос не ушёл');
  // отказ службы: место освобождается
  const rejectedRig = rig({ replies: [R.base('OpenEventHistorySession', -2), R.guid('OpenEventHistorySession', KEYS.report)], maxRefs: 2 });
  const s = sessionRefFor(rejectedRig.store);
  const rejected = await plan(rejectedRig, OPS.OpenEventHistorySession, { sessionRef: s }).run();
  assert.deepEqual([rejected.receipt, rejected.parsed.data, rejected.serviceResultOmitted, rejected.replacement], ['rejected', { Result: -2 }, true, undefined]);
  await plan(rejectedRig, OPS.OpenEventHistorySession, { sessionRef: s }).run();                 // место освободилось — второй запрос возможен
  // неизвестный исход: транспорт возможно ушёл — карантин, место занято
  const unknown = rig({ replies: [], maxRefs: 2, post: () => async () => { throw new TransportFailure({ code: 'transport_failed', phase: 'method', outcome: 'unknown', closeState: 'not_attempted', delivery: 'possibly_sent' }); } });
  const u = sessionRefFor(unknown.store);
  assert.equal((await rejects(plan(unknown, OPS.OpenEventHistorySession, { sessionRef: u }).run())).outcome, 'unknown');
  unknown.clock.advance(100_000_000);                       // локальный TTL сеанса истёк, карантин — нет
  const fresh = sessionRefFor(unknown.store, KEYS.other);   // новый сеанс занимает освободившееся место: теперь занято карантином и сеансом
  assert.deepEqual(shape(await rejects(plan(unknown, OPS.OpenEventHistorySession, { sessionRef: fresh }).run())), ['ref_capacity', 'resolve', 'not_sent', 'not_attempted']);
  // not_sent: ссылка не выдаётся, место свободно
  const notSent = rig({ replies: [], maxRefs: 2, post: () => async () => { throw new TransportFailure({ code: 'transport_failed', phase: 'method', outcome: 'not_sent', closeState: 'not_attempted', delivery: 'not_sent' }); } });
  const n = sessionRefFor(notSent.store);
  assert.equal((await rejects(plan(notSent, OPS.OpenEventHistorySession, { sessionRef: n }).run())).outcome, 'not_sent');
  notSent.store.reserve('report', notSent.store.resolve(n, 'session'));
});

test('положительная квитанция открытия без пригодного ключа (или с непригодным Value): executed_unreadable, резерв остаётся в карантине, ссылка не выдаётся', async () => {
  const badKey = rig({ replies: [xmlReply('OpenEventHistorySession', '<OpenEventHistorySessionResult><Result>0</Result><Value>not-a-guid</Value></OpenEventHistorySessionResult>')], maxRefs: 2 });
  const s = sessionRefFor(badKey.store);
  const error = await rejects(plan(badKey, OPS.OpenEventHistorySession, { sessionRef: s }).run());
  assert.equal(error.outcome, 'executed_unreadable');
  assert.equal(error.code, 'xml_invalid');
  assert.equal(sync(() => badKey.store.reserve('report', badKey.store.resolve(s, 'session')) && badKey.store.reserve('report', badKey.store.resolve(s, 'session'))).code, 'ref_capacity', 'карантин занял место');
  const unreadable = rig({ replies: [xmlReply('OpenEventHistorySession', `<OpenEventHistorySessionResult><Result>0</Result><Value>${KEYS.report}</Value><Junk/></OpenEventHistorySessionResult>`)], maxRefs: 2 });
  const s2 = sessionRefFor(unreadable.store);
  const e2 = await rejects(plan(unreadable, OPS.OpenEventHistorySession, { sessionRef: s2 }).run());
  assert.equal(e2.outcome, 'executed_unreadable');
  assert.equal(sync(() => { unreadable.store.reserve('report', unreadable.store.resolve(s2, 'session')); unreadable.store.reserve('report', unreadable.store.resolve(s2, 'session')); }).code, 'ref_capacity', 'ключ есть, но выдача невозможна — ссылка в карантине');
});

test('открытие отчёта: родитель ссылки — аренда сеанса; закрытие сеанса инвалидирует отчёт', async () => {
  const r = rig({ replies: [R.guid('OpenEventHistorySession', KEYS.report)] });
  const sessionToken = sessionRefFor(r.store);
  const result = await plan(r, OPS.OpenEventHistorySession, { sessionRef: sessionToken }).run() as Opened;   // `as`: у открывателя ссылка подготовлена
  assert.deepEqual(result.replacement.to, '/reportRef');
  assert.deepEqual(result.parsed.data, { Result: 0 });
  assert.deepEqual(result.omittedKeys ?? result.omitted.map((o) => o.kind), ['report']);
  const token = r.store.publish(result.replacement.ref);
  const parent = r.store.resolve(sessionToken, 'session');
  assert.equal(r.store.keyForWire(r.store.resolve(token, 'report', parent)), KEYS.report);
  r.store.invalidate(parent, 'confirmed_close');
  assert.equal(sync(() => r.store.resolve(token, 'report')).code, 'ref_invalid');
});

test('checkKeyReflection: ключ в тексте/атрибутах/именах/QName/anyType-дереве/значениях и binary; GUID-эквиваленты; CR/LF; только удалённые узлы исключены', async () => {
  const r = rig({ replies: [R.open(KEYS.session)] });
  const result = await plan(r, OPS.OpenSession, {}).run();
  const check = (lexical: LexicalView, value: Json) => result.checkKeyReflection(lexical, value);
  const key = KEYS.session;
  assert.doesNotThrow(() => check(result.parsed.lexical, result.parsed.data as Json));   // s: данные ответа есть (не ABSENT)
  const text = (lexical: string): LexicalView => [{ path: ['x'], source: 'text', lexical }];
  for (const variant of [key, key.toUpperCase(), key.replaceAll('-', ''), `{${key}}`, `urn:uuid:${key}`, `префикс ${key} суффикс`, `A${key.toUpperCase().replaceAll('-', '')}Z`]) {
    assert.throws(() => check(text(variant), null), (e: KernelFailure) => e.code === 'unsafe_output' && !String(e.message).includes(key), variant);
    assert.throws(() => check([], { Result: 0, Note: variant }), (e: KernelFailure) => e.code === 'unsafe_output', `значение: ${variant}`);
  }
  assert.throws(() => check([{ path: ['a'], source: 'attribute', lexical: key }], null), (e: KernelFailure) => e.code === 'unsafe_output');
  assert.throws(() => check([{ path: ['a'], source: 'element-name', lexical: 'n', qname: { uri: `urn:${key}`, local: 'n' } }], null), (e: KernelFailure) => e.code === 'unsafe_output', 'QName');
  assert.throws(() => check([{ path: ['a'], source: 'type-name', lexical: 'x', effectiveType: { uri: 'u', local: key } }], null), (e: KernelFailure) => e.code === 'unsafe_output', 'эффективный тип');
  assert.throws(() => check([], { [key]: 1 }), (e: KernelFailure) => e.code === 'unsafe_output', 'имя свойства');
  assert.throws(() => check([], { a: [{ b: { c: key } }] }), (e: KernelFailure) => e.code === 'unsafe_output', 'глубоко');
  assert.throws(() => check([{ path: ['a'], source: 'text', lexical: '', binary: new TextEncoder().encode(`xx${key}yy`) }], null), (e: KernelFailure) => e.code === 'unsafe_output', 'binary (UTF-8)');
  const straight = Buffer.from(key.replaceAll('-', ''), 'hex');
  assert.throws(() => check([{ path: ['a'], source: 'text', lexical: '', binary: new Uint8Array([1, 2, ...straight, 3]) }], null), (e: KernelFailure) => e.code === 'unsafe_output', 'binary (16 байт)');
  const mixed = Buffer.from(straight); mixed.subarray(0, 4).reverse(); mixed.subarray(4, 6).reverse(); mixed.subarray(6, 8).reverse();
  assert.throws(() => check([{ path: ['a'], source: 'text', lexical: '', binary: new Uint8Array(mixed) }], null), (e: KernelFailure) => e.code === 'unsafe_output', 'binary (порядок .NET)');
  assert.doesNotThrow(() => check(text(KEYS.root), { ok: KEYS.territory }), 'другие GUID (корни) допустимы');
  assert.doesNotThrow(() => check([{ path: ['a'], source: 'text', lexical: '', binary: new Uint8Array([1, 2, 3]) }], null));
  const crlf = createKeyReflection(['строка1\r\nстрока2']);
  assert.throws(() => crlf([{ path: [], source: 'text', lexical: 'x строка1\nстрока2 y' }], null), (e: KernelFailure) => e.code === 'unsafe_output', 'CR/LF эквивалентны');
  assert.throws(() => crlf([], 'строка1\rстрока2'), (e: KernelFailure) => e.code === 'unsafe_output');
  assert.doesNotThrow(() => createKeyReflection([])([{ path: [], source: 'text', lexical: key }], key), 'без ключей — нет проверки');
});

test('ключи вызова проверяются всегда: ключ явного сеанса и внутреннего сеанса, отражённые в ответе, видны checkKeyReflection', async () => {
  const echo = xmlReply('GetHolidays', `<GetHolidaysResult><Holiday><NAME>эхо ${KEYS.session}</NAME><MONTH>1</MONTH><DAY>1</DAY></Holiday></GetHolidaysResult>`);
  const r = rig({ replies: [echo] });
  const result = await plan(r, OPS.GetHolidays, { sessionRef: sessionRefFor(r.store) }).run();
  assert.throws(() => result.checkKeyReflection(result.parsed.lexical, result.parsed.data as Json), (e: KernelFailure) => e.code === 'unsafe_output');
  const inner = xmlReply('GetHolidays', `<GetHolidaysResult><Holiday><NAME>${KEYS.internal.toUpperCase()}</NAME><MONTH>1</MONTH><DAY>1</DAY></Holiday></GetHolidaysResult>`);
  const internal = rig({ replies: [R.open(KEYS.internal), inner, R.close()] });
  const ir = await plan(internal, OPS.GetHolidays, {}).run();
  assert.throws(() => ir.checkKeyReflection(ir.parsed.lexical, ir.parsed.data as Json), (e: KernelFailure) => e.code === 'unsafe_output');
});

test('ошибки сеанса и сообщения не содержат значений запроса, ответа, ключей и реквизитов', async () => {
  const cases: KernelFailure[] = [];
  const first = rig({ replies: [R.open(KEYS.internal), faultReply(), R.close()] });
  cases.push(await rejects(plan(first, OPS.DeleteOrgUnit, { orgUnitID: GUID }).run()));
  const second = rig({ replies: [R.openRejected()] });
  cases.push(await rejects(plan(second, OPS.DeleteOrgUnit, { orgUnitID: GUID }).run()));
  cases.push(sync(() => plan(rig({ internalSession: 'deny' }), OPS.DeleteOrgUnit, { orgUnitID: GUID })));
  cases.push(sync(() => plan(rig(), OPS.DeleteOrgUnit, { sessionRef: 'ses_SYNTH-REF-VALUE', orgUnitID: GUID })));
  for (const error of cases) {
    const text = JSON.stringify({ ...error, message: error.message });
    for (const secret of [GUID, KEYS.internal, CREDENTIALS.password, CREDENTIALS.username, 'SYNTH-FAULT-TEXT', 'SYNTH-REF-VALUE', 'отказ входа']) assert.ok(!text.includes(secret), `${error.code}: ${secret}`);
  }
});

test('createSessionEngine проверяет зависимости', () => {
  const ok = {
    post: async (): Promise<HttpReply> => faultReply(), codecs, refs: kernel.refs.createRefStore({ maxRefs: 16, ttlMs: 1000, now: () => 0, random: (n) => new Uint8Array(n) }), budgets: kernel.limits.resolveBudgets({}),
    credentials: CREDENTIALS, domain: undefined, now: () => 0, bindingFor: bindingFor('1.1'), internalSession: 'deny', internalOps: { open: OPS.OpenSession, close: OPS.CloseSession },
  } satisfies SessionDeps;
  assert.doesNotThrow(() => kernel.session.createSessionEngine(ok));
  for (const bad of [null, { ...ok, post: undefined }, { ...ok, internalOps: null }, { ...ok, internalSession: 'maybe' }, { ...ok, refs: undefined }]) assert.throws(() => kernel.session.createSessionEngine(bad as never), TypeError);   // `as never`: зависимости намеренно неверны
});
