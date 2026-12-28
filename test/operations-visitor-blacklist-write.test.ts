// Чёрный список и заявки бюро пропусков (S1-записи): вход и выход шести операций на ШТАТНОМ реестре и макете SOAP на loopback (внутрипроцессный stdio-кадр, обе версии SOAP).
// AddToBlackList, RemoveFromBlackList, ActivateVisitorRequest, CloseVisitorRequest, CloseAllActiveVisitorRequests (BaseResult, risk security) и SaveVisitorRequest (BaseResult, risk write).
// Значимый исход (квитанция есть / нет), отказ службы ≠ отказ настроек, отказ службы, пропуск результата, неверные аргументы, метки и описание. Производные результаты — общей проверкой — operations-contract.test.ts.
// Ожидаемые XML и значения составлены независимо от кода (expected-xml.ts, schedule-xml.ts, op-kit.ts). Транспорт, утечки, пределы, ссылки сеанса — operations-visitor-blacklist-transport.test.ts;
// эффективный выбор и переходы пинов — operations-visitor-blacklist-pins.test.ts. Данные людей и заявок — только синтетика.
import assert from 'node:assert/strict';
import test from 'node:test';
import { REGISTRY } from '../src/registry.ts';
import { REVISION, RISK_DELTAS } from '../src/kernel/revision.ts';
import { bodiesOf, callOnceFrame as callOnce, nilElement, runKernel, resultOf, s1Posts, stringResult, tag, toolCall, wrap } from './helpers/op-kit.ts';
import { C, L, T, cyclePosts } from './helpers/schedule-xml.ts';
import type { RecordLike, ScheduleNode } from './helpers/schedule-xml.ts';
import type { JsonObject, SoapVersion } from '../contracts/kernel.d.mts';
import type { CycleFrame } from './helpers/op-cycles.ts';

// Кадр с полями `mcp.dataState` и `mcp.close` (у `CycleFrame` их нет).
type Frame = Omit<CycleFrame, 'structuredContent'> & { readonly structuredContent: CycleFrame['structuredContent'] & { readonly mcp?: { readonly dataState?: string | undefined; readonly close?: string | undefined } } };
type Op = { readonly name: string; readonly args: JsonObject; readonly nodes: readonly ScheduleNode[]; readonly risk: string };
// Форма data записи-квитанции (StringResult): поле, которого нет в ответе сценария, даёт undefined, как и раньше.
type Receipt = { readonly Result: number; readonly ErrorMessage: string; readonly Value: string; readonly $type: string };

const VERSIONS = ['1.1', '1.2'] as const;
const G = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const ZERO = '00000000-0000-0000-0000-000000000000';
const PERSON = G(0xa1), REQUEST = G(0xb1), VISITOR = G(0xc1), UNIT = G(0xd1);
// `as`: data записи читается как квитанция. `!`: `mcp`/`error`/`warnings` проверяемого кадра и запись штатного реестра с операцией есть по замыслу теста; иначе TypeError, как и раньше.
const data = (frame: Frame) => frame.structuredContent.data as Receipt;
const mcp = (frame: Frame) => frame.structuredContent.mcp!;
const errorOf = (frame: Frame) => frame.structuredContent.error!;

const REQ_ORDER = ['ID', 'NUMBER', 'DATE', 'ORGUNIT_ID', 'PERSON_ID', 'PERSON_INFO', 'PURPOSE', 'STATUS', 'ADMIT_START', 'ADMIT_END'];
const AUDIT_ORDER = [...REQ_ORDER, 'ISSUER_ID', 'RVISION_DATE', 'REVISOR_ID', 'REVISOR_COMMENTS', 'ACTIVATE_DATE', 'ACTIVATOR_ID'];
const REQ = { ID: REQUEST, NUMBER: 1001, DATE: '2026-03-01T09:00:00', ORGUNIT_ID: UNIT, PERSON_ID: VISITOR, PERSON_INFO: 'Посетитель (синтетика)', PURPOSE: 'Встреча', STATUS: 1, ADMIT_START: '2026-03-02T09:00:00', ADMIT_END: '2026-03-02T18:00:00' };
const AUDIT = { ...REQ, $type: 'VisitorRequestWithAudit', ISSUER_ID: G(0xe1), RVISION_DATE: '2026-03-01T10:00:00', REVISOR_ID: G(0xe2), REVISOR_COMMENTS: 'Согласовано', ACTIVATE_DATE: '2026-03-02T09:05:00', ACTIVATOR_ID: G(0xe3) };
/** Ожидаемый узел `request`: поля записи в порядке цепочки WSDL (пропуск — поле опущено), `$type` — xsi:type. */
const requestNode = (request: RecordLike) => {
  const order = request.$type === 'VisitorRequestWithAudit' ? AUDIT_ORDER : REQ_ORDER;
  const node = C('request', ...order.filter((key) => request[key] !== undefined).map((key) => L(key, request[key])));
  return request.$type === undefined ? node : T(request.$type, node);
};

