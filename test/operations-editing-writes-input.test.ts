// Запись субъекта по ключу редактирования (SavePerson, SetPersonPhoto, SetPersonOrgUnit, SetPersonWorktimeSchedule, SetPersonExtraFieldValue, SetPersonExtraFieldValues) и SaveOrgUnit:
// ВХОД семи операций на настоящих модулях ядра с Post-двойником, НАСТОЯЩИМ операторским сеансом S0 и НАСТОЯЩИМИ открывателями сеансов редактирования (ссылку редактирования выдаёт OpenPersonEditingSession/OpenOrgUnitEditingSession).
//  • точное тело POST в обеих версиях SOAP (ключ редактирования первым полем, sessionID нет), SOAPAction и Content-Type, один POST, форма успешного результата;
//  • BasePerson → Person → PersonWithPhoto и BaseOrgUnit → OrgUnit (`$type` только у наследников), пропуск / "" / значение, xs:int на границах, GUID с сохранением регистра, base64 (0, 1, 2, 3 байта,
//    QUJDRA== и XSD-пробелы, 256 значений, 100 КиБ, крупное), xs:anyType во всех формах, массив значений с null-позицией, повторами и порядком;
//  • недопустимый вход — invalid_arguments, not_sent, ноль POST, ссылка жива, значения (в том числе недекодируемое «фото») не отражаются; нет sessionRef/sessionID/ключа службы во входе;
//  • метаданные: класс S3, эффект и риск write, consume ТОЛЬКО у SavePerson/SetPersonPhoto/SetPersonOrgUnit/SaveOrgUnit (PDF автозакрытия не обещает — у трёх остальных lifecycle нет), метки = редакция, аннотации, схема входа.
// Ожидаемые тела строятся независимо (expected-xml.ts, Buffer для base64). Исходы и lifecycle — operations-editing-writes-outcome.test.ts; утечки — …-leak.test.ts. Службы нет: двойник.
import assert from 'node:assert/strict';
import test from 'node:test';
import type { Failure, Json, JsonObject, RefKind } from '../contracts/kernel.d.mts';
import { el } from './helpers/expected-xml.ts';
import { REVISION } from '../src/kernel/revision.ts';
import { validateJson } from '../src/kernel/schema.ts';
import { EDIT_KEYS, G, MINIMAL, NIL_GUID, NS, XS, XSI, EDIT_WRITES, EDIT_WRITE_NAMES, b64, consumerReply, errorOf, expectedBody, nil, prepare, raw, rec, tx } from './helpers/editing-writes-kit.ts';
import type { BodyNode } from './helpers/editing-writes-kit.ts';
import { SKEYS } from './helpers/editing-sessions-kit.ts';

const VERSIONS = ['1.1', '1.2'] as const;
const BUDGET = { maxIssues: 20, maxDepth: 64, maxSteps: 100_000 };
const MARKER = 'SYNTH-ATTACKER-VALUE';
/** Имя операции записи (ключ EDIT_WRITES). `for (const name of EDIT_WRITE_NAMES as readonly EditWriteName[])` в файле — `as`: список имён — ключи EDIT_WRITES (Object.keys даёт `string[]`). */
type EditWriteName = keyof typeof EDIT_WRITES;
// `!`: во всех `errorOf(...)!` сценарий ожидает отказ (ветвь Failure); без него было бы то же TypeError, как и раньше.

// ───────────── метаданные и схема входа ─────────────

type Meta = { readonly domain: string; readonly data: readonly string[]; readonly consume: boolean; readonly required: readonly string[]; readonly props: readonly string[]; readonly kind: RefKind; readonly wire: string; readonly arg: string };
const META: Readonly<Record<EditWriteName, Meta>> = Object.freeze({
  SavePerson: { domain: 'person', data: ['personal'], consume: true, required: ['personEditRef'], props: ['person', 'personEditRef'], kind: 'personEdit', wire: 'personEditSessionID', arg: 'personEditRef' },
  SetPersonPhoto: { domain: 'person', data: ['photo'], consume: true, required: ['personEditRef'], props: ['personEditRef', 'photoByteArray'], kind: 'personEdit', wire: 'personEditSessionID', arg: 'personEditRef' },
  SetPersonOrgUnit: { domain: 'person', data: ['personal'], consume: true, required: ['orgUnitID', 'personEditRef'], props: ['orgUnitID', 'personEditRef'], kind: 'personEdit', wire: 'personEditSessionID', arg: 'personEditRef' },
  SetPersonWorktimeSchedule: { domain: 'schedule', data: ['worktime'], consume: false, required: ['personEditRef', 'scheduleID'], props: ['personEditRef', 'scheduleID'], kind: 'personEdit', wire: 'personEditSessionID', arg: 'personEditRef' },
  SetPersonExtraFieldValue: { domain: 'person', data: ['field-value'], consume: false, required: ['personEditRef', 'templateID'], props: ['personEditRef', 'templateID', 'value'], kind: 'personEdit', wire: 'personEditSessionID', arg: 'personEditRef' },
  SetPersonExtraFieldValues: { domain: 'person', data: ['field-value'], consume: false, required: ['personEditRef'], props: ['personEditRef', 'values'], kind: 'personEdit', wire: 'personEditSessionID', arg: 'personEditRef' },
  SaveOrgUnit: { domain: 'org-unit', data: ['organization'], consume: true, required: ['orgUnitEditRef'], props: ['orgUnit', 'orgUnitEditRef'], kind: 'orgUnitEdit', wire: 'orgUnitEditSessionID', arg: 'orgUnitEditRef' },
});

