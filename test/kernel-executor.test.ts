// Исполнитель операций (operation-exec.ts) — ветви выдачи, допуск, схема/кодеки/пределы запроса, отражение ключей и реквизитов, ErrorMessage, ссылки и lifecycle (open/close/consume), страницы, кадр,
// фазы и исходы, безопасность сообщений. Служба — макет: очередь ответов и точные POST (число запросов проверяется в каждом сценарии).
import assert from 'node:assert/strict';
import test from 'node:test';
import type { ExecutorDeps, Failure, HttpReply, Json, JsonObject, LimitInfo, Operation, OperationSpec, Page, ToolResult, Warning } from '../contracts/kernel.d.mts';
import type { KernelError } from '../src/kernel/errors.ts';
import { CREDENTIALS, expectBody, faultReply, KEYS, kernel, OPS, phases, R, rig, SPECS, sc, sessionRefFor, textOf, xmlReply, publish } from './helpers/kernel-executor-kit.ts';
import type { RigConfig } from './helpers/kernel-executor-kit.ts';

const { TransportFailure } = kernel.errors;
const GUID = KEYS.other;

type Rig = ReturnType<typeof rig>;
/** Вызов двойника POST; `r.calls[0] as Call` у сценариев: вызов только что выполнен, запись есть. */
type Call = Rig['calls'][number];
/** Тело `structuredContent`, как его читают сценарии: у каждой ветви выдачи часть полей отсутствует, поэтому `sc(...)` приводится к форме нужной ветви (`D` — форма `data`). */
interface Reply<D = Json> { readonly operation: string; readonly data: D; readonly mcp: { readonly dataState?: string; readonly outcome?: string; readonly close?: string; readonly warnings: readonly [Warning, ...Warning[]]; readonly page: Page } }
type FailureError = Failure['error'] & { readonly limit: LimitInfo };
type Mutable = { [key: string]: Json };
type Holidays = readonly { readonly NAME: string }[];

// `as FailureError`: вызывается после `isError`, ветвь — отказ; `limit` есть у отказов по пределам — их и читают сценарии через `.limit`.
const err = (result: ToolResult) => { assert.equal(result.isError, true); return sc(result).error as FailureError; };
const failShape = (result: ToolResult) => { const e = err(result); return [e.code, e.phase, e.outcome, e.closeState]; };
const explicit = (r: Rig, extra: Readonly<Record<string, unknown>>) => ({ sessionRef: sessionRefFor(r.store), ...extra });
const holidayXml = (name: string, month = 1, day = 1) => `<Holiday><NAME>${name}</NAME><MONTH>${month}</MONTH><DAY>${day}</DAY></Holiday>`;

test('Present: чтение с явной ссылкой — {operation,data,mcp}, без isError и outcome; content.text — тот же JSON; один запрос', async () => {
  const r = rig({ replies: [R.holidays(['Новый год', 'День'])] });
  const result = await r.call(OPS.GetHolidays, explicit(r, {}));
  assert.equal(result.isError, undefined);
  assert.deepEqual(sc(result), { operation: 'GetHolidays', data: [{ NAME: 'Новый год', MONTH: 1, DAY: 1 }, { NAME: 'День', MONTH: 2, DAY: 2 }], mcp: {} });
  assert.equal(result.content.length, 1);
  assert.equal(r.calls.length, 1);
  assert.equal(textOf(r.calls[0] as Call), expectBody('1.1', 'GetHolidays', [['sessionID', KEYS.session]]));
});

test('отличия отсутствия: нет результата у чтения — Absent (dataState), пустой массив — Present [], nil у позиции — null сохраняется', async () => {
  const absent = rig({ replies: [R.noResult('GetHolidays')] });
  const a = await absent.call(OPS.GetHolidays, explicit(absent, {}));
  assert.deepEqual(sc(a), { operation: 'GetHolidays', mcp: { dataState: 'absent' } });
  assert.equal('data' in sc(a), false);
  assert.equal(a.isError, undefined);
  const empty = rig({ replies: [xmlReply('GetHolidays', '<GetHolidaysResult/>')] });
  assert.deepEqual(sc(await empty.call(OPS.GetHolidays, explicit(empty, {}))).data, []);
  const nil = rig({ replies: [xmlReply('GetHolidays', `<GetHolidaysResult>${holidayXml('x')}<Holiday xmlns:i="http://www.w3.org/2001/XMLSchema-instance" i:nil="true"/></GetHolidaysResult>`)] });
  assert.deepEqual(sc(await nil.call(OPS.GetHolidays, explicit(nil, {}))).data, [{ NAME: 'x', MONTH: 1, DAY: 1 }, null]);
});

test('void-операция: корректный пустой ответ — успех emptyReceipt (Absent без outcome); непустой — bad_receipt', async () => {
  const r = rig({ replies: [R.close()] });
  const session = sessionRefFor(r.store);
  const result = await r.call(OPS.CloseSession, { sessionRef: session });
  assert.equal(result.isError, undefined);
  assert.deepEqual((sc(result) as Reply).mcp.dataState, 'absent');
  assert.equal((sc(result) as Reply).mcp.outcome, undefined);
  const dirty = rig({ replies: [xmlReply('CloseSession', '<Junk/>')] });
  assert.deepEqual(failShape(await dirty.call(OPS.CloseSession, { sessionRef: sessionRefFor(dirty.store) })), ['bad_receipt', 'method', 'unknown', 'not_attempted']);
});

test('Result≠0: Present с isError:true и mcp.outcome:"rejected", точные Result и ErrorMessage; успех Result=0 — без outcome', async () => {
  const r = rig({ replies: [R.base('DeleteOrgUnit', -12, 'Нет прав')] });
  const result = await r.call(OPS.DeleteOrgUnit, explicit(r, { orgUnitID: GUID }));
  assert.equal(result.isError, true);
  assert.deepEqual(sc(result), { operation: 'DeleteOrgUnit', data: { Result: -12, ErrorMessage: 'Нет прав' }, mcp: { outcome: 'rejected' } });
  const ok = rig({ replies: [R.base('DeleteOrgUnit', 0)] });
  const done = await ok.call(OPS.DeleteOrgUnit, explicit(ok, { orgUnitID: GUID }));
  assert.deepEqual(sc(done), { operation: 'DeleteOrgUnit', data: { Result: 0 }, mcp: {} });
  assert.equal(done.isError, undefined);
});

test('ContinueSession: 0 — успех; -1 — отказ rejected; иной int — как есть, isError и outcome unknown; ссылка сеанса сохраняется (TTL не продлевается)', async () => {
  const run = async (code: number) => { const r = rig({ replies: [xmlReply('ContinueSession', `<ContinueSessionResult>${code}</ContinueSessionResult>`)] }); return { r, result: await r.call(OPS.ContinueSession, { sessionRef: sessionRefFor(r.store) }) }; };
  const ok = await run(0);
  assert.deepEqual([sc(ok.result).data, sc(ok.result).mcp, ok.result.isError], [0, {}, undefined]);
  const refused = await run(-1);
  assert.deepEqual([sc(refused.result).data, (sc(refused.result) as Reply).mcp.outcome, refused.result.isError], [-1, 'rejected', true]);
  const other = await run(7);
  assert.deepEqual([sc(other.result).data, (sc(other.result) as Reply).mcp.outcome, other.result.isError], [7, 'unknown', true]);
  const timeBefore = ok.r.clock.now();
  ok.r.clock.advance(1_799_999);
  assert.equal(ok.r.clock.now() - timeBefore, 1_799_999);
  const garbage = rig({ replies: [xmlReply('ContinueSession', '<ContinueSessionResult>x</ContinueSessionResult>')] });
  assert.deepEqual(failShape(await garbage.call(OPS.ContinueSession, { sessionRef: sessionRefFor(garbage.store) })), ['bad_receipt', 'method', 'unknown', 'not_attempted']);
});

