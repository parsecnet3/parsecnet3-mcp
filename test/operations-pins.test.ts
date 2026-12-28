// Два разных хеша: ХЕШ РЕДАКЦИИ меток (`REVISION.sha256`: строки [имя, область, риск, метки]) и ПИН ИТОГОВОГО ВЫБОРА (`--expect-selection`: хеш каталога, хеша
// редакции и отсортированного списка имён выбранного). Появление адаптера НЕ меняет хеш редакции, если метки операции совпадают с базовой строкой, но МЕНЯЕТ итоговый выбор любого широкого
// правила, которое теперь выбирает новое имя: старый пин отвергается (pin_mismatch, код 2), пин из нового предпросмотра принимается.
// Два слоя проверок. (1) ИСТОРИЧЕСКИЙ: переходы начального набора из шести операций (all 0→6, составной селектор 0→1; база без операций ядра пуста) закреплены на ФИКСИРОВАННОМ составе из шести
// имён и ЗАМОРОЖЕННОЙ редакции (базовые строки + шесть дельт риска из inventory и RISK_DELTAS): последующие операции и правки реестра их не ломают. (2) ОБЩИЙ: для любого текущего реестра каждое исполнимое имя —
// «добавление имени» к пустой базе; считается по ИСПОЛНИМОМУ выбору (заблокированное и без адаптера не входит).
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import type { Registry, Revision, RevisionRow, Risk } from '../contracts/kernel.d.mts';
import { REGISTRY } from '../src/registry.ts';
import { SDK_OPERATIONS } from '../src/v2/inventory.ts';
import { REVISION } from '../src/kernel/revision.ts';
import { compilePolicy } from '../src/kernel/config.ts';
import { parseWithFlags } from './helpers/launch-file.ts';
import { expectedAdmission } from './helpers/contract-checks.ts';
import type { PublishedEntry } from './helpers/contract-checks.ts';
import { CREDENTIALS, CATALOG_FLAG, runKernel, S1_ARGV } from './helpers/op-kit.ts';

const INITIAL_SIX = Object.freeze(['GetAllStockIdentifiers', 'GetCardCodeFromUID', 'GetFreeStockIdentifier', 'GetIdentifierExtraData', 'GetPersonIdentifiers', 'GetUnique4bCardCode']);
const OLD_REVISION = '6658368447dca924796fc9be61afac42bb63abb80009a9da16c2eec7d385dfd3';
const OLD_PIN_ALL = '80d407d366fab8d185708e45c7e906932df2795bace4429cd8b66a8ceb22e98a';             // all: 0 выбранных (база без операций ядра)
const OLD_PIN_COMPOSITE = '80d407d366fab8d185708e45c7e906932df2795bace4429cd8b66a8ceb22e98a';       // domain:identifier;risk:read;data:access-policy: 0 выбранных (тот же пустой выбор)
const SIX_PIN_ALL = 'b3029788849946c58d66b31cf35bcc6bb01d62d73b705b6ba4413c2b5009a0de';              // all после добавления шести операций: 6 выбранных
const SIX_PIN_COMPOSITE = '38f57da07587252876d92d5ca8180b96935d2917c4d3a9496db0698c45c40d25';        // тот же составной селектор после добавления шести операций: 1 выбранная
const COMPOSITE = 'domain:identifier;risk:read;data:access-policy';

