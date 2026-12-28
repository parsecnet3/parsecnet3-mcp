// Чтения идентификаторов (S1): вход и выход шести операций на ШТАТНОМ реестре и макете SOAP на loopback (внутрипроцессный stdio-кадр, обе версии SOAP там, где важен провод).
// GetPersonIdentifiers, GetAllStockIdentifiers (массивы, resultPolicy value, paging local), GetFreeStockIdentifier, GetUnique4bCardCode, GetCardCodeFromUID (StringResult, baseResult, paging none),
// GetIdentifierExtraData (запись без Result, value, paging local). Ожидаемые XML и значения составлены независимо от кода (test/helpers/expected-xml.ts, op-kit.ts).
// Страницы, пределы и бюджеты — operations-identifier-read-paging.test.ts; отказы транспорта, утечки, ссылки сеанса — operations-identifier-read-transport.test.ts; stdio/TLS — acceptance/.
import assert from 'node:assert/strict';
import test from 'node:test';
import { REGISTRY } from '../src/registry.ts';
import { KEYS, bodiesOf, callOnce, identifierFields, nilElement, plainIdentifierFields, recordXml, resultOf, runKernel, s1Posts, stringResult, tag, toolCall, wrap } from './helpers/op-kit.ts';
import type { XmlField } from './helpers/op-kit.ts';
import type { FieldEntry } from './helpers/expected-xml.ts';
import type { CycleFrame } from './helpers/op-cycles.ts';
import type { Warning } from '../contracts/kernel.d.mts';

/** Служебный блок выдачи с полем `dataState`, которое читает тест. */
type Mcp = { readonly outcome?: string | undefined; readonly warnings?: readonly Warning[] | undefined; readonly dataState?: string };
/** Запись выдачи (поля читаются по имени); непустой список записей — по замыслу тестов (читается [0]). */
type Row = Readonly<Record<string, unknown>>;
type Rows = readonly [Row, ...Row[]];
type Owned = { readonly OWNED_COMPONENT_IDS: readonly string[] };

// `as … as`: тест намеренно передаёт поле со значением undefined (его пропускает recordXml), а тип extra у helper'а — Record<string, string>; нужна правка подписи helper'а
const VERSIONS = ['1.1', '1.2'] as const;
const G = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const PERSON = G(0xa1);
// `as`: форма data задаётся аргументом-типом вызова; `!`: тест читает mcp без проверки ветви выдачи (при отсутствии — TypeError, как и раньше)
const data = <D = unknown>(frame: CycleFrame) => frame.structuredContent.data as D;
const mcp = (frame: CycleFrame): Mcp => frame.structuredContent.mcp!;
/** Типизированный JSON записи по её лексике (независимо от кода): boolean, int и поля без значения опущены, 64-битное — строкой. */
const expectedOf = (fields: readonly XmlField[], type?: string) => Object.fromEntries([...(type === undefined ? [] : [['$type', type]]), ...fields.filter(([, value]) => value !== undefined).map(([key, value]) => [key, key === 'IS_PRIMARY' ? value === 'true' : key === 'IDENTIFTYPE' ? Number(value) : value])]);

// ───────────── GetPersonIdentifiers ─────────────

test('GetPersonIdentifiers: Identifier, IdentifierTemp, StockIdentifier и nil-позиция в одном ответе — все поля, $type, PRIVILEGE_MASK ≥ 2^53 точной строкой, пропущенные CODE/NAME без ключей; точные POST обеих версий', async () => {
  const plain = plainIdentifierFields({ PRIVILEGE_MASK: '9007199254740993', CODE: undefined, NAME: undefined } as Record<string, string | undefined> as Record<string, string>);
  const temp = identifierFields();
  const stock = identifierFields({ CODE: 'FFFFFFFF', PRIVILEGE_MASK: '-9223372036854775808' });
  const contents = wrap('GetPersonIdentifiersResult', [recordXml('Identifier', plain), recordXml('Identifier', temp, 'IdentifierTemp'), recordXml('Identifier', stock, 'StockIdentifier'), nilElement('Identifier')].join(''));
  for (const version of VERSIONS) {
    const { run, frame } = await callOnce({ name: 'GetPersonIdentifiers', args: { personID: PERSON }, contents, version });
    assert.equal(run.code, 0);
    assert.equal(frame.isError, undefined);
    assert.deepEqual(data(frame), [expectedOf(plain), expectedOf(temp, 'IdentifierTemp'), expectedOf(stock, 'StockIdentifier'), null]);
    assert.equal(data<Rows>(frame)[0].PRIVILEGE_MASK, '9007199254740993');
    assert.equal(Object.hasOwn(data<Rows>(frame)[0], 'CODE') || Object.hasOwn(data<Rows>(frame)[0], 'NAME'), false, 'отсутствие поля ≠ пустая строка');
    assert.deepEqual(bodiesOf(run), s1Posts(version, 'GetPersonIdentifiers', [['personID', PERSON]]), `SOAP ${version}: три POST точно`);
    assert.equal(frame.content[0].text, JSON.stringify(frame.structuredContent), 'content — полная копия structuredContent');
  }
});

