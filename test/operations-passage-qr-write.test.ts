// Роли группового прохода и группы расширенных QR (S1-записи): вход и выход пяти операций на ШТАТНОМ реестре и макете SOAP на loopback (внутрипроцессный stdio-кадр,
// обе версии SOAP там, где важен провод). CreatePassageRole (GuidResult), SavePassageRole, DeletePassageRole, CreateAdvancedQRGroup, DeleteAdvancedQRGroup (BaseResult; Delete* — destructive).
// Первые записи образца: значимый исход (квитанция есть / нет), отказ службы ≠ отказ настроек, отказ службы по записи, пропуск результата (receipt_absent), потеря результата. Производные результаты — общей проверкой — operations-contract.test.ts.
// Ожидаемые XML и значения составлены независимо от кода (test/helpers/expected-xml.ts, op-kit.ts). Отказы транспорта, утечки, ссылки сеанса, пределы — operations-passage-qr-transport.test.ts.
import assert from 'node:assert/strict';
import test from 'node:test';
import { REGISTRY } from '../src/registry.ts';
import type { Failure, JsonObject } from '../contracts/kernel.d.mts';
import { bodiesOf, callOnceFrame as callOnce, nilElement, runKernel, resultOf, s1Posts, stringResult, tag, toolCall, wrap } from './helpers/op-kit.ts';
import type { FieldEntry } from './helpers/expected-xml.ts';
import type { CycleFrame } from './helpers/op-cycles.ts';

const VERSIONS = ['1.1', '1.2'] as const;
/** Данные квитанции записи (BaseResult/GuidResult), читаемые поимённо. */
type ReceiptData = { readonly Result?: unknown; readonly ErrorMessage?: unknown; readonly Value?: unknown };
/** Служебные сведения ответа; `dataState` в общем типе кадра не описан. */
type McpInfo = NonNullable<CycleFrame['structuredContent']['mcp']> & { readonly dataState?: string };
type RoleFields = { ID?: string | undefined; NAME?: string | undefined; DESCRIPTION?: string | undefined };
/** Операция таблицы: типовые аргументы, ожидаемые поля запроса, риск; `guid` — результат GuidResult. */
type Op = { name: string; args: JsonObject; fields: readonly FieldEntry[]; risk: string; guid?: true };
type NameArgs = readonly [name: string, args: unknown];
const G = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const ROLE_ID = G(0xa1);
const ZERO = '00000000-0000-0000-0000-000000000000';
// `as`: data кадра — запись результата записи; `mcp` присутствует во всех ветвях, кроме отказа до сети, и дополняется dataState.
const data = (frame: CycleFrame) => frame.structuredContent.data as ReceiptData;
const mcp = (frame: CycleFrame) => frame.structuredContent.mcp as McpInfo;
const errorOf = (frame: CycleFrame) => frame.structuredContent.error!;   // `!`: вызывается только там, где по замыслу теста ответ — отказ ядра
/** Разметка Result, ErrorMessage?, Value? у GuidResult и BaseResult (WSDL: одна и та же цепочка полей). */
const receipt = stringResult;
/** Поле `role` ожидаемого XML: [имя, значение] с вложенными полями записи PassageRole в порядке WSDL (undefined — поле пропущено). */
const roleField = ({ ID, NAME, DESCRIPTION }: RoleFields): FieldEntry => ['role', [['ID', ID], ['NAME', NAME], ['DESCRIPTION', DESCRIPTION]]];

/** Пять операций: типовые аргументы, ожидаемые поля запроса (после sessionID), риск, исход по умолчанию. */
const OPS: readonly Op[] = [
  { name: 'CreatePassageRole', args: { role: { ID: ROLE_ID, NAME: 'Охрана', DESCRIPTION: 'Группа' } }, fields: [roleField({ ID: ROLE_ID, NAME: 'Охрана', DESCRIPTION: 'Группа' })], risk: 'write', guid: true },
  { name: 'SavePassageRole', args: { role: { ID: ROLE_ID, NAME: 'Охрана', DESCRIPTION: 'Группа' } }, fields: [roleField({ ID: ROLE_ID, NAME: 'Охрана', DESCRIPTION: 'Группа' })], risk: 'write' },
  { name: 'DeletePassageRole', args: { roleID: ROLE_ID }, fields: [['roleID', ROLE_ID]], risk: 'destructive' },
  { name: 'CreateAdvancedQRGroup', args: { groupID: 7, groupName: 'Группа QR', territories: [G(1), G(2)] }, fields: [['groupID', '7'], ['groupName', 'Группа QR'], ['territories', [['guid', G(1)], ['guid', G(2)]]]], risk: 'write' },
  { name: 'DeleteAdvancedQRGroup', args: { groupID: 7 }, fields: [['groupID', '7']], risk: 'destructive' },
];
const ok = (op: Op, extra = {}) => receipt(op.name, { result: 0, ...(op.guid ? { value: G(0xe1) } : {}), ...extra });

