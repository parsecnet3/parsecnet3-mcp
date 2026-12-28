// Биометрия: переходы пина итогового выбора широких правил после появления семи S1-операций — AddBioIdentifier и SaveBioIdentifier (risk write), DeleteBioIdentifier и
// DeletePersonBioIdentifier (risk destructive), GetPersonBioIdentifiers, GetAllBioIdentifiers, GetMultipleBioIdentifiers (risk read); область и вид данных — biometrics. Метки этих операций равны базовым строкам
// (хеш редакции не меняется), но `risk:read`, `risk:write`, `risk:destructive` и `all` теперь выбирают и их, а `domain:biometrics` / `data:biometrics` — первые правила, у которых выбор не пуст.
// Проверка идёт на ФИКСИРОВАННОМ составе (шесть операций чтения идентификаторов + пять операций ролей прохода и QR-групп + восемь операций групп доступа + восемь операций расписаний; затем плюс семь биометрических)
// и ЗАМОРОЖЕННОЙ редакции (базовые строки плюс шесть исходных дельт риска), поэтому операции, добавленные позже, и правки реестра эти значения не ломают. Пины прочих семейств проверяют их собственные тесты и здесь не меняются.
import assert from 'node:assert/strict';
import test from 'node:test';
import { REGISTRY } from '../src/registry.ts';
import { SDK_OPERATIONS } from '../src/v2/inventory.ts';
import { REVISION, RISK_DELTAS } from '../src/kernel/revision.ts';
import { compilePolicy } from '../src/kernel/config.ts';
import type { Registry, Revision, RevisionRow, Risk } from '../contracts/kernel.d.mts';
import { parseWithFlags } from './helpers/launch-file.ts';
import { CREDENTIALS, CATALOG_FLAG, runKernel, S1_ARGV } from './helpers/op-kit.ts';

