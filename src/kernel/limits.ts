// Единая таблица бюджетов, разрешение значений, допуск вызовов.
// Экспорты: BUDGET_SPECS, resolveBudgets, createAdmission.
// Потребляет: Budgets, BudgetSpec, BudgetRefusal, Admission (contracts/kernel.d.mts); errors.ts (KernelError, LaunchRefusal); shared.ts (здесь не используется).
// Одна таблица служит исполнению, справке и тестам. Время — только внедрённые монотонные часы; `0` отключает лишь
// соответствующую частоту либо хранилище снимков, но не ограничение «один активный вызов». Допуск занимается синхронно (до `await`), освобождается в `finally`.

import type { Admission, BudgetKey, BudgetRefusal, BudgetSpec, Budgets, KernelErrorCode, RawBudgets } from '../../contracts/kernel.d.mts';
import { KernelError, LaunchRefusal } from './errors.ts';
import { overTotalRefLimit, REF_LIMIT_NAMES } from './shared.ts';

const MIB = 1024 * 1024;
const MAX_REFS = 16_384;
const WINDOW_MS = 60_000;
/** Строка таблицы: `BudgetSpec<K>` одного ключа (объединение по ключам — тип таблицы, как в контракте). */
type BudgetSpecRow = { [K in BudgetKey]-?: BudgetSpec<K> }[BudgetKey];
const toolError = (code: KernelErrorCode): BudgetRefusal => Object.freeze({ kind: 'tool_error', code });
const refusal = (item: BudgetRefusal): BudgetRefusal => Object.freeze(item);
const spec = <K extends BudgetKey>(flag: K, def: Budgets[K], min: number, max: number, unit: BudgetSpec['unit'], refusals: readonly BudgetRefusal[]): BudgetSpec<K> =>
  Object.freeze({ flag, default: def, min, max, unit, refusals: Object.freeze(refusals) });

/** Строки таблицы §5 (порядок — как в справке). Для `timeout-ms` `min`/`max` — диапазон КАЖДОГО элемента тройки «вход, метод, закрытие». */
export const BUDGET_SPECS: readonly BudgetSpecRow[] = Object.freeze([
  spec('rate-limit-login', 12, 0, 3600, 'per_minute', [toolError('login_rate_limited')]),
  spec('rate-limit', 120, 0, 3600, 'per_minute', [toolError('rate_limited'), toolError('busy')]),
  spec('timeout-ms', Object.freeze([15_000, 60_000, 10_000] as const), 1, 300_000, 'ms', [toolError('transport_timeout')]),
  spec('max-input-bytes', MIB, 1024, 16 * MIB, 'bytes', [refusal({ kind: 'protocol', rpcCode: -32600, message: 'Message too large' })]),
  spec('max-frame-bytes', 200_000, 4096, 4 * MIB, 'bytes', [toolError('frame_limit'), refusal({ kind: 'protocol', rpcCode: -32603, message: 'Response too large' })]),
  spec('max-soap-request', 4 * MIB, 1024, 32 * MIB, 'bytes', [toolError('soap_request_limit')]),
  spec('max-soap-response', 8 * MIB, 1024, 32 * MIB, 'bytes', [toolError('soap_response_limit')]),
  spec('xml-max-depth', 64, 8, 128, 'count', [toolError('xml_depth_limit')]),
  spec('xml-max-nodes', 100_000, 16, 500_000, 'count', [toolError('xml_nodes_limit')]),
  spec('snapshot-bytes', 16 * MIB, 0, 64 * MIB, 'bytes', [toolError('snapshot_limit')]),
  spec('snapshot-ttl', 300, 1, 3600, 's', [toolError('cursor_expired')]),
  spec('max-refs', 4096, 1, MAX_REFS, 'count', [toolError('ref_capacity')]),
  ...REF_LIMIT_NAMES.map((flag) => spec(flag, undefined, 1, MAX_REFS, 'count', [toolError('ref_capacity')])),
  spec('ref-ttl', 1800, 1, 86_400, 's', [toolError('ref_expired')]),
  spec('max-service-message-bytes', 4096, 1, 65_536, 'bytes', [refusal({ kind: 'warning', code: 'service_message_omitted' })]),
]);
const SPEC_BY_FLAG = new Map<string, BudgetSpecRow>(BUDGET_SPECS.map((row): [string, BudgetSpecRow] => [row.flag, row]));

const invalid = (flag: string): LaunchRefusal => new LaunchRefusal({ code: 'invalid_value', flag });
/** Целое число: JSON-число либо десятичная строка CLI (без знака, пробелов и степеней). */
function toInteger(value: unknown): number {
  if (typeof value === 'number') return Number.isSafeInteger(value) ? value : NaN;
  if (typeof value === 'string' && /^\d{1,15}$/.test(value)) return Number(value);
  return NaN;
}
const inRange = (value: number, row: Pick<BudgetSpecRow, 'min' | 'max'>): boolean => Number.isInteger(value) && value >= row.min && value <= row.max;

