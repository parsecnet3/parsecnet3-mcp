// Операторские сеансы (OpenSession, OpenSessionWithInLocale, ContinueSession, CloseSession): регрессионные тесты границ, которые прежний код пропускал. Каждый тест проверяет именно такую границу.
//  квитанция — ContinueSession/CloseSession/открыватели подтверждаются только по ВСЕЙ обёртке и без `xsi:nil` на не-nillable полях: bad_receipt/unknown, срок ссылки не продлевается;
//  эхо реквизитов — эхо реквизитов оператора в ErrorMessage открытия сеанса опускается в любом режиме отражения; реквизиты содержат символы, которые реально меняются при кодировании;
//  набор защиты ключей — ключ сеанса остаётся в наборе защиты после истечения/закрытия ссылки; место в наборе резервируется до отправки открывающего запроса, закрытие живых ссылок не блокируется.
// Службы нет: двойник Post и макет на loopback, значения синтетические.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import type { Failure, KernelError, RefStore, SoapVersion, Warning } from '../contracts/kernel.d.mts';
import { CREDENTIALS, xmlReply } from './helpers/integ-samples.ts';
import { NS, envelope } from './helpers/expected-xml.ts';
import { CATALOG_FLAG, resultOf, runKernel, stringResult, toolCall, withServer } from './helpers/op-kit.ts';
import { SKEYS, closeReply, continueReply, openReply, opOf, sessionRig } from './helpers/session-kit.ts';
import type { RigReply } from './helpers/session-kit.ts';
import type { CycleFrame } from './helpers/op-cycles.ts';
import { withSoapFixture } from './helpers/soap-fixture.ts';
import { assertKeyAbsent, assertValueAbsent, wholeText } from './helpers/leak-detect.ts';
import { REGISTRY } from '../src/registry.ts';
import { createRefStore } from '../src/kernel/refs.ts';
import { createKeyProof, openKeyProof } from '../src/kernel/shared.ts';
import { createKeyIndex } from '../src/kernel/session-keys.ts';
import { SYN_S2_OPEN } from './helpers/synthetic-ops.ts';
import { createServer } from '../src/rpc.ts';

const XSI = 'xmlns:i="http://www.w3.org/2001/XMLSchema-instance"';
const CONTINUE = opOf('ContinueSession');
const OPEN = opOf('OpenSession');
const CLOSE = opOf('CloseSession');
const FREE = opOf('GetFreeStockIdentifier');
const NIL_GROUP = '00000000-0000-0000-0000-000000000000';
const KEY_ALPHA = SKEYS.alpha;                                       // ключ сеанса: с буквами a–f, регистр различим
/** Предикат «текст отражает ключ из набора защиты хранилища ссылок» — те же правила сравнения, что у проверки отражения (индекс session-keys). */
type Mcp = { readonly outcome?: string; readonly close?: string; readonly dataState?: string; readonly warnings?: readonly Warning[] };
type Receipt = { readonly Result?: number; readonly ErrorMessage?: string };
/** Выдача: `data` и `mcp` необязательны (у отказа ядра и пропуска результата их нет); форма `data` — запись квитанции или скаляр (код 0 у ContinueSession), поэтому запись читается приведением в месте чтения. `OpenedView` — ответ открытия сеанса, `ReportView` — открытия отчёта. */
type View = { readonly data?: Receipt | number; readonly mcp?: Mcp };
/** Выдача с записью квитанции в `data` (отказ или успех открывателей); читается там, где сценарий ожидает запись. */
type RecordView = { readonly data?: Receipt; readonly mcp?: Mcp };
type OpenedView = { readonly data: { readonly Value: { readonly sessionRef: string } } };
type ReportView = { readonly data: { readonly reportRef: string } };
const protectedHits = (refs: RefStore) => { const index = createKeyIndex(); index.add(refs.protectedKeyProofs().map(openKeyProof)); return index.hits; };
// `as`: у отказа в `structuredContent` есть `error` (ветвь Failure), у выдачи — `data` и `mcp`; проверки читают только поля своей ветви (иначе TypeError, как и раньше).
const errorOf = (frame: { readonly structuredContent: object }) => (frame.structuredContent as Failure).error;
const usable = (kit: ReturnType<typeof sessionRig>, ref: string) => { try { kit.refs.resolve(ref, 'session'); return true; } catch { return false; } };
const expiredCode = (kit: ReturnType<typeof sessionRig>, ref: string) => { try { kit.refs.resolve(ref, 'session'); return null; } catch (error) { return (error as KernelError).code; } };   // `as`: хранилище ссылок бросает KernelError
const soapVersions = ['1.1', '1.2'] as const;

// ───────────── квитанция — только по всей обёртке, без xsi:nil на не-nillable ─────────────

test('квитанция: ContinueSession с <ContinueSessionResult i:nil="false">0</…> (xs:int не nillable) — bad_receipt/unknown в обеих версиях SOAP; квитанция отвергается ДО touch: ссылка НЕ продлевается и истекает в срок (600 мс + 500 мс при TTL 1 с); корректный ответ 0 на тех же часах продлевает', async () => {
  for (const version of soapVersions) {
    const nil = continueReply(undefined, version, `<ContinueSessionResult ${XSI} i:nil="false">0</ContinueSessionResult>`);
    const kit = sessionRig({ version, budgets: { 'ref-ttl': 1 }, replies: [nil] });
    const ref = kit.openRef();
    kit.clock.advance(600);
    const frame = await kit.run(CONTINUE, { sessionRef: ref });
    assert.deepEqual([frame.isError, errorOf(frame).code, errorOf(frame).outcome, kit.calls.length], [true, 'bad_receipt', 'unknown', 1], `SOAP ${version}: повреждённая квитанция`);
    kit.clock.advance(500);                               // 1100 мс от выдачи: без продления ссылка истекла
    assert.equal(expiredCode(kit, ref), 'ref_expired', `SOAP ${version}: срок не продлён`);

    const ok = sessionRig({ version, budgets: { 'ref-ttl': 1 }, replies: [continueReply(0, version)] });
    const okRef = ok.openRef();
    ok.clock.advance(600);
    assert.equal((await ok.run(CONTINUE, { sessionRef: okRef })).isError, undefined, `SOAP ${version}: контроль — корректный 0`);
    ok.clock.advance(500);
    assert.equal(usable(ok, okRef), true, `SOAP ${version}: контроль — корректный 0 продлевает`);
  }
});

