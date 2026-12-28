// Команды оборудованию и удаления (SendHardwareCommand, SendVerificationCommand, GetAnyData, DeletePerson, DeleteOrgUnit): переходы пина итогового выбора широких правил после появления пяти S1-операций.
// Метки пяти операций равны базовым строкам (хеш редакции не меняется): SendHardwareCommand и SendVerificationCommand — область hardware, риск hardware, вид hardware-command; GetAnyData — unknown, write, unknown;
// DeletePerson — person, destructive, personal; DeleteOrgUnit — org-unit, destructive, organization. Правило `risk:hardware` до них не выбирало ничего (0) — теперь выбирает обе команды оборудованию;
// `risk:write`, `risk:destructive`, `all` и правила по областям и видам данных операций тоже выбирают новые имена.
// Проверка идёт на ФИКСИРОВАННОМ составе (шесть операций чтения идентификаторов + пять QR и ролей прохода + восемь групп доступа + восемь расписаний + шесть посетителей и чёрного списка + семь биометрии + семь записи идентификаторов + четыре чтения территорий и оборудования = 124; затем плюс пять команд и удалений = 129) и ЗАМОРОЖЕННОЙ редакции
// (базовые строки плюс шесть исходных дельт риска), поэтому операции, добавленные позже, и правки реестра эти значения не ломают. Соседние проверки — operations-pins, operations-passage-qr-pins, operations-access-group-pins, operations-schedule-holiday-pins, operations-visitor-blacklist-pins, operations-bio-pins, operations-identifier-write-pins, operations-territory-reads-pins — не меняются.
import assert from 'node:assert/strict';
import test from 'node:test';
import { REGISTRY } from '../src/registry.ts';
import { SDK_OPERATIONS } from '../src/v2/inventory.ts';
import { REVISION, RISK_DELTAS } from '../src/kernel/revision.ts';
import { compilePolicy } from '../src/kernel/config.ts';
import { parseWithFlags } from './helpers/launch-file.ts';
import { CREDENTIALS, CATALOG_FLAG, runKernel, S1_ARGV } from './helpers/op-kit.ts';
import type { Registry, Revision, RevisionRow, Risk } from '../contracts/kernel.d.mts';

