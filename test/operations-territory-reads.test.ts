// Чтения территорий (топология, подгруппы доступа, состояние оборудования; S1): вход и выход четырёх ЧТЕНИЙ — GetTerritoriesHierarhy, GetTerritorySubItems, GetSubAccessGroups, GetHardwareState
// (массивы записей БЕЗ поля Result, resultPolicy value, paging local) на ШТАТНОМ реестре и тестовом двойнике SOAP на loopback. Ожидаемые XML и data построены независимо от кода (expected-xml.ts, territory-reads-kit.ts, BigInt).
//  • обе версии SOAP: порядок полей запроса, GUID (нулевой, регистр), territoryIDs пропуск / [] / список с повтором / 10 000 GUID (массив не усекается);
//  • все поля записей и цепочка Territory → TerritoryWithComponent ($type только по xsi:type ответа), TYPE unsignedByte, FEATURE_MASK long и State unsignedLong — точные десятичные строки на границах,
//    SubAccessGroup.Territories пропуск ≠ [] ≠ список, nil-позиции;: пустой массив / отсутствие результата (Absent) / xsi:nil результата (bad_receipt) / повтор элемента результата;
//  • запись неверной формы, чужой xsi:type, переполнение 64-бит — xml_invalid без усечённого ответа; неверные аргументы без сети. Страницы, бюджеты и кадр — operations-territory-reads-paging.test.ts; транспорт, утечки, ссылки — operations-territory-reads-transport.test.ts.
import assert from 'node:assert/strict';
import test from 'node:test';
import type { JsonObject } from '../contracts/kernel.d.mts';
import { REGISTRY } from '../src/registry.ts';
import type { FieldEntry } from './helpers/expected-xml.ts';
import { bodiesOf, callOnceFrame as callOnce, nilElement, s1Posts, wrap } from './helpers/op-kit.ts';
import type { CallOnceOptions } from './helpers/op-kit.ts';
import type { CycleFrame } from './helpers/op-cycles.ts';
import {
  G, NAMES, OPERATIONS, ZERO, hierarchyData, hierarchyReply, stateData, stateFields, stateXml, statesData, statesReply, subGroupData, subGroupFields, subGroupXml, subGroupsData, subGroupsReply,
  subItemsData, subItemsReply, territoryData, territoryFields, territoryXml, arrayReply,
} from './helpers/territory-reads-kit.ts';
import type { Field, OperationName, SubGroupExtra, TerritoryKind, TerritorySpec } from './helpers/territory-reads-kit.ts';

const VERSIONS = ['1.1', '1.2'] as const;
// Кадр с полем `mcp.dataState` (у `CycleFrame` его нет). Данные чтения — массив записей; индексы 0–5 задают сценарии (иначе TypeError, как и раньше): у nil-позиции тип записи условный.
type Frame = Omit<CycleFrame, 'structuredContent'> & { readonly structuredContent: CycleFrame['structuredContent'] & { readonly mcp?: { readonly dataState?: string | undefined } } };
type Rows = JsonObject[] & Record<0 | 1 | 2 | 3 | 4 | 5, JsonObject>;
// `as`: форма data чтения — массив записей. `!`: `mcp`/`error` проверяемого кадра есть по замыслу теста; иначе TypeError, как и раньше.
const data = (frame: Frame) => frame.structuredContent.data as Rows;
const mcp = (frame: Frame) => frame.structuredContent.mcp!;
const errorOf = (frame: Frame) => frame.structuredContent.error!;
const call = (name: OperationName, contents: string, extra: Omit<CallOnceOptions, 'name' | 'args' | 'contents'> = {}) => callOnce({ name, args: OPERATIONS[name].args, contents, ...extra });

// ───────────── ─────────────

