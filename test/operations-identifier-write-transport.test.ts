// Идентификаторы (S1-записи и выдача реквизитов): отказы транспорта и службы, проверка отражения реквизитов оператора и ключа сеанса, значимый исход, число запросов, ссылки сеанса и технические пределы семи операций.
//  • SOAP Fault (обе версии), HTTP-статус без Fault, обрыв, таймаут метода — исход unknown (запрос мог дойти до службы; у двух QR-операций с changesData:null тоже), закрытие выполняется, метод отправлен один раз (0 повторов);
//    отказ внутреннего входа и отказ по пределам до сети — not_sent (метод не отправлен);
//  • ключ сеанса — всегда; имя и пароль оператора по режимам --credential-reflection (exact по умолчанию, substring, off) в ErrorMessage и в Value StringResult; --service-messages=hide скрывает корневой ErrorMessage, но не Value;
//  • (1) большой ErrorMessage опускается с предупреждением, Result и исход сохраняются; (2) длинное Value (допустимого производного StringResult у BaseResult-операций и собственное Value у QR-операций) опустить нельзя —
//    frame_limit с измеренным размером, без data, исход executed_unreadable (Result=0) либо rejected;: --max-soap-request / --max-soap-response / --max-input-bytes;
//  • ссылка сеанса `sessionRef` (настоящие модули ядра с Post-двойником): один POST с ключом на месте sessionID; чужая и просроченная ссылка — отказ до сети (not_sent).
// Значения реквизитов доступа (код карты, значение QR) и точные иглы по ним — operations-identifier-write-leak.test.ts.
import assert from 'node:assert/strict';
import test from 'node:test';
import { CREDENTIALS, EXPLICIT_SESSION, KEYS, bodiesOf, callOnce as callOnceRaw, callOnceFrame as callOnce, closeReply, frameBytesOf, openReply, rig, stringResult, xmlReply } from './helpers/op-kit.ts';
import { fault, request as xmlRequest } from './helpers/expected-xml.ts';
import { OPS, STRING_OPS, okReceipt } from './helpers/identifier-write-ops.ts';
import { REGISTRY } from '../src/registry.ts';
import type { CallOnceOptions } from './helpers/op-kit.ts';
import type { OpDef } from './helpers/identifier-write-ops.ts';
import type { CycleFrame } from './helpers/op-cycles.ts';
import type { FixtureRun } from './helpers/integ-run.ts';
import type { FixtureReply } from './helpers/soap-fixture.ts';
import type { AbsentReceiptBranch, Failure, JsonObject, SoapVersion, Warning } from '../contracts/kernel.d.mts';

/** Квитанция StringResult (и её производного) в `data`; `mcp` — служебный блок выдачи (у внутреннего цикла — с `close`). */
type Receipt = { readonly Result: number; readonly ErrorMessage: string; readonly $type: string; readonly Value: string };
type Mcp = { readonly outcome?: string | undefined; readonly warnings?: readonly Warning[] | undefined; readonly close?: string | undefined };

const receipt = stringResult;
const FAULT_TEXT = 'SYNTH-FAULT-TEXT';
const methodPosts = (run: FixtureRun, name: string) => bodiesOf(run).filter((body) => body.includes(`<${name} xmlns=`));
// `as`: errorOf читают у ошибок инструмента; у остальных веток `error` нет — TypeError при чтении поля, как и раньше; `!`: mcp читают у выдачи с блоком mcp; операция есть в штатном реестре
const errorOf = (frame: { readonly structuredContent: unknown }) => (frame.structuredContent as Failure).error;
const mcp = (frame: CycleFrame): Mcp => frame.structuredContent.mcp!;
const entryOf = (name: string) => REGISTRY.find((item) => item.name === name)!.operation!;
const typeOf = (version: SoapVersion) => (version === '1.1' ? 'text/xml; charset=utf-8' : 'application/soap+xml; charset=utf-8');
/** Отказ службы (Result=-1) с текстом; у StringResult-операций добавляется Value (не обязателен по WSDL). */
const refusedReceipt = (op: OpDef, message?: string, extra: { result?: number } = {}) => receipt(op.name, { result: -1, message, ...(op.string ? { value: 'SYNTH-REFUSED-VALUE' } : {}), ...extra });

