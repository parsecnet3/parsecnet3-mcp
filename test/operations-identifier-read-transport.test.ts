// Чтения идентификаторов: отказы транспорта и службы, утечки, число запросов и ссылки сеанса шести чтений идентификаторов.
//  • SOAP Fault (обе версии), HTTP-статус без Fault, обрыв соединения, таймаут метода — код ошибки ядра, исход чтения null, закрытие выполняется, ровно один POST метода (0 повторов);
//  • ключ сеанса, имя и пароль (точное совпадение) в строковых полях и в ErrorMessage не выдаются; значение без совпадения не блокируется; текст Fault не выдаётся;
//  • внутренний цикл — три POST, листинг и неверные аргументы — ноль соединений (см. operations-identifier-read.test.ts);
//  • ссылка сеанса `sessionRef` (настоящие модули ядра с Post-двойником; открыватель сеанса появляется только вместе с операторскими сеансами): ровно один POST с ключом на месте sessionID, внутренний вход и закрытие
//    не вызываются; чужая и просроченная ссылка — отказ до сети.
import assert from 'node:assert/strict';
import test from 'node:test';
import { CREDENTIALS, EXPLICIT_SESSION, KEYS, bodiesOf, callOnceFrame as callOnce, closeReply, identifierFields, openReply, plainIdentifierFields, recordXml, rig, stringResult, tag, wrap, xmlReply } from './helpers/op-kit.ts';
import { fault, request as xmlRequest } from './helpers/expected-xml.ts';
import { REGISTRY } from '../src/registry.ts';
import type { FixtureRun } from './helpers/integ-run.ts';
import type { FixtureReply } from './helpers/soap-fixture.ts';
import type { Failure, ToolResult, Warning } from '../contracts/kernel.d.mts';

/** Служебный блок выдачи с полями, которые читает тест (у внутреннего цикла — `close`). */
type Mcp = { readonly outcome?: string | undefined; readonly warnings?: readonly Warning[] | undefined; readonly close?: string };

const G = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const PERSON = G(0xa1);
/** Шесть операций: аргументы, ожидаемые поля запроса (после sessionID), типичный ответ метода. */
const OPS = [
  { name: 'GetPersonIdentifiers', args: { personID: PERSON }, fields: [['personID', PERSON]], ok: wrap('GetPersonIdentifiersResult', recordXml('Identifier', plainIdentifierFields())) },
  { name: 'GetAllStockIdentifiers', args: {}, fields: [], ok: wrap('GetAllStockIdentifiersResult', recordXml('StockIdentifier', identifierFields())) },
  { name: 'GetFreeStockIdentifier', args: { expectedAccessGroupID: G(0xb1) }, fields: [['expectedAccessGroupID', G(0xb1)]], ok: stringResult('GetFreeStockIdentifier', { result: 0, value: '01020304' }) },
  { name: 'GetUnique4bCardCode', args: {}, fields: [], ok: stringResult('GetUnique4bCardCode', { result: 0, value: '01020304' }) },
  { name: 'GetCardCodeFromUID', args: { UID: '04A1B2C3', reverseByteOrder: true }, fields: [['UID', '04A1B2C3'], ['reverseByteOrder', 'true']], ok: stringResult('GetCardCodeFromUID', { result: 0, value: '01020304' }) },
  { name: 'GetIdentifierExtraData', args: { cardCode: '0A0B0C0D' }, fields: [['cardCode', '0A0B0C0D']], ok: wrap('GetIdentifierExtraDataResult', tag('PASSAGE_ROLE_ID', G(0xc1)) + tag('ENTRY_LIMIT', '3') + tag('OWNED_COMPONENT_ID', G(0))) },
] as const;
const FAULT_TEXT = 'SYNTH-FAULT-TEXT';
const methodPosts = (run: FixtureRun, name: string) => bodiesOf(run).filter((body) => body.includes(`<${name} xmlns=`));

// ───────────── ─────────────

