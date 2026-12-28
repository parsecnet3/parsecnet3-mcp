import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import type { Risk } from '../contracts/kernel.d.mts';
import { SDK_OPERATIONS, SDK_RELEASE } from '../src/v2/inventory.ts';
import type { SdkOperationRow } from '../src/v2/inventory.ts';
import { model } from './helpers/wsdl-facts.ts';

/** Операция, тип и поле компактной модели снимка фактов WSDL. */
type WsdlOperation = (typeof model.operations)[number];
type WsdlType = (typeof model.complexTypes)[number];
type WsdlField = WsdlType['fields'][number];
/** Строка подписи поля: имя, тип, minOccurs, maxOccurs, nillable. */
type FieldRow = [name: string, type: string, min: number, max: string | number, nillable: boolean];
/** Строка проверяемых видов данных: имя операции, область, вид данных. */
type CategoryRow = readonly [name: string, domain: string, data: string];
/** Часть собственной карты рисков `data/function-risk.json`, которую читает тест. */
type RiskEntry = { readonly class: Risk; readonly classBasis: string };
type RiskMap = {
  readonly release: string;
  readonly classes: Readonly<Record<string, unknown>>;
  readonly classBasis: Readonly<Record<string, unknown>>;
  readonly operations: Readonly<Record<string, RiskEntry>>;
};

// Структура контракта — из снимка фактов test/fixtures/wsdl-facts.json (сверка снимка с самим WSDL — второй контур, test/sdk/).
// Классы риска — из собственного артефакта data/function-risk.json (целостность — test/data-integrity.test.ts).
const RISK: RiskMap = JSON.parse(readFileSync(new URL('../data/function-risk.json', import.meta.url), 'utf8'));
const loadModel = () => model;

test('инвентарь 2026.09 — 156 уникальных неизменяемых строк без полей прав и покрытия', () => {
  assert.equal(SDK_RELEASE, '2026.09');
  assert.ok(Array.isArray(SDK_OPERATIONS));
  assert.equal(SDK_OPERATIONS.length, 156);
  assert.ok(Object.isFrozen(SDK_OPERATIONS));
  const names = new Set<string>();
  for (const row of SDK_OPERATIONS) {
    assert.ok(Object.isFrozen(row));
    assert.deepEqual(Reflect.ownKeys(row).sort(), ['data', 'domain', 'name', 'risk']);
    assert.match(row.name, /^[A-Z][A-Za-z0-9_]*$/);
    for (const key of ['domain', 'risk', 'data'] as const) {
      assert.match(row[key], /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/, `${row.name}: ${key}`);
    }
    assert.ok(!names.has(row.name), `Повтор операции ${row.name}`);
    names.add(row.name);
  }
  // `as`: тест нарочно мутирует замороженный массив и строку — проверяется отказ
  assert.throws(() => (SDK_OPERATIONS as SdkOperationRow[]).pop(), TypeError);
  assert.throws(() => { (SDK_OPERATIONS[0] as { risk: Risk }).risk = 'read'; }, TypeError);
});

test('имена и каждый класс риска сверены со снимком фактов WSDL и собственной картой рисков', async () => {
  const wsdl = loadModel();
  const risk = RISK;
  assert.equal(risk.release, SDK_RELEASE);

  const names = wsdl.operations.map(op => op.name).sort();
  assert.equal(names.length, 156);
  assert.equal(new Set(names).size, 156);
  assert.deepEqual(Object.keys(risk.operations).sort(), names);
  for (const [name, entry] of Object.entries(risk.operations)) {
    assert.ok(Object.hasOwn(risk.classes, entry.class), `${name}: класс ${entry.class} описан в classes`);
    assert.ok(Object.hasOwn(risk.classBasis, entry.classBasis), `${name}: основание ${entry.classBasis}`);
  }
  assert.deepEqual(SDK_OPERATIONS.map(op => op.name).sort(), names);

  const counts: Record<string, number> = {};
  for (const { name, risk: actual } of SDK_OPERATIONS) {
    assert.equal(actual, (risk.operations[name] as RiskEntry).class, name);   // `as`: имена инвентаря совпадают с картой (проверено выше)
    counts[actual] = (counts[actual] ?? 0) + 1;
  }
  assert.deepEqual(counts, { destructive: 15, hardware: 2, read: 79, security: 16, session: 4, write: 40 });
});

function assertCategories(expected: readonly CategoryRow[]) {
  const byName = new Map(SDK_OPERATIONS.map(row => [row.name, row]));
  for (const [name, domain, data] of expected) {
    const row = byName.get(name);
    assert.ok(row, `Нет ${name}`);
    assert.deepEqual([row.domain, row.data], [domain, data], name);
  }
}

