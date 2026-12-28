import assert from 'node:assert/strict';
import test from 'node:test';
import type { JsonObject, ToolResult } from '../contracts/kernel.d.mts';
import type { CycleFrame } from './helpers/op-cycles.ts';
import { ARGS, CASES, DELETED_GUID, GOLDEN, KEY, METHODS, ZERO, assertClean, contentsOf, opOf, payload } from './helpers/dictionary-reads-kit.ts';
import type { CaseName } from './helpers/dictionary-reads-kit.ts';
import type { FixtureReply } from './helpers/soap-fixture.ts';
import { CREDENTIALS, S1_ARGV, callOnceFrame as callOnce, closeReply, nilElement, openReply, resultOf, rig, runKernel, s1Posts, tag, toolCall, wrap, xmlReply } from './helpers/op-kit.ts';
import { fault, request } from './helpers/expected-xml.ts';
import type { FieldEntry } from './helpers/expected-xml.ts';
import { assertKeyAbsent, assertKeyDiagnosticsAbsent } from './helpers/leak-detect.ts';
import { REGISTRY } from '../src/registry.ts';

const REFLECTED_KEY = KEY.toUpperCase();
const WARNING = { code: 'response_id_mismatch', message: 'Идентификатор в ответе службы отличается от запрошенного.' };

/** Ветви выдачи взаимоисключающи (успех — `operation`/`data`/`mcp`, отказ — `error`), поэтому все поля необязательны и читаются через `!` в ожидаемой ветви. */
type Out = CycleFrame['structuredContent'] & { readonly operation?: string };
/** Запись позиции словаря и запись с идентификатором. */
type Row = Exclude<Extract<(typeof CASES)[CaseName], { element: string }>['data'][number], string | null>;
type Identified = { readonly ID: string };

async function invoke(name: CaseName, { args = ARGS[name], contents = contentsOf(name), reply }: { args?: JsonObject; contents?: string; reply?: FixtureReply } = {}) {
  const { run, frame } = await callOnce({ name, args, contents, key: KEY, ...(reply && {
    replies: [openReply('1.1', KEY), reply, closeReply('1.1')],
  }) });
  assert.equal(run.code, 0, run.stderr);
  assertClean(run.stdout, `${name} stdout`);
  assertClean(run.stderr, `${name} stderr`);
  // `as`: кадр `tools/call` — ToolResult (CycleFrame — его узкий вид); ветви выдачи читаются через Out (общая форма всех таких приведений в файле).
  return { frame, value: payload(frame as ToolResult) as Out, posts: run.posts, run };
}

