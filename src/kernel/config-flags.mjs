// Вспомогательный файл модуля config: командная строка (только три флага) и общие таблицы настроек файла.
// Экспорты: CATALOG, refuse, parseCli, budgetSpecs, budgetSpec, budgetFlags, defaultBudgets, validBudget, canonicalEventUrls, isKnownName, displayName.
// Потребляет: errors.mjs (LaunchRefusal), limits.mjs (BUDGET_SPECS — единственная таблица бюджетов). Ввода-вывода и окружения нет.
// Командная строка принимает ТОЛЬКО `--config=<путь>`, `--preview` и `--help`; прежние флаги, позиционные аргументы и неизвестные имена отклоняются как `unknown_flag`
// БЕЗ имени и значения (оно могло оказаться секретом) — в том числе рядом с `--help`. Все прочие настройки — ключи файла (config-schema.mjs); слияния командной строки с файлом нет.
// Отказ — всегда LaunchRefusal с кодом и ИМЕНЕМ ИЗВЕСТНОГО флага или ключа без значения.

import { LaunchRefusal } from './errors.mjs';
import { BUDGET_SPECS } from './limits.mjs';

// Единственный каталог сборки: ключ файла `catalog` необязателен и принимает только это значение; без него — оно же.
export const CATALOG = '2026.09';
export const refuse = (code, flag, hint) => { throw new LaunchRefusal({ code, ...(flag === undefined ? {} : { flag }), ...(hint === undefined ? {} : { hint }) }); };

const CLI_SWITCHES = new Set(['preview', 'help']);
/** Ключи корня файла настроек (без `budgets`): имена безопасны для отражения в тексте отказа, значения — никогда. */
const KEY_NAMES = new Set(['catalog', 'allow-rule', 'deny-rule', 'event-url-allow', 'local', 'internal-session', 'endpoint', 'domain', 'soap', 'allow-insecure-http', 'allow-remote-http',
  'service-messages', 'credential-reflection', 'expect-selection', 'previous-selection', 'username', 'password', 'tls-ca-file', 'budgets']);

export const budgetSpecs = () => BUDGET_SPECS;
export const budgetSpec = (flag) => BUDGET_SPECS.find((spec) => spec.flag === flag);
export const budgetFlags = () => BUDGET_SPECS.map((spec) => spec.flag);

/** Имя известно: флаг командной строки, ключ файла или имя бюджета (`budgets.<имя>`). Только такие имена попадают в текст отказа. */
export const isKnownName = (name) => typeof name === 'string' && (CLI_SWITCHES.has(name) || name === 'config' || KEY_NAMES.has(name) || budgetSpec(name) !== undefined);
/** Как имя показывается владельцу: `--config`, `--preview`, `--help` — флаги; бюджет — `budgets.<имя>`; прочее — ключ файла. */
export function displayName(name) {
  if (name === 'config' || CLI_SWITCHES.has(name)) return `флаг --${name}`;
  return budgetSpec(name) === undefined ? `ключ ${name}` : `ключ budgets.${name}`;
}

/** Значение бюджета допустимо: целое в диапазоне строки таблицы; `timeout-ms` — тройка целых, каждое в диапазоне. */
export function validBudget(flag, value) {
  const spec = budgetSpec(flag);
  if (spec === undefined) return false;
  const inRange = (n) => Number.isSafeInteger(n) && n >= spec.min && n <= spec.max;
  return flag === 'timeout-ms' ? Array.isArray(value) && value.length === 3 && value.every(inRange) : inRange(value);
}
/** Значения по умолчанию из таблицы (одна таблица для исполнения, справки и тестов). */
export function defaultBudgets() {
  return Object.fromEntries(BUDGET_SPECS.filter((spec) => spec.default !== undefined)
    .map((spec) => [spec.flag, Array.isArray(spec.default) ? Object.freeze([...spec.default]) : spec.default]));
}

/** Грамматика только элемента настройки. Проверяем скобочный IPv6 отдельно; результат URL не используем как значение. */
const EVENT_PREFIX = /^https?:\/\/(?:\[([0-9a-fA-F:.]+)\]|[^:\[\]\/\\?#@]+)(?::([0-9]+))?\//u;
function eventPrefix(text) {
  const invalid = () => refuse('event_url_invalid', 'event-url-allow');
  if (typeof text !== 'string' || text.length > 4096 || !text.isWellFormed() ||
      /[\s\p{White_Space}\p{Cc}]/u.test(text) || (text.length > 2048 && [...text].length > 2048)) invalid();
  const match = EVENT_PREFIX.exec(text);
  if (!match) invalid();
  const [, ipv6, port] = match;
  if (port !== undefined && (Number(port) < 1 || Number(port) > 65535)) invalid();
  if (ipv6 !== undefined) {
    try { new URL(`http://[${ipv6}]/`); } catch { invalid(); }
  }
  return text;
}

/** Точное равенство строк и порядок кодовых единиц UTF-16: сортировка и удаление точных повторов. */
export function canonicalEventUrls(items) {
  return Object.freeze([...new Set(Array.from(items, eventPrefix))].sort());
}

/**
 * Разбор командной строки: только `--config=<путь>`, `--preview`, `--help`. Любое иное (прежние флаги, позиционные аргументы, одиночные дефисы) — `unknown_flag` без имени и значения;
 * проверяются ВСЕ токены, поэтому `--help` рядом с неизвестным аргументом не скрывает отказа. Дубль — `duplicate_flag`; значение у переключателя и пустой `--config` — отказ.
 * Возвращает `{ help, preview, config }` (`config` — путь либо `undefined`); файл здесь не читается.
 */
export function parseCli(argv) {
  if (!Array.isArray(argv) || argv.some((arg) => typeof arg !== 'string')) throw new TypeError('argv должен быть массивом строк');
  if (argv.length > 512) refuse('invalid_value');
  const out = { help: false, preview: false, config: undefined };
  for (const arg of argv) {
    const match = /^--([a-z-]+)(?:=([\s\S]*))?$/.exec(arg);
    const name = match === null ? undefined : match[1], value = match === null ? undefined : match[2];
    const known = name === 'config' || CLI_SWITCHES.has(name);
    if (arg.length > 4096) refuse('invalid_value', known ? name : undefined);
    if (!known) refuse('unknown_flag');
    if (name === 'config') {
      if (out.config !== undefined) refuse('duplicate_flag', name);
      if (value === undefined || value === '') refuse('missing_value', name);
      if (value.includes('\0')) refuse('invalid_value', name);
      out.config = value;
    } else {
      if (value !== undefined) refuse('invalid_value', name);
      if (out[name]) refuse('duplicate_flag', name);
      out[name] = true;
    }
  }
  return out;
}
