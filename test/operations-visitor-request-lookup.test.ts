import assert from 'node:assert/strict';
import test from 'node:test';
import { fault } from './helpers/expected-xml.ts';
import { ARGS, DATA, KEY, NAMES, assertClean, contentsOf, opOf, payload } from './helpers/visitor-request-lookup-kit.ts';
import { CREDENTIALS, callOnceFrame as callOnce, closeReply, frameBytesOf, nilElement, openReply, rig, s1Posts, s1Replies, withServer, S1_ARGV, xmlReply } from './helpers/op-kit.ts';
import type { Failure, Json, Page, ToolResult, Warning } from '../contracts/kernel.d.mts';
import type { CycleFrame } from './helpers/op-cycles.ts';
import type { FixtureRun, RpcMessage } from './helpers/integ-run.ts';
import type { Row } from './helpers/schedule-visitor-reads-kit.ts';
import type { FixtureReply } from './helpers/soap-fixture.ts';
import type { LookupName } from './helpers/visitor-request-lookup-kit.ts';

// Тело результата в той части, которую читают тесты (у ветвей выдачи нет части полей).
type McpInfo = { readonly close?: string | undefined; readonly outcome?: string | undefined; readonly dataState?: string | undefined; readonly warnings?: readonly Warning[] | undefined; readonly page?: Page | undefined };
type Body = { readonly operation?: string | undefined; readonly data?: Json | undefined; readonly error?: Failure['error']; readonly mcp?: McpInfo };
// Страница json-bytes: строка base64, предупреждения и описание страницы есть у каждой страницы сценария.
type PageBody = { readonly data: string; readonly mcp: { readonly close?: string | undefined; readonly warnings: readonly Warning[]; readonly page: Page } };
// Ответ `call` сервера, где `result` — результат инструмента (у ответа без ошибки JSON-RPC он есть; иначе TypeError, как и раньше).
type Step = { result: ToolResult; error: RpcMessage['error']; bytes: number };
type Opts = { args?: unknown; contents?: string; target?: FixtureReply; argv?: readonly string[]; responseBudgetTest?: boolean };
// `as`: форма ответа (`Body`, `PageBody`, `Step`), сужение кадра/данных до тела результата. `!`: `error`/`mcp`, имя другой операции и первый ключ аргументов есть по замыслу теста; иначе TypeError, как и раньше.

const LIMIT = 8192;
const mismatch = (name: LookupName): Row => name === 'FindVisitorRequest'
  ? { NUMBER: 1876543210, STATUS: -1876543210 }
  : { ID: '98765432-1111-4111-8111-111111111111' };
const codesOf = (name: LookupName) => name === 'FindVisitorRequest'
  ? ['visitor_number_mismatch', 'visitor_status_mismatch'] : ['response_id_mismatch'];

async function invoke(name: LookupName, { args = ARGS[name], contents = contentsOf(name), target = xmlReply(name, contents), argv = [], responseBudgetTest = false }: Opts = {}): Promise<{ run: FixtureRun; frame: CycleFrame; value: Body }> {
  const { run, frame } = await callOnce({ name, args, argv, responseBudgetTest, replies: [openReply('1.1', KEY), target, closeReply('1.1')] });
  assert.equal(run.code, 0, run.stderr);
  assertClean(run.stdout, `${name} stdout`, [KEY]);
  assertClean(run.stderr, `${name} stderr`, [KEY]);
  assert.ok(frame.structuredContent?.mcp || frame.structuredContent?.error, `${name}: ожидается ответ формата`);
  return { run, frame, value: payload(frame as ToolResult) };
}

