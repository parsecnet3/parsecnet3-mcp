// Регрессии исполнителя операций (operation-exec.ts) вокруг доказательства ключа сеанса: тип на узлах квитанции, известные ключи родителей, единая проверка окончательного варианта,
// опускание по пути, курсор и повтор энтропии, схема AbsentReceipt, бюджет снимка, текст в контейнерах квитанции, поколение курсора, вложенные массивы, полиморфный Value.
import assert from 'node:assert/strict';
import test from 'node:test';
import type { Failure, FrameContext, Fragment, HttpReply, Json, JsonObject, KernelError, LimitInfo, OpenInspection, Operation, OperationSpec, PageMeta, Pager, ToolResult, Warning, XmlNode } from '../contracts/kernel.d.mts';
import { createPager } from '../src/kernel/pagination.ts';
import { fakeFrame, frameBytesOf, monotonicClock, WORST_CASE_ID } from './helpers/contract-doubles.ts';
import { bindingFor, faultReply, KEYS, kernel, OPS, phases, publish, R, rig, SPECS, sc, sessionRefFor, xmlReply, CREDENTIALS } from './helpers/kernel-executor-kit.ts';
import type { RigConfig } from './helpers/kernel-executor-kit.ts';

const { typeLayer } = kernel;
type Rig = ReturnType<typeof rig>;
// `as` у `createPager(...)`: в тестах пагинатор читается только через first/next, результат — фрагмент страницы
type PagedResult = { readonly content: ToolResult['content']; readonly structuredContent: Fragment };
type TextFragment = Extract<Fragment, { readonly data: string }>;
type NamedRow = { readonly NAME: string };
type OutputDefs = Readonly<Record<string, JsonObject>>;
type PagedPager = { first(op: Operation, value: Json, meta: PageMeta, frame: FrameContext): PagedResult; next(op: Operation, cursor: string, frame: FrameContext): PagedResult };
// `as` у `OPS.OpenSession`: у открывателя `inspectOpen` есть (в `Operation` он необязателен)
type Opener = Operation & { readonly inspectOpen: (response: XmlNode) => OpenInspection };
const define = (spec: OperationSpec) => kernel.operation.defineOperation(spec);
const I = 'xmlns:i="http://www.w3.org/2001/XMLSchema-instance"';
const XS_DECL = 'xmlns:xs="http://www.w3.org/2001/XMLSchema"';
const GUID = KEYS.other;
const xmlBudget = { maxDepth: 64, maxNodes: 10_000 };
const nodeOf = (op: Operation, reply: HttpReply) => typeLayer.decodeSoap(bindingFor()(op), reply, xmlBudget) as XmlNode;   // `as`: ответ 200 — узел, не Fault
const receipt = (op: Operation, reply: HttpReply) => op.inspectReceipt(nodeOf(op, reply));
const err = (result: ToolResult) => { assert.equal(result.isError, true); return sc(result).error as Failure['error']; };   // `as`: при `isError` в выдаче есть `error`
const failShape = (result: ToolResult) => { const e = err(result); return [e.code, e.phase, e.outcome, e.closeState]; };
const explicit = (r: Rig, extra: Readonly<Record<string, unknown>>) => ({ sessionRef: sessionRefFor(r.store), ...extra });
const shape = (error: KernelError) => [error.code, error.phase, error.outcome, error.closeState];
const rejects = async (promise: Promise<unknown>): Promise<KernelError> => { try { await promise; } catch (error) { return error as KernelError; } throw new Error('ожидалось отклонение'); };
const pagesOf = (data: Json, warnings: readonly Warning[], frame: FrameContext, op: Operation, make: (maxBytes: number) => PagedPager) => { const big = make(1 << 30); let pages = 1; for (let c = big.first(op, data, { rootEncoding: 'items', warnings }, frame).structuredContent.mcp.page.cursor; c !== undefined; pages += 1) c = big.next(op, c, frame).structuredContent.mcp.page.cursor; return pages; };
const plan = (r: Rig, op: Operation, args: JsonObject) => r.engine.prepare(op, op.buildRequest(args), args);

// ───────── тип на узлах квитанции ─────────
test('тип квитанции: эффективный тип контейнера результата проверяется по объявлению WSDL: объявленный и совместимый производный допустимы; чужой, неизвестный и неразрешаемый — повреждённая квитанция', () => {
  const op = OPS.DeleteOrgUnit;
  const withType = (type: string) => xmlReply('DeleteOrgUnit', `<DeleteOrgUnitResult ${I} i:type="${type}"><Result>0</Result></DeleteOrgUnitResult>`);
  assert.equal(receipt(op, withType('BaseResult')), 'confirmed');
  assert.equal(receipt(op, withType('GuidResult')), 'confirmed', 'производный от BaseResult');
  assert.equal(receipt(op, withType('StringResult')), 'confirmed');
  for (const bad of ['Holiday', 'Session', 'Nope', 'x:Unresolvable', '']) assert.equal(receipt(op, withType(bad)), 'unknown', bad);
  assert.equal(receipt(op, xmlReply('DeleteOrgUnit', `<DeleteOrgUnitResult ${I} ${XS_DECL} i:type="xs:string"><Result>0</Result></DeleteOrgUnitResult>`)), 'unknown');
});

