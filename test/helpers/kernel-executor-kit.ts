// Тестовая оснастка исполнителя операций: образцы операций, ответы макета и сборка исполнителя. Ответы строятся независимо от испытуемого кода
// (разметка — test/helpers/expected-xml.ts); службы нет: POST — двойник с очередью ответов. Реальных адресов и данных нет.
import type { Binding, Budgets, Credentials, FieldDecl, Failure, KernelErrorCode, OperationSpec, FrameContext, HttpReply, Json, Operation, Pager, Post, RawBudgets, RefKind, RefParent, RefStore, Request, SoapVersion, ToolResult, Warning } from '../../contracts/kernel.d.mts';
import { fault, response, request as expectedRequest } from './expected-xml.ts';
import type { FieldEntry } from './expected-xml.ts';
import { fakeFrame, fakePost, monotonicClock } from './contract-doubles.ts';
import type { PostOptions } from './contract-doubles.ts';
import { loadKernel } from './kernel-doubles-env.ts';
import { declaresNamespace } from './xml-namespaces.ts';

export const kernel = await loadKernel();
const { operation, session, refs, pagination, limits, typeLayer } = kernel;
const { NS, MS, q, xsd, ms, field, opt, record, arrayOf } = typeLayer;

export const KEYS = Object.freeze({ internal: '11111111-1111-4111-8111-111111111111', session: '22222222-2222-4222-8222-222222222222', report: '33333333-3333-4333-8333-333333333333', edit: '44444444-4444-4444-8444-444444444444', other: '55555555-5555-4555-8555-555555555555', root: '66666666-6666-4666-8666-666666666666', territory: '77777777-7777-4777-8777-777777777777' });
export const CREDENTIALS = Object.freeze({ username: 'SYNTH-OPERATOR', password: 'SYNTH-PASSWORD-9' });
export const bytes = (text: string): Uint8Array => new TextEncoder().encode(text);
export const codecs = typeLayer.compileTypes([...typeLayer.TYPES]);

const wsdl = (name: string) => ({ portType: 'SamplePort', operation: name, request: name, response: `${name}Response`, types: [], soap11: 'SamplePort', soap12: 'SamplePort12', actions: { '1.1': `${NS}/${name}`, '1.2': `${NS}/${name}` } });
const sessionRef: { arg: string; wire: string; kind: RefKind } = { arg: 'sessionRef', wire: 'sessionID', kind: 'session' };
const base = (name: string, extra: Pick<OperationSpec, 'request' | 'response' | 'projection' | 'resultPolicy'> & Partial<OperationSpec>): OperationSpec => ({ name, titleStem: `Образец ${name}`, description: `Образец операции ${name} для проверки ядра.`, risk: 'read', domain: 'sample', data: ['sample'], sessionClass: 'S1', effect: 'read', changesData: false,
  refs: [sessionRef], paging: 'none', internalDeps: ['OpenSession', 'CloseSession'], wsdl: wsdl(name), codecs, ...extra });
const req = (name: string, ...fields: FieldDecl[]) => record(name, null, fields);
const res = (name: string, ...fields: FieldDecl[]) => record(`${name}Response`, null, fields);
const sessionIdField = field('sessionID', ms('guid'));
const proj = (result: string | null, replace: readonly { from: string; to: string }[] = [], keyPaths?: readonly { path: string; kind: RefKind }[]) => ({ result, replace, ...(keyPaths === undefined ? {} : { keyPaths }) });

