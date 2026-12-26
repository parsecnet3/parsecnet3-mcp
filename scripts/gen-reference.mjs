// Generator of the operation reference cards: docs/<lang>/reference/<SDKName>.md (en, ru), one card per SDK name of the registry (156 per language).
// Facts come from the code: the registry and the bound operation declarations (labels, effect, session class, receipt policy, paging, annotations, input schema),
// the pinned selector revision, data/verification.json (status of the laboratory check) and data/notes/part-*.json (purpose and notes written by people).
// Nothing is taken from the manufacturer's documentation: the type and the obligation of an argument are those of the declaration, the texts of the risk classes are our own.
//   node scripts/gen-reference.mjs [--write] [--lang en|ru|all]                write the cards (default mode)
//   node scripts/gen-reference.mjs --check [--lang en|ru|all]                  compare with the committed cards (exit 1 on any difference, missing or extra card)
//   --data-root=<dir> and --docs-root=<dir> replace the data/ and docs/ directories themselves (demonstration and tests on synthetic data; the default is the repository).
// A missing note, a name without a verification status, a duplicate or an unknown name in the data files make the generator refuse with a message.
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { resolve, sep } from 'node:path';
import { REGISTRY } from '../src/registry.mjs';
import { REVISION } from '../src/kernel/revision.mjs';
import { LANGS, loadNotes, loadVerification } from './lib/data-files.mjs';

const ROOT = new URL('../', import.meta.url);
const compare = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
const code = (value) => `\`${value}\``;
const codes = (list) => (list.length === 0 ? '—' : list.map(code).join(', '));
const cell = (value) => String(value).replaceAll('|', '\\|');
const table = (header, rows) => [`| ${header.join(' | ')} |`, `|${header.map(() => '---').join('|')}|`, ...rows.map((row) => `| ${row.map(cell).join(' | ')} |`)];
const list = (items) => items.map((item) => `- ${item}`);

