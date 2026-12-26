// Вспомогательный файл operation.mjs: сборка результата инструмента и проверки выдачи.
// Экспорты: toolResult, createPairReflection, createOperatorEchoGuard, treatServiceMessage, outcomeAfterReceipt, setAt, closeStateOf.
// Потребляет: ToolResult, PublicPayload, Credentials, LexicalView (contracts/kernel.d.mts); errors.mjs, shared.mjs, session-keys-binary.mjs.
// `content.text` — JSON того же `structuredContent` во всех ветвях. Режим отражения реквизитов (exact/substring/off) относится ТОЛЬКО к имени и паролю; ключи
// проверяет сеанс (`checkKeyReflection`). `ErrorMessage` выдаётся целиком только при безопасном размере и содержимом, иначе опускается с фиксированным предупреждением.

import { KernelError } from './errors.mjs';
import { utf16TextViews } from './session-keys-binary.mjs';
import { isSignificantOutcome } from './shared.mjs';

const lf = (text) => text.replace(/\r\n?/g, '\n');

function* binaryTexts(binary, options) {
  yield Buffer.from(binary).toString('utf8');
  yield* utf16TextViews(binary, options);
}

export function toolResult(payload, isError = false) {
  return { content: [{ type: 'text', text: JSON.stringify(payload) }], structuredContent: payload, ...(isError ? { isError: true } : {}) };
}

function* texts(lexical, value, binaryOptions) {
  for (const entry of lexical) {
    yield entry.lexical;                                   // текст, атрибут, имена элементов/атрибутов и типов
    if (entry.normalized !== undefined) yield entry.normalized;
    // У текстового листа effectiveType может быть взят из WSDL; QName с провода записан отдельно.
    const wireType = entry.source === 'type-name' ? entry.effectiveType : undefined;
    for (const name of [entry.qname, wireType]) if (name !== undefined) { yield name.uri; yield name.local; }
    if (entry.binary !== undefined) yield* binaryTexts(entry.binary, binaryOptions);
  }
  const stack = [value];
  while (stack.length > 0) {
    const item = stack.pop();
    if (typeof item === 'string') yield item;
    else if (typeof item === 'number' || typeof item === 'boolean') yield String(item);   // каноническое представление скаляра: «0123» в XML и 123 в JSON — один и тот же пароль
    else if (Array.isArray(item)) { for (const child of item) stack.push(child); }
    else if (item !== null && typeof item === 'object') { for (const child of Object.values(item)) stack.push(child); }
  }
}

/** Проверка отражения имени и пароля оператора: `exact` — значение целиком (CR/LF эквивалентны), `substring` — вхождение, `off` — без проверки. Пустые значения игнорируются. */
export function createPairReflection(mode, credentials) {
  if (mode === 'off' || credentials === null || credentials === undefined) return () => {};
  const secrets = [credentials.username, credentials.password].filter((secret) => typeof secret === 'string' && secret.length > 0).map(lf);
  const matches = mode === 'substring' ? (text) => secrets.some((secret) => text.includes(secret)) : (text) => secrets.includes(text);
  const binaryOptions = { completeOnly: mode === 'exact' };
  return (lexical, value) => {
    for (const text of texts(lexical, value, binaryOptions)) if (matches(lf(text))) throw new KernelError({ code: 'unsafe_output', phase: 'deliver', outcome: null, closeState: 'not_attempted' });
  };
}

/** Формы одного реквизита для безусловной защиты: сырая строка (без учёта регистра), JSON-экранирование, base64 (полная, без паддинга, три выравнивания), hex, процентное кодирование. */
function operatorNeedles(secret) {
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
export function createOperatorEchoGuard(credentials) {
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
export function treatServiceMessage({ data, lexical, mode, maxBytes, safe }) {
  if (data === null || typeof data !== 'object' || Array.isArray(data) || typeof data.ErrorMessage !== 'string') return { data, lexical, omitted: false };
  const mine = lexical.filter((entry) => entry.path[0] === 'ErrorMessage');
  const rest = lexical.filter((entry) => entry.path[0] !== 'ErrorMessage');
  const { ErrorMessage: message, ...without } = data;
  if (mode === 'hide') return { data: without, lexical: rest, omitted: false };
  let ok = Buffer.byteLength(message, 'utf8') <= maxBytes;
  if (ok) { try { safe(mine, { ErrorMessage: message }); } catch { ok = false; } }
  return ok ? { data, lexical, omitted: false } : { data: without, lexical: rest, omitted: true };
}

/** Исход после квитанции: подтверждённый отказ у любой операции; иначе исход по значимости эффекта. */
export function outcomeAfterReceipt(op, receipt) {
  if (receipt === 'rejected') return 'rejected';
  if (!isSignificantOutcome(op)) return null;
  return receipt === 'confirmed' ? 'executed_unreadable' : 'unknown';
}

export const closeStateOf = (close) => close ?? 'not_attempted';

/** Значение по указателю (сегментами): родитель должен существовать и быть объектом; перезапись существующего поля запрещена. */
export function setAt(data, segments, value) {
  let node = data;
  for (const part of segments.slice(0, -1)) { if (node === null || typeof node !== 'object' || !Object.hasOwn(node, part)) throw new TypeError('родитель замены отсутствует'); node = node[part]; }
  const last = segments.at(-1);
  if (node === null || typeof node !== 'object' || Array.isArray(node) || Object.hasOwn(node, last)) throw new TypeError('замена перезаписывает поле');
  node[last] = value;
}
