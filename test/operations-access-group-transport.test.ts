// Группы доступа (S1-записи): отказы транспорта и службы, утечки, значимый исход, число запросов, ссылки сеанса и технические пределы восьми операций.
//  • SOAP Fault (обе версии), HTTP-статус без Fault, обрыв, таймаут метода у ЗАПИСИ — исход unknown (запрос мог дойти до службы), закрытие выполняется, метод отправлен один раз (0 повторов);
//    отказ внутреннего входа и отказ по пределам до сети — исход not_sent (метод не отправлен);
//  • ключ сеанса, имя и пароль в ErrorMessage и в Value (GuidResult) не выдаются; у подтверждённой записи небезопасная выдача — executed_unreadable, у отказа — rejected;
//  • (1) большой ErrorMessage не помещается в кадр — опускается с предупреждением, Result и исход сохраняются; (2) длинное Value допустимого производного StringResult у BaseResult-операций не опустить —
//    frame_limit с исходом executed_unreadable (Result=0) либо rejected, без data и без повтора (границу измеряет реальный кадр);: --max-soap-request / --max-soap-response / --max-input-bytes;
//  • ссылка сеанса `sessionRef` (настоящие модули ядра с Post-двойником): один POST с ключом на месте sessionID, чужая и просроченная ссылка — отказ до сети с исходом not_sent.
import assert from 'node:assert/strict';
import test from 'node:test';
import { CREDENTIALS, EXPLICIT_SESSION, KEYS, bodiesOf, callOnce as callOnceRaw, callOnceFrame as callOnce, closeReply, frameBytesOf, openReply, rig, stringResult, xmlReply } from './helpers/op-kit.ts';
import type { CallOnceOptions } from './helpers/op-kit.ts';
import { fault, request as xmlRequest } from './helpers/expected-xml.ts';
import type { FieldEntry } from './helpers/expected-xml.ts';
import type { FixtureRun } from './helpers/integ-run.ts';
import type { CycleFrame } from './helpers/op-cycles.ts';
import type { FixtureReply } from './helpers/soap-fixture.ts';
import type { JsonObject, SoapVersion } from '../contracts/kernel.d.mts';
import { REGISTRY } from '../src/registry.ts';

type Op = { readonly name: string; readonly args: JsonObject; readonly fields: readonly FieldEntry[]; readonly guid?: boolean };
/** Данные ответа записи (StringResult/BaseResult): поля, которые читают проверки; отсутствие поля проверяется через `in`. */
type StringReceipt = { readonly Result: number; readonly ErrorMessage: string; readonly Value: string; readonly $type: string };
/** Служебные сведения ответа: `close` в общем типе кадра не описан. */
type McpInfo = NonNullable<CycleFrame['structuredContent']['mcp']> & { readonly close?: string };

