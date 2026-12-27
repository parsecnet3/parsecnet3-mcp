// Локальная доставка одного проверенного ответа страницами из снимка в памяти.
// Экспорты: createPager.
// Потребляет: Pager, PageMeta, FrameContext (measure + fits + fitsWorstCase), PublicResult, Page, Fragment (contracts/kernel.d.mts); errors.ts; pagination-model.ts (свой вспомогательный файл); node:crypto (HMAC курсора); shared.ts (только чтение frameSlack); limits.ts (здесь не используется).
// Принимает ТОЛЬКО полностью проверенный успешный `data`. Результат, помещающийся в кадр (фактический id), возвращается как есть (без снимка). Иначе: снимок в памяти (бюджет и TTL),
// страница подбирается поиском наибольшего размера, проходящего И `fits` (текущий id), И `fitsWorstCase` (id максимального экранирования). Единицы: `items` — позиции,
// `utf8` — байты (границы символов), `base64` — группы по четыре символа, `json-bytes` — байты сериализованного JSON (фрагмент — base64 этих байт).
// Разбиение планируется ДО сохранения снимка (концы страниц хранятся в снимке; индекс — 16 Б на страницу, проверяется до каждой границы) и выдаётся по плану. Бюджет проверяется для
// сохраняемого представления; отказ представления (бюджет, кадр) не прекращает перебор items → json-bytes; ответ отвергается, только если не прошло последнее. Первая и каждая
// последующая выдаваемая страница измеряются реальным измерителем (отказ вместо искажения).
// ПРЕДЕЛ РАБОТЫ ПЛАНИРОВЩИКА — детерминированный, а не по памяти: одна рабочая бухгалтерия на ВЕСЬ вызов (все представления) учитывает вызовы измерителя и байты данных, переданных ему
// в пробах (в том числе диагностику непомещающейся страницы). Потолки вычисляются ОДИН раз по ИСХОДНЫМ данным ответа и не растут при переходе от items к json-bytes: B — исходный размер
// данных в байтах (items — JSON позиций; utf8 — байты; base64 — символы), P = 4096 + B / 128 — предел числа страниц плана, потолок вызовов — 1024 + 12 × P, потолок байт — 1 МиБ + 24 × B.
// ВСЕ пробы плана (обычные, стартовая проба следующего представления, диагностика отказа, измерение оболочек и калибровка запаса) проходят ОДНУ проверку остатка вызовов и байт ДО построения кадра и вызова
// измерителя; нет резерва — `frame_limit` с atLeast без построения и измерения, перебор окончен (у следующего представления — отказ, не пропуск). Вызовов плана не больше потолка при любом пути. Вне плана и его
// счёта: первая проба first() «помещается ли ответ целиком» и перепроверка каждой выдаваемой страницы. Расширение json-bytes (base64) — РАСХОД этого счёта, не прибавка. Превышение предела страниц одного
// представления НЕ завершает перебор: следующее представление (items → json-bytes)
// пробуется с остатком счёта; перебор заканчивается успехом, исчерпанием счёта или отсутствием допустимого представления. Нормальные случаи далеки от потолка (8 МиБ при кадре 4096 Б:
// около 12 тыс. вызовов при потолке около 836 тыс.). ОТКАЗ «ПО ПРЕДЕЛУ РАБОТЫ» — когда страницы при этом кадре (в основном из-за предупреждений, занимающих кадр) в среднем мельче
// ~128 Б данных (сверх запаса 4096 страниц): такой план не строится за ограниченную работу. Он отличается от «кадр не вмещает ни одной единицы»; оба — `frame_limit` с
// `limit` max-frame-bytes и atLeast (отдельного кода или причины нет: новый код — только запросом интегратору). До перебора нижняя граница числа страниц доказывается из вместимости
// постоянной части кадра (одна проба пустой завершающей страницы) и из префиксных сумм длин позиций items; если она заведомо выше предела индекса или работы — отказ сразу. Кандидаты,
// заведомо не помещающиеся по этой нижней границе в байтах (в том числе завершающий остаток и крупный последний элемент при диагностике отказа), не строятся и не измеряются; отказ
// выдаётся ДО сохранения снимка и выдачи курсора.
// КОНЕЦ СТРАНИЦЫ — АРИФМЕТИКА, ПОИСК ПО ПРОБАМ — ЗАПАСНОЙ ПУТЬ (иначе чтения становятся недоступны). Раньше конец страницы искался галопом и бинарным поиском, и каждая проба строила и измеряла кандидата размером в страницу;
// у ответа с одной крупной записью (base64-шаблон ≈ 90–145 КБ сырых байт при кадре 200 000 Б, данные входят в кадр дважды) проб набиралось на весь потолок, и допустимое разбиение объявлялось невозможным. Теперь
// (pagination-model.ts): размер кадра = ОБОЛОЧКА (измеряется реальным измерителем ОДИН раз для сочетания «цифры начала / цифры конца либо завершающая без курсора») + ВКЛАД ДАННЫХ (точная модель сериализатора RPC: json-bytes —
// 8·ceil(n/3) байт, base64 — 8 на группу, utf8 и items — по префиксным суммам с учётом экранирования обеих копий); запас худшего id (на сколько кадр с id максимального экранирования больше кадра с текущим) находится
// ОДИН раз за вызов: точно — подсказкой `frameSlack(frame)` (число, которое штатная фабрика createFrameContext вычислила при создании контекста из записей худшего и текущего id и связала с ним в закрытом WeakMap; свойства у
// контекста нет, у стороннего объекта подсказки нет вовсе, повторного чтения и вызова нет), а без подсказки — запасным путём: у кадра больше 65 536 Б консервативная граница 769 Б без проб (страницы короче на неё), у
// малого кадра — калибровка пробами над заполнителем (измеритель отдаёт для худшего id только «помещается ли»; учёт по байтам JSON позиции). Отказ по бюджету снимка или пределу страниц на КОНСЕРВАТИВНОМ запасе не
// окончателен: план повторяется с откалиброванным запасом в пределах общего счёта работы. Любой запас перепроверяется финальной проверкой страницы; заниженный запас (в том числе подсказка) уступает следующему способу. Наибольший конец вычисляется без построения кандидатов; полный кандидат строится ОДИН раз — для окончательной
// проверки выбранной страницы: реальный размер обязан совпасть с предсказанным, и страница обязана пройти fitsWorstCase. Любое расхождение (измеритель вне модели, запас не откалиброван, нет страницы без запаса) возвращает
// прежний поиск по пробам для этой страницы (а после расхождения с измерителем — и для следующих страниц представления): безопасность и точность диагноза отказа не зависят от модели. Единицы счёта работы и потолки — прежние (1 МиБ + 24·B), счёт не сбрасывается.
// ДОПУЩЕНИЕ О ИЗМЕРИТЕЛЕ (проектное решение): поиск размера страницы (арифметический, галоп и бинарный) предполагает, что размер кадра не убывает с ростом страницы, и нижние границы выше предполагают, что
// данные страницы входят в кадр не короче своей JSON-длины, а прочие поля — не короче пустой завершающей страницы. Это свойство штатного сериализатора JSON-RPC; произвольный
// немонотонный измеритель не поддерживается (возможен ложный `frame_limit`). Безопасность не зависит от допущения: каждая выдаваемая страница перепроверяется реальным измерителем.
// Источник энтропии (идентификаторы и ключи снимков) — ТОЛЬКО внедряемый `random`: в производстве это CSPRNG (интегратор передаёт `crypto.randomFillSync`); неповторяемость
// курсора обеспечивает ещё и монотонный счётчик выдач процесса, входящий в курсор и MAC. Формат курсора: `cur_<id>_<поколение>_<начало>_<MAC>`.
// Учёт снимка: байты JSON + 64 на каждый узел дерева (значение или ключ) + 64 на позицию КАЖДОГО массива дерева (верхнего и вложенных; items, warnings) + имя операции + 22 + 16 + 256 + 16 на каждую страницу плана; режимы utf8/json-bytes/base64 —
// длина буфера или строки вместо дерева. Суммарный предел проверяется до помещения в хранилище.
// Снимок — собственное глубоко замороженное представление: наружу уходят только копии. В бюджет входят ВСЕ удержанные данные (представление, предупреждения, имя операции,
// идентификатор, ключ курсора, служебные накладные расходы) — до помещения в хранилище. Курсор `cur_<id>_<начало>_<MAC>` непрозрачен, привязан к процессу, операции и конкретному
// снимку проверяемым HMAC (ключ — случайный, у снимка свой): невыданное смещение отвергается без таблицы на каждую страницу. Повтор курсора даёт ту же страницу без SOAP, TTL не продлевается.