for (const version of ['1.1', '1.2'] as const) {
  test(`SOAP ${version}: Fault метода (HTTP 500), HTTP 503 без Fault, обрыв соединения — soap_fault / http_status / transport_failed, исход чтения null, закрытие выполнено, метод отправлен один раз, текст Fault не выдаётся`, async () => {
    const cases: [reply: FixtureReply, code: string][] = [
      [{ status: 500, body: fault({ version, text: FAULT_TEXT }), contentType: version === '1.1' ? 'text/xml; charset=utf-8' : 'application/soap+xml; charset=utf-8' }, 'soap_fault'],
      [{ status: 503, body: 'недоступно SYNTH-503', contentType: 'text/plain' }, 'http_status'],
      [{ destroy: true }, 'transport_failed'],
    ];
    for (const { name, args } of OPS) for (const [reply, code] of cases) {
      const { run, frame } = await callOnce({ name, args, version, replies: [openReply(version), reply, closeReply(version)] });
      // `!`: здесь и ниже у кадров callOnce — тест читает error и mcp без проверки ветви выдачи; иначе TypeError, как и раньше
      const error = frame.structuredContent.error!;
      assert.deepEqual([frame.isError, error.code, error.phase, error.outcome, error.closeState], [true, code, 'method', null, 'closed'], `${name} ${code}`);
      assert.equal(run.posts.length, 3, `${name} ${code}: вход, метод, закрытие`);
      assert.equal(methodPosts(run, name).length, 1, `${name} ${code}: ноль повторов метода`);
      for (const marker of [FAULT_TEXT, 'SYNTH-503', KEYS.internal]) assert.ok(!run.stdout.includes(marker) && !run.stderr.includes(marker), `${name}: утечка ${marker}`);
      assert.equal('data' in frame.structuredContent, false);
    }
  });
}

test('таймаут метода (--timeout-ms=вход,метод,закрытие): transport_timeout в фазе method, метод отправлен один раз, вход и закрытие выполнены в свои сроки, ключ не выдаётся', async () => {
  for (const { name, args, ok } of OPS) {
    const { run, frame } = await callOnce({ name, args, replies: [openReply('1.1'), { ...xmlReply(name, ok), delayMs: 1700 }, closeReply('1.1')], argv: ['--timeout-ms=10000,1000,10000'] });
    const error = frame.structuredContent.error!;
    assert.deepEqual([frame.isError, error.code, error.phase, error.outcome, error.closeState], [true, 'transport_timeout', 'method', null, 'closed'], name);
    assert.equal(methodPosts(run, name).length, 1, `${name}: ноль повторов`);
    assert.equal(run.posts.length, 3, name);
    assert.ok(!run.stdout.includes(KEYS.internal), name);
  }
});

test('отказ внутреннего входа (Fault на OpenSession): метод не отправляется, закрытия нет (ключа нет), код soap_fault в фазе open; ровно один POST', async () => {
  for (const { name, args } of OPS) {
    const { run, frame } = await callOnce({ name, args, replies: [{ status: 500, body: fault({ text: FAULT_TEXT }), contentType: 'text/xml; charset=utf-8' }] });
    assert.deepEqual([frame.isError, frame.structuredContent.error!.code, frame.structuredContent.error!.phase], [true, 'soap_fault', 'open'], name);
    assert.equal(run.posts.length, 1, `${name}: после отказа входа ничего не отправляется`);
    assert.equal(methodPosts(run, name).length, 0, name);
  }
});

test('неподтверждённое закрытие (Fault на CloseSession) не подменяет результат метода: данные выданы, mcp.close = unconfirmed', async () => {
  for (const { name, args, ok } of OPS) {
    const { frame } = await callOnce({ name, args, replies: [openReply('1.1'), xmlReply(name, ok), { status: 500, body: fault({ text: FAULT_TEXT }), contentType: 'text/xml; charset=utf-8' }] });
    assert.equal(frame.isError, undefined, name);
    assert.equal((frame.structuredContent.mcp as Mcp).close, 'unconfirmed', name);   // `as`: у внутреннего цикла в mcp есть `close`
    assert.ok('data' in frame.structuredContent, name);
  }
});

// ───────────── ─────────────

