// Чтения территории (топология, подгруппы доступа, состояние оборудования; S1): отказы транспорта и службы, утечки, число запросов и ссылки сеанса четырёх чтений.
//  • SOAP Fault (обе версии), HTTP-статус без Fault, обрыв, таймаут метода — код ошибки ядра, исход чтения null (значимого исхода записи у чтения нет), закрытие выполняется, метод отправлен ровно один раз
//    (0 повторов); отказ службы (Fault) и отсутствие результата (Absent) — РАЗНЫЕ исходы; отказ внутреннего входа — метод не отправляется;
//  • ПЕРЕД поиском маркеров утверждается точный код, фаза, исход и число POST. Ключ сеанса (в любом регистре и внутри фразы) отвергается в КАЖДОМ режиме --credential-reflection; имя и пароль оператора —
//    только режимами exact (целиком) / substring / off (не проверяются); значения топологии и оборудования в stderr, журналы и ошибки MCP не попадают (только в data успешной выдачи);
//  • ссылка сеанса `sessionRef` (настоящие модули ядра с Post-двойником): один POST, внутренний вход и закрытие не вызываются, ключ в выдаче нет; чужая и просроченная ссылка — отказ до сети;
//  • --service-messages=hide на массивах ничего не меняет (поля ErrorMessage у результата нет).
import assert from 'node:assert/strict';
import test from 'node:test';
import { CREDENTIALS, EXPLICIT_SESSION, KEYS, bodiesOf, callOnce as callOnceRaw, callOnceFrame as callOnce, closeReply, openReply, rig, xmlReply } from './helpers/op-kit.ts';
import { fault, request as xmlRequest } from './helpers/expected-xml.ts';
import type { FieldEntry } from './helpers/expected-xml.ts';
import type { CallOnceOptions } from './helpers/op-kit.ts';
import type { FixtureRun } from './helpers/integ-run.ts';
import type { FixtureReply } from './helpers/soap-fixture.ts';
import type { CycleFrame } from './helpers/op-cycles.ts';
import type { Json, JsonObject, SoapVersion } from '../contracts/kernel.d.mts';
import { REGISTRY } from '../src/registry.ts';
import { G, NAMES, OPERATIONS, hierarchyReply, replyFor, statesReply, subGroupsReply, subItemsReply, syntheticSpecs } from './helpers/territory-reads-kit.ts';
import type { OperationName } from './helpers/territory-reads-kit.ts';

const FAULT_TEXT = 'SYNTH-FAULT-TEXT';
/** Типичный успешный ответ каждой операции: одна запись с маркерами. */
const MARK = 'SYNTH-TOPO-MARKER';
const OK = Object.freeze({
  GetTerritoriesHierarhy: hierarchyReply([['component', { NAME: `${MARK}-H`, DESC: `${MARK}-D` }]]),
  GetTerritorySubItems: subItemsReply([['territory', { NAME: `${MARK}-S`, DESC: `${MARK}-D` }]]),
  GetSubAccessGroups: subGroupsReply([{ SubGroupID: G(0x61), ScheduleID: G(0x62), Territories: [G(0x63)] }]),
  GetHardwareState: statesReply([{ TerritoryID: G(0x64), State: '4097' }]),
});
// Кадр с полями `mcp.dataState` и `mcp.close` (у `CycleFrame` их нет).
type Frame = Omit<CycleFrame, 'structuredContent'> & { readonly structuredContent: CycleFrame['structuredContent'] & { readonly mcp?: { readonly dataState?: string | undefined; readonly close?: string | undefined } } };
type Op = { readonly name: OperationName; readonly args: JsonObject; readonly fields: readonly FieldEntry[]; readonly ok: string };
type TextOp = { readonly name: OperationName; readonly reply: (NAME: string) => string; readonly text: (data: Json | undefined) => string };
type GuidOp = { readonly name: OperationName; readonly variants: Readonly<Record<string, (v: string) => string>> };
type TextRows = readonly [{ readonly NAME: string }];
// `as`: ключ `name` — имя одной из четырёх операций (OPERATIONS[name].name); форма data текстовых операций — массив записей с NAME.
const OPS = NAMES.map((name) => ({ ...OPERATIONS[name], ok: OK[name] }) as Op);
const methodPosts = (run: FixtureRun, name: string) => bodiesOf(run).filter((body) => body.includes(`<${name} xmlns=`));
// `!`: `error`/`mcp` проверяемого кадра и операция штатного реестра есть по замыслу теста; иначе TypeError, как и раньше.
const errorOf = (frame: Frame) => frame.structuredContent.error!;
const mcp = (frame: Frame) => frame.structuredContent.mcp!;
const typeOf = (version: SoapVersion) => (version === '1.1' ? 'text/xml; charset=utf-8' : 'application/soap+xml; charset=utf-8');
const entryOf = (name: string) => REGISTRY.find((item) => item.name === name)!.operation!;

