// Записи идентификаторов: тест утечек ЗНАЧЕНИЙ ДОСТУПА по образцу биометрии (operations-bio-transport.test.ts) — значение QR/кода в ответе (Value у GenerateParsecQRCode и GenerateAdvancedParsecQRCode) и значения запроса
// (код карты cardCode / Code, а у GenerateAdvancedParsecQRCode — даты qrData) не попадают в stderr и в собственные ошибки MCP на КАЖДОМ сценарии отказа. ПОРЯДОК ПРОВЕРКИ: сначала точный код, фаза, исход и число POST сценария
// (assertExact), и только после этого поиск иголок; иглы строятся по ФАКТИЧЕСКОМУ значению сценария во всех выравниваниях base64 (0, 1, 2 предшествующих байта), в виде hex и как сырая строка; детектор требует значение не короче 12 байт.
// Граница защиты: значение службы в `data` успешной выдачи (и эхо службы в ErrorMessage/Value при rejected) — данные ответа, а не диагностика MCP; их выдача — по настройкам защиты (hide скрывает корневой ErrorMessage, но не Value).
// Справочники семи операций называют это предупреждением: значение «может сохраниться в истории чата и журналах хоста — зависит от хоста».
import assert from 'node:assert/strict';
import test from 'node:test';
import { KEYS, bodiesOf, callOnce as callOnceRaw, callOnceFrame as callOnce, closeReply, openReply, resultOf, rig, runKernel, stringResult, tag, toolCall, wrap, xmlReply } from './helpers/op-kit.ts';
import { fault } from './helpers/expected-xml.ts';
import { OPS, QR, STRING_OPS, okReceipt } from './helpers/identifier-write-ops.ts';
import { REGISTRY } from '../src/registry.ts';
import type { CallOnceOptions } from './helpers/op-kit.ts';
import type { OpDef } from './helpers/identifier-write-ops.ts';
import type { CycleFrame } from './helpers/op-cycles.ts';
import type { RpcMessage } from './helpers/integ-run.ts';
import type { FrameLike, RunLike } from './helpers/leak-needles.ts';
import type { AbsentReceiptBranch, Failure, JsonObject, SoapVersion, ToolResult } from '../contracts/kernel.d.mts';

/** Что сценарий добавляет к вызову callOnce (аргументы заданы всегда) и какой исход ожидает assertExact; результат — { run, frame }; квитанция службы в `data`. */
type Extra = Omit<CallOnceOptions, 'name'> & { args: JsonObject };
type Expect = { rpc?: boolean; service?: string; ok?: boolean; code?: string; phase?: string; outcome?: string; data?: unknown; posts: number };
type Result = { run: RunLike; frame?: FrameLike | undefined };
type Fake = { run: RunLike; frame: object | undefined };
type Receipt = { readonly Result?: number; readonly ErrorMessage?: string; readonly Value?: unknown };

/** Значение QR/кода в ответе, код карты в запросе и дата qrData — синтетические маркеры (не кратны трём байтам: фрагмент base64 зависит от выравнивания). */
const VALUE_SECRET = 'SYNTH-QR-VALUE-LEAK-MARKER-5b1e';
const CARD_SECRET = 'SYNTH-CARD-CODE-LEAK-MARKER-31';
const DATE_SECRET = '2031-07-19T04:05:06.789012+05:30';
/** Длинная десятичная маска привилегий (19 знаков, не короче 12 байт) и маркер с кавычкой и переводом строки (JSON экранирует их: в тексте JSON такого маркера нет). */
const MASK_SECRET = '9223372036854775807';
const MASK_OUT_OF_RANGE = '9223372036854775808';
const ESCAPED_MARKER = 'SYNTH-ESC-"MARK"\nSECOND-LINE-91';
const FAULT_TEXT = 'SYNTH-FAULT-TEXT';
// `as`: errorOf читают у ошибок инструмента; у остальных веток `error` нет — TypeError при чтении поля, как и раньше; `!`: mcp читают у выдачи с блоком mcp; операция есть в штатном реестре
const errorOf = (frame: { readonly structuredContent: unknown }) => (frame.structuredContent as Failure).error;
const mcp = (frame: CycleFrame) => frame.structuredContent.mcp!;
const entryOf = (name: string) => REGISTRY.find((item) => item.name === name)!.operation!;
const typeOf = (version: SoapVersion) => (version === '1.1' ? 'text/xml; charset=utf-8' : 'application/soap+xml; charset=utf-8');

/**
 * Что считать значением: сама строка, её base64 (с паддингом и без) и внутренний фрагмент кодировки для КАЖДОГО из трёх выравниваний значения в потоке (при сдвиге первая и последняя группы из
 * четырёх символов отбрасываются: в них чужие байты), а также hex (нижний и верхний регистр). Значение короче 12 байт — явная ошибка, а не молчаливый пропуск (при сдвигах 1 и 2 фрагмент короче 8 символов).
 */