test('квитанция: ContinueSession подтверждается и продлевает ТОЛЬКО по всей обёртке: посторонний элемент после/перед результатом, повтор результата, чужой атрибут у результата или у обёртки, код -1 с посторонним элементом — bad_receipt/unknown (не rejected), срок ссылки не продлевается (600 + 500 мс при TTL 1 с); SOAP 1.1 и 1.2', async () => {
  const wrapperAttr = (version: SoapVersion) => ({ body: envelope({ version, body: `<ContinueSessionResponse xmlns="${NS}" extra="1"><ContinueSessionResult>0</ContinueSessionResult></ContinueSessionResponse>` }), ...(version === '1.2' ? { contentType: 'application/soap+xml; charset=utf-8' } : {}) });
  for (const version of soapVersions) {
    const cases: readonly (readonly [string, RigReply])[] = [
      ['посторонний элемент после результата', continueReply(undefined, version, '<ContinueSessionResult>0</ContinueSessionResult><Unexpected/>')],
      ['посторонний элемент перед результатом', continueReply(undefined, version, '<Unexpected/><ContinueSessionResult>0</ContinueSessionResult>')],
      ['повтор результата', continueReply(undefined, version, '<ContinueSessionResult>0</ContinueSessionResult><ContinueSessionResult>0</ContinueSessionResult>')],
      ['чужой атрибут у результата', continueReply(undefined, version, '<ContinueSessionResult extra="1">0</ContinueSessionResult>')],
      ['чужой атрибут у обёртки', wrapperAttr(version)],
      ['код -1 с посторонним элементом', continueReply(undefined, version, '<ContinueSessionResult>-1</ContinueSessionResult><Unexpected/>')],
    ];
    for (const [label, reply] of cases) {
      const kit = sessionRig({ version, budgets: { 'ref-ttl': 1 }, replies: [reply] });
      const ref = kit.openRef();
      kit.clock.advance(600);
      const frame = await kit.run(CONTINUE, { sessionRef: ref });
      assert.deepEqual([frame.isError, errorOf(frame).code, errorOf(frame).outcome, kit.calls.length], [true, 'bad_receipt', 'unknown', 1], `SOAP ${version}: ${label}`);
      kit.clock.advance(500);
      assert.equal(expiredCode(kit, ref), 'ref_expired', `SOAP ${version}: ${label}: срок не продлён`);
    }
    const valid = sessionRig({ version, budgets: { 'ref-ttl': 1 }, replies: [continueReply(0, version), continueReply(-1, version)] });
    const ref = valid.openRef();
    valid.clock.advance(600);
    assert.equal((await valid.run(CONTINUE, { sessionRef: ref })).isError, undefined, `SOAP ${version}: контроль — полная обёртка с 0`);
    valid.clock.advance(500);
    assert.equal(usable(valid, ref), true, `SOAP ${version}: контроль — полная обёртка продлевает`);
    const rejected = await valid.run(CONTINUE, { sessionRef: ref });
    assert.deepEqual([rejected.isError, (rejected.structuredContent as View).mcp!.outcome], [true, 'rejected'], `SOAP ${version}: контроль — корректный -1 остаётся rejected`);
  }
});

test('квитанция: CloseSession с посторонним содержимым обёртки — bad_receipt/unknown, ссылка НЕ закрывается (остаётся пригодной); корректное закрытие по-прежнему закрывает', async () => {
  for (const version of soapVersions) {
    for (const raw of ['<Unexpected/>', ' x ', '<Unexpected a="1"/>']) {
      const kit = sessionRig({ version, replies: [closeReply(version, raw)] });
      const ref = kit.openRef();
      const frame = await kit.run(CLOSE, { sessionRef: ref });
      assert.deepEqual([frame.isError, errorOf(frame).code, errorOf(frame).outcome], [true, 'bad_receipt', 'unknown'], `SOAP ${version}: «${raw}»`);
      assert.equal(usable(kit, ref), true, `SOAP ${version}: «${raw}»: ссылка не закрыта`);
    }
    const good = sessionRig({ version, replies: [closeReply(version)] });
    const ref = good.openRef();
    assert.equal((await good.run(CLOSE, { sessionRef: ref })).isError, undefined);
    assert.equal(expiredCode(good, ref), 'ref_invalid', `SOAP ${version}: контроль — подтверждённое закрытие`);
  }
});

