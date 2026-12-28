// Расписания и праздники: переходы пина итогового выбора широких правил после появления восьми S1-записей — CreateAccessSchedule (risk write), SaveSchedule, SetScheduleDays,
// SetScheduleFix, SetHolidays (risk security, эффект security_write), DeleteSchedule, DeleteScheduleDays, DeleteHolidays (risk destructive). Метки этих операций равны базовым строкам (хеш редакции не меняется),
// но `risk:security` — первое правило, которое выбирает операции класса security, а `risk:write` и `risk:destructive` растут снова. Проверка идёт на ФИКСИРОВАННОМ составе (
// шесть операций чтения идентификаторов + пять операций ролей прохода и QR-групп + восемь операций расписаний) и ЗАМОРОЖЕННОЙ редакции (базовые строки плюс шесть исходных дельт риска), поэтому операции, добавленные позже, и правки реестра эти значения
// не ломают. Исторические проверки — operations-pins.test.ts (чтения идентификаторов) и operations-passage-qr-pins.test.ts (роли прохода и QR), не меняются.
import assert from 'node:assert/strict';
import test from 'node:test';
import type { Registry, Revision, RevisionRow, Risk } from '../contracts/kernel.d.mts';
import { REGISTRY } from '../src/registry.ts';
import { SDK_OPERATIONS } from '../src/v2/inventory.ts';
import { REVISION, RISK_DELTAS } from '../src/kernel/revision.ts';
import { compilePolicy } from '../src/kernel/config.ts';
import { parseWithFlags } from './helpers/launch-file.ts';
import { CREDENTIALS, CATALOG_FLAG, runKernel, S1_ARGV } from './helpers/op-kit.ts';