/** UI texts of the cards. Both languages have the same structure: seven sections, the same tables. */
export const DICTIONARY = Object.freeze({
  en: Object.freeze({
    title: (name) => `# ${name}`,
    sections: Object.freeze({ overview: 'Overview', metadata: 'Metadata', parameters: 'Parameters', result: 'Result', risk: 'Risk and effects', verification: 'Verification', enable: 'How to enable' }),
    generated: 'This card is generated from the operation declaration, the pinned selector revision and the data files of the repository (`scripts/gen-reference.mjs`). Names, types and obligations of arguments are those of the declaration.',
    metaHeader: ['Field', 'Value'],
    meta: Object.freeze({ operation: 'SDK operation', risk: 'Selector risk label', domain: 'Domain', data: 'Data labels', effect: 'Effect', session: 'Session class', changes: 'Changes business data', receipt: 'Receipt', paging: 'Paging', action: 'SOAP action', annotations: 'Tool annotations', refs: 'References', deps: 'Internal session steps', lifecycle: 'Reference lifecycle' }),
    riskLabelNote: 'a label of the selector; it does not state what the call does, see the effect below',
    riskGloss: Object.freeze({ read: 'reads data', session: 'session and reference management', write: 'changes business data', security: 'affects access control, identifiers or where data is sent', destructive: 'deletes data or ends objects', hardware: 'sends a command to equipment' }),
    effectUnestablished: 'declared as a write as a precaution; changing business data is not established',
    effectGloss: Object.freeze({ read: 'reads', write: 'writes business data', security_write: 'writes access-related data', destructive: 'deletes or irreversibly changes data', hardware: 'sends a command to equipment', resource_open: 'opens a service resource and returns a reference', resource_close: 'closes a service resource', session_touch: 'extends the operator session', credential_issue: 'issues a credential-like value' }),
    sessionGloss: Object.freeze({
      S0: (op) => (op.lifecycle?.action === 'open' ? 'no ready session is needed; the call opens an operator session' : 'no ready session is needed; the call takes no operator session'),
      S1: () => '`sessionRef` is optional; without it the server can sign in internally and close the session after the call when the settings allow it',
      S2: (op) => `explicit references are required: ${codes(op.refs.map((ref) => ref.arg))}`,
      S3: (op) => `a reference to an editing resource opened earlier is required: ${codes(op.refs.map((ref) => ref.arg))}`,
    }),
    changesGloss: Object.freeze({ yes: 'yes', no: 'no', unknown: 'not established' }),
    receiptGloss: Object.freeze({
      baseResult: 'a `BaseResult` receipt: `Result` and `ErrorMessage`',
      value: 'data without a receipt code',
      emptyReceipt: 'an empty wrapper without a receipt code',
      continueCode: 'a numeric code of the continue call',
    }),
    noData: 'no data',
    shapeGloss: Object.freeze({ record: 'a record', array: 'an array', scalar: 'a scalar value', string_result: 'a string value with a receipt', guid_result: 'a GUID value with a receipt', string: 'a string' }),
    pagingGloss: Object.freeze({ none: 'none: the whole result is returned in one answer', local: 'local: a large result is delivered in pages from memory with `mcpCursor`, without another request to the service', native: 'native: paging is done by arguments of the SDK operation' }),
    annotationsFormat: (a) => `${code(`readOnlyHint: ${a.readOnlyHint}`)}, ${code(`idempotentHint: ${a.idempotentHint}`)}, ${code(`destructiveHint: ${a.destructiveHint}`)}, ${code(`openWorldHint: ${a.openWorldHint}`)}`,
    actionSame: (uri) => `${code(uri)} (SOAP 1.1 and 1.2)`,
    actionDiff: (a, b) => `SOAP 1.1: ${code(a)}; SOAP 1.2: ${code(b)}`,
    lifecycle: Object.freeze({
      open: (kind) => `opens a ${code(kind)} reference`, close: (kind) => `closes a ${code(kind)} reference`, consume: (kind) => `consumes a ${code(kind)} reference after a confirmed receipt`, touch: (kind) => `extends a ${code(kind)} reference`,
    }),
    paramHeader: ['Argument', 'Type', 'Required', 'Notes'],
    yes: 'yes', no: 'no', none: 'The operation takes no arguments.',
    types: Object.freeze({
      string: 'string', integer: 'integer', number: 'number', boolean: 'boolean', object: 'object', any: 'any JSON value', guid: 'GUID string', base64: 'Base64 string', or: 'or', nullable: 'or null',
      arrayOf: (item) => `array of ${item}`, record: (name) => `object ${code(name)}`, poly: (name) => `object ${code(name)} or a derived type (with \`$type\`)`, enumOf: (values) => `string, one of ${values}`,
    }),
    refNotes: Object.freeze({
      sessionOptional: (openers) => `Optional. An opaque session reference from ${openers}. Without it an internal sign-in is used only when the settings allow it (\`"internal-session": "allow"\`). A supplied but invalid reference is not replaced by a sign-in.`,
      sessionRequired: (openers) => `Required. An opaque session reference from ${openers}.`,
      child: (openers) => `Required. An opaque reference returned by ${openers}; it belongs to the session that opened it.`,
      generic: 'References are opaque, local to the process and are not service keys.',
    }),
    cursor: 'Continuation cursor of a result delivered in pages. Use it alone, without other arguments; it is valid for this process only.',
    structured: 'Structure as declared by the SDK type; the exact schema is in `tools/list`.',
    resultTexts: Object.freeze({
      baseResult: 'The service answers with a `BaseResult` or a type derived from it. `Result` equal to `0` is a success receipt; any other value is a rejection by the service, returned with `isError: true` and `mcp.outcome: "rejected"`. `ErrorMessage` is shown according to `service-messages` of the settings.',
      absentOk: 'A missing result element is not an error: `data` is omitted and the answer is marked `mcp.dataState: "absent"`.',
      absentReceipt: 'A missing result element is not a success: the answer has `isError: true`, `mcp.dataState: "absent"`, `mcp.outcome: "unknown"`, the warning `receipt_absent` and no `data`. Check the state on the service before repeating the call.',
      value: 'The operation returns data without a `Result` receipt.',
      valueRequired: 'The operation returns data without a `Result` receipt. The result element is required: when it is missing or unreadable the answer is an error (`structuredContent.error`, code `xml_invalid`, `error.outcome: null`) without `data`; it is not an empty success.',
      valueEffect: 'The operation returns data without a `Result` receipt, but it is not declared as a read.',
      emptyReceipt: 'The service answers with an empty wrapper. There is no receipt code and no result element: a confirmed call returns no `data` and is marked `mcp.dataState: "absent"`; success means only that the call did not fail, and the state of the data is not confirmed. A wrapper with any content is a damaged receipt: the answer is an error (`structuredContent.error`, code `bad_receipt`, `error.outcome: "unknown"`) without `data`.',
      continueCode: 'The service answers with a numeric code. Code `0` is a confirmation; code `-1` is a rejection (`isError: true`, `mcp.outcome: "rejected"`). Any other integer is not a documented receipt: the answer is `isError: true` with `mcp.outcome: "unknown"` and the code in `data`, not a rejection. A missing result, a value that is not an integer or a damaged wrapper is an error (`structuredContent.error`, code `bad_receipt`, `error.outcome: "unknown"`) without `data`.',
      damagedEffect: 'A repeated, unreadable or inconsistent result is an error in `structuredContent.error` (code `bad_receipt` or `xml_invalid`) without `data`. Its `error.outcome` is `"unknown"` (the request may have arrived) or `"executed_unreadable"` (a success receipt that could not be decoded or delivered).',
      damagedRead: 'A repeated, unreadable or inconsistent result is an error in `structuredContent.error` (code `bad_receipt` or `xml_invalid`) without `data`; once the request has gone out its `error.outcome` is `null`, because the operation is declared as a read.',
      // A receipt of the BaseResult family: a damaged receipt (no usable `Result`) is told apart from a readable refusal whose remaining data is damaged.
      damagedBaseEffect: (requiredValue, opener) => `A damaged receipt (a repeated or unreadable \`Result\`, or a wrapper that does not fit) is an error in \`structuredContent.error\` (code \`bad_receipt\`, \`error.outcome: "unknown"\`) without \`data\`. A confirmed receipt (\`Result\` equal to \`0\`) that is lost afterwards is also an error without \`data\`, with \`error.outcome: "executed_unreadable"\`; the code tells where it was lost. Decoding: \`xml_invalid\` when the rest of the answer cannot be decoded. Delivery of a decoded answer: \`frame_limit\` when it does not fit \`max-frame-bytes\`, \`unsafe_output\` when the protection finds that it would show a service key or an operator credential. A service key is always checked; an operator credential is found only as far as the \`credential-reflection\` setting allows (\`exact\` by default, \`substring\`, or \`off\` for no check; see [security](../security.md)), so this is not a guarantee that no credential is returned${opener ? ' (the `ErrorMessage` of this operation is checked for the credentials whatever the setting)' : ''}. A readable refusal is not lost when the rest of the answer is damaged${requiredValue ? ' (for example, the required `Value` is missing)' : ''}: the answer keeps \`isError: true\` and \`mcp.outcome: "rejected"\`, \`data\` holds only \`Result\` and, as far as \`service-messages\` allows, \`ErrorMessage\`, and the warning \`service_result_omitted\` is added. An \`ErrorMessage\` that is unsafe, too long or does not fit \`max-frame-bytes\` is left out and the warning \`service_message_omitted\` is added; \`Result\` and the outcome stay.`,
      damagedBaseRead: (requiredValue, opener) => `A damaged receipt (a repeated or unreadable \`Result\`, or a wrapper that does not fit) is an error in \`structuredContent.error\` (code \`bad_receipt\`) without \`data\`. A confirmed receipt (\`Result\` equal to \`0\`) that is lost afterwards is also an error without \`data\`; the code tells where it was lost. Decoding: \`xml_invalid\` when the rest of the answer cannot be decoded. Delivery of a decoded answer: \`frame_limit\` when it does not fit \`max-frame-bytes\`, \`unsafe_output\` when the protection finds that it would show a service key or an operator credential. A service key is always checked; an operator credential is found only as far as the \`credential-reflection\` setting allows (\`exact\` by default, \`substring\`, or \`off\` for no check; see [security](../security.md)), so this is not a guarantee that no credential is returned${opener ? ' (the `ErrorMessage` of this operation is checked for the credentials whatever the setting)' : ''}. For all of them \`error.outcome\` is \`null\`, because the operation is declared as a read. A readable refusal is not lost when the rest of the answer is damaged${requiredValue ? ' (for example, the required `Value` is missing)' : ''}: the answer keeps \`isError: true\` and \`mcp.outcome: "rejected"\`, \`data\` holds only \`Result\` and, as far as \`service-messages\` allows, \`ErrorMessage\`, and the warning \`service_result_omitted\` is added. An \`ErrorMessage\` that is unsafe, too long or does not fit \`max-frame-bytes\` is left out and the warning \`service_message_omitted\` is added; \`Result\` and the outcome stay.`,
      // A refusal that cannot be delivered whole: a read and a write on the operator session without a lifecycle role keep the receipt; every other write fails with the delivery code and the outcome of the refusal.
      refusalFrameKeeps: 'A refusal that does not fit `max-frame-bytes` even without `ErrorMessage` is cut down to its receipt: `data` holds `Result` (and `ErrorMessage` when it fits) and the warning `frame_limit` is added.',
      refusalFrameFails: 'A refusal that does not fit `max-frame-bytes` even without `ErrorMessage` is an error (code `frame_limit`, `error.outcome: "rejected"`) without `data`.',
      refusalUnsafeKeeps: 'A refusal whose remaining data would show a service key is cut down to its receipt, with the warning `service_result_omitted`.',
      refusalUnsafeFails: 'A refusal whose remaining data would show a service key is an error (code `unsafe_output`, `error.outcome: "rejected"`) without `data`.',
      shape: (gloss) => `The data of the answer is ${gloss}.`,
      pagedLocal: 'When the answer does not fit the frame limit, it is delivered in pages: repeat the call with `mcpCursor`.',
      outcomes: 'Outcomes of a call are named in `mcp.outcome` and `error.outcome`: `not_sent` (the target request did not go out), `rejected` (a receipt confirms refusal), `unknown` (the request might have arrived, no reliable receipt) and `executed_unreadable` (a success receipt that could not be decoded or delivered). See [errors](../errors.md).',
    }),
    riskTexts: Object.freeze({
      read: ['The operation is declared as a read. Returned values (names, identifiers, times) can remain in the chat history and in the logs of the MCP host; that depends on the host, not on this server.'],
      session: ['The operation works with the operator session or with references held by this process. An unclosed session can remain on the service: check the close state in the result (`mcp.close`).'],
      write: ['The operation changes business data on the service. A receipt confirms the answer of the service, not the resulting state; this server does not read the data back.'],
      writeUnestablished: ['The operation is declared with the effect `write` as a precaution, but it is not established that it changes business data. Treat a call as a possible write: a receipt confirms the answer of the service, not the resulting state.'],
      security: ['The operation affects access control, identifiers, or the place where data is sent. A wrong call can grant or deny passage to people or send data to an unintended recipient. Review it before enabling.'],
      destructive: ['The operation deletes data or ends objects. This server takes no snapshot and has no undo; prepare a backup and test objects before using it.'],
      hardware: ['The operation sends a command to equipment. Its physical effect can be immediate, and a receipt does not prove that the device executed the command. The server asks for no extra confirmation and does not check the state before or after.'],
    }),
    effectTexts: Object.freeze({
      resource_open: 'It opens a resource on the service and returns an opaque reference; close the resource with the matching close operation.',
      resource_close: 'It closes a resource on the service; the local reference stops being valid.',
      session_touch: 'It extends the operator session on the service.',
      credential_issue: 'The returned value works like a credential. Treat it as sensitive: it can remain in the chat history and in host logs.',
    }),
    riskCommon: Object.freeze({
      noRetry: 'This server does not repeat a call automatically. If the outcome is unknown (`mcp.outcome: "unknown"` or `error.outcome: "unknown"`), check the state on the service before deciding to repeat.',
      rights: 'The rights of the operator account are assigned by the ParsecNET administrator independently of this server, which neither checks nor widens them.',
      changesYes: 'The declaration marks this operation as changing business data.',
      changesNo: 'The declaration marks this operation as not changing business data.',
      changesUnknown: 'Whether the operation changes business data is not established.',
      notesTitle: 'Notes on this operation:',
    }),
    verificationTexts: Object.freeze({
      status: (status) => `Status: ${code(status)}.`,
      gloss: Object.freeze({ confirmed: 'The operation was exercised on the laboratory installation, on both SOAP versions, in the scenarios described in the verification report.', conditional: 'The operation was exercised only partly; the reason is below.', not_called: 'The operation was not called in the laboratory run.' }),
      reason: (text) => `Reason: ${text}`,
      scope: 'A status describes the laboratory run, not other installations, arguments, permissions or controller states; see [what was verified](../verification.md).',
    }),
    enableTexts: Object.freeze({
      intro: 'Nothing is selected by default. To make this operation available, name it in the settings file:',
      fragment: (name) => `\`\`\`json\n{\n  "allow-rule": ["name:${name}"]\n}\n\`\`\``,
      steps: (op) => [
        'Review the selection with `--preview`. If it reports `requiresPin: true`, set `expect-selection` to the printed `hash` ([operation selection](../operation-selection.md)).',
        'Set `endpoint` and the other settings of the instance ([configuration](../configuration.md)).',
        ...(op.sessionClass === 'S1' ? ['For an internal sign-in set `"internal-session": "allow"` and the operator account pair; otherwise pass `sessionRef` from an opened session.'] : []),
        'The rights of the operator account are assigned by the ParsecNET administrator; enabling the name does not grant them.',
      ],
    }),
  }),
  ru: Object.freeze({
    title: (name, stem) => `# ${name} — ${stem}`,
    sections: Object.freeze({ overview: 'Назначение', metadata: 'Метаданные', parameters: 'Параметры', result: 'Результат', risk: 'Риски и последствия', verification: 'Проверка', enable: 'Как включить' }),
    generated: 'Справочник создан из декларации операции, закреплённой редакции селекторов и файлов данных репозитория (`scripts/gen-reference.mjs`). Имена, типы и обязательность аргументов — по декларации.',
    metaHeader: ['Поле', 'Значение'],
    meta: Object.freeze({ operation: 'Операция SDK', risk: 'Метка риска селектора', domain: 'Область', data: 'Метки данных', effect: 'Эффект', session: 'Класс сеанса', changes: 'Изменяет бизнес-данные', receipt: 'Квитанция', paging: 'Постраничная выдача', action: 'SOAP-действие', annotations: 'Аннотации инструмента', refs: 'Ссылки', deps: 'Внутренние шаги сеанса', lifecycle: 'Жизненный цикл ссылки' }),
    riskLabelNote: 'метка селектора; она не говорит, что делает вызов, смотрите эффект ниже',
    riskGloss: Object.freeze({ read: 'читает данные', session: 'управление сеансом и ссылками', write: 'изменяет бизнес-данные', security: 'влияет на управление доступом, идентификаторы или адресата данных', destructive: 'удаляет данные или завершает объекты', hardware: 'посылает команду оборудованию' }),
    effectUnestablished: 'объявлена записью на всякий случай; изменение бизнес-данных не установлено',
    effectGloss: Object.freeze({ read: 'читает', write: 'записывает бизнес-данные', security_write: 'записывает данные, связанные с доступом', destructive: 'удаляет или необратимо изменяет данные', hardware: 'посылает команду оборудованию', resource_open: 'открывает ресурс службы и возвращает ссылку', resource_close: 'закрывает ресурс службы', session_touch: 'продлевает операторский сеанс', credential_issue: 'выдаёт значение, работающее как реквизит' }),
    sessionGloss: Object.freeze({
      S0: (op) => (op.lifecycle?.action === 'open' ? 'готовый сеанс не нужен; вызов открывает операторский сеанс' : 'готовый сеанс не нужен; вызов не принимает операторский сеанс'),
      S1: () => '`sessionRef` необязателен; без него сервер может войти внутренне и закрыть сеанс после вызова, если это разрешено настройками',
      S2: (op) => `обязательны явные ссылки: ${codes(op.refs.map((ref) => ref.arg))}`,
      S3: (op) => `обязательна ссылка на ранее открытый ресурс редактирования: ${codes(op.refs.map((ref) => ref.arg))}`,
    }),
    changesGloss: Object.freeze({ yes: 'да', no: 'нет', unknown: 'не установлено' }),
    receiptGloss: Object.freeze({
      baseResult: 'квитанция `BaseResult`: `Result` и `ErrorMessage`',
      value: 'данные без кода квитанции',
      emptyReceipt: 'пустая обёртка без кода квитанции',
      continueCode: 'числовой код вызова продления',
    }),
    noData: 'данных нет',
    shapeGloss: Object.freeze({ record: 'запись', array: 'массив', scalar: 'скалярное значение', string_result: 'строковое значение с квитанцией', guid_result: 'значение GUID с квитанцией', string: 'строка' }),
    pagingGloss: Object.freeze({ none: 'нет: весь результат возвращается одним ответом', local: 'локальная: крупный результат выдаётся страницами из памяти по `mcpCursor`, без нового запроса к службе', native: 'встроенная: страницы задаются аргументами операции SDK' }),
    annotationsFormat: (a) => `${code(`readOnlyHint: ${a.readOnlyHint}`)}, ${code(`idempotentHint: ${a.idempotentHint}`)}, ${code(`destructiveHint: ${a.destructiveHint}`)}, ${code(`openWorldHint: ${a.openWorldHint}`)}`,
    actionSame: (uri) => `${code(uri)} (SOAP 1.1 и 1.2)`,
    actionDiff: (a, b) => `SOAP 1.1: ${code(a)}; SOAP 1.2: ${code(b)}`,
    lifecycle: Object.freeze({
      open: (kind) => `открывает ссылку ${code(kind)}`, close: (kind) => `закрывает ссылку ${code(kind)}`, consume: (kind) => `расходует ссылку ${code(kind)} после подтверждённой квитанции`, touch: (kind) => `продлевает ссылку ${code(kind)}`,
    }),
    paramHeader: ['Аргумент', 'Тип', 'Обязателен', 'Примечание'],
    yes: 'да', no: 'нет', none: 'Операция не принимает аргументов.',
    types: Object.freeze({
      string: 'строка', integer: 'целое число', number: 'число', boolean: 'логическое значение', object: 'объект', any: 'любое значение JSON', guid: 'строка GUID', base64: 'строка Base64', or: 'или', nullable: 'или null',
      arrayOf: (item) => `массив: ${item}`, record: (name) => `объект ${code(name)}`, poly: (name) => `объект ${code(name)} или производный тип (с \`$type\`)`, enumOf: (values) => `строка, одно из: ${values}`,
    }),
    refNotes: Object.freeze({
      sessionOptional: (openers) => `Необязательна. Непрозрачная ссылка сеанса от ${openers}. Без неё внутренний вход применяется только если это разрешено настройками (\`"internal-session": "allow"\`). Переданная, но недействительная ссылка входом не заменяется.`,
      sessionRequired: (openers) => `Обязательна. Непрозрачная ссылка сеанса от ${openers}.`,
      child: (openers) => `Обязательна. Непрозрачная ссылка, возвращённая ${openers}; она принадлежит открывшему её сеансу.`,
      generic: 'Ссылки непрозрачны, действуют только в этом процессе и не являются ключами службы.',
    }),
    cursor: 'Курсор продолжения результата, выдаваемого страницами. Передавайте его один, без других аргументов; он действителен только в этом процессе.',
    structured: 'Структура — по типу SDK; точная схема — в `tools/list`.',
    resultTexts: Object.freeze({
      baseResult: 'Служба отвечает `BaseResult` или производным типом. `Result`, равный `0`, — квитанция об успехе; любое другое значение — отказ службы, он возвращается с `isError: true` и `mcp.outcome: "rejected"`. `ErrorMessage` показывается по настройке `service-messages`.',
      absentOk: 'Отсутствие элемента результата не ошибка: `data` опускается, а ответ помечается `mcp.dataState: "absent"`.',
      absentReceipt: 'Отсутствие элемента результата не считается успехом: ответ приходит с `isError: true`, `mcp.dataState: "absent"`, `mcp.outcome: "unknown"`, предупреждением `receipt_absent` и без `data`. Перед повтором проверьте состояние на службе.',
      value: 'Операция возвращает данные без квитанции `Result`.',
      valueRequired: 'Операция возвращает данные без квитанции `Result`. Элемент результата обязателен: если его нет или он нечитаем, ответ — ошибка (`structuredContent.error`, код `xml_invalid`, `error.outcome: null`) без `data`; это не пустой успех.',
      valueEffect: 'Операция возвращает данные без квитанции `Result`, но не объявлена чтением.',
      emptyReceipt: 'Служба отвечает пустой обёрткой. Кода квитанции и элемента результата нет: подтверждённый вызов не возвращает `data` и помечается `mcp.dataState: "absent"`; успех означает лишь то, что вызов не завершился отказом, а состояние данных не подтверждено. Обёртка с любым содержимым — повреждённая квитанция: ответ — ошибка (`structuredContent.error`, код `bad_receipt`, `error.outcome: "unknown"`) без `data`.',
      continueCode: 'Служба отвечает числовым кодом. Код `0` — подтверждение; код `-1` — отказ (`isError: true`, `mcp.outcome: "rejected"`). Любое другое целое число не является описанной квитанцией: ответ — `isError: true` с `mcp.outcome: "unknown"` и кодом в `data`, а не отказ. Отсутствующий результат, значение не целого типа и повреждённая обёртка — ошибка (`structuredContent.error`, код `bad_receipt`, `error.outcome: "unknown"`) без `data`.',
      damagedEffect: 'Повторённый, нечитаемый или противоречивый результат — ошибка в `structuredContent.error` (код `bad_receipt` или `xml_invalid`) без `data`. Её `error.outcome` равен `"unknown"` (запрос мог дойти) или `"executed_unreadable"` (квитанция об успехе, которую нельзя декодировать или выдать).',
      damagedRead: 'Повторённый, нечитаемый или противоречивый результат — ошибка в `structuredContent.error` (код `bad_receipt` или `xml_invalid`) без `data`; после отправки запроса её `error.outcome` равен `null`, потому что операция объявлена чтением.',
      damagedBaseEffect: (requiredValue, opener) => `Повреждённая квитанция (повторённый или нечитаемый \`Result\`, неподходящая обёртка) — ошибка в \`structuredContent.error\` (код \`bad_receipt\`, \`error.outcome: "unknown"\`) без \`data\`. Подтверждённая квитанция (\`Result\`, равный \`0\`), потерянная позже, — тоже ошибка без \`data\`, с \`error.outcome: "executed_unreadable"\`; код показывает, на каком шаге она потеряна. Декодирование: \`xml_invalid\`, когда остальную часть ответа нельзя декодировать. Выдача декодированного ответа: \`frame_limit\`, когда он не помещается в \`max-frame-bytes\`, и \`unsafe_output\`, когда защита обнаруживает, что он показал бы ключ службы или реквизиты оператора. Ключ службы проверяется всегда; реквизиты оператора обнаруживаются лишь в пределах настройки \`credential-reflection\` (по умолчанию \`exact\`, также \`substring\` и \`off\` — без проверки; см. [безопасность](../security.md)), поэтому это не гарантия того, что реквизиты не вернутся${opener ? ' (`ErrorMessage` этой операции проверяется на реквизиты при любой настройке)' : ''}. Читаемый отказ не теряется, если остальная часть ответа повреждена${requiredValue ? ' (например, нет обязательного `Value`)' : ''}: ответ сохраняет \`isError: true\` и \`mcp.outcome: "rejected"\`, в \`data\` остаются только \`Result\` и, насколько позволяет \`service-messages\`, \`ErrorMessage\`, а к ответу добавляется предупреждение \`service_result_omitted\`. \`ErrorMessage\`, который небезопасен, слишком длинный или не помещается в \`max-frame-bytes\`, опускается, а к ответу добавляется предупреждение \`service_message_omitted\`; \`Result\` и исход сохраняются.`,
      damagedBaseRead: (requiredValue, opener) => `Повреждённая квитанция (повторённый или нечитаемый \`Result\`, неподходящая обёртка) — ошибка в \`structuredContent.error\` (код \`bad_receipt\`) без \`data\`. Подтверждённая квитанция (\`Result\`, равный \`0\`), потерянная позже, — тоже ошибка без \`data\`; код показывает, на каком шаге она потеряна. Декодирование: \`xml_invalid\`, когда остальную часть ответа нельзя декодировать. Выдача декодированного ответа: \`frame_limit\`, когда он не помещается в \`max-frame-bytes\`, и \`unsafe_output\`, когда защита обнаруживает, что он показал бы ключ службы или реквизиты оператора. Ключ службы проверяется всегда; реквизиты оператора обнаруживаются лишь в пределах настройки \`credential-reflection\` (по умолчанию \`exact\`, также \`substring\` и \`off\` — без проверки; см. [безопасность](../security.md)), поэтому это не гарантия того, что реквизиты не вернутся${opener ? ' (`ErrorMessage` этой операции проверяется на реквизиты при любой настройке)' : ''}. Во всех случаях \`error.outcome\` равен \`null\`, потому что операция объявлена чтением. Читаемый отказ не теряется, если остальная часть ответа повреждена${requiredValue ? ' (например, нет обязательного `Value`)' : ''}: ответ сохраняет \`isError: true\` и \`mcp.outcome: "rejected"\`, в \`data\` остаются только \`Result\` и, насколько позволяет \`service-messages\`, \`ErrorMessage\`, а к ответу добавляется предупреждение \`service_result_omitted\`. \`ErrorMessage\`, который небезопасен, слишком длинный или не помещается в \`max-frame-bytes\`, опускается, а к ответу добавляется предупреждение \`service_message_omitted\`; \`Result\` и исход сохраняются.`,
      refusalFrameKeeps: 'Отказ, который не помещается в `max-frame-bytes` даже без `ErrorMessage`, сокращается до квитанции: в `data` остаются `Result` (и `ErrorMessage`, если он помещается), а к ответу добавляется предупреждение `frame_limit`.',
      refusalFrameFails: 'Отказ, который не помещается в `max-frame-bytes` даже без `ErrorMessage`, — ошибка (код `frame_limit`, `error.outcome: "rejected"`) без `data`.',
      refusalUnsafeKeeps: 'Отказ, остальные данные которого показали бы ключ службы, сокращается до квитанции, с предупреждением `service_result_omitted`.',
      refusalUnsafeFails: 'Отказ, остальные данные которого показали бы ключ службы, — ошибка (код `unsafe_output`, `error.outcome: "rejected"`) без `data`.',
      shape: (gloss) => `Данные ответа — ${gloss}.`,
      pagedLocal: 'Если ответ не помещается в предел кадра, он выдаётся страницами: повторите вызов с `mcpCursor`.',
      outcomes: 'Исход вызова назван в `mcp.outcome` и `error.outcome`: `not_sent` (целевой запрос не отправлен), `rejected` (квитанция подтверждает отказ), `unknown` (запрос мог дойти, надёжной квитанции нет) и `executed_unreadable` (квитанция об успехе, которую нельзя декодировать или выдать). См. [ошибки](../errors.md).',
    }),
    riskTexts: Object.freeze({
      read: ['Операция объявлена чтением. Возвращённые значения (имена, идентификаторы, время) могут сохраниться в истории чата и в журналах хоста MCP; это зависит от хоста, а не от сервера.'],
      session: ['Операция работает с операторским сеансом или со ссылками этого процесса. Незакрытый сеанс может остаться на службе: смотрите состояние закрытия в результате (`mcp.close`).'],
      write: ['Операция изменяет бизнес-данные на службе. Квитанция подтверждает ответ службы, а не итоговое состояние; сервер данные обратно не читает.'],
      writeUnestablished: ['Операция объявлена с эффектом `write` на всякий случай, но не установлено, что она изменяет бизнес-данные. Считайте вызов возможной записью: квитанция подтверждает ответ службы, а не итоговое состояние.'],
      security: ['Операция влияет на управление доступом, идентификаторы или адресата данных. Ошибочный вызов может дать или отнять проход у людей либо отправить данные не тому получателю. Проверьте её до включения.'],
      destructive: ['Операция удаляет данные или завершает объекты. Сервер не делает снимка и не умеет откатывать; подготовьте резервную копию и тестовые объекты до использования.'],
      hardware: ['Операция посылает команду оборудованию. Физический эффект может наступить сразу, а квитанция не доказывает, что устройство выполнило команду. Сервер не запрашивает дополнительного подтверждения и не проверяет состояние до и после.'],
    }),
    effectTexts: Object.freeze({
      resource_open: 'Она открывает ресурс на службе и возвращает непрозрачную ссылку; закройте ресурс соответствующей операцией закрытия.',
      resource_close: 'Она закрывает ресурс на службе; локальная ссылка перестаёт быть действительной.',
      session_touch: 'Она обновляет срок жизни операторского сеанса на службе.',
      credential_issue: 'Возвращённое значение работает как реквизит. Относитесь к нему как к чувствительному: оно может сохраниться в истории чата и в журналах хоста.',
    }),
    riskCommon: Object.freeze({
      noRetry: 'Сервер не повторяет вызов автоматически. Если исход неизвестен (`mcp.outcome: "unknown"` или `error.outcome: "unknown"`), проверьте состояние на службе, прежде чем решать о повторе.',
      rights: 'Права учётной записи оператора назначает администратор ParsecNET независимо от этого сервера: сервер их не проверяет и не расширяет.',
      changesYes: 'Декларация помечает операцию как изменяющую бизнес-данные.',
      changesNo: 'Декларация помечает операцию как не изменяющую бизнес-данные.',
      changesUnknown: 'Изменяет ли операция бизнес-данные, не установлено.',
      notesTitle: 'Заметки об операции:',
    }),
    verificationTexts: Object.freeze({
      status: (status) => `Статус: ${code(status)}.`,
      gloss: Object.freeze({ confirmed: 'Операцию вызывали на лабораторной установке, на обеих версиях SOAP, в сценариях из отчёта о проверке.', conditional: 'Операцию проверили лишь частично; причина — ниже.', not_called: 'Операцию в лабораторном прогоне не вызывали.' }),
      reason: (text) => `Причина: ${text}`,
      scope: 'Статус описывает лабораторный прогон, а не другие установки, аргументы, права и состояния контроллеров; см. [что проверено](../verification.md).',
    }),
    enableTexts: Object.freeze({
      intro: 'По умолчанию не выбрано ничего. Чтобы операция стала доступной, назовите её в файле настроек:',
      fragment: (name) => `\`\`\`json\n{\n  "allow-rule": ["name:${name}"]\n}\n\`\`\``,
      steps: (op) => [
        'Проверьте выбор через `--preview`. Если показано `requiresPin: true`, задайте `expect-selection` равным выведенному `hash` ([выбор операций](../operation-selection.md)).',
        'Задайте `endpoint` и остальные настройки экземпляра ([настройки](../configuration.md)).',
        ...(op.sessionClass === 'S1' ? ['Для внутреннего входа задайте `"internal-session": "allow"` и пару реквизитов оператора; иначе передавайте `sessionRef` открытого сеанса.'] : []),
        'Права учётной записи оператора назначает администратор ParsecNET; включение имени их не даёт.',
      ],
    }),
  }),
});

