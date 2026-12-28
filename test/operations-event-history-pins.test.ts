// События из архива (OpenEventHistorySession, GetEventHistoryResultCount, GetEventHistoryResult, CloseEventHistorySession — S2; GetEvents — S1): переходы пина итогового выбора широких правил после
// появления пяти операций. Метки этих операций равны базовым строкам (область events, риск read, вид event-history), хеш редакции не меняется (метка `personal` НЕ введена), но `risk:read`, `all`, `domain:events`
// и `data:event-history` теперь выбирают и их; `data:event-history` до их появления выбирало 0 имён (первое непустое). ВАЖНО: открыватель отчёта имеет риск read, но эффект resource_open — он создаёт ресурс на службе и
// выбирается правилом risk:read вместе с настоящими чтениями; предпросмотр показывает его в `added`, а справочник предупреждает об этом.
// Четыре S2-операции исполнимы только при принятом наборе операторских сеансов (OpenSession, OpenSessionWithInLocale, ContinueSession, CloseSession), поэтому фиксированный состав включает эти четыре сеанса. Проверка идёт на ФИКСИРОВАННОМ составе (шесть операций чтения идентификаторов + пять ролей прохода и QR-групп +
// восемь групп доступа + восемь расписаний и праздников + шесть заявок посетителей и чёрного списка + семь биометрических + семь записей идентификаторов + четыре чтения территорий и оборудования + пять удалений и команд, плюс четыре операторских сеанса = 129; затем плюс пять операций событий = 134) и ЗАМОРОЖЕННОЙ редакции (базовые строки плюс шесть исходных дельт риска),
// поэтому семейства операций, добавленные позже, и правки реестра эти значения не ломают. Исторические проверки каждого семейства — operations-pins, operations-passage-qr-pins, operations-access-group-pins, operations-schedule-holiday-pins, operations-visitor-blacklist-pins, operations-bio-pins, operations-identifier-write-pins, operations-territory-reads-pins, operations-hardware-commands-pins, operations-sessions-pins — не меняются.
import assert from 'node:assert/strict';
import test from 'node:test';
import { REGISTRY } from '../src/registry.ts';
import { SDK_OPERATIONS } from '../src/v2/inventory.ts';
import { REVISION, RISK_DELTAS } from '../src/kernel/revision.ts';
import { compilePolicy } from '../src/kernel/config.ts';
import { parseWithFlags } from './helpers/launch-file.ts';
import { CREDENTIALS, CATALOG_FLAG, runKernel, S1_ARGV } from './helpers/op-kit.ts';
import type { Registry, Revision, RevisionRow, Risk } from '../contracts/kernel.d.mts';

