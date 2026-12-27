// XSD-кодеки строго по WSDL.
// Экспорты: compileTypes, encodeFields, decodeRecord, typeModelOf; isDerivedType, acceptsExplicitLexical и normalizeExplicitWhitespace — для квитанции исполнителя операций (operation-exec.ts).
// Потребляет: XsdTypeDecl, RecordType, CodecTable (bind, rootKind), ResolvedField, WireNode, LexicalView, XmlNode, JsonObject, TypeModel (contracts/kernel.d.mts, типы); xml.ts; листья errors.ts, shared.ts (через types-*.ts).
// Модуль не делает ввода-вывода и не читает WSDL: объявления даёт библиотека WSDL_TYPES. Кодеки: types-xsd.ts (простые), types-any.ts (anyType), types-encode.ts, types-decode.ts; таблица — types-table.ts.
// `encodeFields` принимает необязательный третий аргумент — ВНУТРЕННЮЮ деталь, не часть контракта: приёмник событий `{sink}` (его подставляет `encodeSoap`) либо пределы сборщика WireNode {maxDepth, maxNodes, baseDepth}.
// `typeModelOf` — узкая замороженная проекция модели типов привязанной декларации (owner, resolve, typeOf) для soap.ts и schema.ts; объявлена в contracts/kernel.d.mts.

import type { CodecTable, JsonObject, LexicalView, RecordType, ResolvedField, TypeModel, WireNode, XmlNode, XsdTypeDecl } from '../../contracts/kernel.d.mts';
import { decodeTopRecord } from './types-decode.ts';
import { type EncodeOptions, encodeTopFields } from './types-encode.ts';
import type { Sink, SinkLimits } from './types-sink.ts';
import { createTable, typeModelOf as modelOf } from './types-table.ts';

export { isDerivedType } from './types-hierarchy.ts';
export { acceptsExplicitLexical, normalizeExplicitWhitespace } from './types-xsd.ts';

/** Таблица кодеков по декларациям (WSDL_TYPES и др.): все QName разрешаются при компиляции, неразрешимый — TypeError. */
export function compileTypes(decls: readonly XsdTypeDecl[]): CodecTable {
  return createTable(decls);
}

/** Закодированные элементы полей запроса (WireNode) в порядке WSDL; `type` и `fields[i].field` привязаны через `CodecTable.bind`. */
export function encodeFields(type: RecordType, fields: readonly ResolvedField[], limits: { readonly sink: Sink }): undefined;
export function encodeFields(type: RecordType, fields: readonly ResolvedField[], limits?: (SinkLimits & { readonly sink?: undefined }) | null): readonly WireNode[];
export function encodeFields(type: RecordType, fields: readonly ResolvedField[], limits?: EncodeOptions | null): readonly WireNode[] | undefined;
export function encodeFields(type: RecordType, fields: readonly ResolvedField[], limits?: EncodeOptions | null): readonly WireNode[] | undefined {
  return encodeTopFields(type, fields, limits);
}

/** Запись из узла ответа: `{value, lexical}`; пути LexicalView — относительно `value`. */
export function decodeRecord(type: RecordType, node: XmlNode): { value: JsonObject; lexical: LexicalView } {
  return decodeTopRecord(type, node);
}

/** Проекция модели типов ТАБЛИЦЫ самого значения (привязанная декларация или поле); для копии и непривязанного значения — `undefined`; чужое поле отвергает `typeOf` проекции. */
export function typeModelOf(value: unknown): TypeModel | undefined {
  return modelOf(value);
}
