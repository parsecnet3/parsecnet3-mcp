// Ключ `tls-ca-file` — доверие своему (самоподписанному) CA только одному экземпляру HTTPS; проверка сертификата остаётся включённой.
// Проверяется: путь относительно каталога файла настроек; строгий читатель PEM (1…64 блока CERTIFICATE, отказ приватному ключу, мусору и повреждённому блоку, без пути и содержимого в отказе);
// отказ при HTTP и без endpoint ДО открытия файла; доверие транспорта = корни процесса + файл (`ca`), rejectUnauthorized:true; изоляция экземпляров и неизменность глобального Agent
// на настоящем TLS-рукопожатии (три независимых сертификата и сертификат с неверным SAN; при неудаче доставлено ноль POST). Только синтетика и loopback.
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import type { ClientRequest } from 'node:http';
import https from 'node:https';
import { join, relative } from 'node:path';
import { getCACertificates } from 'node:tls';
import test from 'node:test';
import type { TestContext } from 'node:test';
import type { CaReader, JsonObject, KernelConfig, LaunchRefusalCode, Post, TransportConfig, TransportDoubles } from '../contracts/kernel.d.mts';
import { parseLaunch } from '../src/kernel/config.ts';
import { readCaFile, readConfigFile } from '../src/kernel/config-file.ts';
import { parseCaPem } from '../src/kernel/config-file-pem.ts';
import { describeRefusal } from '../src/kernel/config-help.ts';
import { LaunchRefusal, TransportFailure } from '../src/kernel/errors.ts';
import { createTransport } from '../src/kernel/transport.ts';
import { request as soapRequest } from './helpers/expected-xml.ts';
import { FixtureUnavailableError } from './helpers/soap-fixture.ts';
import { makeTempDir, mkdirInside, removeTempDir, writeInside } from './helpers/temp-tree.ts';
import { makeCertificates, startTlsServer } from './helpers/tls-fixture.ts';
import type { CertName, Certificates, CertsFor } from './helpers/tls-fixture.ts';

type Configured = { readonly config: KernelConfig };
type Served = { readonly config: KernelConfig & { readonly tlsCa: readonly string[] } };
/** `as WriteBytes`: `write` фикстуры типизирован строкой, но кладёт файл через `writeFile`, который принимает и байты (нужны не-UTF-8 байты). */
type WriteBytes = (name: string, content: string | Uint8Array) => Promise<string>;
type TlsServer = Awaited<ReturnType<typeof startTlsServer>>;
type FakeRequest = EventEmitter & { end: () => void; destroy: () => void };
type Seen = Omit<https.RequestOptions, 'agent'> & { agent: https.Agent };

const ENDPOINT = 'https://127.0.0.1:8443/IntegrationService.asmx';
const refusal = (code: LaunchRefusalCode, flag: string) => (error: unknown) => error instanceof LaunchRefusal && error.code === code && error.flag === flag;
const BEGIN = '-----BEGIN CERTIFICATE-----', END = '-----END CERTIFICATE-----';
const WIN = process.platform === 'win32';

async function withCerts<const T extends readonly CertName[], R>(t: TestContext, names: T, body: (material: Certificates<CertsFor<T>>) => Promise<R>): Promise<R | undefined> {
  let material: Certificates<CertsFor<T>>;
  try { material = await makeCertificates(names); } catch (error) { if (error instanceof FixtureUnavailableError) { t.skip(error.message); return undefined; } throw error; }
  try { return await body(material); } finally { await material.cleanup(); }
}
const wrap = (der64: string, width = 64) => `${BEGIN}\n${(der64.match(new RegExp(`.{1,${width}}`, 'g')) as RegExpMatchArray).join('\n')}\n${END}\n`;
const der64Of = (pem: string) => pem.replace(BEGIN, '').replace(END, '').replaceAll(/\s/g, '');
const noLeak = (error: LaunchRefusal, ...secrets: string[]) => {
  const text = `${error.message}\n${describeRefusal(error)}\n${JSON.stringify({ ...error })}`;
  for (const secret of secrets) assert.ok(!text.includes(secret), 'в отказе нет пути и содержимого файла');
};