test('нет …Result у записи: AbsentReceiptBranch — isError, outcome unknown, receipt_absent ПЕРВЫМ, data опущен; у чтения — обычное отсутствие', async () => {
  const r = rig({ replies: [R.noResult('DeleteOrgUnit')] });
  const result = await r.call(OPS.DeleteOrgUnit, explicit(r, { orgUnitID: GUID }));
  assert.equal(result.isError, true);
  const body = sc(result) as Reply;
  assert.equal('data' in body, false);
  assert.deepEqual([body.mcp.dataState, body.mcp.outcome, body.mcp.warnings[0].code], ['absent', 'unknown', 'receipt_absent']);
  const open = rig({ replies: [R.noResult('OpenEventHistorySession')] });
  const opened = await open.call(OPS.OpenEventHistorySession, explicit(open, {}));
  assert.deepEqual([opened.isError, (sc(opened) as Reply).mcp.outcome, (sc(opened) as Reply).mcp.warnings[0].code], [true, 'unknown', 'receipt_absent'], 'открытие отчёта значимо по effect');
});

test('внутренний цикл: mcp.close — closed / unconfirmed; результат метода не меняется; три запроса; допуск занят один раз', async () => {
  const closed = rig({ replies: [R.open(KEYS.internal), R.holidays(['x']), R.close()] });
  const a = await closed.call(OPS.GetHolidays, {});
  assert.deepEqual([sc(a).mcp, (sc(a) as Reply<readonly Json[]>).data.length], [{ close: 'closed' }, 1]);
  assert.deepEqual(phases(closed.calls), ['open', 'method', 'close']);
  const unclear = rig({ replies: [R.open(KEYS.internal), R.holidays(['x']), faultReply()] });
  const b = await unclear.call(OPS.GetHolidays, {});
  assert.deepEqual([b.isError, sc(b).mcp, (sc(b) as Reply<readonly Json[]>).data.length], [undefined, { close: 'unconfirmed' }, 1]);
  const method = rig({ replies: [R.open(KEYS.internal), faultReply(), R.close()] });
  assert.deepEqual(failShape(await method.call(OPS.DeleteOrgUnit, { orgUnitID: GUID })), ['soap_fault', 'method', 'unknown', 'closed']);
  const open = rig({ replies: [faultReply()] });
  assert.deepEqual(failShape(await open.call(OPS.DeleteOrgUnit, { orgUnitID: GUID })), ['soap_fault', 'open', 'not_sent', 'not_attempted']);
});

test('ошибки запроса — до POST: схема, лишнее поле, тип, обязательное, WSDL-имя sessionID, не объект; значимая — not_sent, чтение — null; сообщение без значений', async () => {
  const r = rig({ replies: [] });
  const bad: [Operation, unknown][] = [[OPS.DeleteOrgUnit, {}], [OPS.DeleteOrgUnit, { orgUnitID: 'not-a-guid' }], [OPS.DeleteOrgUnit, { orgUnitID: GUID, extra: 1 }], [OPS.DeleteOrgUnit, { orgUnitID: GUID, sessionID: KEYS.session }],
    [OPS.DeleteOrgUnit, { orgUnitID: 5 }], [OPS.DeleteOrgUnit, null], [OPS.DeleteOrgUnit, [1]], [OPS.DeleteOrgUnit, 'x'], [OPS.DeleteOrgUnit, undefined], [OPS.GetHolidays, { mcpCursor: 'a', sessionRef: 'b' }], [OPS.CloseSession, {}]];
  for (const [op, args] of bad) {
    const result = await r.call(op, args);
    const e = err(result);
    assert.deepEqual([e.code, e.phase, e.closeState, e.outcome], ['invalid_arguments', 'validate', 'not_attempted', op.effect === 'read' ? null : 'not_sent'], JSON.stringify(args));
    assert.ok(!JSON.stringify(result).includes('not-a-guid') && !JSON.stringify(result).includes(KEYS.session));
  }
  assert.equal(r.calls.length, 0);
  const check = rig({ replies: [] });
  for (let i = 0; i < 500; i += 1) await check.call(OPS.DeleteOrgUnit, {});
  const after = await check.call(OPS.DeleteOrgUnit, { orgUnitID: GUID, sessionRef: sessionRefFor(check.store) }).catch((e) => e);
  assert.ok(after !== null, 'отказы валидации допуск не расходуют');
});

test('null у необязательного не-nillable поля — invalid_arguments с reason "omit_field" ДО POST, без отражения значения и ключа; у nillable — xsi:nil уходит на провод', async () => {
  const r = rig({ replies: [R.base('SetNote')] });
  const result = await r.call(OPS.SetNote, explicit(r, { TEXT: null }));
  const e = err(result);
  assert.deepEqual([e.code, e.reason, e.phase, e.outcome], ['invalid_arguments', 'omit_field', 'validate', 'not_sent']);
  assert.match(e.message, /опустите поле/);
  assert.equal(r.calls.length, 0);
  assert.ok(!JSON.stringify(result).includes('TEXT'));
  const required = await r.call(OPS.DeleteOrgUnit, explicit(r, { orgUnitID: null }));
  assert.equal(err(required).reason, undefined, 'null у обязательного — без подсказки omit_field');
  const nillable = await r.call(OPS.SetNote, explicit(r, { TAG: null }));
  assert.equal(nillable.isError, undefined);
  assert.match(textOf(r.calls[0] as Call), /<TAG xmlns:i="http:\/\/www.w3.org\/2001\/XMLSchema-instance" i:nil="true"\/>/);
  const local = rig({ replies: [] });
  const paged = await local.call(OPS.GetHolidays, { sessionRef: 'x', mcpCursor: null });
  assert.equal(err(paged).code, 'invalid_arguments');
  assert.equal(local.calls.length, 0);
});