// ───────────── точные POST, все поля ответа ─────────────

test('пять операций: точный POST внутреннего цикла в обеих версиях SOAP (вход, метод по WSDL, закрытие), успех Result=0 без isError, все поля результата (Result, ErrorMessage, Value у GuidResult) под WSDL-именами', async () => {
  for (const op of OPS) for (const version of VERSIONS) {
    const { run, frame } = await callOnce({ name: op.name, args: op.args, version, contents: ok(op) });
    assert.equal(run.code, 0, op.name);
    assert.equal(frame.isError, undefined, `${op.name} SOAP ${version}`);
    assert.deepEqual(data(frame), op.guid ? { Result: 0, Value: G(0xe1) } : { Result: 0 }, op.name);
    assert.deepEqual(bodiesOf(run), s1Posts(version, op.name, op.fields), `${op.name} SOAP ${version}: три POST точно`);
    assert.equal(frame.content[0].text, JSON.stringify(frame.structuredContent), 'content — полная копия structuredContent');
    const all = await callOnce({ name: op.name, args: op.args, version, contents: ok(op, { message: 'выполнено' }) });
    assert.deepEqual(data(all.frame), op.guid ? { Result: 0, ErrorMessage: 'выполнено', Value: G(0xe1) } : { Result: 0, ErrorMessage: 'выполнено' }, `${op.name}: все поля результата`);
  }
});

test('CreatePassageRole: GuidResult.Value — как пришёл (регистр шестнадцатеричных цифр сохраняется, нулевой GUID — обычное значение); Value обязателен по WSDL', async () => {
  const op = OPS[0]!;   // `!`: индексы OPS — в пределах таблицы из пяти операций
  for (const value of ['0A0B0C0D-0E0F-4A0B-8C0D-0E0F0A0B0C0D', '0a0b0c0d-0e0f-4a0b-8c0d-0e0f0a0b0c0d', ZERO]) {
    const { frame } = await callOnce({ name: op.name, args: op.args, contents: receipt(op.name, { result: 0, value }) });
    assert.deepEqual([frame.isError, data(frame)], [undefined, { Result: 0, Value: value }]);
  }
});

// ───────────── вход: PassageRole, short, массив, пропуск ≠ "" ─────────────

const ROLE_CASES: readonly (readonly [label: string, role: RoleFields])[] = [
  ['нулевой ID, NAME и DESCRIPTION пропущены', { ID: ZERO }],
  ['заданный ID, NAME и DESCRIPTION — пустые строки (≠ пропуск)', { ID: ROLE_ID, NAME: '', DESCRIPTION: '' }],
  ['NAME задан, DESCRIPTION пропущен', { ID: ROLE_ID, NAME: 'Только имя' }],
  ['DESCRIPTION задан, NAME пропущен', { ID: ROLE_ID, DESCRIPTION: 'Только описание' }],
  ['длинные юникодные значения и разметка', { ID: ROLE_ID.toUpperCase(), NAME: `${'Ж'.repeat(300)}😀`, DESCRIPTION: '<&>"\' текст ' }],
];

test('CreatePassageRole и SavePassageRole: role — пропуск / "" / юникод различаются на проводе (ID, NAME?, DESCRIPTION? в порядке WSDL), нулевой ID допустим, регистр GUID сохраняется; обе версии SOAP', async () => {
  for (const name of ['CreatePassageRole', 'SavePassageRole']) {
    const op = OPS.find((item) => item.name === name)!;   // `!`: имя взято из таблицы OPS
    for (const [label, role] of ROLE_CASES) for (const version of VERSIONS) {
      const { run, frame } = await callOnce({ name, args: { role }, version, contents: ok(op) });
      assert.equal(frame.isError, undefined, `${name}: ${label}`);
      assert.deepEqual(bodiesOf(run), s1Posts(version, name, [roleField(role)]), `${name} SOAP ${version}: ${label}`);
    }
  }
});