/** Реестр без операций и реестр «только начальные шесть операций»: независимы от последующих операций. */
const strip = (registry: Registry, keep: readonly string[] = []): Registry => Object.freeze(registry.map(({ operation, ...entry }) => (keep.includes(entry.name) && operation !== undefined ? Object.freeze({ ...entry, operation }) : Object.freeze(entry))));
const BASE_ONLY = strip(REGISTRY);
const SIX_ONLY = strip(REGISTRY, INITIAL_SIX);
/** Шесть исходных дельт риска редакции на момент добавления этих операций (стандарт §10 и §13 п. 9) — ФИКСИРОВАННАЯ таблица теста: текущий RISK_DELTAS (в том числе его будущие правки у других операций) сюда не входит. */
const FROZEN_DELTAS: Readonly<Record<string, Risk>> = Object.freeze({ ActivateVisitorRequest: 'security', CloseVisitorRequest: 'security', CloseAllActiveVisitorRequests: 'security', CreateStockIdentifier: 'security', EventsUnsubscribe: 'destructive', EventsUnsubscribeUrl: 'destructive' });
/** Замороженная редакция состояния с шестью начальными операциями: базовые строки (inventory) и фиксированные дельты выше, хеш — прежний. */
const FROZEN_ROWS = new Map(SDK_OPERATIONS.map(({ name, domain, risk, data }): [string, RevisionRow] => [name, Object.freeze({ domain, risk: FROZEN_DELTAS[name] ?? risk, data: Object.freeze([data]) })]));
const FROZEN_REVISION: Revision = Object.freeze({ catalog: '2026.09', sha256: OLD_REVISION, rowFor: (name: string) => FROZEN_ROWS.get(name), names: () => [...FROZEN_ROWS.keys()] });

const configOf = async (rule: string) => (await parseWithFlags([CATALOG_FLAG, '--preview', `--allow-rule=${rule}`])).config!;   // `!`: в режиме предпросмотра конфигурация задана
const compileWith = async (rule: string, registry: Registry, revision: Revision = FROZEN_REVISION) => compilePolicy(await configOf(rule), registry, revision);
const serve = (rule: string, pin: string, registry: Registry, revision?: Revision) => runKernel({ argv: [...S1_ARGV, `--allow-rule=${rule}`, `--expect-selection=${pin}`], registry, revision, messages: [], fixture: { replies: [] } });

test('ТЕКУЩАЯ редакция: метки шести начальных операций равны замороженным (базовым) строкам — правки редакции у других операций эту проверку не затрагивают', () => {
  for (const name of INITIAL_SIX) {
    const frozen = FROZEN_ROWS.get(name)!, current = REVISION.rowFor(name)!;   // `!`: имя из фиксированного списка есть и в замороженной таблице, и в текущей редакции
    assert.deepEqual([current.domain, current.risk, [...current.data]], [frozen.domain, frozen.risk, [...frozen.data]], `${name}: метки текущей редакции = замороженные`);
  }
});

test('ИСТОРИЧЕСКИЙ слой: хеш замороженной редакции = хеш редакции до добавления шести начальных операций (из ЗАМОРОЖЕННЫХ строк, без текущего RISK_DELTAS), старые пины воспроизводятся пересчётом на реестре без операций и замороженной редакции', async () => {
  const sha = createHash('sha256').update(JSON.stringify([...FROZEN_ROWS].map(([name, row]) => [name, row.domain, row.risk, [...row.data]]))).digest('hex');
  assert.equal(sha, OLD_REVISION, 'хеш замороженной редакции = хеш редакции до добавления шести начальных операций');
  const all = await compileWith('all', BASE_ONLY), composite = await compileWith(COMPOSITE, BASE_ONLY);
  assert.deepEqual([all.hash, all.selected.length, composite.hash, composite.selected.length], [OLD_PIN_ALL, 0, OLD_PIN_COMPOSITE, 0], 'старые значения воспроизводятся без операций');
  assert.equal(all.hash, createHash('sha256').update(JSON.stringify({ catalog: '2026.09', revision: OLD_REVISION, selected: all.selected })).digest('hex'), 'пин = хеш {каталог, редакция, выбранное}');
});

