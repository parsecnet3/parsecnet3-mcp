// Команды оборудованию: тест утечек ЗНАЧЕНИЙ ЗАПРОСА И ОТВЕТА по образцу записи идентификаторов (operations-identifier-write-leak.test.ts). Секреты: GUID территории, субъекта и подразделения четырёх операций с квитанцией (SendHardwareCommand,
// SendVerificationCommand, DeletePerson, DeleteOrgUnit), а у GetAnyData — строка data (в том числе с кавычкой и переводом строки) и строковые элементы ответа. ПОРЯДОК ПРОВЕРКИ: сначала точный код, фаза, исход и число POST
// сценария (assertExact), и только после этого поиск иголок; иглы строятся по ФАКТИЧЕСКОМУ значению сценария во всех выравниваниях base64, в виде hex и как сырая строка; детектор требует значение не короче 12 байт
// (test/helpers/leak-needles.ts). Граница защиты: значение службы в `data` успешной выдачи и эхо службы в ErrorMessage/Value при rejected — данные ответа, а не диагностика MCP (hide скрывает корневой ErrorMessage, не Value).
// У ошибки инструмента `data` входит в поиск. Справочники называют: значения «могут сохраниться в истории чата и журналах хоста — зависит от хоста».
import assert from 'node:assert/strict';
import test from 'node:test';
import { CREDENTIALS, KEYS, bodiesOf, callOnce as callOnceRaw, callOnceFrame as callOnce, closeReply, openReply, rig, stringResult, tag, wrap, xmlReply } from './helpers/op-kit.ts';
import type { CallOnceOptions } from './helpers/op-kit.ts';
import { escapeText, fault } from './helpers/expected-xml.ts';
import { assertDiagnosticsAbsent, assertExact, assertValueAbsent, inProcess } from './helpers/leak-needles.ts';
import { REGISTRY } from '../src/registry.ts';
import type { AbsentReceiptBranch, Failure, ToolResult } from '../contracts/kernel.d.mts';

/** Что сценарий добавляет к вызову callOnce и какой исход ожидает assertExact; ответ службы при успехе и отказе — квитанция (Result, ErrorMessage). */
type Extra = Omit<CallOnceOptions, 'name'>;
type Expect = Parameters<typeof assertExact>[2];
type Receipt = { readonly Result?: number; readonly ErrorMessage?: string; readonly Value?: unknown };

const TERRITORY = 'a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d';
const PERSON = 'b2c3d4e5-f6a7-4b8c-9d0e-1f2a3b4c5d6e';
const UNIT = 'c3d4e5f6-a7b8-4c9d-8e1f-2a3b4c5d6e7f';
const KEY = 'abcdef12-abcd-4abc-8abc-abcdef123456';
const FAULT_TEXT = 'SYNTH-FAULT-TEXT';
const DATA_SECRET = 'SYNTH-ANYDATA-REQ-MARKER-77';
const RESP_SECRET = 'SYNTH-ANYDATA-RESP-MARKER-31';
const ESCAPED_MARKER = 'SYNTH-ESC-"MARK"\nSECOND-LINE-91';
// `as`: errorOf читают у ошибок инструмента; у остальных веток `error` нет — TypeError при чтении поля, как и раньше
const errorOf = (frame: ToolResult) => (frame.structuredContent as Failure).error;
const entryOf = (name: string) => REGISTRY.find((item) => item.name === name)!.operation!;   // `!`: операция есть в штатном реестре
const faultReply = (text: string) => ({ status: 500, body: fault({ text }), contentType: 'text/xml; charset=utf-8' });
const strings = (items: readonly string[]) => wrap('GetAnyDataResult', items.map((item) => tag('string', escapeText(item))).join(''));