// ───────────── ─────────────

for (const version of ['1.1', '1.2'] as const) {
  test(`SOAP ${version}: Fault метода (HTTP 500), HTTP 503 без Fault, обрыв после отправки — soap_fault / http_status / transport_failed, исход чтения null, закрытие выполнено, метод отправлен один раз, текст Fault и ключ не выдаются`, async () => {
    const cases: readonly (readonly [reply: FixtureReply, code: string])[] = [
      [{ status: 500, body: fault({ version, text: FAULT_TEXT }), contentType: typeOf(version) }, 'soap_fault'],
      [{ status: 503, body: 'недоступно SYNTH-503', contentType: 'text/plain' }, 'http_status'],
      [{ destroy: true }, 'transport_failed'],
    ];
    for (const op of OPS) for (const [reply, code] of cases) {
      const { run, frame } = await callOnce({ name: op.name, args: op.args, version, replies: [openReply(version), reply, closeReply(version)] });
      const error = errorOf(frame);
      assert.deepEqual([frame.isError, error.code, error.phase, error.outcome, error.closeState], [true, code, 'method', null, 'closed'], `${op.name} ${code}`);
      assert.equal(run.posts.length, 3, `${op.name} ${code}: вход, метод, закрытие`);
      assert.equal(methodPosts(run, op.name).length, 1, `${op.name} ${code}: ноль повторов метода`);
      for (const marker of [FAULT_TEXT, 'SYNTH-503', KEYS.internal]) assert.ok(!run.stdout.includes(marker) && !run.stderr.includes(marker), `${op.name}: утечка ${marker}`);
      assert.equal('data' in frame.structuredContent, false);
    }
  });
}

test('отказ службы и отсутствие результата — разные исходы чтения: Fault даёт ошибку без данных (soap_fault), пропущенный элемент результата — Absent (без isError, mcp.dataState absent), оба без исхода записи и без повторов', async () => {
  for (const op of OPS) {
    const failed = await callOnce({ name: op.name, args: op.args, replies: [openReply('1.1'), { status: 500, body: fault({ text: FAULT_TEXT }), contentType: typeOf('1.1') }, closeReply('1.1')] });
    const absent = await callOnce({ name: op.name, args: op.args, contents: '' });
    assert.deepEqual([failed.frame.isError, errorOf(failed.frame).code, 'data' in failed.frame.structuredContent], [true, 'soap_fault', false], op.name);
    assert.deepEqual([absent.frame.isError, mcp(absent.frame).dataState, 'data' in absent.frame.structuredContent, mcp(absent.frame).outcome], [undefined, 'absent', false, undefined], op.name);
    assert.deepEqual([failed.run.posts.length, absent.run.posts.length], [3, 3], op.name);
  }
});

