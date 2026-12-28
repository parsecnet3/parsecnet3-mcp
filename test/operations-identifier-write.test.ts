// Запись идентификаторов и носители доступа (S1): вход и выход семи операций на ШТАТНОМ реестре и макете SOAP на loopback (внутрипроцессный stdio-кадр, обе версии SOAP там, где важен провод).
// CreateStockIdentifier, SetIdentifierPrivileges, SetIdentifierExtraData (risk security, эффект security_write), DeleteStockIdentifier, DeleteIdentifier (destructive) — результат объявлен BaseResult;
// GenerateParsecQRCode, GenerateAdvancedParsecQRCode (risk security, эффект credential_issue, changesData null) — результат StringResult, Value которого — реквизит доступа.
// Что закреплено: точные POST (порядок xs:sequence, пропуск ≠ "" ≠ пробелы, xsi:nil у обязательных nillable, точная маска long, короткие и граничные значения), успех и ВСЕ поля результата, отказ службы, пропуск результата,
// bad_receipt, executed_unreadable у положительной квитанции, неверные аргументы (ноль сети), честные метаданные (аннотации credential_issue, риск, описание без обещаний). Отказы транспорта, утечки,
// пределы кадра и ссылки сеанса — operations-identifier-write-transport.test.ts; утечки значений QR/кода — operations-identifier-write-leak.test.ts. Ожидаемые XML составлены независимо от кода.
import assert from 'node:assert/strict';
import test from 'node:test';
import { REGISTRY } from '../src/registry.ts';
import { bodiesOf, callOnceFrame as callOnce, nilElement, runKernel, resultOf, s1Posts, stringResult, tag, toolCall, wrap } from './helpers/op-kit.ts';
import { BASE_OPS, CARD, EX, EX_EXPECTED, G, GROUP, OPS, QR, QR_EXPECTED, QR_VALUE, STRING_OPS, ZERO, exFields, okReceipt, qrFields } from './helpers/identifier-write-ops.ts';
import type { OpDef } from './helpers/identifier-write-ops.ts';
import type { FieldEntry } from './helpers/expected-xml.ts';
import type { CycleFrame } from './helpers/op-cycles.ts';

const VERSIONS = ['1.1', '1.2'] as const;
/** Данные квитанции записи (BaseResult/StringResult), читаемые поимённо. */
type ReceiptData = { readonly Result?: unknown; readonly ErrorMessage?: unknown; readonly Value?: unknown };
/** Служебные сведения ответа; `dataState` в общем типе кадра не описан. */
type McpInfo = NonNullable<CycleFrame['structuredContent']['mcp']> & { readonly dataState?: string };
type ExData = { PASSAGE_ROLE_ID: string; ENTRY_LIMIT: number; OWNED_COMPONENT_ID: string; OWNED_COMPONENT_IDS?: readonly string[] | undefined };
type ExExpected = Parameters<typeof exFields>[0];
type QrExpected = Parameters<typeof qrFields>[0];
type NameArgs = readonly [name: string, args: unknown];
// `as`: data кадра — запись результата записи; `mcp` присутствует во всех ветвях, кроме отказа до сети, и дополняется dataState.
const data = (frame: CycleFrame) => frame.structuredContent.data as ReceiptData;
const mcp = (frame: CycleFrame) => frame.structuredContent.mcp as McpInfo;
const errorOf = (frame: CycleFrame) => frame.structuredContent.error!;   // `!`: вызывается только там, где по замыслу теста ответ — отказ ядра
const receipt = stringResult;
const entryOf = (name: string) => REGISTRY.find((item) => item.name === name)!.operation!;   // `!`: имя взято из реестра, у всех записей есть operation
const ok = okReceipt;
const expectedData = (op: OpDef, extra = {}) => (op.string ? { Result: 0, Value: QR_VALUE, ...extra } : { Result: 0, ...extra });
const exExpected = EX_EXPECTED;
const qrExpected = QR_EXPECTED;

// ───────────── точные POST, все поля ответа ─────────────

test('семь операций: точный POST внутреннего цикла в обеих версиях SOAP (вход, метод по WSDL, закрытие — три POST, лишних запросов нет), успех Result=0 без isError, все поля результата (Result, ErrorMessage, Value у StringResult) под WSDL-именами', async () => {
  for (const op of OPS) for (const version of VERSIONS) {
    const { run, frame } = await callOnce({ name: op.name, args: op.args, version, contents: ok(op) });
    assert.equal(run.code, 0, op.name);
    assert.equal(frame.isError, undefined, `${op.name} SOAP ${version}`);
    assert.deepEqual(data(frame), expectedData(op), op.name);
    assert.deepEqual(bodiesOf(run), s1Posts(version, op.name, op.fields), `${op.name} SOAP ${version}: три POST точно`);
    assert.equal(frame.content[0].text, JSON.stringify(frame.structuredContent), 'content — полная копия structuredContent');
    const all = await callOnce({ name: op.name, args: op.args, version, contents: ok(op, { message: 'выполнено' }) });
    assert.deepEqual(data(all.frame), op.string ? { Result: 0, ErrorMessage: 'выполнено', Value: QR_VALUE } : { Result: 0, ErrorMessage: 'выполнено' }, `${op.name}: все поля результата`);
  }
});

