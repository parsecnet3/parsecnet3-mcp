// Записи по ключу редактирования (SavePerson, SetPersonPhoto, SetPersonOrgUnit, SetPersonWorktimeSchedule, SetPersonExtraFieldValue(s), SaveOrgUnit): ИСХОДЫ и ЖИЗНЕННЫЙ ЦИКЛ ссылки редактирования у семи операций (настоящие модули ядра, Post-двойник, НАСТОЯЩИЙ операторский сеанс S0 и открыватели сеансов редактирования).
//  • Result≠0 (−1, 1, лексика +007) — rejected с ТОЧНЫМИ Result и ErrorMessage, один POST, ссылка ЖИВА у всех семи;
//  • пропуск результата, bad_receipt, потеря результата, сбои транспорта: пропуск результата, nil, повреждённый Result, неизвестный xsi:type, лишнее поле при Result=0 (executed_unreadable) и Result≠0 (rejected), Fault, статус, обрыв — исход ТОЧНО, ни одного повтора;
//  • consume: подтверждённый Result=0 снимает ссылку ДО выдачи результата — у SavePerson, SetPersonPhoto, SetPersonOrgUnit, SaveOrgUnit (повтор — ref_invalid без POST, закрыватель — тоже); у SetPersonWorktimeSchedule,
//    SetPersonExtraFieldValue, SetPersonExtraFieldValues ссылка остаётся (PDF автозакрытия не обещает) и закрывается явно настоящим закрывателем; отказ, Fault и неподтверждённое ссылку не снимают; executed_unreadable расходует ссылку;
//  • допустимые наследники BaseResult ($type), ключ SessionResult опускается (service_key_omitted), неизвестный xsi:type — bad_receipt;
//  • лимит кадра: длинный ErrorMessage опускается, подтверждённая запись не теряется; крупное Value наследника — frame_limit с точным исходом, граница по байту; бюджеты: --max-soap-request на границе.
import assert from 'node:assert/strict';
import test from 'node:test';
import type { Json, SoapVersion, ToolResult, Warning } from '../contracts/kernel.d.mts';
import { fault } from './helpers/expected-xml.ts';
import { frameBytesOf } from './helpers/contract-doubles.ts';
import type { RigReply } from './helpers/session-kit.ts';
import { SKEYS } from './helpers/editing-sessions-kit.ts';
import { EDIT_KEYS, EDIT_WRITES, EDIT_WRITE_NAMES, G, MINIMAL, NS, XSI, closeEditReply, consumerReply, errorOf, openEditReply, outcomeOf, prepare, xmlReply } from './helpers/editing-writes-kit.ts';

const KEY = EDIT_KEYS.first;
/** Имя операции записи (ключ EDIT_WRITES). `EDIT_WRITE_NAMES as readonly EditWriteName[]` в файле — `as`: список имён — ключи EDIT_WRITES (Object.keys даёт `string[]`). */
type EditWriteName = keyof typeof EDIT_WRITES;
/** Часть `mcp` и `data`, которую читают тесты исходов (форма ветви следует из сценария: отказ службы, успех, пропуск результата). */
type Mcp = { readonly outcome?: string; readonly dataState?: string; readonly warnings?: readonly Warning[] };
type Data = { readonly Result: number; readonly ErrorMessage?: string };
/** Узел дерева `ObjectResult.Value` в выдаче (имя, текст, потомки) и кадр успеха с таким деревом. */
type Tree = { readonly name: { readonly local: string }; readonly text: string; readonly children: readonly Tree[] };
type Payload = { readonly data: { readonly Value: Tree }; readonly mcp: { readonly warnings?: readonly Warning[] } };
// `!`: во всех `errorOf(...)!` сценарий ожидает отказ (ветвь Failure), `warnings!` — предупреждение тест ожидает, `limit!` — у ошибки предела он есть; без них было бы то же TypeError, как и раньше.
// `as`: ветви выдачи взаимоисключающи (у ошибки ядра и пропуска результата `mcp`/`data` нет), поэтому поля необязательны и читаются через `!` там, где сценарий ожидает ветвь.
const mcpOf = (frame: ToolResult) => (frame.structuredContent as { mcp?: Mcp }).mcp;
const dataOf = (frame: ToolResult) => (frame.structuredContent as { data?: Data }).data;
const faultReply = (version: SoapVersion = '1.1') => ({ status: 500, body: fault({ version, text: 'SYNTH-FAULT-TEXT' }), contentType: version === '1.1' ? 'text/xml; charset=utf-8' : 'application/soap+xml; charset=utf-8' });
const PHOTO_ARGS = (name: EditWriteName) => MINIMAL[name].args;

