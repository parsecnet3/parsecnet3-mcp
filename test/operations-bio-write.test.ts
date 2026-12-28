// Биометрия (S1): вход и выход четырёх ЗАПИСЕЙ на ШТАТНОМ реестре и макете SOAP на loopback — AddBioIdentifier (GuidResult, write), SaveBioIdentifier (BaseResult, write),
// DeleteBioIdentifier и DeletePersonBioIdentifier (BaseResult, destructive). Ожидаемые XML и значения построены независимо от кода (expected-xml.ts, bio-kit.ts, Buffer для канонического base64).
//  • обе версии SOAP; запись BioIdentifier: пропуск / "" / пробелы различаются, BIO_DESCRIPTOR — пропуск / "" / 1, 2, 3 байта (паддинг ==, =, без) / QUJDRA== и QUJD  RA== (одни байты, один канонический
//    вид) / 100 КиБ / граница входного бюджета ровно 1 МиБ и на 1 байт больше; недопустимый алфавит и паддинг — отказ ДО сети;
//  • (receipt_absent), bad_receipt, потеря результата и executed_unreadable — исход ТОЧНО, повторов нет; неверные аргументы без сети; значение шаблона не отражается в ошибках и stderr (утечки по шаблону).
// Отказы транспорта, ссылки сеанса, пределы — operations-bio-transport.test.ts; чтения — operations-bio-read*.test.ts.
import assert from 'node:assert/strict';
import test from 'node:test';
import { REGISTRY } from '../src/registry.ts';
import { bodiesOf, callOnce as callOnceRaw, callOnceFrame as callOnce, nilElement, runKernel, resultOf, s1Posts, stringResult, tag, toolCall, wrap } from './helpers/op-kit.ts';
import { G, b64, bioFields, bioRequestField, canonical } from './helpers/bio-kit.ts';
import type { BioField } from './helpers/bio-kit.ts';
import type { FieldEntry } from './helpers/expected-xml.ts';
import type { CycleFrame } from './helpers/op-cycles.ts';
import type { JsonObject } from '../contracts/kernel.d.mts';

type Op = { readonly name: string; readonly args: JsonObject; readonly fields: readonly FieldEntry[]; readonly risk: string; readonly guid?: boolean };
/** Данные ответа записи (BaseResult): поле, которое читают проверки. */
type ReceiptData = { readonly Result: number };
/** Служебные сведения ответа: `dataState` в общем типе кадра не описан. */
type McpInfo = NonNullable<CycleFrame['structuredContent']['mcp']> & { readonly dataState?: string };

const VERSIONS = ['1.1', '1.2'] as const;
const ZERO = '00000000-0000-0000-0000-000000000000';
// `as`: data ответа записи — BaseResult/GuidResult; служебные сведения дополняются полем dataState. `!`: `error` читается только там, где по замыслу теста ответ — отказ ядра
const data = (frame: CycleFrame) => frame.structuredContent.data as ReceiptData;
const mcp = (frame: CycleFrame) => frame.structuredContent.mcp as McpInfo;
const errorOf = (frame: CycleFrame) => frame.structuredContent.error!;
const BIO = Object.freeze({ IDENTIFIER_ID: G(0x11), PERSON_ID: G(0xa1), SYSTEM_ID: 'SYS-1', BIO_ID: 'BIO-1', BIO_DESCRIPTOR: 'AQID' });
const PERSON = G(0xa1);

/** Четыре записи: аргументы, ожидаемые поля запроса (после sessionID), риск; guid — результат GuidResult с Value. */
const OPS: readonly [Op, Op, Op, Op] = [
  { name: 'AddBioIdentifier', args: { bioIdentifier: BIO }, fields: [bioRequestField('bioIdentifier', bioFields())], risk: 'write', guid: true },
  { name: 'SaveBioIdentifier', args: { bioIdentifier: BIO }, fields: [bioRequestField('bioIdentifier', bioFields())], risk: 'write' },
  { name: 'DeleteBioIdentifier', args: { identifierID: G(0x11) }, fields: [['identifierID', G(0x11)]], risk: 'destructive' },
  { name: 'DeletePersonBioIdentifier', args: { personID: PERSON, systemID: 'SYS-1', bioID: 'BIO-1' }, fields: [['personID', PERSON], ['systemID', 'SYS-1'], ['bioID', 'BIO-1']], risk: 'destructive' },
];
const receipt = (name: string, { result, message, value }: { result: number | string; message?: string; value?: string }) => wrap(`${name}Result`, tag('Result', result) + (message === undefined ? '' : tag('ErrorMessage', message)) + (value === undefined ? '' : tag('Value', value)));
const ok = (op: Op, extra: { readonly message?: string } = {}) => receipt(op.name, { result: 0, ...(op.guid ? { value: G(0xe1) } : {}), ...extra });
const BIO_OPS = OPS.slice(0, 2);