test('точный POST внутреннего цикла в обеих версиях SOAP — GetTerritoriesHierarhy (только sessionID), GetTerritorySubItems (sessionID, TerraID), GetSubAccessGroups (sessionID, accessGroupID), GetHardwareState (sessionID, territoryIDs); три POST', async () => {
  const empty = { GetTerritoriesHierarhy: hierarchyReply([]), GetTerritorySubItems: subItemsReply([]), GetSubAccessGroups: subGroupsReply([]), GetHardwareState: statesReply([]) };
  for (const name of NAMES) for (const version of VERSIONS) {
    const { run, frame } = await call(name, empty[name], { version });
    assert.equal(frame.isError, undefined, `${name} SOAP ${version}`);
    assert.deepEqual(bodiesOf(run), s1Posts(version, name, OPERATIONS[name].fields), `${name} SOAP ${version}: три POST точно`);
    assert.equal(run.posts.length, 3);
  }
});

test('GUID-аргументы TerraID и accessGroupID: нулевой, нижний и верхний регистр, смешанный — передаются как заданы (регистр сохраняется), разные точные XML', async () => {
  const ids = [ZERO, G(0xa1), 'AABBCCDD-0E0F-4A0B-8C0D-0E0F0A0B0C0D', 'aaBBccDD-0e0f-4A0b-8C0d-0E0f0A0b0C0d'];
  for (const [name, arg, reply] of [['GetTerritorySubItems', 'TerraID', subItemsReply([])], ['GetSubAccessGroups', 'accessGroupID', subGroupsReply([])]] as const) {
    const seen = new Set();
    for (const id of ids) for (const version of VERSIONS) {
      const { run } = await callOnce({ name, args: { [arg]: id }, version, contents: reply });
      assert.deepEqual(bodiesOf(run), s1Posts(version, name, [[arg, id]]), `${name} SOAP ${version} ${id}`);
      seen.add(bodiesOf(run)[1]);
    }
    assert.equal(seen.size, ids.length * 2, `${name}: все значения различимы`);
  }
});

test('GetHardwareState: territoryIDs пропущен / [] / 1 / дубликаты и порядок сохраняются / 10 000 GUID — разные точные XML обеих версий (пропуск ≠ []), массив не усекается и не дробится (три POST)', async () => {
  const dup = [G(3), G(1), G(3), G(2)];
  const many = Array.from({ length: 10_000 }, (_, i) => G(i % 977));
  const list = (ids: readonly string[]): FieldEntry => ['territoryIDs', ids.map((id): FieldEntry => ['guid', id])];
  const cases: readonly (readonly [args: JsonObject, fields: readonly FieldEntry[]])[] = [[{}, []], [{ territoryIDs: [] }, [['territoryIDs', []]]], [{ territoryIDs: [G(1)] }, [list([G(1)])]], [{ territoryIDs: dup }, [list(dup)]], [{ territoryIDs: many }, [list(many)]],
    [{ territoryIDs: [ZERO, 'AABBCCDD-0E0F-4A0B-8C0D-0E0F0A0B0C0D'] }, [list([ZERO, 'AABBCCDD-0E0F-4A0B-8C0D-0E0F0A0B0C0D'])]]];
  const seen = new Set();
  for (const [args, fields] of cases) for (const version of VERSIONS) {
    const { run, frame } = await callOnce({ name: 'GetHardwareState', args, version, contents: statesReply([]) });
    assert.equal(frame.isError, undefined, JSON.stringify(args).slice(0, 60));
    assert.deepEqual(bodiesOf(run), s1Posts(version, 'GetHardwareState', fields), `SOAP ${version}: ${JSON.stringify(args).slice(0, 60)}`);
    assert.equal(run.posts.length, 3, 'массив не разбивается на несколько вызовов');
    seen.add(bodiesOf(run)[1]);
  }
  assert.equal(seen.size, cases.length * 2, 'пропуск, [] и значения — разные тела');
});

// ───────────── территории ─────────────

