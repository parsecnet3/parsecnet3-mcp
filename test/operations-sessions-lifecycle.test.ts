// Операторские сеансы (OpenSession, OpenSessionWithInLocale, ContinueSession, CloseSession): ContinueSession и CloseSession и жизненный цикл ссылки сеанса на настоящих модулях ядра с Post-двойником (session-kit.ts). Проверяется: код продления по WSDL
// (0 — успех, -1 — отказ, иной допустимый int — unknown без ошибки кода, повреждённая квитанция — bad_receipt), продление ЛОКАЛЬНОГО срока только подтверждённым 0, TTL и истечение (ref_expired без POST),
// подтверждённое закрытие (инвалидация сеанса и дочерних ссылок, предупреждение), неподтверждённое закрытие (ссылка остаётся, исход честный, не успех), повтор ссылки после закрытия — ref_invalid без POST,
// цикл Open → метод S1 по sessionRef → Close, независимость двух сеансов. Ожидаемые тела — expected-xml.ts. Службы нет: двойник и синтетические значения.
import assert from 'node:assert/strict';
import test from 'node:test';
import type { Failure, Json, JsonObject, Operation, Warning } from '../contracts/kernel.d.mts';
import { fault, request } from './helpers/expected-xml.ts';
import { xmlReply } from './helpers/integ-samples.ts';
import { stringResult } from './helpers/op-kit.ts';
import { SYN_S2_CLOSE, SYN_S2_OPEN, SYN_S2_SCALAR } from './helpers/synthetic-ops.ts';
import { SKEYS, bodyOf, closeReply, continueReply, openReply, opOf, sessionRig } from './helpers/session-kit.ts';
import type { RigReply } from './helpers/session-kit.ts';
import { assertKeyAbsent } from './helpers/leak-detect.ts';

const OPEN = opOf('OpenSession');
const CONTINUE = opOf('ContinueSession');
const CLOSE = opOf('CloseSession');
const FREE = opOf('GetFreeStockIdentifier');
const NIL_GROUP = '00000000-0000-0000-0000-000000000000';
type Mcp = { readonly outcome?: string; readonly dataState?: string; readonly warnings?: readonly Warning[] };
/** Выдача: `data` и `mcp` необязательны (у закрытия данных нет, у отказа ядра нет обоих); ветвь сужается при чтении. */
type View = { readonly data?: Json; readonly mcp?: Mcp };
type Opened = { readonly data: { readonly Value: { readonly sessionRef: string } } };
type Reported = { readonly data: { readonly reportRef: string } };
// `as`: у отказа ядра в `structuredContent` есть `error` (ветвь Failure), у выдачи — `mcp` и, не всегда, `data`; проверки читают поля своей ветви через `!` (иначе TypeError, как и раньше).
const errorOf = (frame: { readonly structuredContent: object }) => (frame.structuredContent as Failure).error;
const outcomeOf = (frame: { readonly structuredContent: object }) => (errorOf(frame) ?? (frame.structuredContent as View).mcp).outcome;
const faultReply = { status: 500, body: fault({ text: 'SYNTH-FAULT-TEXT' }), contentType: 'text/xml; charset=utf-8' };
/** Исход до отправки: у значимых операций 
ot_sent, у чтений (метод S1 — GetFreeStockIdentifier) исхода нет — 
ull. */
const notSentFor = (op: Operation) => (op.effect === 'read' ? null : 'not_sent');
const usable = (kit: ReturnType<typeof sessionRig>, ref: string) => { try { kit.refs.resolve(ref, 'session'); return true; } catch { return false; } };

test('ContinueSession: тело запроса (ключ подставляет MCP, sessionID — единственное поле) в обеих версиях SOAP; код 0 — успех без isError, data = 0; ссылка остаётся пригодной; один POST', async () => {
  for (const version of ['1.1', '1.2'] as const) {
    const kit = sessionRig({ version, replies: [continueReply(0, version)] });
    const ref = kit.openRef();
    const frame = await kit.run(CONTINUE, { sessionRef: ref });
    assert.deepEqual([frame.isError, (frame.structuredContent as View).data, (frame.structuredContent as View).mcp, kit.calls.length], [undefined, 0, {}, 1], `SOAP ${version}`);
    assert.equal(bodyOf(kit), request({ version, method: 'ContinueSession', fields: [['sessionID', SKEYS.session]] }), `SOAP ${version}: тело`);
    assert.ok(usable(kit, ref));
    assert.ok(!JSON.stringify(frame).includes(SKEYS.session));
  }
});