const IDENTIFIER_READS = Object.freeze(['GetAllStockIdentifiers', 'GetCardCodeFromUID', 'GetFreeStockIdentifier', 'GetIdentifierExtraData', 'GetPersonIdentifiers', 'GetUnique4bCardCode']);
const PASSAGE_QR = Object.freeze(['CreateAdvancedQRGroup', 'CreatePassageRole', 'DeleteAdvancedQRGroup', 'DeletePassageRole', 'SavePassageRole']);
const ACCESS_GROUPS = Object.freeze(['AddSubAccessGroup', 'CreateAccessGroup', 'CreateTempAccessGroup', 'CreateVehicleAccessGroup', 'CreateVehicleTempAccessGroup', 'DeleteAccessGroup', 'DeleteSubAccessGroup', 'SetInheritedAccessGroups']);
const SCHEDULE_HOLIDAYS = Object.freeze(['CreateAccessSchedule', 'DeleteHolidays', 'DeleteSchedule', 'DeleteScheduleDays', 'SaveSchedule', 'SetHolidays', 'SetScheduleDays', 'SetScheduleFix']);
const VISITOR_BLACKLIST = Object.freeze(['ActivateVisitorRequest', 'AddToBlackList', 'CloseAllActiveVisitorRequests', 'CloseVisitorRequest', 'RemoveFromBlackList', 'SaveVisitorRequest']);
const BIO_IDENTIFIERS = Object.freeze(['AddBioIdentifier', 'DeleteBioIdentifier', 'DeletePersonBioIdentifier', 'GetAllBioIdentifiers', 'GetMultipleBioIdentifiers', 'GetPersonBioIdentifiers', 'SaveBioIdentifier']);
const IDENTIFIER_WRITES = Object.freeze(['CreateStockIdentifier', 'DeleteIdentifier', 'DeleteStockIdentifier', 'GenerateAdvancedParsecQRCode', 'GenerateParsecQRCode', 'SetIdentifierExtraData', 'SetIdentifierPrivileges']);
const TERRITORY_READS = Object.freeze(['GetHardwareState', 'GetSubAccessGroups', 'GetTerritoriesHierarhy', 'GetTerritorySubItems']);
const HARDWARE_COMMANDS = Object.freeze(['DeleteOrgUnit', 'DeletePerson', 'GetAnyData', 'SendHardwareCommand', 'SendVerificationCommand']);
const OPERATOR_SESSIONS = Object.freeze(['CloseSession', 'ContinueSession', 'OpenSession', 'OpenSessionWithInLocale']);
const EVENT_HISTORY = Object.freeze(['CloseEventHistorySession', 'GetEventHistoryResult', 'GetEventHistoryResultCount', 'GetEvents', 'OpenEventHistorySession']);
const OLD_REVISION = '6658368447dca924796fc9be61afac42bb63abb80009a9da16c2eec7d385dfd3';
const NONE = '80d407d366fab8d185708e45c7e906932df2795bace4429cd8b66a8ceb22e98a';
/** Пины ДО появления операций событий (состав: чтения идентификаторов + роли прохода и QR + группы доступа + расписания + заявки и чёрный список + биометрия + записи идентификаторов + чтения территорий + удаления и команды + операторские сеансы = 129) и ПОСЛЕ (плюс пять операций событий = 134), закреплены значениями из предпросмотра; число — размер исполнимого выбора. */
const PINS = Object.freeze({
  all: { before: ['353c16785da0887bdca5a4c514f88a26302786068f1fb27f176bce3d0c44a041', 60], after: ['6aa83df16ae4e790cf33044b4eb0cc53af9a94b1e669ae8a4115b1057fb64f88', 65] },
  'risk:read': { before: ['b78aa28b7de734513b82f40952a340314f1c1fc58b905bb3e7d745921b0c5d46', 13], after: ['40c37d058b6f7ab3a8309132cf3c48a8fcc90af91505ab5d8b4dbc8dc7a12b19', 18] },
  'domain:events': { before: ['80d407d366fab8d185708e45c7e906932df2795bace4429cd8b66a8ceb22e98a', 0], after: ['6416a67654b757e23b2623259a532003cb9bca5b527179db7802cfac90a893e7', 5] },
  'data:event-history': { before: [NONE, 0], after: ['6416a67654b757e23b2623259a532003cb9bca5b527179db7802cfac90a893e7', 5] },
  'domain:events;risk:read': { before: ['80d407d366fab8d185708e45c7e906932df2795bace4429cd8b66a8ceb22e98a', 0], after: ['6416a67654b757e23b2623259a532003cb9bca5b527179db7802cfac90a893e7', 5] },
  'risk:read;data:event-history': { before: [NONE, 0], after: ['6416a67654b757e23b2623259a532003cb9bca5b527179db7802cfac90a893e7', 5] },
  'domain:events;risk:read;data:event-history': { before: [NONE, 0], after: ['6416a67654b757e23b2623259a532003cb9bca5b527179db7802cfac90a893e7', 5] },
} as const);
/** Правила, которых операции событий не касаются (write, destructive, security, hardware, session и их области и виды, области identifier/person/org-unit/territory/hardware/schedule/access-group/visitor/biometrics, чтения personal): выбор и хеш до и после совпадают. */
const UNCHANGED = Object.freeze({
  'risk:write': ['16466e2cb4eba72141b1064ee2cd6a51b840c301949407abae94534caa11dc85', 12],
  'risk:destructive': ['8c04cf6de03023bc6717ecf3e844024be91d54903defc198b207970580ce8bdf', 13],
  'risk:security': ['4fec6b267095d88a05065274348e8b85b863a93e64566ec2a4e9b3402a67b3ad', 16],
  'risk:hardware': ['b644fc33c7a9dd75efcb6ce6f8255a691f4711350961c238b967b8cb6493fe1d', 2],
  'risk:session': ['d2291bb6f072cde44e97c262d831ba2a4c2661b42288486b6d5e08b801a74d74', 4],
  'domain:session': ['d2291bb6f072cde44e97c262d831ba2a4c2661b42288486b6d5e08b801a74d74', 4],
  'data:session': ['07bfa20b920d6566c16d13778db46e1f166965b49e32834b43911e4fa8564c4f', 2],
  'data:credentials': ['d971a533cca93676d6fb046afcb6eac40049f883d2654c337b049564cab5a91e', 4],
  'data:personal': ['f6153bc15555bfc0bf852f08557ae636f7fa7731e8afc55aaecaddb3d0ffa4e8', 3],
  'risk:read;data:personal': ['80d407d366fab8d185708e45c7e906932df2795bace4429cd8b66a8ceb22e98a', 0],
  'domain:identifier': ['f6e37c35d4e91b393071c2fc5f5256e71a947c82cea6486dc47a1c92fc6eb9a4', 18],
  'domain:person': ['103ffb7af922da148cab5fac79afd3853113517b29faadfc524385870dc1d946', 1],
  'domain:org-unit': ['fc7857c71350da08f8c89587dce320d59485b582bd76bfe7f07774218f7e3ae0', 1],
  'domain:territory': ['e377afef76e78bf965acbb11eb94e99ca8fa2bc5800f65235191697ba5e4e60c', 2],
  'domain:hardware': ['c0f7f5f31c98f04d85aedca059e981aa6fbf1e19bc60ecb4f1dee177856d3573', 3],
  'domain:schedule': ['94b8ab5357aa9711e09e3bbfd2e1f7e2610477549d3857b0f110a232a37854b8', 8],
  'domain:access-group': ['2a0e5aa19d72d1f764f875d9c2ed54bdf84e9d5eee5f9d9f2fdf279acd4b1a6a', 9],
  'domain:visitor': ['c8cd39ee0bf860b3b28eda76a5342decf6b47739b929d437ae8714da3d3175ae', 4],
  'domain:biometrics': ['818792af2cdd2242bb253cd1a94772f33f6a4dc5983fc39a2eb78aa6d8b27cbf', 7],
});

