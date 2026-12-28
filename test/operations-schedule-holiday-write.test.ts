// Расписания и праздники (S1-записи): вход и выход восьми операций на ШТАТНОМ реестре и макете SOAP на loopback (внутрипроцессный stdio-кадр, обе версии SOAP).
// CreateAccessSchedule (GuidResult), SaveSchedule, SetScheduleDays, SetScheduleFix, SetHolidays (security_write), DeleteSchedule, DeleteScheduleDays, DeleteHolidays (destructive), результат BaseResult.
// Здесь: точные POST и все поля ответа, отказ службы ≠ отказ настроек, исход без квитанции (пропуск результата, потеря результата, bad_receipt), производные результаты на записи, неверные аргументы, метки и аннотации.
// Типизированные записи, даты и границы чисел — operations-schedule-holiday-input.test.ts; транспорт, утечки, пределы, ссылки сеанса — operations-schedule-holiday-transport.test.ts.
// Ожидаемые XML составлены независимо от кода (test/helpers/schedule-xml.ts, expected-xml.ts, op-kit.ts).
import assert from 'node:assert/strict';
import test from 'node:test';
import type { Failure, JsonObject, Warning } from '../contracts/kernel.d.mts';
import { REGISTRY } from '../src/registry.ts';
import { bodiesOf, callOnceFrame as callOnce, nilElement, resultOf, runKernel, stringResult, tag, toolCall, wrap } from './helpers/op-kit.ts';
import type { CycleFrame } from './helpers/op-cycles.ts';
import { expectedHeaders } from './helpers/expected-xml.ts';
import { L, cyclePosts, daysNode, holidaysNode, datesNode, scheduleNode } from './helpers/schedule-xml.ts';
import type { ScheduleNode } from './helpers/schedule-xml.ts';

const VERSIONS = ['1.1', '1.2'] as const;
const g = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const SCHEDULE_ID = g(0xa1);
const ZERO = '00000000-0000-0000-0000-000000000000';
/** Форма StringResult в выдаче (`data` приводится к ней через `as`: схема ответа записи известна, общий тип Json её не раскрывает). */
type StringReceipt = { readonly $type?: string; readonly Result: number; readonly ErrorMessage?: string; readonly Value?: string };
type Mcp = { readonly outcome?: string; readonly dataState?: string; readonly warnings?: readonly Warning[] };
// `as`: у выдачи с данными есть `data` (StringResult), у отказа службы — `mcp`, у отказа до сети — `error` (Failure); проверки читают только то, что есть в ветви, иначе TypeError, как и раньше.
const data = (frame: CycleFrame) => frame.structuredContent.data as StringReceipt;
const mcp = (frame: CycleFrame) => frame.structuredContent.mcp as Mcp;
const errorOf = (frame: { readonly structuredContent: object }) => (frame.structuredContent as Failure).error;
const receipt = stringResult;

/** Расписание доступа для CreateAccessSchedule (объявленный тип AccessSchedule — без $type) и для SaveSchedule (объявлен Schedule — нужен $type по PDF). */
const ACCESS = { ID: SCHEDULE_ID, NAME: 'Офис', DESC: 'Рабочие дни', IS_WEEK: true, HOLIDAYS_ACTION: 0 };
const ACCESS_TYPED = { $type: 'AccessSchedule', ...ACCESS };
const DAY = { DATE: '2026-01-05T00:00:00', INDEX: 1, INTERVALS: [{ START: '2026-01-05T09:00:00', END: '2026-01-05T18:00:00' }] };
const FIX = { DATE: '2026-01-06T00:00:00', INDEX: 0, ACTION: 1, INTERVALS: [] };
const HOLIDAYS = [{ NAME: 'Новый год', MONTH: 1, DAY: 1 }];

