// Запись идентификаторов и носители доступа: переходы пина итогового выбора широких правил после появления семи S1-операций — CreateStockIdentifier, SetIdentifierPrivileges, SetIdentifierExtraData,
// GenerateParsecQRCode, GenerateAdvancedParsecQRCode (risk security; у двух QR эффект credential_issue), DeleteStockIdentifier и DeleteIdentifier (risk destructive). Метки этих операций равны строкам редакции: у шести операций — базовым строкам,
// у CreateStockIdentifier — строке с дельтой §13.9 (write → security; она уже входит в хеш редакции), поэтому хеш редакции не меняется. `risk:security`, `risk:destructive`, область `identifier`, виды данных
// identifier / access-policy / credentials и `all` теперь выбирают и их; `risk:read` и `risk:write` не затронуты (среди них нет чтений и записей риска write).
// Проверка идёт на ФИКСИРОВАННОМ составе (шесть операций чтения идентификаторов + пять ролей прохода и QR-групп + восемь групп доступа + восемь расписаний и праздников + шесть заявок посетителей и чёрного списка + семь биометрических = 113; затем плюс семь операций записи идентификаторов = 120) и ЗАМОРОЖЕННОЙ
// редакции (базовые строки плюс шесть исходных дельт риска), поэтому семейства операций, добавленные позже, и правки реестра эти значения не ломают. Исторические проверки — operations-pins, operations-passage-qr-pins, operations-access-group-pins, operations-schedule-holiday-pins, operations-visitor-blacklist-pins, operations-bio-pins — не меняются.
import assert from 'node:assert/strict';
import test from 'node:test';
import { REGISTRY } from '../src/registry.ts';
import { SDK_OPERATIONS } from '../src/v2/inventory.ts';
import { REVISION, RISK_DELTAS } from '../src/kernel/revision.ts';
import { compilePolicy } from '../src/kernel/config.ts';
import { parseWithFlags } from './helpers/launch-file.ts';
import { CREDENTIALS, CATALOG_FLAG, runKernel, S1_ARGV } from './helpers/op-kit.ts';
import type { Registry, Revision, RevisionRow, Risk } from '../contracts/kernel.d.mts';

