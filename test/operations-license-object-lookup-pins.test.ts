// Исторический переход при добавлении пяти чтений (лицензия, имя объекта, значение дополнительного поля): фиксированный состав деклараций и редакция меток до добавления операций подписок.
import assert from 'node:assert/strict';
import test from 'node:test';
import type { Registry } from '../contracts/kernel.d.mts';
import { REGISTRY } from '../src/registry.ts';
import { parseWithFlags } from './helpers/launch-file.ts';
import { CATALOG_FLAG, S1_ARGV, runKernel } from './helpers/op-kit.ts';
import { compileBeforeSubscriptions, REVISION_BEFORE_SUBSCRIPTIONS } from './helpers/revision-before-subscriptions.ts';

const ADDED = ['GetLicenseDongleInfo', 'GetObjectName', 'GetPersonExtraFieldValueString', 'LicenseGetComponent', 'LicenseGetComponentInfo'];
const LICENSE = ['GetLicenseDongleInfo', 'LicenseGetComponent', 'LicenseGetComponentInfo'];
const PRIOR = [
  'ActivateVisitorRequest', 'AddBioIdentifier', 'AddPersonIdentifier', 'AddSubAccessGroup', 'AddToBlackList',
  'BlockPerson', 'ChangePersonIdentifier', 'CheckRole', 'CloseAllActiveVisitorRequests', 'CloseEventHistorySession',
  'CloseOrgUnitEditingSession', 'ClosePersonEditingSession', 'CloseSession', 'CloseVisitorRequest', 'ContinueSession',
  'CreateAccessGroup', 'CreateAccessSchedule', 'CreateAdvancedQRGroup', 'CreatePassageRole', 'CreateStockIdentifier',
  'CreateTempAccessGroup', 'CreateVehicleAccessGroup', 'CreateVehicleTempAccessGroup', 'DeleteAccessGroup', 'DeleteAdvancedQRGroup',
  'DeleteBioIdentifier', 'DeleteHolidays', 'DeleteIdentifier', 'DeleteOrgUnit', 'DeletePassageRole', 'DeletePerson',
  'DeletePersonBioIdentifier', 'DeleteSchedule', 'DeleteScheduleDays', 'DeleteStockIdentifier', 'DeleteSubAccessGroup',
  'EventsSubscribeCheck', 'GenerateAdvancedParsecQRCode', 'GenerateParsecQRCode', 'GetAllBioIdentifiers', 'GetAllStockIdentifiers',
  'GetAnyData', 'GetCardCodeFromUID', 'GetDomains', 'GetEventHistoryResult', 'GetEventHistoryResultCount', 'GetEvents',
  'GetFreeStockIdentifier', 'GetHardwareState', 'GetIdentifierExtraData',
  'GetMultipleBioIdentifiers', 'GetPersonBioIdentifiers', 'GetPersonIdentifiers', 'GetSubAccessGroups', 'GetTerritoriesHierarhy',
  'GetTerritorySubItems', 'GetUnique4bCardCode', 'GetVersion', 'OpenEventHistorySession', 'OpenOrgUnitEditingSession', 'OpenPersonEditingSession',
  'OpenSession', 'OpenSessionWithInLocale', 'RemoveFromBlackList', 'SaveBioIdentifier', 'SaveOrgUnit', 'SavePassageRole',
  'SavePerson', 'SaveSchedule', 'SaveVisitorRequest', 'SendHardwareCommand', 'SendVerificationCommand', 'SetHolidays',
  'SetIdentifierExtraData', 'SetIdentifierPrivileges', 'SetInheritedAccessGroups', 'SetPersonExtraFieldValue',
  'SetPersonExtraFieldValues', 'SetPersonOrgUnit', 'SetPersonPhoto', 'SetPersonWorktimeSchedule', 'SetScheduleDays', 'SetScheduleFix', 'UnblockPerson',
];
// `as`: у записей реестра `operation` есть (у всех записей); выведенный тип допускает явный undefined, а у Registry поле только необязательное.
const snapshot = (keep: readonly string[]) => REGISTRY.map(({ operation, ...entry }) => keep.includes(entry.name) ? { ...entry, operation } : entry) as Registry;
const BEFORE = snapshot(PRIOR);
const AFTER = snapshot([...PRIOR, ...ADDED]);
type Pin = readonly [rule: string, count: number, changed: readonly string[], oldPin: string, newPin: string];
const PINS: readonly Pin[] = [
  ['all', 89, ADDED, '49780913c2b34149baa8d05f8ee6f2514502f44e21558c78325e3c612a3724d1', '915d3af71aec76bae1606e1226510c56fada21f100673012d316245fb84c9cd8'],
  ['risk:read', 27, ADDED, 'cdf416c50dbb142eebf188df12d1504e7302f06a56a668c5be2e30a92790abea', '9f7fdd76cb1e2337d001b28292bfd1313f3bf5b929102421ea8c4bff3144142c'],
  ['domain:license', 3, LICENSE, '80d407d366fab8d185708e45c7e906932df2795bace4429cd8b66a8ceb22e98a', 'e2f150754387b3a9d30c33af9004f387ae5238c25348fa47301592781619b491'],
  ['domain:unknown', 2, ['GetObjectName'], '53d17e98c19a03a64779fb676c2520b36323d3825577f6921ae1977b3dbcee40', '8a52fcc0ad4f133d206cc2e18904f776217ad495de5c9adcc8e2fc2af6562f08'],
  ['domain:person', 11, ['GetPersonExtraFieldValueString'], 'da4a1d893e55160dc002f435583537077982d1ea167ebc8a60f99d2af79dc773', 'd4e96baae00ea717b771b521bef104a407dfea460c68ef156fa272d5701d6ede'],
  ['data:license', 3, LICENSE, '80d407d366fab8d185708e45c7e906932df2795bace4429cd8b66a8ceb22e98a', 'e2f150754387b3a9d30c33af9004f387ae5238c25348fa47301592781619b491'],
  ['data:unknown', 2, ['GetObjectName'], '53d17e98c19a03a64779fb676c2520b36323d3825577f6921ae1977b3dbcee40', '8a52fcc0ad4f133d206cc2e18904f776217ad495de5c9adcc8e2fc2af6562f08'],
  ['data:field-value', 3, ['GetPersonExtraFieldValueString'], 'f46df6eaf30bed2f0a7decff8c0641c26a5f842e9e691ed0c31a8f131cb00349', 'e1ce71a78ddb99b3ac9b43ddc4777ce09c18584c5b698e592510b8fc2ad3756a'],
  ['risk:write', 23, [], 'f5296c7fac507fb5b41018d2ee7bd0b0b171c31e8ddbfa5ad61092c88a91ba45', 'f5296c7fac507fb5b41018d2ee7bd0b0b171c31e8ddbfa5ad61092c88a91ba45'],
];

