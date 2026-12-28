// Операторские сеансы (OpenSession, OpenSessionWithInLocale, ContinueSession, CloseSession) в ядре: переходы пина итогового выбора широких и узких правил. Пока четырёх имён нет в реестре как исполнимых
// операций, «до» у них нет исполнимого варианта: «после» они ДОБАВЛЯЮТСЯ в выбор, число выбранных растёт и хеш выбора меняется у ВСЕХ правил, которые их выбирают (`all`, risk:session,
// domain:session, data:credentials, data:session и узкие по имени). Метки четырёх равны строкам редакции, хеш редакции они не меняют. Проверка идёт на ФИКСИРОВАННОМ составе: 51 операция
// (литеральный список: чтения идентификаторов, роли проходов и QR-группы, группы доступа, расписания и праздники, чёрный список и заявки, биометрия, записи идентификаторов, территории и оборудование) —
// «до» это состав без четырёх сеансов, «после» — с ними; операции, добавленные позже, значения не ломают. Правила, которых сеансы не касаются (чтения, записи, security, destructive,
// identifier), хеша не меняют. Старый пин отвергается запуском (pin_mismatch, код 2), новый берётся из предпросмотра (в delta — added).
import assert from 'node:assert/strict';
import test from 'node:test';
import type { Registry } from '../contracts/kernel.d.mts';
import { REGISTRY } from '../src/registry.ts';
import { REVISION, RISK_DELTAS } from '../src/kernel/revision.ts';
import { parseWithFlags } from './helpers/launch-file.ts';
import { compileBeforeSubscriptions as compilePolicy, REVISION_BEFORE_SUBSCRIPTIONS } from './helpers/revision-before-subscriptions.ts';
import { CREDENTIALS, CATALOG_FLAG, runKernel, S1_ARGV } from './helpers/op-kit.ts';

const FOUR = Object.freeze(['CloseSession', 'ContinueSession', 'OpenSession', 'OpenSessionWithInLocale']);
const OTHER_OPERATIONS = Object.freeze(['ActivateVisitorRequest', 'AddBioIdentifier', 'AddSubAccessGroup', 'AddToBlackList', 'CloseAllActiveVisitorRequests', 'CloseVisitorRequest', 'CreateAccessGroup', 'CreateAccessSchedule', 'CreateAdvancedQRGroup', 'CreatePassageRole',
  'CreateStockIdentifier', 'CreateTempAccessGroup', 'CreateVehicleAccessGroup', 'CreateVehicleTempAccessGroup', 'DeleteAccessGroup', 'DeleteAdvancedQRGroup', 'DeleteBioIdentifier', 'DeleteHolidays', 'DeleteIdentifier', 'DeletePassageRole', 'DeletePersonBioIdentifier',
  'DeleteSchedule', 'DeleteScheduleDays', 'DeleteStockIdentifier', 'DeleteSubAccessGroup', 'GenerateAdvancedParsecQRCode', 'GenerateParsecQRCode', 'GetAllBioIdentifiers', 'GetAllStockIdentifiers', 'GetCardCodeFromUID', 'GetFreeStockIdentifier', 'GetHardwareState',
  'GetIdentifierExtraData', 'GetMultipleBioIdentifiers', 'GetPersonBioIdentifiers', 'GetPersonIdentifiers', 'GetSubAccessGroups', 'GetTerritoriesHierarhy', 'GetTerritorySubItems', 'GetUnique4bCardCode', 'RemoveFromBlackList', 'SaveBioIdentifier', 'SavePassageRole',
  'SaveSchedule', 'SaveVisitorRequest', 'SetHolidays', 'SetIdentifierExtraData', 'SetIdentifierPrivileges', 'SetInheritedAccessGroups', 'SetScheduleDays', 'SetScheduleFix']);