test('тип квитанции: SaveOrgUnitResult с несовместимым xsi:type — consume не срабатывает, ссылка редактирования остаётся; совместимый тип — consume срабатывает', async () => {
  for (const [type, consumed] of [['Holiday', false], ['Nope', false], ['BaseResult', true]] as [string, boolean][]) {   // `as`: строки — пары «тип, ожидается ли consume»
    const reply = xmlReply('SaveOrgUnit', `<SaveOrgUnitResult ${I} i:type="${type}"><Result>0</Result></SaveOrgUnitResult>`);
    const r = rig({ replies: [reply] });
    const parent = r.store.resolve(sessionRefFor(r.store), 'session');
    const edit = publish(r.store, 'orgUnitEdit', KEYS.edit, parent);
    const result = await r.call(OPS.SaveOrgUnit, { orgUnitEditRef: edit });
    if (consumed) assert.equal(result.isError, undefined, type);
    else assert.deepEqual(failShape(result), ['bad_receipt', 'method', 'unknown', 'not_attempted'], type);
    let alive = true;
    try { r.store.keyForWire(r.store.resolve(edit, 'orgUnitEdit')); } catch { alive = false; }
    assert.equal(alive, !consumed, type);
  }
});

test('тип квитанции: OpenSession.Value/контейнер/лист с несовместимым типом — доказательства ключа нет: внутренний вызов делает ОДИН запрос (open), без Close по недостоверному ключу', async () => {
  const roots = `<RootOrgUnitID>${KEYS.root}</RootOrgUnitID><RootTerritoryID>${KEYS.territory}</RootTerritoryID>`;
  const open = (valueAttr: string, resultAttr = '', keyAttr = '') => xmlReply('OpenSession', `<OpenSessionResult ${I} ${XS_DECL} ${resultAttr}><Result>0</Result><Value ${valueAttr}><SessionID ${keyAttr}>${KEYS.internal}</SessionID>${roots}</Value></OpenSessionResult>`);
  for (const [name, reply] of [['Value: чужой тип', open('i:type="Holiday"')], ['Value: неизвестный тип', open('i:type="Nope"')], ['контейнер результата: чужой тип', open('', 'i:type="Holiday"')],
    ['лист: чужой тип', open('', '', 'i:type="xs:string"')]] as [string, HttpReply][]) {   // `as`: строки — пары «имя, ответ»
    const inspected = (OPS.OpenSession as Opener).inspectOpen(nodeOf(OPS.OpenSession, reply));
    assert.equal(inspected.keyProof, null, name);
    const r = rig({ replies: [reply, R.base('DeleteOrgUnit'), R.close()] });
    const error = await rejects(plan(r, OPS.DeleteOrgUnit, { orgUnitID: GUID }).run());
    assert.deepEqual([shape(error), phases(r.calls)], [['bad_receipt', 'open', 'not_sent', 'not_attempted'], ['open']], name);
  }
  const good = (OPS.OpenSession as Opener).inspectOpen(nodeOf(OPS.OpenSession, open('i:type="Session"', 'i:type="SessionResult"')));
  assert.notEqual(good.keyProof, null, 'объявленный и производный типы допустимы');
  assert.equal(good.valueQuality, 'complete');
});

test('тип квитанции: неверный тип СОСЕДНЕГО поля не уничтожает корректное доказательство ключа (одна попытка Close)', async () => {
  const reply = xmlReply('OpenSession', `<OpenSessionResult><Result>0</Result><Value><SessionID>${KEYS.internal}</SessionID><RootOrgUnitID ${I} i:type="Nope">${KEYS.root}</RootOrgUnitID><RootTerritoryID>${KEYS.territory}</RootTerritoryID></Value></OpenSessionResult>`);
  const inspected = (OPS.OpenSession as Opener).inspectOpen(nodeOf(OPS.OpenSession, reply));
  assert.notEqual(inspected.keyProof, null);
  const r = rig({ replies: [reply, R.close()] });
  const error = await rejects(plan(r, OPS.DeleteOrgUnit, { orgUnitID: GUID }).run());
  assert.deepEqual([shape(error), phases(r.calls)], [['bad_receipt', 'open', 'not_sent', 'closed'], ['open', 'close']]);
});

test('тип квитанции: ContinueSession — валидный неизвестный код выдаётся как есть (outcome unknown), повреждённый код (атрибут, тип, nil, мусор) — bad_receipt', async () => {
  const run = async (inner: string) => { const r = rig({ replies: [xmlReply('ContinueSession', inner)] }); return r.call(OPS.ContinueSession, { sessionRef: sessionRefFor(r.store) }); };
  const clean = await run('<ContinueSessionResult> 7 </ContinueSessionResult>');
  assert.deepEqual([clean.isError, sc(clean).data, (sc(clean).mcp as { outcome: string }).outcome], [true, 7, 'unknown']);
  for (const bad of ['<ContinueSessionResult foo="1">7</ContinueSessionResult>', `<ContinueSessionResult ${I} ${XS_DECL} i:type="xs:string">7</ContinueSessionResult>`, `<ContinueSessionResult ${I} i:nil="true"/>`,
    '<ContinueSessionResult>7x</ContinueSessionResult>', '<ContinueSessionResult>2147483648</ContinueSessionResult>']) {
    assert.deepEqual(failShape(await run(bad)), ['bad_receipt', 'method', 'unknown', 'not_attempted'], bad);
  }
  assert.ok((faultReply as typeof faultReply | undefined) && SPECS && (define as typeof define | undefined) && CREDENTIALS && explicit);   // `as`: метка использования импортов: проверка истинности функций типами отвергается; на выполнение не влияет
});