// ───────────── значимый исход ─────────────

for (const version of ['1.1', '1.2'] as const) {
  test(`SOAP ${version}: Fault метода (HTTP 500), HTTP 503 без Fault, обрыв после отправки — soap_fault / http_status / transport_failed, исход unknown, закрытие выполнено, метод отправлен один раз, текст Fault и ключ не выдаются; семь операций`, async () => {
    const cases: [reply: FixtureReply, code: string][] = [
      [{ status: 500, body: fault({ version, text: FAULT_TEXT }), contentType: typeOf(version) }, 'soap_fault'],
      [{ status: 503, body: 'недоступно SYNTH-503', contentType: 'text/plain' }, 'http_status'],
      [{ destroy: true }, 'transport_failed'],
    ];
    for (const op of OPS) for (const [reply, code] of cases) {
      const { run, frame } = await callOnce({ name: op.name, args: op.args, version, replies: [openReply(version), reply, closeReply(version)] });
      const error = errorOf(frame);
      assert.deepEqual([frame.isError, error.code, error.phase, error.outcome, error.closeState], [true, code, 'method', 'unknown', 'closed'], `${op.name} ${code}`);
      assert.equal(run.posts.length, 3, `${op.name} ${code}: вход, метод, закрытие`);
      assert.equal(methodPosts(run, op.name).length, 1, `${op.name} ${code}: ноль повторов метода`);
      for (const marker of [FAULT_TEXT, 'SYNTH-503', KEYS.internal]) assert.ok(!run.stdout.includes(marker) && !run.stderr.includes(marker), `${op.name}: утечка ${marker}`);
      assert.equal('data' in frame.structuredContent, false, 'после неизвестного исхода данных нет');
    }
  });
}

test('таймаут метода (--timeout-ms=вход,метод,закрытие): transport_timeout в фазе method, исход unknown, метод отправлен один раз, вход и закрытие выполнены, ключ не выдаётся', async () => {
  for (const op of OPS) {
    const { run, frame } = await callOnce({ name: op.name, args: op.args, replies: [openReply('1.1'), { ...xmlReply(op.name, okReceipt(op)), delayMs: 1700 }, closeReply('1.1')], argv: ['--timeout-ms=10000,1000,10000'] });
    const error = errorOf(frame);
    assert.deepEqual([frame.isError, error.code, error.phase, error.outcome, error.closeState], [true, 'transport_timeout', 'method', 'unknown', 'closed'], op.name);
    assert.deepEqual([methodPosts(run, op.name).length, run.posts.length], [1, 3], `${op.name}: ноль повторов`);
    assert.ok(!run.stdout.includes(KEYS.internal), op.name);
  }
});

test('отказ внутреннего входа (Fault на OpenSession): метод НЕ отправляется — исход not_sent, закрытия нет (ключа нет), код soap_fault в фазе open; ровно один POST', async () => {
  for (const op of OPS) {
    const { run, frame } = await callOnce({ name: op.name, args: op.args, replies: [{ status: 500, body: fault({ text: FAULT_TEXT }), contentType: 'text/xml; charset=utf-8' }] });
    assert.deepEqual([frame.isError, errorOf(frame).code, errorOf(frame).phase, errorOf(frame).outcome], [true, 'soap_fault', 'open', 'not_sent'], op.name);
    assert.deepEqual([run.posts.length, methodPosts(run, op.name).length], [1, 0], `${op.name}: после отказа входа ничего не отправляется`);
  }
});

test('неподтверждённое закрытие (Fault на CloseSession) не подменяет подтверждённую квитанцию: Result=0 выдан (у QR — со своим Value), mcp.close = unconfirmed; отказ службы остаётся rejected', async () => {
  for (const op of OPS) {
    const closeFault = { status: 500, body: fault({ text: FAULT_TEXT }), contentType: 'text/xml; charset=utf-8' };
    const done = await callOnce({ name: op.name, args: op.args, replies: [openReply('1.1'), xmlReply(op.name, okReceipt(op)), closeFault] });
    assert.deepEqual([done.frame.isError, mcp(done.frame).close, 'data' in done.frame.structuredContent], [undefined, 'unconfirmed', true], op.name);
    const refused = await callOnce({ name: op.name, args: op.args, replies: [openReply('1.1'), xmlReply(op.name, refusedReceipt(op)), closeFault] });
    assert.deepEqual([refused.frame.isError, mcp(refused.frame).outcome, mcp(refused.frame).close], [true, 'rejected', 'unconfirmed'], op.name);
  }
});