/** Восемь операций: аргументы, узлы запроса после sessionID (ожидание построено независимо от кода), риск, наличие Value (GuidResult). */
type Op = { name: string; args: JsonObject; nodes: readonly ScheduleNode[]; risk: string; effect: string; data: string; guid?: true };
const OPS: readonly Op[] = [
  { name: 'CreateAccessSchedule', args: { schedule: ACCESS, days: [DAY] }, nodes: [scheduleNode('schedule', ACCESS), daysNode('days', 'ScheduleDay', [DAY])], risk: 'write', effect: 'write', data: 'access-schedule', guid: true },
  { name: 'SaveSchedule', args: { schedule: ACCESS_TYPED }, nodes: [scheduleNode('schedule', ACCESS_TYPED)], risk: 'security', effect: 'security_write', data: 'schedule' },
  { name: 'SetScheduleDays', args: { scheduleID: SCHEDULE_ID, days: [DAY] }, nodes: [L('scheduleID', SCHEDULE_ID), daysNode('days', 'ScheduleDay', [DAY])], risk: 'security', effect: 'security_write', data: 'schedule' },
  { name: 'SetScheduleFix', args: { scheduleID: SCHEDULE_ID, fixes: [FIX] }, nodes: [L('scheduleID', SCHEDULE_ID), daysNode('fixes', 'ScheduleFix', [FIX])], risk: 'security', effect: 'security_write', data: 'schedule' },
  { name: 'DeleteSchedule', args: { scheduleID: SCHEDULE_ID }, nodes: [L('scheduleID', SCHEDULE_ID)], risk: 'destructive', effect: 'destructive', data: 'schedule' },
  { name: 'DeleteScheduleDays', args: { scheduleID: SCHEDULE_ID, days: ['2026-01-05T00:00:00'] }, nodes: [L('scheduleID', SCHEDULE_ID), datesNode(['2026-01-05T00:00:00'])], risk: 'destructive', effect: 'destructive', data: 'schedule' },
  { name: 'SetHolidays', args: { holidays: HOLIDAYS }, nodes: [holidaysNode('holidays', HOLIDAYS)], risk: 'security', effect: 'security_write', data: 'holiday' },
  { name: 'DeleteHolidays', args: { holidays: HOLIDAYS }, nodes: [holidaysNode('holidays', HOLIDAYS)], risk: 'destructive', effect: 'destructive', data: 'holiday' },
];
const ok = (op: Op, extra: { message?: string | undefined } = {}) => receipt(op.name, { result: 0, ...(op.guid ? { value: g(0xe1) } : {}), ...extra });

// ───────────── точные POST, все поля ответа ─────────────

test('восемь операций: точный POST внутреннего цикла в обеих версиях SOAP (вход, метод по WSDL, закрытие), успех Result=0 без isError, все поля результата (Result, ErrorMessage, Value у GuidResult) под WSDL-именами', async () => {
  for (const op of OPS) for (const version of VERSIONS) {
    const { run, frame } = await callOnce({ name: op.name, args: op.args, version, contents: ok(op) });
    assert.equal(run.code, 0, op.name);
    assert.equal(frame.isError, undefined, `${op.name} SOAP ${version}`);
    assert.deepEqual(data(frame), op.guid ? { Result: 0, Value: g(0xe1) } : { Result: 0 }, op.name);
    assert.deepEqual(bodiesOf(run), cyclePosts(version, op.name, op.nodes), `${op.name} SOAP ${version}: три POST точно`);
    assert.equal(frame.content[0].text, JSON.stringify(frame.structuredContent), 'content — полная копия structuredContent');
    const all = await callOnce({ name: op.name, args: op.args, version, contents: ok(op, { message: 'выполнено' }) });
    assert.deepEqual(data(all.frame), op.guid ? { Result: 0, ErrorMessage: 'выполнено', Value: g(0xe1) } : { Result: 0, ErrorMessage: 'выполнено' }, `${op.name}: все поля результата`);
  }
});