// ───────── известные ключи родителей ─────────
test('известные ключи родителей: ключ родителя с истёкшим локальным сроком, пока его удерживает карантинный ребёнок, остаётся известным: при credential-reflection=off не проходит ни в ответ, ни в страницы', async () => {
  const setup = (replies: readonly HttpReply[], extra: RigConfig = {}) => {
    const r = rig({ replies, credentialReflection: 'off', maxRefs: 8, ...extra });
    const parent = sessionRefFor(r.store, KEYS.session);
    r.store.quarantine(r.store.prepare(r.store.reserve('report', r.store.resolve(parent, 'session')), KEYS.report));
    r.clock.advance(1_800_000);                                  // срок родителя истёк, карантинный ребёнок удерживает его
    return { r, live: sessionRefFor(r.store, KEYS.other) };
  };
  const direct = setup([R.holidays([`A ${KEYS.session.toUpperCase()}`])]);
  assert.equal(err(await direct.r.call(OPS.GetHolidays, { sessionRef: direct.live })).code, 'unsafe_output');
  const names = Array.from({ length: 30 }, (_, i) => (i === 29 ? `{${KEYS.session}}` : `Праздник ${i} длинное имя для страницы`));
  const paged = setup([R.holidays(names)], { frameBytes: 1600 });
  const result = await paged.r.call(OPS.GetHolidays, { sessionRef: paged.live });
  assert.deepEqual(failShape(result), ['unsafe_output', 'deliver', null, 'not_attempted']);
  assert.ok(!('data' in sc(result)) && !JSON.stringify(result).includes(KEYS.session));
  const safe = setup([R.holidays(['чужой текст'])]);
  assert.equal((await safe.r.call(OPS.GetHolidays, { sessionRef: safe.live })).isError, undefined);
});

test('известные ключи родителей: доказательства, известные до вызова, сохраняются для его проверки отражения, хотя вызов закрыл родителя; закрытые ключи в хранилище не остаются', async () => {
  const r = rig({ replies: [R.close()] });
  const session = sessionRefFor(r.store, KEYS.session);
  publish(r.store, 'report', KEYS.report, r.store.resolve(session, 'session'));
  const result = await plan(r, OPS.CloseSession, { sessionRef: session }).run();
  assert.equal(r.store.knownKeyProofs().length, 0, 'после подтверждённого закрытия хранилище ключей не держит');
  assert.throws(() => result.checkKeyReflection([], { x: KEYS.report }), (e: KernelError) => e.code === 'unsafe_output', 'ключ дочернего ресурса, инвалидированного этим вызовом');
  assert.throws(() => result.checkKeyReflection([], { x: KEYS.session }), (e: KernelError) => e.code === 'unsafe_output');
  assert.doesNotThrow(() => result.checkKeyReflection([], { x: 'другой текст' }));
});

// ───────── единая проверка окончательного варианта ─────────
test('проверка окончательного варианта: предупреждение операции, ставшее небезопасным после снятия ErrorMessage, не выдаётся: каждый окончательный вариант проходит проверку', async () => {
  const warnings = (data: JsonObject) => [{ code: 'info', message: typeof data.ErrorMessage === 'string' ? 'безопасно' : KEYS.session }];
  const op = define({ ...SPECS.DeleteOrgUnit, warnings });
  const reply = () => R.base('DeleteOrgUnit', -3, 'ж'.repeat(300));
  const probe = rig({ replies: [reply()] });
  const whole = await probe.call(op, explicit(probe, { orgUnitID: GUID }));
  assert.equal((sc(whole).mcp as { warnings: readonly [Warning, ...Warning[]] }).warnings[0].message, 'безопасно');   // `as`: в выдаче с предупреждением оно есть
  const tight = rig({ replies: [reply()], frameBytes: probe.frame.measure(whole).actual - 1, credentialReflection: 'off' });
  const result = await tight.call(op, explicit(tight, { orgUnitID: GUID }));
  assert.deepEqual(failShape(result), ['unsafe_output', 'deliver', 'rejected', 'not_attempted']);
  assert.ok(!JSON.stringify(result).includes(KEYS.session));
});

test('проверка окончательного варианта: тот же вариант через пагинатор — после повтора без ErrorMessage небезопасные предупреждения не доходят до pager.first', async () => {
  const op = define({ ...SPECS.GetDerived, paging: 'local', warnings: (data: JsonObject) => [{ code: 'info', message: typeof data.ErrorMessage === 'string' ? 'безопасно' : KEYS.session }] });
  const seen: PageMeta[] = [];
  const wrapPager = (real: Pager) => ({ first: (o: Operation, data: JsonObject, meta: PageMeta, frame: FrameContext) => { seen.push(meta); if ('ErrorMessage' in data) throw new kernel.errors.KernelError({ code: 'frame_limit', phase: 'deliver', outcome: null, closeState: 'not_attempted' }); return real.first(o, data, meta, frame); }, next: real.next }) as Pager;   // `as`: обёртка передаёт в `rig` только first/next; `retained` тесту не нужен
  const r = rig({ replies: [xmlReply('GetDerived', '<GetDerivedResult><Result>0</Result><ErrorMessage>служебный текст</ErrorMessage></GetDerivedResult>')], wrapPager, credentialReflection: 'off' });
  const result = await r.call(op, explicit(r, {}));
  assert.deepEqual(failShape(result), ['unsafe_output', 'deliver', null, 'not_attempted']);
  assert.equal(seen.length, 1, 'до пагинатора дошёл только первый (безопасный) вариант');
  assert.ok(!JSON.stringify(seen).includes(KEYS.session));
});

// ───────── опускание по пути — позиция и полиморфный результат ─────────
const syntheticOnly = { skip: kernel.realTypeLayer ? 'синтетические типы вне WSDL_TYPES реального типового слоя' : false };
test('опускание по пути: ключ по пути через позицию массива (/Items/0/Value): позиция 0 теряет поле, позиция 1 сохраняет его, ответ остаётся валидным по схеме', syntheticOnly, async () => {
  const item = (value: string) => `<GuidResult><Result>0</Result><Value>${value}</Value></GuidResult>`;
  const r = rig({ replies: [xmlReply('GetGuidList', `<GetGuidListResult><Items>${item(KEYS.report)}${item(KEYS.territory)}</Items></GetGuidListResult>`)] });
  const result = await r.call(OPS.GetGuidList as Operation, explicit(r, {}));   // `as`: тест пропускается в режиме реального кодека, где `GetGuidList` нет
  assert.equal(result.isError, undefined, JSON.stringify(result.structuredContent));
  assert.deepEqual(sc(result).data, { Items: [{ Result: 0 }, { Result: 0, Value: KEYS.territory }] });
  assert.deepEqual((sc(result).mcp as { warnings: readonly Warning[] }).warnings.map((w) => w.code), ['service_key_omitted']);
  assert.ok(!JSON.stringify(result).includes(KEYS.report));
  const second = rig({ replies: [xmlReply('GetGuidList', `<GetGuidListResult><Items>${item(KEYS.territory)}</Items></GetGuidListResult>`)] });
  assert.equal((await second.call(OPS.GetGuidList as Operation, explicit(second, {}))).isError, undefined, 'позиция 0 без ключа в ответе — тоже валидна');
});