// ───────────── ключ сеанса, имя и пароль оператора ─────────────

// Ключ сеанса с буквами a–f: верхний регистр отличается от нижнего (у ключа из одних цифр toUpperCase() ничего бы не менял).
const KEY = 'abcdef12-abcd-4abc-8abc-abcdef123456';
const callWithKey = (options: CallOnceOptions) => callOnce({ key: KEY, ...options });
const SECRETS = () => [KEY, CREDENTIALS.password, CREDENTIALS.username];
/** Ни один из синтетических секретов не встречается ОДНОВРЕМЕННО ни в stdout, ни в stderr (регистр ключа не важен). */
const assertNoSecrets = (run: { stdout: string; stderr: string }, secrets: readonly string[], text: string) => {
  for (const secret of secrets) for (const [stream, out] of [['stdout', run.stdout], ['stderr', run.stderr]] as const) assert.ok(!out.toLowerCase().includes(secret.toLowerCase()), `${text}: ${stream} содержит секрет`);
};
const refusedWith = (op: OpDef, message?: string, argv: readonly string[] = []) => callWithKey({ name: op.name, args: op.args, argv, contents: refusedReceipt(op, message) });
// `as`: data ответа — квитанция службы (Receipt; здесь и ниже)
const omitted = (frame: CycleFrame) => [frame.isError, mcp(frame).outcome, mcp(frame).warnings!.map((w) => w.code), (frame.structuredContent.data as Receipt).Result, 'ErrorMessage' in (frame.structuredContent.data as Receipt)];

test('(режим по умолчанию exact): ErrorMessage, равный ключу сеанса (в любом регистре), паролю или имени оператора ЦЕЛИКОМ, либо длиннее 4096 Б, опускается с предупреждением service_message_omitted — Result и исход rejected сохраняются, все секреты отсутствуют в stdout И stderr; обычный текст не блокируется', async () => {
  for (const op of OPS) {
    for (const message of [KEY, KEY.toUpperCase(), CREDENTIALS.password, CREDENTIALS.username, 'я'.repeat(5000)]) {
      const { run, frame } = await refusedWith(op, message);
      assert.deepEqual(omitted(frame), [true, 'rejected', ['service_message_omitted'], -1, false], `${op.name}: ${message.slice(0, 20)}`);
      assertNoSecrets(run, SECRETS(), `${op.name}: ${message.slice(0, 20)}`);
    }
    const legit = await refusedWith(op, 'Нет прав на изменение');
    assert.equal((legit.frame.structuredContent.data as Receipt).ErrorMessage, 'Нет прав на изменение', `${op.name}: обычный текст не блокируется`);
  }
});

test('КЛЮЧ сеанса внутри фразы (в любом регистре) опускается в любом режиме credential-reflection (exact, substring, off) — ключи проверяются всегда', async () => {
  for (const op of OPS) for (const mode of ['exact', 'substring', 'off']) for (const key of [KEY, KEY.toUpperCase()]) {
    const { run, frame } = await refusedWith(op, `ошибка ${key} в тексте`, [`--credential-reflection=${mode}`]);
    assert.deepEqual(omitted(frame), [true, 'rejected', ['service_message_omitted'], -1, false], `${op.name} ${mode}`);
    assertNoSecrets(run, [KEY], `${op.name} ${mode}`);
  }
});

