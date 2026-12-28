// Чёрный список и заявки бюро пропусков: переходы пина итогового выбора широких правил после появления шести S1-записей — SaveVisitorRequest (risk write) и пяти операций
// risk security, эффект security_write (AddToBlackList, RemoveFromBlackList, ActivateVisitorRequest, CloseVisitorRequest, CloseAllActiveVisitorRequests). Метки этих шести равны строкам редакции: у чёрного списка и
// SaveVisitorRequest — базовым строкам, у трёх операций заявок — строкам редакции с дельтами §13.9 (они уже входят в хеш редакции), поэтому хеш редакции добавлением этих операций не меняется. Проверка идёт на ФИКСИРОВАННОМ
// составе (шесть чтений идентификаторов + пять операций QR-групп и ролей прохода + восемь операций групп доступа + восемь операций расписаний + шесть операций посетителей) и ЗАМОРОЖЕННОЙ редакции (базовые строки плюс шесть исходных дельт риска), поэтому
// операции, добавленные позже, и правки реестра эти значения не ломают. Тест эффективного выбора (preview) — отдельно для risk:write и risk:security на ШТАТНОМ реестре.
// Исторические проверки предыдущих составов — operations-pins.test.ts и соседние *-pins.test.ts; не меняются.
import assert from 'node:assert/strict';
import test from 'node:test';
import type { Registry, Revision, Risk } from '../contracts/kernel.d.mts';
import { REGISTRY } from '../src/registry.ts';
import { SDK_OPERATIONS } from '../src/v2/inventory.ts';
import { REVISION, RISK_DELTAS } from '../src/kernel/revision.ts';
import { compilePolicy } from '../src/kernel/config.ts';
import { parseWithFlags } from './helpers/launch-file.ts';
import { CREDENTIALS, CATALOG_FLAG, runKernel, S1_ARGV } from './helpers/op-kit.ts';