test('календарные справочники: фиксированный SOAP 1.1, массивы с nil и иерархия типов из оригинала', async () => {
  const wsdl = loadModel();
  const types = Object.fromEntries(wsdl.complexTypes.map((t): [string, WsdlType] => [t.name,t]));
  const signature = (fields: readonly WsdlField[]) => fields.map((f): FieldRow => [f.name,f.type,f.minOccurs,f.maxOccurs,f.nillable]);
  const ns = 'http://parsec.ru/Parsec3IntergationService';
  for (const [name,item] of [['GetHolidays','Holiday'],['GetWorktimeSchedules','Schedule'],['GetAccessSchedules','Schedule']] as const) {
    const op=wsdl.operations.find(o=>o.name===name) as WsdlOperation;
    assert.equal(op.soapAction.soap11,`${ns}/${name}`);
    assert.equal(op.input.element,name);
    assert.deepEqual(signature(op.input.params),[['sessionID','guid',1,1,false]]);
    assert.equal(op.output.element,`${name}Response`);
    assert.deepEqual(signature(op.output.fields),[[`${name}Result`,`ArrayOf${item}`,0,1,false]]);
    assert.deepEqual(signature((types[`ArrayOf${item}`] as WsdlType).fields),[[item,item,0,'unbounded',true]]);   // `as`: тип есть в снимке — иначе TypeError на чтении, как и прежде
  }
  const chain: Readonly<Record<string, readonly [string | null, readonly (readonly [string, string, number])[]]>>={
    BaseObject:[null,[]],
    Holiday:['BaseObject',[['NAME','string',0],['MONTH','unsignedByte',1],['DAY','unsignedByte',1]]],
    Schedule:['BaseObject',[['ID','guid',1],['NAME','string',0]]],
    AccessSchedule:['Schedule',[['DESC','string',0],['IS_WEEK','boolean',1],['HOLIDAYS_ACTION','int',1]]],
    WorktimeSchedule:['AccessSchedule',[['HOURS_PER_WEEK','int',1],['HOURS_PER_DAY','int',1]]],
  };
  for(const [name,[base,fields]] of Object.entries(chain)){
    assert.equal((types[name] as WsdlType).base,base);
    assert.deepEqual(signature((types[name] as WsdlType).fields),fields.map(f=>[...f,1,false]));
  }
  // GetSchedule — тот же тип записи, но НЕ массив с nillable-элементами.
  const single=wsdl.operations.find(o=>o.name==='GetSchedule') as WsdlOperation;
  assert.equal(single.soapAction.soap11,`${ns}/GetSchedule`);
  assert.equal(single.input.element,'GetSchedule');
  assert.deepEqual(signature(single.input.params),[['sessionID','guid',1,1,false],['scheduleID','guid',1,1,false]]);
  assert.equal(single.output.element,'GetScheduleResponse');
  assert.deepEqual(signature(single.output.fields),[['GetScheduleResult','Schedule',0,1,false]]);
  for(const [base,expected] of [['Schedule',['AccessSchedule']],['AccessSchedule',['WorktimeSchedule']],['WorktimeSchedule',[]]] as const){
    assert.deepEqual(wsdl.complexTypes.filter(t=>t.base===base).map(t=>t.name),expected);
  }
});

test('оригинал WSDL: GetScheduleDetails и GetScheduleIntervals, вложенные массивы и поправки', async()=>{
  const wsdl=loadModel();
  const types=new Map<string, WsdlType>(wsdl.complexTypes.map(t=>[t.name,t]));
  const sig=(fields: readonly WsdlField[])=>fields.map((f): FieldRow=>[f.name,f.type,f.minOccurs,f.maxOccurs,f.nillable]);
  const field=(n: string,t: string,min=1): FieldRow=>[n,t,min,1,false];
  for(const [name,item,extra] of [
    ['GetScheduleDetails','ScheduleDay',[]],
    ['GetScheduleIntervals','TimeInterval',[field('from','dateTime'),field('to','dateTime')]],
  ] as const){
    const op=wsdl.operations.find(o=>o.name===name) as WsdlOperation;
    assert.equal(op.soapAction.soap11,`http://parsec.ru/Parsec3IntergationService/${name}`);
    assert.equal(op.input.element,name);
    assert.deepEqual(sig(op.input.params),[field('sessionID','guid'),field('scheduleID','guid'),...extra]);
    assert.equal(op.output.element,`${name}Response`);
    assert.deepEqual(sig(op.output.fields),[field(`${name}Result`,`ArrayOf${item}`,0)]);
    assert.deepEqual(sig(types.get(`ArrayOf${item}`)!.fields),[[item,item,0,'unbounded',true]]);
  }
  for(const [name,base,fields,derived] of [
    ['ScheduleDay','BaseObject',[field('DATE','dateTime'),field('INDEX','int'),field('INTERVALS','ArrayOfTimeInterval',0)],['ScheduleFix']],
    ['ScheduleFix','ScheduleDay',[field('ACTION','int')],[]],
    ['TimeInterval','BaseObject',[field('START','dateTime'),field('END','dateTime')],['WorktimeInterval']],
    ['WorktimeInterval','TimeInterval',[field('TYPE','int')],[]],
  ] as const){
    assert.equal(types.get(name)!.base,base);
    assert.deepEqual(sig(types.get(name)!.fields),fields);
    assert.deepEqual(wsdl.complexTypes.filter(t=>t.base===name).map(t=>t.name),derived);
  }
});

test('CreateWorktimeSchedule по WSDL: отдельная операция, необязательные schedule и days, ответ GuidResult', async () => {
  const wsdl = loadModel();
  const name = 'CreateWorktimeSchedule', op = wsdl.operations.find(o => o.name === name) as WsdlOperation;
  const sig = (fields: readonly WsdlField[]) => fields.map((f): FieldRow => [f.name, f.type, f.minOccurs, f.maxOccurs, f.nillable]);
  assert.equal(op.soapAction.soap11, `http://parsec.ru/Parsec3IntergationService/${name}`);
  assert.equal(op.input.element, name);
  assert.deepEqual(sig(op.input.params), [
    ['sessionID', 'guid', 1, 1, false], ['schedule', 'WorktimeSchedule', 0, 1, false], ['days', 'ArrayOfScheduleDay', 0, 1, false],
  ]);
  assert.equal(op.output.element, `${name}Response`);
  assert.deepEqual(sig(op.output.fields), [[`${name}Result`, 'GuidResult', 0, 1, false]]);
});