test('метаданные семи операций: S3, risk write, effect write, changesData true, BaseResult, paging none, ссылка редактирования ВМЕСТО ключа, нет sessionRef и sessionID, internalDeps пуст; метки = строка редакции; consume ТОЛЬКО у четырёх (у трёх остальных PDF автозакрытия не обещает)', () => {
  assert.deepEqual(EDIT_WRITE_NAMES.length, 7);
  for (const name of EDIT_WRITE_NAMES as readonly EditWriteName[]) {
    const { op } = EDIT_WRITES[name], meta = META[name];
    assert.deepEqual([op.sessionClass, op.risk, op.effect, op.changesData, op.resultPolicy, op.paging, [...op.internalDeps], op.domain, [...op.data]], ['S3', 'write', 'write', true, 'baseResult', 'none', [], meta.domain, meta.data], name);
    assert.deepEqual(op.refs, [{ arg: meta.arg, wire: meta.wire, kind: meta.kind }], `${name}: ссылка редактирования вместо ключа`);
    assert.deepEqual(op.lifecycle, meta.consume ? { action: 'consume', kind: meta.kind, arg: meta.arg, when: 'Result=0' } : undefined, `${name}: lifecycle (consume — только по PDF)`);
    // `as`: у схемы входа есть `required` (список имён) и `properties` (запись).
    assert.deepEqual([...(op.inputSchema.required as readonly string[])].sort(), meta.required, `${name}: обязательные аргументы`);
    assert.deepEqual(Object.keys(op.inputSchema.properties as JsonObject).sort(), meta.props, `${name}: публичные аргументы`);
    assert.equal(op.inputSchema.additionalProperties, false, name);
    assert.ok(!op.request.fields.some((field) => field.name.local === 'sessionID'), `${name}: sessionID в запросе нет`);
    assert.equal(op.request.fields[0]!.name.local, meta.wire, `${name}: ключ редактирования — первое поле запроса`);   // `!`: у S3-записи первое поле — ключ редактирования
    assert.deepEqual(op.annotations, { title: op.title, readOnlyHint: false, idempotentHint: false, destructiveHint: false, openWorldHint: true }, name);
    const row = REVISION.rowFor(name)!;   // `!`: имя взято из реестра операций — строка редакции есть
    assert.deepEqual([op.domain, op.risk, [...op.data]], [row.domain, row.risk, [...row.data]], `${name}: метки равны строке редакции`);
    assert.ok([...op.description].length <= 400 && op.description.includes(meta.arg), `${name}: описание ≤400 и называет ссылку`);
    assert.ok(!/можно откатить|откат возможен|восстанавлива|вернёт назад/i.test(op.description), `${name}: откат не обещается`);
  }
  assert.match(EDIT_WRITES.SetPersonPhoto.op.description, /особо чувствительн/, 'фото — чувствительные данные');
  for (const name of ['SetPersonWorktimeSchedule', 'SetPersonExtraFieldValue', 'SetPersonExtraFieldValues'] as const) assert.match(EDIT_WRITES[name].op.description, /Автозакрытие[^.]*не обещает/, `${name}: описание говорит, что автозакрытие не обещано`);
});

// ───────────── точное тело и заголовки ─────────────

for (const name of EDIT_WRITE_NAMES as readonly EditWriteName[]) for (const version of VERSIONS) {
  test(`${name}, SOAP ${version}: точное тело — ключ редактирования ПЕРВЫМ полем (подставлен ядром), sessionID и ключ сеанса в теле нет; SOAPAction и Content-Type; ровно один POST; результат {operation,data:{Result:0},mcp:{}} валиден по схеме выхода`, async () => {
    const p = await prepare(name, { version, replies: [consumerReply(name, { version })] });
    const frame = await p.call(MINIMAL[name].args);
    assert.equal(frame.isError, undefined);
    assert.equal(p.sent(), 1, 'один POST: вход и открытие редактирования уже были, второго входа и закрытия сеанса нет');
    const body = p.body();
    assert.equal(body, expectedBody(version, name, MINIMAL[name].nodes()));
    assert.ok(!body.includes('<sessionID>') && !body.includes(SKEYS.session) && !body.includes('userName') && !body.includes('password'), 'ни ключа сеанса, ни реквизитов оператора');
    const { contentType, soapAction } = p.request();
    const action = `${NS}/${name}`;
    if (version === '1.1') assert.deepEqual([contentType.split(';')[0], soapAction], ['text/xml', `"${action}"`]);
    else assert.deepEqual([contentType.split(';')[0], contentType.includes(`action="${action}"`), soapAction ?? null], ['application/soap+xml', true, null]);
    assert.deepEqual(frame.structuredContent, { operation: name, data: { Result: 0 }, mcp: {} });
    assert.equal(frame.content[0].text, JSON.stringify(frame.structuredContent));
    assert.deepEqual(validateJson(p.op.outputSchema, frame.structuredContent, BUDGET), []);
    assert.ok(!JSON.stringify(frame).includes(EDIT_KEYS.first), 'ключ службы не выдаётся');
  });
}

// ───────────── формы входа ─────────────