test('на историческом составе и редакции меток пин меняется только из-за добавления пяти новых имён (delta.added)', async () => {
  assert.equal(REVISION_BEFORE_SUBSCRIPTIONS.sha256, '6658368447dca924796fc9be61afac42bb63abb80009a9da16c2eec7d385dfd3');
  assert.deepEqual([BEFORE.filter((entry) => entry.operation).length, AFTER.filter((entry) => entry.operation).length], [84, 89]);
  for (const [rule, count, changed, oldPin, newPin] of PINS) {
    const { config } = await parseWithFlags([CATALOG_FLAG, '--preview', `--allow-rule=${rule}`]);
    const old = compileBeforeSubscriptions(config!, BEFORE);   // `!`: набор флагов заведомо корректен — parseWithFlags отдаёт настройки
    const previous = old.selected;
    const now = compileBeforeSubscriptions({ ...config!, 'previous-selection': previous }, AFTER);
    assert.deepEqual([old.selected.length, now.selected.length, old.hash, now.hash], [count - changed.length, count, oldPin, newPin], rule);
    assert.deepEqual(now.delta, { added: [...changed].sort(), removed: [] }, rule);
    assert.equal(now.requiresPin, true, rule);
  }
});

test('исторический запуск отвергает старый пин и принимает новый, без TCP/POST', async () => {
  const [rule, , , oldPin, newPin] = PINS[0]!;   // `!`: таблица PINS не пуста
  const launch = (pin: string) => runKernel({ argv: [...S1_ARGV, `--allow-rule=${rule}`, `--expect-selection=${pin}`],
    registry: AFTER, revision: REVISION_BEFORE_SUBSCRIPTIONS, fixture: { replies: [] } });
  const refused = await launch(oldPin);
  assert.deepEqual([refused.code, refused.stdout, refused.counters.tcp, refused.posts.length], [2, '', 0, 0]);
  assert.match(refused.stderr, /ключ expect-selection: хеш выбора не совпал/);
  assert.ok(!refused.stderr.includes(oldPin));
  const accepted = await launch(newPin);
  assert.deepEqual([accepted.code, accepted.counters.tcp, accepted.posts.length], [0, 0, 0], accepted.stderr);
});
