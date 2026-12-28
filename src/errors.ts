// Ошибки сервера. Сообщения — фиксированные строки: значения аргументов, путей и окружения в них не попадают.

export const RPC = Object.freeze({
  PARSE_ERROR: -32700,
  INVALID_REQUEST: -32600,
  METHOD_NOT_FOUND: -32601,
  INVALID_PARAMS: -32602,
  INTERNAL_ERROR: -32603,
});

/** Протокольная ошибка JSON-RPC (уходит клиенту как error-ответ). */
export class RpcError extends Error {
  // `declare`: поле только объявлено (стирается без следа); значение задаёт конструктор.
  declare readonly rpcCode: number;
  constructor(code: number, message: string) {
    super(message);
    this.name = 'RpcError';
    this.rpcCode = code;
  }
}

const TOOL_MESSAGES = Object.freeze({
  invalid_arguments: 'Недопустимые аргументы инструмента.',
  response_too_large: 'Ответ превышает допустимый размер; сузьте запрос.',
  not_available: 'Данные недоступны.',
  version_unavailable: 'Служба версии недоступна или отклонила запрос.',
  version_timeout: 'Превышено время ожидания ответа службы версии.',
  version_bad_response: 'Ответ службы версии не соответствует ожидаемому формату.',
  version_rate_limited: 'Слишком частые обращения к диагностике версии; повторите позже.',
  version_busy: 'Диагностика версии уже выполняется.',
});

export type ToolErrorCode = keyof typeof TOOL_MESSAGES;
/** Ошибка выполнения инструмента (уходит клиенту как результат с isError: true). */
export class ToolError extends Error {
  declare readonly toolCode: ToolErrorCode;
  declare readonly detail: string | undefined;
  /** @param detail безопасная подсказка без значений аргументов */
  constructor(code: ToolErrorCode, detail?: string) {
    super(TOOL_MESSAGES[code] ?? TOOL_MESSAGES.not_available);
    this.name = 'ToolError';
    this.toolCode = TOOL_MESSAGES[code] ? code : 'not_available';
    this.detail = detail;
  }
}

/** Ошибка конфигурации запуска: содержит только имя переменной и код, но не значение. reason — необязательная фиксированная категория-подсказка. */
export class ConfigError extends Error {
  declare readonly key: string;
  declare readonly configCode: string;
  declare readonly reason?: string;
  constructor(key: string, code: string, reason?: string) {
    super(`${key}: ${code}`);
    this.name = 'ConfigError';
    this.key = key;
    this.configCode = code;
    if (reason !== undefined) this.reason = reason;
  }
}
