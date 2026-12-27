// Текстовые представления двоичных полей для проверки выдачи.
// Экспорты: utf16TextViews (частный помощник session-keys и operation-output).
// Потребляет: Buffer среды Node.

/** UTF-16LE/BE; при сравнении всего поля допускается только представление без пропущенных байтов. */
export function* utf16TextViews(binary: Uint8Array, { completeOnly = false }: { readonly completeOnly?: boolean } = {}): Generator<string, void, undefined> {
  const bytes = Buffer.from(binary.buffer, binary.byteOffset, binary.byteLength);
  for (const offset of completeOnly ? [0] : [0, 1]) {
    if (bytes.length - offset < 2) continue;
    const end = bytes.length - ((bytes.length - offset) % 2);
    if (completeOnly && end !== bytes.length) continue;
    yield bytes.toString('utf16le', offset, end);
    // swap16 работает над копией: исходное значение SDK остаётся неизменным.
    yield Buffer.from(bytes.subarray(offset, end)).swap16().toString('utf16le');
  }
}
