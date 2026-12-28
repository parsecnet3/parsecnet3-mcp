// createTransport — POST по HTTP/HTTPS на тестовом двойнике службы (withSoapFixture), политика HTTP, заголовки, дедлайны (в том числе ответ порциями), пределы, Fault, доставка (delivery).
// Адрес двойника — loopback; реальных адресов нет. HTTPS: одноразовый сертификат с SAN IP, доверие в процессе — только опцией `ca` двойника httpsRequest;
// настоящий NODE_EXTRA_CA_CERTS и отрицательное доверие проверяет acceptance/kernel-process-boundary.test.ts в отдельном процессе.
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { readFile } from 'node:fs/promises';
import type { IncomingMessage } from 'node:http';
import https from 'node:https';
import test from 'node:test';
import type { TestContext } from 'node:test';
import type { HttpReply, LimitInfo, Post, Request, TransportConfig, TransportDoubles } from '../contracts/kernel.d.mts';
import { KernelError, TransportFailure } from '../src/kernel/errors.ts';
import { createTransport } from '../src/kernel/transport.ts';
import { NS, fault, request as soapRequest, response as soapResponse } from './helpers/expected-xml.ts';
import { FixtureUnavailableError, withSoapFixture } from './helpers/soap-fixture.ts';
import type { FixtureCounters, FixturePost, SoapFixture } from './helpers/soap-fixture.ts';

type HttpRequestDouble = NonNullable<TransportDoubles['httpRequest']>;
type HttpsRequestDouble = NonNullable<TransportDoubles['httpsRequest']>;
type PostOptions = Parameters<Post>[1];
type Limited = TransportFailure & { readonly limit: LimitInfo };
type Fixture<T> = { result: T; posts: [FixturePost, ...FixturePost[]]; counters: FixtureCounters };
type TrickleState = { emitted: number; ended: boolean; destroyed: boolean };
type Seen = Omit<https.RequestOptions, 'agent'> & { agent: https.Agent };

const MiB = 1024 * 1024;
const budgets = (over: Partial<TransportConfig['budgets']> = {}): TransportConfig['budgets'] => ({ 'max-soap-request': 4 * MiB, 'max-soap-response': 8 * MiB, 'timeout-ms': [15000, 60000, 10000], ...over });
// `as`: тесты нарочно собирают и недопустимые конфигурации (адрес не строка, версия 2.0, нет бюджетов): поля `over` и `endpoint` не проверяются типом.
const cfg = (endpoint: unknown, over: Record<string, unknown> = {}) => ({ endpoint, soap: '1.1', 'allow-insecure-http': false, 'allow-remote-http': false, budgets: budgets(), ...over }) as TransportConfig;
const httpCfg = (fx: SoapFixture, over: Record<string, unknown> = {}) => cfg(fx.endpoint, { 'allow-insecure-http': true, ...over });
const bytes = (text: string) => new Uint8Array(Buffer.from(text, 'utf8'));
const req11 = (method = 'GetVersion'): Request => ({ version: '1.1', contentType: 'text/xml; charset=utf-8', soapAction: `"${NS}/${method}"`, body: bytes(soapRequest({ version: '1.1', method })) });
const req12 = (method = 'GetVersion'): Request => ({ version: '1.2', contentType: `application/soap+xml; charset=utf-8; action="${NS}/${method}"`, soapAction: null, body: bytes(soapRequest({ version: '1.2', method })) });
const ok11 = (method = 'GetVersion') => soapResponse({ version: '1.1', method, contents: '<GetVersionResult>1.2.3</GetVersionResult>' });
// Срок здесь — только верхний предел, а не предмет проверки: запас в десятки секунд, чтобы пауза загруженного раннера не превращала успех в таймаут.
// Сами таймауты проверяют тесты ниже: на двойнике с фиксированными часами или на loopback с запасом на соединение.
const soon = (ms = 30_000): { phase: 'method'; deadlineMs: number } => ({ phase: 'method', deadlineMs: performance.now() + ms });
const expectFailure = (promise: Promise<unknown>, code: string, delivery: 'not_sent' | 'possibly_sent', phase = 'method') => assert.rejects(promise, (error) => {
  assert.ok(error instanceof TransportFailure && error instanceof KernelError, 'TransportFailure');
  assert.deepEqual([error.code, error.delivery, error.phase, error.closeState], [code, delivery, phase, 'not_attempted'], `${error.code}/${error.delivery}`);
  assert.equal(error.outcome, delivery === 'not_sent' ? 'not_sent' : 'unknown');
  assert.doesNotMatch(`${error.message} ${JSON.stringify({ ...error })}`, /127\.0\.0\.1|localhost|:\d{4,5}|SYNTHETIC/i, 'в ошибке нет адреса и текста службы');
  return true;
});
async function tlsOrSkip(t: TestContext, body: () => Promise<void>) {
  try { return await body(); } catch (error) { if (error instanceof FixtureUnavailableError) { t.skip(error.message); return undefined; } throw error; }
}