export const SPECS = {
  GetHolidays: base('GetHolidays', { request: req('GetHolidays', sessionIdField), response: res('GetHolidays', opt('GetHolidaysResult', q('ArrayOfHoliday'))), projection: proj('GetHolidaysResult'), resultPolicy: 'value', paging: 'local' }),
  DeleteOrgUnit: base('DeleteOrgUnit', { risk: 'destructive', effect: 'destructive', changesData: true, request: req('DeleteOrgUnit', sessionIdField, field('orgUnitID', ms('guid'))), response: res('DeleteOrgUnit', opt('DeleteOrgUnitResult', q('BaseResult'))), projection: proj('DeleteOrgUnitResult'), resultPolicy: 'baseResult' }),
  GetObjectName: base('GetObjectName', { request: req('GetObjectName', sessionIdField, field('objectID', ms('guid'))), response: res('GetObjectName', opt('GetObjectNameResult', q('StringResult'))), projection: proj('GetObjectNameResult'), resultPolicy: 'baseResult' }),
  GetText: base('GetText', { request: req('GetText', sessionIdField), response: res('GetText', opt('GetTextResult', xsd('string'))), projection: proj('GetTextResult'), resultPolicy: 'value', paging: 'local' }),
  GetBlob: base('GetBlob', { request: req('GetBlob', sessionIdField), response: res('GetBlob', opt('GetBlobResult', q('Blob'))), projection: proj('GetBlobResult'), resultPolicy: 'value', paging: 'local' }),
  GetAny: base('GetAny', { request: req('GetAny', sessionIdField), response: res('GetAny', opt('GetAnyResult', q('AnyHolder'))), projection: proj('GetAnyResult'), resultPolicy: 'value' }),
  OpenSession: base('OpenSession', { risk: 'session', effect: 'resource_open', sessionClass: 'S0', refs: [], internalDeps: [], request: req('OpenSession', opt('domain', xsd('string')), opt('userName', xsd('string')), opt('password', xsd('string'))),
    response: res('OpenSession', opt('OpenSessionResult', q('SessionResult'))), projection: proj('OpenSessionResult', [{ from: '/Value/SessionID', to: '/Value/sessionRef' }]), resultPolicy: 'baseResult',
    lifecycle: { action: 'open', kind: 'session', receiptPath: '/Value/SessionID' } }),
  ContinueSession: base('ContinueSession', { risk: 'session', effect: 'session_touch', sessionClass: 'S2', internalDeps: [], request: req('ContinueSession', sessionIdField), response: res('ContinueSession', field('ContinueSessionResult', xsd('int'))),
    projection: proj('ContinueSessionResult'), resultPolicy: 'continueCode', lifecycle: { action: 'touch', kind: 'session' } }),
  CloseSession: base('CloseSession', { risk: 'session', effect: 'resource_close', sessionClass: 'S2', internalDeps: [], request: req('CloseSession', sessionIdField), response: res('CloseSession'), projection: proj(null), resultPolicy: 'emptyReceipt',
    lifecycle: { action: 'close', kind: 'session' } }),
  OpenEventHistorySession: base('OpenEventHistorySession', { effect: 'resource_open', sessionClass: 'S2', internalDeps: [], request: req('OpenEventHistorySession', sessionIdField, opt('parameters', q('EventHistoryQueryParams'))),
    response: res('OpenEventHistorySession', opt('OpenEventHistorySessionResult', q('GuidResult'))), projection: proj('OpenEventHistorySessionResult', [{ from: '/Value', to: '/reportRef' }]), resultPolicy: 'baseResult',
    lifecycle: { action: 'open', kind: 'report', receiptPath: '/Value' } }),
  GetEventHistoryResultCount: base('GetEventHistoryResultCount', { sessionClass: 'S2', internalDeps: [], refs: [sessionRef, { arg: 'reportRef', wire: 'eventHistorySessionID', kind: 'report', parentArg: 'sessionRef' }],
    request: req('GetEventHistoryResultCount', sessionIdField, field('eventHistorySessionID', ms('guid'))), response: res('GetEventHistoryResultCount', field('GetEventHistoryResultCountResult', xsd('int'))), projection: proj('GetEventHistoryResultCountResult'), resultPolicy: 'value' }),
  CloseEventHistorySession: base('CloseEventHistorySession', { effect: 'resource_close', sessionClass: 'S2', internalDeps: [], refs: [sessionRef, { arg: 'reportRef', wire: 'eventHistorySessionID', kind: 'report', parentArg: 'sessionRef' }],
    request: req('CloseEventHistorySession', sessionIdField, field('eventHistorySessionID', ms('guid'))), response: res('CloseEventHistorySession'), projection: proj(null), resultPolicy: 'emptyReceipt', lifecycle: { action: 'close', kind: 'report' } }),
  SaveOrgUnit: base('SaveOrgUnit', { risk: 'write', effect: 'write', changesData: true, sessionClass: 'S3', internalDeps: [], refs: [{ arg: 'orgUnitEditRef', wire: 'orgUnitEditSessionID', kind: 'orgUnitEdit' }],
    request: req('SaveOrgUnit', field('orgUnitEditSessionID', ms('guid')), opt('orgUnit', q('BaseOrgUnit'))), response: res('SaveOrgUnit', opt('SaveOrgUnitResult', q('BaseResult'))), projection: proj('SaveOrgUnitResult'), resultPolicy: 'baseResult',
    lifecycle: { action: 'consume', kind: 'orgUnitEdit', arg: 'orgUnitEditRef', when: 'Result=0' } }),
  // A BaseResult-derived answer with a required `Value` that is not a reference: a read and a write (the cases of the damaged-receipt texts of the reference cards).
  GetGuidValue: base('GetGuidValue', { request: req('GetGuidValue', sessionIdField), response: res('GetGuidValue', opt('GetGuidValueResult', q('GuidResult'))), projection: proj('GetGuidValueResult'), resultPolicy: 'baseResult' }),
  CreateGuidThing: base('CreateGuidThing', { risk: 'write', effect: 'write', changesData: true, request: req('CreateGuidThing', sessionIdField), response: res('CreateGuidThing', opt('CreateGuidThingResult', q('GuidResult'))), projection: proj('CreateGuidThingResult'), resultPolicy: 'baseResult' }),
  // A write on the operator session reference without a lifecycle role (the class whose refusal keeps its receipt when the rest of it cannot be delivered).
  GuidWriteOnSession: base('GuidWriteOnSession', { risk: 'write', effect: 'write', changesData: true, sessionClass: 'S2', internalDeps: [], request: req('GuidWriteOnSession', sessionIdField), response: res('GuidWriteOnSession', opt('GuidWriteOnSessionResult', q('GuidResult'))),
    projection: proj('GuidWriteOnSessionResult'), resultPolicy: 'baseResult' }),
  // The same two writes with a string `Value`, which can be long (a refusal that does not fit the frame even without its message).
  StringWrite: base('StringWrite', { risk: 'write', effect: 'write', changesData: true, request: req('StringWrite', sessionIdField), response: res('StringWrite', opt('StringWriteResult', q('StringResult'))), projection: proj('StringWriteResult'), resultPolicy: 'baseResult' }),
  StringWriteOnSession: base('StringWriteOnSession', { risk: 'write', effect: 'write', changesData: true, sessionClass: 'S2', internalDeps: [], request: req('StringWriteOnSession', sessionIdField), response: res('StringWriteOnSession', opt('StringWriteOnSessionResult', q('StringResult'))),
    projection: proj('StringWriteOnSessionResult'), resultPolicy: 'baseResult' }),
  GetPair: base('GetPair', { request: req('GetPair', sessionIdField), response: res('GetPair', opt('GetPairResult', q('Pair'))), projection: proj('GetPairResult', [], [{ path: '/A/Value', kind: 'report' }]), resultPolicy: 'value' }),
  GetSessions: base('GetSessions', { request: req('GetSessions', sessionIdField), response: res('GetSessions', opt('GetSessionsResult', q('SessionList'))), projection: proj('GetSessionsResult'), resultPolicy: 'value' }),
  GetGuidList: base('GetGuidList', { request: req('GetGuidList', sessionIdField), response: res('GetGuidList', opt('GetGuidListResult', q('GuidList'))), projection: proj('GetGuidListResult', [], [{ path: '/Items/0/Value', kind: 'report' }]), resultPolicy: 'value' }),
  GetDerived: base('GetDerived', { request: req('GetDerived', sessionIdField), response: res('GetDerived', opt('GetDerivedResult', q('BaseResult'))), projection: proj('GetDerivedResult'), resultPolicy: 'baseResult' }),
  SetNote: base('SetNote', { risk: 'write', effect: 'write', changesData: true, request: req('SetNote', sessionIdField, opt('TEXT', xsd('string')), opt('LEVEL', xsd('int')), opt('TAG', xsd('string'), { nillable: true })),
    response: res('SetNote', opt('SetNoteResult', q('BaseResult'))), projection: proj('SetNoteResult'), resultPolicy: 'baseResult' }),
};
// Синтетические типы (Pair, SessionList) вне WSDL_TYPES реального кодека типов: правила типов по ним в режиме REAL_TYPE_LAYER не применяются, такие операции определяются только у двойника.
const SYNTHETIC_OPS = new Set(['GetPair', 'GetSessions', 'GetGuidList']);
export type SpecName = keyof typeof SPECS;
/** Образцы, которые строятся только в режиме двойника (см. SYNTHETIC_OPS): в режиме реального кодека этих ключей в OPS нет. */
export type SyntheticName = 'GetPair' | 'GetSessions' | 'GetGuidList';
/** Образцы, операция которых есть в `OPS` в обоих режимах. */
export type AlwaysName = Exclude<SpecName, SyntheticName>;
/** Операции образцов: остальные ключи заполнены всегда, синтетические — только в режиме двойника. */
export type OperationTable = Record<AlwaysName, Operation> & Partial<Record<SyntheticName, Operation>>;
// `as`: fromEntries даёт словарь со строковыми ключами; набор ключей — OperationTable (синтетические имена в режиме реального кодека отсутствуют, см. SYNTHETIC_OPS).
export const OPS = Object.fromEntries(Object.entries(SPECS).filter(([name]) => kernel.typeLayer.IS_DOUBLE !== false || !SYNTHETIC_OPS.has(name)).map(([name, spec]) => [name, operation.defineOperation(spec)])) as OperationTable;

