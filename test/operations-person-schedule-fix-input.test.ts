import assert from 'node:assert/strict';
import test from 'node:test';
import { REGISTRY } from '../src/registry.ts';
import { request } from './helpers/expected-xml.ts';
import { CASES, DATE, FIX, KEY, SCHEDULE, contentsOf, opOf, payload } from './helpers/person-schedule-fix-kit.ts';
import { S1_ARGV, closeReply, openReply, resultOf, rig, runKernel, s1Replies, toolCall, withServer, xmlReply } from './helpers/op-kit.ts';
import type { Failure, Json, JsonObject, ToolResult } from '../contracts/kernel.d.mts';
import type { FieldEntry } from './helpers/expected-xml.ts';
import type { CaseName } from './helpers/person-schedule-fix-kit.ts';

/** Структурированный результат, где тест читает `data` (у ветвей ToolResult оно есть не везде). */
type WithData<D = unknown> = { readonly data: D };
/** Кандидат на вход CreateWorktimeSchedule: тест читает число дней. */
type Candidate = JsonObject & { readonly days: readonly Json[] };

const ADD_SAVE = ['AddPersonScheduleFix', 'SavePersonScheduleFix'] as const;
const CREATE = 'CreateWorktimeSchedule';
const DAY = { DATE, INDEX: 0 };
const INTERVAL = { START: DATE, END: DATE };

async function accepts(name: CaseName, args: JsonObject, fields?: readonly FieldEntry[]) {
  const kit = rig({ internalSession: 'deny', replies: [xmlReply(name, contentsOf(name))] });
  const result = await kit.run(opOf(name), { ...args, sessionRef: kit.openRef(KEY) });
  assert.deepEqual([result.isError, (payload(result) as WithData).data, kit.calls.length], [undefined, CASES[name].data, 1]);   // `as`: у успешного вызова структурированный результат несёт data
  if (fields) {
    assert.equal(new TextDecoder().decode(kit.calls[0]!.request.body), request({ method: name, fields: [['sessionID', KEY], ...fields] }));   // `!`: один POST проверен выше
  }
  return new TextDecoder().decode(kit.calls[0]!.request.body);
}

async function refuses(name: CaseName, args: JsonObject) {
  const kit = rig({ replies: [] });
  const result = await kit.run(opOf(name), { ...args, sessionRef: kit.openRef(KEY) });
  assert.deepEqual([result.isError, (payload(result) as Failure).error.code, (payload(result) as Failure).error.outcome, kit.calls.length],   // `as`: отказ ядра — ветвь Failure
    [true, 'invalid_arguments', CASES[name].effect === 'read' ? null : 'not_sent', 0]);
}

// Вход, допустимый по WSDL, доходит до провода целиком (полный цикл Open → метод → Close по ссылке сеанса). Прежняя половина сравнения
// («старый адаптер отвергает такой вход до сети») удалена; `control` сохранён в сигнатуре для вызывающих.
async function reverseControl(name: CaseName, control: JsonObject, candidate: JsonObject) {
  const data = CASES[name].data;
  // Полный транспорт: двойник rig читает фиксированные первые 512 байт как UTF-8
  // и может ошибочно отвергнуть запрос с многобайтным символом на этой границе.
  const second = await withServer({ argv: [...S1_ARGV, `--allow-rule=name:OpenSession,${name},CloseSession`],
    replies: [openReply('1.1', KEY), xmlReply(name, contentsOf(name)), closeReply('1.1')] }, async ({ call }) => {
    const opened = await call('OpenSession');
    // `as`: result вызова tools/call имеет форму результата инструмента, у открытия сеанса data.Value несёт sessionRef.
    const sessionRef = (payload(opened.result as ToolResult) as WithData<{ readonly Value: { readonly sessionRef: string } }>).data.Value.sessionRef;
    const { result } = await call(name, { ...candidate, sessionRef });
    assert.deepEqual([result!.isError, (payload(result as ToolResult) as WithData).data], [undefined, data]);   // `!`: на вызов приходит ответ с result
    await call('CloseSession', { sessionRef });
  });
  assert.deepEqual([second.code, second.posts.length, second.counters.unexpected], [0, 3, 0]);
  assert.deepEqual(second.posts.map(({ headers }) => (headers.soapaction as string | undefined)?.split('/').at(-1)), ['OpenSession"', `${name}"`, 'CloseSession"']);   // `as`: на каждый POST приходит ровно один заголовок SOAPAction
  return second.posts[1]!.text;   // `!`: цикл из трёх POST проверен выше
}

for (const name of ADD_SAVE) {
  test(`${name}: пропуск fix и COMMENT, пустой COMMENT, null и неполная запись`, async () => {
    await accepts(name, {}, []);
    const { COMMENT, ...without } = FIX;
    await accepts(name, { fix: without }, [['fix', Object.entries(without)]]);
    await accepts(name, { fix: FIX }, [['fix', Object.entries(FIX)]]);
    await refuses(name, { fix: null });
    await refuses(name, { fix: { ...FIX, COMMENT: null } });
    const { END, ...missing } = FIX;
    await refuses(name, { fix: missing });
    for (const TYPE_ID of [-2147483649, 2147483648]) await refuses(name, { fix: { ...FIX, TYPE_ID } });
  });

  test(`${name}: обратный контроль — пробелы dateTime, длинная дробь и комментарий без прежнего предела`, async () => {
    const control = { fix: FIX };
    for (const fix of [
      { ...FIX, START: ` \t${DATE}\n` },
      { ...FIX, END: DATE.replace('-03:30', '7'.repeat(260) + '-03:30') },
      { ...FIX, COMMENT: 'Я'.repeat(16_385) },
      { ...FIX, COMMENT: 'строка\u2028продолжение' },
    ]) {
      const body = await reverseControl(name, control, { fix });
      assert.equal(body, request({ method: name, fields: [['sessionID', KEY], ['fix', Object.entries({ ...fix, START: fix.START.trim() })]] }));
    }
  });
}

