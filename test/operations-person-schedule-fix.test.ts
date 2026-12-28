import assert from 'node:assert/strict';
import test from 'node:test';
import { expectedHeaders, fault, serializeFields } from './helpers/expected-xml.ts';
import { CASES, GOLDEN, KEY, READER, WRITES, assertClean, contentsOf, opOf, payload } from './helpers/person-schedule-fix-kit.ts';
import { CREDENTIALS, callOnceFrame as callOnce, closeReply, nilElement, openReply, rig, tag, wrap, xmlReply } from './helpers/op-kit.ts';
import type { Failure, ToolResult, Warning } from '../contracts/kernel.d.mts';
import type { CaseName } from './helpers/person-schedule-fix-kit.ts';
import type { FixtureReply } from './helpers/soap-fixture.ts';

/** Выдача вызова: ветви (успех, отказ, ошибка) взаимоисключающи, поэтому `data`, `mcp` и `error` необязательны и читаются через `!` там, где тест ожидает ветвь. */
type Payload = {
  readonly operation?: string; readonly data?: unknown; readonly error?: Failure['error'];
  readonly mcp?: { readonly close?: string; readonly dataState?: string; readonly outcome?: string; readonly warnings?: readonly Warning[] };
};
type InvokeOptions = { contents?: string; target?: FixtureReply; close?: FixtureReply };

async function invoke(name: CaseName, { contents = contentsOf(name), target = xmlReply(name, contents), close = closeReply('1.1') }: InvokeOptions = {}) {
  const { run, frame } = await callOnce({ name, args: CASES[name].args, key: KEY, replies: [openReply('1.1', KEY), target, close] });
  assert.equal(run.code, 0, run.stderr);
  assertClean(run.stdout, `${name} stdout`);
  assertClean(run.stderr, `${name} stderr`);
  return { frame, value: payload(frame as ToolResult) as Payload, posts: run.posts };   // `as`: кадр вызова — результат инструмента; ветви выдачи различаются полями, тест читает нужные
}

for (const [name, { data, args, effect }] of Object.entries(CASES) as [CaseName, (typeof CASES)[CaseName]][]) {   // `as`: ключи CASES — ровно CaseName
  test(`${name}: отдельный контракт, полный результат, один POST со ссылкой`, async () => {
    const op = opOf(name);
    assert.deepEqual([op.sessionClass, op.effect, op.paging], ['S1', effect, name === READER ? 'local' : 'none']);
    const kit = rig({ replies: [xmlReply(name, contentsOf(name))] });
    const sessionRef = kit.openRef(KEY);
    const foreignRef = rig({ replies: [] }).openRef();
    const foreign = await kit.run(op, { ...args, sessionRef: foreignRef });
    assert.deepEqual([foreign.isError, (payload(foreign) as Payload).error!.code, kit.calls.length], [true, 'ref_invalid', 0]);   // `as`: отказ ядра — ветвь с error
    const frame = await kit.run(op, { ...args, sessionRef });
    assert.deepEqual([frame.isError, payload(frame), kit.calls.length], [undefined, { operation: name, data, mcp: {} }, 1]);
    kit.clock.advance(kit.budgets['ref-ttl'] * 1000 + 1);
    const expired = await kit.run(op, { ...args, sessionRef });
    assert.deepEqual([expired.isError, (payload(expired) as Payload).error!.code, kit.calls.length], [true, 'ref_expired', 1]);
  });

  test(`${name}: SOAP Fault и обрыв — один целевой POST, без HTTP-повтора, с попыткой Close`, async () => {
    const marker = KEY.toUpperCase();
    assert.notEqual(KEY, marker);
    assert.throws(() => assertClean(marker, name));
    const body = fault({ text: marker, detail: `${CREDENTIALS.username} ${CREDENTIALS.password}` });
    for (const value of [marker, ...Object.values(CREDENTIALS)]) assert.ok(body.includes(value));
    for (const [code, target] of [['soap_fault', { status: 500, body }], ['transport_failed', { destroy: true }]] as const) {
      const { frame, value, posts } = await invoke(name, { target });
      assert.deepEqual([frame.isError, value.error!.code, value.error!.phase, value.error!.outcome, value.error!.closeState, 'data' in value],
        [true, code, 'method', name === READER ? null : 'unknown', 'closed', false]);
      assert.deepEqual(posts.map(({ headers }) => headers.soapaction),
        ['OpenSession', name, 'CloseSession'].map((method) => expectedHeaders({ method }).soapAction));
    }
  });
}

