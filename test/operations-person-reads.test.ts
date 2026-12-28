import assert from 'node:assert/strict';
import test from 'node:test';
import { DECLARATIONS } from '../src/operations/index.ts';
import { REGISTRY } from '../src/registry.ts';
import { CREDENTIALS, S1_ARGV, callOnceFrame as callOnce, closeReply, frameBytesOf, nilElement, openReply, resultOf, rig, runKernel,
  s1Posts, s1Replies, tag, toolCall, withServer, wrap, xmlReply } from './helpers/op-kit.ts';
import { escapeText, fault, request } from './helpers/expected-xml.ts';
import { assertKeyAbsent, assertValueAbsent } from './helpers/leak-detect.ts';
import type { Failure, Json, JsonObject, Warning } from '../contracts/kernel.d.mts';
import type { FieldEntry } from './helpers/expected-xml.ts';
import type { CycleFrame } from './helpers/op-cycles.ts';
import type { FixtureReply } from './helpers/soap-fixture.ts';

const KEY = 'abcdef01-abcd-4abc-8def-abcdef012345';
const ID = '00000000-0000-0000-0000-0000000000AB';
const OTHER = '00000000-0000-0000-0000-0000000000cd';
const GET = 'GetPersonExtraFieldValue';
const LIST = 'GetPersonExtraFieldValues';
const VALIDATE = 'ValidateExtraFieldValue';
const TEXT = ' Синтетика 😀\n<&>\t ';
const PHOTO = 'AQID';
/** Случай чтения: типовые аргументы и вид результата в ответе макета. */
type CaseSpec = readonly [args: Readonly<Record<string, string | number | boolean>>, type: string];
/** Страница выдачи (`mcp.page`) в читаемых полях. */
type PageInfo = { readonly mode: string; readonly total: number; readonly start: number; readonly end: number; readonly complete: boolean; readonly cursor?: string };
/** Выдача вызова: ветви (успех, отказ, ошибка) взаимоисключающи, поэтому `data`, `mcp` и `error` необязательны и читаются через `!` там, где тест ожидает ветвь. */
type Payload<D = unknown> = {
  readonly operation?: string; readonly data?: D; readonly error?: Failure['error'];
  readonly mcp?: { readonly close?: string; readonly dataState?: string; readonly outcome?: string; readonly warnings?: readonly Warning[]; readonly page?: PageInfo };
};
/** Страница выдачи: успешная ветвь с `mcp.page`; форма `data` — по режиму страницы. */
type Paged<D> = { readonly data: D; readonly mcp: { readonly page: PageInfo } };
type InvokeOptions = { args?: unknown; contents?: string; reply?: Exclude<FixtureReply, string>; argv?: readonly string[]; responseBudgetTest?: boolean };
/** Данные страницы: строка base64 (json-bytes) либо срез массива (items). */
type Fragment = string | readonly unknown[];
/** Строка снимка: у ExtraFieldValue читаются TEMPLATE_ID и VALUE; null — пустой элемент. */
type Row = { readonly TEMPLATE_ID: string; readonly VALUE?: unknown; readonly [key: string]: unknown } | null;
const CASES: Readonly<Record<string, CaseSpec>> = {
  FindInBlackList: [{ lastname: '' }, 'Person'],
  FindPeople: [{ firstname: '' }, 'Person'],
  FindPersonByIdentifier: [{ cardCode: '' }, 'derived'],
  FindVehicle: [{ color: '' }, 'Person'],
  FindVisitors: [{ middlename: '' }, 'Person'],
  GetBlackList: [{}, 'Person'],
  GetMultiplePersons: [{}, 'PersonWithPhoto'],
  GetPerson: [{ personID: ID }, 'photo'],
  [GET]: [{ personID: ID, templateID: OTHER }, 'object'],
  [LIST]: [{ personID: OTHER }, 'ExtraFieldValue'],
  GetPersonsChangedAfter: [{ orgID: OTHER, dateFrom: '2026-09-01T10:20:30+03:00', includeSubOrg: false }, 'Person'],
  PersonSearch: [{ fieldID: OTHER, relation: -2147483648 }, 'Person'],
  [VALIDATE]: [{}, 'base'],
};

