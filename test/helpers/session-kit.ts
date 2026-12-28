// Оснастка тестов операторских сеансов (OpenSession, OpenSessionWithInLocale, ContinueSession, CloseSession): исполнитель на НАСТОЯЩИХ модулях ядра с Post-двойником, как `rig` из op-kit.ts, но с настраиваемыми реквизитами, `--domain`, бюджетами
// (`ref-ttl`, `max-refs`) и режимами выдачи; плюс независимые построители ответов макета для четырёх операций. Построители не импортируют разметку из src/. Службы нет, реальных данных нет.
//   const kit = sessionRig({ replies: [openReply(KEY)] }); const frame = await kit.run(OPEN, {});
import { randomFillSync } from 'node:crypto';
import type { Credentials, Operation, RawBudgets, RefStore, Request, SoapVersion, JsonObject, Binding } from '../../contracts/kernel.d.mts';
import { CREDENTIALS, NS, xmlReply } from './integ-samples.ts';
import { fakeFrame, fakePost, monotonicClock } from './contract-doubles.ts';
import type { Clock, PostOptions } from './contract-doubles.ts';
import { REGISTRY } from '../../src/registry.ts';
import { buildInternalOps, WSDL_CODECS } from '../../src/kernel/bootstrap-internal.ts';
import { createAdmission, resolveBudgets } from '../../src/kernel/limits.ts';
import { createExecutor } from '../../src/kernel/operation.ts';
import { createPager } from '../../src/kernel/pagination.ts';
import { createRefStore } from '../../src/kernel/refs.ts';
import { createSessionEngine } from '../../src/kernel/session.ts';

export { CREDENTIALS, NS };
/** Ключи макета: сеанс, корневые GUID (выдаются), ключ отчёта (дочерний ресурс). */
export const SKEYS = Object.freeze({ session: '81818181-8181-4181-8181-818181818181', second: '82828282-8282-4282-8282-828282828282', root: '66666666-6666-4666-8666-666666666666', territory: '77777777-7777-4777-8777-777777777777', report: '93939393-9393-4393-8393-939393939393',
  // Ключи с буквами a–f: регистр GUID реально различается (у ключей выше только цифры, и toUpperCase() ничего не меняет).
  alpha: 'a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d', alphaOwn: 'b2c3d4e5-f6a7-4b8c-9d0e-1f2a3b4c5d6e' });
const tag = (name: string, text: string | number): string => `<${name}>${text}</${name}>`;
const wrap = (name: string, inner: string): string => `<${name}>${inner}</${name}>`;

/** Операция штатного реестра по имени. */
export const opOf = (name: string): Operation => REGISTRY.find((entry) => entry.name === name)!.operation!;   // `!`: штатный реестр содержит операцию

/** Ответ `OpenSession*`: `Result`, необязательное `ErrorMessage` и значение `Session` (`value: null` — без `Value`). */
export function openReply({ method = 'OpenSession', result = 0, message, key = SKEYS.session, value, version = '1.1' }: { method?: string; result?: number | string; message?: string | undefined; key?: string | undefined; value?: string | null | undefined; version?: SoapVersion } = {}) {
  const session = value === undefined ? wrap('Value', `${tag('SessionID', key)}${tag('RootOrgUnitID', SKEYS.root)}${tag('RootTerritoryID', SKEYS.territory)}`) : value ?? '';
  return xmlReply(method, wrap(`${method}Result`, `${tag('Result', result)}${message === undefined ? '' : tag('ErrorMessage', message)}${session}`), version);
}
/** Ответ `ContinueSession`: код `xs:int` (или произвольная разметка `raw`). */
type ContinueReply = {
  (code: number | string, version?: SoapVersion, raw?: string): ReturnType<typeof xmlReply>;
  (code: undefined, version: SoapVersion, raw: string): ReturnType<typeof xmlReply>;   // с `raw` код не читается: тесты передают разметку целиком
};
export const continueReply: ContinueReply = (code: number | string | undefined, version: SoapVersion = '1.1', raw?: string) => xmlReply('ContinueSession', raw ?? tag('ContinueSessionResult', code!), version);   // `!`: без `raw` код задан (перегрузка выше)
/** Ответ `CloseSession`: корректная пустая обёртка; `raw` — иное содержимое. */
export const closeReply = (version: SoapVersion = '1.1', raw = '') => xmlReply('CloseSession', raw, version);

