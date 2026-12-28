// Операторские сеансы: OpenSession и OpenSessionWithInLocale на настоящих модулях ядра с Post-двойником (session-kit.ts). Проверяется: точное тело запроса обеих версий SOAP
// (пропуск, пустая строка, значение), реквизиты оператора только из настроек (в схеме входа их нет), непрозрачная ссылка вместо ключа, отказ службы и неизвестный исход (ссылки нет, повторов нет,
// ёмкость карантина), положительная квитанция при непригодном ключе (executed_unreadable), независимость `--domain` внутреннего входа. Ожидаемые тела строятся независимо от испытуемого кода
// (expected-xml.ts). Службы нет: двойник и синтетические значения.
import assert from 'node:assert/strict';
import test from 'node:test';
import type { Failure, Json, JsonObject, Operation, SoapVersion, ToolResult, Warning } from '../contracts/kernel.d.mts';
import { fault, request } from './helpers/expected-xml.ts';
import type { FieldEntry } from './helpers/expected-xml.ts';
import { CREDENTIALS } from './helpers/integ-samples.ts';
import { stringResult } from './helpers/op-kit.ts';
import { SKEYS, bodyOf, closeReply, openReply, opOf, sessionRig } from './helpers/session-kit.ts';
import type { RigReply } from './helpers/session-kit.ts';
import { assertKeyAbsent } from './helpers/leak-detect.ts';
import { xmlReply } from './helpers/integ-samples.ts';

const OPEN = opOf('OpenSession');
const LOCALE = opOf('OpenSessionWithInLocale');
type Mcp = { readonly outcome?: string; readonly dataState?: string; readonly warnings?: readonly Warning[] };
/** Данные ответа открытия сеанса и отказа службы: у отказа и неизвестного исхода `Value` (и сами данные) отсутствуют, поэтому поля необязательны. */
type Data = { readonly Result: number; readonly ErrorMessage?: string; readonly Value?: { readonly RootOrgUnitID: string; readonly RootTerritoryID: string; readonly sessionRef: string } };
type View = { readonly data?: Data; readonly mcp?: Mcp };
// `as`: у отказа ядра в `structuredContent` есть `error` (ветвь Failure), у выдачи — `mcp` и, не всегда, `data`; проверки читают поля своей ветви через `!` (иначе TypeError, как и раньше).
const errorOf = (frame: { readonly structuredContent: object }) => (frame.structuredContent as Failure).error;
const REF = /^ses_[A-Za-z0-9_-]{20,}$/;
const CRED_FIELDS: readonly FieldEntry[] = [['userName', CREDENTIALS.username], ['password', CREDENTIALS.password]];
const faultReply = (version: SoapVersion = '1.1') => ({ status: 500, body: fault({ version, text: 'SYNTH-FAULT-TEXT' }), contentType: version === '1.1' ? 'text/xml; charset=utf-8' : 'application/soap+xml; charset=utf-8' });

test('OpenSession: точное тело запроса в обеих версиях SOAP — пропуск domain, пустая строка и значение различаются; реквизиты — из настроек, в порядке WSDL (domain, userName, password)', async () => {
  const cases: readonly (readonly [args: JsonObject, fields: readonly FieldEntry[]])[] = [[{}, [['domain', undefined], ...CRED_FIELDS]], [{ domain: '' }, [['domain', ''], ...CRED_FIELDS]], [{ domain: 'Организация & <1>' }, [['domain', 'Организация & <1>'], ...CRED_FIELDS]]];
  for (const version of ['1.1', '1.2'] as const) {
    for (const [args, fields] of cases) {
      const kit = sessionRig({ version, replies: [openReply({ version })] });
      const frame = await kit.run(OPEN, args);
      assert.equal(frame.isError, undefined, `SOAP ${version} ${JSON.stringify(args)}`);
      assert.equal(kit.calls.length, 1);
      assert.equal(bodyOf(kit), request({ version, method: 'OpenSession', fields }), `SOAP ${version} ${JSON.stringify(args)}: тело`);
      const { contentType, soapAction } = kit.calls[0]!.request;   // `!`: был один POST
      if (version === '1.1') assert.deepEqual([contentType.split(';')[0], soapAction], ['text/xml', '"http://parsec.ru/Parsec3IntergationService/OpenSession"']);
      else assert.deepEqual([contentType.split(';')[0], contentType.includes('action="http://parsec.ru/Parsec3IntergationService/OpenSession"'), soapAction ?? null], ['application/soap+xml', true, null]);
    }
  }
});