test('ca_path_relative_to_config: относительный путь tls-ca-file — от каталога файла настроек (не от рабочего каталога); абсолютный — как есть; чтение один раз на запуск, включая предпросмотр', async (t) => {
  await withCerts(t, ['A', 'B'], async ({ certs }) => {
    const root = makeTempDir('pn3-ca-rel-');
    try {
      mkdirInside(root, 'conf/sub');
      writeInside(root, 'conf/sub/ca.pem', certs.A.certPem);
      writeInside(root, 'conf/up.pem', certs.B.certPem);
      const settings = join(root, 'conf', 'c.json');
      const launch = async (extra: JsonObject, args: string[] = []) => {
        writeInside(root, 'conf/c.json', JSON.stringify({ endpoint: ENDPOINT, ...extra }));
        return parseLaunch([...args, `--config=${settings}`], {}, readConfigFile, readCaFile) as Promise<Served>;   // `as`: во всех вызовах файл с endpoint и tls-ca-file — результат serve с сертификатами
      };
      assert.equal(process.cwd().startsWith(join(root, 'conf')), false, 'рабочий каталог — не каталог файла настроек');
      assert.deepEqual([...(await launch({ 'tls-ca-file': 'sub/ca.pem' })).config.tlsCa], [new (await import('node:crypto')).X509Certificate(certs.A.certPem).toString()]);
      if (WIN) assert.equal((await launch({ 'tls-ca-file': 'sub\\ca.pem' })).config.tlsCa.length, 1, 'обратная косая черта Windows (на POSIX — обычный символ имени)');
      assert.equal((await launch({ 'tls-ca-file': './sub/../up.pem' })).config.tlsCa.length, 1, 'точечные сегменты внутри каталога файла');
      // полный локальный путь допустим только с диском Windows; абсолютный путь POSIX отвергается по документированному правилу (docs/*/configuration.md)
      if (WIN) assert.equal((await launch({ 'tls-ca-file': certs.B.certFile })).config.tlsCa.length, 1, 'абсолютный путь');
      else await assert.rejects(launch({ 'tls-ca-file': certs.B.certFile }), refusal('config_invalid_value', 'tls-ca-file'));
      // путь от рабочего каталога не используется: файла рядом с cwd нет
      await assert.rejects(launch({ 'tls-ca-file': join('conf', 'sub', 'ca.pem') }), refusal('config_unreadable', 'tls-ca-file'));
      await assert.rejects(launch({ 'tls-ca-file': 'missing.pem' }), (error: LaunchRefusal) => { noLeak(error, 'missing.pem', root); return refusal('config_unreadable', 'tls-ca-file')(error); });
      // предпросмотр читает файл ровно один раз и не хранит ни сертификатов, ни путей
      let reads = 0;
      const counting = async (...args: Parameters<CaReader>) => { reads += 1; return readCaFile(...args); };
      writeInside(root, 'conf/c.json', JSON.stringify({ endpoint: ENDPOINT, 'tls-ca-file': 'sub/ca.pem' }));
      const preview = await parseLaunch(['--preview', `--config=${settings}`], {}, readConfigFile, counting) as Configured;   // `as`: режим предпросмотра — конфигурация есть (у справки `config: null`)
      assert.equal(reads, 1);
      assert.ok(!('tlsCa' in preview.config) && !JSON.stringify(preview).includes('sub'));
      assert.equal(((await parseLaunch([`--config=${settings}`], {}, readConfigFile, counting)) as Served).config.tlsCa.length, 1);   // `as`: режим serve с ключом tls-ca-file — сертификаты есть
      assert.equal(reads, 2);
    } finally { removeTempDir(root); }
  });
});