/** Шесть операций: типовые аргументы, ожидаемые узлы запроса (после sessionID), класс риска. */
const OPS: readonly Op[] = [
  { name: 'AddToBlackList', args: { personID: PERSON }, nodes: [L('personID', PERSON)], risk: 'security' },
  { name: 'RemoveFromBlackList', args: { personID: PERSON }, nodes: [L('personID', PERSON)], risk: 'security' },
  { name: 'ActivateVisitorRequest', args: { requestID: REQUEST, cardCode: 'A1B2C3D4' }, nodes: [L('requestID', REQUEST), L('cardCode', 'A1B2C3D4')], risk: 'security' },
  { name: 'CloseVisitorRequest', args: { requestID: REQUEST }, nodes: [L('requestID', REQUEST)], risk: 'security' },
  { name: 'CloseAllActiveVisitorRequests', args: { visitorID: VISITOR }, nodes: [L('visitorID', VISITOR)], risk: 'security' },
  { name: 'SaveVisitorRequest', args: { request: REQ }, nodes: [requestNode(REQ)], risk: 'write' },
];
const ok = (op: Op, extra: { message?: string | undefined; value?: string | undefined } = {}) => stringResult(op.name, { result: 0, ...extra });
const posts = (version: SoapVersion, op: Op) => cyclePosts(version, op.name, op.nodes);

/** Успешный вызов на обеих версиях SOAP: ни isError, ни лишних POST; точные тела. */
async function accepted(name: string, args: unknown, nodes: readonly ScheduleNode[], label: string) {
  for (const version of VERSIONS) {
    const { run, frame } = await callOnce({ name, args, version, contents: stringResult(name, { result: 0 }) });
    assert.equal(frame.isError, undefined, `${name} SOAP ${version}: ${label}`);
    assert.deepEqual(bodiesOf(run), cyclePosts(version, name, nodes), `${name} SOAP ${version}: ${label}`);
  }
}
/** Отказ до сети: invalid_arguments, исход not_sent, ноль POST и TCP. */
async function refused(name: string, args: unknown, label: string, reason: string) {
  const { run, frame } = await callOnce({ name, args, replies: [] });
  assert.deepEqual([frame.isError, errorOf(frame).code, errorOf(frame).outcome, errorOf(frame).closeState, run.counters.tcp, run.counters.posts], [true, 'invalid_arguments', 'not_sent', 'not_attempted', 0, 0], `${name}: ${label}`);
  assert.equal(errorOf(frame).reason, reason, `${name}: ${label}`);
}

// ───────────── точные POST, все поля ответа ─────────────

test('шесть операций: точный POST внутреннего цикла в обеих версиях SOAP (вход, метод по WSDL, закрытие), успех Result=0 без isError, все поля результата (Result, ErrorMessage) под WSDL-именами', async () => {
  for (const op of OPS) for (const version of VERSIONS) {
    const { run, frame } = await callOnce({ name: op.name, args: op.args, version, contents: ok(op) });
    assert.equal(run.code, 0, op.name);
    assert.equal(frame.isError, undefined, `${op.name} SOAP ${version}`);
    assert.deepEqual(data(frame), { Result: 0 }, op.name);
    assert.deepEqual(bodiesOf(run), posts(version, op), `${op.name} SOAP ${version}: три POST точно`);
    assert.equal(frame.content[0].text, JSON.stringify(frame.structuredContent), 'content — полная копия structuredContent');
    assert.deepEqual([mcp(frame).outcome, mcp(frame).close], [undefined, 'closed'], `${op.name}: квитанция Result=0 не утверждает состояние оборудования`);
    const all = await callOnce({ name: op.name, args: op.args, version, contents: ok(op, { message: 'выполнено' }) });
    assert.deepEqual(data(all.frame), { Result: 0, ErrorMessage: 'выполнено' }, `${op.name}: все поля результата`);
  }
});