// ───────── ответы макета (разметка независима от испытуемого кода) ─────────
const tag = (name: string, text: string | number): string => `<${name}>${text}</${name}>`;
const wrap = (name: string, inner: string): string => `<${name}>${inner}</${name}>`;
export const xmlReply = (method: string, contents = '', status = 200, version: SoapVersion = '1.1'): HttpReply => ({ status, contentType: version === '1.1' ? 'text/xml; charset=utf-8' : 'application/soap+xml; charset=utf-8', body: bytes(response({ version, method, contents })) });
export const faultReply = (version: SoapVersion = '1.1'): HttpReply => ({ status: 500, contentType: version === '1.1' ? 'text/xml; charset=utf-8' : 'application/soap+xml; charset=utf-8', body: bytes(fault({ version, text: 'SYNTH-FAULT-TEXT' })) });
export const R = {
  open: (key: string = KEYS.internal, extra = '') => xmlReply('OpenSession', wrap('OpenSessionResult', `${tag('Result', 0)}${wrap('Value', `${tag('SessionID', key)}${tag('RootOrgUnitID', KEYS.root)}${tag('RootTerritoryID', KEYS.territory)}`)}${extra}`)),
  openRejected: () => xmlReply('OpenSession', wrap('OpenSessionResult', `${tag('Result', -5)}${tag('ErrorMessage', 'отказ входа')}`)),
  close: () => xmlReply('CloseSession'),
  holidays: (names: readonly string[] = ['Новый год']) => xmlReply('GetHolidays', wrap('GetHolidaysResult', names.map((n, i) => wrap('Holiday', `${tag('NAME', n)}${tag('MONTH', 1 + (i % 12))}${tag('DAY', 1 + (i % 28))}`)).join(''))),
  base: (method: string, result: number | string = 0, message?: string | undefined) => xmlReply(method, wrap(`${method}Result`, `${tag('Result', result)}${message === undefined ? '' : tag('ErrorMessage', message)}`)),
  noResult: (method: string) => xmlReply(method),
  guid: (method: string, key: string) => xmlReply(method, wrap(`${method}Result`, `${tag('Result', 0)}${tag('Value', key)}`)),
};

