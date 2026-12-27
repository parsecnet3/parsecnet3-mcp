// Оснастка тестов защиты ключей редактирования: ПОЛНЫЕ текстовые формы ключа — те, из которых виден весь ключ (все 32 цифры GUID) — и УСЕЧЁННЫЕ «ядра» кодировок из leak-detect.valueNeedles
// (у них отрезаны группы по краям, и часть цифр потеряна). Отражением считается только полный ключ: полные формы обязаны находиться, усечённые — принятый остаток риска, отражением не считаются.
import { keyForms, valueNeedles } from './leak-detect.ts';

export const BINARY_GUID = 'fbfffffe-a9cd-4abc-8def-abcdfefafbff';
export const FOREIGN_BINARY_GUID = `12345678${BINARY_GUID.slice(8)}`;

/** RFC 4122 и порядок .NET: группы 4/2/2 байта разворачиваются отдельно. */
export function guidByteOrders(guid: string): Buffer[] {
  const [first, second, third, fourth, fifth] = guid.split('-') as [string, string, string, string, string];   // `as`: GUID — пять групп
  const reverseBytes = (group: string): string => group.match(/../g)!.reverse().join('');   // `!`: в группе есть пары знаков
  return [
    Buffer.from(first + second + third + fourth + fifth, 'hex'),
    Buffer.from(reverseBytes(first) + reverseBytes(second) + reverseBytes(third) + fourth + fifth, 'hex'),
  ];
}

/** Детерминированное разбиение разной ширины, включая группы из одного знака и разделители всех четырёх видов. */
export function spaceEncodedKey(text: string): string {
  const gaps = [' ', '\t', '\r', '\n', ' \t\r\n '];
  const groups: string[] = [];
  for (let at = 0, step = 0; at < text.length; step += 1) {
    const width = 1 + (step * 5 % 7);
    if (at > 0) groups.push(gaps[(step * 3) % gaps.length]!);   // `!`: индекс по модулю длины
    groups.push(text.slice(at, at + width));
    at += width;
  }
  return groups.join('');
}

/** Все записи ключа (регистр, без дефисов, скобки, urn:uuid) в полных текстовых формах: сырая, JSON-экранирование, base64/base64url (с padding и без) в трёх выравниваниях и с тремя хвостами, hex в обоих регистрах. */
export function completeForms(key: string): string[] {
  const out = new Set<string>();
  for (const form of keyForms(key)) {
    out.add(form);
    out.add(JSON.stringify(form).slice(1, -1));
    for (let head = 0; head < 3; head += 1) for (let tail = 0; tail < 3; tail += 1) {
      const bytes = Buffer.from(`${'.'.repeat(head)}${form}${'.'.repeat(tail)}`);
      const encoded = bytes.toString('base64');
      out.add(encoded);
      out.add(encoded.replace(/=+$/, ''));
      out.add(bytes.toString('base64url'));
    }
    const hex = Buffer.from(form).toString('hex');
    out.add(hex);
    out.add(hex.toUpperCase());
  }
  return [...out];
}
/** «Ядра» valueNeedles: фрагменты кодировок без краевых групп (теряются последние знаки ключа) — НЕ полные формы. */
export function truncatedCores(key: string): string[] {
  const complete = new Set(completeForms(key));
  const out = new Set<string>();
  for (const form of keyForms(key)) {
    const bytes = Buffer.from(form);
    const full = bytes.toString('base64');
    const six = new Set([form, JSON.stringify(form).slice(1, -1), full, full.replace(/=+$/, ''), bytes.toString('hex'), bytes.toString('hex').toUpperCase()]);
    for (const needle of valueNeedles(form)) if (!six.has(needle) && !complete.has(needle)) out.add(needle);
  }
  return [...out];
}
