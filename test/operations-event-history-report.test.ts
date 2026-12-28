// История событий из архива (S2): GetEventHistoryResultCount, GetEventHistoryResult (paging native) и CloseEventHistorySession на НАСТОЯЩИХ модулях ядра с Post-двойником (session-kit.ts): ссылки сеанса и отчёта
// публикует тест, ключи службы — синтетические маркеры. Проверяется вход и выход по WSDL: точные тела POST обеих версий SOAP, обязательный скалярный результат (xs:int: пропуск — xml_invalid, xsi:nil — bad_receipt),
// (fields/offset/count буквально, порядок и повторы fields, Values[i] ↔ fields[i], позиции nil, пустое ≠ пропуск, значения anyType без потерь, два вызова — два POST, локального курсора нет),
// (пропуск результата — Absent), граница кадра по байту (предел --max-soap-response — в operations-event-history-transport.test.ts: у Post-двойника его нет), ссылки, закрытие (только полная квитанция закрывает ссылку, повторов и закрытия «за пользователя» нет),
// (подтверждённое закрытие сеанса инвалидирует отчёты, неподтверждённое — нет) и утечки (ключи сеанса и отчёта на маркерах при всех исходах). Службы нет: двойник и синтетические значения.
import assert from 'node:assert/strict';
import test from 'node:test';
import { fault } from './helpers/expected-xml.ts';
import { xmlReply } from './helpers/integ-samples.ts';
import { assertKeyAbsent, wholeText } from './helpers/leak-detect.ts';
import { bodyOf, closeReply, continueReply, opOf, sessionRig } from './helpers/session-kit.ts';
import { frameBytesOf } from './helpers/contract-doubles.ts';
import { G, NIL_GUID, REPORT_KEY, SKEYS, VERSIONS, anyNil, anyPlain, anyTyped, closeBody, closeReplyEmpty, countBody, countReply, eventObjectXml, resultBody, resultReply } from './helpers/event-history-kit.ts';
import { BINARY_GUID, FOREIGN_BINARY_GUID, guidByteOrders, spaceEncodedKey } from './helpers/key-forms.ts';
import type { Failure, JsonObject, LimitInfo, Operation, RefKind, Warning } from '../contracts/kernel.d.mts';
import type { RigOptions, RigReply } from './helpers/session-kit.ts';

/** Кадр результата так, как его читает тест: `mcp`, `error` (и `error.limit`) в типе обязательны — тест читает их без проверки ветви выдачи, при отсутствии — TypeError, как и раньше; `data` — по форме, заданной аргументом-типом вызова. */
type Frame<D = unknown> = {
  readonly isError?: boolean | undefined;
  readonly content: readonly [{ readonly type: string; readonly text: string }];
  readonly structuredContent: {
    readonly data: D;
    readonly mcp: { readonly outcome?: string; readonly dataState?: string; readonly page?: unknown; readonly warnings: readonly Warning[] };
    readonly error: Failure['error'] & { readonly limit: LimitInfo };
  };
};
/** Значение anyType и событие архива в выдаче GetEventHistoryResult; список событий и Values непусты по замыслу тестов (читаются [0]). */
type Value = { readonly type?: string; readonly lexical: string; readonly children: readonly { readonly text: string }[] };
type EventRow = { readonly Values: readonly [Value, ...Value[]] };
type Events = readonly [EventRow, ...EventRow[]];
type Kit = Omit<ReturnType<typeof sessionRig>, 'run'> & { readonly run: <D = unknown>(op: Operation, args: Readonly<JsonObject>) => Promise<Frame<D>> };

const COUNT = opOf('GetEventHistoryResultCount');
const RESULT = opOf('GetEventHistoryResult');
const CLOSE = opOf('CloseEventHistorySession');
const CLOSE_SESSION = opOf('CloseSession');
const CONTINUE_SESSION = opOf('ContinueSession');
const errorOf = (frame: Frame) => frame.structuredContent.error;
const faultReply = { status: 500, body: fault({ text: 'SYNTH-FAULT-TEXT' }), contentType: 'text/xml; charset=utf-8' };
const usable = (kit: Kit, ref: string, kind: RefKind = 'report') => { try { kit.refs.resolve(ref, kind); return true; } catch { return false; } };
/** Исполнитель с опубликованным сеансом и отчётом (дочерней ссылкой); возвращает { kit, session, report }. */
function rigWith(options: RigOptions, reportKey: string = SKEYS.report) {
  // `as`: исполнитель возвращает ToolResult; тест читает кадр по форме Frame.
  const kit = sessionRig(options) as Kit;
  const session = kit.openRef();
  return { kit, session, report: kit.reportRef(session, reportKey) };
}
const args = ({ session, report }: { session: string; report: string }, extra: JsonObject = {}) => ({ sessionRef: session, reportRef: report, ...extra });

// ───────────── GetEventHistoryResultCount ─────────────

test('Count: точное тело POST обеих версий SOAP (sessionID, eventHistorySessionID — ключи подставляет MCP), data — число, один POST; ключи в выдаче отсутствуют', async () => {
  for (const version of VERSIONS) {
    const rig = rigWith({ version, replies: [countReply('3', version)] });
    const frame = await rig.kit.run(COUNT, args(rig));
    assert.deepEqual([frame.isError, frame.structuredContent.data, frame.structuredContent.mcp, rig.kit.calls.length], [undefined, 3, {}, 1], `SOAP ${version}`);
    assert.equal(bodyOf(rig.kit), countBody(version), `SOAP ${version}: тело`);
    for (const key of [SKEYS.session, SKEYS.report]) assertKeyAbsent(wholeText(frame), 'выдача', key);
  }
});

test('Count: значения xs:int на границах и в допустимой лексике (ведущие нули, плюс, пробелы XSD) выдаются числом; вне диапазона, нечисловое, пустое, дробное — xml_invalid без data (исход null)', async () => {
  const good: [text: string, value: number][] = [['0', 0], ['1', 1], ['2147483647', 2147483647], ['-1', -1], ['-2147483648', -2147483648], ['007', 7], ['+4', 4], [' 3\n', 3]];
  for (const [text, value] of good) {
    const rig = rigWith({ replies: [countReply(text)] });
    const frame = await rig.kit.run(COUNT, args(rig));
    assert.deepEqual([frame.isError, frame.structuredContent.data], [undefined, value], JSON.stringify(text));
  }
  for (const text of ['2147483648', '-2147483649', 'abc', '', '1.5', '1e3', '0x10']) {
    const rig = rigWith({ replies: [countReply(text)] });
    const frame = await rig.kit.run(COUNT, args(rig));
    assert.deepEqual([frame.isError, errorOf(frame).code, errorOf(frame).outcome, 'data' in frame.structuredContent], [true, 'xml_invalid', null, false], JSON.stringify(text));
    assert.equal(rig.kit.calls.length, 1, 'повторов нет');
  }
});

