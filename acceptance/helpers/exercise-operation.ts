// Test kit: сквозной прогон одной операции через stdio с макетом SOAP.
//   exerciseOperation({ op, argv, calls, expectedPosts, expectedFrames, fixture, entry, expectExit })
//   • op — { name }: имя инструмента; calls — [{ arguments, id? }] — вызовы tools/call по порядку; явный id используется КАК ЕСТЬ, без явного — 100 + номер;
//   • argv — аргументы запуска БЕЗ --endpoint (адрес макета подставляется); fixture — параметры withSoapFixture (version, protocol, replies, maxPostBytes);
//   • entry — тестовый вход ВНЕ src/ для образцов K (отдельный скрипт, собирающий ядро для непубликуемой операции); без него — штатный
//     src/server.ts (опубликованные операции);
//   • expectedPosts — массив точных тел POST (Buffer или строка; сравнение побайтно) либо функция (posts) => void;
//   • expectedFrames — массив ожиданий к ответам tools/call (объект — deepEqual с `result`, функция — свой проверочный код);
//   • expectExit — ожидаемый код выхода процесса (по умолчанию 0).
// Порядок: (1) барьер «ноль до первого вызова» — отдельный процесс с ТЕМИ ЖЕ аргументами/сертификатом/сценарием/флагами читает ВСЕ страницы списка (иной запуск барьером не покрывается:
//   его проверяет runKernelStdio), его строгий итоговый отчёт даёт 0 попыток
// Socket.connect, макет не видит ни TCP/TLS, ни POST; (2) процесс с вызовами: имя опубликовано (ищется по всем страницам), код выхода, ноль непредвиденных
// запросов и ноль превышений предела POST. Возвращает { frames, ids (использованные id вызовов), posts, counters, exit, list }. Реквизитов и адресов в Git нет: макет на loopback.
import assert from 'node:assert/strict';
import { withSoapFixture } from '../../test/helpers/soap-fixture.ts';
import type { FixtureOptions, FixturePost } from '../../test/helpers/soap-fixture.ts';
import { assertNoAttemptsBeforeCall, call, listAllTools, runKernelStdio, SERVER_FILE } from './kernel-stdio.ts';
import type { ParsedFrame, WireTool } from './kernel-stdio.ts';
import type { CycleFrame } from '../../test/helpers/op-cycles.ts';

/** Вызов инструмента: `arguments` передаются как есть (null — тоже), без `id` берётся 100 + номер. */
export type ExerciseCall = { arguments?: unknown; id?: number };
/**
 * Текстовый результат `tools/call` без `structuredContent`: кадр с обеими копиями данных не поместился в предел кадра, и RPC выдал только текст отказа
 * (`bound()` в src/rpc.ts; так отвечает, например, `BenchPing` тестового входа при ответе службы, который сам помещается, а кадр целиком — нет).
 */
export type TextResult = { readonly content: readonly [{ readonly type: string; readonly text: string }]; readonly isError?: boolean | undefined; readonly structuredContent?: undefined };
/** Ответ на `tools/call`: `result` — результат (структурированный кадр ядра или текст); его нет у ответа с ошибкой JSON-RPC (например, `arguments: null` → -32602). */
type ToolCallReply<R> = ParsedFrame & { result?: R };
/**
 * Ожидание к кадру ответа: образец для deepEqual с `result` либо проверочная функция. Результата может не быть, а без явного типа в `<…>` вызова он может быть и текстовым:
 * сценарий, ожидающий структурированный ответ (`exerciseOperation<CycleFrame>(…)`), берёт `CycleFrame` и сужает отсутствие кадра (`frame!`); сценарий с текстовым
 * исходом оставляет широкий тип и сужает ветвь сам.
 */
export type FrameExpectation<R extends CycleFrame | TextResult = CycleFrame | TextResult> = ((result: R | undefined) => void) | { readonly [key: string]: unknown };
/** Параметры сквозного прогона (см. шапку файла). */
export type ExerciseOptions<R extends CycleFrame | TextResult = CycleFrame | TextResult> = {
  op: { name: string }; argv?: readonly string[]; calls: readonly ExerciseCall[]; expectedPosts?: readonly (Buffer | string)[] | ((posts: FixturePost[]) => void) | undefined;
  expectedFrames?: readonly FrameExpectation<R>[] | undefined; fixture?: FixtureOptions; entry?: string; forbidden?: readonly unknown[]; flags?: readonly string[]; expectExit?: number;
};

export async function exerciseOperation<R extends CycleFrame | TextResult = CycleFrame | TextResult>({ op, argv = [], calls, expectedPosts, expectedFrames, fixture = {}, entry = SERVER_FILE, forbidden = [], flags = [], expectExit = 0 }: ExerciseOptions<R>) {
  assert.ok(op && typeof op.name === 'string', 'op.name');
  assert.ok(Array.isArray(calls) && calls.length > 0, 'calls');
  const { result, posts, counters } = await withSoapFixture(fixture, async (fx) => {
    const args = [...argv, `--endpoint=${fx.endpoint}`];
    // (1) барьер: ноль попыток и ноль соединений макета до первого вызова
    const barrier = await assertNoAttemptsBeforeCall({ args, cert: fx.caFile, script: entry, flags, forbidden });
    const afterBarrier = fx.counters();
    // (2) вызовы
    const frames: (R | undefined)[] = [], ids: number[] = [];
    const seen: { list?: WireTool[] } = {};
    const exit = await runKernelStdio({
      args, cert: fx.caFile, script: entry, forbidden, flags, barrier: barrier.barrier,
      exchange: async (io) => {
        seen.list = await listAllTools(io);
        assert.ok(seen.list.some((tool: WireTool) => tool.name === op.name), `инструмент ${op.name} не опубликован`);
        for (const [i, entryCall] of calls.entries()) {
          const id = entryCall.id ?? 100 + i;                       // явно заданный id используется как есть, без прибавления
          ids.push(id);
          io.send(call(id, op.name, entryCall.arguments === undefined ? {} : entryCall.arguments));   // default — только для пропуска; null передаётся как есть
          frames.push((await io.read(id) as ToolCallReply<R>).result);   // `as`: ответ на `tools/call` — `result` необязателен, его форму называет сценарий (`R`)
        }
      },
    });
    return { frames, ids, exit, seen, barrier, afterBarrier };
  });
  assert.deepEqual(result.afterBarrier, { tcp: 0, tls: 0, posts: 0, unexpected: 0, oversize: 0 }, 'до первого вызова макет не видел соединений');
  assert.equal(result.exit.code, expectExit, 'код выхода процесса');
  assert.equal(counters.unexpected, 0, 'непредвиденные запросы к макету');
  assert.equal(counters.oversize, 0, 'превышение предела POST');
  if (typeof expectedPosts === 'function') expectedPosts(posts);
  else if (expectedPosts !== undefined) {
    assert.equal(posts.length, expectedPosts.length, 'число POST');
    for (const [i, want] of expectedPosts.entries()) assert.ok(posts[i]!.body.equals(Buffer.isBuffer(want) ? want : Buffer.from(want, 'utf8')), `тело POST ${i} не совпало побайтно`);
  }
  if (expectedFrames !== undefined) {
    assert.equal(result.frames.length, expectedFrames.length, 'число кадров');
    for (const [i, want] of expectedFrames.entries()) {
      if (typeof want === 'function') want(result.frames[i]);
      else assert.deepEqual(result.frames[i], want);
    }
  }
  return { frames: result.frames, ids: result.ids, posts, counters, exit: result.exit, list: result.seen.list! };   // `!`: список записан в exchange до вызовов (иначе прогон уже упал бы)
}
