// Оснастка общих проверок операций: цикл вызова ПО КЛАССУ СЕАНСА И lifecycle из метаданных декларации (`sessionClass`, `refs`, `lifecycle`), а не копией сценария отдельной операции.
//   • S1 — внутренний цикл штатного stdio-кадра: вход, метод, закрытие (ровно три POST); тело метода сравнивается с golden WSDL побайтно;
//   • S2 и S3 без lifecycle или с `consume` — `rig` (настоящие модули ядра, Post-двойник): ссылки каждого вида из `op.refs` публикует тест (родитель раньше дочерней, ключи — значения golden), один POST
//     метода, операторский сеанс не открывается (S3: sessionID в теле нет);
//   • S2 открыватель (`lifecycle.open`, результат GuidResult): один POST, ответ службы несёт ключ ресурса, публичный `data` — ссылка вместо ключа, ключа нет нигде в выдаче;
//   • S2 закрыватель дочернего ресурса (`lifecycle.close`, вид отчёта; пустой ответ) и S3 закрыватель сеанса редактирования: один POST, повторное использование той же ссылки после подтверждённого закрытия — `ref_invalid`;
//   • набор сеансов оператора (OpenSession, OpenSessionWithInLocale, ContinueSession, CloseSession; session-kit.ts): S0 открыватель вида `session` (реквизиты из настроек, `sessionRef` вместо ключа), S2 `touch` (код 0) и S2 закрыватель вида `session` (инвалидация ссылки и дочерних, предупреждение);
//   • обычное S0-чтение — штатный stdio без реквизитов и ссылок, один POST;
//   • неподдерживаемые сочетания класса/эффекта — явный провал «нет сценария».
// Возвращает ещё заголовки метода (Content-Type и SOAPAction), текст выдачи и ключи ресурсов — для поимённых проверок точного SOAPAction обеих версий и отсутствия ключей в выдаче.
// для результата, ОБЪЯВЛЕННОГО `BaseResult`, проверяется удаление служебного ключа из производного `SessionResult` и прочее поведение производных результатов.
// Граница применимости: проверяется провод и общий контракт результата, а не предметное поведение службы. Службы нет, макет на loopback или двойник.
import assert from 'node:assert/strict';
import type { Failure, Issue, Json, JsonObject, JsonSchema, Operation, RefStore, Registry, SoapVersion, ValidationBudget, Warning } from '../../contracts/kernel.d.mts';
import { openReply, closeReply, xmlReply, runKernel, toolCall, rig, CATALOG_FLAG, S1_ARGV, XSI, wrap, tag, bodiesOf, resultOf } from './op-kit.ts';
import { serializeFields } from './expected-xml.ts';
import { sampleOperation } from './wsdl-golden.ts';
import type { GoldenEntry, Lexical } from './wsdl-golden.ts';
import { schema } from './wsdl-facts.ts';
import { REGISTRY } from '../../src/registry.ts';
import { validateJson } from '../../src/kernel/schema.ts';
import { SKEYS, closeReply as sessionCloseReply, continueReply, openReply as sessionOpenReply, sessionRig } from './session-kit.ts';

const MS_XS = 'xmlns:xs="http://www.w3.org/2001/XMLSchema"';

/** Кадр результата вызова: `ToolResult` ядра либо `result` ответа `tools/call` (та же форма на проводе); поля ветвей выдачи, которых у ветви нет, — необязательные. */
export type CycleFrame = {
  readonly isError?: boolean | undefined;
  readonly content: readonly [{ readonly type: string; readonly text: string }];
  readonly structuredContent: { readonly data?: Json | undefined; readonly mcp?: { readonly outcome?: string | undefined; readonly warnings?: readonly Warning[] | undefined }; readonly error?: Failure['error'] };
};
// s у вызова alidateJson: у ещё не типизированного src/ вывод требует четвёртый аргумент (omittableNullIssues), по контракту он необязателен.\ntype ValidateJson = (schema: JsonSchema, value: unknown, budget: ValidationBudget) => readonly Issue[];\n// `as` у вызова `validateJson`: у ещё не типизированного src/ вывод требует четвёртый аргумент (`omittableNullIssues`), по контракту он необязателен.
type ValidateJson = (schema: JsonSchema, value: unknown, budget: ValidationBudget) => readonly Issue[];
/** Итог цикла: принятые тела POST и ожидаемые, кадр результата, заголовки метода, текст выдачи и ключи ресурсов. */
export type CycleOutcome = {
  posts: string[]; expectedPosts: string[]; frame: CycleFrame; expectedData?: unknown;
  headers: { contentType: string; soapAction: string | string[] | null }; outputText: string; keys: string[];
};
/** Пара лексического образца, у которой тест подменяет значение. */
type MutablePair = [name: string, value: Lexical];
/** Данные результата, читаемые поимённо (форма зависит от операции). */
type OpenedSessionData = { readonly Result: unknown; readonly Value: { readonly sessionRef: unknown; readonly RootOrgUnitID: unknown; readonly RootTerritoryID: unknown } };
type OpenerData = { readonly [key: string]: unknown; readonly Result: unknown };
type DerivedData = { readonly $type: unknown; readonly Value: { readonly lexical: unknown } };
type ReceiptCard = { readonly ORGUNIT_ID: unknown; readonly PERSON_ID: unknown };