const PERSON = G(0x11), ORG = G(0x12);
const NAMES5 = [['FIRST_NAME', 'Имя'], ['LAST_NAME', 'Фамилия'], ['MIDDLE_NAME', 'Отчество'], ['TAB_NUM', 'TAB001']] as const;
const personNodes = (fields: readonly (readonly [string, string])[], type?: string) => rec('person', fields.map(([k, v]) => tx(k, v)), type);
/** Форма фото: подпись, вход (`undefined` — пропуск), текст на проводе. */
type PhotoForm = readonly [label: string, input: string | undefined, wire: string | undefined];
const PHOTO_FORMS: readonly PhotoForm[] = [
  ['пропуск PHOTO', undefined, undefined], ['пустая строка (≠ пропуск)', '', ''],
  ['1 байт, паддинг ==', b64([0x41]), 'QQ=='], ['2 байта, паддинг =', b64([0x41, 0x42]), 'QUI='], ['3 байта, без паддинга', b64([0x41, 0x42, 0x43]), 'QUJD'],
  ['QUJDRA== (4 байта)', 'QUJDRA==', 'QUJDRA=='], ['QUJD  RA== (те же 4 байта, пробелы XSD) — на проводе каноническая форма', 'QUJD  RA==', 'QUJDRA=='],
  ['табуляция и переводы строк внутри лексики', 'QU\tJD\r\nRA==', 'QUJDRA=='], ['пробелы вокруг значения', '  QUJD  ', 'QUJD'],
  ['все 256 значений байта', b64(Array.from({ length: 256 }, (_, i) => i)), b64(Array.from({ length: 256 }, (_, i) => i))],
  ['100 КиБ', Buffer.alloc(100 * 1024, 0xab).toString('base64'), Buffer.alloc(100 * 1024, 0xab).toString('base64')],
  ['700 000 байт (≈ 933 тыс. символов base64, близко к входному бюджету 1 МиБ)', Buffer.alloc(700_000, 0xcd).toString('base64'), Buffer.alloc(700_000, 0xcd).toString('base64')],
];
const ANY = (attrs: string, text: string) => raw(`<value${attrs}>${text}</value>`);
/** Форма входа: подпись, аргументы, ожидаемые узлы тела и необязательное поле, на проводе равное Guid.Empty. */
type Form = readonly [label: string, args: JsonObject, nodes: readonly (BodyNode | null)[], nilField?: string];
const FORMS: Readonly<Record<EditWriteName, readonly Form[]>> = {
  SavePerson: [
    ['person пропущен (minOccurs=0) — запрос без элемента', {}, []],
    ['BasePerson: только ID — без xsi:type', { person: { ID: PERSON } }, [rec('person', [tx('ID', PERSON)])]],
    ['BasePerson: все поля; порядок на проводе — по WSDL (FIRST_NAME, LAST_NAME, MIDDLE_NAME, TAB_NUM), а не порядок ключей на входе', { person: { TAB_NUM: 'TAB001', MIDDLE_NAME: 'Отчество', LAST_NAME: 'Фамилия', FIRST_NAME: 'Имя', ID: PERSON } }, [personNodes([['ID', PERSON], ...NAMES5])]],
    ['строки: "" — пустой элемент, пробелы не обрезаются, юникод, разметка и CR экранируются', { person: { ID: PERSON, FIRST_NAME: '', LAST_NAME: '   ', MIDDLE_NAME: `<&>"' Ж😀`, TAB_NUM: 'a\r\nb\tc' } }, [personNodes([['ID', PERSON], ['FIRST_NAME', ''], ['LAST_NAME', '   '], ['MIDDLE_NAME', `<&>"' Ж😀`], ['TAB_NUM', 'a\r\nb\tc']])]],
    ['регистр GUID сохраняется (верхний, нулевой)', { person: { ID: 'AABBCCDD-0E0F-4A0B-8C0D-0E0F0A0B0C0D' } }, [rec('person', [tx('ID', 'AABBCCDD-0E0F-4A0B-8C0D-0E0F0A0B0C0D')])]],
    ['Person: xsi:type=Person, ID и ORG_ID; необязательный SUBJECT_TYPE пропущен', { person: { $type: 'Person', ID: PERSON, ORG_ID: ORG } }, [rec('person', [tx('ID', PERSON), tx('ORG_ID', ORG)], 'Person')]],
    ['Person: SUBJECT_TYPE 0 (≠ пропуск), 2, граничные −2147483648 и 2147483647 передаются как заданы', { person: { $type: 'Person', ID: PERSON, ORG_ID: ORG, SUBJECT_TYPE: 0 } }, [rec('person', [tx('ID', PERSON), tx('ORG_ID', ORG), tx('SUBJECT_TYPE', '0')], 'Person')]],
    ['Person: SUBJECT_TYPE = −2147483648', { person: { $type: 'Person', ID: PERSON, ORG_ID: ORG, SUBJECT_TYPE: -2147483648 } }, [rec('person', [tx('ID', PERSON), tx('ORG_ID', ORG), tx('SUBJECT_TYPE', '-2147483648')], 'Person')]],
    ['Person: SUBJECT_TYPE = 2147483647 и все поля цепочки в порядке WSDL', { person: { $type: 'Person', SUBJECT_TYPE: 2147483647, ORG_ID: ORG, TAB_NUM: 'T', MIDDLE_NAME: 'O', LAST_NAME: 'F', FIRST_NAME: 'I', ID: PERSON } }, [rec('person', [tx('ID', PERSON), tx('FIRST_NAME', 'I'), tx('LAST_NAME', 'F'), tx('MIDDLE_NAME', 'O'), tx('TAB_NUM', 'T'), tx('ORG_ID', ORG), tx('SUBJECT_TYPE', '2147483647')], 'Person')]],
    ...PHOTO_FORMS.map(([label, input, wire]): Form => [`PersonWithPhoto: PHOTO — ${label}`, { person: { $type: 'PersonWithPhoto', ID: PERSON, ORG_ID: ORG, ...(input === undefined ? {} : { PHOTO: input }) } }, [rec('person', [tx('ID', PERSON), tx('ORG_ID', ORG), tx('PHOTO', wire)], 'PersonWithPhoto')]]),
    ['PersonWithPhoto: все поля цепочки (ID, имена, ORG_ID, SUBJECT_TYPE, PHOTO) в порядке WSDL', { person: { $type: 'PersonWithPhoto', PHOTO: 'AQID', SUBJECT_TYPE: 1, ORG_ID: ORG, TAB_NUM: 'T', MIDDLE_NAME: 'O', LAST_NAME: 'F', FIRST_NAME: 'I', ID: PERSON } }, [rec('person', [tx('ID', PERSON), tx('FIRST_NAME', 'I'), tx('LAST_NAME', 'F'), tx('MIDDLE_NAME', 'O'), tx('TAB_NUM', 'T'), tx('ORG_ID', ORG), tx('SUBJECT_TYPE', '1'), tx('PHOTO', 'AQID')], 'PersonWithPhoto')]],
  ],
  SetPersonPhoto: PHOTO_FORMS.map(([label, input, wire]) => [`photoByteArray — ${label}`, input === undefined ? {} : { photoByteArray: input }, [tx('photoByteArray', wire)]]),
  SetPersonOrgUnit: [
    ['нулевой GUID — обычное значение', { orgUnitID: NIL_GUID }, [tx('orgUnitID', NIL_GUID)], 'orgUnitID'],
    ['регистр GUID сохраняется (верхний)', { orgUnitID: 'AABBCCDD-0E0F-4A0B-8C0D-0E0F0A0B0C0D' }, [tx('orgUnitID', 'AABBCCDD-0E0F-4A0B-8C0D-0E0F0A0B0C0D')]],
    ['регистр GUID сохраняется (нижний)', { orgUnitID: 'aabbccdd-0e0f-4a0b-8c0d-0e0f0a0b0c0d' }, [tx('orgUnitID', 'aabbccdd-0e0f-4a0b-8c0d-0e0f0a0b0c0d')]],
  ],
  SetPersonWorktimeSchedule: [
    ['нулевой GUID — обычное значение', { scheduleID: NIL_GUID }, [tx('scheduleID', NIL_GUID)], 'scheduleID'],
    ['регистр GUID сохраняется (верхний)', { scheduleID: 'AABBCCDD-0E0F-4A0B-8C0D-0E0F0A0B0C0D' }, [tx('scheduleID', 'AABBCCDD-0E0F-4A0B-8C0D-0E0F0A0B0C0D')]],
  ],
  SetPersonExtraFieldValue: [
    ['value пропущен (minOccurs=0) — элемента нет', { templateID: G(0x41) }, [tx('templateID', G(0x41))]],
    ['{lexical} без type — без xsi:type', { templateID: G(0x41), value: { lexical: 'x' } }, [tx('templateID', G(0x41)), ANY('', 'x')]],
    ['{lexical:""} — пустой элемент (≠ пропуск)', { templateID: G(0x41), value: { lexical: '' } }, [tx('templateID', G(0x41)), raw('<value/>')]],
    ['{type:xs:string} — пример PDF (xsi:type=string, независимый эталон)', { templateID: G(0x41), value: { type: 'xs:string', lexical: 'valid value' } }, [tx('templateID', G(0x41)), ANY(` xmlns:i="${XSI}" xmlns:xs="${XS}" i:type="xs:string"`, 'valid value')]],
    ['{type:xs:int}', { templateID: G(0x41), value: { type: 'xs:int', lexical: '5' } }, [tx('templateID', G(0x41)), ANY(` xmlns:i="${XSI}" xmlns:xs="${XS}" i:type="xs:int"`, '5')]],
    ['{type:xs:dateTime}', { templateID: G(0x41), value: { type: 'xs:dateTime', lexical: '2026-09-01T08:30:45.1234567+03:00' } }, [tx('templateID', G(0x41)), ANY(` xmlns:i="${XSI}" xmlns:xs="${XS}" i:type="xs:dateTime"`, '2026-09-01T08:30:45.1234567+03:00')]],
    ['{type:xs:boolean}', { templateID: G(0x41), value: { type: 'xs:boolean', lexical: 'true' } }, [tx('templateID', G(0x41)), ANY(` xmlns:i="${XSI}" xmlns:xs="${XS}" i:type="xs:boolean"`, 'true')]],
    ['{type:xs:base64Binary}', { templateID: G(0x41), value: { type: 'xs:base64Binary', lexical: 'QUJDRA==' } }, [tx('templateID', G(0x41)), ANY(` xmlns:i="${XSI}" xmlns:xs="${XS}" i:type="xs:base64Binary"`, 'QUJDRA==')]],
    ['{type:{…}guid} — пространство типа Microsoft объявляется', { templateID: G(0x41), value: { type: '{http://microsoft.com/wsdl/types/}guid', lexical: G(0x42) } },
      [tx('templateID', G(0x41)), ANY(` xmlns:i="${XSI}" xmlns:p1="http://microsoft.com/wsdl/types/" i:type="p1:guid"`, G(0x42))]],
    ['дерево {name,attributes,children} с чужими пространствами и атрибутами', { templateID: G(0x41), value: { name: { uri: NS, local: 'value' }, attributes: [{ name: { uri: '', local: 'id' }, value: 'a"&\n' }, { name: { uri: 'urn:u', local: 'x' }, value: '2' }], children: ['t', { name: { uri: 'urn:u', local: 'c' }, text: 'v' }, { name: { uri: '', local: 'plain' } }] } },
      [tx('templateID', G(0x41)), raw('<value xmlns:p1="urn:u" id="a&quot;&amp;&#10;" p1:x="2">t<c xmlns="urn:u">v</c><plain xmlns=""/></value>')]],
    ['регистр GUID шаблона сохраняется', { templateID: 'AABBCCDD-0E0F-4A0B-8C0D-0E0F0A0B0C0D', value: { lexical: '1' } }, [tx('templateID', 'AABBCCDD-0E0F-4A0B-8C0D-0E0F0A0B0C0D'), ANY('', '1')]],
  ],
  SetPersonExtraFieldValues: [
    ['values пропущен — элемента нет (≠ [])', {}, []],
    ['values: [] — пустой контейнер (≠ пропуск)', { values: [] }, [raw('<values/>')]],
    ['три элемента с разными типами VALUE; порядок сохранён', { values: [{ TEMPLATE_ID: G(1), VALUE: { type: 'xs:string', lexical: 'a' } }, { TEMPLATE_ID: G(2), VALUE: { type: 'xs:int', lexical: '7' } }, { TEMPLATE_ID: G(3), VALUE: { lexical: 'plain' } }] },
      [raw(`<values><ExtraFieldValue><TEMPLATE_ID>${G(1)}</TEMPLATE_ID><VALUE xmlns:i="${XSI}" xmlns:xs="${XS}" i:type="xs:string">a</VALUE></ExtraFieldValue><ExtraFieldValue><TEMPLATE_ID>${G(2)}</TEMPLATE_ID><VALUE xmlns:i="${XSI}" xmlns:xs="${XS}" i:type="xs:int">7</VALUE></ExtraFieldValue><ExtraFieldValue><TEMPLATE_ID>${G(3)}</TEMPLATE_ID><VALUE>plain</VALUE></ExtraFieldValue></values>`)]],
    ['null-позиция (xsi:nil), повтор TEMPLATE_ID, VALUE пропущен и VALUE {lexical:""} различаются', { values: [{ TEMPLATE_ID: G(1) }, null, { TEMPLATE_ID: G(1), VALUE: { lexical: '' } }] },
      [raw(`<values><ExtraFieldValue><TEMPLATE_ID>${G(1)}</TEMPLATE_ID></ExtraFieldValue><ExtraFieldValue xmlns:i="${XSI}" i:nil="true"/><ExtraFieldValue><TEMPLATE_ID>${G(1)}</TEMPLATE_ID><VALUE/></ExtraFieldValue></values>`)]],
    ['один элемент: регистр GUID сохраняется', { values: [{ TEMPLATE_ID: 'AABBCCDD-0E0F-4A0B-8C0D-0E0F0A0B0C0D', VALUE: { lexical: 'z' } }] },
      [raw('<values><ExtraFieldValue><TEMPLATE_ID>AABBCCDD-0E0F-4A0B-8C0D-0E0F0A0B0C0D</TEMPLATE_ID><VALUE>z</VALUE></ExtraFieldValue></values>')]],
  ],
  SaveOrgUnit: [
    ['orgUnit пропущен (minOccurs=0) — запрос без элемента', {}, []],
    ['BaseOrgUnit: только ID — без xsi:type', { orgUnit: { ID: ORG } }, [rec('orgUnit', [tx('ID', ORG)])]],
    ['BaseOrgUnit: ID, NAME, DESC; порядок на проводе — по WSDL', { orgUnit: { DESC: 'Описание', NAME: 'Отдел', ID: ORG } }, [rec('orgUnit', [tx('ID', ORG), tx('NAME', 'Отдел'), tx('DESC', 'Описание')])]],
    ['NAME и DESC: "" — пустой элемент, пробелы и переводы строк в DESC, юникод и разметка', { orgUnit: { ID: ORG, NAME: '', DESC: ' a\nb <&> Ж😀 ' } }, [rec('orgUnit', [tx('ID', ORG), tx('NAME', ''), tx('DESC', ' a\nb <&> Ж😀 ')])]],
    ['OrgUnit: xsi:type=OrgUnit и PARENT_ID (нулевой GUID допустим)', { orgUnit: { $type: 'OrgUnit', ID: ORG, PARENT_ID: NIL_GUID } }, [rec('orgUnit', [tx('ID', ORG), tx('PARENT_ID', NIL_GUID)], 'OrgUnit')], 'PARENT_ID'],
    ['OrgUnit: все поля цепочки в порядке WSDL', { orgUnit: { $type: 'OrgUnit', PARENT_ID: G(0x13), DESC: 'D', NAME: 'N', ID: ORG } }, [rec('orgUnit', [tx('ID', ORG), tx('NAME', 'N'), tx('DESC', 'D'), tx('PARENT_ID', G(0x13))], 'OrgUnit')]],
  ],
};

