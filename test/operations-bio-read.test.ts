// Биометрия (S1): вход и выход трёх ЧТЕНИЙ — GetPersonBioIdentifiers, GetAllBioIdentifiers, GetMultipleBioIdentifiers (массив BioIdentifier БЕЗ поля Result, resultPolicy value, paging local)
// на ШТАТНОМ реестре и макете SOAP на loopback. Ожидаемые XML и data построены независимо от кода (expected-xml.ts, bio-kit.ts, Buffer для канонического base64).
//  • обе версии SOAP; GetAll: systemID пропуск / "" / значение; GetMultiple: personIDs пропуск / [] / 1 / 10 000 GUID (порядок и повторы), systemID;
//  • все поля записи, BIO_DESCRIPTOR пропуск / "" / канонический вид (QUJD  RA== → QUJDRA==) / крупный, nil-позиции, пустой массив, отсутствие результата (Absent), nil результата (bad_receipt),
//    запись неверной формы (лишнее поле, нет PERSON_ID, недопустимый base64, неизвестный xsi:type) — xml_invalid без усечённого ответа;
//  • без сети. Страницы, бюджеты и кадр — operations-bio-paging.test.ts; отказы транспорта, утечки и ссылки сеанса — operations-bio-transport.test.ts.
import assert from 'node:assert/strict';
import test from 'node:test';
import { REGISTRY } from '../src/registry.ts';
import { bodiesOf, callOnceFrame as callOnce, nilElement, s1Posts, wrap } from './helpers/op-kit.ts';
import { G, bioArray, bioArrayData, bioData, bioFields, bioXml } from './helpers/bio-kit.ts';
import type { FieldEntry } from './helpers/expected-xml.ts';
import type { CycleFrame } from './helpers/op-cycles.ts';

/** Запись BioIdentifier в data: поля, которые читают проверки. */
type BioRecord = { readonly SYSTEM_ID: string; readonly BIO_ID: string; readonly BIO_DESCRIPTOR: string };
/** Служебные сведения ответа: `dataState` в общем типе кадра не описан. */
type McpInfo = NonNullable<CycleFrame['structuredContent']['mcp']> & { readonly dataState?: string };

const VERSIONS = ['1.1', '1.2'] as const;
const PERSON = G(0xa1);
// `as`: data чтения — массив записей BioIdentifier (nil-позиции отдельно не читаются); служебные сведения дополняются полем dataState. `!`: `error` читается только там, где по замыслу теста ответ — отказ ядра
const data = (frame: CycleFrame) => frame.structuredContent.data as BioRecord[];
const mcp = (frame: CycleFrame) => frame.structuredContent.mcp as McpInfo;
const errorOf = (frame: CycleFrame) => frame.structuredContent.error!;
/** Три чтения: аргументы и ожидаемые поля запроса (после sessionID). */
const READS = [
  { name: 'GetPersonBioIdentifiers', args: { personID: PERSON }, fields: [['personID', PERSON]] },
  { name: 'GetAllBioIdentifiers', args: { systemID: 'SYS-1' }, fields: [['systemID', 'SYS-1']] },
  { name: 'GetMultipleBioIdentifiers', args: { personIDs: [PERSON, G(0xa2)], systemID: 'SYS-1' }, fields: [['personIDs', [['guid', PERSON], ['guid', G(0xa2)]]], ['systemID', 'SYS-1']] },
] as const;

// ───────────── ─────────────