test('CreatePassageRole и SavePassageRole: role пропущен целиком (minOccurs=0) — запрос без элемента role; поведение службы MCP не предсказывает', async () => {
  for (const name of ['CreatePassageRole', 'SavePassageRole']) {
    const { run, frame } = await callOnce({ name, args: {}, contents: ok(OPS.find((item) => item.name === name)!) });
    assert.equal(frame.isError, undefined, name);
    assert.deepEqual(bodiesOf(run), s1Posts('1.1', name, []), `${name}: без элемента role`);
  }
});

test('DeletePassageRole: нулевой и ненулевой GUID, регистр сохраняется, ровно один POST метода; обе версии SOAP', async () => {
  for (const roleID of [ZERO, ROLE_ID, 'AABBCCDD-0E0F-4A0B-8C0D-0E0F0A0B0C0D']) for (const version of VERSIONS) {
    const { run } = await callOnce({ name: 'DeletePassageRole', args: { roleID }, version, contents: ok(OPS[2]!) });
    assert.deepEqual(bodiesOf(run), s1Posts(version, 'DeletePassageRole', [['roleID', roleID]]), `SOAP ${version}`);
  }
});

test('CreateAdvancedQRGroup: groupID −32768, 0, 32767 (границы xs:short); groupName пропущен / "" / юникод; territories пропущен / [] / много GUID (порядок и повторы сохраняются) — разные точные XML обеих версий', async () => {
  const many = Array.from({ length: 40 }, (_, i) => G(i % 5));
  const cases: readonly (readonly [args: unknown, fields: readonly FieldEntry[]])[] = [
    [{ groupID: -32768 }, [['groupID', '-32768']]],
    [{ groupID: 0, groupName: '' }, [['groupID', '0'], ['groupName', '']]],
    [{ groupID: 32767, groupName: 'Гараж &<>', territories: [] }, [['groupID', '32767'], ['groupName', 'Гараж &<>'], ['territories', []]]],
    [{ groupID: 1, territories: many }, [['groupID', '1'], ['territories', many.map((guid): FieldEntry => ['guid', guid])]]],
    [{ groupID: -1, groupName: 'Я'.repeat(500), territories: [G(9), G(3), G(9)] }, [['groupID', '-1'], ['groupName', 'Я'.repeat(500)], ['territories', [['guid', G(9)], ['guid', G(3)], ['guid', G(9)]]]]],
  ];
  for (const [args, fields] of cases) for (const version of VERSIONS) {
    const { run, frame } = await callOnce({ name: 'CreateAdvancedQRGroup', args, version, contents: ok(OPS[3]!) });
    assert.equal(frame.isError, undefined, JSON.stringify(args).slice(0, 60));
    assert.deepEqual(bodiesOf(run), s1Posts(version, 'CreateAdvancedQRGroup', fields), `SOAP ${version}: ${JSON.stringify(args).slice(0, 60)}`);
  }
});

test('DeleteAdvancedQRGroup: границы xs:short (−32768, 0, 32767) — точные XML обеих версий, ровно один POST метода', async () => {
  for (const groupID of [-32768, 0, 32767]) for (const version of VERSIONS) {
    const { run } = await callOnce({ name: 'DeleteAdvancedQRGroup', args: { groupID }, version, contents: ok(OPS[4]!) });
    assert.deepEqual(bodiesOf(run), s1Posts(version, 'DeleteAdvancedQRGroup', [['groupID', String(groupID)]]), `SOAP ${version}`);
  }
});

// ───────────── отказ службы ≠ отказ настроек ─────────────

test('Result=-1 с ErrorMessage и Result=1 — отказ службы (isError, outcome rejected, точные Result и текст); значения >0 не называются документированными кодами; ведущие нули и пробелы Result по XSD; запрос отправлен один раз', async () => {
  for (const op of OPS) {
    const refused = await callOnce({ name: op.name, args: op.args, contents: receipt(op.name, { result: -1, message: 'нет прав', ...(op.guid ? { value: ZERO } : {}) }) });
    assert.deepEqual([refused.frame.isError, mcp(refused.frame).outcome], [true, 'rejected'], op.name);
    assert.deepEqual(data(refused.frame), op.guid ? { Result: -1, ErrorMessage: 'нет прав', Value: ZERO } : { Result: -1, ErrorMessage: 'нет прав' }, `${op.name}: Value отказа выдаётся как пришёл (ключом созданной роли не является)`);
    assert.equal(refused.run.posts.length, 3, `${op.name}: вход, метод, закрытие — повторов нет`);
    const reserved = await callOnce({ name: op.name, args: op.args, contents: receipt(op.name, { result: 1, ...(op.guid ? { value: ZERO } : {}) }) });
    assert.deepEqual([reserved.frame.isError, mcp(reserved.frame).outcome, data(reserved.frame).Result], [true, 'rejected', 1], `${op.name}: Result=1 — отказ с точным кодом`);
    for (const lexical of ['+007', ' 7 ', '007']) {
      const padded = await callOnce({ name: op.name, args: op.args, contents: receipt(op.name, { result: lexical, ...(op.guid ? { value: ZERO } : {}) }) });
      assert.deepEqual([padded.frame.isError, data(padded.frame).Result], [true, 7], `${op.name}: Result ${JSON.stringify(lexical)} читается по XSD как 7`);
    }
  }
});

