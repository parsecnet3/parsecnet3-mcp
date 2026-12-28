// Сеансы редактирования: закрыватели ClosePersonEditingSession и CloseOrgUnitEditingSession (S3, resource_close, пустой ответ) на настоящих модулях ядра с Post-двойником и НАСТОЯЩИМ операторским сеансом S0:
// ссылку редактирования выдаёт настоящий открыватель сеанса редактирования. Проверяется: проекция против WSDL обеих версий SOAP (в теле ТОЛЬКО ключ редактирования, `sessionID` нет), схема входа и валидация,
// ссылки и родитель, подтверждённое закрытие только полной квитанцией (пустой ответ), неподтверждённое (Fault, статус, обрыв, мусор) — unknown без повторов и без закрытия «за пользователя»,
// инвалидация ссылки и освобождение ёмкости. Ожидаемые тела строятся независимо (expected-xml.ts). Службы нет: двойник.
import assert from 'node:assert/strict';
import test from 'node:test';
import type { AbsentBranch, JsonObject, Present, RefKind, RefStore, SoapVersion, ToolResult } from '../contracts/kernel.d.mts';
import { fault, request } from './helpers/expected-xml.ts';
import { validateJson } from '../src/kernel/schema.ts';
import { assertKeyAbsent } from './helpers/leak-detect.ts';
import { EDIT_KEYS, KIND_LIST, OPS, SKEYS, bodyAt, closeEditReply, errorOf, openEditReply, outcomeOf, sessionCloseReply, world, xmlReply } from './helpers/editing-sessions-kit.ts';
import type { RigReply } from './helpers/session-kit.ts';

const faultReply = (version: SoapVersion = '1.1') => ({ status: 500, body: fault({ version, text: 'SYNTH-FAULT-TEXT' }), contentType: version === '1.1' ? 'text/xml; charset=utf-8' : 'application/soap+xml; charset=utf-8' });
const whole = (frame: ToolResult) => JSON.stringify(frame);
const BUDGET = { maxIssues: 20, maxDepth: 64, maxSteps: 100_000 };
const alive = (kit: { readonly refs: RefStore }, ref: string, kind: RefKind) => { try { kit.refs.resolve(ref, kind); return true; } catch { return false; } };
/** Сценарий неподтверждённого закрытия: подпись, ответ макета (`null` — обрыв) и допустимые коды. */
type Scenario = readonly [label: string, reply: RigReply | null, codes: readonly string[]];