const OPS = [
  { name: 'SendHardwareCommand', args: { territoryID: TERRITORY, command: 128 }, secrets: [TERRITORY] },
  { name: 'SendVerificationCommand', args: { territoryID: TERRITORY, personID: PERSON, passAllow: true }, secrets: [TERRITORY, PERSON] },
  { name: 'DeletePerson', args: { personID: PERSON }, secrets: [PERSON] },
  { name: 'DeleteOrgUnit', args: { orgUnitID: UNIT }, secrets: [UNIT] },
] as const;

// ───────────── контроль самой оснастки (общий helper — leak-needles.ts): детектор не молчит ─────────────

test('детектор значения: GUID (36 байт) внутри имитируемой диагностики — целиком, base64 с паддингом и без, hex, в любом из трёх выравниваний — ПРОВАЛИВАЕТ проверку; значение в data успешного ответа — граница защиты, в data ошибки инструмента — нарушение; чистая диагностика и чужой GUID проходят; значение короче 12 байт — явная ошибка', () => {
  for (const value of [TERRITORY, DATA_SECRET, ESCAPED_MARKER]) {
    const bytes = Buffer.from(value, 'utf8');
    const forms = [`ошибка ${value} конец`, `ошибка ${bytes.toString('base64')} конец`, `ошибка ${bytes.toString('base64').replace(/=+$/, '')} конец`, `ошибка ${bytes.toString('hex')} конец`];
    for (const shift of [0, 1, 2]) forms.push(`stderr: ${Buffer.concat([Buffer.from('x'.repeat(30 + shift)), bytes, Buffer.from('хвост')]).toString('base64')}`);
    forms.forEach((form, index) => assert.throws(() => assertValueAbsent(form, 'синтетика', value), assert.AssertionError, `форма ${index} не обнаружена`));
    assert.doesNotThrow(() => assertValueAbsent('Не удалось выполнить запрос: код soap_fault', 'контроль', value));
    assert.doesNotThrow(() => assertValueAbsent(`чистая диагностика ${Buffer.from('Q'.repeat(bytes.length)).toString('base64')}`, 'контроль', value));
    const frameOf = (structured: object) => ({ isError: true, structuredContent: structured, content: [{ type: 'text', text: JSON.stringify(structured) }] });
    const error = { code: 'invalid_arguments', phase: 'validate', outcome: 'not_sent', message: 'Аргументы отклонены.' };
    const run = { stderr: '', frames: [] };
    assert.throws(() => assertDiagnosticsAbsent({ run, frame: frameOf({ operation: 'X', error: { ...error, message: `сбой ${value}` } }) }, 'контроль', value), assert.AssertionError, 'message ошибки');
    assert.throws(() => assertDiagnosticsAbsent({ run, frame: frameOf({ operation: 'X', error, data: { Value: value } }) }, 'контроль', value), assert.AssertionError, 'data у ошибки инструмента');
    assert.throws(() => assertDiagnosticsAbsent({ run: { stderr: `{"m":${JSON.stringify(value)}}`, frames: [] }, frame: undefined }, 'контроль', value), assert.AssertionError, 'stderr как JSON-текст');
    assert.throws(() => assertDiagnosticsAbsent({ run: { stderr: '', frames: [{ id: 2, error: { code: -32600, message: `Message ${value}` } }] }, frame: undefined }, 'контроль', value), assert.AssertionError, 'ошибка JSON-RPC');
    assert.doesNotThrow(() => assertDiagnosticsAbsent({ run, frame: frameOf({ operation: 'X', data: { Result: -1, ErrorMessage: value } }) }, 'контроль', value), 'успех/отказ службы: data — граница защиты');
  }
  assert.throws(() => assertValueAbsent('чистая диагностика', 'контроль', 'ABCDEF'), RangeError);
});

// ───────────── GUID запроса у четырёх операций ─────────────

