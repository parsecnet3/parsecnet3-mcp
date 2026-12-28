// Оснастка тестов операций (внутренний цикл S1): внутрипроцессный запуск ШТАТНОГО bootstrap над ШТАТНЫМ реестром (REGISTRY с операциями) и макетом SOAP на loopback,
// независимые построители ответов макета и ожидаемых тел POST. Построители не импортируют код из src/ (разметка — test/helpers/expected-xml.ts), поэтому ожидание не повторяет
// ошибку реализации. Реальных адресов, реквизитов и данных нет: службы нет, макет слушает только loopback.
// ГРАНИЦА ПРИМЕНИМОСТИ: помощники этого файла (callOnce, s1Replies, s1Posts, withServer, S1_ARGV, GOLDEN_SESSION) описывают ВНУТРЕННИЙ ЦИКЛ S1 — вход, метод, закрытие (три POST) и ключ внутреннего
// сеанса в теле метода. Операции S2 (явная ссылка сеанса и дочерняя ссылка), S3 (ключ редактирования без sessionID), открыватели и закрыватели ими НЕ описываются: их цикл проверяют
// test/helpers/op-cycles.ts (по метаданным декларации: sessionClass, refs, lifecycle) и `rig` (Post-двойник, ссылки публикуются тестом). Класс без сценария — явный провал, а не пропуск.
//   const { run, frame } = await callOnce({ name: 'GetPersonIdentifiers', args: { personID }, contents: wrap('GetPersonIdentifiersResult', ...) });
import assert from 'node:assert/strict';
import { PassThrough } from 'node:stream';
import type { Binding, Json, JsonObject, Operation, RawBudgets, RefStore, Registry, SoapVersion } from '../../contracts/kernel.d.mts';
import { randomFillSync } from 'node:crypto';
import { CREDENTIALS, KEYS, NS, closeReply, openReply, xmlReply } from './integ-samples.ts';
import { request as xmlRequest } from './expected-xml.ts';
import type { FieldEntry } from './expected-xml.ts';
import { HANDSHAKE, runKernel, toolCall } from './integ-run.ts';
import type { FixtureRun, KernelRun, RpcMessage, RpcRequest, RpcResult } from './integ-run.ts';
import type { CycleFrame } from './op-cycles.ts';
import { withSoapFixture } from './soap-fixture.ts';
import type { FixturePost, FixtureReply } from './soap-fixture.ts';
import type { RigReply } from './session-kit.ts';
import { fakeFrame, fakePost, monotonicClock } from './contract-doubles.ts';
import { REGISTRY } from '../../src/registry.ts';
import { bootstrap } from '../../src/kernel/bootstrap.ts';
import { buildInternalOps, WSDL_CODECS } from '../../src/kernel/bootstrap-internal.ts';
import { parseLaunch } from '../../src/kernel/config.ts';
import { readCaFile, readConfigFile } from '../../src/kernel/config-file.ts';
import { launchArgv } from './launch-file.ts';
import { createAdmission, resolveBudgets } from '../../src/kernel/limits.ts';
import { createExecutor } from '../../src/kernel/operation.ts';
import { createPager } from '../../src/kernel/pagination.ts';
import { createRefStore } from '../../src/kernel/refs.ts';
import { createSessionEngine } from '../../src/kernel/session.ts';

export { CREDENTIALS, KEYS, NS, closeReply, openReply, xmlReply, runKernel, toolCall };
export const CATALOG_FLAG = '--catalog=2026.09';
const CRED = [`--username=${CREDENTIALS.username}`, `--password=${CREDENTIALS.password}`];
/** Запуск с внутренним сеансом на loopback-HTTP макете (три POST на вызов S1). */
export const S1_ARGV = Object.freeze([CATALOG_FLAG, '--internal-session=allow', '--allow-insecure-http', ...CRED]);
/** Ключ сеанса из golden-запросов WSDL (`test/fixtures/wsdl-golden-requests.json`): внутренний вход макета выдаёт именно его, и тело метода сравнивается с golden побайтно. */
export const GOLDEN_SESSION = '00000000-0000-4000-8000-000000000001';
/** Ключ сеанса, на который указывает опубликованная тестом ссылка sessionRef (rig): отличен от ключа внутреннего входа макета. */
export const EXPLICIT_SESSION = '22222222-2222-4222-8222-222222222222';
export const XSI = 'xmlns:i="http://www.w3.org/2001/XMLSchema-instance"';

