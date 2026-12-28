import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import type { KernelConfig, Registry, RegistryEntry, Revision, RevisionRow } from '../contracts/kernel.d.mts';
import { REGISTRY } from '../src/registry.ts';
import { compilePolicy, parseLaunch } from '../src/kernel/config.ts';
import { parseWithFlags } from './helpers/launch-file.ts';
import { assertSelectionPin } from '../src/kernel/config-policy.ts';
import { REVISION } from '../src/kernel/revision.ts';

const name = 'DeleteIssuedVisitorRequest';
const catalog = '2026.09';

// Исторические числа и пины combined-1402 → первый срез остаются в архиве того среза.
// Здесь «до» и «после» всегда относятся к ОДНОМУ входному реестру с неизменными соседними адаптерами. Исполнимого варианта до миграции нет: «до» у имени нет исполнимого варианта,
// «после» оно ДОБАВЛЯЕТСЯ в выбор.
// `as Revision`: редакция читается только по `catalog`, `sha256` и `rowFor` (`names()` compilePolicy не вызывает), поэтому тест модели передаёт заглушку из трёх полей.
type Edition = Pick<Revision, 'catalog' | 'sha256' | 'rowFor'>;
function checkTransition(config: KernelConfig, registry: Registry, edition: Edition, changed: boolean, label: string) {
  const legacy = registry.map(row => {
    if (row.name !== name) return row;
    const { operation, ...old } = row;
    return old;
  });
  const pinOf: (selected: readonly string[]) => string = selected => createHash('sha256')
    .update(JSON.stringify({ catalog: edition.catalog, revision: edition.sha256, selected })).digest('hex');
  const before = compilePolicy(config, legacy, edition as Revision);
  const after = compilePolicy({ ...config, 'previous-selection': before.selected }, registry, edition as Revision);
  assert.equal(before.selected.includes(name), false, label);
  assert.equal(after.selected.includes(name), changed, label);
  const expected = changed ? [...before.selected, name].sort() : before.selected;
  assert.deepEqual(after.selected, expected, label);
  assert.deepEqual(after.delta, { added: changed ? [name] : [], removed: [] }, label);
  assert.equal(before.hash, pinOf(before.selected));
  assert.equal(after.hash, pinOf(expected));
  assert.equal(after.hash !== before.hash, changed);
  if (changed) assert.throws(() => assertSelectionPin(after, { 'expect-selection': before.hash }), { code: 'pin_mismatch' });
  else assert.doesNotThrow(() => assertSelectionPin(after, { 'expect-selection': before.hash }));
  assert.doesNotThrow(() => assertSelectionPin(after, { 'expect-selection': after.hash }));
  if (after.requiresPin) assert.throws(() => assertSelectionPin(after, {}), { code: 'pin_required' });
  return { before, after };
}

// `!`: предпросмотр с верными флагами даёт конфигурацию; иначе compilePolicy упал бы с TypeError, как и раньше.
test('visitor-request-delete: выбор по имени публикует только DeleteIssuedVisitorRequest', async () => {
  const { config } = await parseWithFlags([`--catalog=${catalog}`, '--preview', `--allow-rule=name:${name}`]);
  const choice = compilePolicy(config!, REGISTRY, REVISION);
  assert.deepEqual(choice.selected, [name], 'VISITOR_REQUEST_DELETE_EXPECTS_OPERATION');
});

test('visitor-request-delete: метки сохранены, добавлено одно имя и меняются только пины выбирающих его правил', async t => {
  assert.deepEqual(REVISION.rowFor(name), { domain: 'visitor', risk: 'destructive', data: ['visitor-request'] });
  for (const [label, rule, denied, changed] of [
    ['all', 'all', false, true],
    ['risk-destructive', 'risk:destructive', false, true],
    ['domain-visitor', 'domain:visitor', false, true],
    ['data-visitor-request', 'data:visitor-request', false, true],
    ['by-name', `name:${name}`, false, true],
    ['risk-write', 'risk:write', false, false],
    ['unrelated', 'name:GetVersion', false, false],
    ['denied', 'all', true, false],
    ['empty', null, false, false],
  ] satisfies readonly (readonly [label: string, rule: string | null, denied: boolean, changed: boolean])[]) {
    const { config } = await parseWithFlags([`--catalog=${catalog}`, '--preview',
      ...(rule ? [`--allow-rule=${rule}`] : []), ...(denied ? [`--deny-rule=name:${name}`] : [])]);
    const { before, after } = checkTransition(config!, REGISTRY, REVISION, changed, label);
    t.diagnostic(`selection: ${label}; count=${after.selected.length}; before=${before.hash}; after=${after.hash}; changed=${Number(changed)}`);
  }
});

test('visitor-request-delete: модель без SDK — независимая миграция и новый адаптер меняют состав, но не дельту удаления', async () => {
  const { config } = await parseWithFlags([`--catalog=${catalog}`, '--preview', '--allow-rule=all']);
  // `as RegistryEntry`: записи реестра без WSDL и полной операции — проверяются только их имя и наличие `operation`.
  const edition: Edition = { catalog, sha256: '1'.repeat(64), rowFor: (): RevisionRow => ({ domain: 'visitor', risk: 'destructive', data: ['visitor-request'] }) };
  const deletion = { name, operation: { sessionClass: 'S1' } } as RegistryEntry;
  const other = { name: 'SyntheticIndependent' } as RegistryEntry;
  const later = { name: 'SyntheticNewAdapter' } as RegistryEntry;
  const first = checkTransition(config!, [deletion, other, later], edition, true, 'model-original');
  const future = checkTransition(config!, [deletion, { ...other, operation: { sessionClass: 'S1' } } as RegistryEntry,
    { ...later, operation: { sessionClass: 'S1' } } as RegistryEntry], edition, true, 'model-future');
  assert.deepEqual(first.after.selected, [name], 'запись без операции не исполнима');
  assert.deepEqual(future.after.selected, [deletion, other, later].map(row => (row.name)));
  assert.notEqual(future.before.hash, first.before.hash);
  assert.notEqual(future.after.hash, first.after.hash);
  assert.deepEqual(future.after.delta, first.after.delta);
});
