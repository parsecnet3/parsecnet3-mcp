// Определение операции и исполнитель вызовов.
// Экспорты: defineOperation, createExecutor.
// Потребляет: Operation, OperationSpec, ExecutorDeps, Executor (contracts/kernel.d.mts); слой XML/типов (schema.ts, types.ts, CodecTable); annotations.ts; wsdl-types.ts (KEY_FIELD_RULES — ребро
// operation → wsdl-types разрешено); вспомогательные operation-schema/-keys/-receipt/-output/-exec.ts; errors.ts, shared.ts. createExecutor разнесён с defineOperation.
// `defineOperation` — чистая сборка (ввода-вывода нет): связывает типы через `codecs`, проверяет инварианты спецификации (TypeError при определении, не при вызове), выводит
// схемы, аннотации, `buildRequest`, `parseResponse`, `inspectReceipt` (+ `inspectOpen` у открывателей), заголовок «название (ИмяWSDL)». Модуль операции не содержит XML,
// адресов и поиска ссылок: ссылки, реквизиты и внутренний сеанс передаются управляемыми слотами, подставляет ядро.

import type { ProjectionContext } from './operation-keys.ts';
import type { Executor, ExecutorDeps, FieldDecl, JsonObject, LexicalEntry, Operation, OperationSpec, Parsed, RecordType, WireField, XmlNode } from '../../contracts/kernel.d.mts';
import { deriveAnnotations } from './annotations.ts';
import { KernelError } from './errors.ts';
import { managedSlot, sealOmission } from './shared.ts';
import { makeExecutor } from './operation-exec.ts';
import { parsePointer, projectResponse, staticOmissions } from './operation-keys.ts';
import { createInspectors } from './operation-receipt.ts';
import { buildInputSchema, buildOutputSchema, deepFreeze } from './operation-schema.ts';

const RISKS = ['read', 'write', 'session', 'security', 'destructive', 'hardware'];
const EFFECTS = ['read', 'write', 'security_write', 'destructive', 'hardware', 'resource_open', 'resource_close', 'session_touch', 'credential_issue'];
const CLASSES = ['S0', 'S1', 'S2', 'S3'];
const POLICIES = ['value', 'baseResult', 'continueCode', 'emptyReceipt'];
const PAGING = ['none', 'local', 'native'];
const KINDS = ['session', 'report', 'personEdit', 'orgUnitEdit'];
const CREDENTIAL_FIELDS = ['userName', 'password'];
const MAX_DESCRIPTION = 400;
const LOCAL_ROOTS = ['array', 'record', 'string', 'base64'];

/** Отказ определения: бросает `TypeError`. */
type Fail = (message: string) => never;
/** Запись лексики с изменяемыми полями: `salvageRejection` собирает её до заморозки. */
type MutableEntry = { -readonly [K in keyof LexicalEntry]: LexicalEntry[K] };

function checkSpec(spec: OperationSpec): Fail {
  const fail: Fail = (message) => { throw new TypeError(`defineOperation(${spec?.name}): ${message}`); };
  if (spec === null || typeof spec !== 'object') throw new TypeError('defineOperation: нужна спецификация');
  if (typeof spec.name !== 'string' || !/^[A-Z]\w*$/.test(spec.name)) fail('имя WSDL');
  if (typeof spec.titleStem !== 'string' || spec.titleStem.trim() === '' || /\(\w+\)\s*$/.test(spec.titleStem)) fail('titleStem — название без суффикса (ИмяWSDL)');
  if (typeof spec.description !== 'string' || spec.description === '' || [...spec.description].length > MAX_DESCRIPTION) fail(`описание — 1..${MAX_DESCRIPTION} кодовых точек`);
  if (!RISKS.includes(spec.risk) || !EFFECTS.includes(spec.effect) || !CLASSES.includes(spec.sessionClass) || !POLICIES.includes(spec.resultPolicy) || !PAGING.includes(spec.paging)) fail('перечисление вне допустимых значений');
  if (typeof spec.domain !== 'string' || !Array.isArray(spec.data) || spec.data.length === 0 || !spec.data.every((label) => typeof label === 'string')) fail('domain/data');
  if (![true, false, null].includes(spec.changesData)) fail('changesData: true | false | null');
  if (spec.changesData !== false && spec.effect === 'read') fail('changesData !== false несовместим с effect "read"');
  if (spec.codecs === undefined || typeof spec.codecs.bind !== 'function') fail('codecs');
  return fail;
}