test('три чтения: точный POST внутреннего цикла в обеих версиях SOAP; запись BioIdentifier — все пять полей под WSDL-именами, BIO_DESCRIPTOR канонический (QUJD  RA== → QUJDRA==), пропущенные поля без ключей, nil-позиция null', async () => {
  const full = bioFields({ BIO_DESCRIPTOR: 'QUJD  RA==' });
  const sparse = bioFields({ SYSTEM_ID: undefined, BIO_ID: undefined, BIO_DESCRIPTOR: undefined });
  const empty = bioFields({ SYSTEM_ID: '', BIO_ID: '', BIO_DESCRIPTOR: '' });
  for (const op of READS) for (const version of VERSIONS) {
    const { run, frame } = await callOnce({ name: op.name, args: op.args, version, contents: bioArray(op.name, [full, sparse, null, empty]) });
    assert.equal(run.code, 0, op.name);
    assert.equal(frame.isError, undefined, `${op.name} SOAP ${version}`);
    assert.deepEqual(data(frame), bioArrayData([full, sparse, null, empty]), `${op.name}: все поля записей, nil-позиция`);
    assert.deepEqual(data(frame)[0], { IDENTIFIER_ID: G(0x11), PERSON_ID: PERSON, SYSTEM_ID: 'SYS-1', BIO_ID: 'BIO-1', BIO_DESCRIPTOR: 'QUJDRA==' }, 'литерал: канонический вид');
    // `!`: индексы записей — в пределах четырёх позиций ответа; иначе TypeError, как и раньше
    assert.equal(Object.hasOwn(data(frame)[1]!, 'BIO_DESCRIPTOR') || Object.hasOwn(data(frame)[1]!, 'SYSTEM_ID') || Object.hasOwn(data(frame)[1]!, 'BIO_ID'), false, 'пропуск поля ≠ пустая строка');
    assert.deepEqual([data(frame)[3]!.SYSTEM_ID, data(frame)[3]!.BIO_ID, data(frame)[3]!.BIO_DESCRIPTOR], ['', '', ''], 'пустое значение отличается от отсутствующего');
    assert.deepEqual(bodiesOf(run), s1Posts(version, op.name, op.fields), `${op.name} SOAP ${version}: три POST точно`);
    assert.equal(frame.content[0].text, JSON.stringify(frame.structuredContent), 'content — полная копия structuredContent');
  }
});

test('BIO_DESCRIPTOR в ответе: пустое (<BIO_DESCRIPTOR/>), 1, 2, 3 байта (паддинг), с пробелами и переводами строк внутри, 20 КиБ — каноническая форма Buffer, пустое ≠ пропуск; нулевые GUID — обычные значения', async () => {
  const bytes = (n: number) => Array.from({ length: n }, (_, i) => (i * 7 + 1) % 256);
  const lexicals = ['', Buffer.from(bytes(1)).toString('base64'), Buffer.from(bytes(2)).toString('base64'), Buffer.from(bytes(3)).toString('base64'), 'QU\tJD\r\nRA==', ' QUJD ', Buffer.alloc(20 * 1024, 0xcd).toString('base64')];
  const specs = lexicals.map((BIO_DESCRIPTOR) => bioFields({ BIO_DESCRIPTOR, IDENTIFIER_ID: '00000000-0000-0000-0000-000000000000' }));
  const { frame } = await callOnce({ name: 'GetAllBioIdentifiers', args: {}, contents: bioArray('GetAllBioIdentifiers', specs) });
  assert.equal(frame.isError, undefined);
  assert.deepEqual(data(frame), bioArrayData(specs));
  assert.deepEqual(data(frame).map((record) => record.BIO_DESCRIPTOR.length), [0, 4, 4, 4, 8, 4, Math.ceil((20 * 1024) / 3) * 4]);
});

// ───────────── пусто, Absent, nil, форма ─────────────

test('пустой массив, отсутствие результата и xsi:nil результата — три разных исхода (пусто / Absent без data и без isError / bad_receipt); запись из одного nil — [null]', async () => {
  for (const { name, args } of READS) {
    const empty = (await callOnce({ name, args, contents: `<${name}Result/>` })).frame;
    assert.equal(empty.isError, undefined, name);
    assert.deepEqual(data(empty), [], `${name}: пустой контейнер — []`);
    const absent = (await callOnce({ name, args, contents: '' })).frame;
    assert.equal(absent.isError, undefined, `${name}: отсутствие результата у чтения — не ошибка`);
    assert.deepEqual(['data' in absent.structuredContent, mcp(absent).dataState], [false, 'absent'], `${name}: data нет (не [] и не null)`);
    const nil = (await callOnce({ name, args, contents: nilElement(`${name}Result`) })).frame;
    assert.deepEqual([nil.isError, errorOf(nil).code], [true, 'bad_receipt'], `${name}: xsi:nil на не-nillable результате — ошибка квитанции`);
    const onlyNil = (await callOnce({ name, args, contents: bioArray(name, [null]) })).frame;
    assert.deepEqual(data(onlyNil), [null], `${name}: nil-позиция сохраняется`);
  }
});