/** Names of the operations that open a reference of the given kind (by the declared lifecycle). */
export function openersByKind(registry) {
  const map = new Map();
  for (const { name, operation } of registry) {
    if (operation?.lifecycle?.action !== 'open') continue;
    if (!map.has(operation.lifecycle.kind)) map.set(operation.lifecycle.kind, []);
    map.get(operation.lifecycle.kind).push(name);
  }
  for (const names of map.values()) names.sort(compare);
  return map;
}

function typeText(text, schema, defs) {
  const t = text.types;
  if (schema === undefined || schema === null || Object.keys(schema).length === 0) return t.any;
  if (schema.$ref !== undefined) {
    const raw = decodeURIComponent(schema.$ref.split('/').pop());
    const name = raw.replace(/__\d+$/, '');
    const base = name.replace(/\$(any|derived)$/, '');
    const def = defs[raw];
    if (def?.type === 'array') return t.arrayOf(typeText(text, def.items, defs));
    if (def?.oneOf !== undefined && name.endsWith('$any')) return t.poly(base);
    if (def?.type === 'string' || def?.type === 'integer' || def?.type === 'boolean') return typeText(text, def, defs);
    return t.record(base);
  }
  if (schema.oneOf !== undefined) {
    const parts = [...new Set(schema.oneOf.map((branch) => (branch.type === 'null' ? null : typeText(text, branch, defs))))];
    const nullable = parts.includes(null);
    const real = parts.filter((part) => part !== null);
    return `${real.join(` ${t.or} `)}${nullable ? ` ${t.nullable}` : ''}`;
  }
  if (schema.type === 'array') return t.arrayOf(typeText(text, schema.items, defs));
  if (schema.type === 'string') {
    if (schema.format === 'xsd-base64-xml') return t.base64;
    if (typeof schema.pattern === 'string' && schema.pattern.startsWith('^[0-9a-fA-F]{8}-')) return t.guid;
    if (Array.isArray(schema.enum)) return t.enumOf(schema.enum.map(code).join(', '));
    return t.string;
  }
  if (schema.type === 'integer') return t.integer;
  if (schema.type === 'number') return t.number;
  if (schema.type === 'boolean') return t.boolean;
  if (schema.type === 'object') return t.object;
  return t.any;
}

