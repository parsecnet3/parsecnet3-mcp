// Контракт ядра ParsecNET MCP v2.1. Единственный источник интерфейсов для слоя XML/SOAP/кодеков типов, исполнителя операций, слоя запуска/конфигурации/транспорта/RPC и сборки.
// Types and signatures only; there is no executable code in this file.
// Every change to the contract must keep all modules that implement it consistent.
// Расположение исполняемых экспортов: каждая функция/класс объявлены с `@module` — файл в src/kernel/ либо src/registry.ts.

// ───────────────────────── Базовые типы ─────────────────────────

export type Json = null | boolean | number | string | readonly Json[] | { readonly [key: string]: Json };
export type JsonObject = { readonly [key: string]: Json };
/** Объект JSON Schema 2020-12 в подмножестве, разрешённом ядром (`schema.ts`). */
export type JsonSchema = JsonObject;
/** Указатель JSON (RFC 6901) относительно корня `data`; корень `""` для замен и проверок запрещён. */
export type JsonPointer = string;

declare const brand: unique symbol;
/** Номинальный бренд: значение существует только как результат функции-владельца (проверка — WeakSet модуля), не по форме. */
export type Brand<Name extends string> = { readonly [brand]: Name };

/** Маркер «результата нет» (отлично от `null`). В JSON клиента не бывает. @module src/kernel/shared.ts */
export declare const ABSENT: unique symbol;
export type Absent = typeof ABSENT;
export declare function isAbsent(value: unknown): value is Absent;

// ───────────────────────── §3. Описание операции ─────────────────────────

export type Risk = "read" | "write" | "session" | "security" | "destructive" | "hardware";
/** `credential_issue` (раздел 13, п. 3): выдача/генерация реквизитов — `GenerateParsecQRCode`, `GenerateAdvancedParsecQRCode`. */
export type Effect =
  | "read" | "write" | "security_write" | "destructive" | "hardware"
  | "resource_open" | "resource_close" | "session_touch" | "credential_issue";
export type RefKind = "session" | "report" | "personEdit" | "orgUnitEdit";
export type SessionClass = "S0" | "S1" | "S2" | "S3";
export type ResultPolicy = "value" | "baseResult" | "continueCode" | "emptyReceipt";
export type Paging = "none" | "local" | "native";
export type InternalDep = "OpenSession" | "CloseSession";
export type SoapVersion = "1.1" | "1.2";

/** Аннотации v2: `title` и ВСЕ ТРИ подсказки — обязательные boolean
 *  у каждого инструмента, без опущенных значений. `openWorldHint:true`; `readOnlyHint` — по `effect` (false у открытия отчёта и у
 *  `credential_issue`); `idempotentHint:true` только у `effect:"read"`; `destructiveHint:true` только у `destructive|hardware`;
 *  у `credential_issue` все три — `false`. Аннотация не разрешает повторы. */
export interface ToolAnnotations {
  readonly title: string;
  readonly readOnlyHint: boolean;
  readonly idempotentHint: boolean;
  readonly destructiveHint: boolean;
  readonly openWorldHint: true;
}

/** QName: `{uri, local}` (§4 `xml`). */
export interface QName { readonly uri: string; readonly local: string }

/** Атрибут узла. Объявления `xmlns` — НЕ обычные атрибуты: контекст namespace приватный, но объявления считаются в
 *  бюджете узлов; дубликаты по раскрытому имени запрещены. */
export interface XmlAttr { readonly name: QName; readonly value: string }
/** Узел XML: `{name, attrs, content}`; `content` — упорядоченные строки и узлы (§4 `xml`). */
export interface XmlNode {
  readonly name: QName;
  readonly attrs: readonly XmlAttr[];
  readonly content: readonly (string | XmlNode)[];
}

/** Декларации типов. Дискриминатор — `kind`. */
export interface FieldDecl {
  readonly name: QName;               // QName поля
  readonly type: QName;               // QName типа
  readonly min: number;               // minOccurs
  readonly max: number | "unbounded"; // maxOccurs
  readonly nillable: boolean;
}
export interface RecordType {
  readonly kind: "record";
  readonly name: QName;
  readonly base: QName | null;        // базовый тип (расширение), если есть
  readonly fields: readonly FieldDecl[]; // WSDL-последовательность полей, порядок сохраняется
}
export interface ArrayTypeDecl {      // `arrayType(...)` из примера GetHolidays
  readonly kind: "array";
  readonly name: QName;
  readonly item: FieldDecl;
}
/** Кодек простого типа без `enumeration` встроен; `base` сохраняет ограничение из WSDL, если оно есть. Для перечисления `base` обязателен. */
export type SimpleTypeDecl =
  | { readonly kind: "simple"; readonly name: QName; readonly base: QName | null; readonly enumeration?: never }
  | { readonly kind: "simple"; readonly name: QName; readonly base: QName; readonly enumeration: readonly string[] };
export type XsdTypeDecl = RecordType | ArrayTypeDecl | SimpleTypeDecl;

/** Корень результата по метаданным кодека (решение 13): определяет допустимые режимы страниц.
 *  `string_result`/`guid_result` (`StringResult`/`GuidResult`) — `paging:"none"`; `record` — допустим `json-bytes`; `array` — `items`; `scalar`/`string`/`base64` — по типу. */
export type RootKind = "string_result" | "guid_result" | "record" | "array" | "scalar" | "string" | "base64";
/** Таблица кодеков (результат `compileTypes`). Кодек типов проверяет разрешимость всех QName при компиляции. `bind` принимает ВЕРХНЕУРОВНЕВУЮ декларацию
 *  и возвращает ЗАМОРОЖЕННУЮ копию с приватной привязкой к ЭТОЙ таблице: привязываются ПОЛЯ связанной записи (`bound.fields[i]` — привязанные
 *  `FieldDecl`), а не отдельный `FieldDecl`, который `bind` не принимает. Кодеки, схемы и `encodeSoap` работают только с привязанными
 *  декларациями и их полями. Глобального каталога нет.
 *
 *  `rootKind(type)` принимает QName ТИПА СПРОЕЦИРОВАННОГО РЕЗУЛЬТАТА — тип поля `…Result` обёртки ответа, а НЕ саму обёртку — и разрешает его
 *  через ЭТУ ЖЕ таблицу кодеков; неразрешимый QName — ошибка. Примеры: `GetHolidaysResponse.GetHolidaysResult` → `ArrayOfHoliday` → `array`;
 *  `OpenEventHistorySessionResponse.OpenEventHistorySessionResult` → `GuidResult` → `guid_result`. Если передать QName обёртки (`op.response`), корень
 *  считается `record` — так делать НЕЛЬЗЯ. Результат определяет `paging` и режимы страниц. */
export interface CodecTable {
  bind(decl: RecordType): RecordType;
  bind(decl: ArrayTypeDecl): ArrayTypeDecl;
  bind(decl: SimpleTypeDecl): SimpleTypeDecl;
  bind(decl: XsdTypeDecl): XsdTypeDecl;
  rootKind(type: QName): RootKind;
}

/** Слот подстановки. `credential.name` — имя поля WSDL. В S1 `internalSession` занимает исходную позицию `sessionID` даже при
 *  отсутствии аргумента. Пароль и ключи в `buildRequest` не передаются. Брендированное значение создаёт только `managedSlot` (бренд — WeakSet). */
export type SlotSpec =
  | { readonly slot: "credential"; readonly name: "userName" | "password" }
  | { readonly slot: "ref"; readonly arg: string }
  | { readonly slot: "internalSession" };
export type ManagedSlot = Readonly<SlotSpec> & Brand<"ManagedSlot">;
/** @module src/kernel/shared.ts */
export declare function managedSlot(spec: SlotSpec): ManagedSlot;
export declare function isManagedSlot(value: unknown): value is ManagedSlot;

/** Поле запроса: отсутствие = нет элемента (§3). */
export type WireField = { readonly field: FieldDecl; readonly value: Json | ManagedSlot };
/** После подстановки ядром: `field` привязан к таблице кодеков (`CodecTable.bind`); значения подставлены, НЕ закодированы.
 *  Пропуск — нет поля; `null` — только допустимый `nil`. Вложенный `anyType` ограничен по глубине/узлам до POST. */
export type ResolvedField = { readonly field: FieldDecl; readonly value: Json };

/** Лексика прочитанного ответа для проверок безопасности исполнителя. Путь — относительно `Parsed.data` ДО замен ссылок. Для `anyType`
 *  включаются оба компонента QName, атрибуты и фактический тип. `lexical` — XML-декодированный текст до XSD-преобразований; `normalized` — отличающаяся лексика после whiteSpace для явного типа; `binary` — байты
 *  только известного бинарного типа. Исполнитель отдельно проверяет декодированные значения, эквивалентность CR/LF и GUID. Лексика и байты не попадают в
 *  выдачу и снимок. */
export interface LexicalEntry {
  readonly path: readonly (string | number)[];
  readonly source: "text" | "attribute" | "element-name" | "attribute-name" | "type-name";
  readonly lexical: string;
  readonly normalized?: string;
  readonly effectiveType?: QName;
  readonly qname?: QName;
  readonly binary?: Uint8Array;
}
export type LexicalView = readonly LexicalEntry[];