test('запись неверной формы (неизвестное поле, нет обязательного PERSON_ID или IDENTIFIER_ID, недопустимый base64, чужой порядок полей, неизвестный xsi:type, чужой элемент массива) — xml_invalid, без data и без усечённого ответа', async () => {
  const f = bioFields();
  const swapped = [f[1]!, f[0]!, f[2]!, f[3]!, f[4]!];   // `!`: bioFields() возвращает пять полей записи
  const broken = [
    bioArray('X', [[...f, ['EXTRA', '1']]]), bioArray('X', [f.filter(([key]) => key !== 'PERSON_ID')]), bioArray('X', [f.filter(([key]) => key !== 'IDENTIFIER_ID')]),
    bioArray('X', [bioFields({ BIO_DESCRIPTOR: 'QUJDRA=' })]), bioArray('X', [bioFields({ BIO_DESCRIPTOR: 'QU-D' })]), bioArray('X', [bioFields({ BIO_DESCRIPTOR: 'QUJDRB==' })]),
    bioArray('X', [swapped]), wrap('XResult', bioXml('BioIdentifier', f, 'НетТакогоТипа')), wrap('XResult', bioXml('Чужой', f)), bioArray('X', [bioFields({ PERSON_ID: 'не-guid' })]),
  ];
  for (const { name, args } of READS) for (const text of broken) {
    const { frame } = await callOnce({ name, args, contents: text.replaceAll('XResult', `${name}Result`) });
    assert.deepEqual([frame.isError, errorOf(frame).code, 'data' in frame.structuredContent], [true, 'xml_invalid', false], `${name}: ${text.slice(0, 80)}`);
  }
});

// ───────────── вход ─────────────

test('GetPersonBioIdentifiers: нулевой и ненулевой GUID, регистр сохраняется; ровно три POST и ни одного лишнего чтения', async () => {
  for (const personID of [G(0), PERSON, 'AABBCCDD-0E0F-4A0B-8C0D-0E0F0A0B0C0D']) for (const version of VERSIONS) {
    const { run } = await callOnce({ name: 'GetPersonBioIdentifiers', args: { personID }, version, contents: bioArray('GetPersonBioIdentifiers', []) });
    assert.deepEqual(bodiesOf(run), s1Posts(version, 'GetPersonBioIdentifiers', [['personID', personID]]));
  }
});

test('GetAllBioIdentifiers: systemID пропущен / "" / пробелы / юникод — разные точные XML обеих версий (пропуск ≠ ""), смысл пропуска MCP не навязывает', async () => {
  const cases: readonly (readonly [args: Record<string, string>, fields: readonly FieldEntry[]])[] = [[{}, []], [{ systemID: '' }, [['systemID', '']]], [{ systemID: '  ' }, [['systemID', '  ']]], [{ systemID: 'SYS-1' }, [['systemID', 'SYS-1']]], [{ systemID: '<&>Ж😀' }, [['systemID', '<&>Ж😀']]]];
  const seen = new Set();
  for (const [args, fields] of cases) for (const version of VERSIONS) {
    const { run } = await callOnce({ name: 'GetAllBioIdentifiers', args, version, contents: bioArray('GetAllBioIdentifiers', []) });
    assert.deepEqual(bodiesOf(run), s1Posts(version, 'GetAllBioIdentifiers', fields), `SOAP ${version}: ${JSON.stringify(args)}`);
    seen.add(bodiesOf(run)[1]);
  }
  assert.equal(seen.size, cases.length * 2);
});

test('GetMultipleBioIdentifiers: personIDs пропущен / [] / 1 / дубликаты и порядок сохраняются / 10 000 GUID; systemID пропущен / "" / значение — разные точные XML (порядок полей WSDL: personIDs, systemID)', async () => {
  const dup = [G(3), G(1), G(3), G(2)];
  const many = Array.from({ length: 10_000 }, (_, i) => G(i % 977));
  const list = (ids: readonly string[]): FieldEntry => ['personIDs', ids.map((id): FieldEntry => ['guid', id])];
  const cases: readonly (readonly [args: Record<string, unknown>, fields: readonly FieldEntry[]])[] = [
    [{}, []], [{ personIDs: [] }, [['personIDs', []]]], [{ personIDs: [PERSON] }, [list([PERSON])]], [{ personIDs: dup, systemID: '' }, [list(dup), ['systemID', '']]],
    [{ systemID: 'SYS-1' }, [['systemID', 'SYS-1']]], [{ personIDs: many, systemID: 'SYS-1' }, [list(many), ['systemID', 'SYS-1']]], [{ personIDs: [G(0), 'AABBCCDD-0E0F-4A0B-8C0D-0E0F0A0B0C0D'] }, [list([G(0), 'AABBCCDD-0E0F-4A0B-8C0D-0E0F0A0B0C0D'])]],
  ];
  const seen = new Set();
  for (const [args, fields] of cases) for (const version of VERSIONS) {
    const { run, frame } = await callOnce({ name: 'GetMultipleBioIdentifiers', args, version, contents: bioArray('GetMultipleBioIdentifiers', []) });
    assert.equal(frame.isError, undefined, JSON.stringify(args).slice(0, 60));
    assert.deepEqual(bodiesOf(run), s1Posts(version, 'GetMultipleBioIdentifiers', fields), `SOAP ${version}: ${JSON.stringify(args).slice(0, 60)}`);
    assert.equal(run.posts.length, 3, 'массив не разбивается на несколько вызовов');
    seen.add(bodiesOf(run)[1]);
  }
  assert.equal(seen.size, cases.length * 2, 'пропуск, [] и значения — разные тела');
});