// ───────────── ─────────────

test('четыре записи: точный POST внутреннего цикла в обеих версиях SOAP (вход, метод по WSDL, закрытие), успех Result=0 без isError, все поля результата (Result, ErrorMessage, Value у GuidResult) под WSDL-именами', async () => {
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

test('AddBioIdentifier: GuidResult.Value — как пришёл (регистр hex сохраняется, нулевой GUID — обычное значение); Value обязателен по WSDL (Result=0 без Value — executed_unreadable)', async () => {
  const op = OPS[0];
  for (const value of ['0A0B0C0D-0E0F-4A0B-8C0D-0E0F0A0B0C0D', '0a0b0c0d-0e0f-4a0b-8c0d-0e0f0a0b0c0d', ZERO]) {
    const { frame } = await callOnce({ name: op.name, args: op.args, contents: receipt(op.name, { result: 0, value }) });
    assert.deepEqual([frame.isError, data(frame)], [undefined, { Result: 0, Value: value }]);
  }
  for (const contents of [receipt(op.name, { result: 0 }), receipt(op.name, { result: 0, value: 'не-guid' })]) {
    const { frame } = await callOnce({ name: op.name, args: op.args, contents });
    assert.deepEqual([frame.isError, errorOf(frame).code, errorOf(frame).outcome, 'data' in frame.structuredContent], [true, 'xml_invalid', 'executed_unreadable', false]);
  }
});

// ───────────── BioIdentifier: поля, пропуск ≠ "" ≠ значение, base64 ─────────────

/** [подпись, поля записи на входе (undefined — пропуск), ожидаемое значение дескриптора на проводе (undefined — элемента нет)]. */
const DESCRIPTORS: readonly (readonly [label: string, input: string | undefined, wire: string | undefined])[] = [
  ['пропуск', undefined, undefined],
  ['пустая строка (≠ пропуск)', '', ''],
  ['1 байт, паддинг ==', b64([0x41]), 'QQ=='],
  ['2 байта, паддинг =', b64([0x41, 0x42]), 'QUI='],
  ['3 байта, без паддинга', b64([0x41, 0x42, 0x43]), 'QUJD'],
  ['QUJDRA== (4 байта)', 'QUJDRA==', 'QUJDRA=='],
  ['QUJD  RA== (те же 4 байта, пробелы XSD) — на проводе каноническая форма', 'QUJD  RA==', 'QUJDRA=='],
  ['табуляция и переводы строк внутри лексики', 'QU\tJD\r\nRA==', 'QUJDRA=='],
  ['пробелы вокруг значения', '  QUJD  ', 'QUJD'],
  ['нулевые байты и все 256 значений', b64(Array.from({ length: 256 }, (_, i) => i)), b64(Array.from({ length: 256 }, (_, i) => i))],
];

test('BioIdentifier на входе (AddBioIdentifier и SaveBioIdentifier): BIO_DESCRIPTOR пропуск / "" / 1, 2, 3 байта / QUJDRA== и QUJD  RA== (один канонический вид) — точные XML обеих версий; успех; три POST', async () => {
  for (const op of BIO_OPS) for (const [label, input, wire] of DESCRIPTORS) for (const version of VERSIONS) {
    const bio = { IDENTIFIER_ID: G(0x11), PERSON_ID: G(0xa1), ...(input === undefined ? {} : { BIO_DESCRIPTOR: input }) };
    const { run, frame } = await callOnce({ name: op.name, args: { bioIdentifier: bio }, version, contents: ok(op) });
    assert.equal(frame.isError, undefined, `${op.name}: ${label}`);
    const expected: BioField[] = [['IDENTIFIER_ID', G(0x11)], ['PERSON_ID', G(0xa1)], ['BIO_DESCRIPTOR', wire]];
    assert.deepEqual(bodiesOf(run), s1Posts(version, op.name, [bioRequestField('bioIdentifier', expected)]), `${op.name} SOAP ${version}: ${label}`);
    if (input !== undefined) assert.equal(canonical(input), wire, `${label}: эталон канонической формы получен независимо (Buffer)`);
  }
});

test('QUJDRA== и QUJD  RA== дают ОДИН И ТОТ ЖЕ запрос (те же 4 байта, один канонический вид)', async () => {
  const bodies: string[] = [];
  for (const descriptor of ['QUJDRA==', 'QUJD  RA==']) {
    const { run } = await callOnce({ name: 'AddBioIdentifier', args: { bioIdentifier: { ...BIO, BIO_DESCRIPTOR: descriptor } }, contents: ok(OPS[0]) });
    bodies.push(bodiesOf(run)[1]!);   // `!`: внутренний цикл S1 — три POST, метод вторым
  }
  assert.equal(bodies[0], bodies[1]);
  assert.ok(bodies[0]!.includes('<BIO_DESCRIPTOR>QUJDRA==</BIO_DESCRIPTOR>'));
});

const STRING_CASES: readonly (readonly [label: string, extra: Record<string, string>])[] = [
  ['SYSTEM_ID и BIO_ID пропущены', {}],
  ['SYSTEM_ID задан, BIO_ID пропущен', { SYSTEM_ID: 'SYS-1' }],
  ['BIO_ID задан, SYSTEM_ID пропущен', { BIO_ID: 'BIO-1' }],
  ['обе пустые строки (≠ пропуск)', { SYSTEM_ID: '', BIO_ID: '' }],
  ['только пробелы не обрезаются', { SYSTEM_ID: '   ', BIO_ID: ' x ' }],
  ['юникод и разметка', { SYSTEM_ID: `${'Ж'.repeat(300)}😀`, BIO_ID: '<&>"\' текст ' }],
];

test('BioIdentifier: SYSTEM_ID и BIO_ID пропуск / "" / пробелы / юникод различаются на проводе (поля в порядке WSDL), нулевые и ненулевые GUID, регистр GUID сохраняется; обе версии SOAP', async () => {
  for (const op of BIO_OPS) for (const [label, extra] of STRING_CASES) for (const version of VERSIONS) {
    const bio = { IDENTIFIER_ID: ZERO, PERSON_ID: 'AABBCCDD-0E0F-4A0B-8C0D-0E0F0A0B0C0D', ...extra };
    const { run, frame } = await callOnce({ name: op.name, args: { bioIdentifier: bio }, version, contents: ok(op) });
    assert.equal(frame.isError, undefined, `${op.name}: ${label}`);
    assert.deepEqual(bodiesOf(run), s1Posts(version, op.name, [bioRequestField('bioIdentifier', [['IDENTIFIER_ID', bio.IDENTIFIER_ID], ['PERSON_ID', bio.PERSON_ID], ['SYSTEM_ID', extra.SYSTEM_ID], ['BIO_ID', extra.BIO_ID]])]), `${op.name} SOAP ${version}: ${label}`);
  }
});

test('Add/SaveBioIdentifier: bioIdentifier пропущен целиком (minOccurs=0) — запрос без элемента; поведение службы MCP не предсказывает', async () => {
  for (const op of BIO_OPS) {
    const { run, frame } = await callOnce({ name: op.name, args: {}, contents: ok(op) });
    assert.equal(frame.isError, undefined, op.name);
    assert.deepEqual(bodiesOf(run), s1Posts('1.1', op.name, []), `${op.name}: без элемента bioIdentifier`);
  }
});

test('крупный шаблон на входе: 100 КиБ сырых байт и около 700 КБ сырых байт (≈ 934 000 символов base64) передаются на провод точно и целиком (канонический вид), один вызов записи, три POST', async () => {
  for (const size of [100 * 1024, 700_000]) {
    const bytes = Buffer.alloc(size, 0xab);
    const bio = { ...BIO, BIO_DESCRIPTOR: bytes.toString('base64') };
    const { run, frame } = await callOnce({ name: 'AddBioIdentifier', args: { bioIdentifier: bio }, contents: ok(OPS[0]) });
    assert.equal(frame.isError, undefined, `${size} байт`);
    assert.deepEqual(bodiesOf(run), s1Posts('1.1', 'AddBioIdentifier', [bioRequestField('bioIdentifier', bioFields({ BIO_DESCRIPTOR: bio.BIO_DESCRIPTOR }))]), `${size} байт: тело точно`);
    assert.equal(run.posts.length, 3);
  }
});

// ───────────── граница входного бюджета: 1 МиБ ± 1 Б ─────────────

/** Строка запроса tools/call (JSON + LF не входит) как её измеряет предел `--max-input-bytes` (UTF-8 без LF). */
const lineBytes = (args: unknown) => Buffer.byteLength(JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'AddBioIdentifier', arguments: args } }), 'utf8');

