// Оснастка тестов квитанции у двух операций license-register (LicenseRegisterServer, LicenseRegisterFeatureObject; S1, security_write; componentKey — обычный аргумент, проектное решение): синтетические маркеры, независимые
// построители ответов макета и внутрипроцессный движок на НАСТОЯЩИХ модулях ядра с подставным Post (как rig из op-kit.ts, но Post задаёт тест — например, обычный Error без квитанции).
// Экспорты: LICENSE_REGISTER_OPS, KEY, LONG, SHORT, receiptXml, callLicenseRegister, callLicenseRegisterRaw, methodPosts, assertForms, leakForms, unifyNewlines, assertClean, licenseRegisterEngine.
// Потребляет: op-kit.ts (callOnceFrame, CREDENTIALS, NS, wrap, tag, xmlReply, openReply, closeReply, XSI), expected-xml.ts (escapeText), contract-doubles.ts (fakeFrame, monotonicClock),
// настоящие src/registry.ts, src/kernel/{session,operation,limits,refs,pagination,bootstrap-internal}.ts. Код src/ не копируется: ожидаемая разметка строится независимо. Службы нет, значения синтетические.
import assert from 'node:assert/strict';
import { randomFillSync } from 'node:crypto';
import type { Binding, JsonObject, Operation, RefStore, Request, SoapVersion, ToolResult } from '../../contracts/kernel.d.mts';
import { CREDENTIALS, XSI, bodiesOf, callOnce, callOnceFrame, closeReply, openReply, tag, xmlReply } from './op-kit.ts';
import type { CallOnceOptions } from './op-kit.ts';
import { escapeText } from './expected-xml.ts';
import type { FieldEntry } from './expected-xml.ts';
import { fakeFrame, monotonicClock } from './contract-doubles.ts';
import type { PostOptions } from './contract-doubles.ts';
import type { FixtureReply } from './soap-fixture.ts';
import type { RigReply } from './session-kit.ts';
import { REGISTRY } from '../../src/registry.ts';
import { buildInternalOps, WSDL_CODECS } from '../../src/kernel/bootstrap-internal.ts';
import { createAdmission, resolveBudgets } from '../../src/kernel/limits.ts';
import { createExecutor } from '../../src/kernel/operation.ts';
import { createPager } from '../../src/kernel/pagination.ts';
import { createRefStore } from '../../src/kernel/refs.ts';
import { createSessionEngine } from '../../src/kernel/session.ts';

const XS = 'http://www.w3.org/2001/XMLSchema';
/** Ключ внутреннего сеанса макета (буквы a–f: верхний и нижний регистр различаются). */
export const KEY = 'abcdef12-abcd-4abc-8abc-abcdef123456';
/** 8 кодовых точек (🐚 — одна точка, две единицы UTF-16) и 14 байт: порог «вхождение» у ядра. */
export const LONG = '🐚Жb7e4Qx';
/** 7 кодовых точек (8 единиц UTF-16): ниже порога — сравнение только целиком. */
export const SHORT = '🐚Жb7e4Q';
const G = (n: number): string => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

/** Два имени license-register: аргументы вызова (componentKey задаёт тест) и поля запроса после sessionID — в порядке WSDL. */
export type LicenseOp = { readonly name: string; readonly args: (componentKey?: string | undefined) => JsonObject; readonly fields: (componentKey?: string | undefined) => FieldEntry[] };
export const LICENSE_REGISTER_OPS: readonly LicenseOp[] = Object.freeze([
  Object.freeze({ name: 'LicenseRegisterServer', args: (componentKey?: string) => ({ ...(componentKey === undefined ? {} : { componentKey }), serverID: 'SYNTH-SRV', serverAddress: 'synthetic.invalid:1' }),
    fields: (componentKey?: string): FieldEntry[] => [...(componentKey === undefined ? [] : [['componentKey', componentKey] as const]), ['serverID', 'SYNTH-SRV'], ['serverAddress', 'synthetic.invalid:1']] }),
  Object.freeze({ name: 'LicenseRegisterFeatureObject', args: (componentKey?: string) => ({ ...(componentKey === undefined ? {} : { componentKey }), serverID: 'SYNTH-SRV', featureID: G(0xf1) }),
    fields: (componentKey?: string): FieldEntry[] => [...(componentKey === undefined ? [] : [['componentKey', componentKey] as const]), ['serverID', 'SYNTH-SRV'], ['featureID', G(0xf1)]] }),
]);