/**
 * Операции, чья квитанция сверяется с отправленной записью (проектное решение): общий «граничный» образец ответа ей противоречит, и ядро вернуло бы `bad_receipt` без `data`.
 * Для них поля карточки, которые проверяет квитанция, берутся согласованными с golden-запросом; все прочие поля и граничные значения образца WSDL остаются прежними.
 * CreateVisitorRequest: ненулевой ID (из образца), STATUS=0, PERSON_ID и ORGUNIT_ID равны отправленным в `request`.
 */
const RECEIPT_CONSISTENT: Readonly<Record<string, ((golden: GoldenEntry) => Record<string, unknown>) | undefined>> = Object.freeze({
  // `as`: golden.typedInput — словарь неизвестных значений; у CreateVisitorRequest запись `request` содержит оба идентификатора.
  CreateVisitorRequest: (golden: GoldenEntry) => ({ ORGUNIT_ID: (golden.typedInput.request as ReceiptCard).ORGUNIT_ID, PERSON_ID: (golden.typedInput.request as ReceiptCard).PERSON_ID, STATUS: 0 }),
});
const sampleResponse = (name: string, golden: GoldenEntry) => {
  // GUID ответа — из другого диапазона, чтобы случайно не отразить ключ из golden-запроса.
  const { lexicalPairs, typedInput } = sampleOperation(schema, `${name}Response`, { guidStart: 100_000 });
  const expectedData = typedInput[`${name}Result`];
  const consistent = RECEIPT_CONSISTENT[name]?.(golden);
  if (consistent !== undefined) {
    // `as`: лексика карточки — список пар; пары подменяются на месте (в типе образца они только для чтения).
    const card = lexicalPairs.find(([field]) => field === `${name}Result`)?.[1] as MutablePair[] | undefined;
    for (const [key, value] of Object.entries(consistent)) {
      const pair = card?.find(([field]) => field === key);
      // `as`: образец результата карточки — запись; иначе Object.hasOwn бросает, как и раньше.
      if (pair === undefined || !Object.hasOwn(expectedData as object, key)) throw new Error(`${name}: в образце ответа нет поля ${key}`);
      pair[1] = String(value);
      (expectedData as Record<string, unknown>)[key] = value;
    }
  }
  return { contents: serializeFields(lexicalPairs), expectedData };
};
/** Ключ ресурса, который «выдаёт» служба открывателю в ответе: наружу он попадать не должен. */
const RESOURCE_KEY = '55555555-5555-4555-8555-555555555555';
const asRegistry = (op: Operation): Registry => REGISTRY.map((entry) => (entry.name === op.name ? Object.freeze({ ...entry, operation: op }) : entry));
/** Лексика golden-значения (typedInput) → поле запроса теста: строки/числа/boolean как есть (проверяется только провод golden, вложенные записи golden отдаёт готовыми). */
// `as`: значения golden-запроса — JSON-совместимые (строки, числа, булевы, записи).
const typedWithout = (golden: GoldenEntry, wires: readonly string[]): JsonObject => Object.fromEntries(Object.entries(golden.typedInput).filter(([key]) => !wires.includes(key))) as JsonObject;
const refuse = (op: Pick<Operation, 'name'>, why: string) => new Error(`${op.name}: нет сценария цикла (${why}) — добавьте его в test/helpers/op-cycles.ts осознанно (нестандартные S0 и открыватели проверяются отдельно)`);

