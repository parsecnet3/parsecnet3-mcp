// GetAnyData — «операция без описания в PDF» (S1, risk/effect write консервативно, changesData null, resultPolicy value, paging local) на ШТАТНОМ реестре и макете SOAP на loopback.
//  • data пропуск / "" / пробелы / юникод и суррогатные пары / XML-спецсимволы (экранируются) / длинная — разные точные XML обеих версий SOAP;
//  • массив ArrayOfString (nil-позиции, "" и пробелы различаются, []), отсутствие результата при changesData≠false — исход неизвестен с receipt_absent, xsi:nil результата — bad_receipt;
//  • (а): много элементов и nil, один крупный элемент (длиннее кадра) — json-bytes от полного data, сборка равна исходному; граница frame.fits; повтор страницы без POST; чужой, подделанный и просроченный курсор;
//  • ссылка сеанса, отражение секретов (ключ сеанса всегда; имя и пароль по режимам); метаданные и честность справочника («В PDF выпуска не описано» + строки WSDL).
// Ожидаемые XML и значения составлены независимо от кода (expected-xml.ts, op-kit.ts). Службы нет, макет на loopback.
import assert from 'node:assert/strict';
import test from 'node:test';
import { REGISTRY } from '../src/registry.ts';
import { REVISION } from '../src/kernel/revision.ts';
import { CREDENTIALS, EXPLICIT_SESSION, KEYS, S1_ARGV, bodiesOf, callOnce as callOnceRaw, callOnceFrame as callOnce, closeReply, frameBytesOf, nilElement, openReply, resultOf, rig, runKernel, s1Posts, s1Replies, tag, toolCall, withServer, wrap, xmlReply } from './helpers/op-kit.ts';
import { escapeText, fault, request as xmlRequest } from './helpers/expected-xml.ts';
import { assemble, assertContiguous, pageOf, walk } from './helpers/territory-reads-kit.ts';
import type { PagedFrame } from './helpers/territory-reads-kit.ts';
import type { FieldEntry } from './helpers/expected-xml.ts';
import type { CycleFrame } from './helpers/op-cycles.ts';
import type { FixtureReply } from './helpers/soap-fixture.ts';
import type { SoapVersion, ToolAnnotations } from '../contracts/kernel.d.mts';

/** Служебные сведения ответа: `close` и `dataState` в общем типе кадра не описаны. */
type McpInfo = NonNullable<CycleFrame['structuredContent']['mcp']> & { readonly close?: string; readonly dataState?: string };
type ToolInfo = { readonly name: string; readonly annotations: ToolAnnotations };
type WalkCall = Parameters<typeof walk>[0];

const NAME = 'GetAnyData';
const VERSIONS = ['1.1', '1.2'] as const;
const entry = () => REGISTRY.find((item) => item.name === NAME)!.operation!;   // `!`: GetAnyData есть в реестре, у записи есть operation
const data = (frame: CycleFrame) => frame.structuredContent.data;
const mcp = (frame: CycleFrame) => frame.structuredContent.mcp as McpInfo;   // `as`: служебные сведения ответа дополняются полями close и dataState
const errorOf = (frame: CycleFrame) => frame.structuredContent.error!;   // `!`: вызывается только там, где по замыслу теста ответ — отказ ядра
const FAULT_TEXT = 'SYNTH-FAULT-TEXT';
const typeOf = (version: SoapVersion) => (version === '1.1' ? 'text/xml; charset=utf-8' : 'application/soap+xml; charset=utf-8');
/** Ответ ArrayOfString: null → элемент xsi:nil, строка → <string>. */
const strings = (items: readonly (string | null)[]) => wrap(`${NAME}Result`, items.map((item) => (item === null ? nilElement('string') : tag('string', escapeText(item)))).join(''));
const argvFor = (...extra: string[]) => [...S1_ARGV, `--allow-rule=name:${NAME}`, ...extra];
/** Ожидаемое поле data запроса: undefined — пропуск. */
const dataFields = (value: string | undefined): FieldEntry[] => (value === undefined ? [] : [['data', value]]);