test('квитанция открывателей: открыватели (OpenSession, OpenSessionWithInLocale, открыватель отчётов S2) — внешняя обёртка проверяется ДО классификации кода: посторонний элемент после/перед …Result, повтор …Result, extra="1" на …Response при Result=0 И при Result=-1 — bad_receipt/unknown (не executed_unreadable и не rejected), ссылки и ключа в выдаче нет; executed_unreadable — только для валидной обёртки с Result=0 и непригодным ключом', async () => {
  const wrapperAttr = (op: string, version: SoapVersion, inner: string) => ({ body: envelope({ version, body: `<${op}Response xmlns="${NS}" extra="1">${inner}</${op}Response>` }), ...(version === '1.2' ? { contentType: 'application/soap+xml; charset=utf-8' } : {}) });
  const session = (key: string) => `<Value><SessionID>${key}</SessionID><RootOrgUnitID>${SKEYS.root}</RootOrgUnitID><RootTerritoryID>${SKEYS.territory}</RootTerritoryID></Value>`;
  const body = (op: string, code: number, value = session(KEY_ALPHA)) => `<${op}Result><Result>${code}</Result>${code === 0 ? value : ''}</${op}Result>`;
  for (const version of soapVersions) {
    for (const op of ['OpenSession', 'OpenSessionWithInLocale']) {
      const args = op === 'OpenSession' ? {} : { locale: 'ru-RU' };
      for (const code of [0, -1]) {
        const cases: readonly (readonly [string, RigReply])[] = [
          ['элемент после результата', xmlReply(op, `${body(op, code)}<Unexpected/>`, version)], ['элемент перед результатом', xmlReply(op, `<Unexpected/>${body(op, code)}`, version)],
          ['повтор результата', xmlReply(op, `${body(op, code)}${body(op, code)}`, version)], ['extra="1" на обёртке', wrapperAttr(op, version, body(op, code))],
        ];
        for (const [label, reply] of cases) {
          const kit = sessionRig({ version, replies: [reply] });
          const frame = await kit.run(opOf(op), args);
          assert.deepEqual([frame.isError, errorOf(frame).code, errorOf(frame).outcome, kit.calls.length], [true, 'bad_receipt', 'unknown', 1], `${op} SOAP ${version} Result=${code}: ${label}`);
          assert.equal('data' in frame.structuredContent, false, `${op}: данных нет`);
          assertKeyAbsent(wholeText(frame), `${op} ${label}`, KEY_ALPHA);
        }
      }
      for (const [label, value] of [['нет SessionID', '<Value><RootOrgUnitID>' + SKEYS.root + '</RootOrgUnitID><RootTerritoryID>' + SKEYS.territory + '</RootTerritoryID></Value>'], ['SessionID не GUID', session('не-guid')],
        ['SessionID дважды', session(KEY_ALPHA).replace('</SessionID>', '</SessionID><SessionID>' + SKEYS.second + '</SessionID>')]] as const) {
        const kit = sessionRig({ version, replies: [xmlReply(op, body(op, 0, value), version)] });
        const frame = await kit.run(opOf(op), args);
        assert.deepEqual([frame.isError, errorOf(frame).code, errorOf(frame).outcome], [true, 'xml_invalid', 'executed_unreadable'], `${op} SOAP ${version}: валидная обёртка, ${label}`);
        assertKeyAbsent(wholeText(frame), `${op} ${label}`, KEY_ALPHA);
      }
      const good = sessionRig({ version, replies: [xmlReply(op, body(op, 0), version), xmlReply(op, `<${op}Result><Result>-1</Result></${op}Result>`, version)] });
      assert.match(((await good.run(opOf(op), args)).structuredContent as OpenedView).data.Value.sessionRef, /^ses_/, `${op}: корректное открытие`);
      const rejected = await good.run(opOf(op), args);
      assert.deepEqual([rejected.isError, (rejected.structuredContent as View).mcp!.outcome], [true, 'rejected'], `${op}: корректный отказ`);
    }
    // Открыватель отчёта (S2, синтетический реестр): та же граница.
    const reportOk = `<OpenEventHistorySessionResult><Result>0</Result><Value>${SKEYS.report}</Value></OpenEventHistorySessionResult>`;
    for (const [label, inner] of [['элемент после результата', `${reportOk}<Unexpected/>`], ['повтор результата', reportOk + reportOk]]) {
      const kit = sessionRig({ version, replies: [xmlReply('OpenEventHistorySession', inner, version)] });
      const frame = await kit.run(SYN_S2_OPEN, { sessionRef: kit.openRef() });
      assert.deepEqual([frame.isError, errorOf(frame).code, errorOf(frame).outcome], [true, 'bad_receipt', 'unknown'], `отчёт SOAP ${version}: ${label}`);
      assertKeyAbsent(wholeText(frame), 'отчёт', SKEYS.report);
    }
    for (const code of [0, -1]) {                                        // extra="1" на внешней обёртке S2-открывателя: проверка ДО классификации кода
      const inner = `<OpenEventHistorySessionResult><Result>${code}</Result>${code === 0 ? `<Value>${SKEYS.report}</Value>` : ''}</OpenEventHistorySessionResult>`;
      const kit = sessionRig({ version, replies: [wrapperAttr('OpenEventHistorySession', version, inner)] });
      const frame = await kit.run(SYN_S2_OPEN, { sessionRef: kit.openRef() });
      assert.deepEqual([frame.isError, errorOf(frame).code, errorOf(frame).outcome, kit.calls.length], [true, 'bad_receipt', 'unknown', 1], `отчёт SOAP ${version} Result=${code}: extra="1" на обёртке`);
      assertKeyAbsent(wholeText(frame), 'отчёт', SKEYS.report);
    }
    const reportKit = sessionRig({ version, replies: [xmlReply('OpenEventHistorySession', reportOk, version)] });
    assert.equal(typeof ((await reportKit.run(SYN_S2_OPEN, { sessionRef: reportKit.openRef() })).structuredContent as ReportView).data.reportRef, 'string', 'отчёт: корректное открытие');
  }
});