// ───────────── ─────────────

for (const name of EDIT_WRITE_NAMES as readonly EditWriteName[]) {
  test(`${name}: Result=-1 с ErrorMessage, Result=1 и лексика Result (+007, " 7 ", 007) — отказ службы (isError, rejected, точные Result и текст); один POST; ссылка редактирования ЖИВА (отказ ссылку не расходует)`, async () => {
    const refused = await prepare(name, { replies: [consumerReply(name, { result: -1, message: 'нет прав' })] });
    const frame = await refused.call(MINIMAL[name].args);
    assert.deepEqual([frame.isError, mcpOf(frame)!.outcome, dataOf(frame), refused.sent(), refused.alive()], [true, 'rejected', { Result: -1, ErrorMessage: 'нет прав' }, 1, true]);
    assert.equal(frame.content[0].text, JSON.stringify(frame.structuredContent));
    const reserved = await prepare(name, { replies: [consumerReply(name, { result: 1 })] });
    const second = await reserved.call(MINIMAL[name].args);
    assert.deepEqual([second.isError, mcpOf(second)!.outcome, dataOf(second)!.Result, reserved.alive()], [true, 'rejected', 1, true], 'значения >0 — тоже отказ, а не «документированный код»');
    for (const lexical of ['+007', ' 7 ', '007']) {
      const padded = await prepare(name, { replies: [consumerReply(name, { result: lexical })] });
      const out = await padded.call(MINIMAL[name].args);
      assert.deepEqual([out.isError, dataOf(out)!.Result, padded.alive()], [true, 7, true], `Result ${JSON.stringify(lexical)}`);
    }
    // после отказа ссылкой можно воспользоваться снова — вторая попытка по воле пользователя уходит и подтверждается (потребляет там, где consume)
    const retry = await prepare(name, { replies: [consumerReply(name, { result: -1 }), consumerReply(name)] });
    assert.equal(outcomeOf(await retry.call(MINIMAL[name].args)), 'rejected');
    const again = await retry.call(MINIMAL[name].args);
    assert.deepEqual([again.isError, retry.sent(), retry.alive()], [undefined, 2, !retry.consume], 'повтор — решение пользователя; ядро его не делает');
  });
}

// ───────────── пропуск результата, bad_receipt, потеря результата, сбои транспорта ─────────────

