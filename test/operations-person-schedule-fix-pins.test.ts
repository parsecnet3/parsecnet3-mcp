import assert from 'node:assert/strict';
import test from 'node:test';
import { compilePolicy } from '../src/kernel/config.ts';
import { parseWithFlags } from './helpers/launch-file.ts';
import { METHODS } from './helpers/person-schedule-fix-kit.ts';
import { CATALOG_FLAG, S1_ARGV, runKernel } from './helpers/op-kit.ts';
import { REVISION_AFTER_SUBSCRIPTIONS, registryAfterSubscriptions } from './helpers/selection-after-subscriptions.ts';

// Состав ранее принятых операций до добавления операций исправлений графика, поверх исторического состояния до подписок на события.
const EXTRA = [
  'GetAcceptedVisitorRequests', 'GetAccessGroups', 'GetAccessSchedules', 'GetAdvancedQRGroups',
  'GetHolidays', 'GetInheritedAccessGroups', 'GetIssuedVisitorRequests', 'GetOrgUnit', 'GetOrgUnitsHierarhy',
  'GetPassageRoles', 'GetPersonExtraFieldTemplates', 'GetPersonVisitorRequests', 'GetPersonWorktimeSchedule',
  'GetPersonsDeletedAfter', 'GetRootOrgUnit', 'GetRootTerritory', 'GetSchedule', 'GetScheduleDetails',
  'GetScheduleIntervals', 'GetTerritory', 'GetTransactionClasses', 'GetTransactionTypes', 'GetVehicleExtraFieldTemplates',
  'GetVisitorExtraFieldTemplates', 'GetVisitorRequests', 'GetWorktimeSchedules',
];
const BEFORE = registryAfterSubscriptions(EXTRA);
const AFTER = registryAfterSubscriptions([...EXTRA, ...METHODS]);
type Pin = readonly [rule: string, count: number, changed: readonly string[], oldPin: string, newPin: string];
const PINS: readonly Pin[] = [
  ['all', 125, METHODS, 'fe197162b4b7931f6a17d07d8451d87c0ada0a324d4dfe06edb8ee5822a93a92', 'adf8f7429eb2468f0557bc78218c0dfbfa6130b489ae3f8322ee77471e50be1b'],
  ['domain:schedule', 21, METHODS, '2642a3f01068f09d3556845602f5d71855e9ef48b76a08f3017d775e0ae35780', '572ca0697c1909e976255a7f78c70f8d6023dddfcb9e8fb37ae8d0b4879aaade'],
  ['data:worktime', 8, METHODS, 'e583cead53065a1ff38c50173235ebdff3bcc158766cd23fceebf3bc847a4a1a', '861112f963fcce73619d986d3178bc1f42789792b2c50e490eb50fd94787bc79'],
  ['risk:read', 56, ['GetPersonScheduleFixes'], 'e26dd22c53fc738518f92daffa994d83ff92c0866b366288b405e40336c93b2a', 'c00dd1ac9a37eaf27994bea97afabe66c59b74d223e63bef3039fa94713dadc4'],
  ['risk:write', 26, ['AddPersonScheduleFix', 'CreateWorktimeSchedule', 'SavePersonScheduleFix'], '154ff06682260ad782245f9a0e9758aff7e28e8cf5580ffe3aa21f3beb3affe4', '5cbe83106c00865f061c27fc50a3109d603b66bb17e6608bb3c62d473a9e76db'],
  ['risk:destructive', 16, ['DeletePersonScheduleFix'], '729bc278e9900acc77d5eca49392ff450365fc74e2a61e645ef38da12d93a1b8', '8ac8f323a78c9387973e71ef43a3d725b1215dbfb4fb41ea24445b18d30b584b'],
];

test('исторический состав принятых операций, 120 → 125 деклараций без изменения набора имён', async () => {
  assert.deepEqual([BEFORE, AFTER].map((registry) => registry.filter(({ operation }) => operation).length), [120, 125]);
  for (const [rule, count, changed, oldPin, newPin] of PINS) {
    const { config } = await parseWithFlags([CATALOG_FLAG, '--preview', `--allow-rule=${rule}`]);
    const old = compilePolicy(config!, BEFORE, REVISION_AFTER_SUBSCRIPTIONS);   // `!`: набор флагов корректен — parseWithFlags отдаёт настройки
    const current = compilePolicy({ ...config!, 'previous-selection': old.selected }, AFTER, REVISION_AFTER_SUBSCRIPTIONS);
    assert.deepEqual([old.selected.length, current.selected.length, old.hash, current.hash], [count - changed.length, count, oldPin, newPin], rule);
    assert.deepEqual(current.delta, { added: [...changed].sort(), removed: [] }, rule);
    assert.equal(current.requiresPin, true, rule);
  }
});

test('старый широкий пин отвергается, новый принимается без TCP/POST', async () => {
  const [rule, , , oldPin, newPin] = PINS[0]!;   // `!`: таблица PINS не пуста
  const launch = (pin: string) => runKernel({ argv: [...S1_ARGV, `--allow-rule=${rule}`, `--expect-selection=${pin}`],
    registry: AFTER, revision: REVISION_AFTER_SUBSCRIPTIONS, fixture: { replies: [] } });
  const refused = await launch(oldPin);
  assert.deepEqual([refused.code, refused.stdout, refused.counters.tcp, refused.posts.length], [2, '', 0, 0]);
  assert.match(refused.stderr, /ключ expect-selection: хеш выбора не совпал/);
  assert.ok(!refused.stderr.includes(oldPin));
  const accepted = await launch(newPin);
  assert.deepEqual([accepted.code, accepted.counters.tcp, accepted.posts.length], [0, 0, 0], accepted.stderr);
});
