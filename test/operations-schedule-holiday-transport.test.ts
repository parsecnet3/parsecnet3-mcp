// Расписания и праздники (S1-записи): отказы транспорта и службы, утечки, значимый исход, число запросов, ссылки сеанса и технические пределы восьми операций.
//  • SOAP Fault (обе версии), HTTP-статус без Fault, обрыв, таймаут метода у ЗАПИСИ — исход unknown (запрос мог дойти до службы), закрытие выполняется, метод отправлен один раз (0 повторов);
//    отказ внутреннего входа и отказ по пределам до сети — исход not_sent (метод не отправлен);
//  • ключ сеанса, имя и пароль в ErrorMessage и в Value (GuidResult) не выдаются; у подтверждённой записи небезопасная выдача — executed_unreadable, у отказа — rejected;
//  • (1) большой ErrorMessage не помещается в кадр — опускается с предупреждением, Result и исход сохраняются; (2) длинное Value допустимого производного StringResult у BaseResult-операций не опустить —
//    frame_limit с исходом executed_unreadable (Result=0) либо rejected, без data и без повтора (границу измеряет реальный кадр);: --max-soap-request / --max-soap-response / --max-input-bytes,
//    длинные входные массивы (даты, праздники) не усекаются и не дробятся;
//  • ссылка сеанса `sessionRef` (настоящие модули ядра с Post-двойником): один POST с ключом на месте sessionID, чужая и просроченная ссылка — отказ до сети с исходом not_sent.
import assert from 'node:assert/strict';
import test from 'node:test';
import type { AbsentReceiptBranch, Failure, JsonObject, Present, SoapVersion, Warning } from '../contracts/kernel.d.mts';
import { CREDENTIALS, EXPLICIT_SESSION, KEYS, bodiesOf, callOnce as callOnceRaw, callOnceFrame as callOnce, closeReply, frameBytesOf, openReply, rig, stringResult, xmlReply } from './helpers/op-kit.ts';
import type { CallOnceOptions } from './helpers/op-kit.ts';
import type { CycleFrame } from './helpers/op-cycles.ts';
import type { FixtureRun, KernelRun } from './helpers/integ-run.ts';
import type { FixtureReply } from './helpers/soap-fixture.ts';
import { fault } from './helpers/expected-xml.ts';
import { L, daysNode, holidaysNode, datesNode, methodBody, scheduleNode } from './helpers/schedule-xml.ts';
import type { ScheduleNode } from './helpers/schedule-xml.ts';
import { REGISTRY } from '../src/registry.ts';

