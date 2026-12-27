// Вспомогательный файл модуля pagination: арифметика размера кадра страницы без построения кандидатов.
// Экспорты: sumsOf, extraOf, farthestEnd.
// Потребляет: ничего (чистые функции; кадр, измеритель и счёт работы — в pagination.ts).
// Размер кадра страницы = ОБОЛОЧКА (пустые данные: поля page, warnings, close, id, цифры позиций, курсор либо complete — измеряется реальным измерителем) + ВКЛАД ДАННЫХ. Данные входят в кадр
// ДВАЖДЫ: в `structuredContent` и в строку `content[0].text`, которая при сериализации кадра экранируется ещё раз. Вклад считается по сериализатору RPC (JSON без LF, U+2028/U+2029 экранируются):
//  — json-bytes: фрагмент из n байт — base64 из 4·ceil(n/3) символов без экранирования, вклад 8·ceil(n/3);
//  — base64: n групп — 4n символов, вклад 8n;
//  — utf8: n байт дают n байт в каждой копии плюс добавки экранирования символа (в двух копиях вместе): `"` и `\` — 4; \b \t \n \f \r — 3; прочие управляющие — 11; U+2028/U+2029 — 6;
//  — items: сумма по позициям 2·(байты JSON позиции + 3·число U+2028/U+2029) + число `"` и `\` в JSON позиции (второе экранирование копии в `content`) и запятые (n−1 на копию).
// Модель — ПРЕДСКАЗАНИЕ: pagination.ts сверяет её с реальным измерителем для каждой выдаваемой страницы и при расхождении возвращается к прежнему поиску по пробам.

import type { Json } from '../../contracts/kernel.d.mts';

/** Часть снимка, которую читает модель: режим и число единиц; у `utf8` ещё и байты (экранирование считается по ним). */
export type ModelSnap =
  | { readonly mode: 'items'; readonly total: number }
  | { readonly mode: 'base64'; readonly total: number }
  | { readonly mode: 'json-bytes'; readonly total: number }
  | { readonly mode: 'utf8'; readonly total: number; readonly buf: Uint8Array };
/** Накопленные суммы по позициям `items`: байты JSON (нижняя граница данных) и вклад позиций в кадр. */
export interface ItemSums { readonly json: Float64Array; readonly frame: Float64Array }
/** Размер кадра страницы [start,end) по модели, для начала и конца в единицах режима. */
export type SizeOf = (start: number, end: number) => number;

const ESCAPE_CAP = 1 << 20;            // utf8: больше стольких экранируемых символов — модель не строится (память прохода), работает прежний поиск
const SEPARATORS = /[\u2028\u2029]/g;

/** Один линейный проход по позициям items: накопленные байты JSON (нижняя граница данных) и накопленный вклад позиций в кадр (без запятых). */
export function sumsOf(items: readonly Json[]): ItemSums {
  const json = new Float64Array(items.length + 1);
  const frame = new Float64Array(items.length + 1);
  for (let i = 0; i < items.length; i += 1) {
    const text = JSON.stringify(items[i]) ?? 'null';
    const bytes = Buffer.byteLength(text);
    const separators = text.search(SEPARATORS) < 0 ? 0 : (text.match(SEPARATORS)?.length ?? 0);
    const escaped = JSON.stringify(text).length - 2 - text.length;          // `"` и `\` внутри JSON позиции: второе экранирование копии в content.text
    json[i + 1] = json[i]! + bytes;   // `!`: i < items.length, массивы длиной items.length + 1
    frame[i + 1] = frame[i]! + 2 * (bytes + 3 * separators) + escaped;
  }
  return { json, frame };
}

/** Экранируемые байты utf8-буфера: позиции первого байта символа и накопленная добавка (в двух копиях кадра); `null` — слишком много. */
function escapesOf(buf: Uint8Array): { readonly pos: number[]; readonly acc: number[] } | null {
  const pos: number[] = [];
  const acc: number[] = [0];
  for (let i = 0; i < buf.length; i += 1) {
    const b = buf[i]!;   // `!`: i < buf.length
    let add = 0;
    if (b < 0x20) add = b === 8 || b === 9 || b === 10 || b === 12 || b === 13 ? 3 : 11;
    else if (b === 0x22 || b === 0x5c) add = 4;
    else if (b === 0xe2 && buf[i + 1] === 0x80 && (buf[i + 2] === 0xa8 || buf[i + 2] === 0xa9)) add = 6;
    if (add === 0) continue;
    if (pos.length >= ESCAPE_CAP) return null;
    pos.push(i);
    acc.push(acc[acc.length - 1]! + add);   // `!`: acc начинается с 0
  }
  return { pos, acc };
}
/** Число экранируемых символов с позицией меньше `at` (первый индекс, где pos[i] ≥ at). `!`: lo ≤ mid < hi ≤ pos.length. */
function below(pos: readonly number[], at: number): number {
  let lo = 0;
  let hi = pos.length;
  while (lo < hi) { const mid = (lo + hi) >> 1; if (pos[mid]! < at) lo = mid + 1; else hi = mid; }
  return lo;
}

/** Вклад данных страницы [start,end) в кадр (байты, обе копии) по режиму снимка; `null` — модель для этого снимка не строится. */
export function extraOf(snap: ModelSnap, sums: ItemSums | undefined): SizeOf | null {
  if (snap.mode === 'json-bytes') return (start, end) => 8 * Math.ceil((end - start) / 3);
  if (snap.mode === 'base64') return (start, end) => 8 * (end - start);
  if (snap.mode === 'items') return (start, end) => (end > start ? sums!.frame[end]! - sums!.frame[start]! + 2 * (end - start - 1) : 0);   // `!`: у items суммы заданы (planner); границы внутри массива сумм
  const escapes = escapesOf(snap.buf);
  if (escapes === null) return null;
  return (start, end) => 2 * (end - start) + escapes.acc[below(escapes.pos, end)]! - escapes.acc[below(escapes.pos, start)]!;   // `!`: below ≤ pos.length = acc.length - 1
}

/**
 * Наибольший конец страницы от `start`, кадр которой по модели (`sizeOf(start,end)`) не больше `target`; `start` — если не помещается ни одна. Завершающая страница (без курсора) проверяется первой:
 * размер кадра по длине страницы не монотонен (курсор исчезает). Остальные концы — двоичным поиском по числу единиц (границы режима — `endOf`); размер не убывает с ростом конца.
 */
export function farthestEnd<Snap extends { readonly total: number }>(snap: Snap, sizeOf: SizeOf, endOf: (snap: Snap, start: number, n: number) => number, start: number, target: number): number {
  if (sizeOf(start, snap.total) <= target) return snap.total;
  let lo = 0;
  let hi = snap.total - 1 - start;
  const fits = (n: number): boolean => { const end = endOf(snap, start, n); return end === start || sizeOf(start, end) <= target; };
  while (lo < hi) { const mid = lo + ((hi - lo + 1) >> 1); if (fits(mid)) lo = mid; else hi = mid - 1; }
  return endOf(snap, start, lo);
}