test('GUID запроса: у КАЖДОГО из 17 сценариев и каждой из четырёх операций сначала точный исход (код, фаза, исход, число POST), затем GUID территории, субъекта и подразделения отсутствуют в stderr, в ошибках MCP (JSON-RPC и инструмента), в служебном блоке mcp и в content (кроме data ответа службы)', async () => {
  const filler = 'ж'.repeat(1200);
  const derived = (name: string, result: number) => `<${name}Result xmlns:i="http://www.w3.org/2001/XMLSchema-instance" i:type="StringResult"><Result>${result}</Result><Value>${'Z'.repeat(5000)}</Value></${name}Result>`;
  for (const op of OPS) {
    const ok = stringResult(op.name, { result: 0 });
    const scenarios: [label: string, extra: Extra, expect: Expect][] = [
      ['успех', { contents: ok }, { ok: true, posts: 3 }],
      ['отказ службы', { contents: stringResult(op.name, { result: -1, message: 'нет прав' }) }, { service: 'rejected', posts: 3 }],
      ['нет квитанции', { contents: '' }, { service: 'unknown', posts: 3 }],
      ['bad_receipt', { contents: wrap(`${op.name}Result`, tag('Result', 'abc')) }, { code: 'bad_receipt', phase: 'method', outcome: 'unknown', posts: 3 }],
      ['xml_invalid при Result=0', { contents: wrap(`${op.name}Result`, `${tag('Result', 0)}${tag('EXTRA', '1')}`) }, { code: 'xml_invalid', phase: 'method', outcome: 'executed_unreadable', posts: 3 }],
      ['Fault, текст несёт GUID', { replies: [openReply('1.1'), faultReply(`сбой ${op.secrets.join(' ')}`), closeReply('1.1')] }, { code: 'soap_fault', phase: 'method', outcome: 'unknown', posts: 3 }],
      ['HTTP 503, тело несёт GUID', { replies: [openReply('1.1'), { status: 503, body: `недоступно ${op.secrets.join(' ')}`, contentType: 'text/plain' }, closeReply('1.1')] }, { code: 'http_status', phase: 'method', outcome: 'unknown', posts: 3 }],
      ['обрыв', { replies: [openReply('1.1'), { destroy: true }, closeReply('1.1')] }, { code: 'transport_failed', phase: 'method', outcome: 'unknown', posts: 3 }],
      ['таймаут', { replies: [openReply('1.1'), { ...xmlReply(op.name, ok), delayMs: 1700 }, closeReply('1.1')], argv: ['--timeout-ms=10000,1000,10000'] }, { code: 'transport_timeout', phase: 'method', outcome: 'unknown', posts: 3 }],
      ['отказ входа', { replies: [faultReply(FAULT_TEXT)] }, { code: 'soap_fault', phase: 'open', outcome: 'not_sent', posts: 1 }],
      ['soap_response_limit (ответ > 1024 Б)', { contents: stringResult(op.name, { result: 0, message: 'Z'.repeat(1500) }), argv: ['--max-soap-response=1024'] }, { code: 'soap_response_limit', phase: 'method', outcome: 'unknown', posts: 3 }],
      ['frame_limit, Result=0 (Value наследника длиннее кадра 4096 Б)', { responseBudgetTest: true, contents: derived(op.name, 0), argv: ['--max-frame-bytes=4096'] }, { code: 'frame_limit', phase: 'deliver', outcome: 'executed_unreadable', posts: 3 }],
      ['--max-input-bytes (JSON-RPC -32600, исхода инструмента нет)', { args: { ...op.args, наполнитель: filler }, argv: ['--max-input-bytes=1024'] }, { rpc: true, posts: 0 }],
      ['invalid_arguments (лишний аргумент)', { args: { ...op.args, ЛИШНИЙ: 1 }, replies: [] }, { code: 'invalid_arguments', phase: 'validate', outcome: 'not_sent', posts: 0 }],
      ['invalid_arguments (крупный запрос)', { args: { ...op.args, ЛИШНИЙ: filler }, replies: [] }, { code: 'invalid_arguments', phase: 'validate', outcome: 'not_sent', posts: 0 }],
      ['чужая ссылка сеанса', { args: { ...op.args, sessionRef: 'ref_чужая' }, replies: [] }, { code: 'ref_invalid', phase: 'resolve', outcome: 'not_sent', posts: 0 }],
    ];
    for (const [label, extra, expect] of scenarios) {
      const { args = op.args, ...rest } = extra;
      const result = await callOnceRaw({ name: op.name, args, ...rest });
      const text = `${op.name} ${label}`;
      assertExact(text, result, expect);
      for (const secret of op.secrets) assertDiagnosticsAbsent(result, text, secret);
    }
  }
});