/** Rows of the parameter table: the public input schema of the bound operation (the main branch; `mcpCursor` of a paged result is added as its own row). */
export function parameterRows(text, operation, openers) {
  const schema = operation.inputSchema;
  const defs = schema.$defs ?? {};
  const branches = schema.oneOf ?? [schema];
  const main = branches.find((branch) => !(branch.required ?? []).includes('mcpCursor')) ?? branches[0];
  const refByArg = new Map(operation.refs.map((ref) => [ref.arg, ref]));
  const required = new Set(main.required ?? []);
  const rows = [];
  for (const [arg, property] of Object.entries(main.properties ?? {})) {
    const ref = refByArg.get(arg);
    let note = '';
    if (ref !== undefined) {
      const list = (openers.get(ref.kind) ?? []).map(code).join(', ') || text.refNotes.generic;
      if (ref.kind === 'session') note = operation.sessionClass === 'S1' ? text.refNotes.sessionOptional(list) : text.refNotes.sessionRequired(list);
      else note = text.refNotes.child(list);
    } else if (property.$ref !== undefined || property.type === 'object') note = text.structured;
    rows.push([code(arg), typeText(text, property, defs), required.has(arg) ? text.yes : text.no, note]);
  }
  if (branches.some((branch) => Object.hasOwn(branch.properties ?? {}, 'mcpCursor'))) rows.push([code('mcpCursor'), text.types.string, text.no, text.cursor]);
  return rows;
}

