// Вспомогательный файл модуля config: закрытая схема JSON-файла `--config` — ЕДИНСТВЕННЫЙ источник настроек.
// Экспорты: parseConfigObject.
// Потребляет: errors.ts (LaunchRefusal) через config-flags.ts; config-rules.ts. Файл читает config-file.ts, сюда приходит готовый объект (дубли ключей на любом уровне уже отвергнуты).
// Схема закрыта (additionalProperties:false): неизвестные ключи (в том числе корневые имена бюджетов) — `config_unknown_key` БЕЗ имени, прочие имена секретов — `config_secret_key`,
// неверные значения — `config_invalid_value` с именем известного ключа (значение не отражается никогда). Бюджеты — только в объекте `budgets` (`budgets.<имя>`), целые JSON без приведения строк.
// Логин и пароль — ключи `username` и `password` (пара без trim, 1…1024 кодовых единиц UTF-16, корректный Unicode, без управляющих символов); значения нигде не выводятся.

import type { BudgetKey, Budgets, JsonObject, SoapVersion } from '../../contracts/kernel.d.mts';
import { CATALOG, budgetSpec, canonicalEventUrls, refuse, validBudget } from './config-flags.ts';
import { parseRuleSyntax } from './config-rules.ts';

/** Проверенные бюджеты файла: только присутствующие ключи, значения — по строке таблицы. */
export type SettingsBudgets = { readonly [K in BudgetKey]?: Budgets[K] };
/** Проверенные значения файла настроек: простой объект с теми же ключами, что у схемы (только присутствующие); списки и бюджеты заморожены. */
export interface ConfigSettings {
  readonly catalog?: typeof CATALOG;
  readonly 'allow-rule'?: readonly string[];
  readonly 'deny-rule'?: readonly string[];
  readonly 'event-url-allow'?: readonly [string, ...string[]];
  readonly local?: 'matrix_status';
  readonly 'internal-session'?: 'allow' | 'deny';
  readonly endpoint?: string;
  readonly domain?: string;
  readonly soap?: SoapVersion;
  readonly 'allow-insecure-http'?: boolean;
  readonly 'allow-remote-http'?: boolean;
  readonly 'service-messages'?: 'show' | 'hide';
  readonly 'credential-reflection'?: 'exact' | 'substring' | 'off';
  readonly 'expect-selection'?: string;
  readonly 'previous-selection'?: readonly string[];
  readonly username?: string;
  readonly password?: string;
  readonly 'tls-ca-file'?: string;
  readonly budgets?: SettingsBudgets;
}

// Имена секретов, которых в схеме нет: `username`/`password` — ключи схемы и сюда не входят.
const SECRET_NAMES = new Set(['user', 'passwd', 'pwd', 'pass', 'secret', 'client-secret', 'token', 'access-token', 'api-key', 'apikey', 'credentials', 'authorization', 'auth']);
const CHOICES: Readonly<Record<string, readonly string[]>> = Object.freeze({
  local: ['matrix_status'], 'internal-session': ['allow', 'deny'], soap: ['1.1', '1.2'],
  'service-messages': ['show', 'hide'], 'credential-reflection': ['exact', 'substring', 'off'],
});
const BOOLEAN_KEYS = new Set(['allow-insecure-http', 'allow-remote-http']);
const MAX_PREVIOUS_ROWS = 4096;
const MAX_RULES = 512;
// Явная подпись `never`: по ней вызовы отказа сужают типы после проверки.
const invalid: (key: string) => never = (key) => refuse('config_invalid_value', key);
const isObject = (value: unknown): value is { readonly [key: string]: unknown } => value !== null && typeof value === 'object' && !Array.isArray(value);
const isString = (value: unknown, max: number): value is string => typeof value === 'string' && value.length <= max && value.isWellFormed();

function ruleList(key: string, value: unknown): readonly string[] {
  if (!Array.isArray(value) || value.length > MAX_RULES || !value.every((rule) => typeof rule === 'string' && parseRuleSyntax(rule) !== null)) invalid(key);
  return Object.freeze([...value]);
}