test('OpenSessionWithInLocale: тело запроса в обеих версиях — domain, userName, password, locale в порядке WSDL; пропуск и пустая строка locale различаются; MCP язык не проверяет (неизвестное значение уходит как есть)', async () => {
  const cases: readonly (readonly [args: JsonObject, fields: readonly FieldEntry[]])[] = [[{}, [['domain', undefined], ...CRED_FIELDS, ['locale', undefined]]], [{ locale: 'en-US' }, [['domain', undefined], ...CRED_FIELDS, ['locale', 'en-US']]], [{ domain: '', locale: '' }, [['domain', ''], ...CRED_FIELDS, ['locale', '']]],
    [{ domain: 'D', locale: 'xx-QQ' }, [['domain', 'D'], ...CRED_FIELDS, ['locale', 'xx-QQ']]]];
  for (const version of ['1.1', '1.2'] as const) {
    for (const [args, fields] of cases) {
      const kit = sessionRig({ version, replies: [openReply({ method: 'OpenSessionWithInLocale', version })] });
      const frame = await kit.run(LOCALE, args);
      assert.equal(frame.isError, undefined, `SOAP ${version} ${JSON.stringify(args)}`);
      assert.equal(bodyOf(kit), request({ version, method: 'OpenSessionWithInLocale', fields }), `SOAP ${version} ${JSON.stringify(args)}: тело`);
    }
  }
});

test('схема входа: у открывателей только domain (и locale), additionalProperties=false; userName, password, sessionRef, sessionID, domain-вне-строки отвергаются invalid_arguments с исходом not_sent без POST и без отражения значений', async () => {
  for (const [op, props] of [[OPEN, ['domain']], [LOCALE, ['domain', 'locale']]] as const) {
    // `as`: JsonSchema — общий JsonObject; у схемы входа открывателя `properties` — объект, `required` (если есть) — массив.
    assert.deepEqual(Object.keys(op.inputSchema.properties as JsonObject), props, op.name);
    assert.equal(op.inputSchema.additionalProperties, false, op.name);
    assert.ok(!((op.inputSchema.required ?? []) as readonly Json[]).length, `${op.name}: все аргументы необязательны`);
    for (const args of [{ userName: 'SYNTH-ATTACKER-NAME' }, { password: 'SYNTH-ATTACKER-PASS-1' }, { sessionRef: 'ses_x' }, { sessionID: SKEYS.session }, { domain: 7 }, { domain: null }]) {
      const kit = sessionRig({ replies: [openReply()] });
      const frame = await kit.run(op, args);
      assert.deepEqual([frame.isError, errorOf(frame).code, errorOf(frame).phase, errorOf(frame).outcome, kit.calls.length], [true, 'invalid_arguments', 'validate', 'not_sent', 0], `${op.name} ${JSON.stringify(args)}`);
      assert.ok(!JSON.stringify(frame).includes('SYNTH-ATTACKER'), 'значение аргумента не отражается');
    }
  }
});

