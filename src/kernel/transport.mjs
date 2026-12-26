// Единственный модуль ядра с node:http и node:https.
// Экспорты: createTransport.
// Потребляет: TransportConfig, TransportDoubles, Post, Request, HttpReply (contracts/kernel.d.mts); errors.mjs (TransportFailure); transport-endpoint.mjs, transport-request.mjs, transport-body.mjs (накопление тела ответа).
// Один POST на вызов: адрес — только из конфигурации; HTTPS с проверкой цепочки и имени и TLS ≥ 1.2 (проверка не отключается, окружением тоже: rejectUnauthorized задан явно);
// пользовательский CA — NODE_EXTRA_CA_CERTS и необязательное поле `tlsCa` (PEM сертификатов из ключа tls-ca-file; только HTTPS одного экземпляра): доверие = корни процесса
// (`getCACertificates('default')`: встроенные Mozilla + NODE_EXTRA_CA_CERTS) + сертификаты файла; свой `ca` заменяет корни по умолчанию, поэтому их добавление явное. Глобальный Agent, окружение,
// rejectUnauthorized:true, проверка имени и минимум TLS не меняются; без поля `ca` не передаётся. `node:tls` — единственное узкое исключение гигиены (только getCACertificates). Без редиректов, прокси, сжатия, cookies, повторов, смены протокола и keep-alive. Ровно один Content-Type.
// Тело ответа копится до max-soap-response и ОБРЫВАЕТСЯ при превышении (в том числе у Fault): усечённый XML наружу не выдаётся. Любой статус и тело (включая Fault 4xx/5xx)
// доставляются как есть — классификацию делает слой XML/SOAP (`soap.mjs`). Дедлайн абсолютен (монотонные часы `now`), включая ответ порциями. Ошибка — TransportFailure с delivery:
// `not_sent` — запрос заведомо не ушёл (отказ до соединения, ошибка TLS, дедлайн до соединения); `possibly_sent` — соединение установлено, запрос мог быть принят. Тексты исходных ошибок не сохраняются.

import http from 'node:http';
import https from 'node:https';
import { getCACertificates } from 'node:tls';
import { TransportFailure } from './errors.mjs';
import { resolveTarget } from './transport-endpoint.mjs';
import { createBodyAccumulator } from './transport-body.mjs';
import { requestProblem, responseHeaderProblem, singleContentType } from './transport-request.mjs';

const PHASES = new Set(['open', 'method', 'close']);
const USER_AGENT = 'parsecnet3-local-mcp';
const MAX_TIMER_MS = 2 ** 31 - 1;
const ACCEPT = Object.freeze({ '1.1': 'text/xml', '1.2': 'application/soap+xml' });

const failure = (code, delivery, phase, limit) => new TransportFailure({
  code, phase, outcome: delivery === 'not_sent' ? 'not_sent' : 'unknown', closeState: 'not_attempted', delivery, ...(limit === undefined ? {} : { limit }),
});
const positive = (value) => Number.isSafeInteger(value) && value > 0;

function requestOptions(target, request, agent) {
  const headers = {
    'Content-Type': request.contentType, 'Content-Length': request.body.length, Accept: ACCEPT[request.version],
    'Accept-Encoding': 'identity', 'User-Agent': USER_AGENT, Connection: 'close',
    ...(request.soapAction === null ? {} : { SOAPAction: request.soapAction }),
  };
  const base = { protocol: target.protocol, hostname: target.hostname, port: target.port, path: target.path, method: 'POST', headers, agent };
  return target.secure ? { ...base, rejectUnauthorized: true, minVersion: 'TLSv1.2' } : base;
}

const PEM_HEAD = '-----BEGIN CERTIFICATE-----';
/**
 * Доверие экземпляра: корни процесса + сертификаты файла (массив копируется — экземпляры не делят доверие). Отсутствие `tlsCa` — `undefined` (аргумент `ca` не передаётся).
 * Форма поля — программный контракт (его уже проверил читатель PEM): иное — TypeError до создания Agent.
 */
function trustOf(tlsCa, secure) {
  if (tlsCa === undefined) return undefined;
  if (!secure || !Array.isArray(tlsCa) || tlsCa.length < 1 || tlsCa.length > 64 || !tlsCa.every((pem) => typeof pem === 'string' && pem.startsWith(PEM_HEAD))) {
    throw new TypeError('transport: недопустимое поле tlsCa');
  }
  return Object.freeze([...getCACertificates('default'), ...tlsCa]);
}

