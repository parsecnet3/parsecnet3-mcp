// Биометрия (S1): отказы транспорта и службы, утечки, значимый исход, число запросов и ссылки сеанса семи операций.
//  • SOAP Fault (обе версии), HTTP-статус без Fault, обрыв, таймаут метода — у ЗАПИСЕЙ исход unknown (запрос мог дойти), у ЧТЕНИЙ исход null; закрытие выполняется, метод отправлен один раз (0 повторов);
//    отказ внутреннего входа — not_sent, метод не отправляется;
//  • ключ сеанса, имя и пароль в ErrorMessage и Value не выдаются (режимы credential-reflection); у БИОМЕТРИИ отдельно — значение шаблона (base64 и его байты) не попадает в stderr и в собственные ошибки MCP ни в одном из проверенных
//    исходов (каждый сценарий сначала утверждает точный код, фазу, исход и число POST: отказ до сети, Fault, HTTP-статус, обрыв, таймаут, квитанция, xml_invalid, soap_request_limit, soap_response_limit, JSON-RPC -32600);
//    данные ответа службы (ErrorMessage, Value, data чтений) выдаются по настройкам защиты — граница закреплена отдельным тестом;
//  • записей: (1) длинный ErrorMessage опускается с service_message_omitted, (2) длинное Value производного StringResult у BaseResult-операций — frame_limit с точным исходом (executed_unreadable / rejected);
//  • ссылка сеанса `sessionRef` (настоящие модули ядра с Post-двойником): один POST, чужая и просроченная ссылка — отказ до сети (not_sent у записей).
import assert from 'node:assert/strict';
import test from 'node:test';
import { CREDENTIALS, EXPLICIT_SESSION, KEYS, S1_ARGV, bodiesOf, callOnce as callOnceRaw, callOnceFrame as callOnce, closeReply, frameBytesOf, openReply, rig, s1Replies, tag, withServer, wrap, xmlReply } from './helpers/op-kit.ts';
import { fault, request as xmlRequest } from './helpers/expected-xml.ts';
import { REGISTRY } from '../src/registry.ts';
import { G, bioArray, bioFields, bioRequestField } from './helpers/bio-kit.ts';
import type { BioField } from './helpers/bio-kit.ts';
import type { CallOnceOptions } from './helpers/op-kit.ts';
import type { FieldEntry } from './helpers/expected-xml.ts';
import type { FixtureRun } from './helpers/integ-run.ts';
import type { CycleFrame } from './helpers/op-cycles.ts';
import type { FixtureReply } from './helpers/soap-fixture.ts';
import type { PagedFrame } from './helpers/territory-reads-kit.ts';
import type { JsonObject, SoapVersion } from '../contracts/kernel.d.mts';

type OpDef = { readonly name: string; readonly args: JsonObject; readonly fields: readonly FieldEntry[]; readonly guid?: boolean };
type Op = OpDef & { readonly ok: string; readonly write: boolean };
/** Данные ответа записи (StringResult/BaseResult): поля, которые читают проверки; отсутствие поля проверяется через `in`. */
type StringReceipt = { readonly Result: number; readonly ErrorMessage: string; readonly Value: string; readonly $type: string };
/** Запись BioIdentifier в data: поля, которые читают проверки. */
type BioRecord = { readonly BIO_ID: string; readonly BIO_DESCRIPTOR: string };
/** Служебные сведения ответа: `close` и `dataState` в общем типе кадра не описаны. */
type McpInfo = NonNullable<CycleFrame['structuredContent']['mcp']> & { readonly close?: string; readonly dataState?: string };
/** Параметры вызова сценария (без имени операции). */
type RunExtra = { readonly contents?: string; readonly replies?: readonly FixtureReply[]; readonly argv?: readonly string[] };
/** Ожидание сценария: `ok`, исход службы, `rpc` либо код ошибки инструмента с фазой и исходом; `posts` — число POST. */
type Expect = { readonly posts: number; readonly ok?: true; readonly service?: string; readonly rpc?: true; readonly code?: string; readonly phase?: string; readonly outcome?: string | null };

const PERSON = G(0xa1);
const BIO = Object.freeze({ IDENTIFIER_ID: G(0x11), PERSON_ID: PERSON, SYSTEM_ID: 'SYS-1', BIO_ID: 'BIO-1', BIO_DESCRIPTOR: 'AQID' });
const receipt = (name: string, { result, message, value }: { result: number; message?: string; value?: string }) => wrap(`${name}Result`, tag('Result', result) + (message === undefined ? '' : tag('ErrorMessage', message)) + (value === undefined ? '' : tag('Value', value)));
/** Семь операций: аргументы, ожидаемые поля (после sessionID), успешный ответ; write — запись (исход unknown без квитанции), read — чтение (исход null). */
const WRITES = ([
  { name: 'AddBioIdentifier', args: { bioIdentifier: BIO }, fields: [bioRequestField('bioIdentifier', bioFields())], guid: true },
  { name: 'SaveBioIdentifier', args: { bioIdentifier: BIO }, fields: [bioRequestField('bioIdentifier', bioFields())] },
  { name: 'DeleteBioIdentifier', args: { identifierID: G(0x11) }, fields: [['identifierID', G(0x11)]] },
  { name: 'DeletePersonBioIdentifier', args: { personID: PERSON, systemID: 'SYS-1', bioID: 'BIO-1' }, fields: [['personID', PERSON], ['systemID', 'SYS-1'], ['bioID', 'BIO-1']] },
] satisfies readonly OpDef[]).map((op): Op => ({ ...op, ok: receipt(op.name, { result: 0, ...(op.guid ? { value: G(0xe1) } : {}) }), write: true }));
const READS = ([
  { name: 'GetPersonBioIdentifiers', args: { personID: PERSON }, fields: [['personID', PERSON]] },
  { name: 'GetAllBioIdentifiers', args: { systemID: 'SYS-1' }, fields: [['systemID', 'SYS-1']] },
  { name: 'GetMultipleBioIdentifiers', args: { personIDs: [PERSON], systemID: 'SYS-1' }, fields: [['personIDs', [['guid', PERSON]]], ['systemID', 'SYS-1']] },
] satisfies readonly OpDef[]).map((op): Op => ({ ...op, ok: bioArray(op.name, [bioFields()]), write: false }));
const OPS = [...WRITES, ...READS];
const FAULT_TEXT = 'SYNTH-FAULT-TEXT';
const methodPosts = (run: FixtureRun, name: string) => bodiesOf(run).filter((body) => body.includes(`<${name} xmlns=`));
const errorOf = (frame: CycleFrame) => frame.structuredContent.error!;   // `!`: вызывается только там, где по замыслу теста ответ — отказ ядра
const mcp = (frame: CycleFrame) => frame.structuredContent.mcp as McpInfo;   // `as`: служебные сведения ответа дополняются полями close и dataState
const typeOf = (version: SoapVersion) => (version === '1.1' ? 'text/xml; charset=utf-8' : 'application/soap+xml; charset=utf-8');
const outcomeOf = (op: Op) => (op.write ? 'unknown' : null);
const entryOf = (name: string) => REGISTRY.find((item) => item.name === name)!.operation!;   // `!`: имя операции взято из реестра, у записи есть operation