test('GetTerritoriesHierarhy: элементы Territory без xsi:type, с xsi:type=Territory и с xsi:type=TerritoryWithComponent — все поля цепочки под WSDL-именами, $type только по xsi:type ответа, nil-позиция null; обе версии SOAP', async () => {
  const specs: (TerritorySpec | null)[] = [['territory', {}, { typed: false }], ['territory', { ID: G(0x21), TYPE: '0', NAME: undefined, DESC: undefined }, { typed: true }], ['component', { ID: G(0x22), TYPE: '3', FEATURE_MASK: '4611686018427387904' }], null,
    ['territory', { ID: G(0x23), NAME: '', DESC: '' }, { typed: false }]];
  for (const version of VERSIONS) {
    const { frame } = await call('GetTerritoriesHierarhy', hierarchyReply(specs), { version });
    assert.equal(frame.isError, undefined, `SOAP ${version}`);
    assert.deepEqual(data(frame), hierarchyData(specs), `SOAP ${version}`);
    assert.deepEqual(data(frame)[0], { ID: G(0x11), TYPE: 1, NAME: 'Дверь 1', DESC: 'Описание', PARENT_ID: G(0x10) }, 'литерал: запись без $type');
    assert.deepEqual(data(frame)[2], { $type: 'TerritoryWithComponent', ID: G(0x22), TYPE: 3, NAME: 'Дверь 1', DESC: 'Описание', PARENT_ID: G(0x10), COMPONENT_ID: G(0x12), FEATURE_MASK: '4611686018427387904' }, 'литерал: компонент');
    assert.equal(Object.hasOwn(data(frame)[1], '$type'), false, 'xsi:type, равный объявленному типу элемента (Territory), $type не даёт — запись и так этого типа (types-decode.ts)');
    assert.equal(Object.hasOwn(data(frame)[1], 'NAME') || Object.hasOwn(data(frame)[1], 'DESC'), false, 'пропуск NAME и DESC ≠ пустая строка');
    assert.deepEqual([data(frame)[4].NAME, data(frame)[4].DESC], ['', ''], 'пустое значение отличается от отсутствующего');
    assert.equal(data(frame)[3], null);
    assert.equal(frame.content[0].text, JSON.stringify(frame.structuredContent), 'content — полная копия structuredContent');
  }
});

test('GetTerritorySubItems: три формы элемента BaseTerritory (без xsi:type — 4 поля; Territory — +PARENT_ID; TerritoryWithComponent — +COMPONENT_ID, FEATURE_MASK) выдаются под WSDL-именами, $type по xsi:type; nil-позиция', async () => {
  const specs: (TerritorySpec | null)[] = [['base', {}, { typed: false }], ['territory', { ID: G(0x24) }], ['component', { ID: G(0x25), TYPE: '2' }], null, ['base', { ID: G(0x26), NAME: undefined }, { typed: false }], ['base', { ID: G(0x27) }, { type: 'BaseTerritory' }]];
  for (const version of VERSIONS) {
    const { frame } = await call('GetTerritorySubItems', subItemsReply(specs), { version });
    assert.equal(frame.isError, undefined, `SOAP ${version}`);
    assert.deepEqual(data(frame), subItemsData(specs), `SOAP ${version}`);
    assert.deepEqual(data(frame)[0], { ID: G(0x11), TYPE: 1, NAME: 'Дверь 1', DESC: 'Описание' }, 'литерал: BaseTerritory — только четыре поля');
    assert.equal(data(frame)[1].$type, 'Territory');
    assert.equal(data(frame)[2].$type, 'TerritoryWithComponent');
    assert.equal(Object.hasOwn(data(frame)[0], '$type'), false);
    assert.equal(Object.hasOwn(data(frame)[5], '$type'), false, 'xsi:type, равный объявленному BaseTerritory, $type не даёт');
  }
});