test('GetPersonIdentifiers и GetAllStockIdentifiers: пустой массив, отсутствие результата и xsi:nil результата — три разных исхода (пусто / Absent без data / bad_receipt)', async () => {
  for (const name of ['GetPersonIdentifiers', 'GetAllStockIdentifiers']) {
    const args = name === 'GetPersonIdentifiers' ? { personID: PERSON } : {};
    const empty = (await callOnce({ name, args, contents: `<${name}Result/>` })).frame;
    assert.equal(empty.isError, undefined, name);
    assert.deepEqual(data(empty), [], `${name}: пустой контейнер — []`);
    const absent = (await callOnce({ name, args, contents: '' })).frame;
    assert.equal(absent.isError, undefined, `${name}: отсутствие результата у чтения — не ошибка`);
    assert.equal('data' in absent.structuredContent, false, `${name}: data нет (не [] и не null)`);
    assert.equal(mcp(absent).dataState, 'absent', name);
    const nil = (await callOnce({ name, args, contents: nilElement(`${name}Result`) })).frame;
    assert.equal(nil.isError, true, name);
    assert.equal(nil.structuredContent.error!.code, 'bad_receipt', `${name}: xsi:nil на не-nillable результате — ошибка квитанции, не data:null`);
  }
});

test('GetPersonIdentifiers: запись неверной формы (неизвестное поле, нет обязательного PERSON_ID, неизвестный xsi:type) — ошибка разбора, а не усечённый ответ', async () => {
  const broken = [
    wrap('GetPersonIdentifiersResult', recordXml('Identifier', [...plainIdentifierFields(), ['EXTRA', '1']])),
    wrap('GetPersonIdentifiersResult', recordXml('Identifier', plainIdentifierFields().filter(([key]) => key !== 'PERSON_ID'))),
    wrap('GetPersonIdentifiersResult', recordXml('Identifier', plainIdentifierFields(), 'NoSuchIdentifierType')),
  ];
  for (const contents of broken) {
    const { frame } = await callOnce({ name: 'GetPersonIdentifiers', args: { personID: PERSON }, contents });
    assert.equal(frame.isError, true);
    assert.equal(frame.structuredContent.error!.code, 'xml_invalid', 'ответ не соответствует контракту WSDL — xml_invalid (bad_receipt — только для квитанции: nil, нет Result)');
    assert.equal('data' in frame.structuredContent, false);
  }
});

// ───────────── GetAllStockIdentifiers ─────────────

