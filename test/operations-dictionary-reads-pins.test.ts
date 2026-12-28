import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { compilePolicy } from '../src/kernel/config.ts';
import { parseWithFlags } from './helpers/launch-file.ts';
import { METHODS } from './helpers/dictionary-reads-kit.ts';
import { CATALOG_FLAG, S1_ARGV, runKernel } from './helpers/op-kit.ts';
import { REVISION_AFTER_SUBSCRIPTIONS, registryAfterSubscriptions } from './helpers/selection-after-subscriptions.ts';

const BEFORE = registryAfterSubscriptions();
const AFTER = registryAfterSubscriptions(METHODS);
const CLASSES = ['GetTransactionClasses', 'GetTransactionTypes'];
/** Строка таблицы: правило, число выбранных после, добавленные имена, прежний и новый пины. */
type Pin = readonly [rule: string, count: number, changed: readonly string[], oldPin: string, newPin: string];
const PINS: readonly Pin[] = [
  ['all', 109, [...METHODS].sort(), '97c84f084cda8a9d48d82def490bb85bfeb809eaaf967b5af159d488ce4f189b', '2c9279d099b6b275d828f553b4f5adebdfe9926405c3275ab2f1c3fc4fd437cb'],
  ['risk:read', 44, [...METHODS].sort(), 'bb38e98d7d0504c908224ea81dc82a767291dfffe5ba6cffad99912ce156aed8', '6636865aa7ac49fcec37791c6cb3f128dc20ed926b61610b862226dd0e53d549'],
  ['domain:events', 13, CLASSES, '0a6e5a039fba3a12021e3c39b74d9c23c1b696940f272d8351f1f45101be17f0', '03d294dad34b9201e0f24a3eac0381402c46f4b10286a1744c60bec02a61b6c6'],
  ['data:metadata', 7, ['GetPersonExtraFieldTemplates', ...CLASSES, 'GetVehicleExtraFieldTemplates', 'GetVisitorExtraFieldTemplates'],
    '41744d5812a38f38a7714885505417eb7d5111d17a2316ee963d828a3c5eb722', '91108d415dfbadebdf761ca83cf324bf74a424a7bd207f01e93fce42a80d0967'],
  ['data:access-policy', 23, ['GetAccessGroups', 'GetAdvancedQRGroups', 'GetInheritedAccessGroups', 'GetPassageRoles'],
    'fbe71ab545186a32b27bd5e7ef428da45a5c73f8f1015dbd5864ac97617bea98', 'dee6e5f7d7233a705dabf7c5ada6a04f67e7da4fd166c0f87fc068825d88242e'],
  ['domain:territory', 4, ['GetRootTerritory', 'GetTerritory'], 'f3052afc5ad3f93f3d37aae5dc8b4372f4aed7cccbc9f67688da032956777ced', 'ad0de3d66e38ef3992dbbf07eb141783af7a85d81b9fa078547fd26222a1e378'],
  ['data:organization', 5, ['GetOrgUnit', 'GetOrgUnitsHierarhy', 'GetRootOrgUnit'],
    'efddf9be60847620709a23898dc4d569ba3126758f32e438e493cc92fe1b730e', 'c6ccda637c7f02a1c24709569b182844d3d14290cf80535a44c1df8407ac15ce'],
  ['data:personal', 6, ['GetPersonsDeletedAfter'], '3df6ecf4e087ea0b7bf5f04d60621604f111af418ba3de535fe65d910e1b8135', 'fd9a1a160d7825ade75d5c32854f006e8456cc6762b5b2798bc2716e653b14aa'],
  ['risk:write', 23, [], '154ff06682260ad782245f9a0e9758aff7e28e8cf5580ffe3aa21f3beb3affe4', '154ff06682260ad782245f9a0e9758aff7e28e8cf5580ffe3aa21f3beb3affe4'],
];

test('фиксированная редакция после добавления подписок, число деклараций 94 → 109', () => {
  const rows = REVISION_AFTER_SUBSCRIPTIONS.names().map((name) => {
    const { domain, risk, data } = REVISION_AFTER_SUBSCRIPTIONS.rowFor(name)!;   // `!`: имена взяты из той же редакции — строка есть
    return [name, domain, risk, data];
  });
  assert.equal(createHash('sha256').update(JSON.stringify(rows)).digest('hex'), REVISION_AFTER_SUBSCRIPTIONS.sha256);
  assert.deepEqual([BEFORE, AFTER].map((registry) => registry.filter(({ operation }) => operation).length), [94, 109]);
});

for (const [rule, count, changed, oldPin, newPin] of PINS) {
  test(`${rule} на историческом реестре меняется только добавлением имён пакета (delta.added)`, async () => {
    const { config } = await parseWithFlags([CATALOG_FLAG, '--preview', `--allow-rule=${rule}`]);
    // `!`: разбор допустимых флагов даёт настройки (`config` не `null`); иначе TypeError на чтении, как и раньше.
    const old = compilePolicy(config!, BEFORE, REVISION_AFTER_SUBSCRIPTIONS);
    const now = compilePolicy({ ...config!, 'previous-selection': old.selected }, AFTER, REVISION_AFTER_SUBSCRIPTIONS);
    assert.deepEqual([old.selected.length, now.selected.length, old.hash, now.hash], [count - changed.length, count, oldPin, newPin], rule);
    assert.deepEqual(now.delta, { added: [...changed].sort(), removed: [] }, rule);
    assert.equal(now.requiresPin, true);
  });
}

test('исторический запуск отвергает старый пин и принимает новый, без TCP/POST', async () => {
  const [rule, , , oldPin, newPin] = PINS[0]!;   // `!`: таблица непуста
  const launch = (pin: string) => runKernel({ argv: [...S1_ARGV, `--allow-rule=${rule}`, `--expect-selection=${pin}`],
    registry: AFTER, revision: REVISION_AFTER_SUBSCRIPTIONS, fixture: { replies: [] } });
  const refused = await launch(oldPin);
  assert.deepEqual([refused.code, refused.stdout, refused.counters.tcp, refused.posts.length], [2, '', 0, 0]);
  assert.match(refused.stderr, /ключ expect-selection: хеш выбора не совпал/);
  assert.ok(!refused.stderr.includes(oldPin));
  const accepted = await launch(newPin);
  assert.deepEqual([accepted.code, accepted.counters.tcp, accepted.posts.length], [0, 0, 0], accepted.stderr);
});
