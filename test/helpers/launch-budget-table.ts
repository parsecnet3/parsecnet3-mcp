// Test kit: независимая копия таблицы бюджетов (значения по умолчанию и диапазоны). Тесты слоя запуска сверяют по ней разбор флагов и справку;
// двойник limits.ts (limits-double.ts) строится из неё. Не импортирует src/.
const MiB = 1024 * 1024;
/** Строка таблицы: флаг, значение по умолчанию (число, тройка для `timeout-ms` либо нет), границы диапазона и единица. */
type BudgetRow = readonly [flag: string, def: number | readonly number[] | undefined, min: number, max: number, unit: string];
export const BUDGET_TABLE = Object.freeze(([
  ['rate-limit-login', 12, 0, 3600, 'per_minute'],
  ['rate-limit', 120, 0, 3600, 'per_minute'],
  ['timeout-ms', [15000, 60000, 10000], 1, 300000, 'ms'],
  ['max-input-bytes', MiB, 1024, 16 * MiB, 'bytes'],
  ['max-frame-bytes', 200000, 4096, 4 * MiB, 'bytes'],
  ['max-soap-request', 4 * MiB, 1024, 32 * MiB, 'bytes'],
  ['max-soap-response', 8 * MiB, 1024, 32 * MiB, 'bytes'],
  ['xml-max-depth', 64, 8, 128, 'count'],
  ['xml-max-nodes', 100000, 16, 500000, 'count'],
  ['snapshot-bytes', 16 * MiB, 0, 64 * MiB, 'bytes'],
  ['snapshot-ttl', 300, 1, 3600, 's'],
  ['max-refs', 4096, 1, 16384, 'count'],
  ['max-refs-report', undefined, 1, 16384, 'count'],
  ['max-refs-person-edit', undefined, 1, 16384, 'count'],
  ['max-refs-org-unit-edit', undefined, 1, 16384, 'count'],
  ['ref-ttl', 1800, 1, 86400, 's'],
  ['max-service-message-bytes', 4096, 1, 65536, 'bytes'],
] satisfies readonly BudgetRow[]).map(([flag, def, min, max, unit]) => Object.freeze({ flag, default: def, min, max, unit })));
export const budgetDefaults = () => Object.fromEntries(BUDGET_TABLE.filter((row) => row.default !== undefined).map((row) => [row.flag, row.default]));
