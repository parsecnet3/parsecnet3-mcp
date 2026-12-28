// Доверие к TLS-сертификатам на НАСТОЯЩЕМ процессе под --permission и наблюдателем Socket.connect: ключ `tls-ca-file` и NODE_EXTRA_CA_CERTS действуют вместе (доверие складывается), каждый доверен при обращении к своему макету;
// третий сертификат и сертификат с неверным SAN не проходят — ноль POST (not_sent); экземпляру без файла доверие не переходит (два процесса одновременно); отказы запуска — код 2 без пути и содержимого
// и без единой попытки соединения. Испытуемый — тестовый вход ядра (kernel-bench-entry.ts: граничные модули запуска, конфигурации и транспорта + двойник исполнителя), как у остальных ворот TLS. Макеты — HTTPS на loopback с
// независимыми одноразовыми сертификатами OpenSSL (A — через среду, B — через файл, C — нигде, W — неверный SAN). При REQUIRE_LOOPBACK_TLS=1 пропуск TLS — провал.
import assert from 'node:assert/strict';
import test from 'node:test';
import type { TestContext } from 'node:test';
import { call, KERNEL_ENTRY, KERNEL_FLAGS, listAllTools, runKernelObserved, runKernelStdio } from './helpers/kernel-stdio.ts';
import type { StdioRun, ToolCallFrame } from './helpers/kernel-stdio.ts';
import type { CycleFrame } from '../test/helpers/op-cycles.ts';
import { FixtureUnavailableError } from '../test/helpers/soap-fixture.ts';
import { makeCertificates, startTlsServer } from '../test/helpers/tls-fixture.ts';
import type { CertMaterial, CertName, Certificates } from '../test/helpers/tls-fixture.ts';

const MARK = 'SYNTH-CA-MARK-3';
type TlsServer = Awaited<ReturnType<typeof startTlsServer>>;
/** Сертификаты четырёх макетов и сами макеты (все четыре запущены до вызова `body`). */
type TlsEnv = Certificates<Record<CertName, CertMaterial>> & { servers: Record<CertName, TlsServer> };
async function withTls(t: TestContext, body: (env: TlsEnv) => Promise<void>) {
  let material: Certificates<Record<CertName, CertMaterial>>;
  try { material = await makeCertificates(['A', 'B', 'C', 'W']); } catch (error) { if (error instanceof FixtureUnavailableError) { t.skip(error.message); return undefined; } throw error; }
  const servers: Partial<Record<CertName, TlsServer>> = {};
  try {
    for (const name of ['A', 'B', 'C', 'W'] as const) servers[name] = await startTlsServer(material.certs[name]);
    return await body({ ...material, servers } as TlsEnv);   // `as`: цикл выше запустил макеты всех четырёх имён (иначе до `body` не дойти)
  } finally {
    for (const server of Object.values(servers)) await server.close();
    await material.cleanup();
  }
}
/** Файл настроек в каталоге сертификатов; `ca` — относительное имя PEM (от каталога файла). Возвращает аргументы запуска и право чтения каталога. */
async function settings(env: TlsEnv, name: string, config: Record<string, unknown>) {
  const file = await env.write(name, JSON.stringify(config));
  return { args: [`--config=${file}`], flags: [...KERNEL_FLAGS, `--allow-fs-read=${env.dir}`], rawArgs: true };
}
const ping = async ({ args, flags, cert }: { args: readonly string[]; flags: readonly string[]; cert: string | null }): Promise<{ run: StdioRun; answer: CycleFrame | undefined }> => {
  let answer: CycleFrame | undefined;
  const run = await runKernelStdio({ args, rawArgs: true, script: KERNEL_ENTRY, flags, cert, forbidden: ['127.0.0.1', MARK], exchange: async (io) => { await listAllTools(io); io.send(call(5, 'BenchPing')); answer = (await io.read(5) as ToolCallFrame).result; } });   // `as`: ответ `tools/call`
  return { run, answer };
};
// `!`: ответ BenchPing получен; `as`: data ответа — { status }
const delivered = (answer: CycleFrame | undefined) => [answer!.isError, (answer!.structuredContent.data as { status?: number } | undefined)?.status];
const rejectedNotSent = (answer: CycleFrame | undefined) => assert.deepEqual(answer!.structuredContent.error, { code: 'transport_failed', phase: 'method', outcome: 'not_sent', closeState: 'not_attempted', message: 'доставка: not_sent' });

