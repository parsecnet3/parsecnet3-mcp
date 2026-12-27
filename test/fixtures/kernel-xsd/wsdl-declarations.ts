// Оснастка слоя XML/SOAP/кодеков (только для тестов): независимое построение деклараций из разбора WSDL тестовой оснасткой (`parseSchema` — построчный разбор, не генератор и не разборщик ядра).
// Не импортирует код этого слоя (кроме того, что проверяют тесты, который подключают сами тесты). Дополнительно: привязка, XML-ожидания и вспомогательные построители значений.
import type { ArrayTypeDecl, FieldDecl, QName, RecordType } from '../../../contracts/kernel.d.mts';
import { schema as factsSchema } from '../../helpers/wsdl-facts.ts';
import type { SchemaField } from '../../helpers/wsdl-golden.ts';

export const NS = 'http://parsec.ru/Parsec3IntergationService';
export const MS = 'http://microsoft.com/wsdl/types/';
export const XS = 'http://www.w3.org/2001/XMLSchema';
export const XSI = 'http://www.w3.org/2001/XMLSchema-instance';
/** Schema facts of the contract (names, types, occurrence) from the committed snapshot; the second contour compares it with the SDK file. */
export const schema = factsSchema;

export const q = (local: string, uri: string = NS): QName => ({ uri, local });

/** Тип поля WSDL `префикс:имя` → QName (пустой тип — xs:anyType). */
export function typeName(text: string | null): QName {
  if (text === null) return q('anyType', XS);
  const [prefix, local] = text.split(':');
  return q(local!, prefix === 's' ? XS : prefix === 's1' ? MS : NS);
}

export const fieldDecl = (f: SchemaField): FieldDecl => ({ name: q(f.name), type: typeName(f.type), min: f.min, max: f.max === Infinity ? 'unbounded' : f.max, nillable: f.nillable });

/** Объявления всех именованных типов по независимому разбору WSDL (в порядке схемы WSDL). */
export function independentDecls(): (RecordType | ArrayTypeDecl)[] {
  const out: (RecordType | ArrayTypeDecl)[] = [];
  for (const t of schema.complexType.values()) {
    const wrapper = !t.base && t.fields.length === 1 && t.fields[0]!.max > 1;
    out.push(wrapper ? { kind: 'array', name: q(t.name), item: fieldDecl(t.fields[0]!) }
      : { kind: 'record', name: q(t.name), base: t.base === null ? null : q(t.base), fields: t.fields.map(fieldDecl) });
  }
  return out;
}

/** Запись-обёртка элемента запроса или ответа операции (`GetHolidays`, `GetHolidaysResponse`). */
// `!`: имя обёртки взято из схемы (запрос или ответ операции).
export const wrapperDecl = (elementName: string): RecordType => ({ kind: 'record', name: q(elementName), base: null, fields: schema.element.get(elementName)!.fields.map(fieldDecl) });
export const bytes = (text: string): Uint8Array => new TextEncoder().encode(text);