test('квитанция открывателей: при повреждённой обёртке открывателя и ОДНОЗНАЧНОМ ключе исход bad_receipt/unknown сохранён, а ключ попадает в набор защиты (резерв → prepare → quarantine, без ссылки и без лишних POST): СЛЕДУЮЩИЙ кадр с тем же маркером в ErrorMessage не выдаёт его; OpenSession и OpenSessionWithInLocale, S2-открыватель; SOAP 1.1/1.2; элемент после результата, перед ним, extra="1" на обёртке', async () => {
  const wrapperAttr = (op: string, version: SoapVersion, inner: string) => ({ body: envelope({ version, body: `<${op}Response xmlns="${NS}" extra="1">${inner}</${op}Response>` }), ...(version === '1.2' ? { contentType: 'application/soap+xml; charset=utf-8' } : {}) });
  const session = `<Value><SessionID>${KEY_ALPHA}</SessionID><RootOrgUnitID>${SKEYS.root}</RootOrgUnitID><RootTerritoryID>${SKEYS.territory}</RootTerritoryID></Value>`;
  for (const version of soapVersions) {
    for (const op of ['OpenSession', 'OpenSessionWithInLocale']) {
      const args = op === 'OpenSession' ? {} : { locale: 'ru-RU' };
      const result = `<${op}Result><Result>0</Result>${session}</${op}Result>`;
      for (const [label, damaged] of [['элемент после результата', xmlReply(op, `${result}<Unexpected/>`, version)], ['элемент перед результатом', xmlReply(op, `<Unexpected/>${result}`, version)], ['extra="1" на обёртке', wrapperAttr(op, version, result)]] as const) {
        const echo = xmlReply(op, `<${op}Result><Result>-1</Result><ErrorMessage>эхо ${KEY_ALPHA}</ErrorMessage></${op}Result>`, version);
        const kit = sessionRig({ version, replies: [damaged, echo] });
        const first = await kit.run(opOf(op), args);
        assert.deepEqual([errorOf(first).code, errorOf(first).outcome, kit.calls.length, 'data' in first.structuredContent], ['bad_receipt', 'unknown', 1, false], `${op} SOAP ${version}: ${label}: исход сохранён, POST один`);
        assert.equal(kit.refs.protectedKeyProofs().length, 1, `${op} SOAP ${version}: ${label}: ключ в наборе защиты`);
        assert.equal(protectedHits(kit.refs)(KEY_ALPHA.toUpperCase()), true, `${op} SOAP ${version}: ${label}: набор защиты узнаёт ключ`);
        const next = await kit.run(opOf(op), args);
        assert.deepEqual([next.isError, (next.structuredContent as View).mcp!.outcome, 'ErrorMessage' in (next.structuredContent as RecordView).data!], [true, 'rejected', false], `${op} SOAP ${version}: ${label}: ErrorMessage следующего кадра опущен`);
        assertKeyAbsent(wholeText(next), `${op} SOAP ${version}: ${label}: следующий кадр`, KEY_ALPHA);
      }
    }
    // S2-открыватель отчёта.
    const reportOk = `<OpenEventHistorySessionResult><Result>0</Result><Value>${SKEYS.report}</Value></OpenEventHistorySessionResult>`;
    for (const [label, damaged] of [['элемент после результата', xmlReply('OpenEventHistorySession', `${reportOk}<Unexpected/>`, version)], ['extra="1" на обёртке', wrapperAttr('OpenEventHistorySession', version, reportOk)]] as const) {
      // GuidResult по WSDL требует Value и при отказе: ключ-двойник идёт в Value (его публичная замена опускается), эхо ключа отчёта — в ErrorMessage.
      const echo = xmlReply('OpenEventHistorySession', `<OpenEventHistorySessionResult><Result>-1</Result><ErrorMessage>эхо ${SKEYS.report}</ErrorMessage><Value>${SKEYS.second}</Value></OpenEventHistorySessionResult>`, version);
      const kit = sessionRig({ version, replies: [damaged, echo] });
      const ref = kit.openRef();
      const first = await kit.run(SYN_S2_OPEN, { sessionRef: ref });
      assert.deepEqual([errorOf(first).code, errorOf(first).outcome, kit.calls.length], ['bad_receipt', 'unknown', 1], `отчёт SOAP ${version}: ${label}`);
      const next = await kit.run(SYN_S2_OPEN, { sessionRef: ref });
      assert.deepEqual([next.isError, (next.structuredContent as View).mcp!.outcome, 'ErrorMessage' in (next.structuredContent as RecordView).data!], [true, 'rejected', false], `отчёт SOAP ${version}: ${label}: следующий кадр`);
      assertKeyAbsent(wholeText(next), `отчёт ${label}: следующий кадр`, SKEYS.report);
    }
    // Неоднозначный ключ (дважды SessionID) защитой не становится: набор не растёт, исход прежний.
    const twice = `<OpenSessionResult><Result>0</Result>${session.replace('</SessionID>', `</SessionID><SessionID>${SKEYS.second}</SessionID>`)}</OpenSessionResult>`;
    const ambiguous = sessionRig({ version, replies: [xmlReply('OpenSession', `${twice}<Unexpected/>`, version)] });
    assert.equal(errorOf(await ambiguous.run(OPEN, {})).code, 'bad_receipt');
    assert.equal(ambiguous.refs.protectedKeyProofs().length, 0, 'неоднозначный ключ в набор не попадает');
  }
});