test('(входной бюджет 1 МиБ по умолчанию): строка запроса ровно 1 048 576 Б обрабатывается (запись выполнена, три POST), на 1 байт больше — «Message too large» (код -32600) ДО сети (ноль POST и TCP); допустимые XSD пробелы увеличивают вход, но не выход', async () => {
  const chars = 'QUJD'.repeat(180_000);                                   // 720 000 символов base64, канонически 540 000 байт
  const withPad = (spaces: number) => ({ bioIdentifier: { ...BIO, BIO_DESCRIPTOR: chars + ' '.repeat(spaces) } });
  const base = lineBytes(withPad(0));
  const spaces = 1_048_576 - base;
  assert.ok(spaces > 0, 'опорная строка меньше предела');
  assert.equal(lineBytes(withPad(spaces)), 1_048_576);
  const exact = await callOnce({ name: 'AddBioIdentifier', args: withPad(spaces), contents: ok(OPS[0]) });
  assert.deepEqual([exact.frame.isError, exact.run.posts.length], [undefined, 3], 'ровно 1 МиБ');
  assert.ok(exact.run.posts[1]!.text.includes(`<BIO_DESCRIPTOR>${chars}</BIO_DESCRIPTOR>`), 'на провод ушла каноническая форма без пробелов');
  const over = await callOnceRaw({ name: 'AddBioIdentifier', args: withPad(spaces + 1), contents: ok(OPS[0]) });
  assert.equal(over.run.frames.some((frame) => frame.error?.code === -32600 && frame.error.message === 'Message too large'), true, 'на 1 байт больше');
  assert.equal(over.frame, undefined, 'результата инструмента (исхода not_sent и имени лимита) нет — только ошибка JSON-RPC');
  assert.deepEqual([over.run.counters.tcp, over.run.counters.posts], [0, 0]);
});

