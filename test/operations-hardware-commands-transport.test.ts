// Команды оборудования и удаления (SendHardwareCommand, SendVerificationCommand, DeletePerson, DeleteOrgUnit): отказы транспорта и службы, служебный текст и ключи, значимый исход, число запросов, ссылки сеанса и технические пределы.
//  • SOAP Fault (обе версии), HTTP-статус без Fault, обрыв, таймаут метода у ЗАПИСИ — исход unknown (команда или удаление могли дойти до службы), закрытие выполняется, метод отправлен один раз (0 повторов);
//    отказ внутреннего входа — исход not_sent (метод не отправлен);
//  • служебный текст: ключ сеанса (всегда), имя и пароль оператора по режимам --credential-reflection (exact, substring, off), --service-messages=hide; обычный текст не блокируется;
//  • (1) большой ErrorMessage опускается с предупреждением, Result и исход сохраняются; (2) крупное поле допустимого наследника BaseResult (StringResult.Value) — frame_limit с измеренным размером, без data;
//    --max-soap-request (запрос четырёх операций короче минимального предела 1024 Б — граница недостижима, это закреплено измерением), --max-soap-response, --max-input-bytes (JSON-RPC −32600);
//  • ссылка сеанса `sessionRef` (настоящие модули ядра с Post-двойником): один POST с ключом на месте sessionID, внутренний вход и закрытие не вызываются, чужая и просроченная ссылка — not_sent.
import assert from 'node:assert/strict';
import test from 'node:test';
import { CREDENTIALS, EXPLICIT_SESSION, KEYS, bodiesOf, callOnce as callOnceRaw, callOnceFrame as callOnce, closeReply, frameBytesOf, openReply, rig, stringResult, xmlReply } from './helpers/op-kit.ts';
import { fault, request as xmlRequest } from './helpers/expected-xml.ts';
import { REGISTRY } from '../src/registry.ts';
import type { CallOnceOptions } from './helpers/op-kit.ts';
import type { CycleFrame } from './helpers/op-cycles.ts';
import type { FixtureRun } from './helpers/integ-run.ts';
import type { FixtureReply } from './helpers/soap-fixture.ts';
import type { AbsentReceiptBranch, Failure, Present, SoapVersion, Warning } from '../contracts/kernel.d.mts';

/** Квитанция StringResult (и её производного): есть в `data` только у ответов службы; у `unsafe_output`, ошибок ядра и пустой квитанции `data` нет, поэтому кадр остаётся `CycleFrame`, а квитанция читается приведением там, где сценарий её ожидает. */
type Receipt = { readonly Result: number; readonly ErrorMessage: string; readonly $type: string; readonly Value: string };
type Mcp = { readonly outcome?: string | undefined; readonly warnings?: readonly Warning[] | undefined; readonly close?: string | undefined };
type ReceiptPresent = Omit<Present, 'data'> & { readonly data: Receipt };

const G = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const OPS = [
  { name: 'SendHardwareCommand', args: { territoryID: G(0xa1), command: 256 }, fields: [['territoryID', G(0xa1)], ['command', '256']] },
  { name: 'SendVerificationCommand', args: { territoryID: G(0xa1), personID: G(0xb2), passAllow: false }, fields: [['territoryID', G(0xa1)], ['personID', G(0xb2)], ['passAllow', 'false']] },
  { name: 'DeletePerson', args: { personID: G(0xb2) }, fields: [['personID', G(0xb2)]] },
  { name: 'DeleteOrgUnit', args: { orgUnitID: G(0xc3) }, fields: [['orgUnitID', G(0xc3)]] },
] as const;
const okReceipt = (op: { readonly name: string }, extra: { message?: string } = {}) => stringResult(op.name, { result: 0, ...extra });
const FAULT_TEXT = 'SYNTH-FAULT-TEXT';
const methodPosts = (run: FixtureRun, name: string) => bodiesOf(run).filter((body) => body.includes(`<${name} xmlns=`));
// `!`: тест читает error и mcp без проверки ветви выдачи; при отсутствии — TypeError, как и раньше
const errorOf = (frame: CycleFrame) => frame.structuredContent.error!;
const mcp = (frame: CycleFrame): Mcp => frame.structuredContent.mcp!;
const typeOf = (version: SoapVersion) => (version === '1.1' ? 'text/xml; charset=utf-8' : 'application/soap+xml; charset=utf-8');
const entryOf = (name: string) => REGISTRY.find((item) => item.name === name)!.operation!;   // `!`: операция есть в штатном реестре