const IDENTIFIER_READ_OPS = Object.freeze(['GetAllStockIdentifiers', 'GetCardCodeFromUID', 'GetFreeStockIdentifier', 'GetIdentifierExtraData', 'GetPersonIdentifiers', 'GetUnique4bCardCode']);
const PASSAGE_ROLE_OPS = Object.freeze(['CreateAdvancedQRGroup', 'CreatePassageRole', 'DeleteAdvancedQRGroup', 'DeletePassageRole', 'SavePassageRole']);
const ACCESS_GROUP_OPS = Object.freeze(['AddSubAccessGroup', 'CreateAccessGroup', 'CreateTempAccessGroup', 'CreateVehicleAccessGroup', 'CreateVehicleTempAccessGroup', 'DeleteAccessGroup', 'DeleteSubAccessGroup', 'SetInheritedAccessGroups']);
const SCHEDULE_OPS = Object.freeze(['CreateAccessSchedule', 'DeleteHolidays', 'DeleteSchedule', 'DeleteScheduleDays', 'SaveSchedule', 'SetHolidays', 'SetScheduleDays', 'SetScheduleFix']);
const BIO_OPS = Object.freeze(['AddBioIdentifier', 'DeleteBioIdentifier', 'DeletePersonBioIdentifier', 'GetAllBioIdentifiers', 'GetMultipleBioIdentifiers', 'GetPersonBioIdentifiers', 'SaveBioIdentifier']);
const OLD_REVISION = '6658368447dca924796fc9be61afac42bb63abb80009a9da16c2eec7d385dfd3';
/** Пины ДО добавления биометрических операций (базовый состав: идентификаторы + роли прохода + группы доступа + расписания) и ПОСЛЕ (плюс семь биометрических), закреплены значениями из предпросмотра; число — размер исполнимого выбора. */
const PINS = Object.freeze({
  all: { before: ['97e4d5656c21ceca2fca5fcbc29f0ab1f617e73eae7ed537143da92f4ee331a2', 27], after: ['ca79e4a0b2696c66686b727d9cada448bfa934aa4b1fe34b3c47dabd0ceef1b4', 34] },
  'risk:read': { before: ['b3029788849946c58d66b31cf35bcc6bb01d62d73b705b6ba4413c2b5009a0de', 6], after: ['578f7b14c875139c7b9b1734ee7ad0d7f5901caf07456d17444ad60bfafb06dc', 9] },
  'risk:write': { before: ['bf8d5bb6aa5d63d4739bf2965d67a3490dfa0272f0eaf267b3f666dea6ee784b', 8], after: ['b919e759b45e486475f61c5e0bf38389022ade1294ca621302cdf3e8c58a7151', 10] },
  'risk:destructive': { before: ['dd1c64484f1347e5062e8a4ba3682a499b258e242ffcb7685634cc68e15009dd', 7], after: ['83ce3e32b253f6c1ba6520af5a10ac58d23242894ee8f145ff2de34029b1e751', 9] },
  'domain:biometrics': { before: ['80d407d366fab8d185708e45c7e906932df2795bace4429cd8b66a8ceb22e98a', 0], after: ['818792af2cdd2242bb253cd1a94772f33f6a4dc5983fc39a2eb78aa6d8b27cbf', 7] },
  'data:biometrics': { before: ['80d407d366fab8d185708e45c7e906932df2795bace4429cd8b66a8ceb22e98a', 0], after: ['818792af2cdd2242bb253cd1a94772f33f6a4dc5983fc39a2eb78aa6d8b27cbf', 7] },
  'domain:biometrics;risk:read': { before: ['80d407d366fab8d185708e45c7e906932df2795bace4429cd8b66a8ceb22e98a', 0], after: ['4565a6d9848762319b68862aa538e4f97bf61eed0593b16be9386a32697e4e7e', 3] },
  'domain:biometrics;risk:write': { before: ['80d407d366fab8d185708e45c7e906932df2795bace4429cd8b66a8ceb22e98a', 0], after: ['67da0993e7968498f5af407e37c547ef0914e5e7333fc3a02101ed478ef889d4', 2] },
  'domain:biometrics;risk:destructive': { before: ['80d407d366fab8d185708e45c7e906932df2795bace4429cd8b66a8ceb22e98a', 0], after: ['739f6637280d0df01fbfc17f8eab4c3b861971f5d3d09db22dab62f04d410a1c', 2] },
  'domain:biometrics;risk:destructive;data:biometrics': { before: ['80d407d366fab8d185708e45c7e906932df2795bace4429cd8b66a8ceb22e98a', 0], after: ['739f6637280d0df01fbfc17f8eab4c3b861971f5d3d09db22dab62f04d410a1c', 2] },
} as const);
/** Правила, которых биометрические операции не касаются: security (у биометрических операций классы read, write, destructive), hardware, область расписаний, чтения access-policy. */
const UNCHANGED = ['risk:security', 'risk:hardware', 'domain:schedule', 'risk:read;data:access-policy', 'domain:identifier'];