test('pem_key_or_trailer_refused: приватный ключ, текст до и после блока, оборванный или повреждённый блок, не X.509, 0 и 65 блоков — config_invalid_value по tls-ca-file без пути и содержимого', async (t) => {
  await withCerts(t, ['A', 'B'], async ({ certs, dir, write }) => {
    const a = certs.A.certPem, b = certs.B.certPem, key = certs.A.key.toString();
    const body = der64Of(a);
    const der = Buffer.from(body, 'base64');
    const bad = new Map([
      ['только приватный ключ', key], ['сертификат и приватный ключ', `${a}${key}`], ['приватный ключ перед сертификатом', `${key}${a}`],
      ['мусор после блока', `${a}trailer`], ['текст перед блоком', `text\n${a}`], ['пробелы в строке тела', a.split('\n').map((line, index) => (index === 1 ? `  ${line}` : line)).join('\n')],
      ['оборван без END', `${BEGIN}\n${body}\n`], ['нет BEGIN', `${body}\n${END}\n`], ['повреждено основание base64', wrap(`${body.slice(0, 40)}!${body.slice(41)}`)],
      ['неканонический base64', wrap(body.replace(/=+$/, '') + (body.endsWith('=') ? '' : 'A'))], ['base64 не DER', wrap(Buffer.from('это не сертификат X.509').toString('base64'))],
      ['пустой блок', `${BEGIN}\n${END}\n`], ['пустой файл', ''], ['только пробелы', ' \n\n'], ['иной тип PEM', a.replaceAll('CERTIFICATE', 'TRUSTED CERTIFICATE')],
      ['вложенный BEGIN', `${BEGIN}\n${BEGIN}\n${body}\n${END}\n`], ['65 блоков', a.repeat(65)], ['цепочка с мусором между блоками', `${a}# комментарий\n${b}`],
      ['строка длиннее предела', `${BEGIN}\n${'A'.repeat(2000)}\n${END}\n`],
      // Хвост после сертификата: base64 канонический, но внутри декодированного блока после DER сертификата остался хвост (разбор X509Certificate его принимает, raw короче блока)
      ['хвост 1 байт после DER', wrap(Buffer.concat([der, Buffer.from([0])]).toString('base64'))],
      ['хвост 5 байт после DER', wrap(Buffer.concat([der, Buffer.from('trail')]).toString('base64'))],
      ['хвост — второй DER', wrap(Buffer.concat([der, der]).toString('base64'))],
    ]);
    // абсолютный путь допустим только с диском Windows; на POSIX читаем тот же файл относительным путём от каталога файла настроек
    const ref = (file: string) => (WIN ? file : relative(dir, file) || '.');
    for (const [name, text] of bad) {
      assert.throws(() => parseCaPem(text), refusal('config_invalid_value', 'tls-ca-file'), name);
      const file = ref(await write('case.pem', text));
      await assert.rejects(readCaFile(join(dir, 'c.json'), file), (error: LaunchRefusal) => { noLeak(error, file, body.slice(10, 30), 'trailer'); return refusal('config_invalid_value', 'tls-ca-file')(error); }, name);
    }
    // допустимые формы: один блок, цепочка, 64 блока, пустые строки между блоками, CRLF, строки тела другой ширины
    assert.equal(parseCaPem(a).length, 1, 'исходный сертификат (без хвоста) принимается');
    assert.equal(parseCaPem(`${a}\n\n${b}`).length, 2, 'пустые строки между блоками');
    assert.equal(parseCaPem(`\n\n${a}\n`).length, 1, 'пустые строки по краям');
    assert.equal(parseCaPem(a.replaceAll('\n', '\r\n')).length, 1, 'CRLF');
    assert.equal(parseCaPem(wrap(body, 76)).length, 1, 'ширина строки 76');
    assert.equal(parseCaPem(a.repeat(64)).length, 1, '64 блока (повтор одного сертификата сводится к одному)');
    assert.ok(parseCaPem(`${a}${b}`).every((pem) => pem.startsWith(BEGIN)));
    assert.ok(Object.isFrozen(parseCaPem(a)));
    // не UTF-8, слишком большой файл, каталог и устройство
    await assert.rejects(readCaFile(join(dir, 'c.json'), ref(await (write as WriteBytes)('bin.pem', Buffer.from([0xff, 0xfe, 0x00, 0x80])))), refusal('config_invalid_value', 'tls-ca-file'));
    await assert.rejects(readCaFile(join(dir, 'c.json'), ref(await write('big.pem', `${a}${'#'.repeat(1024 * 1024)}`))), refusal('config_too_large', 'tls-ca-file'));
    await assert.rejects(readCaFile(join(dir, 'c.json'), ref(dir)), refusal('config_unreadable', 'tls-ca-file'));
    // имя устройства — обычный относительный путь, отвергает ФС-слой (config_unreadable); UNC и потоки NTFS отвергает классификация до ФС (config_invalid_value)
    await assert.rejects(readCaFile(join(dir, 'c.json'), 'CON'), refusal('config_unreadable', 'tls-ca-file'));
    for (const path of ['\\\\host\\share\\ca.pem', 'ca.pem:stream']) await assert.rejects(readCaFile(join(dir, 'c.json'), path), refusal('config_invalid_value', 'tls-ca-file'));
    // тексты отказов по паре «код/ключ» — про сертификаты, а не про файл настроек
    assert.match(describeRefusal(new LaunchRefusal({ code: 'config_invalid_value', flag: 'tls-ca-file' })), /^Ошибка запуска \[config_invalid_value\]: ключ tls-ca-file: файл сертификатов CA не содержит допустимых сертификатов\. Подсказка: .*1 до 64 блоков CERTIFICATE/);
    assert.match(describeRefusal(new LaunchRefusal({ code: 'config_too_large', flag: 'tls-ca-file' })), /сертификатов CA больше 1 МиБ/);
    assert.match(describeRefusal(new LaunchRefusal({ code: 'config_unreadable', flag: 'tls-ca-file' })), /сертификатов CA недоступен/);
  });
});

