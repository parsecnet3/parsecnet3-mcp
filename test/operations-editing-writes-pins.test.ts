// Семь операций записи по ключу редактирования (SaveOrgUnit и записи субъекта): переходы пина итогового выбора широких и узких правил при добавлении имён SavePerson, SetPersonPhoto, SetPersonOrgUnit, SetPersonWorktimeSchedule,
// SetPersonExtraFieldValue, SetPersonExtraFieldValues, SaveOrgUnit. Хеш редакции прежний: метки семи (person|schedule|org-unit; write; personal|photo|worktime|field-value|organization) равны строкам редакции = базовым строкам, дельт риска нет.
// Проверка идёт на ФИКСИРОВАННОМ составе: 64 операции (литеральный список ранее принятых операций, четырёх операций сеансов оператора — OpenSession, OpenSessionWithInLocale, ContinueSession, CloseSession — и четырёх операций сеанса редактирования — «до записей»); «после» = тот же состав + семь имён.
// Операции, добавленные позже, значения не ломают. Правила, которых записи не касаются (read, security, destructive, session, hardware, identifier, editing-session и т. д.), хеша не меняют. Старый пин отвергается запуском
// (pin_mismatch, код 2), новый берётся из предпросмотра (в delta — добавленные имена). Узкий выбор по имени пина не требует и меняется только появлением имени. Выборы одних S3-операций реквизитов оператора не принимают.
import assert from 'node:assert/strict';
import test from 'node:test';
import type { Registry } from '../contracts/kernel.d.mts';
import { REGISTRY } from '../src/registry.ts';
import { REVISION, RISK_DELTAS } from '../src/kernel/revision.ts';
import { parseWithFlags } from './helpers/launch-file.ts';
import { compileBeforeSubscriptions as compilePolicy, REVISION_BEFORE_SUBSCRIPTIONS } from './helpers/revision-before-subscriptions.ts';
import { CREDENTIALS, CATALOG_FLAG, runKernel, S1_ARGV } from './helpers/op-kit.ts';

const EDIT_SESSION_OPS = Object.freeze(['CloseOrgUnitEditingSession', 'ClosePersonEditingSession', 'OpenOrgUnitEditingSession', 'OpenPersonEditingSession']);
const EDIT_WRITES = Object.freeze(['SaveOrgUnit', 'SavePerson', 'SetPersonExtraFieldValue', 'SetPersonExtraFieldValues', 'SetPersonOrgUnit', 'SetPersonPhoto', 'SetPersonWorktimeSchedule']);
const BASE = Object.freeze(['ActivateVisitorRequest', 'AddBioIdentifier', 'AddSubAccessGroup', 'AddToBlackList', 'CloseAllActiveVisitorRequests', 'CloseSession', 'CloseVisitorRequest', 'ContinueSession', 'CreateAccessGroup', 'CreateAccessSchedule',
  'CreateAdvancedQRGroup', 'CreatePassageRole', 'CreateStockIdentifier', 'CreateTempAccessGroup', 'CreateVehicleAccessGroup', 'CreateVehicleTempAccessGroup', 'DeleteAccessGroup', 'DeleteAdvancedQRGroup', 'DeleteBioIdentifier', 'DeleteHolidays',
  'DeleteIdentifier', 'DeleteOrgUnit', 'DeletePassageRole', 'DeletePerson', 'DeletePersonBioIdentifier', 'DeleteSchedule', 'DeleteScheduleDays', 'DeleteStockIdentifier', 'DeleteSubAccessGroup', 'GenerateAdvancedParsecQRCode', 'GenerateParsecQRCode',
  'GetAllBioIdentifiers', 'GetAllStockIdentifiers', 'GetAnyData', 'GetCardCodeFromUID', 'GetFreeStockIdentifier', 'GetHardwareState', 'GetIdentifierExtraData', 'GetMultipleBioIdentifiers', 'GetPersonBioIdentifiers', 'GetPersonIdentifiers',
  'GetSubAccessGroups', 'GetTerritoriesHierarhy', 'GetTerritorySubItems', 'GetUnique4bCardCode', 'OpenSession', 'OpenSessionWithInLocale', 'RemoveFromBlackList', 'SaveBioIdentifier', 'SavePassageRole', 'SaveSchedule', 'SaveVisitorRequest',
  'SendHardwareCommand', 'SendVerificationCommand', 'SetHolidays', 'SetIdentifierExtraData', 'SetIdentifierPrivileges', 'SetInheritedAccessGroups', 'SetScheduleDays', 'SetScheduleFix']);
