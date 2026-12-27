// Оснастка исполнителя операций: синтетические ДЕКЛАРАЦИИ типов (по контракту XsdTypeDecl) — построители и наборы, без какой-либо реализации кодека типов. Одни и те же декларации компилирует и двойник кодека
// (test/helpers/kernel-xsd-doubles.ts), и реальный кодек (`compileTypes`) при REAL_TYPE_LAYER=1. Типы, взятые из WSDL, повторяют его поля и кратность (ссылки на строки — в комментариях);
// «синтетические» — только для проверок ядра (двойные использования типа, массив сеансов) и в режиме реального кодека не входят в его WSDL_TYPES.
import type { ArrayTypeDecl, FieldDecl, KeyFieldRule, QName, RecordType, SimpleTypeDecl, XsdTypeDecl } from '../../contracts/kernel.d.mts';

export const NS = 'http://parsec.ru/Parsec3IntergationService';
export const MS = 'http://microsoft.com/wsdl/types/';
export const XS = 'http://www.w3.org/2001/XMLSchema';
export const q = (local: string, uri: string = NS): QName => ({ uri, local });
export const xsd = (local: string): QName => q(local, XS);
export const ms = (local: string): QName => q(local, MS);

/** Необязательные параметры поля: `minOccurs`, `maxOccurs`, `nillable` (по умолчанию 1, 1, false). */
export type FieldOptions = { min?: number; max?: number | 'unbounded'; nillable?: boolean };
export const field = (name: string, type: QName, { min = 1, max = 1, nillable = false }: FieldOptions = {}): FieldDecl => ({ name: q(name), type, min, max, nillable });
export const opt = (name: string, type: QName, opts: FieldOptions = {}): FieldDecl => field(name, type, { ...opts, min: 0 });
export const record = (local: string, base: string | null, fields: readonly FieldDecl[]): RecordType => ({ kind: 'record', name: q(local), base: base === null ? null : q(base), fields });
export const arrayOf = (local: string, item: FieldDecl): ArrayTypeDecl => ({ kind: 'array', name: q(local), item });
export const simpleEnum = (local: string, base: QName, enumeration: readonly string[]): SimpleTypeDecl => ({ kind: 'simple', name: q(local), base, enumeration });
export const BUILTIN_NAMES = Object.freeze([...['string', 'int', 'short', 'long', 'unsignedByte', 'unsignedInt', 'unsignedLong', 'boolean', 'dateTime', 'base64Binary', 'decimal', 'anyType'].map(xsd), ms('guid')]);

/** Типы WSDL (поля и кратность — как в закреплённом WSDL). */
export const WSDL_LIKE_TYPES: readonly XsdTypeDecl[] = Object.freeze([
  { kind: 'simple', name: ms('guid'), base: xsd('string') },                                                              // 3114–3119
  record('BaseObject', null, []),
  record('BaseResult', null, [field('Result', xsd('int')), opt('ErrorMessage', xsd('string'))]),                       // 211–216
  record('GuidResult', 'BaseResult', [field('Value', ms('guid'))]),                                                      // 202–210: Value обязателен
  record('StringResult', 'BaseResult', [opt('Value', xsd('string'))]),
  record('Session', null, [field('SessionID', ms('guid')), field('RootOrgUnitID', ms('guid')), field('RootTerritoryID', ms('guid'))]),   // 466–472
  record('SessionResult', 'BaseResult', [opt('Value', q('Session'))]),                                                   // 856–864
  record('Holiday', 'BaseObject', [opt('NAME', xsd('string')), field('MONTH', xsd('unsignedByte')), field('DAY', xsd('unsignedByte'))]),
  arrayOf('ArrayOfHoliday', opt('Holiday', q('Holiday'), { max: 'unbounded', nillable: true })),
  arrayOf('ArrayOfString', opt('string', xsd('string'), { max: 'unbounded' })),
  arrayOf('ArrayOfGuid', opt('guid', ms('guid'), { max: 'unbounded' })),                                                 // 274–278
  arrayOf('ArrayOfUnsignedInt', opt('unsignedInt', xsd('unsignedInt'), { max: 'unbounded' })),                           // 404–408
  record('BaseOrgUnit', 'BaseObject', [field('ID', ms('guid')), opt('NAME', xsd('string')), opt('DESC', xsd('string'))]),   // 152–160
  record('EventHistoryQueryParams', null, [                                                                              // 2573–2592: все поля
    opt('IDs', q('ArrayOfGuid')), field('ParentEventID', ms('guid'), { nillable: true }), field('StartDate', xsd('dateTime'), { nillable: true }), field('EndDate', xsd('dateTime'), { nillable: true }),
    field('StartTime0', xsd('dateTime'), { nillable: true }), field('EndTime0', xsd('dateTime'), { nillable: true }), field('StartTime1', xsd('dateTime'), { nillable: true }), field('EndTime1', xsd('dateTime'), { nillable: true }),
    opt('Territories', q('ArrayOfGuid')), opt('Operators', q('ArrayOfGuid')), opt('TransactionTypes', q('ArrayOfUnsignedInt')), opt('Organizations', q('ArrayOfGuid')), opt('Users', q('ArrayOfGuid')),
    field('EventsWithoutUser', xsd('boolean'), { nillable: true }), field('MaxResultSize', xsd('int'), { nillable: true }), field('UseLocalTime', xsd('boolean'))]),
  record('Blob', null, [field('DATA', xsd('base64Binary'))]),
  record('AnyHolder', null, [opt('VALUE', xsd('anyType'), { nillable: true })]),
]);
/** Синтетические типы: два использования одного типа, массив сеансов. */
export const SYNTHETIC_TYPES: readonly XsdTypeDecl[] = Object.freeze([
  record('Pair', null, [field('A', q('GuidResult')), field('B', q('GuidResult'))]),
  arrayOf('ArrayOfSession', opt('Session', q('Session'), { max: 'unbounded' })),
  record('SessionList', null, [opt('Sessions', q('ArrayOfSession'))]),
  arrayOf('ArrayOfGuidResult', opt('GuidResult', q('GuidResult'), { max: 'unbounded' })),
  record('GuidList', null, [opt('Items', q('ArrayOfGuidResult'))]),
]);
export const TYPES: readonly XsdTypeDecl[] = Object.freeze([...WSDL_LIKE_TYPES, ...SYNTHETIC_TYPES]);
export const KEY_RULES_LIKE: readonly KeyFieldRule[] = Object.freeze([{ declaringType: q('Session'), field: q('SessionID'), kind: 'session' }]);
