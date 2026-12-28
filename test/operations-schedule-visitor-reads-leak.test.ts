import assert from 'node:assert/strict';
import test from 'node:test';
import type { Failure, Json, ToolResult, Warning } from '../contracts/kernel.d.mts';
import { escapeText } from './helpers/expected-xml.ts';
import { CASES, KEY, assertClean, contentsOf, payload } from './helpers/schedule-visitor-reads-kit.ts';
import type { CaseName, Row } from './helpers/schedule-visitor-reads-kit.ts';
import { CREDENTIALS, callOnceFrame as callOnce, closeReply, openReply, tag, wrap, xmlReply } from './helpers/op-kit.ts';
import type { CycleFrame } from './helpers/op-cycles.ts';
import type { FixtureRun } from './helpers/integ-run.ts';

/** Общая форма выдачи: данные или отказ; ветвь определяет проверка, поля, которых нет в ветви, необязательны. */
type Out = { readonly operation?: string; readonly data?: Json; readonly mcp?: { readonly close?: string; readonly warnings?: readonly Warning[] }; readonly error?: Failure['error'] };

// Даты, числа и boolean не могут содержать произвольный маркер в валидной записи.
function reflectionOf(name: CaseName, marker: string): readonly [contents: string, code: string] {
  const { item, data } = CASES[name];
  switch (item) {
    case 'Holiday':
    case 'Schedule': return [contentsOf(name, [{ ...data[0], NAME: marker }]), 'unsafe_output'];
    case 'VisitorRequest': return [contentsOf(name, [...data.slice(0, 1), { ...data[1], REVISOR_COMMENTS: marker }]), 'unsafe_output'];
    case 'ScheduleDay': return [contentsOf(name, [{ ...data[0], DATE: marker }]), 'xml_invalid'];
    case 'TimeInterval': return [contentsOf(name, [{ ...data[0], START: marker }]), 'xml_invalid'];
    default:
      if (marker === KEY.toUpperCase()) {
        const field = name === 'GetSchedule' ? 'ID' : 'Value';
        return [contentsOf(name, { ...data, [field]: marker }), 'unsafe_output'];
      }
      if (name === 'GetSchedule') return [contentsOf(name, { ...data, DESC: marker }), 'unsafe_output'];
      return [contentsOf(name, { ...data, ErrorMessage: marker }), 'service_message_omitted'];
  }
}

// `as`: ключи Object.entries(CASES) — именно имена случаев CASES, а значения — их записи.
for (const [name, { item, args, data }] of Object.entries(CASES) as [CaseName, (typeof CASES)[CaseName]][]) {
  test(`${name}: отражение в данных и отказ входа/закрытия проверены в обеих копиях и stderr`, async () => {
    const upperKey = KEY.toUpperCase();
    assert.notEqual(upperKey, KEY);
    // `as`: `frame` — результат `tools/call` (форма CycleFrame совместима с ToolResult), `payload` возвращает выдачу в общей форме Out.
    const check = ({ run, frame }: { run: FixtureRun; frame: CycleFrame }) => {
      assert.equal(run.code, 0, run.stderr);
      assertClean(run.stdout, `${name} stdout`);
      assertClean(run.stderr, `${name} stderr`);
      return payload(frame as ToolResult) as Out;
    };
    if (item === 'ScheduleDay' || item === 'TimeInterval') {
      const control = [data[0]!];   // `!`: у этих случаев первая запись данных есть и не пуста
      const valid = await callOnce({ name, args, contents: contentsOf(name, control), key: KEY });
      assert.deepEqual([valid.frame.isError, check(valid), valid.run.posts.length],
        [undefined, { operation: name, data: control, mcp: { close: 'closed' } }, 3]);
    }
    for (const marker of [upperKey, ...Object.values(CREDENTIALS)]) {
      assert.throws(() => assertClean(marker, name));
      const [contents, code] = reflectionOf(name, marker);
      assert.ok(contents.includes(escapeText(marker)));
      const reflected = await callOnce({ name, args, contents, key: KEY });
      const result = check(reflected);
      assert.equal(reflected.run.posts.length, 3);
      if (code === 'service_message_omitted') {
        assert.deepEqual([reflected.frame.isError, result.data, result.mcp!.warnings!.map(({ code }) => code)],
          [undefined, { Result: 0, Value: (data as Row).Value }, [code]]);   // `as`: у случая без `item` data — одна запись
      } else {
        const phase = code === 'xml_invalid' ? 'method' : 'deliver';
        assert.deepEqual([reflected.frame.isError, result.error!.code, result.error!.phase, result.error!.outcome, result.error!.closeState, 'data' in result],
          [true, code, phase, null, 'closed', false]);
      }
    }
    const message = tag('ErrorMessage', escapeText(CREDENTIALS.password));
    const denied = await callOnce({ name, args, replies: [xmlReply('OpenSession', wrap('OpenSessionResult', tag('Result', -1) + message))] });
    assert.deepEqual([denied.frame.isError, check(denied).error!.code, denied.run.posts.length], [true, 'internal_session_denied', 1]);
    const close = closeReply('1.1');
    const lostClose = await callOnce({ name, args, replies: [openReply('1.1', KEY), xmlReply(name, contentsOf(name)),
      { ...close, body: close.body.replace('<CloseSessionResponse ', `<CloseSessionResponse invalid="${upperKey}" `) }] });
    assert.deepEqual([lostClose.frame.isError, check(lostClose), lostClose.run.posts.length], [
      undefined, { operation: name, data, mcp: { close: 'unconfirmed' } }, 3,
    ]);
  });
}
