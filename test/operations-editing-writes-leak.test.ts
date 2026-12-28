// Операции записи по ключу редактирования и SaveOrgUnit, утечки: ключи сеанса редактирования (службы), ключ операторского сеанса, реквизиты оператора и ФОТО не выдаются НИГДЕ — ни в data, ни в mcp, ни в ошибках, ни в content — при ВСЕХ исходах
// семи операций (успех, отказ, неизвестный исход, executed_unreadable, отказ настроек) и во всех режимах (--credential-reflection exact|substring|off, --service-messages show|hide): проверка ключей не отключается.
// Пути выдачи защиты (проверяются здесь и в соседних файлах): ErrorMessage потребителя (Result=0 и Result≠0), Value допустимых наследников BaseResult (StringResult/GuidResult/SessionResult), лишнее поле квитанции
// (executed_unreadable), Fault (текст и detail), HTTP-тело, нечисловой Result, ключ в ссылке-аргументе (ref_invalid), ключ в значении аргумента (invalid_arguments), ключ КАРАНТИНА открывателя, ключ ИЗРАСХОДОВАННОЙ
// (consume) и ЗАКРЫТОЙ ссылки, ключ закрытого родителя. Фото (PHOTO, photoByteArray): ни одна ошибка MCP его не называет (invalid_arguments, soap_request_limit, frame_limit), успех и отказ его не отражают.
// Маркеры — синтетические GUID с буквами a–f во всех формах (leak-detect.ts, key-forms.ts). Службы нет: двойник.
import assert from 'node:assert/strict';
import test from 'node:test';
import type { Warning } from '../contracts/kernel.d.mts';
import { fault } from './helpers/expected-xml.ts';
import { assertKeyAbsent, assertValueAbsent } from './helpers/leak-detect.ts';
import { completeForms } from './helpers/key-forms.ts';
import { CREDENTIALS } from './helpers/integ-samples.ts';
import { EDIT_KEYS, G, KINDS, MINIMAL, EDIT_WRITES, EDIT_WRITE_NAMES, closeEditReply, consumerReply, errorOf, openEditReply, prepare, xmlReply } from './helpers/editing-writes-kit.ts';
import type { RigReply } from './helpers/session-kit.ts';
import { SKEYS } from './helpers/editing-sessions-kit.ts';

/** Имя операции записи (ключ EDIT_WRITES). `for (const name of EDIT_WRITE_NAMES as readonly EditWriteName[])` в файле — `as`: список имён — ключи EDIT_WRITES (Object.keys даёт `string[]`). */
type EditWriteName = keyof typeof EDIT_WRITES;
/**
 * Результат записи, читаемый тестом по сценарию (успех или отказ службы с данными `Result`/`ErrorMessage`); `mcp` — исход и предупреждения.
 * `as Written` в файле: ветвь выдачи следует из сценария; `warnings!`: предупреждение о пропущенном сообщении тест ожидает (иначе TypeError, как и раньше).
 * `errorOf(...)!`: сценарий ожидает отказ (ветвь Failure); без него было бы то же TypeError.
 */
type Written = { readonly data: { readonly Result: number; readonly ErrorMessage?: string }; readonly mcp: { readonly outcome?: string; readonly warnings?: readonly Warning[] } };

const whole = (frame: unknown) => JSON.stringify(frame);
const MODES = [{ credentialReflection: 'exact', serviceMessages: 'show' }, { credentialReflection: 'substring', serviceMessages: 'show' }, { credentialReflection: 'off', serviceMessages: 'show' },
  { credentialReflection: 'off', serviceMessages: 'hide' }, { credentialReflection: 'exact', serviceMessages: 'hide' }] as const;
const KEYS = [['ключ редактирования', EDIT_KEYS.first], ['второй ключ редактирования', EDIT_KEYS.second], ['ключ сеанса', SKEYS.session]] as const;
const faultWith = (text: string, detail: string) => ({ status: 500, body: fault({ text, detail }), contentType: 'text/xml; charset=utf-8' });
const everywhere = (frame: unknown, where: string) => { for (const [label, key] of KEYS) assertKeyAbsent(whole(frame), `${where}: ${label}`, key); assertValueAbsent(whole(frame), `${where}: пароль`, CREDENTIALS.password); };
const ECHO = `${EDIT_KEYS.first} ${EDIT_KEYS.second.toUpperCase()} ${SKEYS.session}`;