for (const name of EDIT_WRITE_NAMES as readonly EditWriteName[]) {
  test(`${name}: пропуск результата — ответ без элемента результата: isError, unknown, dataState=absent, receipt_absent, data нет, ссылка ЖИВА; квитанция повреждена (nil, нет Result, не число, неизвестный xsi:type) — bad_receipt/unknown, ссылка ЖИВА, один POST`, async () => {
    const absent = await prepare(name, { replies: [xmlReply(name, '')] });
    const frame = await absent.call(MINIMAL[name].args);
    assert.deepEqual([frame.isError, mcpOf(frame)!.outcome, mcpOf(frame)!.dataState, mcpOf(frame)!.warnings!.map((w) => w.code), 'data' in frame.structuredContent, absent.sent(), absent.alive()], [true, 'unknown', 'absent', ['receipt_absent'], false, 1, true]);
    const typed = `<${name}Result xmlns:i="${XSI}" i:type="НетТакогоТипа"><Result>0</Result></${name}Result>`;
    for (const contents of [`<${name}Result xmlns:i="${XSI}" i:nil="true"/>`, `<${name}Result><ErrorMessage>x</ErrorMessage></${name}Result>`, `<${name}Result><Result>abc</Result></${name}Result>`, `<${name}Result><Result></Result></${name}Result>`,
      `<${name}Result><Result>1.5</Result></${name}Result>`, typed]) {
      const p = await prepare(name, { replies: [xmlReply(name, contents)] });
      const broken = await p.call(MINIMAL[name].args);
      assert.deepEqual([broken.isError, errorOf(broken)!.code, errorOf(broken)!.outcome, 'data' in broken.structuredContent, p.sent(), p.alive()], [true, 'bad_receipt', 'unknown', false, 1, true], contents.slice(0, 70));
    }
  });

  test(`${name}: потеря результата — лишнее поле при Result=0: xml_invalid и ТОЧНО executed_unreadable (запись подтверждена, выдать нельзя), data нет; ссылка ${EDIT_WRITES[name].consume ? 'РАСХОДУЕТСЯ (подтверждённый Result=0 снимает её ДО разбора остального)' : 'остаётся (consume нет)'}; при Result=-1 то же поле — rejected, ссылка жива`, async () => {
    const confirmed = await prepare(name, { replies: [consumerReply(name, { raw: '<Result>0</Result><EXTRA>1</EXTRA>' })] });
    const frame = await confirmed.call(MINIMAL[name].args);
    assert.deepEqual([frame.isError, errorOf(frame)!.code, errorOf(frame)!.outcome, 'data' in frame.structuredContent, confirmed.sent(), confirmed.alive()], [true, 'xml_invalid', 'executed_unreadable', false, 1, !confirmed.consume]);
    const refused = await prepare(name, { replies: [consumerReply(name, { raw: '<Result>-1</Result><ErrorMessage>нет доступа</ErrorMessage><EXTRA>1</EXTRA>' })] });
    const second = await refused.call(MINIMAL[name].args);
    assert.deepEqual([second.isError, mcpOf(second)?.outcome, dataOf(second), refused.sent(), refused.alive()], [true, 'rejected', { Result: -1, ErrorMessage: 'нет доступа' }, 1, true]);
  });

  for (const version of ['1.1', '1.2'] as const) {
    test(`${name}, SOAP ${version}: посторонний атрибут или элемент …Response — bad_receipt/unknown; один POST, ссылка жива, повтор возможен только вручную`, async () => {
      const good = consumerReply(name, { version });
      const wrapper = `<${name}Response xmlns="${NS}"`;
      for (const tail of [` xmlns:i="${XSI}" i:nil="true">`, ' extra="1">', '><Unexpected/>']) {
        const reply = { ...good, body: good.body.replace(`${wrapper}>`, `${wrapper}${tail}`) };
        assert.notEqual(reply.body, good.body);
        const p = await prepare(name, { version, replies: [reply, good] });
        const frame = await p.call(MINIMAL[name].args);
        assert.deepEqual([frame.isError, errorOf(frame)?.code, errorOf(frame)?.outcome, p.sent(), p.alive()], [true, 'bad_receipt', 'unknown', 1, true], tail);
        const again = await p.call(MINIMAL[name].args);
        assert.deepEqual([again.isError, p.sent(), p.alive()], [undefined, 2, !p.consume]);
      }
    });

    test(`${name}, SOAP ${version}: Fault, HTTP 500 без Fault, HTTP 503, обрыв после отправки: isError, unknown, ровно один POST (повторов нет), ссылка ЖИВА, текст Fault и ключи не выдаются, data нет`, async () => {
      const scenarios: readonly (readonly [label: string, reply: RigReply | null, code: string])[] = [['Fault', faultReply(version), 'soap_fault'], ['HTTP 500 без Fault', { status: 500, body: 'SYNTH-500 ошибка', contentType: 'text/plain' }, 'http_status'], ['HTTP 503', { status: 503, body: 'SYNTH-503', contentType: 'text/plain' }, 'http_status'], ['обрыв', null, 'transport_failed']];
      for (const [label, reply, code] of scenarios) {
        const p = await prepare(name, { version, replies: reply === null ? [] : [reply, consumerReply(name, { version })] });
        const frame = await p.call(MINIMAL[name].args);
        assert.deepEqual([frame.isError, errorOf(frame)!.code, errorOf(frame)!.outcome, 'data' in frame.structuredContent, p.sent(), p.alive()], [true, code, 'unknown', false, 1, true], label);
        const text = JSON.stringify(frame);
        for (const marker of ['SYNTH-FAULT-TEXT', 'SYNTH-500', 'SYNTH-503', KEY]) assert.ok(!text.includes(marker), `${label}: ${marker} не выдаётся`);
      }
    });
  }
}


// ───────────── consume: расход ссылки подтверждённым Result=0 и отсутствие автозакрытия ─────────────