test('TYPE (xs:unsignedByte) и FEATURE_MASK (xs:long) — точные значения на границах: TYPE 0 и 255 числом, FEATURE_MASK 0, −1, 2^53+1, 2^63−1, −2^63 — каноническая десятичная строка без потери точности (дробная часть не округляется)', async () => {
  const masks = ['0', '-1', '9007199254740993', '9223372036854775807', '-9223372036854775808', '4611686018427387904'];
  const expectedMasks = masks.map((mask) => BigInt(mask).toString());
  const specs = masks.map((mask, i): TerritorySpec => ['component', { ID: G(0x30 + i), TYPE: String(i % 2 === 0 ? 0 : 255), FEATURE_MASK: mask }]);
  for (const name of ['GetTerritoriesHierarhy', 'GetTerritorySubItems'] as const) {
    const reply = name === 'GetTerritoriesHierarhy' ? hierarchyReply(specs) : subItemsReply(specs);
    const { frame } = await call(name, reply);
    assert.equal(frame.isError, undefined, name);
    assert.deepEqual(data(frame).map((record) => record.FEATURE_MASK), expectedMasks, `${name}: FEATURE_MASK десятичной строкой`);
    assert.deepEqual(data(frame).map((record) => record.TYPE), specs.map((_, i) => (i % 2 === 0 ? 0 : 255)), `${name}: TYPE числом`);
    assert.ok(data(frame).every((record) => typeof record.FEATURE_MASK === 'string'));
  }
});

test('юникод, пробелы и экранирование в NAME/DESC сохраняются без обрезки и нормализации; значение нулевого GUID в ID, PARENT_ID, COMPONENT_ID — обычное значение', async () => {
  const text = (value: string) => value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const raw = ['  Дверь <1> & «Ж😀»  ', ' ', 'line\nbreak'];
  const items = raw.map((value, i) => territoryXml('Territory', 'territory', { ID: ZERO, PARENT_ID: ZERO, NAME: text(value), DESC: text(`d${i}`) }, { typed: false }));
  const { frame } = await call('GetTerritoriesHierarhy', arrayReply('GetTerritoriesHierarhy', 'Territory', items));
  assert.deepEqual(data(frame).map((record) => record.NAME), raw);
  assert.deepEqual(data(frame).map((record) => [record.ID, record.PARENT_ID]), raw.map(() => [ZERO, ZERO]));
  const { frame: sub } = await call('GetTerritorySubItems', arrayReply('GetTerritorySubItems', 'BaseTerritory', [territoryXml('BaseTerritory', 'component', { COMPONENT_ID: ZERO, ID: ZERO })]));
  assert.deepEqual(data(sub)[0].COMPONENT_ID, ZERO);
});

// ───────────── SubAccessGroup, HardwareState ─────────────

test('GetSubAccessGroups: все поля SubAccessGroup — SubGroupID, ScheduleID, Territories; пропуск Territories ≠ [] ≠ список (повторы и порядок сохраняются), nil-позиция null, нулевые GUID — обычные значения; обе версии SOAP', async () => {
  const many = Array.from({ length: 40 }, (_, i) => G(i % 9));
  const specs: (SubGroupExtra | null)[] = [{}, { SubGroupID: G(0x41), Territories: undefined }, { SubGroupID: G(0x42), Territories: [] }, null, { SubGroupID: ZERO, ScheduleID: ZERO, Territories: [ZERO, ZERO] }, { SubGroupID: G(0x43), Territories: many }];
  for (const version of VERSIONS) {
    const { frame } = await call('GetSubAccessGroups', subGroupsReply(specs), { version });
    assert.equal(frame.isError, undefined, `SOAP ${version}`);
    assert.deepEqual(data(frame), subGroupsData(specs), `SOAP ${version}`);
    assert.deepEqual(data(frame)[0], { SubGroupID: G(0x21), ScheduleID: G(0x22), Territories: [G(0x23), G(0x24)] }, 'литерал');
    assert.equal(Object.hasOwn(data(frame)[1], 'Territories'), false, 'пропуск Territories — без ключа');
    assert.deepEqual(data(frame)[2].Territories, [], 'пустой контейнер — []');
    assert.equal(data(frame)[3], null);
    assert.deepEqual(data(frame)[5].Territories, many, 'порядок и повторы сохранены');
  }
});