test('-max-input-bytes: шаблон 100 КиБ — строка ровно в пределе проходит, на 1 байт больше отвергается до сети; крупный вход НЕ дробится на несколько вызовов', async () => {
  const args = { bioIdentifier: { ...BIO, BIO_DESCRIPTOR: Buffer.alloc(100 * 1024, 7).toString('base64') } };
  const line = lineBytes(args);
  const exact = await callOnce({ name: 'AddBioIdentifier', args, contents: ok(OPS[0]), argv: [`--max-input-bytes=${line}`] });
  assert.deepEqual([exact.frame.isError, exact.run.posts.length], [undefined, 3]);
  const over = await callOnceRaw({ name: 'AddBioIdentifier', args, contents: ok(OPS[0]), argv: [`--max-input-bytes=${line - 1}`] });
  assert.equal(over.run.frames.some((frame) => frame.error?.code === -32600 && frame.error.message === 'Message too large'), true);
  assert.equal(over.frame, undefined, 'результата инструмента нет — только ошибка JSON-RPC без исхода');
  assert.deepEqual([over.run.counters.tcp, over.run.counters.posts], [0, 0], 'ни одного запроса, в том числе частичных');
});

test('-max-soap-request: при поднятом --max-input-bytes (16 МиБ) шаблон ≈ 5 МиБ base64 превышает --max-soap-request по умолчанию (4 МиБ) — soap_request_limit ДО сети (исход not_sent, ноль POST и TCP) с названием и значением предела', async () => {
  const args = { bioIdentifier: { ...BIO, BIO_DESCRIPTOR: 'QUJD'.repeat(1_310_720) } };   // 5 242 880 символов
  const { run, frame } = await callOnce({ name: 'AddBioIdentifier', args, contents: ok(OPS[0]), argv: ['--max-input-bytes=16777216'] });
  const error = errorOf(frame);
  assert.deepEqual([frame.isError, error.code, error.outcome, error.limit!.name, error.limit!.max], [true, 'soap_request_limit', 'not_sent', 'max-soap-request', 4_194_304]);
  assert.deepEqual([run.counters.tcp, run.counters.posts], [0, 0]);
});

