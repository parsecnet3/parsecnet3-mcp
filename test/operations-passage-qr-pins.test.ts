// Записи ролей прохода и групп QR: переходы пина итогового выбора широких правил после появления пяти S1-записей — CreatePassageRole, SavePassageRole, CreateAdvancedQRGroup (risk write) и
// DeletePassageRole, DeleteAdvancedQRGroup (risk destructive). Метки этих записей равны базовым строкам (хеш редакции не меняется), но `risk:write` и `risk:destructive` — первые правила, которые
// выбирают ЗАПИСИ: их пин меняется. Проверка идёт на ФИКСИРОВАННОМ составе (шесть чтений идентификаторов + пять записей) и ЗАМОРОЖЕННОЙ редакции (базовые строки плюс шесть
// исходных дельт риска), поэтому операции, добавленные позже, и правки реестра эти значения не ломают. Проверка состава только из чтений идентификаторов — operations-pins.test.ts (не меняется).
import assert from 'node:assert/strict';
import test from 'node:test';
import type { Registry, Revision, RevisionRow, Risk } from '../contracts/kernel.d.mts';
import { REGISTRY } from '../src/registry.ts';
import { SDK_OPERATIONS } from '../src/v2/inventory.ts';
import { REVISION, RISK_DELTAS } from '../src/kernel/revision.ts';
import { compilePolicy } from '../src/kernel/config.ts';
import { parseWithFlags } from './helpers/launch-file.ts';
import { CREDENTIALS, CATALOG_FLAG, runKernel, S1_ARGV } from './helpers/op-kit.ts';

const IDENTIFIER_READS = Object.freeze(['GetAllStockIdentifiers', 'GetCardCodeFromUID', 'GetFreeStockIdentifier', 'GetIdentifierExtraData', 'GetPersonIdentifiers', 'GetUnique4bCardCode']);
const PASSAGE_QR_WRITES = Object.freeze(['CreateAdvancedQRGroup', 'CreatePassageRole', 'DeleteAdvancedQRGroup', 'DeletePassageRole', 'SavePassageRole']);
const OLD_REVISION = '6658368447dca924796fc9be61afac42bb63abb80009a9da16c2eec7d385dfd3';
/** Пины ДО добавления записей (состав: шесть чтений) и ПОСЛЕ (плюс пять записей), закреплены значениями из предпросмотра; число — размер исполнимого выбора. */
/** Пин и размер выбора до и после добавления записей. */
type PinRow = { readonly before: readonly [hash: string, size: number]; readonly after: readonly [hash: string, size: number] };
const PINS: Readonly<Record<string, PinRow>> = Object.freeze({
  all: { before: ['b3029788849946c58d66b31cf35bcc6bb01d62d73b705b6ba4413c2b5009a0de', 6], after: ['0f7554f7b93009862731698e58e289c7b98db01d403a57beb47a78de0275ed34', 11] },
  'risk:write': { before: ['80d407d366fab8d185708e45c7e906932df2795bace4429cd8b66a8ceb22e98a', 0], after: ['e00a8c36332ec90fd88759263cca799172ae0353edaff1e6efafdc8a8cef6f24', 3] },
  'risk:destructive': { before: ['80d407d366fab8d185708e45c7e906932df2795bace4429cd8b66a8ceb22e98a', 0], after: ['f320703424f44656624987a5247c9885ab0a538d31c983a96b281a51e0ab3bd8', 2] },
  'domain:identifier;risk:write;data:access-policy': { before: ['80d407d366fab8d185708e45c7e906932df2795bace4429cd8b66a8ceb22e98a', 0], after: ['e00a8c36332ec90fd88759263cca799172ae0353edaff1e6efafdc8a8cef6f24', 3] },
  'domain:identifier;risk:destructive;data:access-policy': { before: ['80d407d366fab8d185708e45c7e906932df2795bace4429cd8b66a8ceb22e98a', 0], after: ['f320703424f44656624987a5247c9885ab0a538d31c983a96b281a51e0ab3bd8', 2] },
});
const UNCHANGED = ['risk:read;data:access-policy', 'risk:security', 'risk:hardware'];

