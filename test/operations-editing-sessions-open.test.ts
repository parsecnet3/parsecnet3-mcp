// Открыватели OpenPersonEditingSession и OpenOrgUnitEditingSession (S2, resource_open) на настоящих модулях ядра с Post-двойником и НАСТОЯЩИМ операторским сеансом S0 (OpenSession): sessionRef
// выдаёт сам открыватель сеанса. Проверяется: проекция против WSDL обеих версий SOAP (точные тела, SOAPAction, порядок полей), схема входа и валидация, ссылка вместо ключа, цепочка исходов
// not_sent / rejected / unknown / executed_unreadable, карантин и ёмкость, дочерняя связь с родителем. Ожидаемые тела строятся независимо (expected-xml.ts). Службы нет: двойник.
import assert from 'node:assert/strict';
import test from 'node:test';
import type { AbsentReceiptBranch, Json, JsonObject, RefStore, SoapVersion, Warning } from '../contracts/kernel.d.mts';
import { fault, request } from './helpers/expected-xml.ts';
import { validateJson } from '../src/kernel/schema.ts';
import { assertKeyAbsent } from './helpers/leak-detect.ts';
import { EDIT_KEYS, KIND_LIST, KINDS, NIL_GUID, OBJECT_ID, OPS, REF_FORM, SKEYS, bodyAt, errorOf, openEditReply, outcomeOf, world, xmlReply } from './helpers/editing-sessions-kit.ts';
import type { RigReply } from './helpers/session-kit.ts';

const faultReply = (version: SoapVersion = '1.1') => ({ status: 500, body: fault({ version, text: 'SYNTH-FAULT-TEXT' }), contentType: version === '1.1' ? 'text/xml; charset=utf-8' : 'application/soap+xml; charset=utf-8' });
const whole = (frame: unknown) => JSON.stringify(frame);
const BUDGET = { maxIssues: 20, maxDepth: 64, maxSteps: 100_000 };
/** Данные результата открытия: `Result`, необязательное сообщение службы и (у успеха) ссылка редактирования под именем аргумента вида. */
type Receipt = { readonly Result: number; readonly ErrorMessage?: string };
type Mcp = { readonly outcome?: string; readonly warnings?: readonly Warning[] };
/**
 * Ветви выдачи, читаемые тестом по сценарию: `Opened` — успех (есть ссылка), `Refused` — отказ службы (ссылки нет); `mcp` — исход и предупреждения.
 * `as Opened`/`as Refused` в файле: какая ветвь, определяет сценарий; `warnings!`: предупреждение тест ожидает (иначе TypeError, как и раньше).
 * `errorOf(...)!`: сценарий ожидает отказ (ветвь Failure); без него было бы то же TypeError.
 */
type Opened = { readonly data: { readonly Result: number; readonly ErrorMessage?: string; readonly personEditRef: string; readonly orgUnitEditRef: string }; readonly mcp: Mcp };
type Refused = { readonly data: Receipt; readonly mcp: Mcp };
/** Операторский сеанс из ответа OpenSession: ссылка в `Value.sessionRef`. */
type OpenedSession = { readonly data: { readonly Value: { readonly sessionRef: string } } };
/** Сценарий неизвестного исхода: подпись, ответ макета (`null` — обрыв), ожидаемые код ошибки и исход. */
type Unknown = readonly [label: string, reply: RigReply | null, expected: readonly [code: string | undefined, outcome: string]];
/** Форма публичной схемы выхода, которую читает и мутирует проверка различения. */
type OutputSchema = { $defs: { Present: { oneOf: { properties: { data: { $ref: string } } }[] } } & Record<string, { properties: Record<string, Json> }> };