/** Пины «до» (четырёх сеансов нет) и «после»; число — размер выбора. Значения взяты из предпросмотра на фиксированном составе. */
type PinPair = readonly [hash: string, selected: number];
const CHANGED: Readonly<Record<string, { before: PinPair; after: PinPair }>> = Object.freeze({
  all: { before: ['cf2277f9dc1a55bb6d2941f6f89f42d4906711748fddaca18d248205175661fa', 51], after: ['22a592d5dc5ba7fc4dd591429dc4384c46a93844c1e03eabf59dc4485fcd8b40', 55] },
  'risk:session': { before: ['80d407d366fab8d185708e45c7e906932df2795bace4429cd8b66a8ceb22e98a', 0], after: ['d2291bb6f072cde44e97c262d831ba2a4c2661b42288486b6d5e08b801a74d74', 4] },
  'domain:session': { before: ['80d407d366fab8d185708e45c7e906932df2795bace4429cd8b66a8ceb22e98a', 0], after: ['d2291bb6f072cde44e97c262d831ba2a4c2661b42288486b6d5e08b801a74d74', 4] },
  'data:credentials': { before: ['481c947489ef843a45cc709deea3788c94f3b6968d6af6af94449184db904e75', 2], after: ['d971a533cca93676d6fb046afcb6eac40049f883d2654c337b049564cab5a91e', 4] },
  'data:session': { before: ['80d407d366fab8d185708e45c7e906932df2795bace4429cd8b66a8ceb22e98a', 0], after: ['07bfa20b920d6566c16d13778db46e1f166965b49e32834b43911e4fa8564c4f', 2] },
  'domain:session;risk:session': { before: ['80d407d366fab8d185708e45c7e906932df2795bace4429cd8b66a8ceb22e98a', 0], after: ['d2291bb6f072cde44e97c262d831ba2a4c2661b42288486b6d5e08b801a74d74', 4] },
  'domain:session;data:session': { before: ['80d407d366fab8d185708e45c7e906932df2795bace4429cd8b66a8ceb22e98a', 0], after: ['07bfa20b920d6566c16d13778db46e1f166965b49e32834b43911e4fa8564c4f', 2] },
  'name:OpenSession': { before: ['80d407d366fab8d185708e45c7e906932df2795bace4429cd8b66a8ceb22e98a', 0], after: ['d88ab62b224b4f0b82ce031a92827a1788cb9a795f4cb9cf5b1d1218c55a70f1', 1] },
  'name:CloseSession,ContinueSession': { before: ['80d407d366fab8d185708e45c7e906932df2795bace4429cd8b66a8ceb22e98a', 0], after: ['07bfa20b920d6566c16d13778db46e1f166965b49e32834b43911e4fa8564c4f', 2] },
});
const UNCHANGED: Readonly<Record<string, PinPair>> = Object.freeze({
  'risk:read': ['b78aa28b7de734513b82f40952a340314f1c1fc58b905bb3e7d745921b0c5d46', 13], 'risk:write': ['97d692cd3e29aa89b5d2fadc85875e0eb14c037d72aa2adfa9e8bd75aa210e19', 11], 'risk:security': ['4fec6b267095d88a05065274348e8b85b863a93e64566ec2a4e9b3402a67b3ad', 16],
  'risk:destructive': ['1466e3eab9d3bff68af2e62149b9f223a708552d128d76aacb35cb1fcbb867dd', 11], 'domain:identifier': ['f6e37c35d4e91b393071c2fc5f5256e71a947c82cea6486dc47a1c92fc6eb9a4', 18],
});
const WIDE = ['all', 'risk:session', 'domain:session', 'data:credentials', 'data:session', 'domain:session;risk:session', 'domain:session;data:session'];

const strip = (keep: readonly string[]): Registry => Object.freeze(REGISTRY.map(({ operation, ...entry }) => (keep.includes(entry.name) && operation !== undefined ? Object.freeze({ ...entry, operation }) : Object.freeze(entry))));
const BEFORE = strip(OTHER_OPERATIONS);
const AFTER = strip([...OTHER_OPERATIONS, ...FOUR]);
const configOf = async (rule: string) => (await parseWithFlags([CATALOG_FLAG, '--preview', `--allow-rule=${rule}`])).config!;   // `!`: в режиме предпросмотра конфигурация задана
const serve = (rule: string, pin: string, registry: Registry) => runKernel({ argv: [...S1_ARGV, `--allow-rule=${rule}`, `--expect-selection=${pin}`], registry, revision: REVISION_BEFORE_SUBSCRIPTIONS, messages: [], fixture: { replies: [] } });

test('хеш редакции прежний (сеансы его не меняют): метки четырёх сеансов равны базовым строкам (область session; риск session; вид данных credentials у открытий и session у продления и закрытия); дельт риска у четырёх нет', () => {
  // `!`: имена из фиксированных списков есть в текущей редакции и в реестре, у записей реестра есть операция.
  assert.deepEqual(FOUR.map((name) => [name, REVISION.rowFor(name)!.domain, REVISION.rowFor(name)!.risk, REVISION.rowFor(name)!.data[0]]), [['CloseSession', 'session', 'session', 'session'], ['ContinueSession', 'session', 'session', 'session'], ['OpenSession', 'session', 'session', 'credentials'], ['OpenSessionWithInLocale', 'session', 'session', 'credentials']]);
  assert.deepEqual(FOUR.filter((name) => RISK_DELTAS[name] !== undefined), []);
  for (const name of FOUR) {
    const op = REGISTRY.find((entry) => entry.name === name)!.operation!;
    assert.deepEqual([op.domain, op.risk, [...op.data]], [REVISION.rowFor(name)!.domain, REVISION.rowFor(name)!.risk, [...REVISION.rowFor(name)!.data]], name);
  }
});