test('CreateOrgUnit по WSDL: необязательный orgUnit типа OrgUnit (не nillable), ответ GuidResult', async () => {
  const wsdl = loadModel();
  const name = 'CreateOrgUnit', op = wsdl.operations.find(o => o.name === name) as WsdlOperation;
  const sig = (fields: readonly WsdlField[]) => fields.map((f): FieldRow => [f.name, f.type, f.minOccurs, f.maxOccurs, f.nillable]);
  assert.equal(op.soapAction.soap11, `http://parsec.ru/Parsec3IntergationService/${name}`);
  assert.equal(op.input.element, name);
  assert.deepEqual(sig(op.input.params), [['sessionID', 'guid', 1, 1, false], ['orgUnit', 'OrgUnit', 0, 1, false]]);
  assert.equal(op.output.element, `${name}Response`);
  assert.deepEqual(sig(op.output.fields), [[`${name}Result`, 'GuidResult', 0, 1, false]]);
});

test('EventsSubscribeCheck по WSDL: два обязательных GUID, ответ BaseResult без Value', async () => {
  const wsdl = loadModel();
  const name = 'EventsSubscribeCheck', op = wsdl.operations.find(o => o.name === name) as WsdlOperation;
  const sig = (fields: readonly WsdlField[]) => fields.map((f): FieldRow => [f.name, f.type, f.minOccurs, f.maxOccurs, f.nillable]);
  assert.equal(op.soapAction.soap11, `http://parsec.ru/Parsec3IntergationService/${name}`);
  assert.equal(op.input.element, name);
  assert.deepEqual(sig(op.input.params), [['sessionID', 'guid', 1, 1, false], ['subscriptionID', 'guid', 1, 1, false]]);
  assert.equal(op.output.element, `${name}Response`);
  assert.deepEqual(sig(op.output.fields), [[`${name}Result`, 'BaseResult', 0, 1, false]]);
  const baseResult = wsdl.complexTypes.find(t => t.name === 'BaseResult') as WsdlType;
  assert.deepEqual(sig(baseResult.fields), [['Result', 'int', 1, 1, false], ['ErrorMessage', 'string', 0, 1, false]]);
  assert.deepEqual(wsdl.complexTypes.filter(t => t.base === 'BaseResult').map(t => t.name).includes('BaseResult'), false);
});

test('GetAccessGroups и GetPassageRoles по WSDL: только sessionID, массивы nillable-записей без производных типов и фиксированные поля', async () => {
  const wsdl = loadModel();
  const sig = (fields: readonly WsdlField[]) => fields.map((f): FieldRow => [f.name, f.type, f.minOccurs, f.maxOccurs, f.nillable]);
  const types = new Map<string, WsdlType>(wsdl.complexTypes.map(t => [t.name, t]));
  for (const [name, item, fields] of [
    ['GetAccessGroups', 'AccessGroup', [['ID', 'guid', 1, 1, false], ['NAME', 'string', 0, 1, false], ['IDENTIFTYPE', 'int', 1, 1, false]]],
    ['GetPassageRoles', 'PassageRole', [['ID', 'guid', 1, 1, false], ['NAME', 'string', 0, 1, false], ['DESCRIPTION', 'string', 0, 1, false]]],
  ] as const) {
    const op = wsdl.operations.find(o => o.name === name) as WsdlOperation;
    assert.equal(op.soapAction.soap11, `http://parsec.ru/Parsec3IntergationService/${name}`);
    assert.equal(op.input.element, name);
    assert.deepEqual(sig(op.input.params), [['sessionID', 'guid', 1, 1, false]]);
    assert.equal(op.output.element, `${name}Response`);
    assert.deepEqual(sig(op.output.fields), [[`${name}Result`, `ArrayOf${item}`, 0, 1, false]]);
    assert.deepEqual(sig(types.get(`ArrayOf${item}`)!.fields), [[item, item, 0, 'unbounded', true]]);
    assert.equal(types.get(item)!.base, 'BaseObject');
    assert.deepEqual(sig(types.get(item)!.fields), fields);
    assert.deepEqual(wsdl.complexTypes.filter(t => t.base === item).map(t => t.name), [], `${item}: производных типов нет`);
  }
});