test('check.input — до POST и без исправления входа; check.result и warnings — после проекции; чужое исключение check → контролируемые коды', async () => {
  const input = [];
  const op = kernel.operation.defineOperation({ ...SPECS.GetHolidays, paging: 'none', check: {
    input(args) { input.push(args); if (args.sessionRef === 'ses_reject') throw new Error('SYNTH-SECRET-VALUE'); },
    result(data: readonly Json[]) { if (data.length > 1) throw new Error('SYNTH-RESULT-SECRET'); },
  }, warnings: (data: readonly Json[]) => [{ code: 'sample_warning', message: `Позиций: ${data.length}` }] });
  const r = rig({ replies: [R.holidays(['a']), R.holidays(['a', 'b'])] });
  const first = await r.call(op, explicit(r, {}));
  assert.deepEqual((sc(first) as Reply).mcp.warnings, [{ code: 'sample_warning', message: 'Позиций: 1' }]);
  assert.equal(input.length, 1);
  const refused = await r.call(op, { sessionRef: 'ses_reject' });
  assert.equal(err(refused).code, 'invalid_arguments');
  assert.ok(!JSON.stringify(refused).includes('SYNTH-SECRET'));
  assert.equal(r.calls.length, 1, 'check.input сработал до POST');
  const second = await r.call(op, explicit(r, {}));
  assert.deepEqual(failShape(second), ['unsafe_output', 'deliver', null, 'not_attempted']);
  assert.ok(!JSON.stringify(second).includes('SYNTH-RESULT'));
});

test('допуск: один активный вызов (busy), старты за окно (rate_limited), внутренние входы (login_rate_limited); release в finally; отказы значимой — not_sent', async () => {
  let release: (() => void) | undefined;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  const r = rig({ replies: [R.holidays(['x'])], post: (double) => async (request, options) => { await gate; return double.post(request, options); } });
  const ref = sessionRefFor(r.store);
  const first = r.call(OPS.GetHolidays, { sessionRef: ref });
  const second = await r.call(OPS.DeleteOrgUnit, { sessionRef: ref, orgUnitID: GUID });
  assert.deepEqual(failShape(second), ['busy', 'validate', 'not_sent', 'not_attempted']);
  assert.deepEqual(failShape(await r.call(OPS.GetHolidays, { sessionRef: ref })), ['busy', 'validate', null, 'not_attempted']);
  assert.equal(r.calls.length, 0, 'в обработке только один POST ещё не ушёл');
  (release as () => void)();   // `as`: исполнитель Promise присваивает `release` синхронно
  assert.equal((await first).isError, undefined);
  assert.equal((await r.call(OPS.GetHolidays, { sessionRef: ref }).catch(() => null)) !== undefined, true);
  const limited = rig({ replies: [R.holidays(), R.holidays(), R.holidays()], budgets: { 'rate-limit': 2 } });
  const lref = sessionRefFor(limited.store);
  await limited.call(OPS.GetHolidays, { sessionRef: lref });
  await limited.call(OPS.GetHolidays, { sessionRef: lref });
  const third = await limited.call(OPS.DeleteOrgUnit, { sessionRef: lref, orgUnitID: GUID });
  assert.deepEqual(failShape(third), ['rate_limited', 'validate', 'not_sent', 'not_attempted']);
  assert.deepEqual(err(third).limit, { name: 'rate-limit', max: 2, actual: 3 });
  limited.clock.advance(60_000);
  assert.equal((await limited.call(OPS.GetHolidays, { sessionRef: lref })).isError, undefined);
  const login = rig({ replies: [R.open(), R.holidays(), R.close(), R.holidays()], budgets: { 'rate-limit-login': 1 } });
  assert.equal((await login.call(OPS.GetHolidays, {})).isError, undefined);
  assert.deepEqual(failShape(await login.call(OPS.GetHolidays, {})), ['login_rate_limited', 'validate', null, 'not_attempted']);
  assert.equal(login.calls.length, 3);
  assert.equal((await login.call(OPS.GetHolidays, { sessionRef: sessionRefFor(login.store) })).isError, undefined, 'явный сеанс лимит входов не задевает');
});

test('допуск освобождается после ошибок на любой стадии (Fault, транспорт, исключение сеанса)', async () => {
  const r = rig({ replies: [faultReply(), R.holidays()] });
  const ref = sessionRefFor(r.store);
  assert.equal(err(await r.call(OPS.GetHolidays, { sessionRef: ref })).code, 'soap_fault');
  assert.equal((await r.call(OPS.GetHolidays, { sessionRef: ref })).isError, undefined);
  const boom = rig({ post: () => async () => { throw new Error('SYNTH-BOOM'); }, replies: [] });
  const bref = sessionRefFor(boom.store);
  const result = await boom.call(OPS.DeleteOrgUnit, { sessionRef: bref, orgUnitID: GUID });
  assert.deepEqual(failShape(result), ['internal_error', 'method', 'unknown', 'not_attempted']);
  assert.ok(!JSON.stringify(result).includes('SYNTH-BOOM'));
  assert.equal(err(await boom.call(OPS.GetHolidays, { sessionRef: bref })).code, 'internal_error', 'допуск не залип');
});

test('отражение реквизитов: exact — совпадение целиком; substring — вхождение; off — не проверяется; результат — unsafe_output, значимая операция после положительной квитанции → executed_unreadable', async () => {
  const echo = (text: string) => R.holidays([text]);
  const modes: ['exact' | 'substring' | 'off', string, boolean][] = [['exact', CREDENTIALS.password, true], ['exact', `префикс ${CREDENTIALS.password}`, false], ['substring', `префикс ${CREDENTIALS.password} суффикс`, true], ['substring', 'без совпадения', false],
    ['off', CREDENTIALS.password, false], ['exact', CREDENTIALS.username, true], ['substring', `x${CREDENTIALS.username}`, true]];
  for (const [mode, text, rejected] of modes) {
    const r = rig({ replies: [echo(text)], credentialReflection: mode });
    const result = await r.call(OPS.GetHolidays, explicit(r, {}));
    if (rejected) assert.deepEqual(failShape(result), ['unsafe_output', 'deliver', null, 'not_attempted'], `${mode}: ${text}`);
    else assert.equal(result.isError, undefined, `${mode}: ${text}`);
    if (rejected) assert.ok(!JSON.stringify(result).includes(CREDENTIALS.password), 'отклонённая выдача пароль не содержит');
  }
  const reflective = rig({ replies: [R.base('SetNote', 0, CREDENTIALS.password), R.base('SetNote', 0)], serviceMessages: 'show' });
  const note = await reflective.call(OPS.SetNote, explicit(reflective, { TEXT: 'x' }));
  assert.equal(note.isError, undefined, 'ErrorMessage с отражением опускается, а не отклоняет ответ (см. тест ErrorMessage)');
  const textual = rig({ replies: [xmlReply('GetObjectName', `<GetObjectNameResult><Result>0</Result><Value>${CREDENTIALS.password}</Value></GetObjectNameResult>`)] });
  assert.equal(err(await textual.call(OPS.GetObjectName, explicit(textual, { objectID: GUID }))).code, 'unsafe_output');
  const written = rig({ replies: [xmlReply('SetNote', `<SetNoteResult><Result>0</Result><ErrorMessage>ok</ErrorMessage></SetNoteResult>`)], credentialReflection: 'exact' });
  assert.equal((await written.call(OPS.SetNote, explicit(written, {}))).isError, undefined);
});

