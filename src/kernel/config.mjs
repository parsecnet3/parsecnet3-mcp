// Разбор запуска и вычисление выбора.
// Экспорты: parseLaunch, compilePolicy.
// Потребляет: KernelConfig, LaunchResult, StartEnv, ConfigReader, CaReader, FrozenSelection, Registry, Revision (contracts/kernel.d.mts); limits.mjs (BUDGET_SPECS — таблица бюджетов), revision.mjs;
// ../registry.mjs (только вызов l0Accepted(registry), через config-policy.mjs); errors.mjs (LaunchRefusal). Вспомогательные файлы: config-flags, config-rules, config-schema, config-endpoint,
// config-policy, config-help (тексты справки и отказов, пригодность запуска и пин — для bootstrap интегратора).
// parseLaunch не читает окружение процесса (env — аргумент), файл — только через внедряемые читатели (настройки и PEM), сеть не использует. Отказ — LaunchRefusal (код и имя флага или ключа,
// без значения) → код выхода 2.
// Единственный источник настроек — JSON-файл `--config`; командная строка — только `--config`, `--preview`, `--help`, слияния нет. Без `--config` сервер стартует с пустым выбором и без сети
// (файл по умолчанию не ищется). Предпросмотр НИКОГДА не получает логин и пароль: только статус `present|absent`; рабочую пару получает только запуск serve.

import { REVISION } from './revision.mjs';
import { CATALOG, budgetFlags, defaultBudgets, parseCli, refuse } from './config-flags.mjs';
import { endpointRefusal, parseEndpoint } from './config-endpoint.mjs';
import { compileSelection } from './config-policy.mjs';
import { parseConfigObject } from './config-schema.mjs';
import { overTotalRefLimit } from './shared.mjs';
// Достижимость: тексты справки, отказов и предупреждений (config-help) читает bootstrap интегратора напрямую; импорт без привязок, побочных эффектов нет.
import './config-help.mjs';

const tlsDisabled = (env) => Object.keys(env).some((key) => key.toUpperCase() === 'NODE_TLS_REJECT_UNAUTHORIZED' && env[key] === '0');

async function readSettings(path, readConfig) {
  if (path === undefined) return {};
  if (typeof readConfig !== 'function') throw new TypeError('читатель --config не передан');
  return parseConfigObject(await readConfig(path));
}

function mergeBudgets(file) {
  const budgets = defaultBudgets();
  for (const flag of budgetFlags()) if (file?.[flag] !== undefined) budgets[flag] = file[flag];
  const over = overTotalRefLimit(budgets);
  if (over !== undefined) refuse('config_invalid_value', over);
  return Object.freeze(budgets);
}

/**
 * Пара логин/пароль: оба ключа вместе либо ни одного. Значения не перечисляются (JSON.stringify, расширение объекта, console и util.inspect их не показывают): читают их только
 * потребители по имени свойства (сеанс и защита от отражения).
 */
function credentialsOf(file) {
  const { username, password } = file;
  if ((username === undefined) !== (password === undefined)) refuse('credentials_required', username === undefined ? 'username' : 'password');
  if (username === undefined) return null;
  return Object.freeze(Object.defineProperties({}, { username: { value: username, enumerable: false }, password: { value: password, enumerable: false } }));
}

function assertConnection(endpoint, insecure, remote, env) {
  const refusal = endpointRefusal(endpoint, insecure, remote);
  if (refusal !== null) refuse(refusal.code, refusal.flag);
  if (endpoint !== undefined && parseEndpoint(endpoint).scheme === 'https' && tlsDisabled(env)) refuse('tls_verification_disabled');
}

/** Файл PEM допустим только для HTTPS-адреса: иначе отказ ДО обращения к файлу. Читается один раз на запуск, включая предпросмотр. */
async function readTrust(cli, file, readCa) {
  const path = file['tls-ca-file'];
  if (path === undefined) return undefined;
  if (file.endpoint === undefined || parseEndpoint(file.endpoint).scheme !== 'https') refuse('flag_conflict', 'tls-ca-file');
  if (typeof readCa !== 'function') throw new TypeError('читатель tls-ca-file не передан');
  return Object.freeze([...await readCa(cli.config, path)]);
}

function buildConfig(file, preview, credentials, tlsCa) {
  const insecure = file['allow-insecure-http'] === true, remote = file['allow-remote-http'] === true;
  const config = {
    catalog: CATALOG,
    'allow-rule': file['allow-rule'] ?? Object.freeze([]),
    'deny-rule': file['deny-rule'] ?? Object.freeze([]),
    ...(file['event-url-allow'] === undefined ? {} : { 'event-url-allow': file['event-url-allow'] }),
    'internal-session': file['internal-session'] ?? 'deny',
    soap: file.soap ?? '1.1',
    'allow-insecure-http': insecure,
    'allow-remote-http': remote,
    'service-messages': file['service-messages'] ?? 'show',
    'credential-reflection': file['credential-reflection'] ?? 'exact',
    budgets: mergeBudgets(file.budgets),
  };
  for (const key of ['local', 'domain', 'expect-selection', 'previous-selection']) if (file[key] !== undefined) config[key] = file[key];
  if (preview) {
    // Предпросмотр показывает политику, а не адрес и не пару: статус реквизитов и схема соединения (адрес и PEM в нём не хранятся).
    const target = file.endpoint === undefined ? null : parseEndpoint(file.endpoint);
    config.credentialsStatus = credentials === null ? 'absent' : 'present';
    config.endpointInfo = Object.freeze({ scheme: target === null ? 'absent' : target.scheme, loopback: target?.loopback === true });
  } else {
    if (file.endpoint !== undefined) config.endpoint = file.endpoint;
    config.credentials = credentials;
    if (tlsCa !== undefined) config.tlsCa = tlsCa;
  }
  return Object.freeze(config);
}

/**
 * Режим и настройки запуска. `readConfig(path)` — читатель JSON (по умолчанию `readConfigFile`), `readCa(configPath, caPath)` — читатель PEM для ключа `tls-ca-file`
 * (путь относительно каталога файла настроек); оба внедряются, чтобы ядро не обращалось к файловой системе.
 */
export async function parseLaunch(argv, env, readConfig, readCa) {
  const cli = parseCli(argv);
  if (cli.help) return Object.freeze({ mode: 'help', config: null });
  const file = await readSettings(cli.config, readConfig);
  assertConnection(file.endpoint, file['allow-insecure-http'] === true, file['allow-remote-http'] === true, env ?? {});
  const credentials = credentialsOf(file);
  const config = buildConfig(file, cli.preview, credentials, await readTrust(cli, file, readCa));
  return Object.freeze({ mode: cli.preview ? 'preview' : 'serve', config });
}

export function compilePolicy(config, registry, revision = REVISION) {
  if (!Array.isArray(registry)) throw new TypeError('registry должен быть массивом записей');
  return compileSelection(config, registry, revision);
}