test('оригинал WSDL: три чтения подразделений, точный аргумент GUID и форма одиночного/множественного результата', async()=>{
  const wsdl=loadModel();
  const fields=(list: readonly WsdlField[])=>list.map((f): FieldRow=>[f.name,f.type,f.minOccurs,f.maxOccurs,f.nillable]);
  const guid=(name: string): FieldRow=>[name,'guid',1,1,false];
  for(const [name,type] of [['GetOrgUnit','OrgUnit'],['GetRootOrgUnit','OrgUnit'],['GetOrgUnitsHierarhy','ArrayOfOrgUnit']] as const){
    const op=wsdl.operations.find(o=>o.name===name) as WsdlOperation;
    assert.equal(op.soapAction.soap11,`http://parsec.ru/Parsec3IntergationService/${name}`);
    assert.equal(op.input.element,name);
    assert.deepEqual(fields(op.input.params),name==='GetOrgUnit'?[guid('sessionID'),guid('orgUnitID')]:[guid('sessionID')]);
    assert.equal(op.output.element,`${name}Response`);
    assert.deepEqual(fields(op.output.fields),[[`${name}Result`,type,0,1,false]]);
  }
  const types=new Map<string, WsdlType>(wsdl.complexTypes.map(t=>[t.name,t]));
  assert.equal(types.get('BaseOrgUnit')!.base,'BaseObject');
  assert.deepEqual(fields(types.get('BaseOrgUnit')!.fields),[guid('ID'),['NAME','string',0,1,false],['DESC','string',0,1,false]]);
  assert.equal(types.get('OrgUnit')!.base,'BaseOrgUnit');
  assert.deepEqual(fields(types.get('OrgUnit')!.fields),[guid('PARENT_ID')]);
  assert.deepEqual(wsdl.complexTypes.filter(t=>t.base==='OrgUnit').map(t=>t.name),[]);
  assert.deepEqual(fields(types.get('ArrayOfOrgUnit')!.fields),[['OrgUnit','OrgUnit',0,'unbounded',true]]);
});

test('оригинал WSDL: имена, значения допполей и назначения графика имеют типизированный результат службы',async()=>{
  const wsdl=loadModel();
  const types=new Map<string, WsdlType>(wsdl.complexTypes.map(t=>[t.name,t]));
  const sig=(fields: readonly WsdlField[])=>fields.map((f): FieldRow=>[f.name,f.type,f.minOccurs,f.maxOccurs,f.nillable]);
  const field=(n: string,t: string,min=1): FieldRow=>[n,t,min,1,false];
  for(const [name,args,wrapper] of [
    ['GetObjectName',['objectID'],'StringResult'],
    ['GetPersonExtraFieldValueString',['personID','templateID'],'StringResult'],
    ['GetPersonWorktimeSchedule',['personID'],'GuidResult'],
  ] as const){
    const op=wsdl.operations.find(o=>o.name===name) as WsdlOperation;
    assert.equal(op.soapAction.soap11,`http://parsec.ru/Parsec3IntergationService/${name}`);
    assert.equal(op.input.element,name);
    assert.deepEqual(sig(op.input.params),['sessionID',...args].map(n=>field(n,'guid')));
    assert.equal(op.output.element,`${name}Response`);
    assert.deepEqual(sig(op.output.fields),[field(`${name}Result`,wrapper,0)]);
  }
  assert.deepEqual(sig(types.get('BaseResult')!.fields),[field('Result','int'),field('ErrorMessage','string',0)]);
  for(const [name,value,min] of [['StringResult','string',0],['GuidResult','guid',1]] as const){
    assert.equal(types.get(name)!.base,'BaseResult');
    assert.deepEqual(sig(types.get(name)!.fields),[field('Value',value,min)]);
  }
});

test('оригинал WSDL: все шесть перечней субъектов, в том числе FindVehicle, возвращают именно ArrayOfPerson',async()=>{
  const wsdl=loadModel();
  const types=new Map<string, WsdlType>(wsdl.complexTypes.map(t=>[t.name,t]));
  const sig=(fields: readonly WsdlField[])=>fields.map((f): FieldRow=>[f.name,f.type,f.minOccurs,f.maxOccurs,f.nillable]);
  const field=(n: string,t: string,min=1): FieldRow=>[n,t,min,1,false];
  const criteria=(names: readonly string[])=>names.map(n=>field(n,'string',0));
  const names=criteria(['lastname','firstname','middlename']);
  for(const [name,extra] of [
    ['FindPeople',names],['FindVisitors',names],['FindInBlackList',names],
    ['FindVehicle',criteria(['number','model','color'])],['GetBlackList',[]],
    ['GetPersonsChangedAfter',[field('orgID','guid'),field('dateFrom','dateTime'),field('includeSubOrg','boolean')]],
  ] as const){
    const op=wsdl.operations.find(o=>o.name===name) as WsdlOperation;
    assert.equal(op.soapAction.soap11,`http://parsec.ru/Parsec3IntergationService/${name}`);
    assert.equal(op.input.element,name);
    assert.deepEqual(sig(op.input.params),[field('sessionID','guid'),...extra]);
    assert.equal(op.output.element,`${name}Response`);
    assert.deepEqual(sig(op.output.fields),[field(`${name}Result`,'ArrayOfPerson',0)]);
  }
  assert.deepEqual(sig(types.get('ArrayOfPerson')!.fields),[['Person','Person',0,'unbounded',true]]);
  for(const [name,base,fields,derived] of [
    ['BasePerson','BaseObject',[field('ID','guid'),...criteria(['FIRST_NAME','LAST_NAME','MIDDLE_NAME','TAB_NUM'])],['Person']],
    ['Person','BasePerson',[field('ORG_ID','guid'),field('SUBJECT_TYPE','int',0)],['PersonWithPhoto']],
    ['PersonWithPhoto','Person',[field('PHOTO','base64Binary',0)],[]],
  ] as const){
    assert.equal(types.get(name)!.base,base);
    assert.deepEqual(sig(types.get(name)!.fields),fields);
    assert.deepEqual(wsdl.complexTypes.filter(t=>t.base===name).map(t=>t.name),derived);
  }
});

