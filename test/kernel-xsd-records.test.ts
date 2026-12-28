// Записи по WSDL — производные типы `$type`, состояния optional/nil/""/[], строгий порядок и кратность ответа, `null` у необязательных полей, пределы вложенности.
import assert from 'node:assert/strict';
import test from 'node:test';
import type { FieldDecl, Json, LexicalView, LimitInfo, QName, RecordType, ResolvedField } from '../contracts/kernel.d.mts';
import { KernelError } from '../src/kernel/errors.ts';
import { compileTypes, decodeRecord, encodeFields } from '../src/kernel/types.ts';
import { parseXml } from '../src/kernel/xml.ts';
import { WSDL_TYPES } from '../src/kernel/wsdl-types.ts';
import { bytes, NS, q, wrapperDecl, XS, XSI } from './fixtures/kernel-xsd/wsdl-declarations.ts';

/** Закодированный элемент, как его читают проверки: у контейнера `content` — элементы, у листа — строки (для `join` и `deepEqual` оба вида читаются одинаково). */
type Elem = { name: QName; attrs: readonly { name: QName; value: string | QName }[]; content: Elem[] };
type Wire = readonly [Elem, Elem, ...Elem[]];
type Limits = { maxDepth: number; maxNodes: number; baseDepth?: number };
type Typed = { $type?: string; Result?: number };
type Decoded = { value: { [key: string]: unknown; FindPersonByIdentifierResult: Typed; FindPeopleResult: Typed[]; DeletePassageRoleResult: Typed }; lexical: LexicalView };
type Limited = KernelError & { limit: LimitInfo };

const table = compileTypes(WSDL_TYPES);
const GUID = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const node = (xml: string) => parseXml(bytes(xml), { maxDepth: 64, maxNodes: 100000 });
const names = (nodes: readonly Elem[]) => nodes.map((item) => item.name.local);
const invalid = (reason?: string) => (error: unknown) => error instanceof KernelError && error.code === 'invalid_arguments' && error.phase === 'validate' && error.outcome === 'not_sent' && error.closeState === 'not_attempted' && error.reason === reason;
const badResponse = (error: unknown) => error instanceof KernelError && error.code === 'xml_invalid';

function request(name: string, input: Record<string, unknown>, limits?: Limits): Wire {
  const record = table.bind(wrapperDecl(name));
  return encodeFields(record, record.fields.filter((field) => Object.hasOwn(input, field.name.local)).map((field) => ({ field, value: input[field.name.local] as Json })), limits) as Wire;   // `as`: значения проверяются кодировщиком (тесты передают и неверные); столько элементов, сколько полей у обёртки
}
function response(name: string, inner: string) {
  return decodeRecord(table.bind(wrapperDecl(`${name}Response`)), node(`<${name}Response xmlns="${NS}" xmlns:i="${XSI}">${inner}</${name}Response>`)) as Decoded;   // `as`: тесты читают значения по именам ключей ответа
}
const person = { ID: GUID(1), ORG_ID: GUID(2) };
const personXml = (a: number, b: number) => `<ID>${GUID(a)}</ID><ORG_ID>${GUID(b)}</ORG_ID>`;

test('$type: производный тип добавляет объявленные поля, в проводе — xsi:type с QName наследника, базовая ветвь xsi:type не несёт', () => {
  const [, base] = request('CreatePerson', { sessionID: GUID(9), person });
  assert.deepEqual(base.attrs, []);
  assert.deepEqual(names(base.content), ['ID', 'ORG_ID']);
  const [, derived] = request('CreatePerson', { sessionID: GUID(9), person: { $type: 'PersonWithPhoto', ...person, FIRST_NAME: 'Ёж', SUBJECT_TYPE: 3, PHOTO: 'AQID' } });
  assert.deepEqual(derived.attrs, [{ name: { uri: XSI, local: 'type' }, value: { uri: NS, local: 'PersonWithPhoto' } }]);
  assert.deepEqual(names(derived.content), ['ID', 'FIRST_NAME', 'ORG_ID', 'SUBJECT_TYPE', 'PHOTO'], 'поля базы идут первыми по WSDL, затем собственные');
  assert.deepEqual(derived.content.map((item) => item.content.join('')), [GUID(1), 'Ёж', GUID(2), '3', 'AQID']);
});

