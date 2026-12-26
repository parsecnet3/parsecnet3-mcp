// Двойник src/kernel/limits.mjs для тестов запуска/конфигурации, пока настоящий модуль остаётся заглушкой: только BUDGET_SPECS (по независимой таблице §5). Подставляется загрузчиком
// (limits-hook.mjs) ТОЛЬКО если настоящий limits.mjs — заглушка; когда модуль реализован, тесты работают на нём.
import { BUDGET_TABLE } from './launch-budget-table.mjs';

export const BUDGET_SPECS = Object.freeze(BUDGET_TABLE.map((row) => Object.freeze({ ...row, refusals: Object.freeze([]) })));
export function resolveBudgets() { throw new Error('двойник limits: не используется в тестах запуска'); }
export function createAdmission() { throw new Error('двойник limits: не используется в тестах запуска'); }
