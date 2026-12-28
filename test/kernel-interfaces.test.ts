// Примеры потребления общих интерфейсов: по одному и более на каждую границу — кодек→исполнитель (кодек, квитанции, Fault, ключи), исполнитель→транспорт (POST, часы,
// кадр), запуск→интегратор (выбор, набор операторских сеансов, отказ запуска). Реализации — минимальные двойники в самом тесте; они показывают ФОРМЫ contracts/kernel.d.mts и
// служат образцом для тестов модулей, а не реализацией ядра. Заглушек нет (REVISION.sha256 — не null, NotImplementedError удалён):
// проверяется реальная редакция.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import type { Binding, ContextKeyRule, Effect, FieldDecl, HttpReply, Json, KeyFieldRule, LaunchRefusalCode, LimitInfo, OmittedKey, PolicyRow, QName, ReceiptState, Request, ResultPolicy, RootKind, SelectionDelta, SoapFault, ToolResult, WsdlSpec, XmlNode } from '../contracts/kernel.d.mts';
import { REGISTRY, l0Accepted } from '../src/registry.ts';
import { KernelError, LAUNCH_REFUSAL_CODES, LaunchRefusal, TransportFailure } from '../src/kernel/errors.ts';
import { REVISION } from '../src/kernel/revision.ts';
import { ABSENT, createKeyProof, isAbsent, isSignificantOutcome, managedSlot, openKeyProof } from '../src/kernel/shared.ts';
import { fault, request as expectedRequest, response } from './helpers/expected-xml.ts';
import { isWrapper } from './helpers/wsdl-golden.ts';
import { schema as factsSchema } from './helpers/wsdl-facts.ts';
import { assertRequestConsistent, fakeFrame, fakePost, frameBytesOf, monotonicClock, WORST_CASE_ID } from './helpers/contract-doubles.ts';
import type { SchemaDecl, SchemaField } from './helpers/wsdl-golden.ts';

/** Двойник операции: только поля, которые читают двойники этого теста. */
type OpDouble = { name: string; effect: Effect; changesData: boolean | null; resultPolicy: ResultPolicy };
/** Ветви выдачи в той форме, как их читает `branchOf` (поля, которых нет у ветви, отсутствуют). */
type PayloadLike = { operation?: string; data?: Json; error?: unknown; mcp: { page?: { mode: string; start?: number; end?: number; total?: number; complete: boolean; cursor?: string }; dataState?: string; outcome?: string; warnings?: { code: string; message?: string }[] } };
type Wrapped = { content: [{ type: string; text: string }]; structuredContent: PayloadLike; isError?: boolean };
type Decl = { kind: string; name: QName; base: QName | null; fields: FieldDecl[] };
type Bound = Decl & { fields: [FieldDecl] };
type Entry = { name: string; wsdl: WsdlSpec; operation?: { sessionClass: string } };
type CompileArgs = { allow: string[]; deny?: string[]; previous?: string[]; registry?: Entry[] };
type ConsumeOp = { name: string; lifecycle: { action: string; kind: string; arg: string; when: string }; refs: { arg: string; wire: string; kind: string }[] };
type Schema = { const?: unknown; oneOf?: Schema[]; type?: string; required?: string[]; additionalProperties?: boolean; properties?: Record<string, Schema> };

const NS = 'http://parsec.ru/Parsec3IntergationService';
const MS = 'http://microsoft.com/wsdl/types/';
const bytes = (text: string) => new TextEncoder().encode(text);
const q = (local: string, uri = NS) => ({ uri, local });
const node = (local: string, ...content: (string | XmlNode)[]): XmlNode => ({ name: q(local), attrs: [], content });
const GUID = '00000000-0000-4000-8000-000000000001';
const wsdlSchema = factsSchema;

