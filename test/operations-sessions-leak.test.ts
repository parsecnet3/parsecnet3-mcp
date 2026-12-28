// Операторские сеансы: утечки КЛЮЧА СЕАНСА, ПАРОЛЯ и ИМЕНИ оператора по всем исходам четырёх операций (по образцу operations-identifier-write-leak.test.ts): ПЕРЕД поиском иголок утверждаются точные код, фаза,
// исход и число POST сценария; иглы строятся по ФАКТИЧЕСКОМУ значению во всех выравниваниях base64, hex и сырой строкой (детектор требует значение не короче 12 байт; ключ сеанса — GUID — ищется ещё и
// во всех формах GUID); КОНТРОЛЬ подстановки: значение, подставленное в имитируемую диагностику, ПРОВАЛИВАЕТ проверку. Ключ сеанса не выдаётся НИГДЕ (в том числе в `data`); пароль и имя — вне `data`
// (граница защиты: текст службы в `data` выдаётся по настройкам --credential-reflection и --service-messages). Службы нет: макет на loopback/двойник, значения синтетические.
import assert from 'node:assert/strict';
import test from 'node:test';
import type { Failure, JsonObject, SoapVersion, ToolResult, Warning } from '../contracts/kernel.d.mts';
import { fault } from './helpers/expected-xml.ts';
import { CREDENTIALS, xmlReply } from './helpers/integ-samples.ts';
import { CATALOG_FLAG, resultOf, runKernel, toolCall, withServer } from './helpers/op-kit.ts';
import { withSoapFixture } from './helpers/soap-fixture.ts';
import { SKEYS, closeReply, continueReply, openReply, opOf, sessionRig } from './helpers/session-kit.ts';
import type { RigOptions } from './helpers/session-kit.ts';
import { assertDiagnosticsAbsent, assertKeyAbsent, assertKeyDiagnosticsAbsent, assertValueAbsent, inProcess, keyForms, valueNeedles, wholeText } from './helpers/leak-detect.ts';
import type { DiagnosticSource, ToolFrame } from './helpers/leak-detect.ts';
import type { CycleFrame } from './helpers/op-cycles.ts';
import type { FixtureRun, KernelRun } from './helpers/integ-run.ts';
import type { FixturePost, FixtureReply } from './helpers/soap-fixture.ts';

const FAULT_TEXT = 'SYNTH-FAULT-TEXT';
const CRED = [`--username=${CREDENTIALS.username}`, `--password=${CREDENTIALS.password}`];
type Mcp = { readonly outcome?: string; readonly warnings?: readonly Warning[] };
/** Данные ответа открытия сеанса/отказа службы (форма StringResult/сеанса); поля, которых может не быть, необязательны. */
type Data = { readonly Result?: number; readonly ErrorMessage?: string; readonly Value?: { readonly sessionRef: string } };
type WithData = { readonly data: Data };
type Eight = [CycleFrame, CycleFrame, CycleFrame, CycleFrame, CycleFrame, CycleFrame, CycleFrame, CycleFrame];
/** Подставная диагностика контроля: кадры JSON-RPC несут `id`, которого нет в типе DiagnosticSource. */
type Fake = { run: { stderr: string; frames: readonly { id?: number; error?: unknown }[] }; frame: ToolFrame | undefined };
// `as`: у отказа в `structuredContent` есть `error` (ветвь Failure), у выдачи — `mcp` и `data`; проверки читают только поля своей ветви (иначе TypeError, как и раньше).
const errorOf = (frame: { readonly structuredContent: object }) => (frame.structuredContent as Failure).error;
const mcpOf = (frame: { readonly structuredContent: object }) => (frame.structuredContent as { readonly mcp: Mcp }).mcp;
const typeOf = (version: SoapVersion) => (version === '1.1' ? 'text/xml; charset=utf-8' : 'application/soap+xml; charset=utf-8');
// Текст Fault попадает и в `faultstring`, и в `detail` макета (иначе проверка отсутствия FAULT_TEXT была бы пустой).
const faultReply = (text: string) => ({ status: 500, body: fault({ text, detail: text }), contentType: typeOf('1.1') });
/**
 * Ответы-Fault, ПОСТАВЛЕННЫЕ в очередь сценария (читаются из очереди макета, а не из отдельного примера): FAULT_TEXT лежит и в `faultstring`, и в `detail` каждого, и каждый отправлен макетом
 * (его индекс меньше числа принятых POST). Возвращает число Fault в очереди.
 */