/**
 * Разметка результата метода: `type` — производный тип (`StringResult`/`ObjectResult`, xsi:type в пространстве службы), `value` — Value (для ObjectResult — xs:string),
 * `message` — ErrorMessage; undefined — элемента нет. Порядок полей WSDL: Result, ErrorMessage, Value. Текст экранируется (CR как &#13;), чтобы он дошёл без нормализации.
 */
export function receiptXml(name: string, { result, message, type, value }: { result?: number | string | undefined; message?: string | undefined; type?: string | undefined; value?: string | undefined } = {}) {
  const attrs = type === undefined ? '' : ` ${XSI} xmlns:x="${XS}" i:type="${type}"`;
  const valueAttr = type === 'ObjectResult' ? ' i:type="x:string"' : '';
  const inner = `${tag('Result', result!)}${message === undefined ? '' : tag('ErrorMessage', escapeText(message))}${value === undefined ? '' : `<Value${valueAttr}>${escapeText(value)}</Value>`}`;
  return `<${name}Result${attrs}>${inner}</${name}Result>`;
}

/** Один вызов операции license-register через штатный bootstrap и loopback-макет: `componentKey` (по умолчанию LONG; undefined в `args` — пропуск), `contents` — ответ метода. */
export function callLicenseRegister(op: LicenseOp, options: LicenseCallOptions = {}) {
  return callOnceFrame(licenseCallOptions(op, options));
}
/** То же, но без кадра результата инструмента (`frame` может быть undefined): для сценариев, где запуск или запрос отвергается до результата. */
export function callLicenseRegisterRaw(op: LicenseOp, options: LicenseCallOptions = {}) {
  return callOnce(licenseCallOptions(op, options));
}
type LicenseCallOptions = { version?: SoapVersion; componentKey?: string | undefined; args?: unknown; contents?: string | undefined; argv?: readonly string[]; replies?: readonly FixtureReply[] | undefined; responseBudgetTest?: boolean };
const licenseCallOptions = (op: LicenseOp, { version = '1.1', componentKey = LONG, args, contents, argv = [], replies, responseBudgetTest = false }: LicenseCallOptions): CallOnceOptions => ({ name: op.name, args: args ?? op.args(componentKey), version, contents, argv, key: KEY, responseBudgetTest, ...(replies === undefined ? {} : { replies }) });
/** Тела POST целевого метода (вход и закрытие внутреннего цикла отсеяны по имени метода). */
export const methodPosts = (run: Parameters<typeof bodiesOf>[0], name: string): string[] => bodiesOf(run).filter((body) => body.includes(`<${name} xmlns=`));

/** Обе формы результата инструмента совпадают: ровно один text, JSON равен structuredContent. */
export function assertForms(frame: ToolResult, where = ''): void {
  assert.deepEqual(frame.content.map(({ type }) => type), ['text'], `${where}: одна текстовая форма`);
  assert.deepEqual(JSON.parse(frame.content[0].text), frame.structuredContent, `${where}: формы совпадают`);
}

/**
 * Перенос строки в любом виде: сырые CRLF/CR, JSON-экранирование (`\r\n`, `\r` двумя символами) и XML-ссылка на CR (`&#13;`, `&#xD;`, затем возможный LF). Сырые и XML-формы
 * сводятся к LF, JSON-формы — к JSON-записи LF (`\n` двумя символами): тогда «два переноса, записанных по-разному» дают одну строку.
 */
const NEWLINE = /\r\n?|\\r(?:\\n)?|&#(?:13|[xX][dD]);\n?/g;
/** Нормализация текста до сравнения: все виды переноса сведены к LF (в своём представлении). Применяется и к маркеру, и к проверяемому тексту. */
export const unifyNewlines = (text: string): string => text.replace(NEWLINE, (match) => (match.startsWith('\\') ? '\\n' : '\n'));
/**
 * Формы маркера для поиска в НОРМАЛИЗОВАННОМ тексте (`unifyNewlines`): маркер нормализуется так же, затем берутся нижний и верхний регистр и для каждого — сырой вид,
 * JSON-представление (без кавычек) и XML-экранирование. Пустой маркер форм не имеет: пустая строка входит в любой текст.
 */
