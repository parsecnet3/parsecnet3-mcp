import assert from 'node:assert/strict';
import test from 'node:test';
import { compilePolicy } from '../src/kernel/config.ts';
import { parseWithFlags } from './helpers/launch-file.ts';
import { NAMES } from './helpers/visitor-request-lookup-kit.ts';
import { CATALOG_FLAG, S1_ARGV, runKernel } from './helpers/op-kit.ts';
import { REVISION_AFTER_SUBSCRIPTIONS, registryAfterSubscriptions } from './helpers/selection-after-subscriptions.ts';

// Фиксированный состав: 94 декларации после добавления операций подписок и 39 принятых до добавления поисковых чтений по заявкам посетителей. Более поздние добавления не входят.
const ADDED_BEFORE_LOOKUPS = [
  'FindInBlackList', 'FindPeople', 'FindPersonByIdentifier', 'FindVehicle', 'FindVisitors',
  'GetAcceptedVisitorRequests', 'GetAccessGroups', 'GetAccessSchedules', 'GetAdvancedQRGroups',
  'GetBlackList', 'GetHolidays', 'GetInheritedAccessGroups', 'GetIssuedVisitorRequests',
  'GetMultiplePersons', 'GetOrgUnit', 'GetOrgUnitsHierarhy', 'GetPassageRoles', 'GetPerson',
  'GetPersonExtraFieldTemplates', 'GetPersonExtraFieldValue', 'GetPersonExtraFieldValues',
  'GetPersonsChangedAfter', 'GetPersonsDeletedAfter', 'GetPersonVisitorRequests', 'GetPersonWorktimeSchedule',
  'GetRootOrgUnit', 'GetRootTerritory', 'GetSchedule', 'GetScheduleDetails', 'GetScheduleIntervals',
  'GetTerritory', 'GetTransactionClasses', 'GetTransactionTypes', 'GetVehicleExtraFieldTemplates',
  'GetVisitorExtraFieldTemplates', 'GetVisitorRequests', 'GetWorktimeSchedules', 'PersonSearch', 'ValidateExtraFieldValue',
];
const BEFORE = registryAfterSubscriptions(ADDED_BEFORE_LOOKUPS);
const AFTER = registryAfterSubscriptions([...ADDED_BEFORE_LOOKUPS, ...NAMES]);

const PINS: readonly (readonly [rule: string, count: number, oldPin: string, newPin: string])[] = [
  ['all', 136, 'f8852be5d46521e1a5c248f99bdab1c5a594bee57f55d701497f5700853a5bf8', '50c09be7c75848568db8656df951444db656bc4977d8a061482766740a112182'],
  ['risk:read', 71, '6032e6e9574acc8d1e4dc95090700062f128a7b6f9034d0673369e5b232d374e', '0cad93cdc218164a76d5f297e73a5c448e46aec3afb1f0c046071e1c84e777ba'],
  ['domain:visitor', 13, '5f2337f5557c4ba44ca9954409d40304508bcb1444d43b8f2d6917ecfd11008a', '0f17aaa254b78e48ca2efd1bc997e6d9b6e8af16eb8cbc11887c4f486f57ce1b'],
  ['data:visitor-request', 11, '9582c5b93fb283a70ac43834979d1bef3d3c65e1238890b7c4bfa4d92b8f3243', '882b804921a1f35102b614742ae031f73c39795169e60d43a0894a0a43619f86'],
  ['name:GetVersion', 1, 'abea49e7358cc94bdfa399210da3e85ca433423e603042441b514f9386c34088', 'abea49e7358cc94bdfa399210da3e85ca433423e603042441b514f9386c34088'],
];

// `!`: предпросмотр с верными флагами даёт конфигурацию; иначе compilePolicy упал бы с TypeError, как и раньше.
test('на фиксированной базе добавляются ровно три имени, редакция меток не меняется', async () => {
  assert.equal(REVISION_AFTER_SUBSCRIPTIONS.sha256, 'd654fee109650dd45046cf8ee3050aa08b0a09a843d6161d86ccc1876b7909b8');
  for (const [rule, count, oldPin, newPin] of PINS) {
    const { config } = await parseWithFlags([CATALOG_FLAG, '--preview', `--allow-rule=${rule}`]);
    const old = compilePolicy(config!, BEFORE, REVISION_AFTER_SUBSCRIPTIONS);
    const now = compilePolicy({ ...config!, 'previous-selection': old.selected }, AFTER, REVISION_AFTER_SUBSCRIPTIONS);
    const added = oldPin === newPin ? [] : NAMES;
    assert.deepEqual([old.selected.length, now.selected.length, old.hash, now.hash], [count - added.length, count, oldPin, newPin], rule);
    assert.deepEqual(now.delta, { added: [...added].sort(), removed: [] }, rule);
    if (rule === 'all') {
      assert.ok([old, now].every((p) => p.selected.every((item) => typeof item === 'string')), 'выбор — список имён');
      for (const name of ['CreateVisitorRequest', 'DeleteIssuedVisitorRequest']) assert.equal(now.selected.includes(name), false, `${name}: в составе C адаптера нет`);
    }
  }
});

test('прежний пин all отвергается до сети, новый принимается без TCP/POST', async () => {
  const [, , oldPin, newPin] = PINS[0]!;   // `!`: первая строка таблицы — правило all
  const launch = (pin: string) => runKernel({ argv: [...S1_ARGV, '--allow-rule=all', `--expect-selection=${pin}`],
    registry: AFTER, revision: REVISION_AFTER_SUBSCRIPTIONS, fixture: { replies: [] } });
  const refused = await launch(oldPin);
  assert.deepEqual([refused.code, refused.stdout, refused.counters.tcp, refused.posts.length], [2, '', 0, 0]);
  assert.match(refused.stderr, /ключ expect-selection: хеш выбора не совпал/);
  assert.ok(!refused.stderr.includes(oldPin));
  const accepted = await launch(newPin);
  assert.deepEqual([accepted.code, accepted.counters.tcp, accepted.posts.length], [0, 0, 0], accepted.stderr);
});