function lifecycleText(text, operation) {
  const life = operation.lifecycle;
  if (life === undefined) return '—';
  return text.lifecycle[life.action]?.(life.kind) ?? '—';
}

/** The risk class a call belongs to by its declared effect (the selector label may say otherwise: a report opener is labelled `read`, an editing opener `write`). */
const RISK_BY_EFFECT = Object.freeze({ read: 'read', write: 'write', security_write: 'security', credential_issue: 'security', destructive: 'destructive', hardware: 'hardware', resource_open: 'session', resource_close: 'session', session_touch: 'session' });

/** True when the data of a successful answer carries a required field beyond `Result` and `ErrorMessage` (the `Value` of a GUID or session result, which a reference-opening call shows under the name of the reference): the example of the damaged-data text. */
export function requiresValue(operation) {
  const defs = operation.outputSchema.$defs ?? {};
  const resolve = (schema) => (schema?.$ref === undefined ? schema : resolve(defs[schema.$ref.split('/').pop()]));
  // `Present` is one object or a choice between the success shape and the shapes that carry an outcome (a refusal); the success shape is the one without a required `mcp.outcome`.
  const shapes = defs.Present?.oneOf ?? (defs.Present === undefined ? [] : [defs.Present]);
  const success = shapes.find((shape) => !(shape.properties?.mcp?.required ?? []).includes('outcome'));
  const data = resolve(success?.properties?.data);
  return (data?.required ?? []).some((name) => name !== 'Result' && name !== 'ErrorMessage');
}

