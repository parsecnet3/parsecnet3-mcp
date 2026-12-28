import assert from 'node:assert/strict';
import test from 'node:test';
import { REGISTRY } from '../src/registry.ts';
import { CREDENTIALS, EXPLICIT_SESSION, XSI, callOnceFrame as callOnce, closeReply, nilElement, openReply, recordXml, rig, s1Posts, wrap, xmlReply } from './helpers/op-kit.ts';
import { fault, request } from './helpers/expected-xml.ts';
import type { Failure } from '../contracts/kernel.d.mts';
import type { CycleFrame } from './helpers/op-cycles.ts';

const ID = '00000000-0000-4000-8000-0000000000ab';
const CASES: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  GetOrgUnitSubItems: { orgUnitID: ID },
  GetOrgUnitSubItemsHierarhyWithPersons: { orgUnitID: ID },
  GetOrgUnitSubItemsHierarhyWithVehicle: { orgUnitID: ID },
  GetOrgUnitSubItemsHierarhyWithVisitors: { orgUnitID: ID },
  GetOrgUnitsHierarhyWithPersons: {},
  GetOrgUnitsHierarhyWithVehicle: {},
  GetOrgUnitsHierarhyWithVisitors: {},
};
const row = (type: string, xml = '') => `<BaseObject ${XSI} i:type="${type}">${xml}</BaseObject>`;
const empty = '<BaseObject/>';
/** Выдача вызова: ветви (успех, отказ, ошибка) взаимоисключающи, поэтому `data`, `mcp` и `error` необязательны и читаются через `!` там, где тест ожидает ветвь. */
type Content = { readonly data?: unknown; readonly error?: Failure['error'] };
const valueOf = (frame: Pick<CycleFrame, 'content'> & { readonly structuredContent: object }) => {
  assert.deepEqual(frame.content.map(({ type }) => type), ['text']);
  assert.deepEqual(JSON.parse(frame.content[0].text), frame.structuredContent);
  return frame.structuredContent as Content;   // `as`: структурированный результат — запись выдачи; ветви различаются полями
};
const operation = (name: string) => {
  const entry = REGISTRY.find((e) => e.name === name);
  assert.ok(entry?.operation, `${name}: нет отдельного контракта`);
  return entry.operation;
};