function valueNeedles(value: string) {
  const bytes = Buffer.from(value, 'utf8');
  if (bytes.length < 12) throw new RangeError(`значение ${bytes.length} байт короче 12: детектор не гарантирует обнаружение при сдвигах 1 и 2 — задайте значение не короче 12 байт`);
  const full = bytes.toString('base64');
  const needles = new Set([value, JSON.stringify(value).slice(1, -1), full, full.replace(/=+$/, ''), bytes.toString('hex'), bytes.toString('hex').toUpperCase()]);
  for (const shift of [0, 1, 2]) {
    const encoded = Buffer.concat([Buffer.alloc(shift, 0x2e), bytes]).toString('base64');
    const core = encoded.slice(shift === 0 ? 0 : 4, Math.max(0, encoded.length - 4));
    if (core.length >= 8) needles.add(core);
  }
  return [...needles];
}
const assertValueAbsent = (text: string, where: string, value: string) => {
  const hit = valueNeedles(value).find((needle) => text.includes(needle));
  assert.equal(hit, undefined, `${where}: значение присутствует (фрагмент ${String(hit).slice(0, 24)}…)`);
};

/** Все строки — и ключи, и значения — разобранного JSON-значения (экранирование JSON к ним не применяется: кавычка и перевод строки остаются сами собой). */
function collectStrings(value: unknown, out: string[] = []): string[] {
  if (typeof value === 'string') out.push(value);
  else if (Array.isArray(value)) value.forEach((item) => collectStrings(item, out));
  else if (value !== null && typeof value === 'object') for (const [key, item] of Object.entries(value)) { out.push(key); collectStrings(item, out); }
  return out;
}
/**
 * Диагностика MCP результата вызова { run, frame } как СПИСОК СТРОК (а не как JSON-текст, где значение с кавычкой или переводом строки экранируется и не находится): stderr; строки каждой ошибки JSON-RPC;
 * строки структурированного результата ВСЕГО, кроме `data` (данные ответа службы — граница защиты, их выдача по настройкам); текст каждого `content` — разобранный так же (без `data`), неразбираемый — как есть.
 */
function diagnosticStrings({ run, frame }: Result) {
  const out = [run.stderr];
  for (const rpc of run.frames.filter((item) => item.error !== undefined)) collectStrings(rpc.error, out);
  if (frame === undefined) return out;
  // `data` исключается из поиска ТОЛЬКО там, где данные ответа службы разрешены (успех и отказ службы без объекта error). У ошибки инструмента (есть error) данных быть не должно: тогда `data` входит в поиск (подстановка значения в data ошибки invalid_arguments/soap_response_limit не должна проходить).
  const dataAllowed = (frame.structuredContent ?? {}).error === undefined;
  // `as`: после проверок значение — объект; поле `data` отбрасывается, остальное копируется
  const strip = (value: unknown) => { if (!dataAllowed || value === null || typeof value !== 'object') return value; const { data: _data, ...rest } = value as Record<string, unknown>; return rest; };
  collectStrings(strip(frame.structuredContent ?? {}), out);
  for (const part of frame.content ?? []) {
    if (typeof part.text !== 'string') continue;
    try { collectStrings(strip(JSON.parse(part.text) ?? {}), out); } catch { out.push(part.text); }
  }
  return out;
}
const assertDiagnosticsAbsent = (result: Result, where: string, value: string) => diagnosticStrings(result).forEach((text, index) => assertValueAbsent(text, `${where} [строка диагностики ${index}]`, value));
/** Результат внутрипроцессного исполнителя (rig) как { run, frame } для diagnosticStrings: stderr и кадров JSON-RPC там нет. */
const inProcess = (result: FrameLike | undefined) => ({ run: { stderr: '', frames: [] }, frame: result });

test('детектор значения не принимает слишком короткое значение молча: короче 12 байт (ABCDEF, код карты A1B2C3D4) — явная ошибка вместо ложного «отсутствует»', () => {
  assert.throws(() => assertValueAbsent('чистая диагностика', 'контроль', 'ABCDEF'), RangeError);
  assert.throws(() => assertValueAbsent('чистая диагностика', 'контроль', 'A1B2C3D4'), RangeError);
  assert.doesNotThrow(() => assertValueAbsent('чистая диагностика', 'контроль', 'ABCDEFGHIJKL'));
});

test('самопроверка детектора значения: значение внутри имитируемой диагностики — целиком, base64 с паддингом и без, hex, и в любом из трёх выравниваний base64 — ПРОВАЛИВАЕТ assertValueAbsent; чистый текст и чужое значение той же длины проходят', () => {
  for (const value of [VALUE_SECRET, CARD_SECRET, DATE_SECRET, `${VALUE_SECRET}${'Z'.repeat(5000)}`]) {
    const bytes = Buffer.from(value, 'utf8');
    const forms = [`ошибка ${value} конец`, `ошибка ${bytes.toString('base64')} конец`, `ошибка ${bytes.toString('base64').replace(/=+$/, '')} конец`, `ошибка ${bytes.toString('hex')} конец`, `ошибка ${bytes.toString('hex').toUpperCase()} конец`];
    for (const shift of [0, 1, 2]) {
      const stream = Buffer.concat([Buffer.from('x'.repeat(30 + shift)), bytes, Buffer.from('хвост')]);
      forms.push(`stderr: ${stream.toString('base64')}`, `{"error":{"message":"${stream.toString('base64')}"}}`);
    }
    forms.forEach((form, index) => assert.throws(() => assertValueAbsent(form, 'синтетика', value), assert.AssertionError, `значение ${value.length} симв., форма ${index} не обнаружена`));
    const foreign = 'Q'.repeat(value.length);
    assert.doesNotThrow(() => assertValueAbsent(`чистая диагностика ${Buffer.from(foreign).toString('base64')} конец`, 'контроль', value));
    assert.doesNotThrow(() => assertValueAbsent('Не удалось выполнить запрос: код soap_fault', 'контроль', value));
  }
});