test('ContinueSession: коды по WSDL — -1 документированный отказ (isError, rejected), любой иной допустимый int (7, 2147483647, -2, -2147483648) возвращается как есть с outcome unknown и isError (не ошибка кода и не «документированный отказ»); пробелы XSD вокруг числа допустимы; ссылка во всех случаях сохраняется, POST один', async () => {
  const cases: readonly (readonly [text: string, outcome: string | undefined, value: number])[] = [['0', undefined, 0], [' 0\n', undefined, 0], ['-1', 'rejected', -1], ['7', 'unknown', 7], ['2147483647', 'unknown', 2147483647], ['-2', 'unknown', -2], ['-2147483648', 'unknown', -2147483648]];
  for (const [text, outcome, value] of cases) {
    const kit = sessionRig({ replies: [continueReply(undefined, '1.1', `<ContinueSessionResult>${text}</ContinueSessionResult>`)] });
    const ref = kit.openRef();
    const frame = await kit.run(CONTINUE, { sessionRef: ref });
    assert.deepEqual([frame.isError, (frame.structuredContent as View).mcp!.outcome, (frame.structuredContent as View).data, 'error' in frame.structuredContent, kit.calls.length], [outcome === undefined ? undefined : true, outcome, value, false, 1], JSON.stringify(text));
    assert.ok(usable(kit, ref), `${JSON.stringify(text)}: ссылка сохранена`);
  }
});

test('ContinueSession: повреждённая квитанция — нечисловое, пустое, дробное, вне int, nil, пропуск обязательного результата, два результата, посторонний текст в обёртке — bad_receipt с исходом unknown и без data; Fault и HTTP-статус — unknown; ссылка сохраняется; один POST', async () => {
  const bad: readonly (readonly [label: string, raw: string])[] = [['abc', '<ContinueSessionResult>abc</ContinueSessionResult>'], ['пусто', '<ContinueSessionResult></ContinueSessionResult>'], ['дробное', '<ContinueSessionResult>1.5</ContinueSessionResult>'], ['вне int', '<ContinueSessionResult>2147483648</ContinueSessionResult>'],
    ['nil', '<ContinueSessionResult xmlns:i="http://www.w3.org/2001/XMLSchema-instance" i:nil="true"/>'], ['нет результата', ''], ['два результата', '<ContinueSessionResult>0</ContinueSessionResult><ContinueSessionResult>0</ContinueSessionResult>'],
    ['атрибут', '<ContinueSessionResult foo="1">0</ContinueSessionResult>'], ['текст в обёртке', 'мусор<ContinueSessionResult>0</ContinueSessionResult>']];
  for (const [label, raw] of bad) {
    const kit = sessionRig({ replies: [continueReply(undefined, '1.1', raw)] });
    const ref = kit.openRef();
    const frame = await kit.run(CONTINUE, { sessionRef: ref });
    assert.deepEqual([frame.isError, errorOf(frame)?.code, errorOf(frame)?.outcome, 'data' in frame.structuredContent, kit.calls.length], [true, 'bad_receipt', 'unknown', false, 1], label);
    assert.ok(usable(kit, ref), `${label}: ссылка сохранена`);
  }
  for (const [label, reply, code] of [['Fault', faultReply, 'soap_fault'], ['HTTP 503', { status: 503, body: 'x', contentType: 'text/plain' }, 'http_status']] as const) {
    const kit = sessionRig({ replies: [reply] });
    const ref = kit.openRef();
    const frame = await kit.run(CONTINUE, { sessionRef: ref });
    assert.deepEqual([errorOf(frame).code, errorOf(frame).outcome, kit.calls.length, usable(kit, ref)], [code, 'unknown', 1, true], label);
    assert.ok(!JSON.stringify(frame).includes('SYNTH-FAULT-TEXT'));
  }
});