test('пароль и имя оператора ВНУТРИ фразы — в режиме exact (по умолчанию) фраза выдаётся как пришла (проверяется только совпадение целиком); в substring опускается с предупреждением; в off совпадение целиком тоже не проверяется (ключ сеанса — по-прежнему); при substring секрет не попадает ни в stdout, ни в stderr', async () => {
  for (const op of OPS) for (const secret of [CREDENTIALS.password, CREDENTIALS.username]) {
    const phrase = `ошибка ${secret} в тексте`;
    const exact = await refusedWith(op, phrase);
    assert.equal((exact.frame.structuredContent.data as Receipt).ErrorMessage, phrase, `${op.name}: exact — вхождение не блокируется (граница режима)`);
    const substring = await refusedWith(op, phrase, ['--credential-reflection=substring']);
    assert.deepEqual(omitted(substring.frame), [true, 'rejected', ['service_message_omitted'], -1, false], `${op.name}: substring`);
    assertNoSecrets(substring.run, SECRETS(), `${op.name}: substring`);
    const off = await refusedWith(op, secret, ['--credential-reflection=off']);
    assert.equal((off.frame.structuredContent.data as Receipt).ErrorMessage, secret, `${op.name}: off — совпадение целиком не проверяется`);
    const legit = await refusedWith(op, 'Нет прав на изменение', ['--credential-reflection=substring']);
    assert.equal((legit.frame.structuredContent.data as Receipt).ErrorMessage, 'Нет прав на изменение', `${op.name}: substring не блокирует обычный текст`);
  }
});

test('--service-messages=hide скрывает корневой ErrorMessage (остаётся код Result), исход и Result сохраняются; фраза с паролем, именем и ключом внутри текста не попадает в stdout и stderr даже в режиме exact; hide НЕ скрывает Value у StringResult-операций', async () => {
  for (const op of OPS) {
    const { frame } = await callWithKey({ name: op.name, args: op.args, contents: refusedReceipt(op, 'обычный текст', { result: -2 }), argv: ['--service-messages=hide'] });
    assert.deepEqual([frame.isError, mcp(frame).outcome, (frame.structuredContent.data as Receipt).Result, 'ErrorMessage' in (frame.structuredContent.data as Receipt)], [true, 'rejected', -2, false], op.name);
    const phrase = `ошибка ${CREDENTIALS.password} и ${CREDENTIALS.username} и ${KEY} в тексте`;
    const hidden = await refusedWith(op, phrase, ['--service-messages=hide']);
    assert.deepEqual([(hidden.frame.structuredContent.data as Receipt).Result, 'ErrorMessage' in (hidden.frame.structuredContent.data as Receipt)], [-1, false], op.name);
    assertNoSecrets(hidden.run, SECRETS(), `${op.name}: hide`);
    if (op.string) assert.equal((hidden.frame.structuredContent.data as Receipt).Value, 'SYNTH-REFUSED-VALUE', `${op.name}: hide скрывает ErrorMessage, но не Value`);
  }
});

test('Value у StringResult (QR-операции): ключ сеанса (в любом регистре, целиком и внутри фразы) отвергается проверкой отражения (unsafe_output) в ЛЮБОМ режиме, без data; у подтверждённой записи (Result=0) исход executed_unreadable, у отказа (Result≠0) — rejected; секретов нет в stdout и stderr; обычное значение, в том числе GUID-образное, не блокируется', async () => {
  for (const op of STRING_OPS) {
    // `as`: элементы таблицы сценариев — кортежи (имя, аргументы…); без приведения литерал выводится как массив массивов (здесь и в таблицах ниже)
    for (const mode of ['exact', 'substring', 'off']) for (const value of [KEY, KEY.toUpperCase(), `x ${KEY} y`]) for (const [result, outcome] of [[0, 'executed_unreadable'], [-1, 'rejected']] as [number, string][]) {
      const { run, frame } = await callWithKey({ name: op.name, args: op.args, argv: [`--credential-reflection=${mode}`], contents: receipt(op.name, { result, value }) });
      assert.deepEqual([frame.isError, errorOf(frame).code, errorOf(frame).phase, errorOf(frame).outcome, 'data' in frame.structuredContent], [true, 'unsafe_output', 'deliver', outcome, false], `${op.name} ${mode} Result=${result}: ${value.slice(0, 12)}`);
      assert.equal(run.posts.length, 3, `${op.name}: повторов нет`);
      assertNoSecrets(run, [KEY], `${op.name} ${mode}`);
    }
    const legit = await callWithKey({ name: op.name, args: op.args, contents: receipt(op.name, { result: 0, value: '00000000-0000-4000-8000-00000000beef' }) });
    assert.equal(legit.frame.isError, undefined, `${op.name}: обычное значение не блокируется`);
  }
});