const IDENTIFIER_READ_OPS = Object.freeze(['GetAllStockIdentifiers', 'GetCardCodeFromUID', 'GetFreeStockIdentifier', 'GetIdentifierExtraData', 'GetPersonIdentifiers', 'GetUnique4bCardCode']);
const QR_PASSAGE_OPS = Object.freeze(['CreateAdvancedQRGroup', 'CreatePassageRole', 'DeleteAdvancedQRGroup', 'DeletePassageRole', 'SavePassageRole']);
const ACCESS_GROUP_OPS = Object.freeze(['AddSubAccessGroup', 'CreateAccessGroup', 'CreateTempAccessGroup', 'CreateVehicleAccessGroup', 'CreateVehicleTempAccessGroup', 'DeleteAccessGroup', 'DeleteSubAccessGroup', 'SetInheritedAccessGroups']);
const SCHEDULE_OPS = Object.freeze(['CreateAccessSchedule', 'DeleteHolidays', 'DeleteSchedule', 'DeleteScheduleDays', 'SaveSchedule', 'SetHolidays', 'SetScheduleDays', 'SetScheduleFix']);
const VISITOR_OPS = Object.freeze(['ActivateVisitorRequest', 'AddToBlackList', 'CloseAllActiveVisitorRequests', 'CloseVisitorRequest', 'RemoveFromBlackList', 'SaveVisitorRequest']);
const BIO_OPS = Object.freeze(['AddBioIdentifier', 'DeleteBioIdentifier', 'DeletePersonBioIdentifier', 'GetAllBioIdentifiers', 'GetMultipleBioIdentifiers', 'GetPersonBioIdentifiers', 'SaveBioIdentifier']);
const IDENTIFIER_WRITE_OPS = Object.freeze(['CreateStockIdentifier', 'DeleteIdentifier', 'DeleteStockIdentifier', 'GenerateAdvancedParsecQRCode', 'GenerateParsecQRCode', 'SetIdentifierExtraData', 'SetIdentifierPrivileges']);
const TERRITORY_READ_OPS = Object.freeze(['GetHardwareState', 'GetSubAccessGroups', 'GetTerritoriesHierarhy', 'GetTerritorySubItems']);
const COMMAND_OPS = Object.freeze(['DeleteOrgUnit', 'DeletePerson', 'GetAnyData', 'SendHardwareCommand', 'SendVerificationCommand']);
const HARDWARE = Object.freeze(['SendHardwareCommand', 'SendVerificationCommand']);
const OLD_REVISION = '6658368447dca924796fc9be61afac42bb63abb80009a9da16c2eec7d385dfd3';
const NONE = '80d407d366fab8d185708e45c7e906932df2795bace4429cd8b66a8ceb22e98a';
/** Пины ДО (состав: чтения идентификаторов, QR и ролей прохода, групп доступа, расписаний, посетителей, биометрии, записи идентификаторов, территорий = 124) и ПОСЛЕ (плюс пять команд и удалений = 129), закреплены значениями из предпросмотра; число — размер исполнимого выбора. */
const PINS = Object.freeze({
  all: { before: ['cf2277f9dc1a55bb6d2941f6f89f42d4906711748fddaca18d248205175661fa', 51], after: ['1f352edf6ae7faa8062916d0a26889f033d2d054c4323d31c37a50868583578d', 56] },
  'risk:hardware': { before: [NONE, 0], after: ['b644fc33c7a9dd75efcb6ce6f8255a691f4711350961c238b967b8cb6493fe1d', 2] },
  'risk:write': { before: ['97d692cd3e29aa89b5d2fadc85875e0eb14c037d72aa2adfa9e8bd75aa210e19', 11], after: ['16466e2cb4eba72141b1064ee2cd6a51b840c301949407abae94534caa11dc85', 12] },
  'risk:destructive': { before: ['1466e3eab9d3bff68af2e62149b9f223a708552d128d76aacb35cb1fcbb867dd', 11], after: ['8c04cf6de03023bc6717ecf3e844024be91d54903defc198b207970580ce8bdf', 13] },
  'domain:hardware': { before: ['56790129eb1a4043df169c3ac343214ff87fdd28af3a2aca89e91891f17f4f39', 1], after: ['c0f7f5f31c98f04d85aedca059e981aa6fbf1e19bc60ecb4f1dee177856d3573', 3] },
  'data:hardware-command': { before: [NONE, 0], after: ['b644fc33c7a9dd75efcb6ce6f8255a691f4711350961c238b967b8cb6493fe1d', 2] },
  'domain:unknown': { before: ['80d407d366fab8d185708e45c7e906932df2795bace4429cd8b66a8ceb22e98a', 0], after: ['53d17e98c19a03a64779fb676c2520b36323d3825577f6921ae1977b3dbcee40', 1] },
  'data:unknown': { before: ['80d407d366fab8d185708e45c7e906932df2795bace4429cd8b66a8ceb22e98a', 0], after: ['53d17e98c19a03a64779fb676c2520b36323d3825577f6921ae1977b3dbcee40', 1] },
  'domain:person': { before: ['80d407d366fab8d185708e45c7e906932df2795bace4429cd8b66a8ceb22e98a', 0], after: ['103ffb7af922da148cab5fac79afd3853113517b29faadfc524385870dc1d946', 1] },
  'domain:org-unit': { before: ['80d407d366fab8d185708e45c7e906932df2795bace4429cd8b66a8ceb22e98a', 0], after: ['fc7857c71350da08f8c89587dce320d59485b582bd76bfe7f07774218f7e3ae0', 1] },
  'data:personal': { before: ['bac13313741aff634a4c354b2e5c9a27cf7e754b778df3ec82fc1c45897682f6', 2], after: ['f6153bc15555bfc0bf852f08557ae636f7fa7731e8afc55aaecaddb3d0ffa4e8', 3] },
  'data:organization': { before: ['80d407d366fab8d185708e45c7e906932df2795bace4429cd8b66a8ceb22e98a', 0], after: ['fc7857c71350da08f8c89587dce320d59485b582bd76bfe7f07774218f7e3ae0', 1] },
  'domain:hardware;risk:hardware': { before: [NONE, 0], after: ['b644fc33c7a9dd75efcb6ce6f8255a691f4711350961c238b967b8cb6493fe1d', 2] },
  'risk:hardware;data:hardware-command': { before: [NONE, 0], after: ['b644fc33c7a9dd75efcb6ce6f8255a691f4711350961c238b967b8cb6493fe1d', 2] },
  'risk:write;data:unknown': { before: [NONE, 0], after: ['53d17e98c19a03a64779fb676c2520b36323d3825577f6921ae1977b3dbcee40', 1] },
  'domain:unknown;risk:write;data:unknown': { before: [NONE, 0], after: ['53d17e98c19a03a64779fb676c2520b36323d3825577f6921ae1977b3dbcee40', 1] },
  'domain:person;risk:destructive': { before: [NONE, 0], after: ['103ffb7af922da148cab5fac79afd3853113517b29faadfc524385870dc1d946', 1] },
  'risk:destructive;data:personal': { before: [NONE, 0], after: ['103ffb7af922da148cab5fac79afd3853113517b29faadfc524385870dc1d946', 1] },
  'domain:org-unit;risk:destructive;data:organization': { before: [NONE, 0], after: ['fc7857c71350da08f8c89587dce320d59485b582bd76bfe7f07774218f7e3ae0', 1] },
} as const);
/** Правила, которых пять команд и удалений не касаются (чтения, security, области identifier/biometrics/schedule/access-group/visitor/blacklist/territory, виды identifier/credentials/access-policy/biometrics/topology/hardware-state, чтения personal): выбор и хеш до и после совпадают. */
const UNCHANGED = Object.freeze({
  'risk:read': ['b78aa28b7de734513b82f40952a340314f1c1fc58b905bb3e7d745921b0c5d46', 13],
  'risk:security': ['4fec6b267095d88a05065274348e8b85b863a93e64566ec2a4e9b3402a67b3ad', 16],
  'data:hardware-state': ['56790129eb1a4043df169c3ac343214ff87fdd28af3a2aca89e91891f17f4f39', 1],
  'domain:hardware;risk:read': ['56790129eb1a4043df169c3ac343214ff87fdd28af3a2aca89e91891f17f4f39', 1],
  'risk:read;data:personal': ['80d407d366fab8d185708e45c7e906932df2795bace4429cd8b66a8ceb22e98a', 0],
  'domain:identifier': ['f6e37c35d4e91b393071c2fc5f5256e71a947c82cea6486dc47a1c92fc6eb9a4', 18],
  'domain:biometrics': ['818792af2cdd2242bb253cd1a94772f33f6a4dc5983fc39a2eb78aa6d8b27cbf', 7],
  'domain:schedule': ['94b8ab5357aa9711e09e3bbfd2e1f7e2610477549d3857b0f110a232a37854b8', 8],
  'domain:access-group': ['2a0e5aa19d72d1f764f875d9c2ed54bdf84e9d5eee5f9d9f2fdf279acd4b1a6a', 9],
  'domain:visitor': ['c8cd39ee0bf860b3b28eda76a5342decf6b47739b929d437ae8714da3d3175ae', 4],
  'domain:blacklist': ['bac13313741aff634a4c354b2e5c9a27cf7e754b778df3ec82fc1c45897682f6', 2],
  'domain:territory': ['e377afef76e78bf965acbb11eb94e99ca8fa2bc5800f65235191697ba5e4e60c', 2],
  'data:identifier': ['958dcd3d6934824e7dd6c337831b4b1fba7bbe8cbe9fc1d86d72f932806fb507', 8],
  'data:credentials': ['481c947489ef843a45cc709deea3788c94f3b6968d6af6af94449184db904e75', 2],
  'data:access-policy': ['2c5d9ad17de718c296e7608c10eefc3c423cb9f121863559f4e91793541048e8', 17],
  'data:biometrics': ['818792af2cdd2242bb253cd1a94772f33f6a4dc5983fc39a2eb78aa6d8b27cbf', 7],
  'data:topology': ['e377afef76e78bf965acbb11eb94e99ca8fa2bc5800f65235191697ba5e4e60c', 2],
});