test('КОНТРОЛЬ проверки диагностики: маска и маркер с кавычкой и переводом строки, подставленные в имитируемую диагностику (message ошибки, вложенный массив, служебный блок mcp, текст content, ошибка JSON-RPC, stderr, в том числе в виде JSON-текста), ПРОВАЛИВАЮТ assertDiagnosticsAbsent; то же значение только в data, чужое значение и чистая диагностика проходят', () => {
  const frameOf = (structured: object) => ({ isError: true, structuredContent: structured, content: [{ type: 'text', text: JSON.stringify(structured) }] });
  const clean = { run: { stderr: '', frames: [] }, frame: frameOf({ operation: 'X', error: { code: 'soap_fault', phase: 'method', outcome: 'unknown', message: 'Служба отказала.' } }) };
  for (const value of [MASK_SECRET, ESCAPED_MARKER]) {
    const withError = (error: object) => ({ run: { stderr: '', frames: [] }, frame: frameOf({ operation: 'X', error: { code: 'soap_fault', phase: 'method', outcome: 'unknown', ...error } }) });
    const forms: [label: string, fake: Fake][] = [
      ['message ошибки', withError({ message: `сбой ${value} конец` })],
      ['вложенный массив ошибки', withError({ details: [{ items: [`x ${value}`] }] })],
      ['служебный блок mcp', { run: { stderr: '', frames: [] }, frame: frameOf({ operation: 'X', mcp: { warnings: [{ code: 'w', message: `предупреждение ${value}` }] } }) }],
      ['только текст content (structuredContent без значения)', { run: { stderr: '', frames: [] }, frame: { isError: true, structuredContent: { operation: 'X' }, content: [{ type: 'text', text: `сбой ${value}` }] } }],
      ['ошибка JSON-RPC', { run: { stderr: '', frames: [{ id: 2, error: { code: -32600, message: `Message ${value}` } }] }, frame: undefined }],
      ['stderr как есть', { run: { stderr: `Ошибка: ${value}\n`, frames: [] }, frame: undefined }],
      ['stderr как JSON-текст', { run: { stderr: `{"msg":${JSON.stringify(value)}}\n`, frames: [] }, frame: undefined }],
    ];
    for (const [label, fake] of forms) assert.throws(() => assertDiagnosticsAbsent(fake, 'контроль', value), assert.AssertionError, `${label}: значение ${JSON.stringify(value).slice(0, 20)} не обнаружено`);
    const inData: Fake = { run: { stderr: '', frames: [] }, frame: { isError: true, structuredContent: { operation: 'X', data: { Result: -1, ErrorMessage: value } }, content: [{ type: 'text', text: JSON.stringify({ operation: 'X', data: { Result: -1, ErrorMessage: value } }) }] } };
    assert.doesNotThrow(() => assertDiagnosticsAbsent(inData, 'контроль', value), 'значение в data ответа службы — граница защиты, не диагностика MCP');
    // Без значения по умолчанию: undefined означает «данных в этой копии нет» (иначе явный undefined подменялся бы второй копией).
    const errorWithData = (data: object | undefined, textData: object | undefined): Fake => ({ run: { stderr: '', frames: [] }, frame: { isError: true, structuredContent: { operation: 'X', error: { code: 'invalid_arguments', phase: 'validate', outcome: 'not_sent', message: 'Аргументы отклонены.' }, ...(data === undefined ? {} : { data }) }, content: [{ type: 'text', text: JSON.stringify({ operation: 'X', error: { code: 'invalid_arguments', phase: 'validate', outcome: 'not_sent', message: 'Аргументы отклонены.' }, ...(textData === undefined ? {} : { data: textData }) }) }] } });
    assert.throws(() => assertDiagnosticsAbsent(errorWithData({ Value: value }, undefined), 'контроль', value), assert.AssertionError, 'значение в data у ошибки инструмента (structuredContent) обнаружено');
    assert.throws(() => assertDiagnosticsAbsent(errorWithData(undefined, { Value: value }), 'контроль', value), assert.AssertionError, 'значение в data у ошибки инструмента (только текст content) обнаружено');
    assert.throws(() => assertDiagnosticsAbsent(errorWithData({ Value: value }, { Value: value }), 'контроль', value), assert.AssertionError, 'значение в обеих копиях data у ошибки инструмента обнаружено');
    assert.doesNotThrow(() => assertDiagnosticsAbsent(clean, 'контроль', value), 'чистая диагностика');
    assert.doesNotThrow(() => assertDiagnosticsAbsent(withError({ message: 'другое значение 123456789012' }), 'контроль', value), 'чужое значение');
  }
  assert.throws(() => assertValueAbsent(`{"message":${JSON.stringify(`сбой ${ESCAPED_MARKER}`)}}`, 'контроль', ESCAPED_MARKER), assert.AssertionError, 'экранированное представление маркера в JSON-тексте тоже находится');
});

