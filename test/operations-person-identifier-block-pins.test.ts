// Операции с идентификатором персоны (AddPersonIdentifier, ChangePersonIdentifier) и блокировкой персоны (BlockPerson, UnblockPerson): метки редакции и переходы пинов на составе операторских сеансов, сеансов редактирования и записей по ключу редактирования.
import assert from 'node:assert/strict';
import test from 'node:test';
import { parseWithFlags } from './helpers/launch-file.ts';
import { compileBeforeSubscriptions as compilePolicy, REVISION_BEFORE_SUBSCRIPTIONS } from './helpers/revision-before-subscriptions.ts';
import { REVISION } from '../src/kernel/revision.ts';
import { REGISTRY } from '../src/registry.ts';
import { D } from './helpers/d-kit.ts';
import { CATALOG_FLAG, S1_ARGV, runKernel } from './helpers/op-kit.ts';

const NAMES = Object.keys(D);
const IDENTIFIER = ['AddPersonIdentifier', 'ChangePersonIdentifier'];
const PERSON = ['BlockPerson', 'UnblockPerson'];
const BASE = Object.freeze([
  'ActivateVisitorRequest', 'AddBioIdentifier', 'AddSubAccessGroup', 'AddToBlackList', 'CheckRole', 'CloseAllActiveVisitorRequests',
  'CloseOrgUnitEditingSession', 'ClosePersonEditingSession', 'CloseSession', 'CloseVisitorRequest', 'ContinueSession', 'CreateAccessGroup',
  'CreateAccessSchedule', 'CreateAdvancedQRGroup', 'CreatePassageRole', 'CreateStockIdentifier', 'CreateTempAccessGroup',
  'CreateVehicleAccessGroup', 'CreateVehicleTempAccessGroup', 'DeleteAccessGroup', 'DeleteAdvancedQRGroup', 'DeleteBioIdentifier',
  'DeleteHolidays', 'DeleteIdentifier', 'DeleteOrgUnit', 'DeletePassageRole', 'DeletePerson', 'DeletePersonBioIdentifier',
  'DeleteSchedule', 'DeleteScheduleDays', 'DeleteStockIdentifier', 'DeleteSubAccessGroup', 'EventsSubscribeCheck',
  'GenerateAdvancedParsecQRCode', 'GenerateParsecQRCode', 'GetAllBioIdentifiers', 'GetAllStockIdentifiers', 'GetAnyData',
  'GetCardCodeFromUID', 'GetDomains', 'GetFreeStockIdentifier', 'GetHardwareState', 'GetIdentifierExtraData', 'GetMultipleBioIdentifiers',
  'GetPersonBioIdentifiers', 'GetPersonIdentifiers', 'GetSubAccessGroups', 'GetTerritoriesHierarhy', 'GetTerritorySubItems',
  'GetUnique4bCardCode', 'GetVersion', 'OpenOrgUnitEditingSession', 'OpenPersonEditingSession', 'OpenSession', 'OpenSessionWithInLocale',
  'RemoveFromBlackList', 'SaveBioIdentifier', 'SaveOrgUnit', 'SavePassageRole', 'SavePerson', 'SaveSchedule', 'SaveVisitorRequest',
  'SendHardwareCommand', 'SendVerificationCommand', 'SetHolidays', 'SetIdentifierExtraData', 'SetIdentifierPrivileges',
  'SetInheritedAccessGroups', 'SetPersonExtraFieldValue', 'SetPersonExtraFieldValues', 'SetPersonOrgUnit', 'SetPersonPhoto',
  'SetPersonWorktimeSchedule', 'SetScheduleDays', 'SetScheduleFix',
]);
const strip = (keep: readonly string[]) => REGISTRY.map(({ operation, ...entry }) => keep.includes(entry.name) && operation !== undefined ? { ...entry, operation } : entry);
const BEFORE = strip(BASE);
const AFTER = strip([...BASE, ...NAMES]);
/** Правило выбора: имена, которые оно добавляет, пин до и пин после (по умолчанию тот же). */
type Rule = readonly [names: readonly string[], before: string, after?: string];
const RULES: Readonly<Record<string, Rule>> = Object.freeze({
  all: [NAMES, '0027707fb0d711944f419161c06a283c1bccfc92731c0192fed673764d9d9444', 'ec4bf5357609ee1d66a14753effa51b04c1341335c7373be7c2868c0464de7c0'],
  'risk:security': [NAMES, '4fec6b267095d88a05065274348e8b85b863a93e64566ec2a4e9b3402a67b3ad', '317acda506978f96d3ef8e1c6530c11ead41e58680ca550345b6ed1cb7341f76'],
  'domain:identifier': [IDENTIFIER, 'f6e37c35d4e91b393071c2fc5f5256e71a947c82cea6486dc47a1c92fc6eb9a4', 'dca810262f19a08301a97cbb98f7bfb841f538a50358616ef44776b7aac40d5b'],
  'data:identifier': [IDENTIFIER, '958dcd3d6934824e7dd6c337831b4b1fba7bbe8cbe9fc1d86d72f932806fb507', '7827bb72ed79f716792e1055f9e38b8c760a20d461d4ed639e8c6e9006fd2c70'],
  'domain:person': [PERSON, '20868831a83494126346fd182e338bc071c6f6d4ac12153f3a503a3851035fca', 'da4a1d893e55160dc002f435583537077982d1ea167ebc8a60f99d2af79dc773'],
  'data:access-policy': [PERSON, '2c5d9ad17de718c296e7608c10eefc3c423cb9f121863559f4e91793541048e8', 'bf55a76dee8f946216e3fcb465021f537d68912f3027590400d8ffd8b706760a'],
  'domain:person;risk:security;data:access-policy': [PERSON, '80d407d366fab8d185708e45c7e906932df2795bace4429cd8b66a8ceb22e98a', '4c831f2616ebd5f116ae733e164c7110157dd0cbfd036c6e447acc2e396204b0'],
  'domain:identifier;risk:security;data:identifier': [IDENTIFIER, '176209970cbe0ee8cea4daade86691121335fc64ce09cc3895a53e0e862ffec7', '163209a176e8ca450daa9725967511b37f95bbc2b644e11c28ea46bb54478f1a'],
  'risk:write': [[], 'f5296c7fac507fb5b41018d2ee7bd0b0b171c31e8ddbfa5ad61092c88a91ba45'],
  'data:editing-session': [[], 'b7759c5062b63e5ae4f233af92b136b03d2a6f0bcefea0684e878eb3cbdf250a'],
});
const configOf = async (rule: string) => (await parseWithFlags([CATALOG_FLAG, '--preview', `--allow-rule=${rule}`])).config!;   // `!`: набор флагов корректен — parseWithFlags отдаёт настройки