test('$type: допускаются все наследники (в том числе глубокие); имя самого типа, предок, неизвестное и не-строка — invalid_arguments', () => {
  const full = { PERSON_ID: GUID(2), IS_PRIMARY: true, ACCGROUP_ID: GUID(3), PRIVILEGE_MASK: '9007199254740993', IDENTIFTYPE: 1 };
  const temp = { VALID_FROM: '2026-12-04T00:00:00', VALID_TO: '2026-12-05T00:00:00' };
  const [, stock] = request('AddPersonIdentifier', { personEditSessionID: GUID(9), identifier: { $type: 'StockIdentifier', ...full, ...temp } });
  assert.deepEqual((stock.attrs[0] as Elem['attrs'][number]).value, { uri: NS, local: 'StockIdentifier' });
  assert.deepEqual(names(stock.content), ['PERSON_ID', 'IS_PRIMARY', 'ACCGROUP_ID', 'PRIVILEGE_MASK', 'IDENTIFTYPE', 'VALID_FROM', 'VALID_TO']);
  assert.doesNotThrow(() => request('AddPersonIdentifier', { personEditSessionID: GUID(9), identifier: { $type: 'Identifier', ...full } }), 'Identifier');
  assert.doesNotThrow(() => request('AddPersonIdentifier', { personEditSessionID: GUID(9), identifier: { $type: 'IdentifierTemp', ...full, ...temp } }), 'IdentifierTemp');
  assert.throws(() => request('AddPersonIdentifier', { personEditSessionID: GUID(9), identifier: { $type: 'Identifier', ...full, ...temp } }), invalid(), 'поля IdentifierTemp не принадлежат Identifier');
  assert.doesNotThrow(() => request('AddPersonIdentifier', { personEditSessionID: GUID(9), identifier: { PERSON_ID: GUID(2), IS_PRIMARY: false } }), 'базовая ветвь без $type');
  for (const type of ['BaseIdentifier', 'Person', 'BaseObject', 'NoSuchType', 5, null, '', 'stockidentifier']) {
    assert.throws(() => request('AddPersonIdentifier', { personEditSessionID: GUID(9), identifier: { $type: type, ...full } }), invalid(), `$type ${String(type)}`);
  }
  assert.throws(() => request('CreatePerson', { sessionID: GUID(9), person: { $type: 'Person', ...person } }), invalid(), 'базовая ветвь не допускает $type, равный её имени');
  assert.throws(() => request('CreatePerson', { sessionID: GUID(9), person: { $type: 'Holiday', ...person } }), invalid(), 'не наследник');
  assert.throws(() => request('CreatePerson', { sessionID: GUID(9), person: { ...person, PHOTO: 'AQID' } }), invalid(), 'поле наследника без $type — неизвестный ключ базовой ветви');
  assert.throws(() => request('SaveOrgUnit', { orgUnitEditSessionID: GUID(9), orgUnit: { $type: 'OrgUnit', ID: GUID(1) } }), invalid(), 'нет обязательного PARENT_ID производного типа');
  assert.doesNotThrow(() => request('SaveOrgUnit', { orgUnitEditSessionID: GUID(9), orgUnit: { $type: 'OrgUnit', ID: GUID(1), PARENT_ID: GUID(2) } }));
});

