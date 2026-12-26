// Ошибки ядра, фиксированный словарь сообщений, перевод ошибки в результат инструмента.
// Экспорты: KernelError, TransportFailure, LaunchRefusal, LAUNCH_REFUSAL_CODES, toToolFailure.
// Потребляет: KernelErrorInit, KernelReason, LaunchRefusalCode, ToolResult, Failure (contracts/kernel.d.mts); имена пределов из shared.mjs.
// Сообщения берутся ТОЛЬКО из словаря ниже: значения запроса, ответа службы, ключи, адреса и исключения чужих модулей в текст не попадают.
// LaunchRefusal и LAUNCH_REFUSAL_CODES — неизменная часть базового слоя ошибок (бросают parseLaunch, readConfigFile, compilePolicy; bootstrap переводит их в код выхода 2).

import { REF_LIMIT_NAMES } from './shared.mjs';

const PHASES = Object.freeze(['validate', 'resolve', 'open', 'method', 'close', 'deliver']);
const CLOSE_STATES = Object.freeze(['not_attempted', 'closed', 'unconfirmed']);
const OUTCOMES = Object.freeze(['not_sent', 'rejected', 'unknown', 'executed_unreadable']);

/** Фиксированный словарь сообщений по коду (русский текст; без подстановок). */
const MESSAGES = Object.freeze({
  invalid_arguments: 'Недопустимые аргументы инструмента.',
  destination_not_allowed: 'Адрес назначения подписки не разрешён настройкой экземпляра.',
  internal_session_denied: 'Внутренний сеанс недоступен: он отключён настройкой экземпляра (разрешается ключом internal-session=allow вместе с парой username и password в файле настроек) либо служба отказала во входе.',
  ref_invalid: 'Ссылка недействительна: неизвестна, другого вида или закрыта.',
  ref_expired: 'Срок действия ссылки истёк; локальный срок не означает закрытия ресурса на службе.',
  ref_unconfirmed: 'Ссылка ещё не подтверждена и не может быть использована.',
  cursor_invalid: 'Курсор недействителен для этого инструмента.',
  cursor_expired: 'Продолжение недоступно: срок снимка истёк. При этой попытке новый запрос к службе не отправлялся; исход предыдущего вызова не меняется.',
  busy: 'Предыдущий вызов ещё выполняется; повторите позже.',
  login_rate_limited: 'Слишком частые внутренние входы; повторите позже.',
  rate_limited: 'Слишком частые вызовы; повторите позже.',
  frame_limit: 'Результат не помещается в предел кадра.',
  soap_request_limit: 'Запрос превышает предел размера SOAP.',
  soap_response_limit: 'Ответ службы превышает предел размера SOAP.',
  xml_depth_limit: 'Ответ службы превышает предел глубины XML.',
  xml_nodes_limit: 'Ответ службы превышает предел числа узлов XML.',
  snapshot_limit: 'Результат не помещается в хранилище снимков.',
  ref_capacity: 'Достигнут предел числа ссылок.',
  transport_timeout: 'Превышено время ожидания службы.',
  transport_failed: 'Ошибка транспорта при обращении к службе.',
  http_status: 'Служба вернула неожиданный статус HTTP.',
  soap_fault: 'Служба вернула SOAP Fault.',
  soap_header_unsupported: 'Ответ содержит неподдерживаемый обязательный заголовок SOAP.',
  soap_version_mismatch: 'Версия SOAP ответа не совпадает с выбранной.',
  xml_invalid: 'Ответ службы не является допустимым XML или не соответствует контракту.',
  bad_receipt: 'Квитанция службы повреждена; исход операции неизвестен.',
  unsafe_output: 'Выдача отклонена проверкой безопасности.',
  internal_error: 'Внутренняя ошибка ядра.',
  not_implemented: 'Функция не реализована.',
});
const OMIT_FIELD_MESSAGE = 'Недопустимый аргумент: JSON null допустим только у nillable-полей; опустите поле.';
/** Внутренний вход мог дойти до службы, а Close не подтверждён или не предпринимался — сеанс оператора на службе мог остаться открытым. Фиксированный текст, значений нет. */
const SESSION_MAY_REMAIN_MESSAGE = 'Внутренний вход мог дойти до службы: сеанс оператора на службе мог остаться открытым; MCP не повторяет вход и не закрывает сеанс повторно.';
/** Закрытый список причин, которые ошибка может нести в публичном виде (остальные значения `reason` не выдаются). */
const PUBLIC_REASONS = Object.freeze(['omit_field', 'internal_session_may_remain']);

const baseMessage = (code) => MESSAGES[code] ?? MESSAGES.internal_error;
const messageFor = (code, reason) => (reason === 'omit_field' && code === 'invalid_arguments' ? OMIT_FIELD_MESSAGE
  : reason === 'internal_session_may_remain' ? `${baseMessage(code)} ${SESSION_MAY_REMAIN_MESSAGE}` : baseMessage(code));