const IDENTIFIER_READS = Object.freeze(['GetAllStockIdentifiers', 'GetCardCodeFromUID', 'GetFreeStockIdentifier', 'GetIdentifierExtraData', 'GetPersonIdentifiers', 'GetUnique4bCardCode']);
const PASSAGE_QR_OPS = Object.freeze(['CreateAdvancedQRGroup', 'CreatePassageRole', 'DeleteAdvancedQRGroup', 'DeletePassageRole', 'SavePassageRole']);
const ACCESS_GROUP_OPS = Object.freeze(['AddSubAccessGroup', 'CreateAccessGroup', 'CreateTempAccessGroup', 'CreateVehicleAccessGroup', 'CreateVehicleTempAccessGroup', 'DeleteAccessGroup', 'DeleteSubAccessGroup', 'SetInheritedAccessGroups']);
const SCHEDULE_OPS = Object.freeze(['CreateAccessSchedule', 'DeleteHolidays', 'DeleteSchedule', 'DeleteScheduleDays', 'SaveSchedule', 'SetHolidays', 'SetScheduleDays', 'SetScheduleFix']);
const VISITOR_OPS = Object.freeze(['ActivateVisitorRequest', 'AddToBlackList', 'CloseAllActiveVisitorRequests', 'CloseVisitorRequest', 'RemoveFromBlackList', 'SaveVisitorRequest']);
const VISITOR_SECURITY = Object.freeze(['ActivateVisitorRequest', 'AddToBlackList', 'CloseAllActiveVisitorRequests', 'CloseVisitorRequest', 'RemoveFromBlackList']);
const OLD_REVISION = '6658368447dca924796fc9be61afac42bb63abb80009a9da16c2eec7d385dfd3';
/** Пины ДО добавления шести операций посетителей (состав BEFORE_SET) и ПОСЛЕ (AFTER_SET), закреплены значениями из предпросмотра; число — размер исполнимого выбора. */
const PINS = Object.freeze({
  all: { before: ['97e4d5656c21ceca2fca5fcbc29f0ab1f617e73eae7ed537143da92f4ee331a2', 27], after: ['565a7dd16c621de82e490c8ec432230e93803be4035e7a432f01e182c4dc5621', 33] },
  'risk:write': { before: ['bf8d5bb6aa5d63d4739bf2965d67a3490dfa0272f0eaf267b3f666dea6ee784b', 8], after: ['77ccdcf1c540e38263b00ae134c47e330cb4c67f9329c876f16c54f1efd5e289', 9] },
  'risk:security': { before: ['e5a9bc847f8b3692e63a5825c8bf4aec2e507ac553af94645eb171c77f50f6f4', 6], after: ['f6de1f774220da5dfe36ebc9bf23e426c1ee4a7b830b27244983aba5ab403615', 11] },
  'domain:visitor': { before: ['80d407d366fab8d185708e45c7e906932df2795bace4429cd8b66a8ceb22e98a', 0], after: ['c8cd39ee0bf860b3b28eda76a5342decf6b47739b929d437ae8714da3d3175ae', 4] },
  'domain:blacklist': { before: ['80d407d366fab8d185708e45c7e906932df2795bace4429cd8b66a8ceb22e98a', 0], after: ['bac13313741aff634a4c354b2e5c9a27cf7e754b778df3ec82fc1c45897682f6', 2] },
  'data:visitor-request': { before: ['80d407d366fab8d185708e45c7e906932df2795bace4429cd8b66a8ceb22e98a', 0], after: ['c8cd39ee0bf860b3b28eda76a5342decf6b47739b929d437ae8714da3d3175ae', 4] },
  'data:personal': { before: ['80d407d366fab8d185708e45c7e906932df2795bace4429cd8b66a8ceb22e98a', 0], after: ['bac13313741aff634a4c354b2e5c9a27cf7e754b778df3ec82fc1c45897682f6', 2] },
  'domain:visitor;risk:write': { before: ['80d407d366fab8d185708e45c7e906932df2795bace4429cd8b66a8ceb22e98a', 0], after: ['cbc624fb571ff04d69cefba1b91310c21867ded38583ae7f022ac962d0a9d924', 1] },
  'domain:visitor;risk:security': { before: ['80d407d366fab8d185708e45c7e906932df2795bace4429cd8b66a8ceb22e98a', 0], after: ['a08e33a691653f0b5ae0e05862c255e1da2221fbb896dc842ccb127161b2814c', 3] },
  'domain:visitor;risk:write;data:visitor-request': { before: ['80d407d366fab8d185708e45c7e906932df2795bace4429cd8b66a8ceb22e98a', 0], after: ['cbc624fb571ff04d69cefba1b91310c21867ded38583ae7f022ac962d0a9d924', 1] },
  'domain:visitor;risk:security;data:visitor-request': { before: ['80d407d366fab8d185708e45c7e906932df2795bace4429cd8b66a8ceb22e98a', 0], after: ['a08e33a691653f0b5ae0e05862c255e1da2221fbb896dc842ccb127161b2814c', 3] },
  'domain:blacklist;risk:security;data:personal': { before: ['80d407d366fab8d185708e45c7e906932df2795bace4429cd8b66a8ceb22e98a', 0], after: ['bac13313741aff634a4c354b2e5c9a27cf7e754b778df3ec82fc1c45897682f6', 2] },
} as const);
/** Правила, которых шесть операций посетителей не касаются: destructive (разрушающих среди них нет), чтения, hardware. Выбор и хеш на составе до и после совпадают. */
const UNCHANGED = Object.freeze({
  'risk:destructive': ['dd1c64484f1347e5062e8a4ba3682a499b258e242ffcb7685634cc68e15009dd', 7],
  'domain:visitor;risk:read': ['80d407d366fab8d185708e45c7e906932df2795bace4429cd8b66a8ceb22e98a', 0],
  'domain:blacklist;risk:read': ['80d407d366fab8d185708e45c7e906932df2795bace4429cd8b66a8ceb22e98a', 0],
  'risk:read;data:personal': ['80d407d366fab8d185708e45c7e906932df2795bace4429cd8b66a8ceb22e98a', 0],
  'risk:read;data:visitor-request': ['80d407d366fab8d185708e45c7e906932df2795bace4429cd8b66a8ceb22e98a', 0],
  'risk:hardware': ['80d407d366fab8d185708e45c7e906932df2795bace4429cd8b66a8ceb22e98a', 0],
} as const);