test('extra_and_file_ca_both_work: макет A доверен через NODE_EXTRA_CA_CERTS, макет B — через tls-ca-file, оба при одной настройке процесса; без файла и без среды доверие отсутствует', async (t) => {
  await withTls(t, async (env) => {
    const { certs, servers } = env;
    const bothA = await settings(env, 'to-a.json', { endpoint: servers.A.endpoint, 'tls-ca-file': 'B-cert.pem' });
    const bothB = await settings(env, 'to-b.json', { endpoint: servers.B.endpoint, 'tls-ca-file': 'B-cert.pem' });
    const noFileB = await settings(env, 'no-file-b.json', { endpoint: servers.B.endpoint });
    const noEnvA = await settings(env, 'no-env-a.json', { endpoint: servers.A.endpoint, 'tls-ca-file': 'B-cert.pem' });
    const viaFile = await ping({ ...bothB, cert: certs.A.certFile });
    assert.deepEqual(delivered(viaFile.answer), [undefined, 200], 'B доверен по файлу');
    assert.equal(viaFile.run.code, 0);
    const viaEnv = await ping({ ...bothA, cert: certs.A.certFile });
    assert.deepEqual(delivered(viaEnv.answer), [undefined, 200], 'A по-прежнему доверен по NODE_EXTRA_CA_CERTS, хотя задан tls-ca-file');
    assert.deepEqual([servers.A.counters().posts, servers.B.counters().posts], [1, 1]);
    // отрицательные контроли: каждого источника по отдельности недостаточно для чужого макета
    const onlyEnvForB = await ping({ ...noFileB, cert: certs.A.certFile });
    rejectedNotSent(onlyEnvForB.answer);
    const onlyFileForA = await ping({ ...noEnvA, cert: null });
    rejectedNotSent(onlyFileForA.answer);
    assert.deepEqual([servers.A.counters().posts, servers.B.counters().posts], [1, 1], 'ни одного POST при отказе');
    for (const { run } of [viaFile, viaEnv, onlyEnvForB, onlyFileForA]) assert.equal(run.observer.attempts, 1, 'одна попытка соединения — по вызову');
  });
});

test('wrong_san_zero_post: сертификат без доверия (C) и сертификат с неверным SAN (W, даже внесённый в файл) не проходят — ноль POST, исход not_sent; пара «A через среду + B через файл» чужим макетам не помогает', async (t) => {
  await withTls(t, async (env) => {
    const { certs, servers } = env;
    const toC = await settings(env, 'to-c.json', { endpoint: servers.C.endpoint, 'tls-ca-file': 'B-cert.pem' });
    const toWTrusted = await settings(env, 'to-w.json', { endpoint: servers.W.endpoint, 'tls-ca-file': 'W-cert.pem' });
    const toWOthers = await settings(env, 'to-w-b.json', { endpoint: servers.W.endpoint, 'tls-ca-file': 'B-cert.pem' });
    for (const [name, entry, cert] of [['C: нигде не доверен', toC, certs.A.certFile], ['W: в файле, но неверный SAN', toWTrusted, certs.A.certFile], ['W: не в файле', toWOthers, certs.A.certFile]] as const) {
      const { run, answer } = await ping({ ...entry, cert });
      rejectedNotSent(answer);
      assert.equal(run.code, 0, name);
    }
    assert.deepEqual([servers.C.counters().posts, servers.W.counters().posts, servers.W.counters().tls], [0, 0, 0], 'POST не доставлены, рукопожатие с неверным именем не завершено');
  });
});

