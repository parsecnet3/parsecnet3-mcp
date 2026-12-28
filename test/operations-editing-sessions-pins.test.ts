// Четыре операции сеансов редактирования: переходы пина итогового выбора широких и узких правил при добавлении имён OpenPersonEditingSession, ClosePersonEditingSession,
// OpenOrgUnitEditingSession, CloseOrgUnitEditingSession. Хеш редакции прежний: метки четырёх (область person|org-unit, риск write, вид editing-session) равны строкам редакции = базовым строкам, дельт риска нет.
// Проверка идёт на ФИКСИРОВАННОМ составе: 60 операций (литеральный список прежних семейств операций и четырёх операторских сеансов — OpenSession, OpenSessionWithInLocale, ContinueSession, CloseSession — «до» добавления сеансов редактирования); «после» = тот же состав + четыре имени сеансов редактирования.
// Операции, добавленные позже, значения не ломают. Правила, которых сеансы редактирования не касаются (read, security, destructive, session, hardware, identifier и т. д.), хеша не меняют. Старый пин отвергается запуском
// (pin_mismatch, код 2), новый берётся из предпросмотра (в delta — добавленные имена). Узкий выбор по имени пина не требует и меняется только появлением имени.
import assert from 'node:assert/strict';
import test from 'node:test';
import type { Registry } from '../contracts/kernel.d.mts';
import { REGISTRY } from '../src/registry.ts';
import { REVISION, RISK_DELTAS } from '../src/kernel/revision.ts';
import { parseWithFlags } from './helpers/launch-file.ts';
import { compileBeforeSubscriptions as compilePolicy, REVISION_BEFORE_SUBSCRIPTIONS } from './helpers/revision-before-subscriptions.ts';
import { CREDENTIALS, CATALOG_FLAG, runKernel, S1_ARGV } from './helpers/op-kit.ts';

const EDITING_OPS = Object.freeze(['CloseOrgUnitEditingSession', 'ClosePersonEditingSession', 'OpenOrgUnitEditingSession', 'OpenPersonEditingSession']);
const BASE = Object.freeze(['ActivateVisitorRequest', 'AddBioIdentifier', 'AddSubAccessGroup', 'AddToBlackList', 'CloseAllActiveVisitorRequests', 'CloseSession', 'CloseVisitorRequest', 'ContinueSession', 'CreateAccessGroup', 'CreateAccessSchedule',
  'CreateAdvancedQRGroup', 'CreatePassageRole', 'CreateStockIdentifier', 'CreateTempAccessGroup', 'CreateVehicleAccessGroup', 'CreateVehicleTempAccessGroup', 'DeleteAccessGroup', 'DeleteAdvancedQRGroup', 'DeleteBioIdentifier', 'DeleteHolidays',
  'DeleteIdentifier', 'DeleteOrgUnit', 'DeletePassageRole', 'DeletePerson', 'DeletePersonBioIdentifier', 'DeleteSchedule', 'DeleteScheduleDays', 'DeleteStockIdentifier', 'DeleteSubAccessGroup', 'GenerateAdvancedParsecQRCode', 'GenerateParsecQRCode',
  'GetAllBioIdentifiers', 'GetAllStockIdentifiers', 'GetAnyData', 'GetCardCodeFromUID', 'GetFreeStockIdentifier', 'GetHardwareState', 'GetIdentifierExtraData', 'GetMultipleBioIdentifiers', 'GetPersonBioIdentifiers', 'GetPersonIdentifiers',
  'GetSubAccessGroups', 'GetTerritoriesHierarhy', 'GetTerritorySubItems', 'GetUnique4bCardCode', 'OpenSession', 'OpenSessionWithInLocale', 'RemoveFromBlackList', 'SaveBioIdentifier', 'SavePassageRole', 'SaveSchedule', 'SaveVisitorRequest',
  'SendHardwareCommand', 'SendVerificationCommand', 'SetHolidays', 'SetIdentifierExtraData', 'SetIdentifierPrivileges', 'SetInheritedAccessGroups', 'SetScheduleDays', 'SetScheduleFix']);
