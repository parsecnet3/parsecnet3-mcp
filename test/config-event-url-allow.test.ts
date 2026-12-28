// Только конфигурация в памяти. Не запускать MCP, не вызывать операции или post.
// Настройки — только файл JSON (ключ `event-url-allow` — массив префиксов); флага и слияния с командной строкой нет.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { PassThrough, Writable } from 'node:stream';
import type { BootstrapHost, JsonObject, KernelConfig, LaunchRefusalCode, LaunchResult, Registry, RegistryEntry } from '../contracts/kernel.d.mts';
import { REGISTRY } from '../src/registry.ts';
import { parseLaunch, compilePolicy } from '../src/kernel/config.ts';
import { assertSelectionPin } from '../src/kernel/config-policy.ts';
import { bootstrap, reportLaunchFailure } from '../src/kernel/bootstrap.ts';
import * as assembly from '../src/kernel/bootstrap-assembly.ts';
import { resolveBudgets } from '../src/kernel/limits.ts';
import { createRefStore } from '../src/kernel/refs.ts';
import { REVISION } from '../src/kernel/revision.ts';
import { LaunchRefusal, LAUNCH_REFUSAL_CODES } from '../src/kernel/errors.ts';

/** A launch that carries a configuration (`preview` or `serve`); `--help` is the one without. */
type Launched = Extract<LaunchResult, { readonly config: KernelConfig }>;
const key = 'event-url-allow', op = 'EventsSubscribe', catalog = REVISION.catalog;
const exact = { 'allow-rule': [`name:${op}`] };
const prefix = (tail: string, host = 'fixture.invalid') => `https://${host}/${tail}`;
const a = prefix('marker-a'), b = prefix('marker-b'), mark = 'marker-';
const h = (v: unknown) => createHash('sha256').update(JSON.stringify(v)).digest('hex');
/** An entry that has a name and no operation (it is not selectable); it keeps the `wsdl` of the registry entry of the same name, which the scenarios only carry along. */
const withoutOperation = (name: string): RegistryEntry => {
  const entry = REGISTRY.find((item) => item.name === name);
  if (entry === undefined) throw new Error(`no ${name} in the registry`);
  return { name, wsdl: entry.wsdl };
};
/** A scenario that reads no configuration file passes this reader: it must never be called. */
const noFile = async (): Promise<never> => { throw new Error('this scenario reads no configuration file'); };
const configured = (launch: LaunchResult): Launched => {
  if (launch.config === null) throw new Error(`the ${launch.mode} launch carries no configuration`);
  return launch;
};
/** The list of the launch; a launch without it is an error of the test. */
const listOf = (launch: Launched): readonly string[] => {
  const list = launch.config[key];
  if (list === undefined) throw new Error(`the launch has no ${key}`);
  return list;
};
/** Запуск по объекту настроек (файл memory); `preview` — режим предпросмотра. */
const read = async (settings: JsonObject = {}, preview = false): Promise<Launched> => configured(await parseLaunch([...(preview ? ['--preview'] : []), '--config=memory'],
  {}, async (path) => { assert.equal(path, 'memory'); return settings; }));