/** Правила, у которых записи меняют состав выбора: пин «до» (фиксированный состав без записей) и «после» (с семью именами); число — размер выбора. Значения взяты из предпросмотра на фиксированном составе. */
type Pin = { readonly before: readonly [hash: string, count: number]; readonly after: readonly [hash: string, count: number]; readonly added: readonly string[] };
const PINS: Readonly<Record<string, Pin>> = Object.freeze({
  'all': { before: ['01a7c03de3e3f765a87d6767bc86379deb93cb280493c24d592f92a2d50e45dd', 64], after: ['18447e798fde792d3d8dab3e231c414f70bb5e79f110d46c8ced0b0053799619', 71], added: ["SaveOrgUnit","SavePerson","SetPersonExtraFieldValue","SetPersonExtraFieldValues","SetPersonOrgUnit","SetPersonPhoto","SetPersonWorktimeSchedule"] },
  'risk:write': { before: ['a6df33962a61460c7033eb67db802a8ba5ddbc6dd07fcd3115b039c6867208cb', 16], after: ['f5296c7fac507fb5b41018d2ee7bd0b0b171c31e8ddbfa5ad61092c88a91ba45', 23], added: ["SaveOrgUnit","SavePerson","SetPersonExtraFieldValue","SetPersonExtraFieldValues","SetPersonOrgUnit","SetPersonPhoto","SetPersonWorktimeSchedule"] },
  'domain:person': { before: ['be2f57665841706a6bd0e5314d2cd2e797698ba4a8cff388df07193209ac41e7', 3], after: ['20868831a83494126346fd182e338bc071c6f6d4ac12153f3a503a3851035fca', 8], added: ["SavePerson","SetPersonExtraFieldValue","SetPersonExtraFieldValues","SetPersonOrgUnit","SetPersonPhoto"] },
  'domain:org-unit': { before: ['b84aecfc2a01c8778c914baf3e7327a4f88e16013f1015d5de53db4da44795be', 3], after: ['31898d5ac95c0d86eea70d33c15c6801df4d1028cc3b29b7563187448e366bf5', 4], added: ["SaveOrgUnit"] },
  'domain:schedule': { before: ['94b8ab5357aa9711e09e3bbfd2e1f7e2610477549d3857b0f110a232a37854b8', 8], after: ['de8aa57e3bae06ff48358dfb86ad99e462c7f633352cb1a22cfe4ec03c055fd4', 9], added: ["SetPersonWorktimeSchedule"] },
  'data:personal': { before: ['f6153bc15555bfc0bf852f08557ae636f7fa7731e8afc55aaecaddb3d0ffa4e8', 3], after: ['cc2ee1be3d846c40081b7d2712f9eec6fbba613c243201c52e8c4ae0e17db5c7', 5], added: ["SavePerson","SetPersonOrgUnit"] },
  'data:photo': { before: ['80d407d366fab8d185708e45c7e906932df2795bace4429cd8b66a8ceb22e98a', 0], after: ['3facbd8da2dda53f63942472e763788b92a33f04b8181587cfe1c1585117f030', 1], added: ["SetPersonPhoto"] },
  'data:field-value': { before: ['80d407d366fab8d185708e45c7e906932df2795bace4429cd8b66a8ceb22e98a', 0], after: ['f46df6eaf30bed2f0a7decff8c0641c26a5f842e9e691ed0c31a8f131cb00349', 2], added: ["SetPersonExtraFieldValue","SetPersonExtraFieldValues"] },
  'data:organization': { before: ['fc7857c71350da08f8c89587dce320d59485b582bd76bfe7f07774218f7e3ae0', 1], after: ['fa1fc141848075ee513896708e6da04dc3e94973ee2eec7d9dab14455b5bbf17', 2], added: ["SaveOrgUnit"] },
  'data:worktime': { before: ['80d407d366fab8d185708e45c7e906932df2795bace4429cd8b66a8ceb22e98a', 0], after: ['6767218e39739770546ba332edd0942d8e13779c783677f1a01184978600972e', 1], added: ["SetPersonWorktimeSchedule"] },
  'domain:person;risk:write': { before: ['283b6bea7de62c608075a5b9041c13080f8acc41ac6a34b99b08d2dcb86f1a63', 2], after: ['6018454709a586f8ceedf253baf6bb6bd10c68cf92c988f1da473008213960a0', 7], added: ["SavePerson","SetPersonExtraFieldValue","SetPersonExtraFieldValues","SetPersonOrgUnit","SetPersonPhoto"] },
  'domain:person;data:personal': { before: ['103ffb7af922da148cab5fac79afd3853113517b29faadfc524385870dc1d946', 1], after: ['978015484726db7796429321e504b57ed6515002cd5eaa1984e3c32e79eebbf4', 3], added: ["SavePerson","SetPersonOrgUnit"] },
  'domain:person;data:field-value': { before: ['80d407d366fab8d185708e45c7e906932df2795bace4429cd8b66a8ceb22e98a', 0], after: ['f46df6eaf30bed2f0a7decff8c0641c26a5f842e9e691ed0c31a8f131cb00349', 2], added: ["SetPersonExtraFieldValue","SetPersonExtraFieldValues"] },
  'domain:person;data:photo': { before: ['80d407d366fab8d185708e45c7e906932df2795bace4429cd8b66a8ceb22e98a', 0], after: ['3facbd8da2dda53f63942472e763788b92a33f04b8181587cfe1c1585117f030', 1], added: ["SetPersonPhoto"] },
  'risk:write;data:photo': { before: ['80d407d366fab8d185708e45c7e906932df2795bace4429cd8b66a8ceb22e98a', 0], after: ['3facbd8da2dda53f63942472e763788b92a33f04b8181587cfe1c1585117f030', 1], added: ["SetPersonPhoto"] },
  'domain:schedule;data:worktime': { before: ['80d407d366fab8d185708e45c7e906932df2795bace4429cd8b66a8ceb22e98a', 0], after: ['6767218e39739770546ba332edd0942d8e13779c783677f1a01184978600972e', 1], added: ["SetPersonWorktimeSchedule"] },
  'domain:org-unit;data:organization': { before: ['fc7857c71350da08f8c89587dce320d59485b582bd76bfe7f07774218f7e3ae0', 1], after: ['fa1fc141848075ee513896708e6da04dc3e94973ee2eec7d9dab14455b5bbf17', 2], added: ["SaveOrgUnit"] },
  'domain:org-unit;risk:write': { before: ['c590582355efb5a132627e69d6b7ba5ab6cc9fa8de6b6e4cf9fafd744a4c060b', 2], after: ['08e7f54cbba1b63b9f1b59a4d188ffec6fe486e1f8ef7ad4fe0259db00a797bc', 3], added: ["SaveOrgUnit"] },
  'domain:person;risk:write;data:field-value': { before: ['80d407d366fab8d185708e45c7e906932df2795bace4429cd8b66a8ceb22e98a', 0], after: ['f46df6eaf30bed2f0a7decff8c0641c26a5f842e9e691ed0c31a8f131cb00349', 2], added: ["SetPersonExtraFieldValue","SetPersonExtraFieldValues"] },
  'name:SaveOrgUnit': { before: ['80d407d366fab8d185708e45c7e906932df2795bace4429cd8b66a8ceb22e98a', 0], after: ['389b3cd1694ca8676a304cc08d3486f3ccb9ca85df957fadb3ecbcb095104081', 1], added: ["SaveOrgUnit"] },
  'name:SavePerson': { before: ['80d407d366fab8d185708e45c7e906932df2795bace4429cd8b66a8ceb22e98a', 0], after: ['a9962ecf0c057ca601f1182b13f6a981ef7b64c0c0a0f319c360e463ef874ec0', 1], added: ["SavePerson"] },
  'name:SetPersonExtraFieldValue': { before: ['80d407d366fab8d185708e45c7e906932df2795bace4429cd8b66a8ceb22e98a', 0], after: ['4f759d1f0dc05a23279e6ac203dfc5e2b7ff606b497bb4db9d6bd0d173f318f5', 1], added: ["SetPersonExtraFieldValue"] },
  'name:SetPersonExtraFieldValues': { before: ['80d407d366fab8d185708e45c7e906932df2795bace4429cd8b66a8ceb22e98a', 0], after: ['37bcdc53a976e3d2e6491f9f2643488e5b6e3c23bd96a0667442c989a0e596b2', 1], added: ["SetPersonExtraFieldValues"] },
  'name:SetPersonOrgUnit': { before: ['80d407d366fab8d185708e45c7e906932df2795bace4429cd8b66a8ceb22e98a', 0], after: ['e40ee6ccd6b05e4929fa595ee18ed2f1dab1c3a9d52ddcd88f8f31ea10b37bfb', 1], added: ["SetPersonOrgUnit"] },
  'name:SetPersonPhoto': { before: ['80d407d366fab8d185708e45c7e906932df2795bace4429cd8b66a8ceb22e98a', 0], after: ['3facbd8da2dda53f63942472e763788b92a33f04b8181587cfe1c1585117f030', 1], added: ["SetPersonPhoto"] },
  'name:SetPersonWorktimeSchedule': { before: ['80d407d366fab8d185708e45c7e906932df2795bace4429cd8b66a8ceb22e98a', 0], after: ['6767218e39739770546ba332edd0942d8e13779c783677f1a01184978600972e', 1], added: ["SetPersonWorktimeSchedule"] },
  'name:SetPersonExtraFieldValue,SetPersonExtraFieldValues': { before: ['80d407d366fab8d185708e45c7e906932df2795bace4429cd8b66a8ceb22e98a', 0], after: ['f46df6eaf30bed2f0a7decff8c0641c26a5f842e9e691ed0c31a8f131cb00349', 2], added: ["SetPersonExtraFieldValue","SetPersonExtraFieldValues"] },
  'name:OpenPersonEditingSession,SavePerson': { before: ['7db62b1dcbf78c940d08e77d8f07022fff6f37f30282bb73505663bd4be41d97', 1], after: ['4f8e3e84906ca08cb9a245fdb2f9b338458c6e227515c59023837b9e81de2c55', 2], added: ["SavePerson"] },
});
const UNCHANGED: Readonly<Record<string, readonly [hash: string, count: number]>> = Object.freeze({
  'risk:read': ['b78aa28b7de734513b82f40952a340314f1c1fc58b905bb3e7d745921b0c5d46', 13],
  'risk:security': ['4fec6b267095d88a05065274348e8b85b863a93e64566ec2a4e9b3402a67b3ad', 16],
  'risk:destructive': ['8c04cf6de03023bc6717ecf3e844024be91d54903defc198b207970580ce8bdf', 13],
  'risk:session': ['d2291bb6f072cde44e97c262d831ba2a4c2661b42288486b6d5e08b801a74d74', 4],
  'risk:hardware': ['b644fc33c7a9dd75efcb6ce6f8255a691f4711350961c238b967b8cb6493fe1d', 2],
  'domain:session': ['d2291bb6f072cde44e97c262d831ba2a4c2661b42288486b6d5e08b801a74d74', 4],
  'domain:identifier': ['f6e37c35d4e91b393071c2fc5f5256e71a947c82cea6486dc47a1c92fc6eb9a4', 18],
  'data:credentials': ['d971a533cca93676d6fb046afcb6eac40049f883d2654c337b049564cab5a91e', 4],
  'data:session': ['07bfa20b920d6566c16d13778db46e1f166965b49e32834b43911e4fa8564c4f', 2],
  'data:editing-session': ['b7759c5062b63e5ae4f233af92b136b03d2a6f0bcefea0684e878eb3cbdf250a', 4],
  'domain:person;risk:destructive': ['103ffb7af922da148cab5fac79afd3853113517b29faadfc524385870dc1d946', 1],
  'domain:person;risk:read': ['80d407d366fab8d185708e45c7e906932df2795bace4429cd8b66a8ceb22e98a', 0],
  'domain:person;data:editing-session': ['283b6bea7de62c608075a5b9041c13080f8acc41ac6a34b99b08d2dcb86f1a63', 2],
});

