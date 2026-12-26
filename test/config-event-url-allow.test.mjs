// Только конфигурация в памяти. Не запускать MCP, не вызывать операции или post.
// Настройки — только файл JSON (ключ `event-url-allow` — массив префиксов); флага и слияния с командной строкой нет.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { REGISTRY } from '../src/registry.mjs';
import { parseLaunch, compilePolicy } from '../src/kernel/config.mjs';
import { assertSelectionPin } from '../src/kernel/config-policy.mjs';
import { bootstrap, reportLaunchFailure } from '../src/kernel/bootstrap.mjs';
import * as assembly from '../src/kernel/bootstrap-assembly.mjs';
import { resolveBudgets } from '../src/kernel/limits.mjs';
import { REVISION } from '../src/kernel/revision.mjs';
import { LaunchRefusal, LAUNCH_REFUSAL_CODES } from '../src/kernel/errors.mjs';

const key = 'event-url-allow', op = 'EventsSubscribe', catalog = REVISION.catalog;
const exact = { 'allow-rule': [`name:${op}`] };
const prefix = (tail, host = 'fixture.invalid') => `https://${host}/${tail}`;
const a = prefix('marker-a'), b = prefix('marker-b'), mark = 'marker-';
const h = (v) => createHash('sha256').update(JSON.stringify(v)).digest('hex');
/** Запуск по объекту настроек (файл memory); `preview` — режим предпросмотра. */
const read = (settings = {}, preview = false) => parseLaunch([...(preview ? ['--preview'] : []), '--config=memory'],
  {}, async (path) => { assert.equal(path, 'memory'); return settings; });
const has = (code, name = key) => (e) => e instanceof LaunchRefusal && e.code === code && e.flag === name;
const selection = (launch, registry = REGISTRY) => compilePolicy(launch.config, registry);
function sinks() {
  const text = { out: '', err: '' };
  return { text, host: { output: { on() {}, write(s, cb) { text.out += s; cb(); } },
    diagnostics: { write(s) { text.err += s; } } } };
}
async function preview(settings, registry) {
  const { text, host } = sinks();
  const code = await bootstrap(await read(settings, true), { ...host, registry });
  return { code, ...text };
}
test('baseline: no-list pins for empty, exact and two-name selections; an entry without an operation is not selectable', async (t) => {
  const registry = REGISTRY.map(e => e.name === 'GetVersion' ? { name: e.name } : e);
  const pins = [];
  for (const [names, expectedNames] of [[[], []], [[op], [op]], [[op, 'GetVersion'], [op]], [[op, 'GetDomains'], [op, 'GetDomains']]]) {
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
  const launch = await parseLaunch(['--preview'], {});
  assert.deepEqual([launch.mode, launch.config.catalog, [...launch.config['allow-rule']]], ['preview', catalog, []]);
  assert.deepEqual([...(await read({ ...exact, [key]: [a] })).config[key]], [a]);
  for (const old of ['2026.09-old', '2026.09-other']) await assert.rejects(read({ catalog: old, [key]: [a] }), has('config_invalid_value', 'catalog'));
  await assert.rejects(parseLaunch([`--${key}=${a}`], {}), (e) => e instanceof LaunchRefusal && e.code === 'unknown_flag' && e.flag === undefined);
});
test('canonical: sorted by UTF-16, exact duplicates only; detached frozen copy', async () => {
  const tails = ['A', 'a', 'e\u0301', '\u00e9', '\u{10000}', '\ue000'];
  const expected = tails.map(t => prefix(t));
  const input = [expected[2], ...[...expected].reverse(), expected[0]];
  const launch = await read({ [key]: input });
  assert.ok(Object.isFrozen(launch.config[key]) && JSON.stringify(launch.config[key]) === JSON.stringify(expected));
  input.splice(0);
  assert.equal(launch.config[key].length, expected.length);
  assert.equal((await read({ [key]: expected })).config[key].length, expected.length, 'повторы только точные: разные записи сохраняются');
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
    assert.ok(file.config[key][0] === item);
  }
});
test('invalid literals: the file produces fixed value-free diagnostics', async () => {
  const bad = ['', a.replace('https:', 'HTTPS:'), a.replace('https:', 'ftp:'), 'https://fixture.invalid',
    ...['', 'a@b', '[::::]', '[a1]', '[::1%25zone]', '[::1', 'host:', 'host:0', 'host:65536', 'host:+1', 'host:x'].map(s => prefix(mark, s)),
    prefix('a b'), prefix('\u0085'), prefix('x'.repeat(2049))];
  let first;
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
    [exact, REGISTRY.filter(e => e.name !== 'OpenSession')], [exact, [{ name: op }]],
  ]) {
    const launch = await read({ ...settings, [key]: [a] }, mode);
    assert.throws(() => selection(launch, registry), has('flag_conflict'));
    assert.equal(await bootstrap(launch, { ...host, registry }), 2);
  }
  assert.ok(text.err.includes(key) && !text.err.includes(mark) && !text.out);
});
test('assembly: instance-local readonly dependency, omitted without setting', async () => {
  const configs = await Promise.all([{ [key]: [a] }, { [key]: [b] }, {}].map(extra => read({ endpoint: 'https://fixture.invalid/test.asmx', ...exact, ...extra })));
  assert.equal(typeof assembly.buildExecutorDeps, 'function');
  const deps = configs.map(({ config }) => assembly.buildExecutorDeps(config, REGISTRY, resolveBudgets(config.budgets), {}));
  assert.ok(deps[0].eventUrlAllow === configs[0].config[key] && Object.isFrozen(deps[0].eventUrlAllow));
  assert.ok(deps[1].eventUrlAllow[0] === b && deps[0].eventUrlAllow[0] === a);
  assert.ok(!Object.hasOwn(deps[2], 'eventUrlAllow'));
});
