// Оснастка тестов общих проверок операций (образец): СИНТЕТИЧЕСКИЕ декларации, которых нет в штатном реестре, на настоящих типах WSDL и диапазонах строк записей реестра.
// Нужны, чтобы общие проверки (contract-checks, op-cycles, reference-check, карта) были проверены на классах и видах результата, которых среди штатных операций чтения нет: S1-запись с BaseResult, S1-запись
// с GuidResult, S2 со скаляром, S2 открыватель и закрыватель отчёта, S2 touch и S0 открыватель сеанса, S3 с ключом редактирования и BaseResult, массив скаляров, операция, которой нет в PDF.
// Метки domain/risk/data берутся из строки редакции (как обязан делать автор операции), поэтому общие проверки на синтетике не падают ложно. В штатный реестр ничего не входит;
// `withOps(registry, ops)` строит ТЕСТОВЫЙ реестр. Службы нет.
import type { Operation, OperationDeclaration, Risk, WsdlSpec } from '../../contracts/kernel.d.mts';
import { bindOperation } from '../../src/operations/bind.ts';
import { GUID, INT, STRING, S1_READ, SESSION_ID, field, q, record, wire } from '../../src/operations/declare.ts';
import { REGISTRY } from '../../src/registry.ts';
import { REVISION } from '../../src/kernel/revision.ts';
import { buildInternalOps } from '../../src/kernel/bootstrap-internal.ts';

/** Декларация операции без меток редакции: `domain`, `risk` и `data` берутся из строки редакции (`labelsOf`), поэтому `risk` здесь необязателен. */
type Declaration = Omit<OperationDeclaration, 'domain' | 'risk' | 'data'> & { readonly risk?: Risk };
const wsdlOf = (name: string): WsdlSpec => REGISTRY.find((entry) => entry.name === name)!.wsdl;   // `!`: имя взято из штатного реестра
// `!` в labelsOf: строка редакции есть у каждого имени штатного реестра; `!` у domain: kernel/revision.ts ещё не типизирован (выведено `string | undefined`).
const labelsOf = (name: string) => { const row = REVISION.rowFor(name)!; return { domain: row.domain!, risk: row.risk, data: [...row.data] }; };
const bind = (declaration: Declaration) => bindOperation({ ...declaration, ...labelsOf(declaration.name) }, wsdlOf(declaration.name));
const S1_WRITE = { sessionClass: 'S1', effect: 'write', changesData: true, refs: S1_READ.refs, internalDeps: S1_READ.internalDeps } as const;
const SESSION_REF = S1_READ.refs[0];
const REPORT_REF = { arg: 'reportRef', wire: 'eventHistorySessionID', kind: 'report', parentArg: 'sessionRef' } as const;
const base = (name: string, extra: Omit<Declaration, 'name' | 'titleStem' | 'description'>): Declaration => ({ name, titleStem: `Синтетика ${name}`, description: `Синтетическая операция ${name} для проверки общих проверок.`, ...extra });

/** S1-запись с GuidResult (форма AddBioIdentifier); в PDF выпуска операции нет — основание для пометки «В PDF выпуска не описано». */
export const SYN_GUID_WRITE = bind(base('AddBioIdentifier', { ...S1_WRITE,
  ...wire('AddBioIdentifier', [SESSION_ID, field('bioIdentifier', q('BioIdentifier'), { min: 0 })], q('GuidResult')), resultPolicy: 'baseResult', paging: 'none' }));
/** S1 с массивом скаляров (форма GetAnyData): ArrayOfString, постраничная доставка. */
export const SYN_STRINGS = bind(base('GetAnyData', { ...S1_WRITE, ...wire('GetAnyData', [SESSION_ID, field('data', STRING, { min: 0 })], q('ArrayOfString')), resultPolicy: 'value', paging: 'local' }));
/** S1-запись с BaseResult (форма DeleteOrgUnit): результат объявлен BaseResult — применимы проверки производных результатов. */
export const SYN_S1_BASE = bind(base('DeleteOrgUnit', { ...S1_WRITE, effect: 'destructive',
  ...wire('DeleteOrgUnit', [SESSION_ID, field('orgUnitID', GUID)], q('BaseResult')), resultPolicy: 'baseResult', paging: 'none' }));
/** S2 со скаляром (форма GetEventHistoryResultCount): ссылка сеанса и дочерняя ссылка отчёта, результат xs:int. */
export const SYN_S2_SCALAR = bind(base('GetEventHistoryResultCount', { risk: 'read', sessionClass: 'S2', effect: 'read', changesData: false, internalDeps: [], refs: [SESSION_REF, REPORT_REF],
  request: record('GetEventHistoryResultCount', [SESSION_ID, field('eventHistorySessionID', GUID)]), response: record('GetEventHistoryResultCountResponse', [field('GetEventHistoryResultCountResult', INT)]),
  projection: { result: 'GetEventHistoryResultCountResult', replace: [] }, resultPolicy: 'value', paging: 'none' }));
/** S2 открыватель отчёта (форма OpenEventHistorySession): `resource_open`, ссылка отчёта вместо ключа в `/Value`. */
export const SYN_S2_OPEN = bind(base('OpenEventHistorySession', { sessionClass: 'S2', effect: 'resource_open', changesData: false, internalDeps: [], refs: [SESSION_REF],
  request: record('OpenEventHistorySession', [SESSION_ID, field('parameters', q('EventHistoryQueryParams'), { min: 0 })]), response: record('OpenEventHistorySessionResponse', [field('OpenEventHistorySessionResult', q('GuidResult'), { min: 0 })]),
  projection: { result: 'OpenEventHistorySessionResult', replace: [{ from: '/Value', to: '/reportRef' }] }, resultPolicy: 'baseResult', paging: 'none', lifecycle: { action: 'open', kind: 'report', receiptPath: '/Value' } }));