for (const name of METHODS) {
  const args = ARGS[name];
  const { data, element } = CASES[name];

  test(`${name}: WSDL-форма data и точный провод внутреннего сеанса`, async () => {
    const op = opOf(name);
    assert.deepEqual([op.sessionClass, op.effect, op.paging, op.resultPolicy], ['S1', 'read', element ? 'local' : 'none', 'value']);
    const { frame, value, posts } = await invoke(name);
    assert.equal(frame.isError, undefined);
    assert.deepEqual(value, { operation: name, data, mcp: { close: 'closed' } });
    const bodies = s1Posts('1.1', name, Object.entries(args) as FieldEntry[], KEY);   // `as`: аргументы словарных чтений — строки и числа, их принимает FieldValue
    bodies[1] = GOLDEN[name].bodies['1.1'].replace(GOLDEN[name].typedInput.sessionID, KEY);
    assert.deepEqual(posts.map(({ text }) => text), bodies);
  });

  test(`${name}: пропуск, обрыв и действительный SOAP Fault`, async () => {
    const absent = await invoke(name, { contents: '' });
    assert.deepEqual([absent.frame.isError, absent.value, absent.posts.length],
      [undefined, { operation: name, mcp: { dataState: 'absent', close: 'closed' } }, 3]);
    const faultBody = fault({ text: REFLECTED_KEY, detail: `${CREDENTIALS.username} ${CREDENTIALS.password}` });
    for (const marker of [REFLECTED_KEY, ...Object.values(CREDENTIALS)]) assert.ok(faultBody.includes(marker));
    for (const [code, options] of [
      ['transport_failed', { reply: { destroy: true } }],
      ['soap_fault', { reply: { status: 500, body: faultBody } }],
    ] as const) {
      const { frame, value, posts } = await invoke(name, options);
      assert.deepEqual([frame.isError, value.error!.code, value.error!.phase, value.error!.outcome, value.error!.closeState, 'data' in value, posts.length],
        [true, code, 'method', null, 'closed', false, 3]);
    }
  });

  test(`${name}: объявленный тип не принимает BaseResult и недопустимый xsi:nil`, async () => {
    const contents = contentsOf(name);
    const valid = await invoke(name, { contents });
    assert.deepEqual([valid.frame.isError, valid.value.data, valid.posts.length], [undefined, data, 3]);

    const wrongType = wrap(`${name}Result`, tag('Result', -7) + tag('ErrorMessage', 'Отказ') + tag('Value', 'негодно'));
    const first = Array.isArray(data) ? data[0] : data;
    const field = element === 'guid' ? 'guid' : 'ID';
    // `as`: при element 'guid' позиция — строка GUID, иначе запись с ID.
    const originalField = tag(field, field === 'guid' ? first as string : (first as Identified).ID);
    const wrongNil = contents.replace(originalField, nilElement(field));
    assert.notEqual(wrongNil, contents, `в полном ответе должен быть элемент ${field}`);
    for (const [invalidContents, code] of [[wrongType, 'xml_invalid'], [wrongNil, 'xml_invalid'], [nilElement(`${name}Result`), 'bad_receipt']] as const) {
      const result = await invoke(name, { contents: invalidContents });
      assert.deepEqual([result.frame.isError, result.value.error?.code, result.value.error?.phase, result.value.error?.outcome,
        result.value.error?.closeState, 'data' in result.value, result.posts.length], [true, code, 'method', null, 'closed', false, 3]);
    }
    if (element) {
      const empty = await invoke(name, { contents: contentsOf(name, []) });
      assert.deepEqual([empty.frame.isError, empty.value.data, empty.posts.length], [undefined, [], 3]);
    }
  });

  test(`${name}: явная ссылка даёт один POST; недоступная ссылка и неверный аргумент дают ноль POST`, async () => {
    const kit = rig({ replies: [xmlReply(name, contentsOf(name))] });
    const sessionRef = kit.openRef(KEY);
    const alien = rig({ replies: [] }).openRef();
    for (const [bad, code] of [[{ ...args, sessionRef: alien }, 'ref_invalid'], [{ ...args, sessionID: KEY }, 'invalid_arguments']] as const) {
      const frame = await kit.run(opOf(name), bad);
      // `as`: отказ исполнителя — ветвь Failure (общая форма: Out; так же для всех `.error`/`.data` через payload ниже).
      assert.deepEqual([frame.isError, (payload(frame) as Out).error!.code, kit.calls.length], [true, code, 0]);
      assertClean(JSON.stringify(frame), name);
    }
    const frame = await kit.run(opOf(name), { ...args, sessionRef });
    assert.deepEqual([frame.isError, payload(frame)], [undefined, { operation: name, data, mcp: {} }]);
    kit.clock.advance(kit.budgets['ref-ttl'] * 1000 + 1);
    assert.equal((payload(await kit.run(opOf(name), { ...args, sessionRef })) as Out).error!.code, 'ref_expired');
    assert.deepEqual(kit.calls.map(({ request: post }) => new TextDecoder().decode(post.body)),
      [GOLDEN[name].bodies['1.1'].replace(GOLDEN[name].typedInput.sessionID, KEY)]);
    const denied = rig({ internalSession: 'deny', replies: [] });
    assert.equal((payload(await denied.run(opOf(name), args)) as Out).error!.code, 'internal_session_denied');
    assert.equal(denied.calls.length, 0);
  });

  test(`${name}: зарегистрированный ключ и реквизиты не отражаются в выдаче`, async () => {
    assert.notEqual(REFLECTED_KEY, KEY);
    assert.throws(() => assertKeyAbsent(REFLECTED_KEY, name, KEY));
    const markers = element === 'guid' ? [REFLECTED_KEY] : [REFLECTED_KEY, ...Object.values(CREDENTIALS)];
    for (const marker of markers) {
      const first = Array.isArray(data) ? data[0] : data;
      // `as`: вне guid-списка позиция — запись.
      const reflected = element === 'guid' ? [marker] : element ? [{ ...(first as Row), NAME: marker }] : { ...(first as Row), NAME: marker };
      const contents = contentsOf(name, reflected);
      assert.ok(contents.includes(marker));
      const reply = await invoke(name, { contents });
      assert.deepEqual([reply.frame.isError, reply.value.error!.code, reply.value.error!.phase, 'data' in reply.value, reply.posts.length],
        [true, 'unsafe_output', 'deliver', false, 3]);
    }
  });

  test(`${name}: потеря подтверждения закрытия сохраняет результат; отказ входа не отправляет метод`, async () => {
    const lostClose = await callOnce({ name, args, key: KEY,
      replies: [openReply('1.1', KEY), xmlReply(name, contentsOf(name)), { destroy: true }] });
    assert.equal(lostClose.run.code, 0, lostClose.run.stderr);
    assert.deepEqual([lostClose.frame.isError, payload(lostClose.frame as ToolResult), lostClose.run.posts.length],
      [undefined, { operation: name, data, mcp: { close: 'unconfirmed' } }, 3]);
    assertClean(lostClose.run.stdout, name);
    assertClean(lostClose.run.stderr, name);

    const source = wrap('OpenSessionResult', tag('Result', -7) + tag('ErrorMessage', CREDENTIALS.password));
    assert.ok(source.includes(CREDENTIALS.password));
    const refused = await callOnce({ name, args, replies: [xmlReply('OpenSession', source)] });
    assert.equal(refused.run.code, 0, refused.run.stderr);
    const { error } = payload(refused.frame as ToolResult) as Out;
    assert.deepEqual([refused.frame.isError, error!.code, error!.phase, error!.outcome, error!.closeState, refused.run.posts.length],
      [true, 'internal_session_denied', 'open', null, 'not_attempted', 1]);
    assertClean(refused.run.stdout, name);
    assertClean(refused.run.stderr, name);
  });
}

