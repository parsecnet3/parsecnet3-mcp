// Группы доступа: переходы пина итогового выбора широких правил после появления восьми S1-записей групп доступа — CreateAccessGroup, CreateTempAccessGroup, CreateVehicleAccessGroup,
// CreateVehicleTempAccessGroup (risk write), AddSubAccessGroup, SetInheritedAccessGroups (risk security), DeleteAccessGroup, DeleteSubAccessGroup (risk destructive). Метки этих операций равны базовым строкам (хеш редакции
// не меняется), но `risk:security` и `domain:access-group` — первые правила, которые выбирают ЗАПИСИ со сменой прав доступа, а `risk:write` и `risk:destructive` получают новые имена сверх ролей проходов и расширенных QR-групп:
// пин этих правил меняется. Проверка идёт на ФИКСИРОВАННОМ составе (шесть операций чтения идентификаторов + пять операций ролей проходов и QR-групп + восемь операций групп доступа) и ЗАМОРОЖЕННОЙ редакции (базовые строки плюс шесть исходных дельт
// риска), поэтому операции, добавленные позже, и правки реестра эти значения не ломают. Соседние проверки: operations-pins.test.ts (чтения идентификаторов) и operations-passage-qr-pins.test.ts (роли проходов и QR-группы) не меняются.
import assert from 'node:assert/strict';
import test from 'node:test';
import { REGISTRY } from '../src/registry.ts';
import { SDK_OPERATIONS } from '../src/v2/inventory.ts';
import { REVISION, RISK_DELTAS } from '../src/kernel/revision.ts';
import { compilePolicy } from '../src/kernel/config.ts';
import type { Registry, Revision, RevisionRow, Risk } from '../contracts/kernel.d.mts';
import { parseWithFlags } from './helpers/launch-file.ts';
import { CREDENTIALS, CATALOG_FLAG, runKernel, S1_ARGV } from './helpers/op-kit.ts';

const IDENTIFIER_READS = Object.freeze(['GetAllStockIdentifiers', 'GetCardCodeFromUID', 'GetFreeStockIdentifier', 'GetIdentifierExtraData', 'GetPersonIdentifiers', 'GetUnique4bCardCode']);
const PASSAGE_ROLES = Object.freeze(['CreateAdvancedQRGroup', 'CreatePassageRole', 'DeleteAdvancedQRGroup', 'DeletePassageRole', 'SavePassageRole']);
const ACCESS_GROUPS = Object.freeze(['AddSubAccessGroup', 'CreateAccessGroup', 'CreateTempAccessGroup', 'CreateVehicleAccessGroup', 'CreateVehicleTempAccessGroup', 'DeleteAccessGroup', 'DeleteSubAccessGroup', 'SetInheritedAccessGroups']);
const OLD_REVISION = '6658368447dca924796fc9be61afac42bb63abb80009a9da16c2eec7d385dfd3';
/** Пины ДО групп доступа (базовый состав: чтения идентификаторов + роли проходов) и ПОСЛЕ (плюс восемь операций групп доступа), закреплены значениями из предпросмотра; число — размер исполнимого выбора. */
const PINS = Object.freeze({
  all: { before: ['0f7554f7b93009862731698e58e289c7b98db01d403a57beb47a78de0275ed34', 11], after: ['f69a762296298e63123e41904ab07af49e7adc33df1191551c54bf2afab995fc', 19] },
  'risk:write': { before: ['e00a8c36332ec90fd88759263cca799172ae0353edaff1e6efafdc8a8cef6f24', 3], after: ['f3ac0ef777652e991c9d4166e181533629e1a1dd8330c022b8f3c2b18915724f', 7] },
  'risk:destructive': { before: ['f320703424f44656624987a5247c9885ab0a538d31c983a96b281a51e0ab3bd8', 2], after: ['8493c1d673af72adaca8b01091fa7ba98b501dd1ae61013bdfe86d42a2d3f355', 4] },
  'risk:security': { before: ['80d407d366fab8d185708e45c7e906932df2795bace4429cd8b66a8ceb22e98a', 0], after: ['917db99c3c461fb9ad2b284b7f08774208c4f2c543a9fba140217d33460bb2b0', 2] },
  'domain:access-group': { before: ['80d407d366fab8d185708e45c7e906932df2795bace4429cd8b66a8ceb22e98a', 0], after: ['ee0bdae588949a880439bada8bac1e07f1e87489cdec028a1b818b4169c122e1', 8] },
  'domain:access-group;risk:write;data:access-policy': { before: ['80d407d366fab8d185708e45c7e906932df2795bace4429cd8b66a8ceb22e98a', 0], after: ['eac3ef89ae12d8d379deaa8ff6387b0085b0563b7aa198597fc51e469027c59b', 4] },
  'domain:access-group;risk:security;data:access-policy': { before: ['80d407d366fab8d185708e45c7e906932df2795bace4429cd8b66a8ceb22e98a', 0], after: ['917db99c3c461fb9ad2b284b7f08774208c4f2c543a9fba140217d33460bb2b0', 2] },
  'domain:access-group;risk:destructive;data:access-policy': { before: ['80d407d366fab8d185708e45c7e906932df2795bace4429cd8b66a8ceb22e98a', 0], after: ['d6ca8336074acdae04d258eed7487cf258eec69f33ad3b3cfc9e45c489858268', 2] },
} as const);
const UNCHANGED = ['risk:read;data:access-policy', 'risk:hardware', 'domain:identifier;risk:write;data:access-policy'];