for (const name of EDIT_WRITE_NAMES as readonly EditWriteName[]) for (const version of VERSIONS) {
  test(`${name}, SOAP ${version}: формы входа (пропуск / "" / значение, $type, граничные значения, base64, anyType) — точные тела POST; запись выполнена, один POST на вызов`, async () => {
    for (const [label, args, nodes, nilField] of FORMS[name]) {
      const p = await prepare(name, { version, replies: [consumerReply(name, { version })] });
      const frame = await p.call(args);
      assert.equal(frame.isError, undefined, `${label}: ${JSON.stringify((frame.structuredContent as Partial<Failure>)?.error ?? '').slice(0, 200)}`);
      assert.equal(p.sent(), 1, label);
      assert.equal(p.body(), expectedBody(version, name, nodes), `${label}: точное тело`);
      if (nilField !== undefined) assert.ok(p.body().includes(`<${nilField}>00000000-0000-0000-0000-000000000000</${nilField}>`), `${label}: на проводе именно Guid.Empty`);
    }
  });
}

test('SetPersonPhoto и SavePerson/PHOTO: XSD-пробелы допустимы на входе, а на проводе одна каноническая форма — QUJDRA== и QUJD  RA== дают ОДНО И ТО ЖЕ тело; пустое фото ≠ пропуск ≠ значение (три разных тела)', async () => {
  const bodies = new Map<string, string>();
  for (const [label, input] of [['каноническая', 'QUJDRA=='], ['с пробелами', 'QUJD  RA=='], ['пустая', ''], ['пропуск', undefined], ['1 байт', 'QQ==']] as const) {
    const p = await prepare('SetPersonPhoto', { replies: [consumerReply('SetPersonPhoto')] });
    assert.equal((await p.call(input === undefined ? {} : { photoByteArray: input })).isError, undefined, label);
    bodies.set(label, p.body());
  }
  assert.equal(bodies.get('каноническая'), bodies.get('с пробелами'));
  assert.equal(new Set([bodies.get('каноническая'), bodies.get('пустая'), bodies.get('пропуск'), bodies.get('1 байт')]).size, 4, 'пропуск, пусто и значения различаются');
});