// ───────────── ─────────────

test('data пропуск / "" / пробелы / табуляция / юникод и суррогатные пары / XML-спецсимволы (экранируются) / длинная строка — разные точные XML обеих версий SOAP, три POST; пропуск ≠ "" ≠ пробелы', async () => {
  const values = [undefined, '', ' ', '   ', 'a b', 'Ж😀𝄞', '<a href="x">&amp;</a> & < >', 'x'.repeat(3000), ']]>', '0'];
  const seen = new Set();
  for (const value of values) for (const version of VERSIONS) {
    const args = value === undefined ? {} : { data: value };
    const { run, frame } = await callOnce({ name: NAME, args, version, contents: strings(['ok']) });
    assert.equal(frame.isError, undefined, JSON.stringify(args).slice(0, 40));
    assert.deepEqual(bodiesOf(run), s1Posts(version, NAME, dataFields(value)), `SOAP ${version}: ${JSON.stringify(args).slice(0, 40)}`);
    assert.equal(run.posts.length, 3, 'один вызов метода без предварительных и последующих чтений');
    seen.add(bodiesOf(run)[1]);
  }
  assert.equal(seen.size, values.length * 2, 'все формы различаются на проводе (две версии SOAP × десять значений)');
});

// ───────────── ─────────────

test('массив строк в порядке службы — nil-позиции null, "" и пробелы различаются, юникод и спецсимволы без искажений; content — полная копия structuredContent', async () => {
  const items = ['a', null, '', ' ', 'Ж😀', '<&>"\'', null, '  двойной  пробел '];
  for (const version of VERSIONS) {
    const { frame } = await callOnce({ name: NAME, args: { data: 'q' }, version, contents: strings(items) });
    assert.equal(frame.isError, undefined);
    assert.deepEqual(data(frame), items, `SOAP ${version}`);
    assert.equal(frame.content[0].text, JSON.stringify(frame.structuredContent));
    assert.equal((frame.structuredContent as { readonly operation?: string }).operation, NAME);   // `as`: в общем типе кадра поле operation не описано
  }
});

test('пустой контейнер — [], [null], [null,"a"] различаются; отсутствие результата (changesData:null ⇒ не чтение) — исход неизвестен: isError, outcome unknown, dataState absent, receipt_absent, data нет, три POST без повтора', async () => {
  const empty = await callOnce({ name: NAME, contents: `<${NAME}Result/>` });
  assert.deepEqual([empty.frame.isError, data(empty.frame)], [undefined, []]);
  const onlyNil = await callOnce({ name: NAME, contents: strings([null]) });
  assert.deepEqual(data(onlyNil.frame), [null]);
  const mixed = await callOnce({ name: NAME, contents: strings([null, 'a']) });
  assert.deepEqual(data(mixed.frame), [null, 'a']);
  const absent = await callOnce({ name: NAME, contents: '' });
  assert.deepEqual([absent.frame.isError, mcp(absent.frame).outcome, mcp(absent.frame).dataState, 'data' in absent.frame.structuredContent], [true, 'unknown', 'absent', false]);
  assert.deepEqual(mcp(absent.frame).warnings!.map((warning) => warning.code), ['receipt_absent']);   // `!`: у ответа без …Result предупреждение есть
  // Данных нет и в разобранном тексте content (вторая копия ответа), не только в structuredContent (утечка через вторую копию ответа).
  assert.equal('data' in JSON.parse(absent.frame.content[0].text), false, 'receipt_absent: data нет и в тексте content');
  assert.equal(absent.run.posts.length, 3, 'метод отправлен один раз, повтора нет');
});

