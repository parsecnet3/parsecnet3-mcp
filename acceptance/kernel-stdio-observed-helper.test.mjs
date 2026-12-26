// Оснастка acceptance/helpers (kernel-stdio, exercise-operation): явный id не сдвигается; барьер «ноль» действует только для того же
// запуска; кадр измеряется реальным RPC-сериализатором с U+2028/U+2029; сырой вход; ограничение вывода и тайм-аут зависшего обмена проверены в acceptance/kernel-stdio-helper.test.mjs.
import assert from 'node:assert/strict';
import test from 'node:test';
import { serializeLine } from '../src/canonical.mjs';
import { assertBarrierCovers, assertNoAttemptsBeforeCall, frameBytesRpc, KERNEL_ENTRY, KERNEL_FLAGS, kernelEnv, listAllTools, runKernelObserved, runKernelStdio } from './helpers/kernel-stdio.mjs';
import { exerciseOperation } from './helpers/exercise-operation.mjs';
import { response } from '../test/helpers/expected-xml.mjs';

const CATALOG_FLAG = '--catalog=2026.09';

test('exerciseOperation: явный id используется как есть (без +100); без id — 100 + номер; возвращаются использованные id', async () => {
  const reply = response({ method: 'GetVersion', contents: '<GetVersionResult>1</GetVersionResult>' });
  const run = await exerciseOperation({
    op: { name: 'BenchPing' }, argv: [CATALOG_FLAG, '--allow-insecure-http'], entry: KERNEL_ENTRY, flags: KERNEL_FLAGS, fixture: { replies: [reply, reply, reply] },
    calls: [{ arguments: {} }, { id: 7, arguments: {} }, { id: 1000, arguments: {} }],
  });
  assert.deepEqual(run.ids, [100, 7, 1000]);
  assert.equal(run.frames.length, 3);
});