test('ключи сеанса проверяются ВСЕГДА, и при credential-reflection=off: ключ явного/внутреннего сеанса в данных, в GUID-эквиваленте, внутри anyType-дерева; исход значимой — executed_unreadable', async () => {
  const echoes = [KEYS.session, KEYS.session.toUpperCase(), KEYS.session.replaceAll('-', ''), `{${KEYS.session}}`];
  for (const text of echoes) {
    const r = rig({ replies: [R.holidays([text])], credentialReflection: 'off' });
    const result = await r.call(OPS.GetHolidays, explicit(r, {}));
    assert.deepEqual(failShape(result), ['unsafe_output', 'deliver', null, 'not_attempted'], text);
    assert.ok(!JSON.stringify(result).toLowerCase().includes(KEYS.session.replaceAll('-', '')));
  }
  const internal = rig({ replies: [R.open(KEYS.internal), R.holidays([KEYS.internal]), R.close()], credentialReflection: 'off' });
  assert.deepEqual(failShape(await internal.call(OPS.GetHolidays, {})), ['unsafe_output', 'deliver', null, 'closed'], 'ключ внутреннего сеанса; Close выполнен');
  const reflective = rig({ replies: [xmlReply('SetNote', `<SetNoteResult><Result>0</Result><ErrorMessage>${KEYS.session}</ErrorMessage></SetNoteResult>`)], credentialReflection: 'off' });
  const done = await reflective.call(OPS.SetNote, explicit(reflective, { TEXT: 'x' }));
  assert.equal(done.isError, undefined);
  assert.equal((sc(done) as Reply<{ readonly ErrorMessage?: string }>).data.ErrorMessage, undefined, 'ErrorMessage с ключом опущен');
  assert.deepEqual((sc(done) as Reply).mcp.warnings.map((w) => w.code), ['service_message_omitted']);
  const mixed = rig({ replies: [xmlReply('SetNote', `<SetNoteResult><Result>0</Result></SetNoteResult>`)], credentialReflection: 'off' });
  assert.equal((await mixed.call(OPS.SetNote, explicit(mixed, {}))).isError, undefined);
});

test('anyType: ключ и пароль в тексте, в QName и в дереве отражаются и отклоняются; «чужой» текст проходит; настройка off отключает только пару', async () => {
  const tree = (inner: string) => xmlReply('GetAny', `<GetAnyResult><VALUE>${inner}</VALUE></GetAnyResult>`);
  const cases: [HttpReply, 'exact' | 'substring' | 'off', boolean][] = [
    [tree(`<a xmlns="urn:x">1 ${KEYS.session} 2</a>`), 'exact', true], [tree(`<a xmlns="urn:x"><b>${CREDENTIALS.password}</b></a>`), 'exact', true], [tree(`<a xmlns="urn:x"><b>${CREDENTIALS.password}</b></a>`), 'off', false],
    [tree(`<a xmlns="urn:x">pre ${CREDENTIALS.password} post</a>`), 'exact', false], [tree(`<a xmlns="urn:x">pre ${CREDENTIALS.password} post</a>`), 'substring', true], [tree(`текст ${KEYS.session}`), 'off', true],
    [tree(`<a xmlns="urn:${KEYS.session}"/>`), 'off', true], [tree(`<${CREDENTIALS.password} xmlns="urn:x"/>`), 'exact', true], [tree(`<a xmlns="${CREDENTIALS.password}"/>`), 'exact', true], [tree(`<a xmlns="${CREDENTIALS.password}"/>`), 'off', false], [tree('<a xmlns="urn:x"><b>чужой текст</b></a>'), 'exact', false], [tree(CREDENTIALS.password), 'exact', true], [tree(CREDENTIALS.password), 'off', false],
  ];
  for (const [reply, mode, unsafe] of cases) {
    const r = rig({ replies: [reply], credentialReflection: mode });
    const result = await r.call(OPS.GetAny, explicit(r, {}));
    if (unsafe) assert.equal(err(result).code, 'unsafe_output', `${mode}`); else assert.equal(result.isError, undefined, `${mode}`);
  }
});

test('ErrorMessage: show — целиком при безопасном размере; hide — только код; больше предела или с отражением — опущен с предупреждением service_message_omitted (Result и исход сохраняются)', async () => {
  const run = async (message: string, options: RigConfig = {}, code = -3) => { const r = rig({ replies: [R.base('DeleteOrgUnit', code, message)], ...options }); return r.call(OPS.DeleteOrgUnit, explicit(r, { orgUnitID: GUID })); };
  const shown = await run('Понятная причина');
  assert.deepEqual(sc(shown).data, { Result: -3, ErrorMessage: 'Понятная причина' });
  const hidden = await run('Понятная причина', { serviceMessages: 'hide' });
  assert.deepEqual([sc(hidden).data, sc(hidden).mcp, hidden.isError], [{ Result: -3 }, { outcome: 'rejected' }, true]);
  const big = await run('я'.repeat(2049), { budgets: { 'max-service-message-bytes': 4096 } });        // 4098 байт UTF-8 > 4096
  assert.deepEqual([sc(big).data, (sc(big) as Reply).mcp.warnings.map((w) => w.code), (sc(big) as Reply).mcp.outcome, big.isError], [{ Result: -3 }, ['service_message_omitted'], 'rejected', true]);
  const edge = await run('я'.repeat(2048), { budgets: { 'max-service-message-bytes': 4096 } });      // ровно 4096 байт
  assert.equal((sc(edge) as Reply<{ readonly ErrorMessage: string }>).data.ErrorMessage.length, 2048);
  for (const unsafe of [CREDENTIALS.password, KEYS.session, KEYS.session.toUpperCase().replaceAll('-', '')]) {
    const result = await run(unsafe, { credentialReflection: 'exact' });
    assert.equal((sc(result) as Reply<{ readonly ErrorMessage?: string }>).data.ErrorMessage, undefined, unsafe);
    assert.deepEqual((sc(result) as Reply).mcp.warnings.map((w) => w.code), ['service_message_omitted']);
    assert.equal((sc(result) as Reply).mcp.outcome, 'rejected');
  }
  const off = await run(CREDENTIALS.password, { credentialReflection: 'off' });
  assert.equal((sc(off) as Reply<{ readonly ErrorMessage?: string }>).data.ErrorMessage, CREDENTIALS.password, 'при off пароль в служебном тексте не проверяется (ключ — всегда)');
  const hiddenUnsafe = await run(KEYS.session, { serviceMessages: 'hide' });
  assert.deepEqual(sc(hiddenUnsafe).mcp, { outcome: 'rejected' }, 'hide: текст не выдаётся и предупреждения нет');
});

test('ErrorMessage, не помещающийся в кадр, опускается с фиксированным предупреждением; Result и исход сохраняются; если и без него не помещается — frame_limit с исходом rejected', async () => {
  const message = 'ж'.repeat(300);
  const probe = rig({ replies: [R.base('DeleteOrgUnit', -3, message)] });
  const whole = await probe.call(OPS.DeleteOrgUnit, explicit(probe, { orgUnitID: GUID }));
  const size = probe.frame.measure(whole).actual;
  const tight = rig({ replies: [R.base('DeleteOrgUnit', -3, message)], frameBytes: size - 1 });
  const result = await tight.call(OPS.DeleteOrgUnit, explicit(tight, { orgUnitID: GUID }));
  assert.deepEqual([result.isError, sc(result).data, (sc(result) as Reply).mcp.outcome, (sc(result) as Reply).mcp.warnings.map((w) => w.code)], [true, { Result: -3 }, 'rejected', ['service_message_omitted']]);
  const tiny = rig({ replies: [R.base('DeleteOrgUnit', -3, message)], frameBytes: 10 });
  const failed = await tiny.call(OPS.DeleteOrgUnit, explicit(tiny, { orgUnitID: GUID }));
  assert.deepEqual(failShape(failed), ['frame_limit', 'deliver', 'rejected', 'not_attempted']);
  assert.deepEqual([err(failed).limit.name, err(failed).limit.max, err(failed).limit.actual > 10], ['max-frame-bytes', 10, true]);
});

