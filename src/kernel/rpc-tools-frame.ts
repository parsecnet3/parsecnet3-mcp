// Вспомогательный файл модуля rpc-tools: кадр JSON-RPC и FrameContext на ОДНОМ сериализаторе RPC.
// Экспорты: serializeFrameLine, createRpcFrame, LIMIT_PROBE, WORST_CASE_ID_LENGTH.
// Потребляет: shared.ts (createFrameContext). Сериализатор побайтно совпадает с canonical.ts/serializeLine: JSON без LF, U+2028/U+2029 экранируются. Кадр = `{jsonrpc, id, result}` + LF.
// measure — размер кадра с ТЕКУЩИМ id и LF (учитывает обе копии данных: content и structuredContent) и предел; fits выводит createFrameContext из measure; fitsWorstCase — с худшим id: БОЛЕЕ ДЛИННЫМ из
// строки допустимой длины, где каждый символ экранируется шестью байтами (128 × `\u0001` + кавычки = 770 байт), и числового id максимальной записи (Number.MIN_SAFE_INTEGER, 17 байт; важно при maxIdLength 1–2):
// страницы проверяются обоими. idSlack — запечатанная подсказка пагинатору: разность записей худшего и текущего id (примитивы, без сериализации объектов).
// LIMIT_PROBE — константный пустой результат, которым rpc-tools узнаёт предел кадра БЕЗ сериализации результата исполнителя: measure(LIMIT_PROBE) возвращает размер, вычисленный при создании кадра из литерала
// и примитивного id (JSON.stringify примитива не обращается к прототипам), поэтому не зависит от глобального Object.prototype.toJSON/Array.prototype.toJSON и от пользовательских значений.

import type { FrameContext, ToolResult } from '../../contracts/kernel.d.mts';
import { createFrameContext } from './shared.ts';

export const WORST_CASE_ID_LENGTH = 128;
// `as`: сторожевое значение не соответствует ни одной ветви ToolResult (пустой content) и намеренно не проходит проверку формы; оно служит только ключом по идентичности для `measure`, исполнитель его не видит.
// Приведение — сужение от более широкой формы (каждая ветвь ToolResult ей соответствует), а не подмена типа.
export const LIMIT_PROBE = Object.freeze<{ readonly content: readonly unknown[]; readonly structuredContent: object }>({ content: Object.freeze([]), structuredContent: Object.freeze({}) }) as ToolResult;

/** Одна строка кадра без LF: U+2028/U+2029 экранируются (как в canonical.ts). */
export function serializeFrameLine(message: unknown): string {
  return JSON.stringify(message).replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
}

const frameBytes = (result: unknown, id: unknown): number => Buffer.byteLength(serializeFrameLine({ jsonrpc: '2.0', id, result }), 'utf8') + 1;
const validId = (id: unknown, maxLength: number): boolean => (typeof id === 'string' ? id.length <= maxLength : Number.isSafeInteger(id));
/** Байты JSON-записи ПРИМИТИВНОГО id в кадре (JSON.stringify примитива не обращается к прототипам; U+2028/U+2029 экранируются, как в кадре). */
const idBytes = (id: unknown): number => Buffer.byteLength(JSON.stringify(id).replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029'), 'utf8');
/**
 * Худший допустимый id при длине строкового id не более `maxIdLength`: БОЛЕЕ ДЛИННАЯ запись из «строки максимальной длины, каждый символ которой экранируется шестью байтами» (6·L + 2) и «допустимого числового
 * id максимальной записи» (Number.MIN_SAFE_INTEGER, 17 байт; числовой id допустим при любом `maxIdLength`). При L = 1 и 2 длиннее число, с L ≥ 3 — строка. Запись ЛЮБОГО допустимого id не длиннее худшей.
 */
const worstIdFor = (maxIdLength: number): string | number => {
  const text = '\u0001'.repeat(maxIdLength);
  return idBytes(text) >= idBytes(Number.MIN_SAFE_INTEGER) ? text : Number.MIN_SAFE_INTEGER;
};

/** FrameContext для ОДНОГО запроса: `maxBytes` — предел кадра (`--max-frame-bytes`), `id` — id запроса, `maxIdLength` — допустимая длина строкового id. */
export function createRpcFrame({ maxBytes, id, maxIdLength = WORST_CASE_ID_LENGTH }: { readonly maxBytes: number; readonly id: unknown; readonly maxIdLength?: number }): FrameContext {
  // Потолок длины id (128) закреплён на стыке: профиль RPC не вправе его поднять, иначе worst-case 770 байт перестанет быть наихудшим.
  if (!Number.isSafeInteger(maxBytes) || maxBytes <= 0 || !Number.isSafeInteger(maxIdLength) || maxIdLength <= 0 || maxIdLength > WORST_CASE_ID_LENGTH || !validId(id, maxIdLength)) throw new TypeError('createRpcFrame: недопустимые параметры кадра');
  const worstCaseId = worstIdFor(maxIdLength);
  // размер кадра с пустым результатом — литерал и примитивный id (без объектов и прототипов), вычисляется один раз при создании
  const probeBytes = Buffer.byteLength(`{"jsonrpc":"2.0","id":${JSON.stringify(id).replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029')},"result":{"content":[],"structuredContent":{}}}\n`, 'utf8');
  // idSlack: разность размеров кадра с худшим и с текущим id. Оболочка кадра `{"jsonrpc":"2.0","id":…,"result":…}\n` одинакова, id входит в неё один раз, экранирование не зависит от результата (допущение монотонного измерителя из контракта FrameContext), поэтому
  // разность равна разности записей двух ПРИМИТИВНЫХ id и не требует сериализации объектов при создании кадра (создание не обращается к унаследованным toJSON и геттерам). Число передаётся внутреннему входу
  // createFrameContext, который вычисляет его один раз и связывает с созданным контекстом (frameSlack); свойства idSlack у контекста нет.
  const slack = idBytes(worstCaseId) - idBytes(id);
  return createFrameContext({
    measure: (result) => ({ actual: result === LIMIT_PROBE ? probeBytes : frameBytes(result, id), max: maxBytes }),
    fitsWorstCase: (result) => frameBytes(result, worstCaseId) <= maxBytes,
    idSlack: () => slack,
  });
}