/** S2/S3: ссылки опубликованы тестом, один POST метода, операторский сеанс не открывается. Возвращает всё нужное поимённым проверкам. */
async function viaRig(op: Operation, golden: GoldenEntry, version: SoapVersion, contents: string) {
  const kit = rig({ version, internalSession: 'deny', replies: [xmlReply(op.name, contents, version)] });
  const refArgs = publishRefs(kit, op, golden);
  const args = { ...typedWithout(golden, op.refs.map((ref) => ref.wire)), ...refArgs };
  const frame: CycleFrame = await kit.run(op, args);
  assert.equal(kit.calls.length, 1, `${op.name}: ${op.sessionClass} — один POST, операторский сеанс не открывается`);
  const request = kit.calls[0]!.request;   // `!`: число POST только что проверено
  const body = new TextDecoder().decode(request.body);
  if (op.sessionClass === 'S3') assert.ok(!body.includes('<sessionID>'), `${op.name}: у S3 в теле нет sessionID`);
  const keys = op.refs.map((ref) => golden.typedInput[ref.wire] as string);   // `as`: значения-ключи golden — строки GUID
  return { kit, args, frame, body, headers: { contentType: request.contentType, soapAction: request.soapAction ?? null }, outputText: JSON.stringify(frame), keys };
}

/**
 * Один вызов операции по golden-запросу WSDL с циклом, ожидаемым для её класса сеанса и lifecycle. Возвращает { posts, expectedPosts, frame, headers, outputText, keys } — тело метода обязано
 * равняться golden (`golden.bodies[version]`), число POST — трём (S1) либо одному (S2, S3).
 */