function assertFaultServed(label: string, posts: readonly FixturePost[]) {
  // Читаются байты, которые макет РЕАЛЬНО записал в ответ каждого POST (и reply.body, и reply.chunks), а не поставленная в очередь заготовка.
  const written = (post: FixturePost) => Buffer.concat(post.written ?? []).toString('utf8');
  const faults = posts.filter((post) => /:Fault>/.test(written(post)));
  for (const post of faults) {
    assert.ok((/<faultstring>([^<]*)<\/faultstring>/.exec(written(post))?.[1] ?? '').includes(FAULT_TEXT), `${label}: FAULT_TEXT в faultstring записанного ответа POST №${post.index + 1}`);
    assert.ok((/<detail>([^<]*)<\/detail>/.exec(written(post))?.[1] ?? '').includes(FAULT_TEXT), `${label}: FAULT_TEXT в detail записанного ответа POST №${post.index + 1}`);
  }
  return faults.length;
}
/** Текст Fault не выдаётся: ни в кадре (structuredContent и content), ни в stderr. */
const assertFaultTextAbsent = (label: string, frame: unknown, stderr: string) => assert.ok(!JSON.stringify(frame ?? null).includes(FAULT_TEXT) && !stderr.includes(FAULT_TEXT), `${label}: текст Fault не выдаётся`);
const frameOf = (structured: Record<string, unknown>) => ({ isError: true, structuredContent: structured, content: [{ type: 'text', text: JSON.stringify(structured) }] });

// ───────────── самопроверка и контроль подстановки ─────────────

test('детектор: значение короче 12 байт — явная ошибка; ключ сеанса и пароль внутри имитируемой диагностики (сырой, base64 с паддингом и без, hex, три выравнивания, GUID без дефисов, в скобках, urn:uuid, верхний регистр) ПРОВАЛИВАЮТ проверку; чистый текст и чужое значение проходят', () => {
  assert.throws(() => assertValueAbsent('чисто', 'контроль', 'ABCDEF'), RangeError);
  for (const secret of [CREDENTIALS.password, CREDENTIALS.username, SKEYS.session]) {
    const bytes = Buffer.from(secret, 'utf8');
    const forms = [`ошибка ${secret} конец`, `ошибка ${bytes.toString('base64')}`, `ошибка ${bytes.toString('base64').replace(/=+$/, '')}`, `ошибка ${bytes.toString('hex')}`, `ошибка ${bytes.toString('hex').toUpperCase()}`];
    for (const shift of [0, 1, 2]) forms.push(`stderr: ${Buffer.concat([Buffer.from('x'.repeat(30 + shift)), bytes, Buffer.from('хвост')]).toString('base64')}`);
    forms.forEach((form, index) => assert.throws(() => assertValueAbsent(form, 'синтетика', secret), assert.AssertionError, `${secret.slice(0, 6)}: форма ${index} не обнаружена`));
    assert.doesNotThrow(() => assertValueAbsent('Не удалось выполнить запрос: код soap_fault', 'контроль', secret));
    assert.doesNotThrow(() => assertValueAbsent(`чисто ${Buffer.from('Q'.repeat(bytes.length)).toString('base64')}`, 'контроль', secret));
  }
  for (const form of keyForms(SKEYS.session)) assert.throws(() => assertKeyAbsent(`сбой ${form} конец`, 'синтетика', SKEYS.session), assert.AssertionError, `форма GUID ${form.slice(0, 6)}`);
  assert.equal(valueNeedles(SKEYS.session).includes(SKEYS.session), true);
});