const g = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const SID = g(0xa1);
const receipt = stringResult;
const ACCESS = { ID: SID, NAME: 'Офис', IS_WEEK: true, HOLIDAYS_ACTION: 0 };
const DAY = { DATE: '2026-01-05T00:00:00', INDEX: 1, INTERVALS: [{ START: '2026-01-05T09:00:00', END: '2026-01-05T18:00:00' }] };
const FIX = { DATE: '2026-01-06T00:00:00', INDEX: 0, ACTION: 1 };
const HOLIDAYS = [{ NAME: 'Новый год', MONTH: 1, DAY: 1 }];
type Op = { name: string; args: JsonObject; nodes: readonly ScheduleNode[]; guid?: true };
/** Форма StringResult в выдаче (`data` приводится к ней через `as`: схема ответа записи известна, общий тип Json её не раскрывает); поля, отсутствие которых проверяют, необязательны. */
type StringReceipt = { readonly $type: string; readonly Result: number; readonly ErrorMessage?: string; readonly Value?: string };
type Mcp = { readonly outcome?: string; readonly close?: string; readonly warnings?: readonly Warning[] };
const OPS: readonly Op[] = [
  { name: 'CreateAccessSchedule', args: { schedule: ACCESS, days: [DAY] }, nodes: [scheduleNode('schedule', ACCESS), daysNode('days', 'ScheduleDay', [DAY])], guid: true },
  { name: 'SaveSchedule', args: { schedule: { $type: 'AccessSchedule', ...ACCESS } }, nodes: [scheduleNode('schedule', { $type: 'AccessSchedule', ...ACCESS })] },
  { name: 'SetScheduleDays', args: { scheduleID: SID, days: [DAY] }, nodes: [L('scheduleID', SID), daysNode('days', 'ScheduleDay', [DAY])] },
  { name: 'SetScheduleFix', args: { scheduleID: SID, fixes: [FIX] }, nodes: [L('scheduleID', SID), daysNode('fixes', 'ScheduleFix', [FIX])] },
  { name: 'DeleteSchedule', args: { scheduleID: SID }, nodes: [L('scheduleID', SID)] },
  { name: 'DeleteScheduleDays', args: { scheduleID: SID, days: ['2026-01-05T00:00:00'] }, nodes: [L('scheduleID', SID), datesNode(['2026-01-05T00:00:00'])] },
  { name: 'SetHolidays', args: { holidays: HOLIDAYS }, nodes: [holidaysNode('holidays', HOLIDAYS)] },
  { name: 'DeleteHolidays', args: { holidays: HOLIDAYS }, nodes: [holidaysNode('holidays', HOLIDAYS)] },
];
const withValue = (op: Op, extra: { message?: string | undefined } = {}) => ({ result: 0, ...(op.guid ? { value: g(0xe1) } : {}), ...extra });
const okReceipt = (op: Op, extra?: { message?: string | undefined }) => receipt(op.name, withValue(op, extra));
const FAULT_TEXT = 'SYNTH-FAULT-TEXT';
const methodPosts = (run: FixtureRun, name: string) => bodiesOf(run).filter((body) => body.includes(`<${name} xmlns=`));
// `as`: у отказа в `structuredContent` есть `error` (ветвь Failure), у выдачи с данными — `mcp`; проверки ниже читают именно эти поля, а нет поля — TypeError, как и раньше.
const errorOf = (frame: { readonly structuredContent: object }) => (frame.structuredContent as Failure).error;
const mcp = (frame: CycleFrame) => frame.structuredContent.mcp as Mcp;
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
    assert.deepEqual([frame.isError, error.code, error.phase, error.outcome], [true, 'transport_timeout', 'method', 'unknown'], op.name);
    // Подтверждение закрытия зависит от времени ответа макета (при полной загрузке процессоров бывает unconfirmed); закрытие ОТПРАВЛЕНО в обоих случаях — три POST.
    assert.ok(['closed', 'unconfirmed'].includes(error.closeState), `${op.name}: closeState ${error.closeState}`);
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
    const refused = await callOnce({ name: op.name, args: op.args, replies: [openReply('1.1'), xmlReply(op.name, receipt(op.name, { result: -1, ...(op.guid ? { value: g(0) } : {}) })), closeFault] });
    assert.deepEqual([refused.frame.isError, mcp(refused.frame).outcome, mcp(refused.frame).close], [true, 'rejected', 'unconfirmed'], op.name);
  }
});

// ───────────── ─────────────

// Ключ сеанса с буквами a–f: верхний регистр отличается от нижнего (у ключа из одних цифр toUpperCase() ничего бы не менял).
const KEY = 'abcdef12-abcd-4abc-8abc-abcdef123456';
const callWithKey = (options: CallOnceOptions) => callOnce({ key: KEY, ...options });
const SECRETS = () => [KEY, CREDENTIALS.password, CREDENTIALS.username];
/** Ни один из синтетических секретов не встречается ОДНОВРЕМЕННО ни в stdout, ни в stderr (регистр ключа не важен). */
const assertNoSecrets = (run: KernelRun, secrets: readonly string[], text: string) => {
  for (const secret of secrets) for (const [stream, out] of [['stdout', run.stdout], ['stderr', run.stderr]] as const) assert.ok(!out.toLowerCase().includes(secret.toLowerCase()), `${text}: ${stream} содержит секрет`);
};
const refusedWith = (op: Op, message: string, argv: readonly string[] = []) => callWithKey({ name: op.name, args: op.args, argv, contents: receipt(op.name, { result: -1, message, ...(op.guid ? { value: g(0) } : {}) }) });
// `as`: `data` ответа записи — StringResult (форма StringReceipt); `!` у warnings: предупреждение у опущенного сообщения есть, иначе TypeError, как и раньше.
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
  for (const op of OPS) for (const mode of ['exact', 'substring', 'off']) for (const key of [KEY, KEY.toUpperCase()]) {
    const { run, frame } = await refusedWith(op, `ошибка ${key} в тексте`, [`--credential-reflection=${mode}`]);
    assert.deepEqual(omitted(frame), [true, 'rejected', ['service_message_omitted'], -1, false], `${op.name} ${mode}`);
    assertNoSecrets(run, [KEY], `${op.name} ${mode}`);
  }
});

