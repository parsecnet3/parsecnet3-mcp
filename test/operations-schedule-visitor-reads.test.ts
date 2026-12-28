import assert from 'node:assert/strict';
import test from 'node:test';
import type { Failure, Json, JsonObject, ToolResult, Warning } from '../contracts/kernel.d.mts';
import { REGISTRY } from '../src/registry.ts';
import { fault, request } from './helpers/expected-xml.ts';
import type { FieldEntry } from './helpers/expected-xml.ts';
import { CASES, DATE, ID, KEY, ZERO, assertClean, contentsOf, opOf, payload } from './helpers/schedule-visitor-reads-kit.ts';
import type { CaseName, Row } from './helpers/schedule-visitor-reads-kit.ts';
import { CREDENTIALS, S1_ARGV, callOnceFrame as callOnce, closeReply, nilElement, openReply, resultOf, rig, runKernel, s1Posts, tag, toolCall, xmlReply } from './helpers/op-kit.ts';
import type { FixtureReply } from './helpers/soap-fixture.ts';

type Rows = readonly (Row | null)[];
/** Общая форма выдачи: данные или отказ; ветвь определяет проверка, поля, которых нет в ветви, необязательны. */
type Out = { readonly operation?: string; readonly data?: Json; readonly mcp?: { readonly close?: string; readonly outcome?: string; readonly warnings?: readonly Warning[] }; readonly error?: Failure['error'] };

async function invoke(name: CaseName, { args = CASES[name].args, contents = contentsOf(name), target = xmlReply(name, contents) }: { args?: JsonObject; contents?: string; target?: FixtureReply } = {}) {
  const { run, frame } = await callOnce({ name, args, key: KEY, replies: [openReply('1.1', KEY), target, closeReply('1.1')] });
  assert.equal(run.code, 0, run.stderr);
  assertClean(run.stdout, `${name} stdout`);
  assertClean(run.stderr, `${name} stderr`);
  // `as`: `frame` — результат `tools/call` (форма CycleFrame совместима с ToolResult); выдачу читаем в общей форме Out.
  return { frame, value: payload(frame as ToolResult) as Out, posts: run.posts };
}

// Каждый отрицательный ответ отличается от своего положительного контроля одним полем.
function resultFixture(name: CaseName, { item, data }: { item?: string | undefined; data: Row | null | Rows }) {
  // `as`: при `item` data — список записей (контроль — одна из них), иначе — одна запись; ниже ветви switch читают `control` как список (Rows) или как запись (Row).
  const control = (item ? [item === 'ScheduleDay' ? (data as Rows)[2] : (data as Rows)[0]] : data) as typeof data;
  const xml = contentsOf(name, control);
  const replace = (original: string, malformed: string) => {
    assert.ok(xml.includes(original), `${name}: поле есть в контрольном ответе`);
    return xml.replace(original, malformed);
  };
  switch (item ?? name) {
    case 'Holiday':
      return { control, malformed: [contentsOf(name, [{ ...(control as Rows)[0], MONTH: 256 }])] };
    case 'Schedule':
      return { control, malformed: [replace(tag('ID', (control as Rows)[0]!.ID as string), '')] };
    case 'ScheduleDay':
      return { control, malformed: [replace(tag('INTERVALS', ''), nilElement('INTERVALS'))] };
    case 'TimeInterval':
      return { control, malformed: [contentsOf(name, [{ ...(control as Rows)[0], START: '05:06:07' }])] };
    case 'VisitorRequest':
      return { control, malformed: [-2147483649, 2147483648].map((STATUS) => contentsOf(name, [{ ...(control as Rows)[0], STATUS }])) };
    case 'GetSchedule':
      return { control, malformed: [contentsOf(name, { ...(control as Row), ID: 'bad' })] };
    case 'GetPersonWorktimeSchedule':
      return { control, malformed: [replace(tag('Value', (control as Row).Value as string), nilElement('Value'))] };
    default:
      throw new Error(`${name}: нет контрольной пары ответа`);
  }
}

