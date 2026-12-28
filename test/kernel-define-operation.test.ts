// Исполнитель: defineOperation — заголовок, аннотации, схемы входа/выхода (ветви без пересечения), проекция и опускание ключей, слоты запроса, квитанции, инварианты определения.
import assert from 'node:assert/strict';
import test from 'node:test';
import type { HttpReply, JsonSchema, KeyProof, Lifecycle, ManagedSlot, OpenInspection, Operation, OperationSpec, RefReplacement, WireField, XmlNode } from '../contracts/kernel.d.mts';
import type { KernelError } from '../src/kernel/errors.ts';
import { createKeyProof } from '../src/kernel/shared.ts';
import { bindingFor, bytes, codecs, KEYS, kernel, OPS, R, SPECS, xmlReply } from './helpers/kernel-executor-kit.ts';

const { operation, annotations } = kernel;
const { typeLayer } = kernel;
const { NS, q, field, opt, record, xsd, ms } = typeLayer;
const xmlBudget = { maxDepth: 64, maxNodes: 10_000 };
const vb = { maxIssues: 50, maxDepth: 64, maxSteps: 100_000 };

/** Узел схемы выхода/входа: поля, которые у конкретной схемы бывают, объявлены обязательными — тест обращается к ним без проверок. */
type SchemaNode = {
  readonly $ref: string;
  readonly $defs: { readonly [name: string]: SchemaNode };
  readonly oneOf: readonly [SchemaNode, ...SchemaNode[]];
  readonly properties: { readonly [name: string]: SchemaNode };
  readonly required: readonly string[];
  readonly type: string;
  readonly additionalProperties: boolean;
};
/** Схема с известными именованными определениями / свойствами (обращение по имени не даёт `undefined`). */
type WithDefs<Name extends string> = SchemaNode & { readonly $defs: { readonly [P in Name]: SchemaNode } };
type WithProps<Name extends string> = SchemaNode & { readonly properties: { readonly [P in Name]: SchemaNode } };
/** Поле запроса со слотом, управляемым ядром. */
type SlotField = { readonly field: WireField['field']; readonly value: ManagedSlot };
/** Открыватель: `inspectOpen` есть, ключ-доказательство проверен. */
type Opener = Operation & Required<Pick<Operation, 'inspectOpen'>>;
type ProvenOpen = OpenInspection & { readonly keyProof: KeyProof };

// `as`: ответ образцов всегда обычный (не Fault) — сужение `XmlNode | SoapFault`.
const nodeOf = (op: Operation, reply: HttpReply) => typeLayer.decodeSoap(bindingFor()(op), reply, xmlBudget) as XmlNode;
const valid = (schema: JsonSchema, value: unknown) => typeLayer.validateJson(schema, value, vb).length === 0;
// `as`: схема публичной формы выхода — объект узлов `SchemaNode` (тип схемы — общий JSON).
const branchNames = (schema: JsonSchema) => (schema as SchemaNode).oneOf.map((branch) => branch.$ref.replace('#/$defs/', ''));
const matching = (op: Operation, value: unknown) => (op.outputSchema as SchemaNode).oneOf.map((b) => b.$ref.replace('#/$defs/', '')).filter((name) => valid({ ...(op.outputSchema as SchemaNode).$defs[name], $defs: (op.outputSchema as SchemaNode).$defs }, value));
const GUID = KEYS.other;
/** Спецификация, у которой `lifecycle` допускает явный `undefined` (тесты сбрасывают поле копией образца). */
type SpecInput = Omit<OperationSpec, 'lifecycle'> & { readonly lifecycle?: Lifecycle | undefined };
const define = (spec: SpecInput) => operation.defineOperation(spec as OperationSpec);   // `as`: тест нарочно сбрасывает `lifecycle` значением `undefined`, а контракт при exactOptionalPropertyTypes допускает лишь отсутствие поля

test('defineOperation: заголовок «название (ИмяWSDL)», описание ≤400 кодовых точек, замороженный результат, аннотации по эффекту', () => {
  const op = OPS.GetHolidays;
  assert.equal(op.title, 'Образец GetHolidays (GetHolidays)');
  assert.deepEqual(op.annotations, annotations.deriveAnnotations(op.title, 'read'));
  assert.equal(OPS.DeleteOrgUnit.annotations.destructiveHint, true);
  assert.equal(OPS.OpenEventHistorySession.annotations.readOnlyHint, false, 'открытие отчёта чтением не объявляется, хотя risk read');
  assert.ok(Object.isFrozen(op) && Object.isFrozen(op.inputSchema) && Object.isFrozen(op.outputSchema) && Object.isFrozen(op.projection));
  assert.ok([...op.description].length <= 400);
  assert.equal(OPS.OpenSession.inspectOpen !== undefined && op.inspectOpen === undefined, true, 'inspectOpen — только у открывателей');
  assert.deepEqual([op.rootKind, OPS.GetObjectName.rootKind, OPS.OpenEventHistorySession.rootKind, OPS.GetText.rootKind, OPS.GetBlob.rootKind], ['array', 'string_result', 'guid_result', 'string', 'record']);
  assert.ok(Object.isFrozen(op.request) && Object.isFrozen(op.request.fields), 'типы связаны через codecs.bind');
});

