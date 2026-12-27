// Вспомогательный файл operation.ts: сборка результата инструмента и проверки выдачи.
// Экспорты: toolResult, createPairReflection, createOperatorEchoGuard, treatServiceMessage, outcomeAfterReceipt, setAt, closeStateOf.
// Потребляет: ToolResult, PublicPayload, Credentials, LexicalView (contracts/kernel.d.mts); errors.ts, shared.ts, session-keys-binary.ts.
// `content.text` — JSON того же `structuredContent` во всех ветвях. Режим отражения реквизитов (exact/substring/off) относится ТОЛЬКО к имени и паролю; ключи
// проверяет сеанс (`checkKeyReflection`). `ErrorMessage` выдаётся целиком только при безопасном размере и содержимом, иначе опускается с фиксированным предупреждением.

import type { CloseState, CloseStateKernel, Credentials, Json, JsonObject, LexicalView, Operation, PublicPayload, ReceiptState, ToolResult } from '../../contracts/kernel.d.mts';
import { KernelError } from './errors.ts';
import { utf16TextViews } from './session-keys-binary.ts';
import { isSignificantOutcome } from './shared.ts';

/** Проверка выдачи по лексике и значению: бросает `unsafe_output`, ничего не возвращает (форма `SessionResult.checkKeyReflection`). */
export type Reflection = (lexical: LexicalView, value: Json) => void;

const lf = (text: string): string => text.replace(/\r\n?/g, '\n');

function* binaryTexts(binary: Uint8Array, options: { readonly completeOnly?: boolean } | undefined): Generator<string, void, undefined> {
  yield Buffer.from(binary).toString('utf8');
  yield* utf16TextViews(binary, options);
}

// `as`: ветвь `ToolResult` (и `isError`) выбирает вызывающий по виду `payload`; TypeScript не связывает `isError` с вариантом нагрузки.
export function toolResult(payload: PublicPayload, isError = false): ToolResult {
  return { content: [{ type: 'text', text: JSON.stringify(payload) }], structuredContent: payload, ...(isError ? { isError: true } : {}) } as ToolResult;
}

function* texts(lexical: LexicalView, value: unknown, binaryOptions?: { readonly completeOnly?: boolean }): Generator<string, void, undefined> {
  for (const entry of lexical) {
    yield entry.lexical;                                   // текст, атрибут, имена элементов/атрибутов и типов
    if (entry.normalized !== undefined) yield entry.normalized;
    // У текстового листа effectiveType может быть взят из WSDL; QName с провода записан отдельно.
    const wireType = entry.source === 'type-name' ? entry.effectiveType : undefined;
    for (const name of [entry.qname, wireType]) if (name !== undefined) { yield name.uri; yield name.local; }
    if (entry.binary !== undefined) yield* binaryTexts(entry.binary, binaryOptions);
  }
  const stack: unknown[] = [value];
  while (stack.length > 0) {
    const item = stack.pop();
    if (typeof item === 'string') yield item;
    else if (typeof item === 'number' || typeof item === 'boolean') yield String(item);   // каноническое представление скаляра: «0123» в XML и 123 в JSON — один и тот же пароль
    else if (Array.isArray(item)) { for (const child of item) stack.push(child); }
    else if (item !== null && typeof item === 'object') { for (const child of Object.values(item)) stack.push(child); }
  }
}

/** Проверка отражения имени и пароля оператора: `exact` — значение целиком (CR/LF эквивалентны), `substring` — вхождение, `off` — без проверки. Пустые значения игнорируются. */
export function createPairReflection(mode: 'exact' | 'substring' | 'off', credentials: Credentials | undefined): Reflection {
  if (mode === 'off' || credentials === null || credentials === undefined) return () => {};
  const secrets = [credentials.username, credentials.password].filter((secret) => typeof secret === 'string' && secret.length > 0).map(lf);
  const matches: (text: string) => boolean = mode === 'substring' ? (text) => secrets.some((secret) => text.includes(secret)) : (text) => secrets.includes(text);
  const binaryOptions = { completeOnly: mode === 'exact' };
  return (lexical, value) => {
    for (const text of texts(lexical, value, binaryOptions)) if (matches(lf(text))) throw new KernelError({ code: 'unsafe_output', phase: 'deliver', outcome: null, closeState: 'not_attempted' });
  };
}

/** Формы одного реквизита для безусловной защиты: сырая строка (без учёта регистра), JSON-экранирование, base64 (полная, без паддинга, три выравнивания), hex, процентное кодирование. */
function operatorNeedles(secret: string): { exact: string[]; folded: string[] } {
  const bytes = Buffer.from(secret, 'utf8');
  const full = bytes.toString('base64');
  const exact = new Set([JSON.stringify(secret).slice(1, -1), full, full.replace(/=+$/, '')]);
  for (const shift of [0, 1, 2]) {
    const encoded = Buffer.concat([Buffer.alloc(shift, 0x2e), bytes]).toString('base64');
    const core = encoded.slice(shift === 0 ? 0 : 4, Math.max(0, encoded.length - 4));
    if (core.length >= 8) exact.add(core);
  }
  return { exact: [...exact], folded: [...new Set([secret, bytes.toString('hex'), encodeURIComponent(secret)].map((form) => form.toLowerCase()))] };
}