export type Parsed = {
  readonly data: Json | Absent;
  readonly evidence: "value" | "empty_receipt";
  readonly lexical: LexicalView;
};

/** Предупреждения: `receipt_absent` (раздел 13 п. 2), `service_result_omitted`, `service_message_omitted` и др. — фиксированный словарь исполнителя. */
export interface Warning { readonly code: string; readonly message: string }
/** Замена ключа квитанции публичной ссылкой. Путь относительно `data`, не корень; единственный источник; непересекающиеся
 *  назначения без перезаписи WSDL-полей (проверяет `defineOperation`). Замена — только по положительной квитанции соответствующего lifecycle;
 *  исходное поле удаляется до выдачи; совпавшие значения в других местах не удаляются — отказ при отражении. */
export interface RefReplacement { readonly from: JsonPointer; readonly to: JsonPointer }

/** Правила опускания служебных ключей (решение 12). Два источника.
 *  (1) Семантика поля в графе типов: (QName объявляющего типа, QName поля, RefKind) — глобальный список `KEY_FIELD_RULES` (`wsdl-types.ts`).
 *  (2) Путь результата КОНКРЕТНОЙ операции для контекстного ключа (например `GuidResult.Value` открывателя отчёта): `projection.keyPaths` спецификации.
 *  `defineOperation` использует оба источника и `replace` при построении публичной схемы и `projection.omit`. Признак «значение похоже на GUID» не
 *  используется; `RootOrgUnitID`/`RootTerritoryID` не ключи и остаются. Пример правила типа: `{declaringType: Session, field: SessionID, kind: "session"}`
 *  (тип `Session` в WSDL; `SessionResult.Value` имеет тип `Session`). Конкретные ПУТИ полей внутри массивов и производных записей определяются по
 *  ФАКТИЧЕСКИ ДЕКОДИРОВАННОМУ типу, а не заранее перечисляются в статическом `projection.omit` (там — только то, что известно по декларации);
 *  точные пути принимает `SessionResult.omitted`. Модуль `operation.ts` вправе импортировать `wsdl-types.ts` (обратное запрещено). */
export interface KeyFieldRule { readonly declaringType: QName; readonly field: QName; readonly kind: RefKind }
export interface ContextKeyRule { readonly path: JsonPointer; readonly kind: RefKind }
/** Итог для операции: путь относительно `data` и происхождение правила. */
export interface OmittedKey { readonly path: JsonPointer; readonly kind: RefKind; readonly origin: "type" | "operation" | "replace" }

/** Автозакрытие `consume` (раздел 13 п. 4): после документированного успеха (`when:"Result=0"`) ссылка редактирования инвалидируется ДО выдачи
 *  результата. `arg` — имя аргумента-ссылки и ОБЯЗАТЕЛЬНО присутствует в `op.refs` с тем же `kind` (проверяет `defineOperation`). У `SaveOrgUnit`
 *  `kind:"orgUnitEdit"`; у `BlockPerson`, `UnblockPerson`, `SetPersonPhoto`, `SetPersonOrgUnit`, `SavePerson` — `personEdit`. */
export type Lifecycle =
  | { readonly action: "open" | "close" | "touch"; readonly kind: RefKind; readonly receiptPath?: string }
  | { readonly action: "consume"; readonly kind: "personEdit" | "orgUnitEdit"; readonly arg: string; readonly when: "Result=0" };

/** Итог разбора квитанции операции (`inspectReceipt`): `none` — квитанции не было (чтение); `confirmed` — положительная (в том числе корректный
 *  пустой `emptyReceipt`); `rejected` — отказ службы; `unknown` — повреждённая/не подтверждённая квитанция (`bad_receipt`, исход неизвестен);
 *  `absent_result` — корректный ответ БЕЗ элемента `…Result` (раздел 13 п. 2): для значимой операции — исход `unknown` + `receipt_absent`, это
 *  ОТЛИЧНО от `bad_receipt` и от `emptyReceipt`. Положительная квитанция проверяется отдельно от качества выдачи. */
export type ReceiptState = "none" | "confirmed" | "rejected" | "unknown" | "absent_result";
/** Дополнительное подтверждение разбираемого value. Сравнивает с данными, зафиксированными перед отправкой. */
export type ValueReceiptCheck = (data: Readonly<Json> | Absent) => boolean;

/** Приватное доказательство найденного ключа службы (частичный внутренний Open): передаётся ОТДЕЛЬНО от качества всего `Value`, чтобы
 *  однозначно проверенный ключ можно было закрыть, даже если остальной `Value` непригоден. Создаёт только разбор открывателя;
 *  читает только `session.ts`/`refs.ts` (`src/kernel/shared.ts`: `createKeyProof`/`openKeyProof`). */
export type KeyProof = Brand<"KeyProof">;
export interface OpenInspection {
  readonly receipt: ReceiptState;
  /** Качество всего `Value`: `partial` — часть полей непригодна; `unusable` — `Value` не разобран. Не влияет на `keyProof`. */
  readonly valueQuality: "complete" | "partial" | "unusable";
  readonly keyProof: KeyProof | null;
}

export interface Operation {
  readonly name: string; readonly title: string; readonly description: string;
  readonly risk: Risk; readonly domain: string; readonly data: readonly string[];
  readonly sessionClass: SessionClass;
  readonly effect: Effect;
  /** `null` — изменение данных службы не установлено документацией (раздел 13 п. 3). Значимый исход имеют и `resource_open`,
   *  `resource_close`, `session_touch`: `changesData` не единственный признак. */
  readonly changesData: boolean | null;
  readonly annotations: ToolAnnotations;
  readonly wsdl: WsdlSpec;
  readonly request: RecordType; readonly response: RecordType;
  /** `omit` — выводится `defineOperation`: правила типов, `keyPaths` операции и источники `replace`; сеанс передаёт точные удалённые пути. */
  readonly projection: { readonly result: string | null; readonly replace: readonly RefReplacement[]; readonly omit: readonly OmittedKey[] };
  readonly resultPolicy: ResultPolicy;
  readonly refs: readonly { readonly arg: string; readonly wire: string; readonly kind: RefKind; readonly parentArg?: string }[];
  readonly lifecycle?: Lifecycle;
  readonly paging: Paging;
  readonly internalDeps: readonly InternalDep[];
  readonly inputSchema: JsonSchema; readonly outputSchema: JsonSchema;
  buildRequest(args: Readonly<JsonObject>): readonly WireField[];
  /** Проверенные данные SDK до публичной подстановки ссылок. */
  parseResponse(response: XmlNode): Parsed;
  salvageRejection?(response: XmlNode): Parsed | null;
  /** Выводится `defineOperation` из `resultPolicy` и декларации ответа. */
  inspectReceipt(response: XmlNode, valueCheck?: ValueReceiptCheck): ReceiptState;
  /** Только у открывателей (`lifecycle.action:"open"`, внутренний Open): состояние квитанции, качество `Value` и доказательство ключа ОТДЕЛЬНО. */
  inspectOpen?(response: XmlNode): OpenInspection;
  /** Метаданные корня от кодека (`CodecTable.rootKind`): `StringResult`/`GuidResult` → `paging:"none"`; запись → допустим `json-bytes`; массив → `items`. */
  readonly rootKind: RootKind;
  readonly check?: {
    /** Только у значимого value: снять нужные значения из полей запроса ДО обмена, без разрешения управляемых слотов. */
    captureValueReceipt?(fields: readonly WireField[]): ValueReceiptCheck;
    input?(args: Readonly<JsonObject>): void;
    result?(data: Readonly<Json> | Absent, args: Readonly<JsonObject>): void;
  };
  warnings?(data: Readonly<Json> | Absent, args: Readonly<JsonObject>): readonly Warning[];
}

/** Вход `defineOperation`. `wsdl` — закреплённые метаданные (из реестра); `titleStem` — русское название без суффикса `(ИмяWSDL)`;
 *  `defineOperation` связывает типы через `codecs`, добавляет суффикс заголовка, выводит схемы, аннотации, `buildRequest`, `parseResponse`,
 *  `inspectReceipt` и стандартные функции. Описание ≤400 кодовых точек. */
export type OperationSpec =
  Pick<Operation,
    "name" | "description" | "risk" | "domain" | "data" | "sessionClass" | "effect" | "changesData" | "request" | "response"
    | "resultPolicy" | "refs" | "lifecycle" | "paging" | "internalDeps" | "check" | "warnings">
  & {
    readonly projection: { readonly result: string | null; readonly replace: readonly RefReplacement[]; readonly keyPaths?: readonly ContextKeyRule[] };
    readonly titleStem: string; readonly wsdl: WsdlSpec; readonly codecs: CodecTable;
  };

/** Данные модуля операции (`src/operations/<ИмяWSDL>.ts`): `OperationSpec` без `wsdl` и `codecs`. Диапазоны WSDL подставляет реестр из собственной записи, общую таблицу
 *  кодеков — `bindOperation`. Строгая форма (по классам сеанса, эффекту, политике результата) — `Declaration` модуля `src/operations/declare.ts`; она присваиваема этому типу. */