test('TTL ссылки (--ref-ttl): подтверждённый ContinueSession (код 0) продлевает ЛОКАЛЬНЫЙ срок; без продления, при -1 и при неизвестном коде ссылка истекает в срок — ref_expired, исход not_sent, ноль POST; истёкшая ссылка не годится ни для продления, ни для закрытия, ни для метода S1', async () => {
  const TTL_MS = 10_000;
  const live = async (replies: readonly RigReply[], steps: readonly { advance: number; call?: true }[]) => {
    const kit = sessionRig({ budgets: { 'ref-ttl': 10 }, replies });
    const ref = kit.openRef();
    for (const step of steps) { kit.clock.advance(step.advance); if (step.call) await kit.run(CONTINUE, { sessionRef: ref }); }
    return { kit, ref };
  };
  const after = async ({ kit, ref }: Awaited<ReturnType<typeof live>>) => kit.run(CONTINUE, { sessionRef: ref });
  const extended = await live([continueReply(0), continueReply(0)], [{ advance: 6000, call: true }, { advance: 6000 }]);
  assert.equal((await after(extended)).isError, undefined, 'после продления 6+6 с > TTL 10 с ссылка жива');
  const plain = await live([continueReply(0)], [{ advance: TTL_MS }]);
  const expired = await after(plain);
  assert.deepEqual([errorOf(expired).code, errorOf(expired).outcome, errorOf(expired).phase, plain.kit.calls.length], ['ref_expired', 'not_sent', 'resolve', 0], 'без продления — срок истёк, POST не отправлен');
  for (const reply of [continueReply(-1), continueReply(7)]) {
    const stale = await live([reply], [{ advance: 6000, call: true }, { advance: 5000 }]);
    assert.equal(errorOf(await after(stale)).code, 'ref_expired', 'отказ и неизвестный код срок не продлевают');
  }
  for (const op of [CLOSE, FREE]) {
    const kit = sessionRig({ budgets: { 'ref-ttl': 10 }, replies: [closeReply()] });
    const ref = kit.openRef();
    kit.clock.advance(TTL_MS);
    const frame = await kit.run(op, op === FREE ? { sessionRef: ref, expectedAccessGroupID: NIL_GROUP } : { sessionRef: ref });
    assert.deepEqual([errorOf(frame).code, errorOf(frame).outcome, kit.calls.length], ['ref_expired', notSentFor(op), 0], op.name);
  }
});

test('CloseSession: тело запроса в обеих версиях SOAP; подтверждённое закрытие (пустой ответ) — успех без isError, data нет (dataState absent), предупреждение child_resources_may_remain; ссылка сеанса инвалидирована; один POST', async () => {
  for (const version of ['1.1', '1.2'] as const) {
    const kit = sessionRig({ version, replies: [closeReply(version)] });
    const ref = kit.openRef();
    const frame = await kit.run(CLOSE, { sessionRef: ref });
    assert.deepEqual([frame.isError, 'data' in frame.structuredContent, (frame.structuredContent as View).mcp!.dataState, (frame.structuredContent as View).mcp!.warnings!.map((warning) => warning.code), kit.calls.length], [undefined, false, 'absent', ['child_resources_may_remain'], 1], `SOAP ${version}`);
    assert.equal(bodyOf(kit), request({ version, method: 'CloseSession', fields: [['sessionID', SKEYS.session]] }), `SOAP ${version}: тело`);
    assert.equal(usable(kit, ref), false, 'ссылка закрыта');
  }
});

test('повтор ссылки после подтверждённого закрытия: ContinueSession, CloseSession и метод S1 по закрытой ссылке — ref_invalid, исход not_sent, ноль новых POST; чужая, неизвестная ссылка и ссылка другого вида — тоже ref_invalid без POST', async () => {
  const kit = sessionRig({ replies: [closeReply()] });
  const ref = kit.openRef();
  assert.equal((await kit.run(CLOSE, { sessionRef: ref })).isError, undefined);
  const calls = kit.calls.length;
  const attempts: readonly (readonly [Operation, JsonObject])[] = [[CONTINUE, { sessionRef: ref }], [CLOSE, { sessionRef: ref }], [FREE, { sessionRef: ref, expectedAccessGroupID: NIL_GROUP }], [CONTINUE, { sessionRef: 'ses_ссылка-которой-не-выдавали' }], [CONTINUE, { sessionRef: 'rpt_ABCDEFGHIJKLMNOPQRSTUVWX' }]];
  for (const [op, args] of attempts) {
    const frame = await kit.run(op, args);
    assert.deepEqual([frame.isError, errorOf(frame).code, errorOf(frame).phase, errorOf(frame).outcome], [true, 'ref_invalid', 'resolve', notSentFor(op)], `${op.name} ${JSON.stringify(args.sessionRef).slice(0, 12)}`);
  }
  assert.equal(kit.calls.length, calls, 'повторы не доходят до службы');
});