/**
 * Lines of the Result section that describe the answers of the kernel. They follow the declaration and the output schema built from it:
 * the policy of the receipt, whether the effect is a read, and which branches the schema has (a missing result element is a success with `mcp.dataState: "absent"` only where the `Absent`
 * branch exists, an unknown outcome with the warning `receipt_absent` where `AbsentReceipt` exists, and an error where the element is required).
 */
export function resultTexts(text, operation) {
  const rt = text.resultTexts;
  const branches = new Set(Object.keys(operation.outputSchema.$defs ?? {}));
  const significant = operation.effect !== 'read';
  const missing = branches.has('Absent') ? [rt.absentOk] : branches.has('AbsentReceipt') ? [rt.absentReceipt] : [];
  const shape = [rt.shape(text.shapeGloss[operation.rootKind])];
  const damaged = significant ? rt.damagedEffect : rt.damagedRead;
  switch (operation.resultPolicy) {
    case 'baseResult': {
      // The receipt of a refusal survives a delivery failure only for a read and for a write on the operator session that has no lifecycle role (the executor keeps the refusal there); a size failure keeps it for both, a key in the data only for the write.
      const sessionWrite = significant && operation.sessionClass === 'S2' && operation.lifecycle === undefined;
      // The operations that take the operator name and password from the settings (they open the operator session) check the service message for them whatever `credential-reflection` says.
      const opensOperatorSession = operation.sessionClass === 'S0' && operation.lifecycle?.action === 'open' && operation.lifecycle.kind === 'session';
      const refusal = `${!significant || sessionWrite ? rt.refusalFrameKeeps : rt.refusalFrameFails} ${sessionWrite ? rt.refusalUnsafeKeeps : rt.refusalUnsafeFails}`;
      return [rt.baseResult, ...missing, ...shape, `${(significant ? rt.damagedBaseEffect : rt.damagedBaseRead)(requiresValue(operation), opensOperatorSession)} ${refusal}`];
    }
    case 'value':
      if (branches.has('Absent')) return [rt.value, ...missing, ...shape, damaged];
      return [branches.has('AbsentReceipt') ? rt.valueEffect : rt.valueRequired, ...missing, ...shape, damaged];
    case 'emptyReceipt': return [rt.emptyReceipt];
    case 'continueCode': return [rt.continueCode, ...shape];
    default: throw new Error(`${operation.name}: unknown result policy ${operation.resultPolicy}.`);
  }
}