const IDENTIFIER_READS = Object.freeze(['GetAllStockIdentifiers', 'GetCardCodeFromUID', 'GetFreeStockIdentifier', 'GetIdentifierExtraData', 'GetPersonIdentifiers', 'GetUnique4bCardCode']);
const PASSAGE_QR = Object.freeze(['CreateAdvancedQRGroup', 'CreatePassageRole', 'DeleteAdvancedQRGroup', 'DeletePassageRole', 'SavePassageRole']);
const ACCESS_GROUPS = Object.freeze(['AddSubAccessGroup', 'CreateAccessGroup', 'CreateTempAccessGroup', 'CreateVehicleAccessGroup', 'CreateVehicleTempAccessGroup', 'DeleteAccessGroup', 'DeleteSubAccessGroup', 'SetInheritedAccessGroups']);
const SCHEDULE_HOLIDAYS = Object.freeze(['CreateAccessSchedule', 'DeleteHolidays', 'DeleteSchedule', 'DeleteScheduleDays', 'SaveSchedule', 'SetHolidays', 'SetScheduleDays', 'SetScheduleFix']);
const VISITOR_BLACKLIST = Object.freeze(['ActivateVisitorRequest', 'AddToBlackList', 'CloseAllActiveVisitorRequests', 'CloseVisitorRequest', 'RemoveFromBlackList', 'SaveVisitorRequest']);
const BIO_IDENTIFIERS = Object.freeze(['AddBioIdentifier', 'DeleteBioIdentifier', 'DeletePersonBioIdentifier', 'GetAllBioIdentifiers', 'GetMultipleBioIdentifiers', 'GetPersonBioIdentifiers', 'SaveBioIdentifier']);
const IDENTIFIER_WRITES = Object.freeze(['CreateStockIdentifier', 'DeleteIdentifier', 'DeleteStockIdentifier', 'GenerateAdvancedParsecQRCode', 'GenerateParsecQRCode', 'SetIdentifierExtraData', 'SetIdentifierPrivileges']);
const WRITES_SECURITY = Object.freeze(['CreateStockIdentifier', 'GenerateAdvancedParsecQRCode', 'GenerateParsecQRCode', 'SetIdentifierExtraData', 'SetIdentifierPrivileges']);
const WRITES_DESTRUCTIVE = Object.freeze(['DeleteIdentifier', 'DeleteStockIdentifier']);
const OLD_REVISION = '6658368447dca924796fc9be61afac42bb63abb80009a9da16c2eec7d385dfd3';
/** Пины ДО появления операций записи идентификаторов (113 операций остальных семейств) и ПОСЛЕ (плюс семь = 120), закреплены значениями из предпросмотра; число — размер исполнимого выбора. */
const PINS = Object.freeze({
  all: { before: ['cf000d5f58f5e9eaf920708099eb399bb340a5fdd03e8a230a984d4527fc2639', 40], after: ['50d4430d1cc7d610a552bc8702e3f0ae7c47b7c460732bd33542a6384a92d369', 47] },
  'risk:destructive': { before: ['83ce3e32b253f6c1ba6520af5a10ac58d23242894ee8f145ff2de34029b1e751', 9], after: ['1466e3eab9d3bff68af2e62149b9f223a708552d128d76aacb35cb1fcbb867dd', 11] },
  'risk:security': { before: ['f6de1f774220da5dfe36ebc9bf23e426c1ee4a7b830b27244983aba5ab403615', 11], after: ['4fec6b267095d88a05065274348e8b85b863a93e64566ec2a4e9b3402a67b3ad', 16] },
  'domain:identifier': { before: ['0f7554f7b93009862731698e58e289c7b98db01d403a57beb47a78de0275ed34', 11], after: ['f6e37c35d4e91b393071c2fc5f5256e71a947c82cea6486dc47a1c92fc6eb9a4', 18] },
  'data:identifier': { before: ['c4e656715e718d029546ba867bb7ed9f15dde32992c3cfaeafe75af647cd14f0', 5], after: ['958dcd3d6934824e7dd6c337831b4b1fba7bbe8cbe9fc1d86d72f932806fb507', 8] },
  'data:access-policy': { before: ['05166ed1328c35bd6d5d57ae57227113dede9612f8fd2a06d1041563b7bf712f', 14], after: ['cf0f9b7c47a1c0f76f7709a1e615e40d2929524e29e760535455eb3ab9d0fc3e', 16] },
  'data:credentials': { before: ['80d407d366fab8d185708e45c7e906932df2795bace4429cd8b66a8ceb22e98a', 0], after: ['481c947489ef843a45cc709deea3788c94f3b6968d6af6af94449184db904e75', 2] },
  'domain:identifier;risk:security': { before: ['80d407d366fab8d185708e45c7e906932df2795bace4429cd8b66a8ceb22e98a', 0], after: ['903293c2b89266034d3162642e2245cb3929b72d20e5ee6843542cd36d3c6bc0', 5] },
  'domain:identifier;risk:destructive': { before: ['f320703424f44656624987a5247c9885ab0a538d31c983a96b281a51e0ab3bd8', 2], after: ['564403cf22354fe032808e591318ec7548d64f2d18bac2101ddf95e33cde9620', 4] },
  'domain:identifier;risk:security;data:credentials': { before: ['80d407d366fab8d185708e45c7e906932df2795bace4429cd8b66a8ceb22e98a', 0], after: ['481c947489ef843a45cc709deea3788c94f3b6968d6af6af94449184db904e75', 2] },
  'domain:identifier;risk:security;data:access-policy': { before: ['80d407d366fab8d185708e45c7e906932df2795bace4429cd8b66a8ceb22e98a', 0], after: ['9c1634b116a683c9a30b2da16eeaf853b9e8abb9d0e39cc28a37cbb5021e6f99', 2] },
  'risk:security;data:credentials': { before: ['80d407d366fab8d185708e45c7e906932df2795bace4429cd8b66a8ceb22e98a', 0], after: ['481c947489ef843a45cc709deea3788c94f3b6968d6af6af94449184db904e75', 2] },
  'domain:identifier;risk:destructive;data:identifier': { before: ['80d407d366fab8d185708e45c7e906932df2795bace4429cd8b66a8ceb22e98a', 0], after: ['074f31df5b59fa1239d65a557a239e4cc3180a4b327786aab99ebe067d268f56', 2] },
} as const);
/** Правила, которых операции записи идентификаторов не касаются (среди них нет чтений и записей риска write; нет биометрии, расписаний, групп доступа, заявок, чёрного списка): выбор и хеш на составе до и после них совпадают. */
const UNCHANGED = Object.freeze({
  'risk:read': ['578f7b14c875139c7b9b1734ee7ad0d7f5901caf07456d17444ad60bfafb06dc', 9],
  'risk:write': ['97d692cd3e29aa89b5d2fadc85875e0eb14c037d72aa2adfa9e8bd75aa210e19', 11],
  'risk:hardware': ['80d407d366fab8d185708e45c7e906932df2795bace4429cd8b66a8ceb22e98a', 0],
  'domain:biometrics': ['818792af2cdd2242bb253cd1a94772f33f6a4dc5983fc39a2eb78aa6d8b27cbf', 7],
  'domain:schedule': ['94b8ab5357aa9711e09e3bbfd2e1f7e2610477549d3857b0f110a232a37854b8', 8],
  'domain:access-group': ['ee0bdae588949a880439bada8bac1e07f1e87489cdec028a1b818b4169c122e1', 8],
  'domain:visitor': ['c8cd39ee0bf860b3b28eda76a5342decf6b47739b929d437ae8714da3d3175ae', 4],
  'domain:blacklist': ['bac13313741aff634a4c354b2e5c9a27cf7e754b778df3ec82fc1c45897682f6', 2],
  'risk:read;data:access-policy': ['38f57da07587252876d92d5ca8180b96935d2917c4d3a9496db0698c45c40d25', 1],
  'risk:read;data:identifier': ['c4e656715e718d029546ba867bb7ed9f15dde32992c3cfaeafe75af647cd14f0', 5],
  'domain:identifier;risk:read': ['b3029788849946c58d66b31cf35bcc6bb01d62d73b705b6ba4413c2b5009a0de', 6],
  'domain:identifier;risk:write': ['e00a8c36332ec90fd88759263cca799172ae0353edaff1e6efafdc8a8cef6f24', 3],
  'data:personal': ['bac13313741aff634a4c354b2e5c9a27cf7e754b778df3ec82fc1c45897682f6', 2],
  'data:biometrics': ['818792af2cdd2242bb253cd1a94772f33f6a4dc5983fc39a2eb78aa6d8b27cbf', 7],
});