for (const name of NAMES) {
  const args = ARGS[name];
  const data = DATA[name];
  const find = name === 'FindVisitorRequest';
  test(`${name}: S1, value, local; данные WSDL без преобразования, три POST`, async () => {
    const op = opOf(name);
    assert.deepEqual([op.sessionClass, op.effect, op.changesData, op.resultPolicy, op.paging], ['S1', 'read', false, 'value', 'local']);
    const good = await invoke(name);
    assert.deepEqual([good.frame.isError, good.value], [undefined, { operation: name, data, mcp: { close: 'closed' } }]);
    assert.deepEqual(good.run.posts.map(({ text }) => text), s1Posts('1.1', name, Object.entries(args), KEY));
    if (name !== 'GetVisitorRequestWithAudit') {
      const derived: Row = { $type: 'VisitorRequestWithAudit', ...DATA.GetVisitorRequestWithAudit, ...argsToFields(name, args) };
      assert.deepEqual((await invoke(name, { contents: contentsOf(name, derived) })).value.data, derived);
    }
    if (find) {
      const upper = 2147483647;
      const goodUpper = await invoke(name, { args: { requestNumber: upper }, contents: contentsOf(name, { ...data, NUMBER: upper }) });
      assert.deepEqual([goodUpper.frame.isError, (goodUpper.value.data as Row).NUMBER, goodUpper.value.mcp!.warnings], [undefined, upper, undefined]);
      assert.equal(goodUpper.run.posts[1]!.text, s1Posts('1.1', name, [['requestNumber', upper]], KEY)[1]);
    }
  });

  test(`${name}: отдельный пропуск результата; nil, пустая запись, чужой тип и SOAP Fault не считаются пропуском`, async () => {
    const absent = await invoke(name, { contents: '' });
    // У Find это документированное отсутствие одобренной заявки; у Get та же форма WSDL не сообщает причину.
    assert.deepEqual([absent.frame.isError, absent.value, absent.run.posts.length], [
      undefined, { operation: name, mcp: { close: 'closed', dataState: 'absent' } }, 3,
    ]);
    const malformed: [string, string, FixtureReply][] = [
      ['nil', 'bad_receipt', xmlReply(name, nilElement(`${name}Result`))],
      ['пустая запись', 'xml_invalid', xmlReply(name, contentsOf(name, {}))],
      ['чужой тип', 'xml_invalid', xmlReply(name, contentsOf(name, { ...data, $type: 'Schedule' }))],
      ['неизвестный тип', 'xml_invalid', xmlReply(name, contentsOf(name, { ...data, $type: 'UnknownVisitorRequest' }))],
      ['неверное поле', 'xml_invalid', xmlReply(name, contentsOf(name).replaceAll('NUMBER', 'WRONG'))],
      ['Fault', 'soap_fault', { status: 500, body: fault({ text: KEY.toUpperCase(), detail: CREDENTIALS.password }) }],
      ['обрыв', 'transport_failed', { destroy: true }],
    ];
    if (name === 'GetVisitorRequestWithAudit') {
      malformed.push(['базовый вместо аудита', 'xml_invalid', xmlReply(name, contentsOf(name, { ...DATA.FindVisitorRequest, $type: 'VisitorRequest' }))]);
      malformed.push(['переименование RVISION_DATE', 'xml_invalid', xmlReply(name, contentsOf(name).replaceAll('RVISION_DATE', 'REVISION_DATE'))]);
    }
    for (const [label, code, target] of malformed) {
      const failed = await invoke(name, { target });
      const { error } = failed.value;
      assert.deepEqual([failed.frame.isError, error?.code, error?.phase, error?.outcome, error?.closeState,
        'data' in failed.value, failed.run.posts.length], [true, code, 'method', null, 'closed', false, 3], label);
    }
  });

  test(`${name}: предупреждения о несовпадении не раскрывают значения и не меняют запись`, async () => {
    const changes = mismatch(name);
    const variants = find ? [...Object.entries(changes).map(([key, value]) => ({ [key]: value })), changes] : [changes];
    for (const change of variants) {
      const returned = { ...data, ...change };
      const got = await invoke(name, { contents: contentsOf(name, returned) });
      const warnings = got.value.mcp?.warnings;
      const expected = find && Object.keys(change).length === 1 ? [codesOf(name)[Object.hasOwn(change, 'NUMBER') ? 0 : 1]] : codesOf(name);
      assert.deepEqual([got.frame.isError, got.value.data, warnings?.map(({ code }) => code)], [undefined, returned, expected]);
      for (const marker of [...Object.values(change), ...Object.values(args)]) assert.ok(!JSON.stringify(warnings).includes(String(marker)));
    }
  });

  test(`${name}: обязательный xs:int/GUID, отказ без ссылки, чужая и просроченная ссылка`, async () => {
    const kit = rig({ internalSession: 'deny', replies: [xmlReply(name, contentsOf(name))] });
    const op = opOf(name);
    const key = Object.keys(args)[0]!;
    for (const bad of [{}, { ...args, sessionID: KEY }, ...[null, '', find ? 1.5 : 17, ...(find ? [-2147483649, 2147483648, '1'] : ['not-a-guid'])].map((x) => ({ [key]: x }))]) {
      const result = await kit.run(op, bad);
      assert.deepEqual([result.isError, (payload(result) as Body).error!.code, kit.calls.length], [true, 'invalid_arguments', 0]);
    }
    const denied = await kit.run(op, args);
    assert.deepEqual([denied.isError, (payload(denied) as Body).error!.code, kit.calls.length], [true, 'internal_session_denied', 0]);
    const foreign = await kit.run(op, { ...args, sessionRef: rig({ replies: [] }).openRef() });
    assert.deepEqual([foreign.isError, (payload(foreign) as Body).error!.code, kit.calls.length], [true, 'ref_invalid', 0]);
    const sessionRef = kit.openRef(KEY);
    const ok = await kit.run(op, { ...args, sessionRef });
    assert.deepEqual([ok.isError, payload(ok), kit.calls.length], [undefined, { operation: name, data, mcp: {} }, 1]);
    kit.clock.advance(kit.budgets['ref-ttl'] * 1000 + 1);
    const expired = await kit.run(op, { ...args, sessionRef });
    assert.deepEqual([expired.isError, (payload(expired) as Body).error!.code, kit.calls.length], [true, 'ref_expired', 1]);
  });

  test(`${name}: безопасная сборка json-bytes, повтор/чужой курсор, предел кадра и запрет отражения`, async () => {
    const record = { ...data, ...mismatch(name), PURPOSE: 'Я📋<&>'.repeat(2500) };
    const contents = contentsOf(name, record);
    const out = await withServer({
      responseBudgetTest: true,
      argv: [...S1_ARGV, `--allow-rule=name:${NAMES.join(',')}`, `--max-frame-bytes=${LIMIT}`],
      replies: s1Replies('1.1', name, contents, KEY),
    }, async ({ call }) => {
      let frame = await call(name, args) as Step;
      let offset = 0;
      const parts: Buffer[] = [];
      for (let i = 0; i < 32; i++) {
        assert.equal(frame.result.isError, undefined, `${name}: ожидается страница`);
        assert.ok(frame.bytes <= LIMIT);
        assertClean(JSON.stringify(frame.result), name, [KEY]);
        const { data: chunk, mcp } = payload(frame.result) as PageBody;
        const part = Buffer.from(chunk, 'base64');
        const { page } = mcp;
        assert.deepEqual([mcp.warnings.map(({ code }) => code), mcp.close, page.mode, page.start, page.end],
          [codesOf(name), 'closed', 'json-bytes', offset, offset + part.length]);
        assert.ok(part.length > 0);
        parts.push(part);
        offset += part.length;
        if (page.complete) {
          assert.equal(page.cursor, undefined);
          assert.ok(i > 0);
          const assembled = Buffer.concat(parts);
          assert.equal(assembled.length, page.total);
          assert.deepEqual(JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(assembled)), record);
          return;
        }
        frame = await call(name, { mcpCursor: page.cursor }) as Step;
        if (i === 0) {
          assert.deepEqual((await call(name, { mcpCursor: page.cursor })).result, frame.result);
          const foreign = await call(NAMES.find((other) => other !== name)!, { mcpCursor: page.cursor }) as Step;
          assert.deepEqual([foreign.result.isError, (payload(foreign.result) as Body).error!.code], [true, 'cursor_invalid']);
        }
      }
      assert.fail('локальный снимок не дочитан');
    });
    assert.deepEqual([out.code, out.posts.length, out.counters.unexpected], [0, 3, 0]);
    assertClean(out.stderr, name, [KEY]);
    const whole = await invoke(name, { contents });
    const limit = frameBytesOf(whole.run);
    const exact = await invoke(name, { responseBudgetTest: true, contents, argv: [`--max-frame-bytes=${limit}`] });
    const smaller = await invoke(name, { responseBudgetTest: true, contents, argv: [`--max-frame-bytes=${limit - 1}`] });
    assert.deepEqual([exact.value.data, exact.value.mcp!.page, frameBytesOf(exact.run)], [record, undefined, limit]);
    assert.deepEqual([smaller.frame.isError, smaller.value.mcp!.page?.mode, smaller.run.posts.length], [undefined, 'json-bytes', 3]);
    assert.ok(frameBytesOf(smaller.run) <= limit - 1);
    const budget = await invoke(name, { contents, argv: ['--max-soap-response=8192'] });
    assert.deepEqual([budget.frame.isError, budget.value.error?.code, 'data' in budget.value], [true, 'soap_response_limit', false]);
    for (const marker of [KEY.toUpperCase(), ...Object.values(CREDENTIALS)]) {
      const field = name === 'GetVisitorRequestWithAudit' ? 'REVISOR_COMMENTS' : 'PURPOSE';
      const reflected = await invoke(name, { responseBudgetTest: true, contents: contentsOf(name, { ...record, [field]: marker }), argv: [`--max-frame-bytes=${LIMIT}`] });
      assert.deepEqual([reflected.frame.isError, reflected.value.error?.code, 'data' in reflected.value, 'mcp' in reflected.value, reflected.run.posts.length],
        [true, 'unsafe_output', false, false, 3]);
    }
  });
}

function argsToFields(name: LookupName, args: (typeof ARGS)[LookupName]): Row {
  return name === 'FindVisitorRequest' ? { NUMBER: (args as { requestNumber: number }).requestNumber, STATUS: 1 } : { ID: (args as { requestID: string }).requestID };
}
