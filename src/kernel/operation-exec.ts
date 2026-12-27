// Вспомогательный файл operation.ts: исполнитель вызовов (`createExecutor`).
// Экспорты: makeExecutor.
// Потребляет: ExecutorDeps, Operation, FrameContext, ToolResult (contracts/kernel.d.mts); schema.ts (validateJson); errors.ts; shared.ts; operation-output.ts, operation-schema.ts, operation-keys.ts.
// Последовательность: допустимость → схема/проверки/пределы запроса → режим и ссылки (`session.prepare`) → атомарный допуск → `run` → безопасная проекция → схема выхода → кадр/снимок.
// Допуск занимается до `await` и освобождается в `finally`. Ссылка открытого ресурса публикуется ТОЛЬКО после безопасности, схемы и кадра, иначе — карантин. Ошибка после
// получения квитанции несёт исход по ней (`executed_unreadable` при положительной квитанции значимой операции). Ни одно исключение наружу не выходит: результат — всегда ToolResult.

import type { CloseState, CloseStateKernel, Executor, ExecutorDeps, FrameContext, Issue, Json, JsonObject, KernelErrorCode, KernelErrorInit, KernelOutcome, KernelPhase, KernelReason, LexicalView, Operation, OmittedKey, PageMeta, ReceiptState, SessionResult, ToolResult, ValidationBudget, Warning, AbsentReceiptBranch, JsonSchema } from '../../contracts/kernel.d.mts';
import { KernelError, toToolFailure } from './errors.ts';
import { validateJson } from './schema.ts';
import { isAbsent, isSignificantOutcome, outcomeBeforeSend as notSent } from './shared.ts';
import { parsePointer } from './operation-keys.ts';
import type { Reflection } from './operation-output.ts';
import { closeStateOf, createOperatorEchoGuard, createPairReflection, outcomeAfterReceipt, setAt, toolResult, treatServiceMessage } from './operation-output.ts';
import { deepFreeze } from './operation-schema.ts';

/** Ветвь результата: что именно выдаёт исполнитель по квитанции и данным (`branchOf`). */
type Branch = 'absent_receipt' | 'unknown_code' | 'rejected' | 'absent' | 'present';
/** Предупреждение как значение JSON (без интерфейса: проверяется на отражение как данные). */
type WarningItem = { code: string; message: string };
/** Части результата до построения ветви (`deliver` → `build` → `payloadOf`). */
type Parts = {
  readonly branch: Branch; readonly data: Json | undefined; readonly close: CloseState | undefined; readonly omitted: readonly OmittedKey[];
  readonly serviceResultOmitted: boolean | undefined; readonly messageOmitted: boolean; readonly childrenMayRemain: boolean; readonly replaced: boolean;
  readonly resultFrameLimit?: boolean;
};
type PayloadParts = Parts & { readonly warnings: readonly WarningItem[] };
/** Построенный вариант результата и предупреждения операции для проверки на отражение. */
type Built = { result: ToolResult; custom: WarningItem[] };
/** Тело отказа записи/чтения `baseResult`: код и необязательное сообщение. */
type BaseRecord = { readonly Result: Json; readonly ErrorMessage?: Json };
/** Вход операции с постраничным выводом: оболочка `{oneOf:[прямая ветвь, ветвь курсора], $defs}`. */
type PagedSchema = {
  readonly type?: Json; readonly $defs?: JsonObject;
  readonly oneOf?: readonly (JsonObject & { readonly required?: readonly string[] })[];
};
/** Результат с полем `mcp` (ветви, кроме Failure): из него читаются предупреждения для метаданных страницы. */
type Paged = { readonly structuredContent: { readonly mcp: { readonly warnings?: readonly Warning[] } } };
/** Изменяемое состояние вызова: стадия и, после метода, квитанция и закрытие. */
type Ctx = { stage: 'pre' | 'run' | 'post' | 'page'; receipt?: ReceiptState; close?: CloseState | undefined };
/** `validateJson` с четвёртым (необязательным) аргументом — набором «опускаемых null»: так функция работает сейчас (`schema.ts`), контракт её пока не описывает. */
type Validate = (schema: JsonSchema, value: unknown, budget: ValidationBudget, omittableNullIssues?: WeakSet<Issue>) => readonly Issue[];