test('квитанция неверной формы — без частичной выдачи и с исходом unknown (положительной квитанции у value-операции нет): xsi:nil на результате, чужое имя элемента массива, вложенный элемент, атрибут, повтор элемента результата — bad_receipt; невалидный XML в строке — xml_invalid; три POST, повторов нет', async () => {
  const broken: readonly (readonly [label: string, contents: string, code: string])[] = [
    ['xsi:nil на результате', nilElement(`${NAME}Result`), 'bad_receipt'],
    ['чужое имя элемента массива', wrap(`${NAME}Result`, tag('item', 'x')), 'bad_receipt'],
    ['вложенный элемент в string', wrap(`${NAME}Result`, wrap('string', tag('вложенный', 'x'))), 'bad_receipt'],
    ['лишний атрибут string', wrap(`${NAME}Result`, '<string a="1">x</string>'), 'bad_receipt'],
    ['повтор элемента результата', `${strings(['a'])}${strings(['b'])}`, 'bad_receipt'],
    ['неэкранированный амперсанд', wrap(`${NAME}Result`, '<string>a & b</string>'), 'xml_invalid'],
  ];
  for (const [label, contents, code] of broken) {
    const { run, frame } = await callOnce({ name: NAME, contents });
    assert.deepEqual([frame.isError, errorOf(frame).code, errorOf(frame).phase, errorOf(frame).outcome, 'data' in frame.structuredContent, run.posts.length], [true, code, 'method', 'unknown', false, 3], label);
  }
});

// ───────────── ─────────────

test('неверные аргументы (null у data — «опустите поле», число, массив, объект, лишнее поле, sessionID вместо ссылки, чужая ссылка, курсор вместе с аргументами) — отказ до сети: not_sent, ноль POST и TCP', async () => {
  const bad = [{ data: null }, { data: 5 }, { data: true }, { data: ['a'] }, { data: { x: 1 } }, { лишний: 1 }, { data: 'x', sessionID: KEYS.internal }, { sessionRef: 'чужая' }, { sessionRef: 7 }, { data: 'x', mcpCursor: 'cur_x' }];
  for (const args of bad) {
    const { run, frame } = await callOnce({ name: NAME, args, replies: [] });
    const text = JSON.stringify(args);
    assert.equal(frame.isError, true, text);
    assert.ok(['invalid_arguments', 'ref_invalid', 'cursor_invalid'].includes(errorOf(frame).code), `${text}: ${errorOf(frame).code}`);
    assert.equal(errorOf(frame).outcome === 'not_sent' || errorOf(frame).outcome === null, true, text);
    assert.deepEqual([run.counters.tcp, run.counters.posts], [0, 0], `${text}: сеть не использовалась`);
  }
  const nullData = await callOnce({ name: NAME, args: { data: null }, replies: [] });
  assert.deepEqual([errorOf(nullData.frame).code, errorOf(nullData.frame).reason, errorOf(nullData.frame).outcome], ['invalid_arguments', 'omit_field', 'not_sent']);
});

test('без --internal-session=allow и без sessionRef: internal_session_denied до сети (исход not_sent, ноль POST и TCP); листинг без правил пуст, с явным именем — одно имя с честными аннотациями (readOnlyHint=false, idempotentHint=false, destructiveHint=false), ноль соединений', async () => {
  const run = await runKernel({ argv: ['--catalog=2026.09', '--allow-insecure-http', `--allow-rule=name:${NAME}`], messages: [toolCall(2, NAME, { data: 'x' })], fixture: { replies: [] } });
  const denied = resultOf(run) as CycleFrame;   // `as`: форма result ответа tools/call — CycleFrame; кадра нет — TypeError, как и раньше
  assert.deepEqual([denied.isError, errorOf(denied).code, errorOf(denied).phase, errorOf(denied).outcome, run.counters.tcp, run.counters.posts], [true, 'internal_session_denied', 'validate', 'not_sent', 0, 0]);
  const listed = await withServer({ argv: argvFor(), replies: [] }, ({ listTools }) => listTools());
  assert.deepEqual((listed.value as ToolInfo[]).map((tool) => tool.name), [NAME]);   // `as`: tools/list выдаёт описания инструментов
  assert.deepEqual([listed.counters.tcp, listed.posts.length], [0, 0]);
  const { annotations } = (listed.value as ToolInfo[])[0]!;   // `!`: в листинге одно имя (проверено выше)
  assert.deepEqual([annotations.readOnlyHint, annotations.idempotentHint, annotations.destructiveHint, annotations.openWorldHint], [false, false, false, true]);
});