test('допустимый производный результат (StringResult с Value): выдаётся целиком с $type — поле Value не теряется у всех шести операций', async () => {
  for (const op of OPS) {
    const typed = `<${op.name}Result xmlns:i="http://www.w3.org/2001/XMLSchema-instance" i:type="StringResult">${tag('Result', 0)}${tag('Value', 'значение')}</${op.name}Result>`;
    const { frame } = await callOnce({ name: op.name, args: op.args, contents: typed });
    assert.deepEqual([frame.isError, data(frame)], [undefined, { $type: 'StringResult', Result: 0, Value: 'значение' }], op.name);
  }
});

// ───────────── вход ─────────────

test('AddToBlackList и RemoveFromBlackList: personID — нулевой и ненулевой GUID, регистр сохраняется, ровно один POST метода; обе версии SOAP', async () => {
  for (const name of ['AddToBlackList', 'RemoveFromBlackList']) for (const personID of [ZERO, PERSON, 'AABBCCDD-0E0F-4A0B-8C0D-0E0F0A0B0C0D']) for (const version of VERSIONS) {
    const { run } = await callOnce({ name, args: { personID }, version, contents: stringResult(name, { result: 0 }) });
    assert.deepEqual(bodiesOf(run), s1Posts(version, name, [['personID', personID]]), `${name} SOAP ${version}`);
    assert.equal(run.posts.length, 3, `${name}: без скрытых чтений и повторов`);
  }
});

test('ActivateVisitorRequest: cardCode пропущен / "" / значение / юникод и разметка — разные точные XML обеих версий (пропуск ≠ ""), формат кода MCP не проверяет', async () => {
  const cases: readonly (readonly [args: JsonObject, nodes: readonly ScheduleNode[], label: string])[] = [
    [{ requestID: REQUEST }, [L('requestID', REQUEST)], 'cardCode пропущен'],
    [{ requestID: REQUEST, cardCode: '' }, [L('requestID', REQUEST), L('cardCode', '')], 'cardCode — пустая строка'],
    [{ requestID: ZERO, cardCode: 'A1B2C3D4' }, [L('requestID', ZERO), L('cardCode', 'A1B2C3D4')], 'нулевой requestID, код'],
    [{ requestID: REQUEST, cardCode: 'не-код <&> 😀 ' + 'Я'.repeat(300) }, [L('requestID', REQUEST), L('cardCode', 'не-код <&> 😀 ' + 'Я'.repeat(300))], 'произвольная строка без проверки формата'],
  ];
  for (const [args, nodes, label] of cases) await accepted('ActivateVisitorRequest', args, nodes, label);
});

test('CloseVisitorRequest и CloseAllActiveVisitorRequests: GUID (нулевой, регистр сохраняется), ровно один POST метода — без скрытых чтений заявок; visitorID и requestID — разные поля', async () => {
  for (const [name, key] of [['CloseVisitorRequest', 'requestID'], ['CloseAllActiveVisitorRequests', 'visitorID']] as const) for (const value of [ZERO, REQUEST, 'AABBCCDD-0E0F-4A0B-8C0D-0E0F0A0B0C0D']) for (const version of VERSIONS) {
    const { run } = await callOnce({ name, args: { [key]: value }, version, contents: stringResult(name, { result: 0 }) });
    assert.deepEqual(bodiesOf(run), s1Posts(version, name, [[key, value]]), `${name} SOAP ${version}`);
    assert.equal(run.posts.length, 3, `${name}: вход, метод, закрытие`);
  }
});