const XSI = 'xmlns:i="http://www.w3.org/2001/XMLSchema-instance"';
const typed = (tagName: string, type: string, text: string) => `<${tagName} ${XSI} xmlns:x="http://www.w3.org/2001/XMLSchema" i:type="x:${type}">${escapeText(text)}</${tagName}>`;
const person = (text: string) => ({ ID, FIRST_NAME: text, LAST_NAME: '', MIDDLE_NAME: ' ', TAB_NUM: '0', ORG_ID: OTHER, SUBJECT_TYPE: -7 });
const fields = (data: Readonly<Record<string, unknown>>) => Object.entries(data).map(([field, value]) => tag(field, escapeText(String(value)))).join('');

function dataAndXml(name: string, text: string): readonly [expected: Json, xml: string] {
  const type = CASES[name]![1];   // `!`: имена CASES заданы таблицей
  const personData = person(text);
  const personPhoto = { ...personData, PHOTO };
  const data = { TEMPLATE_ID: ID, VALUE: { type: 'xs:string', lexical: text } };
  if (type === 'base') return [{ Result: 0, ErrorMessage: text }, tag('Result', 0) + tag('ErrorMessage', escapeText(text))];
  if (type === 'object') return [{ Result: 0, Value: { type: 'xs:string', lexical: text } }, tag('Result', 0) + typed('Value', 'string', text)];
  if (type === 'ExtraFieldValue') return [[data, null, { TEMPLATE_ID: OTHER }], wrap(type, tag('TEMPLATE_ID', ID) + typed('VALUE', 'string', text))
    + nilElement(type) + wrap(type, tag('TEMPLATE_ID', OTHER))];
  if (type === 'derived') return [{ $type: 'PersonWithPhoto', ...personPhoto }, fields(personPhoto)];
  if (type === 'photo') return [personPhoto, fields(personPhoto)];
  const row = type === 'PersonWithPhoto' ? personPhoto : personData;
  return [[row, null, row], wrap(type, fields(row)) + nilElement(type) + wrap(type, fields(row))];
}

function contentsOf(name: string, xml: string) {
  return CASES[name]![1] === 'derived'
    ? `<${name}Result ${XSI} i:type="PersonWithPhoto">${xml}</${name}Result>`
    : wrap(`${name}Result`, xml);
}

const opOf = (name: string) => {
  const operation = REGISTRY.find((entry) => entry.name === name)!.operation;   // `!`: имя взято из реестра
  assert.ok(operation, `${name}: декларация`);
  return operation;
};

function payload<D = unknown>(frame: Pick<CycleFrame, 'content'> & { readonly structuredContent: object }) {
  assert.deepEqual(frame.content.map(({ type }) => type), ['text']);
  assert.deepEqual(JSON.parse(frame.content[0].text), frame.structuredContent);
  return frame.structuredContent as Payload<D>;   // `as`: структурированный результат — запись выдачи; ветви различаются полями
}

async function invoke(name: string, { args = CASES[name]![0], contents = contentsOf(name, dataAndXml(name, TEXT)[1]), reply, argv = [], responseBudgetTest = false }: InvokeOptions = {}) {
  const { run, frame } = await callOnce({ name, args, contents, key: KEY, argv, responseBudgetTest, ...(reply && {
    replies: [openReply('1.1', KEY), reply, closeReply('1.1')],
  }) });
  assert.equal(run.code, 0, run.stderr);
  for (const text of [run.stdout, run.stderr]) {
    assertKeyAbsent(text, name, KEY);
    for (const secret of Object.values(CREDENTIALS)) assertValueAbsent(text, name, secret);
  }
  return { frame, value: payload(frame), run };
}

function assertError(result: Awaited<ReturnType<typeof invoke>>, code: string, count: number, outcome: string | null = null) {
  assert.deepEqual([result.frame.isError, result.value.error!.code, result.value.error!.outcome, 'data' in result.value, result.run.posts.length],
    [true, code, outcome, false, count]);
}