test('отказ службы (rejected) отличается от отказа до сети: неверные аргументы дают invalid_arguments с исходом not_sent и ноль POST, а не rejected', async () => {
  const { run, frame } = await callOnce({ name: 'DeleteAdvancedQRGroup', args: { groupID: 40000 }, replies: [] });
  assert.deepEqual([frame.isError, errorOf(frame).code, errorOf(frame).outcome, errorOf(frame).closeState, 'mcp' in frame.structuredContent], [true, 'invalid_arguments', 'not_sent', 'not_attempted', false]);
  assert.deepEqual([run.counters.tcp, run.counters.posts], [0, 0]);
});

// ───────────── значимый вызов без квитанции: исход неизвестен ─────────────

test('ответ метода без элемента …Result — исход неизвестен (isError, mcp.outcome unknown, dataState absent, предупреждение receipt_absent, data нет); три POST, повторов нет', async () => {
  for (const op of OPS) {
    const { run, frame } = await callOnce({ name: op.name, args: op.args, contents: '' });
    assert.deepEqual([frame.isError, mcp(frame).outcome, mcp(frame).dataState, 'data' in frame.structuredContent], [true, 'unknown', 'absent', false], op.name);
    assert.deepEqual(mcp(frame).warnings!.map((warning) => warning.code), ['receipt_absent'], op.name);   // `!`: у ответа без квитанции предупреждения есть
    assert.equal(run.posts.length, 3, `${op.name}: метод отправлен один раз`);
  }
});

test('квитанция повреждена: xsi:nil результата, нет Result, Result не число — bad_receipt с исходом unknown и без data (запись не объявляется ни выполненной, ни отклонённой)', async () => {
  for (const op of OPS) {
    const broken = [nilElement(`${op.name}Result`), wrap(`${op.name}Result`, tag('ErrorMessage', 'x')), wrap(`${op.name}Result`, tag('Result', 'abc')), wrap(`${op.name}Result`, tag('Result', '')), wrap(`${op.name}Result`, tag('Result', '1.5'))];
    for (const contents of broken) {
      const { frame } = await callOnce({ name: op.name, args: op.args, contents });
      assert.deepEqual([frame.isError, errorOf(frame).code, errorOf(frame).outcome, 'data' in frame.structuredContent], [true, 'bad_receipt', 'unknown', false], `${op.name}: ${contents.slice(0, 50)}`);
    }
  }
});

test('Result=0 без обязательного GuidResult.Value — ответ невалиден по WSDL (xml_invalid), но служба подтвердила запись: исход executed_unreadable, а не rejected и не unknown; data нет', async () => {
  const { frame } = await callOnce({ name: 'CreatePassageRole', args: OPS[0]!.args, contents: receipt('CreatePassageRole', { result: 0 }) });
  assert.deepEqual([frame.isError, errorOf(frame).code, errorOf(frame).outcome, 'data' in frame.structuredContent], [true, 'xml_invalid', 'executed_unreadable', false]);
});

test('CreatePassageRole: Value не GUID по шаблону XSD — ответ невалиден (xml_invalid, без data); у подтверждённой записи исход executed_unreadable', async () => {
  const { frame } = await callOnce({ name: 'CreatePassageRole', args: OPS[0]!.args, contents: receipt('CreatePassageRole', { result: 0, value: 'не-guid' }) });
  assert.deepEqual([frame.isError, errorOf(frame).code, errorOf(frame).outcome, 'data' in frame.structuredContent], [true, 'xml_invalid', 'executed_unreadable', false]);
});

