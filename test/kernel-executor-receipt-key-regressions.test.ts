// Регрессии исполнителя операций: квитанция и KeyProof, consume/close по использованной аренде, отказ открывателя, известные ключи, безопасность до последнего изменения,
// публикация ссылки, опускание по пути и типу, границы выдачи. Каждый тест закрепляет исправленное поведение; группы помечены в названиях тестов словами.
import assert from 'node:assert/strict';
import test from 'node:test';
import type { Failure, Fragment, HttpReply, Json, JsonObject, LimitInfo, OpenInspection, Operation, OperationSpec, Pager, ToolResult, Warning, XmlNode } from '../contracts/kernel.d.mts';
import type { KernelError } from '../src/kernel/errors.ts';
import { bindingFor, bytes, faultReply, KEYS, kernel, OPS, phases, publish, R, rig, SPECS, sc, sessionRefFor, xmlReply } from './helpers/kernel-executor-kit.ts';

const { typeLayer } = kernel;
const { MS, NS } = typeLayer;
type Rig = ReturnType<typeof rig>;
/** Тело выдачи для проверок файла: `data`, `mcp.warnings`, `mcp.page` присутствуют там, где к ним обращаются (форму подтверждают соседние утверждения). */
type Shown<Data extends Json = Json> = { readonly data: Data; readonly mcp: { readonly outcome: string; readonly warnings: readonly Warning[]; readonly page: { readonly mode: string; readonly cursor?: string } } };
type Warned = { readonly mcp: { readonly warnings: readonly [Warning, ...Warning[]] } };
type Paged = { readonly structuredContent: Fragment };
type OutputSchema = { readonly oneOf: readonly { readonly $ref: string }[]; readonly $defs: { readonly [name: string]: JsonObject; readonly GuidResult: { readonly properties: JsonObject }; readonly AbsentReceipt: { readonly properties: { readonly mcp: { readonly required: readonly string[]; readonly properties: { readonly warnings: { readonly minItems: number } } } } } } };
const define = (spec: OperationSpec) => kernel.operation.defineOperation(spec);
const I = 'xmlns:i="http://www.w3.org/2001/XMLSchema-instance"';
const XS_DECL = 'xmlns:xs="http://www.w3.org/2001/XMLSchema"';
const GUID = KEYS.other;
const xmlBudget = { maxDepth: 64, maxNodes: 10_000 };
const nodeOf = (op: Operation, reply: HttpReply): XmlNode => typeLayer.decodeSoap(bindingFor()(op), reply, xmlBudget) as XmlNode;   // `as`: в этих тестах ответ — не Fault, `decodeSoap` возвращает узел
const receipt = (op: Operation, reply: HttpReply) => op.inspectReceipt(nodeOf(op, reply));
const err = (result: ToolResult) => { assert.equal(result.isError, true); return sc(result).error as Failure['error']; };   // `as`: при `isError: true` ошибка присутствует (проверено строкой выше)
const failShape = (result: ToolResult) => { const e = err(result); return [e.code, e.phase, e.outcome, e.closeState]; };
const explicit = (r: Rig, extra?: Readonly<Record<string, unknown>>) => ({ sessionRef: sessionRefFor(r.store), ...extra });
const shape = (error: KernelError) => [error.code, error.phase, error.outcome, error.closeState];
const rejects = async (promise: Promise<unknown>): Promise<KernelError> => { try { await promise; } catch (error) { return error as KernelError; } throw new Error('ожидалось отклонение'); };
const plan = (r: Rig, op: Operation, args: Readonly<JsonObject>) => r.engine.prepare(op, op.buildRequest(args), args);
const syntheticOnly = { skip: kernel.realTypeLayer ? 'синтетические типы вне WSDL_TYPES реального кодека типов' : false };

