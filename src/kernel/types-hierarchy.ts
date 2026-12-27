// Проверка совместимости явного xsi:type по общей иерархии XSD/WSDL.
// Экспорты: isDerivedType. Потребляет: types-xsd.ts (XS); поиск декларации WSDL передаётся вызывающим.
// Источник встроенных типов: W3C XML Schema 1.0 Part 2, §3 и приложение A, https://www.w3.org/TR/2004/REC-xmlschema-2-20041028/#datatype-hierarchy.

import type { QName, XsdTypeDecl } from '../../contracts/kernel.d.mts';
import { XS } from './types-xsd.ts';

const anyType: QName = Object.freeze({ uri: XS, local: 'anyType' });
const anySimpleType: QName = Object.freeze({ uri: XS, local: 'anySimpleType' });
const xsd = (local: string): QName => Object.freeze({ uri: XS, local });
const XSD_BASES = Object.freeze(new Map<string, QName | null>([
  ['anyType', null],
  ['anySimpleType', anyType],
  ...['string', 'boolean', 'decimal', 'float', 'double', 'duration', 'dateTime', 'time', 'date', 'gYearMonth', 'gYear', 'gMonthDay', 'gDay', 'gMonth',
    'hexBinary', 'base64Binary', 'anyURI', 'QName', 'NOTATION', 'NMTOKENS', 'IDREFS', 'ENTITIES'].map((local): [string, QName] => [local, anySimpleType]),
  ['normalizedString', xsd('string')],
  ['token', xsd('normalizedString')],
  ['language', xsd('token')],
  ['Name', xsd('token')],
  ['NMTOKEN', xsd('token')],
  ['NCName', xsd('Name')],
  ['ID', xsd('NCName')],
  ['IDREF', xsd('NCName')],
  ['ENTITY', xsd('NCName')],
  ['integer', xsd('decimal')],
  ['long', xsd('integer')],
  ['int', xsd('long')],
  ['short', xsd('int')],
  ['byte', xsd('short')],
  ['nonNegativeInteger', xsd('integer')],
  ['unsignedLong', xsd('nonNegativeInteger')],
  ['unsignedInt', xsd('unsignedLong')],
  ['unsignedShort', xsd('unsignedInt')],
  ['unsignedByte', xsd('unsignedShort')],
  ['positiveInteger', xsd('nonNegativeInteger')],
  ['nonPositiveInteger', xsd('integer')],
  ['negativeInteger', xsd('nonPositiveInteger')],
]));

/** Неизвестный QName несовместим даже с собой. Для WSDL используем объявленную базу; массивы и записи без базы происходят от anyType. */
export function isDerivedType(actual: QName, expected: QName, declOf: (name: QName) => XsdTypeDecl | undefined): boolean {
  for (let current: QName | null = actual; current !== null;) {
    let base: QName | null | undefined;
    if (current.uri === XS) {
      base = XSD_BASES.get(current.local);
    } else {
      const decl = declOf(current);
      if (decl !== undefined) base = (decl as { readonly base?: QName | null }).base ?? (decl.kind === 'simple' ? anySimpleType : anyType);
    }
    if (base === undefined) return false;
    if (current.uri === expected.uri && current.local === expected.local) return true;
    current = base;
  }
  return false;
}