export type OperationDeclaration = Omit<OperationSpec, "wsdl" | "codecs">;
/** @module src/operations/bind.ts. Единая таблица кодеков процесса (операции, внутренние Open/Close и сеанс используют именно её) и привязка декларации к записи реестра. */
export declare const WSDL_CODECS: CodecTable;
export declare function bindOperation(declaration: OperationDeclaration, wsdl: WsdlSpec): Readonly<Operation>;
/** @module src/operations/index.ts. Декларации всех операций, по алфавиту имён. */
export declare const DECLARATIONS: readonly OperationDeclaration[];

// ───────────────────────── §2/§7. Реестр, редакция ─────────────────────────

/** Описание операции в WSDL; общая часть `Operation.wsdl` и записи реестра. Ссылки символические — по именам объявлений WSDL, не по расположению в файле.
 *  `portType`, `soap11`, `soap12` — имена portType и привязок; `operation` — имя операции в них; `request`, `response` — имена элементов запроса и ответа;
 *  `types` — имена объявлений именованных типов запроса и ответа (транзитивно типы элементов и базы, включая `guid`; порядок объявления, без дублей);
 *  `[]` — «именованных деклараций нет». */
export interface WsdlSpec {
  readonly portType: string;
  readonly operation: string;
  readonly request: string;
  readonly response: string;
  readonly types: readonly string[];
  readonly soap11: string;
  readonly soap12: string;
  readonly actions: Readonly<Record<SoapVersion, string>>; // SOAPAction без кавычек
}
/** Реестр отвечает за варианты исполнения, не за селекторы: область, риск и вид данных — в базовой таблице меток и в `Revision`. */
export type RegistryEntry = Readonly<{
  name: string;
  wsdl: WsdlSpec;
  /** Исполнимая операция ядра (в этой сборке — у всех 156 записей). */
  operation?: Operation;
}>;
export type Registry = readonly RegistryEntry[];
/** Закреплённые селекторы редакции по имени; не runtime-авторизация. */
export interface RevisionRow { readonly domain: string; readonly risk: Risk; readonly data: readonly string[] }
export interface Revision {
  readonly catalog: "2026.09";
  /** `null` — только у заглушки без реестра. */
  readonly sha256: string | null;
  rowFor(name: string): RevisionRow | undefined;
  names(): readonly string[];
}
/** @module src/kernel/revision.ts (интегратор). Редакция = закреплённая базовая таблица меток (`v2/inventory.ts`) плюс дельты риска; `data` — одна базовая метка на
 *  операцию (смешанные метки допускаются для отдельных операций; списка в контракте нет); `sha256` — хеш канонического JSON строк `[name, domain, risk, data[]]` в порядке реестра. */
export declare const REVISION: Revision;
export declare const RISK_DELTAS: Readonly<Record<string, Risk>>;

/** @module src/registry.ts */
export declare const REGISTRY: Registry;
/** Источник допуска набора операторских сеансов (OpenSession, OpenSessionWithInLocale, ContinueSession, CloseSession): атомарное наличие `operation` у всех четырёх. Не выводится из argv; пока `false` — операции S2 блокируются
 *  с причиной `blocked_dependency`. У заглушки без операций — `false`. @module src/registry.ts */
export declare function l0Accepted(entries?: readonly L0Entry[]): boolean;
/** Запись, которую читает `l0Accepted`: имя и наличие `operation` (читается только оно; вид операции не проверяется). `Registry` ей соответствует. */
export interface L0Entry { readonly name: string; readonly operation?: object | undefined }

// ───────────────────────── §4. XML, SOAP, типы, схемы ─────────────────────────

/** Бюджеты XML (`--xml-max-depth`, `--xml-max-nodes`). Узлы считают элементы, атрибуты, декларации namespace, текстовые/комментарные участки. */
export interface XmlBudget { readonly maxDepth: number; readonly maxNodes: number }
/** Бюджеты SOAP (`--max-soap-request`, `--max-soap-response`), байты: транспорт обрывает накопление ответа при
 *  `max-soap-response` (включая Fault) — слой XML/SOAP усечённого XML не получает; слой XML/SOAP ограничивает запрос до сборки (`soap_request_limit`), транспорт повторно
 *  проверяет фактические байты до POST; `Post`-двойник соблюдает тот же лимит или моделирует ошибку транспорта. */
export interface SoapBudget {
  readonly maxRequestBytes: number;
  readonly maxResponseBytes: number;
  /** Бюджет XML для рекурсивной проверки исходящего `anyType` (глубина/узлы) ДО накопления запроса. */
  readonly xml: XmlBudget;
}
/** Бюджет валидатора: предел ошибок, глубины и шагов. Исчерпание ЛЮБОГО предела — отказ, не `[]`; пробные ветви `oneOf` делят
 *  общий счётчик. */
export interface ValidationBudget { readonly maxIssues: number; readonly maxDepth: number; readonly maxSteps: number }
export type ValidationIssueCode =
  | "type" | "required" | "additional_property" | "enum" | "const" | "min_length" | "max_length" | "pattern" | "minimum" | "maximum"
  | "min_items" | "max_items" | "unique_items" | "one_of_none" | "one_of_many" | "unknown_discriminator"
  | "budget_issues" | "budget_depth" | "budget_steps";
/** Путь — только по схеме (без клиентских ключей и значений). */
export interface Issue { readonly path: JsonPointer; readonly code: ValidationIssueCode }

/** `Binding={version,action,requestQName,responseQName}` из реестра; QName обёрток проверены; фиксируется на запуск (§4 `soap`). */
export interface Binding {
  readonly version: SoapVersion;
  readonly action: string;
  readonly requestQName: QName;
  readonly responseQName: QName;
}
/** HTTP-запрос без адреса — адрес фиксирует транспорт. Слой XML/SOAP формирует заголовки; транспорт проверяет согласованность с версией
 *  ДО POST. 1.1: `text/xml` + `SOAPAction` в кавычках; 1.2: `application/soap+xml` с `action`, без отдельного `SOAPAction`. */
export type Request = { readonly body: Uint8Array } & (
  | { readonly version: "1.1"; readonly contentType: string; readonly soapAction: string }
  | { readonly version: "1.2"; readonly contentType: string; readonly soapAction: null }
);
/** Ответ транспорта: ровно один ограниченный `Content-Type` либо `null`; дубликат не склеивается (ошибка транспорта). Статус и тело Fault не теряются. */
export interface HttpReply {
  readonly status: number;
  readonly contentType: string | null;
  readonly body: Uint8Array;
}
/** Закодированный элемент запроса. Исходящий `xsi:type` несёт QName до назначения префикса
 *  сериализатором; приватные таблицы namespace парсера на выход не переносятся. */
export interface WireNode {
  readonly name: QName;
  readonly attrs: readonly { readonly name: QName; readonly value: string | QName }[];
  readonly content: readonly (string | WireNode)[];
}

/** Типизированный Fault `decodeSoap`: без Reason/detail. Слой XML/SOAP распознаёт Fault по структуре, MIME и namespace; обычный
 *  ответ — только HTTP 200; на 4xx/5xx корректный Fault → `soap_fault`, не-Fault → `http_status`; отдельный приоритет — чужая версия
 *  (`soap_version_mismatch`) и жёсткие лимиты. Исполнитель после возможной отправки трактует Fault значимого метода как `unknown`. */
export interface SoapFault { readonly fault: true; readonly version: SoapVersion; readonly httpStatus: number }

// Слой XML/SOAP и кодеков типов
/** @module src/kernel/xml.ts */
export declare function parseXml(bytes: Uint8Array, budget: XmlBudget): XmlNode;
export declare function resolveQName(node: XmlNode, lexical: string): QName;
/** @module src/kernel/soap.ts */
export declare function encodeSoap(binding: Binding, fields: readonly ResolvedField[], budget: SoapBudget): Request;
/** Возвращает элемент Body либо типизированный fault (§4: «либо типизированный fault»). */
export declare function decodeSoap(binding: Binding, reply: HttpReply, budget: XmlBudget): XmlNode | SoapFault;
/** @module src/kernel/types.ts */
export declare function compileTypes(decls: readonly XsdTypeDecl[]): CodecTable;
export declare function encodeFields(type: RecordType, fields: readonly ResolvedField[]): readonly WireNode[];
export declare function decodeRecord(type: RecordType, node: XmlNode): { value: JsonObject; lexical: LexicalView };
/** Проекция модели типов: замороженная, без доступа к таблице и её изменению. Заменяет прежнюю скрытую связь через общий символ реестра;
 *  читают только `soap.ts` (владелец поля → запись-запрос) и `schema.ts` (граф типов для `schemaFor`). `typeModelOf(value)` не получает ожидаемой таблицы: для привязанной декларации или поля ЛЮБОЙ таблицы
 *  возвращает проекцию таблицы самого значения; копия декларации и непривязанное значение дают `undefined`. Принадлежность проверяет вызывающий: `TypeModel.typeOf` отвергает (TypeError) поле другой таблицы. */
export interface RecordModelEntry { readonly kind: "record"; readonly name: QName; readonly decl: RecordType; readonly fields: readonly FieldDecl[]; readonly descendants: readonly RecordModelEntry[] }
export type TypeModelEntry =
  | RecordModelEntry
  | { readonly kind: "array"; readonly name: QName; readonly decl: ArrayTypeDecl; readonly item: FieldDecl }
  | { readonly kind: "simple"; readonly name: QName; readonly decl?: SimpleTypeDecl | undefined; readonly codec: { readonly id: string; readonly rootKind: RootKind; schema(direction: "input" | "output"): JsonSchema } }
  | { readonly kind: "any"; readonly name: QName; readonly decl?: SimpleTypeDecl | undefined };