test('GetAllStockIdentifiers: 0 / 1 / много записей, PERSON_ID нулевой и ненулевой, nil-позиции, пропущенные CODE и NAME не становятся "", три POST; поля StockIdentifier целиком', async () => {
  const free = identifierFields({ PERSON_ID: G(0), CODE: undefined, NAME: undefined } as Record<string, string | undefined> as Record<string, string>);
  const taken = identifierFields({ CODE: '01020304', PERSON_ID: PERSON });
  const many = Array.from({ length: 40 }, (_, i) => identifierFields({ CODE: `0000${String(i).padStart(4, '0')}`, PERSON_ID: i % 2 === 0 ? G(0) : G(i + 1) }));
  // `as`: элементы таблицы сценариев — кортежи (имя, аргументы…); без приведения литерал выводится как массив массивов (здесь и в таблицах ниже)
  for (const [label, items, withNil] of [['ноль', [], false], ['одна', [taken], false], ['свободная и занятая и nil', [free, taken], true], ['много', many, false]] as [string, XmlField[][], boolean][]) {
    const contents = wrap('GetAllStockIdentifiersResult', items.map((fields) => recordXml('StockIdentifier', fields)).join('') + (withNil ? nilElement('StockIdentifier') : ''));
    const { run, frame } = await callOnce({ name: 'GetAllStockIdentifiers', contents });
    assert.equal(frame.isError, undefined, label);
    assert.deepEqual(data(frame), [...items.map((fields) => expectedOf(fields)), ...(withNil ? [null] : [])], label);
    assert.deepEqual(bodiesOf(run), s1Posts('1.1', 'GetAllStockIdentifiers', []), `${label}: ровно три POST, без скрытых чтений`);
  }
  const { frame } = await callOnce({ name: 'GetAllStockIdentifiers', contents: wrap('GetAllStockIdentifiersResult', recordXml('StockIdentifier', identifierFields({ CODE: undefined, NAME: undefined, PERSON_ID: G(0) } as Record<string, string | undefined> as Record<string, string>))) });
  assert.equal(Object.hasOwn(data<Rows>(frame)[0], 'CODE') || Object.hasOwn(data<Rows>(frame)[0], 'NAME'), false);
  assert.equal(data<Rows>(frame)[0].PERSON_ID, G(0), 'нулевой GUID — обычное значение (свободный идентификатор)');
});

// ───────────── StringResult: GetFreeStockIdentifier, GetUnique4bCardCode, GetCardCodeFromUID ─────────────

const STRING_OPS = [
  { name: 'GetFreeStockIdentifier', args: { expectedAccessGroupID: G(0xb1) }, fields: [['expectedAccessGroupID', G(0xb1)]] },
  { name: 'GetUnique4bCardCode', args: {}, fields: [] },
  { name: 'GetCardCodeFromUID', args: { UID: '04A1B2C3', reverseByteOrder: false }, fields: [['UID', '04A1B2C3'], ['reverseByteOrder', 'false']] },
] as const;

test('StringResult-операции: Value присутствует / отсутствует / пустая строка различаются; все поля результата (Result, ErrorMessage, Value) выдаются; ровно три POST в обеих версиях SOAP', async () => {
  for (const { name, args, fields } of STRING_OPS) for (const version of VERSIONS) {
    const present = await callOnce({ name, args, version, contents: stringResult(name, { result: 0, value: '0A0B0C0D' }) });
    assert.equal(present.frame.isError, undefined, name);
    assert.deepEqual(data(present.frame), { Result: 0, Value: '0A0B0C0D' }, name);
    assert.deepEqual(bodiesOf(present.run), s1Posts(version, name, fields), `${name} SOAP ${version}`);
    assert.deepEqual(data((await callOnce({ name, args, version, contents: stringResult(name, { result: 0 }) })).frame), { Result: 0 }, `${name}: без Value в ответе нет ключа Value`);
    assert.deepEqual(data((await callOnce({ name, args, version, contents: stringResult(name, { result: 0, value: '' }) })).frame), { Result: 0, Value: '' }, `${name}: пустое Value ≠ отсутствующему`);
    assert.deepEqual(data((await callOnce({ name, args, version, contents: stringResult(name, { result: 0, message: 'сообщение', value: 'v' }) })).frame), { Result: 0, ErrorMessage: 'сообщение', Value: 'v' }, `${name}: все поля StringResult`);
  }
});

test('StringResult-операции: Result=-1 с ErrorMessage и Result=1 — прикладной отказ (isError, outcome rejected, точные Result и текст); ведущие нули и пробелы Result по XSD; значения >0 не называются документированными кодами', async () => {
  for (const { name, args } of STRING_OPS) {
    const refused = (await callOnce({ name, args, contents: stringResult(name, { result: -1, message: 'нет прав' }) })).frame;
    assert.equal(refused.isError, true, name);
    assert.equal(mcp(refused).outcome, 'rejected', name);
    assert.deepEqual(data(refused), { Result: -1, ErrorMessage: 'нет прав' }, name);
    const reserved = (await callOnce({ name, args, contents: stringResult(name, { result: 1 }) })).frame;
    assert.deepEqual([reserved.isError, mcp(reserved).outcome, data(reserved)], [true, 'rejected', { Result: 1 }], `${name}: Result=1 — отказ с точным кодом`);
    for (const lexical of ['+007', ' 7 ', '007']) {
      const padded = (await callOnce({ name, args, contents: stringResult(name, { result: lexical }) })).frame;
      assert.deepEqual([padded.isError, data(padded)], [true, { Result: 7 }], `${name}: Result ${JSON.stringify(lexical)} читается по XSD как 7`);
    }
  }
});

