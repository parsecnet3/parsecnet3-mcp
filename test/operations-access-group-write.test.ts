// Группы доступа (S1-записи): вход и выход восьми операций на ШТАТНОМ реестре и макете SOAP на loopback (внутрипроцессный stdio-кадр, обе версии SOAP там, где важен провод).
// CreateAccessGroup, CreateTempAccessGroup, CreateVehicleAccessGroup, CreateVehicleTempAccessGroup, AddSubAccessGroup (GuidResult; последняя — security), DeleteAccessGroup, DeleteSubAccessGroup
// (BaseResult; destructive), SetInheritedAccessGroups (BaseResult; security). Исходы записи — как у записей идентификаторов и носителей доступа: квитанция есть / нет, отказ службы ≠ отказ настроек, пропуск результата (receipt_absent), потеря результата при Result=0.
// Ожидаемые XML и значения составлены независимо от кода (test/helpers/expected-xml.ts, op-kit.ts). Отказы транспорта, утечки, ссылки сеанса, пределы — operations-access-group-transport.test.ts.
import assert from 'node:assert/strict';
import test from 'node:test';
import { REGISTRY } from '../src/registry.ts';
import { bodiesOf, callOnceFrame as callOnce, nilElement, runKernel, resultOf, s1Posts, stringResult, tag, toolCall, wrap } from './helpers/op-kit.ts';
import type { FieldEntry } from './helpers/expected-xml.ts';
import type { CycleFrame } from './helpers/op-cycles.ts';

type Op = { readonly name: string; readonly args: Record<string, unknown>; readonly fields: readonly FieldEntry[]; readonly risk: string; readonly guid?: boolean };
/** Данные ответа записи (StringResult/BaseResult): поля, которые читают проверки; отсутствие поля проверяется через `in`. */
type StringReceipt = { readonly Result: number; readonly ErrorMessage: string; readonly Value: string };
/** Служебные сведения ответа: `dataState` в общем типе кадра не описан. */
type McpInfo = NonNullable<CycleFrame['structuredContent']['mcp']> & { readonly dataState?: string };
type NameArgs = readonly [name: string, args: unknown];

const VERSIONS = ['1.1', '1.2'] as const;
const G = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const SCHEDULE = G(0x51), GROUP = G(0xa1), SUB = G(0xb1), ZERO = '00000000-0000-0000-0000-000000000000';
// `as`: data ответа — запись StringResult/BaseResult; служебные сведения дополняются полем dataState. `!`: `error` читается только там, где по замыслу теста ответ — отказ ядра
const data = (frame: CycleFrame) => frame.structuredContent.data as StringReceipt;
const mcp = (frame: CycleFrame) => frame.structuredContent.mcp as McpInfo;
const errorOf = (frame: CycleFrame) => frame.structuredContent.error!;
const receipt = stringResult;
/** Поле-массив GUID ожидаемого XML: контейнер с элементами `guid` (пустой список — пустой контейнер). */
const guids = (name: string, list: readonly string[]): FieldEntry => [name, list.map((guid): FieldEntry => ['guid', guid])];