// ───────── квитанция и KeyProof ─────────
test('квитанция: Result и …Result проверяются по QName и XSD — атрибуты, nil, xsi:type, пробелы XSD (не JS trim); обязательный результат и xsi:nil → bad_receipt', () => {
  const op = OPS.DeleteOrgUnit;
  const base = (result: string) => xmlReply('DeleteOrgUnit', `<DeleteOrgUnitResult>${result}</DeleteOrgUnitResult>`);
  assert.equal(receipt(op, base('<Result>0</Result>')), 'confirmed');
  assert.equal(receipt(op, base('<Result> \n\t0 \r\n</Result>')), 'confirmed', 'пробелы XSD (collapse)');
  assert.equal(receipt(op, base('<Result>\u00a00</Result>')), 'unknown', 'NBSP — не XML-пробел');
  assert.equal(receipt(op, base('<Result foo="1">0</Result>')), 'unknown', 'посторонний атрибут на Result');
  assert.equal(receipt(op, base(`<Result ${I} i:nil="true"/>`)), 'unknown', 'nil на Result');
  assert.equal(receipt(op, base(`<Result ${I} ${XS_DECL} i:type="xs:int">0</Result>`)), 'confirmed', 'xsi:type = xs:int допустим');
  assert.equal(receipt(op, base(`<Result ${I} ${XS_DECL} i:type="xs:string">0</Result>`)), 'unknown', 'тип Result не xs:int');
  assert.equal(receipt(op, base('<Result>0<x/></Result>')), 'unknown');
  assert.equal(receipt(op, xmlReply('DeleteOrgUnit', `<DeleteOrgUnitResult ${I} i:nil="true"/>`)), 'unknown', 'nil на не-nillable результате — повреждение, а не «нет результата»');
  assert.equal(receipt(op, xmlReply('DeleteOrgUnit', `<DeleteOrgUnitResult ${I} i:nil="maybe"><Result>0</Result></DeleteOrgUnitResult>`)), 'unknown');
  assert.equal(receipt(op, xmlReply('DeleteOrgUnit', '<DeleteOrgUnitResult foo="1"><Result>0</Result></DeleteOrgUnitResult>')), 'unknown', 'атрибут на обёртке результата');
  assert.equal(receipt(op, R.noResult('DeleteOrgUnit')), 'absent_result', 'необязательный результат отсутствует — absent_result');
  const cont = OPS.ContinueSession;
  assert.equal(receipt(cont, xmlReply('ContinueSession', `<ContinueSessionResult ${I} i:nil="true"/>`)), 'unknown', 'обязательный результат с xsi:nil');
  assert.equal(receipt(cont, xmlReply('ContinueSession', '<ContinueSessionResult foo="1">0</ContinueSessionResult>')), 'unknown', 'атрибут на коде');
  assert.equal(receipt(cont, xmlReply('ContinueSession', '<ContinueSessionResult> 0 </ContinueSessionResult>')), 'confirmed');
  assert.equal(receipt(cont, xmlReply('ContinueSession', '<ContinueSessionResult>\u20280</ContinueSessionResult>')), 'unknown');
});

test('квитанция: void — корректная пустая обёртка (без атрибутов; XML-пробелы допустимы); значимый value — только пригодный результат', () => {
  const close = OPS.CloseSession;
  const body = (attr: string, inner = '') => ({ status: 200, contentType: 'text/xml; charset=utf-8', body: bytes(`<?xml version="1.0"?><s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/"><s:Body><CloseSessionResponse ${attr} xmlns="${NS}">${inner}</CloseSessionResponse></s:Body></s:Envelope>`) });
  assert.equal(receipt(close, body('')), 'confirmed');
  assert.equal(receipt(close, body('', ' \n ')), 'confirmed');
  assert.equal(receipt(close, body('foo="1"')), 'unknown', 'атрибут на обёртке');
  assert.equal(receipt(close, body(`${I} i:nil="true"`)), 'unknown');
  assert.equal(receipt(close, body('', '<x/>')), 'unknown');
  assert.equal(receipt(close, body('', '\u00a0')), 'unknown', 'NBSP — не пробел XSD');
  const write = define({ ...SPECS.GetText, effect: 'write', changesData: true, risk: 'write', paging: 'none' });
  assert.equal(receipt(write, xmlReply('GetText', '<GetTextResult>готово</GetTextResult>')), 'confirmed');
  assert.equal(receipt(write, xmlReply('GetText', '<GetTextResult><x/></GetTextResult>')), 'unknown', 'присутствие тега — ещё не квитанция: результат обязан быть пригоден');
  assert.equal(receipt(write, xmlReply('GetText', '')), 'absent_result');
  assert.equal(receipt(write, xmlReply('GetText', `<GetTextResult ${I} i:nil="true"/>`)), 'unknown', 'nil на не-nillable результате');
});

test('квитанция: KeyProof — единственный, не nil, без посторонних атрибутов, канонический xs:guid; повреждение самого ключа отличается от повреждения соседнего поля', () => {
  const { openKeyProof } = kernel.shared;
  const open = (inner: string, attr = ''): OpenInspection => (OPS.OpenSession.inspectOpen as NonNullable<Operation['inspectOpen']>)(nodeOf(OPS.OpenSession, xmlReply('OpenSession', `<OpenSessionResult><Result>0</Result><Value ${attr}>${inner}</Value></OpenSessionResult>`)));
  const roots = `<RootOrgUnitID>${KEYS.root}</RootOrgUnitID><RootTerritoryID>${KEYS.territory}</RootTerritoryID>`;
  const key = (value: string, attr = '') => `<SessionID ${attr}>${value}</SessionID>`;
  const proofOf = (inspection: OpenInspection) => (inspection.keyProof === null ? null : openKeyProof(inspection.keyProof));
  assert.equal(proofOf(open(key(KEYS.session) + roots)), KEYS.session);
  assert.equal(proofOf(open(key(`\n ${KEYS.session}\t`) + roots)), KEYS.session, 'XML-пробелы вокруг ключа');
  for (const [name, bad] of [['NBSP', key(`\u00a0${KEYS.session}`)], ['nil', key('', `${I} i:nil="true"`)], ['атрибут', key(KEYS.session, 'foo="1"')], ['чужой xsi:type', key(KEYS.session, `${I} ${XS_DECL} i:type="xs:string"`)],
    ['скобки', key(`{${KEYS.session}}`)], ['вложенный элемент', '<SessionID><x/></SessionID>'], ['дубль', key(KEYS.session) + key(KEYS.internal)]]) {
    const inspected = open(bad + roots);
    assert.equal(inspected.keyProof, null, name);
  }
  assert.equal(proofOf(open(key(KEYS.session, `${I} xmlns:g="${MS}" i:type="g:guid"`) + roots)), KEYS.session, 'xsi:type = guid допустим');
  assert.equal(open(key(KEYS.session) + roots, 'foo="1"').keyProof, null, 'посторонний атрибут на узле пути ключа (Value) — доказательства нет');
  const nilValue = open('', `${I} i:nil="true"`);
  assert.equal(nilValue.keyProof, null, 'Value nil на пути ключа');
  const neighbour = open(key(KEYS.session) + '<RootOrgUnitID>не-guid</RootOrgUnitID>');
  assert.deepEqual([neighbour.valueQuality, proofOf(neighbour)], ['partial', KEYS.session], 'сломан СОСЕДНИЙ узел — ключ достоверен');
});