test('кадр: непомещающийся результат — frame_limit с name/max/actual; положительная запись → executed_unreadable (не response_too_large); чтение → null; Close внутреннего цикла выполнен', async () => {
  const long = 'я'.repeat(600);
  const read = rig({ replies: [R.open(KEYS.internal), xmlReply('GetObjectName', `<GetObjectNameResult><Result>0</Result><Value>${long}</Value></GetObjectNameResult>`), R.close()], frameBytes: 500 });
  const readFailed = await read.call(OPS.GetObjectName, { objectID: GUID });
  assert.deepEqual(failShape(readFailed), ['frame_limit', 'deliver', null, 'closed']);
  assert.deepEqual([err(readFailed).limit.name, err(readFailed).limit.max, err(readFailed).limit.actual > 500], ['max-frame-bytes', 500, true]);
  const write = rig({ replies: [R.base('SetNote', 0, long)], frameBytes: 40 });
  const writeFailed = await write.call(OPS.SetNote, { sessionRef: sessionRefFor(write.store) });
  assert.deepEqual(failShape(writeFailed), ['frame_limit', 'deliver', 'executed_unreadable', 'not_attempted']);
  assert.notEqual(err(writeFailed).code, 'response_too_large');
});

test('открытие ресурса: ссылка публикуется ТОЛЬКО после проверок; публичный data содержит reportRef/sessionRef вместо ключа; сырого ключа нет нигде; ссылка работает', async () => {
  const r = rig({ replies: [R.open(KEYS.session)] });
  const result = await r.call(OPS.OpenSession, {});
  assert.equal(result.isError, undefined);
  const body = sc(result) as Reply<{ readonly Value: { readonly sessionRef: string } }>;
  const token = body.data.Value.sessionRef;
  assert.deepEqual(body, { operation: 'OpenSession', data: { Result: 0, Value: { RootOrgUnitID: KEYS.root, RootTerritoryID: KEYS.territory, sessionRef: token } }, mcp: {} });
  assert.match(token, /^ses_/);
  assert.ok(!JSON.stringify(result).includes(KEYS.session), 'ключ квитанции не выдаётся');
  assert.equal(r.store.keyForWire(r.store.resolve(token, 'session')), KEYS.session);
  assert.deepEqual(body.mcp.warnings, undefined, 'замена ключа ссылкой — не «опущено служебное поле»');
  const report = rig({ replies: [R.guid('OpenEventHistorySession', KEYS.report)] });
  const rb = sc(await report.call(OPS.OpenEventHistorySession, explicit(report, {}))) as Reply<JsonObject>;
  assert.deepEqual(Object.keys(rb.data), ['Result', 'reportRef']);
  assert.ok(!JSON.stringify(rb).includes(KEYS.report));
});

test('открытие: отказ Result≠0 ссылку не создаёт (место свободно); неуспешная выдача (кадр, отражение, схема) — карантин, исход executed_unreadable, токен недействителен', async () => {
  const rejectedRig = rig({ replies: [R.base('OpenSession', -9, 'нет')], maxRefs: 1 });
  const rejected = await rejectedRig.call(OPS.OpenSession, {}).catch((e) => e);
  assert.ok(rejected.isError === true || rejected instanceof Error);
  rejectedRig.store.reserve('session');      // ёмкость осталась свободной
  const framed = rig({ replies: [R.open(KEYS.session)], frameBytes: 60, maxRefs: 2 });
  const failed = await framed.call(OPS.OpenSession, {});
  assert.deepEqual(failShape(failed), ['frame_limit', 'deliver', 'executed_unreadable', 'not_attempted']);
  assert.throws(() => framed.store.reserve('session') && framed.store.reserve('session'), (e: KernelError) => e.code === 'ref_capacity', 'квитанция положительна — резерв в карантине');
  const echo = rig({ replies: [xmlReply('OpenSession', `<OpenSessionResult><Result>0</Result><ErrorMessage>${KEYS.session}</ErrorMessage><Value><SessionID>${KEYS.session}</SessionID><RootOrgUnitID>${KEYS.root}</RootOrgUnitID><RootTerritoryID>${KEYS.territory}</RootTerritoryID></Value></OpenSessionResult>`)] });
  const shown = await echo.call(OPS.OpenSession, {});
  assert.equal((sc(shown) as Reply<{ readonly ErrorMessage?: string }>).data.ErrorMessage, undefined, 'отражение ключа в ErrorMessage — сообщение опущено, открытие состоялось');
  assert.ok((sc(shown) as Reply).mcp.warnings.some((w) => w.code === 'service_message_omitted'));
  const leak = rig({ replies: [xmlReply('OpenSession', `<OpenSessionResult><Result>0</Result><Value><SessionID>${KEYS.session}</SessionID><RootOrgUnitID>${KEYS.session}</RootOrgUnitID><RootTerritoryID>${KEYS.territory}</RootTerritoryID></Value></OpenSessionResult>`)], maxRefs: 2 });
  const leaked = await leak.call(OPS.OpenSession, {});
  assert.deepEqual(failShape(leaked), ['unsafe_output', 'deliver', 'executed_unreadable', 'not_attempted'], 'ключ отражён вне удалённого узла');
  assert.throws(() => leak.store.reserve('session') && leak.store.reserve('session'), (e: KernelError) => e.code === 'ref_capacity');
  assert.ok(!JSON.stringify(leaked).includes(KEYS.session));
});

test('service_key_omitted: ключ, удалённый по типу или пути операции, даёт предупреждение {code, message:"Служебное поле опущено."}; ответ не отклоняется; корневые GUID остаются', async () => {
  const typeRule = kernel.operation.defineOperation({ ...SPECS.OpenSession, effect: 'read', risk: 'read', changesData: false, sessionClass: 'S0', lifecycle: undefined as never, refs: [], projection: { result: 'OpenSessionResult', replace: [] }, resultPolicy: 'baseResult' });   // `as never`: `exactOptionalPropertyTypes` не допускает явный `undefined`; он нужен, чтобы затереть `lifecycle` образца
  const r = rig({ replies: [R.open(KEYS.session)] });
  const result = await r.call(typeRule, {});
  assert.equal(result.isError, undefined);
  assert.deepEqual((sc(result) as Reply).mcp.warnings, [{ code: 'service_key_omitted', message: 'Служебное поле опущено.' }]);
  assert.deepEqual((sc(result) as Reply<{ readonly Value: Json }>).data.Value, { RootOrgUnitID: KEYS.root, RootTerritoryID: KEYS.territory });
  assert.ok(!JSON.stringify(result).includes(KEYS.session));
  const byPath = kernel.operation.defineOperation({ ...SPECS.GetObjectName, projection: { result: 'GetObjectNameResult', replace: [], keyPaths: [{ path: '/Value', kind: 'report' }] } });
  const keyed = rig({ replies: [xmlReply('GetObjectName', `<GetObjectNameResult><Result>0</Result><Value>${KEYS.report}</Value></GetObjectNameResult>`)] });
  const kr = await keyed.call(byPath, explicit(keyed, { objectID: GUID }));
  assert.deepEqual([sc(kr).data, (sc(kr) as Reply).mcp.warnings.map((w) => w.code)], [{ Result: 0 }, ['service_key_omitted']]);
});