test('таймаут метода (--timeout-ms=вход,метод,закрытие): transport_timeout в фазе method, исход чтения null, метод отправлен один раз, вход и закрытие выполнены в свои сроки, ключ не выдаётся', async () => {
  for (const { name, args, ok } of OPS) {
    const { run, frame } = await callOnce({ name, args, replies: [openReply('1.1'), { ...xmlReply(name, ok), delayMs: 1700 }, closeReply('1.1')], argv: ['--timeout-ms=10000,1000,10000'] });
    const error = errorOf(frame);
    assert.deepEqual([frame.isError, error.code, error.phase, error.outcome, error.closeState], [true, 'transport_timeout', 'method', null, 'closed'], name);
    assert.equal(methodPosts(run, name).length, 1, `${name}: ноль повторов`);
    assert.equal(run.posts.length, 3, name);
    assert.ok(!run.stdout.includes(KEYS.internal), name);
  }
});

test('отказ внутреннего входа (Fault на OpenSession): метод не отправляется, закрытия нет (ключа нет), код soap_fault в фазе open; ровно один POST', async () => {
  for (const { name, args } of OPS) {
    const { run, frame } = await callOnce({ name, args, replies: [{ status: 500, body: fault({ text: FAULT_TEXT }), contentType: 'text/xml; charset=utf-8' }] });
    assert.deepEqual([frame.isError, errorOf(frame).code, errorOf(frame).phase], [true, 'soap_fault', 'open'], name);
    assert.equal(run.posts.length, 1, `${name}: после отказа входа ничего не отправляется`);
    assert.equal(methodPosts(run, name).length, 0, name);
  }
});

test('неподтверждённое закрытие (Fault на CloseSession) не подменяет результат метода: данные выданы, mcp.close = unconfirmed', async () => {
  for (const { name, args, ok } of OPS) {
    const { frame } = await callOnce({ name, args, replies: [openReply('1.1'), xmlReply(name, ok), { status: 500, body: fault({ text: FAULT_TEXT }), contentType: 'text/xml; charset=utf-8' }] });
    assert.equal(frame.isError, undefined, name);
    assert.equal(mcp(frame).close, 'unconfirmed', name);
    assert.ok('data' in frame.structuredContent, name);
  }
});

// ───────────── реквизиты и ключ сеанса ─────────────

/** Ключ сеанса со строчными буквами a–f: проверка регистра осмысленна (в ключе макета по умолчанию букв нет). */
const KEY = 'abcdef12-abcd-4abc-8abc-abcdef123456';
const callWithKey = (options: CallOnceOptions) => callOnce({ key: KEY, ...options });
const SECRETS = [KEY, CREDENTIALS.password, CREDENTIALS.username];
const assertNoSecrets = (run: FixtureRun, secrets: readonly string[], text: string) => {
  for (const secret of secrets) for (const [stream, out] of [['stdout', run.stdout], ['stderr', run.stderr]] as const) assert.ok(!out.toLowerCase().includes(secret.toLowerCase()), `${text}: ${stream} содержит секрет`);
};
/** Точный исход отказа выдачи ДО поиска маркеров: код unsafe_output, фаза, исход чтения null, три POST, данных нет. */
const assertRejectedOutput = (result: { run: FixtureRun; frame: Frame }, text: string) => {
  const { run, frame } = result;
  assert.deepEqual([frame.isError, errorOf(frame).code, errorOf(frame).outcome, errorOf(frame).closeState, 'data' in frame.structuredContent, run.posts.length], [true, 'unsafe_output', null, 'closed', false, 3], text);
};
/** Операции с СТРОКОВЫМИ полями записи (территории): значение подставляется в NAME. */
const WITH_TEXT: readonly TextOp[] = [
  { name: 'GetTerritoriesHierarhy', reply: (NAME) => hierarchyReply([['component', { NAME }]]), text: (data) => (data as TextRows)[0].NAME },
  { name: 'GetTerritorySubItems', reply: (NAME) => subItemsReply([['territory', { NAME }]]), text: (data) => (data as TextRows)[0].NAME },
];
/** Операции только с GUID-полями: подставляется ключ (имя и пароль — не GUID: xml_invalid). */
const WITH_GUID: readonly GuidOp[] = [
  { name: 'GetSubAccessGroups', variants: { SubGroupID: (v) => subGroupsReply([{ SubGroupID: v }]), ScheduleID: (v) => subGroupsReply([{ ScheduleID: v }]), Territories: (v) => subGroupsReply([{ Territories: [G(1), v] }]) } },
  { name: 'GetHardwareState', variants: { TerritoryID: (v) => statesReply([{ TerritoryID: v }]) } },
];

