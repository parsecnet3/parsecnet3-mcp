// Вспомогательный файл модуля config: справка `--help`, сообщения отказов запуска, предупреждения запуска.
// Экспорты: helpText, describeRefusal, launchWarnings, httpWarnings, EXIT_CODES.
// Потребляет: config-flags.ts (таблица бюджетов из limits.ts, имена флагов и ключей), config-endpoint.ts, errors.ts (тип LaunchRefusal). Печатает и завершает процесс bootstrap (интегратор): здесь только тексты.
// Сообщение отказа = имя флага или ключа + причина + подсказка из ФИКСИРОВАННОГО словаря по коду (и, где причина зависит от ключа, по паре «код + ключ»); значение, адрес, пути и содержимое
// файлов в текст не попадают. Настройки — ключи файла JSON: имя известного ключа показывается как «ключ имя», бюджет — «ключ budgets.имя», флаги командной строки — «флаг --имя».

import type { BudgetSpec, FrozenSelection, KernelConfig, LaunchRefusalCode } from '../../contracts/kernel.d.mts';
import { budgetSpecs, displayName, isKnownName } from './config-flags.ts';
import { parseEndpoint } from './config-endpoint.ts';

/** Фиксированная пара текстов: причина и подсказка. */
type Message = readonly [reason: string, hint: string];
/** Отказ как его видит описание: поля необязательны и не доверенные (по ним проверяется тип). */
type RefusalLike = { readonly code?: unknown; readonly flag?: unknown; readonly hint?: unknown };

export const EXIT_CODES = Object.freeze({ ok: 0, internal: 1, config: 2, stdio: 4 });

// Запись по каждому коду отказа обязательна: тип словаря — `Record` по закрытому списку кодов.
const REASONS = Object.freeze<Record<LaunchRefusalCode, Message>>({
  unknown_flag: ['неизвестный флаг или позиционный аргумент', 'в командной строке допустимы только --config=<путь>, --preview и --help; все прочие настройки — ключи файла JSON (список — в справке); значение не показывается'],
  duplicate_flag: ['флаг указан несколько раз', 'каждый из флагов --config, --preview и --help указывается один раз'],
  missing_value: ['нет значения', 'используйте --config=<путь к файлу настроек>'],
  invalid_value: ['недопустимое значение или вне диапазона', 'допустимые значения и диапазоны — в --help'],
  event_url_invalid: ['недопустимый префикс списка подписки', 'проверьте форму элемента event-url-allow; значение не показывается'],
  flag_conflict: ['настройки противоречат друг другу', 'согласуйте ключи endpoint, allow-insecure-http, allow-remote-http и tls-ca-file; допустимые сочетания — в --help'],
  config_unreadable: ['файл настроек недоступен или не обычный локальный файл', 'укажите путь к обычному локальному файлу; UNC и устройства не принимаются'],
  config_too_large: ['файл настроек больше 1 МиБ', 'сократите файл'],
  config_invalid_encoding: ['файл настроек не в строгом UTF-8', 'сохраните как UTF-8'],
  config_invalid_json: ['файл настроек не является допустимым JSON-объектом', 'проверьте синтаксис'],
  config_duplicate_key: ['в файле настроек повторяется ключ', 'оставьте один (повтор считается и по эквивалентной записи с escape, на любом уровне)'],
  config_unknown_key: ['в файле настроек неизвестный ключ', 'допустимые ключи — в --help; бюджеты задаются только в объекте budgets'],
  config_secret_key: ['в файле настроек ключ с именем секрета, которого нет в схеме', 'логин и пароль задаются ключами username и password; других секретных ключей нет'],
  config_invalid_value: ['недопустимое значение ключа файла настроек', 'допустимые значения и диапазоны — в --help; числа записываются числами JSON'],
  credentials_required: ['для выбранных операций нужны реквизиты оператора', 'укажите оба ключа username и password в файле настроек (файл храните вне репозиториев)'],
  unexpected_credentials: ['реквизиты не нужны выбранным операциям', 'уберите ключи username и password из файла (или выберите операции, которым они нужны)'],
  endpoint_required: ['для выбранных операций нужен адрес службы', 'укажите ключ endpoint'],
  invalid_endpoint: ['адрес службы недопустим', 'нужен https://хост[:порт]/путь/Файл.asmx без query и учётных данных'],
  tls_verification_disabled: ['проверка сертификата TLS отключена окружением', 'уберите NODE_TLS_REJECT_UNAUTHORIZED=0; свой CA задаётся ключом tls-ca-file или переменной NODE_EXTRA_CA_CERTS'],
  insecure_http_denied: ['адрес HTTP без явного разрешения', 'используйте HTTPS или задайте "allow-insecure-http": true (только для 127.0.0.1 и [::1])'],
  remote_http_denied: ['удалённый HTTP без второго разрешения', 'нужны оба ключа allow-insecure-http и allow-remote-http; реквизиты и квитанции могут быть раскрыты или подменены'],
  missing_adapter: ['явно названная операция не реализована', 'проверьте --preview; широкий выбор показывает остаток, явное имя — отказ'],
  blocked_dependency: ['явно названная операция заблокирована зависимостью (нет принятого L0: миграции операторских сеансов)', 'выберите другие операции; --preview показывает блокировку отдельно от отсутствия кода'],
  pin_required: ['широкий выбор требует подтверждения', 'получите хеш из --preview и укажите его в ключе expect-selection'],
  pin_mismatch: ['хеш выбора не совпал с ключом expect-selection', 'изменились каталог, редакция меток, состав выбора или список префиксов событий (event-url-allow): повторите --preview и подтвердите заново'],
  revision_mismatch: ['каталог не соответствует редакции сборки', 'каталог — 2026.09; ключ catalog можно не указывать'],
});

