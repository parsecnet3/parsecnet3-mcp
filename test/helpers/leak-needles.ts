// Оснастка тестов утечек для аппаратных команд (образец — test/operations-identifier-write-leak.test.ts): иглы по ФАКТИЧЕСКОМУ значению во всех выравниваниях base64, поиск в диагностике MCP как в СПИСКЕ строк,
// точный исход сценария ДО поиска иголок. Значение короче 12 байт — явная ошибка, а не молчаливый пропуск. Реальных значений нет: маркеры синтетические.
// Экспорты: valueNeedles, assertValueAbsent, collectStrings, diagnosticStrings, assertDiagnosticsAbsent, inProcess, assertExact, rpcTooLarge.
import assert from 'node:assert/strict';
import type { KernelRun, RpcMessage } from './integ-run.ts';

/** Что считать значением: строка, её JSON-экранирование, base64 с паддингом и без, hex (оба регистра) и внутренний фрагмент base64 для каждого из трёх выравниваний (первая и последняя группы из четырёх символов отброшены). */
export function valueNeedles(value: string): string[] {
  const bytes = Buffer.from(value, 'utf8');
  if (bytes.length < 12) throw new RangeError(`значение ${bytes.length} байт короче 12: детектор не гарантирует обнаружение при сдвигах 1 и 2 — задайте значение не короче 12 байт`);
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
  assert.equal(hit, undefined, `${where}: значение присутствует (фрагмент ${String(hit).slice(0, 24)}…)`);
};

/** Все строки — ключи и значения — разобранного JSON-значения (экранирование JSON к ним не применяется). */
export function collectStrings(value: unknown, out: string[] = []): string[] {
  if (typeof value === 'string') out.push(value);
  else if (Array.isArray(value)) value.forEach((item) => collectStrings(item, out));
  else if (value !== null && typeof value === 'object') for (const [key, item] of Object.entries(value)) { out.push(key); collectStrings(item, out); }
  return out;
}
/**
 * Диагностика MCP результата { run, frame } как СПИСОК СТРОК: stderr; строки каждой ошибки JSON-RPC; строки structuredContent и текста content, кроме `data` там, где данные ответа службы разрешены
 * (успех и отказ службы без объекта error). У ошибки инструмента данных быть не должно: тогда `data` входит в поиск.
 */
/** Кадр результата инструмента в той части, которую читают проверки утечек (результат ядра или разобранный кадр). */
export type FrameLike = {
  readonly content?: readonly { readonly text?: unknown }[] | undefined;
  readonly isError?: boolean | undefined;
  readonly structuredContent?: { readonly error?: { readonly code?: unknown; readonly phase?: unknown; readonly outcome?: unknown } | undefined; readonly mcp?: { readonly outcome?: unknown; readonly dataState?: unknown } | undefined } | undefined;
};
/** Итог запуска в той части, которую читают проверки утечек. */
export type RunLike = { stderr: string; frames: readonly RpcMessage[]; posts?: KernelRun['posts']; counters?: KernelRun['counters'] };

export function diagnosticStrings({ run, frame }: { run: RunLike; frame?: FrameLike | undefined }): string[] {
  const out = [run.stderr];
  for (const rpc of run.frames.filter((item) => item.error !== undefined)) collectStrings(rpc.error, out);
  if (frame === undefined) return out;
  // data исключается из поиска только там, где данные службы разрешены: не при ошибке инструмента и не при отсутствии квитанции (mcp.dataState === 'absent': данных быть не должно).
  const dataAllowed = (frame.structuredContent ?? {}).error === undefined && ((frame.structuredContent ?? {}).mcp ?? {}).dataState !== 'absent';
  // `as`: после проверок значение — объект; поле `data` читается, остальное копируется.
  const strip = (value: unknown) => { if (!dataAllowed || value === null || typeof value !== 'object') return value; const { data: _data, ...rest } = value as Record<string, unknown>; return rest; };
  collectStrings(strip(frame.structuredContent ?? {}), out);
  for (const part of frame.content ?? []) {
    if (typeof part.text !== 'string') continue;
    try { collectStrings(strip(JSON.parse(part.text) ?? {}), out); } catch { out.push(part.text); }
  }
  return out;
}
export const assertDiagnosticsAbsent = (result: { run: RunLike; frame?: FrameLike | undefined }, where: string, value: string): void => diagnosticStrings(result).forEach((text, index) => assertValueAbsent(text, `${where} [строка диагностики ${index}]`, value));
/** Результат внутрипроцессного исполнителя (rig) как { run, frame } для diagnosticStrings: stderr и кадров JSON-RPC там нет. */
export const inProcess = (result: FrameLike | undefined) => ({ run: { stderr: '', frames: [] }, frame: result });
export const rpcTooLarge = (run: { frames: readonly RpcMessage[] }): boolean => run.frames.some((frame) => frame.error?.code === -32600 && frame.error.message === 'Message too large');

/**
 * Точный исход сценария: `ok`, `service` (rejected / unknown без ошибки инструмента), код ошибки + фаза + исход, либо `rpc` (JSON-RPC −32600 БЕЗ результата инструмента); затем число POST.
 * Только после этого проверяется отсутствие значения в диагностике.
 */
export function assertExact(label: string, { run, frame }: { run: RunLike; frame?: FrameLike | undefined }, expect: { rpc?: boolean; service?: string; ok?: boolean; code?: string; phase?: string; outcome?: string; posts: number }): void {
  if (expect.rpc) {
    assert.equal(rpcTooLarge(run), true, `${label}: ошибка JSON-RPC -32600 «Message too large»`);
    assert.equal(frame, undefined, `${label}: результата инструмента нет (исхода инструмента нет)`);
  } else if (expect.service) {
    assert.deepEqual([frame!.isError, frame!.structuredContent!.mcp!.outcome], [true, expect.service], `${label}: исход службы`);
  } else if (expect.ok) {
    assert.equal(frame!.isError, undefined, `${label}: успех`);
  } else {
    const error = frame!.structuredContent!.error;
    assert.ok(error !== undefined && Object.hasOwn(error, 'phase') && Object.hasOwn(error, 'outcome'), `${label}: ошибка инструмента обязана нести И phase, И outcome`);
    assert.deepEqual([frame!.isError, error.code, error.phase, error.outcome], [true, expect.code, expect.phase, expect.outcome], `${label}: код, фаза, исход`);
  }
  assert.deepEqual([run.posts!.length, run.counters!.tcp > 0], [expect.posts, expect.posts > 0], `${label}: число POST`);
}
