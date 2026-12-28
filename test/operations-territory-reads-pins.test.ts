// Чтения топологии, подгрупп доступа и состояния оборудования: переходы пина итогового выбора широких правил после появления четырёх S1-чтений — GetTerritoriesHierarhy и
// GetTerritorySubItems (область territory, вид topology), GetSubAccessGroups (область access-group, вид access-policy), GetHardwareState (область hardware, вид hardware-state); все — risk read. Метки этих чтений равны
// базовым строкам (хеш редакции не меняется), но `risk:read`, `all` и правила по их областям и видам данных теперь выбирают и их: `domain:hardware` / `data:hardware-state` — первые правила, у которых выбор не пуст.
// Проверка идёт на ФИКСИРОВАННОМ составе (шесть операций чтения идентификаторов + пять — роли прохода и QR-группы + восемь — группы доступа + восемь — расписания + шесть — заявки посетителей и чёрный список + семь — биометрия; затем плюс четыре чтения) и
// ЗАМОРОЖЕННОЙ редакции (базовые строки плюс шесть исходных дельт риска), поэтому операции, добавленные позже, и правки реестра эти значения не ломают. Исторические проверки — operations-pins,
// operations-access-group-pins, operations-passage-qr-pins, operations-schedule-holiday-pins, operations-visitor-blacklist-pins, operations-bio-pins — не меняются.
import assert from 'node:assert/strict';
import test from 'node:test';
import type { Registry, Revision, Risk } from '../contracts/kernel.d.mts';
import { REGISTRY } from '../src/registry.ts';
import { SDK_OPERATIONS } from '../src/v2/inventory.ts';
import { REVISION, RISK_DELTAS } from '../src/kernel/revision.ts';
import { compilePolicy } from '../src/kernel/config.ts';
import { parseWithFlags } from './helpers/launch-file.ts';
import { CREDENTIALS, CATALOG_FLAG, runKernel, S1_ARGV } from './helpers/op-kit.ts';