export const tag = (name: string, text: string | number): string => `<${name}>${text}</${name}>`;
export const wrap = (name: string, inner: string): string => `<${name}>${inner}</${name}>`;
export const nilElement = (name: string): string => `<${name} ${XSI} i:nil="true"/>`;
/** Поле записи XML: имя и текст (`undefined` — поле пропущено). */
export type XmlField = readonly [name: string, value: string | number | undefined];
/** Элемент записи с необязательным `xsi:type` (локальное имя типа в пространстве службы) и полями [имя, значение] (undefined — поле пропущено). */
export function recordXml(element: string, fields: readonly XmlField[], type?: string): string {
  const attrs = type === undefined ? '' : ` ${XSI} i:type="${type}"`;
  return `<${element}${attrs}>${fields.filter(([, v]) => v !== undefined).map(([k, v]) => tag(k, v!)).join('')}</${element}>`;
}
/** Поля `Identifier` в порядке цепочки WSDL (BaseIdentifier → Identifier → IdentifierTemp); `extra` — пропуски и подмены по именам. */
export function identifierFields(extra: Readonly<Record<string, string | undefined>> = {}): XmlField[] {
  const base: Record<string, string> = { CODE: 'A1B2C3D4', PERSON_ID: '00000000-0000-4000-8000-0000000000a1', IS_PRIMARY: 'true', ACCGROUP_ID: '00000000-0000-4000-8000-0000000000b1', PRIVILEGE_MASK: '0', IDENTIFTYPE: '1', NAME: 'Карта', VALID_FROM: '2026-01-01T00:00:00', VALID_TO: '2027-01-01T00:00:00' };
  const merged = { ...base, ...extra };
  return ['CODE', 'PERSON_ID', 'IS_PRIMARY', 'ACCGROUP_ID', 'PRIVILEGE_MASK', 'IDENTIFTYPE', 'NAME', 'VALID_FROM', 'VALID_TO'].map((key) => [key, merged[key]]);
}
/** Только поля до `NAME` — запись без временных границ (`Identifier`). */
export const plainIdentifierFields = (extra: Readonly<Record<string, string | undefined>> = {}): XmlField[] => identifierFields(extra).slice(0, 7);
/** Результат `StringResult` по WSDL: Result, ErrorMessage?, Value?. */
export const stringResult = (method: string, { result, message, value }: { result: number | string; message?: string | undefined; value?: string | undefined }): string => wrap(`${method}Result`, tag('Result', result) + (message === undefined ? '' : tag('ErrorMessage', message)) + (value === undefined ? '' : tag('Value', value)));

/** Ответы внутреннего цикла S1: вход, метод, закрытие. */
export const s1Replies = (version: SoapVersion, method: string, contents: string, key: string = KEYS.internal) => [openReply(version, key), xmlReply(method, contents, version), closeReply(version)];
/** Ожидаемые тела трёх POST внутреннего цикла (ключ сеанса — тот же, что отдал макет). */
export function s1Posts(version: SoapVersion, method: string, fields: readonly FieldEntry[], key: string = KEYS.internal): string[] {
  return [
    xmlRequest({ version, method: 'OpenSession', fields: [['userName', CREDENTIALS.username], ['password', CREDENTIALS.password]] }),
    xmlRequest({ version, method, fields: [['sessionID', key], ...fields] }),
    xmlRequest({ version, method: 'CloseSession', fields: [['sessionID', key]] }),
  ];
}
export const bodiesOf = (run: { posts?: readonly { text: string }[] | undefined }): string[] => run.posts!.map((post) => post.text);   // `!`: у запуска с макетом POST есть; иначе TypeError, как и раньше
export const resultOf = (run: { frames: readonly RpcMessage[] }, id = 2): RpcResult | undefined => run.frames.find((frame) => frame.id === id)?.result;
/** Размер кадра ответа (строка JSON-RPC + LF) в байтах — как его измеряет предел `--max-frame-bytes`. */
export function frameBytesOf(run: { stdout: string }, id = 2): number {
  const line = run.stdout.split('\n').find((text) => text.startsWith('{"jsonrpc"') && JSON.parse(text).id === id);
  return Buffer.byteLength(line!, 'utf8') + 1;   // `!`: строка ответа должна быть найдена (иначе исключение, как и раньше)
}

/**
 * Один вызов инструмента через штатный stdio-кадр: `contents` — разметка ответа метода (внутри `<МетодResponse>`); `replies` — полная очередь ответов макета вместо стандартной
 * тройки; `version` — SOAP; `argv` — дополнительные флаги; `messages` — дополнительные сообщения после вызова (например, страницы). Возвращает { run, frame }.
 */