test('Value у StringResult: пароль и имя оператора как ТОЧНОЕ значение Value — при exact и substring unsafe_output (Result=0 → executed_unreadable), при off выдаются; пароль внутри фразы — при exact выдаётся, при substring отвергается; секретов нет в stdout и stderr при отказе', async () => {
  for (const op of STRING_OPS) for (const secret of [CREDENTIALS.password, CREDENTIALS.username]) {
    for (const mode of ['exact', 'substring']) {
      const { run, frame } = await callWithKey({ name: op.name, args: op.args, argv: [`--credential-reflection=${mode}`], contents: receipt(op.name, { result: 0, value: secret }) });
      assert.deepEqual([frame.isError, errorOf(frame).code, errorOf(frame).outcome, 'data' in frame.structuredContent], [true, 'unsafe_output', 'executed_unreadable', false], `${op.name} ${mode}: значение целиком`);
      assertNoSecrets(run, SECRETS(), `${op.name} ${mode}`);
    }
    const off = await callWithKey({ name: op.name, args: op.args, argv: ['--credential-reflection=off'], contents: receipt(op.name, { result: 0, value: secret }) });
    assert.deepEqual([off.frame.isError, (off.frame.structuredContent.data as Receipt).Value], [undefined, secret], `${op.name}: off — совпадение целиком не проверяется`);
    const phrase = `x ${secret} y`;
    const exact = await callWithKey({ name: op.name, args: op.args, contents: receipt(op.name, { result: 0, value: phrase }) });
    assert.deepEqual([exact.frame.isError, (exact.frame.structuredContent.data as Receipt).Value], [undefined, phrase], `${op.name}: exact — вхождение не блокируется`);
    const sub = await callWithKey({ name: op.name, args: op.args, argv: ['--credential-reflection=substring'], contents: receipt(op.name, { result: 0, value: phrase }) });
    assert.deepEqual([sub.frame.isError, errorOf(sub.frame).code, errorOf(sub.frame).outcome], [true, 'unsafe_output', 'executed_unreadable'], `${op.name}: substring`);
    assertNoSecrets(sub.run, SECRETS(), `${op.name}: substring`);
  }
});

// ───────────── и значимый исход: большой ErrorMessage и большое Value ─────────────

test('(запись, часть 1): ErrorMessage, не помещающийся в кадр, опускается с предупреждением service_message_omitted, а Result, Value и исход сохраняются; граница — по реальному кадру: ровно помещается (сообщение на месте) / на 1 байт меньше (опущено). Это НЕ потеря результата: потерю подтверждённого результата (frame_limit) закрепляет часть 2', async () => {
  for (const op of OPS) {
    const contents = refusedReceipt(op, 'Z'.repeat(4000));
    const whole = await callOnce({ name: op.name, args: op.args, contents });
    const size = frameBytesOf(whole.run);
    assert.equal((whole.frame.structuredContent.data as Receipt).ErrorMessage.length, 4000, op.name);
    assert.ok(size > 4096, `${op.name}: опорный кадр больше минимального предела`);
    const exact = await callOnce({ responseBudgetTest: true, name: op.name, args: op.args, contents, argv: [`--max-frame-bytes=${size}`] });
    assert.deepEqual([exact.frame.isError, 'ErrorMessage' in (exact.frame.structuredContent.data as Receipt), mcp(exact.frame).warnings], [true, true, undefined], `${op.name}: ровно помещается`);
    const less = await callOnce({ responseBudgetTest: true, name: op.name, args: op.args, contents, argv: [`--max-frame-bytes=${size - 1}`] });
    assert.deepEqual([less.frame.isError, mcp(less.frame).outcome, 'ErrorMessage' in (less.frame.structuredContent.data as Receipt), (less.frame.structuredContent.data as Receipt).Result, mcp(less.frame).warnings!.map((w) => w.code)], [true, 'rejected', false, -1, ['service_message_omitted']], `${op.name}: на 1 байт меньше`);
    assert.equal((less.frame.structuredContent.data as Receipt).Value, op.string ? 'SYNTH-REFUSED-VALUE' : undefined, `${op.name}: Value сохраняется`);
    assert.ok(frameBytesOf(less.run) <= size - 1, op.name);
    assert.equal(less.run.posts.length, 3, `${op.name}: отказ выдачи не повторяет вызов`);
    const confirmed = await callOnce({ responseBudgetTest: true, name: op.name, args: op.args, contents: okReceipt(op, { message: 'Z'.repeat(4000) }), argv: ['--max-frame-bytes=4096'] });
    assert.deepEqual([confirmed.frame.isError, (confirmed.frame.structuredContent.data as Receipt).Result, 'ErrorMessage' in (confirmed.frame.structuredContent.data as Receipt)], [undefined, 0, false], `${op.name}: подтверждённая запись с большим сообщением — успех без текста`);
  }
});