const G = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const SCHEDULE = G(0x51), GROUP = G(0xa1), SUB = G(0xb1);
const receipt = stringResult;
const guids = (name: string, list: readonly string[]): FieldEntry => [name, list.map((guid): FieldEntry => ['guid', guid])];
const OPS: readonly Op[] = [
  { name: 'CreateAccessGroup', args: { groupName: 'Склад', scheduleID: SCHEDULE, territories: [G(1)] }, fields: [['groupName', 'Склад'], ['scheduleID', SCHEDULE], guids('territories', [G(1)])], guid: true },
  { name: 'CreateTempAccessGroup', args: { scheduleID: SCHEDULE, territories: [G(1)] }, fields: [['scheduleID', SCHEDULE], guids('territories', [G(1)])], guid: true },
  { name: 'CreateVehicleAccessGroup', args: { groupName: 'Парковка', scheduleID: SCHEDULE, territories: [G(1)] }, fields: [['groupName', 'Парковка'], ['scheduleID', SCHEDULE], guids('territories', [G(1)])], guid: true },
  { name: 'CreateVehicleTempAccessGroup', args: { scheduleID: SCHEDULE, territories: [G(1)] }, fields: [['scheduleID', SCHEDULE], guids('territories', [G(1)])], guid: true },
  { name: 'AddSubAccessGroup', args: { accessGroupID: GROUP, scheduleID: SCHEDULE, territories: [G(3)] }, fields: [['accessGroupID', GROUP], ['scheduleID', SCHEDULE], guids('territories', [G(3)])], guid: true },
  { name: 'DeleteAccessGroup', args: { accessGroupID: GROUP }, fields: [['accessGroupID', GROUP]] },
  { name: 'DeleteSubAccessGroup', args: { accessGroupID: GROUP, subGroupID: SUB }, fields: [['accessGroupID', GROUP], ['subGroupID', SUB]] },
  { name: 'SetInheritedAccessGroups', args: { accessGroupID: GROUP, inheritedGroups: [G(7), G(8)] }, fields: [['accessGroupID', GROUP], guids('inheritedGroups', [G(7), G(8)])] },
];
const withValue = (op: Op, extra: { readonly message?: string } = {}) => ({ result: 0, ...(op.guid ? { value: G(0xe1) } : {}), ...extra });
const okReceipt = (op: Op, extra?: { readonly message?: string }) => receipt(op.name, withValue(op, extra));
const FAULT_TEXT = 'SYNTH-FAULT-TEXT';
const methodPosts = (run: FixtureRun, name: string) => bodiesOf(run).filter((body) => body.includes(`<${name} xmlns=`));
const errorOf = (frame: CycleFrame) => frame.structuredContent.error!;   // `!`: вызывается только там, где по замыслу теста ответ — отказ ядра
const mcp = (frame: CycleFrame) => frame.structuredContent.mcp as McpInfo;   // `as`: служебные сведения ответа дополняются полем close
const typeOf = (version: SoapVersion) => (version === '1.1' ? 'text/xml; charset=utf-8' : 'application/soap+xml; charset=utf-8');

// ───────────── значимый исход ─────────────