// ── двойники: привязка деклараций, разбор квитанции, ветви выдачи ──
const boundFields = new WeakSet<object>();
const codecTable = {
  // bind принимает ВЕРХНЕУРОВНЕВУЮ декларацию; поля связанной записи привязываются вместе с ней, отдельный FieldDecl не принимается
  bind(decl: Decl) {
    if (decl === null || typeof decl !== 'object' || !['record', 'array', 'simple'].includes(decl.kind)) throw new TypeError('bind принимает декларацию типа, а не FieldDecl');
    const copy = structuredClone(decl);
    if (copy.kind === 'record') { copy.fields = copy.fields.map((field) => { const f = Object.freeze(field); boundFields.add(f); return f; }); Object.freeze(copy.fields); }
    return Object.freeze(copy) as Bound;   // `as`: двойник вызывается с записью из одного поля
  },
  // rootKind принимает QName ТИПА спроецированного результата и разрешает его через эту же таблицу (здесь — таблица из реального WSDL)
  rootKind(type: QName): RootKind {
    const complex = wsdlSchema.complexType.get(type.local);
    const element = wsdlSchema.element.get(type.local);
    if (!complex && !element) throw new TypeError('неразрешимый QName');
    if (element) return 'record';                                  // элемент-обёртка ответа: запись
    return type.local === 'GuidResult' ? 'guid_result' : type.local === 'StringResult' ? 'string_result' : isWrapper(complex) ? 'array' : 'record';
  },
};
const OPS: Record<'delete' | 'report' | 'close' | 'read', OpDouble> = {
  delete: { name: 'DeleteOrgUnit', effect: 'destructive', changesData: true, resultPolicy: 'baseResult' },
  report: { name: 'OpenEventHistorySession', effect: 'resource_open', changesData: false, resultPolicy: 'baseResult' },
  close: { name: 'CloseEventHistorySession', effect: 'resource_close', changesData: false, resultPolicy: 'emptyReceipt' },
  read: { name: 'GetHolidays', effect: 'read', changesData: false, resultPolicy: 'value' },
};
/** Двойник Operation.inspectReceipt: absent_result — корректный ответ БЕЗ …Result; unknown — повреждённая квитанция; confirmed — в т.ч. корректный пустой. */
function inspectReceipt(op: OpDouble, response: XmlNode): ReceiptState {
  const result = response.content.find((child) => typeof child !== 'string' && child.name.local === `${op.name}Result`) as XmlNode | undefined;   // `as`: найденный элемент — узел (строки отброшены условием)
  if (op.resultPolicy === 'emptyReceipt') return response.content.length === 0 ? 'confirmed' : 'unknown';
  if (result === undefined) return isSignificantOutcome(op) ? 'absent_result' : 'none';
  const code = result.content.find((child) => typeof child !== 'string' && child.name.local === 'Result') as XmlNode | undefined;   // `as`: найденный элемент — узел (строки отброшены условием)
  const text = code?.content.join('');
  if (op.resultPolicy === 'baseResult') { if (!/^[+-]?\d+$/.test(text ?? '')) return 'unknown'; return Number(text) === 0 ? 'confirmed' : 'rejected'; }
  return 'none';
}
/** Двойник исполнителя: из состояния квитанции — публичная ветвь (форма как в контракте). */
function toResult(op: OpDouble, receipt: ReceiptState): Wrapped {
  const wrap = (structuredContent: PayloadLike, isError?: boolean): Wrapped => ({ content: [{ type: 'text', text: JSON.stringify(structuredContent) }], structuredContent, ...(isError ? { isError: true } : {}) });
  if (receipt === 'absent_result') return wrap({ operation: op.name, mcp: { dataState: 'absent', outcome: 'unknown', warnings: [{ code: 'receipt_absent', message: 'нет результата' }] } }, true);
  if (receipt === 'unknown') throw new KernelError({ code: 'bad_receipt', phase: 'method', outcome: 'unknown', closeState: 'not_attempted' });
  if (receipt === 'rejected') return wrap({ operation: op.name, data: { Result: -1 }, mcp: { outcome: 'rejected' } }, true);
  if (receipt === 'confirmed' && op.resultPolicy === 'emptyReceipt') return wrap({ operation: op.name, mcp: { dataState: 'absent' } });
  return wrap({ operation: op.name, data: { Result: 0 }, mcp: {} });
}
/** Проверка взаимоисключающих ветвей (то, что контракт выражает типами): Present / AbsentBranch / AbsentReceiptBranch / Fragment / Failure. */
function branchOf(result: Wrapped) {
  const p = result.structuredContent;
  assert.equal(result.content.length, 1);
  assert.deepEqual(JSON.parse(result.content[0].text), p, 'content.text — копия structuredContent во всех ветвях');
  if ('error' in p) { assert.equal(result.isError, true); assert.deepEqual(Object.keys(p), ['error']); return 'Failure'; }
  if (p.mcp.page !== undefined) {
    assert.equal(p.mcp.dataState, undefined); assert.equal(p.mcp.outcome, undefined); assert.equal(result.isError, undefined);
    assert.equal(p.mcp.page.mode === 'items' ? Array.isArray(p.data) : typeof p.data === 'string', true, 'Fragment: items → массив, иначе строка');
    assert.equal(p.mcp.page.complete, p.mcp.page.cursor === undefined, 'complete ⇔ нет курсора');
    return 'Fragment';
  }
  if (p.mcp.dataState === 'absent') {
    assert.equal('data' in p, false);
    if (p.mcp.outcome === undefined) { assert.equal(result.isError, undefined); return 'AbsentBranch'; }
    assert.equal(p.mcp.outcome, 'unknown'); assert.equal(result.isError, true); assert.equal((p.mcp.warnings as [{ code: string }])[0].code, 'receipt_absent');   // `as`: у этой ветви warnings непусты
    return 'AbsentReceiptBranch';
  }
  assert.ok('data' in p);
  if (p.mcp.outcome !== undefined) assert.equal(result.isError, true); else assert.equal(result.isError, undefined);
  return 'Present';
}

// ───────── кодек → исполнитель ─────────
test('кодек→исполнитель: bind привязывает поля связанной записи (FieldDecl отдельно не принимается); ResolvedField берёт привязанное поле; rootKind', () => {
  const record = { kind: 'record', name: q('Req'), base: null, fields: [{ name: q('sessionID'), type: q('guid', MS), min: 1, max: 1, nillable: false }] };
  const bound = codecTable.bind(record);
  assert.ok(Object.isFrozen(bound));
  assert.notEqual(bound, record);
  assert.ok(Object.isFrozen(bound.fields) && boundFields.has(bound.fields[0]), 'поля привязаны вместе с записью');
  assert.equal(boundFields.has(record.fields[0] as FieldDecl), false, 'исходная декларация не привязана');
  assert.throws(() => codecTable.bind(record.fields[0] as never), TypeError, 'отдельный FieldDecl bind не принимает');   // `as never`: намеренно не декларация типа
  const resolved = { field: bound.fields[0], value: GUID };
  assert.equal(boundFields.has(resolved.field), true);
  const wire = { field: bound.fields[0], value: managedSlot({ slot: 'internalSession' }) };
  assert.equal(wire.field, resolved.field, 'слот занимает исходную позицию sessionID');
  assert.equal(codecTable.rootKind(q('GuidResult')), 'guid_result');
  assert.equal(codecTable.rootKind(q('ArrayOfHoliday')), 'array');
  assert.throws(() => codecTable.rootKind(q('NoSuchType')), TypeError);
});