test('GetHardwareState: State (xs:unsignedLong) — 0, 2^31, 2^53+1, 2^64−1 точные десятичные строки (в том числе лексика с «+» и ведущими нулями — каноническая форма), 2^64 и отрицательное — xml_invalid; нулевой TerritoryID — значение', async () => {
  const states = ['0', '2147483648', '9007199254740993', '18446744073709551615', '+7', '0042'];
  const specs = states.map((State, i) => ({ TerritoryID: i === 0 ? ZERO : G(0x50 + i), State }));
  for (const version of VERSIONS) {
    const { frame } = await call('GetHardwareState', statesReply(specs), { version });
    assert.equal(frame.isError, undefined, `SOAP ${version}`);
    assert.deepEqual(data(frame).map((record) => record.State), ['0', '2147483648', '9007199254740993', '18446744073709551615', '7', '42'], 'State десятичной строкой');
    assert.deepEqual(data(frame), statesData(specs));
    assert.equal(data(frame)[0].TerritoryID, ZERO);
  }
  for (const State of ['18446744073709551616', '-1', '1.5', '', 'abc', '0x10']) {
    const { frame } = await call('GetHardwareState', statesReply([{ State }]));
    assert.deepEqual([frame.isError, errorOf(frame).code, 'data' in frame.structuredContent], [true, 'xml_invalid', false], `State=${JSON.stringify(State)}`);
  }
});

// ───────────── ─────────────

test('пустой массив, отсутствие результата и xsi:nil результата — три разных исхода (пусто / Absent без data и без isError / bad_receipt); массив из одного nil — [null]; результат отказа службы кодируется только Fault (поля Result нет)', async () => {
  for (const name of NAMES) {
    const empty = (await call(name, `<${name}Result/>`)).frame;
    assert.equal(empty.isError, undefined, name);
    assert.deepEqual(data(empty), [], `${name}: пустой контейнер — []`);
    const absent = (await call(name, '')).frame;
    assert.equal(absent.isError, undefined, `${name}: отсутствие результата у чтения — не ошибка`);
    assert.deepEqual(['data' in absent.structuredContent, mcp(absent).dataState, mcp(absent).outcome], [false, 'absent', undefined], `${name}: data нет (не [] и не null), исхода записи нет`);
    const nil = (await call(name, nilElement(`${name}Result`))).frame;
    assert.deepEqual([nil.isError, errorOf(nil).code, errorOf(nil).outcome], [true, 'bad_receipt', null], `${name}: xsi:nil на не-nillable результате — ошибка квитанции, исход чтения null`);
    const onlyNil = (await call(name, wrap(`${name}Result`, nilElement({ GetTerritoriesHierarhy: 'Territory', GetTerritorySubItems: 'BaseTerritory', GetSubAccessGroups: 'SubAccessGroup', GetHardwareState: 'HardwareState' }[name])))).frame;
    assert.deepEqual(data(onlyNil), [null], `${name}: nil-позиция сохраняется`);
  }
});

test('повтор элемента результата и чужой элемент в ответе метода — ошибка без data (повторный результат — bad_receipt, чужой элемент — xml_invalid) и без усечённого ответа; код фиксируется фактический', async () => {
  const outcomes: [string, string, string][] = [];
  for (const name of NAMES) {
    const twice = (await call(name, `<${name}Result/><${name}Result/>`)).frame;
    assert.deepEqual([twice.isError, 'data' in twice.structuredContent], [true, false], `${name}: повтор результата`);
    const alien = (await call(name, `<Чужой/>`)).frame;
    assert.deepEqual([alien.isError, 'data' in alien.structuredContent], [true, false], `${name}: чужой элемент`);
    outcomes.push([name, errorOf(twice).code, errorOf(alien).code]);
  }
  assert.deepEqual(outcomes.map(([, repeated]) => repeated), NAMES.map(() => 'bad_receipt'));
  assert.deepEqual(outcomes.map(([, , foreign]) => foreign), NAMES.map(() => 'xml_invalid'));
});

// ───────────── запись неверной формы ─────────────