// ───────────── метаданные ─────────────

test('метаданные: S1, risk и effect write, changesData null («изменение данных службы документацией не установлено»), value, local; метки unknown/unknown равны строке редакции; описание ≤400 кодовых точек, называет, что назначение не описано и последствия неизвестны; откат и гарантии не обещаются', () => {
  const op = entry();
  assert.deepEqual([op.sessionClass, op.risk, op.effect, op.changesData, op.resultPolicy, op.paging], ['S1', 'write', 'write', null, 'value', 'local']);
  assert.deepEqual([op.annotations.readOnlyHint, op.annotations.idempotentHint, op.annotations.destructiveHint, op.annotations.openWorldHint], [false, false, false, true]);
  assert.deepEqual([op.domain, [...op.data]], ['unknown', ['unknown']]);
  assert.deepEqual([REVISION.rowFor(NAME)!.domain, REVISION.rowFor(NAME)!.risk, [...REVISION.rowFor(NAME)!.data]], ['unknown', 'write', ['unknown']]);   // `!`: GetAnyData есть в редакции
  assert.ok([...op.description].length <= 400, String([...op.description].length));
  assert.match(op.description, /Назначение и формат производитель не описал/);
  assert.match(op.description, /Последствия неизвестны/);
  assert.match(op.description, /сохраниться в истории чата и журналах хоста/);
  assert.ok(!/можно откатить|откат возможен|гарантирует|только чтение/i.test(op.description));
});

// ───────────── (а): массив строк, local ─────────────

const items = (count: number, make: (i: number) => string | null = (i) => `строка ${i}`) => Array.from({ length: count }, (_, i) => make(i));
// `as`: result ответа tools/call читается как кадр с страницами (PagedFrame)
const walkAll = (replyItems: readonly (string | null)[], argv: readonly string[] = []) => withServer({ responseBudgetTest: true, argv: argvFor('--max-frame-bytes=4096', ...argv), replies: s1Replies('1.1', NAME, strings(replyItems)) }, ({ call }) => walk(call as WalkCall, NAME, {}));

test('много небольших элементов и nil-позиции — страницы встык (items), каждая влезает в кадр 4096 Б, сборка равна исходному data, nil на своём месте; три POST всего', async () => {
  const source = [...items(1000), null, ...items(5, (i) => `хвост ${i}`), null];
  const out = await walkAll(source);
  const { results, sizes } = out.value;
  assert.ok(results.length > 5, 'ответ не помещается в один кадр');
  assertContiguous(results);
  assert.ok(sizes.every((size) => size <= 4096), `кадры в пределе: ${Math.max(...sizes)}`);
  const { data: assembled, modes } = assemble(results);
  assert.deepEqual(modes, ['items']);
  assert.deepEqual(assembled, source);
  assert.equal(pageOf(results[0]!)!.total, source.length, 'items: total — число позиций');
  assert.deepEqual([out.posts.length, out.counters.unexpected], [3, 0], 'страницы выдаются из снимка, службу повторно не вызывают');
});

test('один крупный элемент (9000 Б, длиннее кадра 4096 Б) среди обычных и null — режим json-bytes от ПОЛНОГО data, сборка байт-в-байт равна исходному; позиции nil и "" сохранены; три POST', async () => {
  const source = ['a', null, '', 'b'.repeat(9000), ' ', null, 'я'];
  const out = await walkAll(source);
  const { results, sizes } = out.value;
  assertContiguous(results);
  assert.ok(sizes.every((size) => size <= 4096), `кадры в пределе: ${Math.max(...sizes)}`);
  const { data: assembled, modes } = assemble(results);
  assert.deepEqual(modes, ['json-bytes']);
  assert.deepEqual(assembled, source);
  assert.equal(out.posts.length, 3);
});