test('GUID запроса: Value допустимого наследника с ключом сеанса и GUID — unsafe_output (ключ — всегда), точный исход до поиска; GUID запроса и ключ отсутствуют в диагностике', async () => {
  for (const op of OPS) {
    const typed = `<${op.name}Result xmlns:i="http://www.w3.org/2001/XMLSchema-instance" i:type="StringResult"><Result>0</Result><Value>${KEY.toUpperCase()}</Value></${op.name}Result>`;
    const result = await callOnce({ name: op.name, args: op.args, key: KEY, contents: typed });
    assertExact(`${op.name} unsafe_output`, result, { code: 'unsafe_output', phase: 'deliver', outcome: 'executed_unreadable', posts: 3 });
    // Ищем и исходный ключ, и ФАКТИЧЕСКУЮ переданную в Value строку (верхний регистр): иглы строятся от каждой.
    for (const secret of [KEY, KEY.toUpperCase(), ...op.secrets]) assertDiagnosticsAbsent(result, `${op.name} unsafe_output`, secret);
  }
});

test('при запрете внутреннего сеанса и при ссылке сеанса (rig, один POST): internal_session_denied, без квитанции, Fault, чужая и просроченная ссылка — GUID отсутствует во всей выдаче; метод отправляется ровно один раз либо ни разу', async () => {
  for (const op of OPS) {
    const entry = entryOf(op.name);
    const silent = rig({ replies: [xmlReply(op.name, '')] });
    const absent = await silent.run(entry, { ...op.args, sessionRef: silent.openRef() });
    assert.deepEqual([absent.isError, (absent.structuredContent as AbsentReceiptBranch).mcp.outcome, silent.calls.length], [true, 'unknown', 1], `${op.name}: без квитанции`);
    const broken = rig({ replies: [faultReply(`сбой ${op.secrets.join(' ')}`)] });
    const failed = await broken.run(entry, { ...op.args, sessionRef: broken.openRef() });
    assert.deepEqual([failed.isError, errorOf(failed).code, errorOf(failed).outcome, broken.calls.length], [true, 'soap_fault', 'unknown', 1], `${op.name}: Fault`);
    const kit = rig({ replies: [xmlReply(op.name, '')] });
    const foreign = await kit.run(entry, { ...op.args, sessionRef: 'ref_чужая' });
    assert.deepEqual([errorOf(foreign).code, errorOf(foreign).outcome, kit.calls.length], ['ref_invalid', 'not_sent', 0], `${op.name}: чужая ссылка`);
    const live = kit.openRef();
    kit.clock.advance(kit.budgets['ref-ttl'] * 1000 + 1);
    const expired = await kit.run(entry, { ...op.args, sessionRef: live });
    assert.deepEqual([errorOf(expired).code, errorOf(expired).outcome, kit.calls.length], ['ref_expired', 'not_sent', 0], `${op.name}: просроченная ссылка`);
    const denied = rig({ internalSession: 'deny', replies: [] });
    const refused = await denied.run(entry, op.args);
    assert.deepEqual([errorOf(refused).code, errorOf(refused).outcome, denied.calls.length], ['internal_session_denied', 'not_sent', 0], `${op.name}: запрет внутреннего сеанса`);
    for (const [label, result] of [['без квитанции', absent], ['Fault', failed], ['чужая ссылка', foreign], ['просроченная ссылка', expired], ['запрет', refused]] as [string, ToolResult][]) {
      for (const secret of op.secrets) assertDiagnosticsAbsent(inProcess(result), `${op.name}: ${label}`, secret);
    }
  }
});