const ROOT_ENCODING = Object.freeze({ array: 'items', string: 'utf8', base64: 'base64', record: 'json' });
const WARNING = Object.freeze({
  keyOmitted: { code: 'service_key_omitted', message: 'Служебное поле опущено.' },
  resultOmitted: { code: 'service_result_omitted', message: 'Часть результата службы опущена: ответ не соответствует контракту.' },
  resultFrameLimit: { code: 'frame_limit', message: 'Часть результата службы опущена: ответ превышает предел кадра.' },
  messageOmitted: { code: 'service_message_omitted', message: 'Служебное сообщение опущено: превышен допустимый размер или содержимое небезопасно.' },
  receiptAbsent: { code: 'receipt_absent', message: 'Служба вернула ответ без результата; исход операции неизвестен.' },
  children: { code: 'child_resources_may_remain', message: 'Отчёты и сеансы редактирования могли остаться на службе; MCP не отправляет отдельных вызовов для их закрытия.' },
});

const frozenCopy = <T>(value: T): T => deepFreeze(structuredClone(value));
const fail = (code: KernelErrorCode, phase: KernelPhase, outcome: KernelOutcome, closeState: CloseStateKernel = 'not_attempted', extra: Pick<KernelErrorInit, 'limit' | 'reason'> = {}): KernelError => new KernelError({ code, phase, outcome, closeState, ...extra });
const rebuild = (error: KernelError, patch: Partial<KernelErrorInit>): KernelError => new KernelError({ code: error.code, phase: error.phase, outcome: error.outcome, closeState: error.closeState, ...(error.limit === undefined ? {} : { limit: error.limit }), ...(error.reason === undefined ? {} : { reason: error.reason }), ...patch });

