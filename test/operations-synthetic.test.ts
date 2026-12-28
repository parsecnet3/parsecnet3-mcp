// Тиражируемость образца: общие проверки (test/helpers/contract-checks.ts, op-cycles.ts) выполнены над ТЕСТОВЫМ реестром с синтетическими операциями всех классов —
// S1-запись с BaseResult и с GuidResult, массив скаляров, S2 скаляр, открыватель и закрыватель S2, S3, операция вне PDF — и НЕ падают ложно; дефектные операции они ловят.
// Реестр не публикуется и построен на ИСТОРИЧЕСКОЙ ФИКСИРОВАННОЙ БАЗЕ (BASE_REGISTRY: записи без какого-либо `operation`), поэтому не зависит от того, какие реальные операции опубликованы сейчас или позже, в том
// числе с теми же именами SDK; актуальный штатный реестр проверяет operations-contract.test.ts. S0 открыватель сеанса, touch и close/session покрыты сценариями набора операторских сеансов (OpenSession, OpenSessionWithInLocale, ContinueSession, CloseSession; op-cycles.ts, session-kit.ts). Допуск: блокировка S2 до принятия этого набора, возврат к «нет адаптера» после изъятия операции, снятие
// блокировки при принятии набора. Службы нет: макет на loopback и Post-двойник.
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import type { Operation, OperationDeclaration, Registry, RegistryEntry } from '../contracts/kernel.d.mts';
import { REGISTRY } from '../src/registry.ts';
import { defineOperation } from '../src/kernel/operation.ts';
import { compileTypes } from '../src/kernel/types.ts';
import { WSDL_TYPES } from '../src/kernel/wsdl-types.ts';
import { bindOperation } from '../src/operations/bind.ts';
import { GUID, INT, S1_READ, SESSION_ID, STRING, field, q, record, wire } from '../src/operations/declare.ts';
import { expectedAdmission, registerContractChecks, structureProblems } from './helpers/contract-checks.ts';
import type { PublishedEntry } from './helpers/contract-checks.ts';
import { exerciseCycle, publishRefs } from './helpers/op-cycles.ts';
import type { CycleFrame } from './helpers/op-cycles.ts';
import { CATALOG_FLAG, rig, runKernel, tag, wrap, xmlReply } from './helpers/op-kit.ts';
import { BASE_REGISTRY, SYN_CONTRACT_OPS, SYN_GUID_WRITE, SYN_REGISTRY, SYN_S0_OPEN, SYN_S0_OPEN_LOCALE, SYN_S1_BASE, SYN_S2_CLOSE, SYN_S2_OPEN, SYN_S2_SCALAR, SYN_S2_TOUCH, SYN_S3_BASE, SYN_STRINGS, SYN_VOID, withOps } from './helpers/synthetic-ops.ts';

const golden = JSON.parse(readFileSync(new URL('./fixtures/wsdl-golden-requests.json', import.meta.url), 'utf8')).operations;
// `!`: имя взято из реестра; иначе обращение к записи падало бы с TypeError, как и раньше. `as PublishedEntry`: в синтетическом реестре у записи есть синтетическая операция.
const entryOf = (registry: Registry, name: string) => registry.find((entry) => entry.name === name)!;
const stateOf = async (registry: Registry, name: string) => {
  const line = JSON.parse((await runKernel({ argv: [CATALOG_FLAG, '--preview', `--allow-rule=name:${name}`], registry })).stdout);
  return line.rows.find((row: { name: string }) => row.name === name).state;
};

registerContractChecks({ registry: SYN_REGISTRY, label: 'синтетический реестр' });

test('синтетический реестр покрывает все классы и виды: S1 BaseResult/GuidResult/массив скаляров, S2 скаляр/открыватель/закрыватель, S3, операция вне PDF', () => {
  const kinds = SYN_CONTRACT_OPS.map((op) => `${op.sessionClass}/${op.effect}/${op.rootKind}`);
  for (const wanted of ['S1/write/guid_result', 'S1/write/array', 'S1/destructive/record', 'S2/read/scalar', 'S2/resource_open/guid_result', 'S2/resource_close/scalar', 'S3/write/record']) assert.ok(kinds.includes(wanted), wanted);
  assert.equal(SYN_REGISTRY.filter((entry: RegistryEntry) => entry.operation).length, SYN_CONTRACT_OPS.length, 'только синтетика: реальные реализации в базу не входят');
  assert.ok(BASE_REGISTRY.every((entry: RegistryEntry) => entry.operation === undefined), 'база — без исполнимых вариантов');
});

