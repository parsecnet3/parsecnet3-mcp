import assert from 'node:assert/strict';
import test from 'node:test';
import { REGISTRY } from '../src/registry.ts';
import { el, envelope, fault, NS, request, serialize, XSI } from './helpers/expected-xml.ts';
import { EXPLICIT_SESSION, KEYS, bodiesOf, callOnceFrame as callOnce, closeReply, frameBytesOf, nilElement, openReply, rig, s1Posts, s1Replies, stringResult, xmlReply } from './helpers/op-kit.ts';
import type { Failure, Warning } from '../contracts/kernel.d.mts';
import type { ExpectedNode, FieldEntry } from './helpers/expected-xml.ts';
import type { CycleFrame } from './helpers/op-cycles.ts';

/** Выдача вызова: ветви (успех, отказ, ошибка) читаются поимённо там, где тест их ожидает. */
type Payload = {
  readonly operation: string; readonly data: Readonly<Record<string, unknown>>; readonly error: Failure['error'];
  readonly mcp: { readonly close: string; readonly dataState: string; readonly outcome: string; readonly warnings: readonly Warning[] };
};

const ZERO = '00000000-0000-0000-0000-000000000000';
const ID = 'ABCDEF21-abcd-4123-8def-abcdef012345';
const VALUE = 'abcdef22-abcd-4123-8def-abcdef012345';
const CASES = [
  ['CreateOrgUnit', 'orgUnit', 'PARENT_ID'],
  ['CreatePerson', 'person', 'ORG_ID'],
  ['CreateVehicle', 'person', 'ORG_ID'],
  ['CreateVisitor', 'person', 'ORG_ID'],
] as const;
const bodies = (kit: Pick<ReturnType<typeof rig>, 'calls'>) => kit.calls.map(({ request: call }) => new TextDecoder().decode(call.body));
const valueOf = (result: Pick<CycleFrame, 'content'> & { readonly structuredContent: object }) => {
  const { structuredContent, content } = result;
  assert.deepEqual(JSON.parse(content[0].text), structuredContent);
  return structuredContent as Payload;   // `as`: ветви выдачи различаются полями; тест читает те, что ожидает
};