/**
 * Исполнитель с Post-двойником. `budgets` — сырые значения (`{'ref-ttl': 2}`); `credentials`/`domain` — как у штатной сборки (`null` — реквизитов нет); `internalSession` — allow|deny.
 * Возвращает { clock, calls, refs, run(op, args), openRef(key) }; `calls` — принятые POST (запрос и параметры).
 */
/** Ответ макета для `sessionRig`: статус и тип содержимого по умолчанию заданы версией SOAP. */
export type RigReply = { status?: number | undefined; contentType?: string | undefined; body: string };
export type RigOptions = {
  replies: readonly RigReply[]; version?: SoapVersion; credentials?: Credentials | typeof CREDENTIALS; domain?: string | undefined; internalSession?: 'allow' | 'deny'; frameBytes?: number; budgets?: RawBudgets;
  serviceMessages?: 'show' | 'hide'; credentialReflection?: 'exact' | 'substring' | 'off'; random?: ((bytes: number) => Uint8Array) | undefined; maxProtectedKeys?: number | undefined;
  onPost?: ((clock: Clock, request: Request, options: PostOptions) => void) | undefined;
};

export function sessionRig({ replies, version = '1.1', credentials = CREDENTIALS, domain, internalSession = 'deny', frameBytes = 200_000, budgets: raw = {}, serviceMessages = 'show', credentialReflection = 'exact', random, maxProtectedKeys, onPost }: RigOptions) {
  const clock = monotonicClock(10_000);
  const budgets = resolveBudgets(raw);
  const now = clock.now;
  const entropy = random ?? ((bytes: number) => randomFillSync(new Uint8Array(bytes)));
  const posted = replies.map((reply) => ({ status: reply.status ?? 200, contentType: reply.contentType ?? (version === '1.1' ? 'text/xml; charset=utf-8' : 'application/soap+xml; charset=utf-8'), body: new TextEncoder().encode(reply.body) }));
  const double = fakePost({ replies: posted, clock, ...(onPost === undefined ? {} : { onRequest: (request, options) => onPost(clock, request, options) }) });   // onPost — тест управляет часами «во время POST»
  // `as`: пока refs.ts не типизирован, у выведенного типа нет брендов `Reservation`/`PendingRef`/`PrivateLease`; контракт хранилища — RefStore.
  const refs = createRefStore({ maxRefs: budgets['max-refs'], ttlMs: budgets['ref-ttl'] * 1000, now, random: entropy, ...(maxProtectedKeys === undefined ? {} : { maxProtectedKeys }) }) as RefStore;
  const pager = createPager({ maxBytes: budgets['snapshot-bytes'], ttlMs: budgets['snapshot-ttl'] * 1000, now, random: entropy });
  const bindingFor = (op: Operation): Binding => ({ version, action: op.wsdl.actions[version], requestQName: op.request.name, responseQName: op.response.name });
  const session = createSessionEngine({ post: double.post, codecs: WSDL_CODECS, refs, budgets, credentials, domain, now, bindingFor, internalSession, internalOps: buildInternalOps(REGISTRY) });
  const execute = createExecutor({ session, refs, pager, admission: createAdmission({ budgets, now }), budgets, serviceMessages, credentialReflection, credentials });
  return {
    clock, budgets, calls: double.calls, refs,
    openRef: (key: string = SKEYS.session) => refs.publish(refs.prepare(refs.reserve('session'), key)),
    reportRef: (parent: string, key: string = SKEYS.report) => refs.publish(refs.prepare(refs.reserve('report', refs.resolve(parent, 'session')), key)),
    run: (op: Operation, args: Readonly<JsonObject>) => execute(op, args, fakeFrame({ maxBytes: frameBytes })),
  };
}
/** Текст тела i-го POST. */
export const bodyOf = (kit: Pick<ReturnType<typeof sessionRig>, 'calls'>, index = 0): string => new TextDecoder().decode(kit.calls[index]!.request.body);   // `!`: индекс POST задаёт тест
