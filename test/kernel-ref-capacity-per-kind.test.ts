import assert from 'node:assert/strict';
import { PassThrough, Writable } from 'node:stream';
import test from 'node:test';
import type { HttpReply, Json, KernelConfig, LaunchResult, Operation, PublicRef, RefKind, RefParent, RefStore, SessionDeps } from '../contracts/kernel.d.mts';
import { bootstrap } from '../src/kernel/bootstrap.ts';
import { buildInternalOps } from '../src/kernel/bootstrap-internal.ts';
import { parseLaunch } from '../src/kernel/config.ts';
import { flagsToSettings } from './helpers/launch-file.ts';
import { toToolFailure } from '../src/kernel/errors.ts';
import type { KernelError } from '../src/kernel/errors.ts';
import { resolveBudgets } from '../src/kernel/limits.ts';
import { createRefStore } from '../src/kernel/refs.ts';
import { validateJson } from '../src/kernel/schema.ts';
import { createSessionEngine } from '../src/kernel/session.ts';
import { REGISTRY } from '../src/registry.ts';
import { compileTypes } from '../src/kernel/types.ts';
import { WSDL_TYPES } from '../src/kernel/wsdl-types.ts';

type Limits = NonNullable<Parameters<typeof createRefStore>[0]['maxRefsByKind']>;
type Served = Extract<LaunchResult, { readonly config: KernelConfig }>;
const types: [Exclude<RefKind, 'session'>, 'max-refs-report' | 'max-refs-person-edit' | 'max-refs-org-unit-edit'][] = [
  ['report', 'max-refs-report'],
  ['personEdit', 'max-refs-person-edit'],
  ['orgUnitEdit', 'max-refs-org-unit-edit'],
];
const CATALOG_FLAG = '--catalog=2026.09';
// настройки — только файл: список флагов теста переводится в объект настроек, бюджеты файла дополняют его
const parse = (argv: string[], budgets?: Record<string, Json>): Promise<Served> => {
  const { settings, rest } = flagsToSettings(argv);
  return parseLaunch([...rest, '--config=synthetic.json'], {}, async (file) => {
    assert.equal(file, 'synthetic.json');
    return { ...settings, catalog: '2026.09', budgets: { ...settings.budgets, ...budgets } };
  }) as Promise<Served>;   // `as`: запуск с этими флагами — не справка, настройки есть
};
const store = (options: Partial<Parameters<typeof createRefStore>[0]> = {}) => createRefStore({
  maxRefs: 12, ttlMs: 100, now: () => 0, random: (n) => new Uint8Array(n), ...options,
});
const expectedLimit = (name: string, max: number, actual: number) => ({ name, max, actual });
const refuses = (reserve: () => unknown, name: string, max: number, actual: number) => assert.throws(reserve, {
  code: 'ref_capacity', phase: 'resolve', closeState: 'not_attempted', limit: expectedLimit(name, max, actual),
});
const open = (refs: RefStore, kind: RefKind, parent?: RefParent) => refs.publish(refs.prepare(refs.reserve(kind, parent), `synthetic-${kind}`));
const parentOf = (refs: RefStore) => refs.resolve(open(refs, 'session'), 'session');

async function preview(flags: string[], budgets?: Record<string, Json>) {
  const launch = await parse([CATALOG_FLAG, '--preview', '--allow-rule=all', ...flags], budgets);
  let stdout = '';
  const output = new Writable({ write(chunk, _, done) { stdout += chunk.toString('utf8'); done(); } });
  const diagnostics = new Writable({ write() { assert.fail('предпросмотр не пишет в stderr'); } });
  const exit = await bootstrap(launch, { env: {}, input: new PassThrough(), output, diagnostics });
  assert.equal(exit, 0);
  return JSON.parse(stdout);
}

test('контроль видовых пределов: без настройки вида карантин расходует только общую ёмкость', () => {
  const refs = store({ maxRefs: 4 });
  const parent = parentOf(refs);
  refs.quarantine(refs.reserve('report', parent));
  const another = refs.reserve('report', parent);
  refs.reserve('personEdit', parent);
  refuses(() => refs.reserve('orgUnitEdit', parent), 'max-refs', 4, 5);
  refs.finish(another, 'rejected');
  refs.reserve('orgUnitEdit', parent);
});