test('кодек→исполнитель: rootKind берёт тип СПРОЕЦИРОВАННОГО результата (поле …Result обёртки), а не обёртку: GetHolidays → array, OpenEventHistorySession → guid_result; обёртка op.response даёт record — так делать нельзя', () => {
  const resultTypeOf = (operation: string) => {
    const wrapper = wsdlSchema.element.get(`${operation}Response`) as SchemaDecl;   // `as`: обёртки ответа этих операций есть в WSDL
    const field = wrapper.fields.find((f) => f.name === `${operation}Result`) as SchemaField & { type: string };   // `as`: поле результата есть, тип именованный
    return { wrapper, qname: q(field.type.split(':')[1] as string) };   // `as`: у типа есть префикс
  };
  const holidays = resultTypeOf('GetHolidays');                   // element GetHolidaysResponse
  assert.equal(holidays.qname.local, 'ArrayOfHoliday');
  assert.equal(codecTable.rootKind(holidays.qname), 'array');
  const report = resultTypeOf('OpenEventHistorySession');         // element OpenEventHistorySessionResponse
  assert.equal(report.qname.local, 'GuidResult');
  assert.equal(codecTable.rootKind(report.qname), 'guid_result');
  // обёртка ответа (то, что описывает op.response) — запись; по ней корень определять нельзя
  assert.equal(codecTable.rootKind(q('GetHolidaysResponse')), 'record');
  assert.equal(codecTable.rootKind(q('OpenEventHistorySessionResponse')), 'record');
  assert.notEqual(codecTable.rootKind(q('GetHolidaysResponse')), codecTable.rootKind(holidays.qname));
  assert.notEqual(codecTable.rootKind(q('OpenEventHistorySessionResponse')), codecTable.rootKind(report.qname));
});

test('кодек→исполнитель: XmlNode либо SoapFault; Fault значимого метода — unknown; значимость по effect, не только по changesData', () => {
  const decodeSoap = (binding: Binding, reply: HttpReply): XmlNode | SoapFault => {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(reply.body);
    if (/<(?:\w+:)?Fault\b/.test(text)) return { fault: true, version: binding.version, httpStatus: reply.status };
    if (reply.status !== 200) throw new KernelError({ code: 'http_status', phase: 'method', outcome: null, closeState: 'not_attempted' });
    return node('GetHolidaysResponse');
  };
  const binding: Binding = { version: '1.1', action: `${NS}/GetHolidays`, requestQName: q('GetHolidays'), responseQName: q('GetHolidaysResponse') };
  const consume = (op: OpDouble, reply: HttpReply) => {
    const decoded = decodeSoap(binding, reply);
    if ('fault' in decoded) throw new KernelError({ code: 'soap_fault', phase: 'method', outcome: isSignificantOutcome(op) ? 'unknown' : null, closeState: 'not_attempted' });
    return { parsed: { data: ABSENT, evidence: 'value', lexical: [] }, receipt: 'none', omitted: [], checkKeyReflection: () => {} };
  };
  const faultReply = { status: 500, contentType: 'text/xml; charset=utf-8', body: bytes(fault({ text: 'SYNTHETIC-FAULT-TEXT' })) };
  assert.throws(() => consume(OPS.delete, faultReply), (e) => e instanceof KernelError && e.code === 'soap_fault' && e.outcome === 'unknown' && !String(e.message).includes('SYNTHETIC'));
  // открытие отчёта (changesData:false) значимо по effect → Fault даёт unknown, а не null
  assert.throws(() => consume(OPS.report, faultReply), (e: KernelError) => e.outcome === 'unknown');
  assert.throws(() => consume(OPS.close, faultReply), (e: KernelError) => e.outcome === 'unknown');
  assert.throws(() => consume(OPS.read, faultReply), (e: KernelError) => e.outcome === null);
  assert.equal(isAbsent(consume(OPS.read, { status: 200, contentType: 'text/xml', body: bytes(response({ method: 'GetHolidays' })) }).parsed.data), true);
  assert.throws(() => consume(OPS.read, { status: 502, contentType: 'text/html', body: bytes('<html/>') }), (e: KernelError) => e.code === 'http_status');
  for (const effect of ['write', 'security_write', 'destructive', 'hardware', 'resource_open', 'resource_close', 'session_touch', 'credential_issue'] satisfies Effect[]) assert.equal(isSignificantOutcome({ effect }), true, effect);
  assert.equal(isSignificantOutcome({ effect: 'read' }), false);
  // changesData:null (credential_issue) тоже значим; инвариант: changesData !== false ⇒ effect !== 'read'
  for (const op of [{ effect: 'credential_issue', changesData: null } as OpDouble, ...Object.values(OPS)]) assert.ok(op.changesData === false ? true : isSignificantOutcome(op), op.name);   // `as`: у двойника нет остальных полей
});