// ───────────── значимый исход ─────────────

for (const version of ['1.1', '1.2'] as const) {
  test(`SOAP ${version}: Fault метода (HTTP 500), HTTP 503 без Fault, обрыв после отправки — soap_fault / http_status / transport_failed, исход unknown, закрытие выполнено, метод отправлен один раз (ни одного повтора), текст Fault и ключ не выдаются`, async () => {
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

test('таймаут метода записи (--timeout-ms=вход,метод,закрытие): transport_timeout в фазе method, исход unknown, метод отправлен один раз, вход и закрытие выполнены, ключ не выдаётся', async () => {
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
    const { run, frame } = await callOnce({ name: op.name, args: op.args, replies: [{ status: 500, body: fault({ text: FAULT_TEXT }), contentType: typeOf('1.1') }] });
    assert.deepEqual([frame.isError, errorOf(frame).code, errorOf(frame).phase, errorOf(frame).outcome], [true, 'soap_fault', 'open', 'not_sent'], op.name);
    assert.deepEqual([run.posts.length, methodPosts(run, op.name).length], [1, 0], `${op.name}: после отказа входа ничего не отправляется`);
  }
});

test('неподтверждённое закрытие (Fault на CloseSession) не подменяет подтверждённую квитанцию: Result=0 выдан, mcp.close = unconfirmed; отказ службы остаётся rejected', async () => {
  for (const op of OPS) {
    const closeFault = { status: 500, body: fault({ text: FAULT_TEXT }), contentType: typeOf('1.1') };
    const done = await callOnce({ name: op.name, args: op.args, replies: [openReply('1.1'), xmlReply(op.name, okReceipt(op)), closeFault] });
    assert.deepEqual([done.frame.isError, mcp(done.frame).close, 'data' in done.frame.structuredContent], [undefined, 'unconfirmed', true], op.name);
    const refused = await callOnce({ name: op.name, args: op.args, replies: [openReply('1.1'), xmlReply(op.name, stringResult(op.name, { result: -1 })), closeFault] });
    assert.deepEqual([refused.frame.isError, mcp(refused.frame).outcome, mcp(refused.frame).close], [true, 'rejected', 'unconfirmed'], op.name);
  }
});

// ───────────── служебный текст, ключ сеанса, имя и пароль ─────────────

// Ключ сеанса с буквами a–f: верхний регистр отличается от нижнего.
const KEY = 'abcdef12-abcd-4abc-8abc-abcdef123456';
const callWithKey = (options: CallOnceOptions) => callOnce({ key: KEY, ...options });
const SECRETS = () => [KEY, CREDENTIALS.password, CREDENTIALS.username];
const assertNoSecrets = (run: { stdout: string; stderr: string }, secrets: readonly string[], text: string) => {
  for (const secret of secrets) for (const [stream, out] of [['stdout', run.stdout], ['stderr', run.stderr]] as const) assert.ok(!out.toLowerCase().includes(secret.toLowerCase()), `${text}: ${stream} содержит секрет`);
};
const refusedWith = (op: { readonly name: string; readonly args: object }, message: string, argv: string[] = []) => callWithKey({ name: op.name, args: op.args, argv, contents: stringResult(op.name, { result: -1, message }) });
const omitted = (frame: CycleFrame) => [frame.isError, mcp(frame).outcome, mcp(frame).warnings!.map((w) => w.code), (frame.structuredContent.data as Receipt).Result, 'ErrorMessage' in (frame.structuredContent.data as Receipt)];   // `!`: при опущенном сообщении предупреждения есть

test('служебный текст (режим по умолчанию exact): ErrorMessage, равный ключу сеанса (в любом регистре), паролю или имени оператора ЦЕЛИКОМ, либо длиннее 4096 Б, опускается с service_message_omitted — Result и исход rejected сохраняются, секреты отсутствуют в stdout И stderr; обычный текст не блокируется', async () => {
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

test('ключ сеанса внутри фразы (в любом регистре) опускается в любом режиме credential-reflection (exact, substring, off) — ключ проверяется всегда', async () => {
  for (const op of OPS) for (const mode of ['exact', 'substring', 'off']) for (const key of [KEY, KEY.toUpperCase()]) {
    const { run, frame } = await refusedWith(op, `ошибка ${key} в тексте`, [`--credential-reflection=${mode}`]);
    assert.deepEqual(omitted(frame), [true, 'rejected', ['service_message_omitted'], -1, false], `${op.name} ${mode}`);
    assertNoSecrets(run, [KEY], `${op.name} ${mode}`);
  }
});

test('пароль и имя оператора ВНУТРИ фразы: exact — фраза выдаётся как пришла (проверяется только совпадение целиком); substring — фраза опускается и секрет не попадает в stdout/stderr; off — совпадение целиком не проверяется (ключ сеанса — по-прежнему)', async () => {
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

test('--service-messages=hide: ErrorMessage не выдаётся (остаётся Result), исход сохраняется; фраза с паролем, именем и ключом внутри текста не попадает в stdout и stderr даже в режиме exact; Value допустимого наследника hide не скрывает', async () => {
  for (const op of OPS) {
    const { frame } = await callWithKey({ name: op.name, args: op.args, contents: stringResult(op.name, { result: -2, message: 'обычный текст' }), argv: ['--service-messages=hide'] });
    assert.deepEqual([frame.isError, mcp(frame).outcome, (frame.structuredContent.data as Receipt).Result, 'ErrorMessage' in (frame.structuredContent.data as Receipt)], [true, 'rejected', -2, false], op.name);
    const phrase = `ошибка ${CREDENTIALS.password} и ${CREDENTIALS.username} и ${KEY} в тексте`;
    const hidden = await refusedWith(op, phrase, ['--service-messages=hide']);
    assert.deepEqual([(hidden.frame.structuredContent.data as Receipt).Result, 'ErrorMessage' in (hidden.frame.structuredContent.data as Receipt)], [-1, false], op.name);
    assertNoSecrets(hidden.run, SECRETS(), `${op.name}: hide`);
    const typed = `<${op.name}Result xmlns:i="http://www.w3.org/2001/XMLSchema-instance" i:type="StringResult"><Result>-1</Result><ErrorMessage>скрыто</ErrorMessage><Value>значение-службы</Value></${op.name}Result>`;
    const derived = await callWithKey({ name: op.name, args: op.args, contents: typed, argv: ['--service-messages=hide'] });
    assert.deepEqual([(derived.frame.structuredContent.data as Receipt).$type, (derived.frame.structuredContent.data as Receipt).Value, 'ErrorMessage' in (derived.frame.structuredContent.data as Receipt)], ['StringResult', 'значение-службы', false], `${op.name}: hide скрывает корневой ErrorMessage, не Value`);
  }
});

test('Value допустимого наследника StringResult: ключ сеанса (в любом регистре и режиме, включая off) отвергается проверкой отражения (unsafe_output), без data; у подтверждённой записи (Result=0) исход executed_unreadable, у отказа — rejected; значение в stdout/stderr не выдаётся', async () => {
  for (const op of OPS) for (const mode of ['exact', 'substring', 'off']) for (const [result, outcome] of [[0, 'executed_unreadable'], [-1, 'rejected']]) {
    const typed = `<${op.name}Result xmlns:i="http://www.w3.org/2001/XMLSchema-instance" i:type="StringResult"><Result>${result}</Result><Value>${KEY.toUpperCase()}</Value></${op.name}Result>`;
    const { run, frame } = await callWithKey({ name: op.name, args: op.args, contents: typed, argv: [`--credential-reflection=${mode}`] });
    assert.deepEqual([frame.isError, errorOf(frame).code, errorOf(frame).outcome, 'data' in frame.structuredContent], [true, 'unsafe_output', outcome, false], `${op.name} ${mode} Result=${result}`);
    assertNoSecrets(run, [KEY], `${op.name} ${mode}`);
  }
});

// ───────────── и значимый исход: большой ErrorMessage ─────────────

test('(запись, часть 1): ErrorMessage, не помещающийся в кадр, опускается с service_message_omitted, а Result и исход сохраняются; граница по реальному кадру: ровно помещается (сообщение на месте) / на 1 байт меньше (опущено); подтверждённая запись с большим сообщением — успех без текста', async () => {
  for (const op of OPS) {
    const contents = stringResult(op.name, { result: -1, message: 'Z'.repeat(4000) });
    const whole = await callOnce({ name: op.name, args: op.args, contents });
    const size = frameBytesOf(whole.run);
    assert.equal((whole.frame.structuredContent.data as Receipt).ErrorMessage.length, 4000, op.name);
    assert.ok(size > 4096, `${op.name}: опорный кадр больше минимального предела`);
    const exact = await callOnce({ responseBudgetTest: true, name: op.name, args: op.args, contents, argv: [`--max-frame-bytes=${size}`] });
    assert.deepEqual([exact.frame.isError, 'ErrorMessage' in (exact.frame.structuredContent.data as Receipt), mcp(exact.frame).warnings], [true, true, undefined], `${op.name}: ровно помещается`);
    const less = await callOnce({ responseBudgetTest: true, name: op.name, args: op.args, contents, argv: [`--max-frame-bytes=${size - 1}`] });
    assert.deepEqual([less.frame.isError, mcp(less.frame).outcome, 'ErrorMessage' in (less.frame.structuredContent.data as Receipt), (less.frame.structuredContent.data as Receipt).Result, mcp(less.frame).warnings!.map((w) => w.code)], [true, 'rejected', false, -1, ['service_message_omitted']], `${op.name}: на 1 байт меньше`);
    assert.ok(frameBytesOf(less.run) <= size - 1, op.name);
    assert.equal(less.run.posts.length, 3, `${op.name}: отказ выдачи не повторяет вызов`);
    const confirmed = await callOnce({ responseBudgetTest: true, name: op.name, args: op.args, contents: okReceipt(op, { message: 'Z'.repeat(4000) }), argv: ['--max-frame-bytes=4096'] });
    assert.deepEqual([confirmed.frame.isError, (confirmed.frame.structuredContent.data as Receipt).Result, 'ErrorMessage' in (confirmed.frame.structuredContent.data as Receipt)], [undefined, 0, false], `${op.name}: подтверждённая запись с большим сообщением — успех без текста`);
  }
});

test('(запись, часть 2): допустимый производный StringResult с длинным Value (его опустить нельзя) на границе кадра: ровно помещается — выдан со всеми полями и $type; на 1 байт меньше — frame_limit с названием предела и измеренным размером, без data, без повтора, исход executed_unreadable при Result=0 и rejected при Result≠0', async () => {
  const derived = (name: string, result: number) => `<${name}Result xmlns:i="http://www.w3.org/2001/XMLSchema-instance" i:type="StringResult"><Result>${result}</Result><Value>${'Z'.repeat(2400)}</Value></${name}Result>`;
  for (const op of OPS) for (const [result, outcome] of [[0, 'executed_unreadable'], [-1, 'rejected']] as [number, string][]) {
    const contents = derived(op.name, result);
    const whole = await callOnce({ name: op.name, args: op.args, contents });
    const size = frameBytesOf(whole.run);
    assert.ok(size > 4096, `${op.name}: опорный кадр больше минимального предела (${size})`);
    assert.deepEqual([(whole.frame.structuredContent.data as Receipt).$type, (whole.frame.structuredContent.data as Receipt).Value.length, whole.frame.isError], ['StringResult', 2400, result === 0 ? undefined : true], `${op.name} Result=${result}: без предела выдан целиком`);
    const exact = await callOnce({ responseBudgetTest: true, name: op.name, args: op.args, contents, argv: [`--max-frame-bytes=${size}`] });
    assert.deepEqual([(exact.frame.structuredContent.data as Receipt).Value.length, (exact.frame.structuredContent.data as Receipt).Result], [2400, result], `${op.name} Result=${result}: ровно помещается`);
    const less = await callOnce({ responseBudgetTest: true, name: op.name, args: op.args, contents, argv: [`--max-frame-bytes=${size - 1}`] });
    const error = errorOf(less.frame);
    assert.deepEqual([less.frame.isError, error.code, error.phase, error.outcome, error.limit], [true, 'frame_limit', 'deliver', outcome, { name: 'max-frame-bytes', max: size - 1, actual: size }], `${op.name} Result=${result}: на 1 байт меньше`);
    assert.equal('data' in less.frame.structuredContent, false, `${op.name}: ни усечения, ни частичных данных`);
    assert.equal(less.run.posts.length, 3, `${op.name}: вход, метод, закрытие — запись не повторяется`);
  }
});

// ───────────── ─────────────

test('--max-soap-request — запрос метода каждой из четырёх операций короче минимального допустимого предела 1024 Б (граница по байту недостижима у этих операций: нет строкового поля); при пределе 1024 вызов проходит', async () => {
  for (const op of OPS) {
    const base = await callOnce({ name: op.name, args: op.args, contents: okReceipt(op) });
    assert.ok(base.run.posts[1]!.body.length < 1024, `${op.name}: запрос метода ${base.run.posts[1]!.body.length} Б`);   // `!`: у вызова три POST
    const atMinimum = await callOnce({ name: op.name, args: op.args, contents: okReceipt(op), argv: ['--max-soap-request=1024'] });
    assert.deepEqual([atMinimum.frame.isError, atMinimum.run.posts.length], [undefined, 3], op.name);
  }
});

test('--max-soap-response — ответ записи ровно в пределе выдаётся, на 1 байт больше — soap_response_limit с исходом unknown (запрос ушёл, квитанция не прочитана), без частичной выдачи; три POST (закрытие не пропускается)', async () => {
  for (const op of OPS) {
    const contents = stringResult(op.name, { result: -1, message: 'Z'.repeat(1500) });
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

test('--max-input-bytes — строка запроса ровно в пределе обрабатывается, на 1 байт больше отвергается как «Message too large» (код -32600) до сети, исхода инструмента нет (ноль POST); у команд оборудованию лишнее поле-наполнитель доводит строку до предела и не уходит службе', async () => {
  for (const op of OPS) {
    const filler = 'U'.repeat(1100);
    const line = (args: object) => Buffer.byteLength(JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: op.name, arguments: args } }), 'utf8');
    const small = line(op.args);
    assert.ok(small < 1024, `${op.name}: обычный вызов короче минимального предела`);
    const big = { ...op.args, наполнитель: filler };
    const exact = await callOnce({ name: op.name, args: big, replies: [], argv: [`--max-input-bytes=${line(big)}`] });
    assert.deepEqual([exact.frame.isError, errorOf(exact.frame).code, exact.run.posts.length], [true, 'invalid_arguments', 0], `${op.name}: строка ровно в пределе доходит до проверки аргументов`);
    const over = await callOnceRaw({ name: op.name, args: big, replies: [], argv: [`--max-input-bytes=${line(big) - 1}`] });
    assert.equal(over.run.frames.some((frame) => frame.error?.code === -32600 && frame.error.message === 'Message too large'), true, `${op.name}: −32600`);
    assert.equal(over.frame, undefined, `${op.name}: результата инструмента нет`);
    assert.deepEqual([over.run.counters.tcp, over.run.counters.posts], [0, 0], op.name);
  }
});

// ───────────── ссылка сеанса: один POST ─────────────

for (const version of ['1.1', '1.2'] as const) {
  test(`SOAP ${version}: sessionRef — ровно один POST метода с ключом сеанса на месте sessionID, внутренний вход и закрытие не вызываются, ключа в выдаче нет; четыре операции`, async () => {
    for (const op of OPS) {
      const kit = rig({ version, replies: [xmlReply(op.name, okReceipt(op), version)] });
      const result = await kit.run(entryOf(op.name), { ...op.args, sessionRef: kit.openRef() });
      assert.equal(result.isError, undefined, op.name);
      assert.equal(kit.calls.length, 1, `${op.name}: один POST`);
      assert.equal(new TextDecoder().decode(kit.calls[0]!.request.body), xmlRequest({ version, method: op.name, fields: [['sessionID', EXPLICIT_SESSION], ...op.fields] }), `${op.name}: тело`);
      assert.deepEqual(kit.calls.map((call) => call.options.phase), ['method']);
      // `as` (здесь и ниже у кадров rig): ветвь выдачи известна по сценарию — Present с квитанцией Receipt либо Failure
      assert.equal((result.structuredContent as { readonly mcp: Mcp }).mcp.close, undefined, 'внутреннего цикла не было — поля close нет');
      assert.ok(!JSON.stringify(result).includes(EXPLICIT_SESSION), 'ключ сеанса не выдаётся');
    }
  });
}

test('sessionRef: без квитанции и Fault — исход unknown после ровно одного POST, повторов нет, ключа в выдаче нет; отказ службы — rejected', async () => {
  for (const op of OPS) {
    const silent = rig({ replies: [xmlReply(op.name, '')] });
    const absent = await silent.run(entryOf(op.name), { ...op.args, sessionRef: silent.openRef() });
    assert.deepEqual([absent.isError, (absent.structuredContent as AbsentReceiptBranch).mcp.outcome, silent.calls.length], [true, 'unknown', 1], op.name);
    const broken = rig({ replies: [{ status: 500, body: fault({ text: FAULT_TEXT }), contentType: typeOf('1.1') }] });
    const failed = await broken.run(entryOf(op.name), { ...op.args, sessionRef: broken.openRef() });
    assert.deepEqual([failed.isError, (failed.structuredContent as Failure).error.code, (failed.structuredContent as Failure).error.outcome, broken.calls.length], [true, 'soap_fault', 'unknown', 1], op.name);
    assert.ok(!JSON.stringify(failed).includes(FAULT_TEXT) && !JSON.stringify(failed).includes(EXPLICIT_SESSION), op.name);
    const refusing = rig({ replies: [xmlReply(op.name, stringResult(op.name, { result: -3, message: 'нет прав' }))] });
    const refused = await refusing.run(entryOf(op.name), { ...op.args, sessionRef: refusing.openRef() });
    assert.deepEqual([refused.isError, (refused.structuredContent as ReceiptPresent).mcp.outcome, (refused.structuredContent as ReceiptPresent).data.Result, refusing.calls.length], [true, 'rejected', -3, 1], op.name);
  }
});

test('sessionRef: чужая (никогда не выдававшаяся) и просроченная ссылка — ref_invalid / ref_expired до сети с исходом not_sent, внутренний вход не подменяет ссылку; --internal-session=deny без ссылки — internal_session_denied (not_sent)', async () => {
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
    const refusedInternal = await denied.run(entry, op.args);
    assert.deepEqual([errorOf(refusedInternal).code, errorOf(refusedInternal).outcome, denied.calls.length], ['internal_session_denied', 'not_sent', 0], op.name);
  }
});