for (const [name, [args, type]] of Object.entries(CASES)) {

  test(`${name}: WSDL — полный результат и точный провод внутреннего сеанса`, async () => {
    assert.deepEqual([opOf(name).effect, opOf(name).sessionClass, opOf(name).paging],
      ['read', 'S1', type === 'base' ? 'none' : 'local']);
    const { frame, value, run } = await invoke(name);
    assert.deepEqual([frame.isError, value], [undefined, { operation: name, data: dataAndXml(name, TEXT)[0], mcp: { close: 'closed' } }]);
    const pairs = Object.entries(args).map(([field, value]): FieldEntry => [field, Array.isArray(value) ? [] : String(value)]);
    assert.deepEqual(run.posts.map(({ text }) => text), s1Posts('1.1', name, pairs, KEY));
  });

  test(`${name}: пропуск, nil, обрыв и неверный аргумент`, async () => {
    const absent = await invoke(name, { contents: '' });
    assert.deepEqual([absent.frame.isError, absent.value.mcp, 'data' in absent.value, absent.run.posts.length],
      [undefined, { close: 'closed', dataState: 'absent' }, false, 3]);
    assertError(await invoke(name, { contents: nilElement(`${name}Result`) }), 'bad_receipt', 3);
    assertError(await invoke(name, { reply: { destroy: true } }), 'transport_failed', 3);
    assertError(await invoke(name, { args: { ...args, sessionID: KEY } }), 'invalid_arguments', 0);
  });

  test(`${name}: отражение и настоящий SOAP Fault не возвращают реквизиты`, async () => {
    const upperKey = KEY.toUpperCase();
    assert.notEqual(upperKey, KEY);
    assert.throws(() => assertKeyAbsent(upperKey, name, KEY));
    for (const marker of [upperKey, ...Object.values(CREDENTIALS)]) {
      const contents = contentsOf(name, dataAndXml(name, marker)[1]);
      assert.ok(contents.includes(marker));
      const result = await invoke(name, { contents });
      if (type === 'base') {
        assert.deepEqual([result.frame.isError, result.value.data, result.value.mcp!.warnings!.map(({ code }) => code), result.run.posts.length],
          [undefined, { Result: 0 }, ['service_message_omitted'], 3]);
      } else {
        assertError(result, 'unsafe_output', 3);
      }
    }
    const body = fault({ text: upperKey, detail: `${CREDENTIALS.username} ${CREDENTIALS.password}` });
    for (const marker of [upperKey, ...Object.values(CREDENTIALS)]) assert.ok(body.includes(marker));
    assertError(await invoke(name, { reply: { status: 500, body } }), 'soap_fault', 3);
  });

  test(`${name}: ссылка даёт один POST; неверная и истёкшая не запускают внутренний вход`, async () => {
    const operation = opOf(name);
    const xml = contentsOf(name, dataAndXml(name, TEXT)[1]);
    const kit = rig({ replies: [xmlReply(name, xml)] });
    const sessionRef = kit.openRef(KEY);
    const foreign = rig({ replies: [] }).openRef();
    assert.equal(payload(await kit.run(operation, { ...args, sessionRef: foreign })).error!.code, 'ref_invalid');
    assert.equal(kit.calls.length, 0);
    assert.deepEqual(payload(await kit.run(operation, { ...args, sessionRef })).data, dataAndXml(name, TEXT)[0]);
    const pairs = Object.entries(args).map(([field, value]): FieldEntry => [field, Array.isArray(value) ? [] : String(value)]);
    assert.equal(new TextDecoder().decode(kit.calls[0]!.request.body), request({ method: name, fields: [['sessionID', KEY], ...pairs] }));
    kit.clock.advance(kit.budgets['ref-ttl'] * 1000 + 1);
    assert.equal(payload(await kit.run(operation, { ...args, sessionRef })).error!.code, 'ref_expired');
    assert.equal(kit.calls.length, 1);
  });
}

const EMPTY_BOUNDS = { fieldID: OTHER, relation: 2147483647 };
const ARRAY_IDS = Array.from({ length: 503 }, (_, index) => index % 2 === 0 ? OTHER : ID);
const ACCEPTED_ONLY: Readonly<Record<string, readonly [args: JsonObject, pairs: readonly FieldEntry[]]>> = {
  FindInBlackList: [{}, []],
  FindPeople: [{}, []],
  FindPersonByIdentifier: [{ cardCode: ' bc:synthetic ' }, [['cardCode', ' bc:synthetic ']]],
  FindVehicle: [{}, []],
  FindVisitors: [{}, []],
  GetMultiplePersons: [{ personIDs: ARRAY_IDS }, [['personIDs', ARRAY_IDS.map((id): FieldEntry => ['guid', id])]]],
  GetPersonsChangedAfter: [{ ...CASES.GetPersonsChangedAfter![0], dateFrom: ` \t${CASES.GetPersonsChangedAfter![0].dateFrom} ` },
    [['orgID', OTHER], ['dateFrom', CASES.GetPersonsChangedAfter![0].dateFrom], ['includeSubOrg', 'false']]],
  PersonSearch: [{ ...EMPTY_BOUNDS, value1: { lexical: '' } }, [['fieldID', OTHER], ['relation', '2147483647'], ['value1', '']]],
  [VALIDATE]: [{ value: { TEMPLATE_ID: ID, VALUE: { lexical: '' } } }, [['value', [['TEMPLATE_ID', ID], ['VALUE', '']]]]],
};