test('$type в ответе: первый ключ, поля базы и наследника; массив с базовыми, производными и nil-элементами; xsi:type на объявленном типе — базовая ветвь', () => {
  const single = response('FindPersonByIdentifier', `<FindPersonByIdentifierResult xmlns:t="${NS}" i:type="t:PersonWithPhoto">${personXml(1, 2)}<PHOTO></PHOTO></FindPersonByIdentifierResult>`);
  assert.deepEqual(single.value, { FindPersonByIdentifierResult: { $type: 'PersonWithPhoto', ID: GUID(1), ORG_ID: GUID(2), PHOTO: '' } });
  assert.deepEqual(Object.keys(single.value.FindPersonByIdentifierResult), ['$type', 'ID', 'ORG_ID', 'PHOTO']);
  const mixed = response('FindPeople', `<FindPeopleResult><Person>${personXml(1, 2)}</Person><Person i:nil="true"/><Person i:type="PersonWithPhoto">${personXml(3, 4)}</Person><Person i:type="Person">${personXml(5, 6)}</Person></FindPeopleResult>`);
  assert.deepEqual(mixed.value.FindPeopleResult.map((item) => (item === null ? null : item.$type ?? 'base')), ['base', null, 'PersonWithPhoto', 'base']);
});

test('xsi:type ответа: префикс и пространство по умолчанию; предок, не наследник, неизвестный и чужое пространство — xml_invalid', () => {
  const decode = (attr: string, xmlns = '') => response('FindPersonByIdentifier', `<FindPersonByIdentifierResult ${xmlns} ${attr}>${personXml(1, 2)}</FindPersonByIdentifierResult>`).value.FindPersonByIdentifierResult;
  assert.equal(decode('i:type="PersonWithPhoto"').$type, 'PersonWithPhoto');
  assert.equal(decode('i:type="z:PersonWithPhoto"', `xmlns:z="${NS}"`).$type, 'PersonWithPhoto');
  for (const bad of ['i:type="BasePerson"', 'i:type="Holiday"', 'i:type="Unknown"', 'i:type="PersonWithPhoto "x"', 'i:type="q:Person"']) {
    assert.throws(() => decode(bad), (error) => error instanceof KernelError, bad);
  }
  assert.throws(() => decode('i:type="z:PersonWithPhoto"', 'xmlns:z="urn:other"'), badResponse, 'то же локальное имя в чужом пространстве');
  assert.throws(() => decode('i:type="xs:string"', `xmlns:xs="${XS}"`), badResponse);
  const guidResult = response('DeletePassageRole', `<DeletePassageRoleResult i:type="GuidResult"><Result>0</Result><Value>${GUID(5)}</Value></DeletePassageRoleResult>`);
  assert.deepEqual(guidResult.value, { DeletePassageRoleResult: { $type: 'GuidResult', Result: 0, Value: GUID(5) } });
  assert.deepEqual(response('DeletePassageRole', '<DeletePassageRoleResult><Result>-1</Result><ErrorMessage>x</ErrorMessage></DeletePassageRoleResult>').value, { DeletePassageRoleResult: { Result: -1, ErrorMessage: 'x' } });
});

const NIL_PARAMS = { ParentEventID: null, StartDate: null, EndDate: null, StartTime0: null, EndTime0: null, StartTime1: null, EndTime1: null, EventsWithoutUser: null, MaxResultSize: null, UseLocalTime: false };
const params = (extra: Record<string, unknown> = {}) => request('OpenEventHistorySession', { sessionID: GUID(9), parameters: { ...NIL_PARAMS, ...extra } })[1];