export interface TypeModel {
  /** Для привязанного поля — запись (или массив), которой оно принадлежит; для привязанной декларации — `undefined`. */
  readonly owner: RecordType | ArrayTypeDecl | undefined;
  resolve(name: QName): TypeModelEntry | undefined;
  typeOf(field: FieldDecl): TypeModelEntry;
}
export declare function typeModelOf(value: unknown): TypeModel | undefined;
/** @module src/kernel/schema.ts
 *  Форма `schemaFor` (общая для слоя типов и исполнителя): схема замороженная; корень записи — `type:"object"` на месте (`properties`/`required`), прочие типы — по виду;
 *  именованные типы — в корневом `$defs` по ЛОКАЛЬНОМУ имени типа (только достижимые), ссылки — локальные `#/$defs/<имя>` (имя с `~`/`/` экранируется по JSON Pointer);
 *  запись — закрытый объект (`additionalProperties:false`); у записи с наследниками — `oneOf` из базовой ветви БЕЗ `$type` и ветвей наследников с `properties.$type:{const:"<локальное имя>"}`
 *  и `required:["$type"]`; nillable — `oneOf` из значения и `null`. Исполнитель (`operation-schema`) опирается на эту форму при выводе публичной схемы и удалении ключей. */
export declare function schemaFor(type: XsdTypeDecl, direction: "input" | "output"): JsonSchema;
export declare function assertSchema(schema: JsonSchema): void;
/** Никогда не возвращает `[]` при исчерпании предела: возвращается проблема с кодом `budget_*`. */
export declare function validateJson(schema: JsonSchema, value: unknown, budget: ValidationBudget, omittableNullIssues?: WeakSet<Issue>): readonly Issue[];
/** Библиотека типов WSDL (раздел 13 п. 8): все объявления один раз; покрывает образцы и внутренние Open/Close; runtime WSDL не читает.
 *  Значение — импорт `wsdl-types.generated.ts` (генератор `scripts/gen-wsdl-types.ts`); заглушка (пустой массив) в рабочем коде не используется.
 *  Производные типы в JSON — дискриминатор `$type` (раздел 13 п. 1). @module src/kernel/wsdl-types.ts */
export declare const WSDL_TYPES: readonly XsdTypeDecl[];
/** Источник (1) правил опускания ключей: (объявляющий тип, поле, RefKind). @module src/kernel/wsdl-types.ts */
export declare const KEY_FIELD_RULES: readonly KeyFieldRule[];

// ───────────────────────── Бюджеты и лимиты (§5 `limits.ts`) ─────────────────────────

/** Ключи совпадают с флагами без `--` (§6, схема `Budgets`). Единицы: секунды — `snapshot-ttl`, `ref-ttl`; в минуту — `rate-limit*`
 *  (окно 60 с); миллисекунды — `timeout-ms` (вход, метод, закрытие); байты — `max-*-bytes`, `max-soap-*`, `snapshot-bytes`. */
export interface Budgets {
  readonly "rate-limit-login": number;            // 12 / 60 с; 0..3600; 0 отключает
  readonly "rate-limit": number;                  // 120 стартов / 60 с; 0..3600
  readonly "timeout-ms": readonly [open: number, method: number, close: number]; // 15000,60000,10000; каждый 1..300000
  readonly "max-input-bytes": number;             // 1 МиБ; 1 КиБ..16 МиБ
  readonly "max-frame-bytes": number;             // 200 000; 4 КиБ..4 МиБ
  readonly "max-soap-request": number;            // 4 МиБ; 1 КиБ..32 МиБ
  readonly "max-soap-response": number;           // 8 МиБ; 1 КиБ..32 МиБ
  readonly "xml-max-depth": number;               // 64; 8..128
  readonly "xml-max-nodes": number;               // 100 000; 16..500 000
  readonly "snapshot-bytes": number;              // 16 МиБ; 0..64 МиБ; 0 отключает хранилище
  readonly "snapshot-ttl": number;                // 300 с; 1..3600
  readonly "max-refs": number;                    // 4096; 1..16384
  readonly "max-refs-report"?: number;            // не задан; 1..max-refs
  readonly "max-refs-person-edit"?: number;       // не задан; 1..max-refs
  readonly "max-refs-org-unit-edit"?: number;     // не задан; 1..max-refs
  readonly "ref-ttl": number;                     // 1800 с; 1..86400
  readonly "max-service-message-bytes": number;   // 4096; 1..65536
}
export type BudgetKey = keyof Budgets;
/** Имена необязательных пределов для CLI, предпросмотра, RefStore и `limit.name`. @module src/kernel/shared.ts */
export declare const REF_LIMIT_FLAGS: Readonly<{
  report: "max-refs-report"; personEdit: "max-refs-person-edit"; orgUnitEdit: "max-refs-org-unit-edit";
}>;
type RefLimitName = (typeof REF_LIMIT_FLAGS)[keyof typeof REF_LIMIT_FLAGS];
export declare const REF_LIMIT_NAMES: readonly RefLimitName[];
export declare function overTotalRefLimit(budgets: Pick<Budgets, "max-refs" | RefLimitName>): RefLimitName | undefined;
/** Отказ при превышении: различает ошибку инструмента, протокольный отказ JSON-RPC и предупреждение. */
export type BudgetRefusal =
  | { readonly kind: "tool_error"; readonly code: KernelErrorCode }
  | { readonly kind: "protocol"; readonly rpcCode: number; readonly message: string }
  | { readonly kind: "warning"; readonly code: string };
/** Строка таблицы §5. Для `timeout-ms` `min`/`max` — диапазон КАЖДОГО элемента тройки;
 *  для пределов по видам `max` — статический потолок, итоговый предел — `max-refs`. */
export interface BudgetSpec<K extends BudgetKey = BudgetKey> {
  readonly flag: K;
  readonly default: Budgets[K];
  readonly min: number;
  readonly max: number;
  readonly unit: "per_minute" | "ms" | "bytes" | "count" | "s";
  readonly refusals: readonly BudgetRefusal[];
}
/** Сырой вход `resolveBudgets`: значения CLI/файла (необязательные, возможно строки CLI). */
export type RawBudgets = { readonly [key: string]: unknown };
export interface Admission {
  /** Занимает допуск (до `await`); освобождение — возвращённой функцией в `finally`. Close внутреннего цикла новый допуск не расходует. */
  enter(options: { readonly internalLogin: boolean }): () => void;
}
/** @module src/kernel/limits.ts */
export declare const BUDGET_SPECS: readonly { [K in BudgetKey]-?: BudgetSpec<K> }[BudgetKey][];
/** Принимает и уже разрешённый набор (`Budgets`: сборка повторно проверяет `KernelConfig.budgets`). */
export declare function resolveBudgets(raw: RawBudgets | Budgets): Budgets;
export declare function createAdmission(options: { readonly budgets: Budgets; readonly now: () => number }): Admission;

// ───────────────────────── Ошибки и результаты (§4 `errors.ts`, выход) ─────────────────────────

export type KernelPhase = "validate" | "resolve" | "open" | "method" | "close" | "deliver";
export type CloseStateKernel = "not_attempted" | "closed" | "unconfirmed";
/** Для изменяющих операций; для чтений допустимо `null`. */
export type KernelOutcome = "not_sent" | "rejected" | "unknown" | "executed_unreadable" | null;
export type KernelErrorCode =
  | "invalid_arguments" | "internal_session_denied" | "ref_invalid" | "ref_expired" | "ref_unconfirmed"
  | "cursor_invalid" | "cursor_expired" | "busy" | "destination_not_allowed"
  // коды бюджетов (таблица §5)
  | "login_rate_limited" | "rate_limited" | "frame_limit" | "soap_request_limit" | "soap_response_limit"
  | "xml_depth_limit" | "xml_nodes_limit" | "snapshot_limit" | "ref_capacity"
  | "transport_timeout" | "transport_failed" | "http_status" | "soap_fault" | "soap_header_unsupported"
  | "soap_version_mismatch" | "xml_invalid" | "bad_receipt" | "unsafe_output" | "internal_error"
  // код нереализованного пути: словарь сообщений errors.ts; штатно не выдаётся (заглушек в рабочем коде нет)
  | "not_implemented";
/** `limit={name,max,actual,atLeast?:true}`. */
export interface LimitInfo { readonly name: string; readonly max: number; readonly actual: number; readonly atLeast?: true }
/** Фиксированная причина `invalid_arguments` (решение 7): JSON `null` у необязательного не-`nillable` поля → `omit_field` («опустите поле»); сообщение
 *  фиксировано и НЕ отражает ни значения, ни ключа клиента. `internal_session_may_remain` — внутренний вход мог дойти до службы, а Close не подтверждён или не
 *  предпринимался: сеанс оператора на службе мог остаться открытым (исход метода и состояние закрытия остаются своими полями). */