test('КОНТРОЛЬ подстановки диагностики: ключ и пароль в message ошибки, массиве, блоке mcp, тексте content, ошибке JSON-RPC, stderr (как есть и как JSON-текст) ПРОВАЛИВАЮТ assertKeyDiagnosticsAbsent/assertDiagnosticsAbsent; то же значение только в data ответа без ошибки, чужое значение и чистая диагностика проходят; у ошибки инструмента data входит в поиск', () => {
  const clean = { run: { stderr: '', frames: [] }, frame: frameOf({ operation: 'X', error: { code: 'soap_fault', phase: 'method', outcome: 'unknown', message: 'Служба отказала.' } }) };
  for (const [secret, check] of [[SKEYS.session, assertKeyDiagnosticsAbsent], [CREDENTIALS.password, assertDiagnosticsAbsent]] as const) {
    const withError = (error: Record<string, unknown>) => ({ run: { stderr: '', frames: [] }, frame: frameOf({ operation: 'X', error: { code: 'soap_fault', phase: 'method', outcome: 'unknown', ...error } }) });
    const forms: readonly (readonly [string, Fake])[] = [
      ['message ошибки', withError({ message: `сбой ${secret} конец` })], ['вложенный массив', withError({ details: [{ items: [`x ${secret}`] }] })],
      ['блок mcp', { run: { stderr: '', frames: [] }, frame: frameOf({ operation: 'X', mcp: { warnings: [{ code: 'w', message: `предупреждение ${secret}` }] } }) }],
      ['только текст content', { run: { stderr: '', frames: [] }, frame: { isError: true, structuredContent: { operation: 'X' }, content: [{ type: 'text', text: `сбой ${secret}` }] } }],
      ['ошибка JSON-RPC', { run: { stderr: '', frames: [{ id: 2, error: { code: -32600, message: `Message ${secret}` } }] }, frame: undefined }],
      ['stderr как есть', { run: { stderr: `Ошибка: ${secret}\n`, frames: [] }, frame: undefined }], ['stderr как JSON-текст', { run: { stderr: `{"msg":${JSON.stringify(secret)}}\n`, frames: [] }, frame: undefined }],
      ['data у ошибки инструмента', { run: { stderr: '', frames: [] }, frame: frameOf({ operation: 'X', error: { code: 'invalid_arguments', phase: 'validate', outcome: 'not_sent', message: 'x' }, data: { Value: secret } }) }],
    ];
    for (const [label, fake] of forms) assert.throws(() => check(fake, 'контроль', secret), assert.AssertionError, `${label}: значение не обнаружено`);
    const inData = { run: { stderr: '', frames: [] }, frame: { isError: true, structuredContent: { operation: 'X', data: { Result: -1, ErrorMessage: secret } }, content: [] } };
    assert.doesNotThrow(() => check(inData, 'контроль', secret), 'значение в data ответа службы — граница защиты');
    assert.doesNotThrow(() => check(clean, 'контроль', secret));
  }
  assert.throws(() => assertKeyAbsent(wholeText({ structuredContent: { data: { x: SKEYS.session } } }), 'контроль', SKEYS.session), assert.AssertionError, 'ключ ищется и в data целиком');
});

test('КОНТРОЛЬ текста Fault: макет Fault несёт FAULT_TEXT и в faultstring, и в detail; подстановка FAULT_TEXT в structuredContent, content или stderr ПРОВАЛИВАЕТ проверку, чистая диагностика проходит', () => {
  const body = faultReply(`${FAULT_TEXT} хвост`).body;
  assert.match(body, new RegExp(`<faultstring>${FAULT_TEXT} хвост</faultstring>`, 'u'), 'FAULT_TEXT реально попадает в faultstring макета');
  assert.match(body, new RegExp(`<detail>${FAULT_TEXT} хвост</detail>`, 'u'), 'и в detail');
  const clean = frameOf({ operation: 'X', error: { code: 'soap_fault', phase: 'method', outcome: 'unknown', message: 'Служба отказала.' } });
  assert.doesNotThrow(() => assertFaultTextAbsent('чисто', clean, ''));
  assert.throws(() => assertFaultTextAbsent('structuredContent', frameOf({ operation: 'X', error: { code: 'soap_fault', message: `сбой ${FAULT_TEXT}` } }), ''), assert.AssertionError);
  assert.throws(() => assertFaultTextAbsent('только content', { isError: true, structuredContent: { operation: 'X' }, content: [{ type: 'text', text: `сбой ${FAULT_TEXT}` }] }, ''), assert.AssertionError);
  assert.throws(() => assertFaultTextAbsent('stderr', clean, `Ошибка: ${FAULT_TEXT}\n`), assert.AssertionError);
});