test('успешное открытие: data = Result, Value{RootOrgUnitID, RootTerritoryID, sessionRef}; sessionRef — непрозрачный случайный токен, ключа сеанса (во всех формах GUID) и пароля нигде нет; content — полная копия structuredContent; две сессии — две разные ссылки', async () => {
  const kit = sessionRig({ replies: [openReply({ key: SKEYS.session }), openReply({ key: SKEYS.second })] });
  const first = await kit.run(OPEN, {});
  const second = await kit.run(OPEN, {});
  for (const [frame, key] of [[first, SKEYS.session], [second, SKEYS.second]] as const) {
    assert.equal(frame.isError, undefined);
    const { data, mcp } = frame.structuredContent as View;
    assert.deepEqual(Object.keys(data!).sort(), ['Result', 'Value']);
    assert.deepEqual(Object.keys(data!.Value!).sort(), ['RootOrgUnitID', 'RootTerritoryID', 'sessionRef']);
    assert.deepEqual([data!.Result, data!.Value!.RootOrgUnitID, data!.Value!.RootTerritoryID, mcp!.warnings], [0, SKEYS.root, SKEYS.territory, undefined]);
    assert.match(data!.Value!.sessionRef, REF);
    assert.equal(frame.content[0].text, JSON.stringify(frame.structuredContent));
    assertKeyAbsent(JSON.stringify(frame), 'выдача', key);
    assert.ok(!JSON.stringify(frame).includes(CREDENTIALS.password) && !JSON.stringify(frame).includes(CREDENTIALS.username));
  }
  assert.notEqual((first.structuredContent as View).data!.Value!.sessionRef, (second.structuredContent as View).data!.Value!.sessionRef);
  assert.equal(kit.calls.length, 2, 'ровно по одному POST на открытие, внутреннего цикла нет');
  // ссылка пригодна как sessionRef: разрешается хранилищем как вид session
  assert.doesNotThrow(() => kit.refs.resolve((first.structuredContent as View).data!.Value!.sessionRef, 'session'));
  assert.throws(() => kit.refs.resolve((first.structuredContent as View).data!.Value!.sessionRef, 'report'), { code: 'ref_invalid' }, 'чужой вид ссылки не принимается');
});

test('отказ службы (неверный пароль): Result=-1, Result>0, отказ с Value, содержащим ключ, — isError, outcome rejected, точные Result и ErrorMessage; ссылки нет, ключа в выдаче нет, один POST, повторов нет, ёмкость освобождена (отказ службы ≠ отказ настроек)', async () => {
  const kit = sessionRig({ budgets: { 'max-refs': 1 }, replies: [openReply({ result: -1, message: 'неверный пароль', value: null }), openReply({ result: 7, message: 'код 7', value: null }),
    openReply({ result: -1, message: 'отказ', key: SKEYS.second }), openReply({ key: SKEYS.session })] });
  const expected = [[-1, 'неверный пароль'], [7, 'код 7'], [-1, 'отказ']];
  for (const [index, [code, message]] of expected.entries()) {
    const frame = await kit.run(OPEN, {});
    assert.deepEqual([frame.isError, (frame.structuredContent as View).mcp!.outcome, (frame.structuredContent as View).data!.Result, (frame.structuredContent as View).data!.ErrorMessage, 'error' in frame.structuredContent], [true, 'rejected', code, message, false]);
    assert.equal(kit.calls.length, index + 1, 'по одному POST на вызов');
    assert.ok(!JSON.stringify(frame).includes('sessionRef'), 'ссылки нет');
    assertKeyAbsent(JSON.stringify(frame), 'отказ с Value', SKEYS.second);
  }
  const ok = await kit.run(OPEN, {});
  assert.equal(ok.isError, undefined, 'после отказов места в хранилище хватает (max-refs=1): резерв освобождён');
});