// ───────────── ─────────────

for (const version of ['1.1', '1.2'] as const) {
  test(`SOAP ${version}: Fault метода (HTTP 500), HTTP 503 без Fault, обрыв после отправки — soap_fault / http_status / transport_failed, исход записи unknown (чтения null), закрытие выполнено, метод отправлен один раз, текст Fault и ключ не выдаются`, async () => {
    const cases: readonly (readonly [FixtureReply, string])[] = [
      [{ status: 500, body: fault({ version, text: FAULT_TEXT }), contentType: typeOf(version) }, 'soap_fault'],
      [{ status: 503, body: 'недоступно SYNTH-503', contentType: 'text/plain' }, 'http_status'],
      [{ destroy: true }, 'transport_failed'],
    ];
    for (const op of OPS) for (const [reply, code] of cases) {
      const { run, frame } = await callOnce({ name: op.name, args: op.args, version, replies: [openReply(version), reply, closeReply(version)] });
      const error = errorOf(frame);
      assert.deepEqual([frame.isError, error.code, error.phase, error.outcome, error.closeState], [true, code, 'method', outcomeOf(op), 'closed'], `${op.name} ${code}`);
      assert.equal(run.posts.length, 3, `${op.name} ${code}: вход, метод, закрытие`);
      assert.equal(methodPosts(run, op.name).length, 1, `${op.name} ${code}: ноль повторов метода`);
      for (const marker of [FAULT_TEXT, 'SYNTH-503', KEYS.internal]) assert.ok(!run.stdout.includes(marker) && !run.stderr.includes(marker), `${op.name}: утечка ${marker}`);
      assert.equal('data' in frame.structuredContent, false, 'после неизвестного исхода данных нет');
    }
  });
}

test('таймаут метода (--timeout-ms=вход,метод,закрытие): transport_timeout в фазе method, исход записи unknown (чтения null), метод отправлен один раз, вход и закрытие выполнены, ключ не выдаётся', async () => {
  for (const op of OPS) {
    const { run, frame } = await callOnce({ name: op.name, args: op.args, replies: [openReply('1.1'), { ...xmlReply(op.name, op.ok), delayMs: 1700 }, closeReply('1.1')], argv: ['--timeout-ms=10000,1000,10000'] });
    const error = errorOf(frame);
    assert.deepEqual([frame.isError, error.code, error.phase, error.outcome, error.closeState], [true, 'transport_timeout', 'method', outcomeOf(op), 'closed'], op.name);
    assert.deepEqual([methodPosts(run, op.name).length, run.posts.length], [1, 3], `${op.name}: ноль повторов`);
    assert.ok(!run.stdout.includes(KEYS.internal), op.name);
  }
});

test('отказ внутреннего входа (Fault на OpenSession): метод НЕ отправляется — исход not_sent у записей, закрытия нет (ключа нет), код soap_fault в фазе open; ровно один POST', async () => {
  for (const op of OPS) {
    const { run, frame } = await callOnce({ name: op.name, args: op.args, replies: [{ status: 500, body: fault({ text: FAULT_TEXT }), contentType: 'text/xml; charset=utf-8' }] });
    assert.deepEqual([frame.isError, errorOf(frame).code, errorOf(frame).phase, errorOf(frame).outcome], [true, 'soap_fault', 'open', op.write ? 'not_sent' : null], op.name);
    assert.deepEqual([run.posts.length, methodPosts(run, op.name).length], [1, 0], `${op.name}: после отказа входа ничего не отправляется`);
  }
});

test('неподтверждённое закрытие (Fault на CloseSession) не подменяет результат метода: данные и Result=0 выданы, mcp.close = unconfirmed; отказ службы остаётся rejected', async () => {
  const closeFault = { status: 500, body: fault({ text: FAULT_TEXT }), contentType: 'text/xml; charset=utf-8' };
  for (const op of OPS) {
    const done = await callOnce({ name: op.name, args: op.args, replies: [openReply('1.1'), xmlReply(op.name, op.ok), closeFault] });
    assert.deepEqual([done.frame.isError, mcp(done.frame).close, 'data' in done.frame.structuredContent], [undefined, 'unconfirmed', true], op.name);
    if (op.write) {
      const refused = await callOnce({ name: op.name, args: op.args, replies: [openReply('1.1'), xmlReply(op.name, receipt(op.name, { result: -1, ...(op.guid ? { value: G(0) } : {}) })), closeFault] });
      assert.deepEqual([refused.frame.isError, mcp(refused.frame).outcome, mcp(refused.frame).close], [true, 'rejected', 'unconfirmed'], op.name);
    }
  }
});

// ───────────── реквизиты и ключ сеанса ─────────────

const KEY = 'abcdef12-abcd-4abc-8abc-abcdef123456';
const callWithKey = (options: CallOnceOptions) => callOnce({ key: KEY, ...options });
const SECRETS = () => [KEY, CREDENTIALS.password, CREDENTIALS.username];
const assertNoSecrets = (run: FixtureRun, secrets: readonly string[], text: string) => {
  for (const secret of secrets) for (const [stream, out] of [['stdout', run.stdout], ['stderr', run.stderr]] as const) assert.ok(!out.toLowerCase().includes(secret.toLowerCase()), `${text}: ${stream} содержит секрет`);
};
const refusedWith = (op: Op, message: string, argv: readonly string[] = []) => callWithKey({ name: op.name, args: op.args, argv, contents: receipt(op.name, { result: -1, message, ...(op.guid ? { value: G(0) } : {}) }) });
// `as`: data ответа записи — StringResult/BaseResult; `!`: у ответа отказа с подтверждённым исходом предупреждения есть
const omitted = (frame: CycleFrame) => [frame.isError, mcp(frame).outcome, mcp(frame).warnings!.map((w) => w.code), (frame.structuredContent.data as StringReceipt).Result, 'ErrorMessage' in (frame.structuredContent.data as StringReceipt)];

test('(режим по умолчанию exact): ErrorMessage, равный ключу сеанса (в любом регистре), паролю или имени оператора ЦЕЛИКОМ, либо длиннее 4096 Б, опускается с предупреждением service_message_omitted — Result и исход rejected сохраняются, секретов нет в stdout И stderr; обычный текст не блокируется', async () => {
  for (const op of WRITES) {
    for (const message of [KEY, KEY.toUpperCase(), CREDENTIALS.password, CREDENTIALS.username, 'я'.repeat(5000)]) {
      const { run, frame } = await refusedWith(op, message);
      assert.deepEqual(omitted(frame), [true, 'rejected', ['service_message_omitted'], -1, false], `${op.name}: ${message.slice(0, 20)}`);
      assertNoSecrets(run, SECRETS(), `${op.name}: ${message.slice(0, 20)}`);
    }
    const legit = await refusedWith(op, 'Нет прав на изменение');
    assert.equal((legit.frame.structuredContent.data as StringReceipt).ErrorMessage, 'Нет прав на изменение', `${op.name}: обычный текст не блокируется`);
  }
});

