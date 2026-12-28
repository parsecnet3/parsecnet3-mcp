import assert from 'node:assert/strict';
import test from 'node:test';
import type { Registry, RegistryEntry } from '../contracts/kernel.d.mts';
import { REGISTRY } from '../src/registry.ts';
import { parseWithFlags } from './helpers/launch-file.ts';
import { compileBeforeSubscriptions as compilePolicy, REVISION_BEFORE_SUBSCRIPTIONS } from './helpers/revision-before-subscriptions.ts';
import { CATALOG_FLAG, S1_ARGV, runKernel } from './helpers/op-kit.ts';

const SERVICE_INFO = ['CheckRole', 'EventsSubscribeCheck', 'GetDomains', 'GetVersion'];
const PRIOR = [
  'ActivateVisitorRequest', 'AddBioIdentifier', 'AddSubAccessGroup', 'AddToBlackList', 'CloseAllActiveVisitorRequests',
  'CloseOrgUnitEditingSession', 'ClosePersonEditingSession', 'CloseSession', 'CloseVisitorRequest', 'ContinueSession',
  'CreateAccessGroup', 'CreateAccessSchedule', 'CreateAdvancedQRGroup', 'CreatePassageRole', 'CreateStockIdentifier',
  'CreateTempAccessGroup', 'CreateVehicleAccessGroup', 'CreateVehicleTempAccessGroup', 'DeleteAccessGroup', 'DeleteAdvancedQRGroup',
  'DeleteBioIdentifier', 'DeleteHolidays', 'DeleteIdentifier', 'DeleteOrgUnit', 'DeletePassageRole', 'DeletePerson',
  'DeletePersonBioIdentifier', 'DeleteSchedule', 'DeleteScheduleDays', 'DeleteStockIdentifier', 'DeleteSubAccessGroup',
  'GenerateAdvancedParsecQRCode', 'GenerateParsecQRCode', 'GetAllBioIdentifiers', 'GetAllStockIdentifiers', 'GetAnyData',
  'GetCardCodeFromUID', 'GetFreeStockIdentifier', 'GetHardwareState', 'GetIdentifierExtraData', 'GetMultipleBioIdentifiers',
  'GetPersonBioIdentifiers', 'GetPersonIdentifiers', 'GetSubAccessGroups', 'GetTerritoriesHierarhy', 'GetTerritorySubItems',
  'GetUnique4bCardCode', 'OpenOrgUnitEditingSession', 'OpenPersonEditingSession', 'OpenSession', 'OpenSessionWithInLocale',
  'RemoveFromBlackList', 'SaveBioIdentifier', 'SavePassageRole', 'SaveSchedule', 'SaveVisitorRequest',
  'SendHardwareCommand', 'SendVerificationCommand', 'SetHolidays', 'SetIdentifierExtraData', 'SetIdentifierPrivileges',
  'SetInheritedAccessGroups', 'SetScheduleDays', 'SetScheduleFix',
];
// `as`: у сохраняемых имён операция есть; тип записи реестра не допускает явный `undefined` в `operation` (exactOptionalPropertyTypes).
const snapshot = (keep: readonly string[]): Registry => REGISTRY.map(({ operation, ...entry }) => keep.includes(entry.name) ? { ...entry, operation } as RegistryEntry : entry);
const BEFORE = snapshot(PRIOR);
const AFTER = snapshot([...PRIOR, ...SERVICE_INFO]);
type Pin = readonly [rule: string, count: number, changed: readonly string[], oldPin: string, newPin: string];
const PINS: readonly Pin[] = [
  ['all', 68, SERVICE_INFO, '01a7c03de3e3f765a87d6767bc86379deb93cb280493c24d592f92a2d50e45dd', 'b7de23542d3e02a96122b35c4c4b44ff7997466a78029dd80be6d977820f0c48'],
  ['risk:read', 17, SERVICE_INFO, 'b78aa28b7de734513b82f40952a340314f1c1fc58b905bb3e7d745921b0c5d46', 'ff75b12978804d70cb23c03730b5211706b488b0d252360138515cb71ab9afb5'],
  ['domain:service', 2, ['GetDomains', 'GetVersion'], '80d407d366fab8d185708e45c7e906932df2795bace4429cd8b66a8ceb22e98a', '05a5d8925f54c3a305bac8dce4270b3c1195de3766dc794e9dea543d5a4daa41'],
  ['domain:session', 5, ['CheckRole'], 'd2291bb6f072cde44e97c262d831ba2a4c2661b42288486b6d5e08b801a74d74', '48d9733b2aa95de203a7d7f9bde18d7bc9f70d59ee75d623fb6308579615e5c8'],
  ['domain:events', 1, ['EventsSubscribeCheck'], '80d407d366fab8d185708e45c7e906932df2795bace4429cd8b66a8ceb22e98a', 'db77b499b637addd41e97b53c823900b46c3c654c273735d8e856ea78ab523bc'],
  ['data:metadata', 2, ['GetDomains', 'GetVersion'], '80d407d366fab8d185708e45c7e906932df2795bace4429cd8b66a8ceb22e98a', '05a5d8925f54c3a305bac8dce4270b3c1195de3766dc794e9dea543d5a4daa41'],
  ['data:operator-role', 1, ['CheckRole'], '80d407d366fab8d185708e45c7e906932df2795bace4429cd8b66a8ceb22e98a', 'e0969f3b18772e62935368211be3b4efdcb1e9a81e2797312a52f44be0c8b79b'],
  ['data:event-subscription', 1, ['EventsSubscribeCheck'], '80d407d366fab8d185708e45c7e906932df2795bace4429cd8b66a8ceb22e98a', 'db77b499b637addd41e97b53c823900b46c3c654c273735d8e856ea78ab523bc'],
  ['risk:write', 16, [], 'a6df33962a61460c7033eb67db802a8ba5ddbc6dd07fcd3115b039c6867208cb', 'a6df33962a61460c7033eb67db802a8ba5ddbc6dd07fcd3115b039c6867208cb'],
];