for (const name of EDIT_WRITE_NAMES as readonly EditWriteName[]) {
  if (EDIT_WRITES[name].consume) {
    test(`${name}: подтверждённый Result=0 снимает ссылку ДО выдачи результата: повторное использование и закрыватель — ref_invalid (not_sent), ноль POST; сеанс оператора и ДРУГАЯ ссылка того же вида целы`, async () => {
      const p = await prepare(name, { replies: [openEditReply(EDIT_WRITES[name].def.open, { value: EDIT_KEYS.second }), consumerReply(name)] });
      const other = await p.w.editRef(EDIT_WRITES[name].def);
      const frame = await p.call(MINIMAL[name].args);
      assert.deepEqual([frame.isError, dataOf(frame), mcpOf(frame)], [undefined, { Result: 0 }, {}]);
      assert.ok(!p.alive(), 'ссылка израсходована');
      const calls = p.w.kit.calls.length;
      const again = await p.call(MINIMAL[name].args);
      const close = await p.w.close(EDIT_WRITES[name].def, p.ref);
      for (const out of [again, close]) assert.deepEqual([out.isError, errorOf(out)!.code, errorOf(out)!.outcome], [true, 'ref_invalid', 'not_sent']);
      assert.equal(p.w.kit.calls.length, calls, 'ни одного POST');
      assert.doesNotThrow(() => p.w.kit.refs.resolve(other, EDIT_WRITES[name].def.kind), 'другая ссылка того же вида жива');
      assert.doesNotThrow(() => p.w.kit.refs.resolve(p.w.sessionRef, 'session'), 'операторский сеанс жив');
    });

    test(`${name}: потеря результата/consume — Result=0, но результат выдать нельзя (крупное Value допустимого наследника не входит в кадр) — frame_limit, ТОЧНО executed_unreadable, ссылка УЖЕ израсходована (запись подтверждена); то же при Result=-1 — rejected, ссылка жива`, async () => {
      const derived = (result: number) => consumerReply(name, { type: 'StringResult', raw: `<Result>${result}</Result><Value>${'Z'.repeat(2400)}</Value>` });
      const sizing = await prepare(name, { replies: [derived(0)] });
      const size = frameBytesOf((await sizing.call(MINIMAL[name].args)), 7);
      const small = size - 1;
      const bad = await prepare(name, { frameBytes: Math.max(small, 1500), replies: [derived(0)] });
      const frame = await bad.call(MINIMAL[name].args);
      assert.deepEqual([errorOf(frame)!.code, errorOf(frame)!.outcome, 'data' in frame.structuredContent, bad.sent(), bad.alive()], ['frame_limit', 'executed_unreadable', false, 1, false], 'подтверждённая запись: ссылки больше нет');
      const refused = await prepare(name, { frameBytes: Math.max(small, 1500), replies: [derived(-1)] });
      const second = await refused.call(MINIMAL[name].args);
      assert.deepEqual([errorOf(second)!.code, errorOf(second)!.outcome, refused.alive()], ['frame_limit', 'rejected', true]);
    });
  } else {
    test(`${name}: нет автозакрытия — PDF автозакрытия не обещает: ссылка ОСТАЁТСЯ после Result=0 (повторный вызов по ней уходит в службу, второй POST); явное закрытие настоящим закрывателем снимает её; executed_unreadable ссылку не расходует`, async () => {
      const def = EDIT_WRITES[name].def;
      const p = await prepare(name, { replies: [consumerReply(name), consumerReply(name), closeEditReply(def.close)] });
      assert.equal((await p.call(MINIMAL[name].args)).isError, undefined);
      assert.ok(p.alive(), 'ссылка жива после подтверждённого Result=0');
      assert.equal((await p.call(MINIMAL[name].args)).isError, undefined, 'повторный вызов по той же ссылке');
      assert.equal(p.sent(), 2, 'два POST потребителя');
      assert.equal((await p.w.close(def, p.ref)).isError, undefined, 'явное закрытие');
      assert.ok(!p.alive(), 'после подтверждённого закрытия ссылки нет');
      const lost = await prepare(name, { replies: [consumerReply(name, { raw: '<Result>0</Result><EXTRA>1</EXTRA>' })] });
      assert.equal(outcomeOf(await lost.call(MINIMAL[name].args)), 'executed_unreadable');
      assert.ok(lost.alive(), 'consume нет: executed_unreadable ссылку не снимает');
    });
  }
}

