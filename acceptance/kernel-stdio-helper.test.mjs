// Пример-тест тестовой оснастки: kernel-stdio (штатный stdio в дочернем процессе с очищенным окружением и наблюдателем Socket.connect в
// ИНТЕРАКТИВНОМ процессе) + withSoapFixture + независимый построитель XML. Испытуемый здесь — операция ядра GetVersion штатного входа:
// оснастка показана на реальном stdio/TLS. Нулевые попытки относятся к наблюдаемому пути net.Socket.prototype.connect процессов
// этой оснастки; TCP/TLS/POST макета считает withSoapFixture отдельно.
import assert from 'node:assert/strict';
import test from 'node:test';
import { assertNoAttemptsBeforeCall, call, listAllTools, listTools, ndjson, initialize, initialized, NdjsonReader, rpc, runKernelObserved, runKernelStdio } from './helpers/kernel-stdio.mjs';
import { listSourceFiles, logicalName } from '../scripts/lib/source-files.ts';
import { FixtureUnavailableError, withSoapFixture } from '../test/helpers/soap-fixture.mjs';
import { expectedHeaders, request, response } from '../test/helpers/expected-xml.mjs';

const VERSION = '9.9.9.9-test';
const select = ['--allow-rule=name:GetVersion'];
async function tlsOrSkip(t, body) {
  try { return await body(); } catch (error) { if (error instanceof FixtureUnavailableError) { t.skip(error.message); return undefined; } throw error; }
}

test('GetVersion по настоящему TLS: барьер «ноль до вызова» (отдельный процесс, строгий нуль), один точный POST, структурированный результат', async (t) => {
  await tlsOrSkip(t, async () => {
    const reply = response({ method: 'GetVersion', contents: `<GetVersionResult>${VERSION}</GetVersionResult>`, prefix: undefined });
    const { result, posts, counters } = await withSoapFixture({ protocol: 'https', version: '1.1', replies: [reply] }, async (fx) => {
      const args = [...select, `--endpoint=${fx.endpoint}`];
      // пакетный запуск с наблюдателем: только handshake и листинг — ни одной попытки соединения, ни одного TCP у макета
      const observed = await runKernelObserved({ args, cert: fx.caFile, input: ndjson(initialize, initialized, rpc(2, 'tools/list')) });
      const afterList = fx.counters();
      // барьер: отдельный процесс без вызова — строгий итоговый нуль (нуль не утверждается по живому каналу)
      const barrier = await assertNoAttemptsBeforeCall({ args, cert: fx.caFile, forbidden: ['127.0.0.1'] });
      const afterBarrier = fx.counters();
      const seen = {};
      const exchange = await runKernelStdio({ args, cert: fx.caFile, forbidden: ['127.0.0.1'], exchange: async (io) => {
        assert.deepEqual((await listTools(io)).map((tool) => tool.name), ['GetVersion']);
        seen.beforeCall = { lowerBound: io.attemptsSoFar(), fixture: fx.counters() };
        io.send(call(3, 'GetVersion'));
        const { result: answer } = await io.read(3);
        assert.equal(answer.isError, undefined);
        assert.deepEqual(answer.structuredContent, { operation: 'GetVersion', data: VERSION, mcp: {} });
        seen.afterCall = { lowerBound: io.attemptsSoFar(), fixture: fx.counters() };
        seen.frames = io.rawFrames.length;
      } });
      return { observed, afterList, exchange, seen, barrier, afterBarrier };
    });
    assert.equal(result.observed.code, 0);
    assert.equal(result.observed.observer.attempts, 0);
    assert.deepEqual(result.afterList, { tcp: 0, tls: 0, posts: 0, unexpected: 0, oversize: 0 });
    assert.deepEqual([result.exchange.code, result.exchange.stderr], [0, '']);
    assert.equal(result.barrier.observer.attempts, 0, 'строгий итоговый нуль барьера');
    assert.deepEqual(result.afterBarrier, { tcp: 0, tls: 0, posts: 0, unexpected: 0, oversize: 0 }, 'макет до вызова ничего не видел');
    assert.deepEqual(result.seen.beforeCall, { lowerBound: 0, fixture: { tcp: 0, tls: 0, posts: 0, unexpected: 0, oversize: 0 } }, 'живой счёт — только нижняя граница');
    assert.ok(result.seen.afterCall.lowerBound <= 1, 'нижняя граница не превышает итог');
    assert.deepEqual(result.seen.afterCall.fixture, { tcp: 1, tls: 1, posts: 1, unexpected: 0, oversize: 0 });
    assert.equal(result.exchange.observer.attempts, 1, 'итоговый строгий отчёт наблюдателя совпал с интерактивным счётом');
    assert.equal(result.seen.frames, 3, 'сырые кадры: initialize, tools/list, tools/call');
    assert.equal(posts.length, 1);
    assert.equal(posts[0].text, request({ version: '1.1', method: 'GetVersion' }), 'тело запроса совпало с независимым построителем');
    assert.equal(posts[0].headers.soapaction, expectedHeaders({ version: '1.1', method: 'GetVersion' }).soapAction);
    assert.match(posts[0].headers['content-type'], /^text\/xml/);
    assert.deepEqual(counters, { tcp: 1, tls: 1, posts: 1, unexpected: 0, oversize: 0 });
  });
});