test('HTTP loopback: ровно один POST; точные заголовки; один Content-Type; без Cookie/Authorization/Proxy/сжатия; тело побайтно; ответ со статусом и телом', async () => {
  const body = ok11();
  const { result, posts, counters } = await withSoapFixture({ protocol: 'http', replies: [{ body, headers: { 'Set-Cookie': 'a=b' } }, body] }, async (fx) => {
    const post = createTransport(httpCfg(fx));
    const first = await post(req11(), soon());
    const second = await post(req11(), { phase: 'open', deadlineMs: performance.now() + 30_000 });
    return { first, second };
  });
  assert.deepEqual([result.first.status, result.first.contentType, Buffer.from(result.first.body).toString('utf8')], [200, 'text/xml; charset=utf-8', body]);
  assert.deepEqual(result.second.status, 200);
  assert.deepEqual(counters, { tcp: 2, tls: 0, posts: 2, unexpected: 0, oversize: 0 }, 'каждый вызов — своё соединение, без повторов и keep-alive');
  for (const post of posts) {
    assert.equal(post.method, 'POST');
    assert.equal(post.url, '/IntegrationService.asmx');
    assert.ok(post.body.equals(Buffer.from(soapRequest({ method: 'GetVersion' }), 'utf8')), 'тело — побайтно');
    const names = post.rawHeaders.filter((_, i) => i % 2 === 0).map((name) => name.toLowerCase());
    assert.equal(names.filter((name) => name === 'content-type').length, 1, 'ровно один Content-Type');
    assert.equal(post.headers['content-type'], 'text/xml; charset=utf-8');
    assert.equal(post.headers.soapaction, `"${NS}/GetVersion"`);
    assert.equal(post.headers['content-length'], String(post.body.length));
    assert.equal(post.headers['accept-encoding'], 'identity');
    assert.equal(post.headers.connection, 'close');
    assert.equal(post.headers.accept, 'text/xml');
    for (const forbidden of ['cookie', 'authorization', 'proxy-authorization', 'proxy-connection', 'x-forwarded-for', 'referer']) assert.equal(forbidden in post.headers, false, forbidden);
    assert.deepEqual([...new Set(names)].sort(), ['accept', 'accept-encoding', 'connection', 'content-length', 'content-type', 'host', 'soapaction', 'user-agent'], 'множество заголовков ограничено');
  }
});

test('SOAP 1.2: application/soap+xml с action, отдельного SOAPAction нет; версия фиксирована конфигурацией — чужая версия отвергается до POST', async () => {
  const reply = { body: soapResponse({ version: '1.2', method: 'GetVersion' }), contentType: 'application/soap+xml; charset=utf-8' };
  const { result, posts, counters } = await withSoapFixture({ protocol: 'http', version: '1.2', replies: [reply] }, async (fx) => {
    const post = createTransport(httpCfg(fx, { soap: '1.2' }));
    const answer = await post(req12(), soon());
    await expectFailure(post(req11(), soon()), 'soap_version_mismatch', 'not_sent');
    return answer;
  }) as Fixture<HttpReply>;   // `as`: двойник принял ровно один POST (проверяет утверждение ниже), `posts[0]` есть
  assert.equal(result.contentType, 'application/soap+xml; charset=utf-8');
  assert.equal(posts.length, 1);
  assert.equal(posts[0].headers['content-type'], `application/soap+xml; charset=utf-8; action="${NS}/GetVersion"`);
  assert.equal('soapaction' in posts[0].headers, false);
  assert.equal(posts[0].headers.accept, 'application/soap+xml');
  assert.deepEqual(counters, { tcp: 1, tls: 0, posts: 1, unexpected: 0, oversize: 0 });
});

test('согласованность запроса проверяется ДО соединения: заголовки×тело×версия, SOAPAction, кавычки, action, недопустимые символы заголовков, не-запрос — not_sent, TCP нет', async () => {
  await withSoapFixture({ protocol: 'http', replies: [] }, async (fx) => {
    const post11 = createTransport(httpCfg(fx));
    const post12 = createTransport(httpCfg(fx, { soap: '1.2' }));
    const a = req11(), b = req12();
    // нарочно недопустимые запросы: тип `unknown`, приводятся к `Request` при вызове
    const cases: [Post, unknown, string][] = [
      [post11, { ...a, version: '1.2', soapAction: null }, 'soap_version_mismatch'],            // версия не совпала с конфигурацией
      [post11, { ...a, soapAction: `${NS}/GetVersion` }, 'soap_version_mismatch'],              // SOAPAction без кавычек
      [post11, { ...a, contentType: 'application/soap+xml; action="x"' }, 'soap_version_mismatch'],
      [post11, { ...a, body: b.body }, 'soap_version_mismatch'],                                // заголовки 1.1 поверх тела 1.2
      [post12, { ...b, body: a.body }, 'soap_version_mismatch'],                                // заголовки 1.2 поверх тела 1.1
      [post12, { ...b, soapAction: `"${NS}/GetVersion"` }, 'soap_version_mismatch'],            // лишний SOAPAction при 1.2
      [post12, { ...b, contentType: 'application/soap+xml; charset=utf-8' }, 'soap_version_mismatch'], // нет action
      [post12, { ...b, contentType: `application/soap+xml; action="a"; action="b"` }, 'soap_version_mismatch'],
      [post11, { ...a, body: bytes('<?xml version="1.0"?><x/>') }, 'soap_version_mismatch'],
      [post11, { ...a, soapAction: '"x"\r\nCookie: a=b' }, 'transport_failed'],                   // внедрение заголовка
      [post11, { ...a, contentType: 'text/xml\r\nX-Evil: 1' }, 'transport_failed'],
      [post11, { ...a, soapAction: null }, 'transport_failed'],
      [post11, { ...a, contentType: '' }, 'transport_failed'],
      [post11, { ...a, contentType: `text/xml; ${'x'.repeat(600)}` }, 'transport_failed'],
      [post11, { ...a, body: 'text' }, 'transport_failed'],
      [post11, null, 'transport_failed'],
    ];
    for (const [post, request, code] of cases) await expectFailure(post(request as Request, soon()), code, 'not_sent');
    assert.deepEqual(fx.counters(), { tcp: 0, tls: 0, posts: 0, unexpected: 0, oversize: 0 });
  });
});