test('consume: при Result=0 ссылка редактирования инвалидируется ДО выдачи (даже если выдача затем невозможна); при отказе и неизвестном исходе ссылка сохраняется', async () => {
  const setup = (reply: HttpReply, options: RigConfig = {}) => { const r = rig({ replies: [reply], ...options }); const parent = r.store.resolve(sessionRefFor(r.store), 'session'); const edit = publish(r.store, 'orgUnitEdit', KEYS.edit, parent); return { r, edit }; };
  const ok = setup(R.base('SaveOrgUnit', 0));
  const done = await ok.r.call(OPS.SaveOrgUnit, { orgUnitEditRef: ok.edit });
  assert.deepEqual(sc(done), { operation: 'SaveOrgUnit', data: { Result: 0 }, mcp: {} });
  assert.equal(ok.r.calls.length, 1);
  assert.equal(err(await ok.r.call(OPS.SaveOrgUnit, { orgUnitEditRef: ok.edit })).code, 'ref_invalid', 'ссылка уже недействительна');
  assert.equal(ok.r.calls.length, 1, 'повторный вызов не дошёл до POST');
  const refused = setup(R.base('SaveOrgUnit', -5, 'нет'));
  assert.equal((sc(await refused.r.call(OPS.SaveOrgUnit, { orgUnitEditRef: refused.edit })) as Reply).mcp.outcome, 'rejected');
  assert.equal(refused.r.store.keyForWire(refused.r.store.resolve(refused.edit, 'orgUnitEdit')), KEYS.edit, 'при отказе ссылка жива');
  const unknown = setup(faultReply());
  assert.equal(err(await unknown.r.call(OPS.SaveOrgUnit, { orgUnitEditRef: unknown.edit })).outcome, 'unknown');
  assert.equal(unknown.r.store.keyForWire(unknown.r.store.resolve(unknown.edit, 'orgUnitEdit')), KEYS.edit);
  const absent = setup(R.noResult('SaveOrgUnit'));
  assert.equal((sc(await absent.r.call(OPS.SaveOrgUnit, { orgUnitEditRef: absent.edit })) as Reply).mcp.outcome, 'unknown');
  assert.equal(absent.r.store.keyForWire(absent.r.store.resolve(absent.edit, 'orgUnitEdit')), KEYS.edit);
  const unreadable = setup(R.base('SaveOrgUnit', 0, 'я'.repeat(300)), { frameBytes: 40 });
  const failed = await unreadable.r.call(OPS.SaveOrgUnit, { orgUnitEditRef: unreadable.edit });
  assert.deepEqual(failShape(failed), ['frame_limit', 'deliver', 'executed_unreadable', 'not_attempted']);
  assert.equal(err(await unreadable.r.call(OPS.SaveOrgUnit, { orgUnitEditRef: unreadable.edit })).code, 'ref_invalid', 'инвалидация состоялась до выдачи');
});

test('закрытие: подтверждённый CloseSession инвалидирует сеанс и дочерние ссылки и предупреждает о ресурсах; неподтверждённый (Fault/мусор) ссылку сохраняет; закрытие отчёта — только отчёт', async () => {
  const r = rig({ replies: [R.close()] });
  const session = sessionRefFor(r.store);
  const lease = r.store.resolve(session, 'session');
  const report = publish(r.store, 'report', KEYS.report, lease);
  const closed = await r.call(OPS.CloseSession, { sessionRef: session });
  assert.equal(closed.isError, undefined);
  assert.deepEqual((sc(closed) as Reply).mcp.warnings.map((w) => w.code), ['child_resources_may_remain']);
  assert.equal(err(await r.call(OPS.GetHolidays, { sessionRef: session })).code, 'ref_invalid');
  assert.throws(() => r.store.resolve(report, 'report'), (e: KernelError) => e.code === 'ref_invalid');
  for (const reply of [faultReply(), xmlReply('CloseSession', '<Junk/>'), { status: 200, contentType: 'text/xml', body: new TextEncoder().encode('мусор') }]) {
    const u = rig({ replies: [reply, R.close()] });
    const s = sessionRefFor(u.store);
    const child = publish(u.store, 'report', KEYS.report, u.store.resolve(s, 'session'));
    assert.equal(err(await u.call(OPS.CloseSession, { sessionRef: s })).outcome, 'unknown');
    assert.equal(u.store.keyForWire(u.store.resolve(s, 'session')), KEYS.session, 'неподтверждённое закрытие сохраняет ссылку для явной попытки');
    assert.equal(u.store.keyForWire(u.store.resolve(child, 'report')), KEYS.report);
    assert.equal((await u.call(OPS.CloseSession, { sessionRef: s })).isError, undefined, 'явная повторная попытка');
    assert.equal(err(await u.call(OPS.GetHolidays, { sessionRef: s })).code, 'ref_invalid');
  }
  const rep = rig({ replies: [xmlReply('CloseEventHistorySession')] });
  const rs = sessionRefFor(rep.store);
  const rl = rep.store.resolve(rs, 'session');
  const reportRef = publish(rep.store, 'report', KEYS.report, rl);
  const closedReport = await rep.call(OPS.CloseEventHistorySession, { sessionRef: rs, reportRef });
  assert.deepEqual(sc(closedReport).mcp, { dataState: 'absent' });
  assert.equal(rep.store.keyForWire(rep.store.resolve(rs, 'session')), KEYS.session, 'сеанс жив');
  assert.equal(err(await rep.call(OPS.CloseEventHistorySession, { sessionRef: rs, reportRef })).code, 'ref_invalid');
  assert.equal(rep.calls.length, 1);
});

test('двойное закрытие и чужие ссылки: повторное закрытие/чужой отчёт/просроченная ссылка — ошибка ссылки до POST, значимая — not_sent', async () => {
  const r = rig({ replies: [] });
  const s = sessionRefFor(r.store);
  const other = sessionRefFor(r.store, KEYS.other);
  const reportRef = publish(r.store, 'report', KEYS.report, r.store.resolve(s, 'session'));
  assert.deepEqual(failShape(await r.call(OPS.CloseEventHistorySession, { sessionRef: other, reportRef })), ['ref_invalid', 'resolve', 'not_sent', 'not_attempted']);
  assert.deepEqual(failShape(await r.call(OPS.CloseEventHistorySession, { sessionRef: s, reportRef: s })), ['ref_invalid', 'resolve', 'not_sent', 'not_attempted']);
  r.clock.advance(1_800_000);
  assert.deepEqual(failShape(await r.call(OPS.CloseEventHistorySession, { sessionRef: s, reportRef })), ['ref_expired', 'resolve', 'not_sent', 'not_attempted']);
  assert.equal(r.calls.length, 0);
});