test('Count: результат обязателен — пропуск элемента даёт xml_invalid (не Absent, не 0), xsi:nil — bad_receipt, повтор элемента — ошибка; SOAP Fault и HTTP 500/503 и обрыв — свои исходы без data; текст Fault не выдаётся; повторов нет', async () => {
  const nil = xmlReply('GetEventHistoryResultCount', '<GetEventHistoryResultCountResult xmlns:i="http://www.w3.org/2001/XMLSchema-instance" i:nil="true"/>');
  const twice = xmlReply('GetEventHistoryResultCount', '<GetEventHistoryResultCountResult>1</GetEventHistoryResultCountResult><GetEventHistoryResultCountResult>1</GetEventHistoryResultCountResult>');
  const cases: [label: string, reply: RigReply | undefined, code: string | null][] = [['пропуск', countReply(undefined), 'xml_invalid'], ['xsi:nil', nil, 'bad_receipt'], ['два результата', twice, null], ['Fault', faultReply, 'soap_fault'], ['HTTP 503', { status: 503, body: 'x', contentType: 'text/plain' }, 'http_status'], ['обрыв', undefined, 'transport_failed']];
  for (const [label, reply, code] of cases) {
    const rig = rigWith({ replies: reply === undefined ? [] : [reply] });
    const frame = await rig.kit.run(COUNT, args(rig));
    assert.equal(frame.isError, true, label);
    if (code !== null) assert.equal(errorOf(frame).code, code, label);
    assert.deepEqual(['data' in frame.structuredContent, rig.kit.calls.length], [false, 1], label);
    assert.ok(!JSON.stringify(frame).includes('SYNTH-FAULT-TEXT'), label);
    assert.ok(usable(rig.kit, rig.report), `${label}: чтение ссылку не расходует`);
  }
});

test('Count: нет sessionRef или reportRef — invalid_arguments; reportRef другого вида, ссылка отчёта другого сеанса, неизвестная, закрытая, истёкшая — ref_invalid/ref_expired; во всех случаях ноль POST, исход null (чтение)', async () => {
  const rig = rigWith({ replies: [countReply('1')], budgets: { 'ref-ttl': 100 } });
  const otherSession = rig.kit.openRef(SKEYS.second);
  const otherReport = rig.kit.reportRef(otherSession, '94949494-9494-4494-8494-949494949494');
  const cases: [label: string, input: JsonObject, code: string][] = [['без reportRef', { sessionRef: rig.session }, 'invalid_arguments'], ['без sessionRef', { reportRef: rig.report }, 'invalid_arguments'], ['reportRef — ссылка сеанса', { sessionRef: rig.session, reportRef: rig.session }, 'ref_invalid'],
    ['sessionRef — ссылка отчёта', { sessionRef: rig.report, reportRef: rig.report }, 'ref_invalid'], ['отчёт чужого сеанса', { sessionRef: rig.session, reportRef: otherReport }, 'ref_invalid'], ['неизвестная', { sessionRef: rig.session, reportRef: 'rpt_ссылка-которой-не-выдавали' }, 'ref_invalid']];
  for (const [label, input, code] of cases) {
    const frame = await rig.kit.run(COUNT, input);
    assert.deepEqual([errorOf(frame)?.code, errorOf(frame)?.outcome, rig.kit.calls.length], [code, null, 0], label);
  }
  const old = rigWith({ replies: [countReply('1')], budgets: { 'ref-ttl': 10 } });
  old.kit.clock.advance(10_000);
  const expired = await old.kit.run(COUNT, args(old));
  assert.deepEqual([errorOf(expired).code, old.kit.calls.length], ['ref_expired', 0]);
});

// ───────────── GetEventHistoryResult: вход ─────────────

test('Result: fields пропущен / [] / три GUID с повтором и неизвестным; offset и count — 0/0, отрицательные, 2147483647 — передаются БУКВАЛЬНО в порядке WSDL (sessionID, eventHistorySessionID, fields, offset, count); обе версии SOAP; один POST на вызов', async () => {
  const fields = [G(3), G(1), G(3), NIL_GUID, '71B03D7B-2E11-47CD-BF47-ADAF320AEB10'];
  const inputs = [{ offset: 0, count: 0 }, { offset: 5, count: 100 }, { offset: -1, count: -7 }, { offset: 2147483647, count: 2147483647 }, { fields: [], offset: 0, count: 10 }, { fields, offset: 10, count: 3 }, { fields: [G(9)], offset: 0, count: 1 }];
  const seen = new Set();
  for (const version of VERSIONS) for (const input of inputs) {
    const rig = rigWith({ version, replies: [resultReply([], version)] });
    const frame = await rig.kit.run(RESULT, args(rig, input));
    assert.equal(frame.isError, undefined, JSON.stringify(input).slice(0, 60));
    assert.equal(bodyOf(rig.kit), resultBody(version, input), `SOAP ${version}: ${JSON.stringify(input).slice(0, 70)}`);
    assert.equal(rig.kit.calls.length, 1);
    seen.add(bodyOf(rig.kit));
  }
  assert.equal(seen.size, inputs.length * 2, 'каждый вход даёт своё тело (пропуск fields ≠ [] ≠ список)');
});

test('Result: нет offset или count, дробные, вне int, строки, fields: null и не-GUID в fields, mcpCursor (страниц нет у native), неизвестный ключ — invalid_arguments, not_sent не применяется к чтению (исход null), ноль POST; значения клиента не отражаются', async () => {
  const bad: [label: string, input: JsonObject][] = [['без offset', { count: 1 }], ['без count', { offset: 0 }], ['offset 1.5', { offset: 1.5, count: 1 }], ['count 2147483648', { offset: 0, count: 2147483648 }], ['offset -2147483649', { offset: -2147483649, count: 1 }], ['offset "0"', { offset: '0', count: 1 }],
    ['fields: null', { fields: null, offset: 0, count: 1 }], ['fields не GUID', { fields: ['SYNTH-NOT-A-GUID'], offset: 0, count: 1 }], ['fields: строка', { fields: G(1), offset: 0, count: 1 }], ['mcpCursor', { offset: 0, count: 1, mcpCursor: 'c_x' }], ['лишний ключ', { offset: 0, count: 1, limit: 5 }]];
  for (const [label, input] of bad) {
    const rig = rigWith({ replies: [resultReply([])] });
    const frame = await rig.kit.run(RESULT, args(rig, input));
    assert.deepEqual([frame.isError, errorOf(frame).code, rig.kit.calls.length], [true, 'invalid_arguments', 0], label);
    assert.ok(!JSON.stringify(frame).includes('SYNTH-NOT-A'), `${label}: значение не отражается`);
  }
});