test('GetPersonScheduleFixes читает PersonScheduleFix, а не день общего расписания (оригинал WSDL)', async () => {
  const wsdl = loadModel();
  const name = 'GetPersonScheduleFixes';
  const op = wsdl.operations.find(o => o.name === name) as WsdlOperation;
  const sig = (fields: readonly WsdlField[]) => fields.map((f): FieldRow => [f.name, f.type, f.minOccurs, f.maxOccurs, f.nillable]);
  assert.equal(op.soapAction.soap11, `http://parsec.ru/Parsec3IntergationService/${name}`);
  assert.equal(op.input.element, name);
  assert.deepEqual(sig(op.input.params), [['sessionID','guid',1,1,false], ['personID','guid',1,1,false]]);
  assert.equal(op.output.element, `${name}Response`);
  assert.deepEqual(sig(op.output.fields), [[`${name}Result`,'ArrayOfPersonScheduleFix',0,1,false]]);
  const types = new Map<string, WsdlType>(wsdl.complexTypes.map(t => [t.name, t]));
  assert.deepEqual(sig(types.get('ArrayOfPersonScheduleFix')!.fields), [['PersonScheduleFix','PersonScheduleFix',0,'unbounded',true]]);
  const entry = types.get('PersonScheduleFix')!;
  assert.equal(entry.base, 'BaseObject');
  assert.deepEqual(sig(entry.fields), [
    ['FIX_ID','guid',1,1,false], ['PERSON_ID','guid',1,1,false], ['TYPE_ID','int',1,1,false],
    ['START','dateTime',1,1,false], ['END','dateTime',1,1,false], ['COMMENT','string',0,1,false],
  ]);
  assert.ok(!wsdl.complexTypes.some(t => t.base === entry.name));
});

test('запись поправок табеля: WSDL различает GuidResult и BaseResult; Delete требует два GUID', async () => {
  const wsdl = loadModel();
  const sig = (fields: readonly WsdlField[]) => fields.map((f): FieldRow => [f.name, f.type, f.minOccurs, f.maxOccurs, f.nillable]);
  const field = (name: string,type: string,min=1): FieldRow => [name,type,min,1,false];
  for (const [name,args,wrapper] of [
    ['AddPersonScheduleFix',[field('fix','PersonScheduleFix',0)],'GuidResult'],
    ['SavePersonScheduleFix',[field('fix','PersonScheduleFix',0)],'BaseResult'],
    ['DeletePersonScheduleFix',[field('personID','guid'),field('fixID','guid')],'BaseResult'],
  ] as const) {
    const op = wsdl.operations.find(o => o.name === name);
    assert.ok(op, name);
    assert.equal(op.soapAction.soap11, `http://parsec.ru/Parsec3IntergationService/${name}`);
    assert.equal(op.input.element, name);
    assert.deepEqual(sig(op.input.params), [field('sessionID','guid'),...args]);
    assert.equal(op.output.element, `${name}Response`);
    assert.deepEqual(sig(op.output.fields), [field(`${name}Result`,wrapper,0)]);
  }
  const types = new Map<string, WsdlType>(wsdl.complexTypes.map(t => [t.name,t]));
  assert.equal(types.get('GuidResult')!.base, 'BaseResult');
  assert.deepEqual(sig(types.get('GuidResult')!.fields), [field('Value','guid')]);
  assert.deepEqual(sig(types.get('BaseResult')!.fields), [field('Result','int'),field('ErrorMessage','string',0)]);
});

test('PersonSearch по WSDL: relation и два независимо необязательных anyType; результат ArrayOfPerson', async () => {
  const wsdl = loadModel();
  const name = 'PersonSearch';
  const op = wsdl.operations.find(o => o.name === name) as WsdlOperation;
  const sig = (fields: readonly WsdlField[]) => fields.map((f): FieldRow => [f.name, f.type, f.minOccurs, f.maxOccurs, f.nillable]);
  assert.equal(op.soapAction.soap11, `http://parsec.ru/Parsec3IntergationService/${name}`);
  assert.equal(op.input.element, name);
  assert.deepEqual(sig(op.input.params), [
    ['sessionID','guid',1,1,false], ['fieldID','guid',1,1,false], ['relation','int',1,1,false],
    ['value','anyType',0,1,false], ['value1','anyType',0,1,false],
  ]);
  assert.equal(op.output.element, `${name}Response`);
  assert.deepEqual(sig(op.output.fields), [[`${name}Result`,'ArrayOfPerson',0,1,false]]);
  const types = new Map<string, WsdlType>(wsdl.complexTypes.map(t => [t.name,t]));
  assert.deepEqual(sig(types.get('ArrayOfPerson')!.fields), [['Person','Person',0,'unbounded',true]]);
  assert.equal(types.get('PersonWithPhoto')!.base, 'Person');
});