function previousSelection(value: unknown): readonly string[] {
  // только строки по шаблону имён WSDL (объекты прежнего формата `{name, contract}` отвергаются): непроверенная строка файла дальше не идёт; повтор имени запрещён
  const name = (item: unknown): boolean => typeof item === 'string' && /^[A-Za-z0-9_]{1,128}$/.test(item);
  if (!Array.isArray(value) || value.length > MAX_PREVIOUS_ROWS || !value.every(name) || new Set(value).size !== value.length) invalid('previous-selection');
  return Object.freeze([...value]);
}

function budgets(value: unknown): SettingsBudgets {
  if (!isObject(value)) invalid('budgets');
  const out: { [flag: string]: unknown } = {};
  for (const [flag, number] of Object.entries(value)) {
    if (budgetSpec(flag) === undefined) refuse('config_unknown_key');
    if (!validBudget(flag, number)) invalid(flag);
    out[flag] = Array.isArray(number) ? Object.freeze([...number]) : number;
  }
  return out as SettingsBudgets;   // `as`: имя — строка таблицы (`budgetSpec`), значение проверено `validBudget` по её диапазону
}

/** Строка настройки по ключу: перечисления, домен (пустая строка допустима и отличается от отсутствия), пин, адрес (длина; форму проверяет проверка соединения), логин и пароль, путь CA. */
function stringValue(key: string, value: unknown): string {
  if (key in CHOICES) return typeof value === 'string' && CHOICES[key]!.includes(value) ? value : invalid(key);   // `!`: ключ есть (`in`)
  switch (key) {
    case 'expect-selection': return typeof value === 'string' && /^[a-f0-9]{64}$/.test(value) ? value : invalid(key);
    case 'domain': return isString(value, 256) && !/[\u0000-\u001f\u007f]/.test(value) ? value : invalid(key);
    case 'endpoint': return isString(value, 512) && value.length > 0 ? value : invalid(key);
    // без trim; управляющие символы (в том числе TAB/LF/CR, DEL и C1) и нехарактеры не допускаются
    case 'username': case 'password': return isString(value, 1024) && value.length > 0 && !/[\p{Cc}\ufffe\uffff]/u.test(value) ? value : invalid(key);
    // признак value_shape отличает неверную ФОРМУ значения ключа от неверного содержимого файла сертификатов (тот же код и ключ, другой текст подсказки)
    case 'tls-ca-file': return isString(value, 4096) && value.length > 0 && !value.includes('\0') ? value : refuse('config_invalid_value', key, 'value_shape');
    default: return invalid(key);
  }
}

const STRING_KEYS = new Set([...Object.keys(CHOICES), 'expect-selection', 'domain', 'endpoint', 'username', 'password', 'tls-ca-file']);

/** Проверенные значения файла: простой объект с теми же ключами, что у схемы (только присутствующие); списки и бюджеты заморожены. */
export function parseConfigObject(object: JsonObject): ConfigSettings {
  if (!isObject(object)) invalid('config');
  const out: { [key: string]: unknown } = {};
  for (const [key, value] of Object.entries(object)) {
    if (key === 'catalog') { if (value !== CATALOG) invalid(key); out[key] = value; }
    else if (key === 'allow-rule' || key === 'deny-rule') out[key] = ruleList(key, value);
    else if (key === 'event-url-allow') {
      if (!Array.isArray(value) || !value.length) invalid(key);
      out[key] = canonicalEventUrls(value);
    }
    else if (STRING_KEYS.has(key)) out[key] = stringValue(key, value);
    else if (BOOLEAN_KEYS.has(key)) { if (typeof value !== 'boolean') invalid(key); out[key] = value; }
    else if (key === 'previous-selection') out[key] = previousSelection(value);
    else if (key === 'budgets') out[key] = budgets(value);
    else if (SECRET_NAMES.has(key.toLowerCase())) refuse('config_secret_key');
    else refuse('config_unknown_key');
  }
  // `as`: каждая ветвь выше кладёт под ключ значение ровно того вида, что описан в ConfigSettings (проверено вызовами выше); `event-url-allow` непуст (пустой массив отвергнут проверкой до `canonicalEventUrls`).
  return out as ConfigSettings;
}