// `!`: у записи территории не меньше четырёх полей (порядок WSDL); иначе перестановка падала бы с TypeError, как и раньше.
const territoryBroken = (element: string, kind: TerritoryKind) => {
  const f = territoryFields(kind);
  const without = (key: string) => f.filter(([k]) => k !== key);
  const xml = (fields: readonly Field[], type?: string) => `<${element}${type ? ` xmlns:i="http://www.w3.org/2001/XMLSchema-instance" i:type="${type}"` : ''}>${fields.filter(([, v]) => v !== undefined).map(([k, v]) => `<${k}>${v}</${k}>`).join('')}</${element}>`;
  const swapped = [f[1]!, f[0]!, ...f.slice(2)];
  const cases = [xml([...f, ['EXTRA', '1']]), xml(without('ID')), xml(without('TYPE')), xml(territoryFields(kind, { TYPE: '256' })), xml(territoryFields(kind, { TYPE: '-1' })), xml(territoryFields(kind, { TYPE: '' })),
    xml(territoryFields(kind, { ID: 'не-guid' })), xml(swapped), xml(f, 'НетТакогоТипа'), xml(f, 'SubAccessGroup'), xml(f, 'HardwareState'), `<Чужой>${f.map(([k, v]) => `<${k}>${v}</${k}>`).join('')}</Чужой>`,
    xml([f[0]!, f[1]!, f[3]!, f[2]!, ...f.slice(4)])];
  if (kind !== 'base') cases.push(xml(without('PARENT_ID'), kind === 'territory' ? 'Territory' : 'TerritoryWithComponent'), xml(territoryFields(kind, { PARENT_ID: 'x' })));
  if (kind === 'component') cases.push(xml(without('COMPONENT_ID'), 'TerritoryWithComponent'), xml(without('FEATURE_MASK'), 'TerritoryWithComponent'), xml(territoryFields(kind, { FEATURE_MASK: '9223372036854775808' }), 'TerritoryWithComponent'),
    xml(territoryFields(kind, { FEATURE_MASK: '-9223372036854775809' }), 'TerritoryWithComponent'), xml(territoryFields(kind, { FEATURE_MASK: '1.5' }), 'TerritoryWithComponent'), xml(territoryFields(kind, { COMPONENT_ID: 'не-guid' }), 'TerritoryWithComponent'));
  return cases;
};

test('GetTerritoriesHierarhy: запись неверной формы (лишнее поле, нет ID/TYPE/PARENT_ID, TYPE вне 0…255, не-GUID, чужой порядок, чужой или неродственный xsi:type, чужой элемент, FEATURE_MASK вне диапазона long, нет COMPONENT_ID) — xml_invalid, без data и без усечённого ответа', async () => {
  const parentType = `<Territory xmlns:i="http://www.w3.org/2001/XMLSchema-instance" i:type="BaseTerritory">${territoryFields('territory').map(([k, v]) => `<${k}>${v}</${k}>`).join('')}</Territory>`;
  const bad = [...territoryBroken('Territory', 'territory'), ...territoryBroken('Territory', 'component').slice(-6), parentType];
  for (const element of bad) {
    const { frame } = await call('GetTerritoriesHierarhy', wrap('GetTerritoriesHierarhyResult', element));
    assert.deepEqual([frame.isError, errorOf(frame).code, 'data' in frame.structuredContent], [true, 'xml_invalid', false], element.slice(0, 120));
  }
});

test('GetTerritorySubItems: запись неверной формы для всех трёх видов элемента (лишнее поле, нет обязательных, TYPE вне диапазона, не-GUID, порядок, чужой xsi:type, FEATURE_MASK вне long) — xml_invalid, без data', async () => {
  const bad = [...territoryBroken('BaseTerritory', 'base'), ...territoryBroken('BaseTerritory', 'territory'), ...territoryBroken('BaseTerritory', 'component')];
  for (const element of bad) {
    const { frame } = await call('GetTerritorySubItems', wrap('GetTerritorySubItemsResult', element));
    assert.deepEqual([frame.isError, errorOf(frame).code, 'data' in frame.structuredContent], [true, 'xml_invalid', false], element.slice(0, 120));
  }
});