const strip = (registry: Registry, keep: readonly string[] = []) => Object.freeze(registry.map(({ operation, ...entry }) => (keep.includes(entry.name) && operation !== undefined ? Object.freeze({ ...entry, operation }) : Object.freeze(entry))));
const WITH_BASE = strip(REGISTRY, [...IDENTIFIER_READS, ...PASSAGE_ROLES]);
const WITH_GROUPS = strip(REGISTRY, [...IDENTIFIER_READS, ...PASSAGE_ROLES, ...ACCESS_GROUPS]);
const FROZEN_DELTAS: Readonly<Record<string, Risk>> = Object.freeze({ ActivateVisitorRequest: 'security', CloseVisitorRequest: 'security', CloseAllActiveVisitorRequests: 'security', CreateStockIdentifier: 'security', EventsUnsubscribe: 'destructive', EventsUnsubscribeUrl: 'destructive' });
const FROZEN_ROWS = new Map<string, RevisionRow>(SDK_OPERATIONS.map(({ name, domain, risk, data }) => [name, Object.freeze({ domain, risk: FROZEN_DELTAS[name] ?? risk, data: Object.freeze([data]) })]));
const FROZEN_REVISION: Revision = Object.freeze({ catalog: '2026.09', sha256: OLD_REVISION, rowFor: (name: string) => FROZEN_ROWS.get(name), names: () => [...FROZEN_ROWS.keys()] });
// `!`: предпросмотр с флагами всегда возвращает конфигурацию (режим не help)
const configOf = async (rule: string) => (await parseWithFlags([CATALOG_FLAG, '--preview', `--allow-rule=${rule}`])).config!;
const compileWith = async (rule: string, registry: Registry) => compilePolicy(await configOf(rule), registry, FROZEN_REVISION);
const serve = (rule: string, pin: string, registry: Registry) => runKernel({ argv: [...S1_ARGV, `--allow-rule=${rule}`, `--expect-selection=${pin}`], registry, revision: FROZEN_REVISION, messages: [], fixture: { replies: [] } });
const named = (names: readonly string[], risk: Risk) => SDK_OPERATIONS.filter((row) => names.includes(row.name) && row.risk === risk).map((row) => row.name).sort();
const EXPECTED_LABELS = [
  ['AddSubAccessGroup', 'security'], ['CreateAccessGroup', 'write'], ['CreateTempAccessGroup', 'write'], ['CreateVehicleAccessGroup', 'write'], ['CreateVehicleTempAccessGroup', 'write'],
  ['DeleteAccessGroup', 'destructive'], ['DeleteSubAccessGroup', 'destructive'], ['SetInheritedAccessGroups', 'security'],
];

test('метки восьми операций групп доступа в ТЕКУЩЕЙ редакции равны базовым строкам (domain access-group, data access-policy; риск write ×4, security ×2, destructive ×2), дельт риска у них нет — хеш редакции этими операциями не меняется', () => {
  // `!`: имена групп доступа есть и в текущей, и в замороженной редакции; иначе TypeError, как и раньше
  assert.deepEqual(ACCESS_GROUPS.map((name) => [name, REVISION.rowFor(name)!.domain, REVISION.rowFor(name)!.risk, [...REVISION.rowFor(name)!.data]]), EXPECTED_LABELS.map(([name, risk]) => [name, 'access-group', risk, ['access-policy']]));
  for (const name of ACCESS_GROUPS) assert.equal(RISK_DELTAS[name], undefined, `${name}: дельты риска нет — строка = базовая строка`);
  for (const name of ACCESS_GROUPS) assert.equal(REVISION.rowFor(name)!.risk, FROZEN_ROWS.get(name)!.risk, `${name}: текущий риск = замороженный`);
});

test('переходы пина на ФИКСИРОВАННОМ составе (базовый → + группы доступа, замороженная редакция): all 11→19, остальные правила — по таблице PINS; значения закреплены; старые пины не совпадают с новыми', async () => {
  for (const [rule, { before, after }] of Object.entries(PINS)) {
    const old = await compileWith(rule, WITH_BASE), now = await compileWith(rule, WITH_GROUPS);
    assert.deepEqual([old.hash, old.selected.length], before, `${rule}: до групп доступа`);
    assert.deepEqual([now.hash, now.selected.length], after, `${rule}: после групп доступа`);
    assert.notEqual(old.hash, now.hash, rule);
    assert.ok(now.requiresPin, `${rule}: правило широкое — пин обязателен`);
  }
});