test('SaveVisitorRequest: все восемь обязательных полей и необязательные PERSON_INFO / PURPOSE (заданы, "", пропущены, юникод) — разные точные XML обеих версий в порядке xs:sequence WSDL; нулевые GUID допустимы', async () => {
  const forms: readonly (readonly [request: RecordLike, label: string])[] = [
    [REQ, 'все десять полей'],
    [{ ...REQ, PERSON_INFO: undefined, PURPOSE: undefined }, 'PERSON_INFO и PURPOSE пропущены'],
    [{ ...REQ, PERSON_INFO: '', PURPOSE: '' }, 'PERSON_INFO и PURPOSE — пустые строки (≠ пропуск)'],
    [{ ...REQ, PERSON_INFO: 'Только сведения' , PURPOSE: undefined }, 'PURPOSE пропущен'],
    [{ ...REQ, PERSON_INFO: undefined, PURPOSE: `Цель <&> "' ${'Ж'.repeat(300)}😀` }, 'PERSON_INFO пропущен, PURPOSE — юникод и разметка'],
    [{ ...REQ, ID: ZERO, ORGUNIT_ID: ZERO, PERSON_ID: ZERO }, 'нулевые GUID'],
    [{ ...REQ, ID: 'AABBCCDD-0E0F-4A0B-8C0D-0E0F0A0B0C0D' }, 'регистр GUID сохраняется'],
  ];
  for (const [request, label] of forms) await accepted('SaveVisitorRequest', { request }, [requestNode(request)], label);
});

test('SaveVisitorRequest: STATUS 0…4 и 99, отрицательный и границы xs:int (NUMBER, STATUS) передаются как заданы — MCP не проверяет допустимость переходов статуса', async () => {
  for (const STATUS of [0, 1, 2, 3, 4, 99, -1, 2147483647, -2147483648]) {
    const request = { ...REQ, STATUS };
    await accepted('SaveVisitorRequest', { request }, [requestNode(request)], `STATUS ${STATUS}`);
  }
  for (const NUMBER of [0, -1, 2147483647, -2147483648]) {
    const request = { ...REQ, NUMBER };
    await accepted('SaveVisitorRequest', { request }, [requestNode(request)], `NUMBER ${NUMBER}`);
  }
});

test('SaveVisitorRequest: xs:dateTime (DATE, ADMIT_START, ADMIT_END) — дробь секунд и пояс сохраняются как заданы, без пересчёта зоны; период «конец раньше начала» тоже передаётся (правил предметной области MCP не навязывает)', async () => {
  const stamps = ['2026-03-01T00:00:00', '2026-03-01T00:00:00.123', '2026-03-01T00:00:00Z', '2026-03-01T09:30:15.5+03:00', '2026-03-01T24:00:00'];
  for (const stamp of stamps) {
    const request = { ...REQ, DATE: stamp, ADMIT_START: stamp, ADMIT_END: stamp };
    await accepted('SaveVisitorRequest', { request }, [requestNode(request)], stamp);
  }
  const reversed = { ...REQ, ADMIT_START: '2026-03-05T09:00:00', ADMIT_END: '2026-03-01T09:00:00' };
  await accepted('SaveVisitorRequest', { request: reversed }, [requestNode(reversed)], 'конец раньше начала');
});

test('SaveVisitorRequest: request с $type VisitorRequestWithAudit (наследник по WSDL) — xsi:type и все 16 полей цепочки (REVISOR_COMMENTS необязателен); без REVISOR_COMMENTS — поле опущено', async () => {
  await accepted('SaveVisitorRequest', { request: AUDIT }, [requestNode(AUDIT)], 'с аудитными полями');
  const noComment = { ...AUDIT, REVISOR_COMMENTS: undefined };
  await accepted('SaveVisitorRequest', { request: noComment }, [requestNode(noComment)], 'без REVISOR_COMMENTS');
});

test('SaveVisitorRequest: request пропущен целиком (minOccurs=0) — запрос без элемента request; поведение службы MCP не предсказывает', async () => {
  for (const version of VERSIONS) {
    const { run, frame } = await callOnce({ name: 'SaveVisitorRequest', args: {}, version, contents: stringResult('SaveVisitorRequest', { result: 0 }) });
    assert.equal(frame.isError, undefined);
    assert.deepEqual(bodiesOf(run), s1Posts(version, 'SaveVisitorRequest', []), `SOAP ${version}: без элемента request`);
  }
});

// ───────────── отказ службы ≠ отказ настроек ─────────────