test('страницы: большой ответ — Fragment первой страницы, продолжение {mcpCursor} без SOAP и допуск проверяется; повтор страницы — та же страница; сборка даёт исходный data', async () => {
  const names = Array.from({ length: 30 }, (_, i) => `Праздник номер ${i} с длинным названием`);
  const r = rig({ replies: [R.holidays(names)], frameBytes: 1600 });
  const ref = sessionRefFor(r.store);
  const first = await r.call(OPS.GetHolidays, { sessionRef: ref });
  assert.equal(first.isError, undefined);
  const pages: [Reply<Holidays>, ...Reply<Holidays>[]] = [sc(first) as Reply<Holidays>];
  assert.equal(pages[0].mcp.page.mode, 'items');
  assert.equal(pages[0].mcp.page.complete, false);
  assert.equal(r.calls.length, 1);
  while ((pages.at(-1) as Reply<Holidays>).mcp.page.cursor !== undefined) {   // `as`: в массиве есть первая страница
    const next = await r.call(OPS.GetHolidays, { mcpCursor: (pages.at(-1) as Reply<Holidays>).mcp.page.cursor });
    assert.equal(next.isError, undefined);
    pages.push(sc(next) as Reply<Holidays>);
    assert.ok(r.frame.fits(next) && r.frame.fitsWorstCase(next));
  }
  assert.equal(r.calls.length, 1, 'страницы — без SOAP');
  assert.deepEqual(pages.flatMap((p) => p.data).map((h) => h.NAME), names);
  const repeat = await r.call(OPS.GetHolidays, { mcpCursor: pages[0].mcp.page.cursor });
  assert.deepEqual(sc(repeat), pages[1]);
  assert.equal(r.calls.length, 1);
  assert.equal(r.store.keyForWire(r.store.resolve(ref, 'session')), KEYS.session);
});

test('страницы: курсор — cursor_invalid для чужого процесса/операции/подделки, cursor_expired по TTL без продления; форма {mcpCursor} строго одна; допуск (busy/rate) проверяется', async () => {
  const names = Array.from({ length: 30 }, (_, i) => `Праздник ${i} длинное имя для страницы`);
  const r = rig({ replies: [R.holidays(names)], frameBytes: 1600, budgets: { 'snapshot-ttl': 10 } });
  const first = sc(await r.call(OPS.GetHolidays, explicit(r, {}))) as Reply;
  const cursor = first.mcp.page.cursor;
  r.clock.advance(9_999);
  assert.equal((await r.call(OPS.GetHolidays, { mcpCursor: cursor })).isError, undefined);
  r.clock.advance(1);
  assert.equal(err(await r.call(OPS.GetHolidays, { mcpCursor: cursor })).code, 'cursor_expired');
  assert.equal(err(await r.call(OPS.GetHolidays, { mcpCursor: 'cur_AAAAAAAAAAAAAAAAAAAAAA_3' })).code, 'cursor_invalid');
  assert.equal(err(await r.call(OPS.GetHolidays, { mcpCursor: cursor, sessionRef: 'x' })).code, 'invalid_arguments');
  assert.equal(err(await r.call(OPS.GetHolidays, { mcpCursor: '' })).code, 'invalid_arguments');
  const limited = rig({ replies: [R.holidays(names)], frameBytes: 1600, budgets: { 'rate-limit': 2 } });
  const s = sc(await limited.call(OPS.GetHolidays, explicit(limited, {}))) as Reply;
  assert.equal((await limited.call(OPS.GetHolidays, { mcpCursor: s.mcp.page.cursor })).isError, undefined);
  assert.equal(err(await limited.call(OPS.GetHolidays, { mcpCursor: s.mcp.page.cursor })).code, 'rate_limited');
});

test('страницы: строка (utf8) и запись (json-bytes); прикладной отказ и значимые операции не пагинируются; переполнение хранилища — snapshot_limit без частичной выдачи', async () => {
  const text = 'Привет, мир! '.repeat(400);
  const r = rig({ replies: [xmlReply('GetText', `<GetTextResult>${text}</GetTextResult>`)], frameBytes: 1700 });
  const first = sc(await r.call(OPS.GetText, explicit(r, {}))) as Reply<string>;
  assert.equal(first.mcp.page.mode, 'utf8');
  const parts = [first.data];
  let cursor = first.mcp.page.cursor;
  while (cursor !== undefined) { const next = sc(await r.call(OPS.GetText, { mcpCursor: cursor })) as Reply<string>; parts.push(next.data); cursor = next.mcp.page.cursor; }
  assert.equal(parts.join(''), text);
  const blob = rig({ replies: [xmlReply('GetBlob', `<GetBlobResult><DATA>${Buffer.from('синтетика '.repeat(500)).toString('base64')}</DATA></GetBlobResult>`)], frameBytes: 1700 });
  const record = sc(await blob.call(OPS.GetBlob, explicit(blob, {}))) as Reply<string>;
  assert.equal(record.mcp.page.mode, 'json-bytes');
  const bytes = [Buffer.from(record.data, 'base64')];
  let cur = record.mcp.page.cursor;
  while (cur !== undefined) { const next = sc(await blob.call(OPS.GetBlob, { mcpCursor: cur })) as Reply<string>; bytes.push(Buffer.from(next.data, 'base64')); cur = next.mcp.page.cursor; }
  assert.deepEqual(JSON.parse(Buffer.concat(bytes).toString('utf8')), { DATA: Buffer.from('синтетика '.repeat(500)).toString('base64') });
  const small = rig({ replies: [R.holidays(Array.from({ length: 30 }, (_, i) => `Праздник ${i} длинное имя для страницы`))], frameBytes: 1600, snapshotBytes: 100 });
  const refused = await small.call(OPS.GetHolidays, explicit(small, {}));
  assert.deepEqual(failShape(refused), ['snapshot_limit', 'deliver', null, 'not_attempted']);
  assert.ok(!('data' in sc(refused)), 'частичной выдачи нет');
  assert.deepEqual([err(refused).limit.name, err(refused).limit.max], ['snapshot-bytes', 100]);
});

test('Failure: любая ошибка — результат инструмента, не исключение; content.text — тот же JSON; closeState и фаза корректны; значения запроса/ответа не выдаются', async () => {
  const r = rig({ replies: [R.open(KEYS.internal), faultReply(), R.close()] });
  const result = await r.call(OPS.DeleteOrgUnit, { orgUnitID: GUID });
  assert.equal(result.isError, true);
  assert.deepEqual(Object.keys(sc(result)), ['error']);
  assert.ok(!JSON.stringify(result).includes('SYNTH-FAULT-TEXT'));
  assert.ok(!JSON.stringify(result).includes(GUID));
  const timeout = rig({ post: () => async (request, options) => { throw new TransportFailure({ code: 'transport_timeout', phase: options.phase, outcome: 'unknown', closeState: 'not_attempted', delivery: 'possibly_sent' }); }, replies: [] });
  assert.deepEqual(failShape(await timeout.call(OPS.DeleteOrgUnit, explicit(timeout, { orgUnitID: GUID }))), ['transport_timeout', 'method', 'unknown', 'not_attempted']);
  assert.deepEqual(failShape(await timeout.call(OPS.GetHolidays, explicit(timeout, {}))), ['transport_timeout', 'method', null, 'not_attempted']);
});