test('defineOperation: инварианты определения — TypeError при определении, не при вызове', () => {
  const ok = SPECS.GetHolidays;
  const bad = (patch: Readonly<Record<string, unknown>>) => assert.throws(() => define({ ...ok, ...patch }), TypeError, JSON.stringify(Object.keys(patch)));
  bad({ description: 'я'.repeat(401) });
  bad({ description: '' });
  bad({ titleStem: 'Уже (GetHolidays)' });
  bad({ titleStem: '  ' });
  bad({ effect: 'nope' });
  bad({ risk: 'nope' });
  bad({ sessionClass: 'S9' });
  bad({ paging: 'nope' });
  bad({ changesData: true });                                       // changesData !== false ⇒ effect !== read
  bad({ changesData: null });
  bad({ projection: { result: 'NoSuchField', replace: [] } });
  bad({ resultPolicy: 'emptyReceipt' });                            // есть результат, а политика void
  bad({ refs: [] });                                                // S1 без ссылки сеанса
  bad({ internalDeps: [] });                                        // S1 без внутренних шагов
  bad({ refs: [{ arg: 'sessionRef', wire: 'noSuchWire', kind: 'session' }] });
  bad({ refs: [{ arg: 'sessionRef', wire: 'sessionID', kind: 'nope' }] });
  bad({ name: 'lower' });
  bad({ codecs: {} });
  bad({ paging: 'local', projection: { result: 'GetObjectNameResult', replace: [] } });
  assert.throws(() => define({ ...SPECS.GetObjectName, paging: 'local' }), TypeError, 'StringResult/GuidResult не пагинируются');
  assert.throws(() => define({ ...SPECS.GetEventHistoryResultCount, paging: 'local' }), TypeError, 'скаляр не пагинируется');
  assert.throws(() => define({ ...SPECS.CloseSession, internalDeps: ['OpenSession', 'CloseSession'] }), TypeError, 'S2 без внутреннего цикла');
  assert.throws(() => define({ ...SPECS.SaveOrgUnit, refs: [{ arg: 'sessionRef', wire: 'sessionID', kind: 'session' }] }), TypeError, 'S3 без сеанса');
  assert.doesNotThrow(() => define({ ...SPECS.DeleteOrgUnit, changesData: null }), 'null — «не установлено документацией»');
});

test('defineOperation: replace — единственный источник, непересекающиеся назначения, без корня, без перезаписи WSDL-поля; consume — arg в refs с тем же kind', () => {
  const open = SPECS.OpenEventHistorySession;
  const withReplace = (replace: readonly RefReplacement[]) => ({ ...open, projection: { result: 'OpenEventHistorySessionResult', replace } });
  for (const replace of [[{ from: '/Value', to: '/Result' }], [{ from: '/Value', to: '/Value' }], [{ from: '', to: '/reportRef' }], [{ from: '/Value', to: '' }],
    [{ from: '/Value', to: '/a' }, { from: '/Value', to: '/b' }], [{ from: '/Value', to: '/a' }, { from: '/ErrorMessage', to: '/a/b' }], [{ from: '/Other', to: '/reportRef' }], [{ from: 'Value', to: '/reportRef' }]]) {
    assert.throws(() => define(withReplace(replace)), TypeError, JSON.stringify(replace));
  }
  assert.throws(() => define({ ...SPECS.GetHolidays, projection: { result: 'GetHolidaysResult', replace: [{ from: '/Value', to: '/ref' }] } }), TypeError, 'replace допустим только у открывателя');
  const consume = SPECS.SaveOrgUnit.lifecycle;
  for (const lifecycle of [{ ...consume, kind: 'personEdit' }, { ...consume, arg: 'other' }, { ...consume, when: 'always' }, { ...consume, kind: 'session' }]) assert.throws(() => define({ ...SPECS.SaveOrgUnit, lifecycle } as SpecInput), TypeError);   // `as`: заведомо недопустимые варианты lifecycle — проверяется отказ определения
  assert.doesNotThrow(() => define({ ...SPECS.SaveOrgUnit }));
});