const strip = (keep: readonly string[]): Registry => Object.freeze(REGISTRY.map(({ operation, ...entry }) => (keep.includes(entry.name) && operation !== undefined ? Object.freeze({ ...entry, operation }) : Object.freeze(entry))));
const BEFORE = strip([...BASE, ...EDIT_SESSION_OPS]);
const AFTER = strip([...BASE, ...EDIT_SESSION_OPS, ...EDIT_WRITES]);
// `!`: допустимые флаги разбираются в настройки (`config` не `null`); иначе TypeError на чтении, как и раньше.
const configOf = async (rule: string) => (await parseWithFlags([CATALOG_FLAG, '--preview', `--allow-rule=${rule}`])).config!;
// Выбор из одних S3-операций реквизитов не принимает (они нужны только открывателю сеанса и S1): argv без --username/--password и без внутреннего сеанса.
const NO_CREDENTIALS = Object.freeze([CATALOG_FLAG, '--allow-insecure-http']);
const serve = (rule: string, pin: string, registry: Registry, argv: readonly string[] = S1_ARGV) => runKernel({ argv: [...argv, `--allow-rule=${rule}`, `--expect-selection=${pin}`], registry, revision: REVISION_BEFORE_SUBSCRIPTIONS, messages: [], fixture: { replies: [] } });

