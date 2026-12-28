// Пример-тест тестовой оснастки: withSoapFixture (test/helpers/soap-fixture.ts) — точные POST, счётчики TCP/TLS, очистка своих ресурсов.
// Клиентом служит сам тест (node:http/https), штатный процесс не запускается. При REQUIRE_LOOPBACK_TLS=1 отсутствие OpenSSL — провал.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { request as httpRequest } from 'node:http';
import type { IncomingHttpHeaders } from 'node:http';
import { request as httpsRequest } from 'node:https';
import test from 'node:test';
import type { TestContext } from 'node:test';
import { FixtureUnavailableError, ROUTE, SLICE_BYTES, withSoapFixture, writeInSlices } from './helpers/soap-fixture.ts';
import type { FixtureOptions, FixturePost, SoapFixture } from './helpers/soap-fixture.ts';
import { fault, request, response } from './helpers/expected-xml.ts';

/** Куда стучится `post`: поля макета, достаточные для запроса (после `run` макет уже закрыт, тест держит только копию адреса). */
type PostTarget = Partial<Pick<SoapFixture, 'protocol' | 'host' | 'port' | 'route'>>;
type PostResult = { status: number | undefined; headers: IncomingHttpHeaders; body: string };
function post(fx: PostTarget, body: string, { headers = {}, ca }: { headers?: Record<string, string>; ca?: Buffer } = {}) {
  const send = fx.protocol === 'https' ? httpsRequest : httpRequest;
  return new Promise<PostResult>((resolve, reject) => {
    const req = send({ host: fx.host, port: fx.port, path: fx.route, method: 'POST', agent: false, ca, headers: { 'Content-Length': Buffer.byteLength(body), ...headers } }, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (c: Buffer) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks).toString('utf8') }));
    });
    req.on('error', reject);
    req.end(body);
  });
}
async function tlsOrSkip(t: TestContext, body: () => Promise<unknown>) {
  try { return await body(); } catch (error) { if (error instanceof FixtureUnavailableError) { t.skip(error.message); return undefined; } throw error; }
}

test('HTTP: точные принятые POST, ответы по порядку, 1.2, обрыв, пустая очередь → 500 и счётчик непредвиденных', async () => {
  const sent = request({ version: '1.2', method: 'M', fields: [['a', 'x&y']] });
  const { result, posts, counters } = await withSoapFixture({
    version: '1.2', protocol: 'http',
    replies: [response({ version: '1.2', method: 'M', contents: '<MResult>ok</MResult>' }), { status: 500, body: fault({ version: '1.2', text: 'MARK' }) }, { destroy: true }],
  }, async (fx) => {
    assert.equal(fx.endpoint, `http://127.0.0.1:${fx.port}${ROUTE}`);
    assert.equal(fx.caFile, null);
    const headers = { 'Content-Type': 'application/soap+xml; charset=utf-8; action="http://x/M"' };
    const first = await post(fx, sent, { headers });
    const second = await post(fx, sent, { headers });
    await assert.rejects(post(fx, sent, { headers }));          // destroy: соединение оборвано, ответа нет
    const fourth = await post(fx, 'extra', { headers });          // ответы кончились
    return { first, second, fourth, during: fx.counters(), live: fx.posts.length };
  });
  assert.equal(result.first.status, 200);
  assert.match(result.first.headers['content-type'] as string, /^application\/soap\+xml/);   // `as`: заголовок один (ответ макета задаёт его сам)
  assert.equal(result.second.status, 500);
  assert.match(result.second.body, /MARK/);
  assert.equal(result.fourth.status, 500);
  assert.equal(posts.length, 4);
  assert.deepEqual(posts.map((p) => [p.method, p.url, p.text]), [['POST', ROUTE, sent], ['POST', ROUTE, sent], ['POST', ROUTE, sent], ['POST', ROUTE, 'extra']]);
  assert.equal((posts[0] as FixturePost).headers['content-type'], 'application/soap+xml; charset=utf-8; action="http://x/M"');
  assert.deepEqual((posts[0] as FixturePost).body, Buffer.from(sent));   // `as`: число POST проверено выше (4)
  assert.deepEqual(counters, { tcp: 4, tls: 0, posts: 4, unexpected: 1, oversize: 0 });
  assert.equal(result.live, 4, 'fx.posts — живой массив, виден тесту во время run');
  assert.deepEqual(result.during, { tcp: 4, tls: 0, posts: 4, unexpected: 1, oversize: 0 });
});

