// Вспомогательный файл session.mjs: один обмен SOAP и внутренний цикл Open → метод → Close.
// Экспорты: exchange, openInternal, openFields, closeInternal, closeFields, resolveWire, classify, failure, soapBudget, notSent, unknown.
// Потребляет: SessionDeps, Operation, Binding, WireField, ResolvedField (contracts/kernel.d.mts); soap.mjs (encodeSoap, decodeSoap); errors.mjs; shared.mjs.
// Правила исхода: `not_sent` — целевой POST значимой операции или чтения S2 только по операторской ссылке доказанно не ушёл; после возможной отправки без подтверждения — `unknown`
// (даже при Fault) для значимых операций, для чтений после отправки — `null`. Неясное закрытие результат метода не меняет. Сообщения и ошибки не содержат значений запроса и ответа.

import { KernelError, TransportFailure } from './errors.mjs';
import { decodeSoap, encodeSoap } from './soap.mjs';
import { isManagedSlot, isSignificantOutcome, openKeyProof, outcomeBeforeSend } from './shared.mjs';

export const failure = (code, phase, outcome, closeState = 'not_attempted', extra = {}) => new KernelError({ code, phase, outcome, closeState, ...extra });
export const notSent = outcomeBeforeSend;
export const unknown = (op) => (isSignificantOutcome(op) ? 'unknown' : null);
const keepLimit = (error) => (error instanceof KernelError && error.limit !== undefined ? { limit: error.limit } : {});

/** Подстановка управляемых слотов в поля запроса: ссылки → сырой ключ (аренда перепроверяется), реквизиты — из argv, внутренний сеанс — переданный ключ. */
export function resolveWire(deps, fields, { leases = new Map(), internalKey } = {}) {
  return fields.map(({ field, value }) => {
    if (!isManagedSlot(value)) return { field, value };
    if (value.slot === 'credential') {
      if (deps.credentials === null) throw failure('internal_session_denied', 'validate', null);
      return { field, value: value.name === 'userName' ? deps.credentials.username : deps.credentials.password };
    }
    if (value.slot === 'internalSession') {
      if (internalKey === undefined) throw failure('internal_error', 'validate', null);
      return { field, value: internalKey };
    }
    const lease = leases.get(value.arg);
    if (lease === undefined) throw failure('internal_error', 'validate', null);
    return { field, value: deps.refs.keyForWire(lease) };
  });
}

/** Ошибка любого происхождения → KernelError с заданными фазой и исходом (код и предел сохраняются, остальное — нет). */
export function classify(error, phase, outcome, closeState = 'not_attempted') {
  if (error instanceof KernelError) return failure(error.code, phase, outcome, closeState, { ...keepLimit(error), ...(error.reason === undefined ? {} : { reason: error.reason }) });
  return failure('internal_error', phase, outcome, closeState);
}

export const soapBudget = (budgets) => ({ maxRequestBytes: budgets['max-soap-request'], maxResponseBytes: budgets['max-soap-response'], xml: { maxDepth: budgets['xml-max-depth'], maxNodes: budgets['xml-max-nodes'] } });
const xmlBudget = (budgets) => ({ maxDepth: budgets['xml-max-depth'], maxNodes: budgets['xml-max-nodes'] });

/**
 * Один обмен: кодирование → POST (абсолютный дедлайн фазы) → разбор конверта. Возвращает `{node}` либо `{fault:true}`; ошибки — `{error, sent}` где `sent`
 * говорит, мог ли запрос уйти (`false` — доказанно не ушёл). Исключений не бросает.
 */
export async function exchange(deps, op, fields, phase, timeoutIndex) {
  let request;
  try { request = encodeSoap(deps.bindingFor(op), fields, soapBudget(deps.budgets)); } catch (error) { return { error, sent: false }; }
  let reply;
  try { reply = await deps.post(request, { phase, deadlineMs: deps.now() + deps.budgets['timeout-ms'][timeoutIndex] }); } catch (error) { return { error, sent: !(error instanceof TransportFailure && error.delivery === 'not_sent') }; }
  try {
    const decoded = decodeSoap(deps.bindingFor(op), reply, xmlBudget(deps.budgets));
    return 'fault' in decoded ? { fault: true, sent: true } : { node: decoded, sent: true };
  } catch (error) { return { error, sent: true }; }
}

/** Поля запроса внутреннего Close с подставленным ключом. */
export function closeFields(deps, key) {
  const { close } = deps.internalOps;
  const arg = close.refs.find((ref) => ref.kind === 'session').arg;
  return close.buildRequest({ [arg]: 'internal' }).map(({ field, value }) => (isManagedSlot(value) && value.slot === 'ref' && value.arg === arg ? { field, value: key } : { field, value }));
}

/** Единственная попытка Close внутреннего сеанса по ключу: `closed` только при подтверждённой квитанции, иначе `unconfirmed`; никогда не бросает. */
export async function closeInternal(deps, key) {
  const { close } = deps.internalOps;
  try {
    const result = await exchange(deps, close, resolveWire(deps, closeFields(deps, key)), 'close', 2);
    // Закрытие подтверждено только корректным пустым ответом: квитанция void и полный разбор (никакого постороннего содержимого и атрибутов).
    return result.node !== undefined && close.inspectReceipt(result.node) === 'confirmed' && close.parseResponse(result.node).evidence === 'empty_receipt' ? 'closed' : 'unconfirmed';
  } catch { return 'unconfirmed'; }
}

/** Поля запроса внутреннего Open: реквизиты из argv и `--domain` (если задан). */
export function openFields(deps) {
  return resolveWire(deps, deps.internalOps.open.buildRequest(deps.domain === undefined ? {} : { domain: deps.domain }));
}

/**
 * Внутренний Open. Возвращает `{key}` либо `{error, cleanup, possible}`: любая неудача — целевой метод не отправляется (`not_sent`); при частичном ответе с однозначным
 * доказательством ключа он возвращается в `cleanup` для единственной попытки Close. `possible` — вход МОГ дойти до службы без явного отказа с её стороны
 * (обрыв, статус, Fault, негодный ответ): сеанс оператора мог открыться; `false` — запрос доказанно не ушёл либо служба явно отказала (`internal_session_denied`).
 */
export async function openInternal(deps, targetOp) {
  const { open } = deps.internalOps;
  const stop = (code, phase = 'open', cleanup, possible = true) => ({ error: failure(code, phase, notSent(targetOp)), cleanup, possible });
  let fields;
  try { fields = openFields(deps); } catch (error) { return { error: classify(error, 'open', notSent(targetOp)), possible: false }; }
  const result = await exchange(deps, open, fields, 'open', 0);
  if (result.error !== undefined) return { error: classify(result.error, 'open', notSent(targetOp)), possible: result.sent };
  if (result.fault) return stop('soap_fault');
  let inspection;
  try { inspection = open.inspectOpen(result.node); } catch { return stop('bad_receipt'); }
  const proof = inspection.keyProof ?? null;
  const key = proof === null ? null : openKeyProof(proof);
  // Целевой метод отправляется только при положительной квитанции, однозначном ключе и пригодном Value; частичный ответ — только очистка по доказательству ключа.
  if (inspection.receipt === 'confirmed' && key !== null && inspection.valueQuality === 'complete') return { key };
  // Очистка (одна попытка Close) — только по достоверному ключу и только если вход не отклонён службой явно; без достоверного ключа — ни метода, ни Close.
  if (inspection.receipt === 'rejected') return stop('internal_session_denied', 'open', undefined, false);
  return stop('bad_receipt', 'open', key ?? undefined);
}