test('КОНТРОЛЬ записанных байт Fault: written сравнивается с байтами, ПОЛУЧЕННЫМИ клиентом, а маркер проверяется в полученном теле; ответ с reply.body, несущим маркер, но реально отправленный через reply.chunks БЕЗ маркера, ПРОВАЛИВАЕТ проверку; маркер в body и в chunks — проходит; ответ без Fault — 0 Fault', async () => {
  const withMarker = faultReply(`${FAULT_TEXT} хвост`).body;
  const without = faultReply('чистый текст без метки').body;
  const sent = async (reply: FixtureReply) => {
    let received!: Buffer;   // `!`: присваивается в колбэке withSoapFixture, который завершается до чтения
    const { posts } = await withSoapFixture({ protocol: 'http', replies: [reply] }, async (fx) => { received = Buffer.from(await (await fetch(fx.endpoint, { method: 'POST', body: '<x/>' })).arrayBuffer()); });
    // Записанное макетом ОБЯЗАНО совпадать побайтно с тем, что получил клиент: иначе written не доказывает отправку.
    assert.deepEqual(Buffer.concat(posts[0]!.written), received, 'written совпадает с полученным клиентом телом');
    return { posts, received };
  };
  const viaBody = await sent({ body: withMarker });
  const viaChunks = await sent({ chunks: [{ body: withMarker.slice(0, 40) }, { body: withMarker.slice(40) }] });
  const mismatch = await sent({ body: withMarker, chunks: [{ body: without }] });          // chunks имеют приоритет: реально отправлен Fault БЕЗ маркера
  const plain = await sent({ body: '<ok/>' });
  assert.ok(viaBody.received.toString('utf8').includes(FAULT_TEXT) && viaChunks.received.toString('utf8').includes(FAULT_TEXT), 'маркер есть в полученном клиентом теле');
  assert.equal(assertFaultServed('body', viaBody.posts), 1);
  assert.equal(assertFaultServed('chunks', viaChunks.posts), 1);
  assert.equal(assertFaultServed('без Fault', plain.posts), 0);
  assert.ok(!mismatch.received.toString('utf8').includes(FAULT_TEXT), 'клиент получил Fault без маркера, хотя в reply.body маркер есть');
  assert.throws(() => assertFaultServed('chunks без маркера', mismatch.posts), assert.AssertionError, 'Fault без маркера в записанных байтах обязан проваливать проверку');
});

// ───────────── OpenSession по настоящему stdio-кадру (stderr доступен) ─────────────

const argvOpen = (name: string, extra: readonly string[] = []) => [CATALOG_FLAG, '--allow-insecure-http', ...CRED, `--allow-rule=name:${name}`, ...extra];
const rpcTooLarge = (run: KernelRun) => run.frames.some((frame) => frame.error?.code === -32600 && frame.error.message === 'Message too large');
/** Точный исход ПЕРЕД поиском игл: ok | service (rejected/unknown) | код+фаза+исход | rpc; число POST. */
type Expect = { rpc?: true; service?: string; ok?: true; code?: string; phase?: string; outcome?: string; posts: number };
function assertExact(label: string, { run, frame }: { run: FixtureRun; frame: CycleFrame | undefined }, expect: Expect) {   // `!` ниже: вне сценария rpc кадр инструмента есть (иначе TypeError, как и раньше)
  if (expect.rpc) { assert.equal(rpcTooLarge(run), true, `${label}: JSON-RPC -32600`); assert.equal(frame, undefined, `${label}: исхода инструмента нет`); }
  else if (expect.service) assert.deepEqual([frame!.isError, mcpOf(frame!).outcome], [true, expect.service], `${label}: исход службы`);
  else if (expect.ok) assert.equal(frame!.isError, undefined, `${label}: успех`);
  else { const error = errorOf(frame!); assert.deepEqual([frame!.isError, error.code, error.phase, error.outcome], [true, expect.code, expect.phase, expect.outcome], `${label}: код, фаза, исход`); }
  assert.deepEqual([run.posts.length, run.counters.tcp > 0], [expect.posts, expect.posts > 0], `${label}: число POST`);
}
/** Ключ — нигде во всей выдаче и stderr; пароль и имя — в диагностике (stderr, ошибки, mcp, content без data); при отсутствии эха службы — и во всём кадре. */
function assertNoSecrets(label: string, result: DiagnosticSource, { echoes = false, keys = [SKEYS.session, SKEYS.second] }: { echoes?: boolean; keys?: readonly string[] } = {}) {
  for (const key of keys) { assertKeyAbsent(JSON.stringify(result.frame ?? null), `${label}: кадр`, key); assertKeyDiagnosticsAbsent(result, `${label}: диагностика`, key); }
  for (const secret of [CREDENTIALS.password, CREDENTIALS.username]) {
    assertDiagnosticsAbsent(result, `${label}: диагностика`, secret);
    if (!echoes) assertValueAbsent(JSON.stringify(result.frame ?? null), `${label}: кадр`, secret);
  }
}
const bigDomain = 'Д'.repeat(1500);

