// Помощники ДЕКЛАРАЦИЙ операций v2.
// Экспорты: NS, GUID, STRING, BOOLEAN, INT, SHORT, LONG, q, field, record, wire, SESSION_ID, S1_READ, S1_WRITE, S1_DESTRUCTIVE, S1_SECURITY, S1_CREDENTIAL, S1_HARDWARE, S2_SESSION, sessionOpen, BASE64, ANY_TYPE, S3_WRITE, PERSON_EDIT_REF, ORG_UNIT_EDIT_REF, consumeEdit (BASE64…consumeEdit — записи по ключу редактирования; S1_WRITE, S1_DESTRUCTIVE, S1_SECURITY, S1_CREDENTIAL, S1_HARDWARE — профили S1-записей разных классов риска; S2_SESSION и sessionOpen — операторские сеансы).
// Потребляет: ничего во время выполнения (чистые литералы, ввода-вывода нет); типы — только `import type` из contracts/kernel.d.mts, он стирается до загрузки.
// Дополнительные экспорты: S3_SECURITY, COMPONENT_KEY_HISTORY_WARNING и профили S2/S3: S3_CLOSE, S2_SECURITY, S2_DESTRUCTIVE, S2_OPEN_EDIT, S2_OPEN_REPORT; типы Declaration (форма декларации), ClassProfile, S2Refs, S3Refs, EffectProfile, ResultProfile, Projection, Checks, Warnings, Wire, SessionOpen, ConsumeEdit, FieldOptions и виды ссылок.
// Декларация операции — замороженные ДАННЫЕ по контракту исполнителя операций (`OperationSpec` без `wsdl` и `codecs`): диапазоны WSDL подставляет реестр из собственной записи, общую таблицу кодеков — operations/bind.ts.
// Поэтому модуль операции не импортирует реестр и ядро (нет цикла) и не содержит XML, адреса, поиска ссылок и ключей. Порядок полей запроса — порядок `xs:sequence` WSDL; минимум/максимум
// и nillable — из WSDL, а не из удобства: сверяет test/operations-contract.test.ts независимым разбором строк WSDL.
// ЕДИНЫЙ порядок ключей `declaration` (закреплён test/operations-declaration-shape.test.ts, та же таблица — в docs/adding-operations.md, шаг 3). Профиль (группа 3) всегда берётся из общих
// констант ниже спредом и лишь точечно уточняется (`effect`, `changesData`, `refs`); литералы `risk`/`sessionClass`/`internalDeps` в модулях операций запрещены.
//   № | группа        | ключи                                                          | как задаётся
//   1 | имя           | name, titleStem, description                                   | литералы модуля
//   2 | метки         | domain, data                                                   | литералы модуля (совпадают со строкой REVISION)
//   3 | профиль       | risk, sessionClass, effect, changesData, refs, internalDeps    | `...S1_READ`/`S1_WRITE`/…/`S2_*`/`S3_*`, затем при необходимости `effect`, `changesData`, `refs`
//   4 | провод        | request, response, projection                                  | `...wire(имя, поля, тип)` (при необходимости затем собственный `projection`) либо `record(…)` ×2 и `projection`
//   5 | политика      | resultPolicy, paging                                           | литералы модуля
//   6 | прочее        | lifecycle, check, warnings (именно в этом порядке)             | только где нужно
// Внутри группы 3 порядок ключей не значим (его задают сами константы); `sessionOpen` возвращает группы 3, 4, 5, 6 уже в этом порядке.
// Типы. Каждый модуль операции пишет `Object.freeze({ … } satisfies Declaration)`: тип проверяет форму (обязательные ключи, класс сеанса ⇒ ссылки и `internalDeps`, `emptyReceipt` ⇔ `projection.result: null`,
// `effect: 'read'` ⇒ `changesData: false`) и не меняет JS, а литеральные типы значений сохраняются. `Declaration` присваиваем `OperationDeclaration` контракта (test/helpers/kernel-contract-conformance.ts).

import type { ContextKeyRule, Effect, FieldDecl, Lifecycle, Operation, OperationSpec, QName, RecordType, RefReplacement, ResultPolicy, Risk } from '../../contracts/kernel.d.mts';