const IDENTIFIER_READ_OPS = Object.freeze(['GetAllStockIdentifiers', 'GetCardCodeFromUID', 'GetFreeStockIdentifier', 'GetIdentifierExtraData', 'GetPersonIdentifiers', 'GetUnique4bCardCode']);
const PASSAGE_OPS = Object.freeze(['CreateAdvancedQRGroup', 'CreatePassageRole', 'DeleteAdvancedQRGroup', 'DeletePassageRole', 'SavePassageRole']);
const ACCESS_GROUP_OPS = Object.freeze(['AddSubAccessGroup', 'CreateAccessGroup', 'CreateTempAccessGroup', 'CreateVehicleAccessGroup', 'CreateVehicleTempAccessGroup', 'DeleteAccessGroup', 'DeleteSubAccessGroup', 'SetInheritedAccessGroups']);
const SCHEDULE_OPS = Object.freeze(['CreateAccessSchedule', 'DeleteHolidays', 'DeleteSchedule', 'DeleteScheduleDays', 'SaveSchedule', 'SetHolidays', 'SetScheduleDays', 'SetScheduleFix']);
const VISITOR_BLACKLIST_OPS = Object.freeze(['ActivateVisitorRequest', 'AddToBlackList', 'CloseAllActiveVisitorRequests', 'CloseVisitorRequest', 'RemoveFromBlackList', 'SaveVisitorRequest']);
const BIO_OPS = Object.freeze(['AddBioIdentifier', 'DeleteBioIdentifier', 'DeletePersonBioIdentifier', 'GetAllBioIdentifiers', 'GetMultipleBioIdentifiers', 'GetPersonBioIdentifiers', 'SaveBioIdentifier']);
const TERRITORY_READ_OPS = Object.freeze(['GetHardwareState', 'GetSubAccessGroups', 'GetTerritoriesHierarhy', 'GetTerritorySubItems']);
const OLD_REVISION = '6658368447dca924796fc9be61afac42bb63abb80009a9da16c2eec7d385dfd3';
const NONE = '80d407d366fab8d185708e45c7e906932df2795bace4429cd8b66a8ceb22e98a';
/** Пины ДО добавления четырёх чтений (состав: чтения идентификаторов, роли прохода, группы доступа, расписания, заявки посетителей, биометрия) и ПОСЛЕ (плюс четыре чтения), закреплены значениями из предпросмотра; число — размер исполнимого выбора. */
const PINS = Object.freeze({
  all: { before: ['cf000d5f58f5e9eaf920708099eb399bb340a5fdd03e8a230a984d4527fc2639', 40], after: ['a55e796bef4efb6db7fd9ca8422ec2727884c7809b99994f5cf047f8a88d4b85', 44] },
  'risk:read': { before: ['578f7b14c875139c7b9b1734ee7ad0d7f5901caf07456d17444ad60bfafb06dc', 9], after: ['b78aa28b7de734513b82f40952a340314f1c1fc58b905bb3e7d745921b0c5d46', 13] },
  'domain:territory': { before: ['80d407d366fab8d185708e45c7e906932df2795bace4429cd8b66a8ceb22e98a', 0], after: ['e377afef76e78bf965acbb11eb94e99ca8fa2bc5800f65235191697ba5e4e60c', 2] },
  'data:topology': { before: ['80d407d366fab8d185708e45c7e906932df2795bace4429cd8b66a8ceb22e98a', 0], after: ['e377afef76e78bf965acbb11eb94e99ca8fa2bc5800f65235191697ba5e4e60c', 2] },
  'domain:access-group': { before: ['ee0bdae588949a880439bada8bac1e07f1e87489cdec028a1b818b4169c122e1', 8], after: ['2a0e5aa19d72d1f764f875d9c2ed54bdf84e9d5eee5f9d9f2fdf279acd4b1a6a', 9] },
  'data:access-policy': { before: ['05166ed1328c35bd6d5d57ae57227113dede9612f8fd2a06d1041563b7bf712f', 14], after: ['a9dbf5e6115345c5907fca848784d001050c4a95cb0529ea708c9bac578f5a30', 15] },
  'domain:hardware': { before: [NONE, 0], after: ['56790129eb1a4043df169c3ac343214ff87fdd28af3a2aca89e91891f17f4f39', 1] },
  'data:hardware-state': { before: [NONE, 0], after: ['56790129eb1a4043df169c3ac343214ff87fdd28af3a2aca89e91891f17f4f39', 1] },
  'domain:territory;risk:read': { before: ['80d407d366fab8d185708e45c7e906932df2795bace4429cd8b66a8ceb22e98a', 0], after: ['e377afef76e78bf965acbb11eb94e99ca8fa2bc5800f65235191697ba5e4e60c', 2] },
  'risk:read;data:topology': { before: ['80d407d366fab8d185708e45c7e906932df2795bace4429cd8b66a8ceb22e98a', 0], after: ['e377afef76e78bf965acbb11eb94e99ca8fa2bc5800f65235191697ba5e4e60c', 2] },
  'domain:access-group;risk:read;data:access-policy': { before: ['80d407d366fab8d185708e45c7e906932df2795bace4429cd8b66a8ceb22e98a', 0], after: ['a741ebd1e1b26db259fb92c8301c32272f51d150a3a915adaad482584f7fd89e', 1] },
  'risk:read;data:access-policy': { before: ['38f57da07587252876d92d5ca8180b96935d2917c4d3a9496db0698c45c40d25', 1], after: ['cb4feb0b895cd4e5ee5b81e526a19fdec0c637cd444613c925aee721a78901d4', 2] },
  'domain:hardware;risk:read': { before: [NONE, 0], after: ['56790129eb1a4043df169c3ac343214ff87fdd28af3a2aca89e91891f17f4f39', 1] },
  'risk:read;data:hardware-state': { before: [NONE, 0], after: ['56790129eb1a4043df169c3ac343214ff87fdd28af3a2aca89e91891f17f4f39', 1] },
} as const);
/** Правила, которых четыре чтения не касаются: классы write, destructive, security, hardware (среди них одни чтения), области biometrics/schedule/identifier/visitor/blacklist, чтения personal. Выбор и хеш до и после совпадают. */
const UNCHANGED = Object.freeze({
  'risk:write': ['97d692cd3e29aa89b5d2fadc85875e0eb14c037d72aa2adfa9e8bd75aa210e19', 11],
  'risk:destructive': ['83ce3e32b253f6c1ba6520af5a10ac58d23242894ee8f145ff2de34029b1e751', 9],
  'risk:security': ['f6de1f774220da5dfe36ebc9bf23e426c1ee4a7b830b27244983aba5ab403615', 11],
  'risk:hardware': [NONE, 0],
  'domain:hardware;risk:hardware': [NONE, 0],
  'domain:biometrics': ['818792af2cdd2242bb253cd1a94772f33f6a4dc5983fc39a2eb78aa6d8b27cbf', 7],
  'domain:schedule': ['94b8ab5357aa9711e09e3bbfd2e1f7e2610477549d3857b0f110a232a37854b8', 8],
  'domain:identifier': ['0f7554f7b93009862731698e58e289c7b98db01d403a57beb47a78de0275ed34', 11],
  'domain:visitor': ['c8cd39ee0bf860b3b28eda76a5342decf6b47739b929d437ae8714da3d3175ae', 4],
  'domain:blacklist': ['bac13313741aff634a4c354b2e5c9a27cf7e754b778df3ec82fc1c45897682f6', 2],
  'risk:read;data:personal': ['80d407d366fab8d185708e45c7e906932df2795bace4429cd8b66a8ceb22e98a', 0],
  'data:personal': ['bac13313741aff634a4c354b2e5c9a27cf7e754b778df3ec82fc1c45897682f6', 2],
} as const);

