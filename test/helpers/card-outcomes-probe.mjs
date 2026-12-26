// Child process of test/card-outcomes-kernel.test.mjs: runs the kernel on a mock service (the kit of the executor tests) and prints, as JSON, the declaration facts of the operations
// it uses and the observed answers to a missing, repeated or unreadable result, an empty receipt and the continue codes. It runs in its own process because the kit builds its own
// type layer, which must not be mixed with the registry of the generator.
import { createRpcFrame } from '../../src/kernel/rpc-tools-frame.mjs';
import { CREDENTIALS, KEYS, OPS, R, rig, sc, sessionRefFor, xmlReply, publish } from './kernel-executor-kit.mjs';

const field = (op) => op.response.fields.find((item) => item.name.local === op.projection.result);
const BRANCHES = ['Present', 'Absent', 'AbsentReceipt'];
const facts = Object.fromEntries(['GetHolidays', 'DeleteOrgUnit', 'ContinueSession', 'CloseSession', 'OpenEventHistorySession', 'GetEventHistoryResultCount', 'CloseEventHistorySession', 'GetGuidValue', 'CreateGuidThing'].map((name) => {
  const op = OPS[name];
  return [name, { policy: op.resultPolicy, effect: op.effect, session: op.sessionClass, result: op.projection.result, min: field(op)?.min ?? null, nillable: field(op)?.nillable ?? null, branches: Object.keys(op.outputSchema.$defs).filter((key) => BRANCHES.includes(key)).sort() }];
}));

const shape = (result) => {
  const body = sc(result);
  return { isError: result.isError === true, data: 'data' in body, dataState: body.mcp?.dataState, outcome: body.mcp?.outcome, warning: body.mcp?.warnings?.[0]?.code, code: body.error?.code, errorOutcome: body.error?.outcome, dataKeys: body.data !== null && typeof body.data === 'object' ? Object.keys(body.data).sort() : undefined };
};
const tag = (name, inner) => `<${name}>${inner}</${name}>`;
const observations = [];
const observe = async (label, name, args, reply, withReport = false, withSession = true) => {
  const r = rig({ replies: [reply] });
  const session = sessionRefFor(r.store);
  const extra = withReport ? { reportRef: publish(r.store, 'report', KEYS.report, r.store.resolve(session, 'session')) } : {};
  observations.push({ label, name, observed: shape(await r.call(OPS[name], { ...(withSession ? { sessionRef: session } : {}), ...extra, ...args })) });
};