test('StringResult.Value у двух QR-операций: пропуск (ключа Value в data нет), "" (ключ с пустой строкой), длинная юникодная строка и строка, похожая на GUID, — выдаются как пришли, различаются; форму Value MCP не проверяет', async () => {
  for (const op of STRING_OPS) {
    const absent = await callOnce({ name: op.name, args: op.args, contents: receipt(op.name, { result: 0 }) });
    assert.deepEqual([absent.frame.isError, data(absent.frame), 'Value' in data(absent.frame)], [undefined, { Result: 0 }, false], `${op.name}: Value пропущен`);
    const empty = await callOnce({ name: op.name, args: op.args, contents: receipt(op.name, { result: 0, value: '' }) });
    assert.deepEqual([empty.frame.isError, data(empty.frame)], [undefined, { Result: 0, Value: '' }], `${op.name}: пустой Value ≠ пропуск`);
    for (const value of [`${'Ж'.repeat(800)}😀`, G(0xbeef), '  внутренние  пробелы  ', 'a&b']) {
      const { frame } = await callOnce({ name: op.name, args: op.args, contents: receipt(op.name, { result: 0, value: value.replace(/&/g, '&amp;') }) });
      assert.deepEqual([frame.isError, data(frame).Value], [undefined, value], `${op.name}: Value как пришёл`);
    }
  }
});

test('Result=0 с ErrorMessage у записи выдаётся (успех, текст на месте); Result=0 без Value у BaseResult-операций — ключа Value нет (он принадлежит только наследнику StringResult)', async () => {
  for (const op of BASE_OPS) {
    const { frame } = await callOnce({ name: op.name, args: op.args, contents: ok(op, { message: 'принято' }) });
    assert.deepEqual([frame.isError, data(frame)], [undefined, { Result: 0, ErrorMessage: 'принято' }], op.name);
  }
});

// ───────────── вход: cardCode / Code, пропуск ≠ "" ≠ пробелы ─────────────

const CARD_CASES: readonly (readonly [label: string, value: string | undefined])[] = [
  ['значение пропущено (minOccurs=0 — элемента нет)', undefined],
  ['пустая строка (пустой элемент, ≠ пропуск)', ''],
  ['только пробелы (не обрезаются)', '   '],
  ['юникод, разметка и пробелы по краям', ' Ж<&>"\' 😀 '],
  ['очень длинная строка', 'F'.repeat(3000)],
];

test('cardCode (Create/DeleteStock/SetIdentifierPrivileges/SetIdentifierExtraData/GenerateParsecQRCode) и Code (DeleteIdentifier): пропуск / "" / пробелы / юникод различаются на проводе, формат кода MCP не проверяет; обе версии SOAP', async () => {
  const withCard = (op: OpDef, value: string | undefined) => {
    const key = op.name === 'DeleteIdentifier' ? 'Code' : 'cardCode';
    const args = { ...op.args };
    if (value === undefined) delete args[key]; else args[key] = value;
    const fields = op.fields.map(([name, text]): FieldEntry => (name === key ? [name, value] : [name, text])).filter(([, text]) => text !== undefined);
    return { args, fields };
  };
  for (const op of OPS.filter((item) => item.name !== 'GenerateAdvancedParsecQRCode')) for (const [label, value] of CARD_CASES) for (const version of VERSIONS) {
    const { args, fields } = withCard(op, value);
    const { run, frame } = await callOnce({ name: op.name, args, version, contents: ok(op) });
    assert.equal(frame.isError, undefined, `${op.name}: ${label}`);
    assert.deepEqual(bodiesOf(run), s1Posts(version, op.name, fields), `${op.name} SOAP ${version}: ${label}`);
  }
});

test('DeleteIdentifier: параметр называется Code с заглавной буквы (как в WSDL), cardCode как аргумент не принимается — отказ до сети (invalid_arguments, not_sent, ноль POST); у остальных операций, наоборот, Code не принимается', async () => {
  const wrongName = await callOnce({ name: 'DeleteIdentifier', args: { cardCode: CARD }, replies: [] });
  assert.deepEqual([errorOf(wrongName.frame).code, errorOf(wrongName.frame).outcome, wrongName.run.counters.posts], ['invalid_arguments', 'not_sent', 0]);
  const wrongCase = await callOnce({ name: 'DeleteStockIdentifier', args: { Code: CARD }, replies: [] });
  assert.deepEqual([errorOf(wrongCase.frame).code, errorOf(wrongCase.frame).outcome, wrongCase.run.counters.posts], ['invalid_arguments', 'not_sent', 0]);
});