test('четыре прежние строки редакции получили только адаптеры', async () => {
  for (const name of NAMES) {
    const { operation } = REGISTRY.find((entry) => entry.name === name)!;   // `!`: имя взято из таблицы D, у всех записей есть operation и строка редакции
    const { risk, domain, data } = REVISION.rowFor(name)!;
    assert.deepEqual([operation!.risk, operation!.domain, operation!.data], [risk, domain, data]);
    const policy = compilePolicy(await configOf(`name:${name}`), REGISTRY);
    assert.deepEqual([policy.requiresPin, [...policy.selected]], [false, [name]]);
  }
});

for (const [rule, [names, before, after = before]] of Object.entries(RULES)) {
  test(`${rule} — дельта выбора и пин ${names.length ? 'меняется' : 'сохраняется'}`, async () => {
    const config = await configOf(rule);
    const old = compilePolicy(config, BEFORE);
    const previous = old.selected;
    const now = compilePolicy({ ...config, 'previous-selection': previous }, AFTER);
    assert.deepEqual([[...now.delta!.added], now.delta!.removed], [[...names].sort(), []]);   // `!`: previous-selection задан — дельта посчитана
    assert.deepEqual([old.hash, now.hash], [before, after]);
    assert.equal(now.requiresPin, true);
    if (rule === 'all') assert.deepEqual([old.selected.length, now.selected.length], [75, 79]);
    if (rule === 'risk:security') {
      const serve = (pin: string) => runKernel({ argv: [...S1_ARGV, `--allow-rule=${rule}`, `--expect-selection=${pin}`], registry: AFTER, revision: REVISION_BEFORE_SUBSCRIPTIONS, messages: [], fixture: { replies: [] } });
      const refused = await serve(old.hash);
      assert.equal(refused.code, 2);
      assert.match(refused.stderr, /ключ expect-selection: хеш выбора не совпал/);
      assert.deepEqual([refused.stdout, refused.counters.tcp, refused.counters.posts], ['', 0, 0]);
      const accepted = await serve(now.hash);
      assert.equal(accepted.code, 0, accepted.stderr);
    }
  });
}