for (const def of KIND_LIST) {
  const op = OPS[def.open];

  for (const version of ['1.1', '1.2'] as const) {
    test(`${def.open}, SOAP ${version}: повреждённый Value с «1» не скрывает Result=-1; ссылка родителя жива, резерв открыт для повтора`, async () => {
      for (const [value, message, keep] of [
        ['<Value>1</Value>', 'отказ на шаге 1', true],
        ['<Value><SessionID>1</SessionID></Value>', `ключ ${SKEYS.session}`, false],
        ['<Value><SessionID>1</SessionID></Value>', 'обычный отказ', true],
      ] as const) {
        const raw = `<Result>-1</Result><ErrorMessage>${message}</ErrorMessage>${value}`;
        const w = await world({ version, budgets: { 'max-refs': 2 }, replies: [openEditReply(def.open, { version, raw }), openEditReply(def.open, { version })] });
        const frame = await w.open(def);
        const { data, mcp } = frame.structuredContent as Refused;
        assert.deepEqual([frame.isError, mcp?.outcome, data, w.kit.calls.length], [true, 'rejected', { Result: -1, ...(keep ? { ErrorMessage: message } : {}) }, 2], value);
        assert.deepEqual(mcp.warnings!.map((w) => w.code), ['service_result_omitted', ...(keep ? [] : ['service_message_omitted'])]);
        assert.deepEqual(JSON.parse(frame.content[0].text), frame.structuredContent);
        assert.doesNotThrow(() => w.kit.refs.resolve(w.sessionRef, 'session'), 'ссылка родителя жива');
        assert.equal((await w.open(def)).isError, undefined, 'место освобождено: ручной повтор проходит');
        assert.equal(w.kit.calls.length, 3);
      }
    });

    test(`${def.open}, SOAP ${version}: точное тело — sessionID (ключ НАСТОЯЩЕГО сеанса, подставлен ядром) и ${def.idArg} в порядке WSDL; SOAPAction и Content-Type; один POST метода; регистр и нулевой GUID сохраняются`, async () => {
      for (const id of [OBJECT_ID, OBJECT_ID.toLowerCase(), NIL_GUID]) {
        const w = await world({ version, replies: [openEditReply(def.open, { version })] });
        const frame = await w.open(def, { [def.idArg]: id });
        assert.equal(frame.isError, undefined, `${def.open} ${id}`);
        assert.equal(w.kit.calls.length, 2, 'OpenSession + один POST метода, внутреннего цикла нет');
        assert.equal(bodyAt(w.kit, 1), request({ version, method: def.open, fields: [['sessionID', SKEYS.session], [def.idArg, id]] }), `${def.open} ${id}`);
        const { contentType, soapAction } = w.kit.calls[1]!.request;   // `!`: POST метода принят (проверено выше)
        const action = `http://parsec.ru/Parsec3IntergationService/${def.open}`;
        if (version === '1.1') assert.deepEqual([contentType.split(';')[0], soapAction], ['text/xml', `"${action}"`]);
        else assert.deepEqual([contentType.split(';')[0], contentType.includes(`action="${action}"`), soapAction ?? null], ['application/soap+xml', true, null]);
      }
    });
  }

  test(`${def.open}: схема входа — sessionRef и ${def.idArg} обязательны, additionalProperties=false; публичные свойства не содержат sessionID, userName, password и ключа; описание ≤400 кодовых точек, аннотации resource_open`, () => {
    // `as`: у схемы входа есть `properties` (запись) и `required` (список имён).
    assert.deepEqual(Object.keys(op.inputSchema.properties as JsonObject).sort(), [def.idArg, 'sessionRef'].sort());
    assert.deepEqual([...(op.inputSchema.required as readonly string[])].sort(), [def.idArg, 'sessionRef'].sort());
    assert.equal(op.inputSchema.additionalProperties, false);
    assert.ok([...op.description].length <= 400 && op.description.includes(def.refArg));
    assert.deepEqual([op.sessionClass, op.effect, op.risk, op.domain, [...op.data], op.changesData, op.resultPolicy, op.paging, [...op.internalDeps]], ['S2', 'resource_open', 'write', def.domain, ['editing-session'], false, 'baseResult', 'none', []]);
    assert.deepEqual(op.annotations, { title: op.title, readOnlyHint: false, idempotentHint: false, destructiveHint: false, openWorldHint: true });
    assert.deepEqual(op.lifecycle, { action: 'open', kind: def.kind, receiptPath: '/Value' });
    assert.deepEqual(op.projection.replace, [{ from: '/Value', to: `/${def.refArg}` }]);
    assert.ok(op.projection.omit.some((rule) => rule.path === '/Value'), 'ключ службы опускается из публичной схемы ответа');
  });

  // Публичная схема выхода проверяется ВАЛИДАТОРОМ: корректный результат принимается, тот же результат с data.Value отвергается (в корне схемы properties.data нет — результат лежит в достижимых через $ref определениях).
  test(`${def.open}: валидатор публичной схемы выхода: корректный успех и отказ принимаются, те же результаты с data.Value отвергаются; контроль — в копии достижимого определения с добавленным Value валидатор Value принимает (проверка различает)`, () => {
    const ref = `${def.prefix}_AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA`;
    const success = { operation: def.open, data: { Result: 0, [def.refArg]: ref }, mcp: {} };
    const refusal = { operation: def.open, data: { Result: -1, ErrorMessage: 'нет' }, mcp: { outcome: 'rejected' } };
    const withValue = (payload: { readonly data: JsonObject }) => ({ ...payload, data: { ...payload.data, Value: EDIT_KEYS.first } });
    assert.deepEqual(validateJson(op.outputSchema, success, BUDGET), [], 'успех принимается');
    assert.deepEqual(validateJson(op.outputSchema, refusal, BUDGET), [], 'отказ принимается');
    assert.notDeepEqual(validateJson(op.outputSchema, withValue(success), BUDGET), [], 'успех с data.Value отвергается');
    assert.notDeepEqual(validateJson(op.outputSchema, withValue(refusal), BUDGET), [], 'отказ с data.Value отвергается');
    assert.notDeepEqual(validateJson(op.outputSchema, { ...success, data: { Result: 0 } }, BUDGET), [], 'успех без ссылки отвергается');
    // контроль: мутация копии — Value добавлено в определения, достижимые из Present
    const mutated = structuredClone(op.outputSchema) as OutputSchema;   // `as`: форма схемы известна из генерации (ветви Present ссылаются на определения data)
    const reachable = new Set(mutated.$defs.Present.oneOf.map((branch) => branch.properties.data.$ref.split('/').at(-1)!));   // `!`: `$ref` содержит путь с `/`
    assert.equal(reachable.size, 2, 'у успеха и отказа свои определения data');
    for (const name of reachable) mutated.$defs[name]!.properties.Value = { type: 'string' };   // `!`: имя взято из ссылок ветвей, определение есть
    assert.deepEqual(validateJson(mutated, withValue(success), BUDGET), [], 'в мутированной копии Value принимается — значит, проверка выше различает');
    assert.deepEqual(validateJson(mutated, withValue(refusal), BUDGET), []);
    assert.ok(!JSON.stringify(op.outputSchema).includes('"Value":{"type":"string","pattern"') || !reachable.has('GuidResult'), 'опубликованное определение с Value (GuidResult) недостижимо из результатов');
  });

  test(`${def.open}: без sessionRef (в том числе при --internal-session=allow), с ключом sessionID, с неверными ${def.idArg} (пусто, не GUID, фигурные скобки, пробелы, число, null), лишними ключами — invalid_arguments с исходом not_sent, ноль POST метода, значения не отражаются`, async () => {
    const w = await world({ internalSession: 'allow', replies: [openEditReply(def.open)] });
    const before = w.kit.calls.length;
    const cases: readonly JsonObject[] = [
      { [def.idArg]: OBJECT_ID }, { sessionRef: w.sessionRef }, {}, { sessionRef: w.sessionRef, [def.idArg]: '' }, { sessionRef: w.sessionRef, [def.idArg]: 'SYNTH-ATTACKER-NOT-GUID' },
      { sessionRef: w.sessionRef, [def.idArg]: `{${OBJECT_ID}}` }, { sessionRef: w.sessionRef, [def.idArg]: ` ${OBJECT_ID}` }, { sessionRef: w.sessionRef, [def.idArg]: 7 }, { sessionRef: w.sessionRef, [def.idArg]: null },
      { sessionRef: w.sessionRef, [def.idArg]: OBJECT_ID, sessionID: SKEYS.session }, { sessionRef: w.sessionRef, [def.idArg]: OBJECT_ID, [def.wireKey]: EDIT_KEYS.first }, { sessionRef: w.sessionRef, [def.idArg]: OBJECT_ID, userName: 'SYNTH-ATTACKER-NAME' },
      { sessionRef: 7, [def.idArg]: OBJECT_ID }, { sessionRef: null, [def.idArg]: OBJECT_ID }];
    for (const args of cases) {
      const frame = await w.kit.run(op, args);
      assert.deepEqual([frame.isError, errorOf(frame)!.code, errorOf(frame)!.outcome], [true, 'invalid_arguments', 'not_sent'], JSON.stringify(args));
      assert.ok(!whole(frame).includes('SYNTH-ATTACKER'), 'значение аргумента не отражается');
    }
    assert.equal(w.kit.calls.length, before, 'ни одного POST: даже при --internal-session=allow внутренний цикл S2 невозможен');
  });

  test(`${def.open}: ссылка сеанса — чужая, неизвестная, другого вида (${def.prefix}_…, rpt_…), закрытая — ref_invalid (not_sent, resolve), истёкшая локально — ref_expired; ноль POST метода`, async () => {
    const w = await world({ replies: [openEditReply(def.open)] });
    const edit = await w.editRef(def);
    const calls = w.kit.calls.length;
    for (const ref of ['ses_неизвестная', 'ses_AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA', edit, 'rpt_AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA']) {
      const frame = await w.kit.run(op, { sessionRef: ref, [def.idArg]: OBJECT_ID });
      assert.deepEqual([errorOf(frame)!.code, errorOf(frame)!.outcome, errorOf(frame)!.phase], ['ref_invalid', 'not_sent', 'resolve'], String(ref).slice(0, 8));
    }
    assert.equal(w.kit.calls.length, calls);
    w.kit.clock.advance(w.kit.budgets['ref-ttl'] * 1000 + 1);
    const expired = await w.kit.run(op, { sessionRef: w.sessionRef, [def.idArg]: OBJECT_ID });
    assert.deepEqual([errorOf(expired)!.code, errorOf(expired)!.outcome], ['ref_expired', 'not_sent']);
    assert.equal(w.kit.calls.length, calls, 'просроченный родитель — без POST');
  });

  test(`${def.open}: успех — data = Result, ${def.refArg} (непрозрачный ${def.prefix}_…) вместо Value; ключа службы нет ни в одной форме GUID; content — полная копия structuredContent; вывод валиден по публичной схеме; две открытия — две разные ссылки, по POST на каждое`, async () => {
    const w = await world({ replies: [openEditReply(def.open, { value: EDIT_KEYS.first }), openEditReply(def.open, { value: EDIT_KEYS.second })] });
    const first = await w.open(def), second = await w.open(def);
    for (const [frame, key] of [[first, EDIT_KEYS.first], [second, EDIT_KEYS.second]] as const) {
      assert.equal(frame.isError, undefined);
      const { data, mcp } = frame.structuredContent as Opened;
      assert.deepEqual(Object.keys(data).sort(), ['Result', def.refArg].sort());
      assert.equal(data.Result, 0);
      assert.match(data[def.refArg], REF_FORM(def.prefix));
      assert.equal('Value' in data, false);
      assert.equal(mcp.warnings, undefined);
      assert.equal(frame.content[0].text, JSON.stringify(frame.structuredContent));
      assertKeyAbsent(whole(frame), 'выдача', key);
      assertKeyAbsent(whole(frame), 'выдача: ключ сеанса', SKEYS.session);
      assert.deepEqual(validateJson(op.outputSchema, frame.structuredContent, BUDGET), [], 'вывод валиден по схеме');
    }
    assert.notEqual((first.structuredContent as Opened).data[def.refArg], (second.structuredContent as Opened).data[def.refArg]);
    assert.equal(w.kit.calls.length, 3);
    // ссылка — дочерняя настоящего сеанса, нужного вида; ключ службы подставляется ядром по ссылке
    for (const [frame, key] of [[first, EDIT_KEYS.first], [second, EDIT_KEYS.second]] as const) {
      const lease = w.kit.refs.resolve((frame.structuredContent as Opened).data[def.refArg], def.kind);
      assert.equal(w.kit.refs.keyForWire(lease), key);
      assert.throws(() => w.kit.refs.resolve((frame.structuredContent as Opened).data[def.refArg], 'session'), { code: 'ref_invalid' }, 'чужой вид ссылки не принимается');
    }
  });

  test(`${def.open}: Result=0 с ErrorMessage — сообщение сохраняется как данные; если оно содержит ключ редактирования — опускается (service_message_omitted), ссылка выдаётся, ключа нет`, async () => {
    const plain = await world({ replies: [openEditReply(def.open, { message: 'сообщение службы' })] });
    const ok = await plain.open(def);
    assert.deepEqual([ok.isError, (ok.structuredContent as Opened).data.ErrorMessage, (ok.structuredContent as Opened).data.Result], [undefined, 'сообщение службы', 0]);
    const leaky = await world({ replies: [openEditReply(def.open, { message: `ключ ${EDIT_KEYS.first.toUpperCase()} внутри` })] });
    const frame = await leaky.open(def);
    assert.equal(frame.isError, undefined);
    assert.ok((frame.structuredContent as Opened).mcp.warnings!.some((warning) => warning.code === 'service_message_omitted'));
    assert.equal('ErrorMessage' in (frame.structuredContent as Opened).data, false);
    assertKeyAbsent(whole(frame), 'эхо ключа в ErrorMessage', EDIT_KEYS.first);
  });

  test(`${def.open}: отказ службы (Result=-1, 7, отказ с Value и с эхом ключа в ErrorMessage) — rejected, точные Result и ErrorMessage, ссылки нет, ключ из Value опущен (service_key_omitted), ёмкость освобождена (отказ ≠ карантин), по одному POST`, async () => {
    const w = await world({ budgets: { 'max-refs': 2 }, replies: [openEditReply(def.open, { result: -1, message: 'нет доступа', value: NIL_GUID }), openEditReply(def.open, { result: 7, message: 'код 7', value: EDIT_KEYS.second }),
      openEditReply(def.open, { result: -1, message: `эхо ${EDIT_KEYS.third}`, value: EDIT_KEYS.third }), openEditReply(def.open, { value: EDIT_KEYS.first })] });
    const scenarios = [[-1, 'нет доступа', true], [7, 'код 7', true], [-1, undefined, true]] as const;
    for (const [index, [code, message, withKey]] of scenarios.entries()) {
      const frame = await w.open(def);
      const { data, mcp } = frame.structuredContent as Refused;
      assert.deepEqual([frame.isError, mcp.outcome, data.Result, data.ErrorMessage, 'error' in frame.structuredContent, def.refArg in data, 'Value' in data], [true, 'rejected', code, message, false, false, false], `сценарий ${index}`);
      assert.equal(mcp.warnings?.some((warning) => warning.code === 'service_key_omitted') ?? false, withKey, `сценарий ${index}: предупреждение об опущенном ключе`);
      assert.equal(w.kit.calls.length, 2 + index, 'по одному POST на вызов, повторов нет');
      for (const key of Object.values(EDIT_KEYS)) assertKeyAbsent(whole(frame), `отказ ${index}`, key);
    }
    const ok = await w.open(def);
    assert.equal(ok.isError, undefined, 'после трёх отказов место есть (max-refs=2: сеанс и один редактор): резерв отказа освобождён');
  });

  test(`${def.open}: отказ службы без обязательного Value — rejected с точным кодом и сообщением, service_result_omitted; ссылки нет, ёмкость освобождена`, async () => {
    const w = await world({ budgets: { 'max-refs': 2 }, replies: [openEditReply(def.open, { result: -1, message: 'нет', value: null }), openEditReply(def.open)] });
    const frame = await w.open(def);
    const { data, mcp } = frame.structuredContent as Refused;
    assert.deepEqual([frame.isError, data, mcp.outcome, mcp.warnings!.map((w) => w.code), w.kit.calls.length], [true, { Result: -1, ErrorMessage: 'нет' }, 'rejected', ['service_result_omitted'], 2]);
    assert.equal((await w.open(def)).isError, undefined, 'место освобождено: следующее открытие проходит');
  });

  test(`${def.open}: неизвестный исход — Fault, HTTP 503, обрыв, пропуск результата, нечисловой Result, xsi:nil — ссылки нет, повторов нет (один POST), ключ и текст Fault не выдаются; карантин занимает место: ref_capacity до сети (not_sent), локальным сроком не снимается`, async () => {
    const wrongType = xmlReply(def.open, `<${def.open}Result><Result>abc</Result></${def.open}Result>`);
    const nil = xmlReply(def.open, `<${def.open}Result xmlns:i="http://www.w3.org/2001/XMLSchema-instance" i:nil="true"/>`);
    const scenarios: readonly Unknown[] = [
      ['Fault', faultReply(), ['soap_fault', 'unknown']], ['HTTP 503', { status: 503, body: 'недоступно', contentType: 'text/plain' }, ['http_status', 'unknown']], ['обрыв', null, ['transport_failed', 'unknown']],
      ['пропуск результата', xmlReply(def.open, ''), [undefined, 'unknown']], ['Result не число', wrongType, ['bad_receipt', 'unknown']], ['xsi:nil на не-nillable результате', nil, ['bad_receipt', 'unknown']],
    ];
    for (const [label, reply, [code, outcome]] of scenarios) {
      const w = await world({ budgets: { 'max-refs': 2 }, replies: reply === null ? [] : [reply] });
      const frame = await w.open(def);
      assert.equal(frame.isError, true, label);
      assert.deepEqual([errorOf(frame)?.code, outcomeOf(frame)], [code, outcome], label);
      assert.equal(w.kit.calls.length, 2, `${label}: один POST метода, повтора нет`);
      assert.ok(!whole(frame).includes('SYNTH-FAULT-TEXT') && !whole(frame).includes(def.refArg), `${label}: текста Fault и ссылки нет`);
      const next = await w.open(def);
      assert.deepEqual([errorOf(next)!.code, errorOf(next)!.outcome, errorOf(next)!.phase, w.kit.calls.length], ['ref_capacity', 'not_sent', 'resolve', 2], `${label}: карантин занимает место, второй вызов не доходит до сети`);
      w.kit.clock.advance(1000);
      assert.equal(errorOf(await w.open(def))!.code, 'ref_capacity', `${label}: карантин не снимается`);
    }
  });

  // Карантин переживает истечение родителя (абсолютный локальный срок): max-refs=2 → повреждённая квитанция → время TTL+1 (родитель истёк и сметён) → НОВЫЙ OpenSession → повтор открытия редактора — ref_capacity без POST.
  test(`${def.open}: карантин не снимается истечением родителя: при max-refs=2 после повреждённой квитанции, TTL+1 и нового OpenSession повторное открытие редактора — ref_capacity (not_sent) без POST (счётчик POST); на втором сеансе место занято карантином первого`, async () => {
    const { openReply } = await import('./helpers/session-kit.ts');
    const w = await world({ budgets: { 'max-refs': 2 }, replies: [openEditReply(def.open, { raw: '<Result>abc</Result>' }), openReply({ key: SKEYS.second }), openEditReply(def.open, { value: EDIT_KEYS.second })] });
    const damaged = await w.open(def);
    assert.deepEqual([errorOf(damaged)!.code, errorOf(damaged)!.outcome], ['bad_receipt', 'unknown'], 'повреждённая квитанция — карантин');
    w.kit.clock.advance(w.kit.budgets['ref-ttl'] * 1000 + 1);
    const parentGone = await w.open(def);
    assert.equal(errorOf(parentGone)!.code, 'ref_expired', 'родитель истёк: закрыть его через MCP уже нельзя');
    const second = await w.kit.run(OPS.openSession, {});
    assert.equal(second.isError, undefined, 'новый сеанс открыт: место под него есть (старый родитель сметён)');
    const calls = w.kit.calls.length;
    const retry = await w.kit.run(OPS[def.open], { sessionRef: (second.structuredContent as OpenedSession).data.Value.sessionRef, [def.idArg]: OBJECT_ID });
    assert.deepEqual([errorOf(retry)!.code, errorOf(retry)!.outcome, errorOf(retry)!.phase, w.kit.calls.length], ['ref_capacity', 'not_sent', 'resolve', calls], 'карантин первого сеанса занимает место: POST нет');
    assert.deepEqual([errorOf(retry)!.limit?.name, errorOf(retry)!.limit?.max], ['max-refs', 2]);
  });

  test(`${def.open}: пропуск результата — unknown с предупреждением receipt_absent и dataState absent, данных нет`, async () => {
    const w = await world({ replies: [xmlReply(def.open, '')] });
    const frame = await w.open(def);
    assert.deepEqual([frame.isError, (frame.structuredContent as AbsentReceiptBranch).mcp.outcome, (frame.structuredContent as AbsentReceiptBranch).mcp.dataState, 'data' in frame.structuredContent, (frame.structuredContent as AbsentReceiptBranch).mcp.warnings.map((warning) => warning.code)], [true, 'unknown', 'absent', false, ['receipt_absent']]);
  });

  test(`${def.open}: Result=0, но ключ непригоден или ответ нечитаем (нет Value, не GUID, два Value, nil, лишнее поле) — executed_unreadable (не rejected, не успех), ссылки нет, один POST, место в карантине; ключ с пробелом/скобками не принимается`, async () => {
    const result = (inner: string) => xmlReply(def.open, `<${def.open}Result><Result>0</Result>${inner}</${def.open}Result>`);
    const nilValue = result('<Value xmlns:i="http://www.w3.org/2001/XMLSchema-instance" i:nil="true"/>');
    const bad: readonly (readonly [string, RigReply])[] = [['нет Value', result('')], ['Value не GUID', result('<Value>не-guid</Value>')], ['два Value', result(`<Value>${EDIT_KEYS.first}</Value><Value>${EDIT_KEYS.second}</Value>`)], ['nil Value', nilValue],
      ['лишнее поле', result(`<Value>${EDIT_KEYS.first}</Value><ЛИШНЕЕ>1</ЛИШНЕЕ>`)], ['Value пустой', result('<Value></Value>')]];
    for (const [label, reply] of bad) {
      const w = await world({ budgets: { 'max-refs': 2 }, replies: [reply] });
      const frame = await w.open(def);
      assert.deepEqual([frame.isError, outcomeOf(frame), errorOf(frame)!.phase, w.kit.calls.length], [true, 'executed_unreadable', 'method', 2], label);
      assertKeyAbsent(whole(frame), label, EDIT_KEYS.first);
      assert.ok(!whole(frame).includes(def.refArg), `${label}: ссылки нет`);
      assert.equal(errorOf(await w.open(def))!.code, 'ref_capacity', `${label}: место занято карантином`);
      assert.equal(w.kit.calls.length, 2, `${label}: второго POST нет`);
    }
  });

  test(`${def.open}: эхо ключа в служебном сообщении — ключ редактирования и ключ СЕАНСА в ErrorMessage (любой регистр) опускаются вместе с сообщением (service_message_omitted); вывод ссылки не страдает, ключей нет нигде`, async () => {
    for (const key of [EDIT_KEYS.first, SKEYS.session]) {
      for (const text of [key, key.toUpperCase(), `фраза ${key} внутри`]) {
        const w = await world({ replies: [openEditReply(def.open, { message: text, value: EDIT_KEYS.first })] });
        const frame = await w.open(def);
        assert.equal(frame.isError, undefined, text);
        assert.ok((frame.structuredContent as Opened).mcp.warnings!.some((warning) => warning.code === 'service_message_omitted'), text);
        assertKeyAbsent(whole(frame), 'эхо ключа', key);
        assertKeyAbsent(whole(frame), 'эхо ключа: ключ редактирования', EDIT_KEYS.first);
      }
    }
  });

  // Справочник описывает ФАКТИЧЕСКИЕ границы режимов защиты имени и пароля оператора; тест закрепляет описанное поведение (пароль — синтетический).
  test(`${def.open}: имя и пароль оператора в ErrorMessage: exact опускает только поле, совпадающее целиком (пароль внутри фразы выдаётся), substring — любое вхождение, off — не проверяет, "service-messages": "hide" удаляет сообщение без предупреждения; справочник говорит именно это`, async () => {
    const { CREDENTIALS } = await import('./helpers/integ-samples.ts');
    const whole_ = CREDENTIALS.password, phrase = `пароль ${CREDENTIALS.password} внутри`, name = `оператор ${CREDENTIALS.username}`;
    const run = async (mode: 'exact' | 'substring' | 'off', serviceMessages: 'show' | 'hide', message: string) => (await (await world({ credentialReflection: mode, serviceMessages, replies: [openEditReply(def.open, { message })] })).open(def)).structuredContent as Opened;
    const kept = (body: Opened, message: string) => body.data.ErrorMessage === message && body.mcp.warnings === undefined;
    const omitted = (body: Opened) => !('ErrorMessage' in body.data) && body.mcp.warnings!.some((warning) => warning.code === 'service_message_omitted');
    assert.ok(omitted(await run('exact', 'show', whole_)) && kept(await run('exact', 'show', phrase), phrase) && kept(await run('exact', 'show', name), name), 'exact: только совпадение целиком');
    assert.ok(omitted(await run('substring', 'show', whole_)) && omitted(await run('substring', 'show', phrase)) && omitted(await run('substring', 'show', name)), 'substring: любое вхождение');
    assert.ok(kept(await run('off', 'show', whole_), whole_) && kept(await run('off', 'show', phrase), phrase), 'off: не проверяет');
    for (const mode of ['exact', 'substring', 'off'] as const) for (const message of [whole_, phrase]) { const body = await run(mode, 'hide', message); assert.ok(!('ErrorMessage' in body.data) && body.mcp.warnings === undefined, `hide/${mode}: сообщения нет, предупреждения нет`); }
  });

  // Фактические исходы совпадения GUID; запрет совпадающих GUID не вводится.
  test(`${def.open}: Value, равный ключу РОДИТЕЛЬСКОГО сеанса, не отвергается (успех и ссылка, ключа в выдаче нет); повреждённая квитанция с одним распознанным GUID — executed_unreadable без ссылки, но ключ занесён в набор защиты (эхо в следующем ответе опускается); справочник описывает именно это`, async () => {
    const same = await world({ replies: [openEditReply(def.open, { value: SKEYS.session })] });
    const ok = await same.open(def);
    assert.equal(ok.isError, undefined);
    assert.match((ok.structuredContent as Opened).data[def.refArg], REF_FORM(def.prefix));
    assertKeyAbsent(whole(ok), 'выдача', SKEYS.session);
    const corrupt = xmlReply(def.open, `<${def.open}Result><Result>0</Result><Value>${EDIT_KEYS.first}</Value><Лишнее>1</Лишнее></${def.open}Result>`);
    const w = await world({ replies: [corrupt, openEditReply(def.open, { value: EDIT_KEYS.second, message: `эхо ${EDIT_KEYS.first}` })] });
    const bad = await w.open(def);
    assert.deepEqual([bad.isError, errorOf(bad)!.code, outcomeOf(bad)], [true, 'xml_invalid', 'executed_unreadable']);
    assert.ok(!whole(bad).includes(def.refArg));
    const echo = await w.open(def);
    assert.ok((echo.structuredContent as Opened).mcp.warnings!.some((warning) => warning.code === 'service_message_omitted') && !('ErrorMessage' in (echo.structuredContent as Opened).data), 'ключ повреждённой квитанции защищён');
  });

  test(`${def.open}: ёмкость — при --max-refs, равном занятым местам (сеанс, редактор), следующее открытие — ref_capacity ДО отправки (not_sent, resolve), ноль POST метода`, async () => {
    const w = await world({ budgets: { 'max-refs': 2 }, replies: [openEditReply(def.open)] });
    const edit = await w.editRef(def);
    const calls = w.kit.calls.length;
    const full = await w.open(def);
    assert.deepEqual([errorOf(full)!.code, errorOf(full)!.outcome, errorOf(full)!.phase, w.kit.calls.length], ['ref_capacity', 'not_sent', 'resolve', calls]);
    assert.deepEqual([errorOf(full)!.limit?.name, errorOf(full)!.limit?.max], ['max-refs', 2]);
    assert.ok(edit.startsWith(`${def.prefix}_`));
  });

  // Сообщение ~2800 ASCII-символов НИЖЕ предела служебного текста (4096 Б), поэтому исчезает только из-за нехватки КАДРА: при кадре 4096 Б опускается, при кадре 1 000 000 Б выдаётся целиком.
  test(`${def.open}: ErrorMessage (2800 ASCII-символов, ниже предела служебного текста 4096 Б) не помещается в кадр 4096 Б и опускается (service_message_omitted), а в кадре 1 000 000 Б выдаётся целиком: при Result=0 ссылка выдаётся в обоих случаях, при Result≠0 исход rejected и Result сохраняются`, async () => {
    const message = 'm'.repeat(2800);
    assert.ok(Buffer.byteLength(message) < 4096, 'сообщение не превышает предел служебного текста');
    const open = async (frameBytes: number, result: number) => (await (await world({ frameBytes, replies: [openEditReply(def.open, { message, ...(result === 0 ? {} : { result, value: NIL_GUID }) })] })).open(def));
    const small = await open(4096, 0), large = await open(1_000_000, 0);
    assert.equal(small.isError, undefined);
    assert.equal(typeof (small.structuredContent as Opened).data[def.refArg], 'string');
    assert.ok((small.structuredContent as Opened).mcp.warnings!.some((warning) => warning.code === 'service_message_omitted') && !('ErrorMessage' in (small.structuredContent as Opened).data), 'кадр 4096: сообщение опущено из-за кадра');
    assert.ok(Buffer.byteLength(JSON.stringify(small)) < 4096);
    assert.deepEqual([large.isError, (large.structuredContent as Opened).data.ErrorMessage, (large.structuredContent as Opened).mcp.warnings], [undefined, message, undefined], 'кадр 1 000 000: сообщение выдано целиком');
    const smallRefused = await open(4096, -1), largeRefused = await open(1_000_000, -1);
    assert.deepEqual([smallRefused.isError, (smallRefused.structuredContent as Refused).mcp.outcome, (smallRefused.structuredContent as Refused).data.Result, 'ErrorMessage' in (smallRefused.structuredContent as Refused).data], [true, 'rejected', -1, false]);
    assert.ok((smallRefused.structuredContent as Refused).mcp.warnings!.some((warning) => warning.code === 'service_message_omitted'));
    assert.deepEqual([largeRefused.isError, (largeRefused.structuredContent as Refused).mcp.outcome, (largeRefused.structuredContent as Refused).data.Result, (largeRefused.structuredContent as Refused).data.ErrorMessage], [true, 'rejected', -1, message]);
    const tooBig = await (await world({ frameBytes: 1_000_000, replies: [openEditReply(def.open, { message: 'я'.repeat(4096) })] })).open(def);
    assert.ok((tooBig.structuredContent as Opened).mcp.warnings!.some((warning) => warning.code === 'service_message_omitted') && !('ErrorMessage' in (tooBig.structuredContent as Opened).data), 'предел служебного текста (4096 Б, кириллица — 2 Б на знак) действует независимо от кадра');
  });

  test(`${def.open}: родитель истёк локально ЗА ВРЕМЯ запроса — служба открыла сеанс, но ссылка не публикуется: ref_expired в фазе deliver с исходом executed_unreadable (не rejected, не успех), ключ не выдаётся, место в карантине (ref_capacity), закрыть редактор через MCP нечем`, async () => {
    let post = 0;
    const w = await world({ budgets: { 'max-refs': 2 }, onPost: (clock) => { post += 1; if (post === 2) clock.advance(1800 * 1000 + 1); }, replies: [openEditReply(def.open), openEditReply(def.open)] });
    const frame = await w.open(def);
    assert.deepEqual([frame.isError, errorOf(frame)!.code, errorOf(frame)!.phase, errorOf(frame)!.outcome, w.kit.calls.length], [true, 'ref_expired', 'deliver', 'executed_unreadable', 2]);
    assertKeyAbsent(whole(frame), 'выдача', EDIT_KEYS.first);
    assert.ok(!whole(frame).includes(def.refArg));
  });

  test(`${def.open}: контракт ядра при закрытии родителя ЗА ВРЕМЯ запроса (недостижимо через MCP: допуск пускает один активный вызов) — исход не успех и не rejected: internal_error с исходом unknown, ключ не выдаётся; описание операции обещает executed_unreadable с карантином — расхождение зафиксировано`, async () => {
    let post = 0, handles!: { refs: RefStore; sessionRef: string };   // `!`: присваивается строкой ниже, после `world` и до `open`; хук onPost читает её только на втором POST
    const w = await world({ budgets: { 'max-refs': 3 }, onPost: () => { post += 1; if (post === 2) handles.refs.invalidate(handles.refs.resolve(handles.sessionRef, 'session'), 'confirmed_close'); }, replies: [openEditReply(def.open)] });
    handles = { refs: w.kit.refs, sessionRef: w.sessionRef };
    const frame = await w.open(def);
    assert.deepEqual([frame.isError, errorOf(frame)!.code, errorOf(frame)!.outcome, w.kit.calls.length], [true, 'internal_error', 'unknown', 2]);
    assertKeyAbsent(whole(frame), 'выдача', EDIT_KEYS.first);
    assert.ok(!whole(frame).includes(def.refArg));
  });

  test(`${def.open}: связь с родителем — подтверждённый CloseSession родителя инвалидирует выданную ссылку (ref_invalid без POST у закрывателя); неподтверждённое закрытие родителя (Fault) ссылку не инвалидирует`, async () => {
    const sessionClose = (await import('./helpers/session-kit.ts')).closeReply;
    const unconfirmed = await world({ replies: [openEditReply(def.open), faultReply(), sessionClose()] });
    const ref = await unconfirmed.editRef(def);
    const failedClose = await unconfirmed.kit.run(OPS.closeSession, { sessionRef: unconfirmed.sessionRef });
    assert.equal(errorOf(failedClose)!.outcome, 'unknown');
    assert.doesNotThrow(() => unconfirmed.kit.refs.resolve(ref, def.kind), 'неподтверждённое закрытие родителя ссылку сохраняет');
    const confirmed = await unconfirmed.kit.run(OPS.closeSession, { sessionRef: unconfirmed.sessionRef });
    assert.equal(confirmed.isError, undefined);
    const calls = unconfirmed.kit.calls.length;
    const after = await unconfirmed.close(def, ref);
    assert.deepEqual([errorOf(after)!.code, errorOf(after)!.outcome, unconfirmed.kit.calls.length], ['ref_invalid', 'not_sent', calls], 'после подтверждённого закрытия родителя ссылка недействительна, POST нет');
  });
}

test('каждое открытие выдаёт ссылку СВОЕГО вида — ped_ у субъекта, oed_ у подразделения; закрыватель чужого вида отвергает её до сети', async () => {
  const w = await world({ replies: [openEditReply(KINDS.person.open), openEditReply(KINDS.org.open, { value: EDIT_KEYS.second })] });
  const person = await w.editRef(KINDS.person), org = await w.editRef(KINDS.org);
  assert.match(person, /^ped_/);
  assert.match(org, /^oed_/);
  const calls = w.kit.calls.length;
  for (const [def, ref] of [[KINDS.person, org], [KINDS.org, person]] as const) {
    const frame = await w.close(def, ref);
    assert.deepEqual([errorOf(frame)!.code, errorOf(frame)!.outcome], ['ref_invalid', 'not_sent'], def.close);
  }
  assert.equal(w.kit.calls.length, calls);
});
