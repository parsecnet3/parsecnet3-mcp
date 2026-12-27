// Транспорт: согласованность запроса SOAP до POST — настоящий КОРНЕВОЙ элемент и его пространство имён (не вложенный/закомментированный Envelope), допустимые формы XML (кавычки, префиксы,
// объявление, BOM, комментарии), параметр action как параметр MIME, неподдерживаемый Transfer-Encoding ответа. Все негативные случаи — на двойнике httpRequest: ноль вызовов отправки.
// Ожидаемые конверты строятся независимым построителем test/helpers/expected-xml.ts и вручную (реальный encodeSoap живёт в soap.ts).
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import test from 'node:test';
import { createTransport } from '../src/kernel/transport.ts';
import { ENVELOPE_NS, NS, request as soapRequest } from './helpers/expected-xml.ts';

const BUDGETS = { 'max-soap-request': 1024 * 1024, 'max-soap-response': 1024 * 1024, 'timeout-ms': [1, 1, 1] };
const config = (soap) => ({ endpoint: 'http://127.0.0.1:9/S.asmx', soap, 'allow-insecure-http': true, 'allow-remote-http': false, budgets: BUDGETS });
const bytes = (text) => new Uint8Array(Buffer.from(text, 'utf8'));
const NS11 = ENVELOPE_NS['1.1'], NS12 = ENVELOPE_NS['1.2'];
const CT11 = 'text/xml; charset=utf-8';
const CT12 = `application/soap+xml; charset=utf-8; action="${NS}/M"`;

/** Попытка отправки: сколько раз вызван httpRequest и чем кончился вызов (ошибка транспорта либо таймаут после установки двойника). */
async function attempt(soap, request) {
  let sent = 0;
  const fake = () => { sent++; return Object.assign(new EventEmitter(), { end() {}, destroy() {} }); };
  // Часы транспорта зафиксированы: остаток срока всегда 30 мс независимо от пауз процесса (сборка мусора, нагрузка раннера).
  // Раньше срок считался от реального performance.now(), и пауза дольше 30 мс до проверки срока давала «не отправлено» (0 вместо 1) на загруженном Windows.
  const post = createTransport(config(soap), { httpRequest: fake, now: () => 0 });
  try { await post(request, { phase: 'method', deadlineMs: 30 }); return { sent, error: null }; } catch (error) { return { sent, error }; }
}
const req11 = (body, contentType = CT11, soapAction = `"${NS}/M"`) => ({ version: '1.1', contentType, soapAction, body: bytes(body) });
const req12 = (body, contentType = CT12) => ({ version: '1.2', contentType, soapAction: null, body: bytes(body) });
const env = (ns, { prefix = 's', quote = '"', inner = '<M xmlns="x"/>' } = {}) => `<${prefix}:Envelope xmlns:${prefix}=${quote}${ns}${quote}><${prefix}:Body>${inner}</${prefix}:Body></${prefix}:Envelope>`;

test('допустимые формы XML принимаются (ровно один вызов отправки): независимый построитель обеих версий, префиксы, одинарные кавычки, объявление, BOM, комментарии, пробелы, объявление по умолчанию, порядок атрибутов', async () => {
  const accepted11 = [soapRequest({ version: '1.1', method: 'M' }), soapRequest({ version: '1.1', method: 'M', prefix: 'soap' }), env(NS11, { quote: "'" }), env(NS11, { prefix: 'SOAP-ENV' }), env(NS11, { prefix: 'e.1' }),
    `<?xml version='1.0' encoding='utf-8'?>\r\n<!-- c --> \n${env(NS11)}`, `\ufeff${env(NS11)}`, `<Envelope xmlns="${NS11}"><Body><M xmlns="x"/></Body></Envelope>`, `<Envelope xmlns='${NS11}'/>`,
    `<s:Envelope a="1" xmlns:t="urn:t"  xmlns:s="${NS11}" b='2'><s:Body/></s:Envelope>`, `<s:Envelope\n\txmlns:s="${NS11}"\n></s:Envelope>`, `<?pi x?><!--a--><!--b-->${env(NS11)}`];
  for (const body of accepted11) { const r = await attempt('1.1', req11(body)); assert.equal(r.sent, 1, body.slice(0, 70)); }
  const accepted12 = [soapRequest({ version: '1.2', method: 'M' }), env(NS12, { quote: "'" }), `<Envelope xmlns="${NS12}"/>`, `<?xml version="1.0"?>${env(NS12)}`];
  for (const body of accepted12) { const r = await attempt('1.2', req12(body)); assert.equal(r.sent, 1, body.slice(0, 70)); }
});