test('consume не срабатывает при ответе, который квитанцией не является: несовместимый xsi:type, мусор в обёртке, непробельный текст рядом с Result — ссылка жива у всех четырёх consume-операций', async () => {
  for (const name of ['SavePerson', 'SetPersonPhoto', 'SetPersonOrgUnit', 'SaveOrgUnit'] as const) {
    for (const [label, reply] of [['чужой xsi:type', consumerReply(name, { type: 'Holiday' })], ['мусор перед Result', consumerReply(name, { raw: 'мусор<Result>0</Result>' })], ['мусор после Result', consumerReply(name, { raw: '<Result>0</Result>мусор' })],
      ['мусор в обёртке ответа', xmlReply(name, `мусор<${name}Result><Result>0</Result></${name}Result>`)], ['nbsp после Result', consumerReply(name, { raw: '<Result>0</Result>\u00a0' })]] as const) {
      const p = await prepare(name, { replies: [reply] });
      const frame = await p.call(MINIMAL[name].args);
      assert.equal(frame.isError, true, `${name}: ${label}`);
      assert.ok(p.alive(), `${name}: ${label} — ссылка жива (расход только по подтверждённому Result=0)`);
    }
    const ok = await prepare(name, { replies: [consumerReply(name, { type: 'BaseResult' })] });
    assert.equal((await ok.call(MINIMAL[name].args)).isError, undefined, `${name}: xsi:type=BaseResult совместим`);
    assert.ok(!ok.alive(), `${name}: совместимый тип — consume срабатывает`);
    const spaced = await prepare(name, { replies: [xmlReply(name, `<${name}Result> \n<Result>0</Result>\t</${name}Result>`)] });
    assert.equal((await spaced.call(MINIMAL[name].args)).isError, undefined, `${name}: XML-пробелы между элементами допустимы`);
    assert.ok(!spaced.alive());
  }
});

// ───────────── ─────────────

const SESSION_KEY = '99999999-9999-4999-8999-999999999999';

test('ObjectResult.Value: по QName фактического Session удаляется SessionID, в том числе под нетипизированным корнем', async () => {
  const fields = `<SessionID>${SESSION_KEY}</SessionID><RootOrgUnitID>${G(2)}</RootOrgUnitID><RootTerritoryID>${G(3)}</RootTerritoryID>`;
  const type = `xmlns:i="${XSI}"`;
  for (const [value, nested, omitted] of [
    [`<Value ${type} i:type="Session">${fields}</Value>`, false, true],
    [`<Value><item ${type} xmlns:t="${NS}" i:type="t:Session">${fields}</item></Value>`, true, true],
    [`<Value>${fields}</Value>`, false, false],
  ] as const) {
    const name = 'SavePerson';
    const p = await prepare(name, { replies: [consumerReply(name, { type: 'ObjectResult', raw: `<Result>0</Result>${value}` })] });
    const frame = await p.call(MINIMAL[name].args);
    assert.equal(frame.isError, undefined);
    // `as Payload`: у кадра успеха ObjectResult `data.Value` — дерево узлов (name.local, text, children); `!`: у вложенного варианта первый элемент есть (иначе TypeError, как и раньше).
    for (const payload of [frame.structuredContent as Payload, JSON.parse(frame.content[0].text) as Payload]) {
      const tree = nested ? payload.data.Value.children[0]! : payload.data.Value;
      assert.deepEqual(tree.children.map(({ name, text }) => [name.local, text]), [...(omitted ? [] : [['SessionID', SESSION_KEY]]), ['RootOrgUnitID', G(2)], ['RootTerritoryID', G(3)]]);
      assert.equal(payload.mcp.warnings?.some((warning) => warning.code === 'service_key_omitted') ?? false, omitted);
      assert.equal(JSON.stringify(payload).includes(SESSION_KEY), !omitted);
    }
  }
});

test('ObjectResult.Value: чужой QName не считается Session и не выдаётся как неизвестный тип', async () => {
  const name = 'SavePerson';
  const raw = `<Result>0</Result><Value xmlns:i="${XSI}" xmlns:t="urn:other" i:type="t:Session"><SessionID>${SESSION_KEY}</SessionID></Value>`;
  const p = await prepare(name, { replies: [consumerReply(name, { type: 'ObjectResult', raw })] });
  const frame = await p.call(MINIMAL[name].args);
  assert.deepEqual([frame.isError, errorOf(frame)?.code, errorOf(frame)?.outcome, p.alive()], [true, 'xml_invalid', 'executed_unreadable', false]);
  assert.ok(!JSON.stringify(frame).includes(SESSION_KEY));
});