test('опускание по пути: полиморфный результат (BaseResult → наследники по xsi:type): keyPaths редактирует только варианты, где путь существует; определение не бросает TypeError', async () => {
  const op = define({ ...SPECS.GetDerived, projection: { result: 'GetDerivedResult', replace: [], keyPaths: [{ path: '/Value', kind: 'report' }] } });
  const guid = rig({ replies: [xmlReply('GetDerived', `<GetDerivedResult ${I} i:type="GuidResult"><Result>0</Result><Value>${KEYS.report}</Value></GetDerivedResult>`)] });
  const a = await guid.call(op, explicit(guid, {}));
  assert.equal(a.isError, undefined, JSON.stringify(a.structuredContent));
  assert.deepEqual(sc(a).data, { $type: 'GuidResult', Result: 0 });
  assert.ok(!JSON.stringify(a).includes(KEYS.report));
  const plain = rig({ replies: [xmlReply('GetDerived', '<GetDerivedResult><Result>0</Result></GetDerivedResult>')] });
  assert.deepEqual(sc(await plain.call(op, explicit(plain, {}))).data, { Result: 0 });
  const session = rig({ replies: [xmlReply('GetDerived', `<GetDerivedResult ${I} i:type="SessionResult"><Result>0</Result><Value><SessionID>${KEYS.session}</SessionID><RootOrgUnitID>${KEYS.root}</RootOrgUnitID><RootTerritoryID>${KEYS.territory}</RootTerritoryID></Value></GetDerivedResult>`)] });
  const s = await session.call(op, explicit(session, {}));
  assert.equal(s.isError, undefined, JSON.stringify(s.structuredContent));
  assert.ok(!JSON.stringify(s).includes(KEYS.session));
  assert.deepEqual(sc(s).data, { $type: 'SessionResult', Result: 0, Value: { RootOrgUnitID: KEYS.root, RootTerritoryID: KEYS.territory } }, 'полиморфный Value: Value и оба корневых GUID сохранены');
  assert.deepEqual((sc(s).mcp as { warnings: readonly Warning[] }).warnings.map((w) => w.code), ['service_key_omitted']);
});

// ───────── курсор и повтор энтропии ─────────
test('курсор и энтропия: после вытеснения tombstone и повтора внедрённой энтропии старый курсор не открывает данные нового снимка (поколение входит в курсор и MAC)', () => {
  const clock = monotonicClock(1000);
  let calls = 0;
  const periodic = (size: number) => { const k = calls % 600; calls += 1; const bytes = new Uint8Array(size).fill(3); bytes[0] = k & 255; bytes[1] = k >> 8; return bytes; };
  // Вместимость надгробий растёт с бюджетом (max(256, бюджет / минимальный размер снимка)); небольшой бюджет оставляет её на уровне 256 <300 — вытеснение, ради которого тест, сохраняется
  const pager = createPager({ maxBytes: 1 << 16, ttlMs: 10, now: clock.now, random: periodic }) as PagedPager;
  const frame = fakeFrame({ maxBytes: 1700 });
  const items = (n: number, tag: string) => Array.from({ length: n }, (_, i) => ({ ID: `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`, NAME: `${tag} ${i}` }));
  const op = { name: 'GetHolidays', paging: 'local' } as Operation;   // `as`: пагинатор читает только `name` и `paging`
  const old = pager.first(op, items(40, 'старый'), { rootEncoding: 'items' }, frame).structuredContent.mcp.page.cursor as string;   // `as`: первая страница не последняя — курсор есть
  const idOf = (cursor: string) => cursor.split('_')[1];
  let latest;
  for (let i = 1; i <= 300; i += 1) { clock.advance(11); latest = pager.first(op, items(40, i === 300 ? 'новый' : `s${i}`), { rootEncoding: 'items' }, frame).structuredContent.mcp.page.cursor; }
  assert.equal(idOf(latest as string), idOf(old), 'идентификатор повторился (период энтропии 300 снимков, tombstone вытеснен)');
  assert.equal((pager.next(op, latest as string, frame).structuredContent.data as readonly [NamedRow, ...NamedRow[]])[0].NAME.startsWith('новый'), true, 'новый курсор работает');
  let outcome: { readonly code?: string; readonly structuredContent?: unknown };
  try { outcome = pager.next(op, old, frame); } catch (error) { outcome = error as KernelError; }
  assert.equal(outcome instanceof Error && outcome.code === 'cursor_expired', true, `старый курсор: ${JSON.stringify(outcome?.code ?? outcome?.structuredContent)}`);
});

// ───────── схема AbsentReceipt ─────────
test('схема AbsentReceipt: AbsentReceipt закреплён схемой: единственное предупреждение с константой receipt_absent; другой первый код отвергается', () => {
  const vb = { maxIssues: 20, maxDepth: 64, maxSteps: 100_000 };
  const absent = (OPS.DeleteOrgUnit.outputSchema.$defs as OutputDefs).AbsentReceipt;   // `as`: схема выхода содержит определение `AbsentReceipt`
  const valid = (warnings: unknown) => typeLayer.validateJson({ ...absent, $defs: OPS.DeleteOrgUnit.outputSchema.$defs as OutputDefs }, { operation: 'DeleteOrgUnit', mcp: { dataState: 'absent', outcome: 'unknown', warnings } }, vb).length === 0;
  const good = { code: 'receipt_absent', message: 'm' };
  assert.equal(valid([good]), true);
  for (const bad of [[{ code: 'other', message: 'm' }], [{ code: 'other', message: 'm' }, good], [good, { code: 'extra', message: 'm' }], [], [{ code: 'receipt_absent' }], [{ code: 'receipt_absent', message: 'm', extra: 1 }]]) assert.equal(valid(bad), false, JSON.stringify(bad));
});