test('Result=-1 с ErrorMessage и Result=1 — отказ службы (isError, outcome rejected, точные Result и текст); значения >0 не называются документированными кодами; ведущие нули и пробелы Result по XSD; запрос отправлен один раз', async () => {
  for (const op of OPS) {
    const refusal = await callOnce({ name: op.name, args: op.args, contents: stringResult(op.name, { result: -1, message: 'нет прав' }) });
    assert.deepEqual([refusal.frame.isError, mcp(refusal.frame).outcome], [true, 'rejected'], op.name);
    assert.deepEqual(data(refusal.frame), { Result: -1, ErrorMessage: 'нет прав' }, op.name);
    assert.equal(refusal.run.posts.length, 3, `${op.name}: вход, метод, закрытие — повторов нет`);
    const reserved = await callOnce({ name: op.name, args: op.args, contents: stringResult(op.name, { result: 1 }) });
    assert.deepEqual([reserved.frame.isError, mcp(reserved.frame).outcome, data(reserved.frame).Result], [true, 'rejected', 1], `${op.name}: Result=1 — отказ с точным кодом`);
    for (const lexical of ['+007', ' 7 ', '007']) {
      const padded = await callOnce({ name: op.name, args: op.args, contents: stringResult(op.name, { result: lexical }) });
      assert.deepEqual([padded.frame.isError, data(padded.frame).Result], [true, 7], `${op.name}: Result ${JSON.stringify(lexical)} читается по XSD как 7`);
    }
  }
});

test('отказ службы (rejected) отличается от отказа до сети: неверные аргументы дают invalid_arguments с исходом not_sent и ноль POST, а не rejected', async () => {
  const { run, frame } = await callOnce({ name: 'CloseVisitorRequest', args: { requestID: 'не-guid' }, replies: [] });
  assert.deepEqual([frame.isError, errorOf(frame).code, errorOf(frame).outcome, errorOf(frame).closeState, 'mcp' in frame.structuredContent], [true, 'invalid_arguments', 'not_sent', 'not_attempted', false]);
  assert.deepEqual([run.counters.tcp, run.counters.posts], [0, 0]);
});

// ───────────── значимый вызов без квитанции: исход неизвестен ─────────────

test('ответ метода без элемента …Result — исход неизвестен (isError, mcp.outcome unknown, dataState absent, предупреждение receipt_absent, data нет); три POST, повторов нет', async () => {
  for (const op of OPS) {
    const { run, frame } = await callOnce({ name: op.name, args: op.args, contents: '' });
    assert.deepEqual([frame.isError, mcp(frame).outcome, mcp(frame).dataState, 'data' in frame.structuredContent], [true, 'unknown', 'absent', false], op.name);
    assert.deepEqual(mcp(frame).warnings!.map((warning) => warning.code), ['receipt_absent'], op.name);
    assert.equal(run.posts.length, 3, `${op.name}: метод отправлен один раз`);
  }
});

test('квитанция повреждена: xsi:nil результата, нет Result, Result не число — bad_receipt с исходом unknown и без data (запись не объявляется ни выполненной, ни отклонённой)', async () => {
  for (const op of OPS) {
    const broken = [nilElement(`${op.name}Result`), wrap(`${op.name}Result`, tag('ErrorMessage', 'x')), wrap(`${op.name}Result`, tag('Result', 'abc')), wrap(`${op.name}Result`, tag('Result', '')), wrap(`${op.name}Result`, tag('Result', '1.5'))];
    for (const contents of broken) {
      const { frame } = await callOnce({ name: op.name, args: op.args, contents });
      assert.deepEqual([frame.isError, errorOf(frame).code, errorOf(frame).outcome, 'data' in frame.structuredContent], [true, 'bad_receipt', 'unknown', false], `${op.name}: ${contents.slice(0, 50)}`);
    }
  }
});

test('ответ с неизвестным полем результата при ПОЛОЖИТЕЛЬНОЙ квитанции (Result=0) — xml_invalid и ТОЧНО executed_unreadable, data нет; при отказе (Result=-1) исход rejected; повторов нет', async () => {
  for (const op of OPS) {
    const confirmed = await callOnce({ name: op.name, args: op.args, contents: wrap(`${op.name}Result`, `${tag('Result', 0)}${tag('EXTRA', '1')}`) });
    assert.deepEqual([confirmed.frame.isError, errorOf(confirmed.frame).code, errorOf(confirmed.frame).outcome, 'data' in confirmed.frame.structuredContent], [true, 'xml_invalid', 'executed_unreadable', false], `${op.name}: лишнее поле при Result=0`);
    assert.equal(confirmed.run.posts.length, 3, `${op.name}: повторов нет`);
    const refusal = await callOnce({ name: op.name, args: op.args, contents: wrap(`${op.name}Result`, `${tag('Result', -1)}${tag('EXTRA', '1')}`) });
    assert.deepEqual([refusal.frame.isError, refusal.frame.structuredContent.mcp!.outcome, refusal.frame.structuredContent.data], [true, 'rejected', { Result: -1 }], `${op.name}: лишнее поле при Result=-1`);
  }
});