test('-max-soap-request: запрос метода записи с шаблоном 100 КиБ ровно в пределе проходит, на 1 байт больше отвергается до сети (soap_request_limit, not_sent)', async () => {
  const args = { bioIdentifier: { ...BIO, BIO_DESCRIPTOR: Buffer.alloc(100 * 1024, 9).toString('base64') } };
  for (const op of BIO_OPS) {
    const base = await callOnce({ name: op.name, args, contents: ok(op) });
    const size = base.run.posts[1]!.body.length;   // `!`: внутренний цикл S1 — три POST, метод вторым
    const exact = await callOnce({ name: op.name, args, contents: ok(op), argv: [`--max-soap-request=${size}`] });
    assert.equal(exact.run.posts.length, 3, `${op.name}: ровно в пределе`);
    const over = await callOnce({ name: op.name, args, contents: ok(op), argv: [`--max-soap-request=${size - 1}`] });
    assert.deepEqual([over.frame.isError, errorOf(over.frame).code, errorOf(over.frame).outcome, errorOf(over.frame).limit!.max], [true, 'soap_request_limit', 'not_sent', size - 1]);
    assert.deepEqual([over.run.counters.tcp, over.run.counters.posts], [0, 0], op.name);
  }
});

// ───────────── отказ службы, исход записи ─────────────

test('Result=-1 с ErrorMessage и Result=1 — отказ службы (isError, outcome rejected, точные Result и текст); значения >0 не называются документированными кодами; ведущие нули и пробелы Result по XSD; запрос отправлен один раз', async () => {
  for (const op of OPS) {
    const refused = await callOnce({ name: op.name, args: op.args, contents: receipt(op.name, { result: -1, message: 'нет прав', ...(op.guid ? { value: ZERO } : {}) }) });
    assert.deepEqual([refused.frame.isError, mcp(refused.frame).outcome], [true, 'rejected'], op.name);
    assert.deepEqual(data(refused.frame), op.guid ? { Result: -1, ErrorMessage: 'нет прав', Value: ZERO } : { Result: -1, ErrorMessage: 'нет прав' }, `${op.name}: Value отказа выдаётся как пришёл (ключом созданного не является)`);
    assert.equal(refused.run.posts.length, 3, `${op.name}: вход, метод, закрытие — повторов нет`);
    const reserved = await callOnce({ name: op.name, args: op.args, contents: receipt(op.name, { result: 1, ...(op.guid ? { value: ZERO } : {}) }) });
    assert.deepEqual([reserved.frame.isError, mcp(reserved.frame).outcome, data(reserved.frame).Result], [true, 'rejected', 1], `${op.name}: Result=1`);
    for (const lexical of ['+007', ' 7 ', '007']) {
      const padded = await callOnce({ name: op.name, args: op.args, contents: receipt(op.name, { result: lexical, ...(op.guid ? { value: ZERO } : {}) }) });
      assert.deepEqual([padded.frame.isError, data(padded.frame).Result], [true, 7], `${op.name}: Result ${JSON.stringify(lexical)}`);
    }
  }
});

test('отказ службы (rejected) отличается от отказа до сети: неверные аргументы дают invalid_arguments с исходом not_sent и ноль POST', async () => {
  const { run, frame } = await callOnce({ name: 'DeleteBioIdentifier', args: { identifierID: 'не-guid' }, replies: [] });
  assert.deepEqual([frame.isError, errorOf(frame).code, errorOf(frame).outcome, errorOf(frame).closeState, 'mcp' in frame.structuredContent], [true, 'invalid_arguments', 'not_sent', 'not_attempted', false]);
  assert.deepEqual([run.counters.tcp, run.counters.posts], [0, 0]);
});

test('ответ метода без элемента …Result — исход неизвестен (isError, outcome unknown, dataState absent, предупреждение receipt_absent, data нет); три POST, повторов нет', async () => {
  for (const op of OPS) {
    const { run, frame } = await callOnce({ name: op.name, args: op.args, contents: '' });
    assert.deepEqual([frame.isError, mcp(frame).outcome, mcp(frame).dataState, 'data' in frame.structuredContent], [true, 'unknown', 'absent', false], op.name);
    assert.deepEqual(mcp(frame).warnings!.map((warning) => warning.code), ['receipt_absent'], op.name);   // `!`: у ответа без …Result предупреждение есть
    assert.equal(run.posts.length, 3, `${op.name}: метод отправлен один раз`);
  }
});

test('квитанция повреждена: xsi:nil результата, нет Result, Result не число — bad_receipt с исходом unknown и без data', async () => {
  for (const op of OPS) {
    const broken = [nilElement(`${op.name}Result`), wrap(`${op.name}Result`, tag('ErrorMessage', 'x')), wrap(`${op.name}Result`, tag('Result', 'abc')), wrap(`${op.name}Result`, tag('Result', '')), wrap(`${op.name}Result`, tag('Result', '1.5'))];
    for (const contents of broken) {
      const { frame } = await callOnce({ name: op.name, args: op.args, contents });
      assert.deepEqual([frame.isError, errorOf(frame).code, errorOf(frame).outcome, 'data' in frame.structuredContent], [true, 'bad_receipt', 'unknown', false], `${op.name}: ${contents.slice(0, 50)}`);
    }
  }
});

