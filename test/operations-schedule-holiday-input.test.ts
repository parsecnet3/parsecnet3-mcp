// Расписания и праздники (S1-записи): ВХОД восьми операций — типизированные записи Schedule/AccessSchedule/WorktimeSchedule, дни ScheduleDay/ScheduleFix, интервалы
// TimeInterval/WorktimeInterval, праздники Holiday, массивы (пропуск ≠ [] ≠ null-элемент), числа int/unsignedByte на границах, xs:dateTime (дробь секунд, пояс, XSD 1.0) и
// отказ неверных значений до сети. Правила предметной области из PDF (7 дней, понедельник, «с заменой», не более трёх шаблонов) MCP НЕ проверяет: нарушающие их данные передаются службе.
// Ожидаемые XML составлены независимо от кода (test/helpers/schedule-xml.ts: собственная модель xsi:type/xsi:nil и области префикса, expected-xml.ts).
import assert from 'node:assert/strict';
import test from 'node:test';
import type { SoapVersion } from '../contracts/kernel.d.mts';
import { bodiesOf, callOnceFrame as callOnce, stringResult } from './helpers/op-kit.ts';
import type { CycleFrame } from './helpers/op-cycles.ts';
import { L, C, cyclePosts, datesNode, daysNode, holidaysNode, scheduleNode } from './helpers/schedule-xml.ts';
import type { ScheduleNode } from './helpers/schedule-xml.ts';

const VERSIONS = ['1.1', '1.2'] as const;
const g = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const SCHEDULE_ID = g(0xa1);
const MONDAY = '2026-01-05T00:00:00';
const SHIFT = [{ START: '2026-01-05T09:00:00', END: '2026-01-05T18:00:00' }];
const errorOf = (frame: CycleFrame) => frame.structuredContent.error!;   // `!`: у отказа структура ошибки есть; иначе TypeError, как и раньше

/** Один вызов на обеих версиях SOAP: успех без isError и точные три POST. */
async function accepted(name: string, args: unknown, nodes: readonly ScheduleNode[], label: string, versions: readonly SoapVersion[] = VERSIONS) {
  for (const version of versions) {
    const contents = stringResult(name, { result: 0, ...(name === 'CreateAccessSchedule' ? { value: g(0xe1) } : {}) });
    const { run, frame } = await callOnce({ name, args, version, contents });
    assert.equal(frame.isError, undefined, `${name} SOAP ${version}: ${label}`);
    assert.deepEqual(bodiesOf(run), cyclePosts(version, name, nodes), `${name} SOAP ${version}: ${label}`);
  }
}
/** Отказ до сети: invalid_arguments, исход not_sent, ноль POST и TCP. */
async function refused(name: string, args: unknown, label: string) {
  const { run, frame } = await callOnce({ name, args, replies: [] });
  assert.deepEqual([frame.isError, errorOf(frame).code, errorOf(frame).outcome, run.counters.tcp, run.counters.posts], [true, 'invalid_arguments', 'not_sent', 0, 0], `${name}: ${label}`);
}

const week = () => Array.from({ length: 7 }, (_, i) => ({ DATE: MONDAY, INDEX: i + 1, INTERVALS: i < 5 ? SHIFT : [] }));
const ACCESS = { ID: SCHEDULE_ID, NAME: 'Офис', DESC: 'Рабочие дни', IS_WEEK: true, HOLIDAYS_ACTION: 0 };
const WORKTIME = { $type: 'WorktimeSchedule', ID: SCHEDULE_ID, NAME: 'Смена', DESC: 'Учёт', IS_WEEK: true, HOLIDAYS_ACTION: 1, HOURS_PER_WEEK: 40, HOURS_PER_DAY: 8 };

// ───────────── CreateAccessSchedule ─────────────