for (const [name, [args, pairs]] of Object.entries(ACCEPTED_ONLY)) {
  test(`${name}: WSDL допускает вход — один целевой POST`, async () => {
    const kit = rig({ replies: [xmlReply(name, '')] });
    const frame = await kit.run(opOf(name), { ...args, sessionRef: kit.openRef(KEY) });
    assert.deepEqual([frame.isError, payload(frame).mcp, kit.calls.length], [undefined, { dataState: 'absent' }, 1]);
    assert.equal(new TextDecoder().decode(kit.calls[0]!.request.body), request({ method: name, fields: [['sessionID', KEY], ...pairs] }));
  });
}

for (const [name, args, pairs, invalid] of [
  ['GetMultiplePersons', { personIDs: [] }, [['personIDs', []]], { personIDs: [null] }],
  ['FindPersonByIdentifier', {}, [], { cardCode: null }],
  ['FindPeople', { lastname: '' }, [['lastname', '']], { lastname: null }],
  [VALIDATE, { value: { TEMPLATE_ID: ID } }, [['value', [['TEMPLATE_ID', ID]]]], { value: { TEMPLATE_ID: ID, VALUE: null } }],
  ['PersonSearch', EMPTY_BOUNDS, [['fieldID', OTHER], ['relation', '2147483647']], { ...EMPTY_BOUNDS, value1: null }],
] as const) {
  test(`${name}: пропуск, пустое значение и недопустимый nil не смешиваются`, async () => {
    const success = await invoke(name, { args, contents: '' });
    assert.equal(success.frame.isError, undefined);
    assert.deepEqual(success.run.posts.map(({ text }) => text), s1Posts('1.1', name, pairs, KEY));
    assertError(await invoke(name, { args: invalid, contents: '' }), 'invalid_arguments', 0);
  });
}

for (const name of ['GetPerson', 'GetMultiplePersons']) {
  test(`${name}: расхождение ID даёт предупреждение без данных в тексте, карточка сохраняется`, async () => {
    const args = name === 'GetPerson' ? { personID: OTHER } : { personIDs: [OTHER] };
    const { frame, value } = await invoke(name, { args });
    assert.deepEqual([frame.isError, value.data, value.mcp!.warnings!.map(({ code }) => code)],
      [undefined, dataAndXml(name, TEXT)[0], ['unrequested_person']]);
    for (const id of [ID, OTHER]) assert.ok(!JSON.stringify(value.mcp!.warnings).includes(id));
    const matching = name === 'GetPerson' ? { personID: ID.toLowerCase() } : { personIDs: [ID.toLowerCase()] };
    assert.equal((await invoke(name, { args: matching })).value.mcp!.warnings, undefined);
  });
}

for (const name of [GET, VALIDATE]) {
  test(`${name}: подтверждённый отказ сохраняет точные Result и ErrorMessage`, async () => {
    const contents = wrap(`${name}Result`, tag('Result', ' -007 ') + tag('ErrorMessage', escapeText(TEXT)));
    const { frame, value, run } = await invoke(name, { contents });
    assert.deepEqual([frame.isError, value.data, value.mcp, run.posts.length],
      [true, { Result: -7, ErrorMessage: TEXT }, { close: 'closed', outcome: 'rejected' }, 3]);
  });
}

test('GetPersonExtraFieldValue: отказ с негодным или слишком большим Value сохраняется', async () => {
  for (const [valueXml, warning] of [[nilElement('Value'), 'service_result_omitted'], [tag('Value', 'x'.repeat(12_000)), 'frame_limit']] as const) {
    const contents = wrap(`${GET}Result`, tag('Result', -7) + tag('ErrorMessage', 'Отказ') + valueXml);
    const { frame, value, run } = await invoke(GET, { responseBudgetTest: true, contents, argv: ['--max-frame-bytes=4096'] });
    assert.deepEqual([frame.isError, value.data, value.mcp!.outcome, value.mcp!.warnings!.map(({ code }) => code), run.posts.length],
      [true, { Result: -7, ErrorMessage: 'Отказ' }, 'rejected', [warning], 3]);
    assert.equal(value.mcp!.page, undefined);
  }
});