/** Ошибка ядра (§4): код, фаза, исход, состояние закрытия; `limit` и `reason` необязательны. Сообщение — из словаря по коду. */
export class KernelError extends Error {
  constructor({ code, phase, outcome, closeState, limit, reason } = {}) {
    super(messageFor(code, reason));
    this.name = 'KernelError';
    this.code = code;
    this.phase = phase;
    this.outcome = outcome;
    this.closeState = closeState;
    if (limit !== undefined) this.limit = limit;
    if (reason !== undefined) this.reason = reason;
  }
}

// Ошибка транспорта: delivery — «not_sent» (запрос доказанно не ушёл) либо «possibly_sent».
export class TransportFailure extends KernelError {
  constructor({ delivery, ...init } = {}) {
    super(init);
    this.name = 'TransportFailure';
    this.delivery = delivery;
  }
}

// Отказ запуска: код и (для известного флага) его имя без значения. bootstrap переводит его в код выхода 2 с фиксированной причиной; любое иное исключение — в 1.
// Необязательный `hint` — токен из закрытого списка (`internal_session_allow` у `unexpected_credentials`; `value_shape` и `path_shape` у `config_invalid_value` по `tls-ca-file`): выбирает вариант фиксированной подсказки, значений не несёт.
export class LaunchRefusal extends Error {
  constructor({ code, flag, hint } = {}) {
    super(code ?? 'invalid_value');
    this.name = 'LaunchRefusal';
    this.code = code;
    if (flag !== undefined) this.flag = flag;
    if (hint !== undefined) this.hint = hint;
  }
}

export const LAUNCH_REFUSAL_CODES = Object.freeze([
  'unknown_flag', 'duplicate_flag', 'missing_value', 'invalid_value', 'flag_conflict',
  'event_url_invalid',
  'config_unreadable', 'config_too_large', 'config_invalid_encoding', 'config_invalid_json', 'config_duplicate_key', 'config_unknown_key', 'config_secret_key', 'config_invalid_value',
  'credentials_required', 'unexpected_credentials', 'endpoint_required', 'invalid_endpoint', 'insecure_http_denied', 'remote_http_denied',
  'missing_adapter', 'blocked_dependency', 'pin_required', 'pin_mismatch', 'revision_mismatch', 'tls_verification_disabled',
]);

/** Имена бюджетов (флаги без `--`): только они допустимы в `limit.name`; чужое имя (в том числе пришедшее из ответа службы) не выдаётся. */
const LIMIT_NAMES = new Set(['rate-limit-login', 'rate-limit', 'timeout-ms', 'max-input-bytes', 'max-frame-bytes', 'max-soap-request', 'max-soap-response', 'xml-max-depth', 'xml-max-nodes',
  'snapshot-bytes', 'snapshot-ttl', 'max-refs', ...REF_LIMIT_NAMES, 'ref-ttl', 'max-service-message-bytes']);
const isCount = (value) => Number.isSafeInteger(value) && value >= 0;
/** Копия `limit` только из известного имени бюджета и целых неотрицательных чисел: ничего лишнего (в том числе чужих полей) не выдаётся; негодный limit опускается. */
function safeLimit(limit) {
  if (limit === null || typeof limit !== 'object' || !LIMIT_NAMES.has(limit.name) || !isCount(limit.max) || !isCount(limit.actual)) return undefined;
  return { name: limit.name, max: limit.max, actual: limit.actual, ...(limit.atLeast === true ? { atLeast: true } : {}) };
}

/** Данные ветви Failure по ошибке: известная ошибка ядра сохраняет поля, любое иное исключение — `internal_error` без деталей. */
function failureBody(error) {
  const known = error instanceof KernelError && Object.hasOwn(MESSAGES, error.code) && PHASES.includes(error.phase) && CLOSE_STATES.includes(error.closeState)
    && (error.outcome === null || OUTCOMES.includes(error.outcome));
  if (!known) return { code: 'internal_error', phase: 'deliver', outcome: null, closeState: 'not_attempted', message: MESSAGES.internal_error };
  const limit = safeLimit(error.limit);
  return {
    code: error.code, phase: error.phase, outcome: error.outcome, closeState: error.closeState, message: messageFor(error.code, error.reason),
    ...(limit === undefined ? {} : { limit }), ...(PUBLIC_REASONS.includes(error.reason) ? { reason: error.reason } : {}),
  };
}

/** Ошибка → результат инструмента (ветвь Failure): `isError:true`, один `content.text` с JSON того же `structuredContent`. */
export function toToolFailure(error) {
  const structuredContent = { error: failureBody(error) };
  return { content: [{ type: 'text', text: JSON.stringify(structuredContent) }], structuredContent, isError: true };
}
