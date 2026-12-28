// Записи в сеансах редактирования (семь операций, включая SaveOrgUnit): СВЯЗЬ С ОТКРЫВАТЕЛЯМИ И ЗАКРЫВАТЕЛЯМИ сеансов редактирования на настоящих модулях ядра с Post-двойником и НАСТОЯЩИМ операторским сеансом S0 — полный цикл sessionRef → Open…EditingSession → потребитель(и) →
// Close…EditingSession либо расход ссылки → CloseSession, с ТОЧНЫМ списком POST (в каждом теле метода — только свой ключ службы, sessionID только у открывателя и закрытия сеанса); ссылка не того вида, ссылка сеанса,
// ключ службы вместо ссылки, посторонняя ссылка, закрытый и истёкший родитель — ref_invalid/ref_expired до сети; две ссылки одного вида независимы (у каждой свой ключ службы); расход одной не трогает другую;
// закрытие «за пользователя» и скрытые повторы отсутствуют (число POST — точное).
import assert from 'node:assert/strict';
import test from 'node:test';
import type { JsonObject, RefKind, RefStore } from '../contracts/kernel.d.mts';
import { request } from './helpers/expected-xml.ts';
import { fault } from './helpers/expected-xml.ts';
import { CREDENTIALS } from './helpers/integ-samples.ts';
import { EDIT_KEYS, KINDS, MINIMAL, OBJECT_ID, EDIT_WRITES, EDIT_WRITE_NAMES, closeEditReply, consumerReply, errorOf, expectedBody, openEditReply, outcomeOf, prepare, sessionCloseReply, world } from './helpers/editing-writes-kit.ts';
import { OPS, SKEYS, bodyAt } from './helpers/editing-sessions-kit.ts';

/** Имя операции записи (ключ EDIT_WRITES). `EDIT_WRITE_NAMES as readonly EditWriteName[]` в файле — `as`: список имён — ключи EDIT_WRITES (Object.keys даёт `string[]`). */
type EditWriteName = keyof typeof EDIT_WRITES;
// `!`: во всех `errorOf(...)!` сценарий ожидает отказ (ветвь Failure); без него было бы то же TypeError, как и раньше.
const alive = (kit: { readonly refs: RefStore }, ref: string, kind: RefKind) => { try { kit.refs.resolve(ref, kind); return true; } catch { return false; } };
const faultReply = () => ({ status: 500, body: fault({ text: 'SYNTH-FAULT-TEXT' }), contentType: 'text/xml; charset=utf-8' });
const personOps = (EDIT_WRITE_NAMES as readonly EditWriteName[]).filter((name) => EDIT_WRITES[name].def === KINDS.person);

for (const version of ['1.1', '1.2'] as const) {
  test(`SOAP ${version}: полный цикл субъекта — OpenSession → OpenPersonEditingSession → SetPersonWorktimeSchedule → SetPersonExtraFieldValue → SetPersonExtraFieldValues (ссылка жива после каждого) → SetPersonOrgUnit (расход) → ClosePersonEditingSession по израсходованной ссылке — ref_invalid без POST → CloseSession; точный список из 7 POST`, async () => {
    const w = await world({ version, replies: [openEditReply(KINDS.person.open, { version }), consumerReply('SetPersonWorktimeSchedule', { version }), consumerReply('SetPersonExtraFieldValue', { version }), consumerReply('SetPersonExtraFieldValues', { version }),
      consumerReply('SetPersonOrgUnit', { version }), sessionCloseReply(version)] });
    const ref = await w.editRef(KINDS.person);
    const calls = (name: EditWriteName, args: JsonObject) => w.kit.run(EDIT_WRITES[name].op, { personEditRef: ref, ...args });
    for (const [name] of [['SetPersonWorktimeSchedule'], ['SetPersonExtraFieldValue'], ['SetPersonExtraFieldValues']] as const) {
      assert.equal((await calls(name, MINIMAL[name].args)).isError, undefined, name);
      assert.ok(alive(w.kit, ref, 'personEdit'), `${name}: ссылка жива`);
    }
    assert.equal((await calls('SetPersonOrgUnit', MINIMAL.SetPersonOrgUnit.args)).isError, undefined);
    assert.ok(!alive(w.kit, ref, 'personEdit'), 'SetPersonOrgUnit расходует ссылку');
    const total = w.kit.calls.length;
    const closed = await w.close(KINDS.person, ref);
    assert.deepEqual([errorOf(closed)!.code, errorOf(closed)!.outcome, w.kit.calls.length], ['ref_invalid', 'not_sent', total], 'закрыватель по израсходованной ссылке — без POST: «закрытия за пользователя» нет');
    assert.equal((await w.kit.run(OPS.closeSession, { sessionRef: w.sessionRef })).isError, undefined);
    const bodies = w.kit.calls.map((call) => new TextDecoder().decode(call.request.body));
    assert.equal(bodies.length, 7, 'OpenSession, открытие редактирования, три записи без расхода, расходующая запись, CloseSession');
    assert.equal(bodies[0], request({ version, method: 'OpenSession', fields: [['domain', undefined], ['userName', CREDENTIALS.username], ['password', CREDENTIALS.password]] }));
    assert.equal(bodies[1], request({ version, method: KINDS.person.open, fields: [['sessionID', SKEYS.session], [KINDS.person.idArg, OBJECT_ID]] }));
    for (const [index, name] of [[2, 'SetPersonWorktimeSchedule'], [3, 'SetPersonExtraFieldValue'], [4, 'SetPersonExtraFieldValues'], [5, 'SetPersonOrgUnit']] as const) {
      assert.equal(bodies[index], expectedBody(version, name, MINIMAL[name].nodes()), `${name}: тело`);
      assert.ok(!bodies[index]!.includes(SKEYS.session), `${name}: ключа сеанса нет`);
    }
    assert.equal(bodies[6], request({ version, method: 'CloseSession', fields: [['sessionID', SKEYS.session]] }));
  });
}