test('квитанция: внутренний Open без достоверного ключа — ни метода, ни Close; при достоверном ключе и неполном соседнем поле — одна попытка Close; отказ службы с ключом Close не вызывает', async () => {
  const mk = (inner: string, code = 0) => xmlReply('OpenSession', `<OpenSessionResult><Result>${code}</Result><Value>${inner}</Value></OpenSessionResult>`);
  const roots = `<RootOrgUnitID>${KEYS.root}</RootOrgUnitID><RootTerritoryID>${KEYS.territory}</RootTerritoryID>`;
  const run = async (reply: HttpReply, extra = [R.close()]) => { const r = rig({ replies: [reply, ...extra] }); const error = await rejects(plan(r, OPS.DeleteOrgUnit, { orgUnitID: GUID }).run()); return { r, error }; };
  const nokey = await run(mk(`<SessionID foo="1">${KEYS.internal}</SessionID>${roots}`));
  assert.deepEqual([shape(nokey.error), phases(nokey.r.calls)], [['bad_receipt', 'open', 'not_sent', 'not_attempted'], ['open']]);
  const neighbour = await run(mk(`<SessionID>${KEYS.internal}</SessionID><RootOrgUnitID>x</RootOrgUnitID>`));
  assert.deepEqual([shape(neighbour.error), phases(neighbour.r.calls)], [['bad_receipt', 'open', 'not_sent', 'closed'], ['open', 'close']]);
  const refused = await run(mk(`<SessionID>${KEYS.internal}</SessionID>${roots}`, -5));
  assert.deepEqual([shape(refused.error), phases(refused.r.calls)], [['internal_session_denied', 'open', 'not_sent', 'not_attempted'], ['open']], 'отказ входа: очищать нечего');
});

test('квитанция: внутренний Close подтверждается только корректным пустым ответом (атрибуты, лишние элементы, чужое содержимое — unconfirmed); результат метода не меняется', async () => {
  const closeBody = (attr: string, inner = ''): HttpReply => ({ status: 200, contentType: 'text/xml; charset=utf-8', body: bytes(`<?xml version="1.0"?><s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/"><s:Body><CloseSessionResponse ${attr} xmlns="${NS}">${inner}</CloseSessionResponse></s:Body></s:Envelope>`) });
  for (const [reply, expected] of [[closeBody(''), 'closed'], [closeBody('', '\n'), 'closed'], [closeBody('foo="1"'), 'unconfirmed'], [closeBody('', '<x/>'), 'unconfirmed'], [closeBody('', 'мусор'), 'unconfirmed']] satisfies [HttpReply, string][]) {
    const r = rig({ replies: [R.open(KEYS.internal), R.base('DeleteOrgUnit'), reply] });
    const result = await plan(r, OPS.DeleteOrgUnit, { orgUnitID: GUID }).run();
    assert.deepEqual([result.close, result.receipt, result.parsed.data], [expected, 'confirmed', { Result: 0 }]);
  }
});

// ───────── consume/close по использованной аренде ─────────
test('аренда: подтверждённый consume инвалидирует использованную ссылку ДО разбора остальной выдачи: Result=0 с непригодным соседним полем → executed_unreadable, ссылка уже недействительна', async () => {
  const r = rig({ replies: [xmlReply('SaveOrgUnit', '<SaveOrgUnitResult><Result>0</Result><Junk/></SaveOrgUnitResult>')] });
  const parent = r.store.resolve(sessionRefFor(r.store), 'session');
  const edit = publish(r.store, 'orgUnitEdit', KEYS.edit, parent);
  assert.deepEqual(failShape(await r.call(OPS.SaveOrgUnit, { orgUnitEditRef: edit })), ['xml_invalid', 'method', 'executed_unreadable', 'not_attempted']);
  assert.equal(err(await r.call(OPS.SaveOrgUnit, { orgUnitEditRef: edit })).code, 'ref_invalid', 'инвалидация состоялась');
  assert.equal(r.calls.length, 1);
  // отказ, отсутствие результата и неизвестный исход ссылку не расходуют
  for (const reply of [xmlReply('SaveOrgUnit', '<SaveOrgUnitResult><Result>-1</Result><Junk/></SaveOrgUnitResult>'), R.noResult('SaveOrgUnit'), faultReply(), xmlReply('SaveOrgUnit', '<SaveOrgUnitResult><Result>x</Result></SaveOrgUnitResult>')]) {
    const keep = rig({ replies: [reply] });
    const p = keep.store.resolve(sessionRefFor(keep.store), 'session');
    const e = publish(keep.store, 'orgUnitEdit', KEYS.edit, p);
    await keep.call(OPS.SaveOrgUnit, { orgUnitEditRef: e });
    assert.equal(keep.store.keyForWire(keep.store.resolve(e, 'orgUnitEdit')), KEYS.edit);
  }
});