/** Восемь операций: типовые аргументы, ожидаемые поля запроса (после sessionID), риск, вид результата. */
const OPS: readonly Op[] = [
  { name: 'CreateAccessGroup', args: { groupName: 'Склад', scheduleID: SCHEDULE, territories: [G(1), G(2)] }, fields: [['groupName', 'Склад'], ['scheduleID', SCHEDULE], guids('territories', [G(1), G(2)])], risk: 'write', guid: true },
  { name: 'CreateTempAccessGroup', args: { scheduleID: SCHEDULE, territories: [G(1), G(2)] }, fields: [['scheduleID', SCHEDULE], guids('territories', [G(1), G(2)])], risk: 'write', guid: true },
  { name: 'CreateVehicleAccessGroup', args: { groupName: 'Парковка', scheduleID: SCHEDULE, territories: [G(1)] }, fields: [['groupName', 'Парковка'], ['scheduleID', SCHEDULE], guids('territories', [G(1)])], risk: 'write', guid: true },
  { name: 'CreateVehicleTempAccessGroup', args: { scheduleID: SCHEDULE, territories: [G(1)] }, fields: [['scheduleID', SCHEDULE], guids('territories', [G(1)])], risk: 'write', guid: true },
  { name: 'AddSubAccessGroup', args: { accessGroupID: GROUP, scheduleID: SCHEDULE, territories: [G(3), G(4)] }, fields: [['accessGroupID', GROUP], ['scheduleID', SCHEDULE], guids('territories', [G(3), G(4)])], risk: 'security', guid: true },
  { name: 'DeleteAccessGroup', args: { accessGroupID: GROUP }, fields: [['accessGroupID', GROUP]], risk: 'destructive' },
  { name: 'DeleteSubAccessGroup', args: { accessGroupID: GROUP, subGroupID: SUB }, fields: [['accessGroupID', GROUP], ['subGroupID', SUB]], risk: 'destructive' },
  { name: 'SetInheritedAccessGroups', args: { accessGroupID: GROUP, inheritedGroups: [G(7), G(8)] }, fields: [['accessGroupID', GROUP], guids('inheritedGroups', [G(7), G(8)])], risk: 'security' },
];
const by = (name: string) => OPS.find((op) => op.name === name)!;   // `!`: имя взято из таблицы OPS
const CREATORS = OPS.filter((op) => op.name.startsWith('Create'));
const WITH_TERRITORIES = [...CREATORS, by('AddSubAccessGroup')];
const NAMED = ['CreateAccessGroup', 'CreateVehicleAccessGroup'].map(by);
const ok = (op: Op, extra: { readonly message?: string } = {}) => receipt(op.name, { result: 0, ...(op.guid ? { value: G(0xe1) } : {}), ...extra });

// ───────────── точные POST, все поля ответа ─────────────

test('восемь операций: точный POST внутреннего цикла в обеих версиях SOAP (вход, метод по WSDL, закрытие), успех Result=0 без isError, все поля результата (Result, ErrorMessage, Value у GuidResult) под WSDL-именами', async () => {
  for (const op of OPS) for (const version of VERSIONS) {
    const { run, frame } = await callOnce({ name: op.name, args: op.args, version, contents: ok(op) });
    assert.equal(run.code, 0, op.name);
    assert.equal(frame.isError, undefined, `${op.name} SOAP ${version}`);
    assert.deepEqual(data(frame), op.guid ? { Result: 0, Value: G(0xe1) } : { Result: 0 }, op.name);
    assert.deepEqual(bodiesOf(run), s1Posts(version, op.name, op.fields), `${op.name} SOAP ${version}: три POST точно`);
    assert.equal(frame.content[0].text, JSON.stringify(frame.structuredContent), 'content — полная копия structuredContent');
    const all = await callOnce({ name: op.name, args: op.args, version, contents: ok(op, { message: 'выполнено' }) });
    assert.deepEqual(data(all.frame), op.guid ? { Result: 0, ErrorMessage: 'выполнено', Value: G(0xe1) } : { Result: 0, ErrorMessage: 'выполнено' }, `${op.name}: все поля результата`);
  }
});

test('GuidResult.Value пяти операций — ключ созданной группы или подгруппы КАК ДАННЫЕ, как пришёл (регистр цифр сохраняется, нулевой GUID — обычное значение), а не ссылка ref_…; Value обязателен по WSDL', async () => {
  for (const op of OPS.filter((item) => item.guid)) {
    for (const value of ['0A0B0C0D-0E0F-4A0B-8C0D-0E0F0A0B0C0D', '0a0b0c0d-0e0f-4a0b-8c0d-0e0f0a0b0c0d', ZERO]) {
      const { frame } = await callOnce({ name: op.name, args: op.args, contents: receipt(op.name, { result: 0, value }) });
      assert.deepEqual([frame.isError, data(frame)], [undefined, { Result: 0, Value: value }], op.name);
      assert.ok(!/ref_/.test(JSON.stringify(frame.structuredContent)), `${op.name}: ключ не заменяется ссылкой`);
    }
  }
});

// ───────────── вход: имя, расписание, массивы GUID ─────────────