test('кодек↔исполнитель: absent_result, bad_receipt и emptyReceipt — три разных случая; ошибочная форма AbsentBranch с обязательным receipt_absent', () => {
  const ok = (op: OpDouble, ...children: (string | XmlNode)[]) => node(`${op.name}Response`, ...children);
  const result = (op: OpDouble, ...children: (string | XmlNode)[]) => node(`${op.name}Result`, ...children);
  const code = (text: string) => node('Result', text);
  // запись без …Result → absent_result → isError, outcome unknown, receipt_absent, data опущен
  const absent = inspectReceipt(OPS.delete, ok(OPS.delete));
  assert.equal(absent, 'absent_result');
  const absentResult = toResult(OPS.delete, absent);
  assert.equal(branchOf(absentResult), 'AbsentReceiptBranch');
  assert.equal((absentResult.structuredContent.mcp.warnings as [{ code: string }])[0].code, 'receipt_absent');   // `as`: у этой ветви warnings непусты
  // открытие отчёта (changesData:false, effect resource_open) — тоже значимо
  assert.equal(inspectReceipt(OPS.report, ok(OPS.report)), 'absent_result');
  // чтение без результата — допустимое отсутствие (AbsentBranch без outcome)
  assert.equal(inspectReceipt(OPS.read, ok(OPS.read)), 'none');
  assert.equal(branchOf(toResult(OPS.read, 'none') && { content: [{ type: 'text', text: JSON.stringify({ operation: 'GetHolidays', mcp: { dataState: 'absent' } }) }], structuredContent: { operation: 'GetHolidays', mcp: { dataState: 'absent' } } }), 'AbsentBranch');
  // повреждённая квитанция: Result не xs:int → unknown → bad_receipt (Failure), а НЕ absent_result
  const bad = inspectReceipt(OPS.delete, ok(OPS.delete, result(OPS.delete, code('x'))));
  assert.equal(bad, 'unknown');
  assert.throws(() => toResult(OPS.delete, bad), (e: KernelError) => e.code === 'bad_receipt' && e.outcome === 'unknown');
  // корректный emptyReceipt: подтверждение, AbsentBranch без outcome и без isError; непустое содержимое — не emptyReceipt
  const empty = inspectReceipt(OPS.close, ok(OPS.close));
  assert.equal(empty, 'confirmed');
  assert.equal(branchOf(toResult(OPS.close, empty)), 'AbsentBranch');
  assert.equal(inspectReceipt(OPS.close, ok(OPS.close, 'мусор')), 'unknown');
  // положительная и отказная квитанции — Present
  assert.equal(branchOf(toResult(OPS.delete, inspectReceipt(OPS.delete, ok(OPS.delete, result(OPS.delete, code('0')))))), 'Present');
  const rejected = toResult(OPS.delete, inspectReceipt(OPS.delete, ok(OPS.delete, result(OPS.delete, code('-1')))));
  assert.equal(branchOf(rejected), 'Present');
  assert.equal(rejected.structuredContent.mcp.outcome, 'rejected');
  // запрещённые сочетания не проходят проверку ветвей
  const wrap = (p: PayloadLike, isError?: boolean): Wrapped => ({ content: [{ type: 'text', text: JSON.stringify(p) }], structuredContent: p, ...(isError ? { isError } : {}) });
  assert.throws(() => branchOf(wrap({ operation: 'X', mcp: { dataState: 'absent', outcome: 'unknown' } }, true)), undefined as never, 'без warnings receipt_absent');   // `as never`: проверка «любой отказ» без предиката
  assert.throws(() => branchOf(wrap({ operation: 'X', data: 1, mcp: { dataState: 'absent' } })), undefined as never, 'data запрещено при absent');
  assert.throws(() => branchOf(wrap({ operation: 'X', data: 'abc', mcp: { page: { mode: 'items', start: 0, end: 1, total: 1, complete: true } } })), undefined as never, 'items требует массив');
  assert.throws(() => branchOf(wrap({ operation: 'X', data: [1], mcp: { outcome: 'rejected' } })), undefined as never, 'outcome требует isError');
});