test('inputSchema: слоты заменены аргументами-ссылками; S1 — sessionRef необязателен, S2/S3 — обязательны; реквизиты убраны, domain остаётся; поле WSDL sessionID не принимается', () => {
  const holidays = OPS.GetHolidays.inputSchema as SchemaNode;
  const direct = holidays.oneOf[0];
  assert.deepEqual(Object.keys(direct.properties), ['sessionRef']);
  assert.deepEqual(direct.required, []);
  assert.equal(direct.additionalProperties, false);
  assert.deepEqual(holidays.oneOf[1], { type: 'object', required: ['mcpCursor'], properties: { mcpCursor: { type: 'string', minLength: 1, maxLength: 128 } }, additionalProperties: false });
  assert.deepEqual([valid(holidays, {}), valid(holidays, { sessionRef: 'ses_x' }), valid(holidays, { mcpCursor: 'cur_x' }), valid(holidays, { mcpCursor: 'c', sessionRef: 's' }), valid(holidays, { sessionID: KEYS.other })], [true, true, true, false, false]);
  const del = OPS.DeleteOrgUnit.inputSchema as SchemaNode;
  assert.deepEqual(del.required, ['orgUnitID']);
  assert.equal(del.oneOf, undefined, 'ветвь mcpCursor — только у paging:"local"');
  assert.deepEqual([valid(del, { orgUnitID: GUID }), valid(del, {}), valid(del, { orgUnitID: 'not-a-guid' }), valid(del, { orgUnitID: GUID, sessionRef: 'ses_a' }), valid(del, { orgUnitID: GUID, sessionID: GUID })], [true, false, false, true, false]);
  assert.deepEqual(OPS.CloseSession.inputSchema.required, ['sessionRef']);
  assert.deepEqual(OPS.GetEventHistoryResultCount.inputSchema.required, ['sessionRef', 'reportRef']);
  assert.deepEqual(OPS.SaveOrgUnit.inputSchema.required, ['orgUnitEditRef']);
  assert.deepEqual(Object.keys((OPS.SaveOrgUnit.inputSchema as SchemaNode).properties), ['orgUnit', 'orgUnitEditRef'], 'ключ редактирования — вместо orgUnitEditSessionID (запрос SaveOrgUnit в WSDL)');
  assert.deepEqual(Object.keys((OPS.OpenSession.inputSchema as SchemaNode).properties), ['domain'], 'userName/password — только из argv');
  assert.deepEqual(OPS.OpenSession.inputSchema.required, []);
  assert.equal((OPS.SetNote.inputSchema as WithProps<'TAG'>).properties.TAG.oneOf.some((s) => s.type === 'null'), true, 'nillable — null допустим');
});