test('HTTP: функция ответов и задержка; после run слушатель закрыт (очистка своих ресурсов)', async () => {
  const seen: PostTarget = {};
  const { result } = await withSoapFixture({ version: '1.1', replies: (p, i) => ({ body: `n${i}:${p.text.length}`, delayMs: 5, status: 200 }) }, async (fx) => {
    Object.assign(seen, { port: fx.port, host: fx.host, route: fx.route, protocol: fx.protocol });
    return (await post(fx, 'abc')).body;
  });
  assert.equal(result, 'n0:3');
  await assert.rejects(post({ ...seen }, 'abc'), (error: NodeJS.ErrnoException) => error.code === 'ECONNREFUSED');
  await assert.rejects(withSoapFixture({ version: '2.0' as string } as FixtureOptions, async () => {}), RangeError);   // `as`: заведомо недопустимое значение версии — проверяется отказ
  await assert.rejects(withSoapFixture({ protocol: 'ftp' as string } as FixtureOptions, async () => {}), RangeError);   // `as`: заведомо недопустимый протокол — проверяется отказ
});

test('HTTPS: самоподписанный сертификат с SAN IP, доверие по явному CA; без доверия запрос не доставляется (TCP есть, TLS и POST — нет)', async (t) => {
  await tlsOrSkip(t, async () => {
    const reply = response({ method: 'M', contents: '<MResult>1</MResult>' });
    const { result, posts, counters } = await withSoapFixture({ protocol: 'https', replies: [reply] }, async (fx) => {
      assert.match(fx.endpoint, /^https:\/\/127\.0\.0\.1:\d+\/IntegrationService\.asmx$/);
      assert.ok(fx.caFile);
      assert.deepEqual(Object.keys(fx.childEnv()).includes('NODE_EXTRA_CA_CERTS'), true);
      assert.deepEqual(Object.keys(fx.childEnv({ trust: false })).includes('NODE_EXTRA_CA_CERTS'), false);
      const before = fx.counters();
      await assert.rejects(post(fx, 'untrusted'), (error: NodeJS.ErrnoException) => /self[- ]signed|SELF_SIGNED|unable to verify|UNABLE_TO_VERIFY/i.test(`${error.code} ${error.message}`));
      const afterUntrusted = fx.counters();
      const ok = await post(fx, request({ method: 'M' }), { ca: await readFile(fx.caFile) });
      return { before, afterUntrusted, ok, caFileDuring: fx.caFile };
    });
    assert.equal(result.before.posts, 0);
    assert.equal(result.afterUntrusted.posts, 0, 'без доверия POST не доставляется');
    assert.equal(result.afterUntrusted.tls, 0, 'рукопожатие не завершено');
    assert.ok(result.afterUntrusted.tcp >= 1, 'TCP-соединение было');
    assert.equal(result.ok.status, 200);
    assert.deepEqual(posts.map((p) => p.text), [request({ method: 'M' })]);
    assert.equal(counters.tls, 1);
    assert.equal(counters.posts, 1);
    await assert.rejects(readFile(result.caFileDuring), { code: 'ENOENT' }); // временный каталог удалён
  });
});

test('сырые байты и заголовки: граничный UTF-8, некорректный UTF-8, дубли Content-Type, неполное тело, обрыв', async () => {
  const boundary = Buffer.from([0x3c, 0x61, 0x3e, 0xf0, 0x9f, 0x98, 0x80, 0x3c, 0x2f, 0x61, 0x3e]); // <a>😀</a>: 4-байтовый символ
  const invalid = Buffer.from([0x3c, 0x61, 0x3e, 0xc3, 0x28, 0x3c, 0x2f, 0x61, 0x3e]);             // недопустимая последовательность
  const { result } = await withSoapFixture({
    replies: [
      { body: boundary }, { body: invalid },
      { headersRaw: ['Content-Type', 'text/xml', 'Content-Type', 'application/soap+xml', 'Content-Length', '2'], body: 'ok' },
      { body: 'abc', declaredLength: 10, destroyAfterBody: true },
    ],
  }, async (fx) => {
    const raw = (body = 'x') => new Promise<{ rawHeaders: string[]; bytes: Buffer; complete: boolean }>((resolve, reject) => {
      const req = httpRequest({ host: fx.host, port: fx.port, path: fx.route, method: 'POST', agent: false, headers: { 'Content-Length': Buffer.byteLength(body) } }, (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('aborted', () => reject(new Error('aborted')));
        res.on('error', reject);
        res.on('end', () => resolve({ rawHeaders: res.rawHeaders, bytes: Buffer.concat(chunks), complete: res.complete }));
      });
      req.on('error', reject);
      req.end(body);
    });
    const first = await raw(), second = await raw(), third = await raw();
    await assert.rejects(raw(), /aborted|socket hang up|ECONNRESET/, 'неполное тело — ошибка клиента');
    return { first, second, third };
  });
  assert.deepEqual(result.first.bytes, boundary);
  assert.equal(new TextDecoder('utf-8', { fatal: true }).decode(result.first.bytes), '<a>😀</a>');
  assert.deepEqual(result.second.bytes, invalid);
  assert.throws(() => new TextDecoder('utf-8', { fatal: true }).decode(result.second.bytes), TypeError);
  const types = result.third.rawHeaders.flatMap((v, i, all) => (i % 2 === 0 && v.toLowerCase() === 'content-type' ? [all[i + 1]] : []));
  assert.deepEqual(types, ['text/xml', 'application/soap+xml'], 'дубли Content-Type не склеены');
});