test('Result: reportRef другого вида, чужой отчёт, неизвестная и истёкшая ссылка — ref_invalid/ref_expired, ноль POST; отчёт, закрытый CloseEventHistorySession, и отчёт закрытого сеанса — ref_invalid без POST', async () => {
  const rig = rigWith({ replies: [closeReplyEmpty(), closeReply()] });
  const input = { offset: 0, count: 1 };
  assert.equal(errorOf(await rig.kit.run(RESULT, { sessionRef: rig.session, reportRef: rig.session, ...input })).code, 'ref_invalid');
  assert.equal(errorOf(await rig.kit.run(RESULT, { sessionRef: rig.session, reportRef: 'rpt_ссылка-которой-не-выдавали', ...input })).code, 'ref_invalid');
  assert.equal(rig.kit.calls.length, 0);
  assert.equal((await rig.kit.run(CLOSE, args(rig))).isError, undefined);
  const afterClose = await rig.kit.run(RESULT, args(rig, input));
  assert.deepEqual([errorOf(afterClose).code, errorOf(afterClose).outcome, rig.kit.calls.length], ['ref_invalid', null, 1], 'после подтверждённого закрытия отчёта — без POST');
  const second = rigWith({ replies: [closeReply()] });
  assert.equal((await second.kit.run(CLOSE_SESSION, { sessionRef: second.session })).isError, undefined);
  assert.equal(errorOf(await second.kit.run(RESULT, args(second, input))).code, 'ref_invalid', 'отчёт закрытого сеанса');
  const old = rigWith({ replies: [resultReply([])], budgets: { 'ref-ttl': 10 } });
  old.kit.clock.advance(10_000);
  assert.deepEqual([errorOf(await old.kit.run(RESULT, args(old, input))).code, old.kit.calls.length], ['ref_expired', 0]);
});

// ───────────── GetEventHistoryResult: выход ─────────────

test('Result: ArrayOfString внутри Values сохраняет позиции nil и пустых строк', async () => {
  const values = [anyTyped('ArrayOfString', ''),
    anyTyped('ArrayOfString', '<string i:nil="true"/><string/><string>архив</string><string i:nil="1"/>')];
  for (const version of VERSIONS) {
    const rig = rigWith({ version, replies: [resultReply([eventObjectXml(values)], version)] });
    const frame = await rig.kit.run<Events>(RESULT, args(rig, { offset: 0, count: 1 }));
    assert.equal(frame.isError, undefined, version);
    const [empty, mixed] = frame.structuredContent.data[0].Values;   // `!` ниже (mixed): у ответа два значения Values; иначе TypeError, как и раньше
    const string = (text: string) => ({ name: { uri: 'http://parsec.ru/Parsec3IntergationService', local: 'string' }, attributes: [], text });
    assert.equal(empty.lexical, '');
    assert.deepEqual(mixed!.children, [null, string(''), string('архив'), null]);
    assert.deepEqual(JSON.parse(frame.content[0].text), frame.structuredContent);
    assert.equal(rig.kit.calls.length, 1);
  }
});

for (const version of VERSIONS) {
  test(`Result SOAP ${version}: ArrayOfString отклоняет неверную лексику явного языка`, async () => {
    const value = anyTyped('ArrayOfString', '<string i:type="xs:language">en-US</string><string i:type="xs:language"> 123 </string>');
    const rig = rigWith({ version, replies: [resultReply([eventObjectXml([value])], version)] });
    const frame = await rig.kit.run(RESULT, args(rig, { offset: 0, count: 1 }));
    assert.deepEqual([frame.isError, errorOf(frame)?.code, errorOf(frame)?.outcome, 'data' in frame.structuredContent, rig.kit.calls.length],
      [true, 'xml_invalid', null, false, 1]);
    assert.deepEqual(JSON.parse(frame.content[0].text), frame.structuredContent);
  });

  test(`Result SOAP ${version}: ArrayOfString принимает xs:token и xs:language`, async () => {
    const value = anyTyped('ArrayOfString', '<string i:nil="false" i:type="xs:token">ok</string><string i:type="xs:language">ru</string>');
    const rig = rigWith({ version, replies: [resultReply([eventObjectXml([value])], version)] });
    const frame = await rig.kit.run<Events>(RESULT, args(rig, { offset: 0, count: 1 }));
    assert.equal(frame.isError, undefined);
    assert.deepEqual(frame.structuredContent.data[0].Values[0].children.map(({ text }) => text), ['ok', 'ru']);
    assert.deepEqual(JSON.parse(frame.content[0].text), frame.structuredContent);
    assert.equal(rig.kit.calls.length, 1);
  });

  test(`Result SOAP ${version}: whiteSpace проверяется по типу, порция сохраняет исходные строки`, async () => {
    const strings = ['<string i:type="xs:token"> a  b </string>', '<string i:type="xs:token">a b</string>',
      '<string i:type="xs:token">a&#x9;b</string>', '<string i:type="xs:normalizedString">a&#x9;b</string>',
      '<string i:type="xs:normalizedString">a  b</string>', '<string i:type="xs:language"> en </string>'];
    const value = anyTyped('ArrayOfString', strings.join(''));
    const rig = rigWith({ version, replies: [resultReply([eventObjectXml([value])], version)] });
    const frame = await rig.kit.run<Events>(RESULT, args(rig, { offset: 0, count: 1 }));
    assert.equal(frame.isError, undefined);
    assert.deepEqual(frame.structuredContent.data[0].Values[0].children.map(({ text }) => text),
      [' a  b ', 'a b', 'a\tb', 'a\tb', 'a  b', ' en ']);
    assert.deepEqual(JSON.parse(frame.content[0].text), frame.structuredContent);
    assert.equal(rig.kit.calls.length, 1);
  });

  test(`Result SOAP ${version}: ArrayOfString принимает nil=true с типом ms:guid`, async () => {
    const value = anyTyped('ArrayOfString', '<string>до</string><string xmlns:ms="http://microsoft.com/wsdl/types/" i:nil="true" i:type="ms:guid"/><string/>');
    const rig = rigWith({ version, replies: [resultReply([eventObjectXml([value])], version)] });
    const frame = await rig.kit.run<Events>(RESULT, args(rig, { offset: 0, count: 1 }));
    assert.equal(frame.isError, undefined);
    const children = frame.structuredContent.data[0].Values[0].children;
    assert.deepEqual(children.map((child) => child === null ? null : child.text), ['до', null, '']);
    assert.deepEqual(JSON.parse(frame.content[0].text), frame.structuredContent);
    assert.equal(rig.kit.calls.length, 1);
  });

  test(`Result SOAP ${version}: ArrayOfString отклоняет nil=false с типом xs:int`, async () => {
    const value = anyTyped('ArrayOfString', '<string>до</string><string i:nil="false" i:type="xs:int">7</string>');
    const rig = rigWith({ version, replies: [resultReply([eventObjectXml([value])], version)] });
    const frame = await rig.kit.run(RESULT, args(rig, { offset: 0, count: 1 }));
    assert.deepEqual([frame.isError, errorOf(frame)?.code, errorOf(frame)?.outcome, 'data' in frame.structuredContent, rig.kit.calls.length],
      [true, 'xml_invalid', null, false, 1]);
    assert.deepEqual(JSON.parse(frame.content[0].text), frame.structuredContent);
  });
}