for (const name of WRITES) {
  test(`${name}: точная квитанция, отказ, потеря и недостоверный Result`, async () => {
    const data = CASES[name].data;
    const accepted = await invoke(name);
    assert.deepEqual([accepted.frame.isError, accepted.value, accepted.posts.length],
      [undefined, { operation: name, data, mcp: { close: 'closed' } }, 3]);
    const refusal = { ...data, Result: -7, ErrorMessage: 'Отказ <службы>\r\n' };
    const rejected = await invoke(name, { contents: contentsOf(name, refusal) });
    assert.deepEqual([rejected.frame.isError, rejected.value, rejected.posts.length],
      [true, { operation: name, data: refusal, mcp: { close: 'closed', outcome: 'rejected' } }, 3]);
    const absent = await invoke(name, { contents: '' });
    assert.deepEqual([absent.frame.isError, absent.value.operation, absent.value.mcp!.dataState, absent.value.mcp!.outcome, absent.value.mcp!.close,
      absent.value.mcp!.warnings!.map(({ code }) => code), 'data' in absent.value, absent.posts.length],
    [true, name, 'absent', 'unknown', 'closed', ['receipt_absent'], false, 3]);
    const invalid = await invoke(name, { contents: contentsOf(name, { ...data, Result: 'invalid' }) });
    assert.deepEqual([invalid.frame.isError, invalid.value.error!.code, invalid.value.error!.outcome, 'data' in invalid.value, invalid.posts.length],
      [true, 'bad_receipt', 'unknown', false, 3]);
    const unclosed = await invoke(name, { close: { destroy: true } });
    assert.deepEqual([unclosed.frame.isError, unclosed.value, unclosed.posts.length],
      [undefined, { operation: name, data, mcp: { close: 'unconfirmed' } }, 3]);
  });

  test(`${name}: отражённое сообщение опускается, код отказа сохранён`, async () => {
    const clean = { ...CASES[name].data, Result: -7, ErrorMessage: 'Нет данных' };
    const control = await invoke(name, { contents: contentsOf(name, clean) });
    assert.deepEqual([control.frame.isError, control.value.data, control.value.mcp!.outcome, control.posts.length],
      [true, clean, 'rejected', 3]);
    for (const marker of [KEY.toUpperCase(), ...Object.values(CREDENTIALS)]) {
      const contents = contentsOf(name, { ...clean, ErrorMessage: marker });
      assert.ok(contents.includes(marker));
      const refused = await invoke(name, { contents });
      const { ErrorMessage: omitted, ...kept } = clean;
      assert.deepEqual([refused.frame.isError, refused.value.data, refused.value.mcp!.outcome,
        refused.value.mcp!.warnings!.map(({ code }) => code), refused.posts.length], [true, kept, 'rejected', ['service_message_omitted'], 3]);
    }
  });
}

for (const name of ['AddPersonScheduleFix', 'CreateWorktimeSchedule'] as const) {
  test(`${name}: только Value повреждён — исход зависит от доказанного Result`, async () => {
    const data = CASES[name].data;
    for (const code of [0, -7]) {
      const complete = contentsOf(name, { ...data, Result: code });
      const broken = await invoke(name, { contents: complete.replace(tag('Value', data.Value), nilElement('Value')) });
      assert.equal(broken.posts.length, 3);
      assert.equal(broken.frame.isError, true);
      if (code === 0) {
        assert.deepEqual([broken.value.error!.code, broken.value.error!.outcome, 'data' in broken.value], ['xml_invalid', 'executed_unreadable', false]);
      } else {
        assert.deepEqual([broken.value.data, broken.value.mcp!.outcome, broken.value.mcp!.warnings!.map(({ code }) => code)],
          [{ Result: code, ErrorMessage: '' }, 'rejected', ['service_result_omitted']]);
      }
    }
    const reflected = await invoke(name, { contents: contentsOf(name, { ...data, Result: -7, Value: KEY.toUpperCase() }) });
    assert.deepEqual([reflected.frame.isError, reflected.value.error!.code, reflected.value.error!.outcome, 'data' in reflected.value, reflected.posts.length],
      [true, 'unsafe_output', 'rejected', false, 3]);
  });
}