test('неизвестное поле результата при ПОЛОЖИТЕЛЬНОЙ квитанции (Result=0) — xml_invalid и ТОЧНО executed_unreadable, data нет, повторов нет; при отказе (Result=-1) исход rejected; неизвестный xsi:type — bad_receipt/unknown', async () => {
  for (const op of OPS) {
    const guid = op.guid ? tag('Value', G(0xe1)) : '';
    const confirmed = await callOnce({ name: op.name, args: op.args, contents: wrap(`${op.name}Result`, `${tag('Result', 0)}${guid}${tag('EXTRA', '1')}`) });
    assert.deepEqual([confirmed.frame.isError, errorOf(confirmed.frame).code, errorOf(confirmed.frame).outcome, 'data' in confirmed.frame.structuredContent], [true, 'xml_invalid', 'executed_unreadable', false], `${op.name}: лишнее поле при Result=0`);
    assert.equal(confirmed.run.posts.length, 3, `${op.name}: повторов нет`);
    const refused = await callOnce({ name: op.name, args: op.args, contents: wrap(`${op.name}Result`, `${tag('Result', -1)}${guid}${tag('EXTRA', '1')}`) });
    assert.deepEqual([refused.frame.isError, refused.frame.structuredContent.mcp!.outcome, refused.frame.structuredContent.data], [true, 'rejected', { Result: -1 }], `${op.name}: лишнее поле при Result=-1`);
  }
  for (const op of OPS.filter((item) => !item.guid)) {
    const typed = `<${op.name}Result xmlns:i="http://www.w3.org/2001/XMLSchema-instance" i:type="НетТакогоТипа">${tag('Result', 0)}</${op.name}Result>`;
    const { frame } = await callOnce({ name: op.name, args: op.args, contents: typed });
    assert.deepEqual([frame.isError, errorOf(frame).code, errorOf(frame).outcome, 'data' in frame.structuredContent], [true, 'bad_receipt', 'unknown', false], op.name);
  }
});

// ───────────── неверные аргументы — ноль сети, значение шаблона не отражается ─────────────