test('CreateAccessGroup и CreateVehicleAccessGroup: groupName пропущен / "" / юникод и разметка различаются на проводе (элемент опускается только при пропуске); обе версии SOAP', async () => {
  const names: readonly (readonly [groupName: string | undefined, nameField: readonly FieldEntry[]])[] = [[undefined, []], ['', [['groupName', '']]], ['Парковка № 1 <&>"\'', [['groupName', 'Парковка № 1 <&>"\'']]], ['Я'.repeat(500), [['groupName', 'Я'.repeat(500)]]]];
  for (const op of NAMED) for (const [groupName, nameField] of names) for (const version of VERSIONS) {
    const args = { scheduleID: SCHEDULE, ...(groupName === undefined ? {} : { groupName }) };
    const { run, frame } = await callOnce({ name: op.name, args, version, contents: ok(op) });
    assert.equal(frame.isError, undefined, `${op.name}: ${JSON.stringify(groupName)?.slice(0, 30)}`);
    assert.deepEqual(bodiesOf(run), s1Posts(version, op.name, [...nameField, ['scheduleID', SCHEDULE]]), `${op.name} SOAP ${version}: groupName ${JSON.stringify(groupName)?.slice(0, 30)}`);
  }
});

test('четыре создания и AddSubAccessGroup: territories пропущен / [] / один / много / дубликаты и порядок сохраняются как заданы — различные точные XML обеих версий (пропуск ≠ пустой контейнер)', async () => {
  const many = Array.from({ length: 40 }, (_, i) => G(i % 5));
  const lists: readonly (readonly string[] | undefined)[] = [undefined, [], [G(1)], [G(9), G(3), G(9)], [G(3), G(9), G(9)], many];
  for (const op of WITH_TERRITORIES) for (const list of lists) for (const version of VERSIONS) {
    const args = { ...op.args };
    if (list === undefined) delete args.territories; else args.territories = list;
    const expected = op.fields.filter(([name]) => name !== 'territories');
    if (list !== undefined) expected.push(guids('territories', list));
    const { run, frame } = await callOnce({ name: op.name, args, version, contents: ok(op) });
    assert.equal(frame.isError, undefined, `${op.name}: ${list?.length}`);
    assert.deepEqual(bodiesOf(run), s1Posts(version, op.name, expected), `${op.name} SOAP ${version}: territories ${list === undefined ? 'пропущен' : list.length}`);
  }
});

test('territories: 5000 GUID (предел из описания операции) проходят целиком, в порядке заданного, с повторами — одним методом POST, 5000 элементов guid в XML (по умолчанию пределы кадра и запроса достаточны)', async () => {
  const list = Array.from({ length: 5000 }, (_, i) => G(i % 97));
  for (const op of WITH_TERRITORIES) {
    const { run, frame } = await callOnce({ name: op.name, args: { ...op.args, territories: list }, contents: ok(op) });
    assert.equal(frame.isError, undefined, op.name);
    const expected = op.fields.filter(([name]) => name !== 'territories');
    expected.push(guids('territories', list));
    assert.deepEqual(bodiesOf(run), s1Posts('1.1', op.name, expected), `${op.name}: 5000 GUID`);
    assert.equal(run.posts.length, 3, `${op.name}: вход, метод, закрытие`);
  }
});

