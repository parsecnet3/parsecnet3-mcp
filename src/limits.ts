// Постоянные ограничения сервера. Любое изменение — осознанное и покрыто тестами границ.
export const LIMITS = Object.freeze({
  /** Максимальная длина одной входящей строки JSON-RPC (байты, без перевода строки). */
  maxMessageBytes: 65_536,
  /** Максимальный размер одного исходящего JSON-RPC ответа (байты). */
  maxResponseBytes: 200_000,
  maxToolNameLength: 128,
  maxRequestIdLength: 128,
});
