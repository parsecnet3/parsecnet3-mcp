// Сеансы редактирования, утечки: ключи сеанса редактирования (службы) и операторского сеанса не выдаются НИГДЕ — ни в data, ни в mcp, ни в ошибках, ни в content — при ВСЕХ исходах (успех, отказ службы, неизвестный исход,
// executed_unreadable, отказ настроек) и при всех режимах отражения реквизитов (--credential-reflection exact|substring|off) и служебных сообщений (--service-messages show|hide): проверка ключей
// не отключается ни одним из них. Маркеры — синтетические GUID с буквами a–f; ищутся во всех формах (регистр, без дефисов, фигурные скобки, urn:uuid, base64, hex — leak-detect.ts). Ключ закрытого и
// истёкшего сеанса остаётся защищённым до конца процесса. Службы нет: двойник.
import assert from 'node:assert/strict';
import test from 'node:test';
import type { Warning } from '../contracts/kernel.d.mts';
import { fault } from './helpers/expected-xml.ts';
import { assertKeyAbsent, assertValueAbsent } from './helpers/leak-detect.ts';
import { completeForms } from './helpers/key-forms.ts';
import { CREDENTIALS } from './helpers/integ-samples.ts';
import { openReply } from './helpers/session-kit.ts';
import type { RigReply } from './helpers/session-kit.ts';
import { EDIT_KEYS, KIND_LIST, OPS, SKEYS, closeEditReply, errorOf, openEditReply, sessionCloseReply, world, xmlReply } from './helpers/editing-sessions-kit.ts';
import type { EditKind } from './helpers/editing-sessions-kit.ts';

/**
 * Успешное открытие: ссылка редактирования под именем аргумента вида, необязательное сообщение службы; `mcp` — исход и предупреждения.
 * `as Opened` в файле: ветвь выдачи следует из сценария теста (успех или отказ службы с данными); `warnings!`: предупреждение о пропущенном сообщении тест ожидает (иначе TypeError, как и раньше).
 */
type Opened = { readonly data: { readonly personEditRef?: string; readonly orgUnitEditRef?: string; readonly ErrorMessage?: string }; readonly mcp: { readonly outcome?: string; readonly warnings?: readonly Warning[] } };
// `!`: во всех `errorOf(...)!` сценарий ожидает отказ (ветвь Failure); без него было бы то же TypeError, как и раньше.
const whole = (frame: unknown) => JSON.stringify(frame);
const MODES = [{ credentialReflection: 'exact', serviceMessages: 'show' }, { credentialReflection: 'substring', serviceMessages: 'show' }, { credentialReflection: 'off', serviceMessages: 'show' },
  { credentialReflection: 'off', serviceMessages: 'hide' }, { credentialReflection: 'exact', serviceMessages: 'hide' }] as const;
const KEYS = [['ключ редактирования', EDIT_KEYS.first], ['второй ключ редактирования', EDIT_KEYS.second], ['ключ сеанса', SKEYS.session]] as const;
const faultWith = (text: string, detail: string) => ({ status: 500, body: fault({ text, detail }), contentType: 'text/xml; charset=utf-8' });
/** Все текстовые формы ключа (сырая, регистры, без дефисов, скобки, urn:uuid, base64 в трёх выравниваниях, hex) — каждая отдельным маркером. */
const markerForms = (key: string) => completeForms(key);
const everywhere = (frame: unknown, where: string) => { for (const [label, key] of KEYS) assertKeyAbsent(whole(frame), `${where}: ${label}`, key); assertValueAbsent(whole(frame), `${where}: пароль`, CREDENTIALS.password); };

test('контроль детектора: everywhere видит ключ редактирования и ключ сеанса в любой форме GUID (регистр, без дефисов, скобки, urn:uuid, base64, hex) и пароль — проверка не пропускает утечку молча', () => {
  const forms = (key: string) => [key, key.toUpperCase(), key.replaceAll('-', ''), `{${key}}`, `urn:uuid:${key}`, Buffer.from(key).toString('base64'), Buffer.from(key).toString('hex')];
  for (const [label, key] of KEYS) for (const form of forms(key)) assert.throws(() => everywhere({ data: { x: `до ${form} после` } }, 'контроль'), /значение присутствует/, `${label}: ${form.slice(0, 10)}`);
  assert.throws(() => everywhere({ data: CREDENTIALS.password }, 'контроль'), /значение присутствует/);
  assert.doesNotThrow(() => everywhere({ data: { Result: 0, personEditRef: 'ped_AAAAAAAAAAAAAAAAAAAAAAAA' } }, 'контроль'));
});