test('5001 элемент на кадре по умолчанию — полнота и порядок, страницы встык, три POST всего', async () => {
  const source = items(5001, (i) => (i % 97 === 0 ? null : `значение ${i}`));
  const out = await withServer({ argv: argvFor(), replies: s1Replies('1.1', NAME, strings(source)) }, ({ call }) => walk(call as WalkCall, NAME, {}));   // `as`: result ответа tools/call читается как кадр со страницами (PagedFrame)
  assert.ok(out.value.results.length > 1);
  assertContiguous(out.value.results);
  assert.ok(out.value.sizes.every((size) => size <= 200_000));
  assert.deepEqual(assemble(out.value.results).data, source);
  assert.deepEqual([out.posts.length, out.counters.unexpected], [3, 0]);
});

test('граница frame.fits — ответ ровно в --max-frame-bytes идёт одним кадром без страниц, на 1 байт меньше — страницы (реальный кадр, обе копии данных, id и LF)', async () => {
  const contents = strings(items(400));
  const whole = await callOnce({ name: NAME, contents });
  const size = frameBytesOf(whole.run);
  // `as`: кадр ответа читается как кадр со страницами (PagedFrame); `!`: на 1 байт меньше — ответ разбит на страницы
  assert.ok(size > 4096 && pageOf(whole.frame as PagedFrame) === undefined);
  const exact = await callOnce({ responseBudgetTest: true, name: NAME, contents, argv: [`--max-frame-bytes=${size}`] });
  assert.equal(pageOf(exact.frame as PagedFrame), undefined, 'кадр ровно помещается');
  assert.equal(frameBytesOf(exact.run), size);
  const less = await callOnce({ responseBudgetTest: true, name: NAME, contents, argv: [`--max-frame-bytes=${size - 1}`] });
  assert.equal(pageOf(less.frame as PagedFrame)!.complete, false, 'на 1 байт меньше — страницы');
  assert.ok(frameBytesOf(less.run) <= size - 1);
});

test('повтор страницы по тому же курсору — та же страница без POST; чужой, подделанный и бессмысленный курсор — cursor_invalid; курсор вместе с другими аргументами — invalid_arguments; просроченный (--snapshot-ttl=1) — cursor_expired', async () => {
  const out = await withServer({ responseBudgetTest: true, argv: argvFor('--max-frame-bytes=4096', '--snapshot-ttl=1'), replies: s1Replies('1.1', NAME, strings(items(1000))) }, async ({ call }) => {
    const first = await call(NAME, {});
    // `as`: result ответа tools/call читается как кадр со страницами (PagedFrame); `!`: ответ не помещается в кадр — первая страница неполная, курсор есть
    const cursor = pageOf(first.result as PagedFrame)!.cursor!;
    const second = await call(NAME, { mcpCursor: cursor });
    const again = await call(NAME, { mcpCursor: cursor });
    const forged = await call(NAME, { mcpCursor: cursor.replace(/.$/, (c) => (c === 'A' ? 'B' : 'A')) });
    const alien = await call(NAME, { mcpCursor: `cur_${'A'.repeat(22)}_1_0_${'A'.repeat(22)}` });
    const nonsense = await call(NAME, { mcpCursor: 'не курсор' });
    const mixed = await call(NAME, { mcpCursor: cursor, data: 'x' });
    await new Promise((wake) => setTimeout(wake, 1300));
    const expired = await call(NAME, { mcpCursor: cursor });
    return { second, again, forged, alien, nonsense, mixed, expired };
  });
  const { second, again, forged, alien, nonsense, mixed, expired } = out.value;
  assert.deepEqual(again.result, second.result, 'повтор курсора не сдвигает позицию');
  // `as`: result отказа — кадр CycleFrame; `!`: у отказа есть error
  for (const refused of [forged, alien, nonsense]) assert.deepEqual([(refused.result as CycleFrame).isError, (refused.result as CycleFrame).structuredContent.error!.code], [true, 'cursor_invalid']);
  assert.equal((mixed.result as CycleFrame).structuredContent.error!.code, 'invalid_arguments');
  assert.equal((expired.result as CycleFrame).structuredContent.error!.code, 'cursor_expired');
  assert.equal(out.posts.length, 3, 'продолжения не обращаются к службе');
});

// ───────────── ─────────────