/**
 * Безусловная защита реквизитов оператора для операций, принимающих имя и пароль из настроек запуска (открытие операторского сеанса): НЕ зависит от `--credential-reflection`.
 * Любое вхождение имени или пароля в проверяемый текст (без учёта регистра и CR/LF, в JSON-экранировании, base64, hex и процентном кодировании) — `unsafe_output`.
 * Пустые значения игнорируются; без реквизитов проверка пуста.
 */
export function createOperatorEchoGuard(credentials: Credentials | undefined): Reflection {
  if (credentials === null || credentials === undefined) return () => {};
  const needles = [credentials.username, credentials.password].filter((secret) => typeof secret === 'string' && secret.length > 0).map((secret) => operatorNeedles(lf(secret)));
  return (lexical, value) => {
    for (const text of texts(lexical, value)) {
      const plain = lf(text);
      const low = plain.toLowerCase();
      if (needles.some(({ exact, folded }) => exact.some((needle) => plain.includes(needle)) || folded.some((needle) => low.includes(needle)))) throw new KernelError({ code: 'unsafe_output', phase: 'deliver', outcome: null, closeState: 'not_attempted' });
    }
  };
}

/**
 * Служебное сообщение корня (`ErrorMessage`): `hide` — удалить (код остаётся); `show` — оставить, только если размер ≤ предела и `safe` не бросает, иначе опустить
 * (`omitted:true` — исполнитель добавит предупреждение). Лексика опускаемого сообщения из дальнейших проверок исключается.
 */
export function treatServiceMessage({ data, lexical, mode, maxBytes, safe }: {
  readonly data: Json | undefined; readonly lexical: LexicalView; readonly mode: 'show' | 'hide'; readonly maxBytes: number; readonly safe: Reflection;
}): { data: Json | undefined; lexical: LexicalView; omitted: boolean } {
  // `as`: к этому месту `data` — не null, объект и не массив (Array.isArray не сужает readonly-массивы JSON); читается поле ErrorMessage.
  if (data === null || typeof data !== 'object' || Array.isArray(data) || typeof (data as JsonObject).ErrorMessage !== 'string') return { data, lexical, omitted: false };
  const mine = lexical.filter((entry) => entry.path[0] === 'ErrorMessage');
  const rest = lexical.filter((entry) => entry.path[0] !== 'ErrorMessage');
  const { ErrorMessage: message, ...without } = data as JsonObject & { readonly ErrorMessage: string };   // `as`: ErrorMessage — строка (проверено выше)
  if (mode === 'hide') return { data: without, lexical: rest, omitted: false };
  let ok = Buffer.byteLength(message, 'utf8') <= maxBytes;
  if (ok) { try { safe(mine, { ErrorMessage: message }); } catch { ok = false; } }
  return ok ? { data, lexical, omitted: false } : { data: without, lexical: rest, omitted: true };
}

/** Исход после квитанции: подтверждённый отказ у любой операции; иначе исход по значимости эффекта. */
export function outcomeAfterReceipt(op: Pick<Operation, 'effect'>, receipt: ReceiptState): 'rejected' | 'executed_unreadable' | 'unknown' | null {
  if (receipt === 'rejected') return 'rejected';
  if (!isSignificantOutcome(op)) return null;
  return receipt === 'confirmed' ? 'executed_unreadable' : 'unknown';
}

export const closeStateOf = (close: CloseState | undefined): CloseStateKernel => close ?? 'not_attempted';

/** Значение по указателю (сегментами): родитель должен существовать и быть объектом; перезапись существующего поля запрещена. */
export function setAt(data: unknown, segments: readonly string[], value: Json): void {
  // `as`: изменяемое обращение по ключу к объекту JSON; тип узла проверен typeof/hasOwn рядом (значение клиента — клон, не общий объект).
  let node: unknown = data;
  for (const part of segments.slice(0, -1)) { if (node === null || typeof node !== 'object' || !Object.hasOwn(node, part)) throw new TypeError('родитель замены отсутствует'); node = (node as Record<string, unknown>)[part]; }
  const last = segments.at(-1)!;   // `!`: Object.hasOwn(node, undefined) ищет ключ «undefined», как и без `!`
  if (node === null || typeof node !== 'object' || Array.isArray(node) || Object.hasOwn(node, last)) throw new TypeError('замена перезаписывает поле');
  (node as Record<string, unknown>)[last] = value;
}