const rpcTooLarge = (run: { frames: readonly RpcMessage[] }) => run.frames.some((frame) => frame.error?.code === -32600 && frame.error.message === 'Message too large');

/**
 * Каждый сценарий называет ТОЧНЫЙ исход: `ok` (успех), `service` (rejected / unknown — исход службы без ошибки инструмента), код ошибки инструмента + фаза + исход, либо `rpc` (JSON-RPC -32600 БЕЗ результата
 * инструмента), и число POST. Только после этого проверяется отсутствие значения в диагностике MCP.
 */
function assertExact(label: string, { run, frame }: { run: RunLike; frame?: CycleFrame | undefined }, expect: Expect) {
  // `!`: здесь и ниже кадр есть, когда сценарий ждёт исход инструмента; иначе TypeError, как и раньше
  if (expect.rpc) {
    assert.equal(rpcTooLarge(run), true, `${label}: ошибка JSON-RPC -32600 «Message too large»`);
    assert.equal(frame, undefined, `${label}: результата инструмента нет (исхода инструмента нет)`);
  } else if (expect.service) {
    assert.deepEqual([frame!.isError, mcp(frame!).outcome], [true, expect.service], `${label}: исход службы`);
    if (expect.data !== undefined) assert.deepEqual(frame!.structuredContent.data, expect.data, `${label}: неполный результат без Value`);
  } else if (expect.ok) {
    assert.equal(frame!.isError, undefined, `${label}: успех`);
  } else {
    const error = errorOf(frame!);
    assert.ok(error !== undefined && Object.hasOwn(error, 'phase') && Object.hasOwn(error, 'outcome'), `${label}: ошибка инструмента обязана нести И phase, И outcome`);
    assert.deepEqual([frame!.isError, error.code, error.phase, error.outcome], [true, expect.code, expect.phase, expect.outcome], `${label}: код, фаза, исход`);
  }
  assert.deepEqual([run.posts!.length, run.counters!.tcp > 0], [expect.posts, expect.posts > 0], `${label}: число POST`);
}
const faultReply = (text: string) => ({ status: 500, body: fault({ text }), contentType: typeOf('1.1') });

// ───────────── значение QR/кода в ОТВЕТЕ (две QR-операции) ─────────────

test('значение QR в ответе: у каждого из сценариев сначала точный исход (код, фаза, исход, число POST), затем значение отсутствует в stderr, в ошибках MCP (JSON-RPC и инструмента) и в служебном блоке mcp; в data успешной выдачи оно есть — ради него операция и вызывается', async () => {
  const BIG = `${VALUE_SECRET}${'Z'.repeat(5000)}`;
  const LONG_RESPONSE_VALUE = `${VALUE_SECRET}${'Z'.repeat(1500)}`;
  const typed = (name: string, type: string, inner: string) => `<${name}Result xmlns:i="http://www.w3.org/2001/XMLSchema-instance" i:type="${type}">${inner}</${name}Result>`;
  for (const op of STRING_OPS) {
    const withValue = (result: number, extra = '') => wrap(`${op.name}Result`, `${tag('Result', result)}${tag('Value', VALUE_SECRET)}${extra}`);
    const scenarios: [label: string, extra: Omit<CallOnceOptions, 'name'>, expect: Expect][] = [
      ['успех', { contents: stringResult(op.name, { result: 0, value: VALUE_SECRET }) }, { ok: true, posts: 3 }],
      ['отказ службы с Value', { contents: stringResult(op.name, { result: -1, message: 'нет прав', value: VALUE_SECRET }) }, { service: 'rejected', posts: 3 }],
      ['bad_receipt (Result не число)', { contents: wrap(`${op.name}Result`, `${tag('Result', 'abc')}${tag('Value', VALUE_SECRET)}`) }, { code: 'bad_receipt', phase: 'method', outcome: 'unknown', posts: 3 }],
      ['неизвестный xsi:type', { contents: typed(op.name, 'НетТакогоТипа', `${tag('Result', 0)}${tag('Value', VALUE_SECRET)}`) }, { code: 'bad_receipt', phase: 'method', outcome: 'unknown', posts: 3 }],
      ['xml_invalid при Result=0 (лишнее поле)', { contents: withValue(0, tag('EXTRA', '1')) }, { code: 'xml_invalid', phase: 'method', outcome: 'executed_unreadable', posts: 3 }],
      ['частичный отказ при Result=-1 (лишнее поле)', { contents: withValue(-1, tag('EXTRA', '1')) }, { service: 'rejected', data: { Result: -1 }, posts: 3 }],
      ['Fault с значением в тексте', { replies: [openReply('1.1'), faultReply(`сбой ${VALUE_SECRET}`), closeReply('1.1')] }, { code: 'soap_fault', phase: 'method', outcome: 'unknown', posts: 3 }],
      ['HTTP 503 с значением в теле', { replies: [openReply('1.1'), { status: 503, body: `недоступно ${VALUE_SECRET}`, contentType: 'text/plain' }, closeReply('1.1')] }, { code: 'http_status', phase: 'method', outcome: 'unknown', posts: 3 }],
      ['таймаут (ответ с значением запоздал)', { replies: [openReply('1.1'), { ...xmlReply(op.name, withValue(0)), delayMs: 1700 }, closeReply('1.1')], argv: ['--timeout-ms=10000,1000,10000'] }, { code: 'transport_timeout', phase: 'method', outcome: 'unknown', posts: 3 }],
      ['soap_response_limit (ответ > 1024 Б)', { contents: stringResult(op.name, { result: 0, value: LONG_RESPONSE_VALUE }), argv: ['--max-soap-response=1024'] }, { code: 'soap_response_limit', phase: 'method', outcome: 'unknown', posts: 3 }],
      ['frame_limit (Value длиннее кадра 4096 Б), Result=0', { responseBudgetTest: true, contents: stringResult(op.name, { result: 0, value: BIG }), argv: ['--max-frame-bytes=4096'] }, { code: 'frame_limit', phase: 'deliver', outcome: 'executed_unreadable', posts: 3 }],
      ['frame_limit (Value длиннее кадра 4096 Б), Result=-1', { responseBudgetTest: true, contents: stringResult(op.name, { result: -1, value: BIG }), argv: ['--max-frame-bytes=4096'] }, { code: 'frame_limit', phase: 'deliver', outcome: 'rejected', posts: 3 }],
    ];
    for (const [label, extra, expect] of scenarios) {
      const result = await callOnceRaw({ name: op.name, args: op.args, ...extra });
      const text = `${op.name} ${label}`;
      assertExact(text, result, expect);
      // ФАКТИЧЕСКОЕ значение именно этого сценария (полное — у frame_limit и soap_response_limit) И маркер-префикс
      const actuals = label.startsWith('frame_limit') ? [VALUE_SECRET, BIG] : label.startsWith('soap_response_limit') ? [VALUE_SECRET, LONG_RESPONSE_VALUE] : [VALUE_SECRET];
      for (const actual of actuals) assertDiagnosticsAbsent(result, text, actual);       // строки stderr, ошибок JSON-RPC, ошибки MCP, mcp и content — всё, кроме data
    }
    const success = await callOnce({ name: op.name, args: op.args, contents: stringResult(op.name, { result: 0, value: VALUE_SECRET }) });
    // `as`: data ответа — квитанция службы (Receipt; здесь и ниже)
    assert.equal((success.frame.structuredContent.data as Receipt).Value, VALUE_SECRET, `${op.name}: в data значение есть`);
    assert.equal(success.frame.content[0].text, JSON.stringify(success.frame.structuredContent), `${op.name}: content — полная копия structuredContent`);
  }
});

