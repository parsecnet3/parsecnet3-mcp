// Оснастка тестов расписаний и праздников: НЕЗАВИСИМЫЙ построитель ожидаемых тел POST с типизированными записями (xsi:type) и xsi:nil.
// Не импортирует код из src/: собственная модель пространства имён — префикс `i` объявляется на первом элементе, который его использует (xsi:type или xsi:nil), и дальше
// действует у потомков; у закрытого элемента объявление кончается, поэтому следующий брат объявляет его заново. Это правило XML, а не копия сериализатора испытуемого кода.
//   const body = methodBody('1.1', 'SaveSchedule', [L('sessionID', key), T('AccessSchedule', C('schedule', L('ID', id), L('IS_WEEK', 'true')))]);
import { XSI, el, envelope, request as xmlRequest, serialize } from './expected-xml.mjs';
import { CREDENTIALS, KEYS, NS } from './op-kit.mjs';

/** Лист: элемент с текстом (пустая строка — пустой элемент; пропуск поля — просто не включать узел). */
export const L = (name, text) => ({ name, text: String(text) });
/** Контейнер с вложенными узлами (пустой — `<имя/>`). */
export const C = (name, ...kids) => ({ name, kids });
/** Элемент `xsi:nil="true"` (позиция null в массиве nillable-элементов). */
export const NIL = (name) => ({ name, nil: true });
/** Узел с `xsi:type` — локальное имя типа в пространстве службы. */
export const T = (type, node) => ({ ...node, type });

/** Узел → дерево `el` expected-xml по правилу области действия префикса `i`. */
export function build(node, declared = false) {
  const uses = node.type !== undefined || node.nil === true;
  const attrs = {};
  if (uses && !declared) attrs['xmlns:i'] = XSI;
  if (node.type !== undefined) attrs['i:type'] = node.type;
  if (node.nil === true) attrs['i:nil'] = 'true';
  const children = node.text !== undefined ? [node.text] : (node.kids ?? []).map((kid) => build(kid, declared || uses));
  return el(node.name, attrs, ...children);
}
const SCHEDULE_ORDER = ['ID', 'NAME', 'DESC', 'IS_WEEK', 'HOLIDAYS_ACTION', 'HOURS_PER_WEEK', 'HOURS_PER_DAY'];
const HOLIDAY_ORDER = ['NAME', 'MONTH', 'DAY'];
const withType = (record, node) => (record.$type === undefined ? node : T(record.$type, node));
/** Запись расписания (Schedule → AccessSchedule → WorktimeSchedule): поля цепочки WSDL в порядке `xs:sequence`, присутствующие в записи; `$type` → xsi:type. */
export const scheduleNode = (name, schedule) => withType(schedule, C(name, ...SCHEDULE_ORDER.filter((key) => schedule[key] !== undefined).map((key) => L(key, schedule[key]))));
/** Временной интервал: START, END (TYPE у WorktimeInterval); null — элемент nil. */
export const intervalNode = (interval) => (interval === null ? NIL('TimeInterval')
  : withType(interval, C('TimeInterval', L('START', interval.START), L('END', interval.END), ...(interval.TYPE === undefined ? [] : [L('TYPE', interval.TYPE)]))));
/** День цикла (`element` — имя элемента массива): DATE, INDEX, INTERVALS?, ACTION? (ACTION — только у ScheduleFix); null — элемент nil. */
export const dayNode = (element, day) => (day === null ? NIL(element) : withType(day, C(element, L('DATE', day.DATE), L('INDEX', day.INDEX),
  ...(day.INTERVALS === undefined ? [] : [C('INTERVALS', ...day.INTERVALS.map(intervalNode))]), ...(day.ACTION === undefined ? [] : [L('ACTION', day.ACTION)]))));
/** Массив дней под именем поля (`days` — элементы ScheduleDay, `fixes` — элементы ScheduleFix). */
export const daysNode = (name, element, days) => C(name, ...days.map((day) => dayNode(element, day)));
/** Массив праздников под именем поля: NAME?, MONTH, DAY; null — элемент nil. */
export const holidaysNode = (name, holidays) => C(name, ...holidays.map((holiday) => (holiday === null ? NIL('Holiday')
  : C('Holiday', ...HOLIDAY_ORDER.filter((key) => holiday[key] !== undefined).map((key) => L(key, holiday[key]))))));
/** Массив дат DeleteScheduleDays: элементы `dateTime` (строки как заданы). */
export const datesNode = (dates) => C('days', ...dates.map((date) => L('dateTime', date)));

/** Ожидаемое тело запроса метода: элементы полей в порядке WSDL (первым — sessionID). */
export function methodBody(version, method, nodes) {
  const inner = nodes.map((node) => serialize(build(node))).join('');
  return envelope({ version, body: inner === '' ? `<${method} xmlns="${NS}"/>` : `<${method} xmlns="${NS}">${inner}</${method}>` });
}
/** Ожидаемые три POST внутреннего цикла S1 с произвольными узлами метода (после sessionID). */
export function cyclePosts(version, method, nodes, key = KEYS.internal) {
  return [
    xmlRequest({ version, method: 'OpenSession', fields: [['userName', CREDENTIALS.username], ['password', CREDENTIALS.password]] }),
    methodBody(version, method, [L('sessionID', key), ...nodes]),
    xmlRequest({ version, method: 'CloseSession', fields: [['sessionID', key]] }),
  ];
}
