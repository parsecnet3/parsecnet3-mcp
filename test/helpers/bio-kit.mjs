// Оснастка тестов биометрических операций (S1): независимые построители BioIdentifier — разметка ответа макета, ожидаемые поля запроса и ожидаемый data. Код из src/ не импортируется:
// ожидание строится из исходных лексических значений и стандартного Buffer (канонический base64 = Buffer.toString('base64')), поэтому не повторяет ошибку кодека. Значения только синтетические.
//   const xml = bioXml('BioIdentifier', bioFields({ BIO_DESCRIPTOR: 'QUJD  RA==' }));       // разметка элемента в ответе
//   const data = bioData(bioFields({ BIO_DESCRIPTOR: 'QUJD  RA==' }));                     // ожидаемая запись в data (дескриптор канонический)
import { nilElement, recordXml, wrap } from './op-kit.mjs';

export const G = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
export const FIELD_ORDER = Object.freeze(['IDENTIFIER_ID', 'PERSON_ID', 'SYSTEM_ID', 'BIO_ID', 'BIO_DESCRIPTOR']);
/** Каноническая форма base64 для БАЙТОВ шаблона (независимо от кодека испытуемого кода). */
export const b64 = (bytes) => Buffer.from(bytes).toString('base64');
/** Канонизация лексики XSD: схлопнуть пробельные символы (допустимо XSD), проверить декодированием обратно — только для тестовых значений. */
export const canonical = (lexical) => Buffer.from(lexical.replace(/[ \t\r\n]+/g, ''), 'base64').toString('base64');

/** Поля BioIdentifier в порядке WSDL; `extra` — замены и пропуски (undefined — поле пропущено). */
export function bioFields(extra = {}) {
  const base = { IDENTIFIER_ID: G(0x11), PERSON_ID: G(0xa1), SYSTEM_ID: 'SYS-1', BIO_ID: 'BIO-1', BIO_DESCRIPTOR: 'AQID' };
  const merged = { ...base, ...extra };
  return FIELD_ORDER.map((key) => [key, merged[key]]);
}
/** Ожидаемые поля запроса (`[имя, значение]`) вложенной записи: пропущенные поля опущены, значения — как заданы на входе. */
export const bioRequestField = (element, fields) => [element, fields.filter(([, value]) => value !== undefined)];
/** Разметка элемента записи в ответе макета (с необязательным xsi:type — для негативных сценариев). */
export const bioXml = (element, fields, type) => recordXml(element, fields, type);
/** Ожидаемая запись data: все поля под WSDL-именами, дескриптор — каноническая форма; пропущенные поля отсутствуют. */
export const bioData = (fields) => Object.fromEntries(fields.filter(([, value]) => value !== undefined).map(([key, value]) => [key, key === 'BIO_DESCRIPTOR' ? canonical(value) : value]));
/** Ответ метода-массива: элементы — поля (запись) либо null (nil-позиция). */
export const bioArray = (operation, items, element = 'BioIdentifier') => wrap(`${operation}Result`, items.map((fields) => (fields === null ? nilElement(element) : bioXml(element, fields))).join(''));
export const bioArrayData = (items) => items.map((fields) => (fields === null ? null : bioData(fields)));