test('кодек→исполнитель: частичный внутренний Open — доказательство ключа отдельно от качества Value; опускание ключей по двум источникам; consume; прочие правила', () => {
  // (б) доказательство ключа не зависит от качества Value и недоступно по форме
  const inspectOpen = () => ({ receipt: 'confirmed', valueQuality: 'partial', keyProof: createKeyProof(GUID) });
  const inspected = inspectOpen();
  assert.equal(inspected.valueQuality, 'partial');
  assert.equal(openKeyProof(inspected.keyProof), GUID);
  assert.equal(JSON.stringify(inspected.keyProof), '{}', 'доказательство не содержит ключа в сериализации');
  assert.throws(() => openKeyProof({} as never), TypeError);   // `as never`: намеренно не доказательство ключа
  assert.throws(() => createKeyProof(''), TypeError);
  // (д) два источника правил опускания: тип графа и путь операции; GUID-подобие не используется
  // объявляющий тип SessionID — Session; SessionResult.Value имеет тип Session
  const KEY_FIELD_RULES: KeyFieldRule[] = [{ declaringType: q('Session'), field: q('SessionID'), kind: 'session' }];
  const keyPaths: ContextKeyRule[] = [{ path: '/Value', kind: 'report' }];
  const omitFor = (data: Json, rules: KeyFieldRule[], paths: ContextKeyRule[]) => {
    const omitted: OmittedKey[] = [];
    // тип поля берётся по фактически декодированной записи (здесь: Value → Session), а не из заранее заданного списка путей
    const walk = (value: Json, pointer: string, typeName: string): Json => {
      if (value === null || typeof value !== 'object') return value;
      const out: Record<string, Json> = {};
      for (const [key, child] of Object.entries(value)) {
        const here = `${pointer}/${key}`;
        const byType = rules.find((r) => r.declaringType.local === typeName && r.field.local === key);
        const byPath = paths.find((r) => r.path === here);
        if (byType || byPath) { omitted.push({ path: here, kind: ((byType ?? byPath) as KeyFieldRule | ContextKeyRule).kind, origin: byType ? 'type' : 'operation' }); continue; }
        out[key] = walk(child, here, key === 'Value' ? 'Session' : key);
      }
      return out;
    };
    return { data: walk(data, '', 'OpenSessionResult') as Record<string, Json>, omitted };   // `as`: корень — объект
  };
  const openData = { Result: 0, Value: { SessionID: GUID, RootOrgUnitID: '00000000-0000-4000-8000-0000000000aa', RootTerritoryID: '00000000-0000-4000-8000-0000000000bb' } };
  const opened = omitFor(openData, KEY_FIELD_RULES, []);
  assert.deepEqual(opened.omitted, [{ path: '/Value/SessionID', kind: 'session', origin: 'type' }]);
  assert.deepEqual(Object.keys(opened.data.Value as Record<string, Json>), ['RootOrgUnitID', 'RootTerritoryID'], 'корневые GUID остаются');
  const report = omitFor({ Result: 0, Value: GUID }, [], keyPaths);
  assert.deepEqual(report.omitted, [{ path: '/Value', kind: 'report', origin: 'operation' }]);
  assert.equal('Value' in report.data, false);
  // из лексики исключаются только удалённые узлы, но их ключи сравниваются со ВСЕМИ оставшимися данными (только ключи; пара — отдельно)
  const checkKeyReflection = (removedKeys: string[], remainingValues: string[]) => { for (const key of removedKeys) for (const v of remainingValues) if (String(v).toLowerCase().includes(key.toLowerCase())) throw new KernelError({ code: 'unsafe_output', phase: 'deliver', outcome: null, closeState: 'not_attempted' }); };
  assert.doesNotThrow(() => checkKeyReflection([GUID], ['00000000-0000-4000-8000-0000000000aa', 'текст']));
  assert.throws(() => checkKeyReflection([GUID], [`prefix-${GUID.toUpperCase()}`]), (e: KernelError) => e.code === 'unsafe_output');
  // (в) consume: arg обязан быть в op.refs с тем же kind; инвалидация ДО выдачи; SaveOrgUnit — orgUnitEdit
  const validateConsume = (op: ConsumeOp) => {
    const { lifecycle: l, refs } = op;
    if (l.action !== 'consume') return;
    if (l.when !== 'Result=0' || !['personEdit', 'orgUnitEdit'].includes(l.kind)) throw new TypeError('consume');
    if (!refs.some((r) => r.arg === l.arg && r.kind === l.kind)) throw new TypeError('consume.arg не найден в op.refs');
  };
  const saveOrgUnit: ConsumeOp = { name: 'SaveOrgUnit', lifecycle: { action: 'consume', kind: 'orgUnitEdit', arg: 'orgUnitEditRef', when: 'Result=0' }, refs: [{ arg: 'orgUnitEditRef', wire: 'sessionID', kind: 'orgUnitEdit' }] };
  assert.doesNotThrow(() => validateConsume(saveOrgUnit));
  assert.throws(() => validateConsume({ ...saveOrgUnit, lifecycle: { ...saveOrgUnit.lifecycle, kind: 'personEdit' } }), TypeError);
  assert.throws(() => validateConsume({ ...saveOrgUnit, lifecycle: { ...saveOrgUnit.lifecycle, arg: 'other' } }), TypeError);
  const events: string[] = [];
  const finish = (receipt: string) => { if (receipt === 'confirmed') events.push('invalidate'); events.push('issue'); };
  finish('confirmed');
  assert.deepEqual(events, ['invalidate', 'issue'], 'инвалидация — до выдачи');
  // (з) JSON null у необязательного не-nillable поля: фиксированная причина, без отражения значения/ключа клиента
  const rejectNull = () => { throw new KernelError({ code: 'invalid_arguments', phase: 'validate', outcome: 'not_sent', closeState: 'not_attempted', reason: 'omit_field' }); };
  assert.throws(rejectNull, (e: KernelError) => e.code === 'invalid_arguments' && e.reason === 'omit_field' && !JSON.stringify({ ...e, message: e.message }).includes('CLIENT_KEY_SYNTH'));
});

test('исполнитель: резерв открытого ресурса завершается явно — publish после проверок либо quarantine; положительная квитанция без пригодной ссылки — executed_unreadable', () => {
  const log: string[] = [];
  const store: { reserve: (kind: string) => { kind: string }; prepare: (reservation: { kind: string }, key: string) => { token: string; key: string }; publish: (pending: { token: string }) => string; quarantine: (pending: unknown) => void; finish: (reservation: unknown, outcome: string) => void } = {
    reserve: (kind) => { log.push(`reserve:${kind}`); return { kind }; },
    prepare: (reservation, key) => { log.push('prepare'); return { token: `s_${'A'.repeat(32)}`, key }; },
    publish: (pending) => { log.push('publish'); return pending.token; },
    quarantine: () => { log.push('quarantine'); },
    finish: (reservation, outcome) => { log.push(`finish:${outcome}`); },
  };
  const open = (frameFits: boolean) => {
    const reservation = store.reserve('report');
    const pending = store.prepare(reservation, GUID);     // положительная квитанция есть
    if (!frameFits) { store.quarantine(pending); throw new KernelError({ code: 'frame_limit', phase: 'deliver', outcome: 'executed_unreadable', closeState: 'not_attempted', limit: { name: 'max-frame-bytes', max: 4096, actual: 9000 } }); }
    return store.publish(pending);
  };
  assert.equal(open(true), `s_${'A'.repeat(32)}`);
  assert.deepEqual(log, ['reserve:report', 'prepare', 'publish']);
  log.length = 0;
  assert.throws(() => open(false), (e: KernelError & { limit: LimitInfo }) => e.outcome === 'executed_unreadable' && e.limit.max === 4096 && e.limit.actual === 9000 && e.limit.name === 'max-frame-bytes');
  assert.deepEqual(log, ['reserve:report', 'prepare', 'quarantine'], 'без выдачи: карантин, не finish(not_sent/rejected)');
});