const NONE = '80d407d366fab8d185708e45c7e906932df2795bace4429cd8b66a8ceb22e98a';
/** Правила, у которых операции сеансов редактирования меняют состав выбора: пин «до» (фиксированный состав без них) и «после» (с четырьмя именами); число — размер выбора. Значения взяты из предпросмотра на фиксированном составе. */
type Pin = { readonly before: readonly [hash: string, count: number]; readonly after: readonly [hash: string, count: number]; readonly added: readonly string[] };
const PINS: Readonly<Record<string, Pin>> = Object.freeze({
  all: { before: ['353c16785da0887bdca5a4c514f88a26302786068f1fb27f176bce3d0c44a041', 60], after: ['01a7c03de3e3f765a87d6767bc86379deb93cb280493c24d592f92a2d50e45dd', 64], added: EDITING_OPS },
  'risk:write': { before: ['16466e2cb4eba72141b1064ee2cd6a51b840c301949407abae94534caa11dc85', 12], after: ['a6df33962a61460c7033eb67db802a8ba5ddbc6dd07fcd3115b039c6867208cb', 16], added: EDITING_OPS },
  'domain:person': { before: ['103ffb7af922da148cab5fac79afd3853113517b29faadfc524385870dc1d946', 1], after: ['be2f57665841706a6bd0e5314d2cd2e797698ba4a8cff388df07193209ac41e7', 3], added: ['ClosePersonEditingSession', 'OpenPersonEditingSession'] },
  'domain:org-unit': { before: ['fc7857c71350da08f8c89587dce320d59485b582bd76bfe7f07774218f7e3ae0', 1], after: ['b84aecfc2a01c8778c914baf3e7327a4f88e16013f1015d5de53db4da44795be', 3], added: ['CloseOrgUnitEditingSession', 'OpenOrgUnitEditingSession'] },
  'data:editing-session': { before: [NONE, 0], after: ['b7759c5062b63e5ae4f233af92b136b03d2a6f0bcefea0684e878eb3cbdf250a', 4], added: EDITING_OPS },
  'domain:person;risk:write': { before: ['80d407d366fab8d185708e45c7e906932df2795bace4429cd8b66a8ceb22e98a', 0], after: ['283b6bea7de62c608075a5b9041c13080f8acc41ac6a34b99b08d2dcb86f1a63', 2], added: ['ClosePersonEditingSession', 'OpenPersonEditingSession'] },
  'domain:org-unit;risk:write': { before: ['80d407d366fab8d185708e45c7e906932df2795bace4429cd8b66a8ceb22e98a', 0], after: ['c590582355efb5a132627e69d6b7ba5ab6cc9fa8de6b6e4cf9fafd744a4c060b', 2], added: ['CloseOrgUnitEditingSession', 'OpenOrgUnitEditingSession'] },
  'risk:write;data:editing-session': { before: [NONE, 0], after: ['b7759c5062b63e5ae4f233af92b136b03d2a6f0bcefea0684e878eb3cbdf250a', 4], added: EDITING_OPS },
  'domain:person;data:editing-session': { before: [NONE, 0], after: ['283b6bea7de62c608075a5b9041c13080f8acc41ac6a34b99b08d2dcb86f1a63', 2], added: ['ClosePersonEditingSession', 'OpenPersonEditingSession'] },
  'domain:org-unit;data:editing-session': { before: [NONE, 0], after: ['c590582355efb5a132627e69d6b7ba5ab6cc9fa8de6b6e4cf9fafd744a4c060b', 2], added: ['CloseOrgUnitEditingSession', 'OpenOrgUnitEditingSession'] },
  'domain:person;risk:write;data:editing-session': { before: [NONE, 0], after: ['283b6bea7de62c608075a5b9041c13080f8acc41ac6a34b99b08d2dcb86f1a63', 2], added: ['ClosePersonEditingSession', 'OpenPersonEditingSession'] },
  'domain:org-unit;risk:write;data:editing-session': { before: [NONE, 0], after: ['c590582355efb5a132627e69d6b7ba5ab6cc9fa8de6b6e4cf9fafd744a4c060b', 2], added: ['CloseOrgUnitEditingSession', 'OpenOrgUnitEditingSession'] },
  'name:OpenPersonEditingSession': { before: [NONE, 0], after: ['7db62b1dcbf78c940d08e77d8f07022fff6f37f30282bb73505663bd4be41d97', 1], added: ['OpenPersonEditingSession'] },
  'name:OpenOrgUnitEditingSession': { before: [NONE, 0], after: ['e7e1e2ceaed324b3e317e6c4cdc5dfd3de62af8e7f58c673e0b648c725b1bf5d', 1], added: ['OpenOrgUnitEditingSession'] },
  'name:ClosePersonEditingSession': { before: [NONE, 0], after: ['d3564f266d39881a65543224a1712ff8662c99e689d75514afe62225979bab36', 1], added: ['ClosePersonEditingSession'] },
  'name:CloseOrgUnitEditingSession': { before: [NONE, 0], after: ['9e8ec3df5b25009cc31ccbec5239a97e27401b6146072f2b694cef5563af2963', 1], added: ['CloseOrgUnitEditingSession'] },
  'name:OpenPersonEditingSession,ClosePersonEditingSession': { before: [NONE, 0], after: ['283b6bea7de62c608075a5b9041c13080f8acc41ac6a34b99b08d2dcb86f1a63', 2], added: ['ClosePersonEditingSession', 'OpenPersonEditingSession'] },
});
/** Правила, которых сеансы редактирования не касаются: хеш и число до и после совпадают. */
const UNCHANGED: Readonly<Record<string, readonly [hash: string, count: number]>> = Object.freeze({
  'risk:read': ['b78aa28b7de734513b82f40952a340314f1c1fc58b905bb3e7d745921b0c5d46', 13], 'risk:security': ['4fec6b267095d88a05065274348e8b85b863a93e64566ec2a4e9b3402a67b3ad', 16], 'risk:destructive': ['8c04cf6de03023bc6717ecf3e844024be91d54903defc198b207970580ce8bdf', 13],
  'risk:session': ['d2291bb6f072cde44e97c262d831ba2a4c2661b42288486b6d5e08b801a74d74', 4], 'risk:hardware': ['b644fc33c7a9dd75efcb6ce6f8255a691f4711350961c238b967b8cb6493fe1d', 2], 'domain:session': ['d2291bb6f072cde44e97c262d831ba2a4c2661b42288486b6d5e08b801a74d74', 4],
  'domain:identifier': ['f6e37c35d4e91b393071c2fc5f5256e71a947c82cea6486dc47a1c92fc6eb9a4', 18], 'data:personal': ['f6153bc15555bfc0bf852f08557ae636f7fa7731e8afc55aaecaddb3d0ffa4e8', 3], 'data:organization': ['fc7857c71350da08f8c89587dce320d59485b582bd76bfe7f07774218f7e3ae0', 1],
  'data:credentials': ['d971a533cca93676d6fb046afcb6eac40049f883d2654c337b049564cab5a91e', 4], 'data:session': ['07bfa20b920d6566c16d13778db46e1f166965b49e32834b43911e4fa8564c4f', 2],
  'domain:person;risk:destructive': ['103ffb7af922da148cab5fac79afd3853113517b29faadfc524385870dc1d946', 1], 'domain:person;risk:read': ['80d407d366fab8d185708e45c7e906932df2795bace4429cd8b66a8ceb22e98a', 0],
});