// ───────── сборка исполнителя ─────────
export function bindingFor(version: SoapVersion = '1.1') {
  return (op: Operation): Binding => ({ version, action: op.wsdl.actions[version], requestQName: q(op.name), responseQName: q(`${op.name}Response`) });
}
const ENV11 = 'http://schemas.xmlsoap.org/soap/envelope/';
const ENV12 = 'http://www.w3.org/2003/05/soap-envelope';
/** Ответ макета в нужной версии SOAP (обычные ответы отличаются только пространством конверта; Fault строится явно: faultReply(version)). */
function asVersion(reply: HttpReply, version: SoapVersion): HttpReply {
  const text = new TextDecoder().decode(reply.body);
  if (version === '1.1' || !declaresNamespace(text, ENV11) || text.includes(':Fault')) return reply;
  return { ...reply, contentType: 'application/soap+xml; charset=utf-8', body: bytes(text.replace(ENV11, ENV12)) };
}
/** Post-двойник с пределами SOAP: ошибка транспорта несёт limit {name,max,actual} (базовый двойник контракта limit не заполняет — запрос интегратору). */
function limitedPost(post: Post, budgets: Budgets): Post {
  const fail = (code: KernelErrorCode, name: string, max: number, actual: number, delivery: 'not_sent' | 'possibly_sent', options: PostOptions) => new kernel.errors.TransportFailure({ code, phase: options.phase, outcome: delivery === 'not_sent' ? 'not_sent' : 'unknown', closeState: 'not_attempted', delivery, limit: { name, max, actual } });
  return async (request: Request, options: PostOptions) => {
    const max = budgets['max-soap-request'];
    if (request.body.length > max) throw fail('soap_request_limit', 'max-soap-request', max, request.body.length, 'not_sent', options);
    const reply = await post(request, options);
    const cap = budgets['max-soap-response'];
    if (reply.body.length > cap) throw fail('soap_response_limit', 'max-soap-response', cap, reply.body.length, 'possibly_sent', options);
    return reply;
  };
}
/** Двойник Post контракта-оснастки: принятые запросы и сама функция. */
export type PostDouble = ReturnType<typeof fakePost>;
/** Параметры сборки исполнителя на двойниках. */
export type RigConfig = {
  replies?: readonly HttpReply[]; frameBytes?: number; internalSession?: 'allow' | 'deny'; credentials?: Credentials | typeof CREDENTIALS; domain?: string | undefined; budgets?: RawBudgets; credentialReflection?: 'exact' | 'substring' | 'off';
  serviceMessages?: 'show' | 'hide'; version?: SoapVersion; maxRefs?: number; snapshotBytes?: number; post?: ((double: PostDouble) => Post | undefined) | undefined; frameId?: number | string | undefined;
  wrapRefs?: ((store: RefStore) => RefStore | undefined) | undefined; wrapPager?: ((pager: Pager) => Pager | undefined) | undefined;
};

