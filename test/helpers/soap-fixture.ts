// Оснастка тестов: локальный синтетический SOAP-сервер (HTTP или HTTPS с одноразовым самоподписанным сертификатом OpenSSL, как в
// acceptance/holidays-loopback.test.mjs). Фиксирует ТОЧНЫЕ принятые POST (байты, заголовки, сырые заголовки) и счётчики TCP/TLS собственного
// слушателя; очищает только собственные ресурсы (слушатель, соединения, таймеры, временный каталог — и при ошибке подготовки).
//
//   const { result, posts, counters } = await withSoapFixture({ version: '1.1', protocol: 'https', replies: [reply], maxPostBytes }, async (fx) => { ... });
//
// reply: строка (тело, HTTP 200) либо { status?, contentType?, headers?, headersRaw?, body?, declaredLength?, delayMs?, destroy?, destroyAfterBody? }:
//   • body — строка или Buffer (сырые байты, в том числе граничный/некорректный UTF-8);
//   • chunks — [{ body, delayMs? }]: ответ несколькими порциями с паузами между ними (проверка абсолютного дедлайна транспорта); таймеры отменяются при очистке;
//   • headers — объект; headersRaw — плоский список [имя, значение, имя, значение…] с повторами (дубли Content-Type); имеет приоритет;
//   • declaredLength — заявленный Content-Length (больше фактического тела — неполное тело; с destroyAfterBody сокет обрывается после тела);
//   • destroy — оборвать соединение вместо ответа; delayMs — задержка ответа (таймер отменяется при очистке).
// replies — массив (по порядку POST) или функция (post, index) => reply. Когда ответы кончились, сервер отвечает 500 без тела и считает это
// непредвиденным. maxPostBytes — предел принимаемого тела (по умолчанию 4 МиБ, максимум 32 МиБ): превышение обрывает соединение, POST не фиксируется
// и считается в counters.oversize. При REQUIRE_LOOPBACK_TLS=1 недоступный OpenSSL — провал; иначе FixtureUnavailableError (тест вызывает t.skip).
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { createServer as createHttp } from 'node:http';
import type { IncomingHttpHeaders, IncomingMessage, Server as HttpServer, ServerResponse } from 'node:http';
import { createServer as createHttps } from 'node:https';
import type { Server as HttpsServer } from 'node:https';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { SoapVersion } from '../../contracts/kernel.d.mts';
import { trackConnections } from '../../acceptance/helpers/observed-child.ts';

export const ROUTE = '/IntegrationService.asmx';
export const DEFAULT_MAX_POST_BYTES = 4 * 1024 * 1024;
export const MAX_POST_BYTES_LIMIT = 32 * 1024 * 1024;
export class FixtureUnavailableError extends Error {}

/** Ответ макета: строка (тело, HTTP 200) либо объект (см. описание выше). */
export type FixtureReply = string | {
  status?: number | undefined; contentType?: string | undefined; headers?: Record<string, string | number> | undefined; headersRaw?: (string | number)[] | undefined;
  body?: string | Buffer | undefined; declaredLength?: number | undefined; delayMs?: number | undefined; destroy?: boolean | undefined; destroyAfterBody?: boolean | undefined;
  chunks?: readonly { body?: string | Buffer | undefined; delayMs?: number | undefined }[] | undefined;
};
/** Принятый POST: порядковый номер, метод, адрес, заголовки, тело и записанные в ответ части. */
export type FixturePost = {
  index: number; method: string | undefined; url: string | undefined; headers: IncomingHttpHeaders; rawHeaders: string[]; body: Buffer; text: string; written: Buffer[]; writtenAt: number[];
};
export type FixtureCounters = { tcp: number; tls: number; posts: number; unexpected: number; oversize: number };
export type FixtureOptions = {
  version?: SoapVersion; protocol?: 'http' | 'https'; replies?: readonly FixtureReply[] | ((post: FixturePost, index: number) => FixtureReply | undefined); maxPostBytes?: number;
  hooks?: { afterCertDirectory?: ((dir: string) => unknown) | undefined } | undefined;
};
/** Рабочий вид макета, который получает тело `withSoapFixture`. */
export type SoapFixture = {
  protocol: 'http' | 'https'; version: SoapVersion; host: string; port: number; route: string; maxPostBytes: number; endpoint: string; caFile: string | null;
  posts: FixturePost[]; counters: () => FixtureCounters; unexpected: () => number; pendingTimers: () => number; childEnv: (options?: { trust?: boolean }) => Record<string, string | undefined>;
};

const CONTENT_TYPES = Object.freeze({ '1.1': 'text/xml; charset=utf-8', '1.2': 'application/soap+xml; charset=utf-8' });