const strip = (registry: Registry, keep: readonly string[] = []) => Object.freeze(registry.map(({ operation, ...entry }) => (keep.includes(entry.name) && operation !== undefined ? Object.freeze({ ...entry, operation }) : Object.freeze(entry))));
const WITH_READS = strip(REGISTRY, IDENTIFIER_READS);
const WITH_READS_AND_WRITES = strip(REGISTRY, [...IDENTIFIER_READS, ...PASSAGE_QR_WRITES]);
const FROZEN_DELTAS: Readonly<Record<string, Risk>> = Object.freeze({ ActivateVisitorRequest: 'security', CloseVisitorRequest: 'security', CloseAllActiveVisitorRequests: 'security', CreateStockIdentifier: 'security', EventsUnsubscribe: 'destructive', EventsUnsubscribeUrl: 'destructive' });
const FROZEN_ROWS = new Map(SDK_OPERATIONS.map(({ name, domain, risk, data }): [string, RevisionRow] => [name, Object.freeze({ domain, risk: FROZEN_DELTAS[name] ?? risk, data: Object.freeze([data]) })]));
const FROZEN_REVISION = Object.freeze({ catalog: '2026.09', sha256: OLD_REVISION, rowFor: (name: string) => FROZEN_ROWS.get(name), names: () => [...FROZEN_ROWS.keys()] } satisfies Revision);
const configOf = async (rule: string) => (await parseWithFlags([CATALOG_FLAG, '--preview', `--allow-rule=${rule}`])).config!;   // `!`: набор флагов корректен — parseWithFlags отдаёт настройки
const compileWith = async (rule: string, registry: Registry) => compilePolicy(await configOf(rule), registry, FROZEN_REVISION);
const serve = (rule: string, pin: string, registry: Registry) => runKernel({ argv: [...S1_ARGV, `--allow-rule=${rule}`, `--expect-selection=${pin}`], registry, revision: FROZEN_REVISION, messages: [], fixture: { replies: [] } });
const named = (names: readonly string[], risk: string) => SDK_OPERATIONS.filter((row) => names.includes(row.name) && row.risk === risk).map((row) => row.name).sort();

test('метки пяти операций записи в ТЕКУЩЕЙ редакции равны базовым строкам (domain identifier, data access-policy, risk write/destructive), дельт риска у них нет — хеш редакции этими операциями не меняется', () => {
  assert.deepEqual(PASSAGE_QR_WRITES.map((name) => [name, REVISION.rowFor(name)!.domain, REVISION.rowFor(name)!.risk, [...REVISION.rowFor(name)!.data]]), [
    ['CreateAdvancedQRGroup', 'identifier', 'write', ['access-policy']], ['CreatePassageRole', 'identifier', 'write', ['access-policy']],
    ['DeleteAdvancedQRGroup', 'identifier', 'destructive', ['access-policy']], ['DeletePassageRole', 'identifier', 'destructive', ['access-policy']], ['SavePassageRole', 'identifier', 'write', ['access-policy']],
  ]);
  for (const name of PASSAGE_QR_WRITES) assert.equal(RISK_DELTAS[name], undefined, `${name}: дельты риска нет — строка = базовая строка`);
  for (const name of PASSAGE_QR_WRITES) assert.equal(REVISION.rowFor(name)!.risk, FROZEN_ROWS.get(name)!.risk, `${name}: текущий риск = замороженный`);   // `!`: имена пяти записей есть и в текущей, и в замороженной редакции
});

test('переходы пина на ФИКСИРОВАННОМ составе (чтения → чтения + записи, замороженная редакция): all 6→11, остальные правила — по таблице PINS; значения закреплены; старые пины не совпадают с новыми', async () => {
  for (const [rule, { before, after }] of Object.entries(PINS)) {
    const old = await compileWith(rule, WITH_READS), now = await compileWith(rule, WITH_READS_AND_WRITES);
    assert.deepEqual([old.hash, old.selected.length], before, `${rule}: до добавления записей`);
    assert.deepEqual([now.hash, now.selected.length], after, `${rule}: после добавления записей`);
    assert.notEqual(old.hash, now.hash, rule);
    assert.ok(now.requiresPin, `${rule}: правило широкое — пин обязателен`);
  }
});