/**
 * Text of one card. Pure: the registry entry, the notes of the operation and its verification entry are injected.
 * @returns {string}
 */
export function buildCard({ lang, entry, notes, verification, openers, revision = REVISION }) {
  const text = DICTIONARY[lang];
  if (text === undefined) throw new Error(`Unknown language ${lang}.`);
  const { name, operation } = entry;
  if (operation === undefined) throw new Error(`${name}: no operation declaration, a card cannot be generated.`);
  const meta = revision.rowFor(name);
  if (meta === undefined) throw new Error(`${name}: not in the pinned revision.`);
  if (notes === undefined) throw new Error(`${name}: no notes in data/notes.`);
  if (verification === undefined) throw new Error(`${name}: no entry in data/verification.json.`);
  const m = text.meta;
  const { actions } = operation.wsdl;
  const changes = operation.changesData === true ? 'yes' : operation.changesData === false ? 'no' : 'unknown';
  const refs = operation.refs.map((ref) => `${code(ref.arg)} (${code(ref.kind)})`);
  // What the call does comes from the declaration (effect, changesData); the selector label is shown as a label and explained only when it agrees with the effect.
  const effectRisk = RISK_BY_EFFECT[operation.effect];
  const labelAgrees = effectRisk === meta.risk && !(meta.risk === 'write' && changes !== 'yes');
  const riskKey = effectRisk === 'write' && changes !== 'yes' ? 'writeUnestablished' : effectRisk;
  const effectGloss = operation.effect === 'write' && changes !== 'yes' ? text.effectUnestablished : text.effectGloss[operation.effect];
  const significant = operation.effect !== 'read';
  const metaRows = [
    [m.operation, code(name)],
    [m.risk, `${code(meta.risk)} — ${labelAgrees ? (text.riskGloss[meta.risk] ?? '') : text.riskLabelNote}`.replace(/ — $/, '')],
    [m.domain, code(meta.domain)],
    [m.data, codes(meta.data)],
    [m.effect, `${code(operation.effect)} — ${effectGloss}`],
    [m.session, `${code(operation.sessionClass)} — ${text.sessionGloss[operation.sessionClass](operation)}`],
    [m.changes, text.changesGloss[changes]],
    [m.receipt, `${code(operation.resultPolicy)}: ${text.receiptGloss[operation.resultPolicy]}; ${operation.resultPolicy === 'emptyReceipt' ? text.noData : `${code(operation.rootKind)}: ${text.shapeGloss[operation.rootKind]}`}`],
    [m.paging, `${code(operation.paging)} — ${text.pagingGloss[operation.paging]}`],
    [m.action, actions['1.1'] === actions['1.2'] ? text.actionSame(actions['1.1']) : text.actionDiff(actions['1.1'], actions['1.2'])],
    [m.annotations, text.annotationsFormat(operation.annotations)],
    [m.refs, refs.length === 0 ? '—' : refs.join(', ')],
    [m.deps, codes(operation.internalDeps)],
    [m.lifecycle, lifecycleText(text, operation)],
  ];
  const s = text.sections;
  const rt = text.resultTexts;
  const resultLines = [...resultTexts(text, operation), ...(operation.paging === 'local' ? [rt.pagedLocal] : []), rt.outcomes];
  const params = parameterRows(text, operation, openers);
  const riskLines = [
    ...text.riskTexts[riskKey],
    ...(text.effectTexts[operation.effect] === undefined ? [] : [text.effectTexts[operation.effect]]),
    ...(changes === 'yes' ? [text.riskCommon.changesYes] : changes === 'unknown' ? [text.riskCommon.changesUnknown] : significant ? [text.riskCommon.changesNo] : []),
    ...(significant ? [text.riskCommon.noRetry] : []),
    text.riskCommon.rights,
  ];
  const vt = text.verificationTexts;
  const et = text.enableTexts;
  const lines = [
    text.title(name, operation.titleStem ?? operation.title.replace(/ \([A-Za-z0-9]+\)$/, '')), '',
    `## ${s.overview}`, '', notes.purpose[lang], '', text.generated, '',
    `## ${s.metadata}`, '', ...table(text.metaHeader, metaRows), '',
    `## ${s.parameters}`, '', ...(params.length === 0 ? [text.none] : table(text.paramHeader, params)), '',
    `## ${s.result}`, '', ...resultLines.flatMap((line) => [line, '']),
    `## ${s.risk}`, '', ...list(riskLines), ...(notes.notes[lang].length === 0 ? [] : ['', text.riskCommon.notesTitle, '', ...list(notes.notes[lang])]), '',
    `## ${s.verification}`, '', vt.status(verification.status), '', vt.gloss[verification.status], ...(verification.reason === undefined ? [] : ['', vt.reason(verification.reason[lang])]), '', vt.scope, '',
    `## ${s.enable}`, '', et.intro, '', et.fragment(name), '', ...list(et.steps(operation)), '',
  ];
  return lines.join('\n');
}

