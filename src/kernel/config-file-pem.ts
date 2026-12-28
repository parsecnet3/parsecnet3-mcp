// Вспомогательный файл модуля config-file: строгий разбор PEM-файла сертификатов для ключа `tls-ca-file`.
// Экспорты: parseCaPem, MAX_CA_CERTIFICATES.
// Потребляет: errors.ts (LaunchRefusal); node:crypto (X509Certificate — разбор DER). Ввода-вывода нет: текст приходит от config-file.ts (читатель с пределом 1 МиБ).
// Файл — от 1 до 64 блоков `CERTIFICATE` и ТОЛЬКО они: между блоками допустимы лишь пустые строки; приватный ключ, любой другой тип PEM, текст до/после/внутри блока, повреждённое
// основание base64 и блок, не разбираемый как X.509, отвергаются целиком (`config_invalid_value` по ключу `tls-ca-file`, без пути, содержимого и исходного исключения).
// Результат — массив нормализованных PEM-строк по разобранному DER (повтор одного сертификата сводится к одному). Разобранный сертификат обязан занимать ВЕСЬ декодированный блок: хвост после DER отвергается.

import { X509Certificate } from 'node:crypto';
import { LaunchRefusal } from './errors.ts';

export const MAX_CA_CERTIFICATES = 64;
const BEGIN = '-----BEGIN CERTIFICATE-----';
const END = '-----END CERTIFICATE-----';
const BODY_LINE = /^[A-Za-z0-9+/]+={0,2}$/;
const MAX_LINE = 1024;
// Явная подпись `never`: по ней вызовы отказа сужают типы после проверки.
const bad: () => never = () => { throw new LaunchRefusal({ code: 'config_invalid_value', flag: 'tls-ca-file' }); };

/** Блоки по строкам: конечный автомат без возвратов; любая строка вне блока, кроме пустой, и любая строка тела не из алфавита base64 — отказ. */
function blocksOf(text: string): string[] {
  const blocks: string[] = [];
  let body: string[] | null = null;
  for (const raw of text.split('\n')) {
    const line = raw.endsWith('\r') ? raw.slice(0, -1) : raw;
    if (line.length > MAX_LINE) bad();
    if (body === null) {
      if (line.trim() === '') continue;
      if (line !== BEGIN) bad();              // приватный ключ, иной тип PEM, комментарий, мусор
      body = [];
    } else if (line === END) {
      if (body.length === 0) bad();
      blocks.push(body.join(''));
      if (blocks.length > MAX_CA_CERTIFICATES) bad();
      body = null;
    } else if (BODY_LINE.test(line)) body.push(line);
    else bad();                                // BEGIN внутри блока, посторонний текст, пробелы в строке тела
  }
  if (body !== null || blocks.length === 0) bad();   // оборванный блок либо ни одного сертификата
  return blocks;
}

/** Строгий разбор: канонический base64 → DER → X.509. Возвращает замороженный массив PEM (`X509Certificate.toString()`), порядок файла сохраняется. */
export function parseCaPem(text: unknown): readonly string[] {
  if (typeof text !== 'string') bad();
  const seen = new Set<string>(), out: string[] = [];
  for (const base64 of blocksOf(text)) {
    const der = Buffer.from(base64, 'base64');
    if (der.length === 0 || der.toString('base64') !== base64) bad();   // не канонический base64 (лишние биты, неверное заполнение)
    let pem: string;
    try {
      const x509 = new X509Certificate(der);
      // X509Certificate принимает хвост после DER (проверено на Node 26.14.0): байты разобранного сертификата обязаны совпасть со всем декодированным блоком
      if (!x509.raw.equals(der)) bad();
      pem = x509.toString();
    } catch { bad(); }
    if (!seen.has(pem)) { seen.add(pem); out.push(pem); }
  }
  return Object.freeze(out);
}