export type KernelReason = "omit_field" | "internal_session_may_remain";
export interface KernelErrorInit {
  readonly code: KernelErrorCode;
  readonly phase: KernelPhase;
  readonly outcome: KernelOutcome;
  readonly closeState: CloseStateKernel;
  readonly limit?: LimitInfo;
  readonly reason?: KernelReason;
}
/** Превышение кадра: всегда `code:"frame_limit"` с `limit {name,max,actual}`; положительную квитанцию `response_too_large` не заменяет (исход
 *  `executed_unreadable`). */
export type FrameLimitInit = KernelErrorInit & { readonly code: "frame_limit"; readonly limit: LimitInfo };
/** Сообщения — из фиксированного словаря исполнителя; сырой текст входа и службы в сообщение не попадает. */
export declare class KernelError extends Error {
  constructor(init: KernelErrorInit);
  readonly code: KernelErrorCode;
  readonly phase: KernelPhase;
  readonly outcome: KernelOutcome;
  readonly closeState: CloseStateKernel;
  readonly limit?: LimitInfo;
  readonly reason?: KernelReason;
}
/** Коды отказа запуска. Отказ несёт код и, при известном флаге, ИМЯ флага без значения. `bootstrap` превращает `LaunchRefusal` в код выхода 2
 *  с фиксированной причиной; любое иное исключение — код 1. Бросают `parseLaunch`, `readConfigFile`, `compilePolicy`. @module src/kernel/errors.ts */
export type LaunchRefusalCode =
  | "unknown_flag" | "duplicate_flag" | "missing_value" | "invalid_value" | "flag_conflict"
  | "event_url_invalid"
  | "config_unreadable" | "config_too_large" | "config_invalid_encoding" | "config_invalid_json" | "config_duplicate_key" | "config_unknown_key" | "config_secret_key" | "config_invalid_value"
  | "credentials_required" | "unexpected_credentials" | "endpoint_required" | "invalid_endpoint" | "insecure_http_denied" | "remote_http_denied"
  | "missing_adapter" | "blocked_dependency" | "pin_required" | "pin_mismatch" | "revision_mismatch" | "tls_verification_disabled";
export declare const LAUNCH_REFUSAL_CODES: readonly LaunchRefusalCode[];
export type LaunchRefusalHint = "internal_session_allow" | "value_shape" | "path_shape";
export declare class LaunchRefusal extends Error {
  constructor(init: { readonly code: LaunchRefusalCode; readonly flag?: string; readonly hint?: LaunchRefusalHint });
  readonly code: LaunchRefusalCode;
  /** Имя известного флага без `--` и без значения. */
  readonly flag?: string;
  /** Токен варианта фиксированной подсказки (без значений): `internal_session_allow` — только у `unexpected_credentials`; `value_shape` и `path_shape` — у `config_invalid_value` по `tls-ca-file`: `value_shape` — форма значения ключа, `path_shape` — форма пути к файлу CA (а не содержимое файла). */
  readonly hint?: LaunchRefusalHint;
}
/** Ошибка транспорта несёт `delivery` (§6). Исполнитель назначает итоговую фазу и исход ЦЕЛЕВОГО метода даже при падении внутреннего Open/Close.
 *  @module src/kernel/errors.ts */
export declare class TransportFailure extends KernelError {
  constructor(init: KernelErrorInit & { readonly delivery: "not_sent" | "possibly_sent" });
  readonly delivery: "not_sent" | "possibly_sent";
}

/** Страница (§5 `page`; единицы: `items` — позиции, `utf8` — байты UTF-8, `base64` — группы по четыре символа, `json-bytes` — байты
 *  сериализованного JSON). У последней страницы `complete:true`, курсора нет; у остальных `complete:false` и `cursor`. */
export type PageMode = "items" | "utf8" | "base64" | "json-bytes";
export type Page<M extends PageMode = PageMode> = {
  readonly mode: M;
  readonly start: number; readonly end: number; readonly total: number;
} & ({ readonly complete: true; readonly cursor?: never } | { readonly complete: false; readonly cursor: string });

/** Общая часть `mcp`: `close` — только внутренний цикл. */
interface McpBase { readonly close?: "closed" | "unconfirmed"; readonly warnings?: readonly Warning[] }
/** Ветви выдачи (§4 «Публичная схема выхода», блокирующий стык 4). Взаимоисключающие по обязательным/запрещённым полям; схема выхода
 *  генерирует только достижимые ветви без пересечения `oneOf`. */
export interface Present { readonly operation: string; readonly data: Json; readonly mcp: McpBase & { readonly outcome?: "rejected" | "unknown"; readonly page?: never; readonly dataState?: never } }
/** Успешное отсутствие: `data` запрещено; `dataState:"absent"`; только `void` или допустимое отсутствие результата (чтение; `emptyReceipt`). Без `outcome`. */
export interface AbsentBranch { readonly operation: string; readonly data?: never; readonly mcp: McpBase & { readonly dataState: "absent"; readonly outcome?: never; readonly page?: never } }
/** ОШИБОЧНАЯ форма отсутствия (раздел 13 п. 2): значимая операция (`isSignificantOutcome`) вернула корректный ответ без `…Result` →
 *  `isError:true`, `outcome:"unknown"`, `warnings` ОБЯЗАТЕЛЕН и первым содержит `receipt_absent`; `data` опускается. Не путать с `bad_receipt` (повреждённая
 *  квитанция — `Failure`) и с корректным `emptyReceipt` (`AbsentBranch` без `outcome`). */
export interface AbsentReceiptBranch {
  readonly operation: string; readonly data?: never;
  readonly mcp: Omit<McpBase, "warnings"> & { readonly dataState: "absent"; readonly outcome: "unknown"; readonly page?: never; readonly warnings: readonly [{ readonly code: "receipt_absent"; readonly message: string }, ...Warning[]] };
}
/** Только для `paging:"local"`; объединение по режиму: `items` → массив; `utf8`/`base64`/`json-bytes` → строка. Без `dataState`/`outcome`. */
export type Fragment =
  | { readonly operation: string; readonly data: readonly Json[]; readonly mcp: McpBase & { readonly page: Page<"items">; readonly dataState?: never; readonly outcome?: never } }
  | { readonly operation: string; readonly data: string; readonly mcp: McpBase & { readonly page: Page<"utf8" | "base64" | "json-bytes">; readonly dataState?: never; readonly outcome?: never } };
/** Только `error`. */
export interface Failure {
  readonly error: {
    readonly code: KernelErrorCode; readonly phase: KernelPhase; readonly outcome: KernelOutcome;
    readonly closeState: CloseStateKernel; readonly message: string; readonly limit?: LimitInfo; readonly reason?: KernelReason;
  };
}
export type PublicPayload = Present | AbsentBranch | AbsentReceiptBranch | Fragment | Failure;

/** Один `content.text` с JSON того же `structuredContent` во всех ветвях. */
type TextContent = readonly [{ readonly type: "text"; readonly text: string }];
/** Успех: без `isError` и без `outcome`. Прикладной отказ — `Present` с `isError:true` и `mcp.outcome`. Failure — всегда `isError:true`. */
export type ToolResult =
  | { readonly content: TextContent; readonly structuredContent: (Present & { readonly mcp: { readonly outcome?: never } }) | AbsentBranch | Fragment; readonly isError?: never }
  | { readonly content: TextContent; readonly structuredContent: Present & { readonly mcp: { readonly outcome: "rejected" | "unknown" } }; readonly isError: true }
  | { readonly content: TextContent; readonly structuredContent: AbsentReceiptBranch; readonly isError: true }
  | { readonly content: TextContent; readonly structuredContent: Failure; readonly isError: true };
/** Результат пагинатора (§5 `PublicResult`) — готовый `ToolResult`. */
export type PublicResult = ToolResult;
/** @module src/kernel/errors.ts. Сообщения берутся из фиксированного словаря исполнителя. */
export declare function toToolFailure(error: unknown): Extract<ToolResult, { readonly structuredContent: Failure }>;

/** Сторожевое значение предела кадра: пустой результат (`content: []`), НЕ `ToolResult` (у того ровно один элемент `content`) и не идёт ни в `fits`, ни в `fitsWorstCase`, ни в ответ MCP.
 *  Единственный экземпляр — `LIMIT_PROBE` (`src/kernel/rpc-tools-frame.ts`); `rpc-tools` вызывает `frame.measure(LIMIT_PROBE)` ПОСЛЕ исполнителя, чтобы узнать `max` без сериализации результата. */
export interface FrameLimitProbe { readonly content: readonly []; readonly structuredContent: object }
/** Кадр JSON-RPC: все методы используют ТОТ ЖЕ сериализатор RPC. `measure` — размер кадра с ТЕКУЩИМ `id` и завершающим LF и предел кадра
 *  (`{actual,max}`); `fits` ВЫВОДИТСЯ из `measure` (`actual <= max`); `fitsWorstCase` — с действительно максимальным экранированием допустимого `id`
 *  (128 экранируемых символов). Бинарный поиск страниц проверяет И `fits`, И `fitsWorstCase`. Создаёт RPC-слой. Допущение: `measure`,
 *  `fits` и `fitsWorstCase` — монотонный измеритель размера на ОДНОМ и том же сериализаторе RPC (`serializeFrameLine`): больший результат не даёт меньший размер,
 *  экранирование не зависит от позиции в кадре, `fitsWorstCase` не мягче `fits`. Исполнитель и пагинатор опираются на это допущение при бинарном поиске страниц. @module src/kernel/shared.ts */