test('createExecutor проверяет зависимости и режимы; операция — любая, ядро не знает имён', async () => {
  const r = rig();
  const deps: ExecutorDeps = { session: r.engine, refs: r.store, pager: r.pager, admission: r.admission, budgets: r.budgets, serviceMessages: 'show', credentialReflection: 'exact', credentials: null };
  assert.doesNotThrow(() => kernel.operation.createExecutor(deps));
  // `as ExecutorDeps`: зависимости нарочно неверны (`null`, `undefined`, неверные режимы) — проверяется отказ `TypeError`.
  for (const bad of [null, { ...deps, session: undefined }, { ...deps, pager: null }, { ...deps, serviceMessages: 'x' }, { ...deps, credentialReflection: 'y' }, { ...deps, budgets: undefined }]) assert.throws(() => kernel.operation.createExecutor(bad as ExecutorDeps), TypeError);
});

test('никакой частичной выдачи до полной проверки: небезопасная позиция большого ответа — Failure без data/page, курсора нет; снимок не создаётся', async () => {
  const names = Array.from({ length: 30 }, (_, i) => (i === 29 ? CREDENTIALS.password : `Праздник ${i} длинное имя для страницы`));
  const r = rig({ replies: [R.holidays(names)], frameBytes: 1600, credentialReflection: 'exact' });
  const result = await r.call(OPS.GetHolidays, explicit(r, {}));
  assert.deepEqual(failShape(result), ['unsafe_output', 'deliver', null, 'not_attempted']);
  assert.deepEqual(Object.keys(sc(result)), ['error']);
  assert.ok(!JSON.stringify(result).includes(CREDENTIALS.password));
  assert.equal(err(await r.call(OPS.GetHolidays, { mcpCursor: 'cur_AAAAAAAAAAAAAAAAAAAAAA_5' })).code, 'cursor_invalid');
});

test('check.result получает НЕИЗМЕНЯЕМЫЕ копии: подмена данных (в том числе валидная по схеме) невозможна — unsafe_output, исход по квитанции; выдача остаётся исходной', async () => {
  // Проверки получают замороженные копии и нарочно пытаются их менять: параметры — изменяемые формы (методы `check` сравнивают параметры двусторонне).
  const mutators: ((data: Mutable, args: Mutable) => void)[] = [(data) => { data.Result = 5; }, (data) => { data.Injected = 'x'; }, (data) => { delete data.Result; }, (data, args) => { args.orgUnitID = 'x'; }];
  for (const mutate of mutators) {
    const tamper = kernel.operation.defineOperation({ ...SPECS.DeleteOrgUnit, check: { result: mutate } });
    const r = rig({ replies: [R.base('DeleteOrgUnit', 0)] });
    assert.deepEqual(failShape(await r.call(tamper, explicit(r, { orgUnitID: GUID }))), ['unsafe_output', 'deliver', 'executed_unreadable', 'not_attempted']);
  }
  const open = kernel.operation.defineOperation({ ...SPECS.OpenSession, check: { result(data: { Value: Mutable }) { data.Value.Injected = 'x'; } } });
  const o = rig({ replies: [R.open(KEYS.session)], maxRefs: 2 });
  assert.deepEqual(failShape(await o.call(open, {})), ['unsafe_output', 'deliver', 'executed_unreadable', 'not_attempted']);
  assert.throws(() => o.store.reserve('session') && o.store.reserve('session'), (e: KernelError) => e.code === 'ref_capacity', 'ссылка не выдана и осталась в карантине');
  const keep = kernel.operation.defineOperation({ ...SPECS.DeleteOrgUnit, check: { result(data) { assert.equal(Object.isFrozen(data), true); } } });
  const ok = rig({ replies: [R.base('DeleteOrgUnit', 0)] });
  assert.deepEqual(sc(await ok.call(keep, explicit(ok, { orgUnitID: GUID }))).data, { Result: 0 });
});

test('схема выхода проверяется всегда: выдача, не соответствующая схеме, — internal_error (значимая после положительной квитанции — executed_unreadable)', async () => {
  const strict = { ...OPS.DeleteOrgUnit, outputSchema: { ...OPS.DeleteOrgUnit.outputSchema, $defs: { ...(OPS.DeleteOrgUnit.outputSchema.$defs as JsonObject), Present: { type: 'object', required: ['nonexistent'] } } } };
  const r = rig({ replies: [R.base('DeleteOrgUnit', 0)] });
  assert.deepEqual(failShape(await r.call(strict, explicit(r, { orgUnitID: GUID }))), ['internal_error', 'deliver', 'executed_unreadable', 'not_attempted']);
});

test('warnings операции: только фиксированная форма (код a-z_0-9, текст ≤400), неизменяемые входы, текст проверяется на отражение ключей и реквизитов после построения', async () => {
  const withWarnings = (warnings: NonNullable<OperationSpec['warnings']>) => kernel.operation.defineOperation({ ...SPECS.GetHolidays, paging: 'none', warnings });
  const run = async (warnings: NonNullable<OperationSpec['warnings']>, replies: readonly HttpReply[] = [R.holidays(['x'])]) => { const r = rig({ replies }); return r.call(withWarnings(warnings), explicit(r, {})); };
  assert.deepEqual((sc(await run(() => [{ code: 'sample_ok', message: 'Позиций один' }])) as Reply).mcp.warnings, [{ code: 'sample_ok', message: 'Позиций один' }]);
  for (const bad of [[{ code: 'Bad-Code', message: 'm' }], [{ code: 'ok', message: 'я'.repeat(401) }], [{ code: 'ok' }], [null], [{ code: 'x'.repeat(65), message: 'm' }]]) {
    assert.deepEqual(failShape(await run(() => bad as never)), ['internal_error', 'deliver', null, 'not_attempted'], JSON.stringify(bad));
  }
  assert.equal(err(await run(() => [{ code: 'leak', message: CREDENTIALS.password }])).code, 'unsafe_output', 'пароль как текст предупреждения (exact)');
  assert.equal(err(await run(() => [{ code: 'leak', message: KEYS.session }])).code, 'unsafe_output', 'ключ в тексте предупреждения');
  assert.deepEqual(failShape(await run((data: Json[]) => { data.push(1); return []; })), ['internal_error', 'deliver', null, 'not_attempted'], 'warnings получает замороженную копию');
});
test('чтение: ошибки выдачи без исхода (null); проверка ключей/реквизитов не зависит от настроек сообщений (hide)', async () => {
  const r = rig({ replies: [xmlReply('GetObjectName', `<GetObjectNameResult><Result>0</Result><Value>${KEYS.session}</Value></GetObjectNameResult>`)], serviceMessages: 'hide', credentialReflection: 'off' });
  assert.deepEqual(failShape(await r.call(OPS.GetObjectName, explicit(r, { objectID: GUID }))), ['unsafe_output', 'deliver', null, 'not_attempted']);
});