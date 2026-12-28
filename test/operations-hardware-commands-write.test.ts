// Аппаратные команды и удаления субъекта/подразделения (S1-операции): вход и выход четырёх операций с квитанцией BaseResult на ШТАТНОМ реестре и макете SOAP на loopback (внутрипроцессный stdio-кадр, обе версии SOAP там,
// где важен провод): SendHardwareCommand и SendVerificationCommand (hardware), DeletePerson и DeleteOrgUnit (destructive). GetAnyData — operations-any-data.test.ts.
//  • точные POST внутреннего цикла (3) в обеих версиях SOAP; все 12 кодов command и границы xs:int передаются неизменными, без подмены и белых списков; passAllow обе формы; нулевые GUID и регистр;
//  • (receipt_absent), bad_receipt, executed_unreadable, неверные аргументы (0 POST и 0 TCP), internal_session_denied; нет скрытых действий: ни чтений до и после, ни повторов, ни других соединений;
//  • метаданные (класс, аннотации, описание ≤400), листинг без сети, соответствие DeleteOrgUnit образцу ядра, предупреждения справочников (раздел 7.5 карточки) без обещаний о состоянии оборудования.
// Ожидаемые XML и значения составлены независимо от кода (test/helpers/expected-xml.ts, op-kit.ts). Отказы транспорта, утечки, ссылки сеанса, пределы — operations-hardware-commands-transport.test.ts.
import assert from 'node:assert/strict';
import test from 'node:test';
import { REGISTRY } from '../src/registry.ts';
import { REVISION } from '../src/kernel/revision.ts';
import { compilePolicy } from '../src/kernel/config.ts';
import { parseWithFlags } from './helpers/launch-file.ts';
import { DELETE_ORG_UNIT } from './helpers/integ-samples.ts';
import { CATALOG_FLAG, S1_ARGV, bodiesOf, callOnceFrame as callOnce, nilElement, runKernel, resultOf, s1Posts, stringResult, tag, toolCall, withServer, wrap } from './helpers/op-kit.ts';
import type { CycleFrame } from './helpers/op-cycles.ts';
import type { Warning } from '../contracts/kernel.d.mts';

/** Квитанция BaseResult в `data`; служебный блок выдачи и инструмент листинга — с полями, которые читает тест. */
type Receipt = { readonly Result: number; readonly ErrorMessage?: string };
type Mcp = { readonly outcome?: string | undefined; readonly warnings?: readonly Warning[] | undefined; readonly dataState?: string | undefined };
type ListedTool = { readonly name: string; readonly annotations: { readonly readOnlyHint: boolean; readonly idempotentHint: boolean; readonly destructiveHint: boolean; readonly openWorldHint: boolean } };

const VERSIONS = ['1.1', '1.2'] as const;
const G = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const TERRITORY = G(0xa1), PERSON = G(0xb2), UNIT = G(0xc3);
const ZERO = '00000000-0000-0000-0000-000000000000';
// `as`: data ответа записи — квитанция Receipt; `!`: тест читает mcp и error без проверки ветви выдачи (при отсутствии — TypeError, как и раньше) и берёт операцию из штатного реестра
const data = (frame: CycleFrame) => frame.structuredContent.data as Receipt;
const mcp = (frame: CycleFrame): Mcp => frame.structuredContent.mcp!;
const errorOf = (frame: CycleFrame) => frame.structuredContent.error!;
const entryOf = (name: string) => REGISTRY.find((item) => item.name === name)!.operation!;

/** Четыре операции: типовые аргументы, ожидаемые поля запроса (после sessionID), класс риска. */
const OPS = [
  { name: 'SendHardwareCommand', args: { territoryID: TERRITORY, command: 1 }, fields: [['territoryID', TERRITORY], ['command', '1']], risk: 'hardware' },
  { name: 'SendVerificationCommand', args: { territoryID: TERRITORY, personID: PERSON, passAllow: true }, fields: [['territoryID', TERRITORY], ['personID', PERSON], ['passAllow', 'true']], risk: 'hardware' },
  { name: 'DeletePerson', args: { personID: PERSON }, fields: [['personID', PERSON]], risk: 'destructive' },
  { name: 'DeleteOrgUnit', args: { orgUnitID: UNIT }, fields: [['orgUnitID', UNIT]], risk: 'destructive' },
] as const;
const ok = (op: { readonly name: string }, extra: { message?: string } = {}) => stringResult(op.name, { result: 0, ...extra });