test('StringResult-операции: отсутствие результата у чтения — Absent (без isError); xsi:nil, отсутствие Result и не-число в Result — ошибка разбора квитанции', async () => {
  for (const { name, args } of STRING_OPS) {
    const absent = (await callOnce({ name, args, contents: '' })).frame;
    assert.deepEqual([absent.isError, mcp(absent).dataState, 'data' in absent.structuredContent], [undefined, 'absent', false], name);
    for (const contents of [nilElement(`${name}Result`), wrap(`${name}Result`, tag('Value', 'x')), wrap(`${name}Result`, tag('Result', 'abc'))]) {
      const broken = (await callOnce({ name, args, contents })).frame;
      assert.equal(broken.isError, true, `${name}: ${contents.slice(0, 40)}`);
      assert.equal(broken.structuredContent.error!.code, 'bad_receipt', name);
    }
  }
});

test('GetFreeStockIdentifier: нулевой и ненулевой GUID группы, регистр шестнадцатеричных цифр сохраняется как задан, ровно один POST метода; nil и пропуск обязательного аргумента отвергаются до сети', async () => {
  for (const group of [G(0), '0A0B0C0D-0E0F-4A0B-8C0D-0E0F0A0B0C0D', '0a0b0c0d-0e0f-4a0b-8c0d-0e0f0a0b0c0d']) {
    const { run } = await callOnce({ name: 'GetFreeStockIdentifier', args: { expectedAccessGroupID: group }, contents: stringResult('GetFreeStockIdentifier', { result: 0, value: '11223344' }) });
    assert.deepEqual(bodiesOf(run), s1Posts('1.1', 'GetFreeStockIdentifier', [['expectedAccessGroupID', group]]));
  }
});

test('GetUnique4bCardCode: Value отсутствует / пустой / 8 hex, Result=-1; ровно три POST внутреннего цикла и ни одного лишнего чтения', async () => {
  for (const value of [undefined, '', '0A0B0C0D']) {
    const { run, frame } = await callOnce({ name: 'GetUnique4bCardCode', contents: stringResult('GetUnique4bCardCode', { result: 0, value }) });
    assert.deepEqual(data(frame), value === undefined ? { Result: 0 } : { Result: 0, Value: value });
    assert.deepEqual(bodiesOf(run), s1Posts('1.1', 'GetUnique4bCardCode', []));
  }
});

test('GetCardCodeFromUID: UID пропущен / "" / пробелы / строчные и прописные hex / не-hex — разные точные XML; оба значения reverseByteOrder; формат UID MCP не проверяет', async () => {
  const cases: [uid: string | undefined, fields: FieldEntry[]][] = [[undefined, [['reverseByteOrder', 'true']]], ['', [['UID', ''], ['reverseByteOrder', 'false']]], ['   ', [['UID', '   '], ['reverseByteOrder', 'true']]],
    ['04a1b2c3', [['UID', '04a1b2c3'], ['reverseByteOrder', 'false']]], ['04A1B2C3', [['UID', '04A1B2C3'], ['reverseByteOrder', 'true']]], ['не-hex <&>', [['UID', 'не-hex <&>'], ['reverseByteOrder', 'false']]]];
  const flags = [true, false, true, false, true, false];
  for (const [i, [uid, fields]] of cases.entries()) {
    const args = { ...(uid === undefined ? {} : { UID: uid }), reverseByteOrder: flags[i] };
    for (const version of VERSIONS) {
      const { run, frame } = await callOnce({ name: 'GetCardCodeFromUID', args, version, contents: stringResult('GetCardCodeFromUID', { result: 0, value: '01020304' }) });
      assert.equal(frame.isError, undefined, JSON.stringify(uid));
      assert.deepEqual(bodiesOf(run), s1Posts(version, 'GetCardCodeFromUID', fields), `UID ${JSON.stringify(uid)}, SOAP ${version}`);
    }
  }
});

// ───────────── GetIdentifierExtraData ─────────────