test('три расходующие операции субъекта (SavePerson, SetPersonPhoto, SetPersonOrgUnit): после подтверждённого Result=0 сеанс редактирования на стороне MCP закрыт — закрыватель и повтор потребителя дают ref_invalid без POST; сеанс оператора и вторая ссылка целы', async () => {
  for (const name of ['SavePerson', 'SetPersonPhoto', 'SetPersonOrgUnit'] as const) {
    const w = await world({ replies: [openEditReply(KINDS.person.open), openEditReply(KINDS.person.open, { value: EDIT_KEYS.second }), consumerReply(name)] });
    const first = await w.editRef(KINDS.person), second = await w.editRef(KINDS.person);
    assert.equal((await w.kit.run(EDIT_WRITES[name].op, { personEditRef: first, ...MINIMAL[name].args })).isError, undefined, name);
    const total = w.kit.calls.length;
    for (const frame of [await w.close(KINDS.person, first), await w.kit.run(EDIT_WRITES[name].op, { personEditRef: first, ...MINIMAL[name].args })]) assert.deepEqual([errorOf(frame)!.code, errorOf(frame)!.outcome], ['ref_invalid', 'not_sent'], name);
    assert.equal(w.kit.calls.length, total, `${name}: ноль POST`);
    assert.ok(alive(w.kit, second, 'personEdit') && alive(w.kit, w.sessionRef, 'session'), `${name}: вторая ссылка и сеанс целы`);
  }
});

test('три операции без расхода: явное закрытие настоящим закрывателем после записи подтверждает закрытие (пустой ответ), и только после него ссылка недействительна — повторный вызов потребителя ref_invalid без POST', async () => {
  for (const name of ['SetPersonWorktimeSchedule', 'SetPersonExtraFieldValue', 'SetPersonExtraFieldValues'] as const) {
    const w = await world({ replies: [openEditReply(KINDS.person.open), consumerReply(name), closeEditReply(KINDS.person.close)] });
    const ref = await w.editRef(KINDS.person);
    assert.equal((await w.kit.run(EDIT_WRITES[name].op, { personEditRef: ref, ...MINIMAL[name].args })).isError, undefined, name);
    assert.equal((await w.close(KINDS.person, ref)).isError, undefined, `${name}: закрытие`);
    const total = w.kit.calls.length;
    const again = await w.kit.run(EDIT_WRITES[name].op, { personEditRef: ref, ...MINIMAL[name].args });
    assert.deepEqual([errorOf(again)!.code, errorOf(again)!.outcome, w.kit.calls.length], ['ref_invalid', 'not_sent', total], name);
  }
});