/** Причины, зависящие от ключа: пара `код/ключ` (значения нет). */
const KEYED = Object.freeze<Record<string, Message>>({
  'config_invalid_value/catalog': ['каталог не соответствует редакции сборки', 'каталог — 2026.09; ключ catalog можно не указывать; это единственное допустимое значение'],
  'flag_conflict/event-url-allow': ['список несовместим с выбором', 'проверьте итоговый выбор: ключ event-url-allow допустим только при выбранном EventsSubscribe'],
  'flag_conflict/tls-ca-file': ['сертификат CA указан без HTTPS-адреса', 'ключ tls-ca-file допустим только вместе с endpoint вида https://…; уберите его или укажите HTTPS-адрес'],
  'config_unreadable/tls-ca-file': ['файл сертификатов CA недоступен или не обычный локальный файл', 'путь — от каталога файла настроек; нужен обычный локальный файл PEM (UNC и устройства не принимаются)'],
  'config_too_large/tls-ca-file': ['файл сертификатов CA больше 1 МиБ', 'оставьте в файле только нужные сертификаты'],
  'config_invalid_value/tls-ca-file': ['файл сертификатов CA не содержит допустимых сертификатов', 'нужны от 1 до 64 блоков CERTIFICATE в формате PEM; закрытые ключи, посторонний текст и повреждённые блоки не допускаются'],
});

/** Отказ по ФОРМЕ пути `tls-ca-file` (hint `path_shape`): отдельно от отказа по содержимому PEM. */
const CA_PATH_SHAPE = Object.freeze<Message>(['недопустимая форма пути к файлу CA', 'допустим относительный путь от каталога файла настроек или полный локальный путь вида C:\\…; буква диска без разделителя, ведущий разделитель без диска, UNC, имена устройств, потоки NTFS, управляющие символы и концевые точка или пробел в именах не поддерживаются']);

/** Варианты фиксированного текста по токену `hint` отказа (значений нет). */
const INTERNAL_SESSION_ALLOW = Object.freeze<Message>(['реквизиты не используются: внутренний сеанс не разрешён, а выбранным операциям он нужен', 'задайте в файле настроек "internal-session": "allow" (вместо deny, если он указан) вместе с парой username и password либо уберите эту пару']);