test('Result: сторож проверяет исходную и схлопнутую лексики xs:token', async () => {
  const lexical = 'synthetic   report marker';
  const normalized = 'synthetic report marker';
  const reply = resultReply([eventObjectXml([anyTyped('xs:token', lexical)])]);
  const clear = rigWith({ replies: [reply] });
  const input = { offset: 0, count: 1 };
  assert.equal((await clear.kit.run<Events>(RESULT, args(clear, input))).structuredContent.data[0].Values[0].lexical, lexical);
  for (const key of [lexical, normalized]) {
    const rig = rigWith({ replies: [reply] });
    rig.kit.refs.publish(rig.kit.refs.prepare(rig.kit.refs.reserve('report'), key));
    const frame = await rig.kit.run(RESULT, args(rig, input));
    assert.deepEqual([errorOf(frame)?.code, 'data' in frame.structuredContent], ['unsafe_output', false]);
    assert.ok(!wholeText(frame).includes('synthetic'));
  }
});

for (const version of VERSIONS) for (const encoding of ['base64', 'hex'] as const) {
  test(`Result SOAP ${version}: xs:token с разделённым ${encoding} проверяется без изменения безопасного текста`, async () => {
    const key = SKEYS.report;
    const input = { offset: 0, count: 1 };
    const run = async (text: string) => {
      const wire = text.replace(/[\t\r\n]/g, (char) => `&#${char.charCodeAt(0)};`);
      const reply = resultReply([eventObjectXml([anyTyped('xs:token', wire)])], version);
      const rig = rigWith({ version, replies: [reply] });
      const frame = await rig.kit.run<Events>(RESULT, args(rig, input));
      assert.equal(rig.kit.calls.length, 1);
      assert.deepEqual(JSON.parse(frame.content[0].text), frame.structuredContent);
      return frame;
    };
    const foreign = `fedcba98${key.slice(8)}`;
    const variants = (value: string) => {
      const encoded = Buffer.from(value).toString(encoding);
      return [[...encoded].join(' '), encoded.match(/.{1,5}/g)!.join('\t \r\n')];   // `!`: непустая строка всегда совпадает с шаблоном
    };
    for (const text of [...variants(foreign), ...variants('audit text '.repeat(15))]) {
      const frame = await run(text);
      assert.equal(frame.structuredContent.data[0].Values[0].lexical, text);
    }
    for (const text of variants(key)) {
      const frame = await run(text);
      assert.deepEqual([errorOf(frame)?.code, 'data' in frame.structuredContent], ['unsafe_output', false]);
      assert.ok(!wholeText(frame).includes(JSON.stringify(text)));
    }
  });
}

for (const version of VERSIONS) for (const encoding of ['base64', 'hex'] as const) {
  test(`Result SOAP ${version}: GUID 16 байт в xs:token, ${encoding}`, async () => {
    const run = async (texts: readonly string[], type = 'xs:token') => {
      const values = texts.map((text) => anyTyped(type, text.replace(/[\t\r\n]/g, (char) => `&#${char.charCodeAt(0)};`)));
      const rig = rigWith({ version, replies: [resultReply([eventObjectXml(values)], version)] });
      rig.kit.refs.publish(rig.kit.refs.prepare(rig.kit.refs.reserve('report'), BINARY_GUID));
      const frame = await rig.kit.run<Events>(RESULT, args(rig, { offset: 0, count: 1 }));
      assert.equal(rig.kit.calls.length, 1);
      assert.deepEqual(JSON.parse(frame.content[0].text), frame.structuredContent);
      return frame;
    };
    const random = Buffer.from('81704735cba57be961dd0858c5bad333', 'hex');
    const foreign = [...guidByteOrders(FOREIGN_BINARY_GUID), random];
    const safeTexts = foreign.map((bytes) => spaceEncodedKey(bytes.toString(encoding)));
    const safe = await run(safeTexts);
    assert.deepEqual(safe.structuredContent.data[0].Values.map(({ lexical }) => lexical), safeTexts);
    const typed = foreign.map((bytes) => Buffer.concat([Buffer.from('fixture:'), bytes]).toString('base64'));
    const binary = await run(typed, 'xs:base64Binary');
    assert.deepEqual(binary.structuredContent.data[0].Values.map(({ lexical }) => lexical), typed);
    for (const bytes of guidByteOrders(BINARY_GUID)) {
      const codes = encoding === 'hex' ? ['hex'] as const : ['base64', 'base64url'] as const;
      for (const code of codes) {
        const text = spaceEncodedKey(bytes.toString(code));
        const frame = await run([text]);
        assert.deepEqual([errorOf(frame)?.code, 'data' in frame.structuredContent], ['unsafe_output', false]);
        assert.ok(!wholeText(frame).includes(JSON.stringify(text)));
      }
    }
  });
}