const BAD: readonly (readonly [name: string, args: unknown])[] = [
  ['GetPersonBioIdentifiers', {}], ['GetPersonBioIdentifiers', { personID: 'zzz' }], ['GetPersonBioIdentifiers', { personID: null }], ['GetPersonBioIdentifiers', { personID: PERSON, лишний: 1 }], ['GetPersonBioIdentifiers', { sessionRef: 'чужая', personID: PERSON }],
  ['GetAllBioIdentifiers', { systemID: null }], ['GetAllBioIdentifiers', { systemID: 5 }], ['GetAllBioIdentifiers', { лишний: 1 }], ['GetAllBioIdentifiers', { sessionRef: 'чужая' }],
  ['GetMultipleBioIdentifiers', { personIDs: null }], ['GetMultipleBioIdentifiers', { personIDs: ['не-guid'] }], ['GetMultipleBioIdentifiers', { personIDs: [null] }], ['GetMultipleBioIdentifiers', { personIDs: PERSON }],
  ['GetMultipleBioIdentifiers', { personIDs: [5] }], ['GetMultipleBioIdentifiers', { systemID: null }], ['GetMultipleBioIdentifiers', { лишний: 1 }], ['GetMultipleBioIdentifiers', { sessionRef: 'чужая' }],
];

test('неверные аргументы трёх чтений (GUID, nil у не-nillable, не массив, чужие поля, чужая ссылка): отказ до сети — код, ноль POST и ноль TCP', async () => {
  for (const [name, args] of BAD) {
    const { run, frame } = await callOnce({ name, args, replies: [] });
    const text = `${name} ${JSON.stringify(args)}`;
    assert.equal(frame.isError, true, text);
    assert.ok(['invalid_arguments', 'ref_invalid'].includes(errorOf(frame).code), `${text}: ${errorOf(frame).code}`);
    assert.deepEqual([run.counters.tcp, run.counters.posts], [0, 0], `${text}: сеть не использовалась`);
  }
});

test('чтения объявлены честно: risk read, effect read, changesData false, readOnlyHint=true и idempotentHint=true, paging local; описание ≤400 символов и предупреждает о биометрии в истории хоста; метки biometrics', () => {
  for (const { name } of READS) {
    const entry = REGISTRY.find((item) => item.name === name)!.operation!;   // `!`: имя операции взято из реестра, у записи есть operation
    assert.deepEqual([entry.risk, entry.effect, entry.changesData, entry.sessionClass, entry.resultPolicy, entry.paging], ['read', 'read', false, 'S1', 'value', 'local'], name);
    assert.deepEqual([entry.annotations.readOnlyHint, entry.annotations.idempotentHint, entry.annotations.destructiveHint, entry.annotations.openWorldHint], [true, true, false, true], name);
    assert.ok([...entry.description].length <= 400, `${name}: ${[...entry.description].length}`);
    assert.match(entry.description, /биометри/i, name);
    assert.match(entry.description, /истори\S* чата и журнал\S* хоста/, `${name}: предупреждение об истории чата и журналах хоста`);
    assert.deepEqual([entry.domain, [...entry.data]], ['biometrics', ['biometrics']], name);
  }
});

test('один и тот же ответ с bioXml и ожидаемым data: пара «запись без поля» и «запись с пустой строкой» не склеивается (пропуск ≠ "") на уровне одной записи', async () => {
  const withEmpty = bioFields({ BIO_DESCRIPTOR: '' });
  const withoutField = bioFields({ BIO_DESCRIPTOR: undefined });
  const { frame } = await callOnce({ name: 'GetPersonBioIdentifiers', args: { personID: PERSON }, contents: bioArray('GetPersonBioIdentifiers', [withEmpty, withoutField]) });
  assert.deepEqual(data(frame), [bioData(withEmpty), bioData(withoutField)]);
  assert.equal(Object.hasOwn(data(frame)[0]!, 'BIO_DESCRIPTOR'), true);   // `!`: в ответе две записи
  assert.equal(Object.hasOwn(data(frame)[1]!, 'BIO_DESCRIPTOR'), false);
});