export function rig({ replies: given = [], frameBytes = 200_000, internalSession = 'allow', credentials = CREDENTIALS, domain, budgets: raw = {}, credentialReflection = 'exact', serviceMessages = 'show', version = '1.1', maxRefs = 16, snapshotBytes = 1 << 20, post: customPost, frameId, wrapRefs, wrapPager }: RigConfig = {}) {
  const clock = monotonicClock(10_000);
  const replies = given.map((reply) => asVersion(reply, version));
  const budgets = limits.resolveBudgets(raw);
  const double = fakePost({ replies, clock });
  const post = customPost?.({ ...double, post: limitedPost(double.post, budgets) }) ?? limitedPost(double.post, budgets);
  let counter = 0;
  const random = (size: number) => { counter += 1; const out = new Uint8Array(size).fill(0x5a); out[0] = counter & 255; out[1] = (counter >> 8) & 255; return out; };
  const store = refs.createRefStore({ maxRefs, ttlMs: budgets['ref-ttl'] * 1000, now: clock.now, random });
  const refsApi = wrapRefs?.(store) ?? store;
  const pagerReal = pagination.createPager({ maxBytes: Math.min(snapshotBytes, budgets['snapshot-bytes']), ttlMs: budgets['snapshot-ttl'] * 1000, now: clock.now, random });
  const pager = wrapPager?.(pagerReal) ?? pagerReal;
  const engine = session.createSessionEngine({ post, codecs, refs: refsApi, budgets, credentials, domain, now: clock.now, bindingFor: bindingFor(version), internalSession, internalOps: { open: OPS.OpenSession, close: OPS.CloseSession } });
  const admission = limits.createAdmission({ budgets, now: clock.now });
  const execute = operation.createExecutor({ session: engine, refs: refsApi, pager, admission, budgets, serviceMessages, credentialReflection, credentials });
  const frame = fakeFrame({ maxBytes: frameBytes, ...(frameId === undefined ? {} : { id: frameId }) });
  return { execute, engine, store, pager, admission, clock, calls: double.calls, frame, budgets, call: (op: Operation, args: unknown, f: FrameContext = frame) => execute(op, args, f) };
}
/** Опубликованная ссылка (минуя службу): для тестов, где ресурс «уже открыт». */
export function publish(store: RefStore, kind: RefKind, key: string, parentLease?: RefParent) {
  return store.publish(store.prepare(store.reserve(kind, parentLease), key));
}
export const sessionRefFor = (store: RefStore, key: string = KEYS.session) => publish(store, 'session', key);
export const textOf = (call: { request: Request }): string => new TextDecoder().decode(call.request.body);
export const expectBody = (version: SoapVersion, method: string, fields: readonly FieldEntry[]) => expectedRequest({ version, method, fields });
export const phases = (calls: readonly { options: PostOptions }[]) => calls.map((c) => c.options.phase);
/** Тело успешного результата: structuredContent, content.text — копия, ветвь без isError. */
export type ResultBody = { readonly operation?: string; readonly data?: Json | undefined; readonly mcp?: { readonly dataState?: string; readonly outcome?: string; readonly warnings?: readonly Warning[]; readonly close?: string }; readonly error?: Failure['error'] };
export function sc(result: ToolResult): ResultBody {
  if (result.content.length !== 1 || result.content[0].type !== 'text') throw new Error('content');
  if (JSON.stringify(result.structuredContent) !== result.content[0].text) throw new Error('content.text не совпадает со structuredContent');
  return result.structuredContent as ResultBody;   // `as`: общая форма ветвей выдачи — у каждой ветви часть полей (`data`, `mcp`, `error`) отсутствует
}
export { fakeFrame, NS, MS, q };