test('CreateStockIdentifier: accessGroupID — обязательный GUID: нулевой и ненулевой, регистр сохраняется, порядок полей cardCode → accessGroupID по WSDL', async () => {
  for (const accessGroupID of [ZERO, GROUP, 'AABBCCDD-0E0F-4A0B-8C0D-0E0F0A0B0C0D']) for (const version of VERSIONS) {
    const { run } = await callOnce({ name: 'CreateStockIdentifier', args: { cardCode: CARD, accessGroupID }, version, contents: ok(OPS[0]!) });   // `!`: индексы OPS — в пределах таблицы из семи операций
    assert.deepEqual(bodiesOf(run), s1Posts(version, 'CreateStockIdentifier', [['cardCode', CARD], ['accessGroupID', accessGroupID]]), `SOAP ${version}: ${accessGroupID}`);
  }
});

// ───────────── SetIdentifierPrivileges: xs:long точно ─────────────

test('SetIdentifierPrivileges: privilegesMask 68, "68", 0, −1, границы long строкой (9223372036854775807, −9223372036854775808) и безопасное целое 9007199254740991 — точное десятичное значение на проводе; значение ≥2^53 — только строкой и без потери точности; обе версии SOAP', async () => {
  const cases = [[68, '68'], ['68', '68'], [0, '0'], [-1, '-1'], [9007199254740991, '9007199254740991'], ['9007199254740993', '9007199254740993'], ['9223372036854775807', '9223372036854775807'], ['-9223372036854775808', '-9223372036854775808']] as const;
  for (const [mask, wire] of cases) for (const version of VERSIONS) {
    const { run, frame } = await callOnce({ name: 'SetIdentifierPrivileges', args: { cardCode: CARD, privilegesMask: mask }, version, contents: ok(OPS[3]!) });
    assert.equal(frame.isError, undefined, JSON.stringify(mask));
    assert.deepEqual(bodiesOf(run), s1Posts(version, 'SetIdentifierPrivileges', [['cardCode', CARD], ['privilegesMask', wire]]), `SOAP ${version}: ${JSON.stringify(mask)}`);
  }
});

test('SetIdentifierPrivileges: маска вне long (9223372036854775808, −9223372036854775809), число вне безопасных пределов JSON (2^53 числом), дробь, шестнадцатеричная и экспоненциальная запись, пусто, null, boolean, пропуск — отказ ДО сети (invalid_arguments, not_sent, ноль POST и TCP)', async () => {
  for (const mask of ['9223372036854775808', '-9223372036854775809', 9007199254740992, 1.5, '1.5', '0x10', '1e3', '', null, true, '١٢', undefined]) {
    const args = mask === undefined ? { cardCode: CARD } : { cardCode: CARD, privilegesMask: mask };
    const { run, frame } = await callOnce({ name: 'SetIdentifierPrivileges', args, replies: [] });
    assert.deepEqual([frame.isError, errorOf(frame).code, errorOf(frame).outcome, errorOf(frame).closeState, run.counters.tcp, run.counters.posts], [true, 'invalid_arguments', 'not_sent', 'not_attempted', 0, 0], JSON.stringify(mask));
  }
});

// ───────────── SetIdentifierExtraData: запись IdentifierExData ─────────────

test('SetIdentifierExtraData: exData без OWNED_COMPONENT_IDS, с [] и с двумя GUID — три разных точных XML (пропуск ≠ пустой массив; порядок и повторы GUID сохраняются); обе версии SOAP', async () => {
  const cases: readonly (readonly [ExData, ExExpected])[] = [
    [{ ...EX, OWNED_COMPONENT_IDS: undefined }, { ...exExpected, ids: undefined }],
    [{ ...EX, OWNED_COMPONENT_IDS: [] }, { ...exExpected, ids: [] }],
    [{ ...EX, OWNED_COMPONENT_IDS: [G(4), G(3), G(4)] }, { ...exExpected, ids: [G(4), G(3), G(4)] }],
  ];
  const seen = new Set();
  for (const [exData, expected] of cases) for (const version of VERSIONS) {
    const args = { cardCode: CARD, exData };
    if (exData.OWNED_COMPONENT_IDS === undefined) delete exData.OWNED_COMPONENT_IDS;
    const { run, frame } = await callOnce({ name: 'SetIdentifierExtraData', args, version, contents: ok(OPS[4]!) });
    assert.equal(frame.isError, undefined);
    const bodies = bodiesOf(run);
    assert.deepEqual(bodies, s1Posts(version, 'SetIdentifierExtraData', [['cardCode', CARD], exFields(expected)]), `SOAP ${version}`);
    seen.add(bodies[1]);
  }
  assert.equal(seen.size, 6, 'три формы × две версии SOAP — шесть разных тел метода');
});