test('scheduleID, accessGroupID, subGroupID: нулевой GUID допустим и передаётся как есть, регистр цифр сохраняется; обязательность и порядок полей — по WSDL (accessGroupID, затем scheduleID / subGroupID)', async () => {
  const UP = 'AABBCCDD-0E0F-4A0B-8C0D-0E0F0A0B0C0D';
  for (const value of [ZERO, UP]) for (const version of VERSIONS) {
    for (const op of [by('CreateTempAccessGroup'), by('CreateVehicleTempAccessGroup')]) {
      const { run } = await callOnce({ name: op.name, args: { scheduleID: value }, version, contents: ok(op) });
      assert.deepEqual(bodiesOf(run), s1Posts(version, op.name, [['scheduleID', value]]), `${op.name} SOAP ${version}`);
    }
    const sub = by('AddSubAccessGroup');
    const added = await callOnce({ name: sub.name, args: { accessGroupID: value, scheduleID: value }, version, contents: ok(sub) });
    assert.deepEqual(bodiesOf(added.run), s1Posts(version, sub.name, [['accessGroupID', value], ['scheduleID', value]]), `AddSubAccessGroup SOAP ${version}`);
    const del = await callOnce({ name: 'DeleteAccessGroup', args: { accessGroupID: value }, version, contents: ok(by('DeleteAccessGroup')) });
    assert.deepEqual(bodiesOf(del.run), s1Posts(version, 'DeleteAccessGroup', [['accessGroupID', value]]), `DeleteAccessGroup SOAP ${version}`);
    const delSub = await callOnce({ name: 'DeleteSubAccessGroup', args: { subGroupID: value, accessGroupID: GROUP }, version, contents: ok(by('DeleteSubAccessGroup')) });
    assert.deepEqual(bodiesOf(delSub.run), s1Posts(version, 'DeleteSubAccessGroup', [['accessGroupID', GROUP], ['subGroupID', value]]), `DeleteSubAccessGroup SOAP ${version}: порядок accessGroupID, subGroupID не зависит от порядка ключей аргументов`);
  }
});

test('AddSubAccessGroup: ровно один POST метода — никаких скрытых GetSubAccessGroups до или после вызова, перемещение территорий между подгруппами MCP не предвосхищает; Value — GUID подгруппы как данные', async () => {
  const op = by('AddSubAccessGroup');
  const { run, frame } = await callOnce({ name: op.name, args: op.args, contents: ok(op) });
  assert.equal(run.posts.length, 3);
  assert.deepEqual(bodiesOf(run).map((body) => /<(\w+) xmlns=/.exec(body)![1]), ['OpenSession', 'AddSubAccessGroup', 'CloseSession']);   // `!`: в теле POST есть корневой элемент метода
  assert.ok(!bodiesOf(run).some((body) => body.includes('GetSubAccessGroups')));
  assert.equal(data(frame).Value, G(0xe1));
});

test('SetInheritedAccessGroups: пропуск ≠ [] (пустой контейнер — отмена наследования по PDF), один / N / дубликаты; порядок «A,B» ≠ «B,A» в XML (приоритет наследования); обе версии SOAP, ровно один POST метода', async () => {
  const A = G(0xaa), B = G(0xbb);
  const cases: readonly (readonly [list: readonly string[] | undefined, fields: readonly FieldEntry[]])[] = [[undefined, []], [[], [['inheritedGroups', []]]], [[A], [guids('inheritedGroups', [A])]], [[A, B], [guids('inheritedGroups', [A, B])]], [[B, A], [guids('inheritedGroups', [B, A])]], [[A, A, B, A], [guids('inheritedGroups', [A, A, B, A])]]];
  const seen = new Set();
  for (const [list, fields] of cases) for (const version of VERSIONS) {
    const args = { accessGroupID: GROUP, ...(list === undefined ? {} : { inheritedGroups: list }) };
    const { run, frame } = await callOnce({ name: 'SetInheritedAccessGroups', args, version, contents: ok(by('SetInheritedAccessGroups')) });
    assert.equal(frame.isError, undefined, JSON.stringify(list));
    assert.deepEqual(bodiesOf(run), s1Posts(version, 'SetInheritedAccessGroups', [['accessGroupID', GROUP], ...fields]), `SOAP ${version}: ${JSON.stringify(list)}`);
    if (version === '1.1') seen.add(bodiesOf(run)[1]);
  }
  assert.equal(seen.size, cases.length, 'каждый вариант (пропуск, [], A, A+B, B+A, повторы) даёт собственное тело запроса');
});

// ───────────── отказ службы ≠ отказ настроек ─────────────