test('КЛЮЧ сеанса внутри фразы (в любом регистре) опускается в любом режиме credential-reflection (exact, substring, off); пароль и имя ВНУТРИ фразы — в exact выдаются как пришли, в substring опускаются; полное исключение текста — --service-messages=hide', async () => {
  for (const op of WRITES) {
    for (const mode of ['exact', 'substring', 'off'] as const) for (const key of [KEY, KEY.toUpperCase()]) {
      const { run, frame } = await refusedWith(op, `ошибка ${key} в тексте`, [`--credential-reflection=${mode}`]);
      assert.deepEqual(omitted(frame), [true, 'rejected', ['service_message_omitted'], -1, false], `${op.name} ${mode}`);
      assertNoSecrets(run, [KEY], `${op.name} ${mode}`);
    }
    for (const secret of [CREDENTIALS.password, CREDENTIALS.username]) {
      const phrase = `ошибка ${secret} в тексте`;
      assert.equal(((await refusedWith(op, phrase)).frame.structuredContent.data as StringReceipt).ErrorMessage, phrase, `${op.name}: exact — вхождение не блокируется`);
      const substring = await refusedWith(op, phrase, ['--credential-reflection=substring']);
      assert.deepEqual(omitted(substring.frame), [true, 'rejected', ['service_message_omitted'], -1, false], `${op.name}: substring`);
      assertNoSecrets(substring.run, SECRETS(), `${op.name}: substring`);
    }
    const hidden = await refusedWith(op, `ошибка ${CREDENTIALS.password} и ${CREDENTIALS.username} и ${KEY} в тексте`, ['--service-messages=hide']);
    assert.deepEqual([(hidden.frame.structuredContent.data as StringReceipt).Result, 'ErrorMessage' in (hidden.frame.structuredContent.data as StringReceipt)], [-1, false], op.name);
    assertNoSecrets(hidden.run, SECRETS(), `${op.name}: hide`);
  }
});

test('Value у GuidResult (AddBioIdentifier): ключ сеанса (в том числе в верхнем регистре) в Value отвергается проверкой отражения (unsafe_output) в любом режиме, без data; у подтверждённой записи исход executed_unreadable, у отказа — rejected; пароль не GUID — xml_invalid; обычный GUID не блокируется', async () => {
  const op = WRITES[0]!;   // `!`: в WRITES четыре операции
  for (const marker of [KEY, KEY.toUpperCase()]) for (const mode of ['exact', 'substring', 'off'] as const) {
    for (const [result, outcome] of [[0, 'executed_unreadable'], [-1, 'rejected']] as const) {
      const { run, frame } = await callWithKey({ name: op.name, args: op.args, argv: [`--credential-reflection=${mode}`], contents: receipt(op.name, { result, value: marker }) });
      assert.deepEqual([frame.isError, errorOf(frame).code, errorOf(frame).outcome, 'data' in frame.structuredContent], [true, 'unsafe_output', outcome, false], `${mode} Result=${result}`);
      assert.ok(!run.stdout.toLowerCase().includes(KEY) && !run.stderr.toLowerCase().includes(KEY), 'ключ не выдаётся');
    }
  }
  const pass = await callWithKey({ name: op.name, args: op.args, contents: receipt(op.name, { result: 0, value: CREDENTIALS.password }) });
  assert.deepEqual([pass.frame.isError, errorOf(pass.frame).code], [true, 'xml_invalid']);
  assert.equal((await callWithKey({ name: op.name, args: op.args, contents: receipt(op.name, { result: 0, value: G(0xbeef) }) })).frame.isError, undefined);
});

test('чтения: ключ сеанса, пароль и имя оператора как ТОЧНОЕ значение SYSTEM_ID или BIO_ID записи (и ключ в верхнем регистре) — выдача отклонена (unsafe_output), без data, секретов нет в stdout и stderr; обычное значение и подстрока при exact проходят', async () => {
  for (const op of READS) {
    for (const marker of [KEY, KEY.toUpperCase(), CREDENTIALS.password, CREDENTIALS.username]) for (const field of ['SYSTEM_ID', 'BIO_ID']) {
      const { run, frame } = await callWithKey({ name: op.name, args: op.args, contents: bioArray(op.name, [bioFields({ [field]: marker })]) });
      assert.deepEqual([frame.isError, errorOf(frame).code, 'data' in frame.structuredContent], [true, 'unsafe_output', false], `${op.name} ${field}: ${marker.slice(0, 12)}`);
      assertNoSecrets(run, SECRETS(), `${op.name} ${field}`);
    }
    const legit = await callWithKey({ name: op.name, args: op.args, contents: bioArray(op.name, [bioFields({ BIO_ID: `рядом ${CREDENTIALS.password} рядом` })]) });
    assert.equal((legit.frame.structuredContent.data as BioRecord[])[0]!.BIO_ID, `рядом ${CREDENTIALS.password} рядом`);   // `as`: data чтения — массив записей BioIdentifier; `!`: в ответе одна запись
  }
});

test('чтения: КЛЮЧ сеанса внутри строкового поля записи (в любом регистре) отвергается (unsafe_output, без data) во ВСЕХ трёх режимах --credential-reflection; имя и пароль внутри фразы при exact выдаются, при substring отвергаются, при off не проверяются; секретов нет в stdout и stderr', async () => {
  for (const op of READS) {
    for (const mode of ['exact', 'substring', 'off'] as const) {
      for (const marker of [`до ${KEY} после`, `ДО ${KEY.toUpperCase()} ПОСЛЕ`]) {
        const { run, frame } = await callWithKey({ name: op.name, args: op.args, argv: [`--credential-reflection=${mode}`], contents: bioArray(op.name, [bioFields({ BIO_ID: marker })]) });
        assert.deepEqual([frame.isError, errorOf(frame).code, 'data' in frame.structuredContent], [true, 'unsafe_output', false], `${op.name} ${mode}: ключ внутри фразы`);
        assertNoSecrets(run, [KEY], `${op.name} ${mode}`);
      }
      const phrase = `до ${CREDENTIALS.password} после`;
      const { frame } = await callWithKey({ name: op.name, args: op.args, argv: [`--credential-reflection=${mode}`], contents: bioArray(op.name, [bioFields({ BIO_ID: phrase })]) });
      if (mode === 'substring') assert.deepEqual([frame.isError, errorOf(frame).code], [true, 'unsafe_output'], `${op.name}: пароль внутри фразы при substring`);
      else assert.equal((frame.structuredContent.data as BioRecord[])[0]!.BIO_ID, phrase, `${op.name} ${mode}: пароль внутри фразы выдаётся`);
    }
  }
});