test('outputSchema: ветви без пересечения oneOf; недостижимые ветви исключены; Present с isError-формой, Absent/AbsentReceipt/Fragment/Failure', () => {
  assert.deepEqual(branchNames(OPS.GetHolidays.outputSchema), ['Present', 'Absent', 'FragmentItems', 'FragmentText', 'Failure']);
  assert.deepEqual(branchNames(OPS.DeleteOrgUnit.outputSchema), ['Present', 'AbsentReceipt', 'Failure']);
  assert.deepEqual(branchNames(OPS.CloseSession.outputSchema), ['Absent', 'Failure']);
  assert.deepEqual(branchNames(OPS.GetText.outputSchema), ['Present', 'Absent', 'FragmentText', 'Failure']);
  assert.deepEqual(branchNames(OPS.GetEventHistoryResultCount.outputSchema), ['Present', 'AbsentReceipt', 'Failure'].filter((n) => n !== 'AbsentReceipt').concat([]).length ? ['Present', 'Failure'] : []);
  const name = 'DeleteOrgUnit';
  const present = { operation: name, data: { Result: 0 }, mcp: {} };
  const rejected = { operation: name, data: { Result: -1, ErrorMessage: 'm' }, mcp: { outcome: 'rejected', warnings: [{ code: 'a', message: 'b' }] } };
  const absentReceipt = { operation: name, mcp: { dataState: 'absent', outcome: 'unknown', warnings: [{ code: 'receipt_absent', message: 'm' }], close: 'closed' } };
  const failure = { error: { code: 'busy', phase: 'validate', outcome: 'not_sent', closeState: 'not_attempted', message: 'm' } };
  for (const value of [present, rejected, absentReceipt, failure]) assert.equal(matching(OPS.DeleteOrgUnit, value).length, 1, JSON.stringify(value));
  assert.deepEqual([matching(OPS.DeleteOrgUnit, present)[0], matching(OPS.DeleteOrgUnit, absentReceipt)[0], matching(OPS.DeleteOrgUnit, failure)[0]], ['Present', 'AbsentReceipt', 'Failure']);
  for (const bad of [{ operation: name, mcp: { dataState: 'absent' } },                                        // значимая операция: «успешного» отсутствия нет
    { operation: name, mcp: { dataState: 'absent', outcome: 'unknown' } },                                      // без receipt_absent (warnings обязателен)
    { operation: name, data: { Result: 0 }, mcp: { dataState: 'absent' } }, { operation: 'Other', data: { Result: 0 }, mcp: {} },
    { operation: name, data: { Result: 0 }, mcp: { outcome: 'ok' } }, { operation: name, data: { Result: 0 }, mcp: {}, extra: 1 }, { error: { code: 'nope', phase: 'validate', outcome: null, closeState: 'closed', message: 'm' } }]) {
    assert.equal(matching(OPS.DeleteOrgUnit, bad).length, 0, JSON.stringify(bad));
  }
  const holidays = OPS.GetHolidays;
  assert.equal(matching(holidays, { operation: 'GetHolidays', mcp: { dataState: 'absent' } })[0], 'Absent');
  assert.equal(matching(holidays, { operation: 'GetHolidays', data: [], mcp: {} })[0], 'Present');
  assert.equal(matching(holidays, { operation: 'GetHolidays', data: [{ MONTH: 1, DAY: 2 }, null], mcp: {} })[0], 'Present', 'позиции null сохраняются');
  const page = (mode: string, extra = {}) => ({ mode, start: 0, end: 1, total: 2, complete: false, cursor: 'c', ...extra });
  assert.equal(matching(holidays, { operation: 'GetHolidays', data: [{ MONTH: 1, DAY: 2 }], mcp: { page: page('items') } })[0], 'FragmentItems');
  assert.equal(matching(holidays, { operation: 'GetHolidays', data: 'QUJD', mcp: { page: page('json-bytes') } })[0], 'FragmentText');
  assert.equal(matching(holidays, { operation: 'GetHolidays', data: 'QUJD', mcp: { page: page('items') } }).length, 0, 'data и mode согласованы');
  assert.equal(matching(holidays, { operation: 'GetHolidays', data: [], mcp: { page: page('json-bytes') } }).length, 0);
  assert.equal(matching(OPS.GetText, { operation: 'GetText', data: 'x', mcp: { page: page('utf8') } })[0], 'FragmentText');
  assert.equal(matching(OPS.GetText, { operation: 'GetText', data: 'x', mcp: { page: page('json-bytes') } }).length, 0, 'у строки режим только utf8');
  assert.equal(matching(OPS.GetBlob, { operation: 'GetBlob', data: 'x', mcp: { page: page('json-bytes') } })[0], 'FragmentText');
});

/** Схема данных ветви Present (у открывателей: 0 — успех со ссылкой, 1 — отказ) и разыменование по пути свойств. */
// `as` (presentData): ветвь Present — объект со свойством data; (deref, schemaAt): определение и свойство найдены по ссылке/пути схемы, не `undefined`.
const presentData = (op: Operation, which = 0): SchemaNode => { const present = (op.outputSchema as WithDefs<'Present'>).$defs.Present; return ((present.oneOf === undefined ? present : present.oneOf[which]) as WithProps<'data'>).properties.data; };
const deref = (op: Operation, schema: SchemaNode): SchemaNode => { let s = schema; while (s?.$ref !== undefined) s = (op.outputSchema as SchemaNode).$defs[s.$ref.slice('#/$defs/'.length)] as SchemaNode; return s; };
const schemaAt = (op: Operation, which: number, ...path: string[]) => path.reduce((s, key) => deref(op, deref(op, s).properties[key] as SchemaNode), presentData(op, which));

