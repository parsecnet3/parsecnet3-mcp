// Оснастка тестов сеансов редактирования: четыре операции на НАСТОЯЩИХ модулях ядра с Post-двойником (session-kit.ts) и НАСТОЯЩИМ операторским сеансом S0 — `sessionRef` выдаёт сам
// OpenSession (набор операторских сеансов принят), а не тестовый открыватель. Независимые построители ответов макета (не импортируют разметку из src/), синтетические ключи, потребители ключа редактирования для проверки совместимости.
// Службы нет: двойник и синтетические значения; ключи содержат буквы a–f, чтобы регистр GUID реально различался.
import assert from 'node:assert/strict';
import type { Failure, JsonObject, Request, SoapVersion, ToolResult } from '../../contracts/kernel.d.mts';
import { xmlReply } from './integ-samples.ts';
import { SKEYS, openReply, opOf, sessionRig } from './session-kit.ts';
import type { RigOptions, RigReply } from './session-kit.ts';

export { SKEYS, opOf, sessionRig, xmlReply };
const tag = (name: string, text: string | number): string => `<${name}>${text}</${name}>`;
const wrap = (name: string, inner: string): string => `<${name}>${inner}</${name}>`;

/** Две пары: вид сеанса редактирования → операции, префикс ссылки, имена аргументов и полей WSDL. */
export const KINDS = Object.freeze({
  person: Object.freeze({ kind: 'personEdit', open: 'OpenPersonEditingSession', close: 'ClosePersonEditingSession', prefix: 'ped', refArg: 'personEditRef', wireKey: 'personEditSessionID', idArg: 'personID', domain: 'person' }),
  org: Object.freeze({ kind: 'orgUnitEdit', open: 'OpenOrgUnitEditingSession', close: 'CloseOrgUnitEditingSession', prefix: 'oed', refArg: 'orgUnitEditRef', wireKey: 'orgUnitEditSessionID', idArg: 'orgUnitID', domain: 'org-unit' }),
});
export const KIND_LIST = Object.freeze(Object.values(KINDS));
/** Описание вида сеанса редактирования (`KINDS.person` или `KINDS.org`). */
export type EditKind = (typeof KINDS)[keyof typeof KINDS];
/** Ключи сеансов редактирования службы (синтетика, в выдаче быть не должны): первый, второй, третий; идентификаторы объектов — обычные GUID (выдаются/не выдаются как данные запроса, не ключи). */
export const EDIT_KEYS = Object.freeze({ first: 'a3b4c5d6-e7f8-4a9b-8c0d-1e2f3a4b5c6d', second: 'b4c5d6e7-f8a9-4b0c-9d1e-2f3a4b5c6d7e', third: 'c5d6e7f8-a9b0-4c1d-8e2f-3a4b5c6d7e8f' });
export const OBJECT_ID = 'D1E2F3A4-B5C6-4D7E-8F90-A1B2C3D4E5F6';
export const NIL_GUID = '00000000-0000-0000-0000-000000000000';
export const REF_FORM = (prefix: string): RegExp => new RegExp(`^${prefix}_[A-Za-z0-9_-]{20,}$`);

/** Ответ открывателя редактирования: `value: null` — без `Value`; `raw` — произвольное содержимое элемента `…Result`; `whole` — произвольное содержимое обёртки ответа. */
export function openEditReply(method: string, { result = 0, message, value = EDIT_KEYS.first, raw, whole, version = '1.1' }: { result?: number | string; message?: string | undefined; value?: string | null; raw?: string | undefined; whole?: string | undefined; version?: SoapVersion } = {}) {
  const inner = raw ?? `${tag('Result', result)}${message === undefined ? '' : tag('ErrorMessage', message)}${value === null ? '' : tag('Value', value)}`;
  return xmlReply(method, whole ?? wrap(`${method}Result`, inner), version);
}
/** Ответ закрывателя редактирования: корректная пустая обёртка; `raw` — иное содержимое обёртки. */
export const closeEditReply = (method: string, version: SoapVersion = '1.1', raw = '') => xmlReply(method, raw, version);
/** Ответ закрывателя операторского сеанса (для сценариев закрытия родителя). */
export { closeReply as sessionCloseReply } from './session-kit.ts';