test('строковые поля территорий: ключ сеанса (и в верхнем регистре), пароль и имя оператора как ТОЧНОЕ значение NAME — выдача отклонена (unsafe_output, точный исход, три POST), без data, секретов нет в stdout и stderr; обычное значение и подстрока при exact проходят', async () => {
  for (const op of WITH_TEXT) {
    for (const marker of [KEY, KEY.toUpperCase(), CREDENTIALS.password, CREDENTIALS.username]) {
      const result = await callWithKey({ name: op.name, args: OPERATIONS[op.name].args, contents: op.reply(marker) });
      assertRejectedOutput(result, `${op.name}: ${marker.slice(0, 12)}`);
      assertNoSecrets(result.run, SECRETS, `${op.name}: ${marker.slice(0, 12)}`);
    }
    const phrase = `рядом ${CREDENTIALS.password} рядом`;
    const legit = await callWithKey({ name: op.name, args: OPERATIONS[op.name].args, contents: op.reply(phrase) });
    assert.equal(op.text(legit.frame.structuredContent.data), phrase, `${op.name}: значение без точного совпадения не блокируется (режим exact)`);
  }
});

test('GUID-поля (SubGroupID, ScheduleID, Territories, TerritoryID): ключ сеанса в любом регистре — отвергается проверкой отражения (unsafe_output, точный исход, без data), секретов нет в stdout и stderr; обычный GUID не блокируется; имя и пароль (не GUID) — xml_invalid без выдачи', async () => {
  for (const op of WITH_GUID) for (const [field, build] of Object.entries(op.variants)) {
    for (const marker of [KEY, KEY.toUpperCase()]) {
      const result = await callWithKey({ name: op.name, args: OPERATIONS[op.name].args, contents: build(marker) });
      assertRejectedOutput(result, `${op.name}.${field}: ${marker.slice(0, 12)}`);
      assertNoSecrets(result.run, SECRETS, `${op.name}.${field}`);
    }
    const legit = await callWithKey({ name: op.name, args: OPERATIONS[op.name].args, contents: build(G(0x99)) });
    assert.equal(legit.frame.isError, undefined, `${op.name}.${field}: обычный GUID выдаётся`);
    for (const secret of [CREDENTIALS.password, CREDENTIALS.username]) {
      const result = await callWithKey({ name: op.name, args: OPERATIONS[op.name].args, contents: build(secret) });
      assert.deepEqual([result.frame.isError, errorOf(result.frame).code, errorOf(result.frame).outcome, 'data' in result.frame.structuredContent, result.run.posts.length], [true, 'xml_invalid', null, false, 3], `${op.name}.${field}: не GUID`);
      assertNoSecrets(result.run, SECRETS, `${op.name}.${field}: не GUID`);
    }
  }
});

test('ключ сеанса внутри строкового поля (в любом регистре) отвергается (unsafe_output, без data) во ВСЕХ трёх режимах --credential-reflection; имя и пароль внутри фразы при exact выдаются, при substring отвергаются, при off не проверяются; секретов нет в stdout и stderr', async () => {
  for (const op of WITH_TEXT) {
    for (const mode of ['exact', 'substring', 'off']) {
      for (const marker of [`до ${KEY} после`, `ДО ${KEY.toUpperCase()} ПОСЛЕ`]) {
        const result = await callWithKey({ name: op.name, args: OPERATIONS[op.name].args, argv: [`--credential-reflection=${mode}`], contents: op.reply(marker) });
        assertRejectedOutput(result, `${op.name} ${mode}: ключ внутри фразы`);
        assertNoSecrets(result.run, [KEY], `${op.name} ${mode}`);
      }
      for (const secret of [CREDENTIALS.password, CREDENTIALS.username]) {
        const phrase = `до ${secret} после`;
        const result = await callWithKey({ name: op.name, args: OPERATIONS[op.name].args, argv: [`--credential-reflection=${mode}`], contents: op.reply(phrase) });
        if (mode === 'substring') assertRejectedOutput(result, `${op.name}: ${secret.slice(0, 6)} внутри фразы при substring`);
        else assert.equal(op.text(result.frame.structuredContent.data), phrase, `${op.name} ${mode}: ${secret.slice(0, 6)} внутри фразы выдаётся`);
      }
    }
  }
});

