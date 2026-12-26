// Оснастка тестов сеансов редактирования: четыре операции на НАСТОЯЩИХ модулях ядра с Post-двойником (session-kit.mjs) и НАСТОЯЩИМ операторским сеансом S0 — `sessionRef` выдаёт сам
// OpenSession (набор операторских сеансов принят), а не тестовый открыватель. Независимые построители ответов макета (не импортируют разметку из src/), синтетические ключи, потребители ключа редактирования для проверки совместимости.
// Службы нет: двойник и синтетические значения; ключи содержат буквы a–f, чтобы регистр GUID реально различался.
import assert from 'node:assert/strict';
import { xmlReply } from './integ-samples.mjs';
import { SKEYS, openReply, opOf, sessionRig } from './session-kit.mjs';

export { SKEYS, opOf, sessionRig, xmlReply };
const tag = (name, text) => `<${name}>${text}</${name}>`;
const wrap = (name, inner) => `<${name}>${inner}</${name}>`;

/** Две пары: вид сеанса редактирования → операции, префикс ссылки, имена аргументов и полей WSDL. */
export const KINDS = Object.freeze({
  person: Object.freeze({ kind: 'personEdit', open: 'OpenPersonEditingSession', close: 'ClosePersonEditingSession', prefix: 'ped', refArg: 'personEditRef', wireKey: 'personEditSessionID', idArg: 'personID', domain: 'person' }),
  org: Object.freeze({ kind: 'orgUnitEdit', open: 'OpenOrgUnitEditingSession', close: 'CloseOrgUnitEditingSession', prefix: 'oed', refArg: 'orgUnitEditRef', wireKey: 'orgUnitEditSessionID', idArg: 'orgUnitID', domain: 'org-unit' }),
});
export const KIND_LIST = Object.freeze(Object.values(KINDS));
/** Ключи сеансов редактирования службы (синтетика, в выдаче быть не должны): первый, второй, третий; идентификаторы объектов — обычные GUID (выдаются/не выдаются как данные запроса, не ключи). */
export const EDIT_KEYS = Object.freeze({ first: 'a3b4c5d6-e7f8-4a9b-8c0d-1e2f3a4b5c6d', second: 'b4c5d6e7-f8a9-4b0c-9d1e-2f3a4b5c6d7e', third: 'c5d6e7f8-a9b0-4c1d-8e2f-3a4b5c6d7e8f' });
export const OBJECT_ID = 'D1E2F3A4-B5C6-4D7E-8F90-A1B2C3D4E5F6';
export const NIL_GUID = '00000000-0000-0000-0000-000000000000';
export const REF_FORM = (prefix) => new RegExp(`^${prefix}_[A-Za-z0-9_-]{20,}$`);

/** Ответ открывателя редактирования: `value: null` — без `Value`; `raw` — произвольное содержимое элемента `…Result`; `whole` — произвольное содержимое обёртки ответа. */
export function openEditReply(method, { result = 0, message, value = EDIT_KEYS.first, raw, whole, version = '1.1' } = {}) {
  const inner = raw ?? `${tag('Result', result)}${message === undefined ? '' : tag('ErrorMessage', message)}${value === null ? '' : tag('Value', value)}`;
  return xmlReply(method, whole ?? wrap(`${method}Result`, inner), version);
}
/** Ответ закрывателя редактирования: корректная пустая обёртка; `raw` — иное содержимое обёртки. */
export const closeEditReply = (method, version = '1.1', raw = '') => xmlReply(method, raw, version);
/** Ответ закрывателя операторского сеанса (для сценариев закрытия родителя). */
export { closeReply as sessionCloseReply } from './session-kit.mjs';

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
export async function world({ version = '1.1', replies = [], sessionKey, ...rigOptions } = {}) {
  const kit = sessionRig({ version, replies: [openReply({ version, key: sessionKey }), ...replies], ...rigOptions });
  const frame = await kit.run(OPS.openSession, {});
  assert.equal(frame.isError, undefined, 'настоящий OpenSession');
  const sessionRef = frame.structuredContent.data.Value.sessionRef;
  return {
    kit, sessionRef,
    open: (def, args = {}) => kit.run(OPS[def.open], { sessionRef, [def.idArg]: OBJECT_ID, ...args }),
    close: (def, ref) => kit.run(OPS[def.close], { [def.refArg]: ref }),
    editRef: async (def) => { const frame2 = await kit.run(OPS[def.open], { sessionRef, [def.idArg]: OBJECT_ID }); assert.equal(frame2.isError, undefined, `${def.open}: открытие`); return frame2.structuredContent.data[def.refArg]; },
  };
}

/** Тело i-го POST двойника как текст. */
export const bodyAt = (kit, index) => new TextDecoder().decode(kit.calls[index].request.body);
export const errorOf = (frame) => frame.structuredContent.error;
/** Исход результата: у ошибки — `error.outcome`, у отказа службы и пропуска результата — `mcp.outcome`. */
export const outcomeOf = (frame) => (errorOf(frame) ?? frame.structuredContent.mcp).outcome ?? null;

// ——— потребители ключа редактирования: это НАСТОЯЩИЕ операции записи (`opOf('SavePerson')` и др., см. editing-writes-kit.mjs); прежние синтетические потребители удалены ———
/** Ответ потребителя: BaseResult с кодом. */
export const consumerReply = (name, { result = 0, message, version = '1.1' } = {}) => xmlReply(name, wrap(`${name}Result`, `${tag('Result', result)}${message === undefined ? '' : tag('ErrorMessage', message)}`), version);