const strip = (registry: Registry, keep: readonly string[] = []) => Object.freeze(registry.map(({ operation, ...entry }) => (keep.includes(entry.name) && operation !== undefined ? Object.freeze({ ...entry, operation }) : Object.freeze(entry))));
const BEFORE_SET = [...IDENTIFIER_READ_OPS, ...QR_PASSAGE_OPS, ...ACCESS_GROUP_OPS, ...SCHEDULE_OPS, ...VISITOR_OPS, ...BIO_OPS, ...IDENTIFIER_WRITE_OPS, ...TERRITORY_READ_OPS];
const WITH_BEFORE = strip(REGISTRY, BEFORE_SET);
const WITH_COMMANDS = strip(REGISTRY, [...BEFORE_SET, ...COMMAND_OPS]);
const FROZEN_DELTAS: Readonly<Record<string, Risk>> = Object.freeze({ ActivateVisitorRequest: 'security', CloseVisitorRequest: 'security', CloseAllActiveVisitorRequests: 'security', CreateStockIdentifier: 'security', EventsUnsubscribe: 'destructive', EventsUnsubscribeUrl: 'destructive' });
const FROZEN_ROWS = new Map<string, RevisionRow>(SDK_OPERATIONS.map(({ name, domain, risk, data }) => [name, Object.freeze({ domain, risk: FROZEN_DELTAS[name] ?? risk, data: Object.freeze([data]) })]));
const FROZEN_REVISION: Revision = Object.freeze({ catalog: '2026.09', sha256: OLD_REVISION, rowFor: (name: string) => FROZEN_ROWS.get(name), names: () => [...FROZEN_ROWS.keys()] });
// `!`: предпросмотр с флагами всегда возвращает конфигурацию (режим не help)
const configOf = async (rule: string) => (await parseWithFlags([CATALOG_FLAG, '--preview', `--allow-rule=${rule}`])).config!;
const compileWith = async (rule: string, registry: Registry) => compilePolicy(await configOf(rule), registry, FROZEN_REVISION);
const serve = (rule: string, pin: string, registry: Registry) => runKernel({ argv: [...S1_ARGV, `--allow-rule=${rule}`, `--expect-selection=${pin}`], registry, revision: FROZEN_REVISION, messages: [], fixture: { replies: [] } });