test('SetIdentifierExtraData: ENTRY_LIMIT −1, 0, 127, 128, −2 и границы int (±) проходят как заданы (127 и «0 — доступ запрещён» — справка PDF, MCP их не навязывает); GUID регистр и нулевое значение сохраняются', async () => {
  for (const limit of [-1, 0, 127, 128, -2, 2147483647, -2147483648]) {
    const { run, frame } = await callOnce({ name: 'SetIdentifierExtraData', args: { cardCode: CARD, exData: { ...EX, ENTRY_LIMIT: limit, OWNED_COMPONENT_IDS: undefined } }, contents: ok(OPS[4]!) });
    assert.equal(frame.isError, undefined, String(limit));
    assert.deepEqual(bodiesOf(run), s1Posts('1.1', 'SetIdentifierExtraData', [['cardCode', CARD], exFields({ ...exExpected, limit, ids: undefined })]), `ENTRY_LIMIT ${limit}`);
  }
  const upper = { PASSAGE_ROLE_ID: 'AABBCCDD-0E0F-4A0B-8C0D-0E0F0A0B0C0D', ENTRY_LIMIT: 0, OWNED_COMPONENT_ID: ZERO };
  const { run } = await callOnce({ name: 'SetIdentifierExtraData', args: { cardCode: CARD, exData: upper }, contents: ok(OPS[4]!) });
  assert.deepEqual(bodiesOf(run), s1Posts('1.1', 'SetIdentifierExtraData', [['cardCode', CARD], exFields({ role: upper.PASSAGE_ROLE_ID, limit: 0, owned: ZERO, ids: undefined })]));
});

test('SetIdentifierExtraData: exData пропущен целиком (minOccurs=0) — запрос без элемента exData; поведение службы MCP не предсказывает', async () => {
  const { run, frame } = await callOnce({ name: 'SetIdentifierExtraData', args: { cardCode: CARD }, contents: ok(OPS[4]!) });
  assert.equal(frame.isError, undefined);
  assert.deepEqual(bodiesOf(run), s1Posts('1.1', 'SetIdentifierExtraData', [['cardCode', CARD]]));
});

// ───────────── GenerateAdvancedParsecQRCode: QRAdvancedData ─────────────

const qrArgs = (over: Readonly<Record<string, unknown>> = {}, drop: readonly string[] = []) => { const out: Record<string, unknown> = { ...QR, ...over }; for (const key of drop) delete out[key]; return { qrData: out }; };
const qrExp = (over: Partial<QrExpected> = {}) => qrFields({ ...qrExpected, ...over });
type QrCase = readonly [args: ReturnType<typeof qrArgs>, field: FieldEntry];

test('GenerateAdvancedParsecQRCode: TimeFrom и TimeTo обязательны, но nillable — null уходит как xsi:nil="true" (элемент присутствует), значение dateTime — как задано; даты с дробью секунд и поясом сохраняются без пересчёта зоны; обе версии SOAP', async () => {
  const cases: QrCase[] = [[qrArgs(), qrExp()]];
  const fractional = { DateFrom: '2026-12-04T10:20:30.123+03:00', DateTo: '2026-12-05T00:00:00Z', TimeFrom: '2026-12-04T08:00:00.5-05:30', TimeTo: null };
  cases.push([qrArgs(fractional), qrExp({ from: fractional.DateFrom, to: fractional.DateTo, timeFrom: fractional.TimeFrom, timeTo: null })]);
  cases.push([qrArgs({ TimeFrom: null, TimeTo: '2026-12-04T18:00:00' }), qrExp({ timeFrom: null, timeTo: '2026-12-04T18:00:00' })]);
  const op = OPS[6]!;
  for (const [args, field] of cases) for (const version of VERSIONS) {
    const { run, frame } = await callOnce({ name: op.name, args, version, contents: ok(op) });
    assert.equal(frame.isError, undefined, JSON.stringify(args).slice(0, 80));
    assert.deepEqual(bodiesOf(run), s1Posts(version, op.name, [field]), `SOAP ${version}: ${JSON.stringify(args).slice(0, 80)}`);
  }
});