/** Ответы открывателя, в которых служба «эхом» возвращает маркеры, и ожидаемый общий признак. */
const openScenarios = (def: EditKind): readonly (readonly [string, RigReply])[] => {
  const echo = `${EDIT_KEYS.first} ${EDIT_KEYS.second.toUpperCase()} ${SKEYS.session}`;
  const result = (inner: string) => xmlReply(def.open, `<${def.open}Result>${inner}</${def.open}Result>`);
  return [
    ['успех, ключ в Value', openEditReply(def.open, { value: EDIT_KEYS.first })],
    ['успех, ключи в ErrorMessage', openEditReply(def.open, { message: echo, value: EDIT_KEYS.first })],
    ['отказ с ключом в Value и сообщении', openEditReply(def.open, { result: -1, message: echo, value: EDIT_KEYS.first })],
    ['отказ Result>0', openEditReply(def.open, { result: 5, message: SKEYS.session, value: EDIT_KEYS.second })],
    ['Fault с ключами в тексте и detail', faultWith(echo, `<x>${echo}</x>`)],
    ['HTTP 503 с ключами в теле', { status: 503, body: echo, contentType: 'text/plain' }],
    ['пропуск результата', xmlReply(def.open, '')],
    ['Result не число, ключи рядом', result(`<Result>${EDIT_KEYS.first}</Result>`)],
    ['Result=0, два ключа', result(`<Result>0</Result><Value>${EDIT_KEYS.first}</Value><Value>${EDIT_KEYS.second}</Value>`)],
    ['Result=0, Value не GUID, ключ в сообщении', result(`<Result>0</Result><ErrorMessage>${echo}</ErrorMessage><Value>не-guid-${EDIT_KEYS.first}</Value>`)],
    ['Result=0, лишнее поле с ключом', result(`<Result>0</Result><Value>${EDIT_KEYS.first}</Value><Лишнее>${EDIT_KEYS.second}</Лишнее>`)],
    ['Result=0, Value — ключ СЕАНСА', result(`<Result>0</Result><Value>${SKEYS.session}</Value>`)],
  ];
};