const strip = (registry: Registry, keep: readonly string[] = []) => Object.freeze(registry.map(({ operation, ...entry }) => (keep.includes(entry.name) && operation !== undefined ? Object.freeze({ ...entry, operation }) : Object.freeze(entry))));
const BEFORE_SET = [...IDENTIFIER_READS, ...PASSAGE_QR, ...ACCESS_GROUPS, ...SCHEDULE_HOLIDAYS, ...VISITOR_BLACKLIST, ...BIO_IDENTIFIERS, ...IDENTIFIER_WRITES, ...TERRITORY_READS, ...HARDWARE_COMMANDS, ...OPERATOR_SESSIONS];
const WITH_BEFORE = strip(REGISTRY, BEFORE_SET);
const WITH_EVENT_HISTORY = strip(REGISTRY, [...BEFORE_SET, ...EVENT_HISTORY]);
const FROZEN_DELTAS: Readonly<Record<string, Risk>> = Object.freeze({ ActivateVisitorRequest: 'security', CloseVisitorRequest: 'security', CloseAllActiveVisitorRequests: 'security', CreateStockIdentifier: 'security', EventsUnsubscribe: 'destructive', EventsUnsubscribeUrl: 'destructive' });
const FROZEN_ROWS = new Map<string, RevisionRow>(SDK_OPERATIONS.map(({ name, domain, risk, data }) => [name, Object.freeze({ domain, risk: FROZEN_DELTAS[name] ?? risk, data: Object.freeze([data]) })]));
const FROZEN_REVISION: Revision = Object.freeze({ catalog: '2026.09', sha256: OLD_REVISION, rowFor: (name: string) => FROZEN_ROWS.get(name), names: () => [...FROZEN_ROWS.keys()] });
// `!`: предпросмотр с флагами всегда возвращает конфигурацию (режим не help)
const configOf = async (rule: string) => (await parseWithFlags([CATALOG_FLAG, '--preview', `--allow-rule=${rule}`])).config!;
const compileWith = async (rule: string, registry: Registry) => compilePolicy(await configOf(rule), registry, FROZEN_REVISION);
const serve = (rule: string, pin: string, registry: Registry) => runKernel({ argv: [...S1_ARGV, `--allow-rule=${rule}`, `--expect-selection=${pin}`], registry, revision: FROZEN_REVISION, messages: [], fixture: { replies: [] } });