test('граница защиты: эхо значения СЛУЖБОЙ — не диагностика MCP: при rejected ErrorMessage со значением выдаётся как пришёл (и content.text дублирует structuredContent); --service-messages=hide убирает ErrorMessage, но НЕ Value; в stderr значения нет в любом случае', async () => {
  for (const op of STRING_OPS) {
    const echoed = await callOnce({ name: op.name, args: op.args, contents: stringResult(op.name, { result: -1, message: VALUE_SECRET, value: VALUE_SECRET }) });
    assertExact(`${op.name}: эхо`, echoed, { service: 'rejected', posts: 3 });
    assert.equal((echoed.frame.structuredContent.data as Receipt).ErrorMessage, VALUE_SECRET, 'show (по умолчанию): допустимый текст службы выдаётся');
    assert.ok(echoed.frame.content[0].text.includes(VALUE_SECRET), 'content.text — полная копия structuredContent');
    assertValueAbsent(echoed.run.stderr, `${op.name}: stderr при эхо`, VALUE_SECRET);
    const hidden = await callOnce({ name: op.name, args: op.args, contents: stringResult(op.name, { result: -1, message: VALUE_SECRET, value: VALUE_SECRET }), argv: ['--service-messages=hide'] });
    assert.deepEqual([hidden.frame.isError, 'ErrorMessage' in (hidden.frame.structuredContent.data as Receipt), (hidden.frame.structuredContent.data as Receipt).Value], [true, false, VALUE_SECRET], `${op.name}: hide убирает ErrorMessage, но не Value`);
    assertValueAbsent(hidden.run.stderr, `${op.name}: stderr при hide`, VALUE_SECRET);
  }
});

// ───────────── значения ЗАПРОСА: код карты / Code и даты qrData ─────────────

const withCard = (op: OpDef, code: string) => ({ ...op.args, [op.name === 'DeleteIdentifier' ? 'Code' : 'cardCode']: code });
/** Аргументы операции с секретом запроса: код карты у шести операций, дата DateFrom у GenerateAdvancedParsecQRCode; `big` — запрос заведомо больше 1024 Б. */
function specOf(op: OpDef, big = false): { secret: string; secrets: string[]; args: JsonObject } {
  if (op.name === 'GenerateAdvancedParsecQRCode') return { secret: DATE_SECRET, secrets: [DATE_SECRET], args: { qrData: { ...QR, DateFrom: DATE_SECRET, ...(big ? { Groups: Array.from({ length: 700 }, () => 1) } : {}) } } };
  const args = withCard(op, big ? `${CARD_SECRET}${'x'.repeat(1200)}` : CARD_SECRET);
  // SetIdentifierPrivileges: секретом запроса является и сама маска привилегий (длинная десятичная строка), а не только код карты
  if (op.name === 'SetIdentifierPrivileges') return { secret: CARD_SECRET, secrets: [CARD_SECRET, MASK_SECRET], args: { ...args, privilegesMask: MASK_SECRET } };
  return { secret: CARD_SECRET, secrets: [CARD_SECRET], args };
}