test('http_ca_rejected_before_io: tls-ca-file при HTTP-адресе и без endpoint — flag_conflict до открытия файла (читатель не вызывается); при HTTPS — читается один раз', async () => {
  const tripwire = async () => assert.fail('PEM не должен читаться');
  const launch = (settings: JsonObject, readCa: CaReader = tripwire, args: string[] = []) => parseLaunch([...args, '--config=c.json'], {}, async () => settings, readCa);
  const withCa = { 'tls-ca-file': 'ca.pem' };
  await assert.rejects(launch({ ...withCa }), refusal('flag_conflict', 'tls-ca-file'), 'без endpoint');
  await assert.rejects(launch({ ...withCa }, tripwire, ['--preview']), refusal('flag_conflict', 'tls-ca-file'), 'без endpoint, предпросмотр');
  await assert.rejects(launch({ ...withCa, endpoint: 'http://127.0.0.1:9/S.asmx', 'allow-insecure-http': true }), refusal('flag_conflict', 'tls-ca-file'), 'HTTP loopback');
  await assert.rejects(launch({ ...withCa, endpoint: 'http://example.test/S.asmx', 'allow-insecure-http': true, 'allow-remote-http': true }), refusal('flag_conflict', 'tls-ca-file'), 'HTTP удалённый');
  // настоящий читатель: файла нет, но отказ — flag_conflict, а не config_unreadable: значит, файл не открывался
  await assert.rejects(parseLaunch(['--config=c.json'], {}, async () => ({ ...withCa, endpoint: 'http://127.0.0.1:9/S.asmx', 'allow-insecure-http': true }), readCaFile), refusal('flag_conflict', 'tls-ca-file'));
  // порядок проверок: недопустимый адрес и HTTP без разрешения называются раньше, чем ключ сертификата
  await assert.rejects(launch({ ...withCa, endpoint: 'bad' }), refusal('invalid_endpoint', 'endpoint'));
  await assert.rejects(launch({ ...withCa, endpoint: 'http://127.0.0.1:9/S.asmx' }), refusal('insecure_http_denied', 'allow-insecure-http'));
  const calls: Parameters<CaReader>[] = [];
  const pem = [`${BEGIN}\nAAAA\n${END}\n`];
  const result = await launch({ ...withCa, endpoint: ENDPOINT }, async (...args: Parameters<CaReader>) => { calls.push(args); return pem; }) as Served;   // `as`: режим serve с ключом tls-ca-file — сертификаты есть
  assert.deepEqual(calls, [['c.json', 'ca.pem']], 'читатель получает путь файла настроек и значение ключа');
  assert.deepEqual([...result.config.tlsCa], pem);
  assert.ok(Object.isFrozen(result.config.tlsCa));
  assert.match(describeRefusal(new LaunchRefusal({ code: 'flag_conflict', flag: 'tls-ca-file' })), /^Ошибка запуска \[flag_conflict\]: ключ tls-ca-file: сертификат CA указан без HTTPS-адреса\. Подсказка: /);
  for (const bad of [5, '', 'a\u0000b', 'p'.repeat(4097), null]) await assert.rejects(launch({ ...withCa, endpoint: ENDPOINT, 'tls-ca-file': bad }, tripwire), refusal('config_invalid_value', 'tls-ca-file'));
  // транспорт: поле tlsCa для HTTP недопустимо вовсе
  assert.throws(() => createTransport({ endpoint: 'http://127.0.0.1:9/S.asmx', soap: '1.1', 'allow-insecure-http': true, 'allow-remote-http': false, tlsCa: pem, budgets: BUDGETS }), TypeError);
});