test('отрицательный TLS: без доверия к сертификату запрос не доставляется — TCP есть, TLS и POST нет; результат — ошибка инструмента', async (t) => {
  await tlsOrSkip(t, async () => {
    const { result, counters } = await withSoapFixture({ protocol: 'https', replies: [response({ method: 'GetVersion', contents: `<GetVersionResult>${VERSION}</GetVersionResult>` })] }, async (fx) => {
      const args = [...select, `--endpoint=${fx.endpoint}`];
      let isError;
      const outcome = await runKernelStdio({ args, cert: null, forbidden: ['127.0.0.1'], exchange: async (io) => {
        await listTools(io);
        io.send(call(3, 'GetVersion'));
        isError = (await io.read(3)).result.isError;
      } });
      return { outcome, isError };
    });
    assert.deepEqual([result.outcome.code, result.outcome.stderr], [0, '']);
    assert.equal(result.outcome.observer.attempts, 1);
    assert.equal(result.isError, true);
    assert.equal(counters.posts, 0);
    assert.equal(counters.tls, 0);
    assert.ok(counters.tcp >= 1);
  });
});

test('loopback-HTTP: явный флаг; точный POST 1.1; пропуск флага даёт отказ запуска без единого соединения', async () => {
  const reply = response({ method: 'GetVersion', contents: `<GetVersionResult>${VERSION}</GetVersionResult>` });
  const { result, posts, counters } = await withSoapFixture({ protocol: 'http', replies: [reply] }, async (fx) => {
    const refused = await runKernelStdio({ args: [...select, `--endpoint=${fx.endpoint}`] });
    const accepted = await runKernelStdio({ args: [...select, `--endpoint=${fx.endpoint}`, '--allow-insecure-http'], exchange: async (io) => {
      await listTools(io);
      io.send(call(3, 'GetVersion'));
      const { result: answer } = await io.read(3);
      assert.equal(answer.isError, undefined);
      assert.equal(answer.structuredContent.operation, 'GetVersion');
    } });
    return { refused, accepted };
  });
  assert.equal(result.refused.code, 2);
  assert.equal(result.refused.observer.attempts, 0, 'отказ запуска — ноль попыток');
  assert.equal(result.accepted.code, 0);
  assert.equal(posts.length, 1);
  assert.equal(posts[0].text, request({ method: 'GetVersion' }));
  assert.deepEqual(counters, { tcp: 1, tls: 0, posts: 1, unexpected: 0, oversize: 0 });
});

