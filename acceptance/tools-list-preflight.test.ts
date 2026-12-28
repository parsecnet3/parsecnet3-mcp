import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { initialize, initialized, ndjson, rpc, runKernelObserved, runKernelStdio } from './helpers/kernel-stdio.ts';
import type { ParsedFrame, WireTool } from './helpers/kernel-stdio.ts';
import { CREDENTIALS } from '../test/helpers/integ-samples.ts';
import { runKernel, withServer } from '../test/helpers/op-kit.ts';

/** Итог запуска, который читают проверки: код выхода, вывод и число попыток соединения. */
type Observed = { code: number | null; stdout: string; stderr: string; observer: { attempts: number } };
/** `result` успешного ответа на `tools/list`: определения и курсор следующей страницы. */
type ListResult = { tools: WireTool[]; nextCursor?: string };

const CATALOG_FLAG = '--catalog=2026.09';
const LARGE = 'GetOrgUnitSubItems';
const SECOND = 'GetPersonScheduleFixes';
const entry = fileURLToPath(new URL('./helpers/kernel-fallback-entry.ts', import.meta.url));
// Фиксированная пара образцов (обе — операции ядра) и локальный инструмент: состав не зависит от штатных деклараций.
const mixedLaunch = { script: entry, flags: [`--allow-fs-read=${entry}`], env: { PN3_TEST_FALLBACK_PROFILE: 'modern-pair' } };
const endpoint = 'https://127.0.0.1:9/IntegrationService.asmx';
const creds = [`--username=${CREDENTIALS.username}`, `--password=${CREDENTIALS.password}`];
const selected = (names: readonly string[]) => [...creds, `--endpoint=${endpoint}`, '--internal-session=allow', `--allow-rule=name:${names.join(',')}`];
const budget = (n: number) => `--max-frame-bytes=${n}`;
const batch = (args: readonly string[], ...messages: unknown[]) => runKernelObserved({ args, input: ndjson(...messages) });
const list = (id: number | string = 0, cursor?: string) => rpc(id, 'tools/list', cursor === undefined ? undefined : { cursor });
const listBatch = (args: readonly string[], id: number | string = 0) => batch(args, initialize, initialized, list(id));
const listMixed = (args: readonly string[]) => runKernelObserved({ ...mixedLaunch, args, input: ndjson(initialize, initialized, list()) });
const reply = (run: Observed): ParsedFrame => JSON.parse(run.stdout.trimEnd().split('\n').at(-1)!);   // `!`: вывод непуст (иначе JSON.parse падал бы и раньше)
const frameBytes = (tools: readonly WireTool[], id: number | string = 0, nextCursor?: string) => Buffer.byteLength(JSON.stringify({
  jsonrpc: '2.0', id, result: { tools, ...(nextCursor === undefined ? {} : { nextCursor }) },
}).replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029') + '\n', 'utf8');

function assertOffline(run: Observed, code = 0) {
  assert.deepEqual([run.code, run.observer.attempts], [code, 0], run.stderr);
  for (const value of [...Object.values(CREDENTIALS), endpoint]) assert.ok(!`${run.stdout}${run.stderr}`.includes(value));
}

function assertTooSmall(run: Observed, minimum: number) {
  assertOffline(run, 2);
  assert.equal(run.stdout, '');
  assert.match(run.stderr, new RegExp(`^Ошибка запуска \\[frame_limit\\]: ключ budgets\\.max-frame-bytes:.*tools/list.*\\b${minimum} байт UTF-8.*LF.*id=0`, 'mu'));
  for (const name of [LARGE, SECOND]) assert.ok(!run.stderr.includes(name));
}

test('предзапуск без запроса tools/list: штатный процесс и обычные хосты bootstrap одинаково отклоняют запуск', async () => {
  const whole = await listBatch([CATALOG_FLAG, ...selected([LARGE])]);
  assertOffline(whole);
  const minimum = frameBytes((reply(whole).result as ListResult).tools);   // `as`: ответ на `tools/list` — { tools }
  assertTooSmall(await batch([CATALOG_FLAG, ...selected([LARGE]), budget(4096)], initialize, initialized), minimum);

  const argv = [CATALOG_FLAG, ...creds, '--allow-insecure-http', '--internal-session=allow', `--allow-rule=name:${LARGE}`, budget(4096)];
  const automated = await runKernel({ argv, fixture: { replies: [] } });
  assertTooSmall({ ...automated, observer: { attempts: automated.counters.tcp } }, minimum);
  assert.equal(automated.posts.length, 0);

  let entered = false;
  await assert.rejects(withServer({ argv, replies: [] }, async () => { entered = true; }),
    new RegExp(`withServer: bootstrap завершился с кодом 2.*\\b${minimum} байт UTF-8`, 'u'));
  assert.equal(entered, false);
});

test('предзапуск: 4096 и точный минимум −1 отказывают до stdio; минимум и +1 выдают полное определение для id=0', async (t) => {
  const args = [CATALOG_FLAG, ...selected([LARGE])];
  const whole = await listBatch(args);
  assertOffline(whole);
  const { tools } = reply(whole).result as ListResult;   // `as`: ответ на `tools/list` — { tools }
  assert.deepEqual(tools.map(({ name }) => name), [LARGE]);
  const minimum = frameBytes(tools);
  t.diagnostic(`Минимум для id=0: ${minimum} байт с LF`);
  assert.ok(minimum > 4096);
  assert.equal(minimum, Buffer.byteLength(whole.stdout.split('\n')[1] + '\n'));
  for (const bytes of [4096, minimum - 1]) assertTooSmall(await listBatch([...args, budget(bytes)]), minimum);
  for (const bytes of [minimum, minimum + 1]) {
    const fit = await listBatch([...args, budget(bytes)]);
    assertOffline(fit);
    assert.deepEqual(reply(fit).result, { tools });
  }
  const longId = '\u0001'.repeat(128);
  const longMinimum = frameBytes(tools, longId);
  for (const n of [minimum, longMinimum - 1]) {
    const longer = await listBatch([...args, budget(n)], longId);
    assertOffline(longer);
    assert.deepEqual(reply(longer).error, { code: -32603, message: 'Response too large' });
  }
  const longExact = await listBatch([...args, budget(longMinimum)], longId);
  assertOffline(longExact);
  assert.deepEqual(reply(longExact), { jsonrpc: '2.0', id: longId, result: { tools } });
  assert.equal(Buffer.byteLength(longExact.stdout.split('\n')[1] + '\n'), longMinimum);
});

test('предзапуск: смешанный список с локальным инструментом проходит по страницам, не по размеру всего списка', async (t) => {
  const args = [CATALOG_FLAG, ...selected([LARGE, SECOND]), '--local=matrix_status'];
  const whole = await listMixed(args);
  assertOffline(whole);
  const { tools } = reply(whole).result as ListResult;   // `as`: ответ на `tools/list` — { tools }
  assert.deepEqual(tools.map(({ name }) => name), [LARGE, SECOND, 'matrix_status']);
  const sampleCursor = '-'.repeat(36);
  // Независимый перебор разбиений трёх определений, включая конечный суффикс без курсора.
  const partitions = [[[0, 3]], [[0, 1], [1, 3]], [[0, 2], [2, 3]], [[0, 1], [1, 2], [2, 3]]];
  const minimum = Math.min(...partitions.map((pages) => Math.max(...pages.map(([start, end]) =>
    frameBytes(tools.slice(start, end), 0, end === tools.length ? undefined : sampleCursor)))));
  t.diagnostic(`Минимум по страницам: ${minimum} байт; один общий кадр: ${frameBytes(tools)} байт`);
  assert.ok(minimum < frameBytes(tools));
  assertTooSmall(await listMixed([...args, budget(minimum - 1)]), minimum);
  const first = await listMixed([...args, budget(minimum)]);
  assertOffline(first);
  const { nextCursor } = reply(first).result as ListResult;   // `as`: ответ на `tools/list` — { tools, nextCursor? }
  assert.equal(typeof nextCursor, 'string', 'не требуется помещать весь список одним кадром');
  // Все страницы одного и того же процесса при одном и том же коротком id.
  const run = await runKernelStdio({ ...mixedLaunch, args: [...args, budget(minimum)], exchange: async (io) => {
    io.send(initialize, initialized);
    await io.read(1);
    const collected: WireTool[] = [];
    let cursor: string | undefined;
    for (let i = 0; i < tools.length; i++) {
      io.send(list(0, cursor));
      const { result } = await io.read(0) as ParsedFrame & { result: ListResult };   // `as`: ответ на `tools/list` — { tools, nextCursor? }
      assert.ok(io.rawFrames.at(-1)!.length + 1 <= minimum);   // `!`: кадр только что прочитан
      collected.push(...result.tools);
      cursor = result.nextCursor;
      if (cursor === undefined) break;
    }
    assert.equal(cursor, undefined);
    assert.deepEqual(collected, tools);
  } });
  assert.deepEqual([run.code, run.observer.attempts], [0, 0]);
});

test('предзапуск: preview, приоритет отказов, пустой/list-only выбор и запуск без ключа catalog', async () => {
  const preview = await batch([CATALOG_FLAG, `--allow-rule=name:${LARGE}`, '--preview', budget(4096)]);
  assertOffline(preview);
  assert.deepEqual(reply(preview).selected, [LARGE]);
  const pin = await listBatch([CATALOG_FLAG, '--allow-rule=all', budget(4096)]);
  assertOffline(pin, 2);
  assert.equal(pin.stdout, '');
  assert.match(pin.stderr, /ключ expect-selection: широкий выбор требует подтверждения/);
  const endpointMissing = await listBatch([CATALOG_FLAG, `--allow-rule=name:${LARGE}`, budget(4096)]);
  assertOffline(endpointMissing, 2);
  assert.equal(endpointMissing.stdout, '');
  assert.match(endpointMissing.stderr, /ключ endpoint: для выбранных операций нужен адрес/);
  const soap12 = await listMixed([CATALOG_FLAG, ...selected([LARGE, SECOND]), '--soap=1.2']);
  assertOffline(soap12);
  assert.deepEqual((reply(soap12).result as ListResult).tools.map(({ name }) => name), [LARGE, SECOND], 'SOAP 1.2 операциям ядра доступен (прежнего отказа soap_version_conflict нет)');

  for (const [args, names] of [
    [[CATALOG_FLAG, `--allow-rule=name:${LARGE}`, `--deny-rule=name:${LARGE}`, budget(4096)], []],
    [[CATALOG_FLAG, '--local=matrix_status', budget(4096)], ['matrix_status']],
    [[...selected([LARGE])], [LARGE]],
  ] as const) {
    const run = await listBatch(args);
    assertOffline(run);
    assert.deepEqual((reply(run).result as ListResult).tools.map(({ name }) => name), names);   // `as`: ответ на `tools/list` — { tools }
  }
});