test('аренда: подтверждённое закрытие применяется к аренде, использованной для отправки: TTL истёк во время запроса — инвалидация всё равно выполнена; ссылка заново не разрешается', async () => {
  const events: string[] = [];
  let handle: Rig;
  const r = rig({
    replies: [R.close()],
    wrapRefs: (store) => ({ ...store, resolve: (...args) => { events.push('resolve'); return store.resolve(...args); }, invalidate: (lease, reason) => { events.push(`invalidate:${reason}`); return store.invalidate(lease, reason); } }),
    post: (double) => async (request, options) => { events.push('post'); const reply = await double.post(request, options); handle.clock.advance(2_000_000); return reply; },
  });
  handle = r;
  const session = sessionRefFor(r.store);
  const result = await r.call(OPS.CloseSession, { sessionRef: session });
  assert.equal(result.isError, undefined);
  assert.deepEqual(events, ['resolve', 'post', 'invalidate:confirmed_close'], 'после ответа повторных resolve нет, инвалидация — по аренде отправки');
  assert.equal(err(await r.call(OPS.GetHolidays, { sessionRef: session })).code, 'ref_invalid', 'ссылка закрыта (а не просто просрочена)');
});

test('аренда: подтверждённое закрытие инвалидирует и при непригодном остальном ответе; неясное закрытие ссылку сохраняет', async () => {
  const r = rig({ replies: [xmlReply('CloseSession', '<Junk/>')] });
  const session = sessionRefFor(r.store);
  assert.equal(err(await r.call(OPS.CloseSession, { sessionRef: session })).outcome, 'unknown');
  assert.equal(r.store.keyForWire(r.store.resolve(session, 'session')), KEYS.session);
});

// ───────── отказ открывателя ─────────
test('открыватель: отказ открывателя при присутствующем валидном Value — точные Result/ErrorMessage, ключ не выдан, ссылки нет, предупреждение service_key_omitted (ключ отброшен без замены)', async () => {
  const refused = xmlReply('OpenEventHistorySession', `<OpenEventHistorySessionResult><Result>-3</Result><ErrorMessage>нет доступа</ErrorMessage><Value>${KEYS.report}</Value></OpenEventHistorySessionResult>`);
  const r = rig({ replies: [refused], maxRefs: 2 });
  const session = sessionRefFor(r.store);
  const result = await r.call(OPS.OpenEventHistorySession, { sessionRef: session });
  assert.equal(result.isError, true);
  assert.deepEqual(sc(result), { operation: 'OpenEventHistorySession', data: { Result: -3, ErrorMessage: 'нет доступа' }, mcp: { outcome: 'rejected', warnings: [{ code: 'service_key_omitted', message: 'Служебное поле опущено.' }] } });
  assert.ok(!JSON.stringify(result).includes(KEYS.report));
  r.store.reserve('report', r.store.resolve(session, 'session'));   // ёмкость не заняла ни ссылка, ни карантин (сеанс + один резерв = 2)
  const open = rig({ replies: [xmlReply('OpenSession', `<OpenSessionResult><Result>-5</Result><ErrorMessage>вход запрещён</ErrorMessage><Value><SessionID>${KEYS.session}</SessionID><RootOrgUnitID>${KEYS.root}</RootOrgUnitID><RootTerritoryID>${KEYS.territory}</RootTerritoryID></Value></OpenSessionResult>`)], maxRefs: 1 });
  const denied = await open.call(OPS.OpenSession, {});
  assert.deepEqual([denied.isError, sc(denied).data, (sc(denied) as Shown).mcp.outcome, (sc(denied) as Shown).mcp.warnings.map((w) => w.code)], [true, { Result: -5, ErrorMessage: 'вход запрещён', Value: { RootOrgUnitID: KEYS.root, RootTerritoryID: KEYS.territory } }, 'rejected', ['service_key_omitted']]);
  open.store.reserve('session');
});