test('неподтверждённое закрытие: Fault, HTTP-статус, обрыв, непустая обёртка, повреждённый ответ — исход unknown (не успех, isError), ссылка СОХРАНЯЕТСЯ и пригодна для явной повторной попытки пользователя; повторов MCP не делает; после подтверждённого закрытия — ref_invalid', async () => {
  const unconfirmed: readonly (readonly [label: string, reply: RigReply | null, code: string])[] = [['Fault', faultReply, 'soap_fault'], ['HTTP 503', { status: 503, body: 'x', contentType: 'text/plain' }, 'http_status'], ['обрыв', null, 'transport_failed'],
    ['непустая обёртка', closeReply('1.1', '<Лишнее>1</Лишнее>'), 'bad_receipt'], ['текст в обёртке', closeReply('1.1', 'мусор'), 'bad_receipt']];
  for (const [label, reply, code] of unconfirmed) {
    const kit = sessionRig({ replies: [...(reply === null ? [] : [reply])] });
    const ref = kit.openRef();
    const frame = await kit.run(CLOSE, { sessionRef: ref });
    assert.deepEqual([frame.isError, errorOf(frame).code, errorOf(frame).outcome, kit.calls.length, usable(kit, ref)], [true, code, 'unknown', 1, true], label);
    assert.equal('data' in frame.structuredContent, false, label);
  }
  const kit = sessionRig({ replies: [faultReply, closeReply()] });
  const ref = kit.openRef();
  assert.equal(errorOf(await kit.run(CLOSE, { sessionRef: ref })).outcome, 'unknown');
  const again = await kit.run(CLOSE, { sessionRef: ref });
  assert.deepEqual([again.isError, kit.calls.length, usable(kit, ref)], [undefined, 2, false], 'явная вторая попытка закрыла сеанс');
  assert.equal(errorOf(await kit.run(CONTINUE, { sessionRef: ref })).code, 'ref_invalid');
});

test('подтверждённое закрытие инвалидирует дочерние ссылки (отчёты) и только их сеанса: ссылка отчёта после закрытия — ref_invalid без POST; второй сеанс и его дочерние ссылки остаются пригодными; неподтверждённое закрытие дочерние ссылки сохраняет', async () => {
  const kit = sessionRig({ replies: [closeReply()] });
  const first = kit.openRef(SKEYS.session);
  const second = kit.openRef(SKEYS.second);
  const childA = kit.reportRef(first, '93939393-9393-4393-8393-939393939393');
  const childB = kit.reportRef(second, '94949494-9494-4494-8494-949494949494');
  assert.equal((await kit.run(CLOSE, { sessionRef: first })).isError, undefined);
  assert.throws(() => kit.refs.resolve(childA, 'report'), { code: 'ref_invalid' });
  assert.doesNotThrow(() => kit.refs.resolve(childB, 'report'));
  assert.ok(usable(kit, second));
  const failing = sessionRig({ replies: [faultReply] });
  const parent = failing.openRef();
  const child = failing.reportRef(parent);
  assert.equal(errorOf(await failing.run(CLOSE, { sessionRef: parent })).outcome, 'unknown');
  assert.doesNotThrow(() => failing.refs.resolve(child, 'report'), 'неподтверждённое закрытие ничего не инвалидирует');
});

test('полный цикл Open → метод S1 по sessionRef → Close: три POST (по одному на вызов, внутреннего цикла нет), метод несёт ключ открытого сеанса, ключ и пароль нигде в выдаче нет, после Close ссылка — ref_invalid без POST', async () => {
  const kit = sessionRig({ internalSession: 'deny', replies: [openReply(), xmlReply('GetFreeStockIdentifier', stringResult('GetFreeStockIdentifier', { result: 0, value: 'КОД-1' })), closeReply()] });
  const opened = await kit.run(OPEN, {});
  const ref = (opened.structuredContent as Opened).data.Value.sessionRef;   // `as`: data ответа открытия — форма Opened
  const method = await kit.run(FREE, { sessionRef: ref, expectedAccessGroupID: NIL_GROUP });
  assert.deepEqual([method.isError, (method.structuredContent as View).data], [undefined, { Result: 0, Value: 'КОД-1' }]);
  const closed = await kit.run(CLOSE, { sessionRef: ref });
  assert.equal(closed.isError, undefined);
  assert.equal(kit.calls.length, 3);
  assert.equal(bodyOf(kit, 1), request({ method: 'GetFreeStockIdentifier', fields: [['sessionID', SKEYS.session], ['expectedAccessGroupID', NIL_GROUP]] }));
  assert.equal(bodyOf(kit, 2), request({ method: 'CloseSession', fields: [['sessionID', SKEYS.session]] }));
  for (const frame of [opened, method, closed]) { assertKeyAbsent(JSON.stringify(frame), 'выдача цикла', SKEYS.session); assert.ok(!JSON.stringify(frame).includes('SYNTH-PASSWORD-9')); }
  const stale = await kit.run(FREE, { sessionRef: ref, expectedAccessGroupID: NIL_GROUP });
  assert.deepEqual([errorOf(stale).code, errorOf(stale).outcome, kit.calls.length], ['ref_invalid', null, 3], 'у чтения исхода нет, POST не отправлен');
});