test('хеш редакции прежний (записи его не меняют): метки семи операций равны строкам редакции, дельт риска нет; метки операций = строки редакции', () => {
  // `!`: имена — из списка записей, строки редакции, декларации и ожидания для них есть; иначе TypeError на чтении, как и раньше.
  const expected: Readonly<Record<string, readonly [string, string]>> = { SaveOrgUnit: ['org-unit', 'organization'], SavePerson: ['person', 'personal'], SetPersonExtraFieldValue: ['person', 'field-value'], SetPersonExtraFieldValues: ['person', 'field-value'], SetPersonOrgUnit: ['person', 'personal'], SetPersonPhoto: ['person', 'photo'], SetPersonWorktimeSchedule: ['schedule', 'worktime'] };
  for (const name of EDIT_WRITES) {
    const row = REVISION.rowFor(name)!;
    assert.deepEqual([row.domain, row.risk, [...row.data]], [expected[name]![0], 'write', [expected[name]![1]]], name);
    assert.equal(RISK_DELTAS[name], undefined, `${name}: дельты риска нет`);
    const op = REGISTRY.find((entry) => entry.name === name)!.operation!;
    assert.deepEqual([op.domain, op.risk, [...op.data]], [row.domain, row.risk, [...row.data]], name);
  }
});