const SECRET_TEMPLATE = Buffer.from('SYNTH-BIO-TEMPLATE-MARKER-0001').toString('base64');
const BAD: readonly (readonly [name: string, args: unknown])[] = [
  ['AddBioIdentifier', { bioIdentifier: { ...BIO, BIO_DESCRIPTOR: `${SECRET_TEMPLATE}!` } }], ['AddBioIdentifier', { bioIdentifier: { ...BIO, BIO_DESCRIPTOR: `${SECRET_TEMPLATE.replace(/=+$/, '')}=` } }],
  ['AddBioIdentifier', { bioIdentifier: { ...BIO, BIO_DESCRIPTOR: 'QUJDRA=' } }], ['AddBioIdentifier', { bioIdentifier: { ...BIO, BIO_DESCRIPTOR: 'QUJDRA' } }], ['AddBioIdentifier', { bioIdentifier: { ...BIO, BIO_DESCRIPTOR: 'QUJDRB==' } }],
  ['AddBioIdentifier', { bioIdentifier: { ...BIO, BIO_DESCRIPTOR: 'QUJ=RA==' } }], ['AddBioIdentifier', { bioIdentifier: { ...BIO, BIO_DESCRIPTOR: 'QU-D' } }], ['AddBioIdentifier', { bioIdentifier: { ...BIO, BIO_DESCRIPTOR: 'Q' } }],
  ['AddBioIdentifier', { bioIdentifier: { ...BIO, BIO_DESCRIPTOR: 5 } }], ['AddBioIdentifier', { bioIdentifier: { ...BIO, BIO_DESCRIPTOR: null } }], ['AddBioIdentifier', { bioIdentifier: { ...BIO, BIO_DESCRIPTOR: [65, 66] } }],
  ['AddBioIdentifier', { bioIdentifier: { PERSON_ID: G(1) } }], ['AddBioIdentifier', { bioIdentifier: { IDENTIFIER_ID: G(1) } }], ['AddBioIdentifier', { bioIdentifier: {} }], ['AddBioIdentifier', { bioIdentifier: null }],
  ['AddBioIdentifier', { bioIdentifier: { ...BIO, IDENTIFIER_ID: 'не-guid' } }], ['AddBioIdentifier', { bioIdentifier: { ...BIO, PERSON_ID: '00000000-0000-4000-8000-00000000000' } }],
  ['AddBioIdentifier', { bioIdentifier: { ...BIO, SYSTEM_ID: null } }], ['AddBioIdentifier', { bioIdentifier: { ...BIO, BIO_ID: 5 } }], ['AddBioIdentifier', { bioIdentifier: { ...BIO, ЛИШНЕЕ: 1 } }],
  ['AddBioIdentifier', { bioIdentifier: { ...BIO, $type: 'СтранныйТип' } }], ['AddBioIdentifier', { bioIdentifier: 'строка' }], ['AddBioIdentifier', { лишний: 1 }], ['AddBioIdentifier', { sessionRef: 'чужая', bioIdentifier: BIO }],
  ['SaveBioIdentifier', { bioIdentifier: { ...BIO, BIO_DESCRIPTOR: 'QUJDRA=' } }], ['SaveBioIdentifier', { bioIdentifier: { ...BIO, BIO_DESCRIPTOR: null } }], ['SaveBioIdentifier', { bioIdentifier: { IDENTIFIER_ID: G(1) } }],
  ['SaveBioIdentifier', { bioIdentifier: [] }], ['SaveBioIdentifier', { sessionRef: 7 }], ['SaveBioIdentifier', { bioIdentifier: { ...BIO, ЛИШНЕЕ: 1 } }],
  ['DeleteBioIdentifier', {}], ['DeleteBioIdentifier', { identifierID: 'zzz' }], ['DeleteBioIdentifier', { identifierID: null }], ['DeleteBioIdentifier', { identifierID: G(1), лишний: 1 }], ['DeleteBioIdentifier', { sessionRef: 'чужая', identifierID: G(1) }],
  ['DeletePersonBioIdentifier', {}], ['DeletePersonBioIdentifier', { personID: 'zzz' }], ['DeletePersonBioIdentifier', { personID: PERSON, systemID: null }], ['DeletePersonBioIdentifier', { personID: PERSON, bioID: null }],
  ['DeletePersonBioIdentifier', { personID: PERSON, systemID: 5 }], ['DeletePersonBioIdentifier', { personID: PERSON, лишний: 1 }], ['DeletePersonBioIdentifier', { sessionRef: 'чужая', personID: PERSON }],
];

test('неверные аргументы четырёх записей (недопустимый алфавит и паддинг base64, нехвостовые биты, число/null/массив вместо base64, нет обязательных полей, GUID, nil у не-nillable, чужие поля, $type, чужая ссылка): отказ до сети — код, исход not_sent, ноль POST и ноль TCP; значение шаблона не отражается в выдаче и stderr', async () => {
  for (const [name, args] of BAD) {
    const { run, frame } = await callOnce({ name, args, replies: [] });
    const text = `${name} ${JSON.stringify(args).slice(0, 90)}`;
    assert.equal(frame.isError, true, text);
    assert.ok(['invalid_arguments', 'ref_invalid'].includes(errorOf(frame).code), `${text}: ${errorOf(frame).code}`);
    assert.deepEqual([errorOf(frame).outcome, errorOf(frame).closeState], ['not_sent', 'not_attempted'], text);
    assert.deepEqual([run.counters.tcp, run.counters.posts], [0, 0], `${text}: сеть не использовалась`);
    for (const stream of [JSON.stringify(frame), run.stderr]) assert.ok(!stream.includes(SECRET_TEMPLATE) && !stream.includes(SECRET_TEMPLATE.replace(/=+$/, '')), `${text}: значение шаблона не отражается`);
  }
});