test('значения запроса (код карты, даты qrData): у КАЖДОГО из 16 сценариев и каждой из семи операций сначала точный исход (код, фаза, исход, число POST), затем значение отсутствует в stderr и в ошибках MCP; граница пределов пересечена по-настоящему (soap_request_limit, soap_response_limit, JSON-RPC -32600)', async () => {
  for (const op of OPS) {
    const { secrets, args } = specOf(op);
    const big = specOf(op, true);
    const ok = okReceipt(op);
    const scenarios: [label: string, extra: Extra, expect: Expect][] = [
      ['успех', { args, contents: ok }, { ok: true, posts: 3 }],
      ['отказ службы', { args, contents: stringResult(op.name, { result: -1, message: 'нет прав', ...(op.string ? { value: 'SYNTH-REFUSED' } : {}) }) }, { service: 'rejected', posts: 3 }],
      ['нет квитанции', { args, contents: '' }, { service: 'unknown', posts: 3 }],
      ['bad_receipt', { args, contents: wrap(`${op.name}Result`, tag('Result', 'abc')) }, { code: 'bad_receipt', phase: 'method', outcome: 'unknown', posts: 3 }],
      ['xml_invalid при Result=0', { args, contents: wrap(`${op.name}Result`, `${tag('Result', 0)}${op.string ? tag('Value', 'v') : ''}${tag('EXTRA', '1')}`) }, { code: 'xml_invalid', phase: 'method', outcome: 'executed_unreadable', posts: 3 }],
      ['Fault', { args, replies: [openReply('1.1'), faultReply(FAULT_TEXT), closeReply('1.1')] }, { code: 'soap_fault', phase: 'method', outcome: 'unknown', posts: 3 }],
      ['HTTP 503', { args, replies: [openReply('1.1'), { status: 503, body: 'недоступно', contentType: 'text/plain' }, closeReply('1.1')] }, { code: 'http_status', phase: 'method', outcome: 'unknown', posts: 3 }],
      ['обрыв', { args, replies: [openReply('1.1'), { destroy: true }, closeReply('1.1')] }, { code: 'transport_failed', phase: 'method', outcome: 'unknown', posts: 3 }],
      ['таймаут', { args, replies: [openReply('1.1'), { ...xmlReply(op.name, ok), delayMs: 1700 }, closeReply('1.1')], argv: ['--timeout-ms=10000,1000,10000'] }, { code: 'transport_timeout', phase: 'method', outcome: 'unknown', posts: 3 }],
      ['отказ входа', { args, replies: [faultReply(FAULT_TEXT)] }, { code: 'soap_fault', phase: 'open', outcome: 'not_sent', posts: 1 }],
      ['soap_request_limit (запрос > 1024 Б)', { args: big.args, contents: ok, argv: ['--max-soap-request=1024'] }, { code: 'soap_request_limit', phase: 'validate', outcome: 'not_sent', posts: 0 }],
      ['soap_response_limit (ответ > 1024 Б)', { args, contents: stringResult(op.name, { result: 0, message: 'Z'.repeat(1500), ...(op.string ? { value: 'v' } : {}) }), argv: ['--max-soap-response=1024'] }, { code: 'soap_response_limit', phase: 'method', outcome: 'unknown', posts: 3 }],
      ['--max-input-bytes (JSON-RPC -32600, исхода инструмента нет)', { args: big.args, contents: ok, argv: ['--max-input-bytes=1024'] }, { rpc: true, posts: 0 }],
      ['invalid_arguments (лишний аргумент)', { args: { ...args, ЛИШНИЙ: 1 }, replies: [] }, { code: 'invalid_arguments', phase: 'validate', outcome: 'not_sent', posts: 0 }],
      ['invalid_arguments (крупный запрос)', { args: { ...big.args, ЛИШНИЙ: 1 }, replies: [] }, { code: 'invalid_arguments', phase: 'validate', outcome: 'not_sent', posts: 0 }],
      ['чужая ссылка сеанса', { args: { ...args, sessionRef: 'ref_чужая' }, replies: [] }, { code: 'ref_invalid', phase: 'resolve', outcome: 'not_sent', posts: 0 }],
    ];
    for (const [label, extra, expect] of scenarios) {
      const { args: scenarioArgs, ...rest } = extra;
      const result = await callOnceRaw({ name: op.name, args: scenarioArgs, ...rest });
      const text = `${op.name} ${label}`;
      assertExact(text, result, expect);
      const code = scenarioArgs.cardCode ?? scenarioArgs.Code;
      // секреты запроса (у SetIdentifierPrivileges — и код карты, и маска) и ФАКТИЧЕСКОЕ значение сценария (крупный код карты)
      for (const actual of [...secrets, ...(typeof code === 'string' && code.length > 1000 ? [code] : [])]) assertDiagnosticsAbsent(result, text, actual);
    }
  }
});