test('(часть 2): длинное Value (у пяти BaseResult-операций — допустимый производный StringResult; у двух QR-операций — собственное Value) опустить нельзя: на границе кадра ровно помещается — выдано со всеми полями (и $type у производного); на 1 байт меньше — frame_limit с названием предела и измеренным размером, без data, без повтора; исход executed_unreadable при Result=0 и rejected при Result≠0', async () => {
  const XSI_NS = 'xmlns:i="http://www.w3.org/2001/XMLSchema-instance"';
  const contentsFor = (op: OpDef, result: number) => (op.string
    ? receipt(op.name, { result, value: 'Z'.repeat(2400) })
    : `<${op.name}Result ${XSI_NS} i:type="StringResult"><Result>${result}</Result><Value>${'Z'.repeat(2400)}</Value></${op.name}Result>`);
  for (const op of OPS) {
    for (const [result, outcome] of [[0, 'executed_unreadable'], [-1, 'rejected']] as [number, string][]) {
      const contents = contentsFor(op, result);
      const whole = await callOnce({ name: op.name, args: op.args, contents });
      const size = frameBytesOf(whole.run);
      assert.ok(size > 4096, `${op.name}: опорный кадр больше минимального предела (${size})`);
      assert.deepEqual([(whole.frame.structuredContent.data as Receipt).$type, (whole.frame.structuredContent.data as Receipt).Value.length, whole.frame.isError], [op.string ? undefined : 'StringResult', 2400, result === 0 ? undefined : true], `${op.name} Result=${result}: без предела выдан целиком`);
      const exact = await callOnce({ responseBudgetTest: true, name: op.name, args: op.args, contents, argv: [`--max-frame-bytes=${size}`] });
      assert.deepEqual([(exact.frame.structuredContent.data as Receipt).Value.length, (exact.frame.structuredContent.data as Receipt).Result], [2400, result], `${op.name} Result=${result}: ровно помещается`);
      const less = await callOnce({ responseBudgetTest: true, name: op.name, args: op.args, contents, argv: [`--max-frame-bytes=${size - 1}`] });
      const error = errorOf(less.frame);
      assert.deepEqual([less.frame.isError, error.code, error.phase, error.outcome, error.limit], [true, 'frame_limit', 'deliver', outcome, { name: 'max-frame-bytes', max: size - 1, actual: size }], `${op.name} Result=${result}: на 1 байт меньше`);
      assert.equal('data' in less.frame.structuredContent, false, `${op.name}: ни усечения, ни частичных данных`);
      assert.ok(!JSON.stringify(less.frame).includes('ZZZZZZZZZZZZZZZZ'), `${op.name}: значение в ошибке не отражается`);
      assert.equal(less.run.posts.length, 3, `${op.name}: вход, метод, закрытие — запись не повторяется`);
    }
  }
});

// ───────────── ─────────────

test('--max-soap-request — запрос метода ровно в пределе проходит, на 1 байт больше отвергается ДО сети (soap_request_limit, исход not_sent, ноль POST и TCP); код карты в ошибке не отражается', async () => {
  const LONG = 'N'.repeat(1000);
  // `!`: у CreateStockIdentifier в таблице OPS есть accessGroupID; операция из списка есть в таблице OPS
  for (const [name, args] of [['CreateStockIdentifier', { cardCode: LONG, accessGroupID: OPS[0]!.args.accessGroupID! }], ['DeleteIdentifier', { Code: LONG }], ['GenerateParsecQRCode', { cardCode: LONG }]] as [string, JsonObject][]) {
    const op = OPS.find((item) => item.name === name)!;
    const contents = okReceipt(op);
    const base = await callOnce({ name, args, contents });
    const size = base.run.posts[1]!.body.length;   // `!`: у вызова три POST
    assert.ok(size >= 1024, 'опорный запрос не меньше минимального предела');
    const exact = await callOnce({ name, args, contents, argv: [`--max-soap-request=${size}`] });
    assert.equal(exact.run.posts.length, 3, `${name}: ровно в пределе`);
    const over = await callOnce({ name, args, contents, argv: [`--max-soap-request=${size - 1}`] });
    const error = errorOf(over.frame);
    assert.deepEqual([over.frame.isError, error.code, error.outcome, error.limit!.name, error.limit!.max], [true, 'soap_request_limit', 'not_sent', 'max-soap-request', size - 1]);
    assert.deepEqual([over.run.counters.tcp, over.run.counters.posts], [0, 0], `${name}: отказ до обращения к службе`);
    assert.ok(!JSON.stringify(over.frame).includes(LONG.slice(0, 20)) && !over.run.stderr.includes(LONG.slice(0, 20)), `${name}: значение в ошибке и stderr не отражается`);
  }
});