test('предел размера POST: по умолчанию 4 МиБ, управляемый до 32 МиБ; превышение обрывает соединение и не фиксируется; границы параметра', { timeout: 120_000 }, async () => {
  // The client never waits without a limit: a connection that the server dropped but the client did not notice counts as error after the guard time, the test itself has a hard timeout.
  const send = (fx: SoapFixture, size: number) => new Promise<number | string | undefined>((resolve) => {
    let settled = false;
    const settle = (value: number | string | undefined) => { if (settled) return; settled = true; clearTimeout(guard); resolve(value); };
    const req = httpRequest({ host: fx.host, port: fx.port, path: fx.route, method: 'POST', agent: false, headers: { 'Content-Length': size } }, (res) => { res.resume(); res.on('end', () => settle(res.statusCode)); res.on('error', () => settle('error')); });
    const guard = setTimeout(() => { req.destroy(); settle('error'); }, 20_000);
    req.on('error', () => settle('error'));
    // in slices: this client and the fixture share one thread, a multi-MiB synchronous write would wait for a reader that cannot run (see writeInSlices)
    void writeInSlices(req, Buffer.alloc(size, 0x41)).then(() => req.end(), () => settle('error'));
  });
  const small = await withSoapFixture({ maxPostBytes: 1024, replies: () => 'ok' }, async (fx) => [await send(fx, 1024), await send(fx, 1025)]);
  assert.deepEqual(small.result, [200, 'error']);
  assert.equal(small.posts.length, 1);
  assert.equal(small.counters.oversize, 1);
  const big = await withSoapFixture({ maxPostBytes: 8 * 1024 * 1024, replies: () => 'ok' }, async (fx) => [await send(fx, 5 * 1024 * 1024)]);
  assert.deepEqual(big.result, [200], '5 МиБ принимаются при предельном значении 8 МиБ');
  assert.equal((big.posts[0] as FixturePost).body.length, 5 * 1024 * 1024);   // `as`: один принятый POST (проверено выше по результату)
  const dflt = await withSoapFixture({ replies: () => 'ok' }, async (fx) => [await send(fx, 4 * 1024 * 1024 + 1)]);
  assert.deepEqual(dflt.result, ['error']);
  assert.equal(dflt.counters.oversize, 1);
  for (const bad of [0, -1, 1.5, 32 * 1024 * 1024 + 1, '1024', NaN]) await assert.rejects(withSoapFixture({ maxPostBytes: bad as number }, async () => {}), RangeError, String(bad));
  await withSoapFixture({ maxPostBytes: 32 * 1024 * 1024 }, async (fx) => { assert.equal(fx.maxPostBytes, 32 * 1024 * 1024); });
});

test('таймеры отменяются при очистке; временный каталог сертификата удаляется и при ошибке подготовки', async (t) => {
  const started = Date.now();
  let pending: number | undefined;
  const { posts } = await withSoapFixture({ replies: [{ body: 'late', delayMs: 30_000 }] }, async (fx) => {
    const req = httpRequest({ host: fx.host, port: fx.port, path: fx.route, method: 'POST', agent: false }, () => {});
    req.on('error', () => {});
    req.end('x');
    while (fx.posts.length === 0) await new Promise((resolve) => setImmediate(resolve));
    pending = fx.pendingTimers();
    req.destroy();
  });
  assert.equal(pending, 1);
  assert.equal(posts.length, 1);
  assert.ok(Date.now() - started < 10_000, 'отложенный ответ не удерживает процесс');
  await tlsOrSkip(t, async () => {
    let directory: string | undefined;
    await assert.rejects(withSoapFixture({ protocol: 'https', hooks: { afterCertDirectory: async (dir) => { directory = dir; throw new Error('сбой подготовки'); } } }, async () => {}), /сбой подготовки/);
    assert.ok(directory, 'каталог был создан');
    await assert.rejects(readFile(directory), { code: 'ENOENT' }, 'каталог удалён после ошибки подготовки');
    // обычное завершение тоже убирает каталог и сертификат
    let caFile: string | null | undefined;
    await withSoapFixture({ protocol: 'https' }, async (fx) => { caFile = fx.caFile; });
    await assert.rejects(readFile(caFile as string), { code: 'ENOENT' });   // `as`: функция запуска выше записала путь (https: сертификат есть)
  });
});