test('состав выбора: risk:write добавляет ровно четыре Create*, risk:security — AddSubAccessGroup и SetInheritedAccessGroups, risk:destructive — DeleteAccessGroup и DeleteSubAccessGroup; domain:access-group — все восемь; множества выведены из таблицы меток, а не из кода операций', async () => {
  const added = async (rule: string) => {
    const before = (await compileWith(rule, WITH_BASE)).selected;
    const now = compilePolicy({ ...(await configOf(rule)), 'previous-selection': before }, WITH_GROUPS, FROZEN_REVISION);
    assert.deepEqual(now.delta!.removed, [], `${rule}: ничего не убрано`);   // `!`: `previous-selection` задан — delta есть, иначе TypeError, как и раньше
    return now.delta!.added.slice().sort();
  };
  assert.deepEqual(await added('risk:write'), named(ACCESS_GROUPS, 'write'));
  assert.deepEqual(named(ACCESS_GROUPS, 'write'), ['CreateAccessGroup', 'CreateTempAccessGroup', 'CreateVehicleAccessGroup', 'CreateVehicleTempAccessGroup']);
  assert.deepEqual(await added('risk:security'), named(ACCESS_GROUPS, 'security'));
  assert.deepEqual(named(ACCESS_GROUPS, 'security'), ['AddSubAccessGroup', 'SetInheritedAccessGroups']);
  assert.deepEqual(await added('risk:destructive'), named(ACCESS_GROUPS, 'destructive'));
  assert.deepEqual(named(ACCESS_GROUPS, 'destructive'), ['DeleteAccessGroup', 'DeleteSubAccessGroup']);
  assert.deepEqual(await added('all'), ACCESS_GROUPS);
  assert.deepEqual(await added('domain:access-group'), ACCESS_GROUPS);
  assert.deepEqual(await added('domain:access-group;risk:write;data:access-policy'), named(ACCESS_GROUPS, 'write'));
  assert.deepEqual(await added('domain:access-group;risk:security;data:access-policy'), named(ACCESS_GROUPS, 'security'));
  assert.deepEqual(await added('domain:access-group;risk:destructive;data:access-policy'), named(ACCESS_GROUPS, 'destructive'));
});

test('правила, которых группы доступа не касаются (чтения access-policy, hardware, запись области identifier), пина не меняют: выбор и хеш на базовом составе и на составе с группами доступа совпадают, имён групп доступа в выборе нет', async () => {
  for (const rule of UNCHANGED) {
    const old = await compileWith(rule, WITH_BASE), now = await compileWith(rule, WITH_GROUPS);
    assert.deepEqual([now.hash, now.selected.length], [old.hash, old.selected.length], rule);
    assert.ok(now.selected.every((name) => !ACCESS_GROUPS.includes(name)), `${rule}: имён групп доступа в выборе нет`);
  }
});

for (const rule of ['risk:write', 'risk:destructive', 'risk:security'] as const) {
  test(`запуск ${rule} (состав с группами доступа): пин, действовавший до групп доступа, отвергается — код 2, pin_mismatch без значений, ни одного соединения; пин из нового предпросмотра принимается`, async () => {
    const [oldPin] = PINS[rule].before;
    const refused = await serve(rule, oldPin, WITH_GROUPS);
    assert.equal(refused.code, 2);
    assert.match(refused.stderr, /ключ expect-selection: хеш выбора не совпал/);
    assert.ok(!refused.stderr.includes(oldPin) && !refused.stderr.includes(CREDENTIALS.password), 'значения не отражаются');
    assert.equal(refused.stdout, '');
    assert.deepEqual([refused.counters.tcp, refused.counters.posts], [0, 0]);
    const fresh = (await compileWith(rule, WITH_GROUPS)).hash;
    const accepted = await serve(rule, fresh, WITH_GROUPS);
    assert.equal(accepted.code, 0, accepted.stderr);
    assert.equal(accepted.stderr.includes('хеш выбора не совпал'), false);
  });
}

test('явный выбор по имени пинов не требует и от групп доступа не зависит: каждое из восьми имён выбирается отдельно (узкий выбор по имени)', async () => {
  for (const name of ACCESS_GROUPS) {
    const policy = compilePolicy(await configOf(`name:${name}`), WITH_GROUPS, FROZEN_REVISION);
    assert.deepEqual(policy.selected.slice(), [name]);
    assert.equal(policy.requiresPin, false, `${name}: узкий выбор по имени пин не требует`);
  }
});
