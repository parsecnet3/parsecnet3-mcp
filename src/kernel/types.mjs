// XSD-кодеки строго по WSDL.
// Экспорты: compileTypes, encodeFields, decodeRecord, typeModelOf; isDerivedType, acceptsExplicitLexical и normalizeExplicitWhitespace — для квитанции исполнителя операций (operation-exec.mjs).
// Потребляет: XsdTypeDecl, RecordType, CodecTable (bind, rootKind), ResolvedField, WireNode, LexicalView, XmlNode (contracts/kernel.d.mts); xml.mjs; листья errors.mjs, shared.mjs (через types-*.mjs).
// Модуль не делает ввода-вывода и не читает WSDL: объявления даёт библиотека WSDL_TYPES. Кодеки: types-xsd.mjs (простые), types-any.mjs (anyType), types-encode.mjs, types-decode.mjs; таблица — types-table.mjs.
// `encodeFields` принимает необязательный третий аргумент — ВНУТРЕННЮЮ деталь, не часть контракта: приёмник событий `{sink}` (его подставляет `encodeSoap`) либо пределы сборщика WireNode {maxDepth, maxNodes, baseDepth}.
// `typeModelOf` — узкая замороженная проекция модели типов привязанной декларации (owner, resolve, typeOf) для soap.mjs и schema.mjs; объявлена в contracts/kernel.d.mts.

import { decodeTopRecord } from './types-decode.mjs';
import { encodeTopFields } from './types-encode.mjs';
import { createTable, typeModelOf as modelOf } from './types-table.mjs';

export { isDerivedType } from './types-hierarchy.mjs';
export { acceptsExplicitLexical, normalizeExplicitWhitespace } from './types-xsd.mjs';

/** Таблица кодеков по декларациям (WSDL_TYPES и др.): все QName разрешаются при компиляции, неразрешимый — TypeError. */
export function compileTypes(decls) {
  return createTable(decls);
}

/** Закодированные элементы полей запроса (WireNode) в порядке WSDL; `type` и `fields[i].field` привязаны через `CodecTable.bind`. */
export function encodeFields(type, fields, limits) {
  return encodeTopFields(type, fields, limits);
}

/** Запись из узла ответа: `{value, lexical}`; пути LexicalView — относительно `value`. */
export function decodeRecord(type, node) {
  return decodeTopRecord(type, node);
}

/** Проекция модели типов ТАБЛИЦЫ самого значения (привязанная декларация или поле); для копии и непривязанного значения — `undefined`; чужое поле отвергает `typeOf` проекции. */
export function typeModelOf(value) {
  return modelOf(value);
}