/** Ссылка операторского сеанса: единственная у S1 и первая у S2. */
export type SessionRef = { readonly arg: 'sessionRef'; readonly wire: 'sessionID'; readonly kind: 'session' };
/** Дочерняя ссылка отчёта по событиям (S2); родитель — ссылка сеанса. */
export type ReportRefSpec = { readonly arg: 'reportRef'; readonly wire: 'eventHistorySessionID'; readonly kind: 'report'; readonly parentArg: 'sessionRef' };
/** Ссылка сеанса редактирования карточки сотрудника (S3). */
export type PersonEditRefSpec = { readonly arg: 'personEditRef'; readonly wire: 'personEditSessionID'; readonly kind: 'personEdit' };
/** Ссылка сеанса редактирования подразделения (S3). */
export type OrgUnitEditRefSpec = { readonly arg: 'orgUnitEditRef'; readonly wire: 'orgUnitEditSessionID'; readonly kind: 'orgUnitEdit' };

/** Одна из четырёх строк таблицы `risk`/`sessionClass` (группа 3): класс сеанса определяет ссылки и внутренние шаги — то, что `defineOperation` проверяет при сборке. */
export type ClassProfile =
  | { readonly sessionClass: 'S0'; readonly refs: readonly []; readonly internalDeps: readonly [] }
  | { readonly sessionClass: 'S1'; readonly refs: readonly [SessionRef]; readonly internalDeps: readonly ['OpenSession', 'CloseSession'] }
  | { readonly sessionClass: 'S2'; readonly refs: S2Refs; readonly internalDeps: readonly [] }
  | { readonly sessionClass: 'S3'; readonly refs: S3Refs; readonly internalDeps: readonly [] };
/** Ссылки S2 — конечное объединение кортежей: одна ссылка сеанса либо сеанс и отчёт в любом порядке (`defineOperation` порядка не требует); повтор `arg` сборка отвергает, тип его не пропускает. */
export type S2Refs = readonly [SessionRef] | readonly [SessionRef, ReportRefSpec] | readonly [ReportRefSpec, SessionRef];
/** Ссылки S3 — только ключи редактирования, без повторов: один из двух либо оба в любом порядке. */
export type S3Refs = readonly [PersonEditRefSpec] | readonly [OrgUnitEditRefSpec] | readonly [PersonEditRefSpec, OrgUnitEditRefSpec] | readonly [OrgUnitEditRefSpec, PersonEditRefSpec];

/** Эффект и признак изменения данных: `changesData !== false` несовместим с `effect: 'read'` (инвариант `defineOperation`). */
export type EffectProfile =
  | { readonly effect: 'read'; readonly changesData: false }
  | { readonly effect: Exclude<Effect, 'read'>; readonly changesData: boolean | null };

/** Проекция результата: `result` — имя поля `…Result` ответа либо `null` у `emptyReceipt` (ответ без результата). */
export type Projection<Result extends string | null> = { readonly result: Result; readonly replace: readonly RefReplacement[]; readonly keyPaths?: readonly ContextKeyRule[] };
/** `emptyReceipt` ⇔ ответ без результата (`projection.result: null`), любая другая политика — с результатом. */
export type ResultProfile =
  | { readonly resultPolicy: 'emptyReceipt'; readonly projection: Projection<null> }
  | { readonly resultPolicy: Exclude<ResultPolicy, 'emptyReceipt'>; readonly projection: Projection<string> };

/** Метод контракта как свойство-функция с теми же параметрами и результатом: у методов параметры сравниваются двусторонне, у свойств — по `strictFunctionTypes` (колбэк с параметром уже, чем у контракта, отвергается). `this: void` — колбэк не должен зависеть от получателя (исполнитель вызывает его не как метод декларации), поэтому колбэк с узким `this` отвергается. Тип не отличает параметр `any` (он присваиваем всему), поэтому белый список параметров (тип контракта по тождеству, либо `unknown`/`object`/`never`) проверяет test/operations-declaration-types.test.ts через checker. */
type AsProperty<Method> = Method extends (...args: infer Args) => infer Result ? (this: void, ...args: Args) => AsProperty<Result> : Method;
type ContractCheck = NonNullable<Operation['check']>;
/** `check` декларации: колбэки — свойства-функции с параметрами контракта (`JsonObject` у `input`, `Json | Absent` у `result` до проверки выходной схемы, поля запроса у `captureValueReceipt`). */
export type Checks = {
  readonly captureValueReceipt?: AsProperty<NonNullable<ContractCheck['captureValueReceipt']>>;
  readonly input?: AsProperty<NonNullable<ContractCheck['input']>>;
  readonly result?: AsProperty<NonNullable<ContractCheck['result']>>;
};
/** `warnings` декларации — свойство-функция с параметрами контракта (данные до проверки выходной схемы, возможно сокращённая квитанция). */
export type Warnings = AsProperty<NonNullable<Operation['warnings']>>;