/** S2 закрыватель отчёта (форма CloseEventHistorySession): `resource_close`, пустой ответ, подтверждённое закрытие инвалидирует ссылку. */
export const SYN_S2_CLOSE = bind(base('CloseEventHistorySession', { sessionClass: 'S2', effect: 'resource_close', changesData: false, internalDeps: [], refs: [SESSION_REF, REPORT_REF],
  request: record('CloseEventHistorySession', [SESSION_ID, field('eventHistorySessionID', GUID)]), response: record('CloseEventHistorySessionResponse', []),
  projection: { result: null, replace: [] }, resultPolicy: 'emptyReceipt', paging: 'none', lifecycle: { action: 'close', kind: 'report' } }));
/** S2 touch (форма ContinueSession): `session_touch`, код продолжения вместо Result. */
export const SYN_S2_TOUCH = bind(base('ContinueSession', { sessionClass: 'S2', effect: 'session_touch', changesData: false, internalDeps: [], refs: [SESSION_REF],
  request: record('ContinueSession', [SESSION_ID]), response: record('ContinueSessionResponse', [field('ContinueSessionResult', INT)]),
  projection: { result: 'ContinueSessionResult', replace: [] }, resultPolicy: 'continueCode', paging: 'none', lifecycle: { action: 'touch', kind: 'session' } }));
/** S3 с ключом редактирования и BaseResult (форма SaveOrgUnit): без sessionID, автозакрытие по Result=0. */
export const SYN_S3_BASE = bind(base('SaveOrgUnit', { risk: 'write', sessionClass: 'S3', effect: 'write', changesData: true, internalDeps: [],
  refs: [{ arg: 'orgUnitEditRef', wire: 'orgUnitEditSessionID', kind: 'orgUnitEdit' }],
  request: record('SaveOrgUnit', [field('orgUnitEditSessionID', GUID), field('orgUnit', q('BaseOrgUnit'), { min: 0 })]), response: record('SaveOrgUnitResponse', [field('SaveOrgUnitResult', q('BaseResult'), { min: 0 })]),
  projection: { result: 'SaveOrgUnitResult', replace: [] }, resultPolicy: 'baseResult', paging: 'none', lifecycle: { action: 'consume', kind: 'orgUnitEdit', arg: 'orgUnitEditRef', when: 'Result=0' } }));
/** S0 открыватель операторского сеанса и его закрыватель — внутренние декларации ядра (форма OpenSession, CloseSession); S0-цикла в общих проверках нет (явный отказ). */
export const SYN_S0_OPEN = buildInternalOps(REGISTRY).open;
export const SYN_VOID = buildInternalOps(REGISTRY).close;
/** OpenSessionWithInLocale — для набора сеансов оператора (OpenSession, OpenSessionWithInLocale, ContinueSession, CloseSession), только для проверки допуска. */
export const SYN_S0_OPEN_LOCALE = bind(base('OpenSessionWithInLocale', { sessionClass: 'S0', effect: 'resource_open', changesData: false, internalDeps: [], refs: [],
  request: record('OpenSessionWithInLocale', ['domain', 'userName', 'password', 'locale'].map((name) => field(name, STRING, { min: 0 }))), response: record('OpenSessionWithInLocaleResponse', [field('OpenSessionWithInLocaleResult', q('SessionResult'), { min: 0 })]),
  projection: { result: 'OpenSessionWithInLocaleResult', replace: [{ from: '/Value/SessionID', to: '/Value/sessionRef' }] }, resultPolicy: 'baseResult', paging: 'none', lifecycle: { action: 'open', kind: 'session', receiptPath: '/Value/SessionID' } }));

/** Тестовый реестр: записи `registry`, у которых имя совпало с именем операции из `ops`, получают `operation`. Штатный реестр не меняется. */
export const withOps = <E extends { readonly name: string }>(registry: readonly E[], ops: readonly Operation[]) => Object.freeze(registry.map((entry) => { const op = ops.find((item) => item.name === entry.name); return op === undefined ? entry : Object.freeze({ ...entry, operation: op }); }));
/** Синтетика для общих проверок «контракт»: все классы, кроме S0 (цикл S0 общим сценарием не покрывается). */
export const SYN_CONTRACT_OPS = Object.freeze([SYN_GUID_WRITE, SYN_STRINGS, SYN_S1_BASE, SYN_S2_SCALAR, SYN_S2_OPEN, SYN_S2_CLOSE, SYN_S3_BASE]);
/**
 * ИСТОРИЧЕСКАЯ ФИКСИРОВАННАЯ БАЗА синтетических сценариев: записи штатного реестра БЕЗ какого-либо `operation` (имя и диапазоны WSDL, исполнимых вариантов нет) — не зависит от того, какие реальные операции опубликованы
 * сейчас или появятся позже (в том числе с теми же именами SDK, что у синтетики). Сценарии добавления и изъятия строятся на ней; актуальный штатный реестр проверяют отдельные тесты.
 */
export const BASE_REGISTRY = Object.freeze(REGISTRY.map(({ operation, ...entry }) => Object.freeze(entry)));
export const SYN_REGISTRY = withOps(BASE_REGISTRY, SYN_CONTRACT_OPS);