const COUNT = 'GetEventHistoryResultCount';
await observe('required scalar of a read: missing', COUNT, {}, R.noResult(COUNT), true);
await observe('required scalar of a read: unreadable', COUNT, {}, xmlReply(COUNT, tag(`${COUNT}Result`, 'x')), true);
await observe('required scalar of a read: repeated', COUNT, {}, xmlReply(COUNT, `${tag(`${COUNT}Result`, '1')}${tag(`${COUNT}Result`, '2')}`), true);
await observe('optional result of a read: missing', 'GetHolidays', {}, R.noResult('GetHolidays'));
await observe('optional result of a write: missing', 'DeleteOrgUnit', { orgUnitID: KEYS.other }, R.noResult('DeleteOrgUnit'));
await observe('optional result of a write: unreadable code', 'DeleteOrgUnit', { orgUnitID: KEYS.other }, xmlReply('DeleteOrgUnit', tag('DeleteOrgUnitResult', tag('Result', 'x'))));
await observe('report opener: missing', 'OpenEventHistorySession', {}, R.noResult('OpenEventHistorySession'));
await observe('close: confirmed', 'CloseSession', {}, R.close());
await observe('close: wrapper with content', 'CloseSession', {}, xmlReply('CloseSession', '<Junk/>'));
await observe('report close: confirmed', 'CloseEventHistorySession', {}, xmlReply('CloseEventHistorySession'), true);
await observe('report close: wrapper with content', 'CloseEventHistorySession', {}, xmlReply('CloseEventHistorySession', '<Junk/>'), true);
await observe('continue: code 7', 'ContinueSession', {}, xmlReply('ContinueSession', tag('ContinueSessionResult', '7')));
await observe('continue: code -1', 'ContinueSession', {}, xmlReply('ContinueSession', tag('ContinueSessionResult', '-1')));
await observe('continue: result missing', 'ContinueSession', {}, xmlReply('ContinueSession', ''));
await observe('continue: not an integer', 'ContinueSession', {}, xmlReply('ContinueSession', tag('ContinueSessionResult', 'x')));
// A BaseResult-derived answer whose data beyond Result/ErrorMessage is damaged. The same cases on a report opener (an effect, required Value), a read and a write with a required Value.
const BASE = [['OpenEventHistorySession', {}, true], ['GetGuidValue', {}, true], ['CreateGuidThing', {}, true]];
for (const [name, args, withSession] of BASE) {
  const wrapper = `${name}Result`;
  const reply = (inner) => xmlReply(name, tag(wrapper, inner));
  await observe(`base [${name}]: refusal, required Value missing`, name, args, reply(tag('Result', '-1') + tag('ErrorMessage', 'denied')), false, withSession);
  await observe(`base [${name}]: refusal, Value unreadable`, name, args, reply(tag('Result', '5') + tag('Value', '<Junk><Deep/></Junk>')), false, withSession);
  await observe(`base [${name}]: confirmed, required Value missing`, name, args, reply(tag('Result', '0')), false, withSession);
  await observe(`base [${name}]: Result unreadable`, name, args, reply(tag('Result', 'x')), false, withSession);
  await observe(`base [${name}]: Result missing in the wrapper`, name, args, reply(tag('Value', 'zz')), false, withSession);
  await observe(`base [${name}]: Result repeated`, name, args, reply(tag('Result', '-1') + tag('Result', '-1')), false, withSession);
}
// Delivery of an answer that was decoded: the frame of the real serializer of the kernel (the whole JSON-RPC line with its LF and both copies of the result), the limit exactly at the size of the
// whole answer and one byte below, a `Value` that shows a key the kernel protects, and a refusal whose `ErrorMessage` does not fit.
const FRESH = '0f1e2d3c-4b5a-4968-8776-655443322110';
const framed = async (name, args, withSession, reply, maxBytes) => {
  const r = rig({ replies: [reply] });
  const session = sessionRefFor(r.store);
  const result = await r.call(OPS[name], { ...(withSession ? { sessionRef: session } : {}), ...args }, createRpcFrame({ maxBytes, id: 7 }));
  return { result, posts: r.calls.length };
};
const roomy = 1 << 20;
const measured = async (name, args, withSession, reply) => createRpcFrame({ maxBytes: roomy, id: 7 }).measure((await framed(name, args, withSession, reply, roomy)).result).actual;
const seen = (label, name, { result, posts }, bytes) => observations.push({ label, name, observed: { ...shape(result), posts, warnings: sc(result).mcp?.warnings?.map((warning) => warning.code), limit: sc(result).error?.limit, bytes } });
for (const [name, args, withSession] of BASE) {
  const reply = (inner) => xmlReply(name, tag(`${name}Result`, inner));
  const confirmed = reply(tag('Result', '0') + tag('Value', FRESH));
  const size = await measured(name, args, withSession, confirmed);
  seen(`delivery [${name}]: confirmed, frame exactly the answer`, name, await framed(name, args, withSession, confirmed, size), size);
  seen(`delivery [${name}]: confirmed, frame one byte short`, name, await framed(name, args, withSession, confirmed, size - 1), size);
  const refusal = reply(tag('Result', '-1') + tag('ErrorMessage', 'Z'.repeat(4000)) + tag('Value', FRESH));
  const whole = await measured(name, args, withSession, refusal);
  seen(`delivery [${name}]: refusal, frame exactly the answer`, name, await framed(name, args, withSession, refusal, whole), whole);
  seen(`delivery [${name}]: refusal, frame one byte short`, name, await framed(name, args, withSession, refusal, whole - 1), whole);
}
// A refusal with a long string `Value` that does not fit: the limit one byte below the whole answer. A read and a write on the operator session keep the receipt, the other write is an error.
for (const [name, args] of [['GetObjectName', { objectID: KEYS.other }], ['StringWrite', {}], ['StringWriteOnSession', {}]]) {
  const refusal = xmlReply(name, tag(`${name}Result`, tag('Result', '-1') + tag('ErrorMessage', 'denied') + tag('Value', 'V'.repeat(3000))));
  const whole = await measured(name, args, true, refusal);
  seen(`delivery [${name}]: refusal, long Value, frame exactly the answer`, name, await framed(name, args, true, refusal, whole), whole);
  seen(`delivery [${name}]: refusal, long Value, frame one byte short`, name, await framed(name, args, true, refusal, whole - 1), whole);
}
for (const [name, args] of [...BASE.filter(([name]) => name !== 'OpenEventHistorySession'), ['GuidWriteOnSession', {}]]) {
  const reply = (code) => xmlReply(name, tag(`${name}Result`, tag('Result', code) + tag('Value', KEYS.session)));
  seen(`delivery [${name}]: confirmed, Value shows a session key`, name, await framed(name, args, true, reply('0'), roomy));
  seen(`delivery [${name}]: refusal, Value shows a session key`, name, await framed(name, args, true, reply('-1'), roomy));
}
// The protection against an echo of the operator credentials depends on `credential-reflection`; the check of service keys does not; an opener checks its service message whatever the setting.
const echoed = async (mode, name, args, reply, withSession = true) => {
  const r = rig({ replies: [reply], credentialReflection: mode });
  const session = sessionRefFor(r.store);
  return shape(await r.call(OPS[name], { ...(withSession ? { sessionRef: session } : {}), ...args }));
};
const valueOf = (text) => xmlReply('GetObjectName', tag('GetObjectNameResult', tag('Result', '0') + tag('Value', text)));
const password = CREDENTIALS.password;
const echoes = [['whole password', password], ['password inside a longer value', `prefix ${password} suffix`], ['session key', KEYS.session]];
for (const mode of ['exact', 'substring', 'off']) {
  for (const [label, text] of echoes) {
    const observed = await echoed(mode, 'GetObjectName', { objectID: KEYS.other }, valueOf(text));
    observations.push({ label: `credentials [${mode}]: Value is the ${label}`, name: 'GetObjectName', observed: { ...observed, mode, echo: label } });
  }
}
const refusalWithMessage = (name, text) => xmlReply(name, tag(`${name}Result`, tag('Result', '-1') + tag('ErrorMessage', text)));
for (const mode of ['exact', 'substring', 'off']) {
  const opener = await echoed(mode, 'OpenSession', {}, refusalWithMessage('OpenSession', `prefix ${password} suffix`), false);
  observations.push({ label: `credentials [${mode}]: ErrorMessage of an opener holds the password`, name: 'OpenSession', observed: { ...opener, mode, echo: 'message of an opener' } });
  const other = await echoed(mode, 'CreateGuidThing', {}, refusalWithMessage('CreateGuidThing', `prefix ${password} suffix`));
  observations.push({ label: `credentials [${mode}]: ErrorMessage of another operation holds the password`, name: 'CreateGuidThing', observed: { ...other, mode, echo: 'message of another operation', messageKept: other.dataKeys?.includes('ErrorMessage') === true } });
}
process.stdout.write(JSON.stringify({ facts, observations }));