export function createTransport(config, deps = {}) {
  const target = resolveTarget(config);
  const trust = trustOf(config.tlsCa, target.secure);
  const { 'max-soap-request': maxRequest, 'max-soap-response': maxResponse } = config.budgets ?? {};
  if (!positive(maxRequest) || !positive(maxResponse) || config.soap !== '1.1' && config.soap !== '1.2') throw new TypeError('transport: недопустимые бюджеты или версия SOAP');
  const now = deps.now ?? (() => performance.now());
  const send = target.secure ? deps.httpsRequest ?? https.request : deps.httpRequest ?? http.request;
  const AgentClass = target.secure ? https.Agent : http.Agent;
  const agentOptions = target.secure
    ? { keepAlive: false, maxSockets: 1, rejectUnauthorized: true, minVersion: 'TLSv1.2', ...(trust === undefined ? {} : { ca: trust }) }
    : { keepAlive: false, maxSockets: 1 };

  function exchange(request, phase, deadlineMs, remaining) {
    return new Promise((resolve, reject) => {
      let settled = false, connected = false, req, timer;
      const agent = new AgentClass(agentOptions);
      const finish = (settle, value) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        try { req?.destroy(); } catch { /* уборка ограничена */ }
        try { agent.destroy(); } catch { /* уборка ограничена */ }
        settle(value);
      };
      const fail = (code, limit) => finish(reject, failure(code, connected ? 'possibly_sent' : 'not_sent', phase, limit));
      timer = setTimeout(() => fail('transport_timeout'), Math.min(remaining, MAX_TIMER_MS));

      const onResponse = (res) => {
        connected = true;
        if (settled) return;
        if (target.secure && res.socket?.authorized === false) return fail('transport_failed');
        const rawHeaders = res.rawHeaders;
        if (responseHeaderProblem(rawHeaders, res.headers)) return fail('transport_failed');
        const type = singleContentType(rawHeaders);
        if (type.problem) return fail('transport_failed');
        const declared = res.headers['content-length'];
        if (declared !== undefined) {
          if (!/^[0-9]{1,16}$/.test(String(declared))) return fail('transport_failed');
          if (Number(declared) > maxResponse) return fail('soap_response_limit', { name: 'max-soap-response', max: maxResponse, actual: Number(declared) });
        }
        const body = createBodyAccumulator(maxResponse);                  // один растущий буфер: память не зависит от разбиения на порции
        res.on('data', (chunk) => {
          if (settled) return;
          if (!body.push(chunk)) fail('soap_response_limit', { name: 'max-soap-response', max: maxResponse, actual: body.total + chunk.length, atLeast: true });
        });
        res.once('end', () => {
          if (now() >= deadlineMs) return fail('transport_timeout');
          finish(resolve, { status: res.statusCode, contentType: type.value, body: body.result() });
        });
        res.once('error', () => fail('transport_failed'));
        res.once('close', () => { if (!settled) fail('transport_failed'); });
      };

      try {
        req = send(requestOptions(target, request, agent), onResponse);
        req.on('socket', (socket) => socket.once(target.secure ? 'secureConnect' : 'connect', () => { connected = true; }));
        req.on('error', () => fail('transport_failed'));
        req.end(request.body);
      } catch {
        fail('transport_failed');
      }
    });
  }

  return async function post(request, options) {
    const phase = PHASES.has(options?.phase) ? options.phase : 'method';
    if (!PHASES.has(options?.phase) || !Number.isFinite(options.deadlineMs)) throw failure('internal_error', 'not_sent', phase);
    const problem = requestProblem(request, config.soap);
    if (problem !== null) throw failure(problem, 'not_sent', phase);
    if (request.body.length > maxRequest) throw failure('soap_request_limit', 'not_sent', phase, { name: 'max-soap-request', max: maxRequest, actual: request.body.length });
    const remaining = options.deadlineMs - now();
    if (!(remaining > 0)) throw failure('transport_timeout', 'not_sent', phase);
    return exchange(request, phase, options.deadlineMs, remaining);
  };
}