/** Ответы потребителя, в которых служба «эхом» возвращает маркеры. */
const scenarios = (name: string): readonly (readonly [string, RigReply])[] => [
  ['Result=0, ключи в ErrorMessage', consumerReply(name, { result: 0, message: ECHO })],
  ['Result=-1, ключи в ErrorMessage', consumerReply(name, { result: -1, message: ECHO })],
  ['Fault с ключами в тексте и detail', faultWith(ECHO, `<x>${ECHO}</x>`)],
  ['HTTP 503 с ключами в теле', { status: 503, body: ECHO, contentType: 'text/plain' }],
  ['пропуск результата', xmlReply(name, '')],
  ['Result не число, ключи рядом', consumerReply(name, { raw: `<Result>${EDIT_KEYS.first}</Result>` })],
  ['Result=0, лишнее поле с ключом', consumerReply(name, { raw: `<Result>0</Result><Лишнее>${EDIT_KEYS.second}</Лишнее>` })],
  ['StringResult Result=0, Value — ключ редактирования', consumerReply(name, { type: 'StringResult', raw: `<Result>0</Result><Value>${EDIT_KEYS.first}</Value>` })],
  ['StringResult Result=-1, Value — ключ сеанса', consumerReply(name, { type: 'StringResult', raw: `<Result>-1</Result><Value>${SKEYS.session}</Value>` })],
  ['GuidResult Result=0, Value — ключ редактирования', consumerReply(name, { type: 'GuidResult', raw: `<Result>0</Result><Value>${EDIT_KEYS.first}</Value>` })],
  ['SessionResult с ключами в SessionID и корнях', consumerReply(name, { type: 'SessionResult', raw: `<Result>0</Result><Value><SessionID>${EDIT_KEYS.first}</SessionID><RootOrgUnitID>${SKEYS.session}</RootOrgUnitID><RootTerritoryID>${EDIT_KEYS.second}</RootTerritoryID></Value>` })],
];

for (const name of EDIT_WRITE_NAMES as readonly EditWriteName[]) for (const mode of MODES) {
  test(`${name} [${mode.credentialReflection}/${mode.serviceMessages}]: ни при одном исходе записи (ключи в ErrorMessage, Value наследников, Fault, HTTP-теле, лишнем поле) ключей редактирования и сеанса и пароля в выдаче нет; ссылка — по правилам исхода`, async () => {
    for (const [label, reply] of scenarios(name)) {
      const p = await prepare(name, { ...mode, replies: [reply] });
      const frame = await p.call(MINIMAL[name].args);
      everywhere(frame, `${name}: ${label}`);
      assert.equal(p.sent(), 1, `${label}: повторов нет`);
    }
    // отказ настроек: ключи в значениях аргументов и в ссылке не отражаются
    const p = await prepare(name, { ...mode, replies: [] });
    const { def } = EDIT_WRITES[name];
    for (const bad of [EDIT_KEYS.first, EDIT_KEYS.first.toUpperCase(), SKEYS.session, `${def.prefix}_${EDIT_KEYS.first}`]) {
      const frame = await p.w.kit.run(p.op, { ...MINIMAL[name].args, [def.refArg]: bad });
      assert.deepEqual([errorOf(frame)!.code, errorOf(frame)!.outcome], ['ref_invalid', 'not_sent']);
      everywhere(frame, `${name}: ключ вместо ссылки`);
    }
    assert.equal(p.sent(), 0);
  });
}

test('ключ в значении аргумента (templateID/orgUnitID/scheduleID/ID не GUID-формы с ключом, строковые поля person/orgUnit и value): значение отправляется как задано пользователем, ответ службы с эхом ключа редактирования опускается — ни в какой форме ключ в выдаче не появляется', async () => {
  const cases = [['SavePerson', { person: { ID: G(1), FIRST_NAME: `имя ${EDIT_KEYS.first}` } }], ['SaveOrgUnit', { orgUnit: { ID: G(1), NAME: SKEYS.session } }], ['SetPersonExtraFieldValue', { templateID: G(2), value: { lexical: EDIT_KEYS.second } }]] as const;
  for (const [name, args] of cases) {
    const p = await prepare(name, { replies: [consumerReply(name, { result: -1, message: `эхо ${EDIT_KEYS.second} ${SKEYS.session}` })] });
    const frame = await p.call(args);
    assert.equal(frame.isError, true, name);
    everywhere(frame, `${name}: значение аргумента с ключом`);
  }
});