export async function exerciseCycle(op: Operation, golden: GoldenEntry, version: SoapVersion): Promise<CycleOutcome> {
  const method = golden.bodies[version];
  const action = op.lifecycle?.action;
  if (op.sessionClass === 'S0' && op.effect === 'read' && action === undefined) {
    assert.deepEqual([op.refs, op.internalDeps], [[], []], `${op.name}: S0 без ссылок и сеансовых зависимостей`);
    const sample = sampleResponse(op.name, golden);
    const run = await runKernel({ argv: [CATALOG_FLAG, '--allow-insecure-http', `--allow-rule=name:${op.name}`, `--soap=${version}`], messages: [toolCall(2, op.name, golden.typedInput)],
      registry: asRegistry(op), fixture: { version, replies: [xmlReply(op.name, sample.contents, version)] } });
    assert.equal(run.code, 0, run.stderr);
    assert.equal(run.posts!.length, 1, `${op.name}: бессессионное чтение — один POST`);   // `!`: запуск с макетом всегда отдаёт POST
    const h = run.posts![0]!.headers;
    const frame = resultOf(run) as CycleFrame;   // `as`: result ответа tools/call имеет форму кадра результата
    assert.equal(frame.isError, undefined, `${op.name}: успешное S0-чтение`);
    return { posts: bodiesOf(run), expectedPosts: [method], frame, expectedData: sample.expectedData,
      headers: { contentType: h['content-type']!, soapAction: h.soapaction ?? null }, outputText: run.stdout + run.stderr, keys: [] };   // `!`: метод всегда уходит с Content-Type
  }
  if (op.sessionClass === 'S1') {
    const wires = op.refs.map((ref) => ref.wire);
    const key = golden.typedInput.sessionID as string;   // `as`: ключ сеанса golden — строка GUID
    const sample = sampleResponse(op.name, golden);
    const run = await runKernel({ argv: [...S1_ARGV, `--allow-rule=name:${op.name}`, `--soap=${version}`], messages: [toolCall(2, op.name, typedWithout(golden, wires))], registry: asRegistry(op),
      fixture: { version, replies: [openReply(version, key), xmlReply(op.name, sample.contents, version), closeReply(version)] } });
    assert.equal(run.code, 0, op.name);
    // `!` у `run.posts`: запуск с макетом всегда отдаёт POST; индексы проверены числом POST.
    assert.equal(run.posts!.length, 3, `${op.name}: внутренний цикл S1 — три POST`);
    assert.deepEqual([run.posts![0]!.text.includes('<OpenSession '), run.posts![2]!.text.includes('<CloseSession ')], [true, true]);
    const h = run.posts![1]!.headers;
    return { posts: bodiesOf(run), expectedPosts: [run.posts![0]!.text, method, run.posts![2]!.text], frame: resultOf(run) as CycleFrame, expectedData: sample.expectedData,
      headers: { contentType: h['content-type']!, soapAction: h.soapaction ?? null }, outputText: run.stdout + run.stderr, keys: [key] };
  }
  if ((op.sessionClass === 'S2' || op.sessionClass === 'S3') && (action === undefined || action === 'consume')) {
    const sample = sampleResponse(op.name, golden);
    const out = await viaRig(op, golden, version, sample.contents);
    return { posts: [out.body], expectedPosts: [method], frame: out.frame, expectedData: sample.expectedData, headers: out.headers, outputText: out.outputText, keys: out.keys };
  }
  if (op.sessionClass === 'S2' && action === 'open') {
    if (op.rootKind !== 'guid_result') throw refuse(op, `открыватель с результатом вида ${op.rootKind}`);
    const out = await viaRig(op, golden, version, wrap(op.projection.result!, tag('Result', 0) + tag('Value', RESOURCE_KEY)));   // `!`: у открывателя с guid_result результат объявлен
    const last = op.projection.replace[0]!.to.split('/').at(-1)!;
    assert.equal(out.frame.isError, undefined, `${op.name}: успешное открытие`);
    // `as`: данные открывателя — запись GuidResult с публичной ссылкой.
    assert.deepEqual([(out.frame.structuredContent.data as OpenerData).Result, typeof (out.frame.structuredContent.data as OpenerData)[last]], [0, 'string'], `${op.name}: публичная ссылка вместо ключа`);
    return { posts: [out.body], expectedPosts: [method], frame: out.frame, headers: out.headers, outputText: out.outputText, keys: [...out.keys, RESOURCE_KEY] };
  }
  if (op.sessionClass === 'S0' && action === 'open' && op.lifecycle!.kind === 'session') return sessionOpenCycle(op, golden, version);
  if (op.sessionClass === 'S2' && action === 'touch' && op.lifecycle!.kind === 'session') return sessionTouchCycle(op, golden, version);
  if (op.sessionClass === 'S2' && action === 'close' && op.lifecycle!.kind === 'session') return sessionCloseCycle(op, golden, version);
  // S2 закрыватель дочернего ресурса и S3 закрыватель сеанса редактирования (ключ редактирования, `sessionID` в теле нет — это проверяет viaRig): пустой ответ, ссылка после подтверждённого закрытия недействительна.
  if ((op.sessionClass === 'S2' || op.sessionClass === 'S3') && action === 'close') {
    const out = await viaRig(op, golden, version, '');
    assert.equal(out.frame.isError, undefined, `${op.name}: подтверждённое закрытие (пустой ответ)`);
    const again: CycleFrame = await out.kit.run(op, out.args);   // кадр с необязательным `error`: проверяется как отказ ниже
    assert.deepEqual([again.isError, again.structuredContent.error!.code], [true, 'ref_invalid'], `${op.name}: ссылка после подтверждённого закрытия инвалидирована`);
    assert.equal(out.kit.calls.length, 1, `${op.name}: повторное использование не обращается к службе`);
    return { posts: [out.body], expectedPosts: [method], frame: out.frame, headers: out.headers, outputText: out.outputText, keys: out.keys };
  }
  throw refuse(op, `класс ${op.sessionClass}${action === undefined ? '' : `, lifecycle ${action}`}`);
}

type SessionKit = ReturnType<typeof sessionRig>;
const outputOf = (kit: SessionKit, frame: CycleFrame, keys: string[]) => ({ kit, frame, headers: { contentType: kit.calls[0]!.request.contentType, soapAction: kit.calls[0]!.request.soapAction ?? null }, outputText: JSON.stringify(frame), keys });
const bodyOfFirst = (kit: SessionKit) => new TextDecoder().decode(kit.calls[0]!.request.body);   // `!`: число POST проверено до вызова

/**
 * Операторский сеанс, S0 открыватель операторского сеанса (`lifecycle.open`, вид `session`): реквизиты оператора — из настроек (здесь — значения golden), аргументы вызова — только `domain`/`locale`; один POST, тело = golden;
 * публичный `Value.sessionRef` — непрозрачная ссылка вместо ключа, корневые GUID выданы, ключа, имени и пароля в выдаче нет.
 */
