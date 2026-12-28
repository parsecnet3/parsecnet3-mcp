import assert from 'node:assert/strict';
import test from 'node:test';
import { compilePolicy } from '../src/kernel/config.ts';
import { parseWithFlags } from './helpers/launch-file.ts';
import { CATALOG_FLAG, S1_ARGV, runKernel } from './helpers/op-kit.ts';
import { REVISION_AFTER_SUBSCRIPTIONS, registryAfterSubscriptions } from './helpers/selection-after-subscriptions.ts';

const METHODS = ['CreateOrgUnit', 'CreatePerson', 'CreateVehicle', 'CreateVisitor'];
// Дельта чтений и поисков к зафиксированному составу (реестр после операций подписок на события). Операции, добавленные позже, эти пины не переписывают.
const EXTRA_READ_OPS = [
  'FindInBlackList', 'FindPeople', 'FindPersonByIdentifier', 'FindVehicle', 'FindVisitors',
  'GetAcceptedVisitorRequests', 'GetAccessGroups', 'GetAccessSchedules', 'GetAdvancedQRGroups', 'GetBlackList',
  'GetHolidays', 'GetInheritedAccessGroups', 'GetIssuedVisitorRequests', 'GetMultiplePersons', 'GetOrgUnit',
  'GetOrgUnitsHierarhy', 'GetPassageRoles', 'GetPerson', 'GetPersonExtraFieldTemplates', 'GetPersonExtraFieldValue',
  'GetPersonExtraFieldValues', 'GetPersonVisitorRequests', 'GetPersonWorktimeSchedule', 'GetPersonsChangedAfter',
  'GetPersonsDeletedAfter', 'GetRootOrgUnit', 'GetRootTerritory', 'GetSchedule', 'GetScheduleDetails', 'GetScheduleIntervals',
  'GetTerritory', 'GetTransactionClasses', 'GetTransactionTypes', 'GetVehicleExtraFieldTemplates', 'GetVisitorExtraFieldTemplates',
  'GetVisitorRequests', 'GetWorktimeSchedules', 'PersonSearch', 'ValidateExtraFieldValue',
];
const before = registryAfterSubscriptions(EXTRA_READ_OPS);
const after = registryAfterSubscriptions([...EXTRA_READ_OPS, ...METHODS]);
const revision = REVISION_AFTER_SUBSCRIPTIONS;
type Case = readonly [rule: string, count: number, changed: readonly string[], oldPin: string];
const cases: readonly Case[] = [
  ['all', 137, METHODS, 'f8852be5d46521e1a5c248f99bdab1c5a594bee57f55d701497f5700853a5bf8'],
  ['risk:write', 27, METHODS, '154ff06682260ad782245f9a0e9758aff7e28e8cf5580ffe3aa21f3beb3affe4'],
  ['risk:read', 68, [], '6032e6e9574acc8d1e4dc95090700062f128a7b6f9034d0673369e5b232d374e'],
  ['domain:org-unit', 8, ['CreateOrgUnit'], '9e49d9db8d814b98ceac3ac7afd8e43736ace440294aa7d128ab91206c8a26e1'],
  ['domain:person', 22, ['CreatePerson'], '6c01963649685d05aac2dcd533fc2afa60814cea2cd1190aac56db0e9c558bf1'],
  ['domain:vehicle', 3, ['CreateVehicle'], '9eb367b1796ca056115a02526006da6d25b27f4960696b3ae0b9d23c1722fa22'],
  ['domain:visitor', 11, ['CreateVisitor'], '5f2337f5557c4ba44ca9954409d40304508bcb1444d43b8f2d6917ecfd11008a'],
  ['data:organization', 6, ['CreateOrgUnit'], 'c6ccda637c7f02a1c24709569b182844d3d14290cf80535a44c1df8407ac15ce'],
  ['data:personal', 17, ['CreatePerson', 'CreateVisitor'], '3864cf24c029766c089e62927d3458007aeea510758b2ae82e52c18d9282f5db'],
  ['data:vehicle', 2, ['CreateVehicle'], 'fa48980081ce072780efca4db3406cb9d785a38e287b709327b22f42d873793b'],
];

for (const [rule, count, changed, oldPin] of cases) {
  test(`запись персон: ${rule} сохраняет состав, пин меняется только при смене контракта`, async () => {
    const { config } = await parseWithFlags([CATALOG_FLAG, '--preview', `--allow-rule=${rule}`]);
    const old = compilePolicy(config!, before, revision);   // `!`: набор флагов корректен — parseWithFlags отдаёт настройки
    const next = compilePolicy({ ...config!, 'previous-selection': old.selected }, after, revision);
    assert.deepEqual([old.selected.length, next.selected.length, old.hash], [count - changed.length, count, oldPin], rule);
    assert.deepEqual(next.delta, { added: [...changed].sort(), removed: [] }, rule);
    assert.equal(next.requiresPin, true);
    assert.equal(next.hash === old.hash, changed.length === 0);
  });
}

test('запись персон: прежний пин записи отклонён, новый принят без TCP или POST', async () => {
  const [rule, , , oldPin] = cases[1]!;   // `!`: таблица cases содержит запись риска write
  const allow = `--allow-rule=${rule}`;
  const { config } = await parseWithFlags([CATALOG_FLAG, '--preview', allow]);
  const { hash: newPin } = compilePolicy(config!, after, revision);
  const run = (hash: string) => runKernel({ argv: [...S1_ARGV, allow, `--expect-selection=${hash}`], revision, registry: after, fixture: { replies: [] } });
  const refused = await run(oldPin);
  assert.deepEqual([refused.code, refused.stdout, refused.counters.tcp, refused.posts.length], [2, '', 0, 0]);
  assert.match(refused.stderr, /ключ expect-selection: хеш выбора не совпал/);
  const accepted = await run(newPin);
  assert.deepEqual([accepted.code, accepted.counters.tcp, accepted.posts.length], [0, 0, 0]);
});