test('метки пяти операций в ТЕКУЩЕЙ редакции равны базовым строкам (команды — hardware/hardware/hardware-command ×2; GetAnyData — unknown/write/unknown; DeletePerson — person/destructive/personal; DeleteOrgUnit — org-unit/destructive/organization), дельт риска у них нет — хеш редакции этими операциями не меняется', () => {
  // `!`: имена операций есть и в текущей, и в замороженной редакции; иначе TypeError, как и раньше
  assert.deepEqual(COMMAND_OPS.map((name) => [name, REVISION.rowFor(name)!.domain, REVISION.rowFor(name)!.risk, [...REVISION.rowFor(name)!.data]]), [
    ['DeleteOrgUnit', 'org-unit', 'destructive', ['organization']], ['DeletePerson', 'person', 'destructive', ['personal']], ['GetAnyData', 'unknown', 'write', ['unknown']],
    ['SendHardwareCommand', 'hardware', 'hardware', ['hardware-command']], ['SendVerificationCommand', 'hardware', 'hardware', ['hardware-command']],
  ]);
  for (const name of COMMAND_OPS) {
    assert.equal(RISK_DELTAS[name], undefined, `${name}: дельты риска нет — строка = базовая строка`);
    assert.equal(REVISION.rowFor(name)!.risk, FROZEN_ROWS.get(name)!.risk, `${name}: текущий риск = замороженный`);
  }
});

test('переходы пина на ФИКСИРОВАННОМ составе (прежние семейства операций и операторские сеансы → + пять команд и удалений, замороженная редакция): all 51→56, остальные правила — по таблице PINS; значения закреплены; старые пины не совпадают с новыми', async () => {
  for (const [rule, { before, after }] of Object.entries(PINS)) {
    const old = await compileWith(rule, WITH_BEFORE), now = await compileWith(rule, WITH_COMMANDS);
    assert.deepEqual([old.hash, old.selected.length], before, `${rule}: без пяти операций`);
    assert.deepEqual([now.hash, now.selected.length], after, `${rule}: с пятью операциями`);
    assert.notEqual(old.hash, now.hash, rule);
    assert.ok(now.requiresPin, `${rule}: правило широкое — пин обязателен`);
  }
});