test('открыватель: успешное открытие со ссылкой не даёт service_key_omitted; отказ GuidResult без Value сохраняет код и сообщение с service_result_omitted', async () => {
  const r = rig({ replies: [R.guid('OpenEventHistorySession', KEYS.report)] });
  const ok = sc(await r.call(OPS.OpenEventHistorySession, explicit(r, {}))) as Shown<{ readonly reportRef: string }>;   // `as`: успешное открытие несёт `data.reportRef`; `mcp.warnings` здесь как раз проверяется на отсутствие
  assert.equal(ok.mcp.warnings, undefined);
  assert.match(ok.data.reportRef, /^rpt_/);
  const bare = rig({ replies: [R.base('OpenEventHistorySession', -3, 'нет доступа')] });
  const frame = await bare.call(OPS.OpenEventHistorySession, explicit(bare, {}));
  assert.deepEqual([frame.isError, sc(frame).data, (sc(frame) as Shown).mcp.outcome, (sc(frame) as Shown).mcp.warnings.map((w) => w.code)], [true, { Result: -3, ErrorMessage: 'нет доступа' }, 'rejected', ['service_result_omitted']]);
});

// ───────── известные ключи ─────────
test('известные ключи: ключ родительского сеанса в S3 при credential-reflection=off отклоняется (хранилище знает его, хотя в вызове он не использовался)', async () => {
  const s3 = define({ ...SPECS.GetObjectName, sessionClass: 'S3', internalDeps: [], refs: [{ arg: 'orgUnitEditRef', wire: 'sessionID', kind: 'orgUnitEdit' }] });
  const run = async (value: string) => {
    const r = rig({ replies: [xmlReply('GetObjectName', `<GetObjectNameResult><Result>0</Result><Value>${value}</Value></GetObjectNameResult>`)], credentialReflection: 'off' });
    const parent = r.store.resolve(sessionRefFor(r.store), 'session');
    const edit = publish(r.store, 'orgUnitEdit', KEYS.edit, parent);
    return r.call(s3, { objectID: GUID, orgUnitEditRef: edit });
  };
  for (const text of [KEYS.session, `{${KEYS.session.toUpperCase()}}`, KEYS.session.replaceAll('-', ''), `x ${KEYS.session} y`]) assert.equal(err(await run(text)).code, 'unsafe_output', text);
  assert.equal((await run('чужой текст')).isError, undefined);
});

test('известные ключи: ключ ДРУГОГО живого ресурса и карантина отклоняется; ключ закрытого ресурса остаётся защищённым (набор защиты не зависит от жизни ссылки)', async () => {
  const echo = (text: string) => R.holidays([text]);
  const other = rig({ replies: [echo(KEYS.other.toUpperCase())], credentialReflection: 'off' });
  sessionRefFor(other.store, KEYS.other);
  assert.equal(err(await other.call(OPS.GetHolidays, explicit(other, {}))).code, 'unsafe_output', 'другой живой сеанс');
  const quarantined = rig({ replies: [echo(KEYS.report)], credentialReflection: 'off' });
  const s = sessionRefFor(quarantined.store);
  quarantined.store.quarantine(quarantined.store.prepare(quarantined.store.reserve('report', quarantined.store.resolve(s, 'session')), KEYS.report));
  assert.equal(err(await quarantined.call(OPS.GetHolidays, { sessionRef: s })).code, 'unsafe_output', 'ключ в карантине');
  const closed = rig({ replies: [echo(KEYS.other)], credentialReflection: 'off' });
  const o = sessionRefFor(closed.store, KEYS.other);
  closed.store.invalidate(closed.store.resolve(o, 'session'), 'confirmed_close');
  assert.equal(err(await closed.call(OPS.GetHolidays, explicit(closed, {}))).code, 'unsafe_output', 'ключ закрытого ресурса по-прежнему защищён: сеанс на службе мог остаться живым');
});

test('известные ключи: бинарные поля — текстовое представление нормализуется как текст (регистр, скобки, дефисы), плюс оба порядка 16 байт', async () => {
  const run = async (data: Uint8Array) => {
    const r = rig({ replies: [xmlReply('GetBlob', `<GetBlobResult><DATA>${Buffer.from(data).toString('base64')}</DATA></GetBlobResult>`)], credentialReflection: 'off', frameBytes: 100_000 });
    sessionRefFor(r.store, KEYS.other);
    return r.call(OPS.GetBlob, explicit(r, {}));
  };
  for (const text of [`{${KEYS.other.toUpperCase()}}`, KEYS.other.replaceAll('-', ''), `urn:uuid:${KEYS.other}`, `xx ${KEYS.other.toUpperCase()} yy`]) assert.equal(err(await run(Buffer.from(text))).code, 'unsafe_output', text);
  const straight = Buffer.from(KEYS.other.replaceAll('-', ''), 'hex');
  const mixed = Buffer.from(straight); mixed.subarray(0, 4).reverse(); mixed.subarray(4, 6).reverse(); mixed.subarray(6, 8).reverse();
  assert.equal(err(await run(Buffer.concat([Buffer.from([1, 2]), straight]))).code, 'unsafe_output');
  assert.equal(err(await run(mixed)).code, 'unsafe_output');
  assert.equal((await run(Buffer.from('чужие байты'))).isError, undefined);
});