test('неизвестный исход открытия: Fault, HTTP 503, обрыв, ответ без результата, нечисловой Result, nil — ссылки нет, исход unknown, ровно один POST (повторов нет), ключ и текст Fault не выдаются; карантин занимает место (ref_capacity до сети, not_sent) и не снимается локальным сроком', async () => {
  const scenarios: readonly (readonly [label: string, setup: { replies: readonly RigReply[] }, pick: (frame: ToolResult) => unknown[], want: readonly unknown[]])[] = [
    ['Fault', { replies: [faultReply()] }, (frame) => [errorOf(frame).code, errorOf(frame).outcome], ['soap_fault', 'unknown']],
    ['HTTP 503', { replies: [{ status: 503, body: 'недоступно', contentType: 'text/plain' }] }, (frame) => [errorOf(frame).code, errorOf(frame).outcome], ['http_status', 'unknown']],
    ['обрыв (ответа нет)', { replies: [] }, (frame) => [errorOf(frame).code, errorOf(frame).outcome], ['transport_failed', 'unknown']],
    ['нет OpenSessionResult', { replies: [xmlReply('OpenSession', '')] }, (frame) => [(frame.structuredContent as View).mcp!.outcome, (frame.structuredContent as View).mcp!.dataState], ['unknown', 'absent']],
    ['Result не число', { replies: [xmlReply('OpenSession', '<OpenSessionResult><Result>abc</Result></OpenSessionResult>')] }, (frame) => [errorOf(frame).code, errorOf(frame).outcome], ['bad_receipt', 'unknown']],
    ['xsi:nil', { replies: [xmlReply('OpenSession', '<OpenSessionResult xmlns:i="http://www.w3.org/2001/XMLSchema-instance" i:nil="true"/>')] }, (frame) => [frame.isError, (errorOf(frame) ?? (frame.structuredContent as View).mcp).outcome], [true, 'unknown']],
  ];
  for (const [label, setup, pick, want] of scenarios) {
    const kit = sessionRig({ budgets: { 'max-refs': 1 }, replies: setup.replies });
    const frame = await kit.run(OPEN, {});
    assert.equal(frame.isError, true, label);
    assert.deepEqual(pick(frame), want, label);
    assert.equal(kit.calls.length, 1, `${label}: один POST, повтора нет`);
    assert.ok(!JSON.stringify(frame).includes('SYNTH-FAULT-TEXT') && !JSON.stringify(frame).includes('sessionRef'), `${label}: текста Fault и ссылки нет`);
    const next = await kit.run(OPEN, {});
    assert.deepEqual([errorOf(next).code, errorOf(next).outcome, errorOf(next).phase, kit.calls.length], ['ref_capacity', 'not_sent', 'resolve', 1], `${label}: карантин занимает место, второй вызов не доходит до сети`);
    kit.clock.advance(kit.budgets['ref-ttl'] * 1000 * 10);
    const later = await kit.run(OPEN, {});
    assert.equal(errorOf(later).code, 'ref_capacity', `${label}: локальный срок карантин не снимает`);
  }
});

test('положительная квитанция при непригодном ключе или непрочитанном ответе — executed_unreadable (не успех, не rejected), ссылки нет, ключ не выдаётся, один POST; место остаётся занятым', async () => {
  const session = (inner: string) => `<OpenSessionResult><Result>0</Result><Value>${inner}</Value></OpenSessionResult>`;
  const roots = `<RootOrgUnitID>${SKEYS.root}</RootOrgUnitID><RootTerritoryID>${SKEYS.territory}</RootTerritoryID>`;
  const bad: readonly (readonly [label: string, contents: string])[] = [
    ['нет Value', '<OpenSessionResult><Result>0</Result></OpenSessionResult>'],
    ['SessionID не GUID', session(`<SessionID>не-guid</SessionID>${roots}`)],
    ['два SessionID', session(`<SessionID>${SKEYS.session}</SessionID><SessionID>${SKEYS.second}</SessionID>${roots}`)],
    ['лишнее поле рядом с корневыми GUID (ключ пригоден, ответ нет)', session(`<SessionID>${SKEYS.session}</SessionID>${roots}<ЛИШНЕЕ>1</ЛИШНЕЕ>`)],
  ];
  for (const [label, contents] of bad) {
    const kit = sessionRig({ budgets: { 'max-refs': 1 }, replies: [xmlReply('OpenSession', contents)] });
    const frame = await kit.run(OPEN, {});
    assert.deepEqual([frame.isError, errorOf(frame).outcome, errorOf(frame).phase, kit.calls.length], [true, 'executed_unreadable', 'method', 1], label);
    assertKeyAbsent(JSON.stringify(frame), label, SKEYS.session);
    assert.ok(!JSON.stringify(frame).includes('sessionRef'), `${label}: ссылки нет`);
    assert.equal(errorOf(await kit.run(OPEN, {})).code, 'ref_capacity', `${label}: место занято карантином`);
    assert.equal(kit.calls.length, 1, `${label}: второго POST нет`);
  }
});