test('состояния в запросе: пропуск ≠ nil ≠ пустая строка ≠ пустой массив; пропуск необязательной записи не заменяется объектом', () => {
  assert.deepEqual(request('OpenEventHistorySession', { sessionID: GUID(9) }).map((item) => item.name.local), ['sessionID'], 'parameters пропущен — элемента нет');
  const base = params();
  assert.deepEqual(names(base.content), ['ParentEventID', 'StartDate', 'EndDate', 'StartTime0', 'EndTime0', 'StartTime1', 'EndTime1', 'EventsWithoutUser', 'MaxResultSize', 'UseLocalTime']);
  const nil = base.content[0] as Elem;   // `as`: у параметров есть первый элемент
  assert.deepEqual(nil.attrs, [{ name: { uri: XSI, local: 'nil' }, value: 'true' }]);
  assert.deepEqual(nil.content, []);
  assert.deepEqual(params({ IDs: [] }).content[0], { name: { uri: NS, local: 'IDs' }, attrs: [], content: [] }, 'пустой массив — пустой элемент контейнера');
  const filled = params({ IDs: [GUID(1), GUID(2)], Operators: [], MaxResultSize: 10 });
  assert.deepEqual((filled.content[0] as Elem).content.map((item) => [item.name.local, item.content.join('')]), [['guid', GUID(1)], ['guid', GUID(2)]]);
  assert.deepEqual(names(filled.content), ['IDs', 'ParentEventID', 'StartDate', 'EndDate', 'StartTime0', 'EndTime0', 'StartTime1', 'EndTime1', 'Operators', 'EventsWithoutUser', 'MaxResultSize', 'UseLocalTime'], 'порядок — по WSDL независимо от порядка ключей');
  assert.equal((filled.content.at(-2) as Elem).content.join(''), '10');
  const text = request('SetPersonExtraFieldValue', { personEditSessionID: GUID(9), templateID: GUID(2), value: { lexical: '' } });
  assert.deepEqual((text.at(-1) as Elem).content, [], 'пустая строка — элемент без текста, но элемент есть');
});

test('JSON null: у nillable — xsi:nil; у необязательного не-nillable — invalid_arguments с причиной omit_field; у обязательного и в массиве — без причины', () => {
  assert.throws(() => params({ IDs: null }), invalid('omit_field'));
  assert.throws(() => params({ Operators: null }), invalid('omit_field'));
  assert.throws(() => request('CreatePerson', { sessionID: GUID(9), person: { ...person, FIRST_NAME: null } }), invalid('omit_field'));
  assert.throws(() => request('CreatePerson', { sessionID: GUID(9), person: { ...person, ID: null } }), invalid(undefined), 'обязательное не-nillable поле');
  assert.throws(() => request('CreatePerson', { sessionID: GUID(9), person: null }), invalid('omit_field'));
  assert.throws(() => request('GetMultiplePersons', { sessionID: GUID(9), personIDs: [GUID(1), null] }), invalid(undefined), 'null-элемент массива без nillable');
  assert.throws(() => request('OpenEventHistorySession', { sessionID: GUID(9), parameters: { ...NIL_PARAMS, ParentEventID: undefined } }), (error) => error instanceof KernelError && error.code === 'invalid_arguments');
  assert.throws(() => request('CreatePerson', { sessionID: null, person }), invalid(undefined));
  const error = (() => { try { params({ IDs: null }); } catch (e) { return e; } return null; })() as KernelError;   // `as`: отказ ожидается (иначе `assert.throws` выше уже упал)
  assert.equal(JSON.stringify({ ...error, message: error.message }).includes('IDs'), false, 'ни имя поля, ни значение в ошибку не попадают');
});