test('ObjectResult: крупный успешный результат собирается по json-bytes, продолжение и повтор без POST', async () => {
  const lexical = TEXT.repeat(1700);
  const contents = wrap(`${GET}Result`, tag('Result', 0) + tag('ErrorMessage', 'Синтетика') + tag('Value', escapeText(lexical)));
  const maxBytes = 8192;
  const run = await withServer({ responseBudgetTest: true, argv: [...S1_ARGV, `--allow-rule=name:${GET}`, `--max-frame-bytes=${maxBytes}`],
    replies: s1Replies('1.1', GET, contents, KEY) }, async ({ call }) => {
    let response = await call(GET, CASES[GET]![0]);
    const fragments = [];
    let start = 0;
    for (let count = 0; count < 64; count += 1) {
      assert.equal(response.result!.isError, undefined);   // `!`: на каждый вызов приходит ответ с result
      assert.ok(response.bytes <= maxBytes);
      const { operation, data, mcp } = payload<string>(response.result as CycleFrame);   // `as`: result ответа tools/call имеет форму кадра результата
      assert.equal(operation, GET);
      assert.equal(mcp!.outcome, undefined);
      assert.deepEqual([mcp!.page!.mode, mcp!.page!.start], ['json-bytes', start]);
      const part = Buffer.from(data!, 'base64');
      fragments.push(part);
      start += part.length;
      assert.equal(mcp!.page!.end, start);
      if (mcp!.page!.complete) {
        assert.deepEqual([mcp!.page!.cursor, mcp!.page!.total], [undefined, start]);
        assert.ok(fragments.length > 1);
        return JSON.parse(Buffer.concat(fragments).toString('utf8'));
      }
      const cursorArgs = { mcpCursor: mcp!.page!.cursor };
      response = await call(GET, cursorArgs);
      assert.deepEqual((await call(GET, cursorArgs)).result, response.result);
    }
    assert.fail('локальный снимок ObjectResult не дочитан');
  });
  assert.deepEqual([run.code, run.posts.length, run.value], [0, 3, { Result: 0, ErrorMessage: 'Синтетика', Value: { lexical } }]);
});

function binaryReply(name: string, type: string, lexical: string, result = 0) {
  if (name === GET) return wrap(`${name}Result`, tag('Result', result) + typed('Value', type, lexical));
  return wrap(`${name}Result`, wrap('ExtraFieldValue', tag('TEMPLATE_ID', OTHER))
    + wrap('ExtraFieldValue', tag('TEMPLATE_ID', ID) + typed('VALUE', type, lexical)));
}

for (const name of [GET, LIST]) {
  for (const type of ['base64Binary', 'hexBinary']) {
    test(`${name}: ${type}, UTF-8/UTF-16LE/BE, смещения 0–3, безопасный контроль`, async () => {
      const upperKey = KEY.toUpperCase();
      assert.notEqual(upperKey, KEY);
      for (const encoding of ['utf8', 'utf16le', 'utf16be'] as const) {
        const encode = (text: string) => encoding === 'utf16be' ? Buffer.from(text, 'utf16le').swap16() : Buffer.from(text, encoding);
        const lex = (bytes: Buffer) => bytes.toString(type === 'base64Binary' ? 'base64' : 'hex');
        for (const offset of [0, 1, 2, 3]) {
          for (const marker of [upperKey, upperKey.replaceAll('-', ''), ...Object.values(CREDENTIALS)]) {
            const bytes = Buffer.concat([Buffer.alloc(offset, 0x51), encode(`!=${marker}=!`), Buffer.from([0x52])]);
            assert.ok(bytes.includes(encode(marker)));
            const lexical = lex(bytes);
            const contents = binaryReply(name, type, lexical);
            assert.ok(contents.includes(lexical));
            const reflected = await invoke(name, { contents, argv: ['--credential-reflection=substring'] });
            assertError(reflected, 'unsafe_output', 3);
            for (const text of [reflected.run.stdout, reflected.run.stderr]) assertValueAbsent(text, name, lexical);
          }
          const lexical = lex(Buffer.concat([Buffer.alloc(offset, 0x51), encode('!=synthetic binary control=!')]));
          const safe = await invoke(name, { contents: binaryReply(name, type, lexical) });
          const entry = { type: `xs:${type}`, lexical };
          assert.deepEqual([safe.frame.isError, safe.value.data, safe.run.posts.length], [undefined,
            name === GET ? { Result: 0, Value: entry } : [{ TEMPLATE_ID: OTHER }, { TEMPLATE_ID: ID, VALUE: entry }], 3]);
        }
      }
    });
  }
}