test('ключ сеанса, совпавший с другим полем ответа (RootOrgUnitID = SessionID), не выдаётся: unsafe_output, исход executed_unreadable, ссылки нет, ключа в выдаче нет', async () => {
  const reflect = xmlReply('OpenSession', `<OpenSessionResult><Result>0</Result><Value><SessionID>${SKEYS.session}</SessionID><RootOrgUnitID>${SKEYS.session.toUpperCase()}</RootOrgUnitID><RootTerritoryID>${SKEYS.territory}</RootTerritoryID></Value></OpenSessionResult>`);
  const kit = sessionRig({ replies: [reflect] });
  const frame = await kit.run(OPEN, {});
  assert.deepEqual([frame.isError, errorOf(frame).code, errorOf(frame).outcome, 'data' in frame.structuredContent, kit.calls.length], [true, 'unsafe_output', 'executed_unreadable', false, 1]);
  assertKeyAbsent(JSON.stringify(frame), 'отражение ключа', SKEYS.session);
});

test('--domain относится только к внутреннему входу S1: явный OpenSession его в запрос не подставляет, а внутренний вход S1 при allow подставляет; оба цикла в одном процессе независимы (3 POST у S1)', async () => {
  const kit = sessionRig({ domain: 'INTERNAL-DOMAIN-77', internalSession: 'allow',
    replies: [openReply({ key: SKEYS.session }), openReply({ key: SKEYS.second }), xmlReply('GetFreeStockIdentifier', stringResult('GetFreeStockIdentifier', { result: 0, value: 'код' })), closeReply()] });
  const explicit = await kit.run(OPEN, {});
  assert.equal(explicit.isError, undefined);
  assert.ok(!bodyOf(kit, 0).includes('INTERNAL-DOMAIN-77'), 'явный вход без --domain');
  const s1 = await kit.run(opOf('GetFreeStockIdentifier'), { expectedAccessGroupID: '00000000-0000-0000-0000-000000000000' });
  assert.equal(s1.isError, undefined);
  assert.equal(kit.calls.length, 4, 'явный вход — 1 POST, S1 — 3 POST');
  assert.ok(bodyOf(kit, 1).includes('<domain>INTERNAL-DOMAIN-77</domain>'), 'внутренний вход несёт --domain');
  assert.ok(bodyOf(kit, 2).includes(`<sessionID>${SKEYS.second}</sessionID>`), 'метод S1 идёт по ключу внутреннего сеанса, а не явного');
});

test('внутренние декларации ядра (OpenSession, CloseSession) и операции набора операторских сеансов согласованы: те же поля запроса и ответа, QName, lifecycle, замена ключа; операция реестра — единственное публичное определение', async () => {
  const { buildInternalOps } = await import('../src/kernel/bootstrap-internal.ts');
  const { REGISTRY } = await import('../src/registry.ts');
  const internal = buildInternalOps(REGISTRY);
  const shape = (op: Operation) => JSON.stringify({ request: op.request, response: op.response, lifecycle: op.lifecycle, projection: op.projection, sessionClass: op.sessionClass, effect: op.effect, resultPolicy: op.resultPolicy });
  assert.equal(shape(internal.open), shape(OPEN));
  assert.equal(shape(internal.close), shape(opOf('CloseSession')));
  assert.equal(REGISTRY.filter((entry) => entry.operation !== undefined && entry.operation.lifecycle?.kind === 'session' && entry.operation.lifecycle.action === 'open').length, 2);
});