test('CreateAccessSchedule: недельное расписание доступа — 7 дней, понедельник, «с заменой» (HOLIDAYS_ACTION=0): точный XML обеих версий; пустые дни — <INTERVALS/>', async () => {
  await accepted('CreateAccessSchedule', { schedule: ACCESS, days: week() }, [scheduleNode('schedule', ACCESS), daysNode('days', 'ScheduleDay', week())], 'неделя');
});

test('CreateAccessSchedule: schedule с $type WorktimeSchedule (наследник AccessSchedule) — xsi:type и поля цепочки ID, NAME, DESC, IS_WEEK, HOLIDAYS_ACTION, HOURS_PER_WEEK, HOURS_PER_DAY; «со вставкой» передаётся как есть; нарушение (6 дней) тоже передаётся', async () => {
  const six = week().slice(0, 6);
  await accepted('CreateAccessSchedule', { schedule: WORKTIME, days: week() }, [scheduleNode('schedule', WORKTIME), daysNode('days', 'ScheduleDay', week())], 'worktime, 7 дней');
  await accepted('CreateAccessSchedule', { schedule: WORKTIME, days: six }, [scheduleNode('schedule', WORKTIME), daysNode('days', 'ScheduleDay', six)], 'worktime, 6 дней');
  const notWeek = { ...ACCESS, IS_WEEK: false, HOLIDAYS_ACTION: 2 };
  await accepted('CreateAccessSchedule', { schedule: notWeek, days: [{ DATE: '2026-03-04T00:00:00', INDEX: 3 }] }, [scheduleNode('schedule', notWeek), daysNode('days', 'ScheduleDay', [{ DATE: '2026-03-04T00:00:00', INDEX: 3 }])], 'не недельное, не понедельник, индекс 3');
});

test('CreateAccessSchedule: schedule и days пропущены (minOccurs=0) — запрос без элементов; days: [] — пустой контейнер <days/>; три формы различаются на проводе', async () => {
  await accepted('CreateAccessSchedule', {}, [], 'оба пропущены');
  await accepted('CreateAccessSchedule', { schedule: ACCESS }, [scheduleNode('schedule', ACCESS)], 'days пропущен');
  await accepted('CreateAccessSchedule', { schedule: ACCESS, days: [] }, [scheduleNode('schedule', ACCESS), C('days')], 'days = []');
  await accepted('CreateAccessSchedule', { days: week().slice(0, 1) }, [daysNode('days', 'ScheduleDay', week().slice(0, 1))], 'schedule пропущен');
});

test('CreateAccessSchedule: days — null-элемент (xsi:nil) допустим на позиции массива (элемент nillable), порядок сохраняется; INTERVALS: пропущен / [] / null-элемент / обычный и WorktimeInterval (TYPE) вперемешку', async () => {
  const days = [null, { DATE: MONDAY, INDEX: 1 }, null, { DATE: MONDAY, INDEX: 2, INTERVALS: [] }, { DATE: MONDAY, INDEX: 3, INTERVALS: [null] },
    { DATE: MONDAY, INDEX: 4, INTERVALS: [{ START: '2026-01-05T09:00:00', END: '2026-01-05T13:00:00', $type: 'WorktimeInterval', TYPE: 0 }, null, { START: '2026-01-05T13:00:00', END: '2026-01-05T14:00:00', $type: 'WorktimeInterval', TYPE: 2 }, { START: '2026-01-05T14:00:00', END: '2026-01-05T18:00:00' }] }];
  await accepted('CreateAccessSchedule', { schedule: ACCESS, days }, [scheduleNode('schedule', ACCESS), daysNode('days', 'ScheduleDay', days)], 'nil и интервалы');
});

test('CreateAccessSchedule: элемент days с $type ScheduleFix (наследник ScheduleDay) — xsi:type и поля DATE, INDEX, INTERVALS, ACTION в порядке цепочки; вложенный WorktimeInterval не повторяет объявление префикса', async () => {
  const days = [{ $type: 'ScheduleFix', DATE: '2026-01-06T00:00:00', INDEX: 0, ACTION: 1, INTERVALS: [{ $type: 'WorktimeInterval', START: '2026-01-06T09:00:00', END: '2026-01-06T10:00:00', TYPE: 3 }, null] }, { DATE: MONDAY, INDEX: 1 }];
  await accepted('CreateAccessSchedule', { schedule: ACCESS, days }, [scheduleNode('schedule', ACCESS), daysNode('days', 'ScheduleDay', days)], 'ScheduleFix в days');
});