/**
 * Начало сообщения отказа запуска: `Ошибка запуска [код]` — документы и операторы ссылаются на код. Код печатается только из закрытого словаря REASONS (те же имена, что
 * LAUNCH_REFUSAL_CODES); любой иной код (в том числе чужая строка) заменяется фиксированным `launch_refused`.
 */
const launchPrefix = (code: string | null | undefined): string => `Ошибка запуска [${code ?? 'launch_refused'}]`;

/** Единая проверка СОБСТВЕННОГО ключа словаря REASONS: имена свойств прототипа (`constructor`, `__proto__`, `toString`…) кодом не считаются → `null`. */
// `as`: собственное свойство словаря REASONS — это один из закрытых кодов отказа (словарь — `Record<LaunchRefusalCode, …>`).
const ownCode = (code: unknown): LaunchRefusalCode | null => (typeof code === 'string' && Object.hasOwn(REASONS, code) ? code as LaunchRefusalCode : null);

/** Фиксированное сообщение по отказу запуска: `Ошибка запуска [код]: ключ имя: причина. Подсказка: …` (без значения). */
export function describeRefusal(refusal: RefusalLike | null | undefined): string {
  const code = ownCode(refusal?.code);
  const known = typeof refusal?.flag === 'string' && isKnownName(refusal.flag);
  // `!`: код (`code !== null`) и известное имя (`known`) бывают только у переданного отказа; без него `refusal?.…` даёт `undefined`, и условия ложны до чтения.
  const keyed = code === 'config_invalid_value' && refusal!.flag === 'tls-ca-file' && refusal!.hint === 'path_shape' ? CA_PATH_SHAPE
    : code !== null && known && refusal!.hint !== 'value_shape' ? KEYED[`${code}/${refusal!.flag}`] : undefined;
  const [reason, hint] = keyed ?? (code === 'unexpected_credentials' && refusal!.hint === 'internal_session_allow'
    ? INTERNAL_SESSION_ALLOW
    : code === null ? ['запуск отклонён', 'см. --help'] as const : REASONS[code]);
  // Имя — только из allowlist известных флагов и ключей (значение, пришедшее извне, в текст не попадает).
  // `as`: `known` — это `typeof flag === 'string'` и известное имя.
  return `${launchPrefix(code)}: ${known ? `${displayName(refusal!.flag as string)}: ` : ''}${reason}. Подсказка: ${hint}.`;
}

const UNITS: Readonly<Record<BudgetSpec['unit'], string>> = Object.freeze({ per_minute: 'в минуту', ms: 'мс', bytes: 'байт', count: 'шт.', s: 'с' });
const budgetLine = (spec: BudgetSpec): string => {
  if (spec.default === undefined) return `  budgets.${spec.flag}: N   не задан; диапазон 1..budgets.max-refs (${UNITS[spec.unit]})`;
  const defaults = Array.isArray(spec.default) ? `[${spec.default.join(',')}]` : spec.default;
  const range = spec.flag === 'timeout-ms' ? `каждое ${spec.min}..${spec.max}` : `${spec.min}..${spec.max}`;
  return `  budgets.${spec.flag}: ${spec.flag === 'timeout-ms' ? '[вход,метод,закрытие]' : 'N'}   по умолчанию ${defaults}; диапазон ${range} (${UNITS[spec.unit]})`;
};