test('квитанция: тот же атрибут на кодах OpenSession — <Result i:nil="false">0</Result>, <OpenSessionResult i:nil="false"> и nil у SessionID: повреждённая квитанция (bad_receipt/unknown, карантин) либо, при корректном Result=0, executed_unreadable с непригодным ключом; код -1 с атрибутом — не отказ службы; корректные ответы по-прежнему работают', async () => {
  const value = `<Value><SessionID>${SKEYS.session}</SessionID><RootOrgUnitID>${SKEYS.root}</RootOrgUnitID><RootTerritoryID>${SKEYS.territory}</RootTerritoryID></Value>`;
  const reply = (inner: string, version: SoapVersion) => xmlReply('OpenSession', inner, version);
  for (const version of soapVersions) {
    const cases: readonly (readonly [label: string, body: RigReply, code: string, outcome: string])[] = [
      ['Result i:nil=false', reply(`<OpenSessionResult><Result ${XSI} i:nil="false">0</Result>${value}</OpenSessionResult>`, version), 'bad_receipt', 'unknown'],
      ['OpenSessionResult i:nil=false', reply(`<OpenSessionResult ${XSI} i:nil="false"><Result>0</Result>${value}</OpenSessionResult>`, version), 'bad_receipt', 'unknown'],
      ['Result=-1 с i:nil=false', reply(`<OpenSessionResult><Result ${XSI} i:nil="false">-1</Result></OpenSessionResult>`, version), 'bad_receipt', 'unknown'],
      ['SessionID i:nil=false при Result=0', reply(`<OpenSessionResult><Result>0</Result><Value><SessionID ${XSI} i:nil="false">${SKEYS.session}</SessionID><RootOrgUnitID>${SKEYS.root}</RootOrgUnitID><RootTerritoryID>${SKEYS.territory}</RootTerritoryID></Value></OpenSessionResult>`, version), 'xml_invalid', 'executed_unreadable'],
    ];
    for (const [label, body, code, outcome] of cases) {
      const kit = sessionRig({ version, replies: [body] });
      const frame = await kit.run(OPEN, {});
      assert.deepEqual([frame.isError, errorOf(frame).code, errorOf(frame).outcome, kit.calls.length], [true, code, outcome, 1], `SOAP ${version}: ${label}`);
      assertKeyAbsent(wholeText(frame), `${label}: кадр`, SKEYS.session);
    }
    const good = sessionRig({ version, replies: [reply(`<OpenSessionResult><Result>0</Result>${value}</OpenSessionResult>`, version), reply('<OpenSessionResult><Result>-1</Result></OpenSessionResult>', version)] });
    assert.match(((await good.run(OPEN, {})).structuredContent as OpenedView).data.Value.sessionRef, /^ses_/, `SOAP ${version}: корректное открытие`);
    const rejected = await good.run(OPEN, {});
    assert.deepEqual([rejected.isError, (rejected.structuredContent as View).mcp!.outcome], [true, 'rejected'], `SOAP ${version}: корректный отказ -1`);
  }
});

test('ContinueSession: локальный срок ссылки истёк, пока шёл POST — подтверждённый код 0 выдаётся, но ссылку НЕ оживляет (ref_expired, продления нет)', async () => {
  const kit = sessionRig({ budgets: { 'ref-ttl': 1 }, replies: [continueReply(0)], onPost: (clock) => clock.advance(1500) });
  const ref = kit.openRef();
  const frame = await kit.run(CONTINUE, { sessionRef: ref });
  assert.deepEqual([frame.isError, (frame.structuredContent as View).data, kit.calls.length], [undefined, 0, 1], 'код 0 подтверждён');
  assert.equal(expiredCode(kit, ref), 'ref_expired', 'истёкшая во время POST ссылка не продлена');
});

// ───────────── эхо реквизитов оператора в ErrorMessage открытия сеанса — в любом режиме ─────────────

// Реквизиты с символами, которые РЕАЛЬНО меняются при кодировании: пробел, кириллица, кавычка, обратная косая, &, <.
const AWKWARD = Object.freeze({ username: 'Опер атор "SYNTH" \\ & <1>', password: 'Пар оль "9" \\ & < 2>' });
const escapeXml = (text: string) => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
/** Формы одного реквизита по веткам защиты: перед использованием утверждается, что закодированная форма НЕ содержит исходную строку (иначе ветка не проверяется). */
function formsOf(secret: string) {
  const forms: Record<string, string> = {
    raw: secret, 'raw без учёта регистра': secret.toLowerCase(), 'JSON-экранирование': JSON.stringify(secret).slice(1, -1), 'процентное кодирование': encodeURIComponent(secret),
    base64: Buffer.from(secret, 'utf8').toString('base64'), hex: Buffer.from(secret, 'utf8').toString('hex'),
  };
  // `!`: ключ label взят из набора форм выше
  for (const label of ['JSON-экранирование', 'процентное кодирование', 'base64', 'hex']) assert.ok(!forms[label]!.includes(secret), `${label}: закодированная форма не должна содержать исходную строку`);
  assert.notEqual(forms['raw без учёта регистра'], secret, 'форма без учёта регистра отличается от исходной');
  return forms;
}