test('состав выбора: risk:hardware, data:hardware-command и domain:hardware;risk:hardware добавляют ровно обе команды оборудованию; domain:hardware — те же две (GetHardwareState уже был); risk:write и составные с data:unknown — GetAnyData; risk:destructive — DeleteOrgUnit и DeletePerson; области и виды — по таблице меток; all — все пять', async () => {
  const added = async (rule: string) => {
    const before = (await compileWith(rule, WITH_BEFORE)).selected;
    const now = compilePolicy({ ...(await configOf(rule)), 'previous-selection': before }, WITH_COMMANDS, FROZEN_REVISION);
    assert.deepEqual(now.delta!.removed, [], `${rule}: ничего не убрано`);   // `!`: `previous-selection` задан — delta есть, иначе TypeError, как и раньше
    return now.delta!.added.slice().sort();
  };
  const labelled = (field: 'domain' | 'risk' | 'data', value: string) => SDK_OPERATIONS.filter((row) => COMMAND_OPS.includes(row.name) && row[field] === value).map((row) => row.name).sort();
  assert.deepEqual(labelled('risk', 'hardware'), HARDWARE);
  for (const rule of ['risk:hardware', 'data:hardware-command', 'domain:hardware', 'domain:hardware;risk:hardware', 'risk:hardware;data:hardware-command']) assert.deepEqual(await added(rule), HARDWARE, rule);
  assert.deepEqual(await added('all'), COMMAND_OPS);
  assert.deepEqual(labelled('risk', 'write'), ['GetAnyData']);
  for (const rule of ['risk:write', 'domain:unknown', 'data:unknown', 'risk:write;data:unknown', 'domain:unknown;risk:write;data:unknown']) assert.deepEqual(await added(rule), ['GetAnyData'], rule);
  assert.deepEqual(labelled('risk', 'destructive'), ['DeleteOrgUnit', 'DeletePerson']);
  assert.deepEqual(await added('risk:destructive'), ['DeleteOrgUnit', 'DeletePerson']);
  for (const rule of ['domain:person', 'data:personal', 'domain:person;risk:destructive', 'risk:destructive;data:personal', 'domain:person;risk:destructive;data:personal']) assert.deepEqual(await added(rule), ['DeletePerson'], rule);
  for (const rule of ['domain:org-unit', 'data:organization', 'domain:org-unit;risk:destructive;data:organization']) assert.deepEqual(await added(rule), ['DeleteOrgUnit'], rule);
});

test('правила, которых пять команд и удалений не касаются (чтения, security, области identifier/biometrics/schedule/access-group/visitor/blacklist/territory, виды identifier/credentials/access-policy/biometrics/topology/hardware-state, чтения personal), пина не меняют: выбор и хеш на составе до и после совпадают и закреплены, имён пяти операций в выборе нет', async () => {
  for (const [rule, pinned] of Object.entries(UNCHANGED)) {
    const old = await compileWith(rule, WITH_BEFORE), now = await compileWith(rule, WITH_COMMANDS);
    assert.deepEqual([now.hash, now.selected.length], pinned, `${rule}: закреплённое значение`);
    assert.deepEqual([old.hash, old.selected.length], pinned, `${rule}: без пяти операций то же`);
    assert.ok(now.selected.every((name) => !COMMAND_OPS.includes(name)), `${rule}: имён пяти операций в выборе нет`);
  }
});

for (const rule of ['risk:hardware', 'domain:hardware', 'risk:write', 'risk:destructive', 'data:personal'] as const) {
  test(`запуск ${rule} (состав с пятью операциями): пин, действовавший без них, отвергается — код 2, pin_mismatch без значений, ни одного соединения; пин из нового предпросмотра принимается`, async () => {
    const [oldPin] = PINS[rule].before;
    const refused = await serve(rule, oldPin, WITH_COMMANDS);
    assert.equal(refused.code, 2);
    assert.match(refused.stderr, /ключ expect-selection: хеш выбора не совпал/);
    assert.ok(!refused.stderr.includes(oldPin) && !refused.stderr.includes(CREDENTIALS.password), 'значения не отражаются');
    assert.equal(refused.stdout, '');
    assert.deepEqual([refused.counters.tcp, refused.counters.posts], [0, 0]);
    const fresh = (await compileWith(rule, WITH_COMMANDS)).hash;
    const accepted = await serve(rule, fresh, WITH_COMMANDS);
    assert.equal(accepted.code, 0, accepted.stderr);
    assert.equal(accepted.stderr.includes('хеш выбора не совпал'), false);
  });
}

test('явный выбор по имени пинов не требует и от состава других операций не зависит: каждое из пяти имён выбирается отдельно (узкий выбор по имени); широкое правило risk:hardware тянет обе команды оборудованию — пользователь видит их в added предпросмотра', async () => {
  for (const name of COMMAND_OPS) {
    const policy = compilePolicy(await configOf(`name:${name}`), WITH_COMMANDS, FROZEN_REVISION);
    assert.deepEqual(policy.selected.slice(), [name]);
    assert.equal(policy.requiresPin, false, `${name}: узкий выбор по имени пин не требует`);
  }
});

test('по умолчанию (без правил) выбрано ноль операций, в том числе из этих пяти: выбор команд оборудованию и удалений — решение пользователя экземпляра', async () => {
  const launch = await parseWithFlags([CATALOG_FLAG, '--preview']);
  const policy = compilePolicy(launch.config!, WITH_COMMANDS, FROZEN_REVISION);   // `!`: предпросмотр возвращает конфигурацию
  assert.deepEqual([policy.selected.length, policy.requiresPin], [0, false]);
});