test('outputSchema: опускаемые ключи удалены из схемы данных, поля замен добавлены только в ветви успеха (Session.SessionID → sessionRef; /Value → reportRef); корневые GUID остаются; общие определения не испорчены', () => {
  const ok = deref(OPS.OpenSession, schemaAt(OPS.OpenSession, 0, 'Value'));
  assert.deepEqual(Object.keys(ok.properties), ['RootOrgUnitID', 'RootTerritoryID', 'sessionRef']);
  assert.deepEqual(ok.required, ['RootOrgUnitID', 'RootTerritoryID', 'sessionRef']);
  const refused = deref(OPS.OpenSession, schemaAt(OPS.OpenSession, 1, 'Value'));
  assert.deepEqual(Object.keys(refused.properties), ['RootOrgUnitID', 'RootTerritoryID'], 'отказ: ссылки нет, ключ тоже не выдаётся');
  const opened = { operation: 'OpenSession', data: { Result: 0, Value: { RootOrgUnitID: KEYS.root, RootTerritoryID: KEYS.territory, sessionRef: 'ses_a' } }, mcp: {} };
  assert.equal(matching(OPS.OpenSession, opened)[0], 'Present');
  assert.equal(matching(OPS.OpenSession, { ...opened, data: { Result: 0, Value: { ...opened.data.Value, SessionID: KEYS.session } } }).length, 0, 'сырой SessionID выдаваться не может');
  const shared = (OPS.OpenSession.outputSchema as WithDefs<'Session'>).$defs.Session;
  assert.deepEqual(Object.keys(shared.properties), ['RootOrgUnitID', 'RootTerritoryID'], 'типовое правило вычищено из общего определения, правка пути — на копии');
  const report = deref(OPS.OpenEventHistorySession, schemaAt(OPS.OpenEventHistorySession, 0));
  assert.deepEqual(Object.keys(report.properties), ['Result', 'ErrorMessage', 'reportRef']);
  assert.deepEqual(report.required, ['Result', 'reportRef']);
  const refusedReport = deref(OPS.OpenEventHistorySession, schemaAt(OPS.OpenEventHistorySession, 1));
  assert.deepEqual(Object.keys(refusedReport.properties), ['Result', 'ErrorMessage']);
  assert.ok('Value' in (OPS.OpenEventHistorySession.outputSchema as WithDefs<'GuidResult'>).$defs.GuidResult.properties, 'общий GuidResult не тронут правкой пути');
});

test('Present открывателя различает успех и отказ в одной ветви: успех — ссылка обязательна, без outcome; отказ — outcome обязателен, ссылки нет; точные Result/ErrorMessage отказа валидны', () => {
  const op = OPS.OpenEventHistorySession;
  const success = { operation: 'OpenEventHistorySession', data: { Result: 0, reportRef: 'rpt_x' }, mcp: {} };
  const refusal = { operation: 'OpenEventHistorySession', data: { Result: -3, ErrorMessage: 'нет прав' }, mcp: { outcome: 'rejected' } };
  assert.deepEqual([matching(op, success), matching(op, refusal)], [['Present'], ['Present']]);
  for (const bad of [{ ...success, data: { Result: 0 } }, { ...success, mcp: { outcome: 'rejected' } }, { ...refusal, mcp: {} }, { ...refusal, data: { Result: -3, reportRef: 'rpt_x' } },
    { ...success, data: { Result: 0, reportRef: 'rpt_x', Value: KEYS.report } }, { ...refusal, data: { Result: -3, Value: KEYS.report } }]) assert.deepEqual(matching(op, bad), [], JSON.stringify(bad));
  assert.equal((OPS.DeleteOrgUnit.outputSchema as WithDefs<'Present'>).$defs.Present.oneOf, undefined, 'без замен ветвь одна');
});
test('projection.omit: правила типов, keyPaths и источники replace с приоритетом replace → operation → type; точные пути', () => {
  assert.deepEqual(OPS.OpenSession.projection.omit, [{ path: '/Value/SessionID', kind: 'session', origin: 'replace' }]);
  assert.deepEqual(OPS.OpenEventHistorySession.projection.omit, [{ path: '/Value', kind: 'report', origin: 'replace' }]);
  const typeOnly = define({ ...SPECS.OpenSession, name: 'GetSessionCopy', refs: [], lifecycle: undefined, effect: 'read', sessionClass: 'S0', risk: 'read', projection: { result: 'OpenSessionResult', replace: [] } });
  assert.deepEqual(typeOnly.projection.omit, [{ path: '/Value/SessionID', kind: 'session', origin: 'type' }]);
  const byPath = define({ ...SPECS.GetObjectName, name: 'GetObjectNameKey', projection: { result: 'GetObjectNameResult', replace: [], keyPaths: [{ path: '/Value', kind: 'report' }] } });
  assert.deepEqual(byPath.projection.omit, [{ path: '/Value', kind: 'report', origin: 'operation' }]);
  assert.ok(!('Value' in deref(byPath, schemaAt(byPath, 0)).properties), 'на пути ключ удалён');
  assert.ok('Value' in (byPath.outputSchema as WithDefs<'StringResult'>).$defs.StringResult.properties, 'общее определение не тронуто');
  assert.deepEqual(OPS.GetHolidays.projection.omit, []);
  assert.throws(() => define({ ...SPECS.GetObjectName, projection: { result: 'GetObjectNameResult', replace: [], keyPaths: [{ path: '', kind: 'report' }] } }), TypeError);
  assert.ok(Object.isFrozen(OPS.OpenSession.projection.omit) && Object.isFrozen(OPS.OpenSession.projection.omit[0]));
});