export type CallOnceOptions = {
  name: string; args?: unknown; contents?: string | undefined; replies?: readonly FixtureReply[] | undefined; version?: SoapVersion | undefined; argv?: readonly string[] | undefined; key?: string | undefined; messages?: readonly RpcRequest[] | undefined; responseBudgetTest?: boolean | undefined;
};
export async function callOnce({ name, args = {}, contents = '', replies, version = '1.1', argv = [], key = KEYS.internal, messages = [], responseBudgetTest = false }: CallOnceOptions): Promise<{ run: FixtureRun; frame: CycleFrame | undefined }> {
  const queue = replies ?? s1Replies(version, name, contents, key);
  const run = await runKernel({ argv: [...S1_ARGV, `--allow-rule=name:${name}`, `--soap=${version}`, ...argv], messages: [toolCall(2, name, args), ...messages], fixture: { version, replies: queue }, responseBudgetTest });
  // `as`: `result` ответа `tools/call` по форме — CycleFrame (RpcResult описывает и `tools/list`); кадра нет, если запрос отвергнут ошибкой JSON-RPC до вызова.
  return { run, frame: resultOf(run) as CycleFrame | undefined };
}
/** `callOnce` для сценариев, которые читают кадр результата сразу: без кадра (ошибка JSON-RPC) это явный TypeError. Сценарии, проверяющие отсутствие кадра, берут `callOnce` (в тестах — `callOnce as callOnceRaw`). */
export async function callOnceFrame(options: CallOnceOptions): Promise<{ run: FixtureRun; frame: CycleFrame }> {
  const { run, frame } = await callOnce(options);
  if (frame === undefined) throw new TypeError('callOnceFrame: frame is absent (the request got no tools/call result); use callOnce when the scenario expects no frame');
  return { run, frame };
}

/**
 * Интерактивный сеанс штатного bootstrap на потоках: несколько вызовов подряд (страницы по курсору), ответы макета — одна общая очередь по порядку POST (внутренний цикл S1 — три POST
 * на вызов; страницы из снимка POST не вызывают). `run({ call })`: `call(name, args)` → { result, bytes } (размер кадра ответа вместе с LF). Возвращает { value, code, stderr, posts, counters }.
 */
/** Что видит тело `withServer`: вызов инструмента и полный список инструментов. */
export type ServerApi = {
  call: (name: string, args?: unknown) => Promise<{ result: RpcResult | undefined; error: RpcMessage['error']; bytes: number }>;
  listTools: () => Promise<unknown[]>;
};

export async function withServer<T>({ argv, replies, version = '1.1', timeoutMs = 30_000, registry, responseBudgetTest = false }: {
  argv: readonly string[]; replies: readonly FixtureReply[] | ((post: FixturePost, index: number) => FixtureReply | undefined); version?: SoapVersion; timeoutMs?: number; registry?: Registry | undefined; responseBudgetTest?: boolean;
}, run: (api: ServerApi) => Promise<T>) {
  const { result, posts, counters } = await withSoapFixture({ protocol: 'http', version, replies }, async (fx) => {
    const launch = await parseLaunch(launchArgv([...argv, `--soap=${version}`, `--endpoint=${fx.endpoint}`]).args, {}, readConfigFile, readCaFile);
    const input = new PassThrough(), output = new PassThrough(), diagnostics = new PassThrough();
    const frames: { json: RpcMessage; bytes: number }[] = [], waiters: (() => void)[] = [];
    let buffer = '', stderr = '', nextId = 1;
    output.on('data', (chunk: Buffer) => {
      buffer += chunk.toString('utf8');
      for (let i = buffer.indexOf('\n'); i >= 0; i = buffer.indexOf('\n')) { const line = buffer.slice(0, i); frames.push({ json: JSON.parse(line), bytes: Buffer.byteLength(line, 'utf8') + 1 }); buffer = buffer.slice(i + 1); }
      waiters.splice(0).forEach((wake) => wake());
    });
    diagnostics.on('data', (chunk: Buffer) => { stderr += chunk; });
    const host = { env: {}, input, output, diagnostics, ...(registry === undefined ? {} : { registry }) };
    let exitCode: number | undefined;
    const done = (responseBudgetTest ? bootstrap(launch, host, { preflightToolList: false }) : bootstrap(launch, host)).then((code) => {
      exitCode = code;
      waiters.splice(0).forEach((wake) => wake());
      return code;
    });
    /** Ожидание ответа с ПРЕДЕЛОМ времени: зависший сервер даёт ошибку теста, а не бесконечное ожидание. */
    const answer = async (id: number): Promise<{ json: RpcMessage; bytes: number }> => {
      const deadline = Date.now() + timeoutMs;
      for (;;) {
        const hit = frames.find((frame) => frame.json.id === id);
        if (hit) return hit;
        if (exitCode !== undefined) throw new Error(`withServer: bootstrap завершился с кодом ${exitCode}; ${stderr.trim().replaceAll('\n', ' ')}`);
        if (Date.now() > deadline) throw new Error(`withServer: нет ответа на запрос ${id} за ${timeoutMs} мс`);
        await new Promise<void>((wake) => { waiters.push(wake); setTimeout(wake, 50).unref(); });
      }
    };
    const send = (method: string, params?: unknown) => { nextId += 1; input.write(`${JSON.stringify({ jsonrpc: '2.0', id: nextId, method, ...(params === undefined ? {} : { params }) })}\n`); return answer(nextId); };
    try {
      for (const message of HANDSHAKE) input.write(`${JSON.stringify(message)}\n`);
      await answer(1);
      const call = async (name: string, args: unknown = {}) => { const frame = await send('tools/call', { name, arguments: args }); return { result: frame.json.result, error: frame.json.error, bytes: frame.bytes }; };
      /** Все страницы `tools/list`: дочитывает по `nextCursor` до его отсутствия (предел страниц — защита от зацикливания). */
      const listTools = async () => {
        assert.ok(!responseBudgetTest, 'responseBudgetTest не проверяет tools/list');
        const tools: unknown[] = [];
        let cursor: string | undefined;
        for (let page = 0; page < 64; page += 1) {
          const frame = await send('tools/list', cursor === undefined ? undefined : { cursor });
          assert(frame.json.result?.tools, 'tools/list без списка');
          tools.push(...frame.json.result!.tools!);   // `!`: наличие списка проверено assert выше
          cursor = frame.json.result.nextCursor;
          if (cursor === undefined) return tools;
        }
        throw new Error('withServer: tools/list не закончился за 64 страницы');
      };
      const value = await run({ call, listTools });
      input.end();
      return { value, code: await done, stderr };
    } finally {
      input.end();
      input.destroy();
      output.destroy();
      diagnostics.destroy();
    }
  });
  return { ...result, posts, counters };
}