test('граница защиты: эхо GUID СЛУЖБОЙ в ErrorMessage — данные ответа, а не диагностика MCP: при rejected текст выдаётся как пришёл, --service-messages=hide его убирает; в stderr GUID нет в любом случае; метод передаёт GUID службе ровно один раз (в теле метода есть, во входе и закрытии нет)', async () => {
  for (const op of OPS) {
    const echoed = await callOnce({ name: op.name, args: op.args, contents: stringResult(op.name, { result: -1, message: op.secrets[0] }) });
    assertExact(`${op.name}: эхо`, echoed, { service: 'rejected', posts: 3 });
    // `as`: данные ответа — квитанция службы (Receipt)
    assert.equal((echoed.frame.structuredContent.data as Receipt).ErrorMessage, op.secrets[0], `${op.name}: show — допустимый текст службы выдаётся`);
    assertValueAbsent(echoed.run.stderr, `${op.name}: stderr при эхо`, op.secrets[0]);
    const hidden = await callOnce({ name: op.name, args: op.args, contents: stringResult(op.name, { result: -1, message: op.secrets[0] }), argv: ['--service-messages=hide'] });
    assert.equal('ErrorMessage' in (hidden.frame.structuredContent.data as Receipt), false, `${op.name}: hide убирает ErrorMessage`);
    assertValueAbsent(JSON.stringify(hidden.frame), `${op.name}: hide`, op.secrets[0]);
    const { run } = await callOnce({ name: op.name, args: op.args, contents: stringResult(op.name, { result: 0 }) });
    assert.equal(run.posts.length, 3, op.name);
    for (const secret of op.secrets) {
      // `!`: у запуска три POST (вход, метод, закрытие); иначе TypeError, как и раньше
      assert.ok(bodiesOf(run)[1]!.includes(secret), `${op.name}: GUID передан службе`);
      assert.ok(!bodiesOf(run)[0]!.includes(secret) && !bodiesOf(run)[2]!.includes(secret), `${op.name}: вход и закрытие GUID не несут`);
    }
    assert.ok(!run.stderr.includes(KEYS.internal), op.name);
  }
});

// ───────────── GetAnyData: строка data и элементы ответа ─────────────