test('--service-messages=hide на массивах ничего не меняет (у результата нет ErrorMessage): данные выданы так же, как без настройки', async () => {
  for (const { name, args, ok } of OPS) {
    const plain = await callOnce({ name, args, contents: ok });
    const hidden = await callOnce({ name, args, contents: ok, argv: ['--service-messages=hide'] });
    assert.deepEqual(hidden.frame.structuredContent.data, plain.frame.structuredContent.data, name);
  }
});

test('значения топологии и оборудования (NAME, DESC, GUID, State) присутствуют ТОЛЬКО в data успешной выдачи; при успехе и при отказе (xml_invalid, soap_response_limit, Fault) ни stderr, ни ошибки MCP их не содержат — сначала точный код, исход и число POST', async () => {
  for (const op of OPS) {
    const success = await callOnce({ name: op.name, args: op.args, contents: op.ok });
    assert.deepEqual([success.frame.isError, success.run.posts.length], [undefined, 3], `${op.name}: успех`);
    const expected = JSON.stringify(success.frame.structuredContent.data);
    assert.ok(expected.length > 20, 'в data значения есть (ради этого чтение и вызывается)');
    assert.equal(success.run.stderr.includes(MARK) || success.run.stderr.includes(G(0x63)) || success.run.stderr.includes(G(0x64)), false, `${op.name}: stderr при успехе`);
    const bigger = replyFor(op.name, syntheticSpecs(op.name, 30, (i) => (i === 0 ? { NAME: `${MARK}-0` } : {})));
    assert.ok(Buffer.byteLength(xmlReply(op.name, bigger).body, 'utf8') > 1024, `${op.name}: ответ для проверки предела больше 1024 Б`);
    const failures: readonly (readonly [label: string, extra: Omit<CallOnceOptions, 'name' | 'args'>, code: string])[] = [
      ['xml_invalid', { contents: op.ok.replace('</', '<ЛИШНИЙ>1</ЛИШНИЙ></') }, 'xml_invalid'],
      ['soap_response_limit', { contents: bigger, argv: ['--max-soap-response=1024'] }, 'soap_response_limit'],
      ['soap_fault', { replies: [openReply('1.1'), { status: 500, body: fault({ text: FAULT_TEXT }), contentType: typeOf('1.1') }, closeReply('1.1')] }, 'soap_fault'],
    ];
    for (const [label, extra, code] of failures) {
      const result = await callOnce({ name: op.name, args: op.args, ...extra });
      const text = `${op.name} ${label}`;
      assert.deepEqual([result.frame.isError, errorOf(result.frame).code, errorOf(result.frame).outcome, result.run.posts.length], [true, code, null, 3], text);
      for (const needle of [MARK, G(0x61), G(0x62), G(0x63), G(0x64), G(0x11), G(0x12), G(0x1000), G(0x1001), 'Дверь']) {
        assert.ok(!result.run.stderr.includes(needle), `${text}: stderr содержит значение ${needle.slice(0, 12)}`);
        assert.ok(!JSON.stringify(result.frame).includes(needle), `${text}: ошибка MCP содержит значение ${needle.slice(0, 12)}`);
      }
    }
  }
});

// ───────────── ссылка сеанса: один POST ─────────────