test(`${CREATE}: независимый пропуск и пустой days, nil только в позициях`, async () => {
  await accepts(CREATE, {}, []);
  await accepts(CREATE, { schedule: SCHEDULE }, [['schedule', Object.entries(SCHEDULE)]]);
  await accepts(CREATE, { days: [] }, [['days', []]]);
  await accepts(CREATE, { days: [null, DAY, { ...DAY, INTERVALS: [null, INTERVAL] }] }, [
    ['days', [['ScheduleDay', null], ['ScheduleDay', Object.entries(DAY)], ['ScheduleDay', [...Object.entries(DAY),
      ['INTERVALS', [['TimeInterval', null], ['TimeInterval', Object.entries(INTERVAL)]]]]]]],
  ]);
  const input = { schedule: SCHEDULE, days: [DAY] };
  for (const args of [
    { ...input, schedule: null }, { ...input, days: null }, { ...input, schedule: { ...SCHEDULE, NAME: null } },
    { ...input, days: [{ ...DAY, INTERVALS: null }] }, { ...input, days: [{ ...DAY, $type: 'ScheduleFix' }] },
    { ...input, days: [{ ...DAY, ACTION: 1 }] },
  ]) await refuses(CREATE, args);
});

test(`${CREATE}: обратный контроль — наследники, строки, dateTime и прежние пределы массивов`, async () => {
  const control = { schedule: SCHEDULE, days: [DAY] };
  const derived = await reverseControl(CREATE, control, { ...control, days: [
    { ...DAY, $type: 'ScheduleFix', INTERVALS: [{ ...INTERVAL, $type: 'WorktimeInterval', TYPE: -1 }], ACTION: 1 },
  ] });
  assert.match(derived, /(?:i|xsi):type="[^"]*ScheduleFix"/);
  assert.match(derived, /(?:i|xsi):type="[^"]*WorktimeInterval"/);
  // `as`: у каждого кандидата в списке есть days.
  for (const [candidate, expectedElement] of [
    [{ ...control, schedule: { ...SCHEDULE, NAME: 'Я'.repeat(257) } }, `<NAME>${'Я'.repeat(257)}</NAME>`],
    [{ ...control, schedule: { ...SCHEDULE, DESC: 'Я'.repeat(257) } }, `<DESC>${'Я'.repeat(257)}</DESC>`],
    [{ ...control, schedule: { ...SCHEDULE, NAME: 'Смена\nдва' } }, '<NAME>Смена\nдва</NAME>'],
    [{ ...control, days: [{ ...DAY, DATE: ` \t${DATE}\n` }] }, `<DATE>${DATE}</DATE>`],
    [{ ...control, days: Array(501).fill(null) }, 'ScheduleDay'],
    [{ ...control, days: [{ ...DAY, INTERVALS: Array(501).fill(null) }] }, 'TimeInterval'],
    [{ ...control, days: Array(5).fill({ ...DAY, INTERVALS: Array(400).fill(null) }) }, 'TimeInterval'],
  ] as readonly (readonly [candidate: Candidate, expectedElement: string])[]) {
    const body = await reverseControl(CREATE, control, candidate);
    if (expectedElement === 'ScheduleDay' || expectedElement === 'TimeInterval') {
      const count = expectedElement === 'ScheduleDay' || candidate.days.length === 1 ? 501 : 2000;
      assert.equal(body.split(`<${expectedElement} `).length - 1, count);
    } else assert.ok(body.includes(expectedElement));
  }
});

test(`${CREATE}: обратный контроль — больше 256 КиБ без превышения прежних пределов полей и числа позиций`, async () => {
  const control = { schedule: SCHEDULE, days: Array(7).fill({ ...DAY, INTERVALS: Array(100).fill(INTERVAL) }) };
  const long = DATE.replace('-03:30', '7'.repeat(177) + '-03:30');
  assert.ok(long.length < 256);
  const large = { ...control, days: Array(7).fill({ ...DAY, INTERVALS: Array(100).fill({ START: long, END: long }) }) };
  const body = await reverseControl(CREATE, control, large);
  assert.ok(Buffer.byteLength(body) > 262_144);
  assert.equal(body.split(`<START>${long}</START>`).length - 1, 700);
  assert.equal(body.split(`<END>${long}</END>`).length - 1, 700);
});

test('DeletePersonScheduleFix и GetPersonScheduleFixes: обязательные GUID сохраняются на проводе, недопустимые не отправляются', async () => {
  for (const name of ['DeletePersonScheduleFix', 'GetPersonScheduleFixes'] as const) {
    const args: Readonly<Record<string, string>> = CASES[name].args;
    await accepts(name, args, Object.entries(args));
    for (const field of Object.keys(args)) {
      const { [field]: omitted, ...without } = args;
      for (const candidate of [without, { ...args, [field]: null }, { ...args, [field]: `{${omitted}}` }]) await refuses(name, candidate);
    }
  }
});