// ───────────── значение биометрического шаблона ─────────────

/** Маркер шаблона — 35 байт (НЕ кратно трём: фрагмент его base64 зависит от выравнивания в потоке, поэтому проверяются все три сдвига). */
const TEMPLATE = 'SYNTH-BIO-TEMPLATE-LEAK-MARKER-7f3a';
const TEMPLATE_B64 = Buffer.from(TEMPLATE).toString('base64');
/** Крупный шаблон запроса (1260 байт, 1680 символов base64): запрос с ним заведомо больше 1024 Б. */
const LARGE_TEMPLATE_B64 = Buffer.from(TEMPLATE.repeat(36)).toString('base64');
/** Шаблон длиннее кадра 4096 Б (9100 байт, 12 136 символов base64) — для страниц json-bytes. */
const HUGE_TEMPLATE_B64 = Buffer.from(TEMPLATE.repeat(260)).toString('base64');

/**
 * Что считать значением шаблона: сама строка base64 (с паддингом и без), исходный маркер и подстрока кодировки для КАЖДОГО из трёх выравниваний шаблона в потоке (0, 1, 2 предшествующих байта):
 * при сдвиге первая группа из четырёх символов содержит чужие байты и отбрасывается, последняя группа тоже (после неё в потоке могут идти другие байты).
 */
function templateNeedles(templateB64: string) {
  const bytes = Buffer.from(templateB64.replace(/\s+/g, ''), 'base64');
  // Для шаблона короче 12 байт внутренний фрагмент кодировки при сдвигах 1 и 2 короче 8 символов и не ищется: такой шаблон детектор не гарантирует — отказываемся явно, а не молча пропускаем.
  if (bytes.length < 12) throw new RangeError(`шаблон ${bytes.length} байт короче 12: детектор не гарантирует обнаружение при сдвигах 1 и 2 — задайте шаблон не короче 12 байт`);
  const needles = new Set([templateB64, templateB64.replace(/=+$/, ''), TEMPLATE]);
  for (const shift of [0, 1, 2]) {
    const encoded = Buffer.concat([Buffer.alloc(shift, 0x2e), bytes]).toString('base64');
    const core = encoded.slice(shift === 0 ? 0 : 4, Math.max(0, encoded.length - 4));
    if (core.length >= 8) needles.add(core);
  }
  return [...needles];
}
/** Значение ФАКТИЧЕСКОГО шаблона сценария (по умолчанию — малый маркер) отсутствует в тексте диагностики ни в одном выравнивании. */
const assertTemplateAbsent = (text: string, where: string, templateB64 = TEMPLATE_B64) => {
  const hit = templateNeedles(templateB64).find((needle) => text.includes(needle));
  assert.equal(hit, undefined, `${where}: значение шаблона присутствует (фрагмент ${String(hit).slice(0, 24)}…)`);
};

test('детектор шаблона не принимает слишком короткий шаблон молча: шаблон короче 12 байт (ABCDEF) — явная ошибка вместо ложного «отсутствует» при сдвигах 1 и 2', () => {
  assert.throws(() => assertTemplateAbsent('чистая диагностика', 'контроль', Buffer.from('ABCDEF').toString('base64')), RangeError);
  assert.doesNotThrow(() => assertTemplateAbsent('чистая диагностика', 'контроль', Buffer.from('ABCDEFGHIJKL').toString('base64')));
  assert.throws(() => assertTemplateAbsent(`x ${Buffer.concat([Buffer.from('.'), Buffer.from('ABCDEFGHIJKL')]).toString('base64')} y`, 'сдвиг 1', Buffer.from('ABCDEFGHIJKL').toString('base64')), assert.AssertionError);
});

test('самопроверка детектора шаблона: шаблон (малый 35 Б, крупный 1680 и 12 136 символов) внутри имитируемой диагностики — целиком, без паддинга, как маркер, и в любом из трёх выравниваний base64 — ПРОВАЛИВАЕТ assertTemplateAbsent; чистый текст и чужой шаблон той же длины проходят', () => {
  for (const template of [TEMPLATE_B64, LARGE_TEMPLATE_B64, HUGE_TEMPLATE_B64]) {
    const bytes = Buffer.from(template, 'base64');
    const forms = [`ошибка ${template} конец`, `ошибка ${template.replace(/=+$/, '')} конец`, `ошибка ${bytes.toString('latin1').slice(0, 40)} конец`.replace(/[^ -~]/g, '') + TEMPLATE];
    for (const shift of [0, 1, 2]) {
      const stream = Buffer.concat([Buffer.from('x'.repeat(30 + shift)), bytes, Buffer.from('хвост')]);
      forms.push(`stderr: ${stream.toString('base64')}`, `{"error":{"message":"${stream.toString('base64')}"}}`);
    }
    forms.forEach((form, index) => assert.throws(() => assertTemplateAbsent(form, 'синтетика', template), assert.AssertionError, `шаблон ${template.length} симв., форма ${index} не обнаружена`));
    const foreign = Buffer.alloc(bytes.length, 0x5a).toString('base64');
    assert.doesNotThrow(() => assertTemplateAbsent(`чистая диагностика ${foreign} конец`, 'контроль', template));
    assert.doesNotThrow(() => assertTemplateAbsent('Не удалось выполнить запрос: код soap_fault', 'контроль', template));
  }
});

const rpcTooLarge = (run: FixtureRun) => run.frames.some((frame) => frame.error?.code === -32600 && frame.error.message === 'Message too large');

/**
 * Каждый сценарий называет ТОЧНЫЙ исход: `ok` (успех), либо код ошибки инструмента + исход + число POST, либо `rpc` (ошибка JSON-RPC -32600 БЕЗ результата инструмента) + число POST.
 * Только после этого проверяется отсутствие значения шаблона в диагностике MCP (stderr, ошибки, весь вывод); данные ответа службы к диагностике не относятся.
 */
function assertExact(label: string, { run, frame }: { run: FixtureRun; frame: CycleFrame | undefined }, expect: Expect) {
  // `!`: кадр есть, когда сценарий ждёт исход инструмента (не `rpc`); иначе TypeError, как и раньше
  if (expect.rpc) {
    assert.equal(rpcTooLarge(run), true, `${label}: ошибка JSON-RPC -32600 «Message too large»`);
    assert.equal(frame, undefined, `${label}: результата инструмента нет (исхода инструмента нет)`);
  } else if (expect.service) {
    assert.deepEqual([frame!.isError, mcp(frame!).outcome], [true, expect.service], `${label}: исход службы`);
  } else if (expect.ok) {
    assert.equal(frame!.isError, undefined, `${label}: успех`);
  } else {
    const error = errorOf(frame!);
    assert.ok(error !== undefined && Object.hasOwn(error, 'phase') && Object.hasOwn(error, 'outcome'), `${label}: ошибка инструмента обязана нести И phase, И outcome (отсутствие поля ≠ null)`);
    assert.ok(expect.phase !== undefined && Object.hasOwn(expect, 'outcome'), `${label}: ожидание называет phase и outcome (outcome может быть null)`);
    assert.deepEqual([frame!.isError, error.code, error.phase, error.outcome], [true, expect.code, expect.phase, expect.outcome], `${label}: код, фаза, исход`);
  }
  assert.deepEqual([run.posts.length, run.counters.tcp > 0], [expect.posts, expect.posts > 0], `${label}: число POST`);
}