// ───────────── Каждая текстовая форма ключа отдельно в ErrorMessage потребителя ─────────────

for (const name of ['SavePerson', 'SetPersonPhoto', 'SetPersonWorktimeSchedule', 'SaveOrgUnit'] as const) {
  test(`${name}: каждая текстовая форма ключа редактирования и ключа сеанса (base64 в трёх выравниваниях, hex, регистры, скобки, urn:uuid) по отдельности в ErrorMessage: Result=0 — сообщение опущено (service_message_omitted), запись подтверждена; Result≠0 — rejected, сообщение опущено; безобидные base64/hex-подобные строки НЕ опускаются`, async () => {
    const markers = [...completeForms(EDIT_KEYS.first), ...completeForms(SKEYS.session)];
    assert.ok(markers.length > 60, `маркеров: ${markers.length}`);
    for (const marker of markers) {
      const ok = await (await prepare(name, { replies: [consumerReply(name, { message: marker })] })).call(MINIMAL[name].args);
      assert.equal(ok.isError, undefined, `Result=0: ${marker.slice(0, 24)}`);
      assert.ok((ok.structuredContent as Written).mcp.warnings!.some((warning) => warning.code === 'service_message_omitted') && !('ErrorMessage' in (ok.structuredContent as Written).data), `Result=0: сообщение опущено: ${marker.slice(0, 24)}`);
      everywhere(ok, `Result=0 ${marker.slice(0, 24)}`);
      const refused = await (await prepare(name, { replies: [consumerReply(name, { result: -1, message: marker })] })).call(MINIMAL[name].args);
      assert.deepEqual([refused.isError, (refused.structuredContent as Written).mcp.outcome, 'ErrorMessage' in (refused.structuredContent as Written).data], [true, 'rejected', false], `Result≠0: ${marker.slice(0, 24)}`);
      everywhere(refused, `Result≠0 ${marker.slice(0, 24)}`);
    }
    for (const message of [Buffer.from('обычная безобидная строка сообщения службы без ключей, длинная').toString('base64'), Buffer.from('обычная безобидная строка сообщения службы').toString('hex'), 'A'.repeat(120), 'abcdef0123456789'.repeat(6)]) {
      const frame = await (await prepare(name, { replies: [consumerReply(name, { message })] })).call(MINIMAL[name].args);
      assert.deepEqual([frame.isError, (frame.structuredContent as Written).data.ErrorMessage, (frame.structuredContent as Written).mcp.warnings], [undefined, message, undefined], 'ложного опускания нет');
    }
  });
}

// ───────────── ключи расходованной, закрытой, карантинной ссылки и закрытого родителя ─────────────

test('consume: ключ ИЗРАСХОДОВАННОЙ ссылки (подтверждённый Result=0) остаётся защищённым до конца процесса — сообщение другой записи (по второй ссылке), содержащее ТОЛЬКО этот ключ в любой форме, опускается, а запись и её исход не теряются', async () => {
  for (const marker of completeForms(EDIT_KEYS.first)) {
    const w = (await prepare('SavePerson', { replies: [consumerReply('SavePerson'), openEditReply(KINDS.person.open, { value: EDIT_KEYS.third }), consumerReply('SetPersonWorktimeSchedule', { message: marker })] }));
    assert.equal((await w.call(MINIMAL.SavePerson.args)).isError, undefined);
    assert.ok(!w.alive(), 'ссылка израсходована: ключ остаётся только в наборе защиты');
    const second = await w.w.editRef(KINDS.person);
    const frame = await w.w.kit.run(EDIT_WRITES.SetPersonWorktimeSchedule.op, { personEditRef: second, ...MINIMAL.SetPersonWorktimeSchedule.args });
    assert.equal(frame.isError, undefined, marker.slice(0, 20));
    assert.ok((frame.structuredContent as Written).mcp.warnings!.some((warning) => warning.code === 'service_message_omitted') && !('ErrorMessage' in (frame.structuredContent as Written).data), `израсходованный ключ опущен: ${marker.slice(0, 20)}`);
    everywhere(frame, 'израсходованный ключ');
  }
});