for (const def of KIND_LIST) {
  for (const mode of MODES) {
    test(`${def.open} [${mode.credentialReflection}/${mode.serviceMessages}]: ни при одном исходе открытия ключа редактирования и ключа сеанса нет в выдаче (data, mcp, ошибки, content); маркеры во всех формах GUID`, async () => {
      for (const [label, reply] of openScenarios(def)) {
        const w = await world({ ...mode, replies: [reply] });
        const frame = await w.open(def);
        everywhere(frame, `${def.open}: ${label}`);
        if (frame.isError === undefined) assert.match((frame.structuredContent as Opened).data[def.refArg]!, new RegExp(`^${def.prefix}_`), label);
      }
    });

    test(`${def.close} [${mode.credentialReflection}/${mode.serviceMessages}]: ни при одном исходе закрытия (успех, Fault с ключами, мусор в обёртке, статус, обрыв, отказ настроек) ключей в выдаче нет`, async () => {
      const echo = `${EDIT_KEYS.first} ${SKEYS.session} ${EDIT_KEYS.second}`;
      const scenarios: readonly (readonly [string, RigReply | null])[] = [['успех', closeEditReply(def.close)], ['Fault', faultWith(echo, echo)], ['HTTP 500', { status: 500, body: echo, contentType: 'text/plain' }],
        ['обёртка с ключом', closeEditReply(def.close, '1.1', `<Value>${EDIT_KEYS.first}</Value>`)], ['обёртка с текстом', closeEditReply(def.close, '1.1', echo)], ['обрыв', null]];
      for (const [label, reply] of scenarios) {
        const w = await world({ ...mode, replies: [openEditReply(def.open), ...(reply === null ? [] : [reply])] });
        const ref = await w.editRef(def);
        everywhere(await w.close(def, ref), `${def.close}: ${label}`);
        everywhere(await w.close(def, ref), `${def.close}: ${label}, повтор`);
        everywhere(await w.close(def, EDIT_KEYS.first), `${def.close}: ${label}, ключ вместо ссылки`);
      }
    });
  }

  // Два ОТДЕЛЬНЫХ сообщения — только закрытый ключ и только истёкший; сообщение с ключом, которого сторож не знает, не опускалось бы (проверяется мутацией копии refs.ts — см. отчёт).
  test(`${def.open}: ключ ЗАКРЫТОГО (подтверждённо) сеанса редактирования защищён до конца процесса — сообщение, содержащее ТОЛЬКО этот ключ (в сыром виде, в верхнем регистре, в base64 и hex), опускается (service_message_omitted), ссылка нового открытия не теряется`, async () => {
    for (const marker of markerForms(EDIT_KEYS.first)) {
      const w = await world({ replies: [openEditReply(def.open), closeEditReply(def.close), openEditReply(def.open, { value: EDIT_KEYS.third, message: marker })] });
      const closedRef = await w.editRef(def);
      assert.equal((await w.close(def, closedRef)).isError, undefined, 'первый редактор закрыт подтверждённо');
      assert.throws(() => w.kit.refs.resolve(closedRef, def.kind), { code: 'ref_invalid' }, 'ссылка закрыта: ключ остаётся только в наборе защиты');
      const frame = await w.open(def);
      assert.equal(frame.isError, undefined, marker.slice(0, 20));
      assert.match((frame.structuredContent as Opened).data[def.refArg]!, new RegExp(`^${def.prefix}_`));
      assert.ok((frame.structuredContent as Opened).mcp.warnings!.some((warning) => warning.code === 'service_message_omitted') && !('ErrorMessage' in (frame.structuredContent as Opened).data), `закрытый ключ опущен: ${marker.slice(0, 20)}`);
      everywhere(frame, 'закрытый ключ');
    }
  });

  test(`${def.open}: ключ ИСТЁКШЕГО локально сеанса редактирования защищён до конца процесса — сообщение с ТОЛЬКО этим ключом (родитель жив и его ключ в сообщении не участвует) опускается, ссылка нового открытия не теряется`, async () => {
    const touch = (await import('./helpers/session-kit.ts')).continueReply;
    for (const marker of markerForms(EDIT_KEYS.second)) {
      const w = await world({ replies: [openEditReply(def.open, { value: EDIT_KEYS.second }), touch(0), openEditReply(def.open, { value: EDIT_KEYS.third, message: marker })] });
      w.kit.clock.advance(1_000_000);                          // редактор откроется позже родителя
      const expiring = await w.editRef(def);
      w.kit.clock.advance(500_000);
      assert.equal((await w.kit.run(OPS.continueSession, { sessionRef: w.sessionRef })).isError, undefined, 'родитель продлён: его локальный срок теперь дольше срока редактора');
      w.kit.clock.advance(w.kit.budgets['ref-ttl'] * 1000 - 500_000 + 1);   // срок редактора (открыт в t0+1000 с) вышел, срок родителя (продлён в t0+1500 с) — нет
      assert.equal(errorOf(await w.close(def, expiring))!.code, 'ref_expired', 'редактор истёк локально, родитель жив');
      const frame = await w.open(def);
      assert.equal(frame.isError, undefined, marker.slice(0, 20));
      assert.match((frame.structuredContent as Opened).data[def.refArg]!, new RegExp(`^${def.prefix}_`));
      assert.ok((frame.structuredContent as Opened).mcp.warnings!.some((warning) => warning.code === 'service_message_omitted') && !('ErrorMessage' in (frame.structuredContent as Opened).data), `истёкший ключ опущен: ${marker.slice(0, 20)}`);
      everywhere(frame, 'истёкший ключ');
    }
  });

  // КАЖДЫЙ маркер отдельно — сырой, регистры, без дефисов, скобки, urn:uuid, base64 в трёх выравниваниях, hex (leak-detect.valueNeedles) — как единственное содержимое ErrorMessage: сообщение опускается, подтверждённая ссылка не теряется.
  test(`${def.open}: каждая текстовая форма ключа редактирования и ключа сеанса (base64 в трёх выравниваниях, hex, регистры, скобки, urn:uuid) по отдельности в ErrorMessage: Result=0 — сообщение опущено, ссылка выдана; Result≠0 — rejected, сообщение опущено; hide — сообщения нет`, async () => {
    const markers = [...markerForms(EDIT_KEYS.first), ...markerForms(SKEYS.session)];
    assert.ok(markers.length > 60, `маркеров: ${markers.length}`);
    for (const marker of markers) {
      const ok = await (await world({ replies: [openEditReply(def.open, { message: marker })] })).open(def);
      assert.equal(ok.isError, undefined, `Result=0: ${marker.slice(0, 24)}`);
      assert.match((ok.structuredContent as Opened).data[def.refArg]!, new RegExp(`^${def.prefix}_`), 'подтверждённая ссылка не потеряна');
      assert.ok((ok.structuredContent as Opened).mcp.warnings!.some((warning) => warning.code === 'service_message_omitted') && !('ErrorMessage' in (ok.structuredContent as Opened).data), `Result=0: сообщение опущено: ${marker.slice(0, 24)}`);
      everywhere(ok, `Result=0 ${marker.slice(0, 24)}`);
      const refused = await (await world({ replies: [openEditReply(def.open, { result: -1, message: marker, value: EDIT_KEYS.first })] })).open(def);
      assert.deepEqual([refused.isError, (refused.structuredContent as Opened).mcp.outcome, 'ErrorMessage' in (refused.structuredContent as Opened).data], [true, 'rejected', false], `Result≠0: ${marker.slice(0, 24)}`);
      assert.ok((refused.structuredContent as Opened).mcp.warnings!.some((warning) => warning.code === 'service_message_omitted'));
      everywhere(refused, `Result≠0 ${marker.slice(0, 24)}`);
    }
    const hidden = await (await world({ serviceMessages: 'hide', replies: [openEditReply(def.open, { message: markers[0] })] })).open(def);
    assert.deepEqual([hidden.isError, 'ErrorMessage' in (hidden.structuredContent as Opened).data, typeof (hidden.structuredContent as Opened).data[def.refArg]], [undefined, false, 'string']);
  });

  test(`${def.open}: безобидное сообщение, похожее на base64/hex, но не содержащее ключа, НЕ опускается (ложного отказа нет)`, async () => {
    for (const message of [Buffer.from('обычная безобидная строка сообщения службы без ключей, длинная').toString('base64'), Buffer.from('обычная безобидная строка сообщения службы').toString('hex'), 'A'.repeat(120), 'abcdef0123456789'.repeat(6)]) {
      const frame = await (await world({ replies: [openEditReply(def.open, { message })] })).open(def);
      assert.deepEqual([frame.isError, (frame.structuredContent as Opened).data.ErrorMessage, (frame.structuredContent as Opened).mcp.warnings], [undefined, message, undefined]);
    }
  });

  test(`${def.open}: ключ СЕАНСА закрытого родителя остаётся защищённым — после подтверждённого CloseSession и нового OpenSession эхо старого ключа в ответе открывателя опускается`, async () => {
    const w = await world({ replies: [sessionCloseReply(), openReply({ key: SKEYS.second }), openEditReply(def.open, { value: EDIT_KEYS.first, message: `прежний сеанс ${SKEYS.session}` })] });
    assert.equal((await w.kit.run(OPS.closeSession, { sessionRef: w.sessionRef })).isError, undefined);
    const second = await w.kit.run(OPS.openSession, {});
    const frame = await w.kit.run(OPS[def.open], { sessionRef: (second.structuredContent as { readonly data: { readonly Value: { readonly sessionRef: string } } }).data.Value.sessionRef, [def.idArg]: 'D1E2F3A4-B5C6-4D7E-8F90-A1B2C3D4E5F6' });
    assert.equal(frame.isError, undefined);
    assert.ok((frame.structuredContent as Opened).mcp.warnings!.some((warning) => warning.code === 'service_message_omitted'));
    everywhere(frame, 'эхо ключа закрытого сеанса');
  });
}

test('ссылки (ped_/oed_) не содержат ключ редактирования ни в одной кодировке и не выводятся из него — тот же ключ в другом процессе даёт другую ссылку', async () => {
  for (const def of KIND_LIST) {
    const w = await world({ replies: [openEditReply(def.open, { value: EDIT_KEYS.first })] });
    const frame = await w.open(def);
    const ref = (frame.structuredContent as Opened).data[def.refArg]!;
    assertKeyAbsent(ref, 'ссылка', EDIT_KEYS.first);
    assert.ok(!ref.includes(EDIT_KEYS.first.replaceAll('-', '')) && !ref.toLowerCase().includes(EDIT_KEYS.first.slice(0, 8)), 'ссылка не выводится из ключа');
    const another = await world({ replies: [openEditReply(def.open, { value: EDIT_KEYS.first })] });
    assert.notEqual(((await another.open(def)).structuredContent as Opened).data[def.refArg], ref, 'тот же ключ в другом процессе даёт другую ссылку');
  }
});