test('GenerateAdvancedParsecQRCode: Groups пропущен / [] / [1,-1,32767,-32768] (порядок и повторы сохраняются) — разные XML; CardID 0 и 4294967295 проходят, граничные значения точны; qrData пропущен целиком — запрос без элемента', async () => {
  const op = OPS[6]!;
  const cases: readonly QrCase[] = [
    [qrArgs({}, ['Groups']), qrExp({ groups: undefined })],
    [qrArgs({ Groups: [] }), qrExp({ groups: [] })],
    [qrArgs({ Groups: [1, -1, 32767, -32768, 1] }), qrExp({ groups: [1, -1, 32767, -32768, 1] })],
    [qrArgs({ CardID: 0 }), qrExp({ card: 0 })],
    [qrArgs({ CardID: 4294967295 }), qrExp({ card: 4294967295 })],
  ];
  for (const [args, field] of cases) {
    const { run, frame } = await callOnce({ name: op.name, args, contents: ok(op) });
    assert.equal(frame.isError, undefined);
    assert.deepEqual(bodiesOf(run), s1Posts('1.1', op.name, [field]));
  }
  const omitted = await callOnce({ name: op.name, args: {}, contents: ok(op) });
  assert.equal(omitted.frame.isError, undefined);
  assert.deepEqual(bodiesOf(omitted.run), s1Posts('1.1', op.name, []), 'qrData пропущен: без элемента');
});

test('GenerateAdvancedParsecQRCode: отрицательные входы — пропуск обязательных DateFrom, DateTo, TimeFrom, TimeTo, CardID; DateFrom null (не nillable); дата без времени и несуществующий день; Groups [32768], [-32769], [null], [1.5], не массив; CardID 4294967296, −1, 1.5, строка "4294967295", null; лишнее поле и $type; qrData null и {} — отказ ДО сети', async () => {
  const bad = [
    qrArgs({}, ['DateFrom']), qrArgs({}, ['DateTo']), qrArgs({}, ['TimeFrom']), qrArgs({}, ['TimeTo']), qrArgs({}, ['CardID']),
    qrArgs({ DateFrom: null }), qrArgs({ DateTo: null }), qrArgs({ DateFrom: '2026-12-04' }), qrArgs({ DateFrom: '2026-02-30T00:00:00' }), qrArgs({ DateTo: 'не дата' }), qrArgs({ TimeFrom: 5 }),
    qrArgs({ Groups: [32768] }), qrArgs({ Groups: [-32769] }), qrArgs({ Groups: [null] }), qrArgs({ Groups: [1.5] }), qrArgs({ Groups: 5 }), qrArgs({ Groups: null }),
    qrArgs({ CardID: 4294967296 }), qrArgs({ CardID: -1 }), qrArgs({ CardID: 1.5 }), qrArgs({ CardID: '4294967295' }), qrArgs({ CardID: null }),
    qrArgs({ ЛИШНЕЕ: 1 }), qrArgs({ $type: 'QRAdvancedData' }), { qrData: null }, { qrData: {} }, { qrData: 'строка' }, { qrData: [] },
  ];
  for (const args of bad) {
    const { run, frame } = await callOnce({ name: 'GenerateAdvancedParsecQRCode', args, replies: [] });
    assert.deepEqual([frame.isError, errorOf(frame).code, errorOf(frame).outcome, errorOf(frame).closeState, run.counters.tcp, run.counters.posts], [true, 'invalid_arguments', 'not_sent', 'not_attempted', 0, 0], JSON.stringify(args).slice(0, 100));
  }
});

test('null у необязательных не-nillable полей (qrData, Groups, OWNED_COMPONENT_IDS, exData, cardCode) — invalid_arguments с подсказкой «опустите поле» (reason omit_field); значение не отражается', async () => {
  const cases: readonly NameArgs[] = [['GenerateAdvancedParsecQRCode', { qrData: null }], ['GenerateAdvancedParsecQRCode', qrArgs({ Groups: null })], ['SetIdentifierExtraData', { cardCode: CARD, exData: { ...EX, OWNED_COMPONENT_IDS: null } }],
    ['SetIdentifierExtraData', { cardCode: CARD, exData: null }], ['CreateStockIdentifier', { cardCode: null, accessGroupID: GROUP }], ['DeleteIdentifier', { Code: null }], ['GenerateParsecQRCode', { cardCode: null }]];
  for (const [name, args] of cases) {
    const { frame } = await callOnce({ name, args, replies: [] });
    assert.deepEqual([errorOf(frame).code, errorOf(frame).reason], ['invalid_arguments', 'omit_field'], name);
  }
});

// ───────────── отказ службы ≠ отказ настроек ─────────────