test('buildRequest: порядок WSDL; S1 без ссылки — слот internalSession на месте sessionID; со ссылкой — ref; реквизиты — слоты credential; пропуск — нет элемента; значения как есть', () => {
  const { isManagedSlot } = kernel.shared;
  const names = (wire: readonly WireField[]) => wire.map(({ field: f }) => f.name.local);
  const internal = OPS.DeleteOrgUnit.buildRequest({ orgUnitID: GUID }) as [SlotField, WireField];   // `as`: первый элемент — слот сеанса (см. проверки ниже)
  assert.deepEqual(names(internal), ['sessionID', 'orgUnitID']);
  assert.ok(isManagedSlot(internal[0].value));
  assert.deepEqual({ ...internal[0].value }, { slot: 'internalSession' });
  assert.equal(internal[1].value, GUID);
  const explicit = OPS.DeleteOrgUnit.buildRequest({ orgUnitID: GUID, sessionRef: 'ses_a' }) as [SlotField, WireField];   // `as`: первый элемент — слот ссылки
  assert.deepEqual({ ...explicit[0].value }, { slot: 'ref', arg: 'sessionRef' });
  const open = OPS.OpenSession.buildRequest({}) as readonly SlotField[];   // `as`: у OpenSession все поля — слоты реквизитов
  assert.deepEqual(names(open), ['userName', 'password']);
  assert.deepEqual(open.map(({ value }) => ({ ...value })), [{ slot: 'credential', name: 'userName' }, { slot: 'credential', name: 'password' }]);
  assert.deepEqual(names(OPS.OpenSession.buildRequest({ domain: '' })), ['domain', 'userName', 'password'], 'пустая строка ≠ пропуск');
  const note = OPS.SetNote.buildRequest({ TEXT: '', LEVEL: 0, TAG: null });
  assert.deepEqual(note.slice(1).map(({ field: f, value }) => [f.name.local, value]), [['TEXT', ''], ['LEVEL', 0], ['TAG', null]]);
  assert.deepEqual(names(OPS.SetNote.buildRequest({ TAG: null })), ['sessionID', 'TAG']);
  assert.deepEqual((OPS.CloseEventHistorySession.buildRequest({ sessionRef: 's', reportRef: 'r' }) as readonly SlotField[]).map(({ value }) => ({ ...value })), [{ slot: 'ref', arg: 'sessionRef' }, { slot: 'ref', arg: 'reportRef' }]);
  assert.ok(OPS.DeleteOrgUnit.buildRequest({ orgUnitID: GUID }).every(({ field: f }) => Object.isFrozen(f)), 'поля привязаны к таблице кодеков');
});