test('ответ: состояния различимы — нет элемента, пустой контейнер, пустая строка, nil; nil у не-nillable и нетипизированный текст — xml_invalid', () => {
  assert.deepEqual(response('GetPersonsDeletedAfter', '').value, {}, 'нет результата — нет ключа');
  assert.deepEqual(response('GetPersonsDeletedAfter', '<GetPersonsDeletedAfterResult/>').value, { GetPersonsDeletedAfterResult: [] });
  assert.deepEqual(response('GetPersonsDeletedAfter', `<GetPersonsDeletedAfterResult><guid>${GUID(1)}</guid><guid>${GUID(2)}</guid></GetPersonsDeletedAfterResult>`).value, { GetPersonsDeletedAfterResult: [GUID(1), GUID(2)] });
  assert.deepEqual(response('DeletePassageRole', '<DeletePassageRoleResult><Result>0</Result><ErrorMessage></ErrorMessage></DeletePassageRoleResult>').value, { DeletePassageRoleResult: { Result: 0, ErrorMessage: '' } }, 'пустая строка ≠ нет поля');
  assert.deepEqual(response('DeletePassageRole', '<DeletePassageRoleResult><Result>0</Result></DeletePassageRoleResult>').value, { DeletePassageRoleResult: { Result: 0 } });
  assert.throws(() => response('GetPersonsDeletedAfter', '<GetPersonsDeletedAfterResult i:nil="true"/>'), badResponse, 'контейнер не nillable');
  assert.throws(() => response('GetPersonsDeletedAfter', '<GetPersonsDeletedAfterResult><guid i:nil="true"/></GetPersonsDeletedAfterResult>'), badResponse, 'элемент guid не nillable');
  assert.throws(() => response('DeletePassageRole', '<DeletePassageRoleResult><Result i:nil="true"/></DeletePassageRoleResult>'), badResponse);
  assert.throws(() => response('FindPeople', `<FindPeopleResult><Person i:nil="true">x</Person></FindPeopleResult>`), badResponse, 'nil с содержимым');
  assert.deepEqual(response('FindPeople', '<FindPeopleResult><Person i:nil="1"/><Person i:nil="false">' + personXml(1, 2) + '</Person></FindPeopleResult>').value.FindPeopleResult, [null, person], 'xsi:nil="false" — обычное значение');
  assert.throws(() => response('FindPeople', '<FindPeopleResult><Person i:nil="maybe"/></FindPeopleResult>'), badResponse);
});

test('ответ строго по WSDL: порядок, кратность, лишние элементы и атрибуты, смешанный текст, пространства имён', () => {
  const decode = (inner: string, tail = '') => response('DeletePassageRole', `<DeletePassageRoleResult ${tail}>${inner}</DeletePassageRoleResult>`).value.DeletePassageRoleResult;
  assert.deepEqual(decode('<Result>5</Result>'), { Result: 5 });
  assert.deepEqual(decode('\n  <Result>5</Result>\n  <ErrorMessage>m</ErrorMessage>\n'), { Result: 5, ErrorMessage: 'm' }, 'пробельный текст между элементами допустим');
  for (const bad of ['', '<ErrorMessage>m</ErrorMessage><Result>5</Result>', '<Result>5</Result><Result>6</Result>', '<Result>5</Result><Extra/>', '<Result>5</Result><ErrorMessage>a</ErrorMessage><ErrorMessage>b</ErrorMessage>',
    'junk<Result>5</Result>', '<Result>5</Result>tail', `<Result xmlns="urn:other">5</Result>`, '<Result><x/></Result>', '<result>5</result>', '<Result>5</Result><!--c-->x']) {
    assert.throws(() => decode(bad), badResponse, bad);
  }
  assert.throws(() => decode('<Result>5</Result>', 'foo="1"'), badResponse, 'неизвестный атрибут записи');
  assert.throws(() => decode('<Result foo="1">5</Result>'), badResponse, 'неизвестный атрибут скаляра');
  assert.throws(() => decode('<Result i:type="xs:string" xmlns:xs="' + XS + '">5</Result>'), badResponse, 'xsi:type, не равный объявленному, — отказ');
  assert.equal(decode('<Result i:type="xs:int" xmlns:xs="' + XS + '" xmlns:i2="' + XSI + '">5</Result>'.replace('i:type', 'i2:type')).Result, 5, 'xsi:type, равный объявленному типу, допустим');
});

const custom = compileTypes([...WSDL_TYPES,
  { kind: 'record', name: q('Node'), base: null, fields: [
    { name: q('V'), type: q('string', XS), min: 0, max: 1, nillable: false },
    { name: q('Child'), type: q('Node'), min: 0, max: 1, nillable: true },
    { name: q('Many'), type: q('int', XS), min: 1, max: 2, nillable: false },
  ] }]);