test('Result: xs:hexBinary проверяется как байты GUID, безопасный текст сохраняется', async () => {
  const key = SKEYS.report;
  const run = async (guid: string) => {
    const bytes = Buffer.from(guid.replaceAll('-', ''), 'hex');
    bytes.subarray(0, 4).reverse();
    bytes.subarray(4, 6).reverse();
    bytes.subarray(6, 8).reverse();
    const hex = ` ${bytes.toString('hex')} `;
    const reply = resultReply([eventObjectXml([anyTyped('xs:hexBinary', hex)])]);
    const rig = rigWith({ replies: [reply] });
    const frame = await rig.kit.run<Events>(RESULT, args(rig, { offset: 0, count: 1 }));
    return { frame, hex };
  };
  const safe = await run(`fedcba98${key.slice(8)}`);
  assert.equal(safe.frame.structuredContent.data[0].Values[0].lexical, safe.hex);
  const own = await run(key);
  assert.deepEqual([errorOf(own.frame)?.code, 'data' in own.frame.structuredContent], ['unsafe_output', false]);
});

test('Result: атрибут nil-позиции ArrayOfString проходит проверку известных ключей', async () => {
  const value = anyTyped('ArrayOfString', `<string i:nil="true" tag="${SKEYS.report}"/>`);
  const rig = rigWith({ replies: [resultReply([eventObjectXml([value])])] });
  const frame = await rig.kit.run(RESULT, args(rig, { offset: 0, count: 1 }));
  assert.deepEqual([frame.isError, errorOf(frame)?.code, 'data' in frame.structuredContent], [true, 'unsafe_output', false]);
  assertKeyAbsent(wholeText(frame), 'атрибут nil-позиции', SKEYS.report);
});

test('Result, родной выход: порядок значений Values = порядку fields (повторы и неизвестные GUID не пропадают, позиция nil — null), значения anyType по фактическому xsi:type без потерь (строка с пробелами и спецсимволами, int, dateTime, boolean, guid, безтиповое, пустое), nil-позиция EventObject — null, EventObject без Values и с пустым Values различаются; обе версии SOAP', async () => {
  const eventA = eventObjectXml([anyTyped('xs:string', '  Тестовый &amp; сын &lt;1&gt;  '), anyTyped('xs:int', '-7'), anyTyped('xs:dateTime', '2026-09-01T08:30:00.1234567+03:00'), anyTyped('xs:boolean', 'true'), anyNil(), anyPlain('без типа'), anyTyped('xs:string', ''), anyTyped('xs:string', G(0x21))]);
  const eventB = eventObjectXml([]);
  const eventC = eventObjectXml(undefined);
  const events = [eventA, null, eventB, eventC, eventObjectXml([anyNil()])];
  const expected = [{ Values: [{ type: 'xs:string', lexical: '  Тестовый & сын <1>  ' }, { type: 'xs:int', lexical: '-7' }, { type: 'xs:dateTime', lexical: '2026-09-01T08:30:00.1234567+03:00' }, { type: 'xs:boolean', lexical: 'true' }, null, { lexical: 'без типа' },
    { type: 'xs:string', lexical: '' }, { type: 'xs:string', lexical: G(0x21) }] }, null, { Values: [] }, {}, { Values: [null] }];
  for (const version of VERSIONS) {
    const rig = rigWith({ version, replies: [resultReply(events, version)] });
    const frame = await rig.kit.run<Events>(RESULT, args(rig, { fields: [G(1), G(1), NIL_GUID, G(2), G(3), G(4), G(5), G(6)], offset: 0, count: 5 }));
    assert.equal(frame.isError, undefined, `SOAP ${version}`);
    assert.deepEqual(frame.structuredContent.data, expected, `SOAP ${version}`);
    assert.equal(Object.hasOwn(frame.structuredContent.data[3]!, 'Values'), false, 'пропуск Values ≠ пустой Values');
    assert.equal(frame.structuredContent.mcp.page, undefined, 'у native страниц MCP нет');
    assert.equal(frame.content[0].text, JSON.stringify(frame.structuredContent));
  }
});

test('Result: Values сохраняет точную 64-битную лексику, GUID по фактическому типу, дерево и явный объявленный тип без $type', async () => {
  const values = [
    anyTyped('xs:long', '-9223372036854775808'), anyTyped('xs:long', '9223372036854775807'),
    anyTyped('xs:long', '9007199254740993'), anyTyped('xs:unsignedLong', '18446744073709551615'),
    `<anyType xmlns:ms="http://microsoft.com/wsdl/types/" xmlns:i="http://www.w3.org/2001/XMLSchema-instance" i:type="ms:guid">${NIL_GUID}</anyType>`,
    '<anyType><e:Node xmlns:e="urn:synthetic" index="7">текст</e:Node></anyType>',
  ];
  const xml = eventObjectXml(values).replace('<EventObject>', '<EventObject xmlns:i="http://www.w3.org/2001/XMLSchema-instance" i:type="EventObject">');
  const rig = rigWith({ replies: [resultReply([xml]), resultReply([eventObjectXml([anyTyped('xs:unsignedLong', '18446744073709551616')])])] });
  const input = args(rig, { offset: 0, count: 1 });
  const frame = await rig.kit.run<Events>(RESULT, input);
  assert.equal(frame.isError, undefined);
  const [event] = frame.structuredContent.data;
  assert.deepEqual(Object.keys(event), ['Values']);
  assert.deepEqual(event.Values.slice(0, 5), [
    { type: 'xs:long', lexical: '-9223372036854775808' }, { type: 'xs:long', lexical: '9223372036854775807' },
    { type: 'xs:long', lexical: '9007199254740993' }, { type: 'xs:unsignedLong', lexical: '18446744073709551615' },
    { type: '{http://microsoft.com/wsdl/types/}guid', lexical: NIL_GUID },
  ]);
  assert.deepEqual(event.Values[5]!.children, [{ name: { uri: 'urn:synthetic', local: 'Node' }, attributes: [{ name: { uri: '', local: 'index' }, value: '7' }], text: 'текст' }]);
  assert.equal(errorOf(await rig.kit.run(RESULT, input))?.code, 'xml_invalid');
});

test('Result: base64Binary в Values — значение 1 МиБ выдаётся целиком при достаточных бюджетах без потерь и усечения, лексика (с пробелами XSD) сохраняется как прислана, содержимое совпадает побайтно; пустое base64 ≠ пропуск', async () => {
  const bytes = Buffer.alloc(1_048_576, 0xa7);
  const lexical = bytes.toString('base64');
  const spaced = `${lexical.slice(0, 80)}\n  ${lexical.slice(80)}`;
  const rig = rigWith({ replies: [resultReply([eventObjectXml([anyTyped('xs:base64Binary', spaced), anyTyped('xs:base64Binary', '')])])], budgets: { 'max-soap-response': 4 * 1024 * 1024 }, frameBytes: 4 * 1024 * 1024 });
  const frame = await rig.kit.run<Events>(RESULT, args(rig, { fields: [G(1), G(2)], offset: 0, count: 1 }));
  assert.equal(frame.isError, undefined);
  assert.deepEqual(frame.structuredContent.data[0].Values.map((value) => value.type), ['xs:base64Binary', 'xs:base64Binary']);
  assert.equal(frame.structuredContent.data[0].Values[0].lexical === spaced, true, 'лексика xs:anyType — как прислала служба (кодек типов не пересобирает base64 внутри anyType), без усечения и потерь');
  assert.equal(Buffer.from(frame.structuredContent.data[0].Values[0].lexical.replace(/\s+/g, ''), 'base64').equals(bytes), true, 'содержимое 1 МиБ совпадает побайтно');
  assert.equal(frame.structuredContent.data[0].Values[1]!.lexical, '', 'пустое значение — не пропуск');
});