function checkRefs(spec: Pick<OperationSpec, 'refs' | 'internalDeps' | 'sessionClass' | 'lifecycle'>, request: RecordType, fail: Fail): void {
  const wires = new Set(request.fields.map((field) => field.name.local));
  const args = new Set<string>();
  for (const ref of spec.refs) {
    if (!KINDS.includes(ref.kind) || !wires.has(ref.wire) || args.has(ref.arg)) fail(`ссылка ${ref.arg}: вид/поле/дубль`);
    args.add(ref.arg);
  }
  for (const ref of spec.refs) if (ref.parentArg !== undefined && !spec.refs.some((other) => other.arg === ref.parentArg && other.kind === 'session')) fail(`ссылка ${ref.arg}: родитель — сеанс среди refs`);
  const sessions = spec.refs.filter((ref) => ref.kind === 'session');
  const both = spec.internalDeps.length === 2 && spec.internalDeps.includes('OpenSession') && spec.internalDeps.includes('CloseSession');
  if (spec.sessionClass === 'S1' ? !(sessions.length === 1 && both) : spec.internalDeps.length !== 0) fail('internalDeps и ссылка сеанса не соответствуют классу');
  if (spec.sessionClass === 'S2' && sessions.length !== 1) fail('S2 требует ссылку сеанса');
  if (spec.sessionClass === 'S2' && spec.refs.some((ref) => ref.kind !== 'session' && ref.parentArg === undefined)) fail('S2: дочерняя ссылка обязана указывать родителя (parentArg)');
  if (spec.sessionClass === 'S3' && spec.refs.some((ref) => !['personEdit', 'orgUnitEdit'].includes(ref.kind))) fail('S3: допустимы только ключи редактирования (personEdit/orgUnitEdit)');
  if (spec.sessionClass === 'S3' && (spec.refs.length === 0 || sessions.length > 0)) fail('S3 — только ключи редактирования');
  if (spec.sessionClass === 'S0' && spec.lifecycle?.action !== 'open' && spec.refs.length > 0) fail('S0 не имеет ссылок');
}

function checkLifecycle(spec: Pick<OperationSpec, 'lifecycle' | 'projection' | 'refs'>, fail: Fail): void {
  const { lifecycle, projection, refs } = spec;
  const replace = projection.replace;
  if (lifecycle?.action === 'consume') {
    if (!['personEdit', 'orgUnitEdit'].includes(lifecycle.kind) || lifecycle.when !== 'Result=0' || !refs.some((ref) => ref.arg === lifecycle.arg && ref.kind === lifecycle.kind)) fail('consume: arg должен быть в refs с тем же kind, when — "Result=0"');
  } else if (lifecycle !== undefined) {
    if (!KINDS.includes(lifecycle.kind) || !['open', 'close', 'touch'].includes(lifecycle.action)) fail('lifecycle');
    if (lifecycle.action === 'close' && !refs.some((ref) => ref.kind === lifecycle.kind)) fail('close: нужна ссылка закрываемого вида');
    if (lifecycle.receiptPath !== undefined) parsePointer(lifecycle.receiptPath);
  }
  const froms = new Set<string>();
  for (const { from, to } of replace) {
    const source = parsePointer(from); const target = parsePointer(to);
    if (froms.has(from) || from === to) fail('replace: единственный источник, назначение отлично от источника');
    froms.add(from);
    if (replace.some((other) => other !== replace.find((r) => r.from === from) && (other.to === to || other.to.startsWith(`${to}/`) || to.startsWith(`${other.to}/`)))) fail('replace: пересекающиеся назначения');
    if (source.length === 0 || target.length === 0) fail('replace: корень запрещён');
  }
  if (replace.length > 0 && !(lifecycle?.action === 'open' && lifecycle.receiptPath !== undefined && replace.some((item) => item.from === lifecycle.receiptPath))) fail('replace допустим только у открывателя и должен заменять ключ квитанции');
}