test('OpenSession по stdio: у каждого из 15 сценариев сначала точные код, фаза, исход и число POST, затем ключа сеанса нет НИГДЕ (кадр целиком, stderr, ошибки JSON-RPC), пароля и имени оператора нет в диагностике MCP; успех — ссылка есть, ключа нет', async () => {
  const roots = `<RootOrgUnitID>${SKEYS.root}</RootOrgUnitID><RootTerritoryID>${SKEYS.territory}</RootTerritoryID>`;
  const sessionOf = (inner: string) => xmlReply('OpenSession', `<OpenSessionResult><Result>0</Result><Value>${inner}</Value></OpenSessionResult>`);
  const echoText = `сбой ${SKEYS.session} и ${SKEYS.session.toUpperCase()} ${CREDENTIALS.password}`;
  type Scenario = readonly [label: string, extra: { replies: readonly FixtureReply[]; argv?: readonly string[]; args?: JsonObject; responseBudgetTest?: boolean }, expect: Expect, flags?: { echoes?: boolean }];
  const scenarios: readonly Scenario[] = [
    ['успех', { replies: [openReply()] }, { ok: true, posts: 1 }],
    ['отказ службы (неверный пароль)', { replies: [openReply({ result: -1, message: 'неверный пароль', value: null })] }, { service: 'rejected', posts: 1 }],
    ['отказ с Value, несущим ключ', { replies: [openReply({ result: -1, message: 'отказ' })] }, { service: 'rejected', posts: 1 }],
    ['отказ с ключом и паролем в ErrorMessage (эхо службы)', { replies: [openReply({ result: -1, message: echoText })], argv: ['--credential-reflection=substring'] }, { service: 'rejected', posts: 1 }],
    ['отказ с эхо ключа и огромным ErrorMessage', { responseBudgetTest: true, replies: [openReply({ result: -1, message: `${SKEYS.session}${'Z'.repeat(5000)}` })], argv: ['--max-frame-bytes=4096'] }, { service: 'rejected', posts: 1 }, { echoes: true }],
    ['нет результата', { replies: [xmlReply('OpenSession', '')] }, { service: 'unknown', posts: 1 }],
    ['bad_receipt (Result не число)', { replies: [xmlReply('OpenSession', `<OpenSessionResult><Result>abc</Result><Value><SessionID>${SKEYS.session}</SessionID>${roots}</Value></OpenSessionResult>`)] }, { code: 'bad_receipt', phase: 'method', outcome: 'unknown', posts: 1 }],
    ['Fault с ключом и паролем в тексте', { replies: [faultReply(`${FAULT_TEXT} ${echoText} ${CREDENTIALS.username}`)] }, { code: 'soap_fault', phase: 'method', outcome: 'unknown', posts: 1 }],
    ['HTTP 503 с ключом и паролем в теле', { replies: [{ status: 503, body: `недоступно ${SKEYS.session} ${CREDENTIALS.password}`, contentType: 'text/plain' }] }, { code: 'http_status', phase: 'method', outcome: 'unknown', posts: 1 }],
    ['таймаут (ответ с ключом запоздал)', { replies: [{ ...openReply(), delayMs: 1700 }], argv: ['--timeout-ms=1000,1000,1000'] }, { code: 'transport_timeout', phase: 'method', outcome: 'unknown', posts: 1 }],
    ['soap_response_limit (ответ > 1024 Б)', { replies: [openReply({ result: -1, message: `${SKEYS.session}${'Z'.repeat(1500)}`, value: null })], argv: ['--max-soap-response=1024'] }, { code: 'soap_response_limit', phase: 'method', outcome: 'unknown', posts: 1 }],
    ['положительная квитанция, ключ непригоден (executed_unreadable)', { replies: [sessionOf(`<SessionID>${SKEYS.session}</SessionID>${roots}<ЛИШНЕЕ>${SKEYS.second}</ЛИШНЕЕ>`)] }, { code: 'xml_invalid', phase: 'method', outcome: 'executed_unreadable', posts: 1 }],
    ['ключ отражён в RootOrgUnitID (unsafe_output)', { replies: [sessionOf(`<SessionID>${SKEYS.session}</SessionID><RootOrgUnitID>${SKEYS.session}</RootOrgUnitID><RootTerritoryID>${SKEYS.territory}</RootTerritoryID>`)] }, { code: 'unsafe_output', phase: 'deliver', outcome: 'executed_unreadable', posts: 1 }],
    ['--max-input-bytes (JSON-RPC -32600): domain больше предела', { replies: [openReply()], args: { domain: bigDomain }, argv: ['--max-input-bytes=1024'] }, { rpc: true, posts: 0 }],
    ['invalid_arguments: userName в аргументах', { replies: [openReply()], args: { userName: 'SYNTH-ATTACKER-NAME', domain: 1 } }, { code: 'invalid_arguments', phase: 'validate', outcome: 'not_sent', posts: 0 }],
  ];
  for (const [label, extra, expect, flags = {}] of scenarios) {
    const { replies, argv = [], args = {}, responseBudgetTest } = extra;
    const run = await runKernel({ argv: argvOpen('OpenSession', argv), messages: [toolCall(2, 'OpenSession', args)], fixture: { replies }, responseBudgetTest });
    const result = { run, frame: resultOf(run) as CycleFrame | undefined };   // `as`: форма `result` ответа `tools/call` — CycleFrame; кадра нет у сценария rpc
    assertExact(`OpenSession ${label}`, result, expect);
    assertNoSecrets(`OpenSession ${label}`, result, { echoes: flags.echoes === true });
    assert.equal(assertFaultServed(`OpenSession ${label}`, run.posts), label.startsWith('Fault') ? 1 : 0, `${label}: число Fault в очереди сценария`);
    assertFaultTextAbsent(`OpenSession ${label}`, result.frame, run.stderr);
    if (expect.ok) assert.match((result.frame!.structuredContent.data as Data).Value!.sessionRef, /^ses_/);   // `as`: data ответа открытия — форма Data; `!`: у успеха кадр и Value есть
  }
});