test('Result: два одинаковых вызова — два POST (локального курсора и снимка нет), ответы независимы; повтор не использует результат предыдущего', async () => {
  const rig = rigWith({ replies: [resultReply([eventObjectXml([anyTyped('xs:string', 'первый')])]), resultReply([eventObjectXml([anyTyped('xs:string', 'второй')])])] });
  const input = { fields: [G(1)], offset: 0, count: 1 };
  const first = await rig.kit.run<Events>(RESULT, args(rig, input));
  const second = await rig.kit.run<Events>(RESULT, args(rig, input));
  assert.deepEqual([first.structuredContent.data[0].Values[0].lexical, second.structuredContent.data[0].Values[0].lexical, rig.kit.calls.length], ['первый', 'второй', 2]);
  assert.equal(bodyOf(rig.kit, 0), bodyOf(rig.kit, 1));
});

test('Result: пустой массив — data []; пропуск результата — Absent (dataState absent, без isError, не [] и не null); xsi:nil на результате — bad_receipt; повреждённый элемент — xml_invalid; Fault, HTTP-статус, обрыв — свои исходы без data; повторов нет', async () => {
  const input = { fields: [G(1)], offset: 0, count: 1 };
  const nil = xmlReply('GetEventHistoryResult', '<GetEventHistoryResultResult xmlns:i="http://www.w3.org/2001/XMLSchema-instance" i:nil="true"/>');
  const junk = xmlReply('GetEventHistoryResult', '<GetEventHistoryResultResult><EventObject><Values><anyType>1</anyType></Values><Junk/></EventObject></GetEventHistoryResultResult>');
  const empty = rigWith({ replies: [resultReply([])] });
  assert.deepEqual([(await empty.kit.run(RESULT, args(empty, input))).structuredContent.data], [[]]);
  const absent = rigWith({ replies: [resultReply(undefined)] });
  const frame = await absent.kit.run(RESULT, args(absent, input));
  assert.deepEqual([frame.isError, 'data' in frame.structuredContent, frame.structuredContent.mcp.dataState, frame.structuredContent.mcp.outcome], [undefined, false, 'absent', undefined]);
  for (const [label, reply, code] of [['xsi:nil', nil, 'bad_receipt'], ['лишний элемент', junk, 'xml_invalid'], ['Fault', faultReply, 'soap_fault'], ['HTTP 500', { status: 500, body: 'x', contentType: 'text/plain' }, 'http_status'], ['обрыв', undefined, 'transport_failed']] as [string, RigReply | undefined, string][]) {
    const rig = rigWith({ replies: reply === undefined ? [] : [reply] });
    const failed = await rig.kit.run(RESULT, args(rig, input));
    assert.deepEqual([failed.isError, errorOf(failed)?.code, errorOf(failed)?.outcome, 'data' in failed.structuredContent, rig.kit.calls.length], [true, code, null, false, 1], label);
    assert.ok(!JSON.stringify(failed).includes('SYNTH-FAULT-TEXT'), label);
  }
});

// ───────────── бюджеты: native без частичной выдачи ─────────────

test('Result, родной выход: граница кадра по байту — при предельном размере кадра ответ выдаётся целиком, на 1 байт меньше — frame_limit с названием предела max-frame-bytes и измеренным размером, без data и без частичной выдачи, без страниц и курсора; повтор не выполняется', async () => {
  const body = resultReply([eventObjectXml([anyTyped('xs:string', 'граница кадра ✓'), anyNil()]), eventObjectXml([anyTyped('xs:string', 'второй')])]);
  const input = { fields: [G(1), G(2)], offset: 0, count: 2 };
  const probe = rigWith({ replies: [body], frameBytes: 1_000_000 });
  const full = await probe.kit.run(RESULT, args(probe, input));
  assert.equal(full.isError, undefined);
  const size = frameBytesOf(full, 7);
  const exact = rigWith({ replies: [body], frameBytes: size });
  assert.deepEqual(await exact.kit.run(RESULT, args(exact, input)), full, 'ровно по размеру кадра — выдан весь результат');
  const tight = rigWith({ replies: [body], frameBytes: size - 1 });
  const refused = await tight.kit.run(RESULT, args(tight, input));
  assert.deepEqual([errorOf(refused).code, errorOf(refused).limit.name, errorOf(refused).limit.max, errorOf(refused).limit.actual, 'data' in refused.structuredContent, tight.kit.calls.length], ['frame_limit', 'max-frame-bytes', size - 1, size, false, 1]);
  assert.equal(JSON.stringify(refused).includes('граница кадра'), false, 'частичной выдачи нет');
  assert.equal(refused.structuredContent.mcp, undefined, 'страниц и курсора нет');
});

// ───────────── ─────────────