const nodeType = custom.bind({ kind: 'record', name: q('Holder'), base: null, fields: [{ name: q('N'), type: q('Node'), min: 0, max: 1, nillable: false }] }) as RecordType & { fields: [FieldDecl] };   // `as`: у записи ровно одно поле
const holder = (value: unknown, limits?: Limits) => encodeFields(nodeType, [{ field: nodeType.fields[0], value } as ResolvedField], limits) as Wire;   // `as`: значения проверяются кодировщиком (тесты передают и неверные); результат — элемент N
const chain = (depth: number) => { let value: Record<string, Json> = { Many: [1] }; for (let i = 1; i < depth; i += 1) value = { Child: value, Many: [1] }; return value; };

test('кратность: minOccurs/maxOccurs у повторяемых полей; повторяемое поле — всегда массив; [] допустим только при min=0', () => {
  assert.equal(holder({ Many: [1, 2] })[0].content.length, 2);
  for (const value of [{ Many: [] }, { Many: [1, 2, 3] }, { Many: 1 }, { Many: '1' }, {}]) assert.throws(() => holder(value), invalid(), JSON.stringify(value));
  const decode = (inner: string) => decodeRecord(nodeType, node(`<Holder xmlns="${NS}" xmlns:i="${XSI}"><N>${inner}</N></Holder>`)).value.N;
  assert.deepEqual(decode('<Many>1</Many>'), { Many: [1] }, 'один элемент повторяемого поля — массив из одного');
  assert.deepEqual(decode('<V>x</V><Child i:nil="true"/><Many>1</Many><Many>2</Many>'), { V: 'x', Child: null, Many: [1, 2] });
  for (const bad of ['', '<Many>1</Many><Many>2</Many><Many>3</Many>', '<Many>1</Many><V>x</V>']) assert.throws(() => decode(bad), badResponse, bad);
});

test('вход: неизвестные ключи, прототипные ключи, не-объекты и массивы вместо записи — invalid_arguments без отражения клиентских данных', () => {
  const extra = { Many: [1], CLIENT_KEY_SYNTH: 1 };
  assert.throws(() => holder(extra), (error: KernelError) => invalid()(error) && !JSON.stringify({ ...error, message: error.message }).includes('CLIENT_KEY_SYNTH'));
  assert.throws(() => holder(JSON.parse('{"Many":[1],"__proto__":{"V":"x"}}')), invalid());
  assert.throws(() => holder(JSON.parse('{"Many":[1],"constructor":1}')), invalid());
  for (const value of ['x', 1, true, [], [{ Many: [1] }], new Date(0), new Map(), Object.create({ Many: [1] })]) assert.throws(() => holder(value), invalid(), String(value));
  assert.doesNotThrow(() => holder(Object.assign(Object.create(null), { Many: [1] })), 'объект без прототипа допустим');
  assert.throws(() => custom.bind({ kind: 'record', name: q('Evil'), base: null, fields: [{ name: q('__proto__'), type: q('string', XS), min: 0, max: 1, nillable: false }] }), TypeError);
});

test('предел вложенности исходящего XML: глубина считается от конверта и проверяется ДО создания узла; по умолчанию 64', () => {
  const limited = (depth: number) => holder({ Many: [1], ...chain(depth) }, { maxDepth: 10, maxNodes: 1000, baseDepth: 3 });
  assert.doesNotThrow(() => limited(6), 'N(4)+Child…: шесть уровней помещаются в предел 10');
  assert.throws(() => limited(9), (error: Limited) => error instanceof KernelError && error.code === 'xml_depth_limit' && error.phase === 'validate' && error.outcome === 'not_sent' && error.limit.name === 'xml-max-depth' && error.limit.max === 10 && error.limit.atLeast === true);
  assert.doesNotThrow(() => holder(chain(60)));
  assert.throws(() => holder(chain(70)), (error: Limited) => error.code === 'xml_depth_limit' && error.limit.max === 64);
  assert.throws(() => holder(chain(100000)), (error: KernelError) => error.code === 'xml_depth_limit', 'очень глубокий JSON не исчерпывает стек: отказ до рекурсии вглубь');
  assert.throws(() => holder({ Many: [1] }, { maxDepth: 0, maxNodes: 10 }), TypeError);
  assert.throws(() => holder({ Many: [1] }, { maxDepth: 4.5, maxNodes: 10 }), TypeError);
});