export function leakForms(marker: string): string[] {
  if (marker === '') return [];
  const lf = unifyNewlines(marker);
  const cased = [lf, lf.toLowerCase(), lf.toUpperCase()];
  return [...new Set(cased.flatMap((form) => [form, JSON.stringify(form).slice(1, -1), escapeText(form)]).map(unifyNewlines))];
}
/** Каналы вывода кадра в «сыром» виде (не JSON): тексты предупреждений и ошибки, формы content — там CR/LF стоят не экранированными. */
/** Кадр результата в той части, которую читает сбор «сырых» текстов. */
export type ReceiptFrame = {
  readonly content: readonly { readonly text?: unknown }[];
  readonly structuredContent?: { readonly mcp?: { readonly warnings?: readonly { readonly message?: unknown }[] | undefined } | undefined; readonly error?: { readonly message?: unknown } | undefined } | undefined;
};
const frameTexts = (frame: ReceiptFrame): string[] => {
  const mcp = frame.structuredContent?.mcp;
  return [...(mcp?.warnings ?? []).map(({ message }) => String(message)), String(frame.structuredContent?.error?.message ?? ''), ...frame.content.map(({ text }) => String(text))];
};
/** Маркеры отсутствуют в stdout, stderr, кадре результата целиком (JSON) и в тексте предупреждений/ошибки кадра (сырой вид); сравниваются нормализованные формы маркера и нормализованный текст. */
export function assertClean(run: { stdout: string; stderr: string }, markers: readonly string[], where: string, frame?: ReceiptFrame | undefined): void {
  const streams: (readonly [string, string])[] = [['stdout', run.stdout], ['stderr', run.stderr], ...(frame === undefined ? [] : [['кадр', JSON.stringify(frame)] as const, ['текст предупреждения/ошибки', frameTexts(frame).join('\n')] as const])];
  for (const marker of markers) for (const [stream, text] of streams) {
    const unified = unifyNewlines(text);
    for (const form of leakForms(marker)) assert.ok(!unified.includes(form), `${where}: ${stream} содержит маркер (${[...marker].length} кодовых точек)`);
  }
}

/**
 * Исполнитель на настоящих модулях ядра с Post, который задаёт тест: `post(request, options, n)` — n-й POST (с 1); возвращает { status?, contentType?, body: строка } либо бросает.
 * `calls` — принятые POST (в том числе упавшие); `run(op, args)` — вызов исполнителя; `openRef()` — ссылка сеанса sessionRef на синтетический ключ.
 */
/** Параметры исполнителя: Post задаёт тест (n — номер POST с 1). */
export type EngineOptions = {
  post: (request: Request, options: PostOptions, n: number) => RigReply | Promise<RigReply>; version?: SoapVersion; internalSession?: 'allow' | 'deny'; serviceMessages?: 'show' | 'hide'; credentialReflection?: 'exact' | 'substring' | 'off';
};

export function licenseRegisterEngine({ post, version = '1.1', internalSession = 'allow', serviceMessages = 'show', credentialReflection = 'exact' }: EngineOptions) {
  const clock = monotonicClock(10_000);
  const budgets = resolveBudgets({});
  const now = clock.now;
  const random = (bytes: number) => randomFillSync(new Uint8Array(bytes));
  const calls: { request: Request; options: PostOptions }[] = [];
  const type = version === '1.1' ? 'text/xml; charset=utf-8' : 'application/soap+xml; charset=utf-8';
  const wired = async (request: Request, options: PostOptions) => {
    calls.push({ request, options });
    const reply = await post(request, options, calls.length);
    return { status: reply.status ?? 200, contentType: reply.contentType ?? type, body: new TextEncoder().encode(reply.body) };
  };
  // `as`: пока refs.ts не типизирован, у выведенного типа нет брендов `Reservation`/`PendingRef`/`PrivateLease`; контракт хранилища — RefStore.
  const refs = createRefStore({ maxRefs: budgets['max-refs'], ttlMs: budgets['ref-ttl'] * 1000, now, random }) as RefStore;
  const pager = createPager({ maxBytes: budgets['snapshot-bytes'], ttlMs: budgets['snapshot-ttl'] * 1000, now, random });
  const bindingFor = (op: Operation): Binding => ({ version, action: op.wsdl.actions[version], requestQName: op.request.name, responseQName: op.response.name });
  const session = createSessionEngine({ post: wired, codecs: WSDL_CODECS, refs, budgets, credentials: CREDENTIALS, domain: undefined, now, bindingFor, internalSession, internalOps: buildInternalOps(REGISTRY) });
  const execute = createExecutor({ session, refs, pager, admission: createAdmission({ budgets, now }), budgets, serviceMessages, credentialReflection, credentials: CREDENTIALS });
  return { calls, refs, openRef: (key: string = KEY) => refs.publish(refs.prepare(refs.reserve('session'), key)), run: (op: Operation, args: Readonly<JsonObject>) => execute(op, args, fakeFrame({ maxBytes: 200_000 })) };
}
export { closeReply, openReply, xmlReply };
