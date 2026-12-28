// Единый тест совместимости открывателя с потребителями ключа редактирования. Потребители — НАСТОЯЩИЕ операции (SavePerson, SetPersonWorktimeSchedule, SaveOrgUnit; синтетические
// потребители здесь не используются; остальные операции записи по ключу редактирования проверяют operations-editing-writes-*.test.ts).
// Проверяется: ссылка personEditRef/orgUnitEditRef, выданная НАСТОЯЩИМ открывателем над НАСТОЯЩИМ операторским сеансом, принимается потребителем, а контракт жизненного цикла сохраняется — один POST без sessionID
// с ключом редактирования; `consume` инвалидирует ссылку ТОЛЬКО подтверждённым Result=0 (закрыватель после этого — ref_invalid без POST); потребитель без `consume` ссылку сохраняет (её можно закрыть явно);
// ссылка другого вида и ссылка сеанса не принимаются; закрытие родителя делает ссылку недействительной.
import assert from 'node:assert/strict';
import test from 'node:test';
import type { JsonObject, Operation, RefKind, RefStore } from '../contracts/kernel.d.mts';
import { fault, request } from './helpers/expected-xml.ts';
import { EDIT_KEYS, KINDS, OBJECT_ID, OPS, SKEYS, bodyAt, closeEditReply, consumerReply, errorOf, openEditReply, opOf, outcomeOf, sessionCloseReply, world } from './helpers/editing-sessions-kit.ts';
import type { EditKind } from './helpers/editing-sessions-kit.ts';

const faultReply = () => ({ status: 500, body: fault({ text: 'SYNTH-FAULT-TEXT' }), contentType: 'text/xml; charset=utf-8' });
const alive = (kit: { readonly refs: RefStore }, ref: string, kind: RefKind) => { try { kit.refs.resolve(ref, kind); return true; } catch { return false; } };
/** Потребитель ключа редактирования: вид сеанса, операция, признак consume, построитель аргументов; `wireName` — имя метода в ответе (по умолчанию имя операции). */
type Consumer = { def: EditKind; name: string; op: Operation; consume: boolean; args: (ref: string) => JsonObject; wireName?: string };
// Потребители — НАСТОЯЩИЕ операции штатного реестра: три представителя — с consume (SavePerson, SaveOrgUnit) и без него (SetPersonWorktimeSchedule: PDF автозакрытия не обещает).
const CASES: readonly Consumer[] = [
  { def: KINDS.person, name: 'SavePerson', op: opOf('SavePerson'), consume: true, args: (ref) => ({ personEditRef: ref }) },
  { def: KINDS.person, name: 'SetPersonWorktimeSchedule', op: opOf('SetPersonWorktimeSchedule'), consume: false, args: (ref) => ({ personEditRef: ref, scheduleID: OBJECT_ID }) },
  { def: KINDS.org, name: 'SaveOrgUnit', op: opOf('SaveOrgUnit'), consume: true, args: (ref) => ({ orgUnitEditRef: ref, orgUnit: { ID: OBJECT_ID } }) },
];