test('заголовки метода: SOAPAction «пространство/ИмяМетода» — в кавычках у SOAP 1.1 и параметром action у SOAP 1.2, тип содержимого по версии (проверка по POST метода)', async () => {
  for (const op of OPS) for (const version of VERSIONS) {
    const { run } = await callOnce({ name: op.name, args: op.args, version, contents: ok(op) });
    const expected = expectedHeaders({ version, method: op.name });
    const { headers } = run.posts[1]!;   // `!`: у вызова три POST; `!` у content-type: заголовок есть в каждом POST, иначе TypeError, как и раньше
    assert.ok(headers['content-type']!.startsWith(expected.mediaType), `${op.name} ${version}: ${headers['content-type']}`);
    if (version === '1.1') assert.equal(headers.soapaction, expected.soapAction, op.name);
    else assert.ok(headers['content-type']!.includes(`action="${expected.actionParameter}"`), `${op.name}: action в Content-Type (${headers['content-type']})`);
  }
});

test('CreateAccessSchedule: GuidResult.Value — как пришёл (регистр шестнадцатеричных цифр сохраняется, нулевой GUID — обычное значение); Value обязателен по WSDL', async () => {
  const op = OPS[0]!;   // `!`: первый элемент таблицы OPS
  for (const value of ['0A0B0C0D-0E0F-4A0B-8C0D-0E0F0A0B0C0D', '0a0b0c0d-0e0f-4a0b-8c0d-0e0f0a0b0c0d', ZERO]) {
    const { frame } = await callOnce({ name: op.name, args: op.args, contents: receipt(op.name, { result: 0, value }) });
    assert.deepEqual([frame.isError, data(frame)], [undefined, { Result: 0, Value: value }]);
  }
});

test('результат объявлен BaseResult (семь операций): допустимый наследник StringResult выдаётся целиком с $type и полем Value; ответ GuidResult у CreateAccessSchedule — по объявленному типу', async () => {
  const XSI_NS = 'xmlns:i="http://www.w3.org/2001/XMLSchema-instance"';
  for (const op of OPS.filter((item) => !item.guid)) {
    const derived = `<${op.name}Result ${XSI_NS} i:type="StringResult">${tag('Result', 0)}${tag('Value', 'значение')}</${op.name}Result>`;
    const { frame } = await callOnce({ name: op.name, args: op.args, contents: derived });
    assert.deepEqual([frame.isError, data(frame)], [undefined, { $type: 'StringResult', Result: 0, Value: 'значение' }], op.name);
  }
});

// ───────────── отказ службы ≠ отказ настроек ─────────────

test('Result=-1 с ErrorMessage и Result=1 — отказ службы (isError, outcome rejected, точные Result и текст); значения >0 не называются документированными кодами; ведущие нули и пробелы Result по XSD; запрос отправлен один раз', async () => {
  for (const op of OPS) {
    const refused = await callOnce({ name: op.name, args: op.args, contents: receipt(op.name, { result: -1, message: 'нет прав', ...(op.guid ? { value: ZERO } : {}) }) });
    assert.deepEqual([refused.frame.isError, mcp(refused.frame).outcome], [true, 'rejected'], op.name);
    assert.deepEqual(data(refused.frame), op.guid ? { Result: -1, ErrorMessage: 'нет прав', Value: ZERO } : { Result: -1, ErrorMessage: 'нет прав' }, `${op.name}: Value отказа выдаётся как пришёл (ключом расписания не является)`);
    assert.equal(refused.run.posts.length, 3, `${op.name}: вход, метод, закрытие — повторов нет`);
    const reserved = await callOnce({ name: op.name, args: op.args, contents: receipt(op.name, { result: 1, ...(op.guid ? { value: ZERO } : {}) }) });
    assert.deepEqual([reserved.frame.isError, mcp(reserved.frame).outcome, data(reserved.frame).Result], [true, 'rejected', 1], `${op.name}: Result=1 — отказ с точным кодом`);
    for (const lexical of ['+007', ' 7 ', '007']) {
      const padded = await callOnce({ name: op.name, args: op.args, contents: receipt(op.name, { result: lexical, ...(op.guid ? { value: ZERO } : {}) }) });
      assert.deepEqual([padded.frame.isError, data(padded.frame).Result], [true, 7], `${op.name}: Result ${JSON.stringify(lexical)} читается по XSD как 7`);
    }
  }
});