test('карточки по GUID: WSDL объявляет PersonWithPhoto сразу, а входной массив GUID можно опустить', async () => {
  const wsdl = loadModel();
  const sig = (fields: readonly WsdlField[]) => fields.map((f): FieldRow => [f.name, f.type, f.minOccurs, f.maxOccurs, f.nillable]);
  const session = ['sessionID', 'guid', 1, 1, false];
  for (const [name, arg, result] of [
    ['GetPerson', ['personID','guid',1,1,false], 'PersonWithPhoto'],
    ['GetMultiplePersons', ['personIDs','ArrayOfGuid',0,1,false], 'ArrayOfPersonWithPhoto'],
  ] as const) {
    const op = wsdl.operations.find(o => o.name === name) as WsdlOperation;
    assert.equal(op.soapAction.soap11, `http://parsec.ru/Parsec3IntergationService/${name}`);
    assert.equal(op.input.element, name);
    assert.deepEqual(sig(op.input.params), [session, arg]);
    assert.equal(op.output.element, `${name}Response`);
    assert.deepEqual(sig(op.output.fields), [[`${name}Result`,result,0,1,false]]);
  }
  const types = new Map<string, WsdlType>(wsdl.complexTypes.map(t => [t.name, t]));
  assert.deepEqual(sig(types.get('ArrayOfGuid')!.fields), [['guid','guid',0,'unbounded',false]]);
  assert.deepEqual(sig(types.get('ArrayOfPersonWithPhoto')!.fields), [['PersonWithPhoto','PersonWithPhoto',0,'unbounded',true]]);
  assert.equal(types.get('PersonWithPhoto')!.base, 'Person');
  assert.deepEqual(sig(types.get('PersonWithPhoto')!.fields), [['PHOTO','base64Binary',0,1,false]]);
});

test('FindPersonByIdentifier: WSDL — необязательный cardCode (string) и одиночный необязательный Person, не массив', async () => {
  const wsdl = loadModel();
  const sig = (fields: readonly WsdlField[]) => fields.map((f): FieldRow => [f.name, f.type, f.minOccurs, f.maxOccurs, f.nillable]);
  const name = 'FindPersonByIdentifier';
  assert.equal(wsdl.operations.filter(o => o.name === name).length, 1);
  const op = wsdl.operations.find(o => o.name === name) as WsdlOperation;
  assert.equal(op.soapAction.soap11, `http://parsec.ru/Parsec3IntergationService/${name}`);
  assert.equal(op.input.element, name);
  assert.deepEqual(sig(op.input.params), [['sessionID','guid',1,1,false], ['cardCode','string',0,1,false]]);
  assert.equal(op.output.element, `${name}Response`);
  assert.deepEqual(sig(op.output.fields), [[`${name}Result`,'Person',0,1,false]]);
  const types = new Map<string, WsdlType>(wsdl.complexTypes.map(t => [t.name, t]));
  assert.equal(types.get('Person')!.base, 'BasePerson');
  assert.deepEqual(wsdl.complexTypes.filter(t => t.base === 'Person').map(t => t.name), ['PersonWithPhoto']);
  assert.deepEqual(SDK_OPERATIONS.find(r => r.name === name), { name, domain: 'person', risk: 'read', data: 'personal' });
});

test('CheckRole: WSDL предусматривает имя права, но не имя оператора; BaseResult не содержит Value', async () => {
  const wsdl = loadModel();
  const op = wsdl.operations.find(o => o.name === 'CheckRole') as WsdlOperation;
  const sig = (fields: readonly WsdlField[]) => fields.map((f): FieldRow => [f.name, f.type, f.minOccurs, f.maxOccurs, f.nillable]);
  assert.equal(op.soapAction.soap11, 'http://parsec.ru/Parsec3IntergationService/CheckRole');
  assert.equal(op.input.element, 'CheckRole');
  assert.deepEqual(sig(op.input.params), [['sessionID','guid',1,1,false], ['roleName','string',0,1,false]]);
  assert.equal(op.output.element, 'CheckRoleResponse');
  assert.deepEqual(sig(op.output.fields), [['CheckRoleResult','BaseResult',0,1,false]]);
  const type = wsdl.complexTypes.find(t => t.name === 'BaseResult') as WsdlType;
  assert.equal(type.base, null);
  assert.deepEqual(sig(type.fields), [['Result','int',1,1,false], ['ErrorMessage','string',0,1,false]]);
});

test('оргструктура и удаления: WSDL различает область запроса, смешанные объекты и GUID без nil', async () => {
  const wsdl = loadModel();
  const fields = (list: readonly WsdlField[]) => list.map((f): FieldRow => [f.name, f.type, f.minOccurs, f.maxOccurs, f.nillable]);
  const session: FieldRow = ['sessionID', 'guid', 1, 1, false];
  const unit: FieldRow = ['orgUnitID', 'guid', 1, 1, false];
  const kinds = ['Persons', 'Visitors', 'Vehicle'];
  type ContractRow = readonly [string, FieldRow[], string];
  const contracts: ContractRow[] = [
    ['GetOrgUnitSubItems', [session, unit], 'ArrayOfBaseObject'],
    ...kinds.map((k): ContractRow => [`GetOrgUnitsHierarhyWith${k}`, [session], 'ArrayOfBaseObject']),
    ...kinds.map((k): ContractRow => [`GetOrgUnitSubItemsHierarhyWith${k}`, [session, unit], 'ArrayOfBaseObject']),
    ['GetPersonsDeletedAfter', [session, ['dateFrom', 'dateTime', 1, 1, false]], 'ArrayOfGuid'],
  ];
  for (const [name, params, type] of contracts) {
    const op = wsdl.operations.find(o => o.name === name);
    assert.ok(op, name);
    assert.equal(op.soapAction.soap11, `http://parsec.ru/Parsec3IntergationService/${name}`);
    assert.equal(op.input.element, name);
    assert.deepEqual(fields(op.input.params), params, name);
    assert.equal(op.output.element, `${name}Response`);
    assert.deepEqual(fields(op.output.fields), [[`${name}Result`, type, 0, 1, false]], name);
  }
  const types = new Map<string, WsdlType>(wsdl.complexTypes.map(t => [t.name, t]));
  assert.deepEqual(fields(types.get('BaseObject')!.fields), []);
  assert.deepEqual(fields(types.get('ArrayOfBaseObject')!.fields), [['BaseObject', 'BaseObject', 0, 'unbounded', true]]);
  assert.deepEqual(fields(types.get('ArrayOfGuid')!.fields), [['guid', 'guid', 0, 'unbounded', false]]);
});