test('пароль и имя оператора ВНУТРИ фразы — в режиме exact (по умолчанию) фраза выдаётся как пришла; в режиме substring фраза опускается с предупреждением и секреты не попадают ни в stdout, ни в stderr; в режиме off совпадение целиком не проверяется', async () => {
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

test('Value у GuidResult (CreateAccessSchedule) — ключ сеанса отвергается как unsafe_output в любом режиме (в том числе при off); пароль в Value не GUID по шаблону XSD и отвергается как xml_invalid раньше проверки отражения; у подтверждённой записи исход executed_unreadable, у отказа — rejected; секреты не выдаются', async () => {
  const op = OPS[0]!;   // `!`: первый элемент таблицы OPS
  for (const mode of ['exact', 'substring', 'off']) {
    const key = await callWithKey({ name: op.name, args: op.args, argv: [`--credential-reflection=${mode}`], contents: receipt(op.name, { result: 0, value: KEY }) });
    assert.deepEqual([key.frame.isError, errorOf(key.frame).code, errorOf(key.frame).outcome], [true, 'unsafe_output', 'executed_unreadable'], `${mode}: ключ в Value`);
    assertNoSecrets(key.run, SECRETS(), `${mode}: ключ в Value`);
    const pass = await callWithKey({ name: op.name, args: op.args, argv: [`--credential-reflection=${mode}`], contents: receipt(op.name, { result: 0, value: CREDENTIALS.password }) });
    assert.deepEqual([pass.frame.isError, errorOf(pass.frame).code], [true, 'xml_invalid'], `${mode}: пароль не является GUID — ответ невалиден раньше проверки отражения`);
    assertNoSecrets(pass.run, SECRETS(), `${mode}: пароль в Value`);
  }
  for (const marker of [KEY, KEY.toUpperCase()]) for (const [result, outcome] of [[0, 'executed_unreadable'], [-1, 'rejected']] as const) {
    const { run, frame } = await callWithKey({ name: op.name, args: op.args, contents: receipt(op.name, { result, value: marker }) });
    assert.deepEqual([frame.isError, errorOf(frame).code, errorOf(frame).outcome, 'data' in frame.structuredContent], [true, 'unsafe_output', outcome, false], `Result=${result}`);
    assertNoSecrets(run, [KEY], `Result=${result}`);
  }
  const legit = await callWithKey({ name: op.name, args: op.args, contents: receipt(op.name, { result: 0, value: g(0xbeef) }) });
  assert.equal(legit.frame.isError, undefined, 'обычный GUID не блокируется');
});

test('--service-messages=hide: ErrorMessage не выдаётся (остаётся код), исход и Result сохраняются; фраза с паролем, именем и ключом внутри текста не попадает в stdout и stderr даже в режиме exact', async () => {
  for (const op of OPS) {
    const { frame } = await callWithKey({ name: op.name, args: op.args, contents: receipt(op.name, { result: -2, message: 'обычный текст', ...(op.guid ? { value: g(0) } : {}) }), argv: ['--service-messages=hide'] });
    assert.deepEqual([frame.isError, mcp(frame).outcome, (frame.structuredContent.data as StringReceipt).Result, 'ErrorMessage' in (frame.structuredContent.data as StringReceipt)], [true, 'rejected', -2, false], op.name);
    const phrase = `ошибка ${CREDENTIALS.password} и ${CREDENTIALS.username} и ${KEY} в тексте`;
    const hidden = await refusedWith(op, phrase, ['--service-messages=hide']);
    assert.deepEqual([(hidden.frame.structuredContent.data as StringReceipt).Result, 'ErrorMessage' in (hidden.frame.structuredContent.data as StringReceipt)], [-1, false], op.name);
    assertNoSecrets(hidden.run, SECRETS(), `${op.name}: hide`);
  }
});

test('значений запроса: ни текст NAME/DESC расписания и праздника, ни GUID расписания не попадают в stderr; при отказе до сети (неверная дата) значение не отражается в ошибке', async () => {
  const marker = 'SYNTH-NAME-МАРКЕР-77';
  const ok = await callOnce({ name: 'SetHolidays', args: { holidays: [{ NAME: marker, MONTH: 1, DAY: 1 }] }, contents: receipt('SetHolidays', { result: 0 }) });
  assert.ok(!ok.run.stderr.includes(marker), 'значение запроса не в stderr');
  const bad = await callOnce({ name: 'SetHolidays', args: { holidays: [{ NAME: marker, MONTH: 999, DAY: 1 }] }, replies: [] });
  assert.ok(!JSON.stringify(bad.frame).includes(marker) && !bad.run.stderr.includes(marker) && !bad.run.stdout.includes(marker), 'значение не отражается в ошибке');
  const badDate = await callOnce({ name: 'DeleteScheduleDays', args: { scheduleID: SID, days: ['SYNTH-НЕ-ДАТА'] }, replies: [] });
  assert.ok(!JSON.stringify(badDate.frame).includes('SYNTH-НЕ-ДАТА') && !badDate.run.stderr.includes('SYNTH-НЕ-ДАТА'), 'недопустимая дата не отражается');
});

// ───────────── и значимый исход: большой ErrorMessage ─────────────

test('(запись, часть 1): ErrorMessage, не помещающийся в кадр, опускается с предупреждением service_message_omitted, а Result, Value и исход сохраняются; граница — по реальному кадру: ровно помещается (сообщение на месте) / на 1 байт меньше (опущено). Это НЕ потеря результата: потерю подтверждённого результата (frame_limit) закрепляет часть 2 ниже', async () => {
  for (const op of OPS) {
    const contents = receipt(op.name, { result: -1, message: 'Z'.repeat(4000), ...(op.guid ? { value: g(0) } : {}) });
    const whole = await callOnce({ name: op.name, args: op.args, contents });
    const size = frameBytesOf(whole.run);
    assert.equal((whole.frame.structuredContent.data as StringReceipt).ErrorMessage!.length, 4000, op.name);   // `!`: сообщение длиной 4000 выдано целиком; иначе TypeError, как и раньше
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

test('(запись, часть 2): у семи операций с объявленным BaseResult допустимый производный StringResult с длинным Value (не ErrorMessage — его опустить нельзя) на границе кадра: ровно помещается — выдан со всеми полями и $type; на 1 байт меньше — frame_limit с названием предела и измеренным размером, без data, без повтора, исход executed_unreadable при Result=0 и rejected при Result≠0', async () => {
  const XSI_NS = 'xmlns:i="http://www.w3.org/2001/XMLSchema-instance"';
  const derived = (name: string, result: number) => `<${name}Result ${XSI_NS} i:type="StringResult">${`<Result>${result}</Result>`}<Value>${'Z'.repeat(2400)}</Value></${name}Result>`;
  for (const op of OPS.filter((item) => !item.guid)) {
    for (const [result, outcome] of [[0, 'executed_unreadable'], [-1, 'rejected']] as const) {
      const contents = derived(op.name, result);
      const whole = await callOnce({ name: op.name, args: op.args, contents });
      const size = frameBytesOf(whole.run);
      assert.ok(size > 4096, `${op.name}: опорный кадр больше минимального предела (${size})`);
      assert.deepEqual([(whole.frame.structuredContent.data as StringReceipt).$type, (whole.frame.structuredContent.data as StringReceipt).Value!.length, whole.frame.isError], ['StringResult', 2400, result === 0 ? undefined : true], `${op.name} Result=${result}: без предела выдан целиком`);
      const exact = await callOnce({ responseBudgetTest: true, name: op.name, args: op.args, contents, argv: [`--max-frame-bytes=${size}`] });
      assert.deepEqual([(exact.frame.structuredContent.data as StringReceipt).Value!.length, (exact.frame.structuredContent.data as StringReceipt).Result], [2400, result], `${op.name} Result=${result}: ровно помещается`);
      const less = await callOnce({ responseBudgetTest: true, name: op.name, args: op.args, contents, argv: [`--max-frame-bytes=${size - 1}`] });
      const error = errorOf(less.frame);
      assert.deepEqual([less.frame.isError, error.code, error.phase, error.outcome, error.limit], [true, 'frame_limit', 'deliver', outcome, { name: 'max-frame-bytes', max: size - 1, actual: size }], `${op.name} Result=${result}: на 1 байт меньше`);
      assert.equal('data' in less.frame.structuredContent, false, `${op.name}: ни усечения, ни частичных данных`);
      assert.equal(less.run.posts.length, 3, `${op.name}: вход, метод, закрытие — запись не повторяется`);
    }
  }
});

// ───────────── ─────────────

test('--max-soap-request — запрос метода записи ровно в пределе проходит, на 1 байт больше отвергается ДО сети (soap_request_limit, исход not_sent, ноль POST и TCP)', async () => {
  const cases: readonly (readonly [name: string, args: JsonObject, guid: boolean])[] = [
    ['CreateAccessSchedule', { schedule: { ...ACCESS, NAME: 'N'.repeat(1000) } }, true],
    ['SetHolidays', { holidays: [{ NAME: 'N'.repeat(1000), MONTH: 1, DAY: 1 }] }, false],
    ['DeleteScheduleDays', { scheduleID: SID, days: Array.from({ length: 60 }, () => '2026-01-05T00:00:00') }, false],
  ];
  for (const [name, args, guid] of cases) {
    const contents = receipt(name, { result: 0, ...(guid ? { value: g(1) } : {}) });
    const base = await callOnce({ name, args, contents });
    const size = base.run.posts[1]!.body.length;   // `!`: у вызова три POST (вход, метод, закрытие)
    assert.ok(size >= 1024, `${name}: опорный запрос не меньше минимального предела`);
    const exact = await callOnce({ name, args, contents, argv: [`--max-soap-request=${size}`] });
    assert.equal(exact.run.posts.length, 3, `${name}: ровно в пределе`);
    const over = await callOnce({ name, args, contents, argv: [`--max-soap-request=${size - 1}`] });
    const error = errorOf(over.frame);
    assert.deepEqual([over.frame.isError, error.code, error.outcome, error.limit!.name, error.limit!.max], [true, 'soap_request_limit', 'not_sent', 'max-soap-request', size - 1], name);
    assert.deepEqual([over.run.counters.tcp, over.run.counters.posts], [0, 0], `${name}: отказ до обращения к службе`);
  }
});

test('--max-soap-response — ответ записи ровно в пределе выдаётся, на 1 байт больше — soap_response_limit с исходом unknown (запрос ушёл, квитанция не прочитана), без частичной выдачи; три POST (закрытие не пропускается)', async () => {
  for (const op of OPS) {
    const contents = receipt(op.name, { result: -1, message: 'Z'.repeat(1500), ...(op.guid ? { value: g(0) } : {}) });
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
  const args = { holidays: [{ NAME: 'U'.repeat(1100), MONTH: 1, DAY: 1 }] };
  const line = Buffer.byteLength(JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'SetHolidays', arguments: args } }), 'utf8');
  const contents = receipt('SetHolidays', { result: 0 });
  const exact = await callOnce({ name: 'SetHolidays', args, contents, argv: [`--max-input-bytes=${line}`] });
  assert.deepEqual([exact.frame.isError, exact.run.posts.length], [undefined, 3]);
  const over = await callOnceRaw({ name: 'SetHolidays', args, contents, argv: [`--max-input-bytes=${line - 1}`] });
  assert.equal(over.run.frames.some((frame) => frame.error?.code === -32600 && frame.error.message === 'Message too large'), true);
  assert.deepEqual([over.run.counters.tcp, over.run.counters.posts], [0, 0]);
});

test('длинные входные массивы (6.1 карточек): 3000 дат DeleteScheduleDays и 2000 праздников SetHolidays/DeleteHolidays уходят целиком — без усечения и разбиения на несколько вызовов, один POST метода, порядок сохраняется', async () => {
  const dates = Array.from({ length: 3000 }, (_, i) => `20${String(10 + (i % 80)).padStart(2, '0')}-01-05T00:00:00`);
  const dels = await callOnce({ name: 'DeleteScheduleDays', args: { scheduleID: SID, days: dates }, contents: receipt('DeleteScheduleDays', { result: 0 }) });
  assert.deepEqual([dels.frame.isError, dels.run.posts.length], [undefined, 3]);
  assert.deepEqual(dels.run.posts[1]!.text.match(/<dateTime>[^<]*<\/dateTime>/g)!.map((item) => item.slice(10, -11)), dates, 'все даты в порядке');
  const holidays = Array.from({ length: 2000 }, (_, i) => ({ NAME: `П${i}`, MONTH: (i % 12) + 1, DAY: (i % 28) + 1 }));
  for (const name of ['SetHolidays', 'DeleteHolidays']) {
    const { run, frame } = await callOnce({ name, args: { holidays }, contents: receipt(name, { result: 0 }) });
    assert.deepEqual([frame.isError, run.posts.length], [undefined, 3], name);
    assert.equal(run.posts[1]!.text, methodBody('1.1', name, [L('sessionID', KEYS.internal), holidaysNode('holidays', holidays)]), `${name}: тело целиком`);
  }
});

// ───────────── ссылка сеанса: один POST ─────────────

for (const version of ['1.1', '1.2'] as const) {
  test(`SOAP ${version}: sessionRef — ровно один POST метода с ключом сеанса на месте sessionID, внутренний вход и закрытие не вызываются, ключа в выдаче нет; восемь записей`, async () => {
    // `!`: во всех проверках с реестром (REGISTRY.find(...)!.operation!) имя операции взято из реестра, у записи есть операция.
    for (const op of OPS) {
      const kit = rig({ version, replies: [xmlReply(op.name, okReceipt(op), version)] });
      const result = await kit.run(REGISTRY.find((entry) => entry.name === op.name)!.operation!, { ...op.args, sessionRef: kit.openRef() });
      assert.equal(result.isError, undefined, op.name);
      assert.equal(kit.calls.length, 1, `${op.name}: один POST`);
      assert.equal(new TextDecoder().decode(kit.calls[0]!.request.body), methodBody(version, op.name, [L('sessionID', EXPLICIT_SESSION), ...op.nodes]), `${op.name}: тело`);
      assert.deepEqual(kit.calls.map((call) => call.options.phase), ['method']);
      assert.equal((result.structuredContent as Present).mcp.close, undefined, 'внутреннего цикла не было — поля close нет');
      assert.ok(!JSON.stringify(result).includes(EXPLICIT_SESSION), 'ключ сеанса не выдаётся');
    }
  });
}

test('sessionRef: без квитанции (ответ без …Result) и Fault — исход unknown после ровно одного POST; повторов нет; ключа в выдаче нет', async () => {
  for (const op of OPS) {
    const silent = rig({ replies: [xmlReply(op.name, '')] });
    const absent = await silent.run(REGISTRY.find((entry) => entry.name === op.name)!.operation!, { ...op.args, sessionRef: silent.openRef() });
    assert.deepEqual([absent.isError, (absent.structuredContent as AbsentReceiptBranch).mcp.outcome, silent.calls.length], [true, 'unknown', 1], op.name);
    const broken = rig({ replies: [{ status: 500, body: fault({ text: FAULT_TEXT }), contentType: 'text/xml; charset=utf-8' }] });
    const failed = await broken.run(REGISTRY.find((entry) => entry.name === op.name)!.operation!, { ...op.args, sessionRef: broken.openRef() });
    assert.deepEqual([failed.isError, (failed.structuredContent as Failure).error.code, (failed.structuredContent as Failure).error.outcome, broken.calls.length], [true, 'soap_fault', 'unknown', 1], op.name);
    assert.ok(!JSON.stringify(failed).includes(FAULT_TEXT) && !JSON.stringify(failed).includes(EXPLICIT_SESSION), op.name);
  }
});

test('sessionRef: чужая (никогда не выдававшаяся) и просроченная ссылка — ref_invalid / ref_expired до сети с исходом not_sent, внутренний вход не подменяет ссылку; --internal-session=deny без ссылки — internal_session_denied (not_sent)', async () => {
  for (const op of OPS) {
    const entry = REGISTRY.find((item) => item.name === op.name)!.operation!;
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