// ───────────── ─────────────

test('четыре операции: точный POST внутреннего цикла в обеих версиях SOAP (вход, метод по WSDL, закрытие — ровно три, без чтений и повторов), успех Result=0 без isError, все поля результата под WSDL-именами', async () => {
  for (const op of OPS) for (const version of VERSIONS) {
    const { run, frame } = await callOnce({ name: op.name, args: op.args, version, contents: ok(op) });
    assert.equal(run.code, 0, op.name);
    assert.equal(frame.isError, undefined, `${op.name} SOAP ${version}`);
    assert.deepEqual(data(frame), { Result: 0 }, op.name);
    assert.deepEqual(bodiesOf(run), s1Posts(version, op.name, op.fields), `${op.name} SOAP ${version}: три POST точно`);
    assert.deepEqual([run.posts.length, run.counters.unexpected], [3, 0], `${op.name}: ни лишних запросов, ни непредвиденных соединений`);
    assert.equal(frame.content[0].text, JSON.stringify(frame.structuredContent), 'content — полная копия structuredContent');
    const all = await callOnce({ name: op.name, args: op.args, version, contents: ok(op, { message: 'принято' }) });
    assert.deepEqual(data(all.frame), { Result: 0, ErrorMessage: 'принято' }, `${op.name}: все поля результата`);
  }
});

test('SendHardwareCommand: все 12 кодов таблицы производителя (1…2048) и граничные xs:int (0, −1, 3, 4096, 2147483647, −2147483648) идут в <command> неизменными — без белого списка, суммы и подмены; обе версии SOAP', async () => {
  const codes = [1, 2, 4, 8, 16, 32, 64, 128, 256, 512, 1024, 2048, 0, -1, 3, 4096, 2147483647, -2147483648, 129, 3072];
  for (const command of codes) for (const version of VERSIONS) {
    const { run, frame } = await callOnce({ name: 'SendHardwareCommand', args: { territoryID: TERRITORY, command }, version, contents: ok(OPS[0]) });
    assert.equal(frame.isError, undefined, `command ${command}`);
    assert.deepEqual(bodiesOf(run), s1Posts(version, 'SendHardwareCommand', [['territoryID', TERRITORY], ['command', String(command)]]), `command ${command} SOAP ${version}`);
  }
});

test('SendHardwareCommand: нулевой GUID территории допустим, регистр шестнадцатеричных цифр сохраняется как задан', async () => {
  for (const territoryID of [ZERO, 'AABBCCDD-0E0F-4A0B-8C0D-0E0F0A0B0C0D', 'aabbccdd-0e0f-4a0b-8c0d-0e0f0a0b0c0d']) {
    const { run } = await callOnce({ name: 'SendHardwareCommand', args: { territoryID, command: 128 }, contents: ok(OPS[0]) });
    assert.deepEqual(bodiesOf(run), s1Posts('1.1', 'SendHardwareCommand', [['territoryID', territoryID], ['command', '128']]), territoryID);
  }
});

test('SendVerificationCommand: passAllow=true и false дают <passAllow>true|false</passAllow>, порядок territoryID, personID, passAllow по WSDL; нулевые GUID и регистр сохраняются; обе версии SOAP', async () => {
  for (const passAllow of [true, false]) for (const version of VERSIONS) for (const [territoryID, personID] of [[TERRITORY, PERSON], [ZERO, ZERO], ['AABBCCDD-0E0F-4A0B-8C0D-0E0F0A0B0C0D', 'ccddeeff-0e0f-4a0b-8c0d-0e0f0a0b0c0d']]) {
    const { run, frame } = await callOnce({ name: 'SendVerificationCommand', args: { territoryID, personID, passAllow }, version, contents: ok(OPS[1]) });
    assert.equal(frame.isError, undefined);
    assert.deepEqual(bodiesOf(run), s1Posts(version, 'SendVerificationCommand', [['territoryID', territoryID], ['personID', personID], ['passAllow', String(passAllow)]]), `passAllow=${passAllow} SOAP ${version}`);
  }
});