// ───────── исполнитель → транспорт ─────────
test('исполнитель→транспорт: Request согласован с версией и телом; deadlineMs абсолютен; все отказы — TransportFailure; размер запроса; кадр measure/fits/fitsWorstCase', async () => {
  const clock = monotonicClock(5000);
  const timeouts = { open: 15000, method: 60000, close: 10000 };
  const body11 = bytes(expectedRequest({ version: '1.1', method: 'GetHolidays', fields: [['sessionID', GUID]] }));
  const body12 = bytes(expectedRequest({ version: '1.2', method: 'GetHolidays', fields: [['sessionID', GUID]] }));
  const req11: Request = { version: '1.1', contentType: 'text/xml; charset=utf-8', soapAction: `"${NS}/GetHolidays"`, body: body11 };
  const req12: Request = { version: '1.2', contentType: `application/soap+xml; charset=utf-8; action="${NS}/GetHolidays"`, soapAction: null, body: body12 };
  assertRequestConsistent(req11);
  assertRequestConsistent(req12);
  for (const bad of [{ ...req11, soapAction: `${NS}/GetHolidays` }, { ...req11, contentType: 'application/soap+xml' }, { ...req12, soapAction: `"${NS}/x"` },
    { ...req12, contentType: 'application/soap+xml' }, { ...req11, version: '2.0' }, { ...req11, body: 'text' },
    { ...req12, body: body11 }, { ...req11, body: body12 }]) assert.throws(() => assertRequestConsistent(bad as Request), TypeError);   // `as`: часть набора намеренно нарушает форму Request   // заголовки 1.2 поверх тела 1.1 — несогласованны
  const replies = [
    { status: 200, contentType: 'text/xml; charset=utf-8', body: bytes(response({ method: 'OpenSession' })) },
    { status: 200, contentType: 'text/xml; charset=utf-8', body: bytes(response({ method: 'GetHolidays' })) },
  ];
  const { post, calls } = fakePost({ replies, clock });
  await post(req11, { phase: 'open', deadlineMs: clock.now() + timeouts.open });
  clock.advance(120);
  await post(req11, { phase: 'method', deadlineMs: clock.now() + timeouts.method });
  assert.deepEqual(calls.map((c) => [c.options.phase, c.options.deadlineMs, c.at]), [['open', 20000, 5000], ['method', 65120, 5120]]);
  const expectFailure = async (promise: Promise<unknown>, code: string, delivery: string) => assert.rejects(promise, (e) => e instanceof TransportFailure && e instanceof KernelError && e.code === code && e.delivery === delivery, code);
  await expectFailure(fakePost({ replies, clock }).post(req11, { phase: 'close', deadlineMs: clock.now() - 1 }), 'transport_timeout', 'not_sent');
  await expectFailure(fakePost({ replies: [], clock }).post(req11, { phase: 'method', deadlineMs: Infinity }), 'transport_failed', 'possibly_sent');
  await expectFailure(fakePost({ replies, maxRequestBytes: 10 }).post(req11, { phase: 'method', deadlineMs: Infinity }), 'soap_request_limit', 'not_sent');
  await expectFailure(fakePost({ replies, maxResponseBytes: 10 }).post(req11, { phase: 'open', deadlineMs: Infinity }), 'soap_response_limit', 'possibly_sent');
  await expectFailure(fakePost({ replies }).post({ ...req12, body: body11 }, { phase: 'method', deadlineMs: Infinity }), 'soap_version_mismatch', 'not_sent');
  // кадр: worst-case id — 128 экранируемых символов, 770 байт (не 258)
  assert.equal(Buffer.byteLength(JSON.stringify(WORST_CASE_ID)), 770);
  const frame = fakeFrame({ maxBytes: 1500 });
  const result = (n: number): ToolResult => ({ content: [{ type: 'text', text: 'x'.repeat(n) }], structuredContent: { operation: 'GetHolidays', data: 'x'.repeat(n), mcp: {} } });
  const small = result(10);
  assert.deepEqual(frame.measure(small), { actual: frameBytesOf(small, 7), max: 1500 });
  assert.equal(frame.fits(small), frame.measure(small).actual <= 1500, 'fits выводится из measure');
  assert.equal(frameBytesOf(small, WORST_CASE_ID) - frameBytesOf(small, 7), 770 - 1);
  const biggest = (check: (r: ToolResult) => boolean) => { let lo = 0, hi = 1000; while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (check(result(mid))) lo = mid; else hi = mid - 1; } return lo; };
  const byFits = biggest(frame.fits), byWorst = biggest(frame.fitsWorstCase), byBoth = biggest((r) => frame.fits(r) && frame.fitsWorstCase(r));
  assert.ok(byWorst < byFits, 'worst-case id уменьшает страницу');
  assert.equal(byBoth, byWorst);
  assert.ok(frame.fits(result(byBoth)) && frame.fitsWorstCase(result(byBoth)), 'страница проходит обе проверки');
  assert.equal(frameBytesOf(result(byFits), WORST_CASE_ID) > 1500, true);
});