// ───────────── недопустимый вход ─────────────

const SP = (extra: JsonObject) => ({ person: { ID: PERSON, ...extra } });
const WP = (extra: JsonObject) => ({ person: { $type: 'PersonWithPhoto', ID: PERSON, ORG_ID: ORG, ...extra } });
const PHOTO_BAD = Buffer.from('SYNTH-PHOTO-MARKER-0001').toString('base64');
/** Недопустимый вход: подпись и подмена аргументов (`undefined` — аргумент удаляется). */
type Bad = readonly [label: string, patch: Readonly<Record<string, Json | undefined>>];
const BAD: Readonly<Record<EditWriteName, readonly Bad[]>> = {
  SavePerson: [
    ['person: null (элемент не nillable)', { person: null }], ['person: пустая запись (нет обязательного ID)', { person: {} }], ['person: строка', { person: MARKER }], ['person: массив', { person: [] }],
    ['ID не GUID', SP({ ID: MARKER })], ['ID: null', SP({ ID: null })], ['ID: число', SP({ ID: 7 })], ['FIRST_NAME: null (не nillable)', SP({ FIRST_NAME: null })], ['LAST_NAME: число', SP({ LAST_NAME: 5 })],
    ['поле Person без $type (ORG_ID)', SP({ ORG_ID: ORG })], ['PHOTO без $type PersonWithPhoto', SP({ PHOTO: 'AQID' })], ['SUBJECT_TYPE без $type', SP({ SUBJECT_TYPE: 1 })],
    ['$type Person без обязательного ORG_ID', { person: { $type: 'Person', ID: PERSON } }], ['$type Person с PHOTO (поле чужого типа)', { person: { $type: 'Person', ID: PERSON, ORG_ID: ORG, PHOTO: 'AQID' } }],
    ['$type неизвестный', { person: { $type: MARKER, ID: PERSON } }], ['$type другого семейства (OrgUnit)', { person: { $type: 'OrgUnit', ID: PERSON, PARENT_ID: ORG } }], ['$type не строка', { person: { $type: 5, ID: PERSON } }],
    ['ORG_ID не GUID', { person: { $type: 'Person', ID: PERSON, ORG_ID: MARKER } }], ['SUBJECT_TYPE = 2147483648 (вне xs:int)', { person: { $type: 'Person', ID: PERSON, ORG_ID: ORG, SUBJECT_TYPE: 2147483648 } }],
    ['SUBJECT_TYPE = −2147483649', { person: { $type: 'Person', ID: PERSON, ORG_ID: ORG, SUBJECT_TYPE: -2147483649 } }], ['SUBJECT_TYPE дробное', { person: { $type: 'Person', ID: PERSON, ORG_ID: ORG, SUBJECT_TYPE: 1.5 } }],
    ['SUBJECT_TYPE строка', { person: { $type: 'Person', ID: PERSON, ORG_ID: ORG, SUBJECT_TYPE: MARKER } }],
    ['PHOTO: недопустимый алфавит (значение фото не отражается)', WP({ PHOTO: `${PHOTO_BAD}!` })], ['PHOTO: паддинг не в конце', WP({ PHOTO: `${PHOTO_BAD.replace(/=+$/, '')}=A` })], ['PHOTO: неверный паддинг QUJDRA=', WP({ PHOTO: 'QUJDRA=' })],
    ['PHOTO: без паддинга QUJDRA', WP({ PHOTO: 'QUJDRA' })], ['PHOTO: ненулевые остаточные биты QUJDRB==', WP({ PHOTO: 'QUJDRB==' })], ['PHOTO: «=» в середине', WP({ PHOTO: 'QUJ=RA==' })], ['PHOTO: url-safe алфавит', WP({ PHOTO: 'QU-D' })],
    ['PHOTO: число', WP({ PHOTO: 5 })], ['PHOTO: null (не nillable)', WP({ PHOTO: null })], ['PHOTO: массив байт', WP({ PHOTO: [65, 66] })],
    ['лишнее поле записи', SP({ ЛИШНЕЕ: 1 })], ['лишнее поле верхнего уровня', { ...SP({}), лишний: 1 }],
  ],
  SetPersonPhoto: [
    ['photoByteArray: null (не nillable)', { photoByteArray: null }], ['photoByteArray: число', { photoByteArray: 5 }], ['photoByteArray: массив байт', { photoByteArray: [65, 66] }], ['photoByteArray: объект', { photoByteArray: {} }],
    ['недопустимый алфавит (значение фото не отражается)', { photoByteArray: `${PHOTO_BAD}!` }], ['паддинг не в конце', { photoByteArray: `${PHOTO_BAD.replace(/=+$/, '')}=A` }], ['QUJDRA=', { photoByteArray: 'QUJDRA=' }], ['QUJDRA', { photoByteArray: 'QUJDRA' }],
    ['QUJDRB== (ненулевые остаточные биты)', { photoByteArray: 'QUJDRB==' }], ['QUJ=RA==', { photoByteArray: 'QUJ=RA==' }], ['url-safe QU-D', { photoByteArray: 'QU-D' }], ['Q (одна цифра)', { photoByteArray: 'Q' }], ['лишний ключ', { photoByteArray: 'AQID', лишний: 1 }],
  ],
  SetPersonOrgUnit: [
    ['orgUnitID пропущен (обязателен)', { orgUnitID: undefined }], ['orgUnitID: null', { orgUnitID: null }], ['orgUnitID не GUID (значение не отражается)', { orgUnitID: MARKER }], ['GUID без дефисов', { orgUnitID: 'aabbccdd0e0f4a0b8c0d0e0f0a0b0c0d' }],
    ['GUID в фигурных скобках', { orgUnitID: `{${G(1)}}` }], ['GUID на символ короче', { orgUnitID: G(1).slice(0, -1) }], ['orgUnitID: число', { orgUnitID: 7 }], ['лишний ключ', { orgUnitID: G(1), лишний: 1 }],
  ],
  SetPersonWorktimeSchedule: [
    ['scheduleID пропущен (обязателен)', { scheduleID: undefined }], ['scheduleID: null', { scheduleID: null }], ['scheduleID не GUID (значение не отражается)', { scheduleID: MARKER }], ['GUID без дефисов', { scheduleID: 'aabbccdd0e0f4a0b8c0d0e0f0a0b0c0d' }],
    ['GUID в фигурных скобках', { scheduleID: `{${G(1)}}` }], ['scheduleID: число', { scheduleID: 7 }], ['лишний ключ', { scheduleID: G(1), лишний: 1 }],
  ],
  SetPersonExtraFieldValue: [
    ['templateID пропущен (обязателен)', { templateID: undefined }], ['templateID: null', { templateID: null }], ['templateID не GUID', { templateID: MARKER }],
    ['value: {nil:true} (элемент не nillable)', { value: { nil: true } }], ['value: null (элемент не nillable)', { value: null }], ['value: {type} без lexical', { value: { type: 'xs:string' } }],
    ['value: неизвестный префикс типа не угадывается', { value: { type: 'zz:thing', lexical: MARKER } }], ['value: {type:{urn:t}} без локального имени', { value: { type: '{urn:t}', lexical: MARKER } }],
    ['value: явный тип без правила отклоняется', { value: { type: '{urn:t}rec', lexical: MARKER } }], ['лишний ключ', { templateID: G(1), лишний: 1 }],
  ],
  SetPersonExtraFieldValues: [
    ['values: null (элемент не nillable)', { values: null }], ['values: не массив', { values: MARKER }], ['values: объект', { values: {} }],
    ['элемент — строка', { values: [MARKER] }], ['элемент без TEMPLATE_ID', { values: [{ VALUE: { lexical: 'x' } }] }], ['TEMPLATE_ID не GUID', { values: [{ TEMPLATE_ID: MARKER }] }], ['TEMPLATE_ID: null', { values: [{ TEMPLATE_ID: null }] }],
    ['VALUE: {nil:true} (не nillable)', { values: [{ TEMPLATE_ID: G(1), VALUE: { nil: true } }] }], ['VALUE: null (не nillable)', { values: [{ TEMPLATE_ID: G(1), VALUE: null }] }], ['лишнее поле элемента', { values: [{ TEMPLATE_ID: G(1), ЛИШНЕЕ: 1 }] }],
    ['вторая позиция неверна (первая допустима): весь вызов отвергается до сети', { values: [{ TEMPLATE_ID: G(1) }, { TEMPLATE_ID: MARKER }] }], ['лишний ключ', { values: [], лишний: 1 }],
  ],
  SaveOrgUnit: [
    ['orgUnit: null (элемент не nillable)', { orgUnit: null }], ['orgUnit: пустая запись (нет ID)', { orgUnit: {} }], ['orgUnit: строка', { orgUnit: MARKER }], ['ID не GUID', { orgUnit: { ID: MARKER } }], ['ID: null', { orgUnit: { ID: null } }],
    ['NAME: null (не nillable)', { orgUnit: { ID: ORG, NAME: null } }], ['DESC: число', { orgUnit: { ID: ORG, DESC: 5 } }], ['PARENT_ID без $type OrgUnit', { orgUnit: { ID: ORG, PARENT_ID: G(1) } }],
    ['$type OrgUnit без обязательного PARENT_ID', { orgUnit: { $type: 'OrgUnit', ID: ORG } }], ['PARENT_ID не GUID', { orgUnit: { $type: 'OrgUnit', ID: ORG, PARENT_ID: MARKER } }],
    ['$type неизвестный', { orgUnit: { $type: MARKER, ID: ORG } }], ['$type другого семейства (Person)', { orgUnit: { $type: 'Person', ID: ORG, ORG_ID: G(1) } }], ['лишнее поле записи', { orgUnit: { ID: ORG, ЛИШНЕЕ: 1 } }], ['лишний ключ', { orgUnit: { ID: ORG }, лишний: 1 }],
  ],
};