test('Result=-1 с ErrorMessage и Result=1 — отказ службы (isError, outcome rejected, точные Result и текст); значения >0 не называются документированными кодами; ведущие нули и пробелы Result по XSD; запрос отправлен один раз', async () => {
  for (const op of OPS) {
    const refused = await callOnce({ name: op.name, args: op.args, contents: receipt(op.name, { result: -1, message: 'нет прав', ...(op.guid ? { value: ZERO } : {}) }) });
    assert.deepEqual([refused.frame.isError, mcp(refused.frame).outcome], [true, 'rejected'], op.name);
    assert.deepEqual(data(refused.frame), op.guid ? { Result: -1, ErrorMessage: 'нет прав', Value: ZERO } : { Result: -1, ErrorMessage: 'нет прав' }, `${op.name}: Value отказа выдаётся как пришёл (ключом созданной группы не является)`);
    assert.equal(refused.run.posts.length, 3, `${op.name}: вход, метод, закрытие — повторов нет`);
    const reserved = await callOnce({ name: op.name, args: op.args, contents: receipt(op.name, { result: 1, ...(op.guid ? { value: ZERO } : {}) }) });
    assert.deepEqual([reserved.frame.isError, mcp(reserved.frame).outcome, data(reserved.frame).Result], [true, 'rejected', 1], `${op.name}: Result=1 — отказ с точным кодом`);
    for (const lexical of ['+007', ' 7 ', '007']) {
      const padded = await callOnce({ name: op.name, args: op.args, contents: receipt(op.name, { result: lexical, ...(op.guid ? { value: ZERO } : {}) }) });
      assert.deepEqual([padded.frame.isError, data(padded.frame).Result], [true, 7], `${op.name}: Result ${JSON.stringify(lexical)} читается по XSD как 7`);
    }
  }
});

test('отказ службы (rejected) отличается от отказа до сети: неверные аргументы дают invalid_arguments с исходом not_sent и ноль POST, а не rejected', async () => {
  const { run, frame } = await callOnce({ name: 'DeleteAccessGroup', args: { accessGroupID: 'не-guid' }, replies: [] });
  assert.deepEqual([frame.isError, errorOf(frame).code, errorOf(frame).outcome, errorOf(frame).closeState, 'mcp' in frame.structuredContent], [true, 'invalid_arguments', 'not_sent', 'not_attempted', false]);
  assert.deepEqual([run.counters.tcp, run.counters.posts], [0, 0]);
});

// ───────────── значимый вызов без квитанции: исход неизвестен ─────────────

test('ответ метода без элемента …Result — исход неизвестен (isError, mcp.outcome unknown, dataState absent, предупреждение receipt_absent, data нет); три POST, повторов нет', async () => {
  for (const op of OPS) {
    const { run, frame } = await callOnce({ name: op.name, args: op.args, contents: '' });
    assert.deepEqual([frame.isError, mcp(frame).outcome, mcp(frame).dataState, 'data' in frame.structuredContent], [true, 'unknown', 'absent', false], op.name);
    assert.deepEqual(mcp(frame).warnings!.map((warning) => warning.code), ['receipt_absent'], op.name);   // `!`: у ответа без …Result предупреждение есть
    assert.equal(run.posts.length, 3, `${op.name}: метод отправлен один раз`);
  }
});

test('квитанция повреждена: xsi:nil результата, нет Result, Result не число — bad_receipt с исходом unknown и без data (запись не объявляется ни выполненной, ни отклонённой)', async () => {
  for (const op of OPS) {
    const broken = [nilElement(`${op.name}Result`), wrap(`${op.name}Result`, tag('ErrorMessage', 'x')), wrap(`${op.name}Result`, tag('Result', 'abc')), wrap(`${op.name}Result`, tag('Result', '')), wrap(`${op.name}Result`, tag('Result', '1.5'))];
    for (const contents of broken) {
      const { frame } = await callOnce({ name: op.name, args: op.args, contents });
      assert.deepEqual([frame.isError, errorOf(frame).code, errorOf(frame).outcome, 'data' in frame.structuredContent], [true, 'bad_receipt', 'unknown', false], `${op.name}: ${contents.slice(0, 50)}`);
    }
  }
});

test('Result=0 без обязательного GuidResult.Value или с Value не GUID — ответ невалиден по WSDL (xml_invalid), но служба подтвердила запись: исход executed_unreadable, а не rejected и не unknown; data нет', async () => {
  for (const op of OPS.filter((item) => item.guid)) for (const value of [undefined, 'не-guid']) {
    const { frame } = await callOnce({ name: op.name, args: op.args, contents: receipt(op.name, { result: 0, ...(value === undefined ? {} : { value }) }) });
    assert.deepEqual([frame.isError, errorOf(frame).code, errorOf(frame).outcome, 'data' in frame.structuredContent], [true, 'xml_invalid', 'executed_unreadable', false], `${op.name}: ${value ?? 'без Value'}`);
  }
});