test('--max-soap-request — запрос ровно в пределе проходит, на 1 байт больше отвергается ДО сети (soap_request_limit, исход not_sent, ноль POST и TCP)', async () => {
  const args = { data: 'N'.repeat(1500) };
  const base = await callOnce({ name: NAME, args, contents: strings(['ok']) });
  const size = base.run.posts[1]!.body.length;   // `!`: внутренний цикл S1 — три POST, метод вторым
  assert.ok(size >= 1024);
  const exact = await callOnce({ name: NAME, args, contents: strings(['ok']), argv: [`--max-soap-request=${size}`] });
  assert.equal(exact.run.posts.length, 3, 'ровно в пределе');
  const over = await callOnce({ name: NAME, args, contents: strings(['ok']), argv: [`--max-soap-request=${size - 1}`] });
  const error = errorOf(over.frame);
  assert.deepEqual([over.frame.isError, error.code, error.outcome, error.limit!.name, error.limit!.max], [true, 'soap_request_limit', 'not_sent', 'max-soap-request', size - 1]);
  assert.deepEqual([over.run.counters.tcp, over.run.counters.posts], [0, 0]);
});

test('--max-soap-response — ответ ровно в пределе выдаётся, на 1 байт больше — soap_response_limit с исходом unknown (запрос ушёл), без частичной выдачи; три POST (закрытие не пропускается)', async () => {
  const contents = strings(items(40));
  const size = Buffer.byteLength(xmlReply(NAME, contents).body, 'utf8');
  assert.ok(size > 1024);
  const tiny = await callOnce({ name: NAME, contents, argv: ['--max-soap-response=1024'] });
  const refused = errorOf(tiny.frame);
  assert.deepEqual([tiny.frame.isError, refused.code, refused.outcome, refused.limit!.name, refused.limit!.max], [true, 'soap_response_limit', 'unknown', 'max-soap-response', 1024]);
  assert.equal('data' in tiny.frame.structuredContent, false, 'частичной выдачи нет');
  assert.equal(tiny.run.posts.length, 3);
  const exact = await callOnce({ name: NAME, contents, argv: [`--max-soap-response=${size}`] });
  assert.equal(exact.frame.isError, undefined, 'ровно в пределе — ответ выдан');
  const less = await callOnce({ name: NAME, contents, argv: [`--max-soap-response=${size - 1}`] });
  assert.equal(errorOf(less.frame).code, 'soap_response_limit');
});

test('--max-input-bytes — строка запроса ровно в пределе обрабатывается, на 1 байт больше отвергается как «Message too large» (код -32600) до сети, исхода инструмента нет, ноль POST', async () => {
  const args = { data: 'U'.repeat(1100) };
  const line = Buffer.byteLength(JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: NAME, arguments: args } }), 'utf8');
  const exact = await callOnce({ name: NAME, args, contents: strings(['ok']), argv: [`--max-input-bytes=${line}`] });
  assert.deepEqual([exact.frame.isError, exact.run.posts.length], [undefined, 3]);
  const over = await callOnceRaw({ name: NAME, args, contents: strings(['ok']), argv: [`--max-input-bytes=${line - 1}`] });
  assert.equal(over.run.frames.some((frame) => frame.error?.code === -32600 && frame.error.message === 'Message too large'), true);
  assert.equal(over.frame, undefined);
  assert.deepEqual([over.run.counters.tcp, over.run.counters.posts], [0, 0]);
});

// ───────────── и сеанс ─────────────