export interface FrameContext {
  /** Принимает и `FrameLimitProbe` (только `rpc-tools`, чтобы узнать предел кадра): измеритель, читающий `content[0]`, обязан различать маркер (по идентичности константы `LIMIT_PROBE`). */
  readonly measure: (result: ToolResult | FrameLimitProbe) => { readonly actual: number; readonly max: number };
  readonly fits: (result: ToolResult) => boolean;
  readonly fitsWorstCase: (result: ToolResult) => boolean;
}
/** `fits` выводится из `measure`; `fitsWorstCase` задаёт RPC-слой тем же сериализатором. НЕОБЯЗАТЕЛЬНЫЙ ВНУТРЕННИЙ ВХОД `idSlack`: функция, возвращающая точную разность размеров кадра с худшим id
 *  (наибольшая запись допустимого id: строка максимальной длины из экранируемых символов либо `Number.MIN_SAFE_INTEGER`, что длиннее) и кадра с текущим id, в байтах — канонической сериализацией двух ПРИМИТИВНЫХ id,
 *  без сериализации объектов и кандидатов. Фабрика вызывает её ОДИН раз в try при создании и записывает целое число в диапазоне [0, 770) в закрытый WeakMap, ключ — возвращаемый контекст; иначе «подсказки нет».
 *  У контекста свойства `idSlack` нет; регистрации произвольных функций и установки подсказки извне не существует. Финальная проверка каждой страницы реальным измерителем остаётся обязательной. */
export declare function createFrameContext(frame: { readonly measure: FrameContext["measure"]; readonly fitsWorstCase: FrameContext["fitsWorstCase"]; readonly idSlack?: () => number }): FrameContext;
/** Подсказка запаса худшего id контекста, созданного `createFrameContext` с входом `idSlack`; `undefined` — подсказки нет (в том числе у любого стороннего объекта). Только чтение. @module src/kernel/shared.ts */
export declare function frameSlack(frame: FrameContext): number | undefined;
/** Значимость исхода определяется по `effect`, а не только по `changesData`: значим любой эффект, кроме `read` (`resource_open`, `resource_close`,
 *  `session_touch` и `credential_issue` тоже). Инвариант `defineOperation`: `changesData !== false` ⇒ `effect !== "read"`. @module src/kernel/shared.ts */
export declare function isSignificantOutcome(op: Pick<Operation, "effect">): boolean;
/** Исход до отправки целевого POST у значимой операции или чтения S2 только по операторской ссылке. */
export declare function outcomeBeforeSend(op: Pick<Operation, "effect" | "sessionClass" | "refs">): "not_sent" | null;
/** Доказательство ключа (частичный внутренний Open). `openKeyProof` читают только `session.ts` и `refs.ts` (проверяет граф-тест). @module src/kernel/shared.ts */
export declare function createKeyProof(key: string): KeyProof;
export declare function openKeyProof(proof: KeyProof): string;
/** Приватный перенос метаданных удаления ключа (интеграция; проектное решение: сырые значения НЕ выдаются наружу). `Parsed` их не несёт ни перечислимыми, ни неперечислимыми
 *  свойствами: точные пути (`OmittedKey`) и СТРОКИ удалённых ключей запечатываются в `WeakMap` модуля `shared.ts` и не попадают в JSON, копии и снимки.
 *  `sealOmission` вызывает только разбор ответа (`operation*.ts`), `openOmission` читает только сеанс (`session*.ts`) — проверяет граф-тест. Для `Parsed` без
 *  запечатывания (двойник, отказ) `openOmission` даёт пустые списки. `SessionResult.omitted` — те же пути; ключи доходят до `checkKeyReflection`. @module src/kernel/shared.ts */
export interface Omission {
  readonly paths: readonly OmittedKey[];
  readonly keys: readonly string[];
  /** Непроверенные строки из отброшенных полей частичного отказа; проверяются только на эхо в ErrorMessage. */
  readonly messageKeyCandidates?: readonly string[];
}
export declare function sealOmission<T extends object>(parsed: T, omission: Omission): T;
export declare function openOmission(parsed: object): Omission;

// ───────────────────────── Исполнитель: аннотации, ссылки, сеанс, страницы ─────────────────────────

/** @module src/kernel/annotations.ts */
export declare function deriveAnnotations(title: string, effect: Effect): ToolAnnotations;

export type PublicRef = string; // непрозрачный случайный токен, типизированный, привязан к поколению процесса/родителя
/** Непрозрачные брендированные объекты без открытых полей. Сырой ключ — только `RefStore.keyForWire`. */
export type Reservation = Brand<"Reservation">;
export type PrivateLease = Brand<"PrivateLease">;
/** Родитель ссылки — уже разрешённая аренда. */
export type RefParent = PrivateLease;
/** Ссылка, подготовленная, но ещё НЕ опубликованная: токен известен (для измерения кадра), но недействителен до `publish`. */
export type PendingRef = Brand<"PendingRef"> & { readonly token: PublicRef };
export interface RefStore {
  /** Резерв ёмкости и энтропии — до отправки; ограниченные попытки при коллизии токена. */
  reserve(kind: RefKind, parent?: RefParent): Reservation;
  /** Резерв открытого ресурса ЯВНО завершается одним из: `publish` (после безопасности, схемы и кадра) либо `quarantine` (без выдачи) (заменяет
   *  однофазный `commit` §5). Если положительная квитанция есть, а ссылка непригодна к выдаче, — `quarantine` и исход
   *  `executed_unreadable` (не `not_sent`/`rejected`). `prepare` привязывает служебный ключ и выдаёт `token`, но ссылка ещё не действует. */
  prepare(reservation: Reservation, serviceKey: string): PendingRef;
  publish(pending: PendingRef): PublicRef;
  /** Без выдачи: вид/родитель остаются в карантине; локальный TTL не подтверждает закрытие на службе. Принимает и `Reservation` (положительная квитанция БЕЗ
   *  пригодного ключа: `PendingRef` не создан, резерв всё равно остаётся в карантине). */
  quarantine(held: Reservation | PendingRef): void;
  resolve(ref: PublicRef, kind: RefKind, parent?: RefParent): PrivateLease; // сырой ID остаётся в ядре
  /** Непрозрачные доказательства ключей ВСЕХ известных хранилищу ресурсов (живые, карантин и удерживаемые ими родители) для проверки отражения. Читать вправе только
   *  `session*`/`refs*` через `openKeyProof`; сырые ключи наружу не отдаются. */
  knownKeyProofs(): readonly KeyProof[];
  /** Непрозрачные доказательства ВСЕХ ключей, подготовленных процессом, в том числе истёкших, закрытых и вытесненных ссылок (набор защиты выдачи отделён от срока и ёмкости ссылок). Переполнение
   *  набора (предел процесса) — `ref_capacity` ДО отправки открывающего запроса: место резервируется вместе с резервом (`reserve`), ключ молча не забывается, чтение набора не блокируется.
   *  `from` — позиция, с которой читать прирост (набор лишь растёт). Читать вправе только `session*`/`refs*` через `openKeyProof`. */
  protectedKeyProofs(from?: number): readonly KeyProof[];
  /** Место в наборе защиты под ключ внутреннего входа S1 — ДО внутреннего Open (`ref_capacity` при исчерпании, запросов нет). `retainKey` оставляет ключ в наборе навсегда (закрытие не подтверждено),
   *  `releaseKeySlot` освобождает место (подтверждённое закрытие, вход без ключа). Один GUID в любой записи (регистр, скобки, `urn:uuid:`, дефисы) занимает одно место. */
  holdKeySlot(): unknown;
  retainKey(slot: unknown, key: string): void;
  releaseKeySlot(slot: unknown): void;
  /** Сырой ключ для подстановки в `ManagedSlot`: проверяет принадлежность хранилищу и живое поколение. */
  keyForWire(lease: PrivateLease): string;
  /** Завершает резерв, пока положительной квитанции нет (запрос не ушёл, отказ, неизвестный исход открытия). Положительная квитанция БЕЗ пригодного ключа —
   *  публичный исход `executed_unreadable`, резерв остаётся в карантине (`quarantine(reservation)`) даже без `PendingRef`; `finish(…, "unknown")` для
   *  этого случая НЕ использовать. После положительной квитанции с ключом — `prepare`. */
  finish(reservation: Reservation, outcome: "not_sent" | "rejected" | "unknown"): void;
  invalidate(lease: PrivateLease, reason: "confirmed_close" | "documented_autoclose"): void;
  /** Операторские сеансы: продление ЛОКАЛЬНОГО срока опубликованной ссылки после подтверждённого `lifecycle.touch` (ContinueSession, код 0). Срок отсчитывается заново; ёмкость, состояние и дочерние ссылки
   *  не меняются, срок на службе он не определяет. Для недействительной аренды — `ref_invalid`/`ref_expired`. Вызывает только сеанс (`session.ts`). */
  touch(lease: PrivateLease): void;
}
/** `ttlMs` — миллисекунды (флаг `--ref-ttl` в секундах переводит вызывающий). `random` — production: CSPRNG. `maxProtectedKeys` — предел набора защищаемых ключей процесса (по умолчанию 65536);
 *  параметр СБОРКИ хранилища, не флаг CLI: производственная сборка его не задаёт, меньшие значения нужны тестам. */