for (const name of EDIT_WRITE_NAMES as readonly EditWriteName[]) {
  test(`${name}: недопустимый вход (${BAD[name].length} случаев) даёт invalid_arguments с исходом not_sent, ноль POST, ссылка редактирования жива (отказ настроек её не расходует); значения аргументов (в том числе недекодируемое фото) не отражаются`, async () => {
    for (const [label, patch] of BAD[name]) {
      const p = await prepare(name, { replies: [consumerReply(name)] });
      const args: { [key: string]: Json | undefined } = { ...MINIMAL[name].args, ...patch };
      for (const key of Object.keys(args)) if (args[key] === undefined) delete args[key];
      const frame = await p.call(args as JsonObject);   // `as`: ключи со значением `undefined` удалены строкой выше
      assert.equal(frame.isError, true, label);
      assert.deepEqual([errorOf(frame)!.code, errorOf(frame)!.outcome], ['invalid_arguments', 'not_sent'], `${label}: ${errorOf(frame)!.code}`);
      assert.equal(p.sent(), 0, `${label}: ни одного POST`);
      assert.ok(p.alive(), `${label}: ссылка не расходуется отказом настроек`);
      const text = JSON.stringify(frame);
      for (const secret of [MARKER, PHOTO_BAD, PHOTO_BAD.replace(/=+$/, ''), 'SYNTH-PHOTO-MARKER']) assert.ok(!text.includes(secret), `${label}: значение не отражается`);
    }
  });
}