test('GetSubAccessGroups: запись неверной формы (лишнее поле, нет SubGroupID или ScheduleID, не-GUID в поле и в Territories, чужой порядок, xsi:nil на не-nillable Territories, неизвестный xsi:type, чужой элемент массива) — xml_invalid, без data', async () => {
  const f = subGroupFields();   // `!`: у SubAccessGroup три поля
  const bad = [
    subGroupXml([...f, ['EXTRA', '1']]), subGroupXml(f.filter(([k]) => k !== 'SubGroupID')), subGroupXml(f.filter(([k]) => k !== 'ScheduleID')), subGroupXml(subGroupFields({ SubGroupID: 'не-guid' })),
    subGroupXml([f[1]!, f[0]!, f[2]!]), subGroupXml([f[0]!, f[1]!, ['Territories', '<guid>не-guid</guid>']]), subGroupXml([f[0]!, f[1]!, ['Territories', '<другой>1</другой>']]),
    `<SubAccessGroup><SubGroupID>${G(1)}</SubGroupID><ScheduleID>${G(2)}</ScheduleID>${nilElement('Territories')}</SubAccessGroup>`,
    `<SubAccessGroup xmlns:i="http://www.w3.org/2001/XMLSchema-instance" i:type="НетТакогоТипа"><SubGroupID>${G(1)}</SubGroupID><ScheduleID>${G(2)}</ScheduleID></SubAccessGroup>`,
    `<Чужой><SubGroupID>${G(1)}</SubGroupID><ScheduleID>${G(2)}</ScheduleID></Чужой>`,
  ];
  for (const element of bad) {
    const { frame } = await call('GetSubAccessGroups', wrap('GetSubAccessGroupsResult', element));
    assert.deepEqual([frame.isError, errorOf(frame).code, 'data' in frame.structuredContent], [true, 'xml_invalid', false], element.slice(0, 120));
  }
});

test('GetHardwareState: запись неверной формы (лишнее поле, нет TerritoryID или State, не-GUID, чужой порядок, неизвестный xsi:type, чужой элемент) — xml_invalid, без data', async () => {
  const f = stateFields();
  const bad = [
    stateXml([...f, ['EXTRA', '1']]), stateXml(f.filter(([k]) => k !== 'TerritoryID')), stateXml(f.filter(([k]) => k !== 'State')), stateXml(stateFields({ TerritoryID: 'не-guid' })), stateXml([f[1]!, f[0]!]),   // `!`: у HardwareState два поля
    `<HardwareState xmlns:i="http://www.w3.org/2001/XMLSchema-instance" i:type="НетТакогоТипа"><TerritoryID>${G(1)}</TerritoryID><State>1</State></HardwareState>`,
    `<Чужой><TerritoryID>${G(1)}</TerritoryID><State>1</State></Чужой>`, `<HardwareState><TerritoryID>${G(1)}</TerritoryID><State ${'xmlns:i="http://www.w3.org/2001/XMLSchema-instance" i:nil="true"'}/></HardwareState>`,
  ];
  for (const element of bad) {
    const { frame } = await call('GetHardwareState', wrap('GetHardwareStateResult', element));
    assert.deepEqual([frame.isError, errorOf(frame).code, 'data' in frame.structuredContent], [true, 'xml_invalid', false], element.slice(0, 120));
  }
});

// ───────────── вход ─────────────