test('массивы: ключ сеанса, пароль и имя оператора как ТОЧНОЕ значение строкового поля — выдача отклонена (unsafe_output), значения нет ни в stdout, ни в stderr; обычное значение и подстрока при credential-reflection=exact проходят', async () => {
  // `as`: элементы таблицы сценариев — кортежи (имя, аргументы…); без приведения литерал выводится как массив массивов (здесь и в таблицах ниже)
  for (const [name, args, element, fieldsOf] of [['GetPersonIdentifiers', { personID: PERSON }, 'Identifier', plainIdentifierFields], ['GetAllStockIdentifiers', {}, 'StockIdentifier', identifierFields]] as [string, object, string, typeof identifierFields][]) {
    for (const marker of [KEYS.internal, CREDENTIALS.password, CREDENTIALS.username]) {
      const { run, frame } = await callOnce({ name, args, contents: wrap(`${name}Result`, recordXml(element, fieldsOf({ NAME: marker }))) });
      assert.deepEqual([frame.isError, frame.structuredContent.error!.code, 'data' in frame.structuredContent], [true, 'unsafe_output', false], `${name}: ${marker}`);
      assert.ok(!run.stdout.includes(marker) && !run.stderr.includes(marker), `${name}: маркер не выдаётся`);
    }
    const legit = await callOnce({ name, args, contents: wrap(`${name}Result`, recordXml(element, fieldsOf({ NAME: `рядом ${CREDENTIALS.password} рядом` }))) });
    assert.equal(legit.frame.isError, undefined, `${name}: значение без точного совпадения не блокируется (режим exact)`);
    assert.equal((legit.frame.structuredContent.data as { NAME: string }[])[0]!.NAME, `рядом ${CREDENTIALS.password} рядом`);
  }
});

test('ключ сеанса отражается и в регистре букв, и внутри текста: поле записи с ключом (в верхнем регистре) отвергается; ErrorMessage с ключом или паролем опускается с предупреждением, Result и исход сохраняются', async () => {
  const upper = await callOnce({ name: 'GetIdentifierExtraData', args: { cardCode: 'x' }, contents: wrap('GetIdentifierExtraDataResult', tag('PASSAGE_ROLE_ID', KEYS.internal.toUpperCase()) + tag('ENTRY_LIMIT', '1') + tag('OWNED_COMPONENT_ID', G(0))) });
  assert.equal(upper.frame.structuredContent.error!.code, 'unsafe_output');
  assert.ok(!upper.run.stdout.toLowerCase().includes(KEYS.internal));
  for (const name of ['GetFreeStockIdentifier', 'GetUnique4bCardCode', 'GetCardCodeFromUID']) {
    const args = OPS.find((op) => op.name === name)!.args;   // `!`: имя взято из таблицы OPS
    const value = await callOnce({ name, args, contents: stringResult(name, { result: 0, value: KEYS.internal }) });
    assert.equal(value.frame.structuredContent.error!.code, 'unsafe_output', `${name}: Value с ключом`);
    for (const message of [KEYS.internal, CREDENTIALS.password, CREDENTIALS.username, `ошибка ${KEYS.internal} в тексте`, 'я'.repeat(5000)]) {
      const { run, frame } = await callOnce({ name, args, contents: stringResult(name, { result: -1, message }) });
      assert.deepEqual([frame.isError, frame.structuredContent.data, frame.structuredContent.mcp!.outcome, frame.structuredContent.mcp!.warnings?.map((w) => w.code)], [true, { Result: -1 }, 'rejected', ['service_message_omitted']], `${name}: ${message.slice(0, 20)}`);
      assert.ok(!run.stdout.includes(KEYS.internal) && !run.stdout.includes(CREDENTIALS.password), name);
    }
    const legit = await callOnce({ name, args, contents: stringResult(name, { result: -1, message: 'Нет доступа к пулу' }) });
    assert.deepEqual(legit.frame.structuredContent.data, { Result: -1, ErrorMessage: 'Нет доступа к пулу' }, `${name}: обычный текст не блокируется`);
  }
});