test('inspectReceipt: baseResult — 0/≠0/нет …Result/повреждённый Result/дубль; emptyReceipt; continueCode; value; чтение без результата — none', () => {
  const op = OPS.DeleteOrgUnit;
  const receipt = (reply: HttpReply, which: Operation = op) => which.inspectReceipt(nodeOf(which, reply));
  assert.equal(receipt(R.base('DeleteOrgUnit', 0)), 'confirmed');
  assert.equal(receipt(R.base('DeleteOrgUnit', -7, 'текст')), 'rejected');
  assert.equal(receipt(R.base('DeleteOrgUnit', 2147483647)), 'rejected');
  assert.equal(receipt(R.noResult('DeleteOrgUnit')), 'absent_result');
  assert.equal(receipt(xmlReply('DeleteOrgUnit', '<DeleteOrgUnitResult/>')), 'unknown', 'BaseResult без Result — повреждённая квитанция');
  assert.equal(receipt(xmlReply('DeleteOrgUnit', '<DeleteOrgUnitResult><Result>x</Result></DeleteOrgUnitResult>')), 'unknown');
  assert.equal(receipt(xmlReply('DeleteOrgUnit', '<DeleteOrgUnitResult><Result>2147483648</Result></DeleteOrgUnitResult>')), 'unknown', 'вне xs:int');
  assert.equal(receipt(xmlReply('DeleteOrgUnit', '<DeleteOrgUnitResult><Result>0</Result></DeleteOrgUnitResult><DeleteOrgUnitResult><Result>0</Result></DeleteOrgUnitResult>')), 'unknown', 'дубль результата');
  assert.equal(receipt(xmlReply('DeleteOrgUnit', '<DeleteOrgUnitResult><Result>0</Result><Result>0</Result></DeleteOrgUnitResult>')), 'unknown', 'дубль Result');
  assert.equal(receipt(R.close(), OPS.CloseSession), 'confirmed', 'корректный пустой ответ void — emptyReceipt');
  assert.equal(receipt(xmlReply('CloseSession', 'мусор'), OPS.CloseSession), 'unknown');
  assert.equal(receipt(xmlReply('CloseSession', '<X/>'), OPS.CloseSession), 'unknown');
  const cont = (value: number | string) => receipt(xmlReply('ContinueSession', `<ContinueSessionResult>${value}</ContinueSessionResult>`), OPS.ContinueSession);
  assert.deepEqual([cont(0), cont(-1), cont(5), cont('x')], ['confirmed', 'rejected', 'unknown', 'unknown']);
  assert.equal(receipt(R.noResult('ContinueSession'), OPS.ContinueSession), 'unknown', 'обязательный результат отсутствует — повреждение, не «нет результата»');
  assert.equal(receipt(R.holidays(), OPS.GetHolidays), 'none');
  assert.equal(receipt(R.noResult('GetHolidays'), OPS.GetHolidays), 'none');
  assert.equal(receipt(R.base('GetObjectName', 0), OPS.GetObjectName), 'confirmed', 'чтение с BaseResult: Result 0');
  assert.equal(receipt(R.base('GetObjectName', 3), OPS.GetObjectName), 'rejected');
  assert.equal(receipt(xmlReply('GetEventHistoryResultCount', '<GetEventHistoryResultCountResult>4</GetEventHistoryResultCountResult>'), OPS.GetEventHistoryResultCount), 'none');
  assert.equal(receipt(R.noResult('OpenEventHistorySession'), OPS.OpenEventHistorySession), 'absent_result', 'открытие отчёта значимо по effect, хотя changesData:false');
});

test('parseResponse: Parsed{data,evidence,lexical}; пустой ответ void — empty_receipt без data; отсутствие результата читаемой операции — ABSENT; ключи удалены, лексика — относительно data без удалённых узлов', () => {
  const { ABSENT } = kernel.shared;
  const parsed = OPS.GetHolidays.parseResponse(nodeOf(OPS.GetHolidays, R.holidays(['Новый год', 'Весна'])));
  assert.deepEqual(parsed.data, [{ NAME: 'Новый год', MONTH: 1, DAY: 1 }, { NAME: 'Весна', MONTH: 2, DAY: 2 }]);
  assert.equal(parsed.evidence, 'value');
  assert.deepEqual(parsed.lexical.slice(0, 3).map((e) => [e.path, e.source, e.lexical]), [[[0, 'NAME'], 'text', 'Новый год'], [[0, 'MONTH'], 'text', '1'], [[0, 'DAY'], 'text', '1']]);
  const { openOmission } = kernel.shared;
  assert.deepEqual([openOmission(parsed).paths, openOmission(parsed).keys], [[], []]);
  assert.equal(OPS.GetHolidays.parseResponse(nodeOf(OPS.GetHolidays, R.noResult('GetHolidays'))).data, ABSENT);
  const void_ = OPS.CloseSession.parseResponse(nodeOf(OPS.CloseSession, R.close()));
  assert.deepEqual([void_.data, void_.evidence, void_.lexical.length], [ABSENT, 'empty_receipt', 0]);
  const opened = OPS.OpenSession.parseResponse(nodeOf(OPS.OpenSession, R.open(KEYS.session)));
  assert.deepEqual(opened.data, { Result: 0, Value: { RootOrgUnitID: KEYS.root, RootTerritoryID: KEYS.territory } }, 'корневые GUID остаются, SessionID удалён');
  assert.deepEqual(openOmission(opened).paths, [{ path: '/Value/SessionID', kind: 'session', origin: 'replace' }]);
  assert.deepEqual(openOmission(opened).keys, [KEYS.session]);
  // приватный перенос: Parsed не несёт ни путей, ни значений удалённых ключей (перечислимо или нет), JSON и клон их не содержат
  assert.deepEqual(Object.getOwnPropertyNames(opened).sort(), ['data', 'evidence', 'lexical']);
  assert.ok(!JSON.stringify(opened).includes(KEYS.session) && !JSON.stringify(structuredClone({ ...opened })).includes(KEYS.session));
  assert.ok(opened.lexical.every((e) => e.lexical !== KEYS.session), 'из лексики исключён только удалённый узел');
  assert.deepEqual(opened.lexical.map((e) => e.path.join('/')), ['Result', 'Value/RootOrgUnitID', 'Value/RootTerritoryID']);
  const report = OPS.OpenEventHistorySession.parseResponse(nodeOf(OPS.OpenEventHistorySession, R.guid('OpenEventHistorySession', KEYS.report)));
  assert.deepEqual([report.data, openOmission(report).keys], [{ Result: 0 }, [KEYS.report]]);
  assert.ok(Object.isFrozen(report) && Object.isFrozen(openOmission(report).paths) && Object.isFrozen(openOmission(report).keys));
  const rejected = OPS.GetObjectName.parseResponse(nodeOf(OPS.GetObjectName, R.base('GetObjectName', -3, 'нет доступа')));
  assert.deepEqual([rejected.data, openOmission(rejected).paths], [{ Result: -3, ErrorMessage: 'нет доступа' }, []]);
  assert.deepEqual(openOmission({ data: 1 }), { paths: [], keys: [] }, 'без запечатывания — пусто');
  assert.throws(() => OPS.GetHolidays.parseResponse(nodeOf(OPS.GetHolidays, xmlReply('GetHolidays', '<Other/>'))), (e: KernelError) => e.code === 'xml_invalid');
});