test('предел запроса: ровно max принимается; max+1 — soap_request_limit до соединения с названием предела и измеренным размером', async () => {
  const request = req11();
  const max = request.body.length;
  const { counters } = await withSoapFixture({ protocol: 'http', replies: [ok11()] }, async (fx) => {
    assert.equal((await createTransport(httpCfg(fx, { budgets: budgets({ 'max-soap-request': max }) }))(request, soon())).status, 200);
    const strict = createTransport(httpCfg(fx, { budgets: budgets({ 'max-soap-request': max - 1 }) }));
    await assert.rejects(strict(request, soon()), (error: Limited) => error.code === 'soap_request_limit' && error.delivery === 'not_sent' && error.limit.name === 'max-soap-request' && error.limit.max === max - 1 && error.limit.actual === max);
  });
  assert.deepEqual(counters, { tcp: 1, tls: 0, posts: 1, unexpected: 0, oversize: 0 });
});

test('Fault доставляется со статусом и ПОЛНЫМ телом (SOAP 1.1 и 1.2, HTTP 500/400/200): транспорт не классифицирует и не теряет данные', async () => {
  for (const [version, status, contentType] of [['1.1', 500, 'text/xml; charset=utf-8'], ['1.2', 500, 'application/soap+xml; charset=utf-8'], ['1.1', 400, 'text/xml'], ['1.2', 200, 'application/soap+xml'], ['1.1', 503, 'text/html']] as const) {
    const text = fault({ version, text: 'SYNTHETIC-FAULT-TEXT ' + 'я😀'.repeat(50) });
    const { result } = await withSoapFixture({ protocol: 'http', version, replies: [{ status, contentType, body: text }] }, async (fx) => {
      const post = createTransport(httpCfg(fx, { soap: version }));
      return post(version === '1.1' ? req11() : req12(), soon());
    });
    assert.deepEqual([result.status, result.contentType, Buffer.from(result.body).toString('utf8')], [status, contentType, text], `${version}/${status}`);
  }
});

test('без редиректов и повторов: 3xx доставляется как есть, Location не используется, второго POST нет; 5xx без тела — тоже ответ', async () => {
  const { result, posts, counters } = await withSoapFixture({ protocol: 'http', replies: (post, i) => (i === 0 ? { status: 307, headers: { Location: '/Other.asmx' }, body: '' } : { status: 500, body: '' }) }, async (fx) => {
    const post = createTransport(httpCfg(fx));
    return { redirect: await post(req11(), soon()), empty: await post(req11(), soon()) };
  });
  assert.deepEqual([result.redirect.status, result.redirect.body.length, result.empty.status], [307, 0, 500]);
  assert.deepEqual(posts.map((p) => p.url), ['/IntegrationService.asmx', '/IntegrationService.asmx']);
  assert.deepEqual(counters, { tcp: 2, tls: 0, posts: 2, unexpected: 0, oversize: 0 });
});

test('Content-Type ответа: ровно один; дубль (в любом регистре и с тем же значением) — transport_failed; отсутствие — null; слишком длинный/недопустимый — отказ', async () => {
  const body = ok11();
  const replies = [
    { headersRaw: ['Content-Type', 'text/xml', 'Content-Length', String(Buffer.byteLength(body))], body },
    { headersRaw: ['Content-Type', 'text/xml', 'content-type', 'text/xml', 'Content-Length', String(Buffer.byteLength(body))], body },
    { headersRaw: ['Content-Type', 'text/xml', 'CONTENT-TYPE', 'application/soap+xml', 'Content-Length', String(Buffer.byteLength(body))], body },
    { headersRaw: ['Content-Length', String(Buffer.byteLength(body))], body },
    { headersRaw: ['Content-Type', `text/xml; ${'x'.repeat(300)}`, 'Content-Length', String(Buffer.byteLength(body))], body },
  ];
  await withSoapFixture({ protocol: 'http', replies }, async (fx) => {
    const post = createTransport(httpCfg(fx));
    assert.equal((await post(req11(), soon())).contentType, 'text/xml');
    await expectFailure(post(req11(), soon()), 'transport_failed', 'possibly_sent');
    await expectFailure(post(req11(), soon()), 'transport_failed', 'possibly_sent');
    assert.equal((await post(req11(), soon())).contentType, null);
    await expectFailure(post(req11(), soon()), 'transport_failed', 'possibly_sent');
  });
});