const BUDGETS: TransportConfig['budgets'] = { 'max-soap-request': 1 << 20, 'max-soap-response': 1 << 20, 'timeout-ms': [3000, 5000, 3000] };
const transportOf = (endpoint: string, tlsCa: unknown, deps?: TransportDoubles) => createTransport({ endpoint, soap: '1.1', 'allow-insecure-http': false, 'allow-remote-http': false, ...(tlsCa === undefined ? {} : { tlsCa }) as { tlsCa?: readonly string[] }, budgets: BUDGETS }, deps);   // `as`: тесты нарочно передают недопустимые формы `tlsCa` — транспорт обязан их отвергнуть
const ping = (post: Post) => post({ version: '1.1', contentType: 'text/xml; charset=utf-8', soapAction: '"http://parsec.ru/Parsec3IntergationService/GetVersion"', body: new Uint8Array(Buffer.from(soapRequest({ version: '1.1', method: 'GetVersion' }), 'utf8')) },
  { phase: 'method', deadlineMs: performance.now() + 60_000 });   // верхний предел (рукопожатие TLS на загруженном раннере), а не предмет проверки
const failed = (promise: Promise<unknown>) => promise.then(() => assert.fail('ожидался отказ транспорта'), (error: unknown) => { assert.ok(error instanceof TransportFailure, 'TransportFailure'); assert.deepEqual([error.code, error.delivery, error.outcome], ['transport_failed', 'not_sent', 'not_sent']); return error; });

test('transport_ca_option: ca = корни процесса (getCACertificates(default)) + сертификаты файла; без поля ca не передаётся; rejectUnauthorized и minVersion на месте', async (t) => {
  await withCerts(t, ['B'], async ({ certs }) => {
    const seen: Seen[] = [];
    const httpsRequest = (options: https.RequestOptions | string | URL) => {
      seen.push(options as Seen);   // `as`: транспорт всегда передаёт объект параметров с собственным Agent
      const req = new EventEmitter() as FakeRequest;
      req.end = () => queueMicrotask(() => req.emit('error', new Error('синтетический отказ')));
      req.destroy = () => {};
      return req as ClientRequest;
    };
    const filePem = parseCaPem(certs.B.certPem);
    await failed(ping(transportOf(ENDPOINT, filePem, { httpsRequest })));
    await failed(ping(transportOf(ENDPOINT, undefined, { httpsRequest })));
    const [withCa, without] = seen.map((options) => options.agent.options) as [https.AgentOptions, https.AgentOptions];   // `as`: сделано ровно два запроса
    const defaults = getCACertificates('default');
    assert.ok(defaults.length > 50, 'встроенные корни процесса присутствуют');
    assert.deepEqual(withCa.ca, [...defaults, ...filePem], 'доверие = корни процесса + файл');
    assert.equal(without.ca, undefined, 'без ключа ca не передаётся (корни процесса и NODE_EXTRA_CA_CERTS остаются как есть)');
    for (const options of [withCa, without, (seen as [Seen, Seen])[0], (seen as [Seen, Seen])[1]]) assert.equal(options.rejectUnauthorized, true);
    for (const options of [withCa, without]) assert.equal(options.minVersion, 'TLSv1.2');
    assert.ok((seen as [Seen, Seen])[0].agent !== (seen as [Seen, Seen])[1].agent, 'у каждого запроса свой Agent');
    // форма поля — контракт: пустой массив, не-PEM и более 64 элементов отвергаются до создания Agent
    for (const bad of [[], ['text'], [filePem[0], 5], 'x', Array(65).fill(filePem[0])]) assert.throws(() => transportOf(ENDPOINT, bad, { httpsRequest }), TypeError);
  });
});