// ───────── бюджет снимка по независимой формуле ─────────
test('бюджет снимка: бюджет учитывает узлы и позиции дерева (items, warnings): граница — по независимой формуле теста, а не по оценке пагинатора', () => {
  // Формула (документирована в шапке pagination.ts): байты JSON + 64 на каждый узел (значение или ключ) + 64 на позицию КАЖДОГО массива (верхнего, вложенных и warnings) + имя операции + 22 + 16 + 256.
  const count = (v: unknown): number => (Array.isArray(v) ? 1 + v.reduce((s, x) => s + count(x), 0) : v !== null && typeof v === 'object' ? 1 + Object.values(v).reduce((s, x) => s + 1 + count(x), 0) : 1);
  const bytes = (v: unknown) => Buffer.byteLength(JSON.stringify(v));
  const items = Array.from({ length: 200 }, (_, i) => ({ a: i % 7 }));
  const warnings = [{ code: 'service_key_omitted', message: 'Служебное поле опущено.' }];
  const positions = (v: unknown): number => (Array.isArray(v) ? v.length + v.reduce((s, x) => s + positions(x), 0) : v !== null && typeof v === 'object' ? Object.values(v).reduce((s, x) => s + positions(x), 0) : 0);
  const expected = bytes(items) + 64 * count(items) + 64 * positions(items) + bytes(warnings) + 64 * count(warnings) + 64 * positions(warnings) + 'GetHolidays'.length + 22 + 16 + 256;
  assert.ok(expected > 3 * bytes(items), 'узлы и позиции существенно дороже длины JSON');
  const op = { name: 'GetHolidays', paging: 'local' } as Operation;   // `as`: пагинатор читает только `name` и `paging`
  const frame = fakeFrame({ maxBytes: 1700 });
  const make = (maxBytes: number) => createPager({ maxBytes, ttlMs: 1000, now: monotonicClock(0).now, random: (n) => new Uint8Array(n).fill(5) }) as PagedPager;
  const total = expected + 16 * pagesOf(items, warnings, frame, op, make);   // + 16 на каждую страницу плана (число страниц — независимым обходом курсорами)
  const modeAt = (budget: number) => make(budget).first(op, items, { rootEncoding: 'items', warnings }, frame).structuredContent.mcp.page.mode;
  assert.equal(modeAt(total), 'items', 'ровно по формуле items помещаются');
  assert.equal(modeAt(total - 1), 'json-bytes', 'на байт меньше — бюджет items не пройден; перебор представлений продолжается: доставка json-bytes, не отказ');
  const refused = (() => { try { make(1).first(op, items, { rootEncoding: 'items', warnings }, frame); } catch (e) { return e; } return null; })() as KernelError | null;   // `as`: бросается только KernelError
  assert.equal(refused?.code, 'snapshot_limit', 'отказ — когда не проходит и json-bytes');
});

// ───────── текст в контейнерах квитанции ─────────
test('текст в контейнерах: непробельный текст непосредственно в контейнере результата или пути ключа — повреждённая квитанция: без consume, без KeyProof и Close; XML-пробелы допустимы', async () => {
  const saved = (inner: string) => xmlReply('SaveOrgUnit', `<SaveOrgUnitResult>${inner}</SaveOrgUnitResult>`);
  assert.equal(receipt(OPS.SaveOrgUnit, saved(' \n<Result>0</Result>\t')), 'confirmed', 'XML-пробелы между элементами');
  for (const bad of ['мусор<Result>0</Result>', '<Result>0</Result>мусор', '<Result>0</Result>\u00a0']) assert.equal(receipt(OPS.SaveOrgUnit, saved(bad)), 'unknown', bad);
  const r = rig({ replies: [saved('мусор<Result>0</Result>')] });
  const edit = publish(r.store, 'orgUnitEdit', KEYS.edit, r.store.resolve(sessionRefFor(r.store), 'session'));
  assert.deepEqual(failShape(await r.call(OPS.SaveOrgUnit, { orgUnitEditRef: edit })), ['bad_receipt', 'method', 'unknown', 'not_attempted']);
  assert.equal(r.store.keyForWire(r.store.resolve(edit, 'orgUnitEdit')), KEYS.edit, 'consume не сработал: ссылка жива');
  const roots = `<RootOrgUnitID>${KEYS.root}</RootOrgUnitID><RootTerritoryID>${KEYS.territory}</RootTerritoryID>`;
  const open = (value: string, result = '') => xmlReply('OpenSession', `<OpenSessionResult>${result}<Result>0</Result><Value>${value}</Value></OpenSessionResult>`);
  for (const [name, reply] of [['текст внутри Value', open(`мусор<SessionID>${KEYS.internal}</SessionID>${roots}`)], ['текст в контейнере результата', open(`<SessionID>${KEYS.internal}</SessionID>${roots}`, 'мусор')]] as [string, HttpReply][]) {   // `as`: строки — пары «имя, ответ»
    assert.equal((OPS.OpenSession as Opener).inspectOpen(nodeOf(OPS.OpenSession, reply)).keyProof, null, name);
    const rr = rig({ replies: [reply, R.base('DeleteOrgUnit'), R.close()] });
    const error = await rejects(plan(rr, OPS.DeleteOrgUnit, { orgUnitID: GUID }).run());
    assert.deepEqual([shape(error), phases(rr.calls)], [['bad_receipt', 'open', 'not_sent', 'not_attempted'], ['open']], name);
  }
  const neighbour = (OPS.OpenSession as Opener).inspectOpen(nodeOf(OPS.OpenSession, open(`<SessionID>${KEYS.internal}</SessionID><RootOrgUnitID>текст<x/></RootOrgUnitID><RootTerritoryID>${KEYS.territory}</RootTerritoryID>`)));
  assert.notEqual(neighbour.keyProof, null, 'содержимое СОСЕДНЕГО поля на доказательство не влияет');
});