for (const version of VERSIONS) {
  test(`SOAP ${version}: Fault метода (HTTP 500), HTTP 503 без Fault, обрыв после отправки — исход unknown, закрытие выполнено, метод отправлен один раз, текст Fault не выдаётся`, async () => {
    const cases: readonly (readonly [FixtureReply, string])[] = [[{ status: 500, body: fault({ version, text: FAULT_TEXT }), contentType: typeOf(version) }, 'soap_fault'], [{ status: 503, body: 'недоступно SYNTH-503', contentType: 'text/plain' }, 'http_status'], [{ destroy: true }, 'transport_failed']];
    for (const [reply, code] of cases) {
      const { run, frame } = await callOnce({ name: NAME, args: { data: 'x' }, version, replies: [openReply(version), reply, closeReply(version)] });
      const error = errorOf(frame);
      assert.deepEqual([frame.isError, error.code, error.phase, error.outcome, error.closeState], [true, code, 'method', 'unknown', 'closed'], code);
      assert.deepEqual([run.posts.length, bodiesOf(run).filter((body) => body.includes(`<${NAME} xmlns=`)).length], [3, 1], `${code}: ноль повторов`);
      for (const marker of [FAULT_TEXT, 'SYNTH-503', KEYS.internal]) assert.ok(!run.stdout.includes(marker) && !run.stderr.includes(marker), marker);
    }
  });
}

test('таймаут метода: transport_timeout, исход unknown, метод один раз; отказ входа (Fault на OpenSession) — метод не отправляется, исход not_sent, один POST; неподтверждённое закрытие результат не подменяет', async () => {
  const slow = await callOnce({ name: NAME, replies: [openReply('1.1'), { ...xmlReply(NAME, strings(['a'])), delayMs: 1700 }, closeReply('1.1')], argv: ['--timeout-ms=10000,1000,10000'] });
  assert.deepEqual([errorOf(slow.frame).code, errorOf(slow.frame).outcome, slow.run.posts.length], ['transport_timeout', 'unknown', 3]);
  const noOpen = await callOnce({ name: NAME, replies: [{ status: 500, body: fault({ text: FAULT_TEXT }), contentType: typeOf('1.1') }] });
  assert.deepEqual([errorOf(noOpen.frame).code, errorOf(noOpen.frame).phase, errorOf(noOpen.frame).outcome, noOpen.run.posts.length], ['soap_fault', 'open', 'not_sent', 1]);
  const closeFault = { status: 500, body: fault({ text: FAULT_TEXT }), contentType: typeOf('1.1') };
  const done = await callOnce({ name: NAME, replies: [openReply('1.1'), xmlReply(NAME, strings(['a'])), closeFault] });
  assert.deepEqual([done.frame.isError, mcp(done.frame).close, data(done.frame)], [undefined, 'unconfirmed', ['a']]);
});

for (const version of VERSIONS) {
  test(`SOAP ${version}: sessionRef — ровно один POST метода с ключом сеанса на месте sessionID, внутренний вход и закрытие не вызываются, ключа в выдаче нет`, async () => {
    const kit = rig({ version, replies: [xmlReply(NAME, strings(['a', null]), version)] });
    const result: CycleFrame = await kit.run(entry(), { data: 'x', sessionRef: kit.openRef() });
    assert.equal(result.isError, undefined);
    assert.deepEqual(result.structuredContent.data, ['a', null]);
    assert.equal(kit.calls.length, 1);
    assert.equal(new TextDecoder().decode(kit.calls[0]!.request.body), xmlRequest({ version, method: NAME, fields: [['sessionID', EXPLICIT_SESSION], ['data', 'x']] }));
    assert.ok(!JSON.stringify(result).includes(EXPLICIT_SESSION));
  });
}