test('при запуске без реквизитов и с лишними: OpenSession без --username/--password — отказ запуска (код 2) без сети; CloseSession с реквизитами — отказ запуска unexpected_credentials; значения пары в stderr не отражаются', async () => {
  const noPair = await runKernel({ argv: [CATALOG_FLAG, '--allow-insecure-http', '--allow-rule=name:OpenSession'], messages: [], fixture: { replies: [] } });
  assert.deepEqual([noPair.code, noPair.stdout, noPair.counters.tcp, noPair.counters.posts], [2, '', 0, 0]);
  const extra = await runKernel({ argv: [CATALOG_FLAG, '--allow-insecure-http', ...CRED, '--allow-rule=name:CloseSession'], messages: [], fixture: { replies: [] } });
  assert.deepEqual([extra.code, extra.stdout, extra.counters.tcp, extra.counters.posts], [2, '', 0, 0]);
  for (const run of [noPair, extra]) for (const secret of [CREDENTIALS.password, CREDENTIALS.username]) assertValueAbsent(run.stderr, 'stderr отказа запуска', secret);
});

// ───────────── Continue/Close/метод по ссылке: интерактивный stdio (withServer), stderr в выдаче ─────────────

test('ContinueSession и CloseSession по ссылке (интерактивный stdio): Fault с ключом и паролем в тексте, HTTP-статус, нечисловой код, непустая обёртка, закрытая ссылка и успех — сначала точные исход и число POST, затем ключа нет нигде, пароля и имени нет в диагностике; тело POST ключ несёт (так задумано), выдача — нет', async () => {
  const echo = `${SKEYS.session} ${CREDENTIALS.password} ${CREDENTIALS.username}`;
  const replies = [openReply(), faultReply(`${FAULT_TEXT} ${echo}`), continueReply(undefined, '1.1', '<ContinueSessionResult>abc</ContinueSessionResult>'), continueReply(0), { status: 503, body: echo, contentType: 'text/plain' }, closeReply('1.1', `<Лишнее>${SKEYS.session}</Лишнее>`), closeReply()];
  const out = await withServer({ argv: [CATALOG_FLAG, '--allow-insecure-http', ...CRED, '--allow-rule=name:OpenSession,ContinueSession,CloseSession'], replies }, async ({ call }) => {
    const opened = await call('OpenSession', {});
    // `as`: `result` — результат `tools/call` (форма CycleFrame); data ответа открытия — форма Data; `!`: у успеха Value есть.
    const ref = ((opened.result as CycleFrame).structuredContent.data as Data).Value!.sessionRef;
    const frames = [opened.result as CycleFrame];
    for (const name of ['ContinueSession', 'ContinueSession', 'ContinueSession', 'CloseSession', 'CloseSession', 'CloseSession', 'CloseSession']) frames.push((await call(name, { sessionRef: ref })).result as CycleFrame);
    return frames;
  });
  assert.equal(out.code, 0);
  const [opened, fault1, bad, ok, status, nonEmpty, closed, stale] = out.value as Eight;   // `as`: сценарий возвращает ровно восемь кадров
  const tag = (frame: CycleFrame) => `${errorOf(frame).code}/${errorOf(frame).outcome}`;
  assert.deepEqual([opened.isError, tag(fault1), tag(bad), ok.isError, tag(status), tag(nonEmpty), closed.isError, tag(stale)], [undefined, 'soap_fault/unknown', 'bad_receipt/unknown', undefined, 'http_status/unknown', 'bad_receipt/unknown', undefined, 'ref_invalid/not_sent']);
  assert.equal(assertFaultServed('Continue/Close', out.posts), 1, 'в очереди сценария ровно один Fault, и он отправлен');
  assert.equal(out.posts.length, 7, 'ровно 7 POST (открытие, три продления, три закрытия); повторов и чтений нет, закрытая ссылка до сети не дошла');
  assert.ok(out.posts[1]!.text.includes(SKEYS.session), 'тело метода несёт ключ сеанса (подставил MCP)');
  for (const [index, frame] of out.value.entries()) { assertNoSecrets(`кадр ${index}`, { run: { stderr: out.stderr, frames: [] }, frame }, { echoes: false }); assertFaultTextAbsent(`кадр ${index}`, frame, out.stderr); }
  assert.equal(out.stderr.trim(), 'HTTP не шифрует запросы и не проверяет подлинность службы.', 'stderr — только предупреждение о loopback-HTTP, без значений');
});