export declare function createRefStore(options: {
  readonly maxRefs: number; readonly ttlMs: number; readonly now: () => number; readonly random: (bytes: number) => Uint8Array; readonly maxProtectedKeys?: number;
  readonly maxRefsByKind?: Readonly<Partial<Record<Exclude<RefKind, "session">, number>>>;
}): RefStore;

export type CloseState = "closed" | "unconfirmed";
/** Транспортная функция (результат `createTransport`). `deadlineMs` — АБСОЛЮТНЫЙ момент на тех же монотонных часах, что `now` зависимостей. */
export type Post = (request: Request, options: { readonly phase: "open" | "method" | "close"; readonly deadlineMs: number }) => Promise<HttpReply>;
/** Реквизиты оператора — только `argv`: не в `OperationSpec`, preview или результатах. */
export type Credentials = Readonly<{ username: string; password: string }> | null;

/** Внутренний итог выполнения сеанса (не публичный). `receipt` — состояние квитанции (отдельно от качества выдачи); `replacement` — публичная ссылка вместо
 *  ключа квитанции (ссылка подготовлена `prepare`, опубликует исполнитель). `omitted` — ТОЧНЫЕ удалённые пути (`OmittedKey.path`): у `OpenSession*` опускается
 *  `SessionID`, остаются `RootOrgUnitID` и `RootTerritoryID`; признак «значение похоже на GUID» не используется. Из `parsed.lexical` исключаются ТОЛЬКО
 *  удалённые узлы, но их ключи сравниваются со ВСЕМИ оставшимися данными (`checkKeyReflection`: только ключи, всегда включена). Режим проверки пары
 *  (exact/substring/off) исполнитель применяет отдельно. Исполнитель добавляет `mcp.warnings` `service_key_omitted`, если `omitted` не пуст.
 *  Неясное/неподтверждённое закрытие результат метода НЕ меняет (`close:"unconfirmed"`). */
export interface SessionResult {
  readonly parsed: Parsed;
  readonly close?: CloseState;
  readonly receipt: ReceiptState;
  readonly replacement?: Readonly<{ to: JsonPointer; ref: PendingRef }>;
  readonly omitted: readonly OmittedKey[];
  readonly serviceResultOmitted?: true;
  readonly checkKeyReflection: (lexical: LexicalView, value: Json) => void;
  readonly checkMessageKeyReflection?: (lexical: LexicalView, value: Json) => void;
}
/** Одноразовый план исполнения (блокирующий стык 1): preflight включает точные кодеки, размер запроса с подстановкой GUID для S1 и проверку
 *  запроса внутреннего входа; `run` повторно проверяет живость аренды перед отправкой. Production-исполнитель: prepare → enter → run → finally. */
export interface SessionPlan {
  readonly internalLogin: boolean;
  run(): Promise<SessionResult>;
}
export interface SessionEngine {
  /** Применяет `internalSession` и все проверки до POST; сеть не используется. */
  prepare(op: Operation, fields: readonly WireField[], args: Readonly<JsonObject>): SessionPlan;
  /** Низкоуровневый делегат: `prepare(...).run()` без допуска. */
  execute(op: Operation, fields: readonly WireField[], args: Readonly<JsonObject>): Promise<SessionResult>;
}
/** Зависимости сеанса (блокирующий стык 1). `bindingFor` использует фиксированную версию SOAP, `wsdl.actions[version]` и проверенные QName обёрток;
 *  внутренние Open/Close используют ТУ ЖЕ версию. `internalSession` применяется в подготовке (до POST); в `ExecutorDeps` не дублируется.
 *  @module src/kernel/session.ts */
export interface SessionDeps {
  readonly post: Post;
  readonly codecs: CodecTable;
  readonly refs: RefStore;
  readonly budgets: Budgets;
  readonly credentials: Credentials;
  readonly domain: string | undefined;
  readonly now: () => number;
  readonly bindingFor: (op: Operation) => Binding;
  readonly internalSession: "allow" | "deny";
  /** Проверенные декларации внутренних Open/Close: предоставляет сборщик, тесты внедряют свои; регистрации этих имён в публичном наборе не требуется.
   *  ОБА запроса используют `bindingFor` выбранной версии SOAP. */
  readonly internalOps: { readonly open: Operation; readonly close: Operation };
}
export declare function createSessionEngine(deps: SessionDeps): SessionEngine;

/** `rootEncoding` определяет выходной кодек; пагинатор принимает только полностью проверенный УСПЕШНЫЙ результат; `json` (байты
 *  сериализации) — резервный режим. Прикладной отказ и `native` не пагинируются; повтор курсора не сдвигает позицию и не продлевает TTL. */
/** Принимает ТОЛЬКО полностью проверенный успешный `data`: не частичный SOAP и не прикладной отказ. */
export interface PageMeta {
  readonly warnings?: readonly Warning[];
  readonly close?: "closed" | "unconfirmed";
  readonly rootEncoding: "items" | "utf8" | "base64" | "json";
}
export interface Pager {
  /** Бинарный поиск размера (раздел 13 п. 5) проверяет И `frame.fits`, И `frame.fitsWorstCase` (последний — с максимальным экранированием `id`). */
  first(op: Operation, value: Json, meta: PageMeta, frame: FrameContext): PublicResult;
  next(op: Operation, cursor: string, frame: FrameContext): PublicResult;
  /** Число удерживаемых снимков и их учтённый объём (без содержимого). */
  retained(): { readonly snapshots: number; readonly bytes: number };
}
/** `ttlMs` — миллисекунды; `maxBytes` — суммарный объём снимков (`--snapshot-bytes`). `timers` (необязательно, для тестов) — планировщик освобождения просроченных снимков на ближайшем
 *  сроке: по умолчанию настоящий таймер с `unref`. @module src/kernel/pagination.ts */
export declare function createPager(options: {
  readonly maxBytes: number; readonly ttlMs: number; readonly now: () => number; readonly random: (bytes: number) => Uint8Array;
  readonly timers?: { set(fn: () => void, ms: number): unknown; clear(handle: unknown): void };
}): Pager;

/** Зависимости исполнителя: без `now` (часы принадлежат допуску, сеансу, ссылкам, pager) и без `internalSession`/`bindingFor`
 *  (зависимости сеанса). `credentials` — только источники защиты от отражения. */
export interface ExecutorDeps {
  /** Уже проверенные неизменяемые префиксы экземпляра; только для EventsSubscribe. */
  readonly eventUrlAllow?: readonly [string, ...string[]];
  readonly session: SessionEngine;
  readonly refs: RefStore;
  readonly pager: Pager;
  readonly admission: Admission;
  readonly budgets: Budgets;
  readonly serviceMessages: "show" | "hide";
  readonly credentialReflection: "exact" | "substring" | "off"; // ключ сеанса проверяется всегда, и при `off`
  readonly credentials: Credentials;
}
export type Executor = (op: Operation, args: unknown, frame: FrameContext) => Promise<ToolResult>;
/** `createExecutor`: prepare → enter → run → finally; ключ квитанции удаляется адресно; отражение проверяется во всех остальных выдаваемых
 *  данных. Неясный/неподтверждённый Close НЕ меняет результат метода (§4: `close:"unconfirmed"`); положительная квитанция не заменяется
 *  `response_too_large`; если разрешённый `ErrorMessage` не помещается — опускается с фиксированным предупреждением. @module src/kernel/operation.ts */
export declare function defineOperation(spec: OperationSpec): Readonly<Operation>;
export declare function createExecutor(deps: ExecutorDeps): Executor;

// ───────────────────────── Конфигурация, транспорт, RPC ─────────────────────────

export type StartEnv = { readonly [key: string]: string | undefined };
/** Чтение `--config`: путь → корневой объект JSON. Реализация — `readConfigFile` (`config-file.ts`): предел 1 МиБ, строгие UTF-8/JSON,
 *  дубли ключей (включая эквивалентные escape) — здесь, до потери при JSON-разборе. Проверка ключей и значений — в `parseLaunch` (закрытая схема). */
export type ConfigReader = (path: string) => Promise<JsonObject>;
/** Чтение сертификатов ключа `tls-ca-file`: путь файла настроек и значение ключа (относительный путь — от каталога файла настроек) → PEM-строки 1…64 сертификатов. */
export type CaReader = (configPath: string, caPath: string) => Promise<readonly string[]>;
/** @module src/kernel/config-file.ts. Один дескриптор, обычный локальный файл, чтение не более 1 МиБ+1, закрытие в finally; устройства и
 *  UNC не принимаются. `node:fs` разрешён только этому модулю. */
export declare function readConfigFile(path: string): Promise<JsonObject>;
/** Те же проверки файла, что у `readConfigFile`, и строгий PEM: только блоки `CERTIFICATE` (1…64), каждый — допустимый X.509; приватный ключ, мусор и повреждённый блок — `config_invalid_value`
 *  по ключу `tls-ca-file`. Читается один раз на запуск (в том числе в предпросмотре). @module src/kernel/config-file.ts */