test('Result=-1 с ErrorMessage и Result=1 — отказ службы (isError, outcome rejected, точные Result и текст); у StringResult Value отказа выдаётся как пришёл; значения >0 не называются документированными кодами; ведущие нули и пробелы Result по XSD; запрос отправлен один раз', async () => {
  for (const op of OPS) {
    const value = op.string ? { value: 'SYNTH-REFUSED-VALUE' } : {};
    const refused = await callOnce({ name: op.name, args: op.args, contents: receipt(op.name, { result: -1, message: 'нет прав', ...value }) });
    assert.deepEqual([refused.frame.isError, mcp(refused.frame).outcome], [true, 'rejected'], op.name);
    assert.deepEqual(data(refused.frame), op.string ? { Result: -1, ErrorMessage: 'нет прав', Value: 'SYNTH-REFUSED-VALUE' } : { Result: -1, ErrorMessage: 'нет прав' }, op.name);
    assert.equal(refused.run.posts.length, 3, `${op.name}: вход, метод, закрытие — повторов нет`);
    const reserved = await callOnce({ name: op.name, args: op.args, contents: receipt(op.name, { result: 1, ...value }) });
    assert.deepEqual([reserved.frame.isError, mcp(reserved.frame).outcome, data(reserved.frame).Result], [true, 'rejected', 1], `${op.name}: Result=1 — отказ с точным кодом`);
    for (const lexical of ['+007', ' 7 ', '007']) {
      const padded = await callOnce({ name: op.name, args: op.args, contents: receipt(op.name, { result: lexical, ...value }) });
      assert.deepEqual([padded.frame.isError, data(padded.frame).Result], [true, 7], `${op.name}: Result ${JSON.stringify(lexical)} читается по XSD как 7`);
    }
  }
});

test('отказ службы (rejected) отличается от отказа до сети: неверные аргументы дают invalid_arguments с исходом not_sent и ноль POST, а не rejected', async () => {
  const { run, frame } = await callOnce({ name: 'SetIdentifierPrivileges', args: { cardCode: CARD, privilegesMask: '9223372036854775808' }, replies: [] });
  assert.deepEqual([frame.isError, errorOf(frame).code, errorOf(frame).outcome, errorOf(frame).closeState, 'mcp' in frame.structuredContent], [true, 'invalid_arguments', 'not_sent', 'not_attempted', false]);
  assert.deepEqual([run.counters.tcp, run.counters.posts], [0, 0]);
});

// ───────────── значимый вызов без квитанции: исход неизвестен ─────────────