test('допуск: блокировка S2 до принятия набора операторских сеансов видна строкой допуска, возврат к «нет адаптера» после изъятия операции (регрессия блокировки)', async () => {
  assert.equal(expectedAdmission(SYN_REGISTRY, entryOf(SYN_REGISTRY, 'GetEventHistoryResultCount') as PublishedEntry), 'blocked');
  assert.equal(await stateOf(SYN_REGISTRY, 'GetEventHistoryResultCount'), 'blocked');
  assert.equal(await stateOf(SYN_REGISTRY, 'SaveOrgUnit'), 'ready', 'S3 набор операторских сеансов не ждёт');
  assert.equal(await stateOf(SYN_REGISTRY, 'DeleteOrgUnit'), 'ready');
  assert.equal(await stateOf(BASE_REGISTRY, 'GetEventHistoryResultCount'), 'missing', 'после изъятия синтетической операции — нет адаптера');
  assert.equal(await stateOf(BASE_REGISTRY, 'SaveOrgUnit'), 'missing');
  const withOverlap = Object.freeze(BASE_REGISTRY.map((entry) => (entry.name === 'GetHolidays' ? Object.freeze({ ...entry, operation: Object.freeze({ ...SYN_STRINGS, name: 'GetHolidays' }) }) : entry)));
  assert.equal(await stateOf(withOverlap, 'GetHolidays'), 'ready', 'добавленная операция');
  assert.equal(await stateOf(BASE_REGISTRY, 'GetHolidays'), 'missing', 'после изъятия — нет адаптера (отката нет)');
});

test('допуск: принятие набора операторских сеансов (четыре операторских сеанса с операциями) снимает блокировку S2; три из четырёх — нет; блокировка возвращается после изъятия одной', async () => {
  const four = [SYN_S0_OPEN, SYN_S0_OPEN_LOCALE, SYN_S2_TOUCH, SYN_VOID];
  const accepted = withOps(SYN_REGISTRY, four);
  assert.equal(await stateOf(accepted, 'GetEventHistoryResultCount'), 'ready');
  assert.equal(expectedAdmission(accepted, entryOf(accepted, 'GetEventHistoryResultCount') as PublishedEntry), 'ready');
  const partial = withOps(SYN_REGISTRY, four.slice(0, 3));
  assert.equal(await stateOf(partial, 'GetEventHistoryResultCount'), 'blocked', 'три из четырёх — набор не принят');
  assert.equal(await stateOf(withOps(SYN_REGISTRY, four), 'CloseSession'), 'ready', 'члены набора сами не блокируются');
  assert.equal(await stateOf(SYN_REGISTRY, 'GetEventHistoryResultCount'), 'blocked', 'исходный реестр не изменён');
});