test('фиксированный состав: 64 операции до записей = 64 выбираемых, после записей — 71; у семи имён записи есть operation', () => {
  assert.equal(BASE.length + EDIT_SESSION_OPS.length, 64);
  assert.ok([...BASE, ...EDIT_SESSION_OPS, ...EDIT_WRITES].every((name) => REGISTRY.find((entry) => entry.name === name)!.operation !== undefined));
  assert.equal(BEFORE.filter((entry) => entry.operation).length, 64);
  assert.equal(AFTER.filter((entry) => entry.operation).length, 71);
});

test('переходы пина на фиксированном составе (хеш закреплён): all, risk:write, domain:*, data:*, составные и узкие по имени — хеш другой, число растёт на добавленные имена; пин обязателен у широких правил, у узких по имени — нет', async () => {
  for (const [rule, { before, after, added }] of Object.entries(PINS)) {
    const old = compilePolicy(await configOf(rule), BEFORE), now = compilePolicy(await configOf(rule), AFTER);
    assert.deepEqual([old.hash, old.selected.length], before, `${rule}: до записей`);
    assert.deepEqual([now.hash, now.selected.length], after, `${rule}: после записей`);
    assert.notEqual(old.hash, now.hash, rule);
    assert.equal(now.selected.length - old.selected.length, added.length, `${rule}: число добавленных`);
    assert.equal(now.requiresPin, !rule.startsWith('name:'), `${rule}: пин обязателен у широких правил`);
  }
});

test('что именно изменилось: delta предпросмотра — added = добавленные имена записей, removed пуст; существующие выбранные не меняют контракт', async () => {
  for (const [rule, { added }] of Object.entries(PINS)) {
    const previous = compilePolicy(await configOf(rule), BEFORE).selected;
    const now = compilePolicy({ ...(await configOf(rule)), 'previous-selection': previous }, AFTER);
    assert.deepEqual(now.delta!.removed, [], `${rule}: убранных нет`);   // `!`: при `previous-selection` дельта вычисляется
    assert.deepEqual(now.delta!.added.slice(), [...added].sort(), `${rule}: добавлены имена записей`);
  }
});