test('метки пяти операций событий в ТЕКУЩЕЙ редакции равны базовым строкам (область events, риск read, вид event-history; метка personal НЕ введена), дельт риска у них нет — хеш редакции не меняется', () => {
  // `!`: имена операций событий есть и в текущей, и в замороженной редакции, и в реестре; иначе TypeError, как и раньше
  assert.deepEqual(EVENT_HISTORY.map((name) => [name, REVISION.rowFor(name)!.domain, REVISION.rowFor(name)!.risk, [...REVISION.rowFor(name)!.data]]), EVENT_HISTORY.map((name) => [name, 'events', 'read', ['event-history']]));
  for (const name of EVENT_HISTORY) {
    assert.equal(RISK_DELTAS[name], undefined, `${name}: дельты риска нет — строка = базовая строка`);
    assert.equal(REVISION.rowFor(name)!.risk, FROZEN_ROWS.get(name)!.risk, `${name}: текущий риск = замороженный`);
    const op = REGISTRY.find((entry) => entry.name === name)!.operation!;
    assert.deepEqual([op.domain, op.risk, [...op.data]], ['events', 'read', ['event-history']], `${name}: метки операции = строка редакции`);
  }
});

test('фиксированный состав: «до операций событий» — 60 исполнимых (четыре сеанса и 56 остальных операций), «после» — 65; S2-операции событий при принятом наборе операторских сеансов исполнимы, а не blocked_dependency', async () => {
  const executable = (registry: Registry) => registry.filter((entry) => entry.operation !== undefined).length;
  assert.deepEqual([executable(WITH_BEFORE), executable(WITH_EVENT_HISTORY)], [60, 65]);
  assert.ok(BEFORE_SET.every((name) => REGISTRY.find((entry) => entry.name === name)!.operation !== undefined));   // `!`: имя взято из реестра
  const now = await compileWith('data:event-history', WITH_EVENT_HISTORY);
  assert.deepEqual(now.selected.slice().sort(), EVENT_HISTORY, 'все пять исполнимы (включая четыре S2)');
  assert.deepEqual(now.rows.filter((row) => row.state === 'blocked').map((row) => row.name), [], 'ни одна S2-операция не заблокирована при принятом наборе операторских сеансов');
});

test('переходы пина на ФИКСИРОВАННОМ составе (без операций событий → с ними, замороженная редакция): all 60→65, остальные правила — по таблице PINS; значения закреплены; старые пины не совпадают с новыми', async () => {
  for (const [rule, { before, after }] of Object.entries(PINS)) {
    const old = await compileWith(rule, WITH_BEFORE), now = await compileWith(rule, WITH_EVENT_HISTORY);
    assert.deepEqual([old.hash, old.selected.length], before, `${rule}: до операций событий`);
    assert.deepEqual([now.hash, now.selected.length], after, `${rule}: после операций событий`);
    assert.notEqual(old.hash, now.hash, rule);
    assert.ok(now.requiresPin, `${rule}: правило широкое — пин обязателен`);
  }
});

test('на базе с операциями сеансов редактирования широкий выбор добавляет только пять имён событий, а старый пин не совпадает', async () => {
  const editing = ['CloseOrgUnitEditingSession', 'ClosePersonEditingSession', 'OpenOrgUnitEditingSession', 'OpenPersonEditingSession'];
  const base = [...BEFORE_SET, ...editing];
  const before = await compileWith('all', strip(REGISTRY, base));
  const after = await compileWith('all', strip(REGISTRY, [...base, ...EVENT_HISTORY]));
  const oldNames = new Set(before.selected);
  assert.deepEqual([before.selected.length, after.selected.length], [64, 69]);
  assert.deepEqual(after.selected.filter((name) => !oldNames.has(name)).sort(), EVENT_HISTORY);
  assert.notEqual(after.hash, before.hash);
});