const strip = (keep: readonly string[]): Registry => Object.freeze(REGISTRY.map(({ operation, ...entry }) => (keep.includes(entry.name) && operation !== undefined ? Object.freeze({ ...entry, operation }) : Object.freeze(entry))));
const BEFORE = strip(BASE);
const AFTER = strip([...BASE, ...EDITING_OPS]);
// `!`: допустимые флаги разбираются в настройки (`config` не `null`); иначе TypeError на чтении, как и раньше.
const configOf = async (rule: string) => (await parseWithFlags([CATALOG_FLAG, '--preview', `--allow-rule=${rule}`])).config!;
// Выбор из одних S2/S3-операций реквизитов не принимает (их нужны только открывателю сеанса и S1): для него argv без --username/--password и без внутреннего сеанса.
const NO_CREDENTIALS = Object.freeze([CATALOG_FLAG, '--allow-insecure-http']);
const serve = (rule: string, pin: string, registry: Registry, argv: readonly string[] = S1_ARGV) => runKernel({ argv: [...argv, `--allow-rule=${rule}`, `--expect-selection=${pin}`], registry, revision: REVISION_BEFORE_SUBSCRIPTIONS, messages: [], fixture: { replies: [] } });

// `!`: имена взяты из реестра и редакции — строка и декларация есть; иначе TypeError на чтении, как и раньше.
test('хеш редакции прежний (сеансы редактирования его не меняют): метки четырёх операций равны строкам редакции (область person|org-unit; риск write; вид editing-session), дельт риска нет', () => {
  assert.deepEqual(EDITING_OPS.map((name) => [name, REVISION.rowFor(name)!.domain, REVISION.rowFor(name)!.risk, [...REVISION.rowFor(name)!.data]]), [['CloseOrgUnitEditingSession', 'org-unit', 'write', ['editing-session']], ['ClosePersonEditingSession', 'person', 'write', ['editing-session']],
    ['OpenOrgUnitEditingSession', 'org-unit', 'write', ['editing-session']], ['OpenPersonEditingSession', 'person', 'write', ['editing-session']]]);
  assert.deepEqual(EDITING_OPS.filter((name) => RISK_DELTAS[name] !== undefined), []);
  for (const name of EDITING_OPS) {
    const op = REGISTRY.find((entry) => entry.name === name)!.operation!;
    assert.deepEqual([op.domain, op.risk, [...op.data]], [REVISION.rowFor(name)!.domain, REVISION.rowFor(name)!.risk, [...REVISION.rowFor(name)!.data]], name);
  }
});