test('GetPersonExtraFieldValue: отражённый Value при отказе не выдаётся ни в одной копии', async () => {
  const contents = binaryReply(GET, 'hexBinary', Buffer.from(KEY.toUpperCase(), 'utf16le').toString('hex'), -7);
  const refused = await invoke(GET, { contents });
  assertError(refused, 'unsafe_output', 3, 'rejected');
  assert.equal(refused.value.mcp, undefined);
});

test('GetPersonExtraFieldValues: ключ во вложенном двоичном листе в конце массива закрывает выдачу первой страницы', async () => {
  const lexical = Buffer.from(KEY.toUpperCase(), 'utf16le').toString('base64');
  const leaf = typed('binary', 'base64Binary', lexical);
  const safeRow = wrap('ExtraFieldValue', tag('TEMPLATE_ID', OTHER) + tag('VALUE', 'synthetic'.repeat(20)));
  const last = wrap('ExtraFieldValue', tag('TEMPLATE_ID', ID) + wrap('VALUE', leaf));
  const contents = wrap(`${LIST}Result`, safeRow.repeat(503) + last);
  assert.ok(contents.includes(lexical));
  const refused = await invoke(LIST, { responseBudgetTest: true, contents, argv: ['--max-frame-bytes=8192'] });
  assertError(refused, 'unsafe_output', 3);
  assertValueAbsent(refused.run.stdout, LIST, lexical);
  assertValueAbsent(refused.run.stderr, LIST, lexical);
  const safe = await invoke(LIST, { contents: wrap(`${LIST}Result`, safeRow.repeat(503) + last.replace(lexical, 'AQID')),
    responseBudgetTest: true, argv: ['--max-frame-bytes=8192'] });
  assert.deepEqual([safe.frame.isError, safe.value.mcp!.page!.mode, safe.value.mcp!.page!.total, safe.run.posts.length], [undefined, 'items', 504, 3]);
});

test('Дополнительные поля: пустая лексика и отсутствие различаются; whitespace у производного типа', async () => {
  const object = (xml: string) => wrap(`${GET}Result`, tag('Result', 0) + xml);
  assert.deepEqual((await invoke(GET, { contents: object('') })).value.data, { Result: 0 });
  assert.deepEqual((await invoke(GET, { contents: object(tag('Value', '')) })).value.data, { Result: 0, Value: { lexical: '' } });
  assert.deepEqual((await invoke(GET, { contents: object(typed('Value', 'token', '\t  X \n Y ')) })).value.data,
    { Result: 0, Value: { type: 'xs:token', lexical: '\t  X \n Y ' } });
  assertError(await invoke(GET, { contents: object(nilElement('Value')) }), 'xml_invalid', 3);
  const contents = wrap(`${LIST}Result`, wrap('ExtraFieldValue', tag('TEMPLATE_ID', ID) + tag('VALUE', ''))
    + wrap('ExtraFieldValue', tag('TEMPLATE_ID', OTHER)));
  assert.deepEqual((await invoke(LIST, { contents })).value.data, [{ TEMPLATE_ID: ID, VALUE: { lexical: '' } }, { TEMPLATE_ID: OTHER }]);
});