test('instance_ca_isolation, wrong_san_zero_post: на настоящем TLS каждый экземпляр доверяет только своему файлу; чужой, третий и неверный по SAN сертификаты не проходят — ноль POST; глобальный Agent не меняется', async (t) => {
  await withCerts(t, ['B', 'C', 'W'], async ({ certs }) => {
    const servers = {} as Record<'B' | 'C' | 'W', TlsServer>;   // `as`: заполняется в цикле ниже до первого обращения; закрываются только созданные
    try {
      for (const name of ['B', 'C', 'W'] as const) servers[name] = await startTlsServer(certs[name]);
      const pemOf = (name: 'B' | 'C' | 'W') => parseCaPem(certs[name].certPem);
      const posts = () => ({ B: servers.B.counters().posts, C: servers.C.counters().posts, W: servers.W.counters().posts });
      const globalBefore = JSON.stringify({ ca: https.globalAgent.options.ca ?? null, reject: https.globalAgent.options.rejectUnauthorized ?? null });
      const withB = transportOf(servers.B.endpoint, pemOf('B'));
      const withBForC = transportOf(servers.C.endpoint, pemOf('B'));
      const plainForB = transportOf(servers.B.endpoint, undefined);
      const withC = transportOf(servers.C.endpoint, pemOf('C'));
      const withWForW = transportOf(servers.W.endpoint, pemOf('W'));
      const withBForW = transportOf(servers.W.endpoint, pemOf('B'));

      assert.equal((await ping(withB)).status, 200, 'положительный контроль: B доверен по файлу');
      assert.equal((await ping(withC)).status, 200, 'положительный контроль: C доверен по своему файлу');
      assert.deepEqual(posts(), { B: 1, C: 1, W: 0 });
      await failed(ping(withBForC));       // сертификат сервера C не доверен экземпляру с файлом B
      await failed(ping(plainForB));       // экземпляру без файла доверие B не передаётся
      await failed(ping(withWForW));       // файл содержит именно сертификат сервера W, но SAN не соответствует 127.0.0.1 → проверка имени отказывает
      await failed(ping(withBForW));
      assert.deepEqual(posts(), { B: 1, C: 1, W: 0 }, 'при отказе проверки доставлено ноль POST');
      assert.equal((await ping(withB)).status, 200, 'отказы соседей не ломают доверенный экземпляр');
      assert.equal(servers.W.counters().tls, 0, 'рукопожатие с неверным SAN не завершается принятым соединением');
      assert.equal(JSON.stringify({ ca: https.globalAgent.options.ca ?? null, reject: https.globalAgent.options.rejectUnauthorized ?? null }), globalBefore, 'глобальный Agent не изменён');
      // изменение массива-источника после создания не расширяет доверие экземпляра
      const mutable = [...pemOf('B')];
      const frozenAtCreation = transportOf(servers.B.endpoint, mutable);
      mutable.splice(0, mutable.length, ...pemOf('C'));
      assert.equal((await ping(frozenAtCreation)).status, 200);
    } finally {
      for (const server of Object.values(servers)) await server.close();
    }
  });
});