test('фиксированный состав: 60 операций без сеансов редактирования = 60 выбираемых, с ними — 64; у четырёх имён сеансов редактирования есть operation', () => {
  assert.equal(BASE.length, 60);
  assert.ok(BASE.every((name) => REGISTRY.find((entry) => entry.name === name)!.operation !== undefined));
  assert.equal(BEFORE.filter((entry) => entry.operation).length, 60);
  assert.equal(AFTER.filter((entry) => entry.operation).length, 64);
  for (const name of EDITING_OPS) assert.notEqual(REGISTRY.find((entry) => entry.name === name)!.operation, undefined, name);
});

test('переходы пина на фиксированном составе (хеш закреплён): all, risk:write, domain:person, domain:org-unit, data:editing-session, составные и узкие по имени — хеш другой, число растёт на добавленные имена; пин обязателен у широких правил, у узких по имени — нет', async () => {
  for (const [rule, { before, after, added }] of Object.entries(PINS)) {
    const old = compilePolicy(await configOf(rule), BEFORE), now = compilePolicy(await configOf(rule), AFTER);
    assert.deepEqual([old.hash, old.selected.length], before, `${rule}: без сеансов редактирования`);
    assert.deepEqual([now.hash, now.selected.length], after, `${rule}: с сеансами редактирования`);
    assert.notEqual(old.hash, now.hash, rule);
    assert.equal(now.selected.length - old.selected.length, added.length, `${rule}: число добавленных`);
    assert.equal(now.requiresPin, !rule.startsWith('name:'), `${rule}: пин обязателен у широких правил`);
  }
});