for (const [name, [args, type]] of Object.entries(CASES)) {
  if (!['Person', 'PersonWithPhoto', 'ExtraFieldValue', 'derived', 'photo'].includes(type)) continue;
  test(`${name}: снимок, точная сборка, граница кадра, повтор без POST`, async () => {
    const single = ['derived', 'photo'].includes(type);
    const photo = Buffer.alloc(20_003, 0x72).toString('base64');
    const [smallData, smallXml] = dataAndXml(name, TEXT);
    // `as`: у single данные — запись с фото, иначе список строк снимка; ниже data читается как список только в ветви не-single.
    const data = (single ? { ...(smallData as JsonObject), PHOTO: photo } : Array.from({ length: 503 }, (_, index) => (smallData as readonly Row[])[index % (smallData as readonly Row[]).length])) as readonly Row[];
    const xml = single ? smallXml.replace(PHOTO, photo) : Array.from({ length: 503 }, (_, index) => {
      if (data[index] === null) return nilElement(type);
      if (type !== 'ExtraFieldValue') return wrap(type, fields(data[index]!));   // `!`: индекс в пределах 503 строк, null отсеян выше
      return wrap(type, tag('TEMPLATE_ID', data[index]!.TEMPLATE_ID) + (data[index]!.VALUE ? typed('VALUE', 'string', TEXT) : ''));
    }).join('');
    const contents = contentsOf(name, xml);
    if (!single) assert.deepEqual((await invoke(name, { contents: wrap(`${name}Result`, '') })).value.data, []);
    const whole = await invoke(name, { contents });
    assert.deepEqual(whole.value.data, data);
    const exact = frameBytesOf(whole.run);
    const fit = await invoke(name, { responseBudgetTest: true, contents, argv: [`--max-frame-bytes=${exact}`] });
    assert.deepEqual([frameBytesOf(fit.run), fit.value.data, fit.value.mcp!.page], [exact, data, undefined]);
    const under = await invoke(name, { responseBudgetTest: true, contents, argv: [`--max-frame-bytes=${exact - 1}`] });
    assert.equal(under.value.mcp!.page!.mode, single ? 'json-bytes' : 'items');
    const maxBytes = 8192;
    const run = await withServer({ responseBudgetTest: true, argv: [...S1_ARGV, `--allow-rule=name:${name}`, `--max-frame-bytes=${maxBytes}`],
      replies: s1Replies('1.1', name, contents, KEY) }, async ({ call }) => {
      let response = await call(name, args);
      const fragments = [];
      let start = 0;
      for (;;) {
        const { data: fragment, mcp: { page } } = payload<Fragment>(response.result as CycleFrame) as Paged<Fragment>;
        assert.deepEqual([response.result!.isError, page.mode, page.start], [undefined, single ? 'json-bytes' : 'items', start]);
        assert.ok(response.bytes <= maxBytes);
        const part = single ? Buffer.from(fragment as string, 'base64') : fragment;   // `as`: у single страница — строка base64
        fragments.push(part);
        start += part!.length;
        assert.equal(page.end, start);
        if (page.complete) {
          assert.deepEqual([page.cursor, page.total], [undefined, start]);
          break;
        }
        response = await call(name, { mcpCursor: page.cursor });
        assert.deepEqual((await call(name, { mcpCursor: page.cursor })).result, response.result);
      }
      assert.ok(fragments.length > 1);
      return single ? JSON.parse(Buffer.concat(fragments as Buffer[]).toString('utf8')) : fragments.flat();   // `as`: у single фрагменты — Buffer
    });
    assert.deepEqual([run.code, run.posts.length, run.value], [0, 3, data]);
    assertKeyAbsent(run.stderr, name, KEY);
  });
}

test('GetMultiplePersons: крупная отдельная карточка переводит массив на json-bytes, фото восстанавливается полностью', async () => {
  const name = 'GetMultiplePersons';
  const PHOTO_BYTES = Buffer.alloc(20_003, 0x72).toString('base64');
  const row = { ...person(TEXT), PHOTO: PHOTO_BYTES };
  const contents = wrap(`${name}Result`, wrap('PersonWithPhoto', fields(row)) + nilElement('PersonWithPhoto'));
  const run = await withServer({ responseBudgetTest: true, argv: [...S1_ARGV, `--allow-rule=name:${name}`, '--max-frame-bytes=8192'],
    replies: s1Replies('1.1', name, contents, KEY) }, async ({ call }) => {
    let response = await call(name);
    const parts = [];
    for (let count = 0; count < 32; count += 1) {
      const { data, mcp: { page } } = payload<string>(response.result as CycleFrame) as Paged<string>;
      assert.equal(page.mode, 'json-bytes');
      assert.ok(response.bytes <= 8192);
      parts.push(Buffer.from(data, 'base64'));
      if (page.complete) return JSON.parse(Buffer.concat(parts).toString('utf8'));
      response = await call(name, { mcpCursor: page.cursor });
    }
    assert.fail('локальный снимок не дочитан');
  });
  assert.deepEqual([run.code, run.posts.length, run.value], [0, 3, [row, null]]);
});