test('ответ с неизвестным полем результата при ПОЛОЖИТЕЛЬНОЙ квитанции (Result=0) — xml_invalid и ТОЧНО executed_unreadable, data нет; при отказе (Result=-1) исход rejected', async () => {
  for (const op of OPS) {
    const guid = op.guid ? tag('Value', G(0xe1)) : '';
    const confirmed = await callOnce({ name: op.name, args: op.args, contents: wrap(`${op.name}Result`, `${tag('Result', 0)}${guid}${tag('EXTRA', '1')}`) });
    assert.deepEqual([confirmed.frame.isError, errorOf(confirmed.frame).code, errorOf(confirmed.frame).outcome, 'data' in confirmed.frame.structuredContent], [true, 'xml_invalid', 'executed_unreadable', false], `${op.name}: лишнее поле при Result=0`);
    assert.equal(confirmed.run.posts.length, 3, `${op.name}: повторов нет`);
    const refused = await callOnce({ name: op.name, args: op.args, contents: wrap(`${op.name}Result`, `${tag('Result', -1)}${guid}${tag('EXTRA', '1')}`) });
    assert.deepEqual([refused.frame.isError, refused.frame.structuredContent.mcp!.outcome, refused.frame.structuredContent.data], [true, 'rejected', { Result: -1 }], `${op.name}: лишнее поле при Result=-1`);
  }
});

test('неизвестный xsi:type результата (квитанция не доказана) — bad_receipt и исход unknown, а не executed_unreadable; запись не объявляется ни выполненной, ни отклонённой', async () => {
  for (const op of OPS) {
    const typed = `<${op.name}Result xmlns:i="http://www.w3.org/2001/XMLSchema-instance" i:type="НетТакогоТипа">${tag('Result', 0)}</${op.name}Result>`;
    const { frame } = await callOnce({ name: op.name, args: op.args, contents: typed });
    assert.deepEqual([frame.isError, errorOf(frame).code, errorOf(frame).outcome, 'data' in frame.structuredContent], [true, 'bad_receipt', 'unknown', false], op.name);
  }
});

// ───────────── неверные аргументы — ноль сети ─────────────