/**
 * Декларация операции (данные модуля `src/operations/<ИмяWSDL>.ts`): `OperationSpec` контракта без `wsdl` и `codecs`, уточнённая по классу сеанса, эффекту и политике результата.
 * Пишется как `Object.freeze({ … } satisfies Declaration)`; лишний, пропущенный или несовместимый ключ — ошибка проверки типов. Порядок ключей тип не проверяет (его закрепляет test/operations-declaration-shape.test.ts).
 */
export type Declaration =
  & Pick<OperationSpec, 'name' | 'titleStem' | 'description' | 'domain' | 'data' | 'request' | 'response' | 'paging' | 'lifecycle'>
  & { readonly check?: Checks; readonly warnings?: Warnings }
  & { readonly risk: Risk }
  & ClassProfile & EffectProfile & ResultProfile;

/** Необязательные параметры поля: `min` — minOccurs (по умолчанию 1), `nillable` (по умолчанию `false`). */
export type FieldOptions = { readonly min?: number; readonly nillable?: boolean };
/** Результат `wire`: обёртки запроса и ответа и проекция результата (ключ `result` — имя поля `…Result`); пары `…Result`/`ErrorMessage` и политика остаются за операцией. */
export type Wire = { readonly request: RecordType; readonly response: RecordType; readonly projection: Projection<string> };
/** Результат `consumeEdit`: автозакрытие ссылки редактирования по подтверждённому `Result=0`. */
export type ConsumeEdit = Extract<Lifecycle, { readonly action: 'consume' }>;
/** Результат `sessionOpen`: группы 3, 4, 5, 6 декларации открывателя операторского сеанса (S0) — их спредят в декларацию после имени и меток. */
export type SessionOpen = {
  readonly risk: 'session'; readonly sessionClass: 'S0'; readonly effect: 'resource_open'; readonly changesData: false; readonly refs: readonly []; readonly internalDeps: readonly [];
  readonly request: RecordType; readonly response: RecordType; readonly projection: Projection<string>;
  readonly resultPolicy: 'baseResult'; readonly paging: 'none';
  readonly lifecycle: { readonly action: 'open'; readonly kind: 'session'; readonly receiptPath: '/Value/SessionID' };
};

export const NS = 'http://parsec.ru/Parsec3IntergationService';
const XS = 'http://www.w3.org/2001/XMLSchema';
const MS = 'http://microsoft.com/wsdl/types/';

const freeze = Object.freeze;
/** QName: по умолчанию пространство службы; встроенные типы — `q('string', XS)` через константы ниже. */
export const q = (local: string, uri: string = NS): QName => freeze({ uri, local });
export const GUID = q('guid', MS);
export const STRING = q('string', XS);
export const BOOLEAN = q('boolean', XS);
export const INT = q('int', XS);
export const SHORT = q('short', XS);
export const LONG = q('long', XS);
export const DATETIME = q('dateTime', XS);
/** Типы для записей по ключу редактирования: `xs:base64Binary` верхнего уровня (фото) и `xs:anyType` (элемент WSDL без `type`). */
export const BASE64 = q('base64Binary', XS);
export const ANY_TYPE = q('anyType', XS);

/** Поле запроса или ответа: `min` — minOccurs (по умолчанию 1), `max` — 1, `nillable` — как в WSDL. */
export const field = (name: string, type: QName, { min = 1, nillable = false }: FieldOptions = {}): FieldDecl => freeze({ name: q(name), type, min, max: 1, nillable });
export const record = (local: string, fields: readonly FieldDecl[]): RecordType => freeze({ kind: 'record', name: q(local), base: null, fields: freeze(fields) });

/** Первое поле каждого запроса S1: `sessionID` (публично заменяется ссылкой `sessionRef`, ядро подставляет ключ или выполняет внутренний вход). */
export const SESSION_ID = field('sessionID', GUID);