const extra = ({ role = G(0xc1), limit = '5', owned = G(0xd1), ids }: { role?: string; limit?: string; owned?: string; ids?: readonly string[] } = {}) => wrap('GetIdentifierExtraDataResult',
  tag('PASSAGE_ROLE_ID', role) + tag('ENTRY_LIMIT', limit) + tag('OWNED_COMPONENT_ID', owned) + (ids === undefined ? '' : ids.length === 0 ? '<OWNED_COMPONENT_IDS/>' : wrap('OWNED_COMPONENT_IDS', ids.map((id) => tag('guid', id)).join(''))));

test('GetIdentifierExtraData: (1) элемент результата пропущен → Absent (data нет, dataState absent), не {} и не null; (2) корректная запись → Present; (3) xsi:nil → bad_receipt, не data:null; SOAP Fault — отдельный исход soap_fault', async () => {
  const absent = (await callOnce({ name: 'GetIdentifierExtraData', args: { cardCode: '0A0B0C0D' }, contents: '' })).frame;
  assert.deepEqual([absent.isError, mcp(absent).dataState, 'data' in absent.structuredContent], [undefined, 'absent', false]);
  const present = (await callOnce({ name: 'GetIdentifierExtraData', args: { cardCode: '0A0B0C0D' }, contents: extra({ ids: [G(0xe1)] }) })).frame;
  assert.equal(present.isError, undefined);
  assert.deepEqual(data(present), { PASSAGE_ROLE_ID: G(0xc1), ENTRY_LIMIT: 5, OWNED_COMPONENT_ID: G(0xd1), OWNED_COMPONENT_IDS: [G(0xe1)] });
  const nil = (await callOnce({ name: 'GetIdentifierExtraData', args: { cardCode: '0A0B0C0D' }, contents: nilElement('GetIdentifierExtraDataResult') })).frame;
  assert.deepEqual([nil.isError, nil.structuredContent.error!.code, 'data' in nil.structuredContent], [true, 'bad_receipt', false]);
});

test('GetIdentifierExtraData: ENTRY_LIMIT — предметный максимум PDF (127) MCP не навязывает: 128, −2 и границы xs:int выдаются как пришли; вне xs:int — xml_invalid', async () => {
  for (const [limit, expected] of [['127', 127], ['128', 128], ['-2', -2], ['2147483647', 2147483647], ['-2147483648', -2147483648]] as [string, number][]) {
    const { frame } = await callOnce({ name: 'GetIdentifierExtraData', args: { cardCode: '0A0B0C0D' }, contents: extra({ limit }) });
    assert.deepEqual([frame.isError, data<{ ENTRY_LIMIT: number }>(frame).ENTRY_LIMIT], [undefined, expected], `ENTRY_LIMIT ${limit}`);
  }
  for (const limit of ['2147483648', '-2147483649']) {
    const { frame } = await callOnce({ name: 'GetIdentifierExtraData', args: { cardCode: '0A0B0C0D' }, contents: extra({ limit }) });
    assert.deepEqual([frame.isError, frame.structuredContent.error!.code], [true, 'xml_invalid'], `ENTRY_LIMIT ${limit}`);
  }
});

test('GetIdentifierExtraData: OWNED_COMPONENT_IDS отсутствует / пуст / из N GUID (порядок и повторы сохраняются); ENTRY_LIMIT −1, 0, 127 выдаются как есть; точные POST обеих версий', async () => {
  const ids = [G(3), G(1), G(2), G(1)];
  for (const version of VERSIONS) {
    const none = await callOnce({ name: 'GetIdentifierExtraData', args: { cardCode: '0A0B0C0D' }, version, contents: extra({ limit: '-1' }) });
    assert.deepEqual(data(none.frame), { PASSAGE_ROLE_ID: G(0xc1), ENTRY_LIMIT: -1, OWNED_COMPONENT_ID: G(0xd1) }, 'нет массива — нет ключа');
    assert.deepEqual(bodiesOf(none.run), s1Posts(version, 'GetIdentifierExtraData', [['cardCode', '0A0B0C0D']]));
    assert.deepEqual(data<Owned>((await callOnce({ name: 'GetIdentifierExtraData', args: { cardCode: '0A0B0C0D' }, version, contents: extra({ limit: '0', ids: [] }) })).frame).OWNED_COMPONENT_IDS, [], 'пустой контейнер — []');
    assert.deepEqual(data<Owned>((await callOnce({ name: 'GetIdentifierExtraData', args: { cardCode: '0A0B0C0D' }, version, contents: extra({ limit: '127', ids }) })).frame).OWNED_COMPONENT_IDS, ids);
  }
});