test('шаблон (Add/Save): у КАЖДОГО из 13 сценариев сначала точный исход (код, фаза, исход, число POST), затем значение BIO_DESCRIPTOR запроса отсутствует в stderr и в ошибках MCP; граница пределов пересечена по-настоящему (soap_request_limit, soap_response_limit, JSON-RPC -32600)', async () => {
  const MESSAGE = 'Z'.repeat(1500);
  for (const op of WRITES.slice(0, 2)) {
    const bio = { ...BIO, BIO_DESCRIPTOR: TEMPLATE_B64 };
    const large = { ...BIO, BIO_DESCRIPTOR: LARGE_TEMPLATE_B64 };
    const withValue = op.guid ? { value: G(0xe1) } : {};
    const valueXml = op.guid ? tag('Value', G(0xe1)) : '';
    const scenarios: readonly (readonly [label: string, extra: RunExtra & { readonly args: { readonly bioIdentifier: { readonly BIO_DESCRIPTOR: string; readonly [key: string]: string } } }, expect: Expect])[] = [
      ['успех', { args: { bioIdentifier: bio }, contents: op.ok }, { ok: true, posts: 3 }],
      ['отказ службы', { args: { bioIdentifier: bio }, contents: receipt(op.name, { result: -1, message: 'нет прав', ...(op.guid ? { value: G(0) } : {}) }) }, { service: 'rejected', posts: 3 }],
      ['нет квитанции', { args: { bioIdentifier: bio }, contents: '' }, { service: 'unknown', posts: 3 }],
      ['bad_receipt', { args: { bioIdentifier: bio }, contents: wrap(`${op.name}Result`, tag('Result', 'abc')) }, { code: 'bad_receipt', phase: 'method', outcome: 'unknown', posts: 3 }],
      ['xml_invalid при Result=0', { args: { bioIdentifier: bio }, contents: wrap(`${op.name}Result`, tag('Result', 0) + valueXml + tag('EXTRA', '1')) }, { code: 'xml_invalid', phase: 'method', outcome: 'executed_unreadable', posts: 3 }],
      ['Fault', { args: { bioIdentifier: bio }, replies: [openReply('1.1'), { status: 500, body: fault({ text: FAULT_TEXT }), contentType: typeOf('1.1') }, closeReply('1.1')] }, { code: 'soap_fault', phase: 'method', outcome: 'unknown', posts: 3 }],
      ['HTTP 503', { args: { bioIdentifier: bio }, replies: [openReply('1.1'), { status: 503, body: 'недоступно', contentType: 'text/plain' }, closeReply('1.1')] }, { code: 'http_status', phase: 'method', outcome: 'unknown', posts: 3 }],
      ['обрыв', { args: { bioIdentifier: bio }, replies: [openReply('1.1'), { destroy: true }, closeReply('1.1')] }, { code: 'transport_failed', phase: 'method', outcome: 'unknown', posts: 3 }],
      ['таймаут', { args: { bioIdentifier: bio }, replies: [openReply('1.1'), { ...xmlReply(op.name, op.ok), delayMs: 1700 }, closeReply('1.1')], argv: ['--timeout-ms=10000,1000,10000'] }, { code: 'transport_timeout', phase: 'method', outcome: 'unknown', posts: 3 }],
      ['отказ входа', { args: { bioIdentifier: bio }, replies: [{ status: 500, body: fault({ text: FAULT_TEXT }), contentType: typeOf('1.1') }] }, { code: 'soap_fault', phase: 'open', outcome: 'not_sent', posts: 1 }],
      ['soap_request_limit (запрос ≈ 2 КБ > 1024 Б)', { args: { bioIdentifier: large }, contents: op.ok, argv: ['--max-soap-request=1024'] }, { code: 'soap_request_limit', phase: 'validate', outcome: 'not_sent', posts: 0 }],
      ['soap_response_limit (ответ > 1024 Б)', { args: { bioIdentifier: bio }, contents: receipt(op.name, { result: 0, message: MESSAGE, ...withValue }), argv: ['--max-soap-response=1024'] }, { code: 'soap_response_limit', phase: 'method', outcome: 'unknown', posts: 3 }],
      ['--max-input-bytes (JSON-RPC -32600, исхода инструмента нет)', { args: { bioIdentifier: large }, contents: op.ok, argv: ['--max-input-bytes=1024'] }, { rpc: true, posts: 0 }],
    ];
    for (const [label, extra, expect] of scenarios) {
      const result = await callOnceRaw({ name: op.name, ...extra });
      const text = `${op.name} ${label}`;
      assertExact(text, result, expect);
      const actual = extra.args.bioIdentifier.BIO_DESCRIPTOR;     // ФАКТИЧЕСКИЙ шаблон именно этого сценария
      assertTemplateAbsent(result.run.stderr, `${text}: stderr`, actual);
      assertTemplateAbsent(JSON.stringify(result.frame ?? null), `${text}: ошибка MCP`, actual);
      assertTemplateAbsent(JSON.stringify(result.run.frames.filter((frame) => frame.error !== undefined)), `${text}: ошибки JSON-RPC`, actual);
    }
    const invalidLarge = await callOnce({ name: op.name, args: { bioIdentifier: { ...large, PERSON_ID: 'не-guid' } }, replies: [] });
    assertExact(`${op.name} invalid_arguments (крупный шаблон)`, invalidLarge, { code: 'invalid_arguments', phase: 'validate', outcome: 'not_sent', posts: 0 });
    assertTemplateAbsent(invalidLarge.run.stderr, `${op.name}: invalid_arguments крупный, stderr`, large.BIO_DESCRIPTOR);
    assertTemplateAbsent(JSON.stringify(invalidLarge.frame), `${op.name}: invalid_arguments крупный, выдача`, large.BIO_DESCRIPTOR);
    const invalid = await callOnce({ name: op.name, args: { bioIdentifier: { ...bio, PERSON_ID: 'не-guid' } }, replies: [] });
    assertExact(`${op.name} invalid_arguments`, invalid, { code: 'invalid_arguments', phase: 'validate', outcome: 'not_sent', posts: 0 });
    assertTemplateAbsent(invalid.run.stderr, `${op.name}: invalid_arguments stderr`, bio.BIO_DESCRIPTOR);
    assertTemplateAbsent(JSON.stringify(invalid.frame), `${op.name}: invalid_arguments выдача`, bio.BIO_DESCRIPTOR);
  }
});