test('что именно изменилось: delta предпросмотра — added = имена сеансов редактирования, removed пуст; существующие выбранные не меняют контракт', async () => {
  for (const [rule, { added }] of Object.entries(PINS)) {
    const previous = compilePolicy(await configOf(rule), BEFORE).selected;
    const now = compilePolicy({ ...(await configOf(rule)), 'previous-selection': previous }, AFTER);
    assert.deepEqual(now.delta!.removed, [], `${rule}: убранных нет`);   // `!`: при `previous-selection` дельта вычисляется
    assert.deepEqual(now.delta!.added.slice(), [...added].sort(), `${rule}: добавлены имена сеансов редактирования`);
  }
});

test('правила, которых сеансы редактирования не касаются (read, security, destructive, session, hardware, identifier, personal, organization, credentials), хеша не меняют; имён сеансов редактирования в их выборе нет', async () => {
  for (const [rule, [hash, count]] of Object.entries(UNCHANGED)) {
    const old = compilePolicy(await configOf(rule), BEFORE), now = compilePolicy(await configOf(rule), AFTER);
    assert.deepEqual([old.hash, old.selected.length], [hash, count], `${rule}: без сеансов редактирования`);
    assert.deepEqual([now.hash, now.selected.length], [hash, count], `${rule}: с сеансами редактирования`);
    assert.ok(now.selected.every((name) => !EDITING_OPS.includes(name)), rule);
  }
});

for (const rule of ['all', 'risk:write', 'data:editing-session', 'domain:person;data:editing-session'] as const) {
  test(`запуск ${rule} (с сеансами редактирования): пин, действовавший без них, отвергается — код 2, pin_mismatch без значений, ни одного соединения; пин из нового предпросмотра принимается`, async () => {
    const [oldPin] = PINS[rule]!.before;   // `!`: правило из таблицы
    const argv = rule.includes('editing-session') ? NO_CREDENTIALS : S1_ARGV;
    const refused = await serve(rule, oldPin, AFTER, argv);
    assert.equal(refused.code, 2);
    assert.match(refused.stderr, /ключ expect-selection: хеш выбора не совпал/);
    assert.ok(!refused.stderr.includes(oldPin) && !refused.stderr.includes(CREDENTIALS.password), 'значения не отражаются');
    assert.deepEqual([refused.stdout, refused.counters.tcp, refused.counters.posts], ['', 0, 0]);
    const accepted = await serve(rule, PINS[rule]!.after[0], AFTER, argv);
    assert.equal(accepted.code, 0, accepted.stderr);
  });
}

test('явный выбор по имени пин не требует: каждое из четырёх имён сеансов редактирования выбирается отдельно (без пина)', async () => {
  for (const name of EDITING_OPS) {
    const policy = compilePolicy(await configOf(`name:${name}`), AFTER);
    assert.deepEqual(policy.selected.slice(), [name]);
    assert.equal(policy.requiresPin, false, name);
    const entry = AFTER.find((item) => item.name === name);
  }
});

test('запуск без открывателя сеанса: выбор одних операций сеансов редактирования (S2/S3) реквизитов оператора не принимает — отказ запуска, код 2, текст без значений, ни одного соединения; тот же выбор вместе с OpenSession реквизиты принимает и стартует', async () => {
  for (const name of EDITING_OPS) {
    const refused = await runKernel({ argv: [...S1_ARGV, `--allow-rule=name:${name}`], registry: AFTER, messages: [], fixture: { replies: [] } });
    assert.equal(refused.code, 2, name);
    assert.match(refused.stderr, /реквизиты не нужны выбранным операциям/);
    assert.ok(!refused.stderr.includes(CREDENTIALS.password) && !refused.stderr.includes(CREDENTIALS.username));
    assert.deepEqual([refused.stdout, refused.counters.tcp, refused.counters.posts], ['', 0, 0]);
    const accepted = await runKernel({ argv: [...S1_ARGV, `--allow-rule=name:OpenSession,${name}`], registry: AFTER, messages: [], fixture: { replies: [] } });
    assert.equal(accepted.code, 0, accepted.stderr);
  }
});