test('instance_ca_isolation: два процесса одновременно — с файлом B и без него — к одному макету B: доверен только первый; второй получает отказ и ноль POST', async (t) => {
  await withTls(t, async (env) => {
    const { servers } = env;
    const withFile = await settings(env, 'with.json', { endpoint: servers.B.endpoint, 'tls-ca-file': 'B-cert.pem' });
    const withoutFile = await settings(env, 'without.json', { endpoint: servers.B.endpoint });
    const [first, second] = await Promise.all([ping({ ...withFile, cert: null }), ping({ ...withoutFile, cert: null })]);
    assert.deepEqual(delivered(first.answer), [undefined, 200]);
    rejectedNotSent(second.answer);
    assert.equal(servers.B.counters().posts, 1);
    // порядок обратный (второй стартует раньше): доверие первого не «просачивается» ни в одну сторону
    const [third, fourth] = await Promise.all([ping({ ...withoutFile, cert: null }), ping({ ...withFile, cert: null })]);
    rejectedNotSent(third.answer);
    assert.deepEqual(delivered(fourth.answer), [undefined, 200]);
    assert.equal(servers.B.counters().posts, 2);
  });
});

test('отказы запуска по tls-ca-file на процессе: HTTP и отсутствие endpoint, приватный ключ в файле, мусор, нет файла — код 2, сообщение по ключу без пути и содержимого, ноль попыток соединения', async (t) => {
  await withTls(t, async (env) => {
    const { certs, servers } = env;
    const flags = [...KERNEL_FLAGS, `--allow-fs-read=${env.dir}`];
    const run = async (name: string, config: Record<string, unknown>, pattern: RegExp) => {
      const file = await env.write(name, JSON.stringify(config));
      const result = await runKernelObserved({ args: [`--config=${file}`], rawArgs: true, script: KERNEL_ENTRY, flags, input: '' });
      assert.equal(result.code, 2, `${name}: ${result.stderr}`);
      assert.equal(result.stdout, '');
      assert.match(result.stderr, pattern, name);
      assert.equal(result.observer.attempts, 0);
      for (const secret of [env.dir, name, MARK, 'PRIVATE KEY', 'BEGIN']) assert.ok(!result.stderr.includes(secret), `${name}: без «${secret}»`);
    };
    await env.write('with-key.pem', `${certs.B.certPem}${certs.B.key.toString()}`);
    await env.write('trailer.pem', `${certs.B.certPem}${MARK}`);
    await run('http.json', { endpoint: 'http://127.0.0.1:9/S.asmx', 'allow-insecure-http': true, 'tls-ca-file': 'B-cert.pem' }, /^Ошибка запуска \[flag_conflict\]: ключ tls-ca-file: сертификат CA указан без HTTPS-адреса\./);
    await run('noep.json', { 'tls-ca-file': 'B-cert.pem' }, /^Ошибка запуска \[flag_conflict\]: ключ tls-ca-file: сертификат CA указан без HTTPS-адреса\./);
    await run('key.json', { endpoint: servers.B.endpoint, 'tls-ca-file': 'with-key.pem' }, /^Ошибка запуска \[config_invalid_value\]: ключ tls-ca-file: файл сертификатов CA не содержит допустимых сертификатов\./);
    await run('trail.json', { endpoint: servers.B.endpoint, 'tls-ca-file': 'trailer.pem' }, /^Ошибка запуска \[config_invalid_value\]: ключ tls-ca-file: файл сертификатов CA не содержит допустимых сертификатов\./);
    await run('gone.json', { endpoint: servers.B.endpoint, 'tls-ca-file': `${MARK}.pem` }, /^Ошибка запуска \[config_unreadable\]: ключ tls-ca-file: файл сертификатов CA недоступен/);
    await run('badkey.json', { endpoint: servers.B.endpoint, 'tls-ca-file': 5 }, /^Ошибка запуска \[config_invalid_value\]: ключ tls-ca-file: недопустимое значение ключа файла настроек\./);
  });
});
