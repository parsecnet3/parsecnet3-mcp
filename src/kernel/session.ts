// Классы сеанса S0–S3, одноразовый план, внутренний цикл Open → метод → Close.
// Экспорты: createSessionEngine.
// Потребляет: SessionDeps (internalOps, bindingFor, internalSession), SessionEngine, SessionPlan, SessionResult, OpenInspection, KeyProof (contracts/kernel.d.mts); soap.ts (encodeSoap, decodeSoap);
// refs.ts (внедрённое хранилище); errors.ts; shared.ts; вспомогательные session-cycle.ts и session-keys.ts. Post только внедряется; слой запуска/конфигурации/транспорта не импортируется.
// `prepare` — без сети: ссылки, режим S1 (`sessionRef` либо внутренний цикл при `internalSession:"allow"`), точные кодеки и размер запроса с подстановкой GUID известной длины,
// запросы внутреннего Open/Close. `run` — одноразовый: резерв ссылки (до первого `await`), перепроверка живости аренды при подстановке, обмены, ровно одна попытка внутреннего Close
// в `finally`. Неясное закрытие результат метода не меняет (`close:"unconfirmed"`). Исход считается по правилам session-cycle.ts; значения запроса и ответа в ошибки не попадают.

import type { CloseState, CloseStateKernel, JsonObject, KernelPhase, Lifecycle, Operation, Parsed, PendingRef, PrivateLease, ReceiptState, Reservation, ResolvedField, SessionDeps, SessionEngine, SessionPlan, SessionResult, ValueReceiptCheck, WireField, XmlNode } from '../../contracts/kernel.d.mts';
import { encodeSoap } from './soap.ts';
import { KernelError } from './errors.ts';
import { isManagedSlot, isSignificantOutcome, openKeyProof, openOmission } from './shared.ts';
import { classify, closeFields, closeInternal, exchange, failure, notSent, openFields, openInternal, resolveWire, soapBudget, unknown } from './session-cycle.ts';
import { createKeyReflection } from './session-keys.ts';

const PLACEHOLDER_GUID = '00000000-0000-0000-0000-000000000000';   // та же длина, что у настоящего ключа (36)
const REQUIRED_DEPS: readonly (keyof SessionDeps)[] = ['post', 'codecs', 'refs', 'budgets', 'now', 'bindingFor', 'internalOps'];
/** Брошенное значение несёт строковый `code` с префиксом `ref_`: `code` читается один раз (геттер может менять значение); `null`, не-объекты и бросающий геттер — нет. */
function hasRefCode(error: unknown): boolean {
  if ((typeof error !== 'object' && typeof error !== 'function') || error === null) return false;
  let code: unknown;
  try { code = Reflect.get(error, 'code'); } catch { return false; }
  return typeof code === 'string' && code.startsWith('ref_');
}
const phaseOf = (error: unknown): KernelPhase => (error instanceof KernelError && error.code.startsWith('ref_') ? 'resolve' : 'validate');

/** Итог целевого обмена: ошибка (сеанс всё равно закрывается) либо результат сеанса. */
type MethodOutcome = { readonly error: KernelError; readonly result?: undefined } | { readonly result: SessionResult; readonly error?: undefined };
/** Итог разбора резерва открывателя: ошибка, либо подготовленная ссылка с путём замены и ключом, либо ничего (резерв уже завершён). */
type OpenedReceipt =
  | { readonly pending: PendingRef; readonly to: string; readonly key: string; readonly error?: undefined }
  | { readonly error: KernelError; readonly pending?: undefined; readonly to?: undefined; readonly key?: undefined }
  | { readonly error?: undefined; readonly pending?: undefined; readonly to?: undefined; readonly key?: undefined };

/** Копия ошибки с итоговым состоянием закрытия (остальные поля не меняются). */
const withClose = (error: KernelError, closeState: CloseStateKernel, mayRemain = false): KernelError => failure(error.code, error.phase, error.outcome, closeState, { ...(error.limit === undefined ? {} : { limit: error.limit }),
  ...(error.reason === undefined ? (mayRemain ? { reason: 'internal_session_may_remain' } : {}) : { reason: error.reason }) });