// ───────── безопасность до последнего изменения ─────────
test('безопасность: пара сравнивается и по каноническому скалярному значению (0123 в XML и 123 в JSON — один пароль); off не проверяет', async () => {
  const setup = (mode: 'exact' | 'substring' | 'off') => {
    const r = rig({ replies: [xmlReply('GetEventHistoryResultCount', '<GetEventHistoryResultCountResult>01234</GetEventHistoryResultCountResult>')], credentials: { username: 'u', password: '1234' }, credentialReflection: mode });
    const session = sessionRefFor(r.store);
    const report = publish(r.store, 'report', KEYS.report, r.store.resolve(session, 'session'));
    return r.call(OPS.GetEventHistoryResultCount, { sessionRef: session, reportRef: report });
  };
  assert.equal(err(await setup('exact')).code, 'unsafe_output');
  assert.equal(err(await setup('substring')).code, 'unsafe_output');
  assert.equal(sc(await setup('off')).data, 1234);
});

test('безопасность: Failure.limit — только известные имена бюджетов и целые значения; чужое имя из ответа службы не выдаётся', () => {
  const { KernelError, toToolFailure } = kernel.errors;
  const body = (limit: LimitInfo) => toToolFailure(new KernelError({ code: 'frame_limit', phase: 'deliver', outcome: null, closeState: 'not_attempted', limit })).structuredContent.error.limit;
  assert.deepEqual(body({ name: 'max-frame-bytes', max: 10, actual: 11 }), { name: 'max-frame-bytes', max: 10, actual: 11 });
  assert.deepEqual(body({ name: 'max-frame-bytes', max: 10, actual: 11, atLeast: true }), { name: 'max-frame-bytes', max: 10, actual: 11, atLeast: true });
  for (const bad of [{ name: 'SYNTH-SECRET-NAME', max: 1, actual: 2 }, { name: 'max-frame-bytes', max: 1.5, actual: 2 }, { name: 'max-frame-bytes', max: 1, actual: 2.25 }, { name: 'max-frame-bytes', max: -1, actual: 2 },
    { name: 'max-frame-bytes', max: 1, actual: Number.MAX_SAFE_INTEGER + 1 }, { name: 'max-frame-bytes', max: 1, actual: NaN }, { name: 'max-frame-bytes', max: '1', actual: 2 }]) assert.equal(body(bad as LimitInfo), undefined, JSON.stringify(bad));   // `as`: имя, дробные, отрицательные и нечисловые значения предела нарочно недопустимы
});

// ───────── (в части исполнителя) публикация ссылки ─────────
test('публикация ссылки: родитель истёк во время POST открытия — ссылка не публикуется: карантин и executed_unreadable (не успешная ссылка)', async () => {
  let handle: Rig;
  const r = rig({ replies: [R.guid('OpenEventHistorySession', KEYS.report)], maxRefs: 4, post: (double) => async (request, options) => { const reply = await double.post(request, options); handle.clock.advance(2_000_000); return reply; } });
  handle = r;
  const session = sessionRefFor(r.store);
  const failed = await r.call(OPS.OpenEventHistorySession, { sessionRef: session });
  assert.deepEqual(failShape(failed), ['ref_expired', 'deliver', 'executed_unreadable', 'not_attempted']);
  assert.ok(!JSON.stringify(failed).includes(KEYS.report));
});

// ───────── опускание по пути и типу ─────────
test('опускание: keyPaths локален по пути — два поля одного типа: /A/Value убран, /B/Value тот же тип сохранён; общие определения целы; схема и данные согласованы', syntheticOnly, async () => {
  const reply = xmlReply('GetPair', `<GetPairResult><A><Result>0</Result><Value>${KEYS.report}</Value></A><B><Result>0</Result><Value>${KEYS.territory}</Value></B></GetPairResult>`);
  const r = rig({ replies: [reply] });
  const result = await r.call(OPS.GetPair as Operation, explicit(r, {}));
  assert.equal(result.isError, undefined);
  assert.deepEqual(sc(result).data, { A: { Result: 0 }, B: { Result: 0, Value: KEYS.territory } });
  assert.deepEqual((sc(result) as Shown).mcp.warnings.map((w) => w.code), ['service_key_omitted']);
  assert.ok(!JSON.stringify(result).includes(KEYS.report));
  assert.ok('Value' in (OPS.GetPair as Operation & { readonly outputSchema: OutputSchema }).outputSchema.$defs.GuidResult.properties, 'общий GuidResult не тронут');
});

test('опускание: типовое правило проходит через массивы: Session.SessionID удалён у каждого элемента вложенного массива; корневые GUID остаются; предупреждение выдано', syntheticOnly, async () => {
  const item = (key: string) => `<Session><SessionID>${key}</SessionID><RootOrgUnitID>${KEYS.root}</RootOrgUnitID><RootTerritoryID>${KEYS.territory}</RootTerritoryID></Session>`;
  const r = rig({ replies: [xmlReply('GetSessions', `<GetSessionsResult><Sessions>${item(KEYS.session)}${item(KEYS.internal)}</Sessions></GetSessionsResult>`)] });
  const result = await r.call(OPS.GetSessions as Operation, explicit(r, {}));
  assert.equal(result.isError, undefined);
  assert.deepEqual(sc(result).data, { Sessions: [{ RootOrgUnitID: KEYS.root, RootTerritoryID: KEYS.territory }, { RootOrgUnitID: KEYS.root, RootTerritoryID: KEYS.territory }] });
  assert.deepEqual((sc(result) as Shown).mcp.warnings.map((w) => w.code), ['service_key_omitted']);
  assert.ok(!JSON.stringify(result).includes(KEYS.session) && !JSON.stringify(result).includes(KEYS.internal));
});