const strip = (registry: Registry, keep: readonly string[] = []) => Object.freeze(registry.map(({ operation, ...entry }) => (keep.includes(entry.name) && operation !== undefined ? Object.freeze({ ...entry, operation }) : Object.freeze(entry))));
const BEFORE_SET = strip(REGISTRY, [...IDENTIFIER_READS, ...PASSAGE_QR_OPS, ...ACCESS_GROUP_OPS, ...SCHEDULE_OPS]);
const AFTER_SET = strip(REGISTRY, [...IDENTIFIER_READS, ...PASSAGE_QR_OPS, ...ACCESS_GROUP_OPS, ...SCHEDULE_OPS, ...VISITOR_OPS]);
const FROZEN_DELTAS: Readonly<Record<string, Risk>> = Object.freeze({ ActivateVisitorRequest: 'security', CloseVisitorRequest: 'security', CloseAllActiveVisitorRequests: 'security', CreateStockIdentifier: 'security', EventsUnsubscribe: 'destructive', EventsUnsubscribeUrl: 'destructive' });
const FROZEN_ROWS = new Map(SDK_OPERATIONS.map(({ name, domain, risk, data }) => [name, Object.freeze({ domain, risk: FROZEN_DELTAS[name] ?? risk, data: Object.freeze([data]) })]));
const FROZEN_REVISION: Revision = Object.freeze({ catalog: '2026.09', sha256: OLD_REVISION, rowFor: (name: string) => FROZEN_ROWS.get(name), names: () => [...FROZEN_ROWS.keys()] });
// `!`: предпросмотр с верными флагами даёт конфигурацию; иначе compilePolicy упал бы с TypeError, как и раньше.
const configOf = async (rule: string) => (await parseWithFlags([CATALOG_FLAG, '--preview', `--allow-rule=${rule}`])).config!;
const compileWith = async (rule: string, registry: Registry) => compilePolicy(await configOf(rule), registry, FROZEN_REVISION);
const serve = (rule: string, pin: string, registry: Registry) => runKernel({ argv: [...S1_ARGV, `--allow-rule=${rule}`, `--expect-selection=${pin}`], registry, revision: FROZEN_REVISION, messages: [], fixture: { replies: [] } });

// `!`: строка редакции и замороженная строка есть у каждого имени операций; иначе TypeError, как и раньше.
// Предпросмотр читается по форме строк: `Preview`.
type Preview = { rows: { name: string; state: string }[]; selected: string[] };
test('метки шести операций посетителей и хеш редакции: у AddToBlackList, RemoveFromBlackList (security) и SaveVisitorRequest (write) строка = базовая строка без дельты; у ActivateVisitorRequest, CloseVisitorRequest, CloseAllActiveVisitorRequests дельта security (§13.9) уже в редакции — добавление операций правки revision.ts и новых пересчётов хеша редакции не требует', () => {
  const expected = [['ActivateVisitorRequest', 'visitor', 'security', 'visitor-request'], ['AddToBlackList', 'blacklist', 'security', 'personal'], ['CloseAllActiveVisitorRequests', 'visitor', 'security', 'visitor-request'],
    ['CloseVisitorRequest', 'visitor', 'security', 'visitor-request'], ['RemoveFromBlackList', 'blacklist', 'security', 'personal'], ['SaveVisitorRequest', 'visitor', 'write', 'visitor-request']];
  assert.deepEqual(VISITOR_OPS.map((name) => [name, REVISION.rowFor(name)!.domain, REVISION.rowFor(name)!.risk, [...REVISION.rowFor(name)!.data]]), expected.map(([name, domain, risk, data]) => [name, domain, risk, [data]]));
  assert.deepEqual(VISITOR_OPS.filter((name) => RISK_DELTAS[name] !== undefined), ['ActivateVisitorRequest', 'CloseAllActiveVisitorRequests', 'CloseVisitorRequest'], 'дельты редакции — только три операции заявок');
  for (const name of ['AddToBlackList', 'RemoveFromBlackList', 'SaveVisitorRequest']) assert.equal(RISK_DELTAS[name], undefined, `${name}: дельты риска нет`);
  assert.deepEqual(SDK_OPERATIONS.filter((row) => ['AddToBlackList', 'RemoveFromBlackList'].includes(row.name)).map((row) => row.risk), ['security', 'security'], 'базовая таблица уже называет чёрный список security — дельта не нужна');
  for (const name of VISITOR_OPS) assert.equal(REVISION.rowFor(name)!.risk, FROZEN_ROWS.get(name)!.risk, `${name}: текущий риск = замороженный`);
});

