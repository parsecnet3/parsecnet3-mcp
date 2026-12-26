// Инструмент для RPC-слоя v2.
// Экспорты: toRpcTool.
// Потребляет: Operation, Executor, RpcTool, FrameContext, ToolResult (contracts/kernel.d.mts; исполнитель только внедряется); errors.mjs/shared.mjs — не нужны напрямую.
// Вспомогательные файлы: rpc-tools-frame.mjs (кадр и FrameContext на сериализаторе RPC) — его подключает RPC-слой сборки. Листинг tools/list — только makeToolListing в src/rpc.mjs (в ядре его дубля нет).
// Определение публикуется копией (имя, заголовок, описание, аннотации, схемы входа и выхода), заморожено. `invoke` вызывается ПОСЛЕ общего допуска по имени (таблица RpcTool в RPC-слое);
// схему входа, кодеки и пределы запроса проверяет исполнитель ДО сети. Результат исполнителя — ToolResult (успех, прикладной отказ или Failure) — возвращается как есть,
// после проверки формы: неверная форма — ошибка сервера (TypeError → Internal error JSON-RPC), а не Failure и не подмена: ошибки протокола и ошибки инструмента не смешиваются.

// Достижимость: кадр подключает RPC-слой интегратора напрямую; побочных эффектов нет.
import { LIMIT_PROBE } from './rpc-tools-frame.mjs';
import { assertJsonTree, jsonEquals, parseJsonStrict } from './rpc-tools-json.mjs';

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const RESULT_KEYS = new Set(['content', 'structuredContent', 'isError']);

function deepFreeze(value) {
  if (isObject(value) || Array.isArray(value)) for (const child of Object.values(value)) deepFreeze(child);
  return Object.freeze(value);
}
const publicCopy = (value) => deepFreeze(structuredClone(value));

const FAILURE_FIELDS = ['code', 'phase', 'outcome', 'closeState', 'message'];

/** Строка JSON.stringify либо `null` (глубина вне стека вызовов): тогда равенство решает итеративный строгий разбор — как и для форматированной записи. */
function canonicalText(value) {
  try { return JSON.stringify(value); } catch (error) { if (error instanceof RangeError) return null; throw error; }
}

/**
 * Форма ToolResult (контракт) с проверкой дискриминатора ветви. Один текстовый content — JSON той же структуры, ЕДИНЫЕ проверки для канонической и форматированной записи:
 * (1) объём текста В БАЙТАХ UTF-8 не больше предела кадра (`maxText`, из FrameContext) ДО обхода, разбора и JSON.stringify — больший заведомо не помещается; (2) дерево structuredContent: только обычные JSON-значения (без Date/Map/классов/toJSON/аксессоров),
 * конечные числа, строки и ключи без одиночных суррогатов, вклад в байтах не больше размера текста (остаток — до помещения детей в стек; итеративно, глубина без отдельного числового потолка — её ограничивает кадр); (3) текст — точное совпадение
 * с JSON.stringify(structuredContent) (быстрый путь) либо строгий итеративный разбор (повтор ключа — отказ) и ТОЧНОЕ сравнение значений (числа — без округления). Иное форматирование допустимо, другое значение
 * и повтор ключа — нет. `isError` — только `true`. Failure — ровно `{error}` с кодом, фазой, исходом, closeState и сообщением и всегда с isError; прочие ветви — `operation`, `mcp`
 * и либо `data`, либо `mcp.dataState:"absent"` без `data`; `mcp.outcome` (rejected|unknown) требует isError, а ошибка без Failure требует `mcp.outcome`.
 */
function assertToolResult(result, maxText) {
  const bad = () => { throw new TypeError('rpc-tools: исполнитель вернул недопустимый результат'); };
  if (!isObject(result) || !Object.keys(result).every((key) => RESULT_KEYS.has(key)) || !isObject(result.structuredContent)) bad();
  const { content, structuredContent: sc, isError } = result;
  if (!Array.isArray(content) || content.length !== 1 || content[0]?.type !== 'text' || typeof content[0].text !== 'string' || Object.keys(content[0]).length !== 2) bad();
  if (isError !== undefined && isError !== true) bad();
  const text = content[0].text;
  // предел кадра — в БАЙТАХ: дешёвый отсев по числу символов (байтов не меньше), затем точный размер UTF-8 — оба ДО обхода structuredContent, разбора и JSON.stringify
  if (!Number.isSafeInteger(maxText) || text.length > maxText || Buffer.byteLength(text, 'utf8') > maxText) bad();
  try { assertJsonTree(sc, Buffer.byteLength(text, 'utf8')); } catch { bad(); }
  if (text !== canonicalText(sc)) {
    let parsed;
    try { parsed = parseJsonStrict(text); } catch { bad(); }
    if (!jsonEquals(parsed, sc)) bad();
  }
  if ('error' in sc) {
    if (isError !== true || Object.keys(sc).length !== 1 || !isObject(sc.error) || !FAILURE_FIELDS.every((key) => key in sc.error) || typeof sc.error.code !== 'string' || typeof sc.error.message !== 'string') bad();
    return;
  }
  if (typeof sc.operation !== 'string' || !isObject(sc.mcp)) bad();
  const absent = sc.mcp.dataState === 'absent';
  if (absent === ('data' in sc)) bad();
  const { outcome } = sc.mcp;
  if (outcome !== undefined && outcome !== 'rejected' && outcome !== 'unknown') bad();
  if ((outcome !== undefined) !== (isError === true)) bad();
}
export function toRpcTool(op, execute) {
  const text = (value) => typeof value === 'string' && value.length > 0;
  if (!isObject(op) || !text(op.name) || !text(op.title) || !text(op.description) || !isObject(op.annotations) || !isObject(op.inputSchema) || !isObject(op.outputSchema)) {
    throw new TypeError('toRpcTool: описание операции неполно');
  }
  if (typeof execute !== 'function') throw new TypeError('toRpcTool: нужен исполнитель');
  return Object.freeze({
    name: op.name,
    title: op.title,
    description: op.description,
    annotations: publicCopy(op.annotations),
    inputSchema: publicCopy(op.inputSchema),
    outputSchema: publicCopy(op.outputSchema),
    async invoke(args, frame) {
      if (!isObject(frame) || typeof frame.measure !== 'function' || typeof frame.fits !== 'function' || typeof frame.fitsWorstCase !== 'function') throw new TypeError('rpc-tools: нужен FrameContext');
      const result = await execute(op, args, frame);
      assertToolResult(result, frame.measure(LIMIT_PROBE).max);          // предел кадра — из FrameContext по константному пустому результату (без сериализации результата исполнителя)
      return result;
    },
  });
}
