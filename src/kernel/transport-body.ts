// Вспомогательный файл модуля transport: накопление тела ответа в ограниченной памяти.
// Экспорты: createBodyAccumulator.
// Потребляет: ничего. Память не зависит от разбиения ответа на порции: тело копируется в ОДИН растущий буфер (ёмкость удваивается, но не превышает остаток до max-soap-response),
// число выделений не больше log2(max/начальная ёмкость)+1 при любом числе порций (1 байт или 1 МиБ). Превышение проверяется ДО копирования: лишняя порция не копируется и буфер не растёт.

const INITIAL_CAPACITY = 16 * 1024;

/** Накопитель: `push` — `false`, если порция не помещается; `total` — принятые байты; `allocations` — число выделений; `result` — накопленное тело. */
export interface BodyAccumulator {
  push(chunk: Uint8Array): boolean;
  readonly total: number;
  readonly allocations: number;
  result(): Buffer;
}

/** `createBodyAccumulator(max)` → `{push(chunk) → boolean, total, allocations, result()}`; `push` возвращает `false` (ничего не копируя), если порция не помещается в остаток до `max`. */
export function createBodyAccumulator(max: number, initial = INITIAL_CAPACITY): BodyAccumulator {
  if (!Number.isSafeInteger(max) || max <= 0) throw new TypeError('createBodyAccumulator: недопустимый предел');
  let buffer = Buffer.allocUnsafeSlow(Math.min(max, initial));
  let total = 0, allocations = 1;
  return {
    push(chunk) {
      if (chunk.length > max - total) return false;                       // остаток проверяется ДО копирования и роста
      const need = total + chunk.length;
      if (need > buffer.length) {
        const grown = Buffer.allocUnsafeSlow(Math.min(max, Math.max(need, buffer.length * 2)));
        buffer.copy(grown, 0, 0, total);
        buffer = grown;
        allocations++;
      }
      Buffer.from(chunk.buffer, chunk.byteOffset, chunk.length).copy(buffer, total);
      total = need;
      return true;
    },
    get total() { return total; },
    get allocations() { return allocations; },
    result() { return buffer.subarray(0, total); },
  };
}