test('поля ответа ограничены: больше 64 полей, сжатие (Content-Encoding не identity), неверный Content-Length — transport_failed; identity допустим', async () => {
  const body = ok11();
  const length = ['Content-Length', String(Buffer.byteLength(body))];
  const many = Array.from({ length: 70 }, (_, i) => [`X-Field-${i}`, 'v']).flat();
  const replies = [
    { headersRaw: ['Content-Type', 'text/xml', ...length, ...many], body },
    { headersRaw: ['Content-Type', 'text/xml', 'Content-Encoding', 'gzip', ...length], body },
    { headersRaw: ['Content-Type', 'text/xml', 'Content-Encoding', 'identity', ...length], body },
  ];
  await withSoapFixture({ protocol: 'http', replies }, async (fx) => {
    const post = createTransport(httpCfg(fx));
    await expectFailure(post(req11(), soon()), 'transport_failed', 'possibly_sent');
    await expectFailure(post(req11(), soon()), 'transport_failed', 'possibly_sent');
    assert.equal((await post(req11(), soon())).status, 200);
  });
  // неверный Content-Length: настоящий llhttp такой ответ отвергает сам, а сетевой фильтр хоста подменяет его страницей блокировки, поэтому — двойник ответа
  // `as`: двойник ответа реализует только `end`/`destroy` и события клиентского запроса.
  const fakeReply = (headers: Record<string, string>, rawHeaders: string[]) => ((options: unknown, callback: (res: EventEmitter) => void) => {
    const req = Object.assign(new EventEmitter(), { end() { queueMicrotask(() => { const res = Object.assign(new EventEmitter(), { statusCode: 200, headers, rawHeaders }); callback(res); queueMicrotask(() => { res.emit('data', Buffer.from('x')); res.emit('end'); res.emit('close'); }); }); }, destroy() {} });
    return req;
  }) as HttpRequestDouble;
  for (const value of ['12abc', '-1', '1e3', '', '12345678901234567890']) {
    const post = createTransport(cfg('http://127.0.0.1:9/S.asmx', { 'allow-insecure-http': true }), { httpRequest: fakeReply({ 'content-length': value }, ['Content-Type', 'text/xml', 'Content-Length', value]) });
    await expectFailure(post(req11(), soon()), 'transport_failed', 'possibly_sent');
  }
});

test('предел ответа: ровно max принимается; max+1 — soap_response_limit, накопление обрывается, усечённого тела нет — для 200 и для Fault 500; без Content-Length (потоком) тоже', async () => {
  const pad = (size: number) => Buffer.concat([Buffer.from(ok11().replace('1.2.3', '')), Buffer.alloc(size, 0x20)]);
  const base = pad(0).length;
  const max = 2048;
  const exact = pad(max - base);
  const over = pad(max - base + 1);
  const bigFault = Buffer.concat([Buffer.from(fault({ text: 'x' }).replace('</s:Body>', '')), Buffer.alloc(5000, 0x20), Buffer.from('</s:Body></s:Envelope>')]);
  const streamed = (payload: Buffer) => ({ headersRaw: ['Content-Type', 'text/xml'], body: payload });
  const replies = [{ body: exact }, { body: over }, { status: 500, body: bigFault }, streamed(over), streamed(Buffer.alloc(200_000, 0x20)), streamed(exact)];
  await withSoapFixture({ protocol: 'http', replies }, async (fx) => {
    const post = createTransport(httpCfg(fx, { budgets: budgets({ 'max-soap-response': max }) }));
    assert.equal((await post(req11(), soon())).body.length, max);
    const limited = (promise: Promise<unknown>, check: (limit: LimitInfo) => boolean) => assert.rejects(promise, (error: Limited) => error.code === 'soap_response_limit' && error.delivery === 'possibly_sent' && error.limit.name === 'max-soap-response' && error.limit.max === max && check(error.limit) && !('body' in error));
    await limited(post(req11(), soon()), (l) => l.actual === over.length && l.atLeast === undefined);        // заявленный Content-Length
    await limited(post(req11(), soon()), (l) => l.actual === bigFault.length);                              // Fault тоже ограничен
    await limited(post(req11(), soon()), (l) => l.actual > max && l.atLeast === true);                      // поток без длины: нижняя граница
    await limited(post(req11(), soon()), (l) => l.actual > max && l.atLeast === true);
    assert.equal((await post(req11(), soon())).body.length, max, 'поток ровно в предел принимается');
  });
});