test('пауза процесса дольше срока не влияет на проверку формы: часы транспорта зафиксированы, отправка одна', async () => {
  const good = req11(env(NS11));
  const stalled = { ...good, get body() { const until = performance.now() + 80; while (performance.now() < until) { /* имитация паузы раннера */ } return good.body; } };
  const r = await attempt('1.1', stalled);
  assert.equal(r.sent, 1);
});

test('настоящий КОРЕНЬ: вложенный, закомментированный и текстовый Envelope правильной версии при неверном корне — несогласованность, ноль отправок', async () => {
  const good = env(NS11);
  const cases = [
    `<x:Envelope xmlns:x="urn:wrong"><x:Body>${good}</x:Body></x:Envelope>`,                    // вложенный Envelope нужной версии под корнем иного пространства
    `<Wrapper>${good}</Wrapper>`, `<!-- ${good} --><Other/>`, `<![CDATA[${good}]]>`, `text ${good}`, `<s:Body xmlns:s="${NS11}">${good}</s:Body>`,
    `<s:Envelope2 xmlns:s="${NS11}"/>`, `<s:NotEnvelope xmlns:s="${NS11}"/>`, `<s:envelope xmlns:s="${NS11}"/>`, `<s:Envelope xmlns:s="${NS12}"/>`,                // чужая версия
    `<s:Envelope xmlns:t="${NS11}"/>`,                                                         // объявлено под другим префиксом
    `<Envelope/>`, `<Envelope xmlns="urn:x"/>`, `<s:Envelope/>`, `<s:Envelope xmlns:s=""/>`, `<s:Envelope xmlns:s="${NS11}/"/>`, `<s:Envelope xmlns:s="${NS11.toUpperCase()}"/>`,
    `<s:Envelope xmlns:s="${NS11}" xmlns:s="${NS11}"/>`,                                        // повтор атрибута
    `<!DOCTYPE x [<!ENTITY e "${NS11}">]>${good}`, `<?xml version="1.0"?>`, '', '   ', '<', '<s:Envelope', `<s:Envelope xmlns:s="${NS11}"`, `<s:Envelope xmlns:s=${NS11}>`, `<s:Envelope xmlns:s="${NS11}&amp;">`,
    `<?xml version="1.0"?>\u00a0${good}`,                                                         // неразрывный пробел не XML-пробел
    `${'<!-- x -->'.repeat(2000)}${good}`,                                                      // корень за пределом окна разбора
  ];
  for (const body of cases) { const r = await attempt('1.1', req11(body)); assert.equal(r.sent, 0, JSON.stringify(body.slice(0, 60))); assert.equal(r.error?.code, 'soap_version_mismatch'); assert.equal(r.error?.delivery, 'not_sent'); }
  for (const body of [env(NS11), `<x:Envelope xmlns:x="urn:wrong">${env(NS12)}</x:Envelope>`, `<!-- ${env(NS12)} --><Z/>`]) {
    const r = await attempt('1.2', req12(body)); assert.equal(r.sent, 0); assert.equal(r.error?.code, 'soap_version_mismatch');
  }
});