test('DeletePerson и DeleteOrgUnit: нулевой и ненулевой GUID, регистр сохраняется, ровно один POST метода; обе версии SOAP', async () => {
  for (const [op, key] of [[OPS[2], 'personID'], [OPS[3], 'orgUnitID']] as const) for (const value of [ZERO, op.fields[0][1], 'AABBCCDD-0E0F-4A0B-8C0D-0E0F0A0B0C0D']) for (const version of VERSIONS) {
    const { run } = await callOnce({ name: op.name, args: { [key]: value }, version, contents: ok(op) });
    assert.deepEqual(bodiesOf(run), s1Posts(version, op.name, [[key, value]]), `${op.name} SOAP ${version}`);
    assert.equal(bodiesOf(run).filter((body) => body.includes(`<${op.name} xmlns=`)).length, 1, `${op.name}: метод отправлен ровно один раз`);
  }
});

// ───────────── отказ службы ≠ отказ настроек ─────────────

test('Result=-1 с ErrorMessage и Result=1 — отказ службы (isError, outcome rejected, точные Result и текст); значения >0 не называются документированными кодами; ведущие нули и пробелы Result по XSD; запрос отправлен один раз', async () => {
  for (const op of OPS) {
    const refused = await callOnce({ name: op.name, args: op.args, contents: stringResult(op.name, { result: -1, message: 'нет прав' }) });
    assert.deepEqual([refused.frame.isError, mcp(refused.frame).outcome], [true, 'rejected'], op.name);
    assert.deepEqual(data(refused.frame), { Result: -1, ErrorMessage: 'нет прав' }, op.name);
    assert.equal(refused.run.posts.length, 3, `${op.name}: вход, метод, закрытие — повторов нет`);
    const reserved = await callOnce({ name: op.name, args: op.args, contents: stringResult(op.name, { result: 1 }) });
    assert.deepEqual([reserved.frame.isError, mcp(reserved.frame).outcome, data(reserved.frame).Result], [true, 'rejected', 1], `${op.name}: Result=1 — отказ с точным кодом`);
    for (const lexical of ['+007', ' 7 ', '007']) {
      const padded = await callOnce({ name: op.name, args: op.args, contents: stringResult(op.name, { result: lexical }) });
      assert.deepEqual([padded.frame.isError, data(padded.frame).Result], [true, 7], `${op.name}: Result ${JSON.stringify(lexical)} читается по XSD как 7`);
    }
  }
});

test('Result=0 не доказывает исполнение: у обеих команд оборудованию ответ службы — только Result/ErrorMessage, без полей об исполнении, состоянии устройства или времени; MCP не добавляет к ответу собственных утверждений об устройстве', async () => {
  for (const op of OPS.filter((item) => item.risk === 'hardware')) {
    const { frame } = await callOnce({ name: op.name, args: op.args, contents: ok(op) });
    assert.deepEqual(Object.keys(frame.structuredContent).sort(), ['data', 'mcp', 'operation'], op.name);
    assert.deepEqual(Object.keys(data(frame)), ['Result'], op.name);
    assert.deepEqual([mcp(frame).warnings, mcp(frame).outcome, mcp(frame).dataState], [undefined, undefined, undefined], `${op.name}: предупреждений и утверждений об исполнении нет (в блоке mcp только закрытие сеанса)`);
    // Весь блок mcp — только закрытие сеанса, в обеих копиях (structuredContent и текст content): любое дополнительное «подтверждение исполнения» (напр. deviceExecuted) должно провалить проверку.
    assert.deepEqual(Object.keys(mcp(frame)), ['close'], `${op.name}: в блоке mcp structuredContent только close`);
    assert.deepEqual(Object.keys(JSON.parse(frame.content[0].text).mcp), ['close'], `${op.name}: в блоке mcp текста content только close`);
  }
});

test('отказ службы (rejected) отличается от отказа до сети: неверные аргументы дают invalid_arguments с исходом not_sent и ноль POST, а не rejected', async () => {
  const { run, frame } = await callOnce({ name: 'SendHardwareCommand', args: { territoryID: TERRITORY, command: 2147483648 }, replies: [] });
  assert.deepEqual([frame.isError, errorOf(frame).code, errorOf(frame).outcome, errorOf(frame).closeState, 'mcp' in frame.structuredContent], [true, 'invalid_arguments', 'not_sent', 'not_attempted', false]);
  assert.deepEqual([run.counters.tcp, run.counters.posts], [0, 0]);
});

