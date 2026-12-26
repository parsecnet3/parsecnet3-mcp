// Вспомогательный файл модуля config: закрытая схема JSON-файла `--config` — ЕДИНСТВЕННЫЙ источник настроек.
// Экспорты: parseConfigObject.
// Потребляет: errors.mjs (LaunchRefusal) через config-flags.mjs; config-rules.mjs. Файл читает config-file.mjs, сюда приходит готовый объект (дубли ключей на любом уровне уже отвергнуты).
// Схема закрыта (additionalProperties:false): неизвестные ключи (в том числе корневые имена бюджетов) — `config_unknown_key` БЕЗ имени, прочие имена секретов — `config_secret_key`,
// неверные значения — `config_invalid_value` с именем известного ключа (значение не отражается никогда). Бюджеты — только в объекте `budgets` (`budgets.<имя>`), целые JSON без приведения строк.
// Логин и пароль — ключи `username` и `password` (пара без trim, 1…1024 кодовых единиц UTF-16, корректный Unicode, без управляющих символов); значения нигде не выводятся.

import { CATALOG, budgetSpec, canonicalEventUrls, refuse, validBudget } from './config-flags.mjs';
import { parseRuleSyntax } from './config-rules.mjs';

// Имена секретов, которых в схеме нет: `username`/`password` — ключи схемы и сюда не входят.
const SECRET_NAMES = new Set(['user', 'passwd', 'pwd', 'pass', 'secret', 'client-secret', 'token', 'access-token', 'api-key', 'apikey', 'credentials', 'authorization', 'auth']);
const CHOICES = Object.freeze({
  local: ['matrix_status'], 'internal-session': ['allow', 'deny'], soap: ['1.1', '1.2'],
  'service-messages': ['show', 'hide'], 'credential-reflection': ['exact', 'substring', 'off'],
});
const BOOLEAN_KEYS = new Set(['allow-insecure-http', 'allow-remote-http']);
const MAX_PREVIOUS_ROWS = 4096;
const MAX_RULES = 512;
const invalid = (key) => refuse('config_invalid_value', key);
const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const isString = (value, max) => typeof value === 'string' && value.length <= max && value.isWellFormed();

function ruleList(key, value) {
  if (!Array.isArray(value) || value.length > MAX_RULES || !value.every((rule) => typeof rule === 'string' && parseRuleSyntax(rule) !== null)) invalid(key);
  return Object.freeze([...value]);
}

function previousSelection(value) {
  // только строки по шаблону имён WSDL (объекты прежнего формата `{name, contract}` отвергаются): непроверенная строка файла дальше не идёт; повтор имени запрещён
  const name = (item) => typeof item === 'string' && /^[A-Za-z0-9_]{1,128}$/.test(item);
  if (!Array.isArray(value) || value.length > MAX_PREVIOUS_ROWS || !value.every(name) || new Set(value).size !== value.length) invalid('previous-selection');
  return Object.freeze([...value]);
}

function budgets(value) {
  if (!isObject(value)) invalid('budgets');
  const out = {};
  for (const [flag, number] of Object.entries(value)) {
    if (budgetSpec(flag) === undefined) refuse('config_unknown_key');
    if (!validBudget(flag, number)) invalid(flag);
    out[flag] = Array.isArray(number) ? Object.freeze([...number]) : number;
  }
  return out;
}

/** Строка настройки по ключу: перечисления, домен (пустая строка допустима и отличается от отсутствия), пин, адрес (длина; форму проверяет проверка соединения), логин и пароль, путь CA. */
function stringValue(key, value) {
  if (key in CHOICES) return typeof value === 'string' && CHOICES[key].includes(value) ? value : invalid(key);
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
export function parseConfigObject(object) {
  if (!isObject(object)) invalid('config');
  const out = {};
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
  return out;
}