test('состав выбора: risk:read, all, domain:events, data:event-history и их составные добавляют ровно пять операций событий, включая открыватель отчёта с эффектом resource_open (риск read ≠ «только чтение»); множества выведены из таблицы меток, а не из кода операций', async () => {
  const added = async (rule: string) => {
    const before = (await compileWith(rule, WITH_BEFORE)).selected;
    const now = compilePolicy({ ...(await configOf(rule)), 'previous-selection': before }, WITH_EVENT_HISTORY, FROZEN_REVISION);
    assert.deepEqual(now.delta!.removed, [], `${rule}: ничего не убрано`);   // `!`: `previous-selection` задан — delta есть, иначе TypeError, как и раньше
    return now.delta!.added.slice().sort();
  };
  const labelled = SDK_OPERATIONS.filter((row) => EVENT_HISTORY.includes(row.name) && row.domain === 'events' && row.risk === 'read' && row.data === 'event-history').map((row) => row.name).sort();
  assert.deepEqual(labelled, [...EVENT_HISTORY]);
  for (const rule of Object.keys(PINS)) assert.deepEqual(await added(rule), EVENT_HISTORY, rule);
  assert.equal(REGISTRY.find((entry) => entry.name === 'OpenEventHistorySession')!.operation!.annotations.readOnlyHint, false, 'открыватель при risk:read не объявляется чтением');
});

test('правила, которых операции событий не касаются (write, destructive, security, hardware, session и их виды, чтения personal, области identifier, person, org-unit, territory, hardware, schedule, access-group, visitor, biometrics), пина не меняют: выбор и хеш на составе до и после операций событий совпадают и закреплены, имён операций событий в выборе нет', async () => {
  for (const [rule, pinned] of Object.entries(UNCHANGED)) {
    const old = await compileWith(rule, WITH_BEFORE), now = await compileWith(rule, WITH_EVENT_HISTORY);
    assert.deepEqual([now.hash, now.selected.length], pinned, `${rule}: закреплённое значение`);
    assert.deepEqual([old.hash, old.selected.length], pinned, `${rule}: до операций событий то же`);
    assert.ok(now.selected.every((name) => !EVENT_HISTORY.includes(name)), `${rule}: имён операций событий в выборе нет`);
  }
});

for (const rule of ['risk:read', 'domain:events', 'data:event-history'] as const) {
  test(`запуск ${rule} (состав с операциями событий): пин, действовавший до их появления, отвергается — код 2, pin_mismatch без значений, ни одного соединения; пин из нового предпросмотра принимается`, async () => {
    const [oldPin] = PINS[rule].before;
    const refused = await serve(rule, oldPin, WITH_EVENT_HISTORY);
    assert.equal(refused.code, 2);
    assert.match(refused.stderr, /ключ expect-selection: хеш выбора не совпал/);
    assert.ok(!refused.stderr.includes(oldPin) && !refused.stderr.includes(CREDENTIALS.password), 'значения не отражаются');
    assert.equal(refused.stdout, '');
    assert.deepEqual([refused.counters.tcp, refused.counters.posts], [0, 0]);
    const fresh = (await compileWith(rule, WITH_EVENT_HISTORY)).hash;
    const accepted = await serve(rule, fresh, WITH_EVENT_HISTORY);
    assert.equal(accepted.code, 0, accepted.stderr);
    assert.equal(accepted.stderr.includes('хеш выбора не совпал'), false);
  });
}

test('явный выбор по имени пинов не требует и от остальных операций не зависит: каждое из пяти имён выбирается отдельно (узкий выбор по имени); по умолчанию не выбрано ничего', async () => {
  for (const name of EVENT_HISTORY) {
    const policy = compilePolicy(await configOf(`name:${name}`), WITH_EVENT_HISTORY, FROZEN_REVISION);
    assert.deepEqual(policy.selected.slice(), [name]);
    assert.equal(policy.requiresPin, false, `${name}: узкий выбор по имени пин не требует`);
  }
  const none = compilePolicy((await parseWithFlags([CATALOG_FLAG, '--preview'])).config!, WITH_EVENT_HISTORY, FROZEN_REVISION);
  assert.deepEqual([none.selected.length, none.requiresPin], [0, false], 'без правил выбор пуст: пользователь выбирает сам');
});
