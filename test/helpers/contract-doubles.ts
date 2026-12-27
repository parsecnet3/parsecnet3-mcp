// Test kit: двойники общих интерфейсов ядра (contracts/kernel.d.mts) для тестов потребителей: монотонные часы, Post, FrameContext,
// проверка согласованности Request с версией SOAP (обязанность транспортного слоя до POST). Не реализуют ядро: это минимальные образцы форм, по которым
// пишутся тесты операций. Реальных адресов и данных нет.
import type { FrameContext, HttpReply, KernelErrorCode, KernelPhase, Post, Request, SoapVersion } from '../../contracts/kernel.d.mts';
import { KernelError, TransportFailure } from '../../src/kernel/errors.ts';
import { createFrameContext } from '../../src/kernel/shared.ts';

const ENVELOPE_NS: Readonly<Record<SoapVersion, string>> = { '1.1': 'http://schemas.xmlsoap.org/soap/envelope/', '1.2': 'http://www.w3.org/2003/05/soap-envelope' };

/** Монотонные часы (мс): управляемые, без Date.now(). `deadlineMs` — абсолютный момент на ТЕХ ЖЕ часах. */
export function monotonicClock(start = 1000): { now: () => number; advance: (ms: number) => number } {
  let t = start;
  return { now: () => t, advance: (ms: number) => { t += ms; return t; } };
}
export type Clock = ReturnType<typeof monotonicClock>;
/** Второй аргумент `Post`: фаза и абсолютный дедлайн. */
export type PostOptions = Parameters<Post>[1];

const failure = (code: KernelErrorCode, delivery: 'not_sent' | 'possibly_sent', phase: KernelPhase = 'method'): TransportFailure => new TransportFailure({ code, phase, outcome: delivery === 'not_sent' ? 'not_sent' : 'unknown', closeState: 'not_attempted', delivery });

/**
 * Post-двойник: фиксирует запросы и опции, отвечает по очереди. Все отказы — TransportFailure с delivery (не обычный Error):
 * несогласованный запрос и превышение запроса — not_sent (POST не ушёл); дедлайн в прошлом — not_sent; нет ответа — possibly_sent;
 * превышение лимита ответа моделируется ошибкой транспорта, а не усечённым XML.
 */
export function fakePost({ replies, clock, maxRequestBytes = Infinity, maxResponseBytes = Infinity, onRequest }: {
  replies: readonly HttpReply[]; clock?: Clock | undefined; maxRequestBytes?: number; maxResponseBytes?: number; onRequest?: ((request: Request, options: PostOptions) => void) | undefined;
}): { post: Post; calls: { request: Request; options: PostOptions; at: number | undefined }[] } {
  const calls: { request: Request; options: PostOptions; at: number | undefined }[] = [];
  const post: Post = async (request, options) => {
    try { assertRequestConsistent(request); } catch { throw failure('soap_version_mismatch', 'not_sent', options.phase); }
    if (request.body.length > maxRequestBytes) throw failure('soap_request_limit', 'not_sent', options.phase);
    if (clock !== undefined && !(options.deadlineMs > clock.now())) throw failure('transport_timeout', 'not_sent', options.phase);
    calls.push({ request, options, at: clock?.now() });
    onRequest?.(request, options);
    const reply = replies[calls.length - 1];
    if (reply === undefined) throw failure('transport_failed', 'possibly_sent', options.phase);
    if (reply.body.length > maxResponseBytes) throw failure('soap_response_limit', 'possibly_sent', options.phase);
    return reply;
  };
  return { post, calls };
}

/**
 * Согласованность Request с версией (решение 12): 1.1 — text/xml и SOAPAction в кавычках; 1.2 — application/soap+xml с action, без SOAPAction.
 * Тело ДОЛЖНО быть конвертом той же версии: заголовки 1.2 поверх тела 1.1 (и наоборот) несогласованны.
 */
export function assertRequestConsistent(request: Request): void {
  if (!(request.body instanceof Uint8Array)) throw new TypeError('body');
  if (request.version === '1.1') {
    if (!/^text\/xml\b/i.test(request.contentType) || !/^".+"$/.test(request.soapAction)) throw new TypeError('несогласованный запрос SOAP 1.1');
  } else if (request.version === '1.2') {
    if (!/^application\/soap\+xml\b/i.test(request.contentType) || !/;\s*action="[^"]+"/i.test(request.contentType) || request.soapAction !== null) throw new TypeError('несогласованный запрос SOAP 1.2');
  } else throw new TypeError('версия SOAP');
  const head = new TextDecoder('utf-8', { fatal: true }).decode(request.body.subarray(0, 512));
  const ns = /<(?:\w+:)?Envelope\b[^>]*\sxmlns(?::\w+)?="([^"]+)"/.exec(head)?.[1];
  if (ns !== ENVELOPE_NS[request.version]) throw new TypeError('пространство конверта не соответствует версии SOAP');
}

/** Сериализатор кадра: JSON-RPC ответ + LF — один и тот же для actual и для worst-case. */
const frameBytes = (result: unknown, id: number | string): number => Buffer.byteLength(`${JSON.stringify({ jsonrpc: '2.0', id, result })}\n`, 'utf8');
/** Самый тяжёлый допустимый id: 128 символов, каждый экранируется шестью байтами (\\u0001) + две кавычки = 770 байт. */
export const WORST_CASE_ID = '\u0001'.repeat(128);

/** Кадр: `measure` — текущий id + LF и предел; `fits` выводится из measure; `fitsWorstCase` — с id максимального экранирования. */
export function fakeFrame({ maxBytes, id = 7, worstCaseId = WORST_CASE_ID, withSlack = true }: { maxBytes: number; id?: number | string; worstCaseId?: string; withSlack?: boolean }): FrameContext {
  const empty = { content: [], structuredContent: {} };
  return createFrameContext({
    measure: (result) => ({ actual: frameBytes(result, id), max: maxBytes }),
    fitsWorstCase: (result) => frameBytes(result, worstCaseId) <= maxBytes,
    // Необязательный idSlack — разность на пустом результате тем же сериализатором; `withSlack: false` — контекст прежней версии контракта.
    ...(withSlack ? { idSlack: () => frameBytes(empty, worstCaseId) - frameBytes(empty, id) } : {}),
  });
}
export const frameBytesOf = frameBytes;
export { KernelError };