test('неизвестный xsi:type результата (квитанция не доказана) — bad_receipt и исход unknown, а не executed_unreadable; запись не объявляется ни выполненной, ни отклонённой', async () => {
  for (const op of OPS) {
    const typed = `<${op.name}Result xmlns:i="http://www.w3.org/2001/XMLSchema-instance" i:type="НетТакогоТипа">${tag('Result', 0)}</${op.name}Result>`;
    const { frame } = await callOnce({ name: op.name, args: op.args, contents: typed });
    assert.deepEqual([frame.isError, errorOf(frame).code, errorOf(frame).outcome, 'data' in frame.structuredContent], [true, 'bad_receipt', 'unknown', false], op.name);
  }
});

// ───────────── неверные аргументы — ноль сети ─────────────

const BAD: readonly (readonly [name: string, args: unknown])[] = [
  ['AddToBlackList', {}], ['AddToBlackList', { personID: 'zzz' }], ['AddToBlackList', { personID: null }], ['AddToBlackList', { personID: 5 }], ['AddToBlackList', { personID: PERSON, лишний: 1 }], ['AddToBlackList', { sessionRef: 'чужая', personID: PERSON }], ['AddToBlackList', { personID: '00000000-0000-4000-8000-00000000000' }],
  ['RemoveFromBlackList', {}], ['RemoveFromBlackList', { personID: 'zzz' }], ['RemoveFromBlackList', { personID: null }], ['RemoveFromBlackList', { personID: [PERSON] }], ['RemoveFromBlackList', { personID: PERSON, лишний: 1 }], ['RemoveFromBlackList', { sessionRef: 'чужая', personID: PERSON }],
  ['ActivateVisitorRequest', {}], ['ActivateVisitorRequest', { cardCode: 'A1B2C3D4' }], ['ActivateVisitorRequest', { requestID: 'zzz' }], ['ActivateVisitorRequest', { requestID: null }], ['ActivateVisitorRequest', { requestID: REQUEST, cardCode: null }],
  ['ActivateVisitorRequest', { requestID: REQUEST, cardCode: 5 }], ['ActivateVisitorRequest', { requestID: REQUEST, cardCode: ['A1'] }], ['ActivateVisitorRequest', { requestID: REQUEST, лишний: 1 }], ['ActivateVisitorRequest', { sessionRef: 'чужая', requestID: REQUEST }],
  ['CloseVisitorRequest', {}], ['CloseVisitorRequest', { requestID: 'zzz' }], ['CloseVisitorRequest', { requestID: null }], ['CloseVisitorRequest', { visitorID: VISITOR }], ['CloseVisitorRequest', { requestID: REQUEST, лишний: 1 }], ['CloseVisitorRequest', { sessionRef: 'чужая', requestID: REQUEST }],
  ['CloseAllActiveVisitorRequests', {}], ['CloseAllActiveVisitorRequests', { visitorID: 'zzz' }], ['CloseAllActiveVisitorRequests', { visitorID: null }], ['CloseAllActiveVisitorRequests', { requestID: REQUEST }], ['CloseAllActiveVisitorRequests', { visitorID: VISITOR, лишний: 1 }], ['CloseAllActiveVisitorRequests', { sessionRef: 'чужая', visitorID: VISITOR }],
  ['SaveVisitorRequest', { request: null }], ['SaveVisitorRequest', { request: {} }], ['SaveVisitorRequest', { request: [] }], ['SaveVisitorRequest', { request: 'строка' }], ['SaveVisitorRequest', { request: { ...REQ, ЛИШНЕЕ: 1 } }], ['SaveVisitorRequest', { лишний: 1 }], ['SaveVisitorRequest', { sessionRef: 'чужая', request: REQ }],
  ...REQ_ORDER.filter((key) => !['PERSON_INFO', 'PURPOSE'].includes(key)).map((key): [string, unknown] => ['SaveVisitorRequest', { request: { ...REQ, [key]: undefined } }]),
  ['SaveVisitorRequest', { request: { ...REQ, ID: 'не-guid' } }], ['SaveVisitorRequest', { request: { ...REQ, ORGUNIT_ID: 5 } }], ['SaveVisitorRequest', { request: { ...REQ, PERSON_ID: null } }],
  ['SaveVisitorRequest', { request: { ...REQ, NUMBER: 1.5 } }], ['SaveVisitorRequest', { request: { ...REQ, NUMBER: '1' } }], ['SaveVisitorRequest', { request: { ...REQ, NUMBER: 2147483648 } }], ['SaveVisitorRequest', { request: { ...REQ, NUMBER: -2147483649 } }],
  ['SaveVisitorRequest', { request: { ...REQ, STATUS: '1' } }], ['SaveVisitorRequest', { request: { ...REQ, STATUS: 1.5 } }], ['SaveVisitorRequest', { request: { ...REQ, STATUS: 2147483648 } }], ['SaveVisitorRequest', { request: { ...REQ, STATUS: null } }], ['SaveVisitorRequest', { request: { ...REQ, STATUS: true } }],
  ['SaveVisitorRequest', { request: { ...REQ, DATE: '2026-03-01' } }], ['SaveVisitorRequest', { request: { ...REQ, ADMIT_START: '2026-13-01T00:00:00' } }], ['SaveVisitorRequest', { request: { ...REQ, ADMIT_END: 20260301 } }], ['SaveVisitorRequest', { request: { ...REQ, DATE: null } }],
  ['SaveVisitorRequest', { request: { ...REQ, PERSON_INFO: null } }], ['SaveVisitorRequest', { request: { ...REQ, PURPOSE: null } }], ['SaveVisitorRequest', { request: { ...REQ, PERSON_INFO: 5 } }], ['SaveVisitorRequest', { request: { ...REQ, PURPOSE: ['x'] } }],
  ['SaveVisitorRequest', { request: { ...REQ, $type: 'СтранныйТип' } }], ['SaveVisitorRequest', { request: { ...REQ, $type: 'Person' } }], ['SaveVisitorRequest', { request: { ...REQ, $type: 5 } }],
  ['SaveVisitorRequest', { request: { ...REQ, ISSUER_ID: G(0xe1) } }], ['SaveVisitorRequest', { request: { ...AUDIT, ISSUER_ID: undefined } }], ['SaveVisitorRequest', { request: { ...AUDIT, RVISION_DATE: undefined } }], ['SaveVisitorRequest', { request: { ...AUDIT, REVISOR_ID: undefined } }],
  ['SaveVisitorRequest', { request: { ...AUDIT, ACTIVATE_DATE: undefined } }], ['SaveVisitorRequest', { request: { ...AUDIT, ACTIVATOR_ID: undefined } }], ['SaveVisitorRequest', { request: { ...AUDIT, REVISOR_COMMENTS: null } }], ['SaveVisitorRequest', { request: { ...AUDIT, ISSUER_ID: 'не-guid' } }],
];