export function makeExecutor(deps: ExecutorDeps): Executor {
  const required = ['session', 'refs', 'pager', 'admission', 'budgets'] as const;
  if (deps === null || typeof deps !== 'object' || required.some((name) => deps[name] === undefined || deps[name] === null)) throw new TypeError('createExecutor: недостаточно зависимостей');
  if (!['show', 'hide'].includes(deps.serviceMessages) || !['exact', 'substring', 'off'].includes(deps.credentialReflection)) throw new TypeError('createExecutor: недопустимые режимы');
  const { budgets, eventUrlAllow } = deps;
  const pairCheck = createPairReflection(deps.credentialReflection, deps.credentials ?? null);
  const operatorEcho = createOperatorEchoGuard(deps.credentials ?? null);
  /** Операция, получающая имя и пароль оператора из настроек запуска (S0, открытие сеанса): эхо реквизитов в служебном сообщении опускает его в ЛЮБОМ режиме отражения. */
  const takesOperatorCredentials = (op: Operation): boolean => op.sessionClass === 'S0' && op.lifecycle?.action === 'open' && op.lifecycle.kind === 'session';
  const validationBudget = { maxIssues: 16, maxDepth: Math.max(32, budgets['xml-max-depth']), maxSteps: budgets['max-input-bytes'] };
  const outputBudget = { maxIssues: 16, maxDepth: 2 * Math.max(32, budgets['xml-max-depth']), maxSteps: budgets['max-soap-response'] };

  /** Проверка аргументов по схеме входа; `null` у необязательного не-nillable поля — `omit_field` (без отражения значения и ключа). */
  function validateArgs(op: Operation, args: Readonly<JsonObject>, outcome: KernelOutcome = notSent(op)): void {
    // `as`: оболочка страниц читается по полям `oneOf`/`$defs`; форма проверяется условиями ниже (иначе ветка пропускается).
    const schema = op.inputSchema as PagedSchema;
    const omittable = new WeakSet<Issue>();
    let issues = (validateJson as Validate)(schema, args, validationBudget, omittable);   // `as`: см. Validate
    if (issues.length === 0) return;
    // У оболочки страниц прямую ветвь можно уточнить только без курсора: вторая ветвь заведомо неприменима.
    // В остальных oneOf не угадываем ветвь по её позиции. Уточнение не меняет уже принятое решение об отказе.
    const cursor = schema.oneOf?.[1]!;   // `!`: читается только при oneOf.length === 2
    if (op.paging === 'local' && schema.oneOf?.length === 2 && cursor.type === 'object'
        && cursor.required?.includes('mcpCursor') && !Object.hasOwn(args, 'mcpCursor')
        && schema.type === 'object' && Object.keys(schema).every((key) => ['type', 'oneOf', '$defs'].includes(key))
        && issues.length === 1 && issues[0]!.code === 'one_of_none' && issues[0]!.path === '') {   // `!`: длина 1
      issues = (validateJson as Validate)({ ...schema.oneOf![0]!, ...(schema.$defs === undefined ? {} : { $defs: schema.$defs }) },   // `!`: длина 2
        args, validationBudget, omittable);
    }
    const omit = issues.length === 1 && omittable.has(issues[0]!);   // `!`: длина 1
    throw fail('invalid_arguments', 'validate', outcome, 'not_attempted', omit ? { reason: 'omit_field' } : {});
  }
  function checkInput(op: Operation, args: Readonly<JsonObject>): void {
    try { op.check?.input?.(args); } catch (error) { throw error instanceof KernelError ? error : fail('invalid_arguments', 'validate', notSent(op)); }
  }
  function enter(internalLogin: boolean): () => void { return deps.admission.enter({ internalLogin }); }

  function branchOf(op: Operation, result: SessionResult): Branch {
    const { receipt, parsed } = result;
    if (receipt === 'absent_result') return 'absent_receipt';
    if (receipt === 'unknown') {
      if (op.resultPolicy === 'continueCode' && typeof parsed.data === 'number') return 'unknown_code';
      throw fail('bad_receipt', 'method', 'unknown');
    }
    if (receipt === 'rejected') return 'rejected';
    return isAbsent(parsed.data) ? 'absent' : 'present';
  }

  /**
   * Предупреждения: фиксированные коды и тексты ядра; предупреждения операции принимаются только в виде {код ^[a-z][a-z0-9_]{0,63}$, текст ≤400 кодовых точек}, вычисляются
   * по НЕИЗМЕНЯЕМЫМ копиям данных и входа, а их текст после построения проверяется на отражение ключей и реквизитов (см. `deliver`).
   */
  function warningsOf(op: Operation, args: Readonly<JsonObject>, parts: Parts): { list: WarningItem[]; custom: WarningItem[] } {
    const list: WarningItem[] = [];
    const custom: WarningItem[] = [];
    if (parts.branch === 'absent_receipt') list.push(WARNING.receiptAbsent);
    // Замена ключа ссылкой — не опускание поля; предупреждение — когда ключевое поле отброшено БЕЗ замены (включая отказ открывателя, где ссылка не создаётся).
    if (parts.omitted.some((item) => item.origin !== 'replace' || !parts.replaced)) list.push(WARNING.keyOmitted);
    if (parts.serviceResultOmitted) list.push(WARNING.resultOmitted);
    if (parts.resultFrameLimit) list.push(WARNING.resultFrameLimit);
    if (parts.messageOmitted) list.push(WARNING.messageOmitted);
    if (parts.childrenMayRemain) list.push(WARNING.children);
    if (op.warnings !== undefined && !['absent', 'absent_receipt'].includes(parts.branch)) {
      for (const warning of op.warnings(frozenCopy(parts.data as Json), frozenCopy(args))) {   // `as`: ветви absent/absent_receipt исключены выше, данные есть
        const valid = warning !== null && typeof warning === 'object' && typeof warning.code === 'string' && /^[a-z][a-z0-9_]{0,63}$/.test(warning.code) && typeof warning.message === 'string' && [...warning.message].length <= 400;
        if (!valid) throw fail('internal_error', 'deliver', null);
        const item = { code: warning.code, message: warning.message };
        list.push(item);
        custom.push(item);
      }
    }
    return { list, custom };
  }
  function payloadOf(op: Operation, parts: PayloadParts): ToolResult {
    const mcp = { ...(parts.close === undefined ? {} : { close: parts.close }), ...(parts.warnings.length === 0 ? {} : { warnings: parts.warnings }) };
    switch (parts.branch) {
      // `as Json`: в ветвях present/rejected/unknown_code данные заданы (`branchOf`, `hasData`).
      case 'present': return toolResult({ operation: op.name, data: parts.data as Json, mcp });
      case 'rejected': return toolResult({ operation: op.name, data: parts.data as Json, mcp: { ...mcp, outcome: 'rejected' } }, true);
      case 'unknown_code': return toolResult({ operation: op.name, data: parts.data as Json, mcp: { ...mcp, outcome: 'unknown' } }, true);
      case 'absent': return toolResult({ operation: op.name, mcp: { ...mcp, dataState: 'absent' } });
      // `as`: здесь ветвь absent_receipt — первым предупреждением идёт receipt_absent (`warningsOf`); тип кортежа этого не выражает.
      default: return toolResult({ operation: op.name, mcp: { ...mcp, dataState: 'absent', outcome: 'unknown' } } as AbsentReceiptBranch, true);
    }
  }

  /** Фрагмент от пагинатора проверяется как любой результат: схема выхода (в том числе complete ⇔ нет курсора) и кадр; иначе — ошибка, а не выдача. */
  function verifyFragment(op: Operation, delivered: ToolResult, frame: FrameContext): ToolResult {
    // `as`: у ветви Failure поля `mcp` нет; чтение необязательное.
    if ((delivered.structuredContent as { readonly mcp?: { readonly page?: unknown } }).mcp?.page === undefined) return delivered;
    if ((validateJson as Validate)(op.outputSchema, delivered.structuredContent, outputBudget).length > 0) throw fail('internal_error', 'deliver', null);
    if (!frame.fits(delivered)) throw fail('frame_limit', 'deliver', null, 'not_attempted', { limit: { name: 'max-frame-bytes', ...frame.measure(delivered) } });
    return delivered;
  }

  /** Результат после `run`: проекция → проверки → схема выхода → кадр/снимок → публикация ссылки. */
  function deliver(op: Operation, args: Readonly<JsonObject>, result: SessionResult, frame: FrameContext, state: { published: boolean }): ToolResult {
    // Закрытие/автозакрытие уже применены сеансом к использованной аренде; здесь — только предупреждение о ресурсах закрытого сеанса.
    const childrenMayRemain = op.lifecycle?.action === 'close' && op.lifecycle.kind === 'session' && result.receipt === 'confirmed';
    const branch = branchOf(op, result);
    const hasData = branch !== 'absent' && branch !== 'absent_receipt';
    // `as`: при hasData данные заданы; у отказа без данных (Absent) выдачу отклоняет схема выхода — как и раньше.
    let data = (hasData ? result.parsed.data : undefined) as Json | undefined;
    let lexical: LexicalView = [...result.parsed.lexical];
    let messageOmitted = false;
    let serviceResultOmitted: boolean | undefined = result.serviceResultOmitted;
    // У записи S2 без перехода ссылки отказ остаётся квитанцией, даже если его Value нельзя выдать.
    const rejectS2Write = branch === 'rejected' && op.resultPolicy === 'baseResult' && op.sessionClass === 'S2' && op.lifecycle === undefined && isSignificantOutcome(op);
    const receiptOnly = ({ Result, ErrorMessage }: BaseRecord): BaseRecord => ({ Result, ...(ErrorMessage === undefined ? {} : { ErrorMessage }) });
    const safe: Reflection = (entries, value) => { result.checkKeyReflection(entries, value); pairCheck(entries, value); };
    if (hasData) {
      const safeMessage: Reflection = (entries, value) => {
        safe(entries, value);
        result.checkMessageKeyReflection?.(entries, value);
        if (takesOperatorCredentials(op)) operatorEcho(entries, value);
      };
      ({ data, lexical, omitted: messageOmitted } = treatServiceMessage({ data, lexical, mode: deps.serviceMessages, maxBytes: budgets['max-service-message-bytes'], safe: safeMessage }));
    }
    try { safe(lexical, data === undefined ? null : data); } catch (error) {
      // `as`: rejectS2Write — отказ baseResult, тело — запись с Result (и необязательным ErrorMessage).
      if (!rejectS2Write || !(error instanceof KernelError) || error.code !== 'unsafe_output' || !Object.hasOwn(data as BaseRecord, 'Value')) throw error;
      data = receiptOnly(data as BaseRecord);
      lexical = lexical.filter(({ path }) => path[0] === 'Result' || path[0] === 'ErrorMessage');
      safe(lexical, data);
      serviceResultOmitted = true;
    }
    if (hasData) {
      // Проверка результата операции видит только неизменяемые копии: исправить или подменить данные она не может.
      // `as`: hasData ⇒ данные заданы.
      try { op.check?.result?.(frozenCopy(data as Json), frozenCopy(args)); } catch (error) { throw error instanceof KernelError ? error : fail('unsafe_output', 'deliver', null); }
      if (result.replacement !== undefined) { data = structuredClone(data); setAt(data, parsePointer(result.replacement.to), result.replacement.ref.token); }
    }
    const parts: Parts = { branch, data, close: result.close, omitted: result.omitted, serviceResultOmitted, messageOmitted, childrenMayRemain, replaced: result.replacement !== undefined };
    // Любой окончательный вариант результата (в том числе без ErrorMessage) строится здесь и проходит ОДНУ проверку: недоверенные предупреждения операции (после построения, так как они зависят
    // от данных) и полная схема выхода. Фиксированные предупреждения ядра из словаря как данные службы не сканируются.
    const build = (override: Partial<Parts> = {}): Built => { const merged = { ...parts, ...override }; const warned = warningsOf(op, args, merged); return { result: payloadOf(op, { ...merged, warnings: warned.list }), custom: warned.custom }; };
    const verified = (variant: Built): ToolResult => {
      if (variant.custom.length > 0) {
        safe([], variant.custom);
      }
      if ((validateJson as Validate)(op.outputSchema, variant.result.structuredContent, outputBudget).length > 0) throw fail('internal_error', 'deliver', null);
      return variant.result;
    };
    let built = verified(build());
    const dropMessage = (): ToolResult | null => {
      // `as`: к этому месту `data` — не null и объект; читается поле ErrorMessage (массив даёт undefined, как и раньше).
      if (!hasData || data === null || typeof data !== 'object' || typeof (data as JsonObject).ErrorMessage !== 'string') return null;
      const { ErrorMessage: dropped, ...without } = data as JsonObject & { readonly ErrorMessage: string };   // `as`: ErrorMessage — строка (проверено выше)
      return verified(build({ data: without, messageOmitted: true }));
    };
    let delivered = built;
    const paged = op.paging === 'local' && branch === 'present';
    if (paged) {
      // `as` у rootKind: paging 'local' допустим только для корней array/record/string/base64 (`defineOperation`), у них есть кодировка. `as Paged`: результат ветви present несёт `mcp`.
      const pageMeta = (candidate: Paged): PageMeta => ({ rootEncoding: ROOT_ENCODING[op.rootKind as keyof typeof ROOT_ENCODING], ...(result.close === undefined ? {} : { close: result.close }), ...(candidate.structuredContent.mcp.warnings === undefined ? {} : { warnings: candidate.structuredContent.mcp.warnings }) });
      try { delivered = deps.pager.first(op, data as Json, pageMeta(built as Paged), frame); } catch (error) {   // `as Json`: ветвь present — данные заданы
        // Если с разрешённым ErrorMessage не помещается ни одна страница — расчёт повторяется без него (с предупреждением).
        const retry = error instanceof KernelError && error.code === 'frame_limit' ? dropMessage() : null;
        if (retry === null) throw error;
        const { ErrorMessage: dropped, ...without } = data as JsonObject;   // `as`: retry !== null ⇒ dropMessage нашёл объект с ErrorMessage
        built = retry;
        delivered = deps.pager.first(op, without, pageMeta(built as Paged), frame);
      }
    } else if (!frame.fits(built)) {
      // Не помещающийся разрешённый ErrorMessage опускается с фиксированным предупреждением; Result и исход сохраняются.
      built = dropMessage() ?? built;
      if (!frame.fits(built)) {
        const limit = { name: 'max-frame-bytes', ...frame.measure(built) };
        // сохранить квитанцию отказа чтения или записи S2 без перехода ссылки. Полный ответ уже проверен.
        if (branch !== 'rejected' || op.resultPolicy !== 'baseResult' || (isSignificantOutcome(op) && !rejectS2Write)) throw fail('frame_limit', 'deliver', null, 'not_attempted', { limit });
        const { Result, ErrorMessage } = data as BaseRecord;   // `as`: отказ baseResult — тело с Result
        built = verified(build({ data: receiptOnly(data as BaseRecord), resultFrameLimit: true }));
        if (!frame.fits(built) && ErrorMessage !== undefined) built = verified(build({ data: { Result }, resultFrameLimit: true, messageOmitted: true }));
        if (!frame.fits(built)) throw fail('frame_limit', 'deliver', null, 'not_attempted', { limit });
      }
      delivered = built;
    }
    verifyFragment(op, delivered, frame);
    if (result.replacement !== undefined) { deps.refs.publish(result.replacement.ref); state.published = true; }
    return delivered;
  }
  function finalize(op: Operation, args: Readonly<JsonObject>, result: SessionResult, frame: FrameContext): ToolResult {
    const state = { published: false };
    try { return deliver(op, args, result, frame, state); } catch (error) {
      if (result.replacement !== undefined && !state.published) { try { deps.refs.quarantine(result.replacement.ref); } catch { /* уже завершён */ } }
      const closeState = closeStateOf(result.close);
      const outcome = outcomeAfterReceipt(op, result.receipt);
      if (error instanceof KernelError) return rebuildAfterReceipt(error, outcome, closeState);
      throw fail('internal_error', 'deliver', outcome, closeState, mayRemain(undefined, closeState));
    }
  }
  /**
   * При неподтверждённом Close внутреннего сеанса отказ ВЫДАЧИ (unsafe_output, frame_limit, internal_error после разбора метода) тоже несёт фиксированную причину
   * `internal_session_may_remain`: сеанс оператора на службе мог остаться открытым. Уже названная причина (например omit_field) сохраняется; код, фаза и исход не меняются.
   */
  const mayRemain = (reason: KernelReason | undefined, closeState: CloseStateKernel): { reason?: KernelReason } => (reason === undefined && closeState === 'unconfirmed' ? { reason: 'internal_session_may_remain' } : {});
  /** Ошибка после квитанции: код, предел и причина сохраняются; фаза — не `validate`; исход и закрытие — по квитанции и результату сеанса. */
  const rebuildAfterReceipt = (error: KernelError, outcome: KernelOutcome, closeState: CloseStateKernel): never => { throw rebuild(error, { phase: error.phase === 'validate' || error.phase === 'resolve' ? 'deliver' : error.phase, outcome, closeState, ...mayRemain(error.reason, closeState) }); };

  /** Ошибка → ветвь Failure; локальные страницы чтений S2 по операторской ссылке не получают исхода целевого POST. */
  function normalize(op: Operation, error: unknown, ctx: Ctx): KernelError {
    if (error instanceof KernelError) return ctx.stage === 'pre' && error.outcome === null && notSent(op) !== null ? rebuild(error, { outcome: 'not_sent' }) : error;
    if (ctx.stage === 'pre') return fail('internal_error', 'validate', notSent(op));
    if (ctx.stage === 'page') return fail('internal_error', 'deliver', null);
    if (ctx.stage === 'run') return fail('internal_error', 'method', isSignificantOutcome(op) ? 'unknown' : null);
    return fail('internal_error', 'deliver', outcomeAfterReceipt(op, ctx.receipt!), closeStateOf(ctx.close), mayRemain(undefined, closeStateOf(ctx.close)));
  }

  // `args` типизирован как объект: форма проверяется первой строкой (в `execute` — приведение `as`).
  async function call(op: Operation, args: Readonly<JsonObject>, frame: FrameContext, ctx: Ctx): Promise<ToolResult> {
    if (args === null || typeof args !== 'object' || Array.isArray(args)) throw fail('invalid_arguments', 'validate', notSent(op));
    if (op.paging === 'local' && Object.hasOwn(args, 'mcpCursor')) {
      // Среди чтений notSent выделяет только S2 по операторской ссылке. Остальные операции сохраняют прежнюю нормализацию.
      if (op.effect === 'read' && notSent(op) !== null) ctx.stage = 'page';
      validateArgs(op, args, ctx.stage === 'page' ? null : notSent(op));
      const release = enter(false);
      // `as`: схема входа (validateArgs) требует строку курсора.
      try { return verifyFragment(op, deps.pager.next(op, args.mcpCursor as string, frame), frame); } finally { release(); }
    }
    validateArgs(op, args);
    checkInput(op, args);
    if (op.name === 'EventsSubscribe' && eventUrlAllow !== undefined) {
      const dest = args.urlDestination as string | undefined;   // `as`: схема входа (validateArgs) — строка
      if (!Object.hasOwn(args, 'urlDestination') || !dest || !eventUrlAllow.some(prefix => dest.startsWith(prefix))) {
        throw fail('destination_not_allowed', 'validate', notSent(op));
      }
    }
    const plan = deps.session.prepare(op, op.buildRequest(args), args);
    const release = enter(plan.internalLogin);
    try {
      ctx.stage = 'run';
      const result = await plan.run();
      ctx.stage = 'post';
      ctx.receipt = result.receipt;
      ctx.close = result.close;
      return finalize(op, args, result, frame);
    } finally { release(); }
  }

  return async function execute(op: Operation, args: unknown, frame: FrameContext): Promise<ToolResult> {
    const ctx: Ctx = { stage: 'pre' };
    // `as`: форму args проверяет call.
    try { return await call(op, args as Readonly<JsonObject>, frame, ctx); } catch (error) { return toToolFailure(normalize(op, error, ctx)); }
  };
}