test('закрытая ссылка: ключ ЯВНО ЗАКРЫТОЙ (подтверждённо) ссылки (SetPersonWorktimeSchedule её не расходует, закрытие — явное ClosePersonEditingSession) защищён: сообщение с ТОЛЬКО этим ключом в следующем ответе опускается', async () => {
  for (const marker of completeForms(EDIT_KEYS.first)) {
    const p = await prepare('SetPersonWorktimeSchedule', { replies: [consumerReply('SetPersonWorktimeSchedule'), closeEditReply(KINDS.person.close), openEditReply(KINDS.person.open, { value: EDIT_KEYS.third }), consumerReply('SetPersonExtraFieldValue', { message: marker })] });
    assert.equal((await p.call(MINIMAL.SetPersonWorktimeSchedule.args)).isError, undefined);
    assert.equal((await p.w.close(KINDS.person, p.ref)).isError, undefined);
    const second = await p.w.editRef(KINDS.person);
    const frame = await p.w.kit.run(EDIT_WRITES.SetPersonExtraFieldValue.op, { personEditRef: second, ...MINIMAL.SetPersonExtraFieldValue.args });
    assert.equal(frame.isError, undefined, marker.slice(0, 20));
    assert.ok((frame.structuredContent as Written).mcp.warnings!.some((warning) => warning.code === 'service_message_omitted'), `закрытый ключ опущен: ${marker.slice(0, 20)}`);
    everywhere(frame, 'закрытый ключ');
  }
});

test('карантин: ключ КАРАНТИННОГО открытия (Result=0, но квитанция нечитаема — ссылка не опубликована, ключ сохранён) защищён в ответах потребителей: эхо этого ключа в ErrorMessage записи опускается во всех формах', async () => {
  const QUARANTINED = 'd7e8f9a0-b1c2-4d3e-8f4a-5b6c7d8e9f0a';
  for (const marker of completeForms(QUARANTINED)) {
    const p = await prepare('SetPersonOrgUnit', { replies: [openEditReply(KINDS.person.open, { raw: `<Result>0</Result><Value>${QUARANTINED}</Value><Лишнее>1</Лишнее>` }), consumerReply('SetPersonOrgUnit', { message: marker })] });
    const quarantine = await p.w.open(KINDS.person);
    assert.deepEqual([quarantine.isError, errorOf(quarantine)!.outcome], [true, 'executed_unreadable'], 'карантин создан');
    const frame = await p.call(MINIMAL.SetPersonOrgUnit.args);
    assert.equal(frame.isError, undefined);
    assert.ok((frame.structuredContent as Written).mcp.warnings!.some((warning) => warning.code === 'service_message_omitted') && !('ErrorMessage' in (frame.structuredContent as Written).data), `ключ карантина опущен: ${marker.slice(0, 20)}`);
    assertKeyAbsent(whole(frame), 'ключ карантина', QUARANTINED);
  }
});

// ───────────── фото ─────────────

const PHOTO_TEXT = 'SYNTH-PHOTO-MARKER-ПРОВЕРКА-0001-ABCDEF';
const PHOTO = Buffer.from(PHOTO_TEXT).toString('base64');
const photoAbsent = (text: string, where: string) => assertValueAbsent(text, where, PHOTO_TEXT);