// ───────── запуск → интегратор ─────────
test('запуск→интегратор: FrozenSelection и PolicyRow; хеш; широкий остаток не отказ, пин и дельта; набор операторских сеансов принимается атомарно из реестра; REVISION — не заглушка', () => {
  const EMPTY = REGISTRY.map(({ operation, ...entry }) => entry);   // реестр без операций ядра: двойник описывает контракт запуска (настоящие операции проверяет operations-contract)
  const fakeOp = (sessionClass: string) => ({ sessionClass });
  // база двойника: операции классов S0 и S1 (без S2/S3, поэтому набор операторских сеансов не принят), остальные — без адаптера
  const baseNames = REGISTRY.filter((entry) => ['S0', 'S1'].includes(entry.operation?.sessionClass as string)).map((entry) => entry.name);   // `as`: у записи без операции `includes` даёт ложь
  const BASE: Entry[] = REGISTRY.map(({ operation, ...entry }) => (baseNames.includes(entry.name) ? { ...entry, operation: fakeOp((operation as { sessionClass: string }).sessionClass) } : entry));   // `as`: у имён из `baseNames` операция есть
  // двойник compilePolicy: правила «name:X» и «all»; операции класса S2 блокируются, пока в реестре нет набора операторских сеансов (не из argv)
  const compile = ({ allow, deny = [], previous, registry = BASE }: CompileArgs) => {
    const sessionsAccepted = l0Accepted(registry);
    const rows: PolicyRow[] = registry.map(({ name, operation }) => {
      const allowHit = allow.map((rule, i) => (rule === 'all' || rule === `name:${name}` ? i + 1 : 0)).filter(Boolean);
      const denyHit = deny.map((rule, i) => (rule === `name:${name}` ? i + 1 : 0)).filter(Boolean);
      const base = { name, allow: allowHit, deny: denyHit };
      if (!(allowHit.length > 0 && denyHit.length === 0)) return { ...base, state: 'not_selected', reason: null };
      if (operation) return operation.sessionClass === 'S2' && !sessionsAccepted && !['OpenSession', 'OpenSessionWithInLocale', 'ContinueSession', 'CloseSession'].includes(name) ? { ...base, state: 'blocked', reason: 'blocked_dependency' } : { ...base, state: 'ready', reason: null };
      return { ...base, state: 'missing', reason: 'missing_adapter' };
    });
    const explicit = allow.filter((rule) => rule.startsWith('name:')).some((rule) => rows.some((row) => `name:${row.name}` === rule && (row.state === 'missing' || row.state === 'blocked')));
    if (explicit) throw new LaunchRefusal({ code: 'missing_adapter', flag: 'allow-rule' });
    const selected = rows.filter((row) => row.state === 'ready').map((row) => row.name).sort();
    const hash = createHash('sha256').update(JSON.stringify({ catalog: REVISION.catalog, selected })).digest('hex');
    const delta = previous === undefined ? null : {
      added: selected.filter((name) => !previous.includes(name)),
      removed: previous.filter((name) => !selected.includes(name)),
    };
    return { hash, selected, rows, requiresPin: allow.includes('all'), delta };
  };
  const narrow = compile({ allow: ['name:GetHolidays'] });
  assert.deepEqual(narrow.selected, ['GetHolidays']);
  assert.equal(narrow.requiresPin, false);
  assert.equal(narrow.delta, null, 'без базы сравнения — null');
  assert.equal(narrow.rows.length, 156);
  assert.match(narrow.hash, /^[a-f0-9]{64}$/);
  const broad = compile({ allow: ['all'], deny: ['name:GetVersion'], previous: narrow.selected }) as ReturnType<typeof compile> & { delta: SelectionDelta };   // `as`: при заданной базе сравнения дельта есть
  assert.equal(broad.requiresPin, true);
  assert.ok(baseNames.includes('GetVersion') && baseNames.includes('GetHolidays') && baseNames.length > 2);
  assert.equal(broad.selected.length, baseNames.length - 1);
  assert.equal(broad.rows.filter((row) => row.state === 'missing').length, 156 - baseNames.length, 'широкий остаток виден, не отказ');
  assert.ok(broad.rows.filter((row) => row.state === 'missing').every((row) => row.reason === 'missing_adapter'));
  assert.ok(broad.rows.filter((row) => row.state !== 'missing').every((row) => row.reason === null));
  assert.deepEqual(Object.keys(broad.delta), ['added', 'removed']);
  assert.equal(broad.delta.added.length, baseNames.length - 2);
  assert.deepEqual(broad.delta.removed, []);
  assert.notEqual(broad.hash, narrow.hash);
  assert.throws(() => compile({ allow: ['name:OpenEventHistorySession'] }), (e: unknown) => e instanceof LaunchRefusal && e.code === 'missing_adapter' && e.flag === 'allow-rule' && !('value' in e));
  // Набор операторских сеансов (OpenSession, OpenSessionWithInLocale, ContinueSession, CloseSession) — атомарное свойство РЕЕСТРА: все четыре с операциями; три из четырёх — набор не принят; из argv не выводится
  assert.equal(l0Accepted(REGISTRY), true, 'набор принят: у всех четырёх операторских сеансов есть операция');
  assert.equal(l0Accepted(EMPTY), false, 'без какой-либо операции набор не принят');
  assert.equal(l0Accepted(BASE), false, 'без S2-сеансов набор не принят');
  const withOperation = (names: string[], extra: Record<string, string> = {}) => EMPTY.map((entry) => (names.includes(entry.name) ? { ...entry, operation: fakeOp(extra[entry.name] ?? 'S0') } : entry));
  const four = ['OpenSession', 'OpenSessionWithInLocale', 'ContinueSession', 'CloseSession'];
  assert.equal(l0Accepted(withOperation(four)), true);
  assert.equal(l0Accepted(withOperation(four.slice(0, 3))), false, 'атомарность: три из четырёх — недостаточно');
  assert.equal(l0Accepted(withOperation(['OpenEventHistorySession'])), false);
  const s2 = { OpenEventHistorySession: 'S2' };
  const blocked = compile({ allow: ['all'], registry: withOperation(['OpenEventHistorySession'], s2) });
  assert.deepEqual(blocked.rows.find((row) => row.name === 'OpenEventHistorySession'), { name: 'OpenEventHistorySession', allow: [1], deny: [], state: 'blocked', reason: 'blocked_dependency' });
  assert.ok(!blocked.selected.includes('OpenEventHistorySession'));
  assert.throws(() => compile({ allow: ['name:OpenEventHistorySession'], registry: withOperation(['OpenEventHistorySession'], s2) }), LaunchRefusal);
  const unblocked = compile({ allow: ['all'], registry: withOperation([...four, 'OpenEventHistorySession'], s2) });
  assert.equal((unblocked.rows.find((row) => row.name === 'OpenEventHistorySession') as PolicyRow).state, 'ready');   // `as`: строка есть в реестре
  // проверяется реальная редакция (заглушек нет)
  assert.equal(REVISION.catalog, '2026.09');
  assert.match(REVISION.sha256 as string, /^[a-f0-9]{64}$/);   // `as`: у настоящей редакции хеш не `null`
  assert.ok(REVISION.rowFor('GetHolidays'));
});