test('ObjectResult.Value: удалённый ключ Session нельзя выдать в соседнем узле дерева', async () => {
  const name = 'SavePerson';
  const echo = Buffer.from(SESSION_KEY).toString('base64');
  const raw = `<Result>0</Result><Value><item xmlns:i="${XSI}" i:type="Session"><SessionID>${SESSION_KEY}</SessionID></item><other>${echo}</other></Value>`;
  const p = await prepare(name, { replies: [consumerReply(name, { type: 'ObjectResult', raw })] });
  const frame = await p.call(MINIMAL[name].args);
  assert.deepEqual([frame.isError, errorOf(frame)?.code, errorOf(frame)?.outcome, p.alive()], [true, 'unsafe_output', 'executed_unreadable', false]);
  assert.ok(!JSON.stringify(frame).includes(echo));
});

test('SavePerson: отказ GuidResult с повреждённым или пропущенным Value сохраняет Result и проверенный ErrorMessage', async () => {
  const name = 'SavePerson';
  for (const value of ['<Value>not-a-guid</Value>', '']) {
    const p = await prepare(name, { replies: [consumerReply(name, { type: 'GuidResult', raw: `<Result>-37</Result><ErrorMessage>synthetic refusal</ErrorMessage>${value}` })] });
    const frame = await p.call(MINIMAL[name].args);
    assert.deepEqual([frame.isError, mcpOf(frame)?.outcome, dataOf(frame), mcpOf(frame)?.warnings?.map((w) => w.code), p.sent(), p.alive()], [true, 'rejected', { Result: -37, ErrorMessage: 'synthetic refusal' }, ['service_result_omitted'], 1, true]);
    assert.deepEqual(JSON.parse(frame.content[0].text), frame.structuredContent);
  }
  const refusal = consumerReply(name, { type: 'GuidResult', raw: '<Result>-37</Result><ErrorMessage>synthetic refusal</ErrorMessage>' });
  const p = await prepare(name, { replies: [{ ...refusal, body: refusal.body.replace(`<${name}Response xmlns="${NS}">`, `<${name}Response xmlns="${NS}"><Unexpected/>`) }] });
  const frame = await p.call(MINIMAL[name].args);
  assert.deepEqual([frame.isError, errorOf(frame)?.code, errorOf(frame)?.outcome, dataOf(frame), p.sent(), p.alive()], [true, 'bad_receipt', 'unknown', undefined, 1, true]);
});

test('SavePerson: ErrorMessage из частичного отказа проходит проверку отражения и лимита, недопустимый XML сообщения не выдаётся', async () => {
  const name = 'SavePerson';
  for (const [message, warnings] of [
    [`<ErrorMessage>${KEY}</ErrorMessage>`, ['service_result_omitted', 'service_message_omitted']],
    [`<ErrorMessage>${'a'.repeat(4097)}</ErrorMessage>`, ['service_result_omitted', 'service_message_omitted']],
    ['<ErrorMessage><child/></ErrorMessage>', ['service_result_omitted']],
  ] as const) {
    const p = await prepare(name, { replies: [consumerReply(name, { type: 'GuidResult', raw: `<Result>-37</Result>${message}<Value>not-a-guid</Value>` })] });
    const frame = await p.call(MINIMAL[name].args);
    assert.deepEqual([frame.isError, mcpOf(frame)?.outcome, dataOf(frame), mcpOf(frame)?.warnings?.map((w) => w.code), p.alive()], [true, 'rejected', { Result: -37 }, warnings, true]);
  }
});

test('SavePerson: новый ключ из отброшенного SessionResult не отражается в ErrorMessage частичного отказа', async () => {
  const name = 'SavePerson';
  const echo = Buffer.from(SESSION_KEY).toString('base64');
  const raw = `<Result>-37</Result><ErrorMessage>${echo}</ErrorMessage><Value><SessionID>${SESSION_KEY}</SessionID></Value>`;
  const p = await prepare(name, { replies: [consumerReply(name, { type: 'SessionResult', raw })] });
  const frame = await p.call(MINIMAL[name].args);
  assert.deepEqual([frame.isError, mcpOf(frame)?.outcome, dataOf(frame)], [true, 'rejected', { Result: -37 }]);
  assert.ok(!JSON.stringify(frame).includes(echo));
});

