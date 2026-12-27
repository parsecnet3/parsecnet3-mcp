// Тестовая оснастка: несколько НЕЗАВИСИМЫХ одноразовых самоподписанных сертификатов (OpenSSL, каталог ОС вне репозитория) и HTTPS-макеты на loopback для проверки доверия `tls-ca-file`:
// CA «A» (подаётся через NODE_EXTRA_CA_CERTS), CA «B» (через ключ tls-ca-file), третий сертификат «C» (нигде не доверен) и «W» с неверным SAN (имя не 127.0.0.1).
// Экспорты: makeCertificates, startTlsServer.
// Макет отвечает 200 и фиксированным телом, считает POST и принятые TLS-соединения; закрывает слушатель и соединения при остановке. Реальных адресов и данных нет.
// При REQUIRE_LOOPBACK_TLS=1 недоступный OpenSSL — провал, иначе FixtureUnavailableError (тест вызывает t.skip).
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:https';
import type { AddressInfo, Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { FixtureUnavailableError, opensslPath } from './soap-fixture.ts';

/** Имена одноразовых сертификатов: A и B доверяются, C нигде не доверен, W с неверным SAN. */
export type CertName = 'A' | 'B' | 'C' | 'W';
/** Материал одного сертификата. */
export type CertMaterial = { key: Buffer; cert: Buffer; certPem: string; certFile: string; keyFile: string };
/** Результат `makeCertificates`: словарь `certs` задаётся типом `C`. */
export type Certificates<C> = { dir: string; certs: C; cleanup: () => Promise<void>; write: (name: string, text: string) => Promise<string> };
/** `true`, если `E` — объединение нескольких имён (какое из них выбрано, по типу не видно). */
type IsUnion<E, All = E> = [E] extends [never] ? false : E extends unknown ? ([All] extends [E] ? false : true) : never;
/** Имена, гарантированные кортежем `T`: элементы, являющиеся одиночным литералом. Обычный массив, элемент-объединение и `any` (сам `T` или элемент: `unknown extends …` истинно только для `any`/`unknown`) ничего не гарантируют. */
type GuaranteedBy<T extends readonly CertName[]> = unknown extends T ? never : T extends readonly [infer H extends CertName, ...infer R extends readonly CertName[]] ? (unknown extends H ? never : IsUnion<H> extends true ? never : H) | GuaranteedBy<R> : never;
/** Распределяется по вариантам объединения `T`: для имени `K` — `true`, если вариант его гарантирует (`boolean`, если варианты расходятся). */
type EveryVariant<T extends readonly CertName[], K extends CertName> = T extends unknown ? (K extends GuaranteedBy<T> ? true : false) : never;
/** Имена, гарантированные кортежем `T`; для объединения кортежей — только присутствующие во ВСЕХ вариантах (пересечение, а не сумма). */
type Guaranteed<T extends readonly CertName[]> = { [K in CertName]: [T] extends [never] ? never : [EveryVariant<T, K>] extends [true] ? K : never }[CertName];
/** Словарь для массива имён `T`: гарантированные имена обязательны, остальные запрошенные — необязательны. */
export type CertsFor<T extends readonly CertName[]> = Partial<Record<T[number], CertMaterial>> & Record<Guaranteed<T>, CertMaterial>;
const SAN: Readonly<Record<CertName, string>> = Object.freeze({ A: 'IP:127.0.0.1', B: 'IP:127.0.0.1', C: 'IP:127.0.0.1', W: 'DNS:wrong-name.invalid' });

/**
 * Создаёт сертификаты по именам `names` (из A, B, C, W; без аргумента — все четыре; в типе `certs` обязательны только имена, гарантированные литеральным кортежем, остальные запрошенные необязательны) во временном каталоге. Возвращает `{ dir, certs: { A: { key, cert, certPem, certFile } }, cleanup }`.
 * `cleanup()` удаляет каталог (вызывать в finally).
 */
export async function makeCertificates(): Promise<Certificates<Record<CertName, CertMaterial>>>;
export async function makeCertificates<const T extends readonly CertName[]>(names: T): Promise<Certificates<CertsFor<T>>>;
export async function makeCertificates(names: readonly CertName[] = ['A', 'B', 'C', 'W']): Promise<Certificates<Record<CertName, CertMaterial>>> {
  const openssl = opensslPath();
  if (!openssl) {
    if (process.env.REQUIRE_LOOPBACK_TLS === '1') assert.fail('обязательная TLS-проверка: OpenSSL недоступен');
    throw new FixtureUnavailableError('нет локального OpenSSL для одноразовых сертификатов');
  }
  const dir = await mkdtemp(join(tmpdir(), 'pn3-tls-fixture-'));
  try {
    const certs = {} as Record<CertName, CertMaterial>;   // `as`: заполняется по `names`; полным словарь выглядит только внутри реализации, а перегрузки выше обещают лишь гарантированные имена
    for (const name of names) {
      const keyFile = join(dir, `${name}-key.pem`), certFile = join(dir, `${name}-cert.pem`);
      const made = spawnSync(openssl, ['req', '-x509', '-newkey', 'rsa:2048', '-sha256', '-nodes', '-days', '1', '-subj', `/CN=fixture-${name}`, '-addext', `subjectAltName=${SAN[name]}`,
        '-keyout', keyFile, '-out', certFile], { stdio: 'ignore', timeout: 15_000 });
      if (made.status !== 0) assert.fail(`не создан одноразовый сертификат ${name}`);
      certs[name] = { key: await readFile(keyFile), cert: await readFile(certFile), certPem: (await readFile(certFile, 'utf8')), certFile, keyFile };
    }
    return { dir, certs, cleanup: () => rm(dir, { recursive: true, force: true }), write: (name: string, text: string) => writeFile(join(dir, name), text).then(() => join(dir, name)) };
  } catch (error) {
    await rm(dir, { recursive: true, force: true });
    throw error;
  }
}

/** HTTPS-макет на 127.0.0.1 с заданным сертификатом: `{ endpoint, counters(), close() }`; POST считается только после полного приёма запроса. */
export async function startTlsServer({ key, cert }: { key: Buffer | string; cert: Buffer | string }) {
  let posts = 0, tls = 0;
  const sockets = new Set<Socket>();
  const server = createServer({ key, cert }, (req, res) => {
    req.resume();
    req.on('end', () => { posts += 1; res.writeHead(200, { 'Content-Type': 'text/xml; charset=utf-8' }).end('<ok/>'); });
  });
  server.on('secureConnection', () => { tls += 1; });
  server.on('connection', (socket: Socket) => { sockets.add(socket); socket.once('close', () => sockets.delete(socket)); });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const port = (server.address() as AddressInfo).port;   // `as`: слушатель открыт на TCP-порту
  return {
    port,
    endpoint: `https://127.0.0.1:${port}/IntegrationService.asmx`,
    counters: () => ({ tls, posts }),
    async close() {
      for (const socket of sockets) socket.destroy();
      await new Promise((resolve) => server.close(resolve));
    },
  };
}