test('обрывы: разрыв до ответа, неполное тело (Content-Length больше фактического), разрыв после тела — transport_failed/possibly_sent; отказ соединения — not_sent', async () => {
  await withSoapFixture({ protocol: 'http', replies: [{ destroy: true }, { body: ok11().slice(0, 30), declaredLength: 5000, destroyAfterBody: true }, { body: ok11(), destroyAfterBody: true }] }, async (fx) => {
    const post = createTransport(httpCfg(fx));
    await expectFailure(post(req11(), soon()), 'transport_failed', 'possibly_sent');
    await expectFailure(post(req11(), soon()), 'transport_failed', 'possibly_sent');
    assert.equal((await post(req11(), soon())).status, 200, 'полное тело и закрытие после — успех');
  });
  const refused = (await withSoapFixture({ protocol: 'http' }, async (fx) => fx.endpoint)).result;   // слушатель закрыт после выхода
  await expectFailure(createTransport(cfg(refused, { 'allow-insecure-http': true }))(req11(), soon()), 'transport_failed', 'not_sent');
});

// Срок истекает по настоящему таймеру транспорта (setTimeout на остаток срока), поэтому проверка без гонок строится на порядке событий, а не на близких значениях времени:
//  • часы транспорта (`now`) зафиксированы, остаток срока постоянен и не зависит от пауз раннера;
//  • двойник сам отдаёт события socket/connect/response/data/end: установка соединения — микрозадача, она всегда раньше любого таймера;
//  • ответ, который «заканчивается» строго позже срока, длится в разы дольше самого срока.
function trickleDouble(parts: Buffer[], pauseMs: number) {
  const calls: TrickleState[] = [];
  // `as`: двойник реализует только `end`/`destroy` и события клиентского запроса.
  const httpRequest = ((options: unknown, callback: (res: EventEmitter) => void) => {
    let timer: NodeJS.Timeout | undefined;
    const state = { emitted: 0, ended: false, destroyed: false };
    calls.push(state);
    const req = Object.assign(new EventEmitter(), { end() {}, destroy() { state.destroyed = true; clearTimeout(timer); } });
    queueMicrotask(() => {
      const socket = new EventEmitter();
      req.emit('socket', socket);
      socket.emit('connect');
      const res = Object.assign(new EventEmitter(), { statusCode: 200, headers: {}, rawHeaders: ['Content-Type', 'text/xml'] });
      callback(res);
      const next = () => {
        if (state.emitted < parts.length) { res.emit('data', parts[state.emitted++]); timer = setTimeout(next, pauseMs); return; }
        state.ended = true;
        res.emit('end');
        res.emit('close');
      };
      next();
    });
    return req;
  }) as HttpRequestDouble;
  return { httpRequest, calls };
}

test('дедлайн абсолютен (двойник, часы зафиксированы): порции ответа с паузами, каждая короче срока, вместе длиннее — transport_timeout/possibly_sent по сроку, а не по паузе; ответ не доведён до конца; при большом сроке тот же ответ принимается', async () => {
  const body = ok11();
  const PARTS = 8, PAUSE_MS = 25, DEADLINE_MS = 80;                          // пауза 25 < срока 80; весь ответ ≥ 7·25 = 175 > срока
  const size = Math.ceil(body.length / PARTS);
  const parts = Array.from({ length: PARTS }, (_, i) => Buffer.from(body.slice(i * size, (i + 1) * size)));
  const { httpRequest, calls } = trickleDouble(parts, PAUSE_MS);
  const post = createTransport(cfg('http://127.0.0.1:9/S.asmx', { 'allow-insecure-http': true }), { now: () => 0, httpRequest });
  await expectFailure(post(req11(), { phase: 'open', deadlineMs: DEADLINE_MS }), 'transport_timeout', 'possibly_sent', 'open');
  await expectFailure(post(req11(), { phase: 'close', deadlineMs: DEADLINE_MS }), 'transport_timeout', 'possibly_sent', 'close');
  assert.equal(calls.length, 2);
  for (const state of calls) assert.deepEqual([state.ended, state.destroyed, state.emitted > 0 && state.emitted < PARTS], [false, true, true], 'ответ начался, до конца не дошёл, запрос закрыт транспортом');
  const full = await post(req11(), { phase: 'method', deadlineMs: 30_000 });
  assert.equal(Buffer.from(full.body).toString('utf8'), body, 'при достаточном сроке медленный ответ принимается целиком');
  assert.deepEqual([calls.length, (calls[2] as TrickleState).ended], [3, true]);   // `as`: третий вызов есть (3 — в ожидаемом значении)
});