test('xs:dateTime: дробь секунд и пояс сохраняются как заданы (…T00:00:00, .123, .1234567890, Z, +03:00, -14:00, +14:00) в DATE, START и END; MCP не пересчитывает зону и не нормализует', async () => {
  const stamps = ['2026-01-05T00:00:00', '2026-01-05T00:00:00.123', '2026-01-05T00:00:00.1234567890', '2026-01-05T00:00:00Z', '2026-01-05T00:00:00+03:00', '2026-01-05T09:30:15.5-14:00', '2026-01-05T09:00:00+14:00'];
  const days = stamps.map((stamp, index) => ({ DATE: stamp, INDEX: index + 1, INTERVALS: [{ START: stamp, END: stamps[(index + 1) % stamps.length] }] }));
  await accepted('CreateAccessSchedule', { days }, [daysNode('days', 'ScheduleDay', days)], 'даты в CreateAccessSchedule');
  await accepted('SetScheduleDays', { scheduleID: SCHEDULE_ID, days }, [L('scheduleID', SCHEDULE_ID), daysNode('days', 'ScheduleDay', days)], 'даты в SetScheduleDays');
  await accepted('DeleteScheduleDays', { scheduleID: SCHEDULE_ID, days: stamps }, [L('scheduleID', SCHEDULE_ID), datesNode(stamps)], 'даты в DeleteScheduleDays');
});

test('строки записей: NAME и DESC — пропуск ≠ "" ≠ юникод с разметкой (экранируется), IS_WEEK true/false, HOLIDAYS_ACTION на границах xs:int (−2147483648, 2147483647); INDEX на границах', async () => {
  const cases = [{ ID: SCHEDULE_ID, IS_WEEK: false, HOLIDAYS_ACTION: -2147483648 }, { ID: SCHEDULE_ID, NAME: '', DESC: '', IS_WEEK: true, HOLIDAYS_ACTION: 2147483647 },
    { ID: SCHEDULE_ID.toUpperCase(), NAME: `${'Ж'.repeat(300)}😀`, DESC: '<&>"\' текст ', IS_WEEK: true, HOLIDAYS_ACTION: 2 }];
  for (const schedule of cases) await accepted('CreateAccessSchedule', { schedule }, [scheduleNode('schedule', schedule)], JSON.stringify(schedule).slice(0, 50));
  const days = [{ DATE: MONDAY, INDEX: -2147483648 }, { DATE: MONDAY, INDEX: 2147483647 }, { DATE: MONDAY, INDEX: 0 }];
  await accepted('CreateAccessSchedule', { days }, [daysNode('days', 'ScheduleDay', days)], 'INDEX на границах');
});

// ───────────── SaveSchedule ─────────────

test('SaveSchedule: три формы schedule — Schedule (без $type: ID, NAME), AccessSchedule и WorktimeSchedule (с $type и полями цепочки); точный XML и порядок ID, NAME, DESC, IS_WEEK, HOLIDAYS_ACTION, HOURS_PER_WEEK, HOURS_PER_DAY', async () => {
  const forms = [{ ID: SCHEDULE_ID }, { ID: SCHEDULE_ID, NAME: '' }, { ID: SCHEDULE_ID, NAME: 'Только имя' }, { $type: 'AccessSchedule', ...ACCESS }, { $type: 'AccessSchedule', ID: SCHEDULE_ID, IS_WEEK: false, HOLIDAYS_ACTION: 1 }, WORKTIME];
  for (const schedule of forms) await accepted('SaveSchedule', { schedule }, [scheduleNode('schedule', schedule)], JSON.stringify(schedule).slice(0, 60));
});

