// Оснастка тестов операторских сеансов (OpenSession, OpenSessionWithInLocale, ContinueSession, CloseSession): исполнитель на НАСТОЯЩИХ модулях ядра с Post-двойником, как `rig` из op-kit.mjs, но с настраиваемыми реквизитами, `--domain`, бюджетами
// (`ref-ttl`, `max-refs`) и режимами выдачи; плюс независимые построители ответов макета для четырёх операций. Построители не импортируют разметку из src/. Службы нет, реальных данных нет.
//   const kit = sessionRig({ replies: [openReply(KEY)] }); const frame = await kit.run(OPEN, {});
import { randomFillSync } from 'node:crypto';
import { CREDENTIALS, NS, xmlReply } from './integ-samples.mjs';
import { fakeFrame, fakePost, monotonicClock } from './contract-doubles.mjs';
import { REGISTRY } from '../../src/registry.mjs';
import { buildInternalOps, WSDL_CODECS } from '../../src/kernel/bootstrap-internal.mjs';
import { createAdmission, resolveBudgets } from '../../src/kernel/limits.mjs';
import { createExecutor } from '../../src/kernel/operation.mjs';
import { createPager } from '../../src/kernel/pagination.mjs';
import { createRefStore } from '../../src/kernel/refs.mjs';
import { createSessionEngine } from '../../src/kernel/session.mjs';

export { CREDENTIALS, NS };
/** Ключи макета: сеанс, корневые GUID (выдаются), ключ отчёта (дочерний ресурс). */
export const SKEYS = Object.freeze({ session: '81818181-8181-4181-8181-818181818181', second: '82828282-8282-4282-8282-828282828282', root: '66666666-6666-4666-8666-666666666666', territory: '77777777-7777-4777-8777-777777777777', report: '93939393-9393-4393-8393-939393939393',
  // Ключи с буквами a–f: регистр GUID реально различается (у ключей выше только цифры, и toUpperCase() ничего не меняет).
  alpha: 'a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d', alphaOwn: 'b2c3d4e5-f6a7-4b8c-9d0e-1f2a3b4c5d6e' });
const tag = (name, text) => `<${name}>${text}</${name}>`;
const wrap = (name, inner) => `<${name}>${inner}</${name}>`;

/** Операция штатного реестра по имени. */
export const opOf = (name) => REGISTRY.find((entry) => entry.name === name).operation;

/** Ответ `OpenSession*`: `Result`, необязательное `ErrorMessage` и значение `Session` (`value: null` — без `Value`). */
export function openReply({ method = 'OpenSession', result = 0, message, key = SKEYS.session, value, version = '1.1' } = {}) {
  const session = value === undefined ? wrap('Value', `${tag('SessionID', key)}${tag('RootOrgUnitID', SKEYS.root)}${tag('RootTerritoryID', SKEYS.territory)}`) : value ?? '';
  return xmlReply(method, wrap(`${method}Result`, `${tag('Result', result)}${message === undefined ? '' : tag('ErrorMessage', message)}${session}`), version);
}
/** Ответ `ContinueSession`: код `xs:int` (или произвольная разметка `raw`). */
export const continueReply = (code, version = '1.1', raw) => xmlReply('ContinueSession', raw ?? tag('ContinueSessionResult', code), version);
/** Ответ `CloseSession`: корректная пустая обёртка; `raw` — иное содержимое. */
export const closeReply = (version = '1.1', raw = '') => xmlReply('CloseSession', raw, version);

/**
 * Исполнитель с Post-двойником. `budgets` — сырые значения (`{'ref-ttl': 2}`); `credentials`/`domain` — как у штатной сборки (`null` — реквизитов нет); `internalSession` — allow|deny.
 * Возвращает { clock, calls, refs, run(op, args), openRef(key) }; `calls` — принятые POST (запрос и параметры).
 */
export function sessionRig({ replies, version = '1.1', credentials = CREDENTIALS, domain, internalSession = 'deny', frameBytes = 200_000, budgets: raw = {}, serviceMessages = 'show', credentialReflection = 'exact', random, maxProtectedKeys, onPost }) {
  const clock = monotonicClock(10_000);
  const budgets = resolveBudgets(raw);
  const now = clock.now;
  const entropy = random ?? ((bytes) => randomFillSync(new Uint8Array(bytes)));
  const posted = replies.map((reply) => ({ status: reply.status ?? 200, contentType: reply.contentType ?? (version === '1.1' ? 'text/xml; charset=utf-8' : 'application/soap+xml; charset=utf-8'), body: new TextEncoder().encode(reply.body) }));
  const double = fakePost({ replies: posted, clock, ...(onPost === undefined ? {} : { onRequest: (request, options) => onPost(clock, request, options) }) });   // onPost — тест управляет часами «во время POST»
  const refs = createRefStore({ maxRefs: budgets['max-refs'], ttlMs: budgets['ref-ttl'] * 1000, now, random: entropy, ...(maxProtectedKeys === undefined ? {} : { maxProtectedKeys }) });
  const pager = createPager({ maxBytes: budgets['snapshot-bytes'], ttlMs: budgets['snapshot-ttl'] * 1000, now, random: entropy });
  const bindingFor = (op) => ({ version, action: op.wsdl.actions[version], requestQName: op.request.name, responseQName: op.response.name });
  const session = createSessionEngine({ post: double.post, codecs: WSDL_CODECS, refs, budgets, credentials, domain, now, bindingFor, internalSession, internalOps: buildInternalOps(REGISTRY) });
  const execute = createExecutor({ session, refs, pager, admission: createAdmission({ budgets, now }), budgets, serviceMessages, credentialReflection, credentials });
  return {
    clock, budgets, calls: double.calls, refs,
    openRef: (key = SKEYS.session) => refs.publish(refs.prepare(refs.reserve('session'), key)),
    reportRef: (parent, key = SKEYS.report) => refs.publish(refs.prepare(refs.reserve('report', refs.resolve(parent, 'session')), key)),
    run: (op, args) => execute(op, args, fakeFrame({ maxBytes: frameBytes })),
  };
}
/** Текст тела i-го POST. */
export const bodyOf = (kit, index = 0) => new TextDecoder().decode(kit.calls[index].request.body);