test('опускание, производный тип: поле объявлено BaseResult, ответ — наследник по xsi:type SessionResult: $type сохранён, SessionID отсутствует в данных, корневые GUID и предупреждение остаются', async () => {
  const derived = xmlReply('GetDerived', `<GetDerivedResult ${I} i:type="SessionResult"><Result>0</Result><Value><SessionID>${KEYS.session}</SessionID><RootOrgUnitID>${KEYS.root}</RootOrgUnitID><RootTerritoryID>${KEYS.territory}</RootTerritoryID></Value></GetDerivedResult>`);
  const r = rig({ replies: [derived] });
  const op = define(SPECS.GetDerived);
  const result = await r.call(op, explicit(r, {}));
  assert.equal(result.isError, undefined, JSON.stringify(result.structuredContent));
  assert.deepEqual(sc(result).data, { $type: 'SessionResult', Result: 0, Value: { RootOrgUnitID: KEYS.root, RootTerritoryID: KEYS.territory } });
  assert.deepEqual((sc(result) as Shown).mcp.warnings.map((w) => w.code), ['service_key_omitted']);
  assert.ok(!JSON.stringify(result).includes(KEYS.session));
  const plain = rig({ replies: [xmlReply('GetDerived', '<GetDerivedResult><Result>0</Result></GetDerivedResult>')] });
  assert.deepEqual(sc(await plain.call(op, explicit(plain, {}))).data, { Result: 0 }, 'без $type — базовый тип');
});

test('опускание: SessionID отсутствует и в снимке: локальные страницы записи с вложенным массивом сеансов не содержат ключа', syntheticOnly, async () => {
  const item = (i: number) => `<Session><SessionID>${KEYS.session}</SessionID><RootOrgUnitID>${KEYS.root}</RootOrgUnitID><RootTerritoryID>${KEYS.territory}</RootTerritoryID></Session>`.repeat(1).replace(KEYS.session, `${String(i).padStart(8, '0')}-1111-4111-8111-111111111111`);
  const paged = define({ ...SPECS.GetSessions, paging: 'local' });
  const r = rig({ replies: [xmlReply('GetSessions', `<GetSessionsResult><Sessions>${Array.from({ length: 40 }, (_, i) => item(i)).join('')}</Sessions></GetSessionsResult>`)], frameBytes: 1700 });
  const first = sc(await r.call(paged, explicit(r, {}))) as Shown<string>;   // `as`: страница локальной пагинации несёт `data` строкой и `mcp.page`
  assert.equal(first.mcp.page.mode, 'json-bytes');
  const parts = [Buffer.from(first.data, 'base64')];
  for (let cursor = first.mcp.page.cursor; cursor !== undefined;) { const next = sc(await r.call(paged, { mcpCursor: cursor })) as Shown<string>; parts.push(Buffer.from(next.data, 'base64')); cursor = next.mcp.page.cursor; }
  const text = Buffer.concat(parts).toString('utf8');
  assert.ok(!text.includes('SessionID') && !text.includes('1111-4111-8111-111111111111'));
  assert.equal(JSON.parse(text).Sessions.length, 40);
});

// ───────── границы выдачи ─────────
test('границы выдачи: схема items выводит тип элементов из публичной схемы данных; complete/cursor закреплены; фрагмент проверяется как результат', () => {
  const match = (op: Operation, value: unknown) => (op.outputSchema as OutputSchema).oneOf.map((b) => b.$ref.replace('#/$defs/', '')).filter((n) => typeLayer.validateJson({ ...(op.outputSchema as OutputSchema).$defs[n], $defs: (op.outputSchema as OutputSchema).$defs }, value, { maxIssues: 20, maxDepth: 64, maxSteps: 100_000 }).length === 0);
  const page = (extra: Readonly<Record<string, unknown>>) => ({ mode: 'items', start: 0, end: 1, total: 2, ...extra });
  const holiday = { MONTH: 1, DAY: 2 };
  assert.deepEqual(match(OPS.GetHolidays, { operation: 'GetHolidays', data: [17], mcp: { page: page({ complete: false, cursor: 'c' }) } }), [], 'items:[17] недопустимо');
  assert.deepEqual(match(OPS.GetHolidays, { operation: 'GetHolidays', data: [holiday, null], mcp: { page: page({ complete: false, cursor: 'c' }) } }), ['FragmentItems']);
  assert.deepEqual(match(OPS.GetHolidays, { operation: 'GetHolidays', data: [holiday], mcp: { page: page({ complete: false }) } }), [], 'незавершённая страница без курсора недопустима');
  assert.deepEqual(match(OPS.GetHolidays, { operation: 'GetHolidays', data: [holiday], mcp: { page: page({ complete: true, cursor: 'c' }) } }), [], 'у последней страницы курсора нет');
  assert.deepEqual(match(OPS.GetHolidays, { operation: 'GetHolidays', data: [holiday], mcp: { page: page({ complete: true }) } }), ['FragmentItems']);
});