// ───────── размер курсора и поколение ─────────
test('поколение курсора: проба пригодности items использует то же поколение, что запишется в снимок: на границе z→10 (base36) все страницы проходят, frame_limit не возникает', () => {
  const clock = monotonicClock(1000);
  const pager = createPager({ maxBytes: 1 << 30, ttlMs: 10, now: clock.now, random: (n) => { const bytes = new Uint8Array(n); for (let i = 0; i < n; i += 1) bytes[i] = (clock.now() * 31 + i * 7) & 255; return bytes; } }) as PagedPager;
  const op = { name: 'GetHolidays', paging: 'local' } as Operation;   // `as`: пагинатор читает только `name` и `paging`
  const item = (i: number) => ({ ID: String(i), NAME: 'x'.repeat(400) });
  const data = [item(0), item(1), item(2)];
  // независимая оценка: страница из одной позиции при поколении из ОДНОГО символа и худшем id; кадр ровно по ней — поколение из двух символов уже не помещает items-страницу
  const pageBytes = (gen: string) => { const sc2 = { operation: 'GetHolidays', data: [item(0)], mcp: { page: { mode: 'items', start: 0, end: 1, total: 3, complete: false, cursor: `cur_${'A'.repeat(22)}_${gen}_1_${'B'.repeat(22)}` } } };
    return frameBytesOf({ content: [{ type: 'text', text: JSON.stringify(sc2) }], structuredContent: sc2 }, WORST_CASE_ID); };
  const frame = fakeFrame({ maxBytes: pageBytes('z') });
  const modes = [];
  for (let generation = 1; generation <= 40; generation += 1) {
    clock.advance(11);
    const first = pager.first(op, data, { rootEncoding: 'items' }, frame);
    let page = first;
    const seen: string[] = [];
    for (;;) {
      seen.push(page.structuredContent.mcp.page.mode);
      const cursor = page.structuredContent.mcp.page.cursor;
      if (cursor === undefined) break;
      page = pager.next(op, cursor, frame);
    }
    modes.push(seen[0]);
    assert.ok(seen.every((mode) => mode === seen[0]), `поколение ${generation}: режим один на весь ответ`);
  }
  assert.equal(modes[34], 'items', 'поколение 35 (z): items помещаются');
  assert.equal(modes[35], 'json-bytes', 'поколение 36 (10): items уже не помещаются — json-bytes для ВСЕГО ответа до выдачи первой страницы');
});

// ───────── позиции вложенных массивов ─────────
test('вложенные массивы: позиции вложенных массивов и warnings входят в бюджет (единый обход); граница по независимой формуле на вложенных данных', () => {
  const count = (v: unknown): number => (Array.isArray(v) ? 1 + v.reduce((s, x) => s + count(x), 0) : v !== null && typeof v === 'object' ? 1 + Object.values(v).reduce((s, x) => s + 1 + count(x), 0) : 1);
  const positions = (v: unknown): number => (Array.isArray(v) ? v.length + v.reduce((s, x) => s + positions(x), 0) : v !== null && typeof v === 'object' ? Object.values(v).reduce((s, x) => s + positions(x), 0) : 0);
  const bytes = (v: unknown) => Buffer.byteLength(JSON.stringify(v));
  const items = Array.from({ length: 100 }, (_, i) => ({ tags: [i, i + 1, i + 2], nested: [[1, 2], [3]] }));
  const warnings = [{ code: 'w', message: 'm' }, { code: 'w2', message: 'm2' }];
  const cost = (v: unknown) => bytes(v) + 64 * count(v) + 64 * positions(v);
  const expected = cost(items) + cost(warnings) + 'GetHolidays'.length + 22 + 16 + 256;
  assert.ok(positions(items) > 6 * items.length, 'вложенных позиций много больше верхних');
  const op = { name: 'GetHolidays', paging: 'local' } as Operation;   // `as`: пагинатор читает только `name` и `paging`
  const frame = fakeFrame({ maxBytes: 1700 });
  const make = (maxBytes: number) => createPager({ maxBytes, ttlMs: 1000, now: monotonicClock(0).now, random: (n) => new Uint8Array(n).fill(6) }) as PagedPager;
  const total = expected + 16 * pagesOf(items, warnings, frame, op, make);   // + 16 на каждую страницу плана (число страниц — независимым обходом курсорами)
  const modeAt = (budget: number) => make(budget).first(op, items, { rootEncoding: 'items', warnings }, frame).structuredContent.mcp.page.mode;
  assert.equal(modeAt(total), 'items', 'ровно по формуле items помещаются');
  assert.equal(modeAt(total - 1), 'json-bytes', 'на байт меньше — бюджет items не пройден; перебор представлений продолжается: доставка json-bytes, не отказ');
  const refused = (() => { try { make(1).first(op, items, { rootEncoding: 'items', warnings }, frame); } catch (e) { return e; } return null; })() as KernelError | null;   // `as`: бросается только KernelError
  assert.equal(refused?.code, 'snapshot_limit', 'отказ — когда не проходит и json-bytes');
});