const IDENTIFIER_READ_OPS = Object.freeze(['GetAllStockIdentifiers', 'GetCardCodeFromUID', 'GetFreeStockIdentifier', 'GetIdentifierExtraData', 'GetPersonIdentifiers', 'GetUnique4bCardCode']);
const PASSAGE_OPS = Object.freeze(['CreateAdvancedQRGroup', 'CreatePassageRole', 'DeleteAdvancedQRGroup', 'DeletePassageRole', 'SavePassageRole']);
const SCHEDULE_OPS = Object.freeze(['CreateAccessSchedule', 'DeleteHolidays', 'DeleteSchedule', 'DeleteScheduleDays', 'SaveSchedule', 'SetHolidays', 'SetScheduleDays', 'SetScheduleFix']);
const OLD_REVISION = '6658368447dca924796fc9be61afac42bb63abb80009a9da16c2eec7d385dfd3';
/** Пины ДО добавления операций расписаний (состав: чтения идентификаторов + роли прохода) и ПОСЛЕ (плюс восемь операций расписаний), закреплены значениями из предпросмотра; число — размер исполнимого выбора. */
type PinPair = readonly [hash: string, selected: number];
const PINS: Readonly<Record<string, { before: PinPair; after: PinPair }>> = Object.freeze({
  all: { before: ['0f7554f7b93009862731698e58e289c7b98db01d403a57beb47a78de0275ed34', 11], after: ['33371a1817f850d716d75690179b99932608b392080e8c4261d1618c021e0b53', 19] },
  'risk:write': { before: ['e00a8c36332ec90fd88759263cca799172ae0353edaff1e6efafdc8a8cef6f24', 3], after: ['d131925482083a9fa98e08f566fdfa3e38d8d893f74fdd4cc2c72d62e665cfa5', 4] },
  'risk:destructive': { before: ['f320703424f44656624987a5247c9885ab0a538d31c983a96b281a51e0ab3bd8', 2], after: ['250cf955a9de39eccb3ce3ad9285139766d645aab54b09e2c63762441778d60a', 5] },
  'risk:security': { before: ['80d407d366fab8d185708e45c7e906932df2795bace4429cd8b66a8ceb22e98a', 0], after: ['2c7bccb824c9823ff23ce94761dae103de31d6d519288dba328cffe12f3fac30', 4] },
  'domain:schedule': { before: ['80d407d366fab8d185708e45c7e906932df2795bace4429cd8b66a8ceb22e98a', 0], after: ['94b8ab5357aa9711e09e3bbfd2e1f7e2610477549d3857b0f110a232a37854b8', 8] },
  'domain:schedule;risk:write': { before: ['80d407d366fab8d185708e45c7e906932df2795bace4429cd8b66a8ceb22e98a', 0], after: ['ecc3f96eb6056ed60c69f1d5299e6b3551c67edcc6354f0534fed0e4b7b05755', 1] },
  'domain:schedule;risk:destructive': { before: ['80d407d366fab8d185708e45c7e906932df2795bace4429cd8b66a8ceb22e98a', 0], after: ['05332e9a77b392479250af0ed435a7f05ddd5aa7d7f541c85f1dc823e6629e15', 3] },
  'domain:schedule;risk:security;data:schedule': { before: ['80d407d366fab8d185708e45c7e906932df2795bace4429cd8b66a8ceb22e98a', 0], after: ['bea0992c79f3ac468aa0783fffcf530479f020837815c74fa19a28f17bba521b', 3] },
  'domain:schedule;risk:security;data:holiday': { before: ['80d407d366fab8d185708e45c7e906932df2795bace4429cd8b66a8ceb22e98a', 0], after: ['f2e6de2c86b697e262a985d96a4a636a9e38251934a0ee9ce5cb32a0b7f153a4', 1] },
  'domain:schedule;risk:destructive;data:holiday': { before: ['80d407d366fab8d185708e45c7e906932df2795bace4429cd8b66a8ceb22e98a', 0], after: ['fc5d51b98caba16127f210ba58139fa8c63d667c447a4e79d93813d47af732ed', 1] },
  'domain:schedule;risk:write;data:access-schedule': { before: ['80d407d366fab8d185708e45c7e906932df2795bace4429cd8b66a8ceb22e98a', 0], after: ['ecc3f96eb6056ed60c69f1d5299e6b3551c67edcc6354f0534fed0e4b7b05755', 1] },
  'data:holiday': { before: ['80d407d366fab8d185708e45c7e906932df2795bace4429cd8b66a8ceb22e98a', 0], after: ['93dbc935f1734cd7441cef0a92c0fd7b0a48f647c19fefde9fce947e96f82ca3', 2] },
  'data:schedule': { before: ['80d407d366fab8d185708e45c7e906932df2795bace4429cd8b66a8ceb22e98a', 0], after: ['9c72c26281f4f29abfadf6394ef21a2b416eec3d95ace95108a159f11ceca105', 5] },
  'data:access-schedule': { before: ['80d407d366fab8d185708e45c7e906932df2795bace4429cd8b66a8ceb22e98a', 0], after: ['ecc3f96eb6056ed60c69f1d5299e6b3551c67edcc6354f0534fed0e4b7b05755', 1] },
});
/** Правила, которых операции расписаний не касаются: чтения расписаний, чтения access-policy, hardware. */
const UNCHANGED = ['domain:schedule;risk:read', 'risk:read;data:access-policy', 'risk:hardware'];