for (const name of ['SavePersonScheduleFix', 'DeletePersonScheduleFix'] as const) {
  test(`${name}: объявленный BaseResult выдаёт поля фактического GuidResult`, async () => {
    const data = { Result: 0, ErrorMessage: '', Value: CASES.AddPersonScheduleFix.data.Value };
    const root = `${name}Result`;
    const contents = contentsOf(name, data).replace(`<${root}>`, `<${root} xmlns:i="http://www.w3.org/2001/XMLSchema-instance" i:type="GuidResult">`);
    const out = await invoke(name, { contents });
    assert.deepEqual([out.frame.isError, out.value, out.posts.length],
      [undefined, { operation: name, data: { $type: 'GuidResult', ...data }, mcp: { close: 'closed' } }, 3]);
  });

  test(`${name}: SessionResult сохраняет безопасные поля, внутренний идентификатор сеанса не выдаётся`, async () => {
    const { personID, fixID } = CASES.DeletePersonScheduleFix.args;
    const data = { Result: 0, ErrorMessage: '', Value: { RootOrgUnitID: personID, RootTerritoryID: fixID } };
    const root = `${name}Result`;
    const contents = wrap(root, serializeFields([['Result', 0], ['ErrorMessage', ''],
      ['Value', [['SessionID', KEY.toUpperCase()], ...Object.entries(data.Value)]]]))
      .replace(`<${root}>`, `<${root} xmlns:i="http://www.w3.org/2001/XMLSchema-instance" i:type="SessionResult">`);
    const out = await invoke(name, { contents });
    assert.deepEqual([out.frame.isError, out.value.data, out.value.mcp!.warnings!.map(({ code }) => code), out.posts.length],
      [undefined, { $type: 'SessionResult', ...data }, ['service_key_omitted'], 3]);
  });

  test(`${name}: невыдаваемый StringResult.Value сохраняет доказанный исход записи`, async () => {
    const root = `${name}Result`;
    const reply = (Result: number, Value: string) => xmlReply(name, contentsOf(name, { Result, ErrorMessage: 'Ответ службы', Value })
      .replace(`<${root}>`, `<${root} xmlns:i="http://www.w3.org/2001/XMLSchema-instance" i:type="StringResult">`));
    for (const [result, outcome] of [[0, 'executed_unreadable'], [-7, 'rejected']] as const) {
      const kit = rig({ frameBytes: 4096, replies: [reply(result, 'коротко'), reply(result, 'Я'.repeat(4096))] });
      const args = { ...CASES[name].args, sessionRef: kit.openRef(KEY) };
      const accepted = await kit.run(opOf(name), args);
      assert.deepEqual([accepted.isError, (payload(accepted) as Payload).data, kit.calls.length],   // `as`: у ответа с данными структурированный результат несёт data
        [result === 0 ? undefined : true, { $type: 'StringResult', Result: result, ErrorMessage: 'Ответ службы', Value: 'коротко' }, 1]);
      const refused = await kit.run(opOf(name), args);
      const out = payload(refused) as Payload;   // `as`: кадр сверх предела — ветвь с error
      assert.deepEqual([refused.isError, out.error?.code, out.error?.phase, out.error?.outcome, 'data' in out, kit.calls.length],
        [true, 'frame_limit', 'deliver', outcome, false, 2]);
    }
  });
}

for (const version of ['1.1', '1.2'] as const) {
  test(`SOAP ${version}: все пять целевых тел по golden WSDL`, async () => {
    for (const name of Object.keys(CASES) as CaseName[]) {   // `as`: ключи CASES — ровно CaseName
      const { sessionID, ...args } = GOLDEN[name].typedInput;
      const kit = rig({ version, replies: [xmlReply(name, contentsOf(name), version)] });
      const frame = await kit.run(opOf(name), { ...args, sessionRef: kit.openRef(sessionID) });
      assert.equal(frame.isError, undefined, name);
      assert.equal(kit.calls.length, 1, name);
      const { body, soapAction, contentType } = kit.calls[0]!.request;   // `!`: один POST проверен выше
      assert.equal(new TextDecoder().decode(body), GOLDEN[name].bodies[version], name);
      const headers = expectedHeaders({ version, method: name });
      const mime = `${headers.mediaType}; charset=utf-8${headers.actionParameter === null ? '' : `; action="${headers.actionParameter}"`}`;
      assert.deepEqual([soapAction, contentType], [headers.soapAction, mime]);
    }
  });
}