test('ответ порциями с паузами: клиент видит несколько data-событий с интервалом; обрыв после порций; таймеры порций отменяются при очистке', async () => {
  // The pauses are checked where the fixture writes the parts (timestamps taken at each write): a timer never fires early, so the check can only be
  // made false by the fixture, never by a loaded machine. The client's read times are not compared: a stalled client reads late and may merge parts.
  const { result, posts } = await withSoapFixture({
    replies: [{ chunks: [{ body: 'ab' }, { body: 'cd', delayMs: 60 }, { body: 'ef', delayMs: 60 }] }, { chunks: [{ body: 'xy' }, { body: 'zz', delayMs: 30_000 }], destroyAfterBody: true }],
  }, async (fx) => {
    const get = (abortAfterFirst = false) => new Promise<string[]>((resolve, reject) => {
      const req = httpRequest({ host: fx.host, port: fx.port, path: fx.route, method: 'POST', agent: false }, (res) => {
        const parts: string[] = [];
        res.on('data', (c: Buffer) => { parts.push(c.toString('utf8')); if (abortAfterFirst) { req.destroy(); resolve(parts); } });
        res.on('end', () => resolve(parts));
        res.on('error', () => resolve(parts));
      });
      req.on('error', (e) => (abortAfterFirst ? resolve([]) : reject(e)));
      req.end('x');
    });
    const full = await get();
    const aborted = await get(true);
    return { full, aborted, pending: fx.pendingTimers() };
  });
  assert.equal(result.full.join(''), 'abcdef');
  assert.deepEqual((posts[0] as FixturePost).written.map((part) => part.toString('utf8')), ['ab', 'cd', 'ef'], 'порции записаны по одной');
  const [first, second, third] = (posts[0] as FixturePost).writtenAt as [number, number, number];   // `as`: порций три (проверено строкой выше)
  assert.ok(second - first >= 55 && third - second >= 55, 'паузы между порциями соблюдены (по времени записи в оснастке)');
  assert.equal(result.aborted[0], 'xy');
  assert.ok(result.pending <= 1);
});

test('запись частями: тело режется на части не больше SLICE_BYTES, между частями цикл событий получает ход, последняя часть ждёт передачи сокету, разорванный ответ прекращает запись', async () => {
  const written: number[] = [];
  // `turns` counts turns of the event loop (a self-rescheduling setImmediate queued before the first write); the value seen at each write must grow.
  let turns = 0, running = true;
  const marks: number[] = [];
  const tick = () => { turns += 1; if (running) setImmediate(tick); };
  setImmediate(tick);
  const res = { destroyed: false, write(chunk: Buffer, done?: () => void) { written.push(chunk.length); marks.push(turns); if (done) setImmediate(done); return true; } };
  try {
    assert.equal(await writeInSlices(res, Buffer.alloc(SLICE_BYTES * 5 + 123, 0x42)), true);
  } finally { running = false; }
  assert.deepEqual(written, [SLICE_BYTES, SLICE_BYTES, SLICE_BYTES, SLICE_BYTES, SLICE_BYTES, 123]);
  assert.ok(marks.every((mark, index) => index === 0 || mark > (marks[index - 1] as number)), `цикл событий получал ход между частями: ${marks.join(',')}`);
  written.length = 0;
  assert.equal(await writeInSlices(res, Buffer.alloc(10)), true);
  assert.equal(await writeInSlices(res, Buffer.alloc(0)), true);
  assert.deepEqual(written, [10], 'малое тело — один вызов, пустое — ни одного');
  written.length = 0;
  await writeInSlices(res, Buffer.alloc(SLICE_BYTES * 2));
  assert.deepEqual(written, [SLICE_BYTES, SLICE_BYTES], 'кратное числу частей: лишней пустой записи нет');
  written.length = 0;
  const torn = { destroyed: false, write(chunk: Buffer) { written.push(chunk.length); this.destroyed = written.length === 2; return true; } };
  assert.equal(await writeInSlices(torn, Buffer.alloc(SLICE_BYTES * 6)), false);
  assert.equal(written.length, 2, 'после уничтожения ответа остальное не пишется');
});

test('ответ в несколько МиБ целиком доходит до клиента в том же процессе: байты не теряются и не переставляются', async () => {
  const body = Buffer.alloc(6 * 1024 * 1024 + 7);
  for (let i = 0; i < body.length; i += 1) body[i] = (i * 31 + (i >> 8)) & 0xff;
  const { result } = await withSoapFixture({ replies: [{ body }] }, async (fx) => new Promise<Buffer>((resolve, reject) => {
    const req = httpRequest({ host: fx.host, port: fx.port, path: fx.route, method: 'POST', agent: false, headers: { 'Content-Length': 1 } }, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (c: Buffer) => chunks.push(c));
      res.on('end', () => resolve(Buffer.concat(chunks)));
    });
    req.on('error', reject);
    req.end('x');
  }));
  assert.ok(result.equals(body));
});