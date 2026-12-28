// Подписки: фактические широкие селекторы и предупреждение предпросмотра.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import type { Registry, Revision } from '../contracts/kernel.d.mts';
import { compilePolicy } from '../src/kernel/config.ts';
import { parseWithFlags } from './helpers/launch-file.ts';
import { CATALOG_FLAG, S1_ARGV, runKernel } from './helpers/op-kit.ts';
import { REVISION_BEFORE_SUBSCRIPTIONS } from './helpers/revision-before-subscriptions.ts';
import { REVISION_AFTER_SUBSCRIPTIONS, registryAfterSubscriptions } from './helpers/selection-after-subscriptions.ts';
import { READS, WRITES } from './helpers/subscriptions-kit.ts';

const NAMES = [...READS, ...WRITES].sort();
const AFTER = registryAfterSubscriptions();
const BEFORE = AFTER.map(({ operation, ...entry }) => NAMES.includes(entry.name) || operation === undefined ? entry : { ...entry, operation });
const RULES = {
  all: NAMES,
  'domain:events': NAMES,
  'risk:read': READS,
  'risk:security': ['EventsSubscribe'],
  'risk:destructive': ['EventsUnsubscribe', 'EventsUnsubscribeUrl'],
  'data:event-stream': READS,
  'data:event-subscription': WRITES,
  'risk:write': [],
  'domain:person': [],
};

// Для all обе базы содержат операторские сеансы, поэтому все опубликованные адаптеры доступны.
// Ожидание строится по записям реестра, а не по выходу compilePolicy.
function allSelection(registry: Registry, revision: Revision) {
  const selected = registry.filter(({ operation }) => operation).map(({ name }) => name).sort();
  const hash = createHash('sha256')
    .update(JSON.stringify({ catalog: revision.catalog, revision: revision.sha256, selected }))
    .digest('hex');
  return { selected, hash };
}

// `!`: предпросмотр с верными флагами даёт конфигурацию; иначе compilePolicy упал бы с TypeError, как и раньше.
for (const [rule, names] of Object.entries(RULES)) {
  test(`Подписки: ${rule} — точная дельта широкого выбора и защита пином`, async () => {
    const config = (await parseWithFlags([CATALOG_FLAG, '--preview', `--allow-rule=${rule}`])).config!;
    const old = compilePolicy(config, BEFORE, REVISION_BEFORE_SUBSCRIPTIONS);
    const now = compilePolicy({ ...config, 'previous-selection': old.selected }, AFTER, REVISION_AFTER_SUBSCRIPTIONS);
    assert.deepEqual(now.delta, { added: names, removed: [] });
    assert.equal(now.requiresPin, true);
    assert.notEqual(old.hash, now.hash, 'даже неизменившийся выбор получает новый пин при смене редакции');
    if (rule === 'all') {
      assert.equal(REVISION_AFTER_SUBSCRIPTIONS.sha256, 'd654fee109650dd45046cf8ee3050aa08b0a09a843d6161d86ccc1876b7909b8');
      assert.deepEqual([old.selected.length, now.selected.length], [89, 94]);
      const expectedBefore = allSelection(BEFORE, REVISION_BEFORE_SUBSCRIPTIONS);
      const expectedNow = allSelection(AFTER, REVISION_AFTER_SUBSCRIPTIONS);
      assert.deepEqual([expectedBefore.hash, expectedNow.hash],
        ['915d3af71aec76bae1606e1226510c56fada21f100673012d316245fb84c9cd8', '97c84f084cda8a9d48d82def490bb85bfeb809eaaf967b5af159d488ce4f189b']);
      assert.deepEqual({ selected: old.selected, hash: old.hash }, expectedBefore);
      assert.deepEqual({ selected: now.selected, hash: now.hash }, expectedNow);
    }
    if (rule === 'all' || rule.startsWith('risk:')) {
      const serve = (hash: string) => runKernel({ argv: [...S1_ARGV, `--allow-rule=${rule}`, `--expect-selection=${hash}`],
        registry: AFTER, revision: REVISION_AFTER_SUBSCRIPTIONS, messages: [], fixture: { replies: [] } });
      const refused = await serve(old.hash);
      assert.deepEqual([refused.code, refused.stdout, refused.counters.tcp, refused.counters.posts], [2, '', 0, 0]);
      assert.match(refused.stderr, /ключ expect-selection: хеш выбора не совпал/);
      const accepted = await serve(now.hash);
      assert.deepEqual([accepted.code, accepted.counters.tcp, accepted.counters.posts], [0, 0, 0], accepted.stderr);
    }
  });
}

test('Подписки: на одном реестре перенос подписки из write в security меняет членство и пины', async () => {
  for (const [risk, beforeCount, afterCount, lastPin] of [
    ['security', 20, 21, 'b36606fcde758483dd9dcd87b774d62eb9a2e3aed3dda09b926d765d0dc41813'],
    ['write', 24, 23, '154ff06682260ad782245f9a0e9758aff7e28e8cf5580ffe3aa21f3beb3affe4'],
  ]) {
    const config = (await parseWithFlags([CATALOG_FLAG, '--preview', `--allow-rule=risk:${risk}`])).config!;
    const prior = compilePolicy(config, AFTER, REVISION_BEFORE_SUBSCRIPTIONS);
    const current = compilePolicy({ ...config, 'previous-selection': prior.selected }, AFTER, REVISION_AFTER_SUBSCRIPTIONS);
    const subscription = ['EventsSubscribe'];
    const added = risk === 'security' ? subscription : [];
    const removed = risk === 'write' ? subscription : [];
    assert.deepEqual([prior.selected.length, current.selected.length, current.hash], [beforeCount, afterCount, lastPin]);
    assert.deepEqual(current.delta, { added, removed });
  }
});

for (const [rule, expected] of [
  ['name:EventsSubscribe', ['EventsSubscribe']],
  ['risk:security', ['EventsSubscribe']],
  ['risk:destructive', ['EventsUnsubscribe', 'EventsUnsubscribeUrl']],
] satisfies readonly (readonly [string, readonly string[]])[]) {
  test(`Подписки: предпросмотр ${rule} без сети и с предупреждением при выборе подписки`, async () => {
    const run = await runKernel({ argv: [CATALOG_FLAG, '--preview', `--allow-rule=${rule}`], messages: [], fixture: { replies: [] }, withEndpoint: false });
    assert.deepEqual([run.code, run.counters.tcp, run.counters.posts], [0, 0, 0], run.stderr);
    const preview = JSON.parse(run.stdout);
    assert.deepEqual(preview.selected.filter((name: string) => NAMES.includes(name)), expected);
    if (expected.includes('EventsSubscribe')) {
      assert.match(preview.warnings?.join('\n') ?? '', /EventsSubscribe.*служба.*данные о людях.*не ограничивает/i);
    } else {
      assert.equal(preview.warnings, undefined);
    }
  });
}