test('значения запроса при запрете внутреннего сеанса (по умолчанию, без --internal-session=allow и без sessionRef): internal_session_denied в фазе validate, исход not_sent, ноль POST и TCP; значение отсутствует в stderr и в ошибках MCP', async () => {
  for (const op of OPS) {
    const { secrets, args } = specOf(op);
    const run = await runKernel({ argv: ['--catalog=2026.09', '--allow-insecure-http', `--allow-rule=name:${op.name}`], messages: [toolCall(2, op.name, args)], fixture: { replies: [] } });
    // `as`: result ответа tools/call имеет форму кадра результата (здесь и ниже)
    assertExact(`${op.name} internal_session_denied`, { run, frame: resultOf(run) as CycleFrame | undefined }, { code: 'internal_session_denied', phase: 'validate', outcome: 'not_sent', posts: 0 });
    for (const secret of secrets) assertDiagnosticsAbsent({ run, frame: resultOf(run) as CycleFrame | undefined }, `${op.name} internal_session_denied`, secret);
  }
});

test('значения запроса при ссылке сеанса (rig, один POST): без квитанции, Fault, чужая и просроченная ссылка — значение отсутствует во всей выдаче; метод отправляется ровно один раз либо ни разу', async () => {
  for (const op of OPS) {
    const { secrets, args } = specOf(op);
    const silent = rig({ replies: [xmlReply(op.name, '')] });
    const absent = await silent.run(entryOf(op.name), { ...args, sessionRef: silent.openRef() });
    assert.deepEqual([absent.isError, (absent.structuredContent as AbsentReceiptBranch).mcp.outcome, silent.calls.length], [true, 'unknown', 1], `${op.name}: без квитанции`);
    const broken = rig({ replies: [faultReply(`сбой ${secrets.join(' ')}`)] });
    const failed = await broken.run(entryOf(op.name), { ...args, sessionRef: broken.openRef() });
    assert.deepEqual([failed.isError, (failed.structuredContent as Failure).error.code, (failed.structuredContent as Failure).error.outcome, broken.calls.length], [true, 'soap_fault', 'unknown', 1], `${op.name}: Fault`);
    const kit = rig({ replies: [xmlReply(op.name, '')] });
    const foreign = await kit.run(entryOf(op.name), { ...args, sessionRef: 'ref_чужая' });
    assert.deepEqual([errorOf(foreign).code, errorOf(foreign).outcome, kit.calls.length], ['ref_invalid', 'not_sent', 0], `${op.name}: чужая ссылка`);
    const live = kit.openRef();
    kit.clock.advance(kit.budgets['ref-ttl'] * 1000 + 1);
    const expired = await kit.run(entryOf(op.name), { ...args, sessionRef: live });
    assert.deepEqual([errorOf(expired).code, errorOf(expired).outcome, kit.calls.length], ['ref_expired', 'not_sent', 0], `${op.name}: просроченная ссылка`);
    // `as`: элементы таблицы сценариев — кортежи (имя, аргументы…); без приведения литерал выводится как массив массивов (здесь и в таблицах ниже)
    for (const [label, result] of [['без квитанции', absent], ['Fault', failed], ['чужая ссылка', foreign], ['просроченная ссылка', expired]] as [string, ToolResult][]) {
      for (const secret of secrets) assertDiagnosticsAbsent(inProcess(result), `${op.name}: ${label}`, secret);
    }
  }
});