const BAD: readonly NameArgs[] = [
  ['CreateAccessGroup', {}], ['CreateAccessGroup', { scheduleID: 'не-guid' }], ['CreateAccessGroup', { scheduleID: SCHEDULE, groupName: null }], ['CreateAccessGroup', { scheduleID: SCHEDULE, groupName: 5 }],
  ['CreateAccessGroup', { scheduleID: SCHEDULE, territories: null }], ['CreateAccessGroup', { scheduleID: SCHEDULE, territories: G(1) }], ['CreateAccessGroup', { scheduleID: SCHEDULE, territories: ['не-guid'] }],
  ['CreateAccessGroup', { scheduleID: SCHEDULE, territories: [null] }], ['CreateAccessGroup', { scheduleID: SCHEDULE, territories: [G(1), 5] }], ['CreateAccessGroup', { scheduleID: SCHEDULE, лишний: 1 }],
  ['CreateAccessGroup', { scheduleID: SCHEDULE, sessionRef: 'чужая' }], ['CreateAccessGroup', { scheduleID: '00000000-0000-4000-8000-00000000005' }], ['CreateAccessGroup', { scheduleID: null }],
  ['CreateTempAccessGroup', {}], ['CreateTempAccessGroup', { scheduleID: 'zzz' }], ['CreateTempAccessGroup', { scheduleID: SCHEDULE, groupName: 'нет такого поля' }], ['CreateTempAccessGroup', { scheduleID: SCHEDULE, territories: 'x' }],
  ['CreateTempAccessGroup', { scheduleID: SCHEDULE, sessionRef: 7 }],
  ['CreateVehicleAccessGroup', {}], ['CreateVehicleAccessGroup', { scheduleID: SCHEDULE, groupName: null }], ['CreateVehicleAccessGroup', { scheduleID: SCHEDULE, territories: [[]] }], ['CreateVehicleAccessGroup', { scheduleID: SCHEDULE, sessionRef: 'чужая' }],
  ['CreateVehicleTempAccessGroup', {}], ['CreateVehicleTempAccessGroup', { scheduleID: SCHEDULE, territories: ['не-guid'] }], ['CreateVehicleTempAccessGroup', { scheduleID: SCHEDULE, лишний: 1 }],
  ['AddSubAccessGroup', {}], ['AddSubAccessGroup', { accessGroupID: GROUP }], ['AddSubAccessGroup', { scheduleID: SCHEDULE }], ['AddSubAccessGroup', { accessGroupID: 'zzz', scheduleID: SCHEDULE }], ['AddSubAccessGroup', { accessGroupID: GROUP, scheduleID: SCHEDULE, territories: null }],
  ['AddSubAccessGroup', { accessGroupID: GROUP, scheduleID: SCHEDULE, territories: ['x'] }], ['AddSubAccessGroup', { accessGroupID: GROUP, scheduleID: SCHEDULE, sessionRef: 'чужая' }], ['AddSubAccessGroup', { accessGroupID: null, scheduleID: SCHEDULE }],
  ['DeleteAccessGroup', {}], ['DeleteAccessGroup', { accessGroupID: 'zzz' }], ['DeleteAccessGroup', { accessGroupID: null }], ['DeleteAccessGroup', { accessGroupID: GROUP, лишний: 1 }], ['DeleteAccessGroup', { accessGroupID: GROUP, sessionRef: 'чужая' }],
  ['DeleteSubAccessGroup', {}], ['DeleteSubAccessGroup', { accessGroupID: GROUP }], ['DeleteSubAccessGroup', { subGroupID: SUB }], ['DeleteSubAccessGroup', { accessGroupID: GROUP, subGroupID: 'zzz' }], ['DeleteSubAccessGroup', { accessGroupID: GROUP, subGroupID: null }],
  ['DeleteSubAccessGroup', { accessGroupID: GROUP, subGroupID: SUB, лишний: 1 }], ['DeleteSubAccessGroup', { accessGroupID: GROUP, subGroupID: SUB, sessionRef: 'чужая' }],
  ['SetInheritedAccessGroups', {}], ['SetInheritedAccessGroups', { inheritedGroups: [] }], ['SetInheritedAccessGroups', { accessGroupID: 'zzz' }], ['SetInheritedAccessGroups', { accessGroupID: GROUP, inheritedGroups: null }],
  ['SetInheritedAccessGroups', { accessGroupID: GROUP, inheritedGroups: ['не-guid'] }], ['SetInheritedAccessGroups', { accessGroupID: GROUP, inheritedGroups: [null] }], ['SetInheritedAccessGroups', { accessGroupID: GROUP, inheritedGroups: G(1) }],
  ['SetInheritedAccessGroups', { accessGroupID: GROUP, лишний: 1 }], ['SetInheritedAccessGroups', { accessGroupID: GROUP, sessionRef: 'чужая' }],
];

test('неверные аргументы всех восьми операций (GUID, тип, nil у не-nillable, элементы массива не GUID или null, чужие поля, чужая ссылка): отказ до сети — код ошибки, исход not_sent, ноль POST и ноль TCP', async () => {
  for (const [name, args] of BAD) {
    const { run, frame } = await callOnce({ name, args, replies: [] });
    const text = `${name} ${JSON.stringify(args).slice(0, 80)}`;
    assert.equal(frame.isError, true, text);
    assert.ok(['invalid_arguments', 'ref_invalid'].includes(errorOf(frame).code), `${text}: ${errorOf(frame).code}`);
    assert.deepEqual([errorOf(frame).outcome, errorOf(frame).closeState], ['not_sent', 'not_attempted'], text);
    assert.deepEqual([run.counters.tcp, run.counters.posts], [0, 0], `${text}: сеть не использовалась`);
  }
});