test('NDJSON: фатальный UTF-8 по сырым байтам; пустые строки, CR и оборванный кадр — провал; граничный 4-байтовый символ через границу чанков', async () => {
  const smile = Buffer.from('{"a":"😀"}\n', 'utf8');
  const reader = new NdjsonReader();
  reader.push(smile.subarray(0, 8)); reader.push(smile.subarray(8, 9)); reader.push(smile.subarray(9)); // разрез внутри 4-байтового символа
  assert.equal((await reader.next()).value, '{"a":"😀"}');
  for (const [bytes, why] of [[Buffer.from([0x7b, 0xc3, 0x28, 0x7d, 0x0a]), 'некорректный UTF-8'], [Buffer.from('\n'), 'пустая строка'], [Buffer.from('{}\r\n'), 'CR']]) {
    const bad = new NdjsonReader();
    bad.push(bytes);
    await assert.rejects(bad.next(), undefined, why);
  }
  const torn = new NdjsonReader();
  torn.push(Buffer.from('{"a":1}'));
  torn.end();
  await assert.rejects(torn.next(), /оборванный кадр/);
});

test('предел вывода и срок уборки: процесс, не закрывающий вывод по пределу, останавливается; ошибка без содержимого', async () => {
  // процесс без stdout-сервера: скрипт печатает бесконечный поток; оснастка обязана оборвать по пределу и подтвердить закрытие
  const { writeFile, mkdtemp, rm } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const dir = await mkdtemp(join(tmpdir(), 'pn3-kernel-stdio-flood-'));
  try {
    const script = join(dir, 'flood.mjs');
    await writeFile(script, "const line = 'x'.repeat(1000) + '\\n'; setInterval(() => process.stdout.write(line), 1);\n");
    await assert.rejects(runKernelStdio({ args: [], script, flags: [`--allow-fs-read=${script}`], maxBytes: 20_000, timeoutMs: 10_000 }), /превысил предел 20000 байт/);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('все страницы списка: listAllTools объединяет страницы по nextCursor (156 инструментов), курсоры не сравниваются', async () => {
  // ожидание — имена файлов деклараций (по алфавиту), а не испытуемый реестр; два правила по имени, чтобы аргумент не превышал предел длины
  const names = listSourceFiles(new URL('../', import.meta.url), { area: 'src/operations', recursive: false }).filter((file) => /^[A-Z]\w*\.(?:mjs|ts)$/.test(file)).map(logicalName).sort();
  assert.equal(names.length, 156);
  const half = Math.ceil(names.length / 2);
  const args = [`--allow-rule=name:${names.slice(0, half).join(',')}`, `--allow-rule=name:${names.slice(half).join(',')}`, '--endpoint=https://127.0.0.1:9/IntegrationService.asmx', '--internal-session=allow', '--username=synthetic-user', '--password=synthetic-pass'];
  let tools;
  const run = await runKernelStdio({ args, exchange: async (io) => { tools = await listAllTools(io); } });
  assert.equal(run.code, 0);
  assert.equal(run.observer.attempts, 0);
  assert.deepEqual(tools.map((tool) => tool.name), names);
});

test('тайм-аут прерывает зависшее ожидание ответа; ошибка без содержимого, уборка ограничена', async () => {
  const { writeFile, mkdtemp, rm } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const dir = await mkdtemp(join(tmpdir(), 'pn3-kernel-stdio-hang-'));
  try {
    const script = join(dir, 'hang.mjs');
    await writeFile(script, 'setInterval(() => {}, 1000);\n');          // читает stdin, ничего не отвечает
    const started = Date.now();
    await assert.rejects(runKernelStdio({ args: [], script, flags: [`--allow-fs-read=${script}`], timeoutMs: 400, cleanupMs: 2000,
      exchange: async (io) => { io.send(initialize); await io.read(1); } }), /не завершился за отведённое время/);
    assert.ok(Date.now() - started < 8000, 'зависшее ожидание прервано по тайм-ауту, а не по умолчанию тест-раннера');
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('превышение предела stderr: накопление останавливается, процесс прерывается', async () => {
  const { writeFile, mkdtemp, rm } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const dir = await mkdtemp(join(tmpdir(), 'pn3-kernel-stdio-stderr-'));
  try {
    const script = join(dir, 'noisy.mjs');
    await writeFile(script, "const line = 'e'.repeat(1000) + '\\n'; setInterval(() => process.stderr.write(line), 1);\n");
    await assert.rejects(runKernelStdio({ args: [], script, flags: [`--allow-fs-read=${script}`], maxBytes: 10_000, timeoutMs: 10_000 }), /превысил предел 10000 байт/);
  } finally { await rm(dir, { recursive: true, force: true }); }
});