test('ключ сеанса или отчёта службы среди значений Values (точный, верхний регистр, в фигурных скобках, внутри текста) — выдача отвергается целиком (unsafe_output), значение не выдаётся; обычный GUID события и ключи других сущностей проходят; ссылки в выдачу не попадают', async () => {
  const upper = REPORT_KEY.toUpperCase();
  assert.notEqual(upper, REPORT_KEY, 'форма в верхнем регистре отличается от зарегистрированного ключа');
  for (const marker of [REPORT_KEY, upper, `{${SKEYS.session}}`, `событие ${SKEYS.session} закрыто`]) {
    const rig = rigWith({ replies: [resultReply([eventObjectXml([anyTyped('xs:string', marker)])])] }, REPORT_KEY);
    const frame = await rig.kit.run(RESULT, args(rig, { fields: [G(1)], offset: 0, count: 1 }));
    assert.deepEqual([frame.isError, errorOf(frame)?.code, 'data' in frame.structuredContent], [true, 'unsafe_output', false], marker);
    for (const key of [REPORT_KEY, SKEYS.session]) assertKeyAbsent(wholeText(frame), marker, key);
  }
  const legit = '9F7A30E6-C9ED-4E62-83E3-59032A0F8D27';
  const rig = rigWith({ replies: [resultReply([eventObjectXml([anyTyped('xs:string', legit), anyTyped('xs:string', G(0x55))])])] });
  const ok = await rig.kit.run<Events>(RESULT, args(rig, { fields: [G(1)], offset: 0, count: 1 }));
  assert.deepEqual(ok.structuredContent.data[0].Values.map((value) => value.lexical), [legit, G(0x55)]);
  for (const ref of [rig.session, rig.report]) assert.ok(!wholeText(ok).includes(ref), 'ссылка в выдаче не нужна');
  for (const [name, op, input, reply] of [['Count', COUNT, {}, countReply('2')], ['Close', CLOSE, {}, closeReplyEmpty()]] as [string, Operation, JsonObject, RigReply][]) {
    const each = rigWith({ replies: [reply] });
    const frame = await each.kit.run(op, args(each, input));
    for (const key of [SKEYS.report, SKEYS.session]) assertKeyAbsent(wholeText(frame), name, key);
  }
});

test('Values блокирует ключ отчёта после закрытия в base64 и байтах GUID; неизвестный тип с ключом в URI тоже не выдаётся', async () => {
  const encoded = Buffer.from(`\u00ff${SKEYS.report}`).toString('base64');
  const binary = Buffer.from(SKEYS.report.replaceAll('-', ''), 'hex').toString('base64');
  const values = [
    anyTyped('xs:base64Binary', `${encoded.slice(0, 20)}\n${encoded.slice(20)}`),
    anyTyped('xs:base64Binary', binary),
    `<anyType xmlns:t="urn:synthetic:${SKEYS.report}" xmlns:i="http://www.w3.org/2001/XMLSchema-instance" i:type="t:value">обычный текст</anyType>`,
  ];
  const rig = rigWith({ credentialReflection: 'off', replies: [closeReplyEmpty(), ...values.map((value) => resultReply([eventObjectXml([value])]))] });
  const other = rig.kit.reportRef(rig.session, G(123));
  assert.equal((await rig.kit.run(CLOSE, args(rig))).isError, undefined);
  for (const [index, value] of values.entries()) {
    const frame = await rig.kit.run(RESULT, { sessionRef: rig.session, reportRef: other, offset: 0, count: 1 });
    assert.deepEqual([frame.isError, errorOf(frame)?.code, 'data' in frame.structuredContent],
      [true, index < 2 ? 'unsafe_output' : 'xml_invalid', false], value);
    for (const marker of [SKEYS.report, binary, encoded]) assert.ok(!wholeText(frame).includes(marker));
  }
  assert.equal(rig.kit.calls.length, 4);
});

// ───────────── CloseEventHistorySession ─────────────

test('Close: точное тело POST обеих версий SOAP; подтверждённое закрытие (корректный пустой ответ) — успех без isError, data нет (dataState absent), ссылка отчёта инвалидирована, ссылка сеанса жива; один POST', async () => {
  for (const version of VERSIONS) {
    const rig = rigWith({ version, replies: [closeReplyEmpty(version)] });
    const frame = await rig.kit.run(CLOSE, args(rig));
    assert.deepEqual([frame.isError, 'data' in frame.structuredContent, frame.structuredContent.mcp, rig.kit.calls.length], [undefined, false, { dataState: 'absent' }, 1], `SOAP ${version}`);
    assert.equal(bodyOf(rig.kit), closeBody(version), `SOAP ${version}: тело`);
    assert.equal(usable(rig.kit, rig.report), false, 'ссылка отчёта закрыта');
    assert.equal(usable(rig.kit, rig.session, 'session'), true, 'ссылка сеанса жива');
    assert.equal(frame.structuredContent.mcp.warnings, undefined);
  }
});

test('Close: повтор после подтверждённого закрытия — ref_invalid без POST; Count и Result по закрытой ссылке — ref_invalid без POST; закрытие не затрагивает другой отчёт того же сеанса', async () => {
  const rig = rigWith({ replies: [closeReplyEmpty(), countReply('4')] });
  const other = rig.kit.reportRef(rig.session, '95959595-9595-4595-8595-959595959595');
  assert.equal((await rig.kit.run(CLOSE, args(rig))).isError, undefined);
  for (const [op, input] of [[CLOSE, {}], [COUNT, {}], [RESULT, { offset: 0, count: 1 }]] as [Operation, JsonObject][]) {
    const frame = await rig.kit.run(op, args(rig, input));
    assert.deepEqual([errorOf(frame).code, rig.kit.calls.length], ['ref_invalid', 1], op.name);
  }
  assert.equal((await rig.kit.run(COUNT, { sessionRef: rig.session, reportRef: other })).structuredContent.data, 4, 'другой отчёт жив');
});

test('Close: неподтверждённое закрытие: Fault, HTTP 500, обрыв, непустое содержимое, повреждённая обёртка — исход unknown, ссылка отчёта СОХРАНЯЕТСЯ, закрытым ресурс не объявляется, запрос не повторяется; явная вторая попытка пользователя возможна и закрывает', async () => {
  const garbage = xmlReply('CloseEventHistorySession', '<CloseEventHistorySessionResult>0</CloseEventHistorySessionResult>');
  const text = xmlReply('CloseEventHistorySession', 'мусор');
  const empty = closeReplyEmpty();
  const nil = { ...empty, body: empty.body.replace('<CloseEventHistorySessionResponse ', '<CloseEventHistorySessionResponse xmlns:i="http://www.w3.org/2001/XMLSchema-instance" i:nil="true" ') };
  assert.notEqual(nil.body, empty.body);
  for (const [label, reply, code] of [['Fault', faultReply, 'soap_fault'], ['HTTP 500', { status: 500, body: 'x', contentType: 'text/plain' }, 'http_status'], ['HTTP 201', { ...empty, status: 201 }, 'http_status'], ['обрыв', undefined, 'transport_failed'], ['лишний элемент', garbage, 'bad_receipt'], ['текст в обёртке', text, 'bad_receipt'], ['nil на обёртке', nil, 'bad_receipt']] as [string, RigReply | undefined, string][]) {
    const rig = rigWith({ replies: reply === undefined ? [] : [reply, closeReplyEmpty()] });
    const frame = await rig.kit.run(CLOSE, args(rig));
    assert.deepEqual([frame.isError, errorOf(frame).code, errorOf(frame).outcome, rig.kit.calls.length], [true, code, 'unknown', 1], label);
    assert.ok(usable(rig.kit, rig.report), `${label}: ссылка сохранена`);
    assert.ok(!JSON.stringify(frame).includes('SYNTH-FAULT-TEXT'));
    if (reply !== undefined) {
      const retry = await rig.kit.run(CLOSE, args(rig));
      assert.deepEqual([retry.isError, rig.kit.calls.length, usable(rig.kit, rig.report)], [undefined, 2, false], `${label}: явная вторая попытка закрывает`);
    }
  }
});