test('SaveSchedule: schedule пропущен — запрос без элемента (поведение службы MCP не предсказывает); регистр GUID сохраняется', async () => {
  await accepted('SaveSchedule', {}, [], 'без schedule');
  const upper = { ID: 'AABBCCDD-0E0F-4A0B-8C0D-0E0F0A0B0C0D' };
  await accepted('SaveSchedule', { schedule: upper }, [scheduleNode('schedule', upper)], 'верхний регистр GUID');
});

test('SaveSchedule: поля чужого типа и неполные записи отвергаются до сети — DESC/IS_WEEK/HOLIDAYS_ACTION без $type, HOURS_* без WorktimeSchedule, пропуск обязательных IS_WEEK/HOLIDAYS_ACTION/HOURS_*, $type базового Schedule, чужой $type', async () => {
  const bad = [{ ID: SCHEDULE_ID, DESC: 'x' }, { ID: SCHEDULE_ID, IS_WEEK: true }, { ID: SCHEDULE_ID, HOLIDAYS_ACTION: 0 }, { $type: 'AccessSchedule', ID: SCHEDULE_ID, HOURS_PER_WEEK: 1 }, { $type: 'AccessSchedule', ID: SCHEDULE_ID, IS_WEEK: true },
    { $type: 'AccessSchedule', ID: SCHEDULE_ID, HOLIDAYS_ACTION: 1 }, { $type: 'WorktimeSchedule', ID: SCHEDULE_ID, IS_WEEK: true, HOLIDAYS_ACTION: 0, HOURS_PER_WEEK: 40 }, { $type: 'WorktimeSchedule', ID: SCHEDULE_ID, IS_WEEK: true, HOLIDAYS_ACTION: 0, HOURS_PER_DAY: 8 },
    { $type: 'Schedule', ID: SCHEDULE_ID }, { $type: 'ScheduleDay', ID: SCHEDULE_ID }, { $type: 'Holiday', ID: SCHEDULE_ID }, { $type: 5, ID: SCHEDULE_ID }, { $type: 'AccessSchedule', ID: SCHEDULE_ID, IS_WEEK: true, HOLIDAYS_ACTION: 0, HOURS_PER_WEEK: 40 }];
  for (const schedule of bad) await refused('SaveSchedule', { schedule }, JSON.stringify(schedule).slice(0, 80));
});

// ───────────── SetScheduleDays ─────────────

test('SetScheduleDays: 7 дней / нарушающие правила PDF (6 дней, не понедельник, одинаковые индексы) — передаются как есть; days пропущен / [] / null-элемент; scheduleID — регистр сохраняется', async () => {
  const bad = [{ DATE: '2026-01-07T00:00:00', INDEX: 1 }, { DATE: '2026-01-08T00:00:00', INDEX: 1 }];
  const id = SCHEDULE_ID.toUpperCase();
  await accepted('SetScheduleDays', { scheduleID: id, days: week() }, [L('scheduleID', id), daysNode('days', 'ScheduleDay', week())], '7 дней');
  await accepted('SetScheduleDays', { scheduleID: SCHEDULE_ID, days: bad }, [L('scheduleID', SCHEDULE_ID), daysNode('days', 'ScheduleDay', bad)], 'нарушения');
  await accepted('SetScheduleDays', { scheduleID: SCHEDULE_ID }, [L('scheduleID', SCHEDULE_ID)], 'days пропущен');
  await accepted('SetScheduleDays', { scheduleID: SCHEDULE_ID, days: [] }, [L('scheduleID', SCHEDULE_ID), C('days')], 'days = []');
  await accepted('SetScheduleDays', { scheduleID: SCHEDULE_ID, days: [null] }, [L('scheduleID', SCHEDULE_ID), daysNode('days', 'ScheduleDay', [null])], 'null-элемент');
});