test('GetIdentifierExtraData: ENTRY_LIMIT вне диапазона xs:int (2147483648) — ответ невалиден по WSDL и отвергается (xml_invalid, без частичной выдачи); расхождение с карточкой: «выдаётся как есть» невозможно для xs:int', async () => {
  const { frame } = await callOnce({ name: 'GetIdentifierExtraData', args: { cardCode: '0A0B0C0D' }, contents: extra({ limit: '2147483648' }) });
  assert.deepEqual([frame.isError, frame.structuredContent.error!.code, 'data' in frame.structuredContent], [true, 'xml_invalid', false]);
});

test('GetIdentifierExtraData: cardCode пропущен / "" / пробелы / не-hex — различаются на проводе; формат кода карты MCP не проверяет', async () => {
  for (const [code, fields] of [[undefined, []], ['', [['cardCode', '']]], [' ', [['cardCode', ' ']]], ['ZZ <&>', [['cardCode', 'ZZ <&>']]], ['0a0b0c0d', [['cardCode', '0a0b0c0d']]]] as [string | undefined, FieldEntry[]][]) {
    const { run } = await callOnce({ name: 'GetIdentifierExtraData', args: code === undefined ? {} : { cardCode: code }, contents: extra() });
    assert.deepEqual(bodiesOf(run), s1Posts('1.1', 'GetIdentifierExtraData', fields), JSON.stringify(code));
  }
});

// ───────────── неверные аргументы: ноль сети ─────────────

const BAD: [name: string, args: object, code: string][] = [
  ['GetPersonIdentifiers', {}, 'invalid_arguments'], ['GetPersonIdentifiers', { personID: 'не-guid' }, 'invalid_arguments'], ['GetPersonIdentifiers', { personID: PERSON, лишний: 1 }, 'invalid_arguments'],
  ['GetPersonIdentifiers', { personID: null }, 'invalid_arguments'], ['GetPersonIdentifiers', { personID: '00000000-0000-4000-8000-00000000000' }, 'invalid_arguments'], ['GetPersonIdentifiers', { sessionRef: 'чужая', personID: PERSON }, 'ref_invalid'],
  ['GetAllStockIdentifiers', { лишний: 1 }, 'invalid_arguments'], ['GetAllStockIdentifiers', { sessionRef: 7 }, 'invalid_arguments'], ['GetAllStockIdentifiers', { sessionRef: 'чужая' }, 'ref_invalid'],
  ['GetFreeStockIdentifier', {}, 'invalid_arguments'], ['GetFreeStockIdentifier', { expectedAccessGroupID: 'zzz' }, 'invalid_arguments'], ['GetFreeStockIdentifier', { expectedAccessGroupID: null }, 'invalid_arguments'],
  ['GetUnique4bCardCode', { лишний: 1 }, 'invalid_arguments'], ['GetUnique4bCardCode', { sessionRef: 'чужая' }, 'ref_invalid'],
  ['GetCardCodeFromUID', {}, 'invalid_arguments'], ['GetCardCodeFromUID', { reverseByteOrder: 'true' }, 'invalid_arguments'], ['GetCardCodeFromUID', { UID: null, reverseByteOrder: true }, 'invalid_arguments'],
  ['GetCardCodeFromUID', { UID: 5, reverseByteOrder: true }, 'invalid_arguments'], ['GetCardCodeFromUID', { reverseByteOrder: null }, 'invalid_arguments'],
  ['GetIdentifierExtraData', { cardCode: null }, 'invalid_arguments'], ['GetIdentifierExtraData', { cardCode: 5 }, 'invalid_arguments'], ['GetIdentifierExtraData', { cardCode: 'x', лишний: 1 }, 'invalid_arguments'],
];

test('неверные аргументы всех шести операций (GUID, тип, нулевое «null» у необязательного, лишнее поле, чужая ссылка): отказ до сети — код ошибки, ноль POST и ноль TCP, исход чтения null', async () => {
  for (const [name, args, code] of BAD) {
    const { run, frame } = await callOnce({ name, args, replies: [] });
    assert.equal(frame.isError, true, `${name} ${JSON.stringify(args)}`);
    assert.equal(frame.structuredContent.error!.code, code, `${name} ${JSON.stringify(args)}`);
    assert.equal(frame.structuredContent.error!.outcome, null, `${name}: у чтения исход не заявляется`);
    assert.equal(frame.structuredContent.error!.closeState, 'not_attempted', name);
    assert.deepEqual([run.counters.tcp, run.counters.posts], [0, 0], `${name} ${JSON.stringify(args)}: сеть не использовалась`);
  }
});