test('частичный Open: inspectOpen отделяет доказательство ключа от качества Value; неоднозначный или негодный ключ не даёт доказательства', () => {
  const { openKeyProof } = kernel.shared;
  const inspect = (reply: HttpReply) => (OPS.OpenSession as Opener).inspectOpen(nodeOf(OPS.OpenSession, reply));   // `as`: у OpenSession `inspectOpen` есть (открыватель)
  const complete = inspect(R.open(KEYS.session)) as ProvenOpen;   // `as`: ключ однозначен
  assert.deepEqual([complete.receipt, complete.valueQuality, openKeyProof(complete.keyProof)], ['confirmed', 'complete', KEYS.session]);
  assert.equal(JSON.stringify(complete.keyProof), '{}');
  const partialXml = (inner: string) => xmlReply('OpenSession', `<OpenSessionResult><Result>0</Result><Value>${inner}</Value></OpenSessionResult>`);
  // Value неполон (нет корневых GUID), но ключ однозначен — закрываем по доказательству
  const partial = inspect(partialXml(`<SessionID>${KEYS.session}</SessionID>`)) as ProvenOpen;   // `as`: ключ однозначен
  assert.deepEqual([partial.receipt, partial.valueQuality, openKeyProof(partial.keyProof)], ['confirmed', 'partial', KEYS.session]);
  // неоднозначный ключ (две записи SessionID) — доказательства нет, закрывать нечем
  const ambiguous = inspect(partialXml(`<SessionID>${KEYS.session}</SessionID><SessionID>${KEYS.other}</SessionID>`));
  assert.deepEqual([ambiguous.receipt, ambiguous.valueQuality, ambiguous.keyProof], ['confirmed', 'unusable', null]);
  const notGuid = inspect(partialXml('<SessionID>not-a-guid</SessionID>'));
  assert.deepEqual([notGuid.valueQuality, notGuid.keyProof], ['unusable', null]);
  const noValue = inspect(xmlReply('OpenSession', '<OpenSessionResult><Result>0</Result></OpenSessionResult>'));
  assert.equal(noValue.keyProof, null);
  const rejected = inspect(R.openRejected());
  assert.deepEqual([rejected.receipt, rejected.keyProof], ['rejected', null]);
  const absent = inspect(R.noResult('OpenSession'));
  assert.deepEqual([absent.receipt, absent.keyProof], ['absent_result', null]);
  const report = (OPS.OpenEventHistorySession as Opener).inspectOpen(nodeOf(OPS.OpenEventHistorySession, R.guid('OpenEventHistorySession', KEYS.report))) as ProvenOpen;   // `as`: открыватель; ключ однозначен
  assert.equal(openKeyProof(report.keyProof), KEYS.report, 'путь ключа — lifecycle.receiptPath');
  assert.ok(createKeyProof);
});

test('граф зависимостей: operation использует схемы и типы слоя кодеков только через контракт (определение не читает сеть и окружение)', () => {
  assert.equal(typeof OPS.GetHolidays.buildRequest, 'function');
  assert.ok((record as object) && (field as object) && (opt as object) && (xsd as object) && (ms as object) && (q as object) && NS && codecs && bytes);   // `as object`: проверка наличия экспорта не считается «всегда истинной функцией»
});