/** Текст `--help` (без файла и без сети): три флага, ключи файла, диапазоны бюджетов из единой таблицы, коды выхода. */
export function helpText() {
  return [
    'ParsecNET 3 MCP (каталог 2026.09). Запуск: node src/server.ts [--config=ФАЙЛ.json] [--preview] | --help',
    'Командная строка: --config=ПУТЬ (файл настроек), --preview (без сети и без реквизитов), --help. Все прочие настройки — ключи JSON-файла; прежние флаги отклоняются.',
    'Без --config сервер стартует с пустым выбором и без сети: файл по умолчанию не ищется.',
    'Файл настроек: ≤ 1 МиБ, строгий UTF-8, объект JSON без дублей ключей (в том числе записанных через escape); закрытая схема — неизвестные ключи отклоняются.',
    '  Условие запуска хоста: файл лежит на локальном томе в доверенном каталоге (без ссылок и точек повторного разбора в родительских каталогах) — MCP это на Windows проверить не может.',
    '  Файл содержит пароль: храните его вне репозиториев (например, %APPDATA%\\ParsecNET-MCP\\), доступ — только владельцу и учётной записи хоста; меняйте файл целиком.',
    'Ключи файла:',
    '  Выбор: "allow-rule": [ПРАВИЛО…], "deny-rule": [ПРАВИЛО…] (вычитается первым; до 512 правил), "local": "matrix_status", "internal-session": "allow"|"deny"',
    '    Правило: all либо оси через ; — name:, domain:, risk:, data: (значения через запятую; data — по любой метке).',
    '  Служба: "endpoint": "https://хост/путь/Файл.asmx", "domain": "ДОМЕН", "soap": "1.1"|"1.2", "allow-insecure-http": true (127.0.0.1, [::1]), "allow-remote-http": true (с предыдущим)',
    '  Реквизиты: "username" и "password" — вместе (1…1024 символов, без управляющих); значения нигде не выводятся',
    '  Сертификат: "tls-ca-file": "путь к PEM" (1…64 сертификата; путь относительный — от каталога файла настроек) — доверие своему CA только для HTTPS-адреса; проверка сертификата не отключается',
    '  Подписка: "event-url-allow": [ПРЕФИКС…] (непустой массив)',
    '  Вывод: "service-messages": "show"|"hide", "credential-reflection": "exact"|"substring"|"off"',
    '  Подтверждение: "expect-selection": "<sha256 из --preview>", "previous-selection": [имена], "catalog": "2026.09" (необязателен)',
    'Бюджеты — объект "budgets" с числами JSON:',
    ...budgetSpecs().map(budgetLine),
    'Коды выхода: 0 штатно, справка, предпросмотр; 2 ошибка конфигурации; 1 внутренняя ошибка запуска; 4 авария stdio.',
    'Пользовательский CA для HTTPS — ключ tls-ca-file или переменная NODE_EXTRA_CA_CERTS (доверие складывается); проверка сертификата не отключается.',
  ].join('\n');
}

/** Предупреждения об открытом и удалённом HTTP по разобранному адресу `{scheme, loopback}` (без текста адреса): общие для serve и предпросмотра. */
export function httpWarnings(target: { readonly scheme: string; readonly loopback: boolean } | null | undefined): string[] {
  const warnings: string[] = [];
  if (target?.scheme === 'http') {
    warnings.push('HTTP не шифрует запросы и не проверяет подлинность службы.');
    if (!target.loopback) warnings.push('Удалённый HTTP раскрывает реквизиты оператора и допускает подмену квитанций.');
  }
  return warnings;
}

/**
 * Предупреждения запуска (фиксированный текст, без значений и имён из ввода): открытый HTTP, удалённый HTTP и — при переданном `selection` — остаток широкого выбора:
 * числа строк `missing` (нет кода) и `blocked` (заблокированы зависимостью) считаются по `selection.rows` и называются раздельно.
 */
export function launchWarnings(config: Pick<KernelConfig, 'endpoint'>, selection?: Pick<FrozenSelection, 'rows'>): readonly string[] {
  const warnings = httpWarnings(parseEndpoint(config.endpoint));
  const rows = selection?.rows ?? [];
  const missing = rows.filter((row) => row.state === 'missing').length, blocked = rows.filter((row) => row.state === 'blocked').length;
  if (missing > 0) warnings.push(`Выбранный набор шире реализованного: ${missing} операций без кода не опубликованы (см. --preview).`);
  if (blocked > 0) warnings.push(`${blocked} операций заблокированы зависимостью от L0 (операторские сеансы) и не опубликованы (см. --preview).`);
  return Object.freeze(warnings);
}