// `!`: во всех `errorOf(...)!` сценарий ожидает отказ (ветвь Failure); без него было бы то же TypeError, как и раньше.
for (const def of KIND_LIST) {
  const op = OPS[def.close];

  for (const version of ['1.1', '1.2'] as const) {
    test(`${def.close}, SOAP ${version}: точное тело — ТОЛЬКО ${def.wireKey} (ключ службы подставлен ядром), sessionID в теле нет; SOAPAction и Content-Type; ровно один POST; операторский сеанс не открывается и не закрывается`, async () => {
      const w = await world({ version, replies: [openEditReply(def.open, { version }), closeEditReply(def.close, version)] });
      const ref = await w.editRef(def);
      const before = w.kit.calls.length;
      const frame = await w.close(def, ref);
      assert.equal(frame.isError, undefined);
      assert.equal(w.kit.calls.length, before + 1, 'один POST метода: OpenSession уже был, второго входа и CloseSession нет');
      const body = bodyAt(w.kit, before);
      assert.equal(body, request({ version, method: def.close, fields: [[def.wireKey, EDIT_KEYS.first]] }));
      assert.ok(!body.includes('<sessionID>') && !body.includes(SKEYS.session) && !body.includes('userName') && !body.includes('password'), 'ни ключа сеанса, ни реквизитов оператора');
      const { contentType, soapAction } = w.kit.calls[before]!.request;   // `!`: POST метода принят (проверено выше)
      const action = `http://parsec.ru/Parsec3IntergationService/${def.close}`;
      if (version === '1.1') assert.deepEqual([contentType.split(';')[0], soapAction], ['text/xml', `"${action}"`]);
      else assert.deepEqual([contentType.split(';')[0], contentType.includes(`action="${action}"`), soapAction ?? null], ['application/soap+xml', true, null]);
    });
  }

  test(`${def.close}: схема входа — только ${def.refArg} (обязателен), additionalProperties=false; класс S3, эффект resource_close, emptyReceipt, lifecycle close вида ${def.kind}, аннотации без destructive`, () => {
    assert.deepEqual(Object.keys(op.inputSchema.properties as JsonObject), [def.refArg]);   // `as`: у схемы входа есть `properties`
    assert.deepEqual(op.inputSchema.required, [def.refArg]);
    assert.equal(op.inputSchema.additionalProperties, false);
    assert.deepEqual([op.sessionClass, op.effect, op.risk, op.domain, [...op.data], op.changesData, op.resultPolicy, op.paging, [...op.internalDeps]], ['S3', 'resource_close', 'write', def.domain, ['editing-session'], false, 'emptyReceipt', 'none', []]);
    assert.deepEqual(op.refs, [{ arg: def.refArg, wire: def.wireKey, kind: def.kind }]);
    assert.deepEqual(op.lifecycle, { action: 'close', kind: def.kind });
    assert.equal(op.projection.result, null);
    assert.deepEqual(op.annotations, { title: op.title, readOnlyHint: false, idempotentHint: false, destructiveHint: false, openWorldHint: true });
    assert.ok(!op.request.fields.some((field) => field.name.local === 'sessionID'), 'у S3 sessionID в запросе нет');
    assert.ok([...op.description].length <= 400 && op.description.includes(def.refArg) && !/без сохранения/.test(op.description), 'описание не обещает «без сохранения»: PDF этого не говорит');
  });

  test(`${def.close}: без ссылки, с null, числом, пустой строкой, ключом службы вместо ссылки, sessionRef/sessionID/${def.wireKey}, лишними ключами — invalid_arguments (not_sent), ноль POST, значения не отражаются; даже при --internal-session=allow`, async () => {
    const w = await world({ internalSession: 'allow', replies: [openEditReply(def.open)] });
    const ref = await w.editRef(def);
    const before = w.kit.calls.length;
    const cases = [{}, { [def.refArg]: null }, { [def.refArg]: 7 }, { [def.refArg]: '' }, { [def.refArg]: [ref] }, { sessionRef: w.sessionRef }, { sessionID: SKEYS.session }, { [def.wireKey]: EDIT_KEYS.first },
      { [def.refArg]: ref, sessionRef: w.sessionRef }, { [def.refArg]: ref, sessionID: SKEYS.session }, { [def.refArg]: ref, [def.wireKey]: 'SYNTH-ATTACKER-KEY' }, { [def.refArg]: ref, extra: 1 }];
    for (const args of cases) {
      const frame = await w.kit.run(op, args);
      assert.deepEqual([frame.isError, errorOf(frame)!.code, errorOf(frame)!.outcome], [true, 'invalid_arguments', 'not_sent'], JSON.stringify(args).replace(ref, 'REF'));
      assert.ok(!whole(frame).includes('SYNTH-ATTACKER'), 'значение аргумента не отражается');
    }
    assert.equal(w.kit.calls.length, before, 'ни одного POST: ни закрытия, ни внутреннего входа');
    assert.ok(alive(w.kit, ref, def.kind), 'отказ настроек ссылку не расходует');
  });

  test(`${def.close}: ссылка — ключ службы, ссылка другого вида (ses_…, rpt_…, ссылка второго вида редактирования), неизвестная, чужого процесса — ref_invalid (not_sent, resolve), ноль POST; закрытие не принимает ссылку сеанса`, async () => {
    const other = KIND_LIST.find((item) => item !== def)!;   // `!`: видов два, второй всегда найдётся
    const w = await world({ replies: [openEditReply(def.open), openEditReply(other.open, { value: EDIT_KEYS.second })] });
    const own = await w.editRef(def), foreign = await w.editRef(other);
    const before = w.kit.calls.length;
    for (const ref of [w.sessionRef, foreign, EDIT_KEYS.first, 'rpt_AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA', `${def.prefix}_неизвестная`, 'ped_AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA']) {
      const frame = await w.close(def, ref);
      assert.deepEqual([errorOf(frame)!.code, errorOf(frame)!.outcome, errorOf(frame)!.phase], ['ref_invalid', 'not_sent', 'resolve'], String(ref).slice(0, 10));
    }
    assert.equal(w.kit.calls.length, before);
    assert.ok(alive(w.kit, own, def.kind) && alive(w.kit, foreign, other.kind), 'отказы чужие ссылки не расходуют');
  });

  test(`${def.close}: успех — ТОЛЬКО полная квитанция (корректный пустой ответ): isError нет, data нет, mcp.dataState=absent; ссылка недействительна (повтор — ref_invalid, ноль POST); сеанс и другая ссылка редактирования целы; вывод валиден по схеме`, async () => {
    const w = await world({ replies: [openEditReply(def.open), openEditReply(def.open, { value: EDIT_KEYS.second }), closeEditReply(def.close)] });
    const first = await w.editRef(def), second = await w.editRef(def);
    const before = w.kit.calls.length;
    const frame = await w.close(def, first);
    // `as`: успешное закрытие — ветвь AbsentBranch (пустая квитанция); так же ниже для `operation`/`mcp`.
    assert.deepEqual([frame.isError, (frame.structuredContent as AbsentBranch).operation, 'data' in frame.structuredContent, (frame.structuredContent as AbsentBranch).mcp.dataState, (frame.structuredContent as AbsentBranch).mcp.warnings], [undefined, def.close, false, 'absent', undefined]);
    assert.equal(frame.content[0].text, JSON.stringify(frame.structuredContent));
    assert.deepEqual(validateJson(op.outputSchema, frame.structuredContent, BUDGET), []);
    const again = await w.close(def, first);
    assert.deepEqual([errorOf(again)!.code, errorOf(again)!.outcome, w.kit.calls.length], ['ref_invalid', 'not_sent', before + 1], 'повтор без POST');
    assert.ok(!alive(w.kit, first, def.kind) && alive(w.kit, second, def.kind) && alive(w.kit, w.sessionRef, 'session'), 'закрыта только эта ссылка');
    assertKeyAbsent(whole(frame), 'выдача', EDIT_KEYS.first);
    assertKeyAbsent(whole(frame), 'выдача', SKEYS.session);
  });

  test(`${def.close}: неподтверждённое закрытие — Fault, HTTP 500 и 503, обрыв, непустая обёртка, обёртка с атрибутом, чужой элемент ответа — isError, исход unknown, ссылка СОХРАНЕНА, один POST (повторов нет), текст Fault и ключи не выдаются; явная вторая попытка подтверждает закрытие`, async () => {
    const wrapper = (inner: string, attrs = '') => xmlReply(def.close, inner, '1.1').body.replace(`<${def.close}Response xmlns="http://parsec.ru/Parsec3IntergationService">`, `<${def.close}Response xmlns="http://parsec.ru/Parsec3IntergationService"${attrs}>`);
    const scenarios: readonly Scenario[] = [
      ['Fault', faultReply(), ['soap_fault']], ['HTTP 500 без Fault', { status: 500, body: 'ошибка', contentType: 'text/plain' }, ['http_status']], ['HTTP 503', { status: 503, body: 'недоступно', contentType: 'text/plain' }, ['http_status']],
      ['обрыв', null, ['transport_failed']], ['непустая обёртка', closeEditReply(def.close, '1.1', '<Result>0</Result>'), ['bad_receipt']], ['обёртка с содержимым-ссылкой на ключ', closeEditReply(def.close, '1.1', `<Value>${EDIT_KEYS.first}</Value>`), ['bad_receipt']],
      ['обёртка с атрибутом', { body: wrapper('', ' x="1"') }, ['bad_receipt']], ['чужой элемент ответа', xmlReply('CloseSession', ''), ['bad_receipt', 'xml_invalid']],
    ];
    for (const [label, reply, codes] of scenarios) {
      const w = await world({ replies: [openEditReply(def.open), ...(reply === null ? [] : [reply, closeEditReply(def.close)])] });
      const ref = await w.editRef(def);
      const before = w.kit.calls.length;
      const frame = await w.close(def, ref);
      assert.equal(frame.isError, true, label);
      assert.ok(codes.includes(errorOf(frame)!.code), `${label}: код ${errorOf(frame)!.code}`);
      assert.equal(outcomeOf(frame), 'unknown', label);
      assert.equal(w.kit.calls.length, before + 1, `${label}: один POST, повтора нет`);
      assert.ok(!whole(frame).includes('SYNTH-FAULT-TEXT'), `${label}: текст Fault не выдаётся`);
      assertKeyAbsent(whole(frame), label, EDIT_KEYS.first);
      assert.ok(alive(w.kit, ref, def.kind) && alive(w.kit, w.sessionRef, 'session'), `${label}: ссылка и сеанс сохранены, «за пользователя» ничего не закрывается`);
      if (reply === null) continue;
      const retry = await w.close(def, ref);
      assert.equal(retry.isError, undefined, `${label}: явная вторая попытка`);
      assert.ok(!alive(w.kit, ref, def.kind), `${label}: после подтверждения ссылка закрыта`);
      assert.equal(w.kit.calls.length, before + 2);
    }
  });

  test(`${def.close}: подтверждённый CloseSession родителя делает ссылку недействительной (ref_invalid, ноль POST); неподтверждённое закрытие родителя (Fault) ссылку сохраняет; истёкший родитель — ref_expired, ноль POST`, async () => {
    const w = await world({ replies: [openEditReply(def.open), faultReply(), sessionCloseReply(), closeEditReply(def.close)] });
    const ref = await w.editRef(def);
    assert.equal(errorOf(await w.kit.run(OPS.closeSession, { sessionRef: w.sessionRef }))!.outcome, 'unknown');
    assert.ok(alive(w.kit, ref, def.kind), 'неподтверждённое закрытие родителя ссылку не трогает');
    assert.equal((await w.kit.run(OPS.closeSession, { sessionRef: w.sessionRef })).isError, undefined);
    const calls = w.kit.calls.length;
    const closed = await w.close(def, ref);
    assert.deepEqual([errorOf(closed)!.code, errorOf(closed)!.outcome, w.kit.calls.length], ['ref_invalid', 'not_sent', calls]);
  });

  test(`${def.close}: родитель истёк раньше дочерней ссылки: закрыватель получает ref_expired без POST (родитель проверяется локально); собственный срок ссылки — тоже ref_expired`, async () => {
    const ttlMs = 1800 * 1000;
    const w = await world({ replies: [openEditReply(def.open), closeEditReply(def.close)] });
    w.kit.clock.advance(1000_000);                         // сеанс открыт в t0, редактор — позже, на t0+1000 с
    const ref = await w.editRef(def);
    const calls = w.kit.calls.length;
    w.kit.clock.advance(ttlMs - 1000_000 + 1);             // родитель истёк (t0+1800 с), редактор (t0+2800 с) — ещё нет
    const frame = await w.close(def, ref);
    assert.deepEqual([errorOf(frame)!.code, errorOf(frame)!.outcome, w.kit.calls.length], ['ref_expired', 'not_sent', calls]);
    w.kit.clock.advance(ttlMs);
    const later = await w.close(def, ref);
    assert.deepEqual([errorOf(later)!.code, errorOf(later)!.outcome], ['ref_expired', 'not_sent']);
  });

  test(`${def.close}: ёмкость — подтверждённое закрытие освобождает место (max-refs=2: сеанс и один редактор; после закрытия открытие снова проходит); неподтверждённое — место сохраняет`, async () => {
    const w = await world({ budgets: { 'max-refs': 2 }, replies: [openEditReply(def.open), faultReply(), closeEditReply(def.close), openEditReply(def.open, { value: EDIT_KEYS.second })] });
    const ref = await w.editRef(def);
    assert.equal(errorOf(await w.open(def))!.code, 'ref_capacity', 'место занято');
    assert.equal(outcomeOf(await w.close(def, ref)), 'unknown');
    assert.equal(errorOf(await w.open(def))!.code, 'ref_capacity', 'неподтверждённое закрытие место не освобождает');
    assert.equal((await w.close(def, ref)).isError, undefined);
    const reopened = await w.open(def);
    assert.equal(reopened.isError, undefined, 'после подтверждённого закрытия место свободно');
  });

  test(`${def.close}: ответ закрытия не допускает данных в публичной схеме выхода (нет data), а ключ закрытого сеанса остаётся защищённым: его эхо в более позднем ответе открывателя опускается`, async () => {
    const w = await world({ replies: [openEditReply(def.open), closeEditReply(def.close), openEditReply(def.open, { value: EDIT_KEYS.second, message: `старый ключ ${EDIT_KEYS.first}` })] });
    const ref = await w.editRef(def);
    assert.equal((await w.close(def, ref)).isError, undefined);
    const frame = await w.open(def);
    assert.equal(frame.isError, undefined);
    // `as`: успешное открытие — ветвь Present; `!`: предупреждение о пропущенном эхо ключа есть (иначе TypeError, как и раньше).
    assert.ok((frame.structuredContent as Present).mcp.warnings!.some((warning) => warning.code === 'service_message_omitted'), 'эхо ключа ЗАКРЫТОГО сеанса не выдаётся');
    assertKeyAbsent(whole(frame), 'эхо закрытого ключа', EDIT_KEYS.first);
    assert.ok(!('data' in (await w.close(def, ref)).structuredContent));
  });
}