test('GetPersonsDeletedAfter: GUID выдаётся в data; из SOAP Fault не попадает в ответ или stderr', async () => {
  const name = 'GetPersonsDeletedAfter';
  const success = await invoke(name);
  assert.deepEqual([success.frame.isError, success.value.data, success.posts.length], [undefined, [DELETED_GUID, ZERO, DELETED_GUID], 3]);
  assertKeyDiagnosticsAbsent(success, 'диагностика успешного чтения', DELETED_GUID);

  const body = fault({ text: `Отказ для ${DELETED_GUID}`, detail: `Субъект ${DELETED_GUID}` });
  assert.equal(body.split(DELETED_GUID).length - 1, 2, 'GUID присутствует в причине и деталях исходного Fault');
  const refused = await invoke(name, { reply: { status: 500, body } });
  const { error } = refused.value;
  assert.deepEqual([refused.frame.isError, error!.code, error!.phase, error!.outcome, error!.closeState, 'data' in refused.value, refused.posts.length],
    [true, 'soap_fault', 'method', null, 'closed', false, 3]);
  assertKeyAbsent(JSON.stringify(refused.frame), 'обе копии ответа на Fault', DELETED_GUID);
  assertKeyDiagnosticsAbsent(refused, 'диагностика после Fault', DELETED_GUID);
});