test('контроль видовых пределов: обычный предпросмотр не вводит пределы по видам', async () => {
  const { config } = await parse([CATALOG_FLAG]);
  assert.equal(config.budgets['max-refs'], 4096);
  for (const [, flag] of types) assert.equal(Object.hasOwn(config.budgets, flag), false);
  const p = await preview([]);
  assert.equal(Object.hasOwn(p, 'budgets'), false);
});

test('каждый предел вида учитывает резерв, подготовленную и опубликованную запись по всему процессу', () => {
  for (let i = 0; i < types.length; i += 1) {
    const [kind, flag] = types[i] as (typeof types)[number];   // `as`: индекс цикла — внутри таблицы
    const [neighbor] = types[(i + 1) % types.length] as (typeof types)[number];
    const refs = store({ maxRefsByKind: { [kind]: 1 } });
    const parent = parentOf(refs), otherParent = parentOf(refs);
    const held = refs.reserve(kind, parent);
    refuses(() => refs.reserve(kind, otherParent), flag, 1, 2);
    const pending = refs.prepare(held, 'synthetic-child');
    refuses(() => refs.reserve(kind, otherParent), flag, 1, 2);
    refs.publish(pending);
    refuses(() => refs.reserve(kind, otherParent), flag, 1, 2);
    refs.reserve(neighbor, otherParent);
  }
});

test('карантин занимает место, не блокирует вид или родителя, снимается подтверждённым закрытием', () => {
  const refs = store({ maxRefsByKind: { report: 2 } });
  const parent = parentOf(refs), otherParent = parentOf(refs);
  refs.finish(refs.reserve('report', parent), 'unknown');
  const second = refs.reserve('report', parent);
  refuses(() => refs.reserve('report', otherParent), 'max-refs-report', 2, 3);
  refs.finish(second, 'not_sent');
  const again = refs.reserve('report', parent);
  refs.finish(again, 'rejected');
  refs.reserve('report', parent);
  refs.invalidate(parent, 'confirmed_close');
  refs.reserve('report', otherParent);
  refs.reserve('report', otherParent);
  refuses(() => refs.reserve('report', otherParent), 'max-refs-report', 2, 3);
});

test('истечение опубликованной записи освобождает её вид, а карантин остаётся', () => {
  let now = 0;
  const refs = store({ maxRefsByKind: { personEdit: 2 }, now: () => now });
  const parent = parentOf(refs);
  refs.quarantine(refs.reserve('personEdit', parent));
  open(refs, 'personEdit', parent);
  refuses(() => refs.reserve('personEdit', parent), 'max-refs-person-edit', 2, 3);
  now = 100;
  const fresh = parentOf(refs);
  refs.reserve('personEdit', fresh);
  refuses(() => refs.reserve('personEdit', fresh), 'max-refs-person-edit', 2, 3);
});

test('отказ реального плана до транспорта выдаёт limit.name, допустимое выходной схемой', async () => {
  const refs = store({ maxRefsByKind: { report: 1 } });
  const parent = open(refs, 'session');
  refs.reserve('report', refs.resolve(parent, 'session'));
  let sends = 0;
  const engine = createSessionEngine({
    post(): Promise<HttpReply> { sends += 1; throw new Error('test: reached transport boundary'); },
    codecs: compileTypes(WSDL_TYPES), refs, budgets: resolveBudgets({}), credentials: { username: 'SYNTH-OPERATOR', password: 'SYNTH-PASSWORD-9' }, domain: undefined, now: () => 0,
    bindingFor: () => ({ version: '1.1', action: 'urn:synthetic:open', requestQName: { uri: 'urn:synthetic', local: 'Synthetic' },
      responseQName: { uri: 'urn:synthetic', local: 'SyntheticResponse' } }),
    internalSession: 'deny', internalOps: buildInternalOps(REGISTRY),
  } satisfies SessionDeps);
  const op: Pick<Operation, 'name' | 'sessionClass' | 'effect' | 'lifecycle'> & { refs: readonly Pick<Operation['refs'][number], 'arg' | 'kind'>[] } = {
    name: 'Synthetic', sessionClass: 'S2', effect: 'resource_open',
    refs: [{ arg: 'sessionRef', kind: 'session' }],
    lifecycle: { action: 'open', kind: 'report', receiptPath: '/Value' },
  };
  await assert.rejects(engine.prepare(op as Operation, [], { sessionRef: parent }).run(), (error) => {   // `as`: операция-двойник описана только полями, которые читает план открытия
    assert.equal(sends, 0, 'резерв должен отказать до входа в post');
    const result = toToolFailure(error);
    const { message, ...fields } = result.structuredContent.error;
    assert.ok(message);
    assert.deepEqual(fields, { code: 'ref_capacity', phase: 'resolve', outcome: 'not_sent',
      closeState: 'not_attempted', limit: expectedLimit('max-refs-report', 1, 2) });
    const schema = (REGISTRY.find(({ name }) => name === 'OpenEventHistorySession') as { operation: Operation }).operation.outputSchema;   // `as`: запись реестра с этой операцией есть
    assert.deepEqual(validateJson(schema, result.structuredContent, { maxDepth: 64, maxSteps: 10_000, maxIssues: 10 }), []);
    assert.deepEqual(JSON.parse(result.content[0].text), result.structuredContent);
    return true;
  });
  assert.equal(sends, 0);
});