test('состав выбора: risk:write добавляет ровно CreateAdvancedQRGroup, CreatePassageRole, SavePassageRole, risk:destructive — DeleteAdvancedQRGroup, DeletePassageRole; множества выведены из таблицы меток, а не из кода операций', async () => {
  const added = async (rule: string) => {
    const before = (await compileWith(rule, WITH_READS)).selected;
    const now = compilePolicy({ ...(await configOf(rule)), 'previous-selection': before }, WITH_READS_AND_WRITES, FROZEN_REVISION);
    assert.deepEqual(now.delta!.removed, [], `${rule}: ничего не убрано`);   // `!`: previous-selection задан — дельта посчитана
    return now.delta!.added.slice().sort();
  };
  assert.deepEqual(await added('risk:write'), named(PASSAGE_QR_WRITES, 'write'));
  assert.deepEqual(named(PASSAGE_QR_WRITES, 'write'), ['CreateAdvancedQRGroup', 'CreatePassageRole', 'SavePassageRole']);
  assert.deepEqual(await added('risk:destructive'), named(PASSAGE_QR_WRITES, 'destructive'));
  assert.deepEqual(named(PASSAGE_QR_WRITES, 'destructive'), ['DeleteAdvancedQRGroup', 'DeletePassageRole']);
  assert.deepEqual(await added('all'), PASSAGE_QR_WRITES);
  assert.deepEqual(await added('domain:identifier;risk:write;data:access-policy'), named(PASSAGE_QR_WRITES, 'write'));
  assert.deepEqual(await added('domain:identifier;risk:destructive;data:access-policy'), named(PASSAGE_QR_WRITES, 'destructive'));
});

test('правила, которых пять записей не касаются (чтения access-policy, security, hardware), пина не меняют: выбор и хеш на составе только чтений и чтений с записями совпадают', async () => {
  for (const rule of UNCHANGED) {
    const old = await compileWith(rule, WITH_READS), now = await compileWith(rule, WITH_READS_AND_WRITES);
    assert.deepEqual([now.hash, now.selected.length], [old.hash, old.selected.length], rule);
    assert.ok(now.selected.every((name) => !PASSAGE_QR_WRITES.includes(name)), `${rule}: имён пяти записей в выборе нет`);
  }
});

for (const rule of ['risk:write', 'risk:destructive']) {
  test(`запуск ${rule} (состав чтений с записями): пин, действовавший до добавления записей, отвергается — код 2, pin_mismatch без значений, ни одного соединения; пин из нового предпросмотра принимается`, async () => {
    const [oldPin] = PINS[rule]!.before;   // `!`: правило взято из таблицы PINS
    const refused = await serve(rule, oldPin, WITH_READS_AND_WRITES);
    assert.equal(refused.code, 2);
    assert.match(refused.stderr, /ключ expect-selection: хеш выбора не совпал/);
    assert.ok(!refused.stderr.includes(oldPin) && !refused.stderr.includes(CREDENTIALS.password), 'значения не отражаются');
    assert.equal(refused.stdout, '');
    assert.deepEqual([refused.counters.tcp, refused.counters.posts], [0, 0]);
    const fresh = (await compileWith(rule, WITH_READS_AND_WRITES)).hash;
    const accepted = await serve(rule, fresh, WITH_READS_AND_WRITES);
    assert.equal(accepted.code, 0, accepted.stderr);
    assert.equal(accepted.stderr.includes('хеш выбора не совпал'), false);
  });
}

test('явный выбор по имени пинов не требует и от пяти записей не зависит: каждое из пяти имён выбирается отдельно (узкий выбор по имени)', async () => {
  for (const name of PASSAGE_QR_WRITES) {
    const policy = compilePolicy(await configOf(`name:${name}`), WITH_READS_AND_WRITES, FROZEN_REVISION);
    assert.deepEqual(policy.selected.slice(), [name]);
    assert.equal(policy.requiresPin, false, `${name}: узкий выбор по имени пин не требует`);
  }
});