// ───────── полиморфный Value по фактическому типу ─────────
test('полиморфный Value: GuidResult — скалярный ключ Value удалён; SessionResult — Value и оба корневых GUID сохранены, удалён и учтён (omittedKeys) только вложенный SessionID', async () => {
  const op = define({ ...SPECS.GetDerived, projection: { result: 'GetDerivedResult', replace: [], keyPaths: [{ path: '/Value', kind: 'report' }] } });
  const sessionXml = `<GetDerivedResult ${I} i:type="SessionResult"><Result>0</Result><Value><SessionID>${KEYS.session}</SessionID><RootOrgUnitID>${KEYS.root}</RootOrgUnitID><RootTerritoryID>${KEYS.territory}</RootTerritoryID></Value></GetDerivedResult>`;
  const parsed = op.parseResponse(nodeOf(op, xmlReply('GetDerived', sessionXml)));
  assert.deepEqual(parsed.data, { $type: 'SessionResult', Result: 0, Value: { RootOrgUnitID: KEYS.root, RootTerritoryID: KEYS.territory } });
  const { openOmission } = kernel.shared;
  assert.deepEqual(openOmission(parsed).paths, [{ path: '/Value/SessionID', kind: 'session', origin: 'type' }]);
  assert.deepEqual(openOmission(parsed).keys, [KEYS.session], 'ключ учтён для проверки отражения');
  assert.ok(parsed.lexical.some((e) => e.lexical === KEYS.root) && parsed.lexical.every((e) => e.lexical !== KEYS.session));
  const guid = op.parseResponse(nodeOf(op, xmlReply('GetDerived', `<GetDerivedResult ${I} i:type="GuidResult"><Result>0</Result><Value>${KEYS.report}</Value></GetDerivedResult>`)));
  assert.deepEqual([guid.data, openOmission(guid).paths, openOmission(guid).keys], [{ $type: 'GuidResult', Result: 0 }, [{ path: '/Value', kind: 'report', origin: 'operation' }], [KEYS.report]]);
  const r = rig({ replies: [xmlReply('GetDerived', sessionXml)], credentialReflection: 'off' });
  const out = await r.call(op, explicit(r, {}));
  assert.equal(out.isError, undefined, JSON.stringify(out.structuredContent));
  assert.deepEqual((sc(out).data as JsonObject).Value, { RootOrgUnitID: KEYS.root, RootTerritoryID: KEYS.territory });
  assert.deepEqual((sc(out).mcp as { warnings: readonly Warning[] }).warnings.map((w) => w.code), ['service_key_omitted']);
});

// ───────── внешняя обёртка …Response ─────────
test('непробельный текст непосредственно во внешней обёртке …Response — повреждённая квитанция: без consume, без KeyProof и Close; XML-пробелы допустимы', async () => {
  const saved = (before: string) => xmlReply('SaveOrgUnit', `${before}<SaveOrgUnitResult><Result>0</Result></SaveOrgUnitResult>`);
  assert.equal(receipt(OPS.SaveOrgUnit, saved(' \n\t')), 'confirmed');
  for (const bad of ['мусор', '\u00a0', 'x']) assert.equal(receipt(OPS.SaveOrgUnit, saved(bad)), 'unknown', bad);
  const r = rig({ replies: [saved('мусор')] });
  const edit = publish(r.store, 'orgUnitEdit', KEYS.edit, r.store.resolve(sessionRefFor(r.store), 'session'));
  assert.deepEqual(failShape(await r.call(OPS.SaveOrgUnit, { orgUnitEditRef: edit })), ['bad_receipt', 'method', 'unknown', 'not_attempted']);
  assert.equal(r.store.keyForWire(r.store.resolve(edit, 'orgUnitEdit')), KEYS.edit, 'consume не сработал');
  const roots = `<RootOrgUnitID>${KEYS.root}</RootOrgUnitID><RootTerritoryID>${KEYS.territory}</RootTerritoryID>`;
  const open = (before: string) => xmlReply('OpenSession', `${before}<OpenSessionResult><Result>0</Result><Value><SessionID>${KEYS.internal}</SessionID>${roots}</Value></OpenSessionResult>`);
  assert.notEqual((OPS.OpenSession as Opener).inspectOpen(nodeOf(OPS.OpenSession, open('\n '))).keyProof, null);
  assert.equal((OPS.OpenSession as Opener).inspectOpen(nodeOf(OPS.OpenSession, open('мусор'))).keyProof, null);
  const rr = rig({ replies: [open('мусор'), R.base('DeleteOrgUnit'), R.close()] });
  const error = await rejects(plan(rr, OPS.DeleteOrgUnit, { orgUnitID: GUID }).run());
  assert.deepEqual([shape(error), phases(rr.calls)], [['bad_receipt', 'open', 'not_sent', 'not_attempted'], ['open']]);
});

// ───────── планирование разбиения ─────────
const planOp = { name: 'GetHolidays', paging: 'local' } as Operation;   // `as`: пагинатор читает только `name` и `paging`
/** Независимый от пагинатора обход: все страницы по курсорам; проверка кадра (худший id) каждой и сборка данных. */
function collect(pager: PagedPager, first: PagedResult, frame: FrameContext, max: number) {
  const pages = [];
  let page = first;
  for (;;) {
    assert.ok(frameBytesOf(page, 7) <= max && (page.structuredContent.mcp.page === undefined || frameBytesOf(page, WORST_CASE_ID) <= max), `страница ${pages.length} в кадре`);
    pages.push(page.structuredContent);
    const cursor = page.structuredContent.mcp.page?.cursor;
    if (cursor === undefined) break;
    page = pager.next(planOp, cursor, frame);
  }
  return pages as [TextFragment, ...TextFragment[]];   // `as`: собираются страницы текстовых режимов (utf8/base64): `data` — строка, первая страница есть
}
const newPager = (clock: ReturnType<typeof monotonicClock>) => createPager({ maxBytes: 1 << 30, ttlMs: 10, now: clock.now, random: (n) => { const b = new Uint8Array(n); for (let i = 0; i < n; i += 1) b[i] = (clock.now() * 13 + i * 5) & 255; return b; } }) as PagedPager;