// Настоящий loopback: срок в прошлом не создаёт ни соединения, ни POST (проверяется ДО всех остальных обращений: счётчики двойника службы нулевые);
// срок, истёкший после соединения, — таймаут по таймеру транспорта: срок 1,5 с много больше установки соединения и доставки запроса на loopback, а ответ двойника службы
// (30 с задержки либо порции с паузами по 1 с) заведомо длиннее срока. Перед итоговыми утверждениями ждём фактического прихода каждого запроса на двойник службы (до 10 с).
test('дедлайн на loopback: срок в прошлом — ни соединения, ни POST; срок истёк после соединения (ответ порциями с паузами по 1 с либо задержка 30 с) — possibly_sent, запрос дошёл до службы; достаточный срок — медленный ответ принимается', async () => {
  const GRACE_MS = 1500;
  const until = async (check: () => boolean, what: string) => {
    const limit = performance.now() + 10_000;
    while (!check()) {
      if (performance.now() > limit) assert.fail(`не дождались: ${what}`);
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
  };
  const trickling = { chunks: [{ body: ok11().slice(0, 20) }, { body: ok11().slice(20, 60), delayMs: 1000 }, { body: ok11().slice(60), delayMs: 1000 }] };   // паузы 1 с < срока 1,5 с; вместе ≈ 2 с > срока
  const slowButEnough = { chunks: [{ body: ok11().slice(0, 20) }, { body: ok11().slice(20, 40), delayMs: 120 }, { body: ok11().slice(40, 60), delayMs: 120 }, { body: ok11().slice(60), delayMs: 120 }] };
  // ответ выбирается по имени метода, а не по порядку прихода: три запроса идут одновременно
  const replies = (post: FixturePost) => (post.text.includes('GetHang') ? { body: ok11(), delayMs: 30_000 } : post.text.includes('GetEnough') ? slowButEnough : post.text.includes('GetFast') ? { body: ok11() } : trickling);
  const started = performance.now();
  const { counters } = await withSoapFixture({ protocol: 'http', replies }, async (fx) => {
    const post = createTransport(httpCfg(fx));
    await expectFailure(post(req11(), { phase: 'method', deadlineMs: performance.now() - 1 }), 'transport_timeout', 'not_sent');
    await expectFailure(post(req11(), { phase: 'method', deadlineMs: performance.now() }), 'transport_timeout', 'not_sent');
    assert.deepEqual(fx.counters(), { tcp: 0, tls: 0, posts: 0, unexpected: 0, oversize: 0 }, 'просроченный срок не создал ни соединения, ни POST');
    const deadline = () => performance.now() + GRACE_MS;
    await Promise.all([
      expectFailure(post(req11(), { phase: 'open', deadlineMs: deadline() }), 'transport_timeout', 'possibly_sent', 'open'),
      expectFailure(post(req11(), { phase: 'close', deadlineMs: deadline() }), 'transport_timeout', 'possibly_sent', 'close'),
      expectFailure(post(req11('GetHang'), { phase: 'method', deadlineMs: deadline() }), 'transport_timeout', 'possibly_sent'),
    ]);
    await until(() => fx.posts.length === 3, 'три запроса, отправленные до истечения срока, дошли до двойника службы');
    assert.equal((await post(req11('GetFast'), soon())).status, 200);
    assert.equal((await post(req11('GetEnough'), soon())).status, 200, 'при достаточном сроке медленный ответ принимается');
  });
  assert.ok(performance.now() - started < 20_000, 'срок сработал по таймеру транспорта, а не по задержке ответа службы (30 с)');
  assert.equal(counters.unexpected, 0);
  assert.deepEqual([counters.tcp, counters.posts], [5, 5], 'POST — только у запросов, отправленных до истечения срока');
});

test('часы внедряются (монотонные): срок считается на `now` двойника; ошибки phase/deadline — internal_error до POST', async () => {
  const clock = 1000;
  const sent: unknown[] = [];
  // `as`: двойник реализует только `end`/`destroy` и события клиентского запроса.
  const fake = ((options: unknown, callback: (res: EventEmitter) => void) => { sent.push(options); return Object.assign(new EventEmitter(), { end() {}, destroy() {} }); }) as HttpRequestDouble;
  const post = createTransport(cfg('http://127.0.0.1:9/S.asmx', { 'allow-insecure-http': true }), { now: () => clock, httpRequest: fake });
  await expectFailure(post(req11(), { phase: 'method', deadlineMs: 1000 }), 'transport_timeout', 'not_sent');
  assert.equal(sent.length, 0);
  const pending = post(req11(), { phase: 'method', deadlineMs: 1030 });             // остаток по часам двойника — 30 мс
  await expectFailure(pending, 'transport_timeout', 'not_sent');
  // `as`: нарочно недопустимые параметры вызова (неизвестная фаза, срок не число, нет срока, нет параметров).
  for (const bad of [{ phase: 'other', deadlineMs: 5000 }, { phase: 'method', deadlineMs: Number.NaN }, { phase: 'method', deadlineMs: '5000' }, { phase: 'method' }, undefined]) {
    await expectFailure(post(req11(), bad as PostOptions), 'internal_error', 'not_sent');
  }
  assert.equal(sent.length, 1);
});

test('delivery по моменту соединения: срок до установки соединения — not_sent; после установки без ответа — possibly_sent (двойник httpRequest)', async () => {
  // `as`: двойник реализует только `end`/`destroy` и события клиентского запроса.
  const make = (connect: boolean) => ((options: unknown, callback: (res: EventEmitter) => void) => {
    const req = Object.assign(new EventEmitter(), { end() {}, destroy() {} });
    queueMicrotask(() => { const socket = new EventEmitter(); req.emit('socket', socket); if (connect) socket.emit('connect'); });
    return req;
  }) as HttpRequestDouble;
  const config = cfg('http://127.0.0.1:9/S.asmx', { 'allow-insecure-http': true });
  // Часы зафиксированы (остаток срока всегда 60 мс); соединение двойника — микрозадача, всегда раньше таймера срока: порядок событий не зависит от нагрузки.
  const due: PostOptions = { phase: 'method', deadlineMs: 60 };
  await expectFailure(createTransport(config, { now: () => 0, httpRequest: make(false) })(req11(), due), 'transport_timeout', 'not_sent');
  await expectFailure(createTransport(config, { now: () => 0, httpRequest: make(true) })(req11(), due), 'transport_timeout', 'possibly_sent');
  const throwing = () => { throw new Error('SYNTHETIC-INTERNAL'); };
  await expectFailure(createTransport(config, { httpRequest: throwing })(req11(), soon()), 'transport_failed', 'not_sent');
});

test('политика HTTP при сборке: HTTP без флага, удалённый HTTP без второго флага, HTTPS с HTTP-флагами, недопустимые адреса и бюджеты — TypeError; loopback и удалённый с двумя флагами собираются', () => {
  const base = { 'allow-insecure-http': false, 'allow-remote-http': false };
  const refused = [
    cfg('http://127.0.0.1:9/S.asmx'), cfg('http://[::1]:9/S.asmx', base), cfg('http://example.test/S.asmx', { 'allow-insecure-http': true }), cfg('http://localhost:9/S.asmx', { 'allow-insecure-http': true }),
    cfg('http://example.test/S.asmx', { 'allow-remote-http': true }), cfg('https://example.test/S.asmx', { 'allow-insecure-http': true }), cfg('https://example.test/S.asmx', { 'allow-insecure-http': true, 'allow-remote-http': true }),
    cfg('https://example.test/S.asmx', { 'allow-remote-http': true }), cfg('ftp://example.test/S.asmx'), cfg('https://example.test/S.txt'), cfg('https://u:p@example.test/S.asmx'), cfg('https://example.test/S.asmx?x=1'),
    cfg('https://example.test/S.asmx#x'), cfg('https://example.test/a/../S.asmx'), cfg('https://example.test/%41.asmx'), cfg('https://example.test:0/S.asmx'), cfg(undefined), cfg(''), cfg(42),
    cfg('https://example.test/S.asmx', { soap: '2.0' }), cfg('https://example.test/S.asmx', { budgets: budgets({ 'max-soap-request': 0 }) }), cfg('https://example.test/S.asmx', { budgets: budgets({ 'max-soap-response': -1 }) }),
    cfg('https://example.test/S.asmx', { budgets: undefined }), null,
  ];
  for (const config of refused) assert.throws(() => createTransport(config as TransportConfig), TypeError, JSON.stringify(config?.endpoint));   // `as`: в списке есть `null` — недопустимая конфигурация
  for (const config of [cfg('https://example.test/S.asmx'), cfg('https://example.test:8443/a/b/S.asmx'), cfg('http://127.0.0.1:9/S.asmx', { 'allow-insecure-http': true }), cfg('http://[::1]:9/S.asmx', { 'allow-insecure-http': true }),
    cfg('http://example.test/S.asmx', { 'allow-insecure-http': true, 'allow-remote-http': true }), cfg('https://example.test/S.asmx', { soap: '1.2' })]) assert.equal(typeof createTransport(config), 'function');
});

test('адрес только из конфигурации: поля адреса в запросе или параметрах игнорируются; сеть при сборке не используется', async () => {
  const { counters, posts } = await withSoapFixture({ protocol: 'http', replies: [ok11()] }, async (fx) => {
    const post = createTransport(httpCfg(fx));                          // сборка — ни одного соединения
    assert.deepEqual(fx.counters(), { tcp: 0, tls: 0, posts: 0, unexpected: 0, oversize: 0 });
    const request = { ...req11(), url: 'http://203.0.113.9/Evil.asmx', endpoint: 'http://203.0.113.9/Evil.asmx', host: '203.0.113.9', hostname: '203.0.113.9', path: '/Evil.asmx' };
    await post(request, { ...soon(), endpoint: 'http://203.0.113.9/Evil.asmx', url: 'http://203.0.113.9/Evil.asmx' } as PostOptions);   // `as`: нарочно лишние поля адреса в параметрах вызова
  }) as Fixture<void>;   // `as`: двойник принял ровно один POST, `posts[0]` есть
  assert.deepEqual(counters, { tcp: 1, tls: 0, posts: 1, unexpected: 0, oversize: 0 });
  assert.equal(posts[0].url, '/IntegrationService.asmx');
});

test('параллельные вызовы независимы: два POST одновременно — два соединения, каждый получает свой ответ', async () => {
  const replies = (post: FixturePost) => ({ body: soapResponse({ method: 'GetVersion', contents: `<GetVersionResult>${post.index}</GetVersionResult>` }), delayMs: post.index === 0 ? 80 : 0 });
  const { result } = await withSoapFixture({ protocol: 'http', replies }, async (fx) => {
    const post = createTransport(httpCfg(fx));
    return Promise.all([post(req11(), soon()), post(req11(), soon())]);
  });
  assert.deepEqual(result.map((reply) => (/<GetVersionResult>(\d)</.exec(Buffer.from(reply.body).toString('utf8')) as RegExpExecArray)[1]).sort(), ['0', '1']);
});

test('HTTPS: проверка цепочки и имени — с доверием успех (параметры TLS: rejectUnauthorized и minVersion TLSv1.2); без доверия и при несовпадении имени — not_sent, POST нет; env=0 проверку не отключает', async (t) => {
  await tlsOrSkip(t, async () => {
    const seen: Seen[] = [];
    const { counters } = await withSoapFixture({ protocol: 'https', replies: [ok11(), ok11()] }, async (fx) => {
      const pem = await readFile(fx.caFile as string);   // `as`: у HTTPS-двойника путь к сертификату задан
      // `as`: транспорт всегда передаёт объект параметров с собственным Agent; вызов проверяет только доверенный корень.
      const trusting = ((options: Seen, callback: (res: IncomingMessage) => void) => { seen.push(options); return https.request({ ...options, ca: pem }, callback); }) as HttpsRequestDouble;
      const post = createTransport(cfg(fx.endpoint), { httpsRequest: trusting });
      assert.equal((await post(req11(), soon())).status, 200);
      // `as`: первый запрос уже выполнен (статус 200 выше), `seen[0]` есть
      assert.equal((seen[0] as Seen).rejectUnauthorized, true);
      assert.equal((seen[0] as Seen).minVersion, 'TLSv1.2');
      assert.equal((seen[0] as Seen).protocol, 'https:');
      assert.ok((seen[0] as Seen).agent && (seen[0] as Seen).agent.options.rejectUnauthorized === true && (seen[0] as Seen).agent.options.minVersion === 'TLSv1.2');
      // без доверия к сертификату (нет ca): цепочка не проверена — запрос не доставлен
      await expectFailure(createTransport(cfg(fx.endpoint))(req11(), soon()), 'transport_failed', 'not_sent');
      // доверие есть, но имя не совпало (SAN — IP 127.0.0.1, CN — localhost): example.test, разрешённый в 127.0.0.1 двойником lookup, отвергается
      const resolving = ((options: Seen, callback: (res: IncomingMessage) => void) => { seen.push(options); return https.request({ ...options, ca: pem, lookup: (host, opts, done) => (opts?.all ? done(null, [{ address: '127.0.0.1', family: 4 }]) : done(null, '127.0.0.1', 4)) }, callback); }) as HttpsRequestDouble;
      const byName = createTransport(cfg(fx.endpoint.replace('127.0.0.1', 'example.test')), { httpsRequest: resolving });
      await expectFailure(byName(req11(), soon()), 'transport_failed', 'not_sent');
      // контроль: тот же путь соединения с именем из сертификата (CN localhost) доставляется — отказ выше вызван именно несовпадением имени
      assert.equal((await createTransport(cfg(fx.endpoint.replace('127.0.0.1', 'localhost')), { httpsRequest: resolving })(req11(), soon())).status, 200);
      // окружение с отключением проверки не помогает: rejectUnauthorized задан явно
      const saved = process.env.NODE_TLS_REJECT_UNAUTHORIZED;
      process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0';
      try { await expectFailure(createTransport(cfg(fx.endpoint))(req11(), soon()), 'transport_failed', 'not_sent'); }
      finally { if (saved === undefined) delete process.env.NODE_TLS_REJECT_UNAUTHORIZED; else process.env.NODE_TLS_REJECT_UNAUTHORIZED = saved; }
    });
    assert.equal(counters.posts, 2, 'доставлены только доверенные запросы с совпавшим именем');
    assert.equal(counters.unexpected, 0);
  });
});

test('срок проверяется и при завершении ответа: часы двойника ушли за срок раньше таймера — transport_timeout/possibly_sent, ответ не выдаётся', async () => {
  let clock = 1000;
  // `as`: двойник реализует только `end`/`destroy` и события клиентского запроса.
  const lateReply = ((options: unknown, callback: (res: EventEmitter) => void) => {
    const req = Object.assign(new EventEmitter(), {
      end() {
        queueMicrotask(() => {
          const res = Object.assign(new EventEmitter(), { statusCode: 200, headers: {}, rawHeaders: ['Content-Type', 'text/xml'] });
          callback(res);
          queueMicrotask(() => { res.emit('data', Buffer.from('<x/>')); clock = 61_000; res.emit('end'); });   // монотонные часы двойника прошли срок, реальный таймер (60 с) ещё не сработал
        });
      },
      destroy() {},
    });
    return req;
  }) as HttpRequestDouble;
  const config = cfg('http://127.0.0.1:9/S.asmx', { 'allow-insecure-http': true });
  await expectFailure(createTransport(config, { now: () => clock, httpRequest: lateReply })(req11(), { phase: 'method', deadlineMs: 61_000 - 1 }), 'transport_timeout', 'possibly_sent');
  clock = 1000;
  const onTime = await createTransport(config, { now: () => clock, httpRequest: lateReply })(req11(), { phase: 'method', deadlineMs: 61_001 });
  assert.equal(onTime.status, 200, 'ответ, завершённый ровно по сроку-1 мс, принимается');
});