import { createHmac, timingSafeEqual } from 'node:crypto';
import type { FrameContext, Json, KernelErrorCode, KernelPhase, LimitInfo, Operation, Page, PageMeta, Pager, PageMode, PublicResult, ToolResult, Warning } from '../../contracts/kernel.d.mts';
import { KernelError } from './errors.ts';
import { frameSlack } from './shared.ts';
import { extraOf, farthestEnd, sumsOf } from './pagination-model.ts';
import type { SizeOf } from './pagination-model.ts';

const ID_BYTES = 16;
const ID_LENGTH = 22; // base64url 16 байт без дополнения
const MAC_LENGTH = 22;
const CURSOR_RE = new RegExp(`^cur_([A-Za-z0-9_-]{${ID_LENGTH}})_([0-9a-z]{1,13})_(\\d{1,15})_([A-Za-z0-9_-]{${MAC_LENGTH}})$`);
const BASE64_RE = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;
const SNAPSHOT_OVERHEAD = 256;
// Консервативный учёт дерева, которое реально удерживается в памяти (items, warnings): сверх длины JSON — константа на КАЖДЫЙ узел (значение или ключ) и на каждую позицию ЛЮБОГО
// массива дерева (верхнего и вложенных) — единым обходом.
const NODE_COST = 64;
const PLAN_COST = 16;              // на каждую страницу плана
// Предел работы планировщика (см. шапку): число страниц P = PAGES_BASE + B / PAGE_FLOOR, вызовов измерителя CALLS_BASE + CALLS_PER_PAGE × P, байт данных в пробах UNIT_BASE + UNIT_FACTOR × B.
const PAGES_BASE = 4096;
const PAGE_FLOOR = 128;
const CALLS_BASE = 1024;
const CALLS_PER_PAGE = 12;
const UNIT_BASE = 1 << 20;
const UNIT_FACTOR = 24;
const EXHAUSTED = Symbol('plan-work-exhausted');
const WORST_ID_BYTES = 770;           // наибольшая добавка худшего id к кадру (128 символов × 6 Б + кавычки, contracts/kernel.d.mts): верхняя граница запаса, проверяется пробами
// Запас худшего id без подсказки RPC-слоя. Худший допустимый id пишется в кадр не более чем в 770 Б (128 символов × 6 Б + 2 кавычки; числовой id — 17 Б), любой допустимый id — не менее чем в 1 Б
// (`0`…`9`), поэтому разность не больше 770 − 1 = 769 Б. Сторонний контекст у кадра больше CALIBRATE_MAX_FRAME получает эту границу БЕЗ проб (страницы короче на неё — не больше ≈ 0,4% кадра 200 000 Б, но
// доставляются и там, где калибровка почти полных кадров исчерпала бы потолок работы); у малого кадра запас калибруется пробами (стоимость ≈ 11 кадров не больше константной части потолка 1 МиБ) и страницы остаются
// максимальными — у кадра 4096 Б граница отняла бы до 19% страницы. Если план на консервативной границе отвергнут по бюджету снимка или пределу страниц, он повторяется с калиброванным запасом (лишние 769 Б
// требовали бы лишней записи индекса и давали ложный snapshot_limit на границе бюджета). Финальная проверка страницы реальным измерителем остаётся при любом запасе.
const CONSERVATIVE_SLACK = WORST_ID_BYTES - 1;
const CALIBRATE_MAX_FRAME = 65_536;
const SLACK_STEPS = 24;               // предохранитель калибровки запаса; штатный измеритель — не более 12 шагов (769, 768, затем двоичный поиск по [0, 768]: 2 + ⌈log₂ 769⌉)
const INDEX_COST = 64;

/** Представление данных снимка по режиму: единицы режима (`total`) и оценка удерживаемых байт (`bytes`). */
type Representation =
  | { readonly mode: 'items'; readonly items: readonly Json[]; readonly total: number; readonly bytes: number }
  | { readonly mode: 'utf8'; readonly buf: Buffer; readonly total: number; readonly bytes: number }
  | { readonly mode: 'base64'; readonly text: string; readonly total: number; readonly bytes: number }
  | { readonly mode: 'json-bytes'; readonly buf: Buffer; readonly total: number; readonly bytes: number };
/** Представление вместе с метаданными ещё не сохранённого снимка (идентификатор и ключ — заполнители до вставки). */
type Draft = Representation & {
  readonly id: string; readonly gen: number; readonly key: Buffer; readonly opName: string;
  readonly close?: 'closed' | 'unconfirmed'; readonly warnings?: readonly Warning[];
};
/** Сохранённый снимок: план страниц (концы), учтённый размер и срок. */
type Snapshot = Draft & { readonly size: number; readonly plan: readonly number[]; readonly expiresAt: number };
/** Один счёт работы вызова: вызовы измерителя и байты данных в пробах, потолки, запас худшего id и признаки повтора плана. */
interface Meter {
  calls: number; units: number; maxCalls: number; maxUnits: number;
  pages: number | undefined;
  slack: number | null | undefined;
  slackKind: 'hint' | 'conservative' | 'calibrated' | undefined;
  noHint: boolean; calibrate: boolean;
}
/** Контекст планировщика одного представления (`planner`). */
interface PlanContext {
  readonly op: Operation; readonly snap: Draft; readonly frame: FrameContext; readonly meter: Meter;
  readonly delta: (start: number, end: number) => number;
  readonly max: number; readonly room: number; readonly workPages: number; readonly minPages: number;
  readonly extra: SizeOf | null; readonly shells: Map<string, number>; off: boolean;
}
/** Итог плана: концы страниц либо место, где план не сошёлся (`over` — страниц понадобилось бы; `proven` — доказано нижней границей). */
type PlanResult =
  | { readonly ends: number[]; readonly over?: undefined; readonly at?: undefined; readonly proven?: undefined }
  | { readonly ends: null; readonly over: number; readonly at?: undefined; readonly proven?: undefined }
  | { readonly ends: null; readonly at: number; readonly proven: boolean; readonly over?: undefined };
