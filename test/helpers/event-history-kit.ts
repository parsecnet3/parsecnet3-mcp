// Оснастка тестов истории событий (события из архива: OpenEventHistorySession, GetEventHistoryResultCount, GetEventHistoryResult, CloseEventHistorySession — S2; GetEvents — S1): независимые построители ответов макета
// и ожидаемых полей запроса. Код из src/ не импортируется (кроме реестра для получения операций): разметка — expected-xml.ts и op-kit.ts, поэтому ожидание не повторяет ошибку кодека. Службы нет, значения синтетические.
//   const params = paramsFields({ UseLocalTime: true });                       // ожидаемые поля parameters в порядке WSDL (для request({ fields }))
//   const xml = eventObjectXml([anyTyped('xs:string', 'a'), anyNil()]);        // элемент ответа EventObject
import type { SoapVersion } from '../../contracts/kernel.d.mts';
import { request } from './expected-xml.ts';
import type { FieldEntry } from './expected-xml.ts';
import { xmlReply } from './integ-samples.ts';
import { XSI, nilElement, tag, wrap } from './op-kit.ts';
import { SKEYS } from './session-kit.ts';

export { SKEYS };
export const REPORT_KEY = '939393ab-9393-4393-8393-9393939393cd';
export const G = (n: number): string => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
export const NIL_GUID = '00000000-0000-0000-0000-000000000000';
export const VERSIONS = Object.freeze(['1.1', '1.2'] as const);
export const XS_DECL = 'xmlns:xs="http://www.w3.org/2001/XMLSchema"';

/** Девять обязательных nillable-полей EventHistoryQueryParams и обязательный UseLocalTime — минимальный допустимый вход (все nil, UseLocalTime=false). */
export const NIL_PARAMS = Object.freeze({ ParentEventID: null, StartDate: null, EndDate: null, StartTime0: null, EndTime0: null, StartTime1: null, EndTime1: null, EventsWithoutUser: null, MaxResultSize: null, UseLocalTime: false });
/** Порядок полей parameters по xs:sequence типа EventHistoryQueryParams в WSDL. */
export const PARAM_ORDER: readonly string[] = Object.freeze(['IDs', 'ParentEventID', 'StartDate', 'EndDate', 'StartTime0', 'EndTime0', 'StartTime1', 'EndTime1', 'Territories', 'Operators', 'TransactionTypes', 'Organizations', 'Users', 'EventsWithoutUser', 'MaxResultSize', 'UseLocalTime']);
const ARRAY_ITEM: Readonly<Record<string, string>> = Object.freeze({ IDs: 'guid', Territories: 'guid', Operators: 'guid', Organizations: 'guid', Users: 'guid', TransactionTypes: 'unsignedInt' });
/** Ожидаемое поле запроса `parameters` (формат expected-xml): массивы — вложенные элементы по типу элемента WSDL, значение undefined — поле пропущено, null — xsi:nil. */
/** Параметры отчёта: имя поля → значение (скаляр, `null` — nil, массив — вложенные элементы). */
export type EventParams = { readonly [name: string]: string | number | boolean | null | (string | number)[] | undefined };
export function paramsFields(params: EventParams): FieldEntry[] {
  // `!`: тип элемента задан для каждого из массивов PARAM_ORDER.
  return PARAM_ORDER.filter((name) => params[name] !== undefined).map((name): FieldEntry => [name, Array.isArray(params[name]) ? params[name].map((item): FieldEntry => [ARRAY_ITEM[name]!, item]) : params[name]]);
}
/** Ожидаемое тело POST OpenEventHistorySession (ключ сеанса — ключ макета). */
export const openBody = (version: SoapVersion, params?: EventParams, key: string = SKEYS.session) => request({ version, method: 'OpenEventHistorySession', fields: [['sessionID', key], ...(params === undefined ? [] : [['parameters', paramsFields(params)] as const])] });
export const countBody = (version: SoapVersion, key: string = SKEYS.session, report: string = SKEYS.report) => request({ version, method: 'GetEventHistoryResultCount', fields: [['sessionID', key], ['eventHistorySessionID', report]] });
export const closeBody = (version: SoapVersion, key: string = SKEYS.session, report: string = SKEYS.report) => request({ version, method: 'CloseEventHistorySession', fields: [['sessionID', key], ['eventHistorySessionID', report]] });
export const resultBody = (version: SoapVersion, { fields, offset, count }: { fields?: readonly string[] | undefined; offset: number; count: number }, key: string = SKEYS.session, report: string = SKEYS.report) => request({ version, method: 'GetEventHistoryResult',
  fields: [['sessionID', key], ['eventHistorySessionID', report], ...(fields === undefined ? [] : [['fields', fields.map((id) => ['guid', id] as const)] as const]), ['offset', offset], ['count', count]] });