const strip = (registry: Registry, keep: readonly string[] = []) => Object.freeze(registry.map(({ operation, ...entry }) => (keep.includes(entry.name) && operation !== undefined ? Object.freeze({ ...entry, operation }) : Object.freeze(entry))));
const BEFORE_SET = [...IDENTIFIER_READ_OPS, ...PASSAGE_OPS, ...ACCESS_GROUP_OPS, ...SCHEDULE_OPS, ...VISITOR_BLACKLIST_OPS, ...BIO_OPS];
const WITH_BEFORE = strip(REGISTRY, BEFORE_SET);
const WITH_TERRITORY_READS = strip(REGISTRY, [...BEFORE_SET, ...TERRITORY_READ_OPS]);
const FROZEN_DELTAS: Readonly<Record<string, Risk>> = Object.freeze({ ActivateVisitorRequest: 'security', CloseVisitorRequest: 'security', CloseAllActiveVisitorRequests: 'security', CreateStockIdentifier: 'security', EventsUnsubscribe: 'destructive', EventsUnsubscribeUrl: 'destructive' });
const FROZEN_ROWS = new Map(SDK_OPERATIONS.map(({ name, domain, risk, data }) => [name, Object.freeze({ domain, risk: FROZEN_DELTAS[name] ?? risk, data: Object.freeze([data]) })]));
const FROZEN_REVISION: Revision = Object.freeze({ catalog: '2026.09', sha256: OLD_REVISION, rowFor: (name: string) => FROZEN_ROWS.get(name), names: () => [...FROZEN_ROWS.keys()] });
// `!`: предпросмотр с верными флагами даёт конфигурацию; иначе compilePolicy упал бы с TypeError, как и раньше.
const configOf = async (rule: string) => (await parseWithFlags([CATALOG_FLAG, '--preview', `--allow-rule=${rule}`])).config!;
const compileWith = async (rule: string, registry: Registry) => compilePolicy(await configOf(rule), registry, FROZEN_REVISION);
const serve = (rule: string, pin: string, registry: Registry) => runKernel({ argv: [...S1_ARGV, `--allow-rule=${rule}`, `--expect-selection=${pin}`], registry, revision: FROZEN_REVISION, messages: [], fixture: { replies: [] } });

// `!`: строка редакции и замороженная строка есть у каждого имени чтений; иначе TypeError, как и раньше.
test('метки четырёх чтений в ТЕКУЩЕЙ редакции равны базовым строкам (risk read; territory/topology ×2, access-group/access-policy, hardware/hardware-state), дельт риска у них нет — хеш редакции этими чтениями не меняется', () => {
  assert.deepEqual(TERRITORY_READ_OPS.map((name) => [name, REVISION.rowFor(name)!.domain, REVISION.rowFor(name)!.risk, [...REVISION.rowFor(name)!.data]]), [
    ['GetHardwareState', 'hardware', 'read', ['hardware-state']], ['GetSubAccessGroups', 'access-group', 'read', ['access-policy']],
    ['GetTerritoriesHierarhy', 'territory', 'read', ['topology']], ['GetTerritorySubItems', 'territory', 'read', ['topology']],
  ]);
  for (const name of TERRITORY_READ_OPS) {
    assert.equal(RISK_DELTAS[name], undefined, `${name}: дельты риска нет — строка = базовая строка`);
    assert.equal(REVISION.rowFor(name)!.risk, FROZEN_ROWS.get(name)!.risk, `${name}: текущий риск = замороженный`);
  }
});

test('переходы пина на ФИКСИРОВАННОМ составе (без четырёх чтений → с ними, замороженная редакция): all 40→44, остальные правила — по таблице PINS; значения закреплены; старые пины не совпадают с новыми', async () => {
  for (const [rule, { before, after }] of Object.entries(PINS)) {
    const old = await compileWith(rule, WITH_BEFORE), now = await compileWith(rule, WITH_TERRITORY_READS);
    assert.deepEqual([old.hash, old.selected.length], before, `${rule}: до добавления четырёх чтений`);
    assert.deepEqual([now.hash, now.selected.length], after, `${rule}: после добавления четырёх чтений`);
    assert.notEqual(old.hash, now.hash, rule);
    assert.ok(now.requiresPin, `${rule}: правило широкое — пин обязателен`);
  }
});