test('переходы пина на ФИКСИРОВАННОМ составе (BEFORE_SET → AFTER_SET, замороженная редакция): all 27→33, остальные правила — по таблице PINS; значения закреплены; старые пины не совпадают с новыми', async () => {
  for (const [rule, { before, after }] of Object.entries(PINS)) {
    const old = await compileWith(rule, BEFORE_SET), now = await compileWith(rule, AFTER_SET);
    assert.deepEqual([old.hash, old.selected.length], before, `${rule}: до добавления операций посетителей`);
    assert.deepEqual([now.hash, now.selected.length], after, `${rule}: после добавления операций посетителей`);
    assert.notEqual(old.hash, now.hash, rule);
    assert.ok(now.requiresPin, `${rule}: правило широкое — пин обязателен`);
  }
});

test('состав выбора на фиксированной базе: risk:write добавляет ровно SaveVisitorRequest, risk:security — пять операций (AddToBlackList, RemoveFromBlackList, ActivateVisitorRequest, CloseVisitorRequest, CloseAllActiveVisitorRequests); контракт, ничего не убрано; множества выведены из таблицы меток, а не из кода операций', async () => {
  const added = async (rule: string) => {
    const before = (await compileWith(rule, BEFORE_SET)).selected;
    const now = compilePolicy({ ...(await configOf(rule)), 'previous-selection': before }, AFTER_SET, FROZEN_REVISION);
    assert.deepEqual(now.delta!.removed, [], `${rule}: ничего не убрано`);
    return now.delta!.added.slice().sort();
  };
  const named = (risk: string) => SDK_OPERATIONS.filter((row) => VISITOR_OPS.includes(row.name) && FROZEN_ROWS.get(row.name)!.risk === risk).map((row) => row.name).sort();
  assert.deepEqual(await added('risk:write'), ['SaveVisitorRequest']);
  assert.deepEqual(named('write'), ['SaveVisitorRequest']);
  assert.deepEqual(await added('risk:security'), VISITOR_SECURITY);
  assert.deepEqual(named('security'), VISITOR_SECURITY);
  assert.deepEqual(await added('all'), VISITOR_OPS);
  assert.deepEqual(await added('domain:visitor'), ['ActivateVisitorRequest', 'CloseAllActiveVisitorRequests', 'CloseVisitorRequest', 'SaveVisitorRequest']);
  assert.deepEqual(await added('domain:blacklist'), ['AddToBlackList', 'RemoveFromBlackList']);
  assert.deepEqual(await added('data:visitor-request'), ['ActivateVisitorRequest', 'CloseAllActiveVisitorRequests', 'CloseVisitorRequest', 'SaveVisitorRequest']);
  assert.deepEqual(await added('data:personal'), ['AddToBlackList', 'RemoveFromBlackList']);
  assert.deepEqual(await added('domain:visitor;risk:write;data:visitor-request'), ['SaveVisitorRequest']);
  assert.deepEqual(await added('domain:visitor;risk:security;data:visitor-request'), ['ActivateVisitorRequest', 'CloseAllActiveVisitorRequests', 'CloseVisitorRequest']);
  assert.deepEqual(await added('domain:blacklist;risk:security;data:personal'), ['AddToBlackList', 'RemoveFromBlackList']);
});