test('Content-Type SOAP 1.2: action — параметр MIME (токен или quoted-string, любой регистр имени), а не подстрока; без action, пустой, повторный, внутри другого параметра, неверный тип — несогласованность', async () => {
  const body = env(NS12);
  const good = [`application/soap+xml; action="${NS}/M"`, `application/soap+xml;action=${'x'}`, 'APPLICATION/SOAP+XML; ACTION="a"', `application/soap+xml; charset=utf-8; action="a b"`, `application/soap+xml ; action = "a"`,
    'application/soap+xml; action="a\\"b"', `application/soap+xml; action="a"; charset=utf-8`];
  for (const contentType of good) { const r = await attempt('1.2', req12(body, contentType)); assert.equal(r.sent, 1, contentType); }
  const bad = ['application/soap+xml', 'application/soap+xml; charset=utf-8', 'application/soap+xml; xaction="a"', 'application/soap+xml; action', 'application/soap+xml; action=', 'application/soap+xml; action=""',
    'application/soap+xml; charset="; action=a"', 'application/soap+xml; charset="action=\\"x\\""', 'application/soap+xml; action="a"; action="b"', 'application/soap+xml; action="a"; ACTION="a"', 'application/soap+xml; action="a";',
    'application/soap+xml; action="a" junk', 'application/soap+xml; action="unterminated', 'application/soap+xml;; action="a"', 'application/soap+xmlx; action="a"', 'application/xml+soap; action="a"', 'text/xml; action="a"',
    'application/soap+xml/x; action="a"', '; action="a"', 'action="a"', 'application/soap+xml; action=a b'];
  for (const contentType of bad) { const r = await attempt('1.2', req12(body, contentType)); assert.equal(r.sent, 0, contentType); assert.equal(r.error?.code, 'soap_version_mismatch', contentType); }
});

test('Content-Type SOAP 1.1: text/xml с допустимыми параметрами; иной тип, дубль параметра, неверная грамматика — несогласованность', async () => {
  const body = env(NS11);
  for (const contentType of ['text/xml', 'text/xml; charset=utf-8', 'TEXT/XML;charset="utf-8"', 'text/xml ; charset = utf-8']) assert.equal((await attempt('1.1', req11(body, contentType))).sent, 1, contentType);
  for (const contentType of ['text/xmlx', 'text/html', 'application/soap+xml; action="a"', 'text/xml; charset', 'text/xml; charset=utf-8; charset=utf-16', 'text/xml; charset="x', 'text/xml;;', 'xtext/xml', 'text/']) {
    const r = await attempt('1.1', req11(body, contentType)); assert.equal(r.sent, 0, contentType); assert.equal(r.error?.code, 'soap_version_mismatch', contentType);
  }
  for (const soapAction of [`${NS}/M`, '"', '""', `"${NS}/M`, null]) { const r = await attempt('1.1', req11(body, CT11, soapAction)); assert.equal(r.sent, 0, String(soapAction)); }
});

test('Transfer-Encoding ответа: допустимо только chunked-кадрирование; gzip, список, identity и прочее — transport_failed/possibly_sent (двойник ответа)', async () => {
  const reply = (headers, raw = ['Content-Type', 'text/xml']) => (options, callback) => Object.assign(new EventEmitter(), {
    end() { queueMicrotask(() => { const res = Object.assign(new EventEmitter(), { statusCode: 200, headers, rawHeaders: raw }); callback(res); queueMicrotask(() => { res.emit('data', Buffer.from('<x/>')); res.emit('end'); res.emit('close'); }); }); },
    destroy() {},
  });
  // Часы транспорта зафиксированы, срок — 30 с по этим часам: ответ двойника приходит микрозадачами и не зависит от пауз раннера.
  const run = (headers) => createTransport(config('1.1'), { httpRequest: reply(headers), now: () => 0 })(req11(env(NS11)), { phase: 'method', deadlineMs: 30_000 });
  for (const value of ['chunked', 'Chunked', ' chunked ']) assert.equal((await run({ 'transfer-encoding': value })).status, 200, value);
  assert.equal((await run({})).status, 200);
  for (const value of ['gzip', 'gzip, chunked', 'chunked, gzip', 'identity', 'deflate', 'chunked, chunked', '', 'x']) {
    await assert.rejects(run({ 'transfer-encoding': value }), (error) => error.code === 'transport_failed' && error.delivery === 'possibly_sent', value);
  }
});