test('--max-soap-response — ответ ровно в пределе выдаётся, на 1 байт больше — soap_response_limit с исходом unknown (запрос ушёл, квитанция не прочитана), без частичной выдачи; три POST (закрытие не пропускается)', async () => {
  for (const op of OPS) {
    const contents = refusedReceipt(op, 'Z'.repeat(1500));
    const size = Buffer.byteLength(xmlReply(op.name, contents).body, 'utf8');
    assert.ok(size > 1024, 'опорный ответ больше минимального предела');
    const tiny = await callOnce({ name: op.name, args: op.args, contents, argv: ['--max-soap-response=1024'] });
    const refused = errorOf(tiny.frame);
    assert.deepEqual([tiny.frame.isError, refused.code, refused.outcome, refused.limit!.name, refused.limit!.max], [true, 'soap_response_limit', 'unknown', 'max-soap-response', 1024], op.name);
    assert.equal('data' in tiny.frame.structuredContent, false, 'частичной выдачи нет');
    assert.equal(tiny.run.posts.length, 3, `${op.name}: закрытие выполняется и после отказа по размеру`);
    const exact = await callOnce({ name: op.name, args: op.args, contents, argv: [`--max-soap-response=${size}`] });
    assert.equal(mcp(exact.frame).outcome, 'rejected', `${op.name}: ровно в пределе — квитанция прочитана`);
    const less = await callOnce({ name: op.name, args: op.args, contents, argv: [`--max-soap-response=${size - 1}`] });
    assert.equal(errorOf(less.frame).code, 'soap_response_limit', `${op.name}: на 1 байт больше`);
  }
});

test('--max-input-bytes — строка запроса записи ровно в пределе обрабатывается, на 1 байт больше отвергается как «Message too large» (код -32600, результата инструмента нет) до сети (ноль POST)', async () => {
  const args = { cardCode: 'U'.repeat(1100), accessGroupID: OPS[0]!.args.accessGroupID! };   // `!`: у CreateStockIdentifier в таблице OPS есть accessGroupID
  const line = Buffer.byteLength(JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'CreateStockIdentifier', arguments: args } }), 'utf8');
  const contents = okReceipt(OPS[0]!);
  const exact = await callOnce({ name: 'CreateStockIdentifier', args, contents, argv: [`--max-input-bytes=${line}`] });
  assert.deepEqual([exact.frame.isError, exact.run.posts.length], [undefined, 3]);
  const over = await callOnceRaw({ name: 'CreateStockIdentifier', args, contents, argv: [`--max-input-bytes=${line - 1}`] });
  assert.equal(over.run.frames.some((frame) => frame.error?.code === -32600 && frame.error.message === 'Message too large'), true);
  assert.equal(over.frame, undefined, 'исхода инструмента нет');
  assert.deepEqual([over.run.counters.tcp, over.run.counters.posts], [0, 0]);
});

// ───────────── ссылка сеанса: один POST ─────────────