async function sessionOpenCycle(op: Operation, golden: GoldenEntry, version: SoapVersion): Promise<CycleOutcome> {
  // `as`: реквизиты golden — строки.
  const credentials = { username: golden.typedInput.userName as string, password: golden.typedInput.password as string };
  const kit = sessionRig({ version, credentials, replies: [sessionOpenReply({ method: op.name, version })] });
  const frame: CycleFrame = await kit.run(op, typedWithout(golden, ['userName', 'password']));
  assert.equal(kit.calls.length, 1, `${op.name}: S0 — один POST`);
  assert.equal(frame.isError, undefined, `${op.name}: успешное открытие`);
  const { data } = frame.structuredContent as { readonly data: OpenedSessionData };   // `as`: у успешного открытия данные — запись SessionResult
  assert.deepEqual([data.Result, typeof data.Value.sessionRef, data.Value.RootOrgUnitID, data.Value.RootTerritoryID, 'SessionID' in data.Value], [0, 'string', SKEYS.root, SKEYS.territory, false], `${op.name}: ссылка вместо ключа, корневые GUID выданы`);
  assert.equal(frame.structuredContent.mcp!.warnings, undefined, `${op.name}: замена ключа ссылкой — не опускание поля`);
  return { posts: [bodyOfFirst(kit)], expectedPosts: [golden.bodies[version]], ...outputOf(kit, frame, [SKEYS.session, credentials.username, credentials.password]) };
}

/** Операторский сеанс, S2 touch (`lifecycle.touch`, вид `session`): один POST по ссылке сеанса, тело = golden, код 0 — успех; ссылка остаётся пригодной. */
async function sessionTouchCycle(op: Operation, golden: GoldenEntry, version: SoapVersion): Promise<CycleOutcome> {
  const kit = sessionRig({ version, replies: [continueReply(0, version)] });
  const ref = kit.openRef(golden.typedInput.sessionID as string);   // `as`: ключ сеанса golden — строка GUID
  const frame: CycleFrame = await kit.run(op, { [op.refs[0]!.arg]: ref });   // `!`: у touch есть ссылка сеанса
  assert.equal(kit.calls.length, 1, `${op.name}: touch — один POST`);
  assert.deepEqual([frame.isError, frame.structuredContent.data], [undefined, 0], `${op.name}: код 0 — успех`);
  assert.doesNotThrow(() => kit.refs.resolve(ref, 'session'), `${op.name}: ссылка после продления пригодна`);
  return { posts: [bodyOfFirst(kit)], expectedPosts: [golden.bodies[version]], ...outputOf(kit, frame, [golden.typedInput.sessionID as string]) };
}

/**
 * Операторский сеанс, S2 закрыватель операторского сеанса (`lifecycle.close`, вид `session`; пустой ответ): один POST, тело = golden, подтверждённое закрытие инвалидирует ссылку сеанса и дочернюю ссылку отчёта
 * (повторное использование — `ref_invalid` без POST), результат несёт предупреждение child_resources_may_remain.
 */
async function sessionCloseCycle(op: Operation, golden: GoldenEntry, version: SoapVersion): Promise<CycleOutcome> {
  const kit = sessionRig({ version, replies: [sessionCloseReply(version)] });
  const ref = kit.openRef(golden.typedInput.sessionID as string);   // `as`: ключ сеанса golden — строка GUID
  const child = kit.reportRef(ref);
  const frame: CycleFrame = await kit.run(op, { [op.refs[0]!.arg]: ref });   // `!`: у закрывателя есть ссылка сеанса
  assert.equal(kit.calls.length, 1, `${op.name}: close — один POST`);
  assert.equal(frame.isError, undefined, `${op.name}: подтверждённое закрытие`);
  assert.ok(frame.structuredContent.mcp!.warnings!.some((warning) => warning.code === 'child_resources_may_remain'), `${op.name}: предупреждение о дочерних ресурсах`);
  const again: CycleFrame = await kit.run(op, { [op.refs[0]!.arg]: ref });   // кадр с необязательным `error`: проверяется как отказ ниже
  assert.deepEqual([again.isError, again.structuredContent.error!.code, kit.calls.length], [true, 'ref_invalid', 1], `${op.name}: ссылка после закрытия — ref_invalid без POST`);
  assert.throws(() => kit.refs.resolve(child, 'report'), { code: 'ref_invalid' }, `${op.name}: дочерняя ссылка инвалидирована`);
  return { posts: [bodyOfFirst(kit)], expectedPosts: [golden.bodies[version]], ...outputOf(kit, frame, [golden.typedInput.sessionID as string]) };
}