// `as`: ключи Object.entries(CASES) — именно имена случаев CASES, а значения — их записи.
for (const [name, { item, args, data }] of Object.entries(CASES) as [CaseName, (typeof CASES)[CaseName]][]) {
  test(`${name}: поля и наследники WSDL, три POST`, async () => {
    const op = opOf(name);
    assert.deepEqual([op.sessionClass, op.effect, op.paging], ['S1', 'read', item ? 'local' : 'none']);
    const out = await invoke(name);
    assert.equal(out.frame.isError, undefined, JSON.stringify(out.value.error));
    assert.deepEqual(out.value, { operation: name, data, mcp: { close: 'closed' } });
    assert.deepEqual(out.posts.map(({ text }) => text), s1Posts('1.1', name, Object.entries(args) as FieldEntry[], KEY));   // `as`: значения аргументов случая (Json) — допустимые поля запроса
  });

  test(`${name}: пропуск, недопустимый nil, SOAP Fault и потеря ответа`, async () => {
    const absent = await invoke(name, { contents: '' });
    assert.deepEqual([absent.frame.isError, absent.value, absent.posts.length], [
      undefined, { operation: name, mcp: { close: 'closed', dataState: 'absent' } }, 3,
    ]);
    const reflection = KEY.toUpperCase();
    assert.notEqual(reflection, KEY);
    assert.throws(() => assertClean(reflection, name));
    const body = fault({ text: reflection, detail: `${CREDENTIALS.username} ${CREDENTIALS.password}` });
    for (const marker of [reflection, ...Object.values(CREDENTIALS)]) assert.ok(body.includes(marker));
    const failures: readonly (readonly [string, FixtureReply])[] = [
      ['bad_receipt', xmlReply(name, nilElement(`${name}Result`))],
      ['soap_fault', { status: 500, body }],
      ['transport_failed', { destroy: true }],
    ];
    for (const [code, target] of failures) {
      const failed = await invoke(name, { target });
      // `!`: у отказа есть структура error, иначе TypeError, как и раньше.
      assert.deepEqual([failed.frame.isError, failed.value.error!.code, failed.value.error!.phase, failed.value.error!.outcome,
        failed.value.error!.closeState, 'data' in failed.value, failed.posts.length], [true, code, 'method', null, 'closed', false, 3]);
    }
  });

  test(`${name}: sessionRef — один POST; неверная и истёкшая ссылки не запускают внутренний вход`, async () => {
    const kit = rig({ replies: [xmlReply(name, contentsOf(name))] });
    const sessionRef = kit.openRef(KEY);
    const invalid = await kit.run(opOf(name), { ...args, sessionRef: rig({ replies: [] }).openRef() });
    // `as`: у отказа выдача — Failure.
    assert.deepEqual([invalid.isError, (payload(invalid) as Failure).error.code, kit.calls.length], [true, 'ref_invalid', 0]);
    const ok = await kit.run(opOf(name), { ...args, sessionRef });
    assert.deepEqual([ok.isError, payload(ok)], [undefined, { operation: name, data, mcp: {} }]);
    kit.clock.advance(kit.budgets['ref-ttl'] * 1000 + 1);
    const expired = await kit.run(opOf(name), { ...args, sessionRef });
    assert.deepEqual([expired.isError, (payload(expired) as Failure).error.code, kit.calls.length], [true, 'ref_expired', 1]);
  });

  test(`${name}: структура результата и строгие типы запроса`, async () => {
    const kit = rig({ replies: [] });
    const badArgs = [{ ...args, sessionID: KEY }, ...Object.keys(args).flatMap((key) => {
      const { [key]: omitted, ...without } = args;
      return [without, { ...args, [key]: null }, { ...args, [key]: typeof omitted === 'boolean' ? 'false' : '' }];
    })];
    for (const args of badArgs) {
      const result = await kit.run(opOf(name), args);
      assert.deepEqual([result.isError, (payload(result) as Failure).error.code, kit.calls.length], [true, 'invalid_arguments', 0]);
    }
    if (item) {
      const empty = await invoke(name, { contents: contentsOf(name, []) });
      assert.deepEqual([empty.frame.isError, empty.value.data, empty.posts.length], [undefined, [], 3]);
    }
    const { control, malformed } = resultFixture(name, { item, data });
    const valid = await invoke(name, { contents: contentsOf(name, control) });
    assert.deepEqual([valid.frame.isError, valid.value, valid.posts.length],
      [undefined, { operation: name, data: control, mcp: { close: 'closed' } }, 3]);
    for (const contents of malformed) {
      const failed = await invoke(name, { contents });
      assert.deepEqual([failed.frame.isError, failed.value.error?.code, failed.value.error?.phase,
        failed.value.error?.outcome, 'data' in failed.value, failed.posts.length], [true, 'xml_invalid', 'method', null, false, 3]);
    }
  });
}

test('GetScheduleDetails: 501 вложенный интервал и пробелы xs:dateTime декодируются по WSDL', async () => {
  const name = 'GetScheduleDetails';
  const interval = { START: DATE, END: DATE };
  const data = [{ DATE, INDEX: 1, INTERVALS: Array(501).fill(interval) }];
  const out = await invoke(name, { contents: contentsOf(name, data).replace(`<DATE>${DATE}</DATE>`, `<DATE> \t${DATE}\n</DATE>`) });
  assert.deepEqual([out.frame.isError, out.value.data, out.posts.length], [undefined, data, 3]);
});