test('общие проверки ловят настоящие дефекты: порядок и кратность полей, неверные метки, чужой golden; явный отказ для S0 и touch', async () => {
  const entry = entryOf(SYN_REGISTRY, 'GetAnyData') as PublishedEntry;
  assert.deepEqual(structureProblems(entry), []);
  const declarationOf = (op: Operation, change: Partial<OperationDeclaration>) => ({ name: op.name, titleStem: 'Дефект', description: 'Дефектная синтетическая операция.', risk: op.risk, domain: op.domain, data: [...op.data], sessionClass: op.sessionClass, effect: op.effect, changesData: op.changesData,
    refs: op.refs, internalDeps: op.internalDeps, resultPolicy: op.resultPolicy, paging: op.paging, ...wire('GetAnyData', [SESSION_ID, field('data', STRING, { min: 0 })], q('ArrayOfString')), ...change });
  // дефектная операция собирается на СВОЕЙ таблице кодеков: в общей таблице процесса имя записи с иными полями занято
  const rebound = (op: Operation, change: Partial<OperationDeclaration>) => ({ ...entryOf(SYN_REGISTRY, op.name), operation: defineOperation({ ...declarationOf(op, change), wsdl: op.wsdl, codecs: compileTypes(WSDL_TYPES) }) });
  // (1) кратность и порядок полей запроса
  const wrongMin = rebound(SYN_STRINGS, wire('GetAnyData', [SESSION_ID, field('data', STRING)], q('ArrayOfString')));
  assert.match(structureProblems(wrongMin).join(), /поля запроса ≠ WSDL/);
  const swapped = rebound(SYN_STRINGS, wire('GetAnyData', [field('data', STRING, { min: 0 }), SESSION_ID], q('ArrayOfString')));
  assert.match(structureProblems(swapped).join(), /поля запроса ≠ WSDL/);
  const wrongResult = rebound(SYN_STRINGS, wire('GetAnyData', [SESSION_ID, field('data', STRING, { min: 0 })], q('ArrayOfGuid')));
  assert.match(structureProblems(wrongResult).join(), /поля ответа ≠ WSDL/);
  // (2) метки ≠ строка редакции
  assert.match(structureProblems(rebound(SYN_STRINGS, { domain: 'выдуманная' })).join(), /метки ≠ строка редакции/);
  assert.match(structureProblems(rebound(SYN_STRINGS, { data: ['выдуманная-метка'] })).join(), /метки ≠ строка редакции/);
  // (3) чужой golden: тело метода не совпадает
  const foreign = await exerciseCycle(SYN_GUID_WRITE, golden.GetAnyData, '1.1').catch((error) => error);
  assert.ok(foreign instanceof Error || JSON.stringify(foreign.posts) !== JSON.stringify(foreign.expectedPosts), 'чужой golden не проходит как верный');
  // (4) классы без сценария — явный отказ (S0 открыватель сеанса, touch и close/session сценарии получили в наборе операторских сеансов; прочее — по-прежнему отказ)
  await assert.rejects(() => exerciseCycle({ ...SYN_S2_OPEN, rootKind: 'record' }, golden.OpenEventHistorySession, '1.1'), /нет сценария цикла \(открыватель с результатом вида record/);
  await assert.rejects(() => exerciseCycle({ ...SYN_S0_OPEN, lifecycle: undefined } as Omit<Operation, 'lifecycle'>, golden.OpenSession, '1.1'), /нет сценария цикла \(класс S0/);   // `as`: тест намеренно подставляет явный `lifecycle: undefined`; у типа поле необязательное и не принимает undefined (exactOptionalPropertyTypes), поэтому оно исключено из типа
});

test('операторские сеансы: S0 открыватель, touch и закрыватель сеанса проходят общий цикл op-cycles на синтетике (оба SOAP): тело = golden, ссылка вместо ключа, инвалидация при закрытии', async () => {
  for (const version of ['1.1', '1.2'] as const) {
    for (const op of [SYN_S0_OPEN, SYN_S0_OPEN_LOCALE, SYN_S2_TOUCH, SYN_VOID]) {
      const out = await exerciseCycle(op, golden[op.name], version);
      assert.deepEqual([out.posts, out.frame.isError], [out.expectedPosts, undefined], `${op.name} SOAP ${version}`);
    }
  }
});

test('открыватель и закрыватель S2: открытие выдаёт ссылку вместо ключа, закрытие инвалидирует ссылку; хотя бы один POST, тело = golden в обеих версиях SOAP', async () => {
  for (const version of ['1.1', '1.2'] as const) {
    for (const op of [SYN_S2_OPEN, SYN_S2_CLOSE]) {
      const out = await exerciseCycle(op, golden[op.name], version);
      assert.deepEqual(out.posts, out.expectedPosts, `${op.name} SOAP ${version}`);
      assert.equal(out.posts.length, 1);
      assert.equal(out.frame.isError, undefined);
    }
  }
});

test('изоляция: записи тестового реестра несут именно синтетические операции (а не реальные реализации тех же имён), а база после изъятия чиста', () => {
  for (const op of SYN_CONTRACT_OPS) {
    assert.equal(entryOf(SYN_REGISTRY, op.name).operation, op, op.name);
    assert.equal(entryOf(BASE_REGISTRY, op.name).operation, undefined, op.name);
  }
  assert.ok(REGISTRY.length === BASE_REGISTRY.length, 'та же опись имён, что у штатного реестра');
});


// ───────── lifecycle ⇔ эффект в обе стороны, ссылка сеанса S2 по виду, закрыватель сеанса, профиль consume ─────────
// `!`: ссылка, кадры результата и их ветви `mcp`/`error` есть по замыслу теста; иначе TypeError, как и раньше.
const sessionRef = S1_READ.refs[0];
const reportRef = { arg: 'reportRef', wire: 'eventHistorySessionID', kind: 'report', parentArg: 'sessionRef' } as const;
const touchDeclaration = (change: Partial<OperationDeclaration>): OperationDeclaration => ({ name: 'ContinueSession', titleStem: 'Дефект', description: 'Дефектная синтетическая операция.', domain: 'session', risk: 'session', data: ['session'], sessionClass: 'S2', effect: 'session_touch', changesData: false,
  internalDeps: [], refs: [sessionRef], request: record('ContinueSession', [SESSION_ID]), response: record('ContinueSessionResponse', [field('ContinueSessionResult', INT)]), projection: { result: 'ContinueSessionResult', replace: [] },
  resultPolicy: 'continueCode', paging: 'none', lifecycle: { action: 'touch', kind: 'session' }, ...change });
const fresh = (declaration: OperationDeclaration, name: string) => ({ ...entryOf(BASE_REGISTRY, name), operation: defineOperation({ ...declaration, wsdl: entryOf(BASE_REGISTRY, name).wsdl, codecs: compileTypes(WSDL_TYPES) }) });

test('lifecycle ⇒ эффект проверяется в обе стороны: touch с эффектом read, open с эффектом write, consume с эффектом read — дефекты; верные пары проходят', () => {
  assert.deepEqual(structureProblems(fresh(touchDeclaration({}), 'ContinueSession')), [], 'эталон: touch ⇔ session_touch');
  assert.match(structureProblems(fresh(touchDeclaration({ effect: 'read' }), 'ContinueSession')).join(), /lifecycle touch ⇒ эффект session_touch, а не read/, 'ContinueSession с lifecycle:touch и эффектом read');
  assert.match(structureProblems(fresh(touchDeclaration({ effect: 'write', changesData: true }), 'ContinueSession')).join(), /lifecycle touch ⇒ эффект session_touch, а не write/);
  const consumeRead: OperationDeclaration = { name: 'SaveOrgUnit', titleStem: 'Дефект', description: 'Дефектная синтетическая операция.', domain: 'org-unit', risk: 'write', data: ['organization'], sessionClass: 'S3', effect: 'read', changesData: false, internalDeps: [],
    refs: [{ arg: 'orgUnitEditRef', wire: 'orgUnitEditSessionID', kind: 'orgUnitEdit' }], request: record('SaveOrgUnit', [field('orgUnitEditSessionID', GUID), field('orgUnit', q('BaseOrgUnit'), { min: 0 })]),
    response: record('SaveOrgUnitResponse', [field('SaveOrgUnitResult', q('BaseResult'), { min: 0 })]), projection: { result: 'SaveOrgUnitResult', replace: [] }, resultPolicy: 'baseResult', paging: 'none',
    lifecycle: { action: 'consume', kind: 'orgUnitEdit', arg: 'orgUnitEditRef', when: 'Result=0' } };
  assert.match(structureProblems(fresh(consumeRead, 'SaveOrgUnit')).join(), /lifecycle consume у эффекта read/);
  assert.deepEqual(structureProblems(entryOf(SYN_REGISTRY, 'SaveOrgUnit') as PublishedEntry), [], 'верный consume: запись');
});

test('ссылка сеанса S2 ищется по виду, а не по позиции в refs — перестановка refs даёт верную структуру и верное тело SOAP (golden); без ссылки сеанса или с «сиротой» структура отвергается', async () => {
  const reordered = bindOperation({ name: 'GetEventHistoryResultCount', titleStem: 'Синтетика перестановки', description: 'Синтетическая S2 с переставленными refs.', domain: 'events', risk: 'read', data: ['event-history'], sessionClass: 'S2', effect: 'read', changesData: false,
    internalDeps: [], refs: [reportRef, sessionRef], request: record('GetEventHistoryResultCount', [SESSION_ID, field('eventHistorySessionID', GUID)]),
    response: record('GetEventHistoryResultCountResponse', [field('GetEventHistoryResultCountResult', INT)]), projection: { result: 'GetEventHistoryResultCountResult', replace: [] }, resultPolicy: 'value', paging: 'none' }, SYN_S2_SCALAR.wsdl);
  assert.equal(reordered.refs[0]!.kind, 'report', 'порядок refs действительно переставлен');
  assert.deepEqual(structureProblems({ ...entryOf(BASE_REGISTRY, 'GetEventHistoryResultCount'), operation: reordered }), []);
  for (const version of ['1.1', '1.2'] as const) {
    const out = await exerciseCycle(reordered, golden.GetEventHistoryResultCount, version);
    assert.deepEqual(out.posts, out.expectedPosts, `SOAP ${version}: тело = golden при переставленных refs`);
  }
  const orphanChild = (operation: Operation) => structureProblems({ ...entryOf(BASE_REGISTRY, 'GetEventHistoryResultCount'), operation });
  assert.match(orphanChild({ ...reordered, refs: [{ ...reportRef, parentArg: 'другая' }, sessionRef] }).join(), /S2 — явная ссылка сеанса/, 'дочерняя ссылка без родителя-сеанса');
  assert.match(orphanChild({ ...reordered, refs: [reportRef] }).join(), /S2 — явная ссылка сеанса/, 'нет ссылки сеанса');
});

test('закрыватель операторского сеанса (close/session) идёт СВОИМ сценарием набора операторских сеансов (инвалидация сеанса и дочерней ссылки, предупреждение), а не сценарием закрытия отчёта; закрыватель отчёта (close/report) по-прежнему проходит', async () => {
  const session = await exerciseCycle(SYN_VOID, golden.CloseSession, '1.1');
  assert.deepEqual(session.posts, session.expectedPosts);
  assert.ok(session.frame.structuredContent.mcp!.warnings!.some((warning) => warning.code === 'child_resources_may_remain'), 'предупреждение есть только у закрытия сеанса');
  const report = await exerciseCycle(SYN_S2_CLOSE, golden.CloseEventHistorySession, '1.1');
  assert.deepEqual(report.posts, report.expectedPosts);
});

test('профиль consume на синтетике S3: ссылка редактирования инвалидируется ТОЛЬКО подтверждённым Result=0 (до выдачи); отказ службы и отсутствие результата ссылку сохраняют; после успеха повторное использование — ref_invalid без POST', async () => {
  const save = (reply: string) => xmlReply('SaveOrgUnit', reply);
  const resultOf = (result: number, message?: string) => wrap('SaveOrgUnitResult', tag('Result', result) + (message === undefined ? '' : tag('ErrorMessage', message)));
  const attempt = async (replies: string[], calls: number) => {
    const kit = rig({ internalSession: 'deny', replies: replies.map(save) });
    const args = { orgUnit: golden.SaveOrgUnit.typedInput.orgUnit, ...publishRefs(kit, SYN_S3_BASE, golden.SaveOrgUnit) };
    const frames: CycleFrame[] = [];
    for (let i = 0; i < calls; i += 1) frames.push(await kit.run(SYN_S3_BASE, args));
    return { frames, kit };
  };
  const rejected = await attempt([resultOf(-3, 'нет доступа'), resultOf(0)], 2);
  assert.deepEqual([rejected.frames[0]!.isError, rejected.frames[0]!.structuredContent.mcp!.outcome, rejected.frames[1]!.isError], [true, 'rejected', undefined], 'отказ службы ссылку не расходует: повтор возможен');
  assert.equal(rejected.kit.calls.length, 2);
  const absent = await attempt(['', resultOf(0)], 2);
  assert.deepEqual([absent.frames[0]!.isError, absent.frames[0]!.structuredContent.mcp!.outcome, absent.frames[1]!.isError], [true, 'unknown', undefined], 'нет квитанции — исход unknown, ссылка не расходуется');
  const accepted = await attempt([resultOf(0)], 2);
  assert.equal(accepted.frames[0]!.isError, undefined);
  assert.deepEqual([accepted.frames[1]!.isError, accepted.frames[1]!.structuredContent.error!.code], [true, 'ref_invalid'], 'после подтверждённого успеха ссылка инвалидирована');
  assert.equal(accepted.kit.calls.length, 1, 'повторное использование не обращается к службе');
});