test('null у необязательного не-nillable поля: person, orgUnit, photoByteArray и values дают omit_field; anyType value отвергается без подсказки; ни одного POST', async () => {
  for (const [name, args, reason] of [['SavePerson', { person: null }, 'omit_field'], ['SaveOrgUnit', { orgUnit: null }, 'omit_field'], ['SetPersonPhoto', { photoByteArray: null }, 'omit_field'],
    ['SetPersonExtraFieldValue', { templateID: G(1), value: null }, undefined], ['SetPersonExtraFieldValues', { values: null }, 'omit_field']] as const) {
    const p = await prepare(name);
    const frame = await p.call(args);
    assert.deepEqual([errorOf(frame)!.code, errorOf(frame)!.outcome, errorOf(frame)!.reason], ['invalid_arguments', 'not_sent', reason], name);
    assert.equal(p.sent(), 0, name);
  }
});

test('вход без ссылки редактирования, со ссылкой неверного типа, с sessionRef/sessionID/ключом службы — invalid_arguments до сети (not_sent, ноль POST) даже при --internal-session=allow; внутренний сеанс не открывается; ссылка жива', async () => {
  for (const name of EDIT_WRITE_NAMES as readonly EditWriteName[]) {
    const { def } = EDIT_WRITES[name];
    const p = await prepare(name, { internalSession: 'allow', replies: [consumerReply(name)] });
    const base = MINIMAL[name].args;
    const cases: readonly JsonObject[] = [{}, { [def.refArg]: null }, { [def.refArg]: 7 }, { [def.refArg]: '' }, { [def.refArg]: [p.ref] }, { sessionRef: p.w.sessionRef }, { sessionID: SKEYS.session }, { [def.wireKey]: EDIT_KEYS.first },
      { [def.refArg]: p.ref, sessionRef: p.w.sessionRef }, { [def.refArg]: p.ref, sessionID: SKEYS.session }, { [def.refArg]: p.ref, [def.wireKey]: 'SYNTH-ATTACKER-KEY' }];
    for (const extra of cases) {
      const frame = await p.w.kit.run(p.op, { ...base, ...extra });
      assert.deepEqual([frame.isError, errorOf(frame)!.code, errorOf(frame)!.outcome], [true, 'invalid_arguments', 'not_sent'], `${name}: ${JSON.stringify(extra).replace(p.ref, 'REF')}`);
      assert.ok(!JSON.stringify(frame).includes('SYNTH-ATTACKER'), 'значение не отражается');
    }
    assert.equal(p.sent(), 0, `${name}: ни одного POST — ни метода, ни внутреннего входа`);
    assert.ok(p.alive(), `${name}: ссылка жива`);
  }
});