test('SetScheduleDays: ScheduleFix допустим схемой в days ($type) и передаётся (для дней-поправок есть SetScheduleFix — MCP операцию не подменяет)', async () => {
  const days = [{ $type: 'ScheduleFix', DATE: '2026-02-01T00:00:00', INDEX: 0, ACTION: 0 }];
  await accepted('SetScheduleDays', { scheduleID: SCHEDULE_ID, days }, [L('scheduleID', SCHEDULE_ID), daysNode('days', 'ScheduleDay', days)], 'ScheduleFix в days');
});

// ───────────── SetScheduleFix ─────────────

test('SetScheduleFix: ACTION 0 / 1 / 2 / −1 и INDEX 0 / 1 — значения вне 0/1 передаются службе (перечислений в WSDL нет); порядок DATE, INDEX, INTERVALS, ACTION; INTERVALS: пропущен / [] / WorktimeInterval и null', async () => {
  const fixes = [{ DATE: '2026-02-01T00:00:00', INDEX: 0, ACTION: 0 }, { DATE: '2026-02-02T00:00:00', INDEX: 1, ACTION: 1, INTERVALS: [] }, { DATE: '2026-02-03T00:00:00', INDEX: 0, ACTION: 2 }, { DATE: '2026-02-04T00:00:00', INDEX: 1, ACTION: -1 },
    { DATE: '2026-02-05T00:00:00Z', INDEX: 0, ACTION: 1, INTERVALS: [{ $type: 'WorktimeInterval', START: '2026-02-05T09:00:00Z', END: '2026-02-05T10:00:00Z', TYPE: 1 }, null, { START: '2026-02-05T11:00:00', END: '2026-02-05T12:00:00' }] }];
  await accepted('SetScheduleFix', { scheduleID: SCHEDULE_ID, fixes }, [L('scheduleID', SCHEDULE_ID), daysNode('fixes', 'ScheduleFix', fixes)], 'поправки');
});

test('SetScheduleFix: fixes пропущен / [] / null-элемент среди записей — три разных формы; элемент массива называется ScheduleFix', async () => {
  await accepted('SetScheduleFix', { scheduleID: SCHEDULE_ID }, [L('scheduleID', SCHEDULE_ID)], 'fixes пропущен');
  await accepted('SetScheduleFix', { scheduleID: SCHEDULE_ID, fixes: [] }, [L('scheduleID', SCHEDULE_ID), C('fixes')], 'fixes = []');
  const fixes = [null, { DATE: '2026-02-01T00:00:00', INDEX: 0, ACTION: 0 }, null];
  await accepted('SetScheduleFix', { scheduleID: SCHEDULE_ID, fixes }, [L('scheduleID', SCHEDULE_ID), daysNode('fixes', 'ScheduleFix', fixes)], 'nil вокруг записи');
});

test('SetScheduleFix: обязательные INDEX (хотя PDF называет его «Не используется») и ACTION, ACTION вне xs:int, лишние поля и $type базового ScheduleFix — отказ до сети', async () => {
  const bad = [{ DATE: MONDAY, ACTION: 0 }, { DATE: MONDAY, INDEX: 0 }, { INDEX: 0, ACTION: 0 }, { DATE: MONDAY, INDEX: 0, ACTION: 2147483648 }, { DATE: MONDAY, INDEX: 0, ACTION: -2147483649 }, { DATE: MONDAY, INDEX: 0, ACTION: '1' },
    { DATE: MONDAY, INDEX: 0, ACTION: 0, NAME: 'x' }, { $type: 'ScheduleFix', DATE: MONDAY, INDEX: 0, ACTION: 0 }, { $type: 'ScheduleDay', DATE: MONDAY, INDEX: 0, ACTION: 0 }];
  for (const fix of bad) await refused('SetScheduleFix', { scheduleID: SCHEDULE_ID, fixes: [fix] }, JSON.stringify(fix).slice(0, 80));
});

// ───────────── DeleteSchedule, DeleteScheduleDays ─────────────