test('ответ метода без элемента …Result — исход неизвестен (isError, mcp.outcome unknown, dataState absent, предупреждение receipt_absent, data нет); три POST, повторов нет — и у BaseResult-записей, и у QR-операций с changesData:null', async () => {
  for (const op of OPS) {
    const { run, frame } = await callOnce({ name: op.name, args: op.args, contents: '' });
    assert.deepEqual([frame.isError, mcp(frame).outcome, mcp(frame).dataState, 'data' in frame.structuredContent], [true, 'unknown', 'absent', false], op.name);
    assert.deepEqual(mcp(frame).warnings!.map((warning) => warning.code), ['receipt_absent'], op.name);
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

test('лишнее поле в результате при ПОЛОЖИТЕЛЬНОЙ квитанции (Result=0) — xml_invalid и ТОЧНО executed_unreadable (подтверждённая запись не выглядит как неподтверждённая), data нет; при отказе (Result=-1) исход rejected; повторов нет', async () => {
  for (const op of OPS) {
    const value = op.string ? tag('Value', QR_VALUE) : '';
    const confirmed = await callOnce({ name: op.name, args: op.args, contents: wrap(`${op.name}Result`, `${tag('Result', 0)}${value}${tag('EXTRA', '1')}`) });
    assert.deepEqual([confirmed.frame.isError, errorOf(confirmed.frame).code, errorOf(confirmed.frame).outcome, 'data' in confirmed.frame.structuredContent], [true, 'xml_invalid', 'executed_unreadable', false], `${op.name}: лишнее поле при Result=0`);
    assert.equal(confirmed.run.posts.length, 3, `${op.name}: повторов нет`);
    const refused = await callOnce({ name: op.name, args: op.args, contents: wrap(`${op.name}Result`, `${tag('Result', -1)}${value}${tag('EXTRA', '1')}`) });
    assert.deepEqual([refused.frame.isError, refused.frame.structuredContent.mcp!.outcome, refused.frame.structuredContent.data], [true, 'rejected', { Result: -1 }], `${op.name}: лишнее поле при Result=-1`);
  }
});

test('неизвестный xsi:type результата и чужой производный тип (квитанция не доказана) — bad_receipt и исход unknown, а не executed_unreadable; QR-операции (результат объявлен StringResult) не принимают GuidResult и SessionResult', async () => {
  const typed = (name: string, type: string, inner: string) => `<${name}Result xmlns:i="http://www.w3.org/2001/XMLSchema-instance" i:type="${type}">${inner}</${name}Result>`;
  for (const op of OPS) {
    const { frame } = await callOnce({ name: op.name, args: op.args, contents: typed(op.name, 'НетТакогоТипа', tag('Result', 0)) });
    assert.deepEqual([frame.isError, errorOf(frame).code, errorOf(frame).outcome, 'data' in frame.structuredContent], [true, 'bad_receipt', 'unknown', false], op.name);
  }
  for (const op of STRING_OPS) for (const [type, inner] of [['GuidResult', `${tag('Result', 0)}${tag('Value', G(1))}`], ['SessionResult', `${tag('Result', 0)}<Value>${tag('SessionID', G(9))}${tag('RootOrgUnitID', G(2))}${tag('RootTerritoryID', G(3))}</Value>`]] as const) {
    const { frame } = await callOnce({ name: op.name, args: op.args, contents: typed(op.name, type, inner) });
    assert.deepEqual([frame.isError, errorOf(frame).code, errorOf(frame).outcome, 'data' in frame.structuredContent], [true, 'bad_receipt', 'unknown', false], `${op.name}: ${type}`);
  }
});

test('StringResult.Value с xsi:nil (QR-операции) — не Absent и не data:null: ответ невалиден (xml_invalid), у подтверждённой квитанции Result=0 исход executed_unreadable, data нет', async () => {
  for (const op of STRING_OPS) {
    const { frame } = await callOnce({ name: op.name, args: op.args, contents: wrap(`${op.name}Result`, `${tag('Result', 0)}${nilElement('Value')}`) });
    assert.deepEqual([frame.isError, errorOf(frame).code, errorOf(frame).outcome, 'data' in frame.structuredContent], [true, 'xml_invalid', 'executed_unreadable', false], op.name);
  }
});

// ───────────── неверные аргументы — ноль сети ─────────────

const BAD: readonly NameArgs[] = [
  ['CreateStockIdentifier', { cardCode: CARD }], ['CreateStockIdentifier', { accessGroupID: 'не-guid', cardCode: CARD }], ['CreateStockIdentifier', { accessGroupID: null, cardCode: CARD }], ['CreateStockIdentifier', { cardCode: 5, accessGroupID: GROUP }],
  ['CreateStockIdentifier', { cardCode: CARD, accessGroupID: GROUP, лишний: 1 }], ['CreateStockIdentifier', { cardCode: CARD, accessGroupID: '00000000-0000-4000-8000-00000000000' }], ['CreateStockIdentifier', { cardCode: CARD, accessGroupID: GROUP, sessionRef: 'чужая' }],
  ['DeleteStockIdentifier', { cardCode: 5 }], ['DeleteStockIdentifier', { cardCode: CARD, лишний: 1 }], ['DeleteStockIdentifier', { cardCode: [] }], ['DeleteStockIdentifier', { cardCode: CARD, sessionRef: 7 }],
  ['DeleteIdentifier', { Code: 5 }], ['DeleteIdentifier', { Code: {} }], ['DeleteIdentifier', { Code: CARD, лишний: 1 }], ['DeleteIdentifier', { Code: CARD, sessionRef: 'чужая' }],
  ['SetIdentifierPrivileges', { cardCode: 5, privilegesMask: 1 }], ['SetIdentifierPrivileges', { cardCode: CARD, privilegesMask: 1, лишний: 1 }], ['SetIdentifierPrivileges', { cardCode: CARD, privilegesMask: 1, sessionRef: 'чужая' }],
  ['SetIdentifierExtraData', { cardCode: CARD, exData: {} }], ['SetIdentifierExtraData', { cardCode: CARD, exData: { ...EX, PASSAGE_ROLE_ID: 'не-guid' } }], ['SetIdentifierExtraData', { cardCode: CARD, exData: { ...EX, ENTRY_LIMIT: 2147483648 } }],
  ['SetIdentifierExtraData', { cardCode: CARD, exData: { ...EX, ENTRY_LIMIT: '5' } }], ['SetIdentifierExtraData', { cardCode: CARD, exData: { ...EX, ENTRY_LIMIT: 1.5 } }], ['SetIdentifierExtraData', { cardCode: CARD, exData: { ...EX, OWNED_COMPONENT_ID: null } }],
  ['SetIdentifierExtraData', { cardCode: CARD, exData: { PASSAGE_ROLE_ID: EX.PASSAGE_ROLE_ID, OWNED_COMPONENT_ID: EX.OWNED_COMPONENT_ID } }], ['SetIdentifierExtraData', { cardCode: CARD, exData: { ...EX, OWNED_COMPONENT_IDS: ['не-guid'] } }],
  ['SetIdentifierExtraData', { cardCode: CARD, exData: { ...EX, OWNED_COMPONENT_IDS: [null] } }], ['SetIdentifierExtraData', { cardCode: CARD, exData: { ...EX, OWNED_COMPONENT_IDS: G(3) } }], ['SetIdentifierExtraData', { cardCode: CARD, exData: { ...EX, $type: 'IdentifierExData' } }],
  ['SetIdentifierExtraData', { cardCode: CARD, exData: { ...EX, ЛИШНЕЕ: 1 } }], ['SetIdentifierExtraData', { cardCode: CARD, exData: 'строка' }], ['SetIdentifierExtraData', { cardCode: CARD, exData: [] }], ['SetIdentifierExtraData', { cardCode: CARD, exData: EX, sessionRef: 'чужая' }],
  ['GenerateParsecQRCode', { cardCode: 5 }], ['GenerateParsecQRCode', { cardCode: CARD, лишний: 1 }], ['GenerateParsecQRCode', { cardCode: CARD, sessionRef: 'чужая' }], ['GenerateParsecQRCode', { cardCode: [CARD] }],
  ['GenerateAdvancedParsecQRCode', { qrData: QR, лишний: 1 }], ['GenerateAdvancedParsecQRCode', { qrData: QR, sessionRef: 'чужая' }],
];

test('неверные аргументы всех семи операций (GUID, тип, long, int, dateTime, short, unsignedInt, nil у не-nillable, обязательные поля записей, чужие поля, $type, чужая ссылка): отказ до сети — код ошибки, исход not_sent, ноль POST и ноль TCP', async () => {
  for (const [name, args] of BAD) {
    const { run, frame } = await callOnce({ name, args, replies: [] });
    const text = `${name} ${JSON.stringify(args).slice(0, 90)}`;
    assert.equal(frame.isError, true, text);
    assert.ok(['invalid_arguments', 'ref_invalid'].includes(errorOf(frame).code), `${text}: ${errorOf(frame).code}`);
    assert.deepEqual([errorOf(frame).outcome, errorOf(frame).closeState], ['not_sent', 'not_attempted'], text);
    assert.deepEqual([run.counters.tcp, run.counters.posts], [0, 0], `${text}: сеть не использовалась`);
  }
});

test('без --internal-session=allow и без sessionRef: вызов отвергается до сети (internal_session_denied, исход not_sent, ноль POST); по умолчанию внутренний сеанс запрещён', async () => {
  for (const op of OPS) {
    const run = await runKernel({ argv: ['--catalog=2026.09', '--allow-insecure-http', `--allow-rule=name:${op.name}`], messages: [toolCall(2, op.name, op.args)], fixture: { replies: [] } });
    const frame = resultOf(run) as CycleFrame;   // `as`: result ответа tools/call имеет форму кадра результата
    assert.deepEqual([frame.isError, errorOf(frame).code, errorOf(frame).outcome], [true, 'internal_session_denied', 'not_sent'], op.name);
    assert.deepEqual([run.counters.tcp, run.counters.posts], [0, 0], op.name);
  }
});

// ───────────── метаданные: аннотации, риск, описание ─────────────

test('метаданные семи операций: риск и эффект по карточке (security×5: Create/SetPrivileges/SetExtraData — security_write, обе QR — credential_issue; destructive×2), область identifier, вид данных (identifier / access-policy / credentials), класс S1; changesData true у пяти, null у двух QR', () => {
  for (const op of OPS) {
    const entry = entryOf(op.name);
    assert.deepEqual([entry.risk, entry.effect, entry.changesData, entry.sessionClass], [op.risk, op.effect, op.string ? null : true, 'S1'], op.name);
    assert.deepEqual([entry.domain, [...entry.data]], [op.labels[0], op.labels[1]], op.name);
    assert.deepEqual([entry.resultPolicy, entry.paging], ['baseResult', 'none'], op.name);
  }
});

test('аннотации: write/security → destructiveHint=false; destructive → true; credential_issue — ВСЕ ТРИ подсказки false (readOnlyHint, idempotentHint, destructiveHint), openWorldHint=true у всех; idempotentHint не заявляется у записей', () => {
  for (const op of OPS) {
    const { annotations } = entryOf(op.name);
    assert.deepEqual([annotations.readOnlyHint, annotations.idempotentHint, annotations.destructiveHint, annotations.openWorldHint], [false, false, op.effect === 'destructive', true], op.name);
  }
});

test('описание ≤400 символов, без обещаний отката и необоснованных последствий; у записей названо изменение данных службы, у QR-операций — что значение реквизит доступа и изменение данных службы не установлено; у всех: «могут сохраниться… (зависит от хоста)»', () => {
  for (const op of OPS) {
    const { description } = entryOf(op.name);
    assert.ok([...description].length <= 400, `${op.name}: ${[...description].length}`);
    assert.match(description, /(?:может|могут) сохраниться в истории/, `${op.name}: предупреждение об истории хоста`);
    assert.match(description, /\(зависит от хоста\)/, `${op.name}: оговорка «зависит от хоста»`);
    assert.ok(!/можно откатить|откат возможен|восстанавлива|вернёт назад|гарантирует|немедленно|сразу перестан/i.test(description), `${op.name}: откат и мгновенные последствия не обещаются`);
    if (op.string) {
      assert.match(description, /реквизит доступа/, `${op.name}: Value — реквизит доступа`);
      assert.match(description, /не установлено|не описывает/, `${op.name}: изменение данных службы не установлено`);
      assert.ok(!/меняет данные службы/.test(description), `${op.name}: изменение данных службы не утверждается`);
    } else {
      assert.match(description, /меняет данные службы|Удаление данных службы/, `${op.name}: изменение данных службы`);
    }
  }
});
