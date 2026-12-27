/** Сериализация одной строки кадра: без \n внутри; U+2028/2029 экранируются. */
export function serializeLine(message: unknown): string {
  return JSON.stringify(message).replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
}