/** Итог одной попытки плана: отказ (`soft` — мягкий, лечится калибровкой запаса) либо план. */
type Attempt =
  | { readonly failure: KernelError; readonly soft?: true; readonly plan?: undefined }
  | { readonly plan: { readonly ends: number[] }; readonly failure?: undefined; readonly soft?: undefined };
/** Содержимое успешного результата (без isError): целый результат или страница. */
type ToolContent = Extract<ToolResult, { readonly isError?: never }>['structuredContent'];
/** Планировщик освобождения (внедряется в тестах). */
type Timers = { set(fn: () => void, ms: number): unknown; clear(handle: unknown): void };
/** Полезная нагрузка страницы либо целого результата: связь режима с данными и страницей задаёт код (`represent`/`sliceOf`/`pageOf` читают один `snap.mode`). */
interface PagePayload {
  readonly operation: string;
  readonly data: Json;
  readonly mcp: { readonly page?: Page; readonly close?: 'closed' | 'unconfirmed'; readonly warnings?: readonly Warning[] };
}

function countTree(value: unknown): { nodes: number; positions: number } {
  let nodes = 0;
  let positions = 0;
  const stack: unknown[] = [value];
  while (stack.length > 0) {
    const item = stack.pop();
    nodes += 1;
    if (Array.isArray(item)) { positions += item.length; for (const child of item) stack.push(child); }
    else if (item !== null && typeof item === 'object') { for (const child of Object.values(item)) { nodes += 1; stack.push(child); } }
  }
  return { nodes, positions };
}
const treeCost = (value: unknown): number => { const { nodes, positions } = countTree(value); return Buffer.byteLength(JSON.stringify(value)) + NODE_COST * nodes + INDEX_COST * positions; };// нижняя граница вместимости таблицы «надгробий» (только идентификаторы просроченных снимков, без содержимого) и минимальный учтённый размер снимка для её расчёта от бюджета (см. createPager).
const TOMBSTONES = 256;
const MIN_SNAPSHOT_COST = SNAPSHOT_OVERHEAD + ID_LENGTH + ID_BYTES + PLAN_COST + 1;
const ID_RETRIES = 8;

const fail = (code: KernelErrorCode, phase: KernelPhase, limit?: LimitInfo): KernelError => new KernelError({ code, phase, outcome: null, closeState: 'not_attempted', ...(limit === undefined ? {} : { limit }) });
// `as`: PagePayload описывает общую форму страницы и целого результата; ветвь контракта (Present либо Fragment по режиму) выбирает вызывающий по `snap.mode`.
const toolResult = (payload: PagePayload): PublicResult => ({ content: [{ type: 'text', text: JSON.stringify(payload) }], structuredContent: payload as ToolContent });
const isContinuation = (byte: number): boolean => (byte & 0xc0) === 0x80;
const pagesCapOf = (bytes: number): number => PAGES_BASE + Math.ceil(bytes / PAGE_FLOOR);
/** Потолки работы вызова — ОДИН раз по исходным данным ответа (B — байты): число страниц P, вызовов измерителя и байт данных в пробах. Все попытки (items → json-bytes) делят этот счёт. */
function allow(meter: Meter, bytes: number): void {
  meter.pages = pagesCapOf(bytes);
  meter.maxCalls = CALLS_BASE + CALLS_PER_PAGE * meter.pages;
  meter.maxUnits = UNIT_BASE + UNIT_FACTOR * bytes;
}
/**
 * ЕДИНАЯ проверка и списание рабочего счёта: ВСЕ пробы плана (обычные, стартовая проба следующего представления, диагностика отказа) проходят здесь ДО построения кадра и ДО вызова
 * измерителя. Нет резерва вызовов или байт — `EXHAUSTED` (кандидат не строится, измеритель не вызывается), счёт не растёт: вызовов плана не больше потолка ни при каком пути.
 */
function spend(meter: Meter, calls: number, units: number): void {
  if (meter.calls + calls > meter.maxCalls || meter.units + units > meter.maxUnits) throw EXHAUSTED;
  meter.calls += calls;
  meter.units += units;
}
/** Нижняя граница размера данных страницы [start,end) в кадре сверх пустой страницы: items — сумма длин JSON позиций и запятые; utf8 — байты; base64 — 4 символа на группу; json-bytes — base64 байт. */
function deltaOf(snap: Representation, prefix: Float64Array | undefined, start: number, end: number): number {
  const n = end - start;
  if (n <= 0) return 0;
  if (snap.mode === 'items') return prefix![end]! - prefix![start]! + n - 1;   // `!`: у items префиксные суммы заданы (planner), end ≤ total
  if (snap.mode === 'base64') return 4 * n;
  if (snap.mode === 'json-bytes') return 4 * Math.ceil(n / 3);
  return n;
}
function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === 'object' && !Object.isFrozen(value)) { Object.freeze(value); for (const child of Object.values(value)) deepFreeze(child); }
  return value;
}

/** Представление снимка по режиму: собственная замороженная копия, размер в единицах режима и оценка удерживаемых байт. */
function represent(mode: 'items' | 'utf8' | 'base64' | 'json-bytes', value: Json): Representation {
  // `as`: форма значения по режиму проверена `checkValue` до вызова (items — массив, utf8/base64 — строка).
  if (mode === 'items') { const items = deepFreeze(structuredClone(value as readonly Json[])); return { mode, items, total: items.length, bytes: treeCost(items) }; }
  if (mode === 'utf8') { const buf = Buffer.from(value as string, 'utf8'); return { mode, buf, total: buf.length, bytes: buf.length }; }
  if (mode === 'base64') return { mode, text: value as string, total: (value as string).length / 4, bytes: (value as string).length };
  const buf = Buffer.from(JSON.stringify(value), 'utf8');
  return { mode, buf, total: buf.length, bytes: buf.length };
}
/** Срез данных страницы: выдаваемая страница — всегда новые изменяемые копии (изменение возвращённой страницы снимок не затрагивает); проба измерителя (`probe`) — без глубокой копии элементов. */
function sliceOf(snap: Representation, start: number, end: number, probe = false): Json[] | string {
  if (snap.mode === 'items') return probe ? snap.items.slice(start, end) : structuredClone(snap.items.slice(start, end));
  if (snap.mode === 'utf8') return snap.buf.subarray(start, end).toString('utf8');
  if (snap.mode === 'base64') return snap.text.slice(start * 4, end * 4);
  return snap.buf.subarray(start, end).toString('base64');
}
/** Начало/конец страницы режима `utf8` обязаны лежать на границе символа. */
const aligned = (snap: Representation, at: number): boolean => snap.mode !== 'utf8' || at === 0 || at === snap.total || !isContinuation(snap.buf[at]!);   // `!`: at < total; за пределами isContinuation(undefined) тоже ложно
/** Наибольший допустимый конец не дальше `start + n` (границы символов); `start` — если подходящего нет. */
function endOf(snap: Representation, start: number, n: number): number { let end = start + n; while (end > start && !aligned(snap, end)) end -= 1; return end; }
/** Минимальная страница — один целый элемент/символ/группа/байт. */
function minimalEnd(snap: Representation, start: number): number {
  for (let n = 1; n <= 4 && start + n <= snap.total; n += 1) { const end = endOf(snap, start, n); if (end > start) return end; }
  return start + 1;
}