for (const [name, args] of Object.entries(CASES)) {
  const result = (xml: string) => wrap(`${name}Result`, xml);
  for (const version of ['1.1', '1.2'] as const) {
    test(`${name}, SOAP ${version}: смешанная последовательность и точный цикл S1`, async () => {
      const op = operation(name);
      assert.deepEqual([op.sessionClass, op.effect, op.resultPolicy, op.paging], ['S1', 'read', 'value', 'local']);
      const unit = recordXml('BaseObject', [['ID', ID], ['NAME', '']], 'BaseOrgUnit');
      const contents = result(empty + unit + nilElement('BaseObject') + row('BaseObject') + unit);
      const record = { $type: 'BaseOrgUnit', ID, NAME: '' };
      const { run, frame } = await callOnce({ name, args, version, contents, key: EXPLICIT_SESSION });
      assert.equal(run.code, 0, run.stderr);
      assert.equal(frame.isError, undefined);
      assert.deepEqual(valueOf(frame), { operation: name, data: [{}, record, null, {}, record], mcp: { close: 'closed' } });
      assert.deepEqual(run.posts.map(({ text }) => text), s1Posts(version, name, Object.entries(args), EXPLICIT_SESSION));
    });
  }

  test(`${name}: пропуск результата не массив; пустой массив не пустая запись`, async () => {
    const op = operation(name);
    for (const [contents, expected] of [['', { mcp: { dataState: 'absent' } }], [result(''), { data: [], mcp: {} }]] as const) {
      const kit = rig({ replies: [xmlReply(name, contents)], internalSession: 'deny' });
      const frame = await kit.run(op, { ...args, sessionRef: kit.openRef(EXPLICIT_SESSION) });
      assert.equal(frame.isError, undefined);
      assert.deepEqual(valueOf(frame), { operation: name, ...expected });
      assert.deepEqual(kit.calls.map(({ request: post }) => new TextDecoder().decode(post.body)),
        [request({ method: name, fields: [['sessionID', EXPLICIT_SESSION], ...Object.entries(args)] })]);
    }
  });

  test(`${name}: недопустимые аргументы или ссылка не запускают метод/запасной вход`, async () => {
    const op = operation(name);
    const kit = rig({ replies: [], internalSession: 'deny' });
    const sessionRef = kit.openRef(EXPLICIT_SESSION);
    const wrongOrg = 'orgUnitID' in args ? {} : { orgUnitID: ID };
    for (const [input, code] of [
      [args, 'internal_session_denied'], [{ ...args, sessionRef: rig({ replies: [] }).openRef() }, 'ref_invalid'],
      [{ ...args, sessionID: ID }, 'invalid_arguments'], [{ ...wrongOrg, sessionRef }, 'invalid_arguments'],
    ] as const) {
      const frame = await kit.run(op, input);
      assert.deepEqual([frame.isError, valueOf(frame).error!.code, kit.calls.length], [true, code, 0]);
    }
  });

  test(`${name}: недопустимый тип, QName, поле или nil в хвосте не дают частичный ответ`, async () => {
    const op = operation(name);
    for (const [contents, code] of [
      [nilElement(`${name}Result`), 'bad_receipt'],
      ...[row('Session', `<SessionID>${ID}</SessionID><RootOrgUnitID>${ID}</RootOrgUnitID><RootTerritoryID>${ID}</RootTerritoryID>`),
        row('NotAParsecType'), `<BaseObject ${XSI} xmlns:f="urn:synthetic:foreign" i:type="f:BaseOrgUnit"><ID>${ID}</ID></BaseObject>`,
        wrap('BaseObject', `<ID>${ID}</ID>`), row('BaseOrgUnit', nilElement('ID'))].map((s): [string, string] => [result(empty + s), 'xml_invalid']),
    ] as const) {
      const kit = rig({ replies: [xmlReply(name, contents)] });
      const frame = await kit.run(op, { ...args, sessionRef: kit.openRef() });
      assert.deepEqual([frame.isError, valueOf(frame).error?.code, 'data' in valueOf(frame), kit.calls.length], [true, code, false, 1]);
    }
  });

  test(`${name}: обрыв, Fault и неподтверждённое закрытие различаются; повторов нет`, async () => {
    const open = openReply('1.1', EXPLICIT_SESSION);
    const close = closeReply('1.1');
    for (const [reply, code] of [[{ destroy: true }, 'transport_failed'],
      [{ status: 500, body: fault({ text: CREDENTIALS.password }) }, 'soap_fault']] as const) {
      const { frame, run } = await callOnce({ name, args, replies: [open, reply, close] });
      const { error } = valueOf(frame);
      assert.deepEqual([frame.isError, error!.code, error!.phase, error!.closeState, error!.outcome, run.posts.length],
        [true, code, 'method', 'closed', null, 3]);
      assert.ok(!run.stdout.includes(CREDENTIALS.password) && !run.stderr.includes(CREDENTIALS.password));
    }
    const { frame, run } = await callOnce({ name, args, replies: [open, xmlReply(name, result(empty)), { destroy: true }] });
    assert.deepEqual([frame.isError, valueOf(frame), run.posts.length], [undefined, { operation: name, data: [{}], mcp: { close: 'unconfirmed' } }, 3]);
  });

  test(`${name}: вложенный anyType проецируется, реквизиты в хвосте видны защите до первой страницы`, async () => {
    const op = operation(name);
    const extra = (v: string) => row('ExtraFieldValue', `<TEMPLATE_ID>${ID}</TEMPLATE_ID><VALUE ${XSI} xmlns:x="http://www.w3.org/2001/XMLSchema" i:type="x:string">${v}</VALUE>`);
    const kit = rig({ replies: [xmlReply(name, result(extra('пример'))),
      xmlReply(name, result(empty.repeat(1400) + extra(CREDENTIALS.password)))], frameBytes: 4096 });
    const input = { ...args, sessionRef: kit.openRef() };
    const ok = await kit.run(op, input);
    assert.deepEqual(valueOf(ok).data, [{ $type: 'ExtraFieldValue', TEMPLATE_ID: ID, VALUE: { type: 'xs:string', lexical: 'пример' } }]);
    const refused = await kit.run(op, input);
    assert.deepEqual([refused.isError, valueOf(refused).error?.code, 'data' in valueOf(refused), 'mcp' in valueOf(refused), kit.calls.length],
      [true, 'unsafe_output', false, false, 2]);
    assert.equal(JSON.stringify(refused).includes(CREDENTIALS.password), false);
  });
}