test('отказ службы (rejected) отличается от отказа до сети: неверные аргументы дают invalid_arguments с исходом not_sent и ноль POST, а не rejected', async () => {
  const { run, frame } = await callOnce({ name: 'SetHolidays', args: { holidays: [{ MONTH: 256, DAY: 1 }] }, replies: [] });
  assert.deepEqual([frame.isError, errorOf(frame).code, errorOf(frame).outcome, errorOf(frame).closeState, 'mcp' in frame.structuredContent], [true, 'invalid_arguments', 'not_sent', 'not_attempted', false]);
  assert.deepEqual([run.counters.tcp, run.counters.posts], [0, 0]);
});

test('правила предметной области MCP не навязывает: нарушение условий PDF (6 дней у недельного расписания, не понедельник, праздники «со вставкой» у расписания доступа) передаётся службе как есть; отказ службы возвращается точным Result', async () => {
  const six = Array.from({ length: 6 }, (_, i) => ({ DATE: '2026-01-07T00:00:00', INDEX: i + 7 }));
  const args = { schedule: { ...ACCESS, HOLIDAYS_ACTION: 1 }, days: six };
  for (const version of VERSIONS) {
    const refused = await callOnce({ name: 'CreateAccessSchedule', args, version, contents: receipt('CreateAccessSchedule', { result: -1, message: 'нарушено правило', value: ZERO }) });
    assert.deepEqual(bodiesOf(refused.run), cyclePosts(version, 'CreateAccessSchedule', [scheduleNode('schedule', args.schedule), daysNode('days', 'ScheduleDay', six)]), `SOAP ${version}: данные не изменены и не проверены`);
    assert.deepEqual([refused.frame.isError, mcp(refused.frame).outcome, data(refused.frame).Result], [true, 'rejected', -1]);
  }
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

test('Result=0 без обязательного GuidResult.Value или с Value не по шаблону GUID — ответ невалиден (xml_invalid), но служба подтвердила запись: исход executed_unreadable, а не rejected и не unknown; data нет', async () => {
  for (const value of [undefined, 'не-guid']) {
    const { frame } = await callOnce({ name: 'CreateAccessSchedule', args: OPS[0]!.args, contents: receipt('CreateAccessSchedule', { result: 0, value }) });
    assert.deepEqual([frame.isError, errorOf(frame).code, errorOf(frame).outcome, 'data' in frame.structuredContent], [true, 'xml_invalid', 'executed_unreadable', false], String(value));
  }
});

test('ответ с неизвестным полем результата: при Result=0 — xml_invalid и ТОЧНО executed_unreadable, при Result=-1 — rejected; повторов нет; неизвестный xsi:type результата — bad_receipt и unknown', async () => {
  for (const op of OPS) {
    const guid = op.guid ? tag('Value', g(0xe1)) : '';
    const confirmed = await callOnce({ name: op.name, args: op.args, contents: wrap(`${op.name}Result`, `${tag('Result', 0)}${guid}${tag('EXTRA', '1')}`) });
    assert.deepEqual([confirmed.frame.isError, errorOf(confirmed.frame).code, errorOf(confirmed.frame).outcome, 'data' in confirmed.frame.structuredContent], [true, 'xml_invalid', 'executed_unreadable', false], `${op.name}: лишнее поле при Result=0`);
    assert.equal(confirmed.run.posts.length, 3, `${op.name}: повторов нет`);
    const refused = await callOnce({ name: op.name, args: op.args, contents: wrap(`${op.name}Result`, `${tag('Result', -1)}${guid}${tag('EXTRA', '1')}`) });
    assert.deepEqual([refused.frame.isError, refused.frame.structuredContent.mcp!.outcome, refused.frame.structuredContent.data], [true, 'rejected', { Result: -1 }], `${op.name}: лишнее поле при Result=-1`);
  }
  for (const op of OPS.filter((item) => !item.guid)) {
    const typed = `<${op.name}Result xmlns:i="http://www.w3.org/2001/XMLSchema-instance" i:type="НетТакогоТипа">${tag('Result', 0)}</${op.name}Result>`;
    const { frame } = await callOnce({ name: op.name, args: op.args, contents: typed });
    assert.deepEqual([frame.isError, errorOf(frame).code, errorOf(frame).outcome, 'data' in frame.structuredContent], [true, 'bad_receipt', 'unknown', false], op.name);
  }
});

// ───────────── неверные аргументы — ноль сети ─────────────

const DT = '2026-01-05T00:00:00';
const BAD: readonly (readonly [name: string, args: unknown])[] = [
  ['CreateAccessSchedule', { schedule: { ID: SCHEDULE_ID, IS_WEEK: true, HOLIDAYS_ACTION: 0 }, лишний: 1 }], ['CreateAccessSchedule', { schedule: null }], ['CreateAccessSchedule', { days: null }], ['CreateAccessSchedule', { schedule: 'строка' }],
  ['CreateAccessSchedule', { schedule: { ID: 'не-guid', IS_WEEK: true, HOLIDAYS_ACTION: 0 } }], ['CreateAccessSchedule', { schedule: { ID: SCHEDULE_ID, HOLIDAYS_ACTION: 0 } }], ['CreateAccessSchedule', { schedule: { ID: SCHEDULE_ID, IS_WEEK: 'true', HOLIDAYS_ACTION: 0 } }],
  ['CreateAccessSchedule', { schedule: { ID: SCHEDULE_ID, IS_WEEK: true, HOLIDAYS_ACTION: 0, NAME: null } }], ['CreateAccessSchedule', { schedule: { ID: SCHEDULE_ID, IS_WEEK: true, HOLIDAYS_ACTION: 0, HOURS_PER_WEEK: 40 } }],
  ['CreateAccessSchedule', { schedule: { $type: 'AccessSchedule', ID: SCHEDULE_ID, IS_WEEK: true, HOLIDAYS_ACTION: 0 } }], ['CreateAccessSchedule', { schedule: { $type: 'Schedule', ID: SCHEDULE_ID } }], ['CreateAccessSchedule', { schedule: { $type: 'WorktimeSchedule', ID: SCHEDULE_ID, IS_WEEK: true, HOLIDAYS_ACTION: 0 } }],
  ['CreateAccessSchedule', { days: [{ DATE: DT }] }], ['CreateAccessSchedule', { days: [{ INDEX: 1 }] }], ['CreateAccessSchedule', { days: [{ DATE: '2026-01-05', INDEX: 1 }] }], ['CreateAccessSchedule', { days: [{ DATE: DT, INDEX: 1.5 }] }], ['CreateAccessSchedule', { days: [{ DATE: DT, INDEX: 2147483648 }] }],
  ['CreateAccessSchedule', { days: [{ DATE: DT, INDEX: 1, ACTION: 0 }] }], ['CreateAccessSchedule', { days: [{ DATE: DT, INDEX: 1, INTERVALS: [{ START: DT }] }] }], ['CreateAccessSchedule', { days: [{ DATE: DT, INDEX: 1, INTERVALS: null }] }],
  ['CreateAccessSchedule', { days: [{ DATE: DT, INDEX: 1, INTERVALS: [{ START: DT, END: DT, TYPE: 0 }] }] }], ['CreateAccessSchedule', { days: [{ $type: 'ScheduleDay', DATE: DT, INDEX: 1 }] }], ['CreateAccessSchedule', { days: DT }], ['CreateAccessSchedule', { days: {} }],
  ['CreateAccessSchedule', { sessionRef: 'чужая' }],
  ['SaveSchedule', { schedule: { ID: 'zzz' } }], ['SaveSchedule', { schedule: { NAME: 'нет ID' } }], ['SaveSchedule', { schedule: { ID: SCHEDULE_ID, DESC: 'чужое поле' } }], ['SaveSchedule', { schedule: { ID: SCHEDULE_ID, NAME: null } }],
  ['SaveSchedule', { schedule: { $type: 'Schedule', ID: SCHEDULE_ID } }], ['SaveSchedule', { schedule: { $type: 'ScheduleDay', ID: SCHEDULE_ID } }], ['SaveSchedule', { schedule: { $type: 'WorktimeSchedule', ID: SCHEDULE_ID, IS_WEEK: true, HOLIDAYS_ACTION: 0 } }],
  ['SaveSchedule', { schedule: [] }], ['SaveSchedule', { schedule: null }], ['SaveSchedule', { sessionRef: 7 }], ['SaveSchedule', { schedule: { ID: SCHEDULE_ID }, лишний: 1 }],
  ['SetScheduleDays', {}], ['SetScheduleDays', { scheduleID: 'zzz' }], ['SetScheduleDays', { scheduleID: null }], ['SetScheduleDays', { scheduleID: SCHEDULE_ID, days: null }], ['SetScheduleDays', { scheduleID: SCHEDULE_ID, days: [{ DATE: DT, INDEX: 1, ACTION: 1 }] }],
  ['SetScheduleDays', { scheduleID: SCHEDULE_ID, days: [{ $type: 'ScheduleFix', DATE: DT, INDEX: 0 }] }], ['SetScheduleDays', { scheduleID: SCHEDULE_ID, days: [{ $type: 'WorktimeInterval', DATE: DT, INDEX: 1 }] }], ['SetScheduleDays', { scheduleID: SCHEDULE_ID, days: [1] }], ['SetScheduleDays', { scheduleID: SCHEDULE_ID, sessionRef: 'чужая' }],
  ['SetScheduleFix', {}], ['SetScheduleFix', { scheduleID: 'zzz' }], ['SetScheduleFix', { scheduleID: SCHEDULE_ID, fixes: null }], ['SetScheduleFix', { scheduleID: SCHEDULE_ID, fixes: [{ DATE: DT, INDEX: 0 }] }], ['SetScheduleFix', { scheduleID: SCHEDULE_ID, fixes: [{ DATE: DT, ACTION: 0 }] }],
  ['SetScheduleFix', { scheduleID: SCHEDULE_ID, fixes: [{ DATE: DT, INDEX: 0, ACTION: 0.5 }] }], ['SetScheduleFix', { scheduleID: SCHEDULE_ID, fixes: [{ DATE: DT, INDEX: 0, ACTION: 2147483648 }] }], ['SetScheduleFix', { scheduleID: SCHEDULE_ID, fixes: [{ $type: 'ScheduleFix', DATE: DT, INDEX: 0, ACTION: 0 }] }],
  ['SetScheduleFix', { scheduleID: SCHEDULE_ID, fixes: 'x' }], ['SetScheduleFix', { scheduleID: SCHEDULE_ID, лишний: 1 }],
  ['DeleteSchedule', {}], ['DeleteSchedule', { scheduleID: 'zzz' }], ['DeleteSchedule', { scheduleID: null }], ['DeleteSchedule', { scheduleID: SCHEDULE_ID, лишний: 1 }], ['DeleteSchedule', { sessionRef: 'чужая', scheduleID: SCHEDULE_ID }],
  ['DeleteScheduleDays', {}], ['DeleteScheduleDays', { scheduleID: 'zzz' }], ['DeleteScheduleDays', { scheduleID: SCHEDULE_ID, days: null }], ['DeleteScheduleDays', { scheduleID: SCHEDULE_ID, days: [null] }], ['DeleteScheduleDays', { scheduleID: SCHEDULE_ID, days: ['2026-01-05'] }],
  ['DeleteScheduleDays', { scheduleID: SCHEDULE_ID, days: [20260105] }], ['DeleteScheduleDays', { scheduleID: SCHEDULE_ID, days: DT }], ['DeleteScheduleDays', { scheduleID: SCHEDULE_ID, days: [{ DATE: DT }] }], ['DeleteScheduleDays', { scheduleID: SCHEDULE_ID, days: ['2026-02-30T00:00:00'] }],
  ['SetHolidays', { holidays: [{ MONTH: 256, DAY: 1 }] }], ['SetHolidays', { holidays: [{ MONTH: 1, DAY: 256 }] }], ['SetHolidays', { holidays: [{ MONTH: -1, DAY: 1 }] }], ['SetHolidays', { holidays: [{ MONTH: 1.5, DAY: 1 }] }], ['SetHolidays', { holidays: [{ MONTH: '1', DAY: 1 }] }],
  ['SetHolidays', { holidays: [{ DAY: 1 }] }], ['SetHolidays', { holidays: [{ MONTH: 1 }] }], ['SetHolidays', { holidays: [{ NAME: null, MONTH: 1, DAY: 1 }] }], ['SetHolidays', { holidays: [{ NAME: 5, MONTH: 1, DAY: 1 }] }], ['SetHolidays', { holidays: [{ MONTH: 1, DAY: 1, ЛИШНЕЕ: 1 }] }],
  ['SetHolidays', { holidays: [{ $type: 'Holiday', MONTH: 1, DAY: 1 }] }], ['SetHolidays', { holidays: null }], ['SetHolidays', { holidays: {} }], ['SetHolidays', { holidays: [[]] }], ['SetHolidays', { sessionRef: 'чужая' }], ['SetHolidays', { holidays: [], лишний: 1 }],
  ['DeleteHolidays', { holidays: [{ MONTH: 256, DAY: 1 }] }], ['DeleteHolidays', { holidays: [{ MONTH: 1, DAY: -1 }] }], ['DeleteHolidays', { holidays: [{ DAY: 1 }] }], ['DeleteHolidays', { holidays: [{ NAME: null, MONTH: 1, DAY: 1 }] }], ['DeleteHolidays', { holidays: null }],
  ['DeleteHolidays', { holidays: 'x' }], ['DeleteHolidays', { sessionRef: 'чужая' }], ['DeleteHolidays', { holidays: [{ MONTH: 1, DAY: 1, ID: 1 }] }],
];

test('неверные аргументы всех восьми операций (GUID, тип, число вне диапазона, nil у не-nillable, чужие поля, $type, неполные записи, не-даты, чужая ссылка): отказ до сети — код ошибки, исход not_sent, ноль POST и ноль TCP', async () => {
  for (const [name, args] of BAD) {
    const { run, frame } = await callOnce({ name, args, replies: [] });
    const text = `${name} ${JSON.stringify(args).slice(0, 90)}`;
    assert.equal(frame.isError, true, text);
    assert.ok(['invalid_arguments', 'ref_invalid'].includes(errorOf(frame).code), `${text}: ${errorOf(frame).code}`);
    assert.deepEqual([errorOf(frame).outcome, errorOf(frame).closeState], ['not_sent', 'not_attempted'], text);
    assert.deepEqual([run.counters.tcp, run.counters.posts], [0, 0], `${text}: сеть не использовалась`);
  }
});

test('null у необязательного не-nillable аргумента: массивы верхнего уровня, schedule и NAME выбранной ветви дают omit_field; в двух неоднозначных записях отказ без подсказки', async () => {
  const top: readonly (readonly [name: string, args: unknown])[] = [['CreateAccessSchedule', { days: null }], ['SetScheduleDays', { scheduleID: SCHEDULE_ID, days: null }], ['SetScheduleFix', { scheduleID: SCHEDULE_ID, fixes: null }],
    ['DeleteScheduleDays', { scheduleID: SCHEDULE_ID, days: null }], ['SetHolidays', { holidays: null }], ['DeleteHolidays', { holidays: null }]];
  for (const [name, args] of top) {
    const { frame } = await callOnce({ name, args, replies: [] });
    assert.deepEqual([errorOf(frame).code, errorOf(frame).reason], ['invalid_arguments', 'omit_field'], `${name} ${JSON.stringify(args).slice(0, 70)}`);
  }
  const nested: readonly (readonly [name: string, args: unknown, reason: string | undefined])[] = [
    ['CreateAccessSchedule', { schedule: null }, 'omit_field'],
    ['CreateAccessSchedule', { schedule: { ID: SCHEDULE_ID, IS_WEEK: true, HOLIDAYS_ACTION: 0, NAME: null } }, 'omit_field'],
    ['CreateAccessSchedule', { days: [{ DATE: DT, INDEX: 1, INTERVALS: null }] }, undefined],
    ['SaveSchedule', { schedule: null }, 'omit_field'],
    ['SaveSchedule', { schedule: { $type: 'AccessSchedule', ID: SCHEDULE_ID, IS_WEEK: true, HOLIDAYS_ACTION: 0, NAME: null } }, 'omit_field'],
    ['SetHolidays', { holidays: [{ NAME: null, MONTH: 1, DAY: 1 }] }, undefined],
  ];
  for (const [name, args, reason] of nested) {
    const { run, frame } = await callOnce({ name, args, replies: [] });
    assert.deepEqual([errorOf(frame).code, errorOf(frame).outcome, errorOf(frame).reason, run.counters.posts], ['invalid_arguments', 'not_sent', reason, 0], `${name} ${JSON.stringify(args).slice(0, 70)}`);
  }
});

test('без --internal-session=allow и без sessionRef: вызов отвергается до сети (internal_session_denied, исход not_sent, ноль POST); по умолчанию внутренний сеанс запрещён', async () => {
  for (const op of OPS) {
    const run = await runKernel({ argv: ['--catalog=2026.09', '--allow-insecure-http', `--allow-rule=name:${op.name}`], messages: [toolCall(2, op.name, op.args)], fixture: { replies: [] } });
    const frame = resultOf(run) as CycleFrame;   // `as`: форма `result` ответа `tools/call` — CycleFrame (как в callOnce)
    assert.deepEqual([frame.isError, errorOf(frame).code, errorOf(frame).outcome], [true, 'internal_session_denied', 'not_sent'], op.name);
    assert.deepEqual([run.counters.tcp, run.counters.posts], [0, 0], op.name);
  }
});

// ───────────── метаданные: риск, метки, аннотации, описание ─────────────

test('записи объявлены честно: риск и эффект по карточке (write×1, security×4 → security_write, destructive×3), changesData=true, S1; destructiveHint=true только у Delete*, readOnlyHint=false и idempotentHint=false у всех; описание ≤400 символов и называет изменение данных; откат не обещается', () => {
  const risks = OPS.map((op) => op.risk);
  assert.deepEqual([risks.filter((risk) => risk === 'write').length, risks.filter((risk) => risk === 'security').length, risks.filter((risk) => risk === 'destructive').length], [1, 4, 3]);
  for (const op of OPS) {
    const entry = REGISTRY.find((item) => item.name === op.name)!.operation!;   // `!`: имя операции взято из реестра, у записи есть операция
    assert.deepEqual([entry.risk, entry.effect, entry.changesData, entry.sessionClass], [op.risk, op.effect, true, 'S1'], op.name);
    assert.deepEqual([entry.annotations.readOnlyHint, entry.annotations.idempotentHint, entry.annotations.destructiveHint, entry.annotations.openWorldHint], [false, false, op.risk === 'destructive', true], op.name);
    assert.ok([...entry.description].length <= 400, `${op.name}: ${[...entry.description].length}`);
    assert.match(entry.description, /меняет данные службы|Удаление данных службы/, `${op.name}: предупреждение об изменении данных`);
    assert.ok(!/можно откатить|откат возможен|восстанавлива|вернёт назад/i.test(entry.description), `${op.name}: откат не обещается`);
    assert.deepEqual([entry.domain, [...entry.data]], ['schedule', [op.data]], op.name);
  }
});