// ───────────── ответы макета ─────────────
/** Маркер «элемент пропущен» (значение undefined в деструктуризации с умолчанием означало бы «умолчание»). */
export const OMIT = Symbol('omit');
/** Результат открытия отчёта (GuidResult): Result, ErrorMessage?, Value? (по умолчанию — ключ отчёта макета; OMIT — элемент пропущен, null — xsi:nil). */
export function openReply({ result = 0, message, value = SKEYS.report, version = '1.1' }: { result?: number | string; message?: string | undefined; value?: string | null | typeof OMIT; version?: SoapVersion } = {}) {
  const valueXml = value === OMIT ? '' : value === null ? nilElement('Value') : tag('Value', value);
  return xmlReply('OpenEventHistorySession', wrap('OpenEventHistorySessionResult', `${tag('Result', result)}${message === undefined ? '' : tag('ErrorMessage', message)}${valueXml}`), version);
}
export const countReply = (text: string | undefined, version: SoapVersion = '1.1') => xmlReply('GetEventHistoryResultCount', text === undefined ? '' : `<GetEventHistoryResultCountResult>${text}</GetEventHistoryResultCountResult>`, version);
export const closeReplyEmpty = (version: SoapVersion = '1.1') => xmlReply('CloseEventHistorySession', '', version);
/** Элемент xs:anyType с фактическим типом (`xs:string`, `xs:int`, `xs:base64Binary`, …) и текстом. */
export const anyTyped = (type: string, text: string): string => `<anyType ${XSI} ${XS_DECL} i:type="${type}">${text}</anyType>`;
export const anyPlain = (text: string): string => `<anyType>${text}</anyType>`;
export const anyNil = () => nilElement('anyType');
/** Элемент EventObject: `values` — готовые элементы Values (undefined — Values пропущен, [] — пустой контейнер). */
export const eventObjectXml = (values?: readonly string[] | undefined): string => `<EventObject>${values === undefined ? '' : values.length === 0 ? '<Values/>' : wrap('Values', values.join(''))}</EventObject>`;
/** Ответ GetEventHistoryResult: `events` — элементы EventObject либо null (nil-позиция); undefined — результат пропущен. */
export function resultReply(events: readonly (string | null)[] | undefined, version: SoapVersion = '1.1') {
  if (events === undefined) return xmlReply('GetEventHistoryResult', '', version);
  return xmlReply('GetEventHistoryResult', wrap('GetEventHistoryResultResult', events.map((item) => (item === null ? nilElement('EventObject') : item)).join('')), version);
}
/** Ответ GetEvents: Result, ErrorMessage?, Value? (готовая разметка EventsHistory либо undefined). */
export function eventsReply({ result = 0, message, value, version = '1.1' }: { result?: number | string; message?: string | undefined; value?: string | undefined; version?: SoapVersion } = {}) {
  return xmlReply('GetEvents', wrap('GetEventsResult', `${tag('Result', result)}${message === undefined ? '' : tag('ErrorMessage', message)}${value === undefined ? '' : wrap('Value', value)}`), version);
}
/** Запись Event (тип WSDL Event): EventDate, EventType, EventPersonIndex, CODE?, EventTerritoryIndex. */
export const eventXml = ({ date = '2026-09-01T08:30:00', type = 0, person = 0, code, territory = 0 }: { date?: string; type?: number | string; person?: number | string; code?: string | number | undefined; territory?: number | string } = {}): string => wrap('Event', `${tag('EventDate', date)}${tag('EventType', type)}${tag('EventPersonIndex', person)}${code === undefined ? '' : tag('CODE', code)}${tag('EventTerritoryIndex', territory)}`);
export const guidsXml = (ids: readonly string[]): string => ids.map((id) => tag('guid', id)).join('');
export const stringsXml = (items: readonly (string | null)[]): string => items.map((item) => (item === null ? nilElement('string') : tag('string', item))).join('');