test('DeleteSchedule: нулевой и ненулевой GUID, регистр сохраняется, ровно один POST метода; обе версии SOAP', async () => {
  for (const scheduleID of ['00000000-0000-0000-0000-000000000000', SCHEDULE_ID, 'AABBCCDD-0E0F-4A0B-8C0D-0E0F0A0B0C0D']) {
    await accepted('DeleteSchedule', { scheduleID }, [L('scheduleID', scheduleID)], scheduleID);
  }
});

test('DeleteScheduleDays: days пропущен / [] / 1 / N / дубликаты и порядок сохраняются; элементы <dateTime>; дробь и пояс не меняются', async () => {
  const many = Array.from({ length: 40 }, (_, i) => `2026-03-${String((i % 28) + 1).padStart(2, '0')}T00:00:00`);
  const cases: readonly (readonly [days: readonly string[] | undefined, label: string])[] = [[undefined, 'пропуск'], [[], 'пустой'], [[MONDAY], 'одна'], [['2026-02-01T00:00:00Z', '2026-01-01T00:00:00+03:00', '2026-01-01T00:00:00+03:00', '2026-01-05T10:20:30.123456'], 'порядок и дубликаты'], [many, '40 дат']];
  for (const [days, label] of cases) {
    const args = days === undefined ? { scheduleID: SCHEDULE_ID } : { scheduleID: SCHEDULE_ID, days };
    await accepted('DeleteScheduleDays', args, [L('scheduleID', SCHEDULE_ID), days === undefined ? undefined : days.length === 0 ? C('days') : datesNode(days)].filter((node): node is ScheduleNode => node !== undefined), label);
  }
});

// ───────────── SetHolidays, DeleteHolidays ─────────────

for (const name of ['SetHolidays', 'DeleteHolidays']) {
  test(`${name}: MONTH и DAY — границы xs:unsignedByte (0, 1, 12, 13, 255 принимаются, без календарной проверки); NAME пропущен ≠ "" ≠ юникод; порядок и дубликаты сохраняются`, async () => {
    const holidays = [{ MONTH: 0, DAY: 0 }, { NAME: '', MONTH: 1, DAY: 1 }, { NAME: 'Новый год <1>', MONTH: 12, DAY: 31 }, { NAME: 'Странный', MONTH: 13, DAY: 255 }, { MONTH: 255, DAY: 32 }, { NAME: 'Новый год <1>', MONTH: 12, DAY: 31 }];
    await accepted(name, { holidays }, [holidaysNode('holidays', holidays)], 'границы и порядок');
  });
  test(`${name}: holidays пропущен / [] / null-элемент (позиция nillable) — три разные формы`, async () => {
    await accepted(name, {}, [], 'пропуск');
    await accepted(name, { holidays: [] }, [C('holidays')], 'пустой массив');
    const holidays = [null, { NAME: 'Праздник', MONTH: 5, DAY: 1 }, null];
    await accepted(name, { holidays }, [holidaysNode('holidays', holidays)], 'nil вокруг записи');
  });
  test(`${name}: MONTH и DAY вне 0…255, дробные, строки и пропущенные обязательные — отказ до сети`, async () => {
    for (const holiday of [{ MONTH: 256, DAY: 1 }, { MONTH: 1, DAY: 256 }, { MONTH: -1, DAY: 1 }, { MONTH: 1, DAY: -1 }, { MONTH: 1.5, DAY: 1 }, { MONTH: '1', DAY: 1 }, { MONTH: 1, DAY: null }, { MONTH: 1 }, { DAY: 1 }, { NAME: 'x' }, {}]) {
      await refused(name, { holidays: [holiday] }, JSON.stringify(holiday));
    }
  });
}

// ───────────── xs:dateTime по XSD 1.0 (кодек типов) ─────────────

const VALID = ['2026-01-05T00:00:00', '2026-01-05T00:00:00.1', '2026-01-05T00:00:00.123456789012', '2026-01-05T00:00:00Z', '2026-01-05T00:00:00-14:00', '2026-01-05T00:00:00+14:00', '2026-01-05T24:00:00', '2026-01-05T24:00:00.000',
  '12026-01-05T00:00:00', '-0001-01-05T00:00:00', '2024-02-29T00:00:00'];