const has = (code: LaunchRefusalCode, name = key) => (e: unknown): e is LaunchRefusal => e instanceof LaunchRefusal && e.code === code && e.flag === name;
const selection = (launch: Launched, registry: Registry = REGISTRY) => compilePolicy(launch.config, registry);
function sinks(): { text: { out: string; err: string }; host: BootstrapHost } {
  const text = { out: '', err: '' };
  const collect = (into: 'out' | 'err') => new Writable({ decodeStrings: false, write(chunk, _encoding, callback) { text[into] += String(chunk); callback(); } });
  return { text, host: { env: {}, input: new PassThrough(), output: collect('out'), diagnostics: collect('err') } };
}
async function preview(settings: JsonObject, registry: Registry = REGISTRY) {
  const { text, host } = sinks();
  const code = await bootstrap(await read(settings, true), { ...host, registry });
  return { code, ...text };
}
test('baseline: no-list pins for empty, exact and two-name selections; an entry without an operation is not selectable', async (t) => {
  const registry: Registry = REGISTRY.map(e => e.name === 'GetVersion' ? withoutOperation(e.name) : e);
  const pins = [];
  for (const [names, expectedNames] of [[[], []], [[op], [op]], [[op, 'GetVersion'], [op]], [[op, 'GetDomains'], [op, 'GetDomains']]] as const) {
    const launch = await read(names.length ? { 'allow-rule': [`name:${names.join(',')}`] } : {});
    assert.ok(!Object.hasOwn(launch.config, key));
    const actual = selection(launch, registry);
    const selected = [...expectedNames].sort();
    assert.deepEqual(actual.selected, selected);
    assert.equal(actual.hash, h({ catalog, revision: REVISION.sha256, selected }));
    pins.push(actual.hash);
  }
  t.diagnostic(`old-pins ${pins.join(' ')}`);
});
test('single catalog: the file needs no catalog; the list key needs no catalog; old catalogs refuse; the command line has no list flag', async () => {
  const launch = configured(await parseLaunch(['--preview'], {}, noFile));
  assert.deepEqual([launch.mode, launch.config.catalog, [...launch.config['allow-rule']]], ['preview', catalog, []]);
  assert.deepEqual([...listOf(await read({ ...exact, [key]: [a] }))], [a]);
  for (const old of ['2026.09-old', '2026.09-other']) await assert.rejects(read({ catalog: old, [key]: [a] }), has('config_invalid_value', 'catalog'));
  await assert.rejects(parseLaunch([`--${key}=${a}`], {}, noFile), (e) => e instanceof LaunchRefusal && e.code === 'unknown_flag' && e.flag === undefined);
});
test('canonical: sorted by UTF-16, exact duplicates only; detached frozen copy', async () => {
  const tails = ['A', 'a', 'e\u0301', '\u00e9', '\u{10000}', '\ue000'] as const;
  const expected = tails.map(t => prefix(t));
  const input = [prefix(tails[2]), ...[...expected].reverse(), prefix(tails[0])];
  const launch = await read({ [key]: input });
  assert.ok(Object.isFrozen(listOf(launch)) && JSON.stringify(listOf(launch)) === JSON.stringify(expected));
  input.splice(0);
  assert.equal(listOf(launch).length, expected.length);
  assert.equal(listOf(await read({ [key]: expected })).length, expected.length, 'повторы только точные: разные записи сохраняются');
});
test('no merge: the order and the repetition of the same set give the same result; a changed set changes the pin', async () => {
  const one = selection(await read({ ...exact, [key]: [b, a] })), two = selection(await read({ ...exact, [key]: [a, b, a] })), three = selection(await read({ ...exact, [key]: [a] }));
  assert.equal(one.hash, two.hash);
  assert.notEqual(one.hash, three.hash);
});
test('read stage: empty item, empty array and invalid container are distinct', async () => {
  await assert.rejects(read({ ...exact, [key]: [''] }), has('event_url_invalid'));
  for (const value of [[], null, {}, a, 5]) await assert.rejects(read({ ...exact, [key]: value }), has('config_invalid_value'));
  await assert.rejects(read({ ...exact, [key]: [1] }), has('event_url_invalid'));
  assert.ok(LAUNCH_REFUSAL_CODES.includes('event_url_invalid'));
});
test('literal grammar: accepted boundaries without normalization', async () => {
  const lead = prefix(''), limit = lead + '\u{10000}'.repeat(2048 - lead.length);
  const items = [limit, prefix('marker-%2F', '[2001:DB8::a]:00001'), prefix('', '[::1]:65535'), prefix('x').replace('https:', 'http:')];
  for (const item of items) {
    const file = await read({ [key]: [item] });
    assert.ok(listOf(file)[0] === item);
  }
});
test('invalid literals: the file produces fixed value-free diagnostics', async () => {
  const bad = ['', a.replace('https:', 'HTTPS:'), a.replace('https:', 'ftp:'), 'https://fixture.invalid',
    ...['', 'a@b', '[::::]', '[a1]', '[::1%25zone]', '[::1', 'host:', 'host:0', 'host:65536', 'host:+1', 'host:x'].map(s => prefix(mark, s)),
    prefix('a b'), prefix('\u0085'), prefix('x'.repeat(2049))];
  let first: string | undefined;
  for (const value of bad) {
    await assert.rejects(read({ [key]: [value] }), e => {
      if (!has('event_url_invalid')(e)) return false;
      const { host, text } = sinks();
      assert.equal(reportLaunchFailure(e, host), 2);
      first ??= text.err;
      assert.equal(text.err, first);
      assert.ok(text.err.includes(`ключ ${key}`) && !text.err.includes('fixture.invalid') && !text.err.includes(mark));
      assert.deepEqual(Object.keys(e).sort(), ['code', 'flag', 'name']);
      return true;
    });
  }
});
test('pin: full inner digest after selected; unchanged name-list delta', async () => {
  const selected = [op], previous = { 'previous-selection': selected };
  const one = selection(await read({ ...exact, [key]: [b, a, a], ...previous }));
  const two = selection(await read({ ...exact, [key]: [a], ...previous }));
  assert.equal(one.hash, h({ catalog, revision: REVISION.sha256, selected, eventUrlAllowSha256: h([a, b]) }));
  assert.notEqual(one.hash, two.hash);
  assert.deepEqual(two.delta, { added: [], removed: [] });
  assert.deepEqual(one.rows, two.rows);
  assert.doesNotThrow(() => assertSelectionPin(one, {}));
  assert.throws(() => assertSelectionPin(two, { 'expect-selection': one.hash }), has('pin_mismatch', 'expect-selection'));
});
test('preview: unique count, short digest, no literal or full digest; mismatched pin only refused in serve', async () => {
  const pin = '0'.repeat(64);
  const result = await preview({ ...exact, [key]: [b, a, a], 'expect-selection': pin });
  assert.equal(result.code, 0);
  assert.ok(![mark, 'fixture.invalid', h([a, b])].some(s => (result.err + result.out).includes(s)));
  const row = JSON.parse(result.out);
  assert.deepEqual(row.eventUrlAllow, { present: true, count: 2, sha256Prefix: h([a, b]).slice(0, 12) });
  assert.equal(row.hash.length, 64);
  const absent = JSON.parse((await preview(exact)).out);
  assert.deepEqual(absent.eventUrlAllow, { present: false, count: 0, sha256Prefix: null });
  const { host, text } = sinks();
  assert.equal(await bootstrap(await read({ ...exact, [key]: [a], 'expect-selection': pin }), host), 2);
  assert.ok(text.err.includes('expect-selection') && !text.err.includes(mark) && !text.out);
});
test('scope: final executable subscription required in preview and serve', async () => {
  const { host, text } = sinks();
  for (const mode of [false, true]) for (const [settings, registry] of [
    [{}, REGISTRY], [{ 'allow-rule': ['name:EventsUnsubscribeUrl'] }, REGISTRY],
    [{ 'allow-rule': ['name:EventsSubscribeCheck'] }, REGISTRY], [{ ...exact, 'deny-rule': ['name:EventsSubscribe'] }, REGISTRY],
    [exact, REGISTRY.filter(e => e.name !== 'OpenSession')], [exact, [withoutOperation(op)]],
  ] satisfies readonly (readonly [JsonObject, Registry])[]) {
    const launch = await read({ ...settings, [key]: [a] }, mode);
    assert.throws(() => selection(launch, registry), has('flag_conflict'));
    assert.equal(await bootstrap(launch, { ...host, registry }), 2);
  }
  assert.ok(text.err.includes(key) && !text.err.includes(mark) && !text.out);
});
test('assembly: instance-local readonly dependency, omitted without setting', async () => {
  const configs = await Promise.all([{ [key]: [a] }, { [key]: [b] }, {}].map(extra => read({ endpoint: 'https://fixture.invalid/test.asmx', ...exact, ...extra })));
  assert.equal(typeof assembly.buildExecutorDeps, 'function');
  const refs = createRefStore({ maxRefs: 1, ttlMs: 1000, now: () => 0, random: (bytes) => new Uint8Array(bytes) });
  const deps = configs.map(({ config }) => assembly.buildExecutorDeps(config, REGISTRY, resolveBudgets(config.budgets), refs));
  const [first, second, third] = deps, [firstConfig] = configs;
  if (first === undefined || second === undefined || third === undefined || firstConfig === undefined) throw new Error('the three launches built no three dependency sets');
  assert.ok(first.eventUrlAllow === firstConfig.config[key] && Object.isFrozen(first.eventUrlAllow));
  assert.ok(second.eventUrlAllow?.[0] === b && first.eventUrlAllow?.[0] === a);
  assert.ok(!Object.hasOwn(third, 'eventUrlAllow'));
});