test('неверные аргументы всех шести операций (GUID, тип, nil у не-nillable, пропуск обязательных полей записи, int и dateTime вне формы, чужие поля и $type, чужая ссылка): отказ до сети — код ошибки, исход not_sent, ноль POST и ноль TCP', async () => {
  for (const [name, args] of BAD) {
    const { run, frame } = await callOnce({ name, args, replies: [] });
    const text = `${name} ${JSON.stringify(args).slice(0, 100)}`;
    assert.equal(frame.isError, true, text);
    assert.ok(['invalid_arguments', 'ref_invalid'].includes(errorOf(frame).code), `${text}: ${errorOf(frame).code}`);
    assert.deepEqual([errorOf(frame).outcome, errorOf(frame).closeState], ['not_sent', 'not_attempted'], text);
    assert.deepEqual([run.counters.tcp, run.counters.posts], [0, 0], `${text}: сеть не использовалась`);
  }
});

test('null у cardCode, самого request и полей выбранной ветви request (PERSON_INFO, PURPOSE, REVISOR_COMMENTS) — invalid_arguments до сети с подсказкой «опустите поле» (reason omit_field), значение не отражается', async () => {
  await refused('ActivateVisitorRequest', { requestID: REQUEST, cardCode: null }, 'cardCode: null', 'omit_field');
  for (const args of [{ request: { ...REQ, PERSON_INFO: null } }, { request: { ...REQ, PURPOSE: null } }, { request: { ...AUDIT, REVISOR_COMMENTS: null } }]) await refused('SaveVisitorRequest', args, JSON.stringify(args).slice(0, 60), 'omit_field');
  await refused('SaveVisitorRequest', { request: null }, 'request: null', 'omit_field');
});