test('SetIdentifierPrivileges: сама privilegesMask (длинная десятичная строка) отсутствует в диагностике MCP в пяти ветвях — invalid_arguments (лишний аргумент и маска вне long), soap_fault, Result≠0, executed_unreadable (xml_invalid при Result=0 и frame_limit), пределы (soap_request_limit, soap_response_limit, JSON-RPC −32600); у каждой ветви сначала точный код, фаза, исход и число POST; строки stderr, ошибок, mcp и content проверяются как строки, а не как JSON-текст', async () => {
  const op = OPS.find((item) => item.name === 'SetIdentifierPrivileges')!;   // `!`: операция есть в таблице OPS
  const name = op.name;
  const args = { cardCode: CARD_SECRET, privilegesMask: MASK_SECRET };
  const bigArgs = { cardCode: `${CARD_SECRET}${'x'.repeat(1200)}`, privilegesMask: MASK_SECRET };
  const derivedLong = `<${name}Result xmlns:i="http://www.w3.org/2001/XMLSchema-instance" i:type="StringResult"><Result>0</Result><Value>${'Z'.repeat(5000)}</Value></${name}Result>`;
  const branches: [label: string, extra: Extra, expect: Expect, secrets: string[]][] = [
    ['invalid_arguments: лишний аргумент при верной маске', { args: { ...args, ЛИШНИЙ: 1 }, replies: [] }, { code: 'invalid_arguments', phase: 'validate', outcome: 'not_sent', posts: 0 }, [MASK_SECRET]],
    ['invalid_arguments: маска вне long', { args: { cardCode: CARD_SECRET, privilegesMask: MASK_OUT_OF_RANGE }, replies: [] }, { code: 'invalid_arguments', phase: 'validate', outcome: 'not_sent', posts: 0 }, [MASK_OUT_OF_RANGE]],
    ['soap_fault (текст Fault несёт маску)', { args, replies: [openReply('1.1'), faultReply(`сбой ${MASK_SECRET}`), closeReply('1.1')] }, { code: 'soap_fault', phase: 'method', outcome: 'unknown', posts: 3 }, [MASK_SECRET]],
    ['Result≠0', { args, contents: stringResult(name, { result: -1, message: 'нет прав' }) }, { service: 'rejected', posts: 3 }, [MASK_SECRET]],
    ['Result=1', { args, contents: stringResult(name, { result: 1 }) }, { service: 'rejected', posts: 3 }, [MASK_SECRET]],
    ['executed_unreadable: xml_invalid при Result=0', { args, contents: wrap(`${name}Result`, `${tag('Result', 0)}${tag('EXTRA', MASK_SECRET)}`) }, { code: 'xml_invalid', phase: 'method', outcome: 'executed_unreadable', posts: 3 }, [MASK_SECRET]],
    ['executed_unreadable: frame_limit', { responseBudgetTest: true, args, contents: derivedLong, argv: ['--max-frame-bytes=4096'] }, { code: 'frame_limit', phase: 'deliver', outcome: 'executed_unreadable', posts: 3 }, [MASK_SECRET]],
    ['предел: soap_request_limit', { args: bigArgs, contents: stringResult(name, { result: 0 }), argv: ['--max-soap-request=1024'] }, { code: 'soap_request_limit', phase: 'validate', outcome: 'not_sent', posts: 0 }, [MASK_SECRET]],
    ['предел: soap_response_limit', { args, contents: stringResult(name, { result: 0, message: `${MASK_SECRET}${'Z'.repeat(1500)}` }), argv: ['--max-soap-response=1024'] }, { code: 'soap_response_limit', phase: 'method', outcome: 'unknown', posts: 3 }, [MASK_SECRET]],
    ['предел: --max-input-bytes (JSON-RPC −32600)', { args: bigArgs, contents: stringResult(name, { result: 0 }), argv: ['--max-input-bytes=1024'] }, { rpc: true, posts: 0 }, [MASK_SECRET]],
  ];
  for (const [label, extra, expect, secrets] of branches) {
    const { args: callArgs, ...rest } = extra;
    const result = await callOnceRaw({ name, args: callArgs, ...rest });
    assertExact(`${name} ${label}`, result, expect);
    for (const secret of secrets) assertDiagnosticsAbsent(result, `${name} ${label}`, secret);
  }
  const success = await callOnce({ name, args, contents: stringResult(name, { result: 0 }) });
  assert.equal(success.frame.isError, undefined);
  assert.ok(bodiesOf(success.run)[1]!.includes(`<privilegesMask>${MASK_SECRET}</privilegesMask>`), 'в запросе службе маска передана точно');
  assertDiagnosticsAbsent(success, `${name} успех`, MASK_SECRET);
});

test('граница защиты: эхо кода карты СЛУЖБОЙ в ErrorMessage — данные ответа, а не диагностика MCP: при rejected текст выдаётся как пришёл, --service-messages=hide его убирает; в stderr кода нет в любом случае', async () => {
  for (const op of OPS.filter((item) => item.name !== 'GenerateAdvancedParsecQRCode')) {
    const { args } = specOf(op);
    const echoed = await callOnce({ name: op.name, args, contents: stringResult(op.name, { result: -1, message: CARD_SECRET, ...(op.string ? { value: 'v' } : {}) }) });
    assertExact(`${op.name}: эхо`, echoed, { service: 'rejected', posts: 3 });
    assert.equal((echoed.frame.structuredContent.data as Receipt).ErrorMessage, CARD_SECRET, `${op.name}: show — допустимый текст службы выдаётся`);
    assertValueAbsent(echoed.run.stderr, `${op.name}: stderr при эхо`, CARD_SECRET);
    const hidden = await callOnce({ name: op.name, args, contents: stringResult(op.name, { result: -1, message: CARD_SECRET, ...(op.string ? { value: 'v' } : {}) }), argv: ['--service-messages=hide'] });
    assert.equal('ErrorMessage' in (hidden.frame.structuredContent.data as Receipt), false, `${op.name}: hide убирает ErrorMessage`);
    assertValueAbsent(JSON.stringify(hidden.frame), `${op.name}: hide`, CARD_SECRET);
  }
});

test('метод запроса отправляется как есть: значение кода карты в теле POST присутствует (так задумано — это аргумент вызова), но ни одного лишнего запроса нет (ни чтений до и после, ни повторов)', async () => {
  for (const op of OPS) {
    const { secret, args } = specOf(op);
    const { run } = await callOnce({ name: op.name, args, contents: okReceipt(op) });
    assert.equal(run.posts.length, 3, op.name);
    assert.ok(bodiesOf(run)[1]!.includes(secret), `${op.name}: значение запроса передано службе`);   // `!`: у запуска три POST (вход, метод, закрытие)
    assert.ok(!bodiesOf(run)[0]!.includes(secret) && !bodiesOf(run)[2]!.includes(secret), `${op.name}: вход и закрытие значения не несут`);
    assert.ok(!run.stderr.includes(KEYS.internal), op.name);
  }
});