test('образцы S2 на настоящем наборе операторских сеансов (l0Accepted): Open сеанса → открытие отчёта (синтетика) по sessionRef → метод отчёта по дочерней ссылке → закрытие отчёта → CloseSession; закрытие сеанса при ещё открытом отчёте не блокируется и предупреждает; ссылка отчёта потом — ref_invalid без POST', async () => {
  const guidResult = (name: string, key: string) => xmlReply(name, `<${name}Result><Result>0</Result><Value>${key}</Value></${name}Result>`);
  const kit = sessionRig({ replies: [openReply(), guidResult('OpenEventHistorySession', SKEYS.report), xmlReply('GetEventHistoryResultCount', '<GetEventHistoryResultCountResult>12</GetEventHistoryResultCountResult>'), xmlReply('CloseEventHistorySession', ''), closeReply()] });
  const sessionRef = ((await kit.run(OPEN, {})).structuredContent as Opened).data.Value.sessionRef;
  const report = await kit.run(SYN_S2_OPEN, { sessionRef });
  assert.equal(report.isError, undefined);
  const reportRef = (report.structuredContent as Reported).data.reportRef;
  assert.equal(typeof reportRef, 'string');
  const count = await kit.run(SYN_S2_SCALAR, { sessionRef, reportRef });
  assert.deepEqual([count.isError, (count.structuredContent as View).data], [undefined, 12]);
  assert.equal((await kit.run(SYN_S2_CLOSE, { sessionRef: sessionRef, reportRef })).isError, undefined);
  assert.equal(kit.calls.length, 4);
  const closed = await kit.run(CLOSE, { sessionRef });
  assert.equal(closed.isError, undefined);
  const stale = await kit.run(SYN_S2_SCALAR, { sessionRef, reportRef });
  assert.deepEqual([errorOf(stale).code, errorOf(stale).outcome, kit.calls.length], ['ref_invalid', null, 5], 'метод отчёта — чтение: исхода нет, POST не отправлен');
  for (const frame of [report, count, closed]) { assertKeyAbsent(JSON.stringify(frame), 'S2', SKEYS.session); assertKeyAbsent(JSON.stringify(frame), 'S2', SKEYS.report); }
});

test('закрытие сеанса при ЗАВЕДОМО живом отчёте: отчёт НЕ закрывался; CloseSession подтверждённо закрывает родителя, не блокируется, предупреждает child_resources_may_remain; ссылка отчёта и ссылка сеанса затем — ref_invalid без нового POST', async () => {
  const guidResult = (name: string, key: string) => xmlReply(name, `<${name}Result><Result>0</Result><Value>${key}</Value></${name}Result>`);
  const kit = sessionRig({ replies: [openReply(), guidResult('OpenEventHistorySession', SKEYS.report), closeReply()] });
  const sessionRef = ((await kit.run(OPEN, {})).structuredContent as Opened).data.Value.sessionRef;
  const report = await kit.run(SYN_S2_OPEN, { sessionRef });
  assert.equal(report.isError, undefined);
  const reportRef = (report.structuredContent as Reported).data.reportRef;
  // Перед закрытием родителя ребёнок заведомо жив: метод по дочерней ссылке НЕ даёт ref_invalid (отправляется POST), затем ответов в очереди нет — достаточно проверить, что ссылка принята до закрытия.
  const before = kit.calls.length;
  const closed = await kit.run(CLOSE, { sessionRef });
  assert.equal(closed.isError, undefined, 'закрытие родителя не блокируется живым ребёнком');
  assert.equal(kit.calls.length, before + 1, 'один POST CloseSession');
  assert.ok((closed.structuredContent as View).mcp!.warnings!.some((warning) => warning.code === 'child_resources_may_remain'), 'предупреждение о дочерних ресурсах');
  const afterClose = kit.calls.length;
  const staleChild = await kit.run(SYN_S2_SCALAR, { sessionRef, reportRef });
  const staleParent = await kit.run(CLOSE, { sessionRef });
  assert.equal(errorOf(staleChild).code, 'ref_invalid', 'дочерняя ссылка инвалидирована закрытием родителя');
  assert.equal(errorOf(staleParent).code, 'ref_invalid', 'ссылка сеанса после закрытия инвалидна');
  assert.equal(kit.calls.length, afterClose, 'повторы по инвалидным ссылкам не отправляют POST');
});