/**
 * Обёртки запроса и ответа по правилу WSDL: элемент запроса `Имя`, элемент ответа `ИмяResponse` с единственным необязательным результатом `ИмяResult` типа `resultType`.
 * `params` — ВСЕ поля запроса в порядке WSDL, включая `SESSION_ID` первым. Возвращает { request, response, projection } для вставки в декларацию.
 */
export function wire(name: string, params: readonly FieldDecl[], resultType: QName): Wire {
  const result = `${name}Result`;
  return { request: record(name, params), response: record(`${name}Response`, [field(result, resultType, { min: 0 })]), projection: freeze({ result, replace: freeze([]) }) };
}

/** Общее S1-чтение: риск и эффект `read`, `changesData:false`, ссылка сеанса вместо `sessionID`, внутренний вход и закрытие при `--internal-session=allow`. */
export const S1_READ = freeze({
  risk: 'read', sessionClass: 'S1', effect: 'read', changesData: false,
  refs: freeze([freeze({ arg: 'sessionRef', wire: 'sessionID', kind: 'session' })] as const),
  internalDeps: freeze(['OpenSession', 'CloseSession'] as const),
});

/** Общая S1-запись (риск и эффект `write`, `changesData:true`): ссылка и внутренний цикл — как у чтения. Результат — по `resultPolicy` операции; без квитанции исход неизвестен (ядро). */
export const S1_WRITE = freeze({ ...S1_READ, risk: 'write', effect: 'write', changesData: true });
/** S1-запись, класс риска и эффект `destructive` (удаление): остальное — как у `S1_WRITE`. */
export const S1_DESTRUCTIVE = freeze({ ...S1_WRITE, risk: 'destructive', effect: 'destructive' });
/** S1-запись, меняющая права доступа (риск `security`, эффект `security_write`): остальное — как у `S1_WRITE`, подсказка `destructiveHint` ядра остаётся `false`. */
export const S1_SECURITY = freeze({ ...S1_WRITE, risk: 'security', effect: 'security_write' });
/** S1-выдача или генерация реквизитов (риск `security`, эффект `credential_issue`, `changesData:null` — «изменение данных службы документацией не установлено», стандарт §13.3): ссылка и внутренний цикл — как у `S1_WRITE`; все три подсказки ядра (`readOnlyHint`, `idempotentHint`, `destructiveHint`) равны `false`. */
export const S1_CREDENTIAL = freeze({ ...S1_WRITE, risk: 'security', effect: 'credential_issue', changesData: null });
/** S1-команда оборудованию (риск и эффект `hardware`, `changesData:true`): остальное — как у `S1_WRITE`; подсказки ядра — `readOnlyHint:false`, `destructiveHint:true`, `openWorldHint:true`. */
export const S1_HARDWARE = freeze({ ...S1_WRITE, risk: 'hardware', effect: 'hardware' });

/** Бессессионное чтение: один вызов, без ссылок и внутренних операций. */
export const S0_READ = freeze({ risk: 'read', sessionClass: 'S0', effect: 'read', changesData: false, refs: freeze([] as const), internalDeps: freeze([] as const) });

/**
 * Запись по ключу редактирования (S3): риск и эффект `write`, `changesData:true`, внутреннего цикла и ссылки сеанса нет — операторский сеанс не открывается и в запросе
 * не передаётся. Ссылку редактирования задаёт операция (`PERSON_EDIT_REF`/`ORG_UNIT_EDIT_REF`); автозакрытие по подтверждённому `Result=0` — `consumeEdit` (только если его обещает PDF, иначе ссылка остаётся).
 */
export const S3_WRITE = freeze({ risk: 'write', sessionClass: 'S3', effect: 'write', changesData: true, internalDeps: freeze([] as const) });
export const PERSON_EDIT_REF = freeze([freeze({ arg: 'personEditRef', wire: 'personEditSessionID', kind: 'personEdit' })] as const);
export const ORG_UNIT_EDIT_REF = freeze([freeze({ arg: 'orgUnitEditRef', wire: 'orgUnitEditSessionID', kind: 'orgUnitEdit' })] as const);
export const consumeEdit = (kind: ConsumeEdit['kind'], arg: string): ConsumeEdit => freeze({ action: 'consume', kind, arg, when: 'Result=0' });
/** Закрытие сеанса редактирования (S3): профиль `S3_WRITE`, эффект `resource_close`, `changesData:false`; ссылку (`PERSON_EDIT_REF`/`ORG_UNIT_EDIT_REF`) задаёт операция. */
export const S3_CLOSE = freeze({ ...S3_WRITE, effect: 'resource_close', changesData: false });