// ───────────── значимый вызов без квитанции: исход неизвестен ─────────────

test('ответ метода без элемента …Result — исход неизвестен (isError, mcp.outcome unknown, dataState absent, предупреждение receipt_absent, data нет); три POST, повторов нет', async () => {
  for (const op of OPS) {
    const { run, frame } = await callOnce({ name: op.name, args: op.args, contents: '' });
    assert.deepEqual([frame.isError, mcp(frame).outcome, mcp(frame).dataState, 'data' in frame.structuredContent], [true, 'unknown', 'absent', false], op.name);
    assert.deepEqual(mcp(frame).warnings!.map((warning) => warning.code), ['receipt_absent'], op.name);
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

test('лишнее поле в результате при ПОЛОЖИТЕЛЬНОЙ квитанции (Result=0) — xml_invalid и ТОЧНО executed_unreadable, при Result=-1 — rejected с точным кодом; неизвестный xsi:type результата — bad_receipt/unknown; повторов нет', async () => {
  for (const op of OPS) {
    const confirmed = await callOnce({ name: op.name, args: op.args, contents: wrap(`${op.name}Result`, `${tag('Result', 0)}${tag('EXTRA', '1')}`) });
    assert.deepEqual([confirmed.frame.isError, errorOf(confirmed.frame).code, errorOf(confirmed.frame).outcome, 'data' in confirmed.frame.structuredContent], [true, 'xml_invalid', 'executed_unreadable', false], `${op.name}: Result=0`);
    assert.equal(confirmed.run.posts.length, 3, `${op.name}: повторов нет`);
    const refused = await callOnce({ name: op.name, args: op.args, contents: wrap(`${op.name}Result`, `${tag('Result', -1)}${tag('EXTRA', '1')}`) });
    assert.deepEqual([refused.frame.isError, refused.frame.structuredContent.mcp!.outcome, refused.frame.structuredContent.data], [true, 'rejected', { Result: -1 }], `${op.name}: Result=-1`);
    const typed = `<${op.name}Result xmlns:i="http://www.w3.org/2001/XMLSchema-instance" i:type="НетТакогоТипа">${tag('Result', 0)}</${op.name}Result>`;
    const unknownType = await callOnce({ name: op.name, args: op.args, contents: typed });
    assert.deepEqual([unknownType.frame.isError, errorOf(unknownType.frame).code, errorOf(unknownType.frame).outcome, 'data' in unknownType.frame.structuredContent], [true, 'bad_receipt', 'unknown', false], `${op.name}: неизвестный xsi:type`);
  }
});

// ───────────── неверные аргументы — ноль сети ─────────────

const BAD: [name: string, args: object][] = [
  ['SendHardwareCommand', {}], ['SendHardwareCommand', { territoryID: TERRITORY }], ['SendHardwareCommand', { command: 1 }], ['SendHardwareCommand', { territoryID: 'не-guid', command: 1 }], ['SendHardwareCommand', { territoryID: null, command: 1 }],
  ['SendHardwareCommand', { territoryID: TERRITORY, command: 2147483648 }], ['SendHardwareCommand', { territoryID: TERRITORY, command: -2147483649 }], ['SendHardwareCommand', { territoryID: TERRITORY, command: 1.5 }],
  ['SendHardwareCommand', { territoryID: TERRITORY, command: '1' }], ['SendHardwareCommand', { territoryID: TERRITORY, command: null }], ['SendHardwareCommand', { territoryID: TERRITORY, command: true }], ['SendHardwareCommand', { territoryID: TERRITORY, command: [1] }],
  ['SendHardwareCommand', { territoryID: TERRITORY, command: 1, лишний: 1 }], ['SendHardwareCommand', { territoryID: TERRITORY, command: 1, sessionID: G(9) }], ['SendHardwareCommand', { territoryID: TERRITORY, command: 1, sessionRef: 'чужая' }],
  ['SendVerificationCommand', {}], ['SendVerificationCommand', { territoryID: TERRITORY, personID: PERSON }], ['SendVerificationCommand', { territoryID: TERRITORY, passAllow: true }], ['SendVerificationCommand', { personID: PERSON, passAllow: true }],
  ['SendVerificationCommand', { territoryID: TERRITORY, personID: PERSON, passAllow: 'true' }], ['SendVerificationCommand', { territoryID: TERRITORY, personID: PERSON, passAllow: 1 }], ['SendVerificationCommand', { territoryID: TERRITORY, personID: PERSON, passAllow: 0 }],
  ['SendVerificationCommand', { territoryID: TERRITORY, personID: PERSON, passAllow: null }], ['SendVerificationCommand', { territoryID: 'zzz', personID: PERSON, passAllow: true }], ['SendVerificationCommand', { territoryID: TERRITORY, personID: '00000000-0000-4000-8000-00000000000', passAllow: false }],
  ['SendVerificationCommand', { territoryID: TERRITORY, personID: PERSON, passAllow: true, лишний: 1 }], ['SendVerificationCommand', { territoryID: TERRITORY, personID: PERSON, passAllow: true, sessionRef: 'чужая' }],
  ['DeletePerson', {}], ['DeletePerson', { personID: 'zzz' }], ['DeletePerson', { personID: null }], ['DeletePerson', { personID: 5 }], ['DeletePerson', { personID: PERSON, лишний: 1 }], ['DeletePerson', { personID: PERSON, sessionRef: 'чужая' }],
  ['DeleteOrgUnit', {}], ['DeleteOrgUnit', { orgUnitID: 'zzz' }], ['DeleteOrgUnit', { orgUnitID: null }], ['DeleteOrgUnit', { orgUnitID: [UNIT] }], ['DeleteOrgUnit', { orgUnitID: UNIT, лишний: 1 }], ['DeleteOrgUnit', { orgUnitID: UNIT, sessionRef: 'чужая' }],
];

test('неверные аргументы четырёх операций (GUID, тип и диапазон command, boolean, null, лишние поля, sessionID вместо ссылки, чужая ссылка): отказ до сети — код ошибки, исход not_sent, ноль POST и ноль TCP', async () => {
  for (const [name, args] of BAD) {
    const { run, frame } = await callOnce({ name, args, replies: [] });
    const text = `${name} ${JSON.stringify(args).slice(0, 80)}`;
    assert.equal(frame.isError, true, text);
    assert.ok(['invalid_arguments', 'ref_invalid'].includes(errorOf(frame).code), `${text}: ${errorOf(frame).code}`);
    assert.deepEqual([errorOf(frame).outcome, errorOf(frame).closeState], ['not_sent', 'not_attempted'], text);
    assert.deepEqual([run.counters.tcp, run.counters.posts], [0, 0], `${text}: сеть не использовалась`);
  }
});

test('null у обязательного поля — invalid_arguments без подсказки «опустите поле» (поле обязательно по WSDL); значение не отражается', async () => {
  for (const [name, args] of [['SendHardwareCommand', { territoryID: null, command: 1 }], ['SendVerificationCommand', { territoryID: TERRITORY, personID: PERSON, passAllow: null }], ['DeletePerson', { personID: null }], ['DeleteOrgUnit', { orgUnitID: null }]] as [string, object][]) {
    const { frame } = await callOnce({ name, args, replies: [] });
    assert.deepEqual([errorOf(frame).code, errorOf(frame).outcome, errorOf(frame).reason !== 'omit_field'], ['invalid_arguments', 'not_sent', true], name);
  }
});

test('без --internal-session=allow и без sessionRef: вызов отвергается до сети (internal_session_denied, исход not_sent, ноль POST); по умолчанию внутренний сеанс запрещён, команда оборудованию без явного выбора не уходит', async () => {
  for (const op of OPS) {
    const run = await runKernel({ argv: ['--catalog=2026.09', '--allow-insecure-http', `--allow-rule=name:${op.name}`], messages: [toolCall(2, op.name, op.args)], fixture: { replies: [] } });
    const frame = resultOf(run) as CycleFrame;   // `as`: result ответа tools/call имеет форму кадра результата
    assert.deepEqual([frame.isError, errorOf(frame).code, errorOf(frame).outcome], [true, 'internal_session_denied', 'not_sent'], op.name);
    assert.deepEqual([run.counters.tcp, run.counters.posts], [0, 0], op.name);
  }
});

test('листинг и выбор: по умолчанию (без правил) операций нет — ни одна из пяти не выбрана; с явным именем в списке ровно это имя, ноль соединений до вызова', async () => {
  const launch = await parseWithFlags([CATALOG_FLAG, '--preview']);
  const empty = compilePolicy(launch.config!, REGISTRY);   // `!`: запуск с каталогом разобран без ошибок
  assert.deepEqual([empty.selected.length, empty.requiresPin], [0, false], 'без правил выбрано ноль операций');
  for (const op of OPS) {
    const listed = await withServer({ argv: [...S1_ARGV, `--allow-rule=name:${op.name}`], replies: [] }, ({ listTools }) => listTools() as Promise<ListedTool[]>);   // `as`: каждый инструмент листинга несёт перечисленные поля
    assert.deepEqual(listed.value.map((tool) => tool.name), [op.name], op.name);
    assert.deepEqual([listed.counters.tcp, listed.posts.length], [0, 0], `${op.name}: листинг не обращается к службе`);
    const annotations = listed.value[0]!.annotations;   // `!`: в списке ровно одно имя (проверено выше)
    assert.deepEqual([annotations.readOnlyHint, annotations.idempotentHint, annotations.destructiveHint, annotations.openWorldHint], [false, false, true, true], `${op.name}: аннотации`);
  }
});

// ───────────── метаданные ─────────────

test('метаданные: SendHardwareCommand и SendVerificationCommand — risk/effect hardware, changesData true, destructiveHint true; DeletePerson и DeleteOrgUnit — destructive; метки равны строкам редакции; описание ≤400 кодовых точек и называет отправку без подтверждения, неопределённое исполнение и неизвестный исход', () => {
  const labels = { SendHardwareCommand: ['hardware', 'hardware-command'], SendVerificationCommand: ['hardware', 'hardware-command'], DeletePerson: ['person', 'personal'], DeleteOrgUnit: ['org-unit', 'organization'] } as const;
  for (const op of OPS) {
    const entry = entryOf(op.name);
    assert.deepEqual([entry.risk, entry.effect, entry.changesData, entry.sessionClass, entry.resultPolicy, entry.paging], [op.risk, op.risk, true, 'S1', 'baseResult', 'none'], op.name);
    assert.deepEqual([entry.annotations!.readOnlyHint, entry.annotations!.idempotentHint, entry.annotations!.destructiveHint, entry.annotations!.openWorldHint], [false, false, true, true], op.name);
    assert.deepEqual([entry.domain, [...entry.data]], [labels[op.name][0], [labels[op.name][1]]], op.name);
    // `!`: строка редакции есть у каждой из четырёх операций
    assert.deepEqual([REVISION.rowFor(op.name)!.domain, REVISION.rowFor(op.name)!.risk, [...REVISION.rowFor(op.name)!.data]], [entry.domain, entry.risk, [...entry.data]], `${op.name}: метки операции = строка редакции`);
    assert.ok([...entry.description].length <= 400, `${op.name}: ${[...entry.description].length}`);
    assert.ok(!/можно откатить|откат возможен|восстанавлива|вернёт назад|гарантирует/i.test(entry.description), `${op.name}: откат и гарантии не обещаются`);
  }
  for (const name of ['SendHardwareCommand', 'SendVerificationCommand']) {
    const { description } = entryOf(name);
    assert.match(description, /без дополнительного подтверждения/, name);
    assert.match(description, /ответ не удостоверяет/, name);
    assert.match(description, /при потере ответа исход неизвестен/, name);
  }
  assert.match(entryOf('SendHardwareCommand').description, /физический эффект возможен сразу/);
  assert.match(entryOf('SendHardwareCommand').description, /Повтор не выполняется/);
});

test('DeleteOrgUnit совпадает с образцом ядра (test/helpers/integ-samples.ts): класс сеанса, риск, эффект, changesData, политика результата, страницы, ссылки, внутренние зависимости, поля запроса и ответа, диапазоны WSDL', () => {
  const real = entryOf('DeleteOrgUnit');
  const shape = (op: ReturnType<typeof entryOf>) => JSON.stringify({ sessionClass: op.sessionClass, risk: op.risk, effect: op.effect, changesData: op.changesData, resultPolicy: op.resultPolicy, paging: op.paging, refs: op.refs, internalDeps: op.internalDeps,
    request: op.request, response: op.response, projection: op.projection, wsdl: op.wsdl });
  assert.equal(shape(real), shape(DELETE_ORG_UNIT));
});
