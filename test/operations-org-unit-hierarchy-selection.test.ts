import assert from 'node:assert/strict';
import test from 'node:test';
import { compilePolicy } from '../src/kernel/config.ts';
import { parseWithFlags } from './helpers/launch-file.ts';
import { REGISTRY } from '../src/registry.ts';
import { REVISION } from '../src/kernel/revision.ts';
import { CATALOG_FLAG, S1_ARGV, frameBytesOf, runKernel } from './helpers/op-kit.ts';
import { listCall } from './helpers/integ-run.ts';

const names = ['GetOrgUnitSubItems', 'GetOrgUnitSubItemsHierarhyWithPersons', 'GetOrgUnitSubItemsHierarhyWithVehicle',
  'GetOrgUnitSubItemsHierarhyWithVisitors', 'GetOrgUnitsHierarhyWithPersons', 'GetOrgUnitsHierarhyWithVehicle', 'GetOrgUnitsHierarhyWithVisitors'];
const withoutHierarchy = REGISTRY.map(({ operation, ...entry }) => names.includes(entry.name) || !operation ? entry : { ...entry, operation });
const vehicles = names.filter((name) => name.endsWith('Vehicle'));
/** Описание инструмента из `tools/list` в читаемых полях. */
type ToolDef = { readonly name: string; readonly outputSchema: { readonly $defs: Readonly<Record<string, { readonly properties?: { readonly $type?: { readonly const?: unknown } } }>> } };
const rules: readonly (readonly [rule: string, expected: readonly string[]])[] = [
  ['all', names], ['risk:read', names], ['domain:org-unit', names],
  ['data:personal', names.filter((name) => !vehicles.includes(name))], ['data:vehicle', vehicles], ['risk:write', []],
  ...names.map((name): [string, string[]] => [`name:${name}`, [name]]),
];
for (const [rule, expected] of rules) {
  // Без адаптеров иерархии подразделений её имена не исполнимы, поэтому переход — добавление имён (delta.added), а не смена контракта.
  test(`иерархия подразделений, ${rule}: добавляются только её имена, остальной выбор не меняется`, async () => {
    const { config } = await parseWithFlags([CATALOG_FLAG, `--allow-rule=${rule}`, '--preview']);
    const old = compilePolicy(config!, withoutHierarchy, REVISION);   // `!`: набор флагов корректен — parseWithFlags отдаёт настройки
    const current = compilePolicy({ ...config!, 'previous-selection': old.selected }, REGISTRY, REVISION);
    assert.deepEqual(current.delta, { added: [...expected].sort(), removed: [] });
    assert.equal(current.selected.length, old.selected.length + expected.length);
    assert.equal(current.hash === old.hash, expected.length === 0);
    assert.equal(current.requiresPin, !rule.startsWith('name:'));
  });
}

for (const name of names) {
  test(`иерархия подразделений, ${name}: определение со схемой полиморфного ответа целиком помещается при штатном бюджете`, async () => {
    const argv = [...S1_ARGV, `--allow-rule=name:${name}`];
    const run = await runKernel({ argv, messages: [listCall(2)], fixture: { replies: [] } });
    // `!`: ответ на tools/list с id 2 и списком tools есть — запрос отправлен в этом запуске; `as`: элементы списка — описания инструментов.
    const tools = run.frames.find(({ id }) => id === 2)!.result!.tools as ToolDef[];
    assert.deepEqual([run.code, run.counters.tcp, run.posts.length, tools.map((t) => t.name)], [0, 0, 0, [name]]);
    const defs = tools[0]!.outputSchema.$defs;
    const variants = Object.values(defs).map((s) => s.properties?.$type?.const).filter(Boolean);
    assert.ok(variants.includes('PersonWithPhoto') && variants.includes('BioIdentifier'));
    const size = frameBytesOf(run);
    const same = await runKernel({ argv: [...argv, `--max-frame-bytes=${size}`], messages: [listCall(2)], fixture: { replies: [] } });
    assert.deepEqual(same.frames.find(({ id }) => id === 2)!.result!.tools, tools);
    assert.deepEqual([frameBytesOf(same), same.counters.tcp, same.posts.length], [size, 0, 0]);
  });
}