test('символы разной ширины (3-байтовые и ASCII) при кадре 4096: полный проход, сборка без потерь и без символов замены; завершающая страница — без курсора', () => {
  const clock = monotonicClock(1000);
  const pager = newPager(clock);
  const frame = fakeFrame({ maxBytes: 4096 });
  for (const text of ['日本語'.repeat(1200) + 'abc', '日'.repeat(1000) + 'x'.repeat(2000), 'x'.repeat(777) + '€'.repeat(900) + 'tail', `Ж${'日'.repeat(1500)}😀${'z'.repeat(50)}`]) {
    clock.advance(11);
    const first = pager.first(planOp, text, { rootEncoding: 'utf8' }, frame);
    const pages = collect(pager, first, frame, 4096);
    assert.equal(pages.map((p) => p.data).join(''), text);
    assert.ok(pages.every((p) => !p.data.includes('\ufffd')));
    assert.equal((pages.at(-1) as TextFragment).mcp.page.complete, true);   // `as`: страницы есть
    assert.equal((pages.at(-1) as TextFragment).mcp.page.cursor, undefined);
    assert.equal(pages.slice(0, -1).every((p) => p.mcp.page.complete === false && typeof p.mcp.page.cursor === 'string'), true);
    let position = 0;
    for (const p of pages) { assert.equal(p.mcp.page.start, position); assert.equal(Buffer.byteLength(p.data), p.mcp.page.end - p.mcp.page.start); position = p.mcp.page.end; }
    assert.equal(position, Buffer.byteLength(text));
  }
});

test('символ, который не помещается ни в какую страницу, — отказ ДО выдачи первого курсора (frame_limit), а не посреди выдачи', () => {
  const clock = monotonicClock(1000);
  const pager = newPager(clock);
  const sized = (data: string, digits: number) => { const page = { mode: 'utf8', start: 3099, end: 3099 + Buffer.byteLength(data), total: 3105, complete: false, cursor: `cur_${'A'.repeat(22)}_1_${'9'.repeat(digits)}_${'B'.repeat(22)}` };
    const sc2 = { operation: 'GetHolidays', data, mcp: { page } }; return frameBytesOf({ content: [{ type: 'text', text: JSON.stringify(sc2) }], structuredContent: sc2 }, WORST_CASE_ID); };
  const max = sized('x', 4);                       // помещается страница из одного ASCII-символа; 4-байтовый эмодзи — на 4 байта больше
  const frame = fakeFrame({ maxBytes: max });
  let error: (KernelError & { readonly limit: LimitInfo }) | undefined;
  try { pager.first(planOp, 'x'.repeat(3000) + '😀' + 'x'.repeat(100), { rootEncoding: 'utf8' }, frame); } catch (e) { error = e as KernelError & { readonly limit: LimitInfo }; }   // `as`: отказ по кадру — KernelError с `limit`
  assert.equal(error?.code, 'frame_limit');
  assert.equal(error?.limit.max, max);
  assert.throws(() => pager.next(planOp, `cur_${'A'.repeat(22)}_1_5_${'B'.repeat(22)}`, frame), (e: KernelError) => e.code === 'cursor_invalid', 'снимок не сохранён, курсоров нет');
  const ascii = pager.first(planOp, 'x'.repeat(3100), { rootEncoding: 'utf8' }, frame);          // без широких символов тот же кадр достаточен
  assert.equal(collect(pager, ascii, frame, max).map((p) => p.data).join(''), 'x'.repeat(3100));
});

test('переход разрядности позиции на поколении 10 (base36) при кадре 4836: все страницы выдаются, завершающая страница без курсора принимается', () => {
  const clock = monotonicClock(1000);
  const pager = newPager(clock);
  const frame = fakeFrame({ maxBytes: 4836 });
  for (let i = 1; i <= 9; i += 1) { clock.advance(11); pager.first(planOp, `${i}`.repeat(6000), { rootEncoding: 'utf8' }, frame); }
  clock.advance(11);
  for (const length of [2300, 2400, 3999, 4000, 4001, 9999, 10_000, 10_001]) {
    const text = 'x'.repeat(length);
    clock.advance(11);
    const first = pager.first(planOp, text, { rootEncoding: 'utf8' }, frame);
    const pages = collect(pager, first, frame, 4836);
    assert.equal(pages.map((p) => p.data).join(''), text, `длина ${length}`);
    assert.equal((pages.at(-1) as TextFragment).mcp.page?.cursor, undefined);
    assert.equal(length > 4000 ? pages.length > 1 : true, true, `длина ${length}: страницы`);
  }
  const base64 = Buffer.from('abcdefghij'.repeat(900)).toString('base64');
  clock.advance(11);
  const pagesB = collect(pager, pager.first(planOp, base64, { rootEncoding: 'base64' }, frame), frame, 4836);
  assert.equal(pagesB.map((p) => p.data).join(''), base64);
});

test('ASCII-хвост после широких символов — план доходит до конца при худшем id; выдача следует плану (повтор курсора — та же страница)', () => {
  const clock = monotonicClock(1000);
  const pager = newPager(clock);
  const frame = fakeFrame({ maxBytes: 4096 });
  const text = '€'.repeat(1300) + 'a'.repeat(2500) + '日'.repeat(7) + 'end';
  const first = pager.first(planOp, text, { rootEncoding: 'utf8' }, frame);
  const pages = collect(pager, first, frame, 4096);
  assert.equal(pages.map((p) => p.data).join(''), text);
  const cursor = pages[0].mcp.page.cursor as string;   // `as`: у непоследней страницы курсор есть
  assert.deepEqual(pager.next(planOp, cursor, frame).structuredContent, pages[1]);
  assert.deepEqual(pager.next(planOp, cursor, frame).structuredContent, pages[1]);
});