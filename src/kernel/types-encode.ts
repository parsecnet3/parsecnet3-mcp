// Вспомогательный модуль types.ts: кодирование типизированного JSON-входа в события XML по декларациям WSDL. Не экспортируется из index.ts.
// Экспорты: encodeTopFields.
// Потребляет: types-table.ts (модель типов), types-sink.ts, types-any.ts, types-xsd.ts, types-errors.ts; FieldDecl, QName, RecordType, ResolvedField, WireNode (contracts/kernel.d.mts, типы). Отсутствие ключа — нет элемента; null — только xsi:nil у nillable позиции; `[]` у повторяемого поля — ноль элементов.
// Производный тип: `$type` — локальное имя объявленного наследника (базовая ветвь `$type` не допускает); в проводе — xsi:type с QName наследника. Кодировщик пишет в приёмник (open/text/close): без приёмника
// собирает WireNode, а SOAP-писатель считает фактический XML (байты, узлы, глубина) ДО материализации строк.

import type { FieldDecl, QName, RecordType, ResolvedField, WireNode } from '../../contracts/kernel.d.mts';
import { emitAny, emitNil } from './types-any.ts';
import { invalidArguments } from './types-errors.ts';
import { type NodeSink, type Sink, type SinkLimits, createNodeSink } from './types-sink.ts';
import { type ArrayEntry, type Info, type RecordEntry, type SimpleEntry, type TableModel, infoOf } from './types-table.ts';
import { XSI } from './types-xsd.ts';

/** Третий аргумент `encodeFields` (внутренний): приёмник событий либо пределы сборщика WireNode. */
export type EncodeOptions = { readonly sink: Sink } | (SinkLimits & { readonly sink?: undefined });

const TYPE_ATTR: QName = Object.freeze({ uri: XSI, local: 'type' });
const plain = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value) && [Object.prototype, null].includes(Object.getPrototypeOf(value));

function emitSimple(sink: Sink, field: FieldDecl, entry: SimpleEntry, value: unknown): void {
  const lexical = entry.codec.format(value);
  if (lexical === null) throw invalidArguments();
  sink.open(field.name, []);
  sink.text(lexical);
  sink.close();
}

function itemCount(field: FieldDecl, count: number): void {
  if (count < field.min || (field.max !== 'unbounded' && count > field.max)) throw invalidArguments();
}

function emitArray(model: TableModel, entry: ArrayEntry, field: FieldDecl, value: unknown, sink: Sink): void {
  if (!Array.isArray(value)) throw invalidArguments();
  itemCount(entry.item, value.length);
  sink.open(field.name, []);
  for (const item of value) emitItem(model, entry.item, item, sink, true);
  sink.close();
}

function concreteRecord(declared: RecordEntry, value: Record<string, unknown>): RecordEntry {
  if (!Object.hasOwn(value, '$type')) return declared;
  const found = typeof value.$type === 'string' ? declared.descendants.find((entry) => entry.name.local === value.$type) : undefined;
  if (found === undefined) throw invalidArguments();
  return found;
}

function emitObject(model: TableModel, entry: RecordEntry, value: Record<string, unknown>, sink: Sink): void {
  let known = 0;
  for (const field of entry.fields) {
    if (!Object.hasOwn(value, field.name.local)) {
      if (field.min >= 1) throw invalidArguments();
      continue;
    }
    known += 1;
    emitField(model, field, value[field.name.local], sink);
  }
  if (known + (Object.hasOwn(value, '$type') ? 1 : 0) !== Object.keys(value).length) throw invalidArguments();
}

function emitRecord(model: TableModel, declared: RecordEntry, field: FieldDecl, value: unknown, sink: Sink): void {
  if (!plain(value)) throw invalidArguments();
  const entry = concreteRecord(declared, value);
  sink.open(field.name, entry === declared ? [] : [Object.freeze({ name: TYPE_ATTR, value: entry.name })]);
  emitObject(model, entry, value, sink);
  sink.close();
}

function emitItem(model: TableModel, field: FieldDecl, value: unknown, sink: Sink, inArray: boolean): void {
  if (value === null) {
    if (!field.nillable) throw invalidArguments(field.min === 0 && !inArray ? 'omit_field' : undefined);
    return emitNil(sink, field.name);
  }
  const entry = model.typeOf(field);
  if (entry.kind === 'simple') return emitSimple(sink, field, entry, value);
  if (entry.kind === 'any') return emitAny(sink, field, value, model);
  if (entry.kind === 'array') return emitArray(model, entry, field, value, sink);
  return emitRecord(model, entry, field, value, sink);
}

/** Элементы одного поля: повторяемое поле — массив, остальные — один элемент. */
function emitField(model: TableModel, field: FieldDecl, value: unknown, sink: Sink): void {
  if (field.max === 1) return emitItem(model, field, value, sink, false);
  if (!Array.isArray(value)) throw invalidArguments();
  itemCount(field, value.length);
  for (const item of value) emitItem(model, field, item, sink, true);
  return undefined;
}

function checkFields(entry: RecordEntry, fields: readonly ResolvedField[]): void {
  if (!Array.isArray(fields)) throw new TypeError('encodeFields: fields — массив ResolvedField');
  let previous = -1;
  const present = new Set<FieldDecl>();
  for (const resolved of fields) {
    const index = resolved !== null && typeof resolved === 'object' ? entry.order.get(resolved.field) : undefined;
    if (index === undefined || index <= previous) throw new TypeError('encodeFields: поле не принадлежит типу, повторено или нарушает порядок WSDL');
    previous = index;
    present.add(resolved.field);
  }
  for (const field of entry.fields) if (field.min >= 1 && !present.has(field)) throw invalidArguments();
}

/**
 * Поля запроса в порядке последовательности WSDL: `type` — привязанная запись, `fields` — ResolvedField. `options.sink` — приёмник событий (SOAP-писатель; тогда возвращается `undefined`);
 * иначе `options` — пределы {maxDepth, maxNodes, baseDepth} сборщика WireNode (по умолчанию 64 / 100 000 / 0), результат — массив WireNode.
 */
export function encodeTopFields(type: RecordType, fields: readonly ResolvedField[], options: { readonly sink: Sink }): undefined;
export function encodeTopFields(type: RecordType, fields: readonly ResolvedField[], options?: (SinkLimits & { readonly sink?: undefined }) | null): readonly WireNode[];
export function encodeTopFields(type: RecordType, fields: readonly ResolvedField[], options?: EncodeOptions | null): readonly WireNode[] | undefined;
export function encodeTopFields(type: RecordType, fields: readonly ResolvedField[], options?: EncodeOptions | null): readonly WireNode[] | undefined {
  const info = infoOf(type);
  const entry = info === undefined || info.owner !== undefined ? undefined : info.model.resolve(type.name);
  if (entry === undefined || entry.kind !== 'record' || entry.decl !== type) throw new TypeError('encodeFields: type — привязанная запись (CodecTable.bind)');
  checkFields(entry, fields);
  const external = options !== undefined && options !== null && options.sink !== undefined;
  const sink = external ? options.sink : createNodeSink((options ?? undefined) as SinkLimits | undefined);
  for (const resolved of fields) emitField((info as Info).model, resolved.field, resolved.value, sink);
  return external ? undefined : (sink as NodeSink).nodes();
}