test('шаблон (чтения): шаблон присутствует ТОЛЬКО в data успешной выдачи; страницы items и json-bytes (режим утверждается ДО проверок stderr); при отказе — точный код, исход и число POST, затем отсутствие шаблона в stderr и в ошибках MCP', async () => {
  const hit = bioFields({ BIO_DESCRIPTOR: TEMPLATE_B64, BIO_ID: 'ПРИМЕР-ЗАПИСИ' });
  const huge = bioFields({ BIO_DESCRIPTOR: HUGE_TEMPLATE_B64, BIO_ID: 'ПРИМЕР-ЗАПИСИ' });   // 9100 сырых байт: запись длиннее кадра 4096 Б
  /** Диагностика не содержит НИ малого, НИ крупного шаблона (каждый — во всех выравниваниях). */
  const absentAll = (text: string, where: string) => [TEMPLATE_B64, HUGE_TEMPLATE_B64].forEach((template) => assertTemplateAbsent(text, where, template));
  const walkAll = async (op: Op, specs: readonly (readonly BioField[] | null)[]) => withServer({ responseBudgetTest: true, argv: [...S1_ARGV, `--allow-rule=name:${op.name}`, '--max-frame-bytes=4096'], replies: s1Replies('1.1', op.name, bioArray(op.name, specs)) }, async ({ call }) => {
    const modes: string[] = [];
    let step = await call(op.name, op.args);
    for (;;) {
      // `!`: ответ инструмента и `page` есть по замыслу сценария; `as`: result ответа tools/call читается как кадр со страницами
      assert.equal(step.result!.isError, undefined, JSON.stringify(step.result!.structuredContent).slice(0, 200));
      const page = (step.result as PagedFrame).structuredContent.mcp!.page!;
      modes.push(page.mode);
      if (page.complete) return modes;
      step = await call(op.name, { mcpCursor: page.cursor });
    }
  });
  for (const op of READS) {
    const success = await callOnce({ name: op.name, args: op.args, contents: bioArray(op.name, [hit]) });
    assert.deepEqual([success.frame.isError, success.run.posts.length], [undefined, 3], `${op.name}: успех`);
    assert.equal((success.frame.structuredContent.data as BioRecord[])[0]!.BIO_DESCRIPTOR, TEMPLATE_B64, 'в data шаблон есть (ради этого чтение и вызывается)');
    absentAll(success.run.stderr, `${op.name}: stderr при успехе`);
    const items = await walkAll(op, [hit, ...Array.from({ length: 80 }, () => hit)]);
    assert.ok(items.value.length > 1 && items.value.every((mode) => mode === 'items'), `${op.name}: страницы items (${items.value.join(',')})`);
    const bytes = await walkAll(op, [hit, huge, hit]);
    assert.ok(bytes.value.length > 1 && bytes.value.every((mode) => mode === 'json-bytes'), `${op.name}: страницы json-bytes (${bytes.value.join(',')})`);
    assert.equal(items.posts.length, 3, `${op.name}: items — три POST`);
    assert.equal(bytes.posts.length, 3, `${op.name}: страницы из снимка, службу не вызывали повторно`);
    for (const out of [items, bytes]) for (const id of [PERSON, G(0x11), 'BIO-1', 'SYS-1']) assert.ok(!out.stderr.includes(id), `${op.name}: GUID субъекта и идентификаторы записей в stderr не пишутся`);
    absentAll(items.stderr, `${op.name}: stderr при items`);
    absentAll(bytes.stderr, `${op.name}: stderr при json-bytes`);
    const failures: readonly (readonly [label: string, extra: RunExtra, expect: Expect])[] = [
      ['xml_invalid (PERSON_ID не GUID)', { contents: wrap(`${op.name}Result`, `<BioIdentifier>${tag('IDENTIFIER_ID', G(1))}${tag('PERSON_ID', 'не-guid')}${tag('BIO_DESCRIPTOR', TEMPLATE_B64)}</BioIdentifier>`) }, { code: 'xml_invalid', phase: 'method', outcome: null, posts: 3 }],
      ['soap_response_limit (ответ > 1024 Б)', { contents: bioArray(op.name, Array.from({ length: 6 }, () => hit)), argv: ['--max-soap-response=1024'] }, { code: 'soap_response_limit', phase: 'method', outcome: null, posts: 3 }],
      ['Fault', { replies: [openReply('1.1'), { status: 500, body: fault({ text: FAULT_TEXT }), contentType: typeOf('1.1') }, closeReply('1.1')] }, { code: 'soap_fault', phase: 'method', outcome: null, posts: 3 }],
      ['xml_invalid при крупном шаблоне', { contents: bioArray(op.name, [bioFields({ BIO_DESCRIPTOR: HUGE_TEMPLATE_B64, PERSON_ID: 'не-guid', BIO_ID: 'ПРИМЕР-ЗАПИСИ' })]) }, { code: 'xml_invalid', phase: 'method', outcome: null, posts: 3 }],
      ['неверный base64 в ответе', { contents: bioArray(op.name, [bioFields({ BIO_DESCRIPTOR: `${TEMPLATE_B64}!`, BIO_ID: 'ПРИМЕР-ЗАПИСИ' })]) }, { code: 'xml_invalid', phase: 'method', outcome: null, posts: 3 }],
    ];
    for (const [label, extra, expect] of failures) {
      const result = await callOnceRaw({ name: op.name, args: op.args, ...extra });
      const text = `${op.name} ${label}`;
      assertExact(text, result, expect);
      absentAll(result.run.stderr, `${text}: stderr`);
      absentAll(JSON.stringify(result.frame), `${text}: ошибка MCP`);
      assert.ok(!JSON.stringify(result.frame).includes('ПРИМЕР-ЗАПИСИ'), `${text}: значения записей в ошибке не отражаются`);
    }
  }
});