test('закреплённый состав, редакция меток и пины широких правил; меняются только контракты выбранных имён сведений о службе', async () => {
  assert.deepEqual([BEFORE.filter((entry) => entry.operation).length, AFTER.filter((entry) => entry.operation).length], [64, 68]);
  for (const [rule, count, changed, oldPin, newPin] of PINS) {
    const { config } = await parseWithFlags([CATALOG_FLAG, '--preview', `--allow-rule=${rule}`]);
    const old = compilePolicy(config!, BEFORE);   // `!`: в режиме предпросмотра конфигурация задана
    const previous = old.selected;
    const now = compilePolicy({ ...config!, 'previous-selection': previous }, AFTER);
    assert.deepEqual([old.selected.length, now.selected.length, old.hash, now.hash], [count - changed.length, count, oldPin, newPin], rule);
    assert.deepEqual(now.delta, { added: [...changed].sort(), removed: [] }, rule);
    assert.equal(now.requiresPin, true, rule);
  }
});

test('широкий запуск отвергает старый пин и принимает новый, без TCP/POST', async () => {
  const [rule, , , oldPin, newPin] = PINS[0]!;   // `!`: первая строка таблицы PINS
  const launch = (pin: string) => runKernel({ argv: [...S1_ARGV, `--allow-rule=${rule}`, `--expect-selection=${pin}`], registry: AFTER, revision: REVISION_BEFORE_SUBSCRIPTIONS, fixture: { replies: [] } });
  const refused = await launch(oldPin);
  assert.deepEqual([refused.code, refused.stdout, refused.counters.tcp, refused.posts.length], [2, '', 0, 0]);
  assert.match(refused.stderr, /ключ expect-selection: хеш выбора не совпал/);
  assert.ok(!refused.stderr.includes(oldPin));
  const accepted = await launch(newPin);
  assert.deepEqual([accepted.code, accepted.counters.tcp, accepted.posts.length], [0, 0, 0], accepted.stderr);
});