/**
 * Исполнитель на НАСТОЯЩИХ модулях ядра с Post-двойником (как bootstrap-assembly, без сети): для проверок, которые штатным stdio сегодня недостижимы, — ссылка сеанса `sessionRef`
 * (открыватель сеанса появляется только вместе с операторскими сеансами). `openRef()` публикует ссылку сеанса на синтетический ключ; `run(op, args)` вызывает исполнитель; `calls` — принятые POST.
 */
export function rig({ replies, version = '1.1', internalSession = 'allow', frameBytes = 200_000 }: { replies: readonly RigReply[]; version?: SoapVersion; internalSession?: 'allow' | 'deny'; frameBytes?: number }) {
  const clock = monotonicClock(10_000);
  const budgets = resolveBudgets({});
  const now = clock.now;
  const random = (bytes: number) => randomFillSync(new Uint8Array(bytes));
  const posted = replies.map((reply) => ({ status: reply.status ?? 200, contentType: reply.contentType ?? (version === '1.1' ? 'text/xml; charset=utf-8' : 'application/soap+xml; charset=utf-8'), body: new TextEncoder().encode(reply.body) }));
  const double = fakePost({ replies: posted, clock });
  // `as`: пока refs.ts не типизирован, у выведенного типа нет брендов `Reservation`/`PendingRef`/`PrivateLease`; контракт хранилища — RefStore.
  const refs = createRefStore({ maxRefs: budgets['max-refs'], ttlMs: budgets['ref-ttl'] * 1000, now, random }) as RefStore;
  const pager = createPager({ maxBytes: budgets['snapshot-bytes'], ttlMs: budgets['snapshot-ttl'] * 1000, now, random });
  const bindingFor = (op: Operation): Binding => ({ version, action: op.wsdl.actions[version], requestQName: op.request.name, responseQName: op.response.name });
  const session = createSessionEngine({ post: double.post, codecs: WSDL_CODECS, refs, budgets, credentials: CREDENTIALS, domain: undefined, now, bindingFor, internalSession, internalOps: buildInternalOps(REGISTRY) });
  const execute = createExecutor({ session, refs, pager, admission: createAdmission({ budgets, now }), budgets, serviceMessages: 'show', credentialReflection: 'exact', credentials: CREDENTIALS });
  return {
    clock, budgets, calls: double.calls, refs,
    openRef: (key: string = EXPLICIT_SESSION) => refs.publish(refs.prepare(refs.reserve('session'), key)),
    run: (op: Operation, args: Readonly<JsonObject>) => execute(op, args, fakeFrame({ maxBytes: frameBytes })),
  };
}