// Ветви (успех, отказ) взаимоисключающи: `mcp` и `error` необязательны и читаются через `!` там, где сценарий ожидает ветвь.
const frameOf = (result: Frame) => result.structuredContent;
for (const version of ['1.1', '1.2'] as const) {
  test(`SOAP ${version}: sessionRef — ровно один POST метода с ключом сеанса на месте sessionID, внутренний вход и закрытие не вызываются, ключ в выдаче нет; четыре операции`, async () => {
    for (const { name, args, fields, ok } of OPS) {
      const kit = rig({ version, replies: [xmlReply(name, ok, version)] });
      const result = await kit.run(entryOf(name), { ...args, sessionRef: kit.openRef() });
      assert.equal(result.isError, undefined, name);
      assert.equal(kit.calls.length, 1, `${name}: один POST`);
      assert.equal(new TextDecoder().decode(kit.calls[0]!.request.body), xmlRequest({ version, method: name, fields: [['sessionID', EXPLICIT_SESSION], ...fields] }), `${name}: тело`);
      assert.deepEqual(kit.calls.map((call) => call.options.phase), ['method']);
      assert.equal(frameOf(result).mcp!.close, undefined, 'внутреннего цикла не было — поля close нет');
      assert.ok(!JSON.stringify(result).includes(EXPLICIT_SESSION), 'ключ сеанса не выдаётся');
    }
  });
}

test('sessionRef: ключ сеанса ссылки в данных ответа (NAME территории, GUID-поля подгрупп и состояний) отвергается проверкой отражения (unsafe_output), данных нет; один POST', async () => {
  const replies = {
    GetTerritoriesHierarhy: hierarchyReply([['territory', { NAME: EXPLICIT_SESSION }]]), GetTerritorySubItems: subItemsReply([['territory', { NAME: EXPLICIT_SESSION.toUpperCase() }]]),
    GetSubAccessGroups: subGroupsReply([{ ScheduleID: EXPLICIT_SESSION }]), GetHardwareState: statesReply([{ TerritoryID: EXPLICIT_SESSION.toUpperCase() }]),
  };
  for (const { name, args } of OPS) {
    const kit = rig({ replies: [xmlReply(name, replies[name])] });
    const result = await kit.run(entryOf(name), { ...args, sessionRef: kit.openRef() });
    assert.deepEqual([result.isError, frameOf(result).error!.code, 'data' in frameOf(result), kit.calls.length], [true, 'unsafe_output', false, 1], name);
    assert.ok(!JSON.stringify(result).toLowerCase().includes(EXPLICIT_SESSION), name);
  }
});

test('sessionRef: без результата — Absent, Fault — soap_fault (исход чтения null) после ровно одного POST; повторов нет; ключ и текст Fault в выдаче нет', async () => {
  for (const { name, args } of OPS) {
    const silent = rig({ replies: [xmlReply(name, '')] });
    const absent: Frame = await silent.run(entryOf(name), { ...args, sessionRef: silent.openRef() });
    assert.deepEqual([absent.isError, absent.structuredContent.mcp!.dataState], [undefined, 'absent'], name);
    assert.equal(silent.calls.length, 1, name);
    const broken = rig({ replies: [{ status: 500, body: fault({ text: FAULT_TEXT }), contentType: 'text/xml; charset=utf-8' }] });
    const failed: Frame = await broken.run(entryOf(name), { ...args, sessionRef: broken.openRef() });
    assert.deepEqual([failed.isError, failed.structuredContent.error!.code, failed.structuredContent.error!.outcome, broken.calls.length], [true, 'soap_fault', null, 1], name);
    assert.ok(!JSON.stringify(failed).includes(FAULT_TEXT) && !JSON.stringify(failed).includes(EXPLICIT_SESSION), name);
  }
});