function resolveTimeouts(raw: unknown, row: BudgetSpecRow): Budgets['timeout-ms'] {
  const parts: unknown = typeof raw === 'string' ? raw.split(',') : raw;
  // Длина тройки проверяется ДО чтения элементов и до вызова `map` (как в исходном коде): элемент-геттер или собственный `map` чужой массив не обходят.
  if (!Array.isArray(parts) || parts.length !== 3) throw invalid(row.flag);
  const values: number[] = parts.map(toInteger);
  if (!values.every((value) => inRange(value, row))) throw invalid(row.flag);
  return Object.freeze(values) as Budgets['timeout-ms'];   // три целых в пределах таблицы: длина проверена выше
}

type MutableBudgets = { -readonly [K in BudgetKey]?: Budgets[K] };
/** Запись значения по ключу строки таблицы (тип значения — по ключу; неопределённого значения не бывает). */
const put = <K extends BudgetKey>(out: MutableBudgets, key: K, value: NonNullable<Budgets[K]>): void => { out[key] = value; };

/** Сырые значения CLI/файла → полный набор бюджетов. Неизвестный ключ — `unknown_flag` (без имени); недопустимое значение — `invalid_value` с именем флага. */
export function resolveBudgets(raw: RawBudgets | Budgets = {}): Budgets {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) throw new TypeError('resolveBudgets: нужен объект');
  for (const key of Object.keys(raw)) if (!SPEC_BY_FLAG.has(key)) throw new LaunchRefusal({ code: 'unknown_flag' });
  const out: MutableBudgets = {};
  for (const row of BUDGET_SPECS) {
    if (!Object.hasOwn(raw, row.flag) || raw[row.flag] === undefined) {
      if (row.default !== undefined) put(out, row.flag, row.default);
      continue;
    }
    if (row.flag === 'timeout-ms') { put(out, row.flag, resolveTimeouts(raw[row.flag], row)); continue; }
    const value = toInteger(raw[row.flag]);
    if (!inRange(value, row)) throw invalid(row.flag);
    put(out, row.flag, value);
  }
  // Полнота: каждая строка таблицы либо имеет значение по умолчанию (записано выше), либо необязательна (пределы по видам); тип `Budgets` назначается здесь один раз.
  const budgets = out as Budgets;
  const over = overTotalRefLimit(budgets);
  if (over !== undefined) throw invalid(over);
  return Object.freeze(budgets);
}

function refuse(code: KernelErrorCode): KernelError;
function refuse(code: KernelErrorCode, name: string, max: number, actual: number): KernelError;
function refuse(code: KernelErrorCode, name?: string, max?: number, actual?: number): KernelError {
  return new KernelError({ code, phase: 'validate', outcome: null, closeState: 'not_attempted', ...(name === undefined || max === undefined || actual === undefined ? {} : { limit: { name, max, actual } }) });
}

/** Скользящее окно стартов: хранит метки времени не дольше окна. `limit === 0` — частота отключена. */
function createWindow() {
  const stamps: number[] = [];
  return {
    prune(now: number): void { for (let first = stamps[0]; first !== undefined && now - first >= WINDOW_MS; first = stamps[0]) stamps.shift(); },
    size: (): number => stamps.length,
    add(now: number): void { stamps.push(now); },
  };
}

/** Допуск: один активный вызов, скользящие окна стартов и внутренних входов; проверки идут до записи любого счётчика (отказ ничего не расходует). */
export function createAdmission({ budgets, now }: { readonly budgets: Budgets; readonly now: () => number }): Admission {
  if (budgets === null || typeof budgets !== 'object' || typeof now !== 'function') throw new TypeError('createAdmission: нужны budgets и now');
  const starts = createWindow();
  const logins = createWindow();
  let active = false;
  let last = Number.NEGATIVE_INFINITY;
  // Часы обязаны быть монотонными; на случай сбоя время не идёт назад, окно не «омолаживается».
  const tick = () => { const value = now(); last = Number.isFinite(value) && value > last ? value : last; return last; };
  return Object.freeze({
    enter({ internalLogin }: { readonly internalLogin?: boolean } = {}): () => void {
      if (active) throw refuse('busy');
      const at = tick();
      starts.prune(at);
      logins.prune(at);
      const startLimit = budgets['rate-limit'];
      const loginLimit = budgets['rate-limit-login'];
      if (startLimit > 0 && starts.size() >= startLimit) throw refuse('rate_limited', 'rate-limit', startLimit, starts.size() + 1);
      if (internalLogin === true && loginLimit > 0 && logins.size() >= loginLimit) throw refuse('login_rate_limited', 'rate-limit-login', loginLimit, logins.size() + 1);
      active = true;
      if (startLimit > 0) starts.add(at);
      if (internalLogin === true && loginLimit > 0) logins.add(at);
      let released = false;
      return () => { if (!released) { released = true; active = false; } };
    },
  });
}