for (const name of ['GetScheduleIntervals', 'GetVisitorRequests'] as const) {
  test(`${name}: xs:dateTime с внешним пробелом и длинной дробью — один целевой POST`, async () => {
    const long = DATE.replace('-03:30', '7'.repeat(257) + '-03:30');
    for (const [from, wireDate] of [[` \t${DATE}\n`, DATE], [long, long]] as const) {
      const args = { ...CASES[name].args, from };
      const kit = rig({ internalSession: 'deny', replies: [xmlReply(name, contentsOf(name))] });
      const frame = await kit.run(opOf(name), { ...args, sessionRef: kit.openRef(KEY) });
      assert.deepEqual([frame.isError, (payload(frame) as Out).data], [undefined, CASES[name].data]);
      const expected = request({ method: name, fields: [['sessionID', KEY], ...Object.entries({ ...args, from: wireDate })] });
      assert.deepEqual(kit.calls.map(({ request: post }) => new TextDecoder().decode(post.body)), [expected]);
    }
  });
}

for (const [name, changes, warning] of [
  ['GetSchedule', { ID: ZERO }, 'schedule_id_mismatch'],
  ['GetIssuedVisitorRequests', { STATUS: -2147483648 }, 'visitor_status_mismatch'],
  ['GetAcceptedVisitorRequests', { STATUS: 2147483647 }, 'visitor_status_mismatch'],
  ['GetVisitorRequests', [{ STATUS: 1 }, { ORGUNIT_ID: ZERO }], 'visitor_selection_mismatch'],
  ['GetPersonVisitorRequests', [{ STATUS: 1 }, { PERSON_ID: ZERO }], 'visitor_selection_mismatch'],
] as const) {
  test(`${name}: документированное несовпадение даёт предупреждение и сохраняет запись службы`, async () => {
    const original = CASES[name].data;
    for (const change of [changes].flat()) {
      const data = Array.isArray(original) ? [{ ...original[1], ...change }, null] : { ...original, ...change };
      const out = await invoke(name, { contents: contentsOf(name, data) });
      assert.deepEqual([out.frame.isError, out.value.data, out.value.mcp!.warnings?.map(({ code }) => code), out.posts.length],   // `!`: у выдачи с данными есть mcp, иначе TypeError, как и раньше
        [undefined, data, [warning], 3]);
      for (const marker of [ZERO, ID, ...Object.values(change).map(String).filter((value) => value.length > 1)]) {
        assert.ok(!JSON.stringify(out.value.mcp!.warnings).includes(marker));
      }
    }
  });
}

test('GetSchedule: совпадение GUID без учёта регистра не создаёт предупреждения и сохраняет регистр ответа', async () => {
  const name = 'GetSchedule';
  const data = { ...CASES[name].data, ID: ID.toUpperCase() };
  const out = await invoke(name, { contents: contentsOf(name, data) });
  assert.deepEqual(out.value, { operation: name, data, mcp: { close: 'closed' } });
});

test('GetPersonWorktimeSchedule: отказ с точными Result и ErrorMessage, защита сохраняет rejected', async () => {
  const name = 'GetPersonWorktimeSchedule';
  const data = { Result: -7, ErrorMessage: 'Отказ <службы>\n', Value: ZERO };
  const out = await invoke(name, { contents: contentsOf(name, data) });
  assert.deepEqual([out.frame.isError, out.value, out.posts.length], [
    true, { operation: name, data, mcp: { close: 'closed', outcome: 'rejected' } }, 3,
  ]);
  const damaged = await invoke(name, { contents: contentsOf(name, data).replace(tag('Value', ZERO), nilElement('Value')) });
  assert.deepEqual([damaged.frame.isError, damaged.value.data, damaged.value.mcp!.outcome, damaged.value.mcp!.warnings!.map(({ code }) => code)],   // `!`: у выдачи с данными есть mcp, у защищённого результата — предупреждения
    [true, { Result: -7, ErrorMessage: data.ErrorMessage }, 'rejected', ['service_result_omitted']]);
  const reflected = await invoke(name, { contents: contentsOf(name, { ...data, Value: KEY.toUpperCase() }) });
  assert.deepEqual([reflected.frame.isError, reflected.value.error!.code, reflected.value.error!.outcome, 'data' in reflected.value, reflected.posts.length],
    [true, 'unsafe_output', 'rejected', false, 3]);
  const rejectedMessage = await invoke(name, { contents: contentsOf(name, { ...data, ErrorMessage: CREDENTIALS.password }) });
  assert.deepEqual([rejectedMessage.frame.isError, rejectedMessage.value.data, rejectedMessage.value.mcp!.outcome,
    rejectedMessage.value.mcp!.warnings!.map(({ code }) => code), rejectedMessage.posts.length],
  [true, { Result: -7, Value: ZERO }, 'rejected', ['service_message_omitted'], 3]);
});