test('три чтения лицензий: строка GetLicenseDongleInfo и два StringResult с необязательным componentKey', async () => {
  const wsdl = loadModel();
  const sig = (fields: readonly WsdlField[]) => fields.map((f): FieldRow => [f.name, f.type, f.minOccurs, f.maxOccurs, f.nillable]);
  const session = ['sessionID','guid',1,1,false], component = ['componentKey','string',0,1,false];
  for (const [name,args,type] of [
    ['GetLicenseDongleInfo',[session],'string'], ['LicenseGetComponent',[session,component],'StringResult'],
    ['LicenseGetComponentInfo',[session,component],'StringResult'],
  ] as const) {
    const op = wsdl.operations.find(o => o.name === name);
    assert.ok(op, name);
    assert.equal(op.soapAction.soap11, `http://parsec.ru/Parsec3IntergationService/${name}`);
    assert.equal(op.input.element, name);
    assert.deepEqual(sig(op.input.params), args);
    assert.equal(op.output.element, `${name}Response`);
    assert.deepEqual(sig(op.output.fields), [[`${name}Result`,type,0,1,false]]);
  }
});

test('заявки: подача и семь чтений WSDL, порядок полей, тип результата и написание RVISION_DATE', async () => {
  const wsdl = loadModel();
  const sig = (fields: readonly WsdlField[]) => fields.map((f): FieldRow => [f.name, f.type, f.minOccurs, f.maxOccurs, f.nillable]);
  const field = (name: string,type: string,min=1): FieldRow => [name,type,min,1,false];
  const flags = ['issued','accepted','declined','active','completed'].map(n => field(n,'boolean'));
  const list = 'ArrayOfVisitorRequest';
  for (const [name,args,type] of [
    ['CreateVisitorRequest',[field('request','VisitorRequest',0)],'VisitorRequest'],
    ['FindVisitorRequest',[field('requestNumber','int')],'VisitorRequest'],
    ['GetVisitorRequest',[field('requestID','guid')],'VisitorRequest'],
    ['GetVisitorRequestWithAudit',[field('requestID','guid')],'VisitorRequestWithAudit'],
    ['GetAcceptedVisitorRequests',[],list], ['GetIssuedVisitorRequests',[],list],
    ['GetVisitorRequests',[field('orgUnitID','guid'),field('from','dateTime'),...flags],list],
    ['GetPersonVisitorRequests',[field('visitorID','guid'),...flags],list],
  ] as const) {
    const op = wsdl.operations.find(o => o.name === name);
    assert.ok(op, name);
    assert.equal(op.soapAction.soap11, `http://parsec.ru/Parsec3IntergationService/${name}`);
    assert.equal(op.input.element, name);
    assert.deepEqual(sig(op.input.params), [field('sessionID','guid'),...args]);
    assert.equal(op.output.element, `${name}Response`);
    assert.deepEqual(sig(op.output.fields), [field(`${name}Result`,type,0)]);
  }
  const types = new Map<string, WsdlType>(wsdl.complexTypes.map(t => [t.name,t]));
  assert.deepEqual(sig(types.get(list)!.fields), [['VisitorRequest','VisitorRequest',0,'unbounded',true]]);
  assert.equal(types.get('VisitorRequest')!.base, null);
  assert.deepEqual(sig(types.get('VisitorRequest')!.fields), [
    field('ID','guid'),field('NUMBER','int'),field('DATE','dateTime'),field('ORGUNIT_ID','guid'),field('PERSON_ID','guid'),
    field('PERSON_INFO','string',0),field('PURPOSE','string',0),field('STATUS','int'),field('ADMIT_START','dateTime'),field('ADMIT_END','dateTime'),
  ]);
  assert.equal(types.get('VisitorRequestWithAudit')!.base,'VisitorRequest');
  assert.deepEqual(sig(types.get('VisitorRequestWithAudit')!.fields), [
    field('ISSUER_ID','guid'),field('RVISION_DATE','dateTime'),field('REVISOR_ID','guid'),field('REVISOR_COMMENTS','string',0),
    field('ACTIVATE_DATE','dateTime'),field('ACTIVATOR_ID','guid'),
  ]);
});