test('null у необязательного не-nillable поля (groupName, territories, inheritedGroups) — invalid_arguments с подсказкой «опустите поле» (reason omit_field); значение не отражается', async () => {
  for (const [name, args] of [['CreateAccessGroup', { scheduleID: SCHEDULE, groupName: null }], ['CreateVehicleAccessGroup', { scheduleID: SCHEDULE, groupName: null }], ['CreateTempAccessGroup', { scheduleID: SCHEDULE, territories: null }],
    ['AddSubAccessGroup', { accessGroupID: GROUP, scheduleID: SCHEDULE, territories: null }], ['SetInheritedAccessGroups', { accessGroupID: GROUP, inheritedGroups: null }]] as const) {
    const { frame } = await callOnce({ name, args, replies: [] });
    assert.deepEqual([errorOf(frame).code, errorOf(frame).reason], ['invalid_arguments', 'omit_field'], name);
  }
});

test('без --internal-session=allow и без sessionRef: вызов отвергается до сети (internal_session_denied, исход not_sent, ноль POST); по умолчанию внутренний сеанс запрещён', async () => {
  for (const op of OPS) {
    const run = await runKernel({ argv: ['--catalog=2026.09', '--allow-insecure-http', `--allow-rule=name:${op.name}`], messages: [toolCall(2, op.name, op.args)], fixture: { replies: [] } });
    const frame = resultOf(run) as CycleFrame;   // `as`: форма result ответа tools/call — CycleFrame; кадра нет — TypeError, как и раньше
    assert.deepEqual([frame.isError, errorOf(frame).code, errorOf(frame).outcome], [true, 'internal_session_denied', 'not_sent'], op.name);
    assert.deepEqual([run.counters.tcp, run.counters.posts], [0, 0], op.name);
  }
});

// ───────────── метаданные: аннотации, риск, описание ─────────────

const EFFECT: Readonly<Record<string, string>> = { write: 'write', security: 'security_write', destructive: 'destructive' };
test('записи объявлены честно: write и security → destructiveHint=false, destructive → destructiveHint=true, readOnlyHint=false и idempotentHint=false у всех восьми; риск и эффект по реестру (security → security_write); описание ≤400 символов и называет изменение данных службы; MCP не обещает откат', () => {
  for (const op of OPS) {
    const entry = REGISTRY.find((item) => item.name === op.name)!.operation!;   // `!`: имя операции взято из реестра, у записи есть operation
    assert.deepEqual([entry.risk, entry.effect, entry.changesData, entry.sessionClass], [op.risk, EFFECT[op.risk], true, 'S1'], op.name);
    assert.deepEqual([entry.annotations.readOnlyHint, entry.annotations.idempotentHint, entry.annotations.destructiveHint, entry.annotations.openWorldHint], [false, false, op.risk === 'destructive', true], op.name);
    assert.ok([...entry.description].length <= 400, `${op.name}: ${[...entry.description].length}`);
    assert.match(entry.description, /меняет данные службы|Удаление данных службы/, `${op.name}: предупреждение об изменении данных`);
    assert.ok(!/можно откатить|откат возможен|восстанавлива|вернёт назад/i.test(entry.description), `${op.name}: откат не обещается`);
    assert.deepEqual([entry.domain, [...entry.data]], ['access-group', ['access-policy']], op.name);
  }
});

test('описания двух security-операций и удалений называют последствия по PDF, не больше: AddSubAccessGroup — территория, уже входящая в другую подгруппу, будет удалена из неё; SetInheritedAccessGroups — порядок задаёт приоритет, пустой массив отменяет наследование; Delete* — каскады не описаны', () => {
  const text = (name: string) => REGISTRY.find((item) => item.name === name)!.operation!.description;   // `!`: имя операции взято из реестра, у записи есть operation
  assert.match(text('AddSubAccessGroup'), /уже входящая в другую подгруппу[^.]*удалена/);
  assert.match(text('SetInheritedAccessGroups'), /порядок[^.]*приоритет/);
  assert.match(text('SetInheritedAccessGroups'), /пустой массив отменяет/);
  for (const name of ['DeleteAccessGroup', 'DeleteSubAccessGroup']) assert.match(text(name), /не описан/, `${name}: честно сказано о неописанном`);
});