/** Публикует ссылки операции (родитель раньше дочерней; ключ — значение golden поля-приёмника) и возвращает аргументы-ссылки. */
export function publishRefs(kit: { readonly refs: RefStore }, op: Operation, golden: GoldenEntry): Record<string, string> {
  const out: Record<string, string> = {};
  const ordered = [...op.refs].sort((a, b) => (a.parentArg === undefined ? 0 : 1) - (b.parentArg === undefined ? 0 : 1));
  for (const ref of ordered) {
    const parent = ref.parentArg === undefined ? undefined : kit.refs.resolve(out[ref.parentArg]!, op.refs.find((other) => other.arg === ref.parentArg)!.kind);   // `!`: родитель опубликован раньше дочерней ссылки
    out[ref.arg] = kit.refs.publish(kit.refs.prepare(kit.refs.reserve(ref.kind, parent), golden.typedInput[ref.wire] as string));   // `as`: ключ golden — строка GUID
  }
  return out;
}

/** Объявлен ли результат операции типом `BaseResult` (тогда по WSDL допустимы производные результаты). */
export const declaresBaseResult = (op: Operation): boolean => op.projection.result !== null && op.response.fields.find((field) => field.name.local === op.projection.result)!.type.local === 'BaseResult';   // `!`: поле результата объявлено в ответе

const SYNTH = Object.freeze({ key: '99999999-9999-4999-8999-999999999999', root: '88888888-8888-4888-8888-888888888888', territory: '77777777-7777-4777-8777-777777777777' });
const derived = (op: Operation, type: string, inner: string) => wrap(op.projection.result!, inner).replace(`<${op.projection.result}>`, `<${op.projection.result} ${XSI} i:type="${type}">`);
const session = (value: { key: string; root: string; territory: string }) => `${tag('Result', 0)}${wrap('Value', `${tag('SessionID', value.key)}${tag('RootOrgUnitID', value.root)}${tag('RootTerritoryID', value.territory)}`)}`;

/** Вызов с заданным ответом метода: S1 — внутренний цикл штатного stdio, S2/S3 — rig. Возвращает { frame, text } (текст — всё, что ушло бы в stdout). */
async function callWith(op: Operation, contents: string, golden: GoldenEntry): Promise<{ frame: CycleFrame; text: string }> {
  const reply = xmlReply(op.name, contents);
  if (op.sessionClass === 'S1') {
    const run = await runKernel({ argv: [...S1_ARGV, `--allow-rule=name:${op.name}`], messages: [toolCall(2, op.name, typedWithout(golden, op.refs.map((ref) => ref.wire)))], registry: asRegistry(op),
      fixture: { replies: [openReply('1.1', golden.typedInput.sessionID as string), reply, closeReply('1.1')] } });   // `as`: ключ сеанса golden — строка GUID
    return { frame: run.frames.find((frame) => frame.id === 2)!.result as CycleFrame, text: run.stdout + run.stderr };
  }
  const kit = rig({ internalSession: 'deny', replies: [reply] });
  const frame = await kit.run(op, { ...typedWithout(golden, op.refs.map((ref) => ref.wire)), ...publishRefs(kit, op, golden) });
  return { frame, text: JSON.stringify(frame) };
}

/**
 * для операции с результатом `BaseResult`: (1) производный `SessionResult` не отклоняется, поле `Value.SessionID` опущено (в data, выдаче и stderr), сохранены `$type`, `Result`,
 * оба корневых GUID, добавлено предупреждение `service_key_omitted`, ВЕСЬ ответ валиден по публичной выходной схеме операции; (2) тот же ключ в другом поле — отказ проверкой отражения;
 * (3) безопасные `ObjectResult` и `EventsHistoryResult` сохраняются со всеми полями и `$type`; (4) `Result≠0` у производного — rejected; (5) неизвестный `xsi:type` — ошибка разбора.
 */
/** callWith для ответов, которые обязаны пройти без ошибки: кадр ошибки (нестабильный сбой под нагрузкой) печатает код, фазу и исход, а не падает TypeError на отсутствующем `data`. */
async function callWithIntact(op: Operation, xml: string, golden: GoldenEntry) {
  const result = await callWith(op, xml, golden);
  const error = result.frame.structuredContent?.error;
  assert.equal(result.frame.isError, undefined, `${op.name}: неожиданный кадр ошибки (code=${error?.code} phase=${error?.phase} outcome=${error?.outcome} limit=${JSON.stringify(error?.limit ?? null)})`);
  return result;
}

export async function assertDerivedResultSafety(op: Operation, golden: GoldenEntry): Promise<void> {
  assert.ok(declaresBaseResult(op), `${op.name}: результат не объявлен BaseResult`);
  const budget = { maxIssues: 20, maxDepth: 64, maxSteps: 100_000 };
  const valid = (frame: CycleFrame) => assert.deepEqual((validateJson as ValidateJson)(op.outputSchema, frame.structuredContent, budget), [], `${op.name}: ответ невалиден по публичной схеме выхода`);
  const ok = await callWithIntact(op, derived(op, 'SessionResult', session(SYNTH)), golden);
  assert.equal(ok.frame.isError, undefined, `${op.name}: SessionResult не отклоняется`);
  const body = ok.frame.structuredContent;
  assert.deepEqual(body.data, { $type: 'SessionResult', Result: 0, Value: { RootOrgUnitID: SYNTH.root, RootTerritoryID: SYNTH.territory } }, `${op.name}: ключ сеанса опущен, корневые GUID сохранены`);
  assert.ok(body.mcp!.warnings!.some((warning) => warning.code === 'service_key_omitted' && typeof warning.message === 'string'), `${op.name}: предупреждение service_key_omitted`);
  assert.ok(!ok.text.includes(SYNTH.key) && !JSON.stringify(body).includes(SYNTH.key), `${op.name}: ключ не выдаётся`);
  valid(ok.frame);
  const reflected = await callWith(op, derived(op, 'SessionResult', session({ ...SYNTH, root: SYNTH.key })), golden);
  assert.deepEqual([reflected.frame.isError, reflected.frame.structuredContent.error?.code, 'data' in reflected.frame.structuredContent], [true, 'unsafe_output', false], `${op.name}: отражение ключа в другом поле`);
  assert.ok(!reflected.text.includes(SYNTH.key));
  const object = await callWithIntact(op, derived(op, 'ObjectResult', `${tag('Result', 0)}<Value ${XSI} ${MS_XS} i:type="xs:string">обычная строка</Value>`), golden);
  // `as`: производный результат — запись с `$type` и значением.
  assert.deepEqual([object.frame.isError, (object.frame.structuredContent.data as DerivedData).$type, (object.frame.structuredContent.data as DerivedData).Value.lexical], [undefined, 'ObjectResult', 'обычная строка'], `${op.name}: безопасный ObjectResult сохранён`);
  valid(object.frame);
  const history = await callWithIntact(op, derived(op, 'EventsHistoryResult', `${tag('Result', 0)}<Value><Events/></Value>`), golden);
  // `as`: производный результат — запись с `$type` и значением.
  assert.deepEqual([history.frame.isError, (history.frame.structuredContent.data as DerivedData).$type, (history.frame.structuredContent.data as DerivedData).Value], [undefined, 'EventsHistoryResult', { Events: [] }], `${op.name}: безопасный EventsHistoryResult сохранён`);
  valid(history.frame);
  const refused = await callWith(op, derived(op, 'GuidResult', `${tag('Result', -1)}${tag('ErrorMessage', 'нет доступа')}${tag('Value', SYNTH.root)}`), golden);
  const refusedData = { $type: 'GuidResult', Result: -1, ErrorMessage: 'нет доступа', Value: SYNTH.root };
  assert.deepEqual([refused.frame.isError, refused.frame.structuredContent.mcp!.outcome, refused.frame.structuredContent.data, JSON.parse(refused.frame.content[0].text).data],
    [true, 'rejected', refusedData, refusedData], `${op.name}: Result≠0 у производного — rejected с точными данными`);
  const unknown = await callWith(op, derived(op, 'NoSuchResultType', tag('Result', 0)), golden);
  assert.equal(unknown.frame.isError, true, `${op.name}: неизвестный xsi:type — ошибка`);
  assert.ok(['xml_invalid', 'bad_receipt'].includes(unknown.frame.structuredContent.error!.code), `${op.name}: ошибка разбора ответа (xml_invalid; для значимой записи — bad_receipt)`);
  assert.equal('data' in unknown.frame.structuredContent, false);
}