test('фиксированный состав: 51 операция других семейств + четыре сеанса; «до» — 51 исполнимая (сеансов нет), «после» — 55 (четыре сеанса)', () => {
  assert.equal(OTHER_OPERATIONS.length, 51);
  assert.ok(OTHER_OPERATIONS.every((name) => REGISTRY.find((entry) => entry.name === name)!.operation !== undefined));
  assert.deepEqual(BEFORE.filter((entry) => FOUR.includes(entry.name) && entry.operation).map((entry) => entry.name), []);
  assert.deepEqual(AFTER.filter((entry) => FOUR.includes(entry.name) && entry.operation).map((entry) => entry.name).sort(), [...FOUR]);
  assert.equal(BEFORE.filter((entry) => entry.operation).length, 51);
  assert.equal(AFTER.filter((entry) => entry.operation).length, 55);
});

test('переходы пина на фиксированном составе (замороженная таблица меток = редакция, хеш закреплён): all, risk:session, domain:session, data:credentials, data:session, составные и узкие по имени — число растёт на выбранные из четырёх, хеш другой; значения закреплены', async () => {
  for (const [rule, { before, after }] of Object.entries(CHANGED)) {
    const old = compilePolicy(await configOf(rule), BEFORE), now = compilePolicy(await configOf(rule), AFTER);
    assert.deepEqual([old.hash, old.selected.length], before, `${rule}: до сеансов`);
    assert.deepEqual([now.hash, now.selected.length], after, `${rule}: после сеансов`);
    assert.notEqual(old.hash, now.hash, rule);
    assert.equal(now.requiresPin, !rule.startsWith('name:'), `${rule}: пин обязателен у широких правил, у узких по имени — нет`);
  }
});

test('что именно изменилось: delta предпросмотра для каждого правила — added ровно выбранные из четырёх имён, removed пуст', async () => {
  const expected = { all: FOUR, 'risk:session': FOUR, 'domain:session': FOUR, 'data:credentials': ['OpenSession', 'OpenSessionWithInLocale'], 'data:session': ['CloseSession', 'ContinueSession'],
    'domain:session;risk:session': FOUR, 'domain:session;data:session': ['CloseSession', 'ContinueSession'], 'name:OpenSession': ['OpenSession'], 'name:CloseSession,ContinueSession': ['CloseSession', 'ContinueSession'] };
  for (const [rule, names] of Object.entries(expected)) {
    const previous = compilePolicy(await configOf(rule), BEFORE).selected;
    const now = compilePolicy({ ...(await configOf(rule)), 'previous-selection': previous }, AFTER);
    assert.deepEqual(now.delta!.removed, [], `${rule}: убранных нет`);   // `!`: `previous-selection` задан — расхождение выбора есть
    assert.deepEqual(now.delta!.added.slice(), [...names].sort(), `${rule}: добавлены`);
  }
});

test('правила, которых сеансы не касаются (чтения, запись, security, destructive, identifier), хеша не меняют: значения на составе до и после совпадают и закреплены; имён сеансов в выборе нет', async () => {
  for (const [rule, [hash, count]] of Object.entries(UNCHANGED)) {
    const old = compilePolicy(await configOf(rule), BEFORE), now = compilePolicy(await configOf(rule), AFTER);
    assert.deepEqual([old.hash, old.selected.length], [hash, count], `${rule}: до сеансов`);
    assert.deepEqual([now.hash, now.selected.length], [hash, count], `${rule}: после сеансов`);
    assert.ok(now.selected.every((name) => !FOUR.includes(name)), rule);
  }
});

for (const rule of ['all', 'risk:session', 'data:credentials']) {
  test(`запуск ${rule} (после сеансов): пин, действовавший до сеансов, отвергается — код 2, pin_mismatch без значений, ни одного соединения; пин из нового предпросмотра принимается`, async () => {
    const [oldPin] = CHANGED[rule]!.before;   // `!`: правило взято из таблицы CHANGED
    const refused = await serve(rule, oldPin, AFTER);
    assert.equal(refused.code, 2);
    assert.match(refused.stderr, /ключ expect-selection: хеш выбора не совпал/);
    assert.ok(!refused.stderr.includes(oldPin) && !refused.stderr.includes(CREDENTIALS.password), 'значения не отражаются');
    assert.deepEqual([refused.stdout, refused.counters.tcp, refused.counters.posts], ['', 0, 0]);
    const accepted = await serve(rule, CHANGED[rule]!.after[0], AFTER);
    assert.equal(accepted.code, 0, accepted.stderr);
  });
}

test('явный выбор по имени пин не требует: каждое из четырёх имён выбирается отдельно (узкий выбор); до сеансов явное имя без варианта — отказ serve (missing_adapter)', async () => {
  for (const name of FOUR) {
    const policy = compilePolicy(await configOf(`name:${name}`), AFTER);
    assert.deepEqual(policy.selected.slice(), [name]);
    assert.equal(policy.requiresPin, false, name);
    const before = compilePolicy(await configOf(`name:${name}`), BEFORE);
    // `!`: строка выбора есть у каждого явно названного имени
    assert.deepEqual([before.selected, before.rows.find((row) => row.name === name)!.state], [[], 'missing'], `${name}: до сеансов варианта нет`);
  }
});