for (const version of ['1.1', '1.2'] as const) {
  test(`SavePerson, SOAP ${version}: повреждённый SessionID не скрывает Result=-1; эхо ключа в ErrorMessage опускается`, async () => {
    const name = 'SavePerson';
    const liveMessage = `ключ ${SKEYS.session}`;
    const discardedMessage = `ключ ${SESSION_KEY}`;
    for (const [discarded, message, keep] of [
      ['1', 'отказ на шаге 1', true],
      ['x', 'synthetic refusal', true],
      ['1', liveMessage, false],
      [SESSION_KEY, discardedMessage, false],
      ['a'.repeat(11), `ошибка ${'a'.repeat(11)}`, true],
      ['a'.repeat(12), `ошибка ${'a'.repeat(12)}`, false],
    ] as const) {
      const raw = `<Result>-1</Result><ErrorMessage>${message}</ErrorMessage><Value><SessionID>${discarded}</SessionID></Value>`;
      const p = await prepare(name, { version, replies: [consumerReply(name, { version, type: 'SessionResult', raw })] });
      const frame = await p.call(MINIMAL[name].args);
      const expected = { Result: -1, ...(keep ? { ErrorMessage: message } : {}) };
      assert.deepEqual([frame.isError, mcpOf(frame)?.outcome, dataOf(frame), p.sent(), p.alive()], [true, 'rejected', expected, 1, true], discarded);
      assert.deepEqual(mcpOf(frame)!.warnings!.map((w) => w.code), ['service_result_omitted', ...(keep ? [] : ['service_message_omitted'])]);
      assert.deepEqual(JSON.parse(frame.content[0].text), frame.structuredContent);
    }
  });
}

for (const name of EDIT_WRITE_NAMES as readonly EditWriteName[]) {
  test(`${name}: допустимые наследники BaseResult выдаются целиком с $type (GuidResult, StringResult, ObjectResult), SessionResult без ключа сеанса (service_key_omitted), Result≠0 производного — rejected; ${EDIT_WRITES[name].consume ? 'Result=0 любого наследника снимает ссылку' : 'ссылка остаётся'}`, async () => {
    const cases = [
      ['GuidResult', `<Result>0</Result><Value>${G(0xe1)}</Value>`, { Result: 0, Value: G(0xe1), $type: 'GuidResult' }],
      ['StringResult', '<Result>0</Result><Value>текст</Value>', { Result: 0, Value: 'текст', $type: 'StringResult' }],
    ] as const;
    for (const [type, raw, expected] of cases) {
      const p = await prepare(name, { replies: [consumerReply(name, { type, raw })] });
      const frame = await p.call(MINIMAL[name].args);
      assert.deepEqual([frame.isError, dataOf(frame), p.alive()], [undefined, expected, !p.consume], type);
    }
    const session = await prepare(name, { replies: [consumerReply(name, { type: 'SessionResult', raw: `<Result>0</Result><Value><SessionID>${SESSION_KEY}</SessionID><RootOrgUnitID>${G(2)}</RootOrgUnitID><RootTerritoryID>${G(3)}</RootTerritoryID></Value>` })] });
    const out = await session.call(MINIMAL[name].args);
    assert.equal(out.isError, undefined);
    assert.ok(mcpOf(out)!.warnings!.some((warning) => warning.code === 'service_key_omitted'), 'ключ сеанса опущен с предупреждением');
    assert.ok(!JSON.stringify(out).includes(SESSION_KEY), 'ключ сеанса службы не выдаётся');
    assert.equal(session.alive(), !session.consume);
    const bad = await prepare(name, { replies: [consumerReply(name, { type: 'StringResult', raw: '<Result>-3</Result><Value>x</Value>' })] });
    const rejected = await bad.call(MINIMAL[name].args);
    assert.deepEqual([rejected.isError, mcpOf(rejected)!.outcome, dataOf(rejected)!.Result, bad.alive()], [true, 'rejected', -3, true]);
  });
}

// ───────────── ─────────────