for (const [name, arg] of [['GetTerritory', 'territoryID'], ['GetOrgUnit', 'orgUnitID']] as const) {
  test(`${name}: несовпадение ID предупреждает без подмены ответа; регистр GUID не считается расхождением`, async () => {
    const changed = await invoke(name, { args: { [arg]: ZERO } });
    assert.deepEqual([changed.frame.isError, changed.value.data, changed.value.mcp!.warnings, changed.posts.length],
      [undefined, CASES[name].data, [WARNING], 3]);
    const lower = '00000000-0000-4000-8000-0000000000ab';
    const actual = { ...(CASES[name].data as Row), ID: lower.toUpperCase() };   // `as`: у GetTerritory/GetOrgUnit data — одиночная запись
    const same = await invoke(name, { args: { [arg]: lower }, contents: contentsOf(name, actual) });
    assert.deepEqual([same.frame.isError, same.value.data, same.value.mcp!.warnings, same.posts.length], [undefined, actual, undefined, 3]);
  });
}

for (const [name, args] of [
  ['GetTransactionTypes', { classMask: '-9223372036854775808' }],
  ['GetPersonsDeletedAfter', { dateFrom: `2026-12-04T00:00:00.${'1'.repeat(260)}Z` }],
] as const) {
  test(`${name}: допустимый по WSDL аргумент даёт один целевой POST`, async () => {
    const kit = rig({ internalSession: 'deny', replies: [xmlReply(name, contentsOf(name))] });
    const frame = await kit.run(opOf(name), { ...args, sessionRef: kit.openRef(KEY) });
    assert.deepEqual([frame.isError, (payload(frame) as Out).data], [undefined, CASES[name].data]);
    assert.deepEqual(kit.calls.map(({ request: post }) => new TextDecoder().decode(post.body)),
      [request({ method: name, fields: [['sessionID', KEY], ...Object.entries(args)] })]);
  });
}

for (const name of ['GetPersonExtraFieldTemplates', 'GetVisitorExtraFieldTemplates', 'GetVehicleExtraFieldTemplates'] as const) {
  test(`${name}: TYPE остаётся строкой перечисления, пустые и пропущенные поля различаются`, async () => {
    const withEmpty = { ...(CASES[name].data as readonly (Row & { readonly TYPE: string })[])[0]!, NAME: '', GROUP_NAME: '' };   // `as`: у шаблонов data — список записей с TYPE; `!`: образец есть
    const { NAME, GROUP_NAME, ...required } = withEmpty;
    const expected = [withEmpty, null, required];
    const contents = contentsOf(name, expected);
    const out = await invoke(name, { contents });
    assert.deepEqual([out.frame.isError, out.value.data, out.posts.length], [undefined, expected, 3]);
    const invalid = await invoke(name, { contents: contents.replace(withEmpty.TYPE, 'dayTimeDuration') });
    assert.deepEqual([invalid.frame.isError, invalid.value.error!.code, invalid.posts.length], [true, 'xml_invalid', 3]);
  });
}

for (const name of ['GetTerritory', 'GetRootTerritory'] as const) {
  test(`${name}: базовая Territory не содержит полей производного типа`, async () => {
    const { $type, COMPONENT_ID, FEATURE_MASK, ...data } = CASES[name].data as Row;   // `as`: у территорий data — одиночная запись
    const base = await invoke(name, { contents: contentsOf(name, data) });
    assert.deepEqual([base.frame.isError, base.value.data, base.posts.length], [undefined, data, 3]);
  });
}

for (const [name, bad] of [
  ['GetTransactionTypes', { classMask: '9223372036854775808' }],
  ['GetPersonsDeletedAfter', { dateFrom: '2025-02-29T10:20:30Z' }],
  ['GetInheritedAccessGroups', { accessGroupID: null }],
  ['GetOrgUnit', { orgUnitID: 'не GUID' }],
  ['GetTerritory', { territoryID: null }],
] as const) {
  test(`${name}: недопустимое по WSDL и отсутствующее значение отклоняются до POST`, async () => {
    const kit = rig({ replies: [] });
    for (const args of [bad, {}]) {
      const frame = await kit.run(opOf(name), args);
      assert.deepEqual([frame.isError, (payload(frame) as Out).error!.code, kit.calls.length], [true, 'invalid_arguments', 0]);
    }
  });
}