test('состав выбора: risk:read и all добавляют ровно четыре новых чтения; domain:territory, data:topology и их составные — GetTerritoriesHierarhy и GetTerritorySubItems; domain:access-group, data:access-policy и risk:read;data:access-policy — GetSubAccessGroups; domain:hardware и data:hardware-state — GetHardwareState; множества выведены из таблицы меток, а не из кода операций', async () => {
  const added = async (rule: string) => {
    const before = (await compileWith(rule, WITH_BEFORE)).selected;
    const now = compilePolicy({ ...(await configOf(rule)), 'previous-selection': before }, WITH_TERRITORY_READS, FROZEN_REVISION);
    assert.deepEqual(now.delta!.removed, [], `${rule}: ничего не убрано`);
    return now.delta!.added.slice().sort();
  };
  const labelled = (domain: string) => SDK_OPERATIONS.filter((row) => TERRITORY_READ_OPS.includes(row.name) && row.domain === domain).map((row) => row.name).sort();
  assert.deepEqual(await added('risk:read'), TERRITORY_READ_OPS);
  assert.deepEqual(await added('all'), TERRITORY_READ_OPS);
  assert.deepEqual(labelled('territory'), ['GetTerritoriesHierarhy', 'GetTerritorySubItems']);
  for (const rule of ['domain:territory', 'data:topology', 'domain:territory;risk:read', 'risk:read;data:topology']) assert.deepEqual(await added(rule), ['GetTerritoriesHierarhy', 'GetTerritorySubItems'], rule);
  assert.deepEqual(labelled('access-group'), ['GetSubAccessGroups']);
  for (const rule of ['domain:access-group', 'data:access-policy', 'risk:read;data:access-policy', 'domain:access-group;risk:read;data:access-policy']) assert.deepEqual(await added(rule), ['GetSubAccessGroups'], rule);
  assert.deepEqual(labelled('hardware'), ['GetHardwareState']);
  for (const rule of ['domain:hardware', 'data:hardware-state', 'domain:hardware;risk:read', 'risk:read;data:hardware-state']) assert.deepEqual(await added(rule), ['GetHardwareState'], rule);
});

test('правила, которых четыре чтения не касаются (write, destructive, security, hardware-класс, области biometrics, schedule, identifier, visitor, blacklist, чтения personal), пина не меняют: выбор и хеш на составе до и после добавления чтений совпадают и закреплены, имён этих чтений в выборе нет', async () => {
  for (const [rule, pinned] of Object.entries(UNCHANGED)) {
    const old = await compileWith(rule, WITH_BEFORE), now = await compileWith(rule, WITH_TERRITORY_READS);
    assert.deepEqual([now.hash, now.selected.length], pinned, `${rule}: закреплённое значение`);
    assert.deepEqual([old.hash, old.selected.length], pinned, `${rule}: до добавления четырёх чтений то же`);
    assert.ok(now.selected.every((name) => !TERRITORY_READ_OPS.includes(name)), `${rule}: имён четырёх чтений в выборе нет`);
  }
});

for (const rule of ['risk:read', 'domain:territory', 'domain:access-group', 'domain:hardware', 'data:hardware-state'] as const) {
  test(`запуск ${rule} (состав с четырьмя чтениями): пин, действовавший до их добавления, отвергается — код 2, pin_mismatch без значений, ни одного соединения; пин из нового предпросмотра принимается`, async () => {
    const [oldPin] = PINS[rule].before;
    const refused = await serve(rule, oldPin, WITH_TERRITORY_READS);
    assert.equal(refused.code, 2);
    assert.match(refused.stderr, /ключ expect-selection: хеш выбора не совпал/);
    assert.ok(!refused.stderr.includes(oldPin) && !refused.stderr.includes(CREDENTIALS.password), 'значения не отражаются');
    assert.equal(refused.stdout, '');
    assert.deepEqual([refused.counters.tcp, refused.counters.posts], [0, 0]);
    const fresh = (await compileWith(rule, WITH_TERRITORY_READS)).hash;
    const accepted = await serve(rule, fresh, WITH_TERRITORY_READS);
    assert.equal(accepted.code, 0, accepted.stderr);
    assert.equal(accepted.stderr.includes('хеш выбора не совпал'), false);
  });
}

test('явный выбор по имени пинов не требует и от четырёх чтений не зависит: каждое из четырёх имён выбирается отдельно (узкий выбор по имени)', async () => {
  for (const name of TERRITORY_READ_OPS) {
    const policy = compilePolicy(await configOf(`name:${name}`), WITH_TERRITORY_READS, FROZEN_REVISION);
    assert.deepEqual(policy.selected.slice(), [name]);
    assert.equal(policy.requiresPin, false, `${name}: узкий выбор по имени пин не требует`);
  }
});