test('null у необязательного не-nillable поля (UID, cardCode) — invalid_arguments с подсказкой «опустите поле» (reason omit_field), значение не отражается', async () => {
  for (const [name, args] of [['GetCardCodeFromUID', { UID: null, reverseByteOrder: true }], ['GetIdentifierExtraData', { cardCode: null }]] as [string, object][]) {
    const { frame } = await callOnce({ name, args, replies: [] });
    assert.deepEqual([frame.structuredContent.error!.code, frame.structuredContent.error!.reason], ['invalid_arguments', 'omit_field'], name);
  }
});

test('без --internal-session=allow и без sessionRef: вызов отвергается до сети (internal_session_denied, ноль POST); по умолчанию внутренний сеанс запрещён', async () => {
  for (const [name, args] of [['GetPersonIdentifiers', { personID: PERSON }], ['GetAllStockIdentifiers', {}], ['GetFreeStockIdentifier', { expectedAccessGroupID: G(0) }], ['GetUnique4bCardCode', {}], ['GetCardCodeFromUID', { reverseByteOrder: true }], ['GetIdentifierExtraData', {}]] as [string, object][]) {
    const run = await runKernel({ argv: ['--catalog=2026.09', '--allow-insecure-http', `--allow-rule=name:${name}`], messages: [toolCall(2, name, args)], fixture: { replies: [] } });
    const frame = resultOf(run) as CycleFrame;   // `as`: result ответа tools/call имеет форму кадра результата
    assert.deepEqual([frame.isError, frame.structuredContent.error!.code], [true, 'internal_session_denied'], name);
    assert.deepEqual([run.counters.tcp, run.counters.posts], [0, 0], name);
  }
});

test('ключ сеанса и пароль не попадают в stdout и stderr ни при успехе, ни при отказе службы (общий случай)', async () => {
  const { run } = await callOnce({ name: 'GetUnique4bCardCode', contents: stringResult('GetUnique4bCardCode', { result: -1, message: 'отказ' }) });
  for (const marker of [KEYS.internal, 'SYNTH-PASSWORD-9']) assert.ok(!run.stdout.includes(marker) && !run.stderr.includes(marker), 'утечка синтетического значения');
});

// ───────────── предупреждения о хранении кодов в истории чата и журналах хоста ─────────────

const CODE_OPS = ['GetFreeStockIdentifier', 'GetUnique4bCardCode', 'GetCardCodeFromUID'] as const;
const WARNING = 'могут сохраниться в истории чата и журналах хоста';

test('описания GetFreeStockIdentifier, GetUnique4bCardCode, GetCardCodeFromUID явно предупреждают, что возвращённый код (у GetCardCodeFromUID и переданный UID) может сохраниться в истории чата и журналах хоста; неподтверждённых заверений о безопасности кодов нет; резервирование не обещается', async () => {
  for (const name of CODE_OPS) {
    const op = REGISTRY.find((entry) => entry.name === name)!.operation!;   // `!`: операция есть в штатном реестре
    assert.ok([...op.description].length <= 400, name);
    const phrase = name === 'GetCardCodeFromUID' ? 'Переданный UID и возвращённый код ' + WARNING : 'Возвращённый код может сохраниться в истории чата и журналах хоста';
    assert.ok(op.description.includes(phrase), `${name}: описание инструмента: ${op.description}`);
    assert.ok(!/резервиру[ею]т код|код зарезервирован/.test(op.description), `${name}: резервирование не обещается`);
  }
});

test('штатный Value не маскируется MCP — код выдаётся как пришёл (хранение в истории и журналах хоста — на стороне хоста)', async () => {
  for (const name of CODE_OPS) {
    const args = { GetFreeStockIdentifier: { expectedAccessGroupID: G(0) }, GetUnique4bCardCode: {}, GetCardCodeFromUID: { UID: '04A1B2C3', reverseByteOrder: true } }[name];
    const { frame } = await callOnce({ name, args, contents: stringResult(name, { result: 0, value: 'DEADBEEF' }) });
    assert.deepEqual(data(frame), { Result: 0, Value: 'DEADBEEF' }, name);
  }
});