test('типизированные допполя: ObjectResult, массив значений и необязательная запись для Validate (оригинал WSDL)', async () => {
  const wsdl = loadModel();
  const sig = (fields: readonly WsdlField[]) => fields.map((f): FieldRow => [f.name, f.type, f.minOccurs, f.maxOccurs, f.nillable]);
  const field = (name: string,type: string,min=1): FieldRow => [name,type,min,1,false];
  for (const [name,args,wrapper] of [
    ['GetPersonExtraFieldValue',[field('personID','guid'),field('templateID','guid')],'ObjectResult'],
    ['GetPersonExtraFieldValues',[field('personID','guid')],'ArrayOfExtraFieldValue'],
    ['ValidateExtraFieldValue',[field('value','ExtraFieldValue',0)],'BaseResult'],
  ] as const) {
    const op = wsdl.operations.find(o => o.name === name);
    assert.ok(op, name);
    assert.equal(op.soapAction.soap11, `http://parsec.ru/Parsec3IntergationService/${name}`);
    assert.equal(op.input.element, name);
    assert.deepEqual(sig(op.input.params), [field('sessionID','guid'),...args]);
    assert.equal(op.output.element, `${name}Response`);
    assert.deepEqual(sig(op.output.fields), [field(`${name}Result`,wrapper,0)]);
  }
  const types = new Map<string, WsdlType>(wsdl.complexTypes.map(t => [t.name,t]));
  assert.equal(types.get('ObjectResult')!.base, 'BaseResult');
  assert.deepEqual(sig(types.get('ObjectResult')!.fields), [field('Value','anyType',0)]);
  assert.deepEqual(sig(types.get('ArrayOfExtraFieldValue')!.fields), [['ExtraFieldValue','ExtraFieldValue',0,'unbounded',true]]);
  assert.equal(types.get('ExtraFieldValue')!.base, 'BaseObject');
  assert.deepEqual(sig(types.get('ExtraFieldValue')!.fields), [field('TEMPLATE_ID','guid'),field('VALUE','anyType',0)]);
});

test('служебные справочники и шаблоны отделены от значений, имён объектов и сеансов', () => {
  assertCategories([
    ['GetVersion', 'service', 'metadata'],
    ['GetDomains', 'service', 'metadata'],
    ['OpenSession', 'session', 'credentials'],
    ['OpenSessionWithInLocale', 'session', 'credentials'],
    ['CloseSession', 'session', 'session'],
    ['ContinueSession', 'session', 'session'],
    ['CheckRole', 'session', 'operator-role'],
    ['GetPersonExtraFieldTemplates', 'person', 'metadata'],
    ['GetVisitorExtraFieldTemplates', 'visitor', 'metadata'],
    ['GetVehicleExtraFieldTemplates', 'vehicle', 'metadata'],
    ['GetPersonExtraFieldValue', 'person', 'field-value'],
    ['GetPersonExtraFieldValues', 'person', 'field-value'],
    ['GetPersonExtraFieldValueString', 'person', 'field-value'],
    ['SetPersonExtraFieldValue', 'person', 'field-value'],
    ['SetPersonExtraFieldValues', 'person', 'field-value'],
    ['ValidateExtraFieldValue', 'unknown', 'field-value'],
    ['GetObjectName', 'unknown', 'unknown'],
    ['GetAnyData', 'unknown', 'unknown'],
  ]);
});

test('события: справочник, история, поток и управление подпиской имеют разные виды данных', () => {
  const expected: CategoryRow[] = [
    ['CloseEventHistorySession', 'events', 'event-history'],
    ['EventsSubscribe', 'events', 'event-subscription'],
    ['EventsSubscribeCheck', 'events', 'event-subscription'],
    ['EventsUnsubscribe', 'events', 'event-subscription'],
    ['EventsUnsubscribeUrl', 'events', 'event-subscription'],
    ['GetEventHistoryResult', 'events', 'event-history'],
    ['GetEventHistoryResultCount', 'events', 'event-history'],
    ['GetEvents', 'events', 'event-history'],
    ['GetHardwareEvents', 'events', 'event-stream'],
    ['GetHardwareEventsResolved', 'events', 'event-stream'],
    ['GetTransactionClasses', 'events', 'metadata'],
    ['GetTransactionTypes', 'events', 'metadata'],
    ['OpenEventHistorySession', 'events', 'event-history'],
  ];
  assertCategories(expected);
  assert.deepEqual(
    SDK_OPERATIONS.filter(row => row.domain === 'events').map(row => row.name).sort(),
    expected.map(([name]) => name).sort(),
  );
});

test('имя субъекта в названии метода не смешивает предметные области', () => {
  assertCategories([
    ['GetPerson', 'person', 'personal'],
    ['GetPersonsDeletedAfter', 'person', 'personal'],
    ['OpenPersonEditingSession', 'person', 'editing-session'],
    ['SetPersonPhoto', 'person', 'photo'],
    ['FindVisitors', 'visitor', 'personal'],
    ['FindVehicle', 'vehicle', 'vehicle'],
    ['GetPersonVisitorRequests', 'visitor', 'visitor-request'],
    ['ActivateVisitorRequest', 'visitor', 'visitor-request'],
    ['GetOrgUnitsHierarhy', 'org-unit', 'organization'],
    ['GetOrgUnitsHierarhyWithPersons', 'org-unit', 'personal'],
    ['GetOrgUnitsHierarhyWithVehicle', 'org-unit', 'vehicle'],
    ['GetOrgUnitSubItems', 'org-unit', 'personal'],
    ['GetPersonIdentifiers', 'identifier', 'identifier'],
    ['GetPersonBioIdentifiers', 'biometrics', 'biometrics'],
    ['GenerateParsecQRCode', 'identifier', 'credentials'],
    ['GenerateAdvancedParsecQRCode', 'identifier', 'credentials'],
    ['GetPassageRoles', 'identifier', 'access-policy'],
    ['CreateVehicleAccessGroup', 'access-group', 'access-policy'],
    ['GetPersonScheduleFixes', 'schedule', 'worktime'],
    ['GetAccessSchedules', 'schedule', 'access-schedule'],
    ['GetWorktimeSchedules', 'schedule', 'worktime'],
    ['GetHardwareState', 'hardware', 'hardware-state'],
    ['SendVerificationCommand', 'hardware', 'hardware-command'],
    ['LicenseRegisterFeatureObject', 'license', 'unknown'],
  ]);
});