test('тест эффективного выбора (preview) на ШТАТНОМ реестре, раздельно: risk:write выбирает среди шести операций посетителей ровно SaveVisitorRequest, risk:security — пять операций (AddToBlackList, RemoveFromBlackList, ActivateVisitorRequest, CloseVisitorRequest, CloseAllActiveVisitorRequests); выбранные имена исполнимы, остальные в предпросмотр правила не попадают', async () => {
  const selectedVisitor = async (rule: string) => {
    const line: Preview = JSON.parse((await runKernel({ argv: [CATALOG_FLAG, '--preview', `--allow-rule=${rule}`] })).stdout);
    const rows = line.rows.filter((row) => VISITOR_OPS.includes(row.name));
    for (const row of rows) assert.equal(row.state, 'ready', `${rule} ${row.name}: имя операции посетителей в предпросмотре исполнимо, а не missing/blocked`);
    assert.deepEqual(line.selected.filter((name) => VISITOR_OPS.includes(name)).slice().sort(), rows.map((row) => row.name).sort(), `${rule}: список selected = строки`);
    return rows.map((row) => row.name).sort();
  };
  assert.deepEqual(await selectedVisitor('risk:write'), ['SaveVisitorRequest']);
  assert.deepEqual(await selectedVisitor('risk:security'), [...VISITOR_SECURITY].sort());
  assert.deepEqual(await selectedVisitor('risk:destructive'), [], 'среди операций посетителей разрушающих нет');
  assert.deepEqual(await selectedVisitor('risk:read'), [], 'чтений среди операций посетителей нет');
  for (const name of VISITOR_OPS) assert.deepEqual(await selectedVisitor(`name:${name}`), [name], `${name}: явный выбор по имени`);
});

test('правила, которых операции посетителей не касаются (risk:destructive, чтения чёрного списка и заявок, hardware), пина не меняют: выбор и хеш на составах BEFORE_SET и AFTER_SET совпадают, имён операций посетителей в выборе нет', async () => {
  for (const [rule, expected] of Object.entries(UNCHANGED)) {
    const old = await compileWith(rule, BEFORE_SET), now = await compileWith(rule, AFTER_SET);
    assert.deepEqual([old.hash, old.selected.length], expected, `${rule}: до добавления операций посетителей`);
    assert.deepEqual([now.hash, now.selected.length], expected, `${rule}: после добавления операций посетителей`);
    assert.ok(now.selected.every((name) => !VISITOR_OPS.includes(name)), `${rule}: имён операций посетителей в выборе нет`);
  }
});

for (const rule of ['risk:write', 'risk:security'] as const) {
  test(`запуск ${rule} (состав AFTER_SET): пин, действовавший до добавления операций посетителей, отвергается — код 2, pin_mismatch без значений, ни одного соединения; пин из нового предпросмотра принимается`, async () => {
    const [oldPin] = PINS[rule].before;
    const refused = await serve(rule, oldPin, AFTER_SET);
    assert.equal(refused.code, 2);
    assert.match(refused.stderr, /ключ expect-selection: хеш выбора не совпал/);
    assert.ok(!refused.stderr.includes(oldPin) && !refused.stderr.includes(CREDENTIALS.password), 'значения не отражаются');
    assert.equal(refused.stdout, '');
    assert.deepEqual([refused.counters.tcp, refused.counters.posts], [0, 0]);
    const fresh = (await compileWith(rule, AFTER_SET)).hash;
    const accepted = await serve(rule, fresh, AFTER_SET);
    assert.equal(accepted.code, 0, accepted.stderr);
    assert.equal(accepted.stderr.includes('хеш выбора не совпал'), false);
  });
}

test('явный выбор по имени пинов не требует и от добавления операций посетителей не зависит: каждое из шести имён выбирается отдельно (узкий выбор по имени)', async () => {
  for (const name of VISITOR_OPS) {
    const policy = compilePolicy(await configOf(`name:${name}`), AFTER_SET, FROZEN_REVISION);
    assert.deepEqual(policy.selected.slice(), [name]);
    assert.equal(policy.requiresPin, false, `${name}: узкий выбор по имени пин не требует`);
  }
});
