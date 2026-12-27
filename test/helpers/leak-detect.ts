// Оснастка тестов утечек (приём вынесен из operations-identifier-write-leak.test.ts без изменения смысла): иглы по ФАКТИЧЕСКОМУ значению во всех выравниваниях base64, hex и сырая строка,
// детектор требует значение не короче 12 байт; диагностика MCP — СПИСОК СТРОК (stderr, ошибки JSON-RPC, всё в structuredContent и content, кроме `data` там, где данные службы разрешены).
// У ошибки инструмента (есть `error`) `data` входит в поиск. Самопроверка и контроль подстановки — в тестах, которые используют этот файл. Службы нет, значения синтетические.
import assert from 'node:assert/strict';

/** Кадр результата инструмента (структурированное содержимое и текстовые части). */
export type ToolFrame = { structuredContent?: Record<string, unknown> | undefined; content?: readonly { text?: unknown }[] | undefined };
/** Диагностика одного прогона: stderr, кадры JSON-RPC и (необязательно) кадр результата. */
export type DiagnosticSource = { run: { stderr: string; frames: readonly { error?: unknown }[] }; frame?: ToolFrame | undefined };

/** Что считать значением: строка, её JSON-экранирование, base64 (с паддингом и без), hex и внутренний фрагмент base64 для сдвигов 0, 1, 2. Короче 12 байт — явная ошибка. */
export function valueNeedles(value: string): string[] {
  const bytes = Buffer.from(value, 'utf8');
  if (bytes.length < 12) throw new RangeError(`значение ${bytes.length} байт короче 12: детектор не гарантирует обнаружение при сдвигах 1 и 2`);
  const full = bytes.toString('base64');
  const needles = new Set([value, JSON.stringify(value).slice(1, -1), full, full.replace(/=+$/, ''), bytes.toString('hex'), bytes.toString('hex').toUpperCase()]);
  for (const shift of [0, 1, 2]) {
    const encoded = Buffer.concat([Buffer.alloc(shift, 0x2e), bytes]).toString('base64');
    const core = encoded.slice(shift === 0 ? 0 : 4, Math.max(0, encoded.length - 4));
    if (core.length >= 8) needles.add(core);
  }
  return [...needles];
}
export const assertValueAbsent = (text: string, where: string, value: string): void => {
  const hit = valueNeedles(value).find((needle) => text.includes(needle));
  assert.equal(hit, undefined, `${where}: значение присутствует (фрагмент ${String(hit).slice(0, 12)}…)`);
};

/** Ключ сеанса — GUID: дополнительно ищется в нижнем/верхнем регистре, без дефисов, в фигурных скобках и как `urn:uuid:`. */
export function keyForms(key: string): string[] {
  const bare = key.replaceAll('-', '');
  return [key, key.toUpperCase(), bare, bare.toUpperCase(), `{${key}}`, `urn:uuid:${key}`];
}
export const assertKeyAbsent = (text: string, where: string, key: string): void => { for (const form of keyForms(key)) assertValueAbsent(text, `${where} (${form.slice(0, 6)}…)`, form); };

function collectStrings(value: unknown, out: string[] = []): string[] {
  if (typeof value === 'string') out.push(value);
  else if (Array.isArray(value)) value.forEach((item) => collectStrings(item, out));
  else if (value !== null && typeof value === 'object') for (const [key, item] of Object.entries(value)) { out.push(key); collectStrings(item, out); }
  return out;
}
/** Диагностика MCP результата { run, frame } как список строк; `data` исключается только у результата без объекта `error`. */
export function diagnosticStrings({ run, frame }: DiagnosticSource): string[] {
  const out = [run.stderr];
  for (const rpc of run.frames.filter((item) => item.error !== undefined)) collectStrings(rpc.error, out);
  if (frame === undefined) return out;
  const dataAllowed = (frame.structuredContent ?? {}).error === undefined;
  // `as`: к этому месту значение — объект (проверено typeof); из него убирается поле `data`.
  const strip = (value: unknown): unknown => { if (!dataAllowed || value === null || typeof value !== 'object') return value; const { data: _data, ...rest } = value as Record<string, unknown>; return rest; };
  collectStrings(strip(frame.structuredContent ?? {}), out);
  for (const part of frame.content ?? []) {
    if (typeof part.text !== 'string') continue;
    try { collectStrings(strip(JSON.parse(part.text) ?? {}), out); } catch { out.push(part.text); }
  }
  return out;
}
export const assertDiagnosticsAbsent = (result: DiagnosticSource, where: string, value: string): void => diagnosticStrings(result).forEach((text, index) => assertValueAbsent(text, `${where} [строка ${index}]`, value));
/** То же для ключа сеанса во всех формах GUID. */
export const assertKeyDiagnosticsAbsent = (result: DiagnosticSource, where: string, key: string): void => diagnosticStrings(result).forEach((text, index) => assertKeyAbsent(text, `${where} [строка ${index}]`, key));
/** Результат внутрипроцессного исполнителя (rig) как { run, frame }: stderr и кадров JSON-RPC там нет. */
export const inProcess = (frame: ToolFrame | undefined): DiagnosticSource => ({ run: { stderr: '', frames: [] }, frame });
/** ВСЁ, что ушло бы в stdout от результата инструмента (structuredContent и content целиком, включая data) — для ключа сеанса, который нельзя выдавать нигде. */
export const wholeText = (frame: unknown): string => JSON.stringify(frame);