const INVALID = ['2026-01-05', '2026-13-01T00:00:00', '2026-02-30T00:00:00', '2026-02-29T00:00:00', '2026-01-05T25:00:00', '2026-01-05T00:60:00', '2026-01-05T00:00:60', '2026-01-05T24:00:01', '2026-01-05T00:00:00+14:01', '2026-01-05T00:00:00+15:00',
  '2026-01-05T00:00:00+0300', '2026-01-05t00:00:00', '2026-01-05T00:00:00.', '2026-01-05T00:00', '0000-01-05T00:00:00', '02026-01-05T00:00:00', '2026-1-5T00:00:00', '+2026-01-05T00:00:00', '2026-01-05T00:00:00z', '', '١٢٣٤-01-05T00:00:00'];

test('xs:dateTime (WSDL, XSD 1.0): допустимые лексические формы принимаются и уходят как заданы (24:00:00, дробь любой длины, пояс до ±14:00, год из 5 цифр и отрицательный, 29 февраля високосного года) — в DeleteScheduleDays.days, ScheduleDay.DATE и TimeInterval.START', async () => {
  for (const stamp of VALID) {
    await accepted('DeleteScheduleDays', { scheduleID: SCHEDULE_ID, days: [stamp] }, [L('scheduleID', SCHEDULE_ID), datesNode([stamp])], `days ${stamp}`, ['1.1']);
    const day = { DATE: stamp, INDEX: 1, INTERVALS: [{ START: stamp, END: stamp }] };
    await accepted('SetScheduleDays', { scheduleID: SCHEDULE_ID, days: [day] }, [L('scheduleID', SCHEDULE_ID), daysNode('days', 'ScheduleDay', [day])], `DATE/START/END ${stamp}`, ['1.2']);
  }
});

test('xs:dateTime (WSDL, XSD 1.0): недопустимые формы (только дата, 13-й месяц, 30 февраля, 29 февраля невисокосного, час 25, минута 60, секунда 60, 24:00:01, пояс вне ±14:00 или без двоеточия, строчная t/z, пустая дробь, нет секунд, год 0000, лишний ноль, знак «+», пустая строка, не-ASCII цифры) — отказ до сети во всех трёх местах', async () => {
  for (const stamp of INVALID) {
    await refused('DeleteScheduleDays', { scheduleID: SCHEDULE_ID, days: [stamp] }, `days ${JSON.stringify(stamp)}`);
    await refused('SetScheduleDays', { scheduleID: SCHEDULE_ID, days: [{ DATE: stamp, INDEX: 1 }] }, `DATE ${JSON.stringify(stamp)}`);
    await refused('SetScheduleFix', { scheduleID: SCHEDULE_ID, fixes: [{ DATE: MONDAY, INDEX: 0, ACTION: 0, INTERVALS: [{ START: stamp, END: MONDAY }] }] }, `START ${JSON.stringify(stamp)}`);
    await refused('CreateAccessSchedule', { days: [{ DATE: MONDAY, INDEX: 1, INTERVALS: [{ START: MONDAY, END: stamp }] }] }, `END ${JSON.stringify(stamp)}`);
  }
});

test('xs:dateTime: пробелы по краям схлопываются правилом XSD whitespace=collapse (уходит схлопнутая лексика), а значение с пробелом внутри — отказ; нечисловой тип и объект вместо строки — отказ', async () => {
  await accepted('DeleteScheduleDays', { scheduleID: SCHEDULE_ID, days: [` ${MONDAY} `] }, [L('scheduleID', SCHEDULE_ID), datesNode([MONDAY])], 'края', ['1.1']);
  for (const days of [['2026-01-05 T00:00:00'], [20260105], [true], [{}], [[]]]) await refused('DeleteScheduleDays', { scheduleID: SCHEDULE_ID, days }, JSON.stringify(days));
});