for (const version of ['1.1', '1.2'] as const) {
  test(`SOAP ${version}: sessionRef — ровно один POST метода с ключом сеанса на месте sessionID, внутренний вход и закрытие не вызываются, ключа в выдаче нет; семь операций`, async () => {
    for (const op of OPS) {
      const kit = rig({ version, replies: [xmlReply(op.name, okReceipt(op), version)] });
      const result = await kit.run(entryOf(op.name), { ...op.args, sessionRef: kit.openRef() });
      assert.equal(result.isError, undefined, op.name);
      assert.equal(kit.calls.length, 1, `${op.name}: один POST`);
      assert.equal(new TextDecoder().decode(kit.calls[0]!.request.body), xmlRequest({ version, method: op.name, fields: [['sessionID', EXPLICIT_SESSION], ...op.fields] }), `${op.name}: тело`);
      assert.deepEqual(kit.calls.map((call) => call.options.phase), ['method']);
      // `as`: у выдачи с блоком mcp поле close читается из этого блока
      assert.equal((result.structuredContent as { readonly mcp: Mcp }).mcp.close, undefined, 'внутреннего цикла не было — поля close нет');
      assert.ok(!JSON.stringify(result).includes(EXPLICIT_SESSION), 'ключ сеанса не выдаётся');
    }
  });
}

test('sessionRef: без квитанции (ответ без …Result) и Fault — исход unknown после ровно одного POST; повторов нет; ключ и текст Fault в выдаче нет', async () => {
  for (const op of OPS) {
    const silent = rig({ replies: [xmlReply(op.name, '')] });
    const absent = await silent.run(entryOf(op.name), { ...op.args, sessionRef: silent.openRef() });
    assert.deepEqual([absent.isError, (absent.structuredContent as AbsentReceiptBranch).mcp.outcome, silent.calls.length], [true, 'unknown', 1], op.name);
    const broken = rig({ replies: [{ status: 500, body: fault({ text: FAULT_TEXT }), contentType: 'text/xml; charset=utf-8' }] });
    const failed = await broken.run(entryOf(op.name), { ...op.args, sessionRef: broken.openRef() });
    assert.deepEqual([failed.isError, (failed.structuredContent as Failure).error.code, (failed.structuredContent as Failure).error.outcome, broken.calls.length], [true, 'soap_fault', 'unknown', 1], op.name);
    assert.ok(!JSON.stringify(failed).includes(FAULT_TEXT) && !JSON.stringify(failed).includes(EXPLICIT_SESSION), op.name);
  }
});

test('sessionRef: чужая (никогда не выдававшаяся) и просроченная ссылка — ref_invalid / ref_expired до сети с исходом not_sent, внутренний вход не подменяет ссылку; --internal-session=deny без ссылки — internal_session_denied (not_sent); ни одного POST', async () => {
  for (const op of OPS) {
    const entry = entryOf(op.name);
    const kit = rig({ replies: [xmlReply(op.name, '')] });
    const foreign = await kit.run(entry, { ...op.args, sessionRef: 'ref_чужая' });
    assert.deepEqual([foreign.isError, errorOf(foreign).code, errorOf(foreign).outcome, errorOf(foreign).closeState], [true, 'ref_invalid', 'not_sent', 'not_attempted'], op.name);
    const live = kit.openRef();
    kit.clock.advance(kit.budgets['ref-ttl'] * 1000 + 1);
    const expired = await kit.run(entry, { ...op.args, sessionRef: live });
    assert.deepEqual([errorOf(expired).code, errorOf(expired).outcome], ['ref_expired', 'not_sent'], op.name);
    assert.equal(kit.calls.length, 0, `${op.name}: ни одного POST (в том числе внутреннего входа)`);
    const denied = rig({ internalSession: 'deny', replies: [] });
    const refused = await denied.run(entry, op.args);
    assert.deepEqual([errorOf(refused).code, errorOf(refused).outcome, denied.calls.length], ['internal_session_denied', 'not_sent', 0], op.name);
  }
});

test('внутренний цикл без sessionRef: ровно три POST (Close не расходует новый допуск) — число запросов на вызов семи операций фиксировано; в них нет ни одного чтения до или после метода (ни GetAllStockIdentifiers, ни GetPersonIdentifiers, ни GetIdentifierExtraData)', async () => {
  for (const op of OPS) {
    const { run } = await callOnce({ name: op.name, args: op.args, contents: okReceipt(op) });
    assert.equal(run.posts.length, 3, op.name);
    // `!`: каждый POST — SOAP-запрос метода
    assert.deepEqual(run.posts.map((post) => /<(\w+) xmlns=/.exec(post.text)![1]), ['OpenSession', op.name, 'CloseSession'], op.name);
  }
});