for (const version of ['1.1', '1.2'] as const) {
  test(`SOAP ${version}: полный цикл подразделения — OpenSession → OpenOrgUnitEditingSession → SaveOrgUnit (BaseOrgUnit без $type, затем расход) → CloseOrgUnitEditingSession по израсходованной ссылке — ref_invalid без POST → CloseSession; точный список из 4 POST`, async () => {
    const w = await world({ version, replies: [openEditReply(KINDS.org.open, { version }), consumerReply('SaveOrgUnit', { version }), sessionCloseReply(version)] });
    const ref = await w.editRef(KINDS.org);
    const saved = await w.kit.run(EDIT_WRITES.SaveOrgUnit.op, { orgUnitEditRef: ref, orgUnit: { ID: OBJECT_ID, NAME: 'Отдел' } });
    assert.equal(saved.isError, undefined);
    assert.ok(!alive(w.kit, ref, 'orgUnitEdit'));
    const total = w.kit.calls.length;
    const closed = await w.close(KINDS.org, ref);
    assert.deepEqual([errorOf(closed)!.code, errorOf(closed)!.outcome, w.kit.calls.length], ['ref_invalid', 'not_sent', total]);
    assert.equal((await w.kit.run(OPS.closeSession, { sessionRef: w.sessionRef })).isError, undefined);
    assert.equal(w.kit.calls.length, 4);
    assert.equal(bodyAt(w.kit, 2), expectedBody(version, 'SaveOrgUnit', [{ tag: 'orgUnit', attrs: {}, children: [{ tag: 'ID', attrs: {}, children: [OBJECT_ID] }, { tag: 'NAME', attrs: {}, children: ['Отдел'] }] }]));
    assert.equal(bodyAt(w.kit, 3), request({ version, method: 'CloseSession', fields: [['sessionID', SKEYS.session]] }));
  });
}

// ───────────── ссылки: чужой вид, сеанс, ключ службы, посторонняя; родитель ─────────────

test('все семь операций: ссылка другого вида (ped_/oed_), ссылка сеанса (ses_), ссылка отчёта (rpt_), ключ службы вместо ссылки и посторонняя ссылка — ref_invalid (phase resolve, not_sent), ноль POST, ссылки целы', async () => {
  for (const name of EDIT_WRITE_NAMES as readonly EditWriteName[]) {
    const { def, op } = EDIT_WRITES[name];
    const other = def === KINDS.person ? KINDS.org : KINDS.person;
    const w = await world({ replies: [openEditReply(def.open), openEditReply(other.open, { value: EDIT_KEYS.second })] });
    const own = await w.editRef(def), foreign = await w.editRef(other);
    const total = w.kit.calls.length;
    for (const wrong of [foreign, w.sessionRef, 'rpt_AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA', EDIT_KEYS.first, `${def.prefix}_неизвестная`, `${def.prefix}_AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA`]) {
      const frame = await w.kit.run(op, { ...MINIMAL[name].args, [def.refArg]: wrong });
      assert.deepEqual([errorOf(frame)!.code, errorOf(frame)!.outcome, errorOf(frame)!.phase], ['ref_invalid', 'not_sent', 'resolve'], `${name}: ${String(wrong).slice(0, 10)}`);
    }
    assert.equal(w.kit.calls.length, total, `${name}: ноль POST`);
    assert.ok(alive(w.kit, own, def.kind) && alive(w.kit, foreign, other.kind), `${name}: отказы чужие ссылки не расходуют`);
  }
});

test('родитель: подтверждённый CloseSession делает ссылки редактирования всех семи операций недействительными (ref_invalid, ноль POST); неподтверждённое закрытие родителя (Fault) ссылки сохраняет и запись по ним проходит', async () => {
  for (const name of EDIT_WRITE_NAMES as readonly EditWriteName[]) {
    const { def, op } = EDIT_WRITES[name];
    const w = await world({ replies: [openEditReply(def.open), faultReply(), consumerReply(name), sessionCloseReply()] });
    const ref = await w.editRef(def);
    assert.equal(outcomeOf(await w.kit.run(OPS.closeSession, { sessionRef: w.sessionRef })), 'unknown', `${name}: Fault закрытия родителя`);
    assert.equal((await w.kit.run(op, { ...MINIMAL[name].args, [def.refArg]: ref })).isError, undefined, `${name}: неподтверждённое закрытие родителя ссылку не трогает`);
    if (EDIT_WRITES[name].consume) {
      // ссылка уже израсходована: второй сценарий проверяет родителя на свежей ссылке
      const w2 = await world({ replies: [openEditReply(def.open), sessionCloseReply()] });
      const ref2 = await w2.editRef(def);
      assert.equal((await w2.kit.run(OPS.closeSession, { sessionRef: w2.sessionRef })).isError, undefined);
      const total = w2.kit.calls.length;
      const frame = await w2.kit.run(op, { ...MINIMAL[name].args, [def.refArg]: ref2 });
      assert.deepEqual([errorOf(frame)!.code, errorOf(frame)!.outcome, w2.kit.calls.length], ['ref_invalid', 'not_sent', total], `${name}: родитель закрыт`);
    } else {
      assert.equal((await w.kit.run(OPS.closeSession, { sessionRef: w.sessionRef })).isError, undefined);
      const total = w.kit.calls.length;
      const frame = await w.kit.run(op, { ...MINIMAL[name].args, [def.refArg]: ref });
      assert.deepEqual([errorOf(frame)!.code, errorOf(frame)!.outcome, w.kit.calls.length], ['ref_invalid', 'not_sent', total], `${name}: родитель закрыт`);
    }
  }
});