test('GetAnyData: у КАЖДОГО из 17 сценариев сначала точный исход (код, фаза, исход, число POST), затем строка data запроса и секретный элемент ответа отсутствуют в stderr, ошибках MCP и служебном блоке mcp; у успеха элемент в data есть — ради него операция и вызывается', async () => {
  const name = 'GetAnyData';
  const big = `${DATA_SECRET}${'x'.repeat(1500)}`;
  const withSecret = strings([RESP_SECRET, 'второй']);
  const scenarios: [label: string, extra: Extra, expect: Expect, secrets: string[]][] = [
    ['успех', { contents: withSecret }, { ok: true, posts: 3 }, [DATA_SECRET, RESP_SECRET]],
    ['нет результата', { contents: '' }, { service: 'unknown', posts: 3 }, [DATA_SECRET]],
    ['bad_receipt (чужой элемент с секретом)', { contents: wrap('GetAnyDataResult', tag('item', RESP_SECRET)) }, { code: 'bad_receipt', phase: 'method', outcome: 'unknown', posts: 3 }, [DATA_SECRET, RESP_SECRET]],
    ['xml_invalid (неэкранированный амперсанд рядом с секретом)', { contents: wrap('GetAnyDataResult', `<string>${RESP_SECRET} & ${DATA_SECRET}</string>`) }, { code: 'xml_invalid', phase: 'method', outcome: 'unknown', posts: 3 }, [DATA_SECRET, RESP_SECRET]],
    ['Fault с секретами в тексте', { replies: [openReply('1.1'), faultReply(`сбой ${DATA_SECRET} ${RESP_SECRET}`), closeReply('1.1')] }, { code: 'soap_fault', phase: 'method', outcome: 'unknown', posts: 3 }, [DATA_SECRET, RESP_SECRET]],
    ['HTTP 503 с секретами в теле', { replies: [openReply('1.1'), { status: 503, body: `недоступно ${DATA_SECRET} ${RESP_SECRET}`, contentType: 'text/plain' }, closeReply('1.1')] }, { code: 'http_status', phase: 'method', outcome: 'unknown', posts: 3 }, [DATA_SECRET, RESP_SECRET]],
    ['обрыв', { replies: [openReply('1.1'), { destroy: true }, closeReply('1.1')] }, { code: 'transport_failed', phase: 'method', outcome: 'unknown', posts: 3 }, [DATA_SECRET]],
    ['таймаут (ответ с секретом запоздал)', { replies: [openReply('1.1'), { ...xmlReply(name, withSecret), delayMs: 1700 }, closeReply('1.1')], argv: ['--timeout-ms=10000,1000,10000'] }, { code: 'transport_timeout', phase: 'method', outcome: 'unknown', posts: 3 }, [DATA_SECRET, RESP_SECRET]],
    ['отказ входа', { replies: [faultReply(FAULT_TEXT)] }, { code: 'soap_fault', phase: 'open', outcome: 'not_sent', posts: 1 }, [DATA_SECRET]],
    ['soap_response_limit (ответ > 1024 Б с секретом)', { contents: strings([RESP_SECRET, 'Z'.repeat(1500)]), argv: ['--max-soap-response=1024'] }, { code: 'soap_response_limit', phase: 'method', outcome: 'unknown', posts: 3 }, [DATA_SECRET, RESP_SECRET]],
    ['soap_request_limit (запрос > 1024 Б)', { args: { data: big }, contents: strings(['ok']), argv: ['--max-soap-request=1024'] }, { code: 'soap_request_limit', phase: 'validate', outcome: 'not_sent', posts: 0 }, [DATA_SECRET, big]],
    ['--max-input-bytes (JSON-RPC -32600)', { args: { data: big }, contents: strings(['ok']), argv: ['--max-input-bytes=1024'] }, { rpc: true, posts: 0 }, [DATA_SECRET, big]],
    ['invalid_arguments (лишний аргумент)', { args: { data: DATA_SECRET, ЛИШНИЙ: 1 }, replies: [] }, { code: 'invalid_arguments', phase: 'validate', outcome: 'not_sent', posts: 0 }, [DATA_SECRET]],
    ['invalid_arguments (data не строка, секрет в лишнем поле)', { args: { data: 5, ЛИШНИЙ: DATA_SECRET }, replies: [] }, { code: 'invalid_arguments', phase: 'validate', outcome: 'not_sent', posts: 0 }, [DATA_SECRET]],
    ['чужая ссылка сеанса', { args: { data: DATA_SECRET, sessionRef: 'ref_чужая' }, replies: [] }, { code: 'ref_invalid', phase: 'resolve', outcome: 'not_sent', posts: 0 }, [DATA_SECRET]],
    ['unsafe_output (элемент равен паролю оператора, рядом секрет)', { contents: strings([RESP_SECRET, CREDENTIALS.password]) }, { code: 'unsafe_output', phase: 'deliver', outcome: 'executed_unreadable', posts: 3 }, [DATA_SECRET, RESP_SECRET, CREDENTIALS.password]],
    ['unsafe_output (элемент содержит ключ сеанса)', { contents: strings([`${RESP_SECRET} ${KEY}`]), key: KEY }, { code: 'unsafe_output', phase: 'deliver', outcome: 'executed_unreadable', posts: 3 }, [DATA_SECRET, RESP_SECRET, KEY]],
  ];
  for (const [label, extra, expect, secrets] of scenarios) {
    const { args = { data: DATA_SECRET }, ...rest } = extra;
    const result = await callOnceRaw({ name, args, ...rest });
    const text = `${name} ${label}`;
    assertExact(text, result, expect);
    for (const secret of secrets) assertDiagnosticsAbsent(result, text, secret);
  }
  const success = await callOnce({ name, args: { data: DATA_SECRET }, contents: withSecret });
  assert.deepEqual(success.frame.structuredContent.data, [RESP_SECRET, 'второй'], 'в data значение есть');
  assert.equal(success.frame.content[0].text, JSON.stringify(success.frame.structuredContent), 'content — полная копия structuredContent');
  assertValueAbsent(success.run.stderr, 'успех: stderr', RESP_SECRET);
});

