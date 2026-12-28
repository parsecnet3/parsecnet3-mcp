import assert from 'node:assert/strict';
import test from 'node:test';
import { compilePolicy } from '../src/kernel/config.ts';
import { parseWithFlags } from './helpers/launch-file.ts';
import { CASES } from './helpers/schedule-visitor-reads-kit.ts';
import { CATALOG_FLAG, S1_ARGV, runKernel } from './helpers/op-kit.ts';
import { REVISION_AFTER_SUBSCRIPTIONS as HISTORICAL_REVISION, registryAfterSubscriptions as historicalRegistry } from './helpers/selection-after-subscriptions.ts';

const NAMES = Object.keys(CASES).sort();
const VISITOR = NAMES.filter((name) => name.endsWith('VisitorRequests'));
const SCHEDULE = NAMES.filter((name) => !VISITOR.includes(name));
const BEFORE = historicalRegistry();
const AFTER = historicalRegistry(NAMES);
type Pin = readonly [rule: string, count: number, changed: readonly string[], oldPin: string, newPin: string];
const PINS: readonly Pin[] = [
  ['all', 105, NAMES, '97c84f084cda8a9d48d82def490bb85bfeb809eaaf967b5af159d488ce4f189b', '768ab4a7e58c96ab019434ff5394ead9851f41ce5cb63c20cf9da7d76d779908'],
  ['risk:read', 40, NAMES, 'bb38e98d7d0504c908224ea81dc82a767291dfffe5ba6cffad99912ce156aed8', 'e07ff7d3df44c9a49632cf687accc1e27f0d73cde4735105c0465026ea9272e8'],
  ['domain:schedule', 16, SCHEDULE, 'b5594f48087cf9533744144d17eb601e629fbf2897378ebad4d85d485ec0b10b', '2642a3f01068f09d3556845602f5d71855e9ef48b76a08f3017d775e0ae35780'],
  ['domain:visitor', 8, VISITOR, '3fd01cc9e5ac2c056ec470f4b2f51ef9cda7367ea4015fb667df3a288845400d', '9582c5b93fb283a70ac43834979d1bef3d3c65e1238890b7c4bfa4d92b8f3243'],
  ['data:access-schedule', 2, ['GetAccessSchedules'], 'f2e5658d10352a0e0b0d31121c894b12ebb19c7c7d92feb6c484a79f61dd283b', '044b6a0839223af3eb0877c51040938644d7750c0fe6b795b0e371f1b14fe21b'],
  ['data:holiday', 3, ['GetHolidays'], 'ca3e987a715c3ab60067284ddfeb76878d5bb5be2616885941b5c1b559e72982', '7316890e349f008b7eeba0a1127e862529c5b91b0367a3f8b3263462d3d722ad'],
  ['data:schedule', 8, ['GetSchedule', 'GetScheduleDetails', 'GetScheduleIntervals'], '2409c682b868bb505d58d435c4182dc5d861bc6aa5bed96377ce2ae606eddedd', '06b7eca1f908e31a6631118a0351ab090ca588d3d46efc9606dc1fde5677059d'],
  ['data:worktime', 3, ['GetPersonWorktimeSchedule', 'GetWorktimeSchedules'], '729a2fb82d8d42606b0fd139712857c02ccbf141f71de3e1b441ca5e31088f7c', 'e583cead53065a1ff38c50173235ebdff3bcc158766cd23fceebf3bc847a4a1a'],
  ['data:visitor-request', 8, VISITOR, '3fd01cc9e5ac2c056ec470f4b2f51ef9cda7367ea4015fb667df3a288845400d', '9582c5b93fb283a70ac43834979d1bef3d3c65e1238890b7c4bfa4d92b8f3243'],
  ['risk:write', 23, [], '154ff06682260ad782245f9a0e9758aff7e28e8cf5580ffe3aa21f3beb3affe4', '154ff06682260ad782245f9a0e9758aff7e28e8cf5580ffe3aa21f3beb3affe4'],
];

test('историческая редакция и состав, точные пины меняются только добавлением имён чтений расписаний и заявок посетителей (delta.added)', async () => {
  assert.deepEqual([BEFORE, AFTER].map((registry) => registry.filter(({ operation }) => operation).length), [94, 105]);
  for (const [rule, count, changed, oldPin, newPin] of PINS) {
    const { config } = await parseWithFlags([CATALOG_FLAG, '--preview', `--allow-rule=${rule}`]);
    const old = compilePolicy(config!, BEFORE, HISTORICAL_REVISION);   // `!`: в режиме предпросмотра конфигурация задана
    const previous = old.selected;
    const now = compilePolicy({ ...config!, 'previous-selection': previous }, AFTER, HISTORICAL_REVISION);
    assert.deepEqual([old.selected.length, now.selected.length, old.hash, now.hash], [count - changed.length, count, oldPin, newPin], rule);
    assert.deepEqual(now.delta, { added: [...changed].sort(), removed: [] }, rule);
    assert.equal(now.requiresPin, true, rule);
  }
});

test('запуск с историческим старым пином отказывает, новый принимается без TCP/POST', async () => {
  const [rule, , , oldPin, newPin] = PINS[0]!;   // `!`: первая строка таблицы PINS
  const launch = (pin: string) => runKernel({ argv: [...S1_ARGV, `--allow-rule=${rule}`, `--expect-selection=${pin}`],
    registry: AFTER, revision: HISTORICAL_REVISION, fixture: { replies: [] } });
  const refused = await launch(oldPin);
  assert.deepEqual([refused.code, refused.stdout, refused.counters.tcp, refused.posts.length], [2, '', 0, 0]);
  assert.match(refused.stderr, /ключ expect-selection: хеш выбора не совпал/);
  assert.ok(!refused.stderr.includes(oldPin));
  const accepted = await launch(newPin);
  assert.deepEqual([accepted.code, accepted.counters.tcp, accepted.posts.length], [0, 0, 0], accepted.stderr);
});