test('эхо реквизитов: у OpenSession и OpenSessionWithInLocale эхо имени и пароля оператора (каждая форма отдельно: сырое, другой регистр, JSON-экранирование, процентное кодирование, base64, hex; плюс фрагмент) опускает ErrorMessage целиком при КАЖДОМ сочетании --credential-reflection (exact/substring/off) и --service-messages (show/hide): Result и исход rejected сохраняются, маркеров нет ни в structuredContent, ни в content.text; безобидный текст при show выдаётся', async () => {
  const harmless = 'безобидный текст отказа';
  const echoes: [string, string][] = [];
  for (const secret of [AWKWARD.username, AWKWARD.password]) {
    for (const [label, form] of Object.entries(formsOf(secret))) echoes.push([label, `x ${form} y`]);
    echoes.push(['фрагмент', `ошибка входа ${secret}.`]);
  }
  for (const [name, args] of [['OpenSession', {}], ['OpenSessionWithInLocale', { locale: 'ru-RU' }]] as const) {
    for (const credentialReflection of ['exact', 'substring', 'off'] as const) {
      for (const serviceMessages of ['show', 'hide'] as const) {
        for (const [form, message] of [...echoes, ['безобидный', harmless]] as const) {
          const frame = await sessionRig({ credentials: AWKWARD, credentialReflection, serviceMessages, replies: [openReply({ method: name, result: -1, message: escapeXml(message), value: null })] }).run(opOf(name), args);
          const label = `${name} ${credentialReflection}/${serviceMessages} «${form}»`;
          assert.deepEqual([frame.isError, (frame.structuredContent as View).mcp!.outcome, (frame.structuredContent as RecordView).data!.Result], [true, 'rejected', -1], `${label}: отказ службы с точным Result`);
          const shown = message === harmless && serviceMessages === 'show';
          assert.equal('ErrorMessage' in (frame.structuredContent as RecordView).data!, shown, `${label}: ErrorMessage ${shown ? 'выдаётся' : 'опущен'}`);
          if (message !== harmless && serviceMessages === 'show') assert.ok((frame.structuredContent as View).mcp!.warnings!.some((warning) => warning.code === 'service_message_omitted'), `${label}: предупреждение об опускании`);
          assert.equal(frame.content[0].text, JSON.stringify(frame.structuredContent), `${label}: content.text — тот же structuredContent`);
          for (const secret of [AWKWARD.password, AWKWARD.username]) {
            assertValueAbsent(JSON.stringify(frame.structuredContent), `${label}: structuredContent`, secret);
            assertValueAbsent(frame.content[0].text, `${label}: content.text`, secret);
          }
        }
      }
    }
  }
});

test('эхо реквизитов по настоящему stdio: эхо пароля и имени в ErrorMessage отказа OpenSession и OpenSessionWithInLocale при --credential-reflection=exact/substring/off не выдаётся ни в кадре, ни в stderr; Result и rejected сохранены', async () => {
  for (const [name, args] of [['OpenSession', {}], ['OpenSessionWithInLocale', { locale: 'ru-RU' }]] as const) {
    for (const mode of ['exact', 'substring', 'off'] as const) {
      const message = `${CREDENTIALS.password} ${CREDENTIALS.username}`;
      const argv = [CATALOG_FLAG, '--allow-insecure-http', `--username=${CREDENTIALS.username}`, `--password=${CREDENTIALS.password}`, `--allow-rule=name:${name}`, `--credential-reflection=${mode}`];
      const run = await runKernel({ argv, messages: [toolCall(2, name, args)], fixture: { replies: [openReply({ method: name, result: -1, message, value: null })] } });
      const frame = resultOf(run) as CycleFrame;   // `as`: форма `result` ответа `tools/call` — CycleFrame (как в callOnce); `!`: у отказа службы блок mcp есть
      assert.deepEqual([frame.isError, frame.structuredContent.mcp!.outcome, (frame.structuredContent.data as Receipt).Result, run.posts.length], [true, 'rejected', -1, 1], `${name} ${mode}`);
      for (const secret of [CREDENTIALS.password, CREDENTIALS.username]) {
        assertValueAbsent(JSON.stringify(frame), `${name} ${mode}: кадр`, secret);
        assertValueAbsent(run.stderr, `${name} ${mode}: stderr`, secret);
      }
    }
  }
});

// ───────────── набор защиты ключей отделён от срока и ёмкости ссылок; место резервируется до отправки ─────────────

test('набор защиты: ключ сеанса остаётся защищённым после истечения локального срока ссылки — при TTL 1 с текст отказа с эхо ключа опускается и на 900 мс, и на 1100 мс (ссылка к этому времени истекла: ref_expired)', async () => {
  const echo = openReply({ result: -1, message: `сбой ${SKEYS.session}`, value: null });
  const kit = sessionRig({ budgets: { 'ref-ttl': 1 }, replies: [openReply(), echo, echo] });
  const ref = ((await kit.run(OPEN, {})).structuredContent as OpenedView).data.Value.sessionRef;
  for (const [advance, label] of [[900, '900 мс'], [200, '1100 мс']] as const) {
    kit.clock.advance(advance);
    const frame = await kit.run(OPEN, {});
    assert.deepEqual([frame.isError, (frame.structuredContent as View).mcp!.outcome, 'ErrorMessage' in (frame.structuredContent as RecordView).data!], [true, 'rejected', false], `${label}: ErrorMessage с эхо ключа опущен`);
    assertKeyAbsent(wholeText(frame), label, SKEYS.session);
  }
  assert.equal(expiredCode(kit, ref), 'ref_expired', 'истёкшая ссылка по-прежнему отвергается');
});

test('набор защиты: ключ остаётся защищённым и после подтверждённого закрытия сеанса; поле второго ответа, повторяющее ключ закрытого сеанса, — unsafe_output; закрытая ссылка — ref_invalid', async () => {
  const repeated = xmlReply('OpenSession', `<OpenSessionResult><Result>0</Result><Value><SessionID>${SKEYS.second}</SessionID><RootOrgUnitID>${SKEYS.session}</RootOrgUnitID><RootTerritoryID>${SKEYS.territory}</RootTerritoryID></Value></OpenSessionResult>`);
  const kit = sessionRig({ replies: [openReply(), closeReply(), repeated] });
  const ref = ((await kit.run(OPEN, {})).structuredContent as OpenedView).data.Value.sessionRef;
  assert.equal((await kit.run(CLOSE, { sessionRef: ref })).isError, undefined, 'закрытие подтверждено');
  assert.equal(expiredCode(kit, ref), 'ref_invalid');
  const field = await kit.run(OPEN, {});
  assert.deepEqual([errorOf(field).code, errorOf(field).outcome], ['unsafe_output', 'executed_unreadable']);
  assertKeyAbsent(wholeText(field), 'ключ закрытого сеанса', SKEYS.session);
});