test('границы выдачи: результат пагинатора проверяется исполнителем: незавершённая страница без курсора и страница вне кадра — ошибка, а не выдача', async () => {
  const names = Array.from({ length: 30 }, (_, i) => `Праздник ${i} длинное имя для страницы`);
  const broken = (mutate: (result: Paged) => unknown) => (real: Pager): Pager => ({ first: (...a: Parameters<Pager['first']>) => mutate(real.first(...a) as Paged), next: (...a: Parameters<Pager['next']>) => mutate(real.next(...a) as Paged) } as Pager);   // `as`: двойник подменяет только first/next (`retained` исполнителем не вызывается); результат пагинатора — страница-фрагмент
  const stripCursor = broken((result) => { const { cursor, ...page } = result.structuredContent.mcp.page; const sc2 = { ...result.structuredContent, mcp: { ...result.structuredContent.mcp, page } }; return { content: [{ type: 'text', text: JSON.stringify(sc2) }], structuredContent: sc2 }; });
  const r = rig({ replies: [R.holidays(names)], frameBytes: 1600, wrapPager: stripCursor });
  assert.deepEqual(failShape(await r.call(OPS.GetHolidays, explicit(r, {}))), ['internal_error', 'deliver', null, 'not_attempted']);
  const fat = broken((result) => { const text = JSON.stringify({ ...result.structuredContent, pad: 'x'.repeat(5000) }); return { content: [{ type: 'text', text }], structuredContent: JSON.parse(text) }; });
  const f = rig({ replies: [R.holidays(names)], frameBytes: 1600, wrapPager: fat });
  assert.ok(['internal_error', 'frame_limit'].includes(err(await f.call(OPS.GetHolidays, explicit(f, {}))).code));
});

test('границы выдачи: AbsentReceipt — receipt_absent всегда первым предупреждением (по построению), схема требует непустой warnings', async () => {
  const r = rig({ replies: [R.noResult('DeleteOrgUnit')] });
  const result = await r.call(OPS.DeleteOrgUnit, explicit(r, { orgUnitID: GUID }));
  assert.equal((sc(result) as Warned).mcp.warnings[0].code, 'receipt_absent');
  const absent = (OPS.DeleteOrgUnit.outputSchema as OutputSchema).$defs.AbsentReceipt.properties.mcp;
  assert.deepEqual(absent.required, ['dataState', 'outcome', 'warnings']);
  assert.equal(absent.properties.warnings.minItems, 1);
});

test('границы выдачи, курсор: cursor_expired — нейтральное сообщение: не советует повторить исходный вызов и говорит, что запрос к службе не отправлялся', async () => {
  const names = Array.from({ length: 30 }, (_, i) => `Праздник ${i} длинное имя для страницы`);
  const r = rig({ replies: [R.holidays(names)], frameBytes: 1600, budgets: { 'snapshot-ttl': 1 } });
  const first = sc(await r.call(OPS.GetHolidays, explicit(r, {}))) as Shown;
  r.clock.advance(1000);
  const expired = err(await r.call(OPS.GetHolidays, { mcpCursor: first.mcp.page.cursor }));
  assert.equal(expired.code, 'cursor_expired');
  assert.doesNotMatch(expired.message, /повторите|исходный вызов/);
  assert.match(expired.message, /новый запрос к службе не отправлялся/);
  assert.match(expired.message, /исход предыдущего вызова не меняется/);
  assert.equal(r.calls.length, 1);
});

// ───────── неблокирующие ─────────
test('валидация определения: дочерняя ссылка S2 без parentArg, report в S3, StringResult/GuidResult с native — TypeError', () => {
  assert.throws(() => define({ ...SPECS.GetEventHistoryResultCount, refs: [{ arg: 'sessionRef', wire: 'sessionID', kind: 'session' }, { arg: 'reportRef', wire: 'eventHistorySessionID', kind: 'report' }] }), TypeError);
  assert.throws(() => define({ ...SPECS.SaveOrgUnit, refs: [{ arg: 'reportRef', wire: 'orgUnitEditSessionID', kind: 'report' }] }), TypeError);
  assert.throws(() => define({ ...SPECS.GetObjectName, paging: 'native' }), TypeError);
  assert.doesNotThrow(() => define({ ...SPECS.GetEventHistoryResultCount }));
});

test('limits: вложенные записи отказов заморожены', () => {
  for (const row of kernel.limits.BUDGET_SPECS) assert.ok(Object.isFrozen(row.refusals) && row.refusals.every((item) => Object.isFrozen(item)), row.flag);
});