export declare function readCaFile(configPath: string, caPath: string): Promise<readonly string[]>;
/** Нормализованная конфигурация запуска: ключи — как в схеме JSON-файла `--config` §6 (единственный источник; командная строка настроек не несёт). Значения по умолчанию:
 *  правила пусты, `internal-session` = deny, SOAP 1.1, оба HTTP-разрешения false, `service-messages` = show, `credential-reflection` = exact. `endpoint`/`domain` необязательны в типе:
 *  применимость проверяется по ЗАМОРОЖЕННОМУ выбору. Различие режимов: `serve` получает `credentials` (пара либо null; значения не перечисляются) и `endpoint`, `tlsCa`; `preview`
 *  не получает ни пары, ни адреса — только `credentialsStatus` и `endpointInfo`. */
export interface KernelConfig {
  readonly catalog: "2026.09";
  readonly "allow-rule": readonly string[];
  readonly "deny-rule": readonly string[];
  readonly "event-url-allow"?: readonly [string, ...string[]];
  readonly local?: "matrix_status";
  readonly "internal-session": "allow" | "deny";
  readonly endpoint?: string;
  readonly domain?: string;
  readonly soap: SoapVersion;
  readonly "allow-insecure-http": boolean;
  readonly "allow-remote-http": boolean;
  readonly "service-messages": "show" | "hide";
  readonly "credential-reflection": "exact" | "substring" | "off";
  readonly "expect-selection"?: string;            // ^[a-f0-9]{64}$
  /** До 4096 уникальных имён реестра (строки); прежний формат пар `{name, contract}` отвергается (`config_invalid_value`). */
  readonly "previous-selection"?: readonly string[];
  readonly budgets: Budgets;
  /** Только `serve`: пара из ключей `username` и `password` файла настроек (`null`, если ключей нет); значения — неперечисляемые свойства (не попадают в JSON, расширение объекта и вывод). */
  readonly credentials?: Credentials;
  /** Только `serve`: PEM сертификатов ключа `tls-ca-file` (только HTTPS одного экземпляра); без ключа поля нет. */
  readonly tlsCa?: readonly string[];
  /** Только `preview`: статус пары без значений. */
  readonly credentialsStatus?: "present" | "absent";
  /** Только `preview`: схема и признак loopback указанного endpoint (адрес не хранится). */
  readonly endpointInfo?: { readonly scheme: "absent" | "http" | "https"; readonly loopback: boolean };
}
/** Две ветви: `help` (`config:null`; файл не читается), `preview|serve` (preview без реквизитов и без отражения endpoint). */
export type LaunchResult =
  | { readonly mode: "help"; readonly config: null }
  | { readonly mode: "preview" | "serve"; readonly config: KernelConfig };
/** Коды выхода: `0` штатно/справка/предпросмотр, `2` конфигурация, `1` внутренняя ошибка запуска, `4` авария stdio. */
export type ExitCode = 0 | 1 | 2 | 4;

/** Результат вычисления выбора: хеш — от редакции и отсортированного списка выбранных имён. Широкий остаток — не отказ (виден в
 *  preview), явно названное отсутствующее имя — отказ; при широком выборе на `serve` нужен пин (`requiresPin`). */
/** `blocked_dependency` — операции S2 (с явным сеансом/ресурсом, кроме самих четырёх операторских сеансов), пока в реестре нет атомарного набора операторских сеансов:
 *  все четыре принятых варианта (`OpenSession`, `OpenSessionWithInLocale`, `ContinueSession`, `CloseSession`) с `operation` (инвариант реестра `l0Accepted`; НЕ выводится
 *  из argv). `missing_adapter` — нет кода. */
export type PolicyReason = "missing_adapter" | "blocked_dependency";
export type PolicyRow =
  | { readonly name: string; readonly allow: readonly number[]; readonly deny: readonly number[]; readonly state: "not_selected" | "ready"; readonly reason: null }
  | { readonly name: string; readonly allow: readonly number[]; readonly deny: readonly number[]; readonly state: "missing" | "blocked"; readonly reason: PolicyReason };
export interface SelectionDelta {
  /** Имена, добавленные к выбору относительно `previous-selection` (по возрастанию). */
  readonly added: readonly string[];
  /** Имена из `previous-selection`, которых в новом выборе нет (по возрастанию). */
  readonly removed: readonly string[];
}
export interface FrozenSelection {
  readonly hash: string;
  readonly eventUrlAllow: { readonly present: boolean; readonly count: number; readonly sha256Prefix: string | null };
  /** Выбранные исполнимые операции: имена по возрастанию. */
  readonly selected: readonly string[];
  readonly rows: readonly PolicyRow[];
  readonly requiresPin: boolean;
  /** `null` — нет принятой базы сравнения (`previous-selection` отсутствует). */
  readonly delta: SelectionDelta | null;
}
export interface TransportConfig {
  readonly endpoint: string;
  readonly soap: SoapVersion;
  readonly "allow-insecure-http": boolean;
  readonly "allow-remote-http": boolean;
  /** Необязательные сертификаты `tls-ca-file`: только для HTTPS; доверие = корни процесса (`getCACertificates('default')`) + эти сертификаты; `rejectUnauthorized` остаётся true. */
  readonly tlsCa?: readonly string[];
  readonly budgets: Pick<Budgets, "max-soap-request" | "max-soap-response" | "timeout-ms">;
}
/** Только тестовое внедрение: не через конфигурацию, MCP или argv. */
export type TransportDoubles = Readonly<{
  now?: () => number;
  httpRequest?: typeof import("node:http").request;
  httpsRequest?: typeof import("node:https").request;
}>;
/** @module src/kernel/config.ts */
export declare function parseLaunch(argv: readonly string[], env: StartEnv, readConfig: ConfigReader, readCa?: CaReader): Promise<LaunchResult>;
/** `registry` — именно проверяемый (в том числе тестовый) реестр, глобальный не берётся неявно. Набор операторских сеансов определяется вызовом существующего `l0Accepted(registry)`
 *  (`config.ts` вправе импортировать `../registry.ts`); список четырёх имён в `config.ts` НЕ дублируется. */
export declare function compilePolicy(config: KernelConfig, registry: Registry, revision?: Revision): FrozenSelection;
/** @module src/kernel/transport.ts. Ошибка несёт `delivery: "not_sent" | "possibly_sent"` (`TransportFailure`). `node:http`/`node:https` — только здесь. */
export declare function createTransport(config: TransportConfig, deps?: TransportDoubles): Post;
/** Инструмент для RPC-слоя v2: `rpc-tools.ts` публикует определение; RPC вызывает `invoke` после общего допуска по имени. */
export interface RpcTool {
  readonly name: string;
  readonly title: string;
  readonly description: string;
  readonly annotations: ToolAnnotations;
  readonly inputSchema: JsonSchema;
  readonly outputSchema: JsonSchema;
  invoke(args: unknown, frame: FrameContext): Promise<ToolResult>;
}
/** @module src/kernel/rpc-tools.ts */
export declare function toRpcTool(op: Operation, execute: Executor): RpcTool;

// ───────────────────────── Интегратор: bootstrap ─────────────────────────

/** Хост запуска: ввод/вывод процесса. `input` — читаемый поток stdio (`data`/`end`/`pause`/`resume`),
 *  `output` — записываемый (`write`), `diagnostics` — поток диагностики (stderr; только фиксированные тексты, без значений флагов и исключений). `registry` и `revision` — необязательные и ТОЛЬКО для
 *  внутрипроцессных тестов (из argv, MCP и окружения не задаются): по умолчанию `REGISTRY` и `REVISION`. */
export interface BootstrapHost {
  readonly env: StartEnv;
  readonly input: NodeJS.ReadableStream;
  readonly output: NodeJS.WritableStream;
  readonly diagnostics: NodeJS.WritableStream;
  readonly registry?: Registry;
  readonly revision?: Revision;
}
/** Код выхода по исключению запуска (`LaunchRefusal` → 2 с фиксированной причиной без значения флага; иное → 1 без текста исключения); `src/server.ts` вызывает его для отказа `parseLaunch` ДО `bootstrap`
 *. Нужны только `host.diagnostics`. @module src/kernel/bootstrap.ts */
export declare function reportLaunchFailure(error: unknown, host: Pick<BootstrapHost, "diagnostics">): 1 | 2;
/** Отказ запуска: `LaunchRefusal` → код выхода 2 с фиксированной причиной (код и имя флага, без значения); неизвестные исключения → 1; авария stdio → 4.
 *  Связывание: профиль → выбор → лимиты, транспорт, RefStore, Pager и исполнитель (один набор) → stdio. Вызывается из `src/server.ts` для режимов
 *  `help|preview|serve`; никто из модулей ядра не импортирует `bootstrap`. @module src/kernel/bootstrap.ts */
export declare function bootstrap(launch: LaunchResult, host: BootstrapHost, options?: BootstrapTestOptions): Promise<ExitCode>;
/** Только для внутрипроцессных тестов кадра `tools/call` (из argv, MCP, окружения и настроек не задаётся): `preflightToolList: false` отключает предзапуск проверки листинга `tools/list` (по умолчанию `true`). */
export interface BootstrapTestOptions { readonly preflightToolList?: boolean }