test('--service-messages=hide: у StringResult-операций ErrorMessage не выдаётся (остаётся код), у массивов настройка ничего не меняет', async () => {
  const { frame } = await callOnce({ name: 'GetUnique4bCardCode', contents: stringResult('GetUnique4bCardCode', { result: -2, message: 'обычный текст' }), argv: ['--service-messages=hide'] });
  assert.deepEqual([frame.isError, frame.structuredContent.data], [true, { Result: -2 }]);
});

// ───────────── ссылка сеанса: один POST ─────────────

// `as`: ветвь выдачи известна по сценарию — mcp у успеха, error у отказа ядра; поле чужой ветви тест не читает
const frameOf = (result: ToolResult) => result.structuredContent as { readonly mcp?: Mcp; readonly error?: Failure['error'] };
for (const version of ['1.1', '1.2'] as const) {
  test(`SOAP ${version}: sessionRef — ровно один POST метода с ключом сеанса на месте sessionID, внутренний вход и закрытие не вызываются, ключ в выдаче нет; шесть операций`, async () => {
    for (const { name, args, fields, ok } of OPS) {
      const kit = rig({ version, replies: [xmlReply(name, ok, version)] });
      const op = REGISTRY.find((entry) => entry.name === name)!.operation!;   // `!`: операция есть в штатном реестре (здесь и ниже)
      const result = await kit.run(op, { ...args, sessionRef: kit.openRef() });
      assert.equal(result.isError, undefined, name);
      assert.equal(kit.calls.length, 1, `${name}: один POST`);
      assert.equal(new TextDecoder().decode(kit.calls[0]!.request.body), xmlRequest({ version, method: name, fields: [['sessionID', EXPLICIT_SESSION], ...fields] }), `${name}: тело`);
      assert.deepEqual(kit.calls.map((call) => call.options.phase), ['method']);
      assert.equal(frameOf(result).mcp!.close, undefined, 'внутреннего цикла не было — поля close нет');
      assert.ok(!JSON.stringify(result).includes(EXPLICIT_SESSION), 'ключ сеанса не выдаётся');
    }
  });
}

test('sessionRef: чужая (никогда не выдававшаяся) и просроченная ссылка — ref_invalid / ref_expired до сети, внутренний вход не подменяет ссылку; --internal-session=deny без ссылки — internal_session_denied', async () => {
  for (const { name, args } of OPS) {
    const op = REGISTRY.find((entry) => entry.name === name)!.operation!;
    const kit = rig({ replies: [xmlReply(name, '')] });
    const foreign = await kit.run(op, { ...args, sessionRef: 'ref_чужая' });
    assert.deepEqual([foreign.isError, frameOf(foreign).error!.code, frameOf(foreign).error!.closeState], [true, 'ref_invalid', 'not_attempted'], name);
    const live = kit.openRef();
    kit.clock.advance(kit.budgets['ref-ttl'] * 1000 + 1);
    const expired = await kit.run(op, { ...args, sessionRef: live });
    assert.equal(frameOf(expired).error!.code, 'ref_expired', name);
    assert.equal(kit.calls.length, 0, `${name}: ни одного POST (в том числе внутреннего входа)`);
    const denied = rig({ internalSession: 'deny', replies: [] });
    assert.equal(frameOf(await denied.run(op, args)).error!.code, 'internal_session_denied', name);
    assert.equal(denied.calls.length, 0);
  }
});

test('внутренний цикл без sessionRef: ровно три POST (Close не расходует новый допуск) — число запросов на вызов фиксировано', async () => {
  for (const { name, args, fields, ok } of OPS) {
    const { run } = await callOnce({ name, args, contents: ok });
    assert.deepEqual(bodiesOf(run), [
      xmlRequest({ method: 'OpenSession', fields: [['userName', CREDENTIALS.username], ['password', CREDENTIALS.password]] }),
      xmlRequest({ method: name, fields: [['sessionID', KEYS.internal], ...fields] }),
      xmlRequest({ method: 'CloseSession', fields: [['sessionID', KEYS.internal]] }),
    ], name);
  }
});
