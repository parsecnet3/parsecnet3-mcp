import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { compilePolicy } from '../src/kernel/config.ts';
import { parseWithFlags } from './helpers/launch-file.ts';
import { CATALOG_FLAG, S1_ARGV, runKernel } from './helpers/op-kit.ts';
import { REVISION_AFTER_SUBSCRIPTIONS, registryAfterSubscriptions } from './helpers/selection-after-subscriptions.ts';

const METHODS = ['FindInBlackList', 'FindPeople', 'FindPersonByIdentifier', 'FindVehicle', 'FindVisitors', 'GetBlackList',
  'GetMultiplePersons', 'GetPerson', 'GetPersonExtraFieldValue', 'GetPersonExtraFieldValues', 'GetPersonsChangedAfter', 'PersonSearch', 'ValidateExtraFieldValue'];
const BEFORE = registryAfterSubscriptions();
const AFTER = registryAfterSubscriptions(METHODS);
type Pin = readonly [rule: string, count: number, changed: readonly string[], oldPin: string, newPin: string];
const PINS: readonly Pin[] = [
  ['all', 107, METHODS, '97c84f084cda8a9d48d82def490bb85bfeb809eaaf967b5af159d488ce4f189b', 'c505d35bdb58f260bd98a5d3e6766cc917e77fa4971763b55523f588c9574451'],
  ['risk:read', 42, METHODS, 'bb38e98d7d0504c908224ea81dc82a767291dfffe5ba6cffad99912ce156aed8', '8776fe007b82f302a870722306f1c21049f42f45ead0f9827d2775dae50810f3'],
  ['domain:person', 19, ['FindPeople', 'FindPersonByIdentifier', 'GetMultiplePersons', 'GetPerson', 'GetPersonExtraFieldValue',
    'GetPersonExtraFieldValues', 'GetPersonsChangedAfter', 'PersonSearch'], '0ceb0ef3478959b4024c55ab0efac2cf1abd13e8a7a88378cc9e39abe0f7d97e', 'd6c63ff014643f9c931a3bc470de1a10bbcc55e5f51027189a9a6555bd5bff25'],
  ['domain:visitor', 5, ['FindVisitors'], '3fd01cc9e5ac2c056ec470f4b2f51ef9cda7367ea4015fb667df3a288845400d', 'c604b36553e4b2573b0bd7932da20dce0e4258a57505bb7a7bbb361b203ac47b'],
  ['domain:blacklist', 4, ['FindInBlackList', 'GetBlackList'], '3c63bf14cab618b984ddacfbd761aef1ab645eafe3ec38dc9215ccdd1be9f656', '388d6e7170d22f70e7adb0f93d8c642708de099ce549fb7ed9ad52c6b9ddc7c6'],
  ['domain:vehicle', 1, ['FindVehicle'], 'e1d24fef92e59a3ad91124bb808a4ba5354fb4349954244356c2b4550d542bcb', 'fa48980081ce072780efca4db3406cb9d785a38e287b709327b22f42d873793b'],
  ['domain:unknown', 3, ['ValidateExtraFieldValue'], '2bf1ebd595bea9de779e4047cee5b97a07affbc27d1ca23d61e41949c1a0b7b7', 'babce2b1186e8a82a61569fc5d6032c8941c267404927bb1723c20739688d37a'],
  ['data:personal', 14, ['FindInBlackList', 'FindPeople', 'FindPersonByIdentifier', 'FindVisitors', 'GetBlackList',
    'GetMultiplePersons', 'GetPerson', 'GetPersonsChangedAfter', 'PersonSearch'], '3df6ecf4e087ea0b7bf5f04d60621604f111af418ba3de535fe65d910e1b8135', 'e04b2d265e84296a4a8e32fc8a7625a14e6cb57bd87d5d910a08a35db30e3b09'],
  ['data:vehicle', 1, ['FindVehicle'], 'e1d24fef92e59a3ad91124bb808a4ba5354fb4349954244356c2b4550d542bcb', 'fa48980081ce072780efca4db3406cb9d785a38e287b709327b22f42d873793b'],
  ['data:field-value', 6, ['GetPersonExtraFieldValue', 'GetPersonExtraFieldValues', 'ValidateExtraFieldValue'], '4e7cb2a86c0f6d41efcbdc4d3f6d77130cdfaa84dd65d0817e8b4cf32a39cd73', '600fb78bf1071d8d9462c0886d9c7d56aa34093bae83e5070beac4a79755dc57'],
  ['risk:write', 23, [], '154ff06682260ad782245f9a0e9758aff7e28e8cf5580ffe3aa21f3beb3affe4', '154ff06682260ad782245f9a0e9758aff7e28e8cf5580ffe3aa21f3beb3affe4'],
];

test('пины выбора: историческая редакция меток и состав деклараций закреплены', () => {
  const revision = REVISION_AFTER_SUBSCRIPTIONS;
  const rows = revision.names().map((name) => {
    const { domain, risk, data } = revision.rowFor(name)!;   // `!`: имя взято из списка редакции — строка есть
    return [name, domain, risk, data];
  });
  assert.equal(createHash('sha256').update(JSON.stringify(rows)).digest('hex'), revision.sha256);
  assert.deepEqual([BEFORE, AFTER].map((registry) => registry.filter(({ operation }) => operation !== undefined).length), [94, 107]);
});

for (const [rule, count, changed, oldPin, newPin] of PINS) {
  test(`пины выбора — ${rule}: прежнее число имён и историческая дельта выбора`, async () => {
    const { config } = await parseWithFlags([CATALOG_FLAG, '--preview', `--allow-rule=${rule}`]);
    const old = compilePolicy(config!, BEFORE, REVISION_AFTER_SUBSCRIPTIONS);   // `!`: набор флагов корректен — parseWithFlags отдаёт настройки
    const current = compilePolicy({ ...config!, 'previous-selection': old.selected }, AFTER, REVISION_AFTER_SUBSCRIPTIONS);
    assert.deepEqual([old.selected.length, current.selected.length, old.hash, current.hash], [count - changed.length, count, oldPin, newPin], rule);
    assert.deepEqual(current.delta, { added: [...changed].sort(), removed: [] }, rule);
    assert.equal(current.requiresPin, true);
  });
}

test('пины выбора: исторический запуск со старым пином отвергается, с новым проходит без TCP и POST', async () => {
  const [rule, , , oldPin, newPin] = PINS[0]!;   // `!`: таблица PINS не пуста
  const run = (pin: string) => runKernel({ argv: [...S1_ARGV, `--allow-rule=${rule}`, `--expect-selection=${pin}`],
    registry: AFTER, revision: REVISION_AFTER_SUBSCRIPTIONS, fixture: { replies: [] } });
  const refused = await run(oldPin);
  assert.deepEqual([refused.code, refused.stdout, refused.counters.tcp, refused.posts.length], [2, '', 0, 0]);
  assert.match(refused.stderr, /ключ expect-selection: хеш выбора не совпал/);
  const accepted = await run(newPin);
  assert.deepEqual([accepted.code, accepted.counters.tcp, accepted.posts.length], [0, 0, 0]);
});