const strip = (registry: Registry, keep: readonly string[] = []) => Object.freeze(registry.map(({ operation, ...entry }) => (keep.includes(entry.name) && operation !== undefined ? Object.freeze({ ...entry, operation }) : Object.freeze(entry))));
const BEFORE_WRITES = [...IDENTIFIER_READS, ...PASSAGE_QR, ...ACCESS_GROUPS, ...SCHEDULE_HOLIDAYS, ...VISITOR_BLACKLIST, ...BIO_IDENTIFIERS];
const WITHOUT_WRITES = strip(REGISTRY, BEFORE_WRITES);
const WITH_WRITES = strip(REGISTRY, [...BEFORE_WRITES, ...IDENTIFIER_WRITES]);
const FROZEN_DELTAS: Readonly<Record<string, Risk>> = Object.freeze({ ActivateVisitorRequest: 'security', CloseVisitorRequest: 'security', CloseAllActiveVisitorRequests: 'security', CreateStockIdentifier: 'security', EventsUnsubscribe: 'destructive', EventsUnsubscribeUrl: 'destructive' });
const FROZEN_ROWS = new Map<string, RevisionRow>(SDK_OPERATIONS.map(({ name, domain, risk, data }) => [name, Object.freeze({ domain, risk: FROZEN_DELTAS[name] ?? risk, data: Object.freeze([data]) })]));
const FROZEN_REVISION: Revision = Object.freeze({ catalog: '2026.09', sha256: OLD_REVISION, rowFor: (name: string) => FROZEN_ROWS.get(name), names: () => [...FROZEN_ROWS.keys()] });
// `!`: предпросмотр с флагами всегда возвращает конфигурацию (режим не help)
const configOf = async (rule: string) => (await parseWithFlags([CATALOG_FLAG, '--preview', `--allow-rule=${rule}`])).config!;
const compileWith = async (rule: string, registry: Registry) => compilePolicy(await configOf(rule), registry, FROZEN_REVISION);
const serve = (rule: string, pin: string, registry: Registry) => runKernel({ argv: [...S1_ARGV, `--allow-rule=${rule}`, `--expect-selection=${pin}`], registry, revision: FROZEN_REVISION, messages: [], fixture: { replies: [] } });