test('барьер «ноль»: непрозрачный объект, связан со снимком запуска через WeakMap; покрывает только тот же запуск; копии, клоны, подделки и «поля» барьера ничего не доказывают', async () => {
  const launch = { args: [CATALOG_FLAG], cert: null, script: KERNEL_ENTRY, flags: [...KERNEL_FLAGS], env: {} };
  const { barrier, observer } = await assertNoAttemptsBeforeCall({ args: launch.args, script: KERNEL_ENTRY, flags: launch.flags });
  assert.equal(observer.attempts, 0);
  assert.deepEqual(Object.keys(barrier), [], 'барьер непрозрачен: ни proof, ни launch не видны вызывающему');
  assert.ok(Object.isFrozen(barrier));
  assert.doesNotThrow(() => assertBarrierCovers(barrier, launch));
  assert.doesNotThrow(() => assertBarrierCovers(barrier, { args: [CATALOG_FLAG], script: KERNEL_ENTRY, flags: [...KERNEL_FLAGS] }), 'отсутствующие cert/env равны null/{}');
  for (const other of [{ ...launch, args: [CATALOG_FLAG, '--rate-limit=1'] }, { ...launch, args: [] }, { ...launch, cert: 'c.pem' }, { ...launch, script: 'other.mjs' }, { ...launch, flags: [] }, { ...launch, env: { BENCH_OPTIONS: '{}' } }]) {
    assert.throws(() => assertBarrierCovers(barrier, other), /другого запуска/);
  }
  // копии и подделки: общий вид «барьера» из прежней версии (proof + launch), клоны, прототипы, чужой WeakMap-ключ
  const forged = { proof: Symbol('x'), launch: { ...launch, args: [CATALOG_FLAG, '--rate-limit=1'] } };
  const copies = [undefined, null, {}, [], 'barrier', 5, forged, { launch }, structuredClone(barrier), { ...barrier }, Object.create(barrier), Object.assign(Object.create(null), { launch }), new Proxy(barrier, {})];
  for (const copy of copies) assert.throws(() => assertBarrierCovers(copy, launch), /нет барьера/, `копия №${copies.indexOf(copy)}`);
  // снимок частный: изменение переданных массивов/объектов после запуска барьера не меняет покрытие
  const args = [CATALOG_FLAG], flags = [...KERNEL_FLAGS];
  const other = await assertNoAttemptsBeforeCall({ args, script: KERNEL_ENTRY, flags });
  args.push('--rate-limit=1'); flags.length = 0;
  assert.doesNotThrow(() => assertBarrierCovers(other.barrier, { args: [CATALOG_FLAG], script: KERNEL_ENTRY, flags: [...KERNEL_FLAGS] }));
  assert.throws(() => assertBarrierCovers(other.barrier, { args, script: KERNEL_ENTRY, flags }), /другого запуска/);
  // эффективное окружение ребёнка и рабочий каталог входят в снимок: изменение системной переменной (TEMP/TMP — часть очищенного окружения, cwd — tmpdir) делает барьер неприменимым
  const saved = process.env.TMP;
  process.env.TMP = `-other`;
  try { assert.throws(() => assertBarrierCovers(barrier, launch), /другого запуска/, 'иное эффективное окружение — иной запуск'); } finally { if (saved === undefined) delete process.env.TMP; else process.env.TMP = saved; }
  assert.doesNotThrow(() => assertBarrierCovers(barrier, launch), 'окружение восстановлено — барьер снова применим');
  // процесс с вызовами запускается ТЕМ ЖЕ снимком: изменение массива между проверкой и запуском (после вызова функции) не действует
  const mutable = [CATALOG_FLAG];
  const pending = runKernelStdio({ args: mutable, script: KERNEL_ENTRY, flags: [...KERNEL_FLAGS], barrier, exchange: async (io) => { await listAllTools(io); } });
  mutable.push('--no-such-flag-after-snapshot');
  assert.equal((await pending).code, 0, 'запуск не изменился после снятия снимка');
  await assert.rejects(runKernelStdio({ args: [CATALOG_FLAG, '--rate-limit=1'], script: KERNEL_ENTRY, flags: [...KERNEL_FLAGS], barrier }), /другого запуска/);
  await assert.rejects(runKernelStdio({ args: [CATALOG_FLAG], script: KERNEL_ENTRY, flags: [...KERNEL_FLAGS], barrier: { ...barrier } }), /нет барьера/);
});
test('frameBytesRpc: реальный сериализатор RPC — U+2028/U+2029 по шесть байт, UTF-8 в байтах, LF учтён, id входит в кадр', () => {
  const result = { content: [{ type: 'text', text: 'a\u2028b\u2029c😀я' }], structuredContent: { data: 'a\u2028b\u2029c😀я' } };
  const expected = Buffer.byteLength(`${serializeLine({ jsonrpc: '2.0', id: 5, result })}\n`, 'utf8');
  assert.equal(frameBytesRpc(result, 5), expected);
  const naive = Buffer.byteLength(`${JSON.stringify({ jsonrpc: '2.0', id: 5, result })}\n`, 'utf8');
  assert.equal(naive - frameBytesRpc(result, 5), -(4 * 3), 'четыре экранируемых разделителя: +3 байта каждый против сырых U+2028/U+2029');
  assert.equal(frameBytesRpc(result, 123456) - frameBytesRpc(result, 5), 5);
  assert.equal(frameBytesRpc(result, 'abc') - frameBytesRpc(result, 5), 4);
  assert.equal(frameBytesRpc({}, 1), Buffer.byteLength('{"jsonrpc":"2.0","id":1,"result":{}}\n'));
});

test('окружение ребёнка очищено: только системные переменные, NODE_EXTRA_CA_CERTS и явные добавки; родительские секреты не наследуются', () => {
  process.env.HELPER_SECRET_PROBE = 'SYNTH-PROBE';
  try {
    const env = kernelEnv('C:/c.pem', { BENCH_OPTIONS: '{}' });
    assert.ok(!('HELPER_SECRET_PROBE' in env));
    assert.equal(env.NODE_EXTRA_CA_CERTS, 'C:/c.pem');
    assert.equal(env.BENCH_OPTIONS, '{}');
    assert.ok(!('NODE_EXTRA_CA_CERTS' in kernelEnv(null)));
  } finally { delete process.env.HELPER_SECRET_PROBE; }
});

test('runKernelObserved: права чтения и окружение тестового входа задаются явно (пакетный запуск справки без сети)', async () => {
  const run = await runKernelObserved({ args: ['--help'], script: KERNEL_ENTRY, flags: [...KERNEL_FLAGS], env: { BENCH_OPTIONS: '{"fillers":1}' }, input: '' });
  assert.deepEqual([run.code, run.stderr, run.observer.attempts], [0, '', 0]);
});