const strip = (registry: Registry, keep: readonly string[] = []) => Object.freeze(registry.map(({ operation, ...entry }) => (keep.includes(entry.name) && operation !== undefined ? Object.freeze({ ...entry, operation }) : Object.freeze(entry))));
const WITHOUT_BIO = strip(REGISTRY, [...IDENTIFIER_READ_OPS, ...PASSAGE_ROLE_OPS, ...ACCESS_GROUP_OPS, ...SCHEDULE_OPS]);
const WITH_BIO = strip(REGISTRY, [...IDENTIFIER_READ_OPS, ...PASSAGE_ROLE_OPS, ...ACCESS_GROUP_OPS, ...SCHEDULE_OPS, ...BIO_OPS]);
const FROZEN_DELTAS: Readonly<Record<string, Risk>> = Object.freeze({ ActivateVisitorRequest: 'security', CloseVisitorRequest: 'security', CloseAllActiveVisitorRequests: 'security', CreateStockIdentifier: 'security', EventsUnsubscribe: 'destructive', EventsUnsubscribeUrl: 'destructive' });
const FROZEN_ROWS = new Map<string, RevisionRow>(SDK_OPERATIONS.map(({ name, domain, risk, data }) => [name, Object.freeze({ domain, risk: FROZEN_DELTAS[name] ?? risk, data: Object.freeze([data]) })]));
const FROZEN_REVISION: Revision = Object.freeze({ catalog: '2026.09', sha256: OLD_REVISION, rowFor: (name: string) => FROZEN_ROWS.get(name), names: () => [...FROZEN_ROWS.keys()] });
// `!`: предпросмотр с флагами всегда возвращает конфигурацию (режим не help)
const configOf = async (rule: string) => (await parseWithFlags([CATALOG_FLAG, '--preview', `--allow-rule=${rule}`])).config!;
const compileWith = async (rule: string, registry: Registry) => compilePolicy(await configOf(rule), registry, FROZEN_REVISION);
const serve = (rule: string, pin: string, registry: Registry) => runKernel({ argv: [...S1_ARGV, `--allow-rule=${rule}`, `--expect-selection=${pin}`], registry, revision: FROZEN_REVISION, messages: [], fixture: { replies: [] } });
const named = (names: readonly string[], risk: Risk) => SDK_OPERATIONS.filter((row) => names.includes(row.name) && row.risk === risk).map((row) => row.name).sort();

test('метки семи биометрических операций в ТЕКУЩЕЙ редакции равны базовым строкам (domain biometrics, data biometrics; risk write×2, destructive×2, read×3), дельт риска у них нет — хеш редакции биометрическими операциями не меняется', () => {
  // `!`: имена биометрических операций есть и в текущей, и в замороженной редакции; иначе TypeError, как и раньше
  assert.deepEqual(BIO_OPS.map((name) => [name, REVISION.rowFor(name)!.domain, REVISION.rowFor(name)!.risk, [...REVISION.rowFor(name)!.data]]), [
    ['AddBioIdentifier', 'biometrics', 'write', ['biometrics']], ['DeleteBioIdentifier', 'biometrics', 'destructive', ['biometrics']], ['DeletePersonBioIdentifier', 'biometrics', 'destructive', ['biometrics']],
    ['GetAllBioIdentifiers', 'biometrics', 'read', ['biometrics']], ['GetMultipleBioIdentifiers', 'biometrics', 'read', ['biometrics']], ['GetPersonBioIdentifiers', 'biometrics', 'read', ['biometrics']],
    ['SaveBioIdentifier', 'biometrics', 'write', ['biometrics']],
  ]);
  for (const name of BIO_OPS) assert.equal(RISK_DELTAS[name], undefined, `${name}: дельты риска нет — строка = базовая строка`);
  for (const name of BIO_OPS) assert.equal(REVISION.rowFor(name)!.risk, FROZEN_ROWS.get(name)!.risk, `${name}: текущий риск = замороженный`);
});

test('переходы пина на ФИКСИРОВАННОМ составе (без биометрии → с биометрией, замороженная редакция): all 27→34, остальные правила — по таблице PINS; значения закреплены; старые пины не совпадают с новыми', async () => {
  for (const [rule, { before, after }] of Object.entries(PINS)) {
    const old = await compileWith(rule, WITHOUT_BIO), now = await compileWith(rule, WITH_BIO);
    assert.deepEqual([old.hash, old.selected.length], before, `${rule}: до добавления биометрии`);
    assert.deepEqual([now.hash, now.selected.length], after, `${rule}: после добавления биометрии`);
    assert.notEqual(old.hash, now.hash, rule);
    assert.ok(now.requiresPin, `${rule}: правило широкое — пин обязателен`);
  }
});