test('метки семи операций записи идентификаторов в ТЕКУЩЕЙ редакции равны ожидаемым (область identifier; вид данных identifier / access-policy / credentials; риск security×5, destructive×2); дельта риска есть только у CreateStockIdentifier (write → security, §13.9) и уже в редакции — хеш редакции не меняется', () => {
  const expected = [['CreateStockIdentifier', 'security', 'identifier'], ['DeleteIdentifier', 'destructive', 'identifier'], ['DeleteStockIdentifier', 'destructive', 'identifier'], ['GenerateAdvancedParsecQRCode', 'security', 'credentials'],
    ['GenerateParsecQRCode', 'security', 'credentials'], ['SetIdentifierExtraData', 'security', 'access-policy'], ['SetIdentifierPrivileges', 'security', 'access-policy']];
  // `!`: имена операций есть и в текущей, и в замороженной редакции, а `CreateStockIdentifier` — в базовой таблице; иначе TypeError, как и раньше
  assert.deepEqual(IDENTIFIER_WRITES.map((name) => [name, REVISION.rowFor(name)!.risk, REVISION.rowFor(name)!.data[0]]), expected);
  for (const name of IDENTIFIER_WRITES) assert.equal(REVISION.rowFor(name)!.domain, 'identifier', name);
  assert.deepEqual(IDENTIFIER_WRITES.filter((name) => RISK_DELTAS[name] !== undefined), ['CreateStockIdentifier'], 'дельта редакции — только CreateStockIdentifier');
  assert.equal(SDK_OPERATIONS.find((row) => row.name === 'CreateStockIdentifier')!.risk, 'write', 'в базовой таблице CreateStockIdentifier — write; редакция меток повышает до security');
  for (const name of IDENTIFIER_WRITES) assert.equal(REVISION.rowFor(name)!.risk, FROZEN_ROWS.get(name)!.risk, `${name}: текущий риск = замороженный`);
});

test('переходы пина на ФИКСИРОВАННОМ составе (без операций записи идентификаторов → с ними, замороженная редакция): all 40→47, остальные правила — по таблице PINS; значения закреплены; старые пины не совпадают с новыми', async () => {
  for (const [rule, { before, after }] of Object.entries(PINS)) {
    const old = await compileWith(rule, WITHOUT_WRITES), now = await compileWith(rule, WITH_WRITES);
    assert.deepEqual([old.hash, old.selected.length], before, `${rule}: до операций записи идентификаторов`);
    assert.deepEqual([now.hash, now.selected.length], after, `${rule}: после операций записи идентификаторов`);
    assert.notEqual(old.hash, now.hash, rule);
    assert.ok(now.requiresPin, `${rule}: правило широкое — пин обязателен`);
  }
});