test('правила, которых записи не касаются (read, security, destructive, session, hardware, identifier, credentials, editing-session), хеша не меняют; имён записей в их выборе нет', async () => {
  for (const [rule, [hash, count]] of Object.entries(UNCHANGED)) {
    const old = compilePolicy(await configOf(rule), BEFORE), now = compilePolicy(await configOf(rule), AFTER);
    assert.deepEqual([old.hash, old.selected.length], [hash, count], `${rule}: до записей`);
    assert.deepEqual([now.hash, now.selected.length], [hash, count], `${rule}: после записей`);
    assert.ok(now.selected.every((name) => !EDIT_WRITES.includes(name)), rule);
  }
});

for (const rule of ['all', 'risk:write', 'domain:person', 'data:personal'] as const) {
  test(`запуск ${rule} (после записей): пин, действовавший до записей, отвергается — код 2, pin_mismatch без значений, ни одного соединения; пин из нового предпросмотра принимается`, async () => {
    const [oldPin] = PINS[rule]!.before;   // `!`: правило из таблицы
    const refused = await serve(rule, oldPin, AFTER);
    assert.equal(refused.code, 2);
    assert.match(refused.stderr, /ключ expect-selection: хеш выбора не совпал/);
    assert.ok(!refused.stderr.includes(oldPin) && !refused.stderr.includes(CREDENTIALS.password), 'значения не отражаются');
    assert.deepEqual([refused.stdout, refused.counters.tcp, refused.counters.posts], ['', 0, 0]);
    const accepted = await serve(rule, PINS[rule]!.after[0], AFTER);
    assert.equal(accepted.code, 0, accepted.stderr);
  });
}

for (const rule of ['data:photo'] as const) {
  test(`запуск ${rule} (после записей, выбор из одной S3-операции без реквизитов оператора): пин «до записей» (пустой выбор) отвергается — код 2, ни одного соединения; пин из нового предпросмотра принимается`, async () => {
    const [oldPin] = PINS[rule]!.before;   // `!`: правило из таблицы
    const refused = await serve(rule, oldPin, AFTER, NO_CREDENTIALS);
    assert.equal(refused.code, 2);
    assert.deepEqual([refused.stdout, refused.counters.tcp, refused.counters.posts], ['', 0, 0]);
    const accepted = await serve(rule, PINS[rule]!.after[0], AFTER, NO_CREDENTIALS);
    assert.equal(accepted.code, 0, accepted.stderr);
  });
}

test('явный выбор по имени пин не требует: каждое из семи имён записей выбирается отдельно (без пина)', async () => {
  for (const name of EDIT_WRITES) {
    const policy = compilePolicy(await configOf(`name:${name}`), AFTER);
    assert.deepEqual(policy.selected.slice(), [name]);
    assert.equal(policy.requiresPin, false, name);
  }
});

test('запуск без открывателя сеанса: выбор одной операции записи (S3) реквизитов оператора не принимает — отказ запуска, код 2, текст без значений, ни одного соединения; тот же выбор вместе с OpenSession реквизиты принимает и стартует', async () => {
  for (const name of EDIT_WRITES) {
    const refused = await runKernel({ argv: [...S1_ARGV, `--allow-rule=name:${name}`], registry: AFTER, messages: [], fixture: { replies: [] } });
    assert.equal(refused.code, 2, name);
    assert.match(refused.stderr, /реквизиты не нужны выбранным операциям/);
    assert.ok(!refused.stderr.includes(CREDENTIALS.password) && !refused.stderr.includes(CREDENTIALS.username));
    assert.deepEqual([refused.stdout, refused.counters.tcp, refused.counters.posts], ['', 0, 0]);
    const accepted = await runKernel({ argv: [...S1_ARGV, `--allow-rule=name:OpenSession,${name}`], registry: AFTER, messages: [], fixture: { replies: [] } });
    assert.equal(accepted.code, 0, accepted.stderr);
  }
});