/** S3-запись, меняющая права доступа: риск `security`, эффект `security_write`. */
export const S3_SECURITY = freeze({ ...S3_WRITE, risk: 'security', effect: 'security_write' });

/**
 * Единое предупреждение в описании четырёх лицензионных операций с необязательным аргументом `componentKey` (LicenseRegisterServer, LicenseRegisterFeatureObject, LicenseGetComponent, LicenseGetComponentInfo).
 * Проектное решение: защиты отражения значения нет, ключ — обычный аргумент; MCP лишь предупреждает, что переданное значение остаётся вне его контроля.
 */
export const COMPONENT_KEY_HISTORY_WARNING = 'Переданный componentKey может сохраниться в истории клиента и журналах хоста.';

/**
 * Операторские сеансы (набор OpenSession, OpenSessionWithInLocale, ContinueSession, CloseSession). S2 над сеансом: явная ссылка `sessionRef` (без внутреннего цикла), риск `session`, `changesData:false` — как у внутренних
 * шагов ядра (состояние сеанса — не бизнес-данные); эффект и `lifecycle` задаёт сама операция (`touch` у ContinueSession, `close` вида `session` у CloseSession).
 */
export const S2_SESSION = freeze({ risk: 'session', sessionClass: 'S2', changesData: false, refs: S1_READ.refs, internalDeps: freeze([] as const) });

/** Чтение S2 с обязательным сеансом; у операций над отчётом REPORT_REF связывает отчёт с родителем. */
export const S2_READ = freeze({ risk: 'read', sessionClass: 'S2', effect: 'read', changesData: false, refs: S1_READ.refs, internalDeps: freeze([] as const) });
/** S2-запись по явной ссылке сеанса, подписки: риск `security`, эффект `security_write`, `changesData:true`; остальное — как у `S2_SESSION`. */
export const S2_SECURITY = freeze({ ...S2_SESSION, risk: 'security', effect: 'security_write', changesData: true });
/** S2-удаление по явной ссылке сеанса: риск и эффект `destructive`, `changesData:true`; остальное — как у `S2_SESSION`. */
export const S2_DESTRUCTIVE = freeze({ ...S2_SESSION, risk: 'destructive', effect: 'destructive', changesData: true });
/** Открыватель сеанса редактирования (S2): риск `write`, эффект `resource_open`, `changesData:false`; остальное — как у `S2_SESSION`. Вид ссылки задаёт `lifecycle` операции. */
export const S2_OPEN_EDIT = freeze({ ...S2_SESSION, risk: 'write', effect: 'resource_open' });
/** Открыватель сеанса отчёта по событиям (S2): риск `read`, эффект `resource_open`, `changesData:false`; остальное — как у `S2_SESSION`. */
export const S2_OPEN_REPORT = freeze({ ...S2_SESSION, risk: 'read', effect: 'resource_open' });
export const REPORT_ID = field('eventHistorySessionID', GUID);
export const REPORT_REF = freeze({ arg: 'reportRef', wire: 'eventHistorySessionID', kind: 'report', parentArg: 'sessionRef' });
/**
 * Открытие операторского сеанса (S0; OpenSession и OpenSessionWithInLocale): `domain`/`locale` — аргументы вызова, `userName`/`password` ядро берёт из настроек запуска (в схеме входа их нет).
 * Ключ `/Value/SessionID` ответа заменяется непрозрачной `/Value/sessionRef`; остальные поля `Session` (`RootOrgUnitID`, `RootTerritoryID`) выдаются как есть. Результат объявлен `SessionResult` (наследник `BaseResult`).
 */
export function sessionOpen(name: string, params: readonly FieldDecl[]): SessionOpen {
  const result = `${name}Result`;
  return {
    risk: 'session', sessionClass: 'S0', effect: 'resource_open', changesData: false, refs: freeze([] as const), internalDeps: freeze([] as const),
    request: record(name, params), response: record(`${name}Response`, [field(result, q('SessionResult'), { min: 0 })]),
    projection: freeze({ result, replace: freeze([freeze({ from: '/Value/SessionID', to: '/Value/sessionRef' })]) }),
    resultPolicy: 'baseResult', paging: 'none',
    lifecycle: freeze({ action: 'open', kind: 'session', receiptPath: '/Value/SessionID' }),
  };
}