/** Реестр-операция по имени штатного реестра. */
export const OPS = Object.freeze({
  openSession: opOf('OpenSession'), closeSession: opOf('CloseSession'), continueSession: opOf('ContinueSession'),
  OpenPersonEditingSession: opOf('OpenPersonEditingSession'), ClosePersonEditingSession: opOf('ClosePersonEditingSession'),
  OpenOrgUnitEditingSession: opOf('OpenOrgUnitEditingSession'), CloseOrgUnitEditingSession: opOf('CloseOrgUnitEditingSession'),
});

/**
 * Мир теста: исполнитель с Post-двойником и НАСТОЯЩИЙ операторский сеанс — первый ответ очереди открывает его через OpenSession (ключ SKEYS.session), далее идут `replies`.
 * Возвращает { kit, sessionRef, open(kind, args?), close(kind, ref), calls }; `open`/`close` вызывают настоящие операции и возвращают кадр результата.
 */
/** Параметры мира теста: версия SOAP, ответы после открытия сеанса, ключ сеанса и прочие параметры исполнителя. */
export type WorldOptions = { version?: SoapVersion; replies?: readonly RigReply[]; sessionKey?: string | undefined } & Omit<RigOptions, 'replies' | 'version'>;

export async function world({ version = '1.1', replies = [], sessionKey, ...rigOptions }: WorldOptions = {}) {
  const kit = sessionRig({ version, replies: [openReply({ version, key: sessionKey }), ...replies], ...rigOptions });
  const frame = await kit.run(OPS.openSession, {});
  assert.equal(frame.isError, undefined, 'настоящий OpenSession');
  // `as`: у успешного OpenSession данные — запись с `Value.sessionRef` (ветвь Failure исключена проверкой isError).
  const sessionRef = (frame.structuredContent as { data: { Value: { sessionRef: string } } }).data.Value.sessionRef;
  return {
    kit, sessionRef,
    open: (def: EditKind, args: JsonObject = {}) => kit.run(OPS[def.open], { sessionRef, [def.idArg]: OBJECT_ID, ...args }),
    close: (def: EditKind, ref: string) => kit.run(OPS[def.close], { [def.refArg]: ref }),
    // `as`: у успешного открытия данные — запись со ссылкой под именем `def.refArg`.
    editRef: async (def: EditKind): Promise<string> => { const frame2 = await kit.run(OPS[def.open], { sessionRef, [def.idArg]: OBJECT_ID }); assert.equal(frame2.isError, undefined, `${def.open}: открытие`); return (frame2.structuredContent as { data: Record<string, string> }).data[def.refArg]!; },
  };
}

/** Тело i-го POST двойника как текст. */
export const bodyAt = (kit: { calls: readonly { request: Request }[] }, index: number): string => new TextDecoder().decode(kit.calls[index]!.request.body);   // `!`: индекс POST задаёт тест
// `as`: ветвь Failure несёт `error`; у прочих ветвей поля нет (чтение необязательное).
export const errorOf = (frame: ToolResult): Failure['error'] | undefined => (frame.structuredContent as Partial<Failure>).error;
/** Исход результата: у ошибки — `error.outcome`, у отказа службы и пропуска результата — `mcp.outcome`. */
// `as`: у ветви без `error` есть `mcp`.
export const outcomeOf = (frame: ToolResult): string | null => (errorOf(frame) ?? (frame.structuredContent as { mcp: { outcome?: string } }).mcp).outcome ?? null;

// ——— потребители ключа редактирования: это НАСТОЯЩИЕ операции записи (`opOf('SavePerson')` и др., см. editing-writes-kit.ts); прежние синтетические потребители удалены ———
/** Ответ потребителя: BaseResult с кодом. */
export const consumerReply = (name: string, { result = 0, message, version = '1.1' }: { result?: number | string; message?: string | undefined; version?: SoapVersion } = {}) => xmlReply(name, wrap(`${name}Result`, `${tag('Result', result)}${message === undefined ? '' : tag('ErrorMessage', message)}`), version);