for (const [name, field, parent] of CASES) {
  const op = () => {
    const operation = REGISTRY.find((entry) => entry.name === name)!.operation;   // `!`: имя взято из таблицы CASES — запись реестра есть
    assert.ok(operation, `${name}: нет декларации`);
    return operation;
  };
  const minimal = { ID, [parent]: ZERO };
  const args = { [field]: minimal };
  const simpleFields: readonly FieldEntry[] = [[field, [['ID', ID], [parent, ZERO]]]];
  const receipt = (extra = {}) => stringResult(name, { result: 0, value: VALUE, ...extra });

  test(`${name}: точный S1-провод, пропуск записи и отличие пустых полей в SOAP 1.1/1.2`, async () => {
    for (const version of ['1.1', '1.2'] as const) {
      const card = field === 'orgUnit'
        ? { PARENT_ID: ID, DESC: '', ID: ZERO, NAME: ' макет&\t\r\n ' }
        : { ORG_ID: ID, TAB_NUM: '0001', ID: ZERO, MIDDLE_NAME: ' ', LAST_NAME: '', FIRST_NAME: ' макет&\t\r\n ' };
      const fields: readonly FieldEntry[] = field === 'orgUnit'
        ? [['ID', ZERO], ['NAME', ' макет&\t\r\n '], ['DESC', ''], ['PARENT_ID', ID]]
        : [['ID', ZERO], ['FIRST_NAME', ' макет&\t\r\n '], ['LAST_NAME', ''], ['MIDDLE_NAME', ' '], ['TAB_NUM', '0001'], ['ORG_ID', ID]];
      for (const [input, wire] of [[{}, []], [{ [field]: card }, [[field, fields]]]] as const) {
        const kit = rig({ version, replies: s1Replies(version, name, receipt({ message: '' })) });
        const result = await kit.run(op(), input);
        assert.deepEqual([result.isError, valueOf(result)], [undefined,
          { operation: name, data: { Result: 0, ErrorMessage: '', Value: VALUE }, mcp: { close: 'closed' } }]);
        assert.deepEqual(bodies(kit), s1Posts(version, name, wire));
      }
    }
  });

  if (field === 'person') {
    test(`${name}: PersonWithPhoto сохраняет последовательность, точный int и различие пропущенного/пустого PHOTO`, async () => {
      // `as`: кортежи образцов — число, фото (или его пропуск) и ожидаемые узлы PHOTO.
      for (const [subject, photo, expectedPhoto] of [
        [-2147483648, undefined, []], [0, '', [el('PHOTO')]], [2147483647, ' Q\tQ==\r\n', [el('PHOTO', {}, 'QQ==')]],
      ] as readonly (readonly [subject: number, photo: string | undefined, expectedPhoto: readonly ExpectedNode[]])[]) {
        const kit = rig({ internalSession: 'deny', replies: [xmlReply(name, receipt())] });
        const card = { $type: 'PersonWithPhoto', ...minimal, SUBJECT_TYPE: subject, ...(photo === undefined ? {} : { PHOTO: photo }) };
        const result = await kit.run(op(), { person: card, sessionRef: kit.openRef() });
        assert.deepEqual([result.isError, valueOf(result)], [undefined,
          { operation: name, data: { Result: 0, Value: VALUE }, mcp: {} }]);
        const expected = el(name, { xmlns: NS }, el('sessionID', {}, EXPLICIT_SESSION),
          el('person', { 'xmlns:i': XSI, 'i:type': 'PersonWithPhoto' },
            el('ID', {}, ID), el('ORG_ID', {}, ZERO), el('SUBJECT_TYPE', {}, String(subject)), ...expectedPhoto));
        assert.deepEqual(bodies(kit), [envelope({ body: serialize(expected) })]);
      }
    });
  }

  test(`${name}: неверная форма карточки, чужие поля, ссылки и запрет внутреннего сеанса — без отправки`, async () => {
    const kit = rig({ replies: [], internalSession: 'deny' });
    const extra = field === 'person' ? [
      { ...minimal, PHOTO: 'QQ==' }, { ...minimal, $type: 'BasePerson' },
      { ...minimal, $type: 'PersonWithPhoto', PHOTO: 'QR==' }, { ...minimal, SUBJECT_TYPE: 2147483648 },
      { ...minimal, SUBJECT_TYPE: '1' }, { ...minimal, FIRST_NAME: null },
    ] : [{ ...minimal, $type: 'BaseOrgUnit' }, { ...minimal, DESC: null }];
    for (const bad of [null, [], {}, { ID }, { [parent]: ZERO }, { ...minimal, ID: 'bad' }, { ...minimal, unexpected: 'fixture' }, ...extra]) {
      const result = await kit.run(op(), { [field]: bad, sessionRef: kit.openRef() });
      assert.deepEqual([result.isError, valueOf(result).error.code, valueOf(result).error.outcome, kit.calls.length],
        [true, 'invalid_arguments', 'not_sent', 0]);
    }
    const foreign = rig({ replies: [] }).openRef();
    for (const [input, code] of [[{ ...args, sessionID: EXPLICIT_SESSION }, 'invalid_arguments'],
      [{ ...args, sessionRef: foreign }, 'ref_invalid'], [args, 'internal_session_denied']] as const) {
      const result = await kit.run(op(), input);
      assert.deepEqual([result.isError, valueOf(result).error.code, valueOf(result).error.outcome, kit.calls.length],
        [true, code, 'not_sent', 0]);
    }
    const allowed = rig({ replies: [xmlReply(name, receipt())], internalSession: 'deny' });
    const sessionRef = allowed.openRef();
    const success = await allowed.run(op(), { ...args, sessionRef });
    assert.deepEqual([success.isError, valueOf(success), allowed.calls.length], [undefined,
      { operation: name, data: { Result: 0, Value: VALUE }, mcp: {} }, 1]);
    allowed.clock.advance(allowed.budgets['ref-ttl'] * 1000 + 1);
    const expired = await allowed.run(op(), { ...args, sessionRef });
    assert.deepEqual([expired.isError, valueOf(expired).error.code, valueOf(expired).error.outcome], [true, 'ref_expired', 'not_sent']);
    assert.deepEqual(bodies(allowed), [request({ method: name, fields: [['sessionID', EXPLICIT_SESSION], ...simpleFields] })]);
  });

  test(`${name}: подтверждённый отказ не теряется из-за Value; GUID квитанции не подменяется`, async () => {
    for (const [contents, isError, data, outcome, warnings] of [
      [receipt({ value: ZERO }), undefined, { Result: 0, Value: ZERO }, undefined, []],
      [receipt({ result: ' +007 ', message: 'синтетический отказ' }), true, { Result: 7, ErrorMessage: 'синтетический отказ', Value: VALUE }, 'rejected', []],
      [receipt({ result: -1, value: 'bad' }), true, { Result: -1 }, 'rejected', ['service_result_omitted']],
      [receipt({ result: -1, value: undefined }), true, { Result: -1 }, 'rejected', ['service_result_omitted']],
    ] as const) {
      const kit = rig({ replies: s1Replies('1.1', name, contents) });
      const result = await kit.run(op(), args);
      const value = valueOf(result);
      assert.deepEqual([result.isError, value.data, value.mcp.outcome, value.mcp.close, (value.mcp.warnings ?? []).map(({ code }) => code)],
        [isError, data, outcome, 'closed', warnings]);
      assert.deepEqual(bodies(kit), s1Posts('1.1', name, simpleFields));
    }
  });

  test(`${name}: отсутствие, неисправная квитанция, невыдаваемый успех и Fault дают точные исходы без повтора`, async () => {
    const absent = rig({ replies: s1Replies('1.1', name, '') });
    const result = await absent.run(op(), args);
    const value = valueOf(result);
    assert.deepEqual([result.isError, value.mcp.outcome, value.mcp.dataState, value.mcp.warnings.map(({ code }) => code), 'data' in value],
      [true, 'unknown', 'absent', ['receipt_absent'], false]);
    assert.deepEqual(bodies(absent), s1Posts('1.1', name, simpleFields));

    for (const [reply, code, outcome] of [
      [xmlReply(name, nilElement(`${name}Result`)), 'bad_receipt', 'unknown'],
      [xmlReply(name, receipt({ result: 'bad' })), 'bad_receipt', 'unknown'],
      [xmlReply(name, receipt({ value: undefined })), 'xml_invalid', 'executed_unreadable'],
      [xmlReply(name, receipt({ value: 'bad' })), 'xml_invalid', 'executed_unreadable'],
      [xmlReply(name, receipt({ value: KEYS.internal.toUpperCase() })), 'unsafe_output', 'executed_unreadable'],
      [{ status: 500, body: fault({ text: 'SYNTHETIC-PERSON-WRITE' }) }, 'soap_fault', 'unknown'],
    ] as const) {
      const kit = rig({ replies: [openReply('1.1', KEYS.internal), reply, closeReply('1.1')] });
      const result = await kit.run(op(), args);
      const value = valueOf(result);
      assert.deepEqual([result.isError, value.error.code, value.error.outcome, value.error.closeState, 'data' in value],
        [true, code, outcome, 'closed', false]);
      assert.ok(!JSON.stringify(result).toLowerCase().includes(KEYS.internal.toLowerCase()));
      assert.deepEqual(bodies(kit), s1Posts('1.1', name, simpleFields));
    }
  });

  test(`${name}: потеря ответа, HTTP без Fault и дедлайн после POST — unknown, без повтора`, async () => {
    const version = '1.1';
    const closeFault = { status: 500, body: fault({ version, text: 'SYNTHETIC-PERSON-WRITE-CLOSE' }) };
    for (const [reply, code, close, closeState, argv] of [
      [{ destroy: true }, 'transport_failed', closeReply(version), 'closed', []],
      [{ status: 503, body: 'SYNTHETIC-PERSON-WRITE-HTTP', contentType: 'text/plain' }, 'http_status', closeFault, 'unconfirmed', []],
      // Штатный флаг только в процессе этого теста; бюджеты проекта не меняются.
      // Срок метода 1 с (не меньше: под нагрузкой запрос метода доходит до макета не мгновенно, а не дошедший запрос не учитывается), ответ запаздывает дольше срока.
      [{ ...xmlReply(name, receipt(), version), delayMs: 2500 }, 'transport_timeout', closeReply(version), 'closed',
        ['--timeout-ms=15000,1000,10000']],
    ] as const) {
      const { run, frame } = await callOnce({ name, args, version, argv,
        replies: [openReply(version, KEYS.internal), reply, close] });
      assert.equal(run.code, 0, code);
      const value = valueOf(frame);
      assert.deepEqual([frame.isError, value.error.code, value.error.phase, value.error.outcome, value.error.closeState, 'data' in value],
        [true, code, 'method', 'unknown', closeState, false]);
      assert.deepEqual(bodiesOf(run), s1Posts(version, name, simpleFields), `${code}: вход, один целевой POST, попытка закрытия`);
      assert.deepEqual([run.counters.posts, run.counters.unexpected], [3, 0], code);
    }
  });
}

test('на байтовой границе кадра опускается только ErrorMessage, а не GuidResult или исход', async () => {
  const name = 'CreateOrgUnit';
  const message = 'С'.repeat(2000); // 4000 байт: укладывается в отдельный предел служебного текста.
  const contents = stringResult(name, { result: -1, message, value: VALUE });
  const whole = await callOnce({ name, contents });
  assert.equal(valueOf(whole.frame).data.ErrorMessage, message);
  const size = frameBytesOf(whole.run);
  assert.ok(size > 4096);
  for (const [limit, keepText] of [[size, true], [size - 1, false]] as const) {
    const { frame, run } = await callOnce({ name, contents, argv: [`--max-frame-bytes=${limit}`] });
    const { data, mcp } = valueOf(frame);
    assert.deepEqual([frame.isError, mcp.outcome, data, (mcp.warnings ?? []).map(({ code }) => code)],
      [true, 'rejected', { Result: -1, Value: VALUE, ...(keepText ? { ErrorMessage: message } : {}) },
        keepText ? [] : ['service_message_omitted']]);
    assert.ok(frameBytesOf(run) <= limit);
    assert.deepEqual(bodiesOf(run), s1Posts('1.1', name, []));
  }
});