const BAD_ARGS: readonly (readonly [name: string, args: JsonObject])[] = [
  ['GetTerritoriesHierarhy', { лишний: 1 }], ['GetTerritoriesHierarhy', { TerraID: G(1) }], ['GetTerritoriesHierarhy', { sessionRef: 'чужая' }],
  ['GetTerritorySubItems', {}], ['GetTerritorySubItems', { TerraID: 'zzz' }], ['GetTerritorySubItems', { TerraID: null }], ['GetTerritorySubItems', { TerraID: 5 }], ['GetTerritorySubItems', { TerraID: G(1), лишний: 1 }], ['GetTerritorySubItems', { terraID: G(1) }], ['GetTerritorySubItems', { sessionRef: 'чужая', TerraID: G(1) }],
  ['GetSubAccessGroups', {}], ['GetSubAccessGroups', { accessGroupID: 'zzz' }], ['GetSubAccessGroups', { accessGroupID: null }], ['GetSubAccessGroups', { accessGroupID: [G(1)] }], ['GetSubAccessGroups', { accessGroupID: G(1), лишний: 1 }], ['GetSubAccessGroups', { sessionRef: 'чужая', accessGroupID: G(1) }],
  ['GetHardwareState', { territoryIDs: null }], ['GetHardwareState', { territoryIDs: ['не-guid'] }], ['GetHardwareState', { territoryIDs: [null] }], ['GetHardwareState', { territoryIDs: G(1) }], ['GetHardwareState', { territoryIDs: [5] }],
  ['GetHardwareState', { лишний: 1 }], ['GetHardwareState', { sessionRef: 'чужая' }],
];

test('неверные аргументы четырёх чтений (GUID, nil, не массив, обязательный пропущен, чужие поля, чужая ссылка): отказ до сети — код, ноль POST и ноль TCP', async () => {
  for (const [name, args] of BAD_ARGS) {
    const { run, frame } = await callOnce({ name, args, replies: [] });
    const text = `${name} ${JSON.stringify(args)}`;
    assert.equal(frame.isError, true, text);
    assert.ok(['invalid_arguments', 'ref_invalid'].includes(errorOf(frame).code), `${text}: ${errorOf(frame).code}`);
    assert.deepEqual([run.counters.tcp, run.counters.posts], [0, 0], `${text}: сеть не использовалась`);
  }
});

// ───────────── декларации ─────────────

const ROWS = Object.freeze({
  GetTerritoriesHierarhy: ['territory', ['topology']], GetTerritorySubItems: ['territory', ['topology']], GetSubAccessGroups: ['access-group', ['access-policy']], GetHardwareState: ['hardware', ['hardware-state']],
});
test('чтения объявлены честно: risk read, effect read, changesData false, readOnlyHint=true и idempotentHint=true, paging local, S1; метки — базовые строки; описание ≤400 символов и предупреждает об истории чата и журналах хоста («зависит от хоста»)', () => {
  for (const name of NAMES) {
    const entry = REGISTRY.find((item) => item.name === name)!.operation!;   // `!`: чтение есть в штатном реестре с операцией
    assert.deepEqual([entry.risk, entry.effect, entry.changesData, entry.sessionClass, entry.resultPolicy, entry.paging], ['read', 'read', false, 'S1', 'value', 'local'], name);
    assert.deepEqual([entry.annotations.readOnlyHint, entry.annotations.idempotentHint, entry.annotations.destructiveHint, entry.annotations.openWorldHint], [true, true, false, true], name);
    assert.ok([...entry.description].length <= 400, `${name}: ${[...entry.description].length}`);
    assert.match(entry.description, /истори\S* чата и журнал\S* хоста/, `${name}: предупреждение об истории чата и журналах хоста`);
    assert.match(entry.description, /зависит от хоста/, name);
    assert.deepEqual([entry.domain, [...entry.data]], ROWS[name], name);
    assert.equal(entry.projection.result, `${name}Result`, 'результат — единственное поле ответа, без Result службы');
  }
});

test('ожидаемые значения теста независимы от кода: kit строит те же записи для набора territoryData и stateData (контроль оснастки)', () => {
  assert.deepEqual(territoryData('component', { FEATURE_MASK: '-1' }).FEATURE_MASK, '-1');
  assert.deepEqual(stateData({ State: '+7' }).State, '7');
  assert.deepEqual(subGroupData({ Territories: undefined }), { SubGroupID: G(0x21), ScheduleID: G(0x22) });
  assert.deepEqual(hierarchyData([null]), [null]);
  assert.deepEqual(statesData([{}]).length, 1);
});