test('ИСТОРИЧЕСКИЙ слой: переходы начального набора на ФИКСИРОВАННОМ составе из шести имён — all 0→6, составной селектор 0→1; выбор отличается ровно этими именами; пины меняются на закреплённые значения', async () => {
  const all = await compileWith('all', SIX_ONLY), composite = await compileWith(COMPOSITE, SIX_ONLY);
  assert.deepEqual([all.hash, all.selected.length, composite.hash, composite.selected.length], [SIX_PIN_ALL, 6, SIX_PIN_COMPOSITE, 1]);
  assert.notEqual(all.hash, OLD_PIN_ALL);
  assert.notEqual(composite.hash, OLD_PIN_COMPOSITE);
  assert.deepEqual(all.selected.slice(), [...INITIAL_SIX].sort());
  assert.deepEqual(composite.selected.slice(), ['GetIdentifierExtraData']);
  assert.ok(all.requiresPin && composite.requiresPin, 'оба правила широкие — пин обязателен');
  const old = (await compileWith('all', BASE_ONLY)).selected;
  const delta = compilePolicy({ ...(await configOf('all')), 'previous-selection': old }, SIX_ONLY, FROZEN_REVISION).delta!;   // `!`: `previous-selection` задан — расхождение выбора есть
  assert.deepEqual(delta.added.slice(), [...INITIAL_SIX].sort(), 'добавление имён — added');
  assert.deepEqual(delta.removed, []);
});

for (const [label, rule, oldPin] of [['all', 'all', OLD_PIN_ALL], ['составной селектор', COMPOSITE, OLD_PIN_COMPOSITE]] as const) {
  test(`ИСТОРИЧЕСКИЙ слой, запуск ${label} (реестр начальных шести операций): старый пин отвергается — код 2, pin_mismatch без значений; пин из нового предпросмотра принимается`, async () => {
    const refused = await serve(rule, oldPin, SIX_ONLY, FROZEN_REVISION);
    assert.equal(refused.code, 2);
    assert.match(refused.stderr, /ключ expect-selection: хеш выбора не совпал/);
    assert.ok(!refused.stderr.includes(oldPin) && !refused.stderr.includes(CREDENTIALS.password), 'значения не отражаются');
    assert.equal(refused.stdout, '');
    assert.deepEqual([refused.counters.tcp, refused.counters.posts], [0, 0]);
    const fresh = (await compileWith(rule, SIX_ONLY)).hash;
    const accepted = await serve(rule, fresh, SIX_ONLY, FROZEN_REVISION);
    assert.equal(accepted.code, 0, accepted.stderr);
    assert.equal(accepted.stderr.includes('хеш выбора не совпал'), false);
  });
}

test('ОБЩИЙ слой: для текущего реестра считается по исполнимому выбору — к пустой базе каждое исполнимое имя даёт added; заблокированное и без адаптера в выбор не входит', async () => {
  // `as`: проверка `entry.operation !== undefined` в том же выражении слева сужает запись до PublishedEntry, но TypeScript не переносит это на саму запись.
  const executable = REGISTRY.filter((entry) => entry.operation !== undefined && expectedAdmission(REGISTRY, entry as PublishedEntry) === 'ready');
  const old = (await compileWith('all', BASE_ONLY, REVISION)).selected;
  assert.deepEqual(old, [], 'база без операций ядра пуста');
  const now = compilePolicy({ ...(await configOf('all')), 'previous-selection': old }, REGISTRY);
  assert.deepEqual(now.delta!.added.slice().sort(), executable.map((entry) => entry.name).sort(), 'добавлены все исполнимые имена');   // `!`: `previous-selection` задан — расхождение выбора есть
  assert.deepEqual(now.delta!.removed, []);
  const blocked = REGISTRY.filter((entry) => entry.operation !== undefined && expectedAdmission(REGISTRY, entry as PublishedEntry) === 'blocked').map((entry) => entry.name);
  assert.ok(now.selected.every((name) => !blocked.includes(name)), 'заблокированное не выбрано');
  assert.equal(now.selected.length, old.length + now.delta!.added.length, 'выбор растёт только на добавленные имена');
  const pin = now.hash;
  assert.equal((await serve('all', pin, REGISTRY)).code, 0, 'пин из предпросмотра текущего реестра принимается');
});