test('граница защиты: эхо шаблона СЛУЖБОЙ в данных ответа — не диагностика MCP: при rejected ErrorMessage с допустимым текстом выдаётся как пришёл (и content.text дублирует structuredContent); --service-messages=hide убирает ErrorMessage, но НЕ Value производного StringResult; в stderr шаблона нет в любом случае', async () => {
  const op = WRITES[1]!;   // `!`: в WRITES четыре операции
  const args = { bioIdentifier: { ...BIO, BIO_DESCRIPTOR: TEMPLATE_B64 } };
  const echoed = await callOnce({ name: op.name, args, contents: receipt(op.name, { result: -1, message: TEMPLATE_B64 }) });
  assert.deepEqual([echoed.frame.isError, mcp(echoed.frame).outcome, (echoed.frame.structuredContent.data as StringReceipt).ErrorMessage], [true, 'rejected', TEMPLATE_B64], 'show (по умолчанию): допустимый текст службы выдаётся');
  assert.ok(echoed.frame.content[0].text.includes(TEMPLATE_B64), 'content.text — полная копия structuredContent');
  assertTemplateAbsent(echoed.run.stderr, 'stderr при эхо в ErrorMessage');
  const hidden = await callOnce({ name: op.name, args, contents: receipt(op.name, { result: -1, message: TEMPLATE_B64 }), argv: ['--service-messages=hide'] });
  assert.deepEqual([hidden.frame.isError, 'ErrorMessage' in (hidden.frame.structuredContent.data as StringReceipt)], [true, false], 'hide убирает ErrorMessage');
  assertTemplateAbsent(JSON.stringify(hidden.frame), 'hide: ErrorMessage убран');
  const derived = `<${op.name}Result xmlns:i="http://www.w3.org/2001/XMLSchema-instance" i:type="StringResult"><Result>-1</Result><Value>${TEMPLATE_B64}</Value></${op.name}Result>`;
  const value = await callOnce({ name: op.name, args, contents: derived, argv: ['--service-messages=hide'] });
  assert.deepEqual([(value.frame.structuredContent.data as StringReceipt).$type, (value.frame.structuredContent.data as StringReceipt).Value], ['StringResult', TEMPLATE_B64], 'hide не убирает Value: значение службы выдаётся');
  assertTemplateAbsent(value.run.stderr, 'stderr при эхо в Value');
});

test('шаблон = реквизиты: BIO_DESCRIPTOR, байты которого совпадают с ключом сеанса, паролем или именем оператора (целиком, в обычной и «пробельной» лексике), в ответе чтения отвергается проверкой отражения (unsafe_output, без data); шаблон, лишь СОДЕРЖАЩИЙ пароль среди других байт, при exact выдаётся; секретов нет в stdout и stderr', async () => {
  for (const op of READS) {
    for (const secret of [KEY, CREDENTIALS.password, CREDENTIALS.username]) {
      const plain = Buffer.from(secret).toString('base64');
      for (const lexical of [plain, ` ${plain.replace(/^(.{4})/, '$1  ')}`]) {
        const { run, frame } = await callWithKey({ name: op.name, args: op.args, contents: bioArray(op.name, [bioFields({ BIO_DESCRIPTOR: lexical })]) });
        assert.deepEqual([frame.isError, errorOf(frame).code, 'data' in frame.structuredContent], [true, 'unsafe_output', false], `${op.name}: ${secret.slice(0, 8)}`);
        assertNoSecrets(run, SECRETS(), `${op.name}: шаблон = реквизиты`);
      }
    }
    const legit = await callWithKey({ name: op.name, args: op.args, contents: bioArray(op.name, [bioFields({ BIO_DESCRIPTOR: Buffer.from(`до ${CREDENTIALS.password} после`).toString('base64') })]) });
    assert.equal(legit.frame.isError, undefined, `${op.name}: байты со вхождением пароля не блокируются при exact`);
  }
});

// ───────────── записей ─────────────

test('(запись, часть 1): ErrorMessage, не помещающийся в кадр, опускается с service_message_omitted, а Result, Value и исход сохраняются; граница по реальному кадру: ровно помещается (на месте) / на 1 байт меньше (опущено)', async () => {
  for (const op of WRITES) {
    const contents = receipt(op.name, { result: -1, message: 'Z'.repeat(4000), ...(op.guid ? { value: G(0) } : {}) });
    const whole = await callOnce({ name: op.name, args: op.args, contents });
    const size = frameBytesOf(whole.run);
    assert.equal((whole.frame.structuredContent.data as StringReceipt).ErrorMessage.length, 4000, op.name);
    assert.ok(size > 4096, `${op.name}: опорный кадр больше минимального предела`);
    const exact = await callOnce({ responseBudgetTest: true, name: op.name, args: op.args, contents, argv: [`--max-frame-bytes=${size}`] });
    assert.deepEqual([exact.frame.isError, 'ErrorMessage' in (exact.frame.structuredContent.data as StringReceipt), mcp(exact.frame).warnings], [true, true, undefined], `${op.name}: ровно помещается`);
    const less = await callOnce({ responseBudgetTest: true, name: op.name, args: op.args, contents, argv: [`--max-frame-bytes=${size - 1}`] });
    assert.deepEqual([less.frame.isError, mcp(less.frame).outcome, 'ErrorMessage' in (less.frame.structuredContent.data as StringReceipt), (less.frame.structuredContent.data as StringReceipt).Result, mcp(less.frame).warnings!.map((w) => w.code)], [true, 'rejected', false, -1, ['service_message_omitted']], `${op.name}: на 1 байт меньше`);
    assert.equal(less.run.posts.length, 3, `${op.name}: отказ выдачи не повторяет вызов`);
    const confirmed = await callOnce({ responseBudgetTest: true, name: op.name, args: op.args, contents: receipt(op.name, { result: 0, message: 'Z'.repeat(4000), ...(op.guid ? { value: G(0xe1) } : {}) }), argv: ['--max-frame-bytes=4096'] });
    assert.deepEqual([confirmed.frame.isError, (confirmed.frame.structuredContent.data as StringReceipt).Result, 'ErrorMessage' in (confirmed.frame.structuredContent.data as StringReceipt)], [undefined, 0, false], `${op.name}: подтверждённая запись с большим сообщением — успех без текста`);
  }
});

test('(запись, часть 2): у трёх операций с объявленным BaseResult допустимый производный StringResult с длинным Value на границе кадра: ровно помещается — выдан со всеми полями и $type; на 1 байт меньше — frame_limit с измеренным размером, без data, без повтора, исход executed_unreadable при Result=0 и rejected при Result≠0', async () => {
  const XSI_NS = 'xmlns:i="http://www.w3.org/2001/XMLSchema-instance"';
  const derived = (name: string, result: number) => `<${name}Result ${XSI_NS} i:type="StringResult"><Result>${result}</Result><Value>${'Z'.repeat(2400)}</Value></${name}Result>`;
  for (const op of WRITES.filter((item) => !item.guid)) for (const [result, outcome] of [[0, 'executed_unreadable'], [-1, 'rejected']] as const) {
    const contents = derived(op.name, result);
    const whole = await callOnce({ name: op.name, args: op.args, contents });
    const size = frameBytesOf(whole.run);
    assert.ok(size > 4096, `${op.name}: опорный кадр больше минимального предела (${size})`);
    assert.deepEqual([(whole.frame.structuredContent.data as StringReceipt).$type, (whole.frame.structuredContent.data as StringReceipt).Value.length], ['StringResult', 2400], `${op.name} Result=${result}`);
    const exact = await callOnce({ responseBudgetTest: true, name: op.name, args: op.args, contents, argv: [`--max-frame-bytes=${size}`] });
    assert.deepEqual([(exact.frame.structuredContent.data as StringReceipt).Value.length, (exact.frame.structuredContent.data as StringReceipt).Result], [2400, result], `${op.name} Result=${result}: ровно помещается`);
    const less = await callOnce({ responseBudgetTest: true, name: op.name, args: op.args, contents, argv: [`--max-frame-bytes=${size - 1}`] });
    const error = errorOf(less.frame);
    assert.deepEqual([less.frame.isError, error.code, error.phase, error.outcome, error.limit], [true, 'frame_limit', 'deliver', outcome, { name: 'max-frame-bytes', max: size - 1, actual: size }], `${op.name} Result=${result}: на 1 байт меньше`);
    assert.equal('data' in less.frame.structuredContent, false);
    assert.equal(less.run.posts.length, 3, `${op.name}: запись не повторяется`);
  }
});