test('sessionRef: без результата и Fault — unknown после ровно одного POST; чужая и просроченная ссылка — ref_invalid / ref_expired до сети (not_sent); --internal-session=deny без ссылки — internal_session_denied', async () => {
  const silent = rig({ replies: [xmlReply(NAME, '')] });
  const absent: CycleFrame = await silent.run(entry(), { sessionRef: silent.openRef() });
  assert.deepEqual([absent.isError, absent.structuredContent.mcp!.outcome, silent.calls.length], [true, 'unknown', 1]);   // `!`: у ответа без результата есть mcp
  const broken = rig({ replies: [{ status: 500, body: fault({ text: FAULT_TEXT }), contentType: typeOf('1.1') }] });
  const failed: CycleFrame = await broken.run(entry(), { sessionRef: broken.openRef() });
  assert.deepEqual([failed.isError, errorOf(failed).code, errorOf(failed).outcome, broken.calls.length], [true, 'soap_fault', 'unknown', 1]);
  const kit = rig({ replies: [xmlReply(NAME, '')] });
  const foreign: CycleFrame = await kit.run(entry(), { sessionRef: 'ref_чужая' });
  assert.deepEqual([errorOf(foreign).code, errorOf(foreign).outcome], ['ref_invalid', 'not_sent']);
  const live = kit.openRef();
  kit.clock.advance(kit.budgets['ref-ttl'] * 1000 + 1);
  const expired: CycleFrame = await kit.run(entry(), { sessionRef: live });
  assert.deepEqual([errorOf(expired).code, errorOf(expired).outcome, kit.calls.length], ['ref_expired', 'not_sent', 0]);
  const denied = rig({ internalSession: 'deny', replies: [] });
  const refused: CycleFrame = await denied.run(entry(), {});
  assert.deepEqual([errorOf(refused).code, errorOf(refused).outcome, denied.calls.length], ['internal_session_denied', 'not_sent', 0]);
});

// ───────────── отражение секретов в элементах ответа ─────────────

const KEY = 'abcdef12-abcd-4abc-8abc-abcdef123456';

test('элемент ответа — ключ сеанса (целиком или внутри фразы, в любом регистре) отвергается проверкой отражения (unsafe_output) в КАЖДОМ режиме credential-reflection, включая off; без data; ключ в stdout/stderr не выдаётся', async () => {
  for (const mode of ['exact', 'substring', 'off'] as const) for (const text of [KEY, KEY.toUpperCase(), `ошибка ${KEY} в тексте`]) {
    const { run, frame } = await callOnce({ name: NAME, key: KEY, contents: strings(['обычная', text]), argv: [`--credential-reflection=${mode}`] });
    assert.deepEqual([frame.isError, errorOf(frame).code, errorOf(frame).phase, errorOf(frame).outcome, 'data' in frame.structuredContent], [true, 'unsafe_output', 'deliver', 'executed_unreadable', false], `${mode}: ${text.slice(0, 24)}`);
    assert.ok(!run.stdout.toLowerCase().includes(KEY) && !run.stderr.toLowerCase().includes(KEY), `${mode}: ключ не выдан`);
  }
});

test('элемент ответа — пароль или имя оператора: exact отвергает совпадение ЦЕЛИКОМ (unsafe_output), вхождение внутри фразы выдаётся; substring отвергает и вхождение; off не проверяет; обычный текст не блокируется в любом режиме', async () => {
  for (const secret of [CREDENTIALS.password, CREDENTIALS.username]) {
    const whole = await callOnce({ name: NAME, contents: strings(['a', secret]) });
    assert.deepEqual([whole.frame.isError, errorOf(whole.frame).code], [true, 'unsafe_output'], `exact: целиком ${secret.length}`);
    const phrase = `ошибка ${secret} в тексте`;
    const inside = await callOnce({ name: NAME, contents: strings([phrase]) });
    assert.deepEqual(data(inside.frame), [phrase], 'exact: вхождение не блокируется (граница режима)');
    const sub = await callOnce({ name: NAME, contents: strings([phrase]), argv: ['--credential-reflection=substring'] });
    assert.deepEqual([sub.frame.isError, errorOf(sub.frame).code], [true, 'unsafe_output'], 'substring: вхождение');
    const off = await callOnce({ name: NAME, contents: strings([secret]), argv: ['--credential-reflection=off'] });
    assert.deepEqual(data(off.frame), [secret], 'off: имя и пароль не проверяются');
    for (const mode of ['exact', 'substring', 'off'] as const) {
      const legit = await callOnce({ name: NAME, contents: strings(['обычный текст', 'ещё']), argv: [`--credential-reflection=${mode}`] });
      assert.deepEqual(data(legit.frame), ['обычный текст', 'ещё'], `${mode}: обычный текст`);
    }
    for (const run of [whole.run, inside.run, sub.run, off.run]) assert.ok(!run.stderr.includes(secret), 'секрет не попал в stderr');
  }
});