test('набор защиты: место в наборе защиты занимается до отправки открывающего запроса — при исчерпании (maxProtectedKeys=1) второе открытие: ref_capacity/not_sent, ноль POST, ничего не отправлено', async () => {
  const kit = sessionRig({ maxProtectedKeys: 1, replies: [openReply(), openReply({ key: SKEYS.second })] });
  assert.match(((await kit.run(OPEN, {})).structuredContent as OpenedView).data.Value.sessionRef, /^ses_/, 'до предела: открытие работает');
  const second = await kit.run(OPEN, {});
  assert.deepEqual([errorOf(second).code, errorOf(second).phase, errorOf(second).outcome, kit.calls.length], ['ref_capacity', 'resolve', 'not_sent', 1], 'отказ до сети: второго POST нет');
  assertKeyAbsent(wholeText(second), 'ключ второго сеанса', SKEYS.second);
});

test('набор защиты (хранилище): резерв открывающей ссылки (любого вида, в том числе дочерней) атомарно занимает место в наборе защиты; завершение резерва без ключа место освобождает; при исчерпании — ref_capacity без limit', () => {
  const clock = { t: 1000 };
  const store = createRefStore({ maxRefs: 8, ttlMs: 60_000, now: () => clock.t, random: (n) => new Uint8Array(n).map((_, i) => i + 1), maxProtectedKeys: 2 });
  const first = store.reserve('session');
  const second = store.reserve('session');
  assert.throws(() => store.reserve('session'), (error: KernelError) => error.code === 'ref_capacity' && error.limit === undefined, 'два резерва заняли оба места ДО появления ключей');
  store.finish(first, 'not_sent');
  const third = store.reserve('session');
  const parent = store.publish(store.prepare(second, SKEYS.session));
  assert.throws(() => store.reserve('report', store.resolve(parent, 'session')), { code: 'ref_capacity' }, 'место занято ключом и резервом: дочерняя ссылка тоже требует места');
  store.finish(third, 'rejected');
  const child = store.reserve('report', store.resolve(parent, 'session'));
  store.publish(store.prepare(child, SKEYS.report));
  assert.equal(store.protectedKeyProofs().length, 2);
  assert.equal(store.protectedKeyProofs(1).length, 1, 'прирост с позиции');
});

test('набор защиты: закрытие уже выданной ЖИВОЙ ссылки не блокируется исчерпанием набора защиты: при maxProtectedKeys=1 CloseSession уходит (POST есть), подтверждённое закрытие инвалидирует ссылку', async () => {
  const kit = sessionRig({ maxProtectedKeys: 1, replies: [openReply(), closeReply()] });
  const ref = ((await kit.run(OPEN, {})).structuredContent as OpenedView).data.Value.sessionRef;
  assert.equal(errorOf(await kit.run(OPEN, {})).code, 'ref_capacity', 'набор исчерпан: второе открытие отказано до сети');
  const closed = await kit.run(CLOSE, { sessionRef: ref });
  assert.deepEqual([closed.isError, kit.calls.length], [undefined, 2], 'закрытие отправлено и подтверждено');
  assert.equal(expiredCode(kit, ref), 'ref_invalid');
});

test('внутренний вход: вход S1 резервирует место под ключ внутреннего сеанса ДО Open: при полном наборе (maxProtectedKeys=1 заполнен OpenSession) вызов S1 без sessionRef — чтение и запись, SOAP 1.1/1.2 — ref_capacity/resolve с явным outcome not_sent, НОЛЬ POST (ни Open, ни метода, ни Close)', async () => {
  const DELETE = opOf('DeleteHolidays');
  for (const version of soapVersions) {
    for (const [op, args] of [[FREE, { expectedAccessGroupID: NIL_GROUP }], [DELETE, { holidays: [{ NAME: 'Тест', MONTH: 1, DAY: 2 }] }]] as const) {
      const kit = sessionRig({ version, maxProtectedKeys: 1, internalSession: 'allow', replies: [openReply({ version }), openReply({ key: SKEYS.second, version })] });
      await kit.run(OPEN, {});                                 // набор полон
      const before = kit.calls.length;
      const frame = await kit.run(op, args);
      assert.deepEqual([errorOf(frame).code, errorOf(frame).phase, errorOf(frame).outcome, kit.calls.length - before], ['ref_capacity', 'resolve', 'not_sent', 0], `${op.name} SOAP ${version}: отказ до сети, ни одного POST`);
    }
  }
});

test('внутренний вход: отказ ref_capacity при полном наборе защиты во ВСЕХ ветках с открытием — исход not_sent: OpenSession и OpenSessionWithInLocale (S0), открыватель отчёта (S2); ни одного POST', async () => {
  for (const version of soapVersions) {
    const kit = sessionRig({ version, maxProtectedKeys: 1, replies: [] });
    const ref = kit.openRef();                                 // набор полон
    for (const [op, args] of [[OPEN, {}], [opOf('OpenSessionWithInLocale'), { locale: 'ru-RU' }], [SYN_S2_OPEN, { sessionRef: ref }]] as const) {
      const frame = await kit.run(op, args);
      assert.deepEqual([errorOf(frame).code, errorOf(frame).phase, errorOf(frame).outcome, kit.calls.length], ['ref_capacity', 'resolve', 'not_sent', 0], `${op.name} SOAP ${version}`);
    }
  }
});