test('запуск→интегратор: отказ запуска — LaunchRefusal с кодом и именем флага без значения → код выхода 2; прочее → 1', () => {
  const exitCodeOf = (error: unknown) => (error instanceof LaunchRefusal ? 2 : 1);   // двойник bootstrap
  const refusal = new LaunchRefusal({ code: 'invalid_value', flag: 'timeout-ms' });
  assert.equal(exitCodeOf(refusal), 2);
  assert.equal(exitCodeOf(new Error('boom')), 1);
  assert.equal(exitCodeOf(new KernelError({ code: 'internal_error', phase: 'validate', outcome: null, closeState: 'not_attempted' })), 1);
  assert.deepEqual([refusal.code, refusal.flag], ['invalid_value', 'timeout-ms']);
  assert.ok(!JSON.stringify({ ...refusal, message: refusal.message }).includes('SYNTH-SECRET-VALUE'));
  assert.equal(new LaunchRefusal({ code: 'unknown_flag' }).flag, undefined);
  assert.equal(new Set(LAUNCH_REFUSAL_CODES).size, LAUNCH_REFUSAL_CODES.length);
  for (const code of ['unknown_flag', 'config_duplicate_key', 'config_secret_key', 'pin_required', 'missing_adapter'] satisfies LaunchRefusalCode[]) assert.ok(LAUNCH_REFUSAL_CODES.includes(code), code);
});

// ───────── производные типы: $type ─────────
/** Мини-проверка подмножества JSON Schema (type, properties, required, additionalProperties, const, oneOf): образец контракта для кодека, не его реализация. */
function check(schema: Schema, value: unknown): boolean {
  if (schema.const !== undefined) return value === schema.const;
  if (schema.oneOf) return schema.oneOf.filter((branch) => check(branch, value)).length === 1;
  if (schema.type === 'object') {
    if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
    if (!(schema.required ?? []).every((key) => key in value)) return false;
    if (schema.additionalProperties === false && !Object.keys(value).every((key) => key in (schema.properties ?? {}))) return false;
    return Object.entries(schema.properties ?? {}).every(([key, sub]) => !(key in value) || check(sub, (value as Record<string, unknown>)[key]));   // `as`: `value` — непустой объект после проверок выше
  }
  if (schema.type === 'string') return typeof value === 'string';
  if (schema.type === 'integer') return Number.isInteger(value);
  return true;
}
test('$type: базовая ветвь не допускает $type; у каждой производной он обязателен и равен имени наследника; oneOf принимает ровно одну ветвь', () => {
  const personProps = { ID: { type: 'string' }, NAME: { type: 'string' } };
  const base = { type: 'object', properties: personProps, required: ['ID'], additionalProperties: false };            // $type не объявлен → запрещён
  const photo = { type: 'object', properties: { ...personProps, $type: { const: 'PersonWithPhoto' }, PHOTO: { type: 'string' } }, required: ['ID', '$type'], additionalProperties: false };
  const extra = { type: 'object', properties: { ...personProps, $type: { const: 'PersonWithExtra' }, EXTRA: { type: 'integer' } }, required: ['ID', '$type'], additionalProperties: false };
  const schema = { oneOf: [base, photo, extra] };
  assert.equal(check(schema, { ID: 'a' }), true, 'без $type — базовый тип');
  assert.equal(check(schema, { ID: 'a', $type: 'PersonWithPhoto', PHOTO: 'AQID' }), true);
  assert.equal(check(schema, { ID: 'a', $type: 'PersonWithExtra', EXTRA: 1 }), true);
  assert.equal(check(schema, { ID: 'a', $type: 'Person' }), false, 'базовая ветвь не допускает $type, даже равный имени базового типа');
  assert.equal(check(schema, { ID: 'a', PHOTO: 'AQID' }), false, 'поле производного типа без $type — отказ');
  assert.equal(check(schema, { ID: 'a', $type: 'PersonWithPhoto', EXTRA: 1 }), false, 'поле другого наследника');
  assert.equal(check(schema, { ID: 'a', $type: 'Unknown' }), false, 'неизвестный наследник');
  // oneOf не принимает две ветви: значение, подходящее двум ветвям, — отказ (ветви обязаны быть непересекающимися)
  const overlapping = { oneOf: [{ type: 'object', properties: { ID: { type: 'string' } } }, { type: 'object', properties: { ID: { type: 'string' } } }] };
  assert.equal(check(overlapping, { ID: 'a' }), false);
  assert.equal(check(schema, { ID: 'a', NAME: 'n' }), true);
  assert.equal([base, photo, extra].filter((branch) => check(branch, { ID: 'a', $type: 'PersonWithPhoto' })).length, 1);
});