test('sessionRef: чужая и просроченная ссылка — ref_invalid / ref_expired до сети, внутренний вход не подменяет ссылку; --internal-session=deny без ссылки — internal_session_denied; ни одного POST', async () => {
  for (const { name, args } of OPS) {
    const entry = entryOf(name);
    const kit = rig({ replies: [xmlReply(name, '')] });
    const foreign = await kit.run(entry, { ...args, sessionRef: 'ref_чужая' });
    assert.deepEqual([foreign.isError, frameOf(foreign).error!.code, frameOf(foreign).error!.outcome, frameOf(foreign).error!.closeState], [true, 'ref_invalid', null, 'not_attempted'], name);
    const live = kit.openRef();
    kit.clock.advance(kit.budgets['ref-ttl'] * 1000 + 1);
    const expired = await kit.run(entry, { ...args, sessionRef: live });
    assert.deepEqual([frameOf(expired).error!.code, frameOf(expired).error!.outcome], ['ref_expired', null], name);
    assert.equal(kit.calls.length, 0, `${name}: ни одного POST (в том числе внутреннего входа)`);
    const denied = rig({ internalSession: 'deny', replies: [] });
    const refused = await denied.run(entry, args);
    assert.deepEqual([frameOf(refused).error!.code, frameOf(refused).error!.outcome, denied.calls.length], ['internal_session_denied', null, 0], name);
  }
});

test('внутренний цикл без sessionRef: ровно три POST (Close не расходует новый допуск) — число запросов на вызов четырёх операций фиксировано', async () => {
  for (const { name, args, fields, ok } of OPS) {
    const { run } = await callOnce({ name, args, contents: ok });
    assert.deepEqual(bodiesOf(run), [
      xmlRequest({ method: 'OpenSession', fields: [['userName', CREDENTIALS.username], ['password', CREDENTIALS.password]] }),
      xmlRequest({ method: name, fields: [['sessionID', KEYS.internal], ...fields] }),
      xmlRequest({ method: 'CloseSession', fields: [['sessionID', KEYS.internal]] }),
    ], name);
  }
});

// ───────────── входные пределы: длинный territoryIDs ─────────────

test('GetHardwareState: длинный territoryIDs выше пределов — --max-soap-request: soap_request_limit (фаза validate, исход чтения null, 0 POST, массив не усекается); --max-input-bytes: JSON-RPC -32600 «Message too large» без исхода инструмента, 0 POST; значения GUID в stderr и в ошибках не попадают', async () => {
  const name = 'GetHardwareState';
  const ids = Array.from({ length: 100 }, (_, i) => G(0x5000 + i));
  const limit = await callOnce({ name, args: { territoryIDs: ids }, contents: OK[name], argv: ['--max-soap-request=1024'] });
  const error = errorOf(limit.frame);
  assert.deepEqual([limit.frame.isError, error.code, error.phase, error.outcome, limit.run.posts.length, limit.run.counters.tcp], [true, 'soap_request_limit', 'validate', null, 0, 0], 'граница запроса пересечена по-настоящему');
  const input = await callOnceRaw({ name, args: { territoryIDs: ids }, contents: OK[name], argv: ['--max-input-bytes=1024'] });
  assert.equal(input.run.frames.some((frame) => frame.error?.code === -32600 && frame.error.message === 'Message too large'), true, 'ошибка JSON-RPC -32600');
  assert.deepEqual([input.frame, input.run.posts.length, input.run.counters.tcp], [undefined, 0, 0], 'результата инструмента нет, сети нет');
  for (const result of [limit, input]) for (const id of [ids[0]!, ids.at(-1)!]) {   // `!`: во входе 100 идентификаторов
    assert.ok(!result.run.stderr.includes(id), 'GUID запроса в stderr не пишется');
    assert.ok(!JSON.stringify(result.frame ?? null).includes(id) && !JSON.stringify(result.run.frames.filter((frame) => frame.error !== undefined)).includes(id), 'GUID запроса в ошибках не отражается');
  }
  const inside = await callOnce({ name, args: { territoryIDs: ids }, contents: OK[name] });
  assert.deepEqual([inside.frame.isError, inside.run.posts.length], [undefined, 3], 'в пределах по умолчанию массив уходит целиком одним запросом метода');
});