test('-max-soap-response у записей: ответ ровно в пределе выдаётся, на 1 байт больше — soap_response_limit с исходом unknown (у чтений null), без частичной выдачи; три POST', async () => {
  for (const op of WRITES) {
    const contents = receipt(op.name, { result: -1, message: 'Z'.repeat(1500), ...(op.guid ? { value: G(0) } : {}) });
    const size = Buffer.byteLength(xmlReply(op.name, contents).body, 'utf8');
    const tiny = await callOnce({ name: op.name, args: op.args, contents, argv: ['--max-soap-response=1024'] });
    const refused = errorOf(tiny.frame);
    assert.deepEqual([tiny.frame.isError, refused.code, refused.outcome, refused.limit!.name, refused.limit!.max], [true, 'soap_response_limit', 'unknown', 'max-soap-response', 1024], op.name);
    assert.deepEqual(['data' in tiny.frame.structuredContent, tiny.run.posts.length], [false, 3], op.name);
    assert.equal(mcp((await callOnce({ name: op.name, args: op.args, contents, argv: [`--max-soap-response=${size}`] })).frame).outcome, 'rejected', `${op.name}: ровно в пределе`);
    assert.equal(errorOf((await callOnce({ name: op.name, args: op.args, contents, argv: [`--max-soap-response=${size - 1}`] })).frame).code, 'soap_response_limit', `${op.name}: на 1 байт больше`);
  }
});

// ───────────── ссылка сеанса: один POST ─────────────

for (const version of ['1.1', '1.2'] as const) {
  test(`SOAP ${version}: sessionRef — ровно один POST метода с ключом сеанса на месте sessionID, внутренний вход и закрытие не вызываются, ключ в выдаче нет; семь операций`, async () => {
    for (const op of OPS) {
      const kit = rig({ version, replies: [xmlReply(op.name, op.ok, version)] });
      const result: CycleFrame = await kit.run(entryOf(op.name), { ...op.args, sessionRef: kit.openRef() });
      assert.equal(result.isError, undefined, op.name);
      assert.equal(kit.calls.length, 1, `${op.name}: один POST`);
      assert.equal(new TextDecoder().decode(kit.calls[0]!.request.body), xmlRequest({ version, method: op.name, fields: [['sessionID', EXPLICIT_SESSION], ...op.fields] }), `${op.name}: тело`);   // `!`: один POST проверен строкой выше
      assert.deepEqual(kit.calls.map((call) => call.options.phase), ['method']);
      assert.equal((result.structuredContent.mcp as McpInfo).close, undefined, 'внутреннего цикла не было — поля close нет');
      assert.ok(!JSON.stringify(result).includes(EXPLICIT_SESSION), 'ключ сеанса не выдаётся');
    }
  });
}

test('sessionRef: без квитанции записи и Fault — исход unknown (чтения: Absent / null) после ровно одного POST; повторов нет; ключ и текст Fault в выдаче нет', async () => {
  for (const op of OPS) {
    const silent = rig({ replies: [xmlReply(op.name, '')] });
    const absent: CycleFrame = await silent.run(entryOf(op.name), { ...op.args, sessionRef: silent.openRef() });
    if (op.write) assert.deepEqual([absent.isError, absent.structuredContent.mcp!.outcome], [true, 'unknown'], op.name);   // `!`: у ответа без квитанции mcp есть
    else assert.deepEqual([absent.isError, (absent.structuredContent.mcp as McpInfo).dataState], [undefined, 'absent'], op.name);
    assert.equal(silent.calls.length, 1, op.name);
    const broken = rig({ replies: [{ status: 500, body: fault({ text: FAULT_TEXT }), contentType: 'text/xml; charset=utf-8' }] });
    const failed: CycleFrame = await broken.run(entryOf(op.name), { ...op.args, sessionRef: broken.openRef() });
    assert.deepEqual([failed.isError, failed.structuredContent.error!.code, failed.structuredContent.error!.outcome, broken.calls.length], [true, 'soap_fault', outcomeOf(op), 1], op.name);
    assert.ok(!JSON.stringify(failed).includes(FAULT_TEXT) && !JSON.stringify(failed).includes(EXPLICIT_SESSION), op.name);
  }
});

test('sessionRef: чужая и просроченная ссылка — ref_invalid / ref_expired до сети (исход not_sent у записей), внутренний вход не подменяет ссылку; --internal-session=deny без ссылки — internal_session_denied; ни одного POST', async () => {
  for (const op of OPS) {
    const entry = entryOf(op.name);
    const kit = rig({ replies: [xmlReply(op.name, '')] });
    const foreign: CycleFrame = await kit.run(entry, { ...op.args, sessionRef: 'ref_чужая' });
    assert.deepEqual([foreign.isError, errorOf(foreign).code, errorOf(foreign).outcome, errorOf(foreign).closeState], [true, 'ref_invalid', op.write ? 'not_sent' : null, 'not_attempted'], op.name);
    const live = kit.openRef();
    kit.clock.advance(kit.budgets['ref-ttl'] * 1000 + 1);
    const expired: CycleFrame = await kit.run(entry, { ...op.args, sessionRef: live });
    assert.deepEqual([errorOf(expired).code, errorOf(expired).outcome], ['ref_expired', op.write ? 'not_sent' : null], op.name);
    assert.equal(kit.calls.length, 0, `${op.name}: ни одного POST (в том числе внутреннего входа)`);
    const denied = rig({ internalSession: 'deny', replies: [] });
    const refused: CycleFrame = await denied.run(entry, op.args);
    assert.deepEqual([errorOf(refused).code, errorOf(refused).outcome, denied.calls.length], ['internal_session_denied', op.write ? 'not_sent' : null, 0], op.name);
  }
});

test('внутренний цикл без sessionRef: ровно три POST (Close не расходует новый допуск) — число запросов на вызов семи операций фиксировано', async () => {
  for (const op of OPS) {
    const { run } = await callOnce({ name: op.name, args: op.args, contents: op.ok });
    assert.deepEqual(bodiesOf(run), [
      xmlRequest({ method: 'OpenSession', fields: [['userName', CREDENTIALS.username], ['password', CREDENTIALS.password]] }),
      xmlRequest({ method: op.name, fields: [['sessionID', KEYS.internal], ...op.fields] }),
      xmlRequest({ method: 'CloseSession', fields: [['sessionID', KEYS.internal]] }),
    ], op.name);
  }
});