export function opensslPath(): string | null {
  const gitSsl = process.platform === 'win32' && join(process.env.ProgramFiles || 'C:\\Program Files', 'Git', 'usr', 'bin', 'openssl.exe');
  const candidate = gitSsl && existsSync(gitSsl) ? gitSsl : 'openssl';
  return spawnSync(candidate, ['version'], { stdio: 'ignore', timeout: 30_000 }).status === 0 ? candidate : null;
}

/** Окружение дочернего процесса: только системные переменные; `caFile` задаёт доверие через NODE_EXTRA_CA_CERTS (без отключения проверки). */
export function cleanEnv(caFile: string | null | undefined): Record<string, string | undefined> {
  const env = Object.fromEntries(['TEMP', 'TMP', 'SystemRoot', 'WINDIR'].filter((key) => process.env[key]).map((key) => [key, process.env[key]]));
  if (caFile) env.NODE_EXTRA_CA_CERTS = caFile;
  return env;
}

// Why slices: on Windows a Node socket write first tries a synchronous send. When the listener and the client live in one process and one thread
// (the in-process transport tests), a body larger than the free kernel buffers makes that send wait for a reader that is the same blocked thread:
// the whole test process hangs, no timer fires, `--test-timeout` cannot help. The kernel buffers shrink under load, so a multi-MiB reply works
// alone and hangs in a crowded run. Slices of SLICE_BYTES with a turn of the loop between them let the reader drain the socket.
export const SLICE_BYTES = 64 * 1024;
const nextTurn = () => new Promise<void>((resolve) => setImmediate(resolve));
/** What `writeInSlices` needs of its target: a server response, a client request (the test of the limit writes a request) or a test double. */
export type SliceSink = { readonly destroyed: boolean; readonly socket?: { readonly destroyed: boolean } | null | undefined; write(chunk: Buffer, done?: () => void): boolean };
/** Writes `payload` to `res` (without ending it); resolves true when everything was written, false when the response was torn down meanwhile. */
export async function writeInSlices(res: SliceSink, payload: Buffer): Promise<boolean> {
  for (let offset = 0; offset < payload.length; offset += SLICE_BYTES) {
    if (res.destroyed || res.socket?.destroyed) return false;
    const last = offset + SLICE_BYTES >= payload.length;
    // the last slice is awaited until it is handed to the socket, so that a following destroy() cannot drop it
    if (last) await new Promise<void>((resolve) => { res.write(payload.subarray(offset), () => resolve()); });
    else { res.write(payload.subarray(offset, offset + SLICE_BYTES)); await nextTurn(); }
  }
  return !(res.destroyed || res.socket?.destroyed);
}

/** Временный каталог удаляется при ЛЮБОЙ ошибке подготовки (включая сбой чтения PEM и тестовый хук). */
async function createCertificate(hooks: FixtureOptions['hooks']): Promise<{ dir: string; cert: string; key: Buffer; pem: Buffer }> {
  const openssl = opensslPath();
  if (!openssl) {
    if (process.env.REQUIRE_LOOPBACK_TLS === '1') assert.fail('обязательная TLS-проверка: OpenSSL недоступен');
    throw new FixtureUnavailableError('нет локального OpenSSL для одноразового сертификата');
  }
  const dir = await mkdtemp(join(tmpdir(), 'pn3-soap-fixture-'));
  try {
    await hooks?.afterCertDirectory?.(dir);
    const key = join(dir, 'key.pem'), cert = join(dir, 'cert.pem');
    const args = ['req', '-x509', '-newkey', 'rsa:2048', '-sha256', '-nodes', '-days', '1', '-subj', '/CN=localhost',
      '-addext', 'subjectAltName=IP:127.0.0.1', '-keyout', key, '-out', cert];
    const made = spawnSync(openssl, args, { stdio: 'ignore', timeout: 60_000 });
    if (made.status !== 0) assert.fail('не создан одноразовый сертификат');
    return { dir, cert, key: await readFile(key), pem: await readFile(cert) };
  } catch (error) {
    await rm(dir, { recursive: true, force: true });
    throw error;
  }
}

/**
 * @param {{version?: '1.1'|'1.2', protocol?: 'http'|'https', replies?: Array|Function, maxPostBytes?: number, hooks?: object}} options
 * @param {(fx: object) => Promise<any>} run
 * @returns {Promise<{result: any, posts: object[], counters: {tcp: number, tls: number, posts: number, unexpected: number, oversize: number}}>}
 */