function checkValue(mode: PageMeta['rootEncoding'], value: unknown): void {
  const ok = mode === 'items' ? Array.isArray(value)
    : mode === 'utf8' ? typeof value === 'string' && value.isWellFormed()
      : mode === 'base64' ? typeof value === 'string' && BASE64_RE.test(value) : value !== undefined && typeof value !== 'symbol';
  if (!ok) throw fail('internal_error', 'deliver');
}

/** Штатный планировщик освобождения: настоящий таймер БЕЗ удержания процесса (`unref`); задержка ограничена пределом таймера Node (2^31 − 1 мс). */
const MAX_TIMER_MS = 2 ** 31 - 1;
const realTimers = Object.freeze({
  set(fn: () => void, ms: number): NodeJS.Timeout { const handle = setTimeout(fn, Math.min(ms, MAX_TIMER_MS)); handle.unref?.(); return handle; },
  clear(handle: NodeJS.Timeout): void { clearTimeout(handle); },
});

export function createPager({ maxBytes, ttlMs, now, random, timers = realTimers }: {
  readonly maxBytes: number; readonly ttlMs: number; readonly now: () => number; readonly random: (bytes: number) => Uint8Array; readonly timers?: Timers;
}): Pager {
  if (!Number.isInteger(maxBytes) || maxBytes < 0 || !(ttlMs > 0) || typeof now !== 'function' || typeof random !== 'function') throw new TypeError('createPager: недопустимые параметры');
  if (timers === null || typeof timers !== 'object' || typeof timers.set !== 'function' || typeof timers.clear !== 'function') throw new TypeError('createPager: недопустимые параметры');
  const snapshots = new Map<string, Snapshot>();
  const gone = new Set<string>();
  // Вместимость «надгробий»: одновременно жить не могло больше снимков, чем вмещает бюджет при минимальном учтённом размере, а фоновая очистка освобождает ВСЕ просроченные разом — поэтому
  // такая пачка помнится целиком (иначе после простоя первый курсор получал бы cursor_invalid вместо cursor_expired). Память остаётся ограниченной бюджетом: хранятся только идентификаторы.
  const tombstoneCap = Math.max(TOMBSTONES, Math.floor(maxBytes / MIN_SNAPSHOT_COST));
  let used = 0;
  let generation = 0;                  // монотонный счётчик выдач снимков процесса: идентичность курсора не повторяется, даже если внедрённая энтропия совпала
  let timer: unknown = null;                    // один таймер на ближайший срок снимка

  function drop(id: string, wasExpired: boolean): void {
    const snap = snapshots.get(id);
    if (snap === undefined) return;
    snapshots.delete(id);
    used -= snap.size;
    if (wasExpired) { gone.add(id); if (gone.size > tombstoneCap) gone.delete(gone.values().next().value!); }   // `!`: размер больше tombstoneCap ≥ 1, первый идентификатор есть
  }
  const purge = () => { for (const [id, snap] of snapshots) if (now() >= snap.expiresAt) drop(id, true); };
  /**
   * Просроченный снимок освобождается на ближайшем сроке и при простое процесса (раньше — только при новом сохранении или чтении этого же курсора). Таймер один: срабатывая, он
   * удаляет просроченное и ставится на следующий срок, пока есть снимки; без снимков таймера нет. Срок у всех снимков одинаковый и часы монотонны, поэтому новый снимок позже прежних —
   * второй таймер ему не нужен. Штатный таймер не удерживает процесс (`unref`); срабатывание чуть раньше срока (дрейф) просто переставляет таймер на остаток.
   */
  function arm(): void {
    if (timer !== null || snapshots.size === 0) return;
    let soonest = Infinity;
    for (const snap of snapshots.values()) soonest = Math.min(soonest, snap.expiresAt);
    timer = timers.set(sweep, Math.max(soonest - now(), 0) + 1);
  }
  function sweep(): void { timer = null; purge(); arm(); }

  const draw = (): Buffer => {
    const bytes = random(ID_BYTES);
    if (!(bytes instanceof Uint8Array) || bytes.length < ID_BYTES) throw fail('internal_error', 'deliver');
    return Buffer.from(bytes.subarray(0, ID_BYTES));
  };
  /** Идентификатор снимка: коллизия с живой или недавно истёкшей записью — новая попытка, затем отказ; живая запись не перезаписывается. */
  function newId(): string {
    for (let attempt = 0; attempt < ID_RETRIES; attempt += 1) {
      const id = draw().toString('base64url');
      if (!snapshots.has(id) && !gone.has(id)) return id;
    }
    throw fail('internal_error', 'deliver');
  }
  const macOf = (snap: Pick<Snapshot, 'id' | 'gen' | 'key'>, start: number): string => createHmac('sha256', snap.key).update(`${snap.id}.${snap.gen}.${start}`).digest().subarray(0, 16).toString('base64url');
  const cursorOf = (snap: Draft, end: number): string => `cur_${snap.id}_${snap.gen.toString(36)}_${end}_${macOf(snap, end)}`;

  const meta = (snap: Draft, page: Page, probe: boolean): PagePayload['mcp'] => ({ page, ...(snap.close === undefined ? {} : { close: snap.close }), ...(snap.warnings === undefined ? {} : { warnings: probe ? snap.warnings : structuredClone(snap.warnings) }) });
  /** Курсор пробы: та же длина и состав символов, что у настоящего, но без HMAC (проба нужна только измерителю кадра и наружу не уходит). */
  const probeCursorOf = (snap: Draft, end: number): string => `cur_${snap.id}_${snap.gen.toString(36)}_${end}_${'A'.repeat(MAC_LENGTH)}`;
  /** Страница [start,end) со следующим курсором (или `complete:true` у последней). `probe` — результат только для измерителя кадра: общие замороженные предупреждения, без HMAC и без глубокой копии. */
  const pageOf = (snap: Draft, start: number, end: number, probe: boolean): Page => {
    const complete = end === snap.total;
    // `as`: `complete` вычисляется, поэтому TypeScript не сопоставляет его с ветвями Page; курсор есть ровно при `complete === false`.
    return { mode: snap.mode, start, end, total: snap.total, complete, ...(complete ? {} : { cursor: probe ? probeCursorOf(snap, end) : cursorOf(snap, end) }) } as Page;
  };
  const pageResult = (op: Operation, snap: Draft, start: number, end: number, probe = false): PublicResult => toolResult({ operation: op.name, data: sliceOf(snap, start, end, probe), mcp: meta(snap, pageOf(snap, start, end, probe), probe) });
  /** Оболочка страницы: те же поля и тот же курсор, данные пусты (только для измерителя кадра). */
  const shellResult = (op: Operation, snap: Draft, start: number, end: number): PublicResult => toolResult({ operation: op.name, data: snap.mode === 'items' ? [] : '', mcp: meta(snap, pageOf(snap, start, end, true), true) });
  const fitsBoth = (frame: FrameContext, result: PublicResult): boolean => frame.fits(result) && frame.fitsWorstCase(result);       // выдаваемая страница: реальный измеритель (вне плана и его бухгалтерии)

  /**
   * Планировщик одного представления (контекст на один снимок-черновик). Всё, что нужно поиску страницы, считается ОДИН раз: префиксные суммы длин JSON позиций `items` (нижняя граница
   * размера данных страницы в байтах без пробы), постоянная часть кадра (`room` — сколько байт данных вмещает кадр сверх пустой завершающей страницы при текущем id, одной пробой),
   * нижняя граница числа страниц. Предел работы (число страниц P и потолки вызовов и байт) вычисляется ОДИН раз за вызов по ИСХОДНЫМ данным ответа (первое представление) и не растёт при
   * переходе к следующему представлению: расширение json-bytes (base64) — расход, а не прибавка к бюджету. Нижние границы ВЕРНЫ при допущении штатного сериализатора RPC: данные
   * страницы входят в кадр не короче своей JSON-длины, остальные поля — не короче пустой завершающей страницы (см. шапку).
   */
  function planner(op: Operation, snap: Draft, frame: FrameContext, meter: Meter): PlanContext {
    const sums = snap.mode === 'items' ? sumsOf(snap.items) : undefined;       // префиксные суммы: байты JSON позиций и их вклад в кадр (единственный линейный проход; в снимке не удерживаются)
    const prefix = sums?.json;
    const delta = (start: number, end: number): number => deltaOf(snap, prefix, start, end);
    const whole = snap.total === 0 ? 0 : delta(0, snap.total);
    // Исходный размер ответа в байтах (не расширенный base64): items — JSON позиций, utf8 — байты, base64 — символы, json-bytes (корень json) — байты JSON.
    const raw = snap.mode === 'items' ? prefix![snap.total]! + Math.max(snap.total - 1, 0) : snap.mode === 'base64' ? 4 * snap.total : snap.total;
    if (meter.pages === undefined) allow(meter, raw);
    // Стартовая проба: линейный проход по данным (префиксные суммы / представление) и один вызов измерителя — по единой проверке ДО вызова. У следующего представления резерва может не быть:
    // тогда отказ (`EXHAUSTED` → `frame_limit` с atLeast, перебор окончен), а не пропуск.
    spend(meter, 1, whole);
    const empty = snap.mode === 'items' ? [] : '';
    const { actual, max } = frame.measure(toolResult({ operation: op.name, data: empty, mcp: meta(snap, { mode: snap.mode, start: 0, end: 0, total: snap.total, complete: true }, true) }));
    const room = Math.max(max - actual, 0);
    const dataFloor = snap.mode === 'items' ? prefix![snap.total]! : snap.mode === 'utf8' ? snap.total : snap.mode === 'base64' ? 4 * snap.total : Math.floor((4 * snap.total) / 3);
    return { op, snap, frame, meter, delta, max, room, workPages: meter.pages!, minPages: room >= 1 ? Math.ceil(dataFloor / room) : 0, extra: extraOf(snap, sums), shells: new Map(), off: false };
  }

  /**
   * Наибольший размер страницы (в единицах режима) от `start`, проходящий обе проверки кадра (с фактическим поколением и числом цифр позиции). Результат: n > 0 — размер; 0 — минимальная
   * страница ИЗМЕРЕНА и не помещается (и завершающая без курсора тоже); -1 — минимальная страница ДОКАЗАНО не помещается по нижней границе в байтах (кандидат не строился и не измерялся).
   * `hint` — размер предыдущей страницы: соседние страницы почти равны, поэтому поиск идёт галопом от подсказки (O(1) проб при однородных данных, O(log) при разнородных). Кандидаты
   * длиннее нижней границы по байтам (`room`) отвергаются БЕЗ построения и без пробы — в том числе завершающая страница: остаток, заведомо не помещающийся по байтам, не сериализуется.
   * Проба строит только кандидата и учитывается в рабочей бухгалтерии плана (вызовы измерителя и байты данных); при исчерпании — `EXHAUSTED`. Повтор пробы того же конца не выполняется.
   */
  function largest(ctx: PlanContext, start: number, hint: number | undefined): number {
    const { op, snap, frame, meter, delta, room } = ctx;
    const remaining = snap.total - start;
    let cap = remaining;                                     // наибольшая длина, не опровергнутая нижней границей по байтам
    if (delta(start, snap.total) > room) { let lo = 0; let hi = remaining; while (hi - lo > 1) { const mid = lo + ((hi - lo) >> 1); if (delta(start, start + mid) <= room) lo = mid; else hi = mid; } cap = lo; }
    const minimal = minimalEnd(snap, start) - start;
    if (cap < minimal || delta(start, start + minimal) > room) return -1;
    const tried = new Map<number, boolean>();
    const fits = (n: number): boolean => {
      if (n > cap) return false;
      const end = endOf(snap, start, n);
      if (end === start) return false;
      let ok = tried.get(end);
      if (ok === undefined) {
        const units = delta(start, end);
        spend(meter, 1, units);                                  // ДО построения кандидата
        const result = pageResult(op, snap, start, end, true);
        ok = frame.fits(result);
        if (ok) { spend(meter, 1, units); ok = frame.fitsWorstCase(result); }
        tried.set(end, ok);
      }
      return ok;
    };
    let good = 0;
    let bad = cap + 1;
    const guess = Math.min(Math.max(hint ?? minimal, minimal), cap);
    if (fits(guess)) {
      good = guess;
      for (let step = 1; good < cap;) {
        const probe = Math.min(good + step, cap);
        if (fits(probe)) { good = probe; step *= 2; } else { bad = probe; break; }
      }
    } else {
      bad = guess;
      for (let step = 1; ; step *= 2) {
        const probe = Math.max(bad - step, minimal);
        if (probe < bad && fits(probe)) { good = probe; break; }
        if (probe >= bad || probe === minimal) break;
        bad = probe;
      }
    }
    while (good > 0 && bad - good > 1) { const mid = good + ((bad - good) >> 1); if (fits(mid)) good = mid; else bad = mid; }
    // Завершающая страница не несёт курсора и может поместиться там, где страница с курсором уже нет (размер кадра по длине страницы здесь не монотонен): проверяется остаток целиком,
    // если он не опровергнут нижней границей по байтам.
    return good < remaining && remaining <= cap && fits(remaining) ? remaining : good;
  }

  /**
   * Размер оболочки страницы [start,end) (пустые данные) — реальным измерителем, ОДИН раз для сочетания «число цифр начала / число цифр конца (или завершающая без курсора)»: остальное в кадре
   * от позиций не зависит. Проба идёт через единую проверку счёта (вызов, ноль байт данных).
   */
  function shellSize(ctx: PlanContext, start: number, end: number): number {
    const { snap } = ctx;
    const complete = end === snap.total;
    const ds = String(start).length;
    const de = complete ? 0 : String(end).length;
    const key = `${ds}:${de}`;
    let size = ctx.shells.get(key);
    if (size === undefined) {
      spend(ctx.meter, 1, 0);
      size = ctx.frame.measure(shellResult(ctx.op, snap, ds === 1 ? 0 : 10 ** (ds - 1), complete ? snap.total : 10 ** (de - 1))).actual;
      ctx.shells.set(key, size);
    }
    return size;
  }


  /**
   * Запас худшего id калибровкой (запасной путь без `idSlack`): на сколько байт кадр с id максимального экранирования больше кадра с текущим id. Измеритель отдаёт для худшего id только «помещается ли», поэтому запас находится
   * пробами над ПУСТЫШКОЙ (оболочка + строка-заполнитель точного размера из управляющих символов, `x` и `\n`): проба у предела кадра, размер которой измеряется реально; прошла — запас не больше
   * разности, не прошла — больше. Сначала проверяются 769 и 768 (штатный числовой id — две пары проб), затем двоичный поиск по [0, 768]; верхняя граница — 770 (контракт). На штатном измерителе
   * не более 2 + ⌈log₂ 769⌉ = 12 пар проб (мера + fitsWorstCase). Запас один на вызов (id не меняется); КАЖДАЯ проба списывается в счёте плана до построения в единицах режима (items — байты JSON позиции-заполнителя,
   * строковые режимы — символы), поэтому потолок байт 1 МиБ + 24·B охватывает и калибровку. Результат — число либо `null` (измеритель не подчиняется модели: прежний поиск).
   */
  function learnSlack(ctx: PlanContext): number | null {
    const { op, snap, frame, meter, max } = ctx;
    const carrier = (text: string): PublicResult => toolResult({ operation: op.name, data: snap.mode === 'items' ? [text] : text, mcp: meta(snap, { mode: snap.mode, start: 0, end: 0, total: snap.total, complete: true }, true) });
    spend(meter, 1, snap.mode === 'items' ? 2 : 0);                 // пустая строка в позиции items — два байта JSON
    const base = frame.measure(carrier('')).actual;
    let lo = 0;
    let hi = WORST_ID_BYTES;
    for (let step = 0; step < SLACK_STEPS && lo < hi; step += 1) {
      const slack = step < 2 ? hi - 1 : (lo + hi) >> 1;
      // Заполнитель точного размера: управляющие символы (13 байт в двух копиях) дают основной объём при малой длине строки, `x` — 2 байта, `\n` — 5 (чётность).
      const free = max - slack - base;
      const heavy = Math.max(Math.floor(free / 13) - 1, 0);
      const rest = free - 13 * heavy;
      const light = (rest - 5 * (rest % 2)) / 2;
      if (!(light >= 0)) return null;
      const lines = rest % 2;
      // Единица счёта — единица режима: у items байты JSON позиции (кавычки 2, управляющий символ 6, `x` 1, `\n` 2), у строковых режимов — символы строки.
      const units = snap.mode === 'items' ? 2 + 6 * heavy + light + 2 * lines : heavy + light + lines;
      spend(meter, 1, units);                                       // ДО построения пробы; та же сумма — перед fitsWorstCase
      const result = carrier('\u0001'.repeat(heavy) + 'x'.repeat(light) + (lines === 1 ? '\n' : ''));
      const { actual } = frame.measure(result);
      if (!(actual <= max)) return null;
      spend(meter, 1, units);
      if (frame.fitsWorstCase(result)) hi = Math.min(hi, max - actual); else lo = Math.max(lo, max - actual + 1);
    }
    return lo <= hi ? hi : null;
  }

  /**
   * Конец страницы АРИФМЕТИКОЙ: оболочка (измерена) + вклад данных (модель сериализатора, pagination-model.ts) даёт наибольший конец с кадром не больше `max − запас`; полный кандидат строится ОДИН раз,
   * только для окончательной проверки выбранной страницы — реальный размер обязан совпасть с предсказанным, и страница обязана пройти fitsWorstCase. Результат — размер страницы либо `undefined`:
   * модель неприменима (нет страницы уже без запаса, расхождение с измерителем, запас не откалиброван) — решает прежний поиск по пробам (`largest`) этой и следующих страниц представления.
   */
  function modelEnd(ctx: PlanContext, start: number): number | undefined {
    const { op, snap, frame, meter, max } = ctx;
    if (ctx.extra === null || ctx.off || meter.slack === null) return undefined;
    const sizeOf = (from: number, end: number): number => shellSize(ctx, from, end) + ctx.extra!(from, end);   // `!`: extra !== null проверено выше
    const farthest = (target: number): number => farthestEnd(snap, sizeOf, endOf, start, target);
    if (meter.slack === undefined) {
      // Запас: подсказка контекста, созданного штатной фабрикой (число вычислено при создании, читается Map-ом: ни вызова, ни свойства стороннего объекта), иначе консервативная граница у большого кадра,
      // иначе (малый кадр, либо повтор плана после отказа на консервативном запасе — `meter.calibrate`) калибровка пробами.
      const hint = meter.noHint || meter.calibrate ? undefined : frameSlack(frame);
      if (hint !== undefined) { meter.slack = hint; meter.slackKind = 'hint'; }
      else if (max > CALIBRATE_MAX_FRAME && !meter.calibrate) { meter.slack = CONSERVATIVE_SLACK; meter.slackKind = 'conservative'; }
      else {
        if (farthest(max) <= start) return undefined;             // нет страницы и без запаса на худший id: измеряет прежний поиск (диагноз отказа), запас не калибруется
        meter.slack = learnSlack(ctx);
        meter.slackKind = 'calibrated';
      }
      if (meter.slack === null) return undefined;
    }
    const end = farthest(max - meter.slack);
    if (end <= start) return undefined;
    const units = ctx.delta(start, end);
    spend(meter, 1, units);
    const result = pageResult(op, snap, start, end, true);
    const { actual } = frame.measure(result);
    if (actual !== sizeOf(start, end) || !(actual <= max)) { ctx.off = true; return undefined; }
    spend(meter, 1, units);
    if (frame.fitsWorstCase(result)) return end - start;
    // Страница с выбранным запасом не прошла fitsWorstCase: запас занижен. Подсказка → без подсказки; консервативная граница → калибровка; калибровка не подчиняется модели → прежний поиск. Глубина ≤ 2.
    if (meter.slackKind === 'hint') meter.noHint = true;
    else if (meter.slackKind === 'conservative') meter.calibrate = true;
    else { ctx.off = true; meter.slack = null; return undefined; }
    meter.slack = undefined;
    return modelEnd(ctx, start);
  }

  /**
   * Уместился бы план при НУЛЕВОМ запасе худшего id: чистая арифметика без проб и без измерений (счёт работы не тратится) — число страниц жадного плана при `max` не больше `cap`. Оболочка берётся наименьшая из уже
   * измеренных в этом плане (не больше любой настоящей), поэтому число страниц — нижняя граница: ни один запас не даст страниц меньше. Если и так план не помещается (бюджет индекса, предел страниц, страница не
   * помещается), консервативность запаса не причина отказа и повторять план с калибровкой бессмысленно: следующее представление пробуется с нетронутым остатком счёта.
   */
  function fitsAtZeroSlack(ctx: PlanContext, cap: number): boolean {
    if (ctx.extra === null || ctx.shells.size === 0) return true;
    const floor = Math.min(...ctx.shells.values());
    const sizeOf = (from: number, end: number): number => floor + ctx.extra!(from, end);   // `!`: extra !== null проверено выше
    let count = 0;
    for (let start = 0; start < ctx.snap.total;) {
      const end = farthestEnd(ctx.snap, sizeOf, endOf, start, ctx.max);
      if (end <= start || (count += 1) > cap) return false;
      start = end;
    }
    return true;
  }

  /** Отказ по границе кадра при ВЫДАЧЕ (страница уже входит в проверенный план и невелика): измеряется минимальная страница; для худшего id (мера доступна только как «помещается») — нижняя граница. */
  function frameLimit(op: Operation, snap: Draft, start: number, frame: FrameContext): KernelError {
    const minimal = pageResult(op, snap, start, minimalEnd(snap, start), true);
    const { actual, max } = frame.measure(minimal);
    const limit: LimitInfo = !frame.fits(minimal) ? { name: 'max-frame-bytes', max, actual } : { name: 'max-frame-bytes', max, actual: max + 1, atLeast: true };
    return fail('frame_limit', 'deliver', limit);
  }
  /**
   * Отказ по границе кадра при ПЛАНИРОВАНИИ: `proven` — минимальная страница доказано не помещается по нижней границе в байтах: кандидат НЕ строится и не измеряется (крупный
   * последний элемент или хвост не сериализуются ради диагностики), отказ с `atLeast` (нижняя граница). Иначе минимальная страница не больше `room` байт строится и измеряется, а оба
   * вызова измерителя учитываются в счёте плана (все вызовы измерителя во время планирования идут через него).
   */
  function planLimit(ctx: PlanContext, start: number, proven: boolean): KernelError {
    if (proven) return fail('frame_limit', 'deliver', { name: 'max-frame-bytes', max: ctx.max, actual: ctx.max + 1, atLeast: true });
    const { op, snap, frame, meter } = ctx;
    const end = Math.min(minimalEnd(snap, start), snap.total);
    const units = end > start ? ctx.delta(start, end) : 0;
    spend(meter, 1, units);                                      // ДО построения; нет резерва — `EXHAUSTED` (store: frame_limit с atLeast без измерения, перебор окончен)
    const minimal = pageResult(op, snap, start, minimalEnd(snap, start), true);
    const { actual, max } = frame.measure(minimal);
    spend(meter, 1, units);
    const limit: LimitInfo = !frame.fits(minimal) ? { name: 'max-frame-bytes', max, actual } : { name: 'max-frame-bytes', max, actual: max + 1, atLeast: true };
    return fail('frame_limit', 'deliver', limit);
  }
  /**
   * Отказ из-за ПРЕДЕЛА РАБОТЫ планировщика (число страниц или счёт плана исчерпаны ДО сохранения снимка): страницы при этом кадре и этом наборе предупреждений слишком мелкие (в
   * среднем мельче ~128 Б данных), чтобы разбиение строилось за ограниченную работу; это не «кадр не вмещает ни одной единицы». Код — `frame_limit` (новый код — только по запросу
   * интегратору); `limit` — `max-frame-bytes` с `atLeast` (нижняя граница: ответ не помещается в предел кадра за разумное число страниц).
   */
  const workLimit = (ctx: PlanContext): KernelError => fail('frame_limit', 'deliver', { name: 'max-frame-bytes', max: ctx.max, actual: ctx.max + 1, atLeast: true });

  /**
   * План разбиения ДО сохранения снимка: детерминированно, от начала до конца, жадно — каждая страница наибольшая из проходящих оба кадра (худший id, фактическое поколение и цифры
   * позиции, завершающая страница без курсора); границы — только допустимые для режима (целые символы UTF-8). Перед КАЖДОЙ границей проверяется, что число страниц не выше `cap`
   * (меньший из предела индекса бюджета снимка и предела работы): на первом доказанном превышении план прекращается (`over` — число страниц, которое понадобилось бы). Возвращает концы страниц либо позицию, где план не сошёлся (`proven` — доказано нижней границей, без пробы).
   */
  function planPages(ctx: PlanContext, cap: number): PlanResult {
    const ends: number[] = [];
    let hint: number | undefined;
    for (let start = 0; start < ctx.snap.total;) {
      if (ends.length >= cap) return { ends: null, over: ends.length + 1 };
      const n = modelEnd(ctx, start) ?? largest(ctx, start, hint);           // арифметика, затем прежний поиск; `EXHAUSTED` (общий счёт исчерпан) уходит в store
      if (n <= 0) return { ends: null, at: start, proven: n < 0 };
      const end = endOf(ctx.snap, start, n);
      ends.push(end);
      hint = end - start;
      start = end;
    }
    return { ends };
  }
  /** Индекс конца страницы `start` в плане (двоичный поиск) либо -1. */
  function indexInPlan(ends: readonly number[], start: number): number {
    let lo = 0;
    let hi = ends.length - 1;
    while (lo <= hi) { const mid = (lo + hi) >> 1; if (ends[mid] === start) return mid; if (ends[mid]! < start) lo = mid + 1; else hi = mid - 1; }
    return -1;
  }

  /**
   * Снимок: для каждого представления по порядку — бюджет САМОГО ЭТОГО представления (данные + индекс плана), затем план, затем вставка. Отказ представления (бюджет, кадр, предел
   * числа страниц) не завершает перебор: следующее представление (items → json-bytes) пробуется с ОСТАТКОМ общего счёта работы (счёт один на весь вызов, потолки фиксированы по исходным
   * данным и не растут). Перебор завершается успехом, исчерпанием общего счёта (`EXHAUSTED`) либо отсутствием допустимого представления (отказ — по последнему). План строится ДО
   * вставки, так что неудача не оставляет курсоров и снимков.
   */
  function store(op: Operation, representations: readonly ((value: Json) => Representation)[], value: Json, metaIn: PageMeta, frame: FrameContext): Snapshot {
    const warnings = metaIn.warnings === undefined ? undefined : deepFreeze(structuredClone(metaIn.warnings));
    const base = (rep: Representation): number => rep.bytes + (warnings === undefined ? 0 : treeCost(warnings)) + Buffer.byteLength(op.name) + ID_LENGTH + ID_BYTES + SNAPSHOT_OVERHEAD;
    const refusal = (size: number): KernelError => fail('snapshot_limit', 'deliver', { name: 'snapshot-bytes', max: maxBytes, actual: used + size });
    purge();
    generation += 1;
    const meter: Meter = { calls: 0, units: 0, maxCalls: 0, maxUnits: 0, pages: undefined, slack: undefined, slackKind: undefined, noHint: false, calibrate: false };
    let failure: KernelError | undefined;
    let known: PlanContext | undefined;                                                     // контекст первого представления: предел кадра известен и тогда, когда стартовая проба следующего представления отвергнута без измерения
    for (const make of representations) {
      const rep = make(value);
      const own = base(rep);
      if (maxBytes === 0 || used + own > maxBytes) { failure = refusal(own); continue; }
      const draft = { ...rep, id: '_'.repeat(ID_LENGTH), gen: generation, key: Buffer.alloc(ID_BYTES), opName: op.name, ...(metaIn.close === undefined ? {} : { close: metaIn.close }), ...(warnings === undefined ? {} : { warnings }) };
      try {
        const ctx = planner(op, draft, frame, meter);
        known ??= ctx;
        if (draft.total === 0) { failure = planLimit(ctx, 0, false); continue; }
        // План по границам; отказ по числу страниц или бюджету индекса на КОНСЕРВАТИВНОМ запасе не окончателен: страницы короче максимальных (граница 769 Б), и ложный отказ на границе недопустим — план
        // повторяется с запасом, откалиброванным пробами, в пределах общего счёта работы (без сброса); исчерпание счёта при повторе оставляет первый отказ. Повтор запускается ТОЛЬКО если план уместился бы при нулевом
        // запасе (арифметика `fitsAtZeroSlack`): иначе причина отказа не запас, и калибровка лишь тратит счёт, нужный следующему представлению (items → json-bytes). Подсказка штатной фабрики точна и не повторяется
        // (повтор удвоил бы пробы честных отказов); заниженная подсказка ловится финальной проверкой страницы.
        const budgetPages = Math.floor((maxBytes - used - own) / PLAN_COST);
        const byWork = ctx.workPages < budgetPages;                  // какой предел строже: предел работы или индекс в бюджете снимка
        const cap = Math.min(budgetPages, ctx.workPages);
        const build = (): Attempt => {
          if (ctx.minPages > cap) return { failure: byWork ? workLimit(ctx) : refusal(own + PLAN_COST * ctx.minPages) };      // нижняя граница по оболочке при ТЕКУЩЕМ id (нулевой запас): запас не причина, повтор не нужен
          const planned = planPages(ctx, cap);
          if (planned.ends !== null) return { plan: planned };
          return planned.over === undefined ? { failure: planLimit(ctx, planned.at, planned.proven) } : { failure: byWork ? workLimit(ctx) : refusal(own + PLAN_COST * planned.over), soft: true };
        };
        let out = build();
        // Повтор — только при «мягком» отказе (число страниц, бюджет индекса): его вызывает длина страниц; отказ по кадру (минимальная страница не помещается) запас не лечит.
        if (out.soft === true && meter.slackKind === 'conservative' && fitsAtZeroSlack(ctx, cap)) {          // повтор — только если причина отказа именно консервативный запас
          meter.calibrate = true;
          meter.slack = undefined;
          try { out = build(); } catch (error) { if (error !== EXHAUSTED) throw error; }
        }
        if (out.failure !== undefined) { failure = out.failure; continue; }
        const plan = out.plan;
        const size = own + PLAN_COST * plan.ends.length;
        const snap = { ...draft, id: newId(), key: draw(), size, plan: plan.ends, expiresAt: now() + ttlMs };
        snapshots.set(snap.id, snap);
        used += size;
        arm();
        return snap;
      } catch (error) {
        if (error !== EXHAUSTED) throw error;
        failure = known === undefined ? fail('frame_limit', 'deliver') : workLimit(known);       // общий счёт исчерпан (в том числе на старте или в диагностике): отказ, перебор окончен
        break;
      }
    }
    throw failure;
  }

  return Object.freeze({
    /** Число удерживаемых снимков и их учтённый объём (без содержимого): для проверки освобождения; на выдачу и курсоры не влияет. */
    retained: () => ({ snapshots: snapshots.size, bytes: used }),
    first(op: Operation, value: Json, metaIn: PageMeta = {} as PageMeta, frame: FrameContext): PublicResult {   // `as`: прежний запасной `{}` — rootEncoding отсутствует и отвергается проверкой ниже
      const rootEncoding = metaIn.rootEncoding;
      if (!['items', 'utf8', 'base64', 'json'].includes(rootEncoding) || op.paging !== 'local' || typeof frame?.fits !== 'function') throw fail('internal_error', 'deliver');
      checkValue(rootEncoding, value);
      const whole = toolResult({ operation: op.name, data: value, mcp: { ...(metaIn.close === undefined ? {} : { close: metaIn.close }), ...(metaIn.warnings === undefined ? {} : { warnings: metaIn.warnings }) } });
      if (frame.fits(whole)) return whole;           // целый результат уходит сразу: важен фактический id; страницы считаются с запасом на худший id
      const modes: ((v: Json) => Representation)[] = rootEncoding === 'json' ? [(v) => represent('json-bytes', v)] : rootEncoding === 'items' ? [(v) => represent('items', v), (v) => represent('json-bytes', v)] : [(v) => represent(rootEncoding, v)];
      const snap = store(op, modes, value, metaIn, frame);
      // Первая страница тоже измеряется реальным измерителем (как и каждая выдаваемая позже); непомещающаяся — снимок снимается ДО выдачи курсора.
      const page = pageResult(op, snap, 0, snap.plan[0]!);   // `!`: план непуст (total > 0)
      if (!fitsBoth(frame, page)) { drop(snap.id, false); throw frameLimit(op, snap, 0, frame); }
      return page;
    },
    next(op: Operation, cursor: string, frame: FrameContext): PublicResult {
      const match = typeof cursor === 'string' ? CURSOR_RE.exec(cursor) : null;
      if (match === null || op.paging !== 'local') throw fail('cursor_invalid', 'validate');
      // `as`: в CURSOR_RE четыре обязательные группы захвата, у найденного совпадения все они строки.
      const [, id, genText, startText, mac] = match as RegExpExecArray & [string, string, string, string, string];
      let snap = snapshots.get(id);
      if (snap !== undefined && now() >= snap.expiresAt) { drop(id, true); snap = undefined; }
      if (snap === undefined) throw fail(gone.has(id) ? 'cursor_expired' : 'cursor_invalid', 'validate');
      // Курсор более раннего снимка с тем же идентификатором (внедрённая энтропия повторилась) устарел: данные нового снимка он не открывает.
      const gen = parseInt(genText, 36);
      if (gen !== snap.gen) throw fail(gen < snap.gen ? 'cursor_expired' : 'cursor_invalid', 'validate');
      const start = Number(startText);
      const expected = Buffer.from(macOf(snap, start));
      const given = Buffer.from(mac);
      const at = indexInPlan(snap.plan, start);
      if (snap.opName !== op.name || expected.length !== given.length || !timingSafeEqual(expected, given) || start <= 0 || start >= snap.total || !aligned(snap, start) || at < 0 || at + 1 >= snap.plan.length) throw fail('cursor_invalid', 'validate');
      // Выдача следует плану (то же разбиение, что при сохранении); кадр перепроверяется — иной кадр не должен приводить к выдаче непомещающегося.
      const page = pageResult(op, snap, start, snap.plan[at + 1]!);   // `!`: at + 1 < plan.length проверено выше
      if (!fitsBoth(frame, page)) throw frameLimit(op, snap, start, frame);
      return page;
    },
  });
}