test('Close: нет reportRef или sessionRef, reportRef другого вида, ссылка отчёта чужого сеанса и истёкшая ссылка — отказ до сети (ноль POST), исход not_sent (операция закрытия значима по effect resource_close)', async () => {
  const rig = rigWith({ replies: [closeReplyEmpty()], budgets: { 'ref-ttl': 100 } });
  const foreign = rig.kit.reportRef(rig.kit.openRef(SKEYS.second), '96969696-9696-4696-8696-969696969696');
  for (const [label, input, code] of [['без reportRef', { sessionRef: rig.session }, 'invalid_arguments'], ['без sessionRef', { reportRef: rig.report }, 'invalid_arguments'], ['reportRef — сеанс', { sessionRef: rig.session, reportRef: rig.session }, 'ref_invalid'], ['чужой родитель', { sessionRef: rig.session, reportRef: foreign }, 'ref_invalid']] as [string, JsonObject, string][]) {
    const frame = await rig.kit.run(CLOSE, input);
    assert.deepEqual([errorOf(frame).code, errorOf(frame).outcome, rig.kit.calls.length], [code, 'not_sent', 0], label);
  }
  const old = rigWith({ replies: [closeReplyEmpty()], budgets: { 'ref-ttl': 10 } });
  old.kit.clock.advance(10_000);
  const expired = await old.kit.run(CLOSE, args(old));
  assert.deepEqual([errorOf(expired).code, errorOf(expired).outcome, old.kit.calls.length], ['ref_expired', 'not_sent', 0]);
});

// ───────────── родитель и закрытие «за пользователя» ─────────────

test('неподтверждённое закрытие сеанса (Fault) отчёты не инвалидирует — по ссылке отчёта есть настоящий POST; подтверждённое закрытие сеанса инвалидирует все дочерние ссылки отчётов (ref_invalid без POST у Count, Result и Close), предупреждение child_resources_may_remain; закрытие отчётов «за пользователя» НЕ выполняется — всего три POST (CloseSession, Count, CloseSession), ни одного CloseEventHistorySession', async () => {
  const rig = rigWith({ replies: [faultReply, countReply('1'), closeReply()], budgets: { 'max-refs': 3 } });
  const second = rig.kit.reportRef(rig.session, '97979797-9797-4797-8797-979797979797');
  assert.throws(() => rig.kit.refs.reserve('session'), { code: 'ref_capacity' }, 'все три места заняты');
  const unconfirmed = await rig.kit.run(CLOSE_SESSION, { sessionRef: rig.session });
  assert.equal(errorOf(unconfirmed).outcome, 'unknown');
  assert.ok(usable(rig.kit, rig.report) && usable(rig.kit, second), 'после неподтверждённого закрытия отчёты живы');
  assert.equal((await rig.kit.run(COUNT, args(rig))).structuredContent.data, 1, 'по ссылке отчёта — настоящий POST');
  const confirmed = await rig.kit.run(CLOSE_SESSION, { sessionRef: rig.session });
  assert.deepEqual([confirmed.isError, confirmed.structuredContent.mcp.warnings.map((warning) => warning.code)], [undefined, ['child_resources_may_remain']]);
  for (const ref of [rig.report, second]) for (const [op, input] of [[COUNT, {}], [RESULT, { offset: 0, count: 1 }], [CLOSE, {}]] as [Operation, JsonObject][]) {
    const frame = await rig.kit.run(op, { sessionRef: rig.session, reportRef: ref, ...input });
    assert.deepEqual([errorOf(frame).code, rig.kit.calls.length], ['ref_invalid', 3], op.name);
  }
  const methods = [0, 1, 2].map((index) => /<(\w+) xmlns=/.exec(bodyOf(rig.kit, index))![1]);   // `!`: имя метода есть в теле каждого POST
  assert.deepEqual(methods, ['CloseSession', 'GetEventHistoryResultCount', 'CloseSession'], 'закрытия отчётов за пользователя нет');
  const fresh = rig.kit.openRef(SKEYS.second);
  assert.ok(usable(rig.kit, rig.kit.reportRef(fresh), 'report'));
  assert.ok(usable(rig.kit, rig.kit.reportRef(fresh, '97979797-9797-4797-8797-979797979797'), 'report'), 'оба слота дочерних отчётов освободились');
});

test('локальный срок ссылки отчёта (--ref-ttl) истекает независимо от сеанса: после истечения — ref_expired без POST, закрытие отчёта на службе MCP не выполняет; срок абсолютный (использование его не продлевает)', async () => {
  const rig = rigWith({ replies: [countReply('2'), continueReply(0), countReply('3')], budgets: { 'ref-ttl': 10 } });
  rig.kit.clock.advance(6000);
  assert.equal((await rig.kit.run(COUNT, args(rig))).structuredContent.data, 2, 'до срока — жива');
  assert.equal((await rig.kit.run(CONTINUE_SESSION, { sessionRef: rig.session })).structuredContent.data, 0, 'продлён только родитель');
  rig.kit.clock.advance(4000);
  assert.ok(usable(rig.kit, rig.session, 'session'), 'на границе срока отчёта родитель жив');
  const expired = await rig.kit.run(COUNT, args(rig));
  assert.deepEqual([errorOf(expired).code, errorOf(expired).outcome, rig.kit.calls.length], ['ref_expired', null, 2], 'использование срок не продлило; закрытия отчёта нет');
  const unknown = await rig.kit.run(COUNT, args(rig, { reportRef: 'rpt_ABCDEFGHIJKLMNOPQRSTUVWX' }));
  assert.deepEqual([errorOf(unknown).code, rig.kit.calls.length], ['ref_invalid', 2], 'никогда не выданная ссылка отличается от истёкшей');
  const fresh = rig.kit.reportRef(rig.session, REPORT_KEY);
  assert.equal((await rig.kit.run(COUNT, args(rig, { reportRef: fresh }))).structuredContent.data, 3, 'новый отчёт того же сеанса годен');
});