// ───────────── --credential-reflection: ключ — всегда, пароль и имя — по режиму ─────────────

test('режимы --credential-reflection (rig): ключ сеанса в тексте службы опускается в КАЖДОМ режиме, включая off; пароль/имя — exact: только целиком, substring: по вхождению, off: не проверяются; --service-messages=hide скрывает корневой ErrorMessage, но не Value', async () => {
  const open = opOf('OpenSession');
  // keyKnown: в ответе есть Value с ключом — иначе ключ MCP неизвестен (отказ без ключа) и текст с «чужим» GUID не является утечкой ключа сеанса
  const run = async (message: string, options: Omit<RigOptions, 'replies'>, keyKnown = false) => sessionRig({ replies: [openReply({ result: -1, message, ...(keyKnown ? {} : { value: null }) })], ...options }).run(open, {});
  const withKey = `сбой ${SKEYS.session} внутри`;
  for (const mode of ['exact', 'substring', 'off'] as const) {
    const frame = await run(withKey, { credentialReflection: mode }, true);
    assert.deepEqual([frame.isError, mcpOf(frame).outcome, 'ErrorMessage' in (frame.structuredContent as WithData).data, mcpOf(frame).warnings!.map((warning) => warning.code).sort()], [true, 'rejected', false, ['service_key_omitted', 'service_message_omitted']], `${mode}: ключ в тексте и в Value`);
    assertKeyAbsent(wholeText(frame), mode, SKEYS.session);
  }
  const phrase = `ошибка пароля ${CREDENTIALS.password} в тексте`;
  const kept = (frame: ToolResult) => (frame.structuredContent as WithData).data.ErrorMessage !== undefined;
  // Открытие операторского сеанса: эхо имени и пароля оператора опускает ErrorMessage в ЛЮБОМ режиме (в том числе exact и off); режимы отражения для других операций не менялись.
  for (const mode of ['exact', 'substring', 'off'] as const) {
    for (const text of [CREDENTIALS.password, phrase, `имя ${CREDENTIALS.username}`]) assert.equal(kept(await run(text, { credentialReflection: mode })), false, `${mode}: эхо реквизитов оператора опускает ErrorMessage`);
    assert.equal(kept(await run('безобидный текст отказа', { credentialReflection: mode })), true, `${mode}: безобидный текст выдаётся`);
  }
  const hidden = await run('любой текст', { serviceMessages: 'hide' });
  assert.deepEqual([hidden.isError, 'ErrorMessage' in (hidden.structuredContent as WithData).data, (hidden.structuredContent as WithData).data.Result], [true, false, -1], 'hide: код остаётся, текст скрыт');
  const success = await sessionRig({ serviceMessages: 'hide', credentialReflection: 'off', replies: [openReply({ result: 0, message: 'ок' })] }).run(open, {});
  assert.ok(typeof (success.structuredContent as WithData).data.Value!.sessionRef === 'string' && !('ErrorMessage' in (success.structuredContent as WithData).data), 'hide: Value остаётся, ErrorMessage скрыт');
  assertKeyAbsent(wholeText(success), 'hide+off', SKEYS.session);
});