const strip = (registry: Registry, keep: readonly string[] = []): Registry => Object.freeze(registry.map(({ operation, ...entry }) => (keep.includes(entry.name) && operation !== undefined ? Object.freeze({ ...entry, operation }) : Object.freeze(entry))));
const WITHOUT_SCHEDULE = strip(REGISTRY, [...IDENTIFIER_READ_OPS, ...PASSAGE_OPS]);
const WITH_SCHEDULE = strip(REGISTRY, [...IDENTIFIER_READ_OPS, ...PASSAGE_OPS, ...SCHEDULE_OPS]);
const FROZEN_DELTAS: Readonly<Record<string, Risk>> = Object.freeze({ ActivateVisitorRequest: 'security', CloseVisitorRequest: 'security', CloseAllActiveVisitorRequests: 'security', CreateStockIdentifier: 'security', EventsUnsubscribe: 'destructive', EventsUnsubscribeUrl: 'destructive' });
const FROZEN_ROWS = new Map(SDK_OPERATIONS.map(({ name, domain, risk, data }): [string, RevisionRow] => [name, Object.freeze({ domain, risk: FROZEN_DELTAS[name] ?? risk, data: Object.freeze([data]) })]));
const FROZEN_REVISION: Revision = Object.freeze({ catalog: '2026.09', sha256: OLD_REVISION, rowFor: (name: string) => FROZEN_ROWS.get(name), names: () => [...FROZEN_ROWS.keys()] });
const configOf = async (rule: string) => (await parseWithFlags([CATALOG_FLAG, '--preview', `--allow-rule=${rule}`])).config!;   // `!`: в режиме предпросмотра конфигурация задана
const compileWith = async (rule: string, registry: Registry) => compilePolicy(await configOf(rule), registry, FROZEN_REVISION);
const serve = (rule: string, pin: string, registry: Registry) => runKernel({ argv: [...S1_ARGV, `--allow-rule=${rule}`, `--expect-selection=${pin}`], registry, revision: FROZEN_REVISION, messages: [], fixture: { replies: [] } });
const named = (names: readonly string[], risk: Risk) => SDK_OPERATIONS.filter((row) => names.includes(row.name) && row.risk === risk).map((row) => row.name).sort();

test('метки восьми операций расписаний в ТЕКУЩЕЙ редакции равны базовым строкам (domain schedule; data access-schedule / schedule / holiday; risk write×1, security×4, destructive×3), дельт риска у них нет — хеш редакции этими операциями не меняется', () => {
  // `!`: имена восьми операций из фиксированного списка есть в текущей и в замороженной редакции.
  assert.deepEqual(SCHEDULE_OPS.map((name) => [name, REVISION.rowFor(name)!.domain, REVISION.rowFor(name)!.risk, [...REVISION.rowFor(name)!.data]]), [
    ['CreateAccessSchedule', 'schedule', 'write', ['access-schedule']], ['DeleteHolidays', 'schedule', 'destructive', ['holiday']], ['DeleteSchedule', 'schedule', 'destructive', ['schedule']],
    ['DeleteScheduleDays', 'schedule', 'destructive', ['schedule']], ['SaveSchedule', 'schedule', 'security', ['schedule']], ['SetHolidays', 'schedule', 'security', ['holiday']],
    ['SetScheduleDays', 'schedule', 'security', ['schedule']], ['SetScheduleFix', 'schedule', 'security', ['schedule']],
  ]);
  for (const name of SCHEDULE_OPS) assert.equal(RISK_DELTAS[name], undefined, `${name}: дельты риска нет — строка = базовая строка`);
  for (const name of SCHEDULE_OPS) assert.equal(REVISION.rowFor(name)!.risk, FROZEN_ROWS.get(name)!.risk, `${name}: текущий риск = замороженный`);
});

test('переходы пина на ФИКСИРОВАННОМ составе (без расписаний → с расписаниями, замороженная редакция): all 11→19, остальные правила — по таблице PINS; значения закреплены; старые пины не совпадают с новыми', async () => {
  for (const [rule, { before, after }] of Object.entries(PINS)) {
    const old = await compileWith(rule, WITHOUT_SCHEDULE), now = await compileWith(rule, WITH_SCHEDULE);
    assert.deepEqual([old.hash, old.selected.length], before, `${rule}: до добавления операций расписаний`);
    assert.deepEqual([now.hash, now.selected.length], after, `${rule}: после добавления операций расписаний`);
    assert.notEqual(old.hash, now.hash, rule);
    assert.ok(now.requiresPin, `${rule}: правило широкое — пин обязателен`);
  }
});

