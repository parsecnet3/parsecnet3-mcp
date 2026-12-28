// Предлагаемый миграционный эталон license-register: только метаданные. Без запуска сервера или вызова адаптера.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import type { KernelConfig, Registry, Revision, RevisionRow } from '../contracts/kernel.d.mts';
import { REGISTRY } from '../src/registry.ts';
import { REVISION } from '../src/kernel/revision.ts';
import { compileSelection, assertSelectionPin } from '../src/kernel/config-policy.ts';
import { REVISION_AFTER_SUBSCRIPTIONS as before } from './helpers/selection-after-subscriptions.ts';

const F = 'LicenseRegisterFeatureObject', S = 'LicenseRegisterServer';
const both = [F, S];
const expectedRow = (name: string): RevisionRow | undefined => both.includes(name)
  ? { domain: 'license', risk: 'security', data: ['license'] } : before.rowFor(name);
const digest = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const rows = before.names().map((name) => {
  const { domain, risk, data } = expectedRow(name)!;   // `!`: имя взято из списка редакции — строка есть
  return [name, domain, risk, data];
});
const after = { ...before, sha256: digest(rows), rowFor: expectedRow };
const catalog = before.catalog;

test('license-register: актуальная редакция и декларации соответствуют предлагаемой миграции', () => {
  assert.deepEqual(REVISION.names(), before.names());
  for (const name of before.names()) assert.deepEqual(REVISION.rowFor(name), expectedRow(name), name);
  assert.equal(REVISION.sha256, after.sha256);
  assert.notEqual(after.sha256, before.sha256);
  for (const name of both) {
    const { operation } = REGISTRY.find((entry) => entry.name === name)!;   // `!`: имя взято из реестра
    assert.deepEqual([operation!.domain, operation!.risk, operation!.data], ['license', 'security', ['license']]);   // `!`: у обеих записей license-register есть декларация
  }
});

test('license-register: фиксированные срезы 154→156, точные дельты имён и отказ старого пина независимо от дельты', () => {
  const names = new Set(before.names());
  const withLicenseRegister = REGISTRY.filter(({ name }) => names.has(name));
  // `as`: у остальных записей `operation` есть; выведенный тип допускает явный undefined, а у Registry поле только необязательное.
  const withoutLicenseRegister = withLicenseRegister.map(({ operation, ...entry }) => both.includes(entry.name) ? entry : { ...entry, operation }) as Registry;
  for (const [allow, deny, n, added] of [
    ['name:GetVersion', null, 1, []], [null, null, 0, []], ['all', null, 154, both],
    ['risk:write', null, 31, []], ['risk:security', null, 21, both],
    ['data:unknown', null, 2, []], ['data:license', null, 3, both],
    ['all', 'risk:write', 123, both], ['all', 'risk:security', 133, []],
    ['all', 'data:unknown', 152, both], ['all', 'data:license', 151, []],
    ['all', `name:${F},${S}`, 154, []], ['all', `name:${F}`, 154, [S]],
    [`name:${F}`, `name:${F}`, 0, []],
  ] as const) {
    const config: Partial<KernelConfig> = { catalog, 'allow-rule': allow ? [allow] : [], 'deny-rule': deny ? [deny] : [] };
    // `as`: политика выбора читает только catalog, allow-rule, deny-rule и previous-selection; остальные обязательные поля KernelConfig тесту не нужны.
    const old = compileSelection(config as KernelConfig, withoutLicenseRegister, before);
    const next = compileSelection({ ...config, 'previous-selection': old.selected } as KernelConfig, withLicenseRegister, after);
    assert.equal(old.selected.length, n);
    if (allow === 'name:GetVersion') assert.deepEqual(old.selected, ['GetVersion']);
    assert.deepEqual(next.delta, { added, removed: [] });
    assert.equal(next.selected.length, n + added.length);
    assert.equal(next.requiresPin, allow !== null && !allow.startsWith('name:'));
    // Удерживаем прежний выбор буквально: только редакция меняет вход хеша.
    const hashOf = (revision: Revision, selected: readonly string[]) => digest({ catalog, revision: revision.sha256, selected });
    assert.equal(old.hash, hashOf(before, old.selected));
    assert.notEqual(hashOf(after, old.selected), old.hash);
    assert.equal(next.hash, hashOf(after, next.selected));
    assert.throws(() => assertSelectionPin(next, { 'expect-selection': old.hash }), { code: 'pin_mismatch' });
    assert.doesNotThrow(() => assertSelectionPin(next, { 'expect-selection': next.hash }));
    if (next.requiresPin) assert.throws(() => assertSelectionPin(next, {}), { code: 'pin_required' });
    else assert.doesNotThrow(() => assertSelectionPin(next, {}));
  }
});