test('внутренний вход: ключ внутреннего сеанса защищён на время вызова, место освобождается после ПОДТВЕРЖДЁННОГО закрытия (чтения не расходуют набор: повтор S1 при maxProtectedKeys=2 работает); при НЕподтверждённом закрытии ключ остаётся в наборе навсегда (сеанс на службе мог остаться живым): место занято, следующий S1 — ref_capacity без POST, а эхо этого ключа в тексте отказа открытия опускается', async () => {
  const read = (close: RigReply) => [openReply({ key: SKEYS.second }), xmlReply('GetFreeStockIdentifier', stringResult('GetFreeStockIdentifier', { result: 0, value: 'SYNTH-1' })), close];
  const confirmed = sessionRig({ maxProtectedKeys: 2, internalSession: 'allow', replies: [openReply(), ...read(closeReply()), ...read(closeReply())] });
  await confirmed.run(OPEN, {});
  for (const round of [1, 2]) {
    const before = confirmed.calls.length;
    assert.deepEqual([(await confirmed.run(FREE, { expectedAccessGroupID: NIL_GROUP })).isError, confirmed.calls.length - before], [undefined, 3], `подтверждённое закрытие, чтение ${round}: три POST`);
  }
  const lost = sessionRig({ maxProtectedKeys: 4, internalSession: 'allow', replies: [openReply(), ...read(closeReply(undefined, '<Unexpected/>')), openReply({ result: -1, message: `эхо ${SKEYS.second}`, value: null })] });
  await lost.run(OPEN, {});
  const unconfirmed = await lost.run(FREE, { expectedAccessGroupID: NIL_GROUP });
  assert.equal((unconfirmed.structuredContent as View).mcp!.close, 'unconfirmed', 'закрытие внутреннего сеанса не подтверждено');
  const echoed = await lost.run(OPEN, {});
  assert.deepEqual([echoed.isError, 'ErrorMessage' in (echoed.structuredContent as RecordView).data!], [true, false], 'эхо ключа неподтверждённо закрытого внутреннего сеанса опущено');
  assertKeyAbsent(wholeText(echoed), 'эхо ключа внутреннего сеанса', SKEYS.second);
  const tight = sessionRig({ maxProtectedKeys: 2, internalSession: 'allow', replies: [openReply(), ...read(closeReply(undefined, '<Unexpected/>')), openReply({ key: SKEYS.report })] });
  await tight.run(OPEN, {});
  await tight.run(FREE, { expectedAccessGroupID: NIL_GROUP });           // ключ остаётся в наборе: 2 из 2
  const before = tight.calls.length;
  assert.equal(errorOf(await tight.run(FREE, { expectedAccessGroupID: NIL_GROUP })).code, 'ref_capacity');
  assert.equal(tight.calls.length, before, 'ноль POST');
});

test('внутренний вход (хранилище): место под внутренний ключ — часть учёта набора: занятые места, резервы открытия и места внутреннего входа считаются вместе; retainKey оставляет ключ навсегда, releaseKeySlot освобождает; чужое место отвергается', () => {
  const store = createRefStore({ maxRefs: 8, ttlMs: 60_000, now: () => 1000, random: (n) => new Uint8Array(n).map((_, i) => i + 3), maxProtectedKeys: 2 });
  const first = store.holdKeySlot();
  const reservation = store.reserve('session');
  assert.throws(() => store.holdKeySlot(), (error: KernelError) => error.code === 'ref_capacity', 'место + резерв заняли оба');
  assert.throws(() => store.reserve('session'), { code: 'ref_capacity' });
  store.releaseKeySlot(first);
  const second = store.holdKeySlot();
  store.retainKey(second, KEY_ALPHA);
  assert.throws(() => store.retainKey(second, KEY_ALPHA), TypeError, 'место уже завершено');
  assert.equal(store.protectedKeyProofs().length, 1, 'удержанный ключ — в наборе навсегда');
  store.finish(reservation, 'not_sent');
  assert.doesNotThrow(() => store.releaseKeySlot(store.holdKeySlot()));
});

test('набор защиты: один GUID в разных записях (регистр, без дефисов, скобки, urn:uuid) занимает ОДНО место: при maxProtectedKeys=2 два открытия с одним GUID в нижнем и верхнем регистре и третье с другим ключом проходят, четвёртое — ref_capacity без POST; оба регистра остаются защищёнными', async () => {
  const lower = SKEYS.alpha, upper = SKEYS.alpha.toUpperCase();
  assert.notEqual(lower, upper);
  const kit = sessionRig({ maxProtectedKeys: 2, replies: [openReply({ key: lower }), openReply({ key: upper }), openReply({ key: SKEYS.second }), openReply({ key: SKEYS.report })] });
  for (const index of [1, 2, 3]) assert.match(((await kit.run(OPEN, {})).structuredContent as OpenedView).data.Value.sessionRef, /^ses_/, `открытие ${index}`);
  const before = kit.calls.length;
  assert.equal(errorOf(await kit.run(OPEN, {})).code, 'ref_capacity', 'четвёртое: набор из двух уникальных GUID полон');
  assert.equal(kit.calls.length, before, 'ноль POST');
  const guard = protectedHits(kit.refs);
  for (const form of [lower, upper, lower.replaceAll('-', ''), `{${upper}}`, `urn:uuid:${lower}`]) assert.equal(guard(`x ${form} y`), true, `защищена форма ${form}`);
  assert.equal(kit.refs.protectedKeyProofs().length, 2, 'в наборе два уникальных GUID');
  // Все записи одного GUID сводятся к одному месту и на уровне хранилища.
  const store = createRefStore({ maxRefs: 8, ttlMs: 60_000, now: () => 1000, random: (n) => new Uint8Array(n).map((_, i) => i + 5), maxProtectedKeys: 2 });
  const forms = [lower, upper, lower.replaceAll('-', ''), `{${upper}}`, `urn:uuid:${lower}`];
  for (const form of forms) store.publish(store.prepare(store.reserve('session'), form));
  assert.equal(store.protectedKeyProofs().length, 1, 'пять записей одного GUID — один ключ');
  store.publish(store.prepare(store.reserve('session'), SKEYS.second));
  assert.throws(() => store.reserve('session'), { code: 'ref_capacity' }, 'два уникальных GUID заняли оба места');
});