test('GetAnyData: маркер с кавычкой и переводом строки в data запроса и в элементе ответа проверяется как строка (JSON экранирует его в тексте, поэтому поиск идёт по разобранным строкам): invalid_arguments, Fault, soap_response_limit, unsafe_output — отсутствует в диагностике; в теле метода передан без искажений', async () => {
  const name = 'GetAnyData';
  const scenarios: [label: string, extra: Extra, expect: Expect][] = [
    ['invalid_arguments', { args: { data: ESCAPED_MARKER, ЛИШНИЙ: 1 }, replies: [] }, { code: 'invalid_arguments', phase: 'validate', outcome: 'not_sent', posts: 0 }],
    ['Fault с маркером', { args: { data: ESCAPED_MARKER }, replies: [openReply('1.1'), faultReply(`сбой ${ESCAPED_MARKER}`), closeReply('1.1')] }, { code: 'soap_fault', phase: 'method', outcome: 'unknown', posts: 3 }],
    ['soap_response_limit', { args: { data: ESCAPED_MARKER }, contents: strings([`${ESCAPED_MARKER}${'Z'.repeat(1500)}`]), argv: ['--max-soap-response=1024'] }, { code: 'soap_response_limit', phase: 'method', outcome: 'unknown', posts: 3 }],
    ['unsafe_output', { args: { data: ESCAPED_MARKER }, contents: strings([ESCAPED_MARKER, CREDENTIALS.password]) }, { code: 'unsafe_output', phase: 'deliver', outcome: 'executed_unreadable', posts: 3 }],
  ];
  for (const [label, extra, expect] of scenarios) {
    const { args, ...rest } = extra;
    const result = await callOnce({ name, args, ...rest });
    assertExact(`${name} ${label}`, result, expect);
    assertDiagnosticsAbsent(result, `${name} ${label}`, ESCAPED_MARKER);
  }
  const { run } = await callOnce({ name, args: { data: ESCAPED_MARKER }, contents: strings(['ok']) });
  assert.ok(bodiesOf(run)[1]!.includes(`<data>${escapeText(ESCAPED_MARKER)}</data>`), 'в запросе службе значение передано точно (XML-экранирование только &, <, >)');   // `!`: тело метода — второй из трёх POST
});

test('граница защиты GetAnyData: эхо data СЛУЖБОЙ в элементе ответа — данные ответа (в data выдаётся как пришло); в stderr значения нет; метод передаёт data службе ровно один раз', async () => {
  const name = 'GetAnyData';
  const { run, frame } = await callOnce({ name, args: { data: DATA_SECRET }, contents: strings([DATA_SECRET]) });
  assert.deepEqual(frame.structuredContent.data, [DATA_SECRET]);
  assertValueAbsent(run.stderr, 'stderr', DATA_SECRET);
  assert.equal(run.posts.length, 3);
  assert.ok(bodiesOf(run)[1]!.includes(DATA_SECRET) && !bodiesOf(run)[0]!.includes(DATA_SECRET) && !bodiesOf(run)[2]!.includes(DATA_SECRET));   // `!`: три POST
});
