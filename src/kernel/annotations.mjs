// Аннотации инструмента по эффекту операции.
// Экспорты: deriveAnnotations.
// Потребляет: Effect, ToolAnnotations (contracts/kernel.d.mts); ядро errors.mjs, shared.mjs (здесь не используются).
// Три подсказки — всегда boolean, `openWorldHint:true`, `title` обязателен. Аннотация не разрешает повторы и не заменяет права ParsecNET.

const EFFECTS = new Set(['read', 'write', 'security_write', 'destructive', 'hardware', 'resource_open', 'resource_close', 'session_touch', 'credential_issue']);

/** Только `read` — чтение и идемпотентность; разрушающими объявляются только `destructive` и `hardware`; `credential_issue` — все три false. */
export function deriveAnnotations(title, effect) {
  if (typeof title !== 'string' || title.length === 0) throw new TypeError('deriveAnnotations: нужен непустой заголовок');
  if (!EFFECTS.has(effect)) throw new TypeError('deriveAnnotations: неизвестный эффект');
  const read = effect === 'read';
  return Object.freeze({
    title,
    readOnlyHint: read,
    idempotentHint: read,
    destructiveHint: effect === 'destructive' || effect === 'hardware',
    openWorldHint: true,
  });
}