test('состав выбора: risk:read добавляет ровно три биометрических чтения, risk:write — AddBioIdentifier и SaveBioIdentifier, risk:destructive — DeleteBioIdentifier и DeletePersonBioIdentifier, domain:biometrics, data:biometrics и all — все семь; множества выведены из таблицы меток, а не из кода операций', async () => {
  const added = async (rule: string) => {
    const before = (await compileWith(rule, WITHOUT_BIO)).selected;
    const now = compilePolicy({ ...(await configOf(rule)), 'previous-selection': before }, WITH_BIO, FROZEN_REVISION);
    assert.deepEqual(now.delta!.removed, [], `${rule}: ничего не убрано`);   // `!`: `previous-selection` задан — delta есть, иначе TypeError, как и раньше
    return now.delta!.added.slice().sort();
  };
  assert.deepEqual(await added('risk:read'), named(BIO_OPS, 'read'));
  assert.deepEqual(named(BIO_OPS, 'read'), ['GetAllBioIdentifiers', 'GetMultipleBioIdentifiers', 'GetPersonBioIdentifiers']);
  assert.deepEqual(await added('risk:write'), named(BIO_OPS, 'write'));
  assert.deepEqual(named(BIO_OPS, 'write'), ['AddBioIdentifier', 'SaveBioIdentifier']);
  assert.deepEqual(await added('risk:destructive'), named(BIO_OPS, 'destructive'));
  assert.deepEqual(named(BIO_OPS, 'destructive'), ['DeleteBioIdentifier', 'DeletePersonBioIdentifier']);
  assert.deepEqual(await added('all'), BIO_OPS);
  assert.deepEqual(await added('domain:biometrics'), BIO_OPS);
  assert.deepEqual(await added('data:biometrics'), BIO_OPS);
  assert.deepEqual(await added('domain:biometrics;risk:write'), ['AddBioIdentifier', 'SaveBioIdentifier']);
  assert.deepEqual(await added('domain:biometrics;risk:destructive;data:biometrics'), ['DeleteBioIdentifier', 'DeletePersonBioIdentifier']);
});

test('правила, которых биометрические операции не касаются (security, hardware, расписания, чтения access-policy, область identifier), пина не меняют: выбор и хеш на составе без биометрии и с биометрией совпадают, биометрических имён в выборе нет', async () => {
  for (const rule of UNCHANGED) {
    const old = await compileWith(rule, WITHOUT_BIO), now = await compileWith(rule, WITH_BIO);
    assert.deepEqual([now.hash, now.selected.length], [old.hash, old.selected.length], rule);
    assert.ok(now.selected.every((name) => !BIO_OPS.includes(name)), `${rule}: биометрических имён в выборе нет`);
  }
});

for (const rule of ['risk:read', 'risk:write', 'risk:destructive', 'domain:biometrics'] as const) {
  test(`запуск ${rule} (состав с биометрией): пин, действовавший до добавления биометрии, отвергается — код 2, pin_mismatch без значений, ни одного соединения; пин из нового предпросмотра принимается`, async () => {
    const [oldPin] = PINS[rule].before;
    const refused = await serve(rule, oldPin, WITH_BIO);
    assert.equal(refused.code, 2);
    assert.match(refused.stderr, /ключ expect-selection: хеш выбора не совпал/);
    assert.ok(!refused.stderr.includes(oldPin) && !refused.stderr.includes(CREDENTIALS.password), 'значения не отражаются');
    assert.equal(refused.stdout, '');
    assert.deepEqual([refused.counters.tcp, refused.counters.posts], [0, 0]);
    const fresh = (await compileWith(rule, WITH_BIO)).hash;
    const accepted = await serve(rule, fresh, WITH_BIO);
    assert.equal(accepted.code, 0, accepted.stderr);
    assert.equal(accepted.stderr.includes('хеш выбора не совпал'), false);
  });
}

test('явный выбор по имени пинов не требует и от биометрических операций не зависит: каждое из семи имён выбирается отдельно (узкий выбор по имени)', async () => {
  for (const name of BIO_OPS) {
    const policy = compilePolicy(await configOf(`name:${name}`), WITH_BIO, FROZEN_REVISION);
    assert.deepEqual(policy.selected.slice(), [name]);
    assert.equal(policy.requiresPin, false, `${name}: узкий выбор по имени пин не требует`);
  }
});
