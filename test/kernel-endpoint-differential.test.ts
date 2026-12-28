// Слой запуска/конфигурации/транспорта: ДИФФЕРЕНЦИАЛЬНЫЙ набор адресов для двух реализаций проверки endpoint — parseLaunch (config-endpoint.ts) и транспорт (transport-endpoint.ts): граф ядра требует две копии,
// поэтому на одном наборе входов они обязаны принимать и отвергать ОДНО И ТО ЖЕ и одинаково классифицировать loopback. Сеть не используется (транспорт только собирается).
import assert from 'node:assert/strict';
import test from 'node:test';
import type { TransportConfig } from '../contracts/kernel.d.mts';
import type { ParsedEndpoint } from '../src/kernel/config-endpoint.ts';
import { installLimitsDouble } from './helpers/limits-hook.ts';

installLimitsDouble();
const { parseEndpoint, endpointRefusal } = await import('../src/kernel/config-endpoint.ts');
const { createTransport } = await import('../src/kernel/transport.ts');

const BUDGETS: TransportConfig['budgets'] = { 'max-soap-request': 4096, 'max-soap-response': 4096, 'timeout-ms': [1, 1, 1] };
const build = (endpoint: string, flags: boolean) => createTransport({ endpoint, soap: '1.1', 'allow-insecure-http': flags, 'allow-remote-http': flags, budgets: BUDGETS });
const accepts = (endpoint: string) => { try { build(endpoint, endpoint.startsWith('http://')); return true; } catch (error) { if (error instanceof TypeError) return false; throw error; } };
const ok = ['https://example.test/S.asmx', 'https://example.test:8443/a/b/Service.asmx', 'https://EXAMPLE.test/S.asmx', 'https://127.0.0.1:9/S.asmx', 'https://[::1]:9/S.asmx', 'https://[2001:db8::1]/S.asmx',
  'http://127.0.0.1:9/S.asmx', 'http://[::1]/S.asmx', 'http://example.test/S.asmx', 'http://localhost:9/S.asmx', 'https://a.b.c.d.example.test/p/S.ASMX', 'https://h.test/_x/S-1.asmx', 'https://h.test:65535/S.asmx'];
const bad = [
  // сокращённые и неканонические формы хоста, которые WHATWG молча переписывает
  'http://127.1/S.asmx', 'http://127.0.1/S.asmx', 'http://0x7f.0.0.1/S.asmx', 'http://0177.0.0.1/S.asmx', 'http://2130706433/S.asmx', 'http://017700000001/S.asmx', 'https://127.1/S.asmx', 'https://0x7f000001/S.asmx',
  'http://[0:0:0:0:0:0:0:1]/S.asmx', 'http://[::0001]/S.asmx', 'http://[::ffff:127.0.0.1]/S.asmx', 'http://[::1]:/S.asmx', 'http://127.0.0.1:/S.asmx', 'https://h.test:/S.asmx',
  // порты
  'https://h.test:0/S.asmx', 'https://h.test:00080/S.asmx', 'https://h.test:65536/S.asmx', 'https://h.test:-1/S.asmx', 'https://h.test:+1/S.asmx', 'https://h.test:1e3/S.asmx', 'https://h.test:80:80/S.asmx',
  // схема и форма
  'ftp://h.test/S.asmx', 'HTTPS://h.test/S.asmx', 'Https://h.test/S.asmx', 'https:h.test/S.asmx', 'https:///S.asmx', 'https://', 'https://h.test', 'https://h.test/', 'https://h.test/S.txt', 'https://h.test/S.asmx/',
  'https://h.test/.asmx', 'https://h.test//S.asmx', 'https://h.test/a//S.asmx', 'https://h.test/a/../S.asmx', 'https://h.test/./S.asmx', 'https://h.test/%41.asmx', 'https://h.test/S.asmx?x=1', 'https://h.test/S.asmx#f',
  'https://u@h.test/S.asmx', 'https://u:p@h.test/S.asmx', 'https://h.test\\S.asmx', 'https://h.test/S.asmx;x', 'https://h.test/S.asmx ', ' https://h.test/S.asmx', 'https://h.test/S\u0000.asmx', 'https://h.test/Ж.asmx',
  'https://-h.test/S.asmx', 'https://h-.test/S.asmx', 'https://h..test/S.asmx', 'https://.h.test/S.asmx', `https://${'a'.repeat(64)}.test/S.asmx`, `https://${'a.'.repeat(130)}test/S.asmx`, `https://h.test/${'a'.repeat(600)}/S.asmx`,
  'https://[::1/S.asmx', 'https://::1/S.asmx', 'https://[zz]/S.asmx', 'https://[]/S.asmx', '', 'x', 'http://', 'http://h.test/S.asmx\n', 'https://h.test/S.asmx\r\nX: 1',
];

test('дифференциальный набор: parseLaunch и транспорт принимают и отвергают одни и те же адреса (допустимые — принять, неканонические и нарушающие правила — отвергнуть обеими)', () => {
  for (const endpoint of ok) {
    assert.notEqual(parseEndpoint(endpoint), null, `config принимает ${endpoint}`);
    assert.equal(accepts(endpoint), true, `транспорт принимает ${endpoint}`);
  }
  for (const endpoint of bad) {
    assert.equal(parseEndpoint(endpoint), null, `config отвергает ${JSON.stringify(endpoint).slice(0, 70)}`);
    assert.equal(accepts(endpoint), false, `транспорт отвергает ${JSON.stringify(endpoint).slice(0, 70)}`);
  }
});

test('дифференциальная классификация HTTP: loopback определяется по ИСХОДНОМУ хосту в обеих реализациях; удалённый HTTP без второго флага отвергается транспортом ровно там, где запуск требует remote', () => {
  const only = (endpoint: string) => createTransport({ endpoint, soap: '1.1', 'allow-insecure-http': true, 'allow-remote-http': false, budgets: BUDGETS });
  for (const endpoint of ok.filter((value) => value.startsWith('http://'))) {
    const loopback = (parseEndpoint(endpoint) as ParsedEndpoint).loopback;   // `as`: допустимые адреса набора `ok` разбираются успешно (проверено в первом тесте)
    assert.equal(endpointRefusal(endpoint, true, false) === null, loopback, `запуск: ${endpoint}`);
    if (loopback) assert.equal(typeof only(endpoint), 'function');
    else assert.throws(() => only(endpoint), TypeError, `транспорт: ${endpoint}`);
    assert.equal(endpointRefusal(endpoint, true, true), null);
    assert.equal(endpointRefusal(endpoint, false, false)?.code, 'insecure_http_denied');
  }
  for (const endpoint of ['http://127.1/S.asmx', 'http://0x7f.0.0.1/S.asmx', 'http://[::ffff:127.0.0.1]/S.asmx']) {
    assert.equal(endpointRefusal(endpoint, true, true)?.code, 'invalid_endpoint', `запуск не ослаблен: ${endpoint}`);
    assert.throws(() => only(endpoint), TypeError);
  }
});