for (const name of EDIT_WRITE_NAMES as readonly EditWriteName[]) {
  test(`${name}: ErrorMessage, не помещающийся в кадр, опускается с service_message_omitted, а Result и исход сохраняются; граница по реальному кадру: ровно помещается (сообщение на месте) / на 1 байт меньше (опущено); подтверждённая запись не теряется и ${EDIT_WRITES[name].consume ? 'расходует ссылку' : 'ссылку не расходует'}`, async () => {
    const reply = (result: number) => consumerReply(name, { result, message: 'Z'.repeat(4000) });
    const sizing = await prepare(name, { replies: [reply(-1)] });
    const size = frameBytesOf(await sizing.call(MINIMAL[name].args), 7);
    const exact = await prepare(name, { frameBytes: size, replies: [reply(-1)] });
    const kept = await exact.call(MINIMAL[name].args);
    assert.deepEqual([kept.isError, dataOf(kept)!.ErrorMessage!.length, mcpOf(kept)!.warnings], [true, 4000, undefined], 'ровно помещается');
    const less = await prepare(name, { frameBytes: size - 1, replies: [reply(-1)] });
    const cut = await less.call(MINIMAL[name].args);
    assert.deepEqual([cut.isError, mcpOf(cut)!.outcome, 'ErrorMessage' in dataOf(cut)!, dataOf(cut)!.Result, mcpOf(cut)!.warnings!.map((w) => w.code), less.sent()], [true, 'rejected', false, -1, ['service_message_omitted'], 1]);
    const confirmed = await prepare(name, { frameBytes: 2048, replies: [reply(0)] });
    const done = await confirmed.call(MINIMAL[name].args);
    assert.deepEqual([done.isError, dataOf(done), mcpOf(done)!.warnings!.map((w) => w.code), confirmed.alive()], [undefined, { Result: 0 }, ['service_message_omitted'], !confirmed.consume], 'подтверждённая запись с большим сообщением — успех без текста');
  });
}

test('-max-soap-request: запрос метода ровно в пределе проходит, на 1 байт больше отвергается ДО сети (soap_request_limit, not_sent, ноль POST метода) с названием предела; ссылка жива; значение запроса (фото) в ошибке не названо', async () => {
  const photo = Buffer.alloc(100 * 1024, 0x5a).toString('base64');
  for (const [name, args] of [['SetPersonPhoto', { photoByteArray: photo }], ['SavePerson', { person: { $type: 'PersonWithPhoto', ID: G(1), ORG_ID: G(2), PHOTO: photo } }]] as const) {
    const base = await prepare(name, { replies: [consumerReply(name)] });
    await base.call(args);
    const size = base.request().body.length;
    assert.ok(size >= 1024);
    const exact = await prepare(name, { budgets: { 'max-soap-request': size }, replies: [consumerReply(name)] });
    assert.equal((await exact.call(args)).isError, undefined, `${name}: ровно в пределе`);
    const over = await prepare(name, { budgets: { 'max-soap-request': size - 1 }, replies: [consumerReply(name)] });
    const frame = await over.call(args);
    assert.deepEqual([frame.isError, errorOf(frame)!.code, errorOf(frame)!.outcome, errorOf(frame)!.limit!.name, errorOf(frame)!.limit!.max, over.sent(), over.alive()], [true, 'soap_request_limit', 'not_sent', 'max-soap-request', size - 1, 0, true], name);
    assert.ok(!JSON.stringify(frame).includes(photo.slice(0, 64)), `${name}: фото в ошибке не названо`);
  }
});

test('(технические пределы MCP, а не SDK): массив SetPersonExtraFieldValues — 19 998 значений (≈ 2,3 МБ) уходит одним запросом без дробления; 19 999 превышает --xml-max-nodes (100 000 узлов запроса, по пять на элемент) — xml_nodes_limit до сети, not_sent, ноль POST, ссылка жива; 40 000 — недопустимый вход (бюджет шагов проверки равен --max-input-bytes), ноль POST', async () => {
  const many = (count: number) => Array.from({ length: count }, (_, i) => ({ TEMPLATE_ID: G(i), VALUE: { lexical: 'x' } }));
  const run = async (count: number) => { const p = await prepare('SetPersonExtraFieldValues', { replies: [consumerReply('SetPersonExtraFieldValues')] }); const frame = await p.call({ values: many(count) }); return { p, frame }; };
  const fits = await run(19_998);
  assert.deepEqual([fits.frame.isError, fits.p.sent(), fits.p.request().body.length < 4_194_304], [undefined, 1, true]);
  const nodes = await run(19_999);
  assert.deepEqual([errorOf(nodes.frame)!.code, errorOf(nodes.frame)!.outcome, errorOf(nodes.frame)!.limit!.name, errorOf(nodes.frame)!.limit!.max, nodes.p.sent(), nodes.p.alive()], ['xml_nodes_limit', 'not_sent', 'xml-max-nodes', 100_000, 0, true]);
  const huge = await run(40_000);
  assert.deepEqual([errorOf(huge.frame)!.code, errorOf(huge.frame)!.outcome, huge.p.sent(), huge.p.alive()], ['invalid_arguments', 'not_sent', 0, true]);
});