test('фото (SetPersonPhoto и PersonWithPhoto.PHOTO): значение фото не выдаётся ни при успехе, ни при отказе службы, ни при неизвестном исходе, ни в ошибках MCP (invalid_arguments, soap_request_limit, frame_limit, ref_invalid, ref_expired)', async () => {
  const calls = [['SetPersonPhoto', { photoByteArray: PHOTO }], ['SavePerson', { person: { $type: 'PersonWithPhoto', ID: G(1), ORG_ID: G(2), PHOTO } }]] as const;
  for (const [name, args] of calls) {
    for (const reply of [consumerReply(name), consumerReply(name, { result: -1, message: 'нет прав' }), faultWith('SYNTH-FAULT', 'x'), xmlReply(name, ''), consumerReply(name, { raw: '<Result>0</Result><X>1</X>' })]) {
      const p = await prepare(name, { replies: [reply] });
      const frame = await p.call(args);
      photoAbsent(whole(frame), `${name}: исход`);
      assert.ok(p.request().body.length > 0 && new TextDecoder().decode(p.request().body).includes(PHOTO), `${name}: на провод фото ушло (без этого проверки выдачи были бы пустыми)`);
    }
    const tooBig = await prepare(name, { budgets: { 'max-soap-request': 1024 }, replies: [consumerReply(name)] });
    const BIG = Buffer.concat([Buffer.alloc(2000, 7), Buffer.from(PHOTO_TEXT)]).toString('base64');
    const limited = await tooBig.call(name === 'SetPersonPhoto' ? { photoByteArray: BIG } : { person: { $type: 'PersonWithPhoto', ID: G(1), ORG_ID: G(2), PHOTO: BIG } });
    assert.equal(errorOf(limited)!.code, 'soap_request_limit');
    photoAbsent(whole(limited), `${name}: soap_request_limit`);
    const expired = await prepare(name, { replies: [consumerReply(name)] });
    expired.w.kit.clock.advance(3_600_000);
    const late = await expired.call(args);
    assert.equal(errorOf(late)!.code, 'ref_expired');
    photoAbsent(whole(late), `${name}: ref_expired`);
    const wrongRef = await prepare(name, { replies: [consumerReply(name)] });
    const bad = await wrongRef.w.kit.run(wrongRef.op, { ...args, [wrongRef.def.refArg]: 'ped_AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA' });
    assert.equal(errorOf(bad)!.code, 'ref_invalid');
    photoAbsent(whole(bad), `${name}: ref_invalid`);
  }
  // frame_limit: подтверждённая запись с крупным Value наследника не входит в кадр — ошибка называет размеры, а не содержимое запроса
  const p = await prepare('SetPersonPhoto', { frameBytes: 1500, replies: [consumerReply('SetPersonPhoto', { type: 'StringResult', raw: `<Result>0</Result><Value>${'Z'.repeat(2400)}</Value>` })] });
  const frame = await p.call({ photoByteArray: PHOTO });
  assert.equal(errorOf(frame)!.code, 'frame_limit');
  photoAbsent(whole(frame), 'frame_limit');
});

test('контроль детектора фото: photoAbsent видит фото в сыром виде, в base64 (три выравнивания) и в hex — проверка не пропускает утечку молча', () => {
  for (const form of [PHOTO_TEXT, Buffer.from(PHOTO_TEXT).toString('base64'), Buffer.from(`..${PHOTO_TEXT}`).toString('base64'), Buffer.from(PHOTO_TEXT).toString('hex')]) assert.throws(() => photoAbsent(`до ${form} после`, 'контроль'), /значение присутствует/);
  assert.doesNotThrow(() => photoAbsent(JSON.stringify({ data: { Result: 0 } }), 'контроль'));
});

test('граница защиты фото (честное ограничение): MCP не считает фото ключом — если СЛУЖБА сама вернёт фото в ErrorMessage, оно выдаётся как служебный текст (--service-messages=show) и скрывается только режимом --service-messages=hide; собственные ошибки MCP фото не называют (проверено выше)', async () => {
  const echo = consumerReply('SetPersonPhoto', { result: -1, message: `служба вернула ${PHOTO_TEXT}` });
  const shown = await (await prepare('SetPersonPhoto', { serviceMessages: 'show', replies: [echo] })).call({ photoByteArray: PHOTO });
  assert.ok(whole(shown).includes(PHOTO_TEXT), 'эхо службы выдаётся как служебный текст (поведение закреплено, но не одобрено как гарантия)');
  const hidden = await (await prepare('SetPersonPhoto', { serviceMessages: 'hide', replies: [echo] })).call({ photoByteArray: PHOTO });
  photoAbsent(whole(hidden), 'hide');
});