export async function withSoapFixture<T>({ version = '1.1', protocol = 'http', replies = [], maxPostBytes = DEFAULT_MAX_POST_BYTES, hooks }: FixtureOptions = {}, run: (fx: SoapFixture) => Promise<T>): Promise<{ result: T; posts: FixturePost[]; counters: FixtureCounters }> {
  if (!CONTENT_TYPES[version]) throw new RangeError('version: 1.1 или 1.2');
  if (protocol !== 'http' && protocol !== 'https') throw new RangeError('protocol: http или https');
  if (!Number.isInteger(maxPostBytes) || maxPostBytes < 1 || maxPostBytes > MAX_POST_BYTES_LIMIT) throw new RangeError('maxPostBytes: целое от 1 до 32 МиБ');
  const material = protocol === 'https' ? await createCertificate(hooks) : null;
  const posts: FixturePost[] = [], timers = new Set<ReturnType<typeof setTimeout>>();
  let tls = 0, unexpected = 0, oversize = 0, server: HttpServer | HttpsServer | undefined, tracker: ReturnType<typeof trackConnections> | undefined;
  const pick = (post: FixturePost, index: number): FixtureReply | undefined => (typeof replies === 'function' ? replies(post, index) : replies[index]);
  const handler = (req: IncomingMessage, res: ServerResponse): void => {
    const chunks: Buffer[] = [];
    let size = 0, over = false;
    req.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > maxPostBytes) { if (!over) { over = true; oversize++; } req.socket.destroy(); return; }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (over) return;
      const body = Buffer.concat(chunks);
      const post: FixturePost = { index: posts.length, method: req.method, url: req.url, headers: { ...req.headers }, rawHeaders: [...req.rawHeaders], body, text: body.toString('utf8'), written: [], writtenAt: [] };
      posts.push(post);
      let reply = pick(post, post.index);
      if (reply === undefined) { unexpected++; res.writeHead(500).end(); return; }
      if (typeof reply === 'string') reply = { body: reply };
      const send = () => {
        if (reply.destroy) { req.socket.destroy(); return; }
        const toBuffer = (part: string | Buffer | undefined): Buffer => (Buffer.isBuffer(part) ? part : Buffer.from(part ?? '', 'utf8'));
        const parts = reply.chunks ? reply.chunks.map((chunk) => toBuffer(chunk.body)) : [toBuffer(reply.body)];
        const payload = Buffer.concat(parts);
        const length = reply.declaredLength ?? payload.length;
        const head = reply.headersRaw ?? Object.entries({ 'Content-Type': reply.contentType ?? CONTENT_TYPES[version], 'Content-Length': length, ...reply.headers }).flat();
        res.writeHead(reply.status ?? 200, head);
        if (reply.chunks) {
          // ответ порциями с паузами (для абсолютного дедлайна транспорта): каждая порция пишется по собственному таймеру; таймеры отменяются при очистке
          let index = 0;
          const writeNext = () => {
            if (index >= parts.length) { if (reply.destroyAfterBody) req.socket.destroy(); else res.end(); return; }
            const chunk = reply.chunks![index]!, part = parts[index++]!;   // `!`: index < parts.length (проверено выше), chunks заданы в этой ветви
            const emit = () => { post.written.push(part); post.writtenAt.push(performance.now()); res.write(part, () => writeNext()); };
            if (chunk.delayMs) { const timer = setTimeout(() => { timers.delete(timer); emit(); }, chunk.delayMs); timers.add(timer); } else emit();
          };
          writeNext();
          return;
        }
        post.written.push(payload);
        // A large body is written in slices with a turn of the event loop between them (see writeInSlices); a small one in one call, as before.
        void writeInSlices(res, payload).then((complete) => {
          if (reply.destroyAfterBody) req.socket.destroy(); else if (complete) res.end();
        }, () => req.socket.destroy());
      };
      if (reply.delayMs) { const timer = setTimeout(() => { timers.delete(timer); send(); }, reply.delayMs); timers.add(timer); } else send();
    });
  };
  try {
    server = material ? createHttps({ key: material.key, cert: material.pem }, handler) : createHttp(handler);
    tracker = trackConnections(server);
    server.on('secureConnection', () => { tls++; });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const port = (server.address() as AddressInfo).port;   // `as`: слушатель открыт на TCP-порту
    // `!`: трекер создан строкой выше и до любого вызова `counters`.
    const counters = () => ({ tcp: tracker!.since(0), tls, posts: posts.length, unexpected, oversize });
    const fx = {
      protocol, version, host: '127.0.0.1', port, route: ROUTE, maxPostBytes,
      endpoint: `${protocol}://127.0.0.1:${port}${ROUTE}`,
      caFile: material?.cert ?? null,
      posts, counters, unexpected: () => unexpected, pendingTimers: () => timers.size,
      /** Окружение дочернего процесса: `trust:false` — без доверия к сертификату (отрицательный TLS-сценарий). */
      childEnv: ({ trust = true }: { trust?: boolean } = {}) => cleanEnv(material && trust ? material.cert : null),
    };
    const result = await run(fx);
    return { result, posts: posts.map((post) => ({ ...post })), counters: counters() };
  } finally {
    for (const timer of timers) clearTimeout(timer);
    timers.clear();
    try { if (tracker && server?.listening) await tracker.closeAll(); } finally { if (material) await rm(material.dir, { recursive: true, force: true }); }
  }
}