export function defineOperation(spec: OperationSpec): Readonly<Operation> {
  const fail = checkSpec(spec);
  const { codecs } = spec;
  const request = codecs.bind(spec.request);
  const response = codecs.bind(spec.response);
  const refs = Object.freeze(spec.refs.map((ref) => Object.freeze({ ...ref })));
  checkRefs({ ...spec, refs }, request, fail);
  checkLifecycle({ ...spec, refs }, fail);
  const resultName = spec.projection.result;
  // `as`: при `resultName !== null` поле найдено — иначе следующая строка бросает (`undefined` исключён).
  const resultField = resultName === null ? null : response.fields.find((field) => field.name.local === resultName) as FieldDecl | null;
  if (resultName !== null && resultField === undefined) fail('projection.result: поля нет в ответе');
  if ((resultName === null) !== (spec.resultPolicy === 'emptyReceipt')) fail('emptyReceipt ⇔ ответ без результата (void)');
  const rootKind = resultField === null ? 'scalar' : codecs.rootKind(resultField.type);
  if (spec.paging === 'local' && !LOCAL_ROOTS.includes(rootKind)) fail(`paging:"local" недопустим для корня ${rootKind}`);
  if (spec.paging !== 'none' && ['string_result', 'guid_result'].includes(rootKind)) fail('StringResult/GuidResult не страницируются ни локально, ни нативно');
  const significant = spec.effect !== 'read';
  const requireValueCheck = spec.check?.captureValueReceipt !== undefined;
  if (requireValueCheck && (typeof spec.check!.captureValueReceipt !== 'function' || spec.resultPolicy !== 'value' || !significant)) fail('captureValueReceipt допустим только у значимого value');
  const opensSession = spec.lifecycle?.action === 'open' && spec.lifecycle.kind === 'session';
  const credentials = opensSession ? request.fields.map((field) => field.name.local).filter((name) => CREDENTIAL_FIELDS.includes(name)) : [];
  const keyPaths = Object.freeze((spec.projection.keyPaths ?? []).map((rule) => Object.freeze({ ...rule })));
  const replace = Object.freeze(spec.projection.replace.map((item) => Object.freeze({ ...item })));
  const replaceKind = spec.lifecycle?.kind;
  const omit = staticOmissions(resultField === null ? null : resultField.type, { keyPaths, replace, replaceKind });
  const title = `${spec.titleStem} (${spec.name})`;
  const receiptPath = spec.lifecycle?.action === 'open' ? spec.lifecycle.receiptPath : undefined;

  const projectionCtx: ProjectionContext = { response, resultName, resultType: resultField === null ? null : resultField.type, keyPaths, replace, replaceKind };
  const rawParse = (node: XmlNode): Readonly<Parsed> => {
    // У элемента ответа анонимный тип WSDL: внутреннее имя записи не образует допустимый xsi:type.
    if (node.attrs.length !== 0) throw new KernelError({ code: 'xml_invalid', phase: 'method', outcome: null, closeState: 'not_attempted' });
    return projectResponse(projectionCtx, node);
  };
  const { inspectReceipt, inspectOpen, strictCode, salvageRejection: readRejection } = createInspectors({ resultField, policy: spec.resultPolicy, significant, requireValueCheck, receiptPath, parse: rawParse, keyPaths: [...keyPaths.map(({ path }) => path), ...replace.map(({ from }) => from)] });
  /**
   * Достоверный отказ при нечитаемом остальном результате: Parsed только с точным `Result` и отдельно проверенным `ErrorMessage` (дальше — штатные фильтры выдачи: отражение ключей и реквизитов,
   * лимит служебного текста, режим hide); нечитаемая часть (Value, лишние поля) отбрасывается. `null` — отказ недостоверен.
   */
  const salvageRejection = (node: XmlNode): Readonly<Parsed> | null => {
    const found = readRejection(node);
    if (found === null) return null;
    const lexical: MutableEntry[] = [{ path: ['Result'], source: 'text', lexical: String(found.code) }];
    if (found.message !== undefined) {
      const message: MutableEntry = { path: ['ErrorMessage'], source: 'text', lexical: found.message };
      if (found.messageNormalized !== undefined) message.normalized = found.messageNormalized;
      lexical.push(message);
    }
    const parsed: Parsed = { data: { Result: found.code, ...(found.message === undefined ? {} : { ErrorMessage: found.message }) }, evidence: 'value', lexical: Object.freeze(lexical.map(Object.freeze) as Readonly<MutableEntry>[]) };
    sealOmission(parsed, { paths: [], keys: [], messageKeyCandidates: found.messageKeyCandidates });
    return Object.freeze(parsed);
  };
  // Код ContinueSession читается только валидным (xs:int без посторонних атрибутов и nil): иначе разбор отклоняется, и повреждённая квитанция не выдаётся за «неизвестный код».
  const parseResponse = spec.resultPolicy === 'continueCode'
    ? (node: XmlNode): Readonly<Parsed> => { const parsed = rawParse(node); if (strictCode(node) === null) throw new KernelError({ code: 'xml_invalid', phase: 'method', outcome: null, closeState: 'not_attempted' }); return parsed; }
    : rawParse;

  const refByWire = new Map(refs.map((ref) => [ref.wire, ref]));
  /** Поля запроса в порядке WSDL: ссылки и реквизиты — управляемыми слотами; пропуск — нет элемента; значения клиента как есть (кодирует слой XML/типов). */
  function buildRequest(args: Readonly<JsonObject>): WireField[] {
    const wire: WireField[] = [];
    for (const field of request.fields) {
      const name = field.name.local;
      const ref = refByWire.get(name);
      if (ref !== undefined) {
        if (Object.hasOwn(args, ref.arg)) wire.push({ field, value: managedSlot({ slot: 'ref', arg: ref.arg }) });
        else if (spec.sessionClass === 'S1' && ref.kind === 'session') wire.push({ field, value: managedSlot({ slot: 'internalSession' }) });
      } else if (credentials.includes(name)) wire.push({ field, value: managedSlot({ slot: 'credential', name: name as 'userName' | 'password' }) });   // `as`: credentials собраны из CREDENTIAL_FIELDS
      else if (Object.hasOwn(args, name)) wire.push({ field, value: args[name]! });   // `!`: ключ есть (hasOwn)
    }
    return wire;
  }

  const operation: Operation = {
    name: spec.name, title, description: spec.description, risk: spec.risk, domain: spec.domain, data: Object.freeze([...spec.data]),
    sessionClass: spec.sessionClass, effect: spec.effect, changesData: spec.changesData, annotations: deriveAnnotations(title, spec.effect),
    wsdl: spec.wsdl, request, response,
    projection: Object.freeze({ result: resultName, replace, omit }),
    resultPolicy: spec.resultPolicy, refs, ...(spec.lifecycle === undefined ? {} : { lifecycle: Object.freeze({ ...spec.lifecycle }) }),
    paging: spec.paging, internalDeps: Object.freeze([...spec.internalDeps]),
    inputSchema: buildInputSchema({ request, refs, credentials, sessionClass: spec.sessionClass, paging: spec.paging }),
    outputSchema: buildOutputSchema({ name: spec.name, response, resultName, resultField, significant, paging: spec.paging, rootKind, omit, replace, baseResult: spec.resultPolicy === 'baseResult' }),
    buildRequest, parseResponse, inspectReceipt, ...(spec.resultPolicy === 'baseResult' ? { salvageRejection } : {}), ...(spec.lifecycle?.action === 'open' ? { inspectOpen } : {}),
    rootKind, ...(spec.check === undefined ? {} : { check: spec.check }), ...(spec.warnings === undefined ? {} : { warnings: spec.warnings }),
  };
  return deepFreeze(operation);
}

export function createExecutor(deps: ExecutorDeps): Executor {
  return makeExecutor(deps);
}