test('срок: родитель истёк раньше дочерней ссылки — запись всех семи операций получает ref_expired без POST (родитель проверяется локально); собственный срок ссылки — тоже ref_expired; по истечении ссылка не расходуется «задним числом» и POST не создаёт', async () => {
  const ttlMs = 1800 * 1000;
  for (const name of EDIT_WRITE_NAMES as readonly EditWriteName[]) {
    const { def, op } = EDIT_WRITES[name];
    const w = await world({ replies: [openEditReply(def.open), consumerReply(name)] });
    w.kit.clock.advance(1000_000);
    const ref = await w.editRef(def);
    const total = w.kit.calls.length;
    w.kit.clock.advance(ttlMs - 1000_000 + 1);
    const frame = await w.kit.run(op, { ...MINIMAL[name].args, [def.refArg]: ref });
    assert.deepEqual([errorOf(frame)!.code, errorOf(frame)!.outcome, w.kit.calls.length], ['ref_expired', 'not_sent', total], `${name}: родитель истёк`);
    w.kit.clock.advance(ttlMs);
    const later = await w.kit.run(op, { ...MINIMAL[name].args, [def.refArg]: ref });
    assert.deepEqual([errorOf(later)!.code, errorOf(later)!.outcome, w.kit.calls.length], ['ref_expired', 'not_sent', total], `${name}: собственный срок`);
  }
});

test('две ссылки одного вида независимы: у каждой свой ключ службы в теле POST; расход одной (SavePerson) не трогает другую (SetPersonWorktimeSchedule по второй ссылке проходит со вторым ключом)', async () => {
  const w = await world({ replies: [openEditReply(KINDS.person.open), openEditReply(KINDS.person.open, { value: EDIT_KEYS.second }), consumerReply('SavePerson'), consumerReply('SetPersonWorktimeSchedule')] });
  const first = await w.editRef(KINDS.person), second = await w.editRef(KINDS.person);
  assert.equal((await w.kit.run(EDIT_WRITES.SavePerson.op, { personEditRef: first, ...MINIMAL.SavePerson.args })).isError, undefined);
  assert.equal((await w.kit.run(EDIT_WRITES.SetPersonWorktimeSchedule.op, { personEditRef: second, ...MINIMAL.SetPersonWorktimeSchedule.args })).isError, undefined);
  const base = w.kit.calls.length - 2;
  assert.ok(bodyAt(w.kit, base).includes(`<personEditSessionID>${EDIT_KEYS.first}</personEditSessionID>`) && !bodyAt(w.kit, base).includes(EDIT_KEYS.second));
  assert.ok(bodyAt(w.kit, base + 1).includes(`<personEditSessionID>${EDIT_KEYS.second}</personEditSessionID>`) && !bodyAt(w.kit, base + 1).includes(EDIT_KEYS.first));
  assert.ok(!alive(w.kit, first, 'personEdit') && alive(w.kit, second, 'personEdit'));
});

test('нет скрытых запросов: у каждой из семи операций ровно один POST на вызов (ни чтения «до», ни проверки «после», ни закрытия сеанса редактирования или операторского сеанса за пользователя), в том числе при отказе, Fault и расходе', async () => {
  for (const name of EDIT_WRITE_NAMES as readonly EditWriteName[]) {
    for (const reply of [consumerReply(name), consumerReply(name, { result: -1 }), faultReply(), null]) {
      const p = await prepare(name, { internalSession: 'allow', replies: reply === null ? [] : [reply] });
      await p.call(MINIMAL[name].args);
      assert.equal(p.sent(), 1, `${name}: один POST`);
      const body = p.body();
      assert.ok(!body.includes('<OpenSession') && !body.includes('<CloseSession') && !body.includes('Close') , `${name}: в теле только сам метод`);
    }
  }
});