// `!`: во всех `errorOf(...)!` сценарий ожидает отказ (ветвь Failure); без него было бы то же TypeError, как и раньше.
for (const { def, name, op, consume, args, wireName = name } of CASES) {
  for (const version of ['1.1', '1.2'] as const) {
    test(`совместимость ${def.open} → ${name} (SOAP ${version}): выданная ссылка принимается потребителем — один POST, в теле только ключ редактирования (${def.wireKey}) и нет sessionID; ключ службы тот же, что вернул открыватель`, async () => {
      const w = await world({ version, replies: [openEditReply(def.open, { version }), consumerReply(wireName, { version })] });
      const ref = await w.editRef(def);
      const before = w.kit.calls.length;
      const frame = await w.kit.run(op, args(ref));
      assert.equal(frame.isError, undefined);
      assert.equal(w.kit.calls.length, before + 1, 'один POST потребителя, операторский сеанс не открывается и не продлевается');
      const body = bodyAt(w.kit, before);
      assert.ok(body.includes(`<${def.wireKey}>${EDIT_KEYS.first}</${def.wireKey}>`) && !body.includes('<sessionID>') && !body.includes(SKEYS.session), 'ключ редактирования подставлен ядром, ключа сеанса нет');
      if (name === 'SavePerson') assert.equal(body, request({ version, method: 'SavePerson', fields: [[def.wireKey, EDIT_KEYS.first]] }));
      assert.equal(JSON.stringify(frame).includes(EDIT_KEYS.first), false, 'ключ службы не выдаётся и потребителем');
    });
  }

  test(`совместимость ${def.open} → ${name}: ${consume ? 'consume — подтверждённый Result=0 инвалидирует ссылку ДО выдачи; закрыватель и повтор потребителя — ref_invalid без POST' : 'без consume — ссылка жива после Result=0 и закрывается явно настоящим закрывателем'}`, async () => {
    const w = await world({ replies: [openEditReply(def.open), consumerReply(wireName), ...(consume ? [] : [closeEditReply(def.close)])] });
    const ref = await w.editRef(def);
    assert.equal((await w.kit.run(op, args(ref))).isError, undefined);
    const calls = w.kit.calls.length;
    if (consume) {
      assert.ok(!alive(w.kit, ref, def.kind), 'ссылка израсходована');
      for (const frame of [await w.close(def, ref), await w.kit.run(op, args(ref))]) assert.deepEqual([errorOf(frame)!.code, errorOf(frame)!.outcome], ['ref_invalid', 'not_sent']);
      assert.equal(w.kit.calls.length, calls, 'ни одного POST');
    } else {
      assert.ok(alive(w.kit, ref, def.kind), 'ссылка жива');
      assert.equal((await w.close(def, ref)).isError, undefined, 'явное закрытие по той же ссылке');
      assert.equal(w.kit.calls.length, calls + 1);
      assert.ok(!alive(w.kit, ref, def.kind));
    }
  });

  test(`совместимость ${def.open} → ${name}: отказ службы (Result≠0) и Fault ссылку НЕ расходуют — её можно использовать повторно и закрыть явно; ключ службы не выдаётся`, async () => {
    const w = await world({ replies: [openEditReply(def.open), consumerReply(wireName, { result: -1, message: 'нет' }), faultReply(), closeEditReply(def.close)] });
    const ref = await w.editRef(def);
    const rejected = await w.kit.run(op, args(ref));
    assert.deepEqual([rejected.isError, outcomeOf(rejected)], [true, 'rejected']);
    assert.ok(alive(w.kit, ref, def.kind), 'после отказа ссылка жива');
    const unknown = await w.kit.run(op, args(ref));
    assert.deepEqual([unknown.isError, outcomeOf(unknown)], [true, 'unknown']);
    assert.ok(alive(w.kit, ref, def.kind), 'после Fault ссылка жива');
    assert.equal((await w.close(def, ref)).isError, undefined, 'ссылка после отказа и Fault закрывается явно настоящим закрывателем');
    assert.ok(!alive(w.kit, ref, def.kind));
    for (const key of Object.values(EDIT_KEYS)) assert.ok(!JSON.stringify([rejected, unknown]).includes(key));
  });

  test(`совместимость ${def.open} → ${name}: ссылка другого вида, ссылка сеанса и посторонняя ссылка — ref_invalid до сети; закрытый подтверждённо родитель делает ссылку недействительной (ref_invalid, ноль POST)`, async () => {
    const other = def === KINDS.person ? KINDS.org : KINDS.person;
    const w = await world({ replies: [openEditReply(def.open), openEditReply(other.open, { value: EDIT_KEYS.second }), sessionCloseReply()] });
    const own = await w.editRef(def), foreign = await w.editRef(other);
    const before = w.kit.calls.length;
    for (const wrong of [foreign, w.sessionRef, 'rpt_AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA']) {
      const frame = await w.kit.run(op, args(wrong));
      assert.deepEqual([errorOf(frame)!.code, errorOf(frame)!.outcome], ['ref_invalid', 'not_sent'], String(wrong).slice(0, 8));
    }
    assert.equal(w.kit.calls.length, before);
    assert.equal((await w.kit.run(OPS.closeSession, { sessionRef: w.sessionRef })).isError, undefined);
    const afterParent = await w.kit.run(op, args(own));
    assert.deepEqual([errorOf(afterParent)!.code, errorOf(afterParent)!.outcome, w.kit.calls.length], ['ref_invalid', 'not_sent', before + 1], 'родитель закрыт: потребитель получает ref_invalid без POST');
  });
}
