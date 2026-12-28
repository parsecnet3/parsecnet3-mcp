// Разбор запуска и вычисление выбора.
// Экспорты: parseLaunch, compilePolicy.
// Потребляет: KernelConfig, LaunchResult, StartEnv, ConfigReader, CaReader, FrozenSelection, Registry, Revision (contracts/kernel.d.mts); limits.ts (BUDGET_SPECS — таблица бюджетов), revision.ts;
// ../registry.ts (только вызов l0Accepted(registry), через config-policy.ts); errors.ts (LaunchRefusal). Вспомогательные файлы: config-flags, config-rules, config-schema, config-endpoint,
// config-policy, config-help (тексты справки и отказов, пригодность запуска и пин — для bootstrap интегратора).
// parseLaunch не читает окружение процесса (env — аргумент), файл — только через внедряемые читатели (настройки и PEM), сеть не использует. Отказ — LaunchRefusal (код и имя флага или ключа,
// без значения) → код выхода 2.
// Единственный источник настроек — JSON-файл `--config`; командная строка — только `--config`, `--preview`, `--help`, слияния нет. Без `--config` сервер стартует с пустым выбором и без сети
// (файл по умолчанию не ищется). Предпросмотр НИКОГДА не получает логин и пароль: только статус `present|absent`; рабочую пару получает только запуск serve.

import type { Budgets, CaReader, ConfigReader, Credentials, FrozenSelection, KernelConfig, LaunchResult, Registry, Revision, StartEnv } from '../../contracts/kernel.d.mts';
import { REVISION } from './revision.ts';
import { CATALOG, budgetFlags, defaultBudgets, parseCli, refuse } from './config-flags.ts';
import type { CliOptions } from './config-flags.ts';
import { endpointRefusal, parseEndpoint } from './config-endpoint.ts';
import { compileSelection } from './config-policy.ts';
import { parseConfigObject } from './config-schema.ts';
import type { ConfigSettings, SettingsBudgets } from './config-schema.ts';
import { overTotalRefLimit } from './shared.ts';
// Достижимость: тексты справки, отказов и предупреждений (config-help) читает bootstrap интегратора напрямую; импорт без привязок, побочных эффектов нет.
import './config-help.ts';

/** `KernelConfig` в сборке: без `readonly` (поля добавляются по режиму), затем замораживается. */
type MutableConfig = { -readonly [K in keyof KernelConfig]: KernelConfig[K] };

const tlsDisabled = (env: StartEnv): boolean => Object.keys(env).some((key) => key.toUpperCase() === 'NODE_TLS_REJECT_UNAUTHORIZED' && env[key] === '0');

async function readSettings(path: string | undefined, readConfig: ConfigReader): Promise<ConfigSettings> {
  if (path === undefined) return {};
  if (typeof readConfig !== 'function') throw new TypeError('читатель --config не передан');
  return parseConfigObject(await readConfig(path));
}

function mergeBudgets(file: SettingsBudgets | undefined): Budgets {
  const budgets = defaultBudgets();
  // `as`: ключ — строка таблицы, значение файла уже проверено по её диапазону (`validBudget`); запись по объединению ключей тип не выразит.
  for (const flag of budgetFlags()) if (file?.[flag] !== undefined) (budgets as { [key: string]: unknown })[flag] = file[flag];
  const over = overTotalRefLimit(budgets);
  if (over !== undefined) refuse('config_invalid_value', over);
  return Object.freeze(budgets);
}

/**
 * Пара логин/пароль: оба ключа вместе либо ни одного. Значения не перечисляются (JSON.stringify, расширение объекта, console и util.inspect их не показывают): читают их только
 * потребители по имени свойства (сеанс и защита от отражения).
 */
function credentialsOf(file: ConfigSettings): Credentials {
  const { username, password } = file;
  if ((username === undefined) !== (password === undefined)) refuse('credentials_required', username === undefined ? 'username' : 'password');
  if (username === undefined) return null;
  // `as`: оба свойства определяются ниже; `password` задан вместе с `username` (проверено выше), значения — строки.
  return Object.freeze(Object.defineProperties({}, { username: { value: username, enumerable: false }, password: { value: password, enumerable: false } }) as { username: string; password: string });
}

function assertConnection(endpoint: string | undefined, insecure: boolean, remote: boolean, env: StartEnv): void {
  const refusal = endpointRefusal(endpoint, insecure, remote);
  if (refusal !== null) refuse(refusal.code, refusal.flag);
  // `!`: адрес разобран при проверке выше (`endpointRefusal` отказывает при `null`).
  if (endpoint !== undefined && parseEndpoint(endpoint)!.scheme === 'https' && tlsDisabled(env)) refuse('tls_verification_disabled');
}

/** Файл PEM допустим только для HTTPS-адреса: иначе отказ ДО обращения к файлу. Читается один раз на запуск, включая предпросмотр. */
async function readTrust(cli: CliOptions, file: ConfigSettings, readCa: CaReader | undefined): Promise<readonly string[] | undefined> {
  const path = file['tls-ca-file'];
  if (path === undefined) return undefined;
  // `!`: адрес разобран при проверке подключения (`assertConnection`: недопустимый адрес — отказ раньше).
  if (file.endpoint === undefined || parseEndpoint(file.endpoint)!.scheme !== 'https') refuse('flag_conflict', 'tls-ca-file');
  if (typeof readCa !== 'function') throw new TypeError('читатель tls-ca-file не передан');
  return Object.freeze([...await readCa(cli.config!, path)]);   // `!`: ключ `tls-ca-file` приходит только из файла `--config`
}

function buildConfig(file: ConfigSettings, preview: boolean, credentials: Credentials, tlsCa: readonly string[] | undefined): KernelConfig {
  const insecure = file['allow-insecure-http'] === true, remote = file['allow-remote-http'] === true;
  const config: MutableConfig = {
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
  // `as`: ключи и значения одной проверенной схемы (`ConfigSettings` и `KernelConfig` совпадают по этим четырём ключам); запись по объединению ключей тип не выразит.
  for (const key of ['local', 'domain', 'expect-selection', 'previous-selection'] as const) if (file[key] !== undefined) (config as { [key: string]: unknown })[key] = file[key];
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
export async function parseLaunch(argv: readonly string[], env: StartEnv, readConfig: ConfigReader, readCa?: CaReader): Promise<LaunchResult> {
  const cli = parseCli(argv);
  if (cli.help) return Object.freeze({ mode: 'help', config: null });
  const file = await readSettings(cli.config, readConfig);
  assertConnection(file.endpoint, file['allow-insecure-http'] === true, file['allow-remote-http'] === true, env ?? {});
  const credentials = credentialsOf(file);
  const config = buildConfig(file, cli.preview, credentials, await readTrust(cli, file, readCa));
  return Object.freeze({ mode: cli.preview ? 'preview' : 'serve', config });
}

export function compilePolicy(config: KernelConfig, registry: Registry, revision: Revision = REVISION): FrozenSelection {
  if (!Array.isArray(registry)) throw new TypeError('registry должен быть массивом записей');
  return compileSelection(config, registry, revision);
}