for (const version of ['1.1', '1.2'] as const) {
  test(`SOAP ${version}: Fault метода (HTTP 500), HTTP 503 без Fault, обрыв после отправки — soap_fault / http_status / transport_failed, исход записи unknown, закрытие выполнено, метод отправлен один раз, текст Fault и ключ не выдаются`, async () => {
    const cases: readonly (readonly [FixtureReply, string])[] = [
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

test('отказ внутреннего входа (Fault на OpenSession): метод записи НЕ отправляется — исход not_sent, закрытия нет (ключа нет), код soap_fault в фазе open; ровно один POST', async () => {
  for (const op of OPS) {
    const { run, frame } = await callOnce({ name: op.name, args: op.args, replies: [{ status: 500, body: fault({ text: FAULT_TEXT }), contentType: 'text/xml; charset=utf-8' }] });
    assert.deepEqual([frame.isError, errorOf(frame).code, errorOf(frame).phase, errorOf(frame).outcome], [true, 'soap_fault', 'open', 'not_sent'], op.name);
    assert.deepEqual([run.posts.length, methodPosts(run, op.name).length], [1, 0], `${op.name}: после отказа входа ничего не отправляется`);
  }
});

test('неподтверждённое закрытие (Fault на CloseSession) не подменяет подтверждённую квитанцию записи: Result=0 выдан, mcp.close = unconfirmed; отказ службы остаётся rejected', async () => {
  for (const op of OPS) {
    const closeFault = { status: 500, body: fault({ text: FAULT_TEXT }), contentType: 'text/xml; charset=utf-8' };
    const done = await callOnce({ name: op.name, args: op.args, replies: [openReply('1.1'), xmlReply(op.name, okReceipt(op)), closeFault] });
    assert.deepEqual([done.frame.isError, mcp(done.frame).close, 'data' in done.frame.structuredContent], [undefined, 'unconfirmed', true], op.name);
    const refused = await callOnce({ name: op.name, args: op.args, replies: [openReply('1.1'), xmlReply(op.name, receipt(op.name, { result: -1, ...(op.guid ? { value: G(0) } : {}) })), closeFault] });
    assert.deepEqual([refused.frame.isError, mcp(refused.frame).outcome, mcp(refused.frame).close], [true, 'rejected', 'unconfirmed'], op.name);
  }
});

// ───────────── ─────────────

// Ключ сеанса с буквами a–f: верхний регистр отличается от нижнего (у ключа из одних цифр toUpperCase() ничего бы не менял).
const KEY = 'abcdef12-abcd-4abc-8abc-abcdef123456';
const callWithKey = (options: CallOnceOptions) => callOnce({ key: KEY, ...options });
const SECRETS = () => [KEY, CREDENTIALS.password, CREDENTIALS.username];
/** Ни один из синтетических секретов не встречается ОДНОВРЕМЕННО ни в stdout, ни в stderr (регистр ключа не важен). */
const assertNoSecrets = (run: FixtureRun, secrets: readonly string[], text: string) => {
  for (const secret of secrets) for (const [stream, out] of [['stdout', run.stdout], ['stderr', run.stderr]] as const) assert.ok(!out.toLowerCase().includes(secret.toLowerCase()), `${text}: ${stream} содержит секрет`);
};
const refusedWith = (op: Op, message: string, argv: readonly string[] = []) => callWithKey({ name: op.name, args: op.args, argv, contents: receipt(op.name, { result: -1, message, ...(op.guid ? { value: G(0) } : {}) }) });
// `as`: data ответа — запись StringResult/BaseResult; `!`: у ответа отказа с подтверждённым исходом предупреждения есть
const omitted = (frame: CycleFrame) => [frame.isError, mcp(frame).outcome, mcp(frame).warnings!.map((w) => w.code), (frame.structuredContent.data as StringReceipt).Result, 'ErrorMessage' in (frame.structuredContent.data as StringReceipt)];

test('(режим по умолчанию exact): ErrorMessage, равный ключу сеанса (в любом регистре), паролю или имени оператора ЦЕЛИКОМ, либо длиннее 4096 Б, опускается с предупреждением service_message_omitted — Result и исход rejected сохраняются, все секреты отсутствуют в stdout И stderr; обычный текст не блокируется', async () => {
  for (const op of OPS) {
    for (const message of [KEY, KEY.toUpperCase(), CREDENTIALS.password, CREDENTIALS.username, 'я'.repeat(5000)]) {
      const { run, frame } = await refusedWith(op, message);
      assert.deepEqual(omitted(frame), [true, 'rejected', ['service_message_omitted'], -1, false], `${op.name}: ${message.slice(0, 20)}`);
      assertNoSecrets(run, SECRETS(), `${op.name}: ${message.slice(0, 20)}`);
    }
    const legit = await refusedWith(op, 'Нет прав на изменение');
    assert.equal((legit.frame.structuredContent.data as StringReceipt).ErrorMessage, 'Нет прав на изменение', `${op.name}: обычный текст не блокируется`);
  }
});

test('КЛЮЧ сеанса внутри фразы (в любом регистре) опускается в любом режиме credential-reflection (exact, substring, off) — ключи проверяются всегда', async () => {
  for (const op of OPS) for (const mode of ['exact', 'substring', 'off'] as const) for (const key of [KEY, KEY.toUpperCase()]) {
    const { run, frame } = await refusedWith(op, `ошибка ${key} в тексте`, [`--credential-reflection=${mode}`]);
    assert.deepEqual(omitted(frame), [true, 'rejected', ['service_message_omitted'], -1, false], `${op.name} ${mode}`);
    assertNoSecrets(run, [KEY], `${op.name} ${mode}`);
  }
});

test('пароль и имя оператора ВНУТРИ фразы — в режиме exact (по умолчанию) фраза выдаётся как пришла (проверяется только совпадение целиком); в режиме substring фраза опускается с предупреждением; в режиме off совпадение целиком тоже не проверяется (ключ сеанса — по-прежнему), при substring секрет не попадает ни в stdout, ни в stderr', async () => {
  for (const op of OPS) for (const secret of [CREDENTIALS.password, CREDENTIALS.username]) {
    const phrase = `ошибка ${secret} в тексте`;
    const exact = await refusedWith(op, phrase);
    assert.equal((exact.frame.structuredContent.data as StringReceipt).ErrorMessage, phrase, `${op.name}: exact — вхождение не блокируется (граница режима)`);
    const substring = await refusedWith(op, phrase, ['--credential-reflection=substring']);
    assert.deepEqual(omitted(substring.frame), [true, 'rejected', ['service_message_omitted'], -1, false], `${op.name}: substring`);
    assertNoSecrets(substring.run, SECRETS(), `${op.name}: substring`);
    const off = await refusedWith(op, secret, ['--credential-reflection=off']);
    assert.equal((off.frame.structuredContent.data as StringReceipt).ErrorMessage, secret, `${op.name}: off — совпадение целиком не проверяется`);
    const legit = await refusedWith(op, 'Нет прав на изменение', ['--credential-reflection=substring']);
    assert.equal((legit.frame.structuredContent.data as StringReceipt).ErrorMessage, 'Нет прав на изменение', `${op.name}: substring не блокирует обычный текст`);
  }
});

test('Value у GuidResult — ключ сеанса отвергается как unsafe_output в любом режиме (в том числе при off); пароль в Value не GUID по шаблону XSD и отвергается как xml_invalid раньше проверки отражения; секреты отсутствуют в stdout и stderr', async () => {
  for (const op of OPS.filter((item) => item.guid)) {
    for (const mode of ['exact', 'substring', 'off'] as const) {
      const key = await callWithKey({ name: op.name, args: op.args, argv: [`--credential-reflection=${mode}`], contents: receipt(op.name, { result: 0, value: KEY }) });
      assert.deepEqual([key.frame.isError, errorOf(key.frame).code, errorOf(key.frame).outcome], [true, 'unsafe_output', 'executed_unreadable'], `${op.name} ${mode}: ключ в Value`);
      assertNoSecrets(key.run, SECRETS(), `${op.name} ${mode}: ключ в Value`);
      const pass = await callWithKey({ name: op.name, args: op.args, argv: [`--credential-reflection=${mode}`], contents: receipt(op.name, { result: 0, value: CREDENTIALS.password }) });
      assert.deepEqual([pass.frame.isError, errorOf(pass.frame).code], [true, 'xml_invalid'], `${op.name} ${mode}: пароль не является GUID — ответ невалиден раньше проверки отражения`);
      assertNoSecrets(pass.run, SECRETS(), `${op.name} ${mode}: пароль в Value`);
    }
  }
});

test('--service-messages=hide (полное исключение служебного текста): у записей ErrorMessage не выдаётся (остаётся код), исход и Result сохраняются; фраза с паролем, именем и ключом внутри текста не попадает в stdout и stderr даже в режиме exact', async () => {
  for (const op of OPS) {
    const { frame } = await callWithKey({ name: op.name, args: op.args, contents: receipt(op.name, { result: -2, message: 'обычный текст', ...(op.guid ? { value: G(0) } : {}) }), argv: ['--service-messages=hide'] });
    assert.deepEqual([frame.isError, mcp(frame).outcome, (frame.structuredContent.data as StringReceipt).Result, 'ErrorMessage' in (frame.structuredContent.data as StringReceipt)], [true, 'rejected', -2, false], op.name);
    const phrase = `ошибка ${CREDENTIALS.password} и ${CREDENTIALS.username} и ${KEY} в тексте`;
    const hidden = await refusedWith(op, phrase, ['--service-messages=hide']);
    assert.deepEqual([(hidden.frame.structuredContent.data as StringReceipt).Result, 'ErrorMessage' in (hidden.frame.structuredContent.data as StringReceipt)], [-1, false], op.name);
    assertNoSecrets(hidden.run, SECRETS(), `${op.name}: hide`);
  }
});

test('Value у GuidResult: ключ сеанса (в том числе в верхнем регистре) в Value отвергается проверкой отражения (unsafe_output), без data и без значения в stdout/stderr; у подтверждённой записи (Result=0) исход executed_unreadable, у отказа (Result=-1) — rejected', async () => {
  for (const op of OPS.filter((item) => item.guid)) {
    for (const marker of [KEY, KEY.toUpperCase()]) {
      for (const [result, outcome] of [[0, 'executed_unreadable'], [-1, 'rejected']] as const) {
        const { run, frame } = await callWithKey({ name: op.name, args: op.args, contents: receipt(op.name, { result, value: marker }) });
        assert.deepEqual([frame.isError, errorOf(frame).code, errorOf(frame).outcome, 'data' in frame.structuredContent], [true, 'unsafe_output', outcome, false], `${op.name} Result=${result}`);
        assert.ok(!run.stdout.toLowerCase().includes(KEY) && !run.stderr.toLowerCase().includes(KEY), 'ключ не выдаётся');
      }
    }
    const legit = await callWithKey({ name: op.name, args: op.args, contents: receipt(op.name, { result: 0, value: G(0xbeef) }) });
    assert.equal(legit.frame.isError, undefined, `${op.name}: обычный GUID не блокируется`);
  }
});

// ───────────── и значимый исход: большой ErrorMessage ─────────────

test('(запись, часть 1): ErrorMessage, не помещающийся в кадр, опускается с предупреждением service_message_omitted, а Result, Value и исход сохраняются; граница — по реальному кадру: ровно помещается (сообщение на месте) / на 1 байт меньше (опущено). Это НЕ потеря результата: потерю подтверждённого результата (frame_limit) закрепляет часть 2 ниже', async () => {
  for (const op of OPS) {
    const contents = receipt(op.name, { result: -1, message: 'Z'.repeat(4000), ...(op.guid ? { value: G(0) } : {}) });
    const whole = await callOnce({ name: op.name, args: op.args, contents });
    const size = frameBytesOf(whole.run);
    assert.equal((whole.frame.structuredContent.data as StringReceipt).ErrorMessage.length, 4000, op.name);
    assert.ok(size > 4096, `${op.name}: опорный кадр больше минимального предела`);
    const exact = await callOnce({ responseBudgetTest: true, name: op.name, args: op.args, contents, argv: [`--max-frame-bytes=${size}`] });
    assert.deepEqual([exact.frame.isError, 'ErrorMessage' in (exact.frame.structuredContent.data as StringReceipt), mcp(exact.frame).warnings], [true, true, undefined], `${op.name}: ровно помещается`);
    const less = await callOnce({ responseBudgetTest: true, name: op.name, args: op.args, contents, argv: [`--max-frame-bytes=${size - 1}`] });
    assert.deepEqual([less.frame.isError, mcp(less.frame).outcome, 'ErrorMessage' in (less.frame.structuredContent.data as StringReceipt), (less.frame.structuredContent.data as StringReceipt).Result, mcp(less.frame).warnings!.map((w) => w.code)], [true, 'rejected', false, -1, ['service_message_omitted']], `${op.name}: на 1 байт меньше`);
    assert.ok(frameBytesOf(less.run) <= size - 1, op.name);
    assert.equal(less.run.posts.length, 3, `${op.name}: отказ выдачи не повторяет вызов`);
    const confirmed = await callOnce({ responseBudgetTest: true, name: op.name, args: op.args, contents: okReceipt(op, { message: 'Z'.repeat(4000) }), argv: ['--max-frame-bytes=4096'] });
    assert.deepEqual([confirmed.frame.isError, (confirmed.frame.structuredContent.data as StringReceipt).Result, 'ErrorMessage' in (confirmed.frame.structuredContent.data as StringReceipt)], [undefined, 0, false], `${op.name}: подтверждённая запись с большим сообщением — успех без текста`);
  }
});

test('(запись, часть 2): у трёх операций с объявленным BaseResult (DeleteAccessGroup, DeleteSubAccessGroup, SetInheritedAccessGroups) допустимый производный StringResult с длинным Value (не ErrorMessage — его опустить нельзя) на границе кадра: ровно помещается — выдан со всеми полями и $type; на 1 байт меньше — frame_limit с названием предела и измеренным размером, без data, без повтора, исход executed_unreadable при Result=0 и rejected при Result≠0', async () => {
  const XSI_NS = 'xmlns:i="http://www.w3.org/2001/XMLSchema-instance"';
  const derived = (name: string, result: number) => `<${name}Result ${XSI_NS} i:type="StringResult">${`<Result>${result}</Result>`}<Value>${'Z'.repeat(2400)}</Value></${name}Result>`;
  for (const op of OPS.filter((item) => !item.guid)) {
    for (const [result, outcome] of [[0, 'executed_unreadable'], [-1, 'rejected']] as const) {
      const contents = derived(op.name, result);
      const whole = await callOnce({ name: op.name, args: op.args, contents });
      const size = frameBytesOf(whole.run);
      assert.ok(size > 4096, `${op.name}: опорный кадр больше минимального предела (${size})`);
      assert.deepEqual([(whole.frame.structuredContent.data as StringReceipt).$type, (whole.frame.structuredContent.data as StringReceipt).Value.length, whole.frame.isError], ['StringResult', 2400, result === 0 ? undefined : true], `${op.name} Result=${result}: без предела выдан целиком`);
      const exact = await callOnce({ responseBudgetTest: true, name: op.name, args: op.args, contents, argv: [`--max-frame-bytes=${size}`] });
      assert.deepEqual([(exact.frame.structuredContent.data as StringReceipt).Value.length, (exact.frame.structuredContent.data as StringReceipt).Result], [2400, result], `${op.name} Result=${result}: ровно помещается`);
      const less = await callOnce({ responseBudgetTest: true, name: op.name, args: op.args, contents, argv: [`--max-frame-bytes=${size - 1}`] });
      const error = errorOf(less.frame);
      assert.deepEqual([less.frame.isError, error.code, error.phase, error.outcome, error.limit], [true, 'frame_limit', 'deliver', outcome, { name: 'max-frame-bytes', max: size - 1, actual: size }], `${op.name} Result=${result}: на 1 байт меньше`);
      assert.equal('data' in less.frame.structuredContent, false, `${op.name}: ни усечения, ни частичных данных`);
      assert.equal(less.run.posts.length, 3, `${op.name}: вход, метод, закрытие — запись не повторяется`);
    }
  }
});

// ───────────── ─────────────

test('--max-soap-request — запрос метода записи ровно в пределе проходит, на 1 байт больше отвергается ДО сети (soap_request_limit, исход not_sent, ноль POST и TCP); массив territories на 300 GUID и groupName', async () => {
  const territories = Array.from({ length: 300 }, (_, i) => G(i));
  for (const [name, args, guid] of [['CreateAccessGroup', { scheduleID: SCHEDULE, groupName: 'N'.repeat(1000), territories }, true], ['SetInheritedAccessGroups', { accessGroupID: GROUP, inheritedGroups: territories }, false]] as const) {
    const contents = receipt(name, { result: 0, ...(guid ? { value: G(1) } : {}) });
    const base = await callOnce({ name, args, contents });
    const size = base.run.posts[1]!.body.length;   // `!`: внутренний цикл S1 — три POST, метод вторым
    assert.ok(size >= 1024, 'опорный запрос не меньше минимального предела');
    const exact = await callOnce({ name, args, contents, argv: [`--max-soap-request=${size}`] });
    assert.equal(exact.run.posts.length, 3, `${name}: ровно в пределе`);
    const over = await callOnce({ name, args, contents, argv: [`--max-soap-request=${size - 1}`] });
    const error = errorOf(over.frame);
    assert.deepEqual([over.frame.isError, error.code, error.outcome, error.limit!.name, error.limit!.max], [true, 'soap_request_limit', 'not_sent', 'max-soap-request', size - 1]);
    assert.deepEqual([over.run.counters.tcp, over.run.counters.posts], [0, 0], `${name}: отказ до обращения к службе`);
  }
});

test('--max-soap-response — ответ записи ровно в пределе выдаётся, на 1 байт больше — soap_response_limit с исходом unknown (запрос ушёл, квитанция не прочитана), без частичной выдачи; три POST (закрытие не пропускается)', async () => {
  for (const op of OPS) {
    const contents = receipt(op.name, { result: -1, message: 'Z'.repeat(1500), ...(op.guid ? { value: G(0) } : {}) });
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

test('--max-input-bytes — строка запроса записи ровно в пределе обрабатывается, на 1 байт больше отвергается как «Message too large» (код -32600) до сети (ноль POST)', async () => {
  const args = { scheduleID: SCHEDULE, groupName: 'U'.repeat(1100) };
  const line = Buffer.byteLength(JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'CreateAccessGroup', arguments: args } }), 'utf8');
  const contents = receipt('CreateAccessGroup', { result: 0, value: G(1) });
  const exact = await callOnce({ name: 'CreateAccessGroup', args, contents, argv: [`--max-input-bytes=${line}`] });
  assert.deepEqual([exact.frame.isError, exact.run.posts.length], [undefined, 3]);
  const over = await callOnceRaw({ name: 'CreateAccessGroup', args, contents, argv: [`--max-input-bytes=${line - 1}`] });
  assert.equal(over.run.frames.some((frame) => frame.error?.code === -32600 && frame.error.message === 'Message too large'), true);
  assert.deepEqual([over.run.counters.tcp, over.run.counters.posts], [0, 0]);
});

// ───────────── ссылка сеанса: один POST ─────────────

// `!` (find…operation): имя операции взято из реестра, у записи есть operation
for (const version of ['1.1', '1.2'] as const) {
  test(`SOAP ${version}: sessionRef — ровно один POST метода с ключом сеанса на месте sessionID, внутренний вход и закрытие не вызываются, ключ в выдаче нет; восемь записей`, async () => {
    for (const op of OPS) {
      const kit = rig({ version, replies: [xmlReply(op.name, okReceipt(op), version)] });
      const result: CycleFrame = await kit.run(REGISTRY.find((entry) => entry.name === op.name)!.operation!, { ...op.args, sessionRef: kit.openRef() });
      assert.equal(result.isError, undefined, op.name);
      assert.equal(kit.calls.length, 1, `${op.name}: один POST`);
      assert.equal(new TextDecoder().decode(kit.calls[0]!.request.body), xmlRequest({ version, method: op.name, fields: [['sessionID', EXPLICIT_SESSION], ...op.fields] }), `${op.name}: тело`);   // `!`: один POST проверен строкой выше
      assert.deepEqual(kit.calls.map((call) => call.options.phase), ['method']);
      assert.equal((result.structuredContent.mcp as McpInfo).close, undefined, 'внутреннего цикла не было — поля close нет');
      assert.ok(!JSON.stringify(result).includes(EXPLICIT_SESSION), 'ключ сеанса не выдаётся');
    }
  });
}

test('sessionRef: без квитанции (ответ без …Result) и Fault — исход unknown после ровно одного POST; повторов нет; ключ в выдаче нет', async () => {
  for (const op of OPS) {
    const silent = rig({ replies: [xmlReply(op.name, '')] });
    const absent: CycleFrame = await silent.run(REGISTRY.find((entry) => entry.name === op.name)!.operation!, { ...op.args, sessionRef: silent.openRef() });
    assert.deepEqual([absent.isError, absent.structuredContent.mcp!.outcome, silent.calls.length], [true, 'unknown', 1], op.name);
    const broken = rig({ replies: [{ status: 500, body: fault({ text: FAULT_TEXT }), contentType: 'text/xml; charset=utf-8' }] });
    const failed: CycleFrame = await broken.run(REGISTRY.find((entry) => entry.name === op.name)!.operation!, { ...op.args, sessionRef: broken.openRef() });
    assert.deepEqual([failed.isError, failed.structuredContent.error!.code, failed.structuredContent.error!.outcome, broken.calls.length], [true, 'soap_fault', 'unknown', 1], op.name);
    assert.ok(!JSON.stringify(failed).includes(FAULT_TEXT) && !JSON.stringify(failed).includes(EXPLICIT_SESSION), op.name);
  }
});

test('sessionRef: чужая (никогда не выдававшаяся) и просроченная ссылка — ref_invalid / ref_expired до сети с исходом not_sent, внутренний вход не подменяет ссылку; --internal-session=deny без ссылки — internal_session_denied (not_sent)', async () => {
  for (const op of OPS) {
    const entry = REGISTRY.find((item) => item.name === op.name)!.operation!;
    const kit = rig({ replies: [xmlReply(op.name, '')] });
    const foreign: CycleFrame = await kit.run(entry, { ...op.args, sessionRef: 'ref_чужая' });
    assert.deepEqual([foreign.isError, errorOf(foreign).code, errorOf(foreign).outcome, errorOf(foreign).closeState], [true, 'ref_invalid', 'not_sent', 'not_attempted'], op.name);
    const live = kit.openRef();
    kit.clock.advance(kit.budgets['ref-ttl'] * 1000 + 1);
    const expired: CycleFrame = await kit.run(entry, { ...op.args, sessionRef: live });
    assert.deepEqual([errorOf(expired).code, errorOf(expired).outcome], ['ref_expired', 'not_sent'], op.name);
    assert.equal(kit.calls.length, 0, `${op.name}: ни одного POST (в том числе внутреннего входа)`);
    const denied = rig({ internalSession: 'deny', replies: [] });
    const refused: CycleFrame = await denied.run(entry, op.args);
    assert.deepEqual([errorOf(refused).code, errorOf(refused).outcome, denied.calls.length], ['internal_session_denied', 'not_sent', 0], op.name);
  }
});