test('у nillable позиции при xsi:nil содержимое пусто, явный xsi:type проверяется и только затем возвращается null; несовместимый тип — xml_invalid', () => {
  const people = (item: string) => response('FindPeople', `<FindPeopleResult>${item}</FindPeopleResult>`).value.FindPeopleResult;
  assert.deepEqual(people('<Person i:nil="true" i:type="PersonWithPhoto"/>'), [null], 'наследник — совместимый тип');
  assert.deepEqual(people('<Person i:nil="true" i:type="Person"/>'), [null]);
  for (const bad of ['<Person i:nil="true" i:type="Holiday"/>', '<Person i:nil="true" i:type="Unknown"/>', '<Person i:nil="true" i:type="q:Person"/>', '<Person i:nil="true" i:type="BasePerson"/>', '<Person i:nil="true"><ID>x</ID></Person>']) {
    assert.throws(() => people(bad), badResponse, bad);
  }
  const strings = (item: string) => response('GetHardwareEvents', `<GetHardwareEventsResult>${item}</GetHardwareEventsResult>`).value.GetHardwareEventsResult;
  assert.deepEqual(strings('<string i:nil="true" xmlns:xs="http://www.w3.org/2001/XMLSchema" i:type="xs:string"/>'), [null]);
  assert.throws(() => strings('<string i:nil="true" xmlns:xs="http://www.w3.org/2001/XMLSchema" i:type="xs:int"/>'), badResponse, 'nil-элемент строки с несовместимым xsi:type');
  assert.throws(() => request('CreatePerson', { sessionID: GUID(9), person: { ...person, ID: { nil: true } } }), invalid(undefined), '{nil:true} у типизированного не-nillable поля');
});
test('три состояния xsi:nil у типизированных позиций — на не-nillable присутствие (и false) xml_invalid, на nillable false — обычное значение, true — null с служебной лексикой типа', () => {
  for (const flag of ['true', 'false', '1', '0']) {
    assert.throws(() => response('DeletePassageRole', `<DeletePassageRoleResult><Result i:nil="${flag}">0</Result></DeletePassageRoleResult>`), badResponse, `скаляр, ${flag}`);
    assert.throws(() => response('DeletePassageRole', `<DeletePassageRoleResult i:nil="${flag}"><Result>0</Result></DeletePassageRoleResult>`), badResponse, `запись, ${flag}`);
  }
  assert.throws(() => decodeRecord(table.bind(wrapperDecl('DeletePassageRoleResponse')), node(`<DeletePassageRoleResponse xmlns="${NS}" xmlns:i="${XSI}" i:nil="false"/>`)), badResponse, 'корневая обёртка, false');
  const people = response('FindPeople', `<FindPeopleResult><Person i:nil="false">${personXml(1, 2)}</Person><Person i:nil="0" i:type="PersonWithPhoto">${personXml(3, 4)}</Person></FindPeopleResult>`);
  assert.deepEqual(people.value.FindPeopleResult.map((item) => item.$type ?? 'base'), ['base', 'PersonWithPhoto'], 'nillable позиция при false — обычное значение');
  const nil = response('FindPeople', '<FindPeopleResult><Person i:nil="true" i:type="PersonWithPhoto"/></FindPeopleResult>');
  assert.deepEqual(nil.value.FindPeopleResult, [null]);
  assert.deepEqual(nil.lexical.map((entry) => [entry.path, entry.source, entry.lexical, entry.qname]), [[['FindPeopleResult', 0, 'type'], 'type-name', 'PersonWithPhoto', { uri: NS, local: 'PersonWithPhoto' }]]);
  assert.deepEqual(response('FindPeople', '<FindPeopleResult><Person i:nil="true"/></FindPeopleResult>').lexical, []);
});