test('ответ с неизвестным полем результата при ПОЛОЖИТЕЛЬНОЙ квитанции (Result=0) — xml_invalid и ТОЧНО executed_unreadable (подтверждённое изменение с нечитаемым ответом не выглядит как неподтверждённая операция), data нет; при отказе (Result=-1) исход rejected', async () => {
  for (const op of OPS) {
    const guid = op.guid ? tag('Value', G(0xe1)) : '';
    const confirmed = await callOnce({ name: op.name, args: op.args, contents: wrap(`${op.name}Result`, `${tag('Result', 0)}${guid}${tag('EXTRA', '1')}`) });
    assert.deepEqual([confirmed.frame.isError, errorOf(confirmed.frame).code, errorOf(confirmed.frame).outcome, 'data' in confirmed.frame.structuredContent], [true, 'xml_invalid', 'executed_unreadable', false], `${op.name}: лишнее поле при Result=0`);
    assert.equal(confirmed.run.posts.length, 3, `${op.name}: повторов нет`);
    const refused = await callOnce({ name: op.name, args: op.args, contents: wrap(`${op.name}Result`, `${tag('Result', -1)}${guid}${tag('EXTRA', '1')}`) });
    assert.deepEqual([refused.frame.isError, refused.frame.structuredContent.mcp!.outcome, refused.frame.structuredContent.data], [true, 'rejected', { Result: -1 }], `${op.name}: лишнее поле при Result=-1`);
  }
});

test('неизвестный xsi:type результата (квитанция не доказана) — bad_receipt и исход unknown, а не executed_unreadable; запись не объявляется ни выполненной, ни отклонённой', async () => {
  for (const op of OPS.filter((item) => !item.guid)) {
    const typed = `<${op.name}Result xmlns:i="http://www.w3.org/2001/XMLSchema-instance" i:type="НетТакогоТипа">${tag('Result', 0)}</${op.name}Result>`;
    const { frame } = await callOnce({ name: op.name, args: op.args, contents: typed });
    assert.deepEqual([frame.isError, errorOf(frame).code, errorOf(frame).outcome, 'data' in frame.structuredContent], [true, 'bad_receipt', 'unknown', false], op.name);
  }
});

// ───────────── неверные аргументы — ноль сети ─────────────

const BAD: readonly NameArgs[] = [
  ['CreatePassageRole', { role: { ID: 'не-guid' } }], ['CreatePassageRole', { role: {} }], ['CreatePassageRole', { role: { ID: ROLE_ID, NAME: null } }], ['CreatePassageRole', { role: null }],
  ['CreatePassageRole', { role: { ID: ROLE_ID, ЛИШНЕЕ: 1 } }], ['CreatePassageRole', { role: { ID: ROLE_ID, NAME: 5 } }], ['CreatePassageRole', { role: { ID: '00000000-0000-4000-8000-00000000000' } }],
  ['CreatePassageRole', { role: { ID: ROLE_ID, $type: 'СтранныйТип' } }], ['CreatePassageRole', { role: 'строка' }], ['CreatePassageRole', { лишний: 1 }], ['CreatePassageRole', { sessionRef: 'чужая', role: { ID: ROLE_ID } }],
  ['SavePassageRole', { role: { ID: 'zzz' } }], ['SavePassageRole', { role: { NAME: 'нет ID' } }], ['SavePassageRole', { role: { ID: ROLE_ID, DESCRIPTION: null } }], ['SavePassageRole', { role: [] }], ['SavePassageRole', { sessionRef: 7 }],
  ['DeletePassageRole', {}], ['DeletePassageRole', { roleID: 'zzz' }], ['DeletePassageRole', { roleID: null }], ['DeletePassageRole', { roleID: ROLE_ID, лишний: 1 }], ['DeletePassageRole', { sessionRef: 'чужая', roleID: ROLE_ID }],
  ['CreateAdvancedQRGroup', {}], ['CreateAdvancedQRGroup', { groupID: 32768 }], ['CreateAdvancedQRGroup', { groupID: -32769 }], ['CreateAdvancedQRGroup', { groupID: 1.5 }], ['CreateAdvancedQRGroup', { groupID: '1' }], ['CreateAdvancedQRGroup', { groupID: null }],
  ['CreateAdvancedQRGroup', { groupID: 1, groupName: null }], ['CreateAdvancedQRGroup', { groupID: 1, territories: null }], ['CreateAdvancedQRGroup', { groupID: 1, territories: ['не-guid'] }], ['CreateAdvancedQRGroup', { groupID: 1, territories: [null] }],
  ['CreateAdvancedQRGroup', { groupID: 1, territories: G(1) }], ['CreateAdvancedQRGroup', { groupID: 1, лишний: 1 }], ['CreateAdvancedQRGroup', { groupID: 1, sessionRef: 'чужая' }],
  ['DeleteAdvancedQRGroup', {}], ['DeleteAdvancedQRGroup', { groupID: 32768 }], ['DeleteAdvancedQRGroup', { groupID: -32769 }], ['DeleteAdvancedQRGroup', { groupID: 1.5 }], ['DeleteAdvancedQRGroup', { groupID: '7' }], ['DeleteAdvancedQRGroup', { groupID: 1, лишний: 1 }],
  ['DeleteAdvancedQRGroup', { groupID: 1, sessionRef: 'чужая' }],
];

test('неверные аргументы всех пяти операций (GUID, тип, short вне диапазона, nil у не-nillable, чужие поля role, $type, чужая ссылка): отказ до сети — код ошибки, исход not_sent, ноль POST и ноль TCP', async () => {
  for (const [name, args] of BAD) {
    const { run, frame } = await callOnce({ name, args, replies: [] });
    const text = `${name} ${JSON.stringify(args).slice(0, 80)}`;
    assert.equal(frame.isError, true, text);
    assert.ok(['invalid_arguments', 'ref_invalid'].includes(errorOf(frame).code), `${text}: ${errorOf(frame).code}`);
    assert.deepEqual([errorOf(frame).outcome, errorOf(frame).closeState], ['not_sent', 'not_attempted'], text);
    assert.deepEqual([run.counters.tcp, run.counters.posts], [0, 0], `${text}: сеть не использовалась`);
  }
});

test('null у необязательного не-nillable поля (NAME, DESCRIPTION, groupName, territories) — invalid_arguments с подсказкой «опустите поле» (reason omit_field); значение не отражается', async () => {
  for (const [name, args] of [['CreatePassageRole', { role: { ID: ROLE_ID, NAME: null } }], ['SavePassageRole', { role: { ID: ROLE_ID, DESCRIPTION: null } }], ['CreateAdvancedQRGroup', { groupID: 1, groupName: null }], ['CreateAdvancedQRGroup', { groupID: 1, territories: null }], ['CreatePassageRole', { role: null }]] as const) {
    const { frame } = await callOnce({ name, args, replies: [] });
    assert.deepEqual([errorOf(frame).code, errorOf(frame).reason], ['invalid_arguments', 'omit_field'], name);
  }
});

test('без --internal-session=allow и без sessionRef: вызов отвергается до сети (internal_session_denied, исход not_sent, ноль POST); по умолчанию внутренний сеанс запрещён', async () => {
  for (const op of OPS) {
    const run = await runKernel({ argv: ['--catalog=2026.09', '--allow-insecure-http', `--allow-rule=name:${op.name}`], messages: [toolCall(2, op.name, op.args)], fixture: { replies: [] } });
    const frame = resultOf(run) as CycleFrame;   // `as`: result ответа tools/call имеет форму кадра результата
    assert.deepEqual([frame.isError, errorOf(frame).code, errorOf(frame).outcome], [true, 'internal_session_denied', 'not_sent'], op.name);
    assert.deepEqual([run.counters.tcp, run.counters.posts], [0, 0], op.name);
  }
});

// ───────────── метаданные: аннотации, риск, описание ─────────────

test('записи объявлены честно: write → destructiveHint=false, destructive → destructiveHint=true, readOnlyHint=false и idempotentHint=false у всех пяти; описание ≤400 символов и называет изменение данных службы; MCP не обещает откат', () => {
  for (const op of OPS) {
    const entry = REGISTRY.find((item) => item.name === op.name)!.operation!;   // `!`: имя взято из реестра, у всех записей есть operation
    assert.deepEqual([entry.risk, entry.effect, entry.changesData, entry.sessionClass], [op.risk, op.risk, true, 'S1'], op.name);
    assert.deepEqual([entry.annotations.readOnlyHint, entry.annotations.idempotentHint, entry.annotations.destructiveHint, entry.annotations.openWorldHint], [false, false, op.risk === 'destructive', true], op.name);
    assert.ok([...entry.description].length <= 400, `${op.name}: ${[...entry.description].length}`);
    assert.match(entry.description, /меняет данные службы|Удаление данных службы/, `${op.name}: предупреждение об изменении данных`);
    assert.ok(!/можно откатить|откат возможен|восстанавлива|вернёт назад/i.test(entry.description), `${op.name}: откат не обещается`);
    assert.deepEqual([entry.domain, [...entry.data]], ['identifier', ['access-policy']], op.name);
  }
});