export function createSessionEngine(deps: SessionDeps): SessionEngine {
  if (deps === null || typeof deps !== 'object' || REQUIRED_DEPS.some((name) => deps[name] === undefined || deps[name] === null)) throw new TypeError('createSessionEngine: недостаточно зависимостей');
  if (deps.internalSession !== 'allow' && deps.internalSession !== 'deny') throw new TypeError('createSessionEngine: internalSession — allow или deny');
  const config = { ...deps, credentials: deps.credentials ?? null, domain: deps.domain ?? undefined };

  /** Ссылки аргументов → аренды (родитель разрешается раньше дочерней). Обязательность — по классу: в S1 необязателен только сеанс. */
  function resolveRefs(op: Operation, args: Readonly<JsonObject>): Map<string, PrivateLease> {
    const leases = new Map<string, PrivateLease>();
    const ordered = [...op.refs].sort((a, b) => Number(a.parentArg !== undefined) - Number(b.parentArg !== undefined));
    for (const ref of ordered) {
      if (!Object.hasOwn(args, ref.arg)) {
        if (op.sessionClass === 'S1' && ref.kind === 'session') continue;
        throw failure('invalid_arguments', 'validate', notSent(op));
      }
      const parent = ref.parentArg === undefined ? undefined : leases.get(ref.parentArg);
      if (ref.parentArg !== undefined && parent === undefined) throw failure('invalid_arguments', 'validate', notSent(op));
      try {
        const resolve = config.refs.resolve;   // порядок обращений прежний: метод извлекается до чтения аргумента (геттеры хранилища и аргумента могут зависеть друг от друга)
        const value = args[ref.arg];   // чтение (геттер может бросить) и проверка типа — внутри `try`: любой отказ — ошибка ссылки до хранилища
        if (typeof value !== 'string') throw failure('ref_invalid', 'resolve', notSent(op));   // внедрённое хранилище принимает только строку; штатное само отвечает `ref_invalid`
        leases.set(ref.arg, Reflect.apply(resolve, config.refs, [value, ref.kind, parent]));
      } catch (error) { throw classify(error, 'resolve', notSent(op)); }
    }
    return leases;
  }

  /** Предварительная проверка без сети: тот же код подстановки и кодирования, что в `run`, с GUID-заменой внутреннего ключа. */
  function preflight(op: Operation, fields: readonly WireField[], leases: ReadonlyMap<string, PrivateLease>, internal: boolean): void {
    const budget = soapBudget(config.budgets);
    const encode = (target: Operation, wire: readonly ResolvedField[]): unknown => encodeSoap(config.bindingFor(target), wire, budget);
    try {
      encode(op, resolveWire(config, fields, { leases, internalKey: PLACEHOLDER_GUID }));
      if (internal) {
        encode(config.internalOps.open, openFields(config));
        encode(config.internalOps.close, resolveWire(config, closeFields(config, PLACEHOLDER_GUID)));
      }
    } catch (error) { throw classify(error, phaseOf(error), notSent(op)); }
  }

  function prepare(op: Operation, fields: readonly WireField[], args: Readonly<JsonObject>): SessionPlan {
    const internal = fields.some(({ value }) => isManagedSlot(value) && value.slot === 'internalSession');
    if (internal && (config.internalSession !== 'allow' || config.credentials === null)) throw failure('internal_session_denied', 'validate', notSent(op));
    const leases = resolveRefs(op, args);
    preflight(op, fields, leases, internal);
    let used = false;
    return Object.freeze({
      internalLogin: internal,
      run() {
        if (used) throw new TypeError('SessionPlan одноразовый');
        used = true;
        return runPlan(op, fields, leases, internal);
      },
    });
  }

  /** Резерв ссылки открывающей операции (синхронно, до отправки): родитель — аренда сеанса. */
  function reserveOpener(op: Operation, leases: ReadonlyMap<string, PrivateLease>): Reservation | null {
    if (op.lifecycle?.action !== 'open' || op.lifecycle.receiptPath === undefined) return null;
    const sessionRef = op.refs.find((ref) => ref.kind === 'session');
    const parent = op.lifecycle.kind === 'session' || sessionRef === undefined ? undefined : leases.get(sessionRef.arg);
    try { return config.refs.reserve(op.lifecycle.kind, parent); } catch (error) { throw classify(error, 'resolve', notSent(op)); }
  }

  /** Исход резерва по итогу обмена: доказанно не ушло, отказано, либо исход неизвестен (карантин). */
  const settle = (reservation: Reservation | null, outcome: 'not_sent' | 'rejected' | 'unknown'): void => { if (reservation !== null) config.refs.finish(reservation, outcome); };

  async function runPlan(op: Operation, fields: readonly WireField[], leases: ReadonlyMap<string, PrivateLease>, internal: boolean): Promise<SessionResult> {
    const reservation = reserveOpener(op, leases);
    // Внутренний вход S1: место в наборе защиты под ключ внутреннего сеанса — ДО внутреннего Open (при исчерпании ни Open, ни метод, ни Close не отправляются).
    let keySlot: unknown = null;
    if (internal) {
      // Отказ резерва внутреннего входа — всегда явное «целевой метод не отправлен» (и для чтений): ни Open, ни метод, ни Close не отправлялись.
      try { keySlot = config.refs.holdKeySlot?.() ?? null; } catch (error) { settle(reservation, 'not_sent'); throw classify(error, 'resolve', 'not_sent'); }
    }
    let internalKey: string | null = null;
    let cleanupKey: string | null = null;
    let failed: KernelError | null = null;
    let produced: { readonly result: SessionResult } | null = null;
    let closeState: CloseState | undefined;
    let openPossible = false;      // внутренний Open мог дойти до службы без явного отказа
    try {
      if (internal) {
        const opened = await openInternal(config, op);
        if (opened.error !== undefined) { failed = opened.error; cleanupKey = opened.cleanup ?? null; openPossible = opened.possible === true; settle(reservation, 'not_sent'); } else { internalKey = opened.key; cleanupKey = internalKey; }
      }
      if (failed === null) {
        const outcome = await runMethod(op, fields, leases, internalKey ?? undefined, reservation);
        if (outcome.error !== undefined) failed = outcome.error; else produced = outcome;
      }
    } finally {
      // Единственная попытка Close внутреннего цикла (в том числе при неожиданном исключении); результат метода она не меняет.
      try { if (cleanupKey !== null) closeState = await closeInternal(config, cleanupKey); } finally {
        // Подтверждённо закрытый внутренний сеанс место освобождает (иначе каждое чтение расходовало бы набор навсегда); неподтверждённое закрытие — ключ остаётся защищённым до конца процесса (сеанс на службе мог остаться живым).
        if (keySlot !== null) { if (cleanupKey !== null && closeState !== 'closed') config.refs.retainKey(keySlot, cleanupKey); else config.refs.releaseKeySlot(keySlot); }
      }
    }
    // Сеанс оператора мог остаться на службе: Close не подтверждён, либо вход мог дойти до службы, а закрытие не подтверждено (`closed` снимает опасение).
    if (failed !== null) throw withClose(failed, closeState ?? 'not_attempted', internal && closeState !== 'closed' && (closeState === 'unconfirmed' || openPossible));
    // `!`: failed === null ⇒ целевой обмен выполнен и produced задан.
    return Object.freeze({ ...produced!.result, ...(internal && closeState !== undefined ? { close: closeState } : {}) });
  }

  /** Обмен целевым методом и разбор квитанции; ошибки — в поле `error` (исключений нет), чтобы Close выполнился в любом случае. */
  async function runMethod(op: Operation, fields: readonly WireField[], leases: ReadonlyMap<string, PrivateLease>, internalKey: string | undefined, reservation: Reservation | null): Promise<MethodOutcome> {
    const keys = new Set<string>();
    let wire: ReturnType<typeof resolveWire>;
    let valueCheck: ValueReceiptCheck | undefined;
    try {
      wire = resolveWire(config, fields, { leases, internalKey });
      valueCheck = op.check?.captureValueReceipt?.(fields); // исходные поля до кодирования; без подставленных ключей
      for (const lease of leases.values()) keys.add(config.refs.keyForWire(lease));
      if (internalKey !== undefined) keys.add(internalKey);
    } catch (error) { settle(reservation, 'not_sent'); return { error: classify(error, hasRefCode(error) ? 'resolve' : 'method', notSent(op)) }; }
    const early = knownKeys();                       // набор защиты ДО изменения состояния ссылок этим вызовом (место в нём гарантировано резервом открытия, переполнения при чтении нет)
    const sent = await exchange(config, op, wire, 'method', 1);
    if (sent.kind === 'error') { settle(reservation, sent.sent ? 'unknown' : 'not_sent'); return { error: classify(sent.error, 'method', sent.sent ? unknown(op) : notSent(op)) }; }
    if (sent.kind === 'fault') { settle(reservation, 'unknown'); return { error: failure('soap_fault', 'method', unknown(op)) }; }
    return interpret(op, sent.node, reservation, keys, leases, early, valueCheck);
  }

  /**
   * Подтверждённое продление (touch, ContinueSession) обновляет локальный срок ссылки. Подтверждённое закрытие и автозакрытие (consume) применяются к аренде, ИСПОЛЬЗОВАННОЙ для отправки, сразу по надёжной квитанции и ДО разбора остальной выдачи:
   * ссылка не разрешается заново, непригодное соседнее поле инвалидацию не отменяет. Отказ, отсутствие и неизвестный исход ссылку не расходуют.
   */
  function settleLifecycle(op: Operation, receipt: ReceiptState, leases: ReadonlyMap<string, PrivateLease>): void {
    const lifecycle = op.lifecycle;
    if (lifecycle === undefined || receipt !== 'confirmed') return;
    if (lifecycle.action === 'touch') {            // подтверждённое продление (код 0): только локальный срок ссылки, без запросов к службе; отказ и неизвестный код срок не меняют
      const lease = leases.get(op.refs.find((ref) => ref.kind === lifecycle.kind)?.arg!);   // `!`: Map.get(undefined) даёт undefined, как и без `!`
      if (lease !== undefined) try { config.refs.touch?.(lease); } catch { /* ссылка уже непригодна: результат метода это не меняет */ }
      return;
    }
    const arg = lifecycle.action === 'consume' ? lifecycle.arg : lifecycle.action === 'close' ? op.refs.find((ref) => ref.kind === lifecycle.kind)?.arg : undefined;
    const lease = arg === undefined ? undefined : leases.get(arg);
    if (lease !== undefined) config.refs.invalidate(lease, lifecycle.action === 'consume' ? 'documented_autoclose' : 'confirmed_close');
  }

  function interpret(op: Operation, node: XmlNode, reservation: Reservation | null, keys: ReadonlySet<string>, leases: ReadonlyMap<string, PrivateLease>, early: readonly string[], valueCheck: ValueReceiptCheck | undefined): MethodOutcome {
    const significant = isSignificantOutcome(op);
    let receipt: ReceiptState;
    try { receipt = op.inspectReceipt(node, valueCheck); } catch { receipt = 'unknown'; }
    settleLifecycle(op, receipt, leases);
    const opened = reservation === null ? null : openReceipt(op, node, receipt, reservation);
    if (opened?.error !== undefined) return { error: opened.error };
    let parsed: Parsed;
    let serviceResultOmitted = false;
    try { parsed = op.parseResponse(node); } catch (error) {
      if (opened?.pending !== undefined) config.refs.quarantine(opened.pending);
      // достоверный отказ (валидная обёртка, читаемый целый Result≠0) не теряет Result и ErrorMessage из-за нечитаемого соседнего поля (Value и т. п.): они выдаются штатным путём, нечитаемое отбрасывается.
      let salvaged: Parsed | null = null;
      if (receipt === 'rejected' && error instanceof KernelError && error.code === 'xml_invalid') { try { salvaged = op.salvageRejection?.(node) ?? null; } catch { salvaged = null; } }
      if (salvaged === null) {
        const code = receipt === 'unknown' ? 'bad_receipt' : error instanceof KernelError ? error.code : 'xml_invalid';
        const outcome = receipt === 'rejected' ? 'rejected' : !significant ? null : receipt === 'confirmed' ? 'executed_unreadable' : 'unknown';
        return { error: failure(code, 'method', outcome, 'not_attempted', error instanceof KernelError && error.limit !== undefined ? { limit: error.limit } : {}) };
      }
      parsed = salvaged;
      serviceResultOmitted = true;
    }
    const omission = openOmission(parsed);
    const reflected = [...keys, ...omission.keys, ...(opened?.key === undefined ? [] : [opened.key])];
    const replacement = opened?.pending === undefined ? undefined : { to: opened.to, ref: opened.pending };
    const checkMessageKeyReflection = omission.messageKeyCandidates === undefined ? undefined : createKeyReflection(omission.messageKeyCandidates);
    return { result: {
      parsed, receipt, ...(replacement === undefined ? {} : { replacement }), omitted: omission.paths, ...(serviceResultOmitted ? { serviceResultOmitted } : {}),
      checkKeyReflection: createKeyReflection(() => [...reflected, ...early, ...knownKeys()]),
      ...(checkMessageKeyReflection === undefined ? {} : { checkMessageKeyReflection }),
    } };
  }

  /** Ключи всех известных хранилищу ресурсов (непрозрачные доказательства → строки внутри сеанса) на момент проверки отражения. */
  const knownKeys = (): string[] => (config.refs.protectedKeyProofs?.() ?? config.refs.knownKeyProofs?.() ?? []).map(openKeyProof);

  /** Резерв открывающей операции по квитанции: положительная с пригодным ключом — `prepare`; без ключа — карантин и `executed_unreadable`; иначе — `finish`. */
  function openReceipt(op: Operation, node: XmlNode, receipt: ReceiptState, reservation: Reservation): OpenedReceipt {
    if (receipt === 'rejected') { settle(reservation, 'rejected'); return {}; }
    let key: string | null = null;
    try { const proof = op.inspectOpen?.(node).keyProof ?? null; key = proof === null ? null : openKeyProof(proof); } catch { key = null; }
    if (receipt !== 'confirmed') {
      // Неподтверждённая квитанция (повреждённая обёртка и т. п.) при ОДНОЗНАЧНО распознанном ключе: резерв уходит в карантин через `prepare` (ключ попадает в набор защиты; ссылка не публикуется,
      // дополнительных запросов нет, место уже занято резервом); без однозначного ключа — карантин резерва, как раньше.
      if (key !== null) { try { config.refs.quarantine(config.refs.prepare(reservation, key)); return {}; } catch { /* резерв уже не в состоянии reserved: ниже обычное завершение */ } }
      settle(reservation, 'unknown');
      return {};
    }
    // `as`: резерв есть только у открывателя (lifecycle задан, action:"open"); у такой формы `Lifecycle` поле receiptPath объявлено.
    const to = op.projection.replace.find((replace) => replace.from === (op.lifecycle as Extract<Lifecycle, { readonly action: 'open' | 'close' | 'touch' }>).receiptPath)?.to;
    if (key === null || to === undefined) {
      config.refs.quarantine(reservation);
      return { error: failure('xml_invalid', 'method', 'executed_unreadable') };
    }
    return { pending: config.refs.prepare(reservation, key), to, key };
  }

  return Object.freeze({
    prepare,
    execute: (op: Operation, fields: readonly WireField[], args: Readonly<JsonObject>): Promise<SessionResult> => prepare(op, fields, args).run(),
  });
}