test('без --internal-session=allow и без sessionRef: вызов отвергается до сети (internal_session_denied, исход not_sent, ноль POST); по умолчанию внутренний сеанс запрещён', async () => {
  for (const op of OPS) {
    const run = await runKernel({ argv: ['--catalog=2026.09', '--allow-insecure-http', `--allow-rule=name:${op.name}`], messages: [toolCall(2, op.name, op.args)], fixture: { replies: [] } });
    const frame = resultOf(run) as Frame;   // `as`: result ответа tools/call имеет форму кадра результата
    assert.deepEqual([frame.isError, errorOf(frame).code, errorOf(frame).outcome], [true, 'internal_session_denied', 'not_sent'], op.name);
    assert.deepEqual([run.counters.tcp, run.counters.posts], [0, 0], op.name);
  }
});

// ───────────── метаданные: аннотации, риск, область, описание ─────────────

test('записи объявлены честно: пять операций security → effect security_write, SaveVisitorRequest → write; destructiveHint=false, readOnlyHint=false, idempotentHint=false у всех шести; описание ≤400 символов, называет изменение и обещает «MCP не откатывает»; отката не обещает', () => {
  for (const op of OPS) {
    const entry = REGISTRY.find((item) => item.name === op.name)!.operation!;
    assert.deepEqual([entry.risk, entry.effect, entry.changesData, entry.sessionClass], [op.risk, op.risk === 'security' ? 'security_write' : 'write', true, 'S1'], op.name);
    assert.deepEqual([entry.annotations.readOnlyHint, entry.annotations.idempotentHint, entry.annotations.destructiveHint, entry.annotations.openWorldHint], [false, false, false, true], op.name);
    assert.ok([...entry.description].length <= 400, `${op.name}: ${[...entry.description].length}`);
    assert.match(entry.description, /MCP не откатывает/, `${op.name}: откат MCP не выполняет — об этом сказано`);
    assert.ok(!/можно откатить|откат возможен|восстанавлива|вернёт назад/i.test(entry.description), `${op.name}: откат не обещается`);
  }
  const description = (name: string) => REGISTRY.find((item) => item.name === name)!.operation!.description;
  assert.match(description('ActivateVisitorRequest'), /состояние заявки[\s\S]*идентификатора пула/, 'Activate предупреждает об изменении заявки и идентификатора');
  assert.match(description('CloseVisitorRequest'), /состояние заявки и идентификатора/);
  assert.match(description('CloseAllActiveVisitorRequests'), /Массовое действие/);
  assert.match(description('AddToBlackList'), /PNOffice/);
});

test('метки шести операций чёрного списка и заявок бюро пропусков в ТЕКУЩЕЙ редакции: domain blacklist / visitor, data personal / visitor-request, risk security×5 и write×1; дельты риска из §13.9 у трёх операций уже в редакции, у чёрного списка и SaveVisitorRequest дельты нет — строка = базовая строка', () => {
  assert.deepEqual(OPS.map(({ name }) => [name, REVISION.rowFor(name)!.domain, REVISION.rowFor(name)!.risk, [...REVISION.rowFor(name)!.data]]), [
    ['AddToBlackList', 'blacklist', 'security', ['personal']], ['RemoveFromBlackList', 'blacklist', 'security', ['personal']], ['ActivateVisitorRequest', 'visitor', 'security', ['visitor-request']],
    ['CloseVisitorRequest', 'visitor', 'security', ['visitor-request']], ['CloseAllActiveVisitorRequests', 'visitor', 'security', ['visitor-request']], ['SaveVisitorRequest', 'visitor', 'write', ['visitor-request']],
  ]);
  assert.deepEqual(OPS.filter(({ name }) => RISK_DELTAS[name] !== undefined).map(({ name }) => name), ['ActivateVisitorRequest', 'CloseVisitorRequest', 'CloseAllActiveVisitorRequests']);
  for (const op of OPS) {
    const entry = REGISTRY.find((item) => item.name === op.name)!;
    assert.deepEqual([entry.operation!.domain, [...entry.operation!.data], entry.operation!.risk], [REVISION.rowFor(op.name)!.domain, [...REVISION.rowFor(op.name)!.data], REVISION.rowFor(op.name)!.risk], `${op.name}: декларация = редакция`);
  }
});