test('ключ сеанса другого сеанса, известный хранилищу, тоже не выдаётся: текст отказа или поле ответа второго открытия, повторяющее ключ первого, — опускается/unsafe_output; sessionRef первого остаётся пригодным', async () => {
  const open = opOf('OpenSession');
  const kit = sessionRig({ replies: [openReply({ key: SKEYS.session }), openReply({ result: -1, message: `чужой ${SKEYS.session}`, value: null }),
    xmlReply('OpenSession', `<OpenSessionResult><Result>0</Result><Value><SessionID>${SKEYS.second}</SessionID><RootOrgUnitID>${SKEYS.session}</RootOrgUnitID><RootTerritoryID>${SKEYS.territory}</RootTerritoryID></Value></OpenSessionResult>`)] });
  const first = await kit.run(open, {});
  const message = await kit.run(open, {});
  assert.deepEqual([mcpOf(message).outcome, 'ErrorMessage' in (message.structuredContent as WithData).data], ['rejected', false]);
  const field = await kit.run(open, {});
  assert.deepEqual([errorOf(field).code, errorOf(field).outcome], ['unsafe_output', 'executed_unreadable']);
  for (const frame of [message, field]) assertKeyAbsent(wholeText(frame), 'чужой ключ', SKEYS.session);
  assertKeyAbsent(wholeText(field), 'ключ второго сеанса', SKEYS.second);
  assert.doesNotThrow(() => kit.refs.resolve((first.structuredContent as WithData).data.Value!.sessionRef, 'session'));
  assert.deepEqual([kit.calls.length, inProcess(first as ToolFrame).run.stderr], [3, '']);   // `as`: выдача — ToolFrame (свободная форма кадра для поиска утечек)
});