test('состав выбора: risk:security добавляет ровно пять операций записи идентификаторов, risk:destructive — DeleteIdentifier и DeleteStockIdentifier, domain:identifier и all — все семь, data:identifier — Create/DeleteStock/DeleteIdentifier, data:access-policy — SetIdentifierPrivileges и SetIdentifierExtraData, data:credentials — обе QR; множества выведены из таблицы меток, а не из кода операций', async () => {
  const added = async (rule: string) => {
    const before = (await compileWith(rule, WITHOUT_WRITES)).selected;
    const now = compilePolicy({ ...(await configOf(rule)), 'previous-selection': before }, WITH_WRITES, FROZEN_REVISION);
    assert.deepEqual(now.delta!.removed, [], `${rule}: ничего не убрано`);   // `!`: `previous-selection` задан — delta есть, иначе TypeError, как и раньше
    return now.delta!.added.slice().sort();
  };
  assert.deepEqual(await added('risk:security'), WRITES_SECURITY);
  assert.deepEqual(await added('risk:destructive'), WRITES_DESTRUCTIVE);
  assert.deepEqual(await added('domain:identifier'), IDENTIFIER_WRITES);
  assert.deepEqual(await added('all'), IDENTIFIER_WRITES);
  assert.deepEqual(await added('data:identifier'), ['CreateStockIdentifier', 'DeleteIdentifier', 'DeleteStockIdentifier']);
  assert.deepEqual(await added('data:access-policy'), ['SetIdentifierExtraData', 'SetIdentifierPrivileges']);
  assert.deepEqual(await added('data:credentials'), ['GenerateAdvancedParsecQRCode', 'GenerateParsecQRCode']);
  assert.deepEqual(await added('domain:identifier;risk:security'), WRITES_SECURITY);
  assert.deepEqual(await added('domain:identifier;risk:destructive;data:identifier'), WRITES_DESTRUCTIVE);
  assert.deepEqual(await added('risk:security;data:credentials'), ['GenerateAdvancedParsecQRCode', 'GenerateParsecQRCode']);
  assert.deepEqual(await added('domain:identifier;risk:security;data:access-policy'), ['SetIdentifierExtraData', 'SetIdentifierPrivileges']);
});

test('правила, которых операции записи идентификаторов не касаются (чтения и запись риска write, hardware, биометрия, расписания, группы доступа, заявки, чёрный список, чтения и записи риска write области identifier, виды personal и biometrics), пина не меняют: выбор и хеш на составе до и после операций записи идентификаторов совпадают, их имён в выборе нет', async () => {
  for (const [rule, [hash, count]] of Object.entries(UNCHANGED)) {
    const old = await compileWith(rule, WITHOUT_WRITES), now = await compileWith(rule, WITH_WRITES);
    assert.deepEqual([old.hash, old.selected.length], [hash, count], `${rule}: закреплённое значение`);
    assert.deepEqual([now.hash, now.selected.length], [hash, count], rule);
    assert.ok(now.selected.every((name) => !IDENTIFIER_WRITES.includes(name)), `${rule}: имён операций записи идентификаторов в выборе нет`);
  }
});

for (const rule of ['risk:security', 'risk:destructive', 'domain:identifier', 'data:credentials'] as const) {
  test(`запуск ${rule} (состав с операциями записи идентификаторов): пин, действовавший до их появления, отвергается — код 2, pin_mismatch без значений, ни одного соединения; пин из нового предпросмотра принимается`, async () => {
    const [oldPin] = PINS[rule].before;
    const refused = await serve(rule, oldPin, WITH_WRITES);
    assert.equal(refused.code, 2);
    assert.match(refused.stderr, /ключ expect-selection: хеш выбора не совпал/);
    assert.ok(!refused.stderr.includes(oldPin) && !refused.stderr.includes(CREDENTIALS.password), 'значения не отражаются');
    assert.equal(refused.stdout, '');
    assert.deepEqual([refused.counters.tcp, refused.counters.posts], [0, 0]);
    const fresh = (await compileWith(rule, WITH_WRITES)).hash;
    const accepted = await serve(rule, fresh, WITH_WRITES);
    assert.equal(accepted.code, 0, accepted.stderr);
    assert.equal(accepted.stderr.includes('хеш выбора не совпал'), false);
  });
}

test('явный выбор по имени пинов не требует и от остальных операций не зависит: каждое из семи имён выбирается отдельно (узкий выбор по имени); широкое правило risk:security тянет и операции выдачи реквизитов, поэтому пользователь видит их в added предпросмотра', async () => {
  for (const name of IDENTIFIER_WRITES) {
    const policy = compilePolicy(await configOf(`name:${name}`), WITH_WRITES, FROZEN_REVISION);
    assert.deepEqual(policy.selected.slice(), [name]);
    assert.equal(policy.requiresPin, false, `${name}: узкий выбор по имени пин не требует`);
  }
});