test('null у необязательного не-nillable поля (SYSTEM_ID, BIO_DESCRIPTOR, systemID, bioID) — invalid_arguments с подсказкой «опустите поле» (reason omit_field)', async () => {
  for (const [name, args] of [['AddBioIdentifier', { bioIdentifier: { ...BIO, SYSTEM_ID: null } }], ['SaveBioIdentifier', { bioIdentifier: { ...BIO, BIO_DESCRIPTOR: null } }],
    ['DeletePersonBioIdentifier', { personID: PERSON, systemID: null }], ['DeletePersonBioIdentifier', { personID: PERSON, bioID: null }], ['AddBioIdentifier', { bioIdentifier: null }]] as const) {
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

// ───────────── DeletePersonBioIdentifier: пропуск ≠ "" ≠ пробелы ─────────────

test('DeletePersonBioIdentifier: personID — нулевой и ненулевой GUID (регистр сохраняется); systemID и bioID — пропуск обеих / одной / "" / пробелы — разные точные XML обеих версий; значений MCP не подставляет', async () => {
  const cases: readonly (readonly [args: Record<string, string>, fields: readonly FieldEntry[]])[] = [
    [{ personID: PERSON }, [['personID', PERSON]]],
    [{ personID: ZERO, systemID: 'SYS' }, [['personID', ZERO], ['systemID', 'SYS']]],
    [{ personID: PERSON, bioID: 'BIO' }, [['personID', PERSON], ['bioID', 'BIO']]],
    [{ personID: PERSON, systemID: '', bioID: '' }, [['personID', PERSON], ['systemID', ''], ['bioID', '']]],
    [{ personID: 'AABBCCDD-0E0F-4A0B-8C0D-0E0F0A0B0C0D', systemID: '  ', bioID: ' b ' }, [['personID', 'AABBCCDD-0E0F-4A0B-8C0D-0E0F0A0B0C0D'], ['systemID', '  '], ['bioID', ' b ']]],
    [{ personID: PERSON, systemID: '<&>', bioID: 'Ж😀' }, [['personID', PERSON], ['systemID', '<&>'], ['bioID', 'Ж😀']]],
  ];
  const seen = new Set();
  for (const [args, fields] of cases) for (const version of VERSIONS) {
    const { run, frame } = await callOnce({ name: 'DeletePersonBioIdentifier', args, version, contents: ok(OPS[3]) });
    assert.equal(frame.isError, undefined, JSON.stringify(args));
    const bodies = bodiesOf(run);
    assert.deepEqual(bodies, s1Posts(version, 'DeletePersonBioIdentifier', fields), `SOAP ${version}: ${JSON.stringify(args)}`);
    seen.add(bodies[1]);
  }
  assert.equal(seen.size, cases.length * 2, 'каждое сочетание дало собственное тело (пропуск, "" и пробелы различаются)');
});

test('DeleteBioIdentifier: нулевой и ненулевой GUID, регистр сохраняется, ровно один POST метода; обе версии SOAP', async () => {
  for (const identifierID of [ZERO, G(0x11), 'AABBCCDD-0E0F-4A0B-8C0D-0E0F0A0B0C0D']) for (const version of VERSIONS) {
    const { run } = await callOnce({ name: 'DeleteBioIdentifier', args: { identifierID }, version, contents: ok(OPS[2]) });
    assert.deepEqual(bodiesOf(run), s1Posts(version, 'DeleteBioIdentifier', [['identifierID', identifierID]]), `SOAP ${version}`);
  }
});

// ───────────── метаданные: аннотации, риск, описание ─────────────

test('записи объявлены честно: write → destructiveHint=false, destructive → destructiveHint=true, readOnlyHint=false и idempotentHint=false у всех четырёх; описание ≤400 символов и называет изменение/удаление данных службы; MCP не обещает откат; метки biometrics', () => {
  for (const op of OPS) {
    const entry = REGISTRY.find((item) => item.name === op.name)!.operation!;   // `!`: имя операции взято из реестра, у записи есть operation
    assert.deepEqual([entry.risk, entry.effect, entry.changesData, entry.sessionClass, entry.resultPolicy, entry.paging], [op.risk, op.risk, true, 'S1', 'baseResult', 'none'], op.name);
    assert.deepEqual([entry.annotations.readOnlyHint, entry.annotations.idempotentHint, entry.annotations.destructiveHint, entry.annotations.openWorldHint], [false, false, op.risk === 'destructive', true], op.name);
    assert.ok([...entry.description].length <= 400, `${op.name}: ${[...entry.description].length}`);
    assert.match(entry.description, /меняет данные службы|Удаление данных службы/, `${op.name}: предупреждение об изменении данных`);
    assert.ok(!/можно откатить|откат возможен|восстанавлива|вернёт назад/i.test(entry.description), `${op.name}: откат не обещается`);
    assert.deepEqual([entry.domain, [...entry.data]], ['biometrics', ['biometrics']], op.name);
  }
  for (const name of ['AddBioIdentifier', 'SaveBioIdentifier']) assert.match(REGISTRY.find((item) => item.name === name)!.operation!.description, /особо чувствительн/, `${name}: предупреждение о чувствительности`);
});