test('состав выбора: risk:write добавляет ровно CreateAccessSchedule, risk:destructive — DeleteHolidays, DeleteSchedule, DeleteScheduleDays, risk:security — SaveSchedule, SetHolidays, SetScheduleDays, SetScheduleFix; множества выведены из таблицы меток, а не из кода операций', async () => {
  const added = async (rule: string) => {
    const before = (await compileWith(rule, WITHOUT_SCHEDULE)).selected;
    const now = compilePolicy({ ...(await configOf(rule)), 'previous-selection': before }, WITH_SCHEDULE, FROZEN_REVISION);
    assert.deepEqual(now.delta!.removed, [], `${rule}: ничего не убрано`);   // `!`: `previous-selection` задан — расхождение выбора есть
    return now.delta!.added.slice().sort();
  };
  assert.deepEqual(await added('risk:write'), named(SCHEDULE_OPS, 'write'));
  assert.deepEqual(named(SCHEDULE_OPS, 'write'), ['CreateAccessSchedule']);
  assert.deepEqual(await added('risk:destructive'), named(SCHEDULE_OPS, 'destructive'));
  assert.deepEqual(named(SCHEDULE_OPS, 'destructive'), ['DeleteHolidays', 'DeleteSchedule', 'DeleteScheduleDays']);
  assert.deepEqual(await added('risk:security'), named(SCHEDULE_OPS, 'security'));
  assert.deepEqual(named(SCHEDULE_OPS, 'security'), ['SaveSchedule', 'SetHolidays', 'SetScheduleDays', 'SetScheduleFix']);
  assert.deepEqual(await added('all'), SCHEDULE_OPS);
  assert.deepEqual(await added('domain:schedule'), SCHEDULE_OPS);
  assert.deepEqual(await added('data:holiday'), ['DeleteHolidays', 'SetHolidays']);
  assert.deepEqual(await added('data:schedule'), ['DeleteSchedule', 'DeleteScheduleDays', 'SaveSchedule', 'SetScheduleDays', 'SetScheduleFix']);
  assert.deepEqual(await added('data:access-schedule'), ['CreateAccessSchedule']);
  assert.deepEqual(await added('domain:schedule;risk:security;data:holiday'), ['SetHolidays']);
});

test('правила, которых операции расписаний не касаются (чтения расписаний, чтения access-policy, hardware), пина не меняют: выбор и хеш на составе без расписаний и с ними совпадают, имён расписаний в выборе нет', async () => {
  for (const rule of UNCHANGED) {
    const old = await compileWith(rule, WITHOUT_SCHEDULE), now = await compileWith(rule, WITH_SCHEDULE);
    assert.deepEqual([now.hash, now.selected.length], [old.hash, old.selected.length], rule);
    assert.ok(now.selected.every((name) => !SCHEDULE_OPS.includes(name)), `${rule}: имён расписаний в выборе нет`);
  }
});

for (const rule of ['risk:write', 'risk:destructive', 'risk:security']) {
  test(`запуск ${rule} (состав с расписаниями): пин, действовавший до их добавления, отвергается — код 2, pin_mismatch без значений, ни одного соединения; пин из нового предпросмотра принимается`, async () => {
    const [oldPin] = PINS[rule]!.before;   // `!`: правило взято из таблицы PINS
    const refused = await serve(rule, oldPin, WITH_SCHEDULE);
    assert.equal(refused.code, 2);
    assert.match(refused.stderr, /ключ expect-selection: хеш выбора не совпал/);
    assert.ok(!refused.stderr.includes(oldPin) && !refused.stderr.includes(CREDENTIALS.password), 'значения не отражаются');
    assert.equal(refused.stdout, '');
    assert.deepEqual([refused.counters.tcp, refused.counters.posts], [0, 0]);
    const fresh = (await compileWith(rule, WITH_SCHEDULE)).hash;
    const accepted = await serve(rule, fresh, WITH_SCHEDULE);
    assert.equal(accepted.code, 0, accepted.stderr);
    assert.equal(accepted.stderr.includes('хеш выбора не совпал'), false);
  });
}

test('явный выбор по имени пинов не требует и от операций расписаний не зависит: каждое из восьми имён выбирается отдельно (узкий выбор по имени)', async () => {
  for (const name of SCHEDULE_OPS) {
    const policy = compilePolicy(await configOf(`name:${name}`), WITH_SCHEDULE, FROZEN_REVISION);
    assert.deepEqual(policy.selected.slice(), [name]);
    assert.equal(policy.requiresPin, false, `${name}: узкий выбор по имени пин не требует`);
  }
});