test('budgets в файле проверяются относительно итогового общего предела (без слияния с командной строкой)', async () => {
  // Единственный источник — budgets файла (слияния с командной строкой нет); значения проверяются относительно итогового общего предела
  const { config } = await parse([], { 'max-refs': 4, 'max-refs-report': 4, 'max-refs-person-edit': 2, 'max-refs-org-unit-edit': 1 });
  assert.deepEqual(types.map(([, flag]) => config.budgets[flag]), [4, 2, 1]);
  for (const [, flag] of types) {
    for (const value of [0, 2.5, 3, '1e0', '1', 0.5, null]) {
      await assert.rejects(parse([], { 'max-refs': 2, [flag]: value }), { code: 'config_invalid_value', flag });
    }
    assert.equal((await parse([`--${flag}=1`, '--max-refs=4'])).config.budgets[flag], 1, `${flag}: число из списка флагов теста попадает в budgets файла`);
  }
  await assert.rejects(parse([], { 'max-refs': 4, 'max-refs-report': 7, 'max-refs-person-edit': 2, 'max-refs-org-unit-edit': 1 }), { code: 'config_invalid_value', flag: 'max-refs-report' });
});

test('прямой резолвер не подменяет общую и видовую квоты, хранилище отвергает некорректную сборку', () => {
  const valid = resolveBudgets({ 'max-refs': '3', 'max-refs-report': '2', 'max-refs-person-edit': 1 });
  assert.deepEqual([valid['max-refs'], valid['max-refs-report'], valid['max-refs-person-edit']], [3, 2, 1]);
  assert.equal(Object.hasOwn(valid, 'max-refs-org-unit-edit'), false);
  assert.throws(() => resolveBudgets({ 'max-refs-org-unit-edit': 4097 }), { code: 'invalid_value', flag: 'max-refs-org-unit-edit' });
  for (const limits of [{ report: 0 }, { orgUnitEdit: 13 }, { session: 1 }, { personEdit: 1.5 }]) {
    assert.throws(() => store({ maxRefsByKind: limits }), TypeError);
  }
  const refs = store({ maxRefs: 2, maxRefsByKind: { report: 1 } });
  const parent = parentOf(refs);
  refs.reserve('report', parent);
  refuses(() => refs.reserve('personEdit', parent), 'max-refs', 2, 3);
  refuses(() => refs.reserve('report', parent), 'max-refs', 2, 3);
  const protectedStore = store({ maxRefsByKind: { report: 3 }, maxProtectedKeys: 2 });
  const protectedParent = parentOf(protectedStore);
  protectedStore.reserve('report', protectedParent);
  assert.throws(() => protectedStore.reserve('report', protectedParent), (error: KernelError) =>
    error.code === 'ref_capacity' && error.limit === undefined);
});

test('предпросмотр выдаёт только заданные видовые пределы и общий, хеш и выбор неизменны', async () => {
  const normal = await preview([]);
  const { budgets, ...sameSelection } = await preview([], { 'max-refs': 3, 'max-refs-report': 2, 'max-refs-person-edit': 1 });
  assert.deepEqual(budgets, { 'max-refs': 3, 'max-refs-report': 2, 'max-refs-person-edit': 1 });
  assert.deepEqual(sameSelection, normal);
});