/** All cards of one language: Map name → text. Refuses when a data file does not cover the registry. */
export function buildCards({ lang, registry = REGISTRY, notes, verification, revision = REVISION }) {
  const openers = openersByKind(registry);
  const cards = new Map();
  for (const entry of [...registry].sort((a, b) => compare(a.name, b.name))) {
    cards.set(entry.name, buildCard({ lang, entry, notes: notes.get(entry.name), verification: verification.get(entry.name), openers, revision }));
  }
  return cards;
}

export async function loadData(registry = REGISTRY, dataRoot) {
  const names = registry.map((entry) => entry.name);
  return { notes: await loadNotes(names, dataRoot), verification: await loadVerification(names, dataRoot) };
}

// `resolve` drops a trailing separator, so the separator is always put back after it: "dir" and "dir/" name the same directory and give the same URL.
export const asDirUrl = (path) => { const dir = resolve(path); return pathToFileURL(dir.endsWith(sep) ? dir : `${dir}${sep}`); };

async function main(argv) {
  let mode = null, languages = [...LANGS], dataRoot, docsRoot = new URL('docs/', ROOT);
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--check' || arg === '--write') { if (mode !== null && mode !== arg) throw new Error('Use either --check or --write.'); mode = arg; } else if (arg === '--lang') {
      const value = argv[i += 1];
      if (value === 'all') languages = [...LANGS]; else if (LANGS.includes(value)) languages = [value]; else throw new Error('--lang expects en, ru or all.');
    } else if (arg.startsWith('--data-root=') && arg.length > 12) dataRoot = asDirUrl(arg.slice(12));
    else if (arg.startsWith('--docs-root=') && arg.length > 12) docsRoot = asDirUrl(arg.slice(12));
    else throw new Error('Usage: node scripts/gen-reference.mjs [--write|--check] [--lang en|ru|all] [--data-root=<dir>] [--docs-root=<dir>]');
  }
  mode ??= '--write';
  const { notes, verification } = await loadData(REGISTRY, dataRoot);
  for (const lang of languages) {
    const cards = buildCards({ lang, notes, verification });
    const dir = new URL(`${lang}/reference/`, docsRoot);
    if (mode === '--write') {
      await mkdir(fileURLToPath(dir), { recursive: true });
      for (const [name, card] of cards) await writeFile(new URL(`${name}.md`, dir), card, 'utf8');
      console.log(`reference cards (${lang}): ${cards.size} written`);
    } else {
      const present = (await readdir(fileURLToPath(dir)).catch(() => [])).filter((file) => file.endsWith('.md'));
      const problems = [];
      for (const file of present) if (!cards.has(file.slice(0, -3))) problems.push(`extra card ${file}`);
      for (const [name, card] of cards) {
        const actual = await readFile(new URL(`${name}.md`, dir), 'utf8').catch(() => null);
        if (actual === null) problems.push(`missing card ${name}.md`);
        else if (actual.replaceAll('\r\n', '\n') !== card) problems.push(`${name}.md differs from the code`);
      }
      if (problems.length > 0) throw new Error(`Reference cards (${lang}) are out of date: ${problems.slice(0, 6).join('; ')}${problems.length > 6 ? ` … (${problems.length} problems)` : ''}. Regenerate them: npm run docs:generate.`);
      console.log(`reference cards (${lang}): ${cards.size} match`);
    }
  }
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try { await main(process.argv.slice(2)); } catch (error) { console.error(error.message); process.exitCode = 1; }
}
