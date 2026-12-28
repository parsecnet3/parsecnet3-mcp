// Слой запуска и настроек: parseLaunch — единственный источник настроек JSON-файл `--config`; командная строка — только `--config`, `--preview`, `--help`.
// Режимы, закрытая схема и бюджеты, файл, предпросмотр, HTTP-матрица, реквизиты, compilePolicy (выбор), справка и сообщения отказов.
// Ожидания строятся независимо от испытуемого кода. Реальных адресов и реквизитов нет.
// limits.ts: загрузчик (limits-hook.ts) может подставить двойник модуля; с настоящим модулем тест работает без подмены.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import test from 'node:test';
import type { BudgetKey, CaReader, ConfigReader, Credentials, FrozenSelection, JsonObject, KernelConfig, LaunchRefusalCode, Lifecycle, Operation, PolicyRow, Registry, RegistryEntry, Revision, RevisionRow, SelectionDelta, SessionClass, StartEnv } from '../contracts/kernel.d.mts';
import { installLimitsDouble } from './helpers/limits-hook.ts';
import { BUDGET_TABLE, budgetDefaults } from './helpers/launch-budget-table.ts';
import { makeTempDir, removeTempDir, writeInside } from './helpers/temp-tree.ts';

type Launched = { readonly mode: 'preview' | 'serve'; readonly config: KernelConfig };
type Previewed = { readonly config: KernelConfig & { readonly endpointInfo: NonNullable<KernelConfig['endpointInfo']> } };
type Populated = { readonly config: KernelConfig & { readonly 'event-url-allow': readonly [string, ...string[]]; readonly 'previous-selection': readonly string[]; readonly credentials: NonNullable<Credentials> } };
type BudgetRow = { readonly flag: BudgetKey; readonly default: number | readonly number[] | undefined; readonly min: number; readonly max: number; readonly unit: string };
type Refusal = InstanceType<typeof LaunchRefusal>;
type StubOperation = Pick<Operation, 'sessionClass' | 'internalDeps' | 'lifecycle'>;

installLimitsDouble();
const { parseLaunch, compilePolicy } = await import('../src/kernel/config.ts');
const { readConfigFile } = await import('../src/kernel/config-file.ts');
const { assertLaunchFit, assertSelectionPin, assertSelectionServable } = await import('../src/kernel/config-policy.ts');
const { describeRefusal, helpText, launchWarnings } = await import('../src/kernel/config-help.ts');
const { LAUNCH_REFUSAL_CODES, LaunchRefusal, KernelError, toToolFailure } = await import('../src/kernel/errors.ts');
const { BUDGET_SPECS } = await import('../src/kernel/limits.ts');
const { REGISTRY } = await import('../src/registry.ts');

const SECRET = 'SYNTH-SECRET-VALUE-91';
const ENDPOINT = 'https://127.0.0.1:8443/IntegrationService.asmx';
const noRead = async () => { assert.fail('файл читаться не должен'); };
const reader = (files: Readonly<Record<string, unknown>>) => async (path: string) => { if (!(path in files)) throw new LaunchRefusal({ code: 'config_unreadable', flag: 'config' }); return files[path] as JsonObject; };   // `as`: в `files` нарочно лежат и не-объекты (массив, null, строка) — проверка формы файла принадлежит `parseLaunch`
/** Сырой argv: настройки — только через `files` (путь → объект). */
const launch = (args: readonly string[], { env = {}, files = {}, ca }: { env?: StartEnv | undefined; files?: Readonly<Record<string, unknown>>; ca?: CaReader | undefined } = {}) => parseLaunch(args, env, reader(files), ca) as Promise<Launched>;   // `as`: кроме проверок справки, запуск здесь — `preview` или `serve` с настройками
/** Запуск по объекту настроек (файл c.json); `args` — прочие аргументы командной строки (`--preview`). */
const run = (settings: unknown = {}, { args = [], env = {}, ca }: { args?: readonly string[]; env?: StartEnv | undefined; ca?: CaReader | undefined } = {}) => launch(['--config=c.json', ...args], { env, files: { 'c.json': settings }, ca });
const refusal = (code: LaunchRefusalCode, flag: string | undefined) => (error: unknown) => error instanceof LaunchRefusal && error.code === code && error.flag === flag && !JSON.stringify({ ...error, message: error.message }).includes(SECRET);
const refuses = (promise: Promise<unknown>, code: LaunchRefusalCode, flag: string | undefined) => assert.rejects(promise, refusal(code, flag));

test('таблица бюджетов: настоящая (или двойник модуля) BUDGET_SPECS совпадает с независимой таблицей §5 по имени, умолчанию и диапазону', () => {
  assert.deepEqual(BUDGET_SPECS.map(({ flag, default: d, min, max, unit }) => ({ flag, default: d, min, max, unit })), BUDGET_TABLE.map((row) => ({ ...row })));
});

test('only_three_cli_flags: командная строка принимает только --config=<путь>, --preview, --help; прежние флаги, позиционные и неизвестные — unknown_flag без имени и значения', async () => {
  for (const args of [[], ['--preview'], ['--config=c.json'], ['--preview', '--config=c.json'], ['--config=c.json', '--preview']]) {
    const result = await run({}, { args: args.filter((arg) => arg !== '--config=c.json') });
    assert.equal(result.mode, args.includes('--preview') ? 'preview' : 'serve', args.join(' '));
  }
  const old = ['catalog', 'allow-rule', 'deny-rule', 'local', 'internal-session', 'endpoint', 'domain', 'soap', 'allow-insecure-http', 'allow-remote-http', 'service-messages',
    'credential-reflection', 'expect-selection', 'username', 'password', 'event-url-allow', 'tls-ca-file', ...BUDGET_TABLE.map((row) => row.flag)];
  for (const name of old) {
    await refuses(parseLaunch([`--${name}=${SECRET}`], {}, noRead), 'unknown_flag', undefined);
    await refuses(parseLaunch([`--${name}`], {}, noRead), 'unknown_flag', undefined);
    await refuses(parseLaunch(['--help', `--${name}=${SECRET}`], {}, noRead), 'unknown_flag', undefined);   // даже рядом с --help
    await refuses(parseLaunch(['--config=c.json', `--${name}=${SECRET}`], {}, noRead), 'unknown_flag', undefined);
  }
  for (const arg of [SECRET, `-x${SECRET}`, `--bogus-${SECRET}=1`, `--${SECRET}`, '-', '--', '--Config=c.json', '--config:c.json', '---preview']) {
    await refuses(parseLaunch(['--help', arg], {}, noRead), 'unknown_flag', undefined);
    await refuses(parseLaunch([arg], {}, noRead), 'unknown_flag', undefined);
  }
  // сообщение отказа не содержит ни имени, ни значения старого флага
  const text = describeRefusal(new LaunchRefusal({ code: 'unknown_flag' }));
  assert.match(text, /^Ошибка запуска \[unknown_flag\]: неизвестный флаг или позиционный аргумент\. Подсказка: .*--config.*--preview.*--help/);
  assert.ok(!text.includes(SECRET));
  // дубли, пустые и недопустимые значения у трёх флагов
  await refuses(launch(['--preview', '--preview']), 'duplicate_flag', 'preview');
  await refuses(launch(['--help', '--help']), 'duplicate_flag', 'help');
  await refuses(launch(['--config=a.json', '--config=a.json'], { files: { 'a.json': {} } }), 'duplicate_flag', 'config');
  await refuses(launch(['--config']), 'missing_value', 'config');
  await refuses(launch(['--config=']), 'missing_value', 'config');
  await refuses(launch(['--preview=yes']), 'invalid_value', 'preview');
  await refuses(parseLaunch(['--help=1'], {}, noRead), 'invalid_value', 'help');
  await refuses(launch(['--config=a\u0000b']), 'invalid_value', 'config');
  await refuses(launch([`--config=${'p'.repeat(5000)}`]), 'invalid_value', 'config');
  await refuses(launch(Array(513).fill('--preview')), 'invalid_value', undefined);
  await refuses(launch(['--config=missing.json']), 'config_unreadable', 'config');
});

test('help_without_file: --help не читает файл и не проверяет настройки; значение у --help — отказ; в результате нет настроек', async () => {
  for (const args of [['--help'], ['--help', '--config=missing.json'], ['--config=missing.json', '--help'], ['--help', '--preview'], ['--preview', '--help', '--config=c.json']]) {
    assert.deepEqual(await parseLaunch(args, {}, noRead), { mode: 'help', config: null }, args.join(' '));
  }
  const text = helpText();
  for (const key of ['--config=ПУТЬ', '--preview', '--help', 'tls-ca-file', 'NODE_EXTRA_CA_CERTS', '"username"', '"password"', 'allow-insecure-http', 'allow-remote-http', 'budgets']) assert.ok(text.includes(key), key);
  assert.doesNotMatch(text, /--(?:endpoint|username|password|allow-rule|catalog)/, 'прежних флагов в справке нет');
});

test('единый каталог и пустой запуск: без --config — сервер с пустым выбором и без сети (файл по умолчанию не ищется); ключ catalog необязателен', async () => {
  const plain = await launch([]);
  assert.equal(plain.mode, 'serve');
  assert.equal(plain.config.catalog, '2026.09');
  assert.deepEqual([...plain.config['allow-rule']], []);
  assert.equal(plain.config.endpoint, undefined);
  assert.equal(plain.config.credentials, null);
  assert.deepEqual(await launch(['--preview']), { mode: 'preview', config: (await launch(['--preview'])).config });
  assert.equal(((await launch(['--preview'])) as Previewed).config.endpointInfo.scheme, 'absent');   // `as`: у предпросмотра `endpointInfo` есть всегда
  assert.deepEqual(plain, await run({ catalog: '2026.09' }), 'ключ catalog = умолчанию');
  assert.deepEqual([...(await run({ 'allow-rule': ['all'], soap: '1.2' })).config['allow-rule']], ['all'], 'каталог в файле указывать не нужно');
});

test('old_catalog_rejected: прежние значения каталога (-a, -b, иные, не строка) — config_invalid_value по ключу catalog с подсказкой «каталог — 2026.09»; в CLI --catalog больше нет', async () => {
  for (const value of ['2026.09-a', '2026.09-b', '2026.09-old', '2026.09-other', '2026.10', 'latest', '', 2026.09, null, true, ['2026.09']]) {
    await refuses(run({ catalog: value }), 'config_invalid_value', 'catalog');
  }
  assert.equal((await run({ catalog: '2026.09' })).config.catalog, '2026.09');
  for (const arg of ['--catalog=2026.09', '--catalog=2026.09-a', '--catalog=2026.09-b']) await refuses(parseLaunch([arg], {}, noRead), 'unknown_flag', undefined);
  assert.match(describeRefusal(new LaunchRefusal({ code: 'revision_mismatch', flag: 'catalog' })), /^Ошибка запуска \[revision_mismatch\]: ключ catalog: .+\. Подсказка: каталог — 2026\.09/);
  // значение из файла: тот же смысл и та же подсказка, без эха значения
  const error = await run({ catalog: '2026.09-b' }).then(() => null, (caught) => caught);
  assert.match(describeRefusal(error), /^Ошибка запуска \[config_invalid_value\]: ключ catalog: каталог не соответствует редакции сборки\. Подсказка: каталог — 2026\.09; ключ catalog можно не указывать/);
});

test('значения по умолчанию: пустые настройки — сервер без выбора, бюджеты из таблицы, реквизитов нет, ничего лишнего', async () => {
  for (const { mode, config } of [await launch([]), await run({})]) {
    assert.equal(mode, 'serve');
    assert.deepEqual({ ...config, budgets: { ...config.budgets } }, {
      catalog: '2026.09', 'allow-rule': [], 'deny-rule': [], 'internal-session': 'deny', soap: '1.1', 'allow-insecure-http': false, 'allow-remote-http': false,
      'service-messages': 'show', 'credential-reflection': 'exact', budgets: budgetDefaults(), credentials: null,
    });
    for (const key of ['local', 'endpoint', 'domain', 'expect-selection', 'previous-selection', 'tlsCa', 'credentialsStatus', 'endpointInfo']) assert.equal(key in config, false, key);
    assert.ok(Object.isFrozen(config) && Object.isFrozen(config.budgets) && Object.isFrozen(config['allow-rule']) && Object.isFrozen(config.budgets['timeout-ms']));
  }
});

test('json_only_schema_and_budgets: все ключи схемы принимаются; бюджеты — только budgets.X числами JSON; корневые бюджеты, строки, дроби, неизвестные поля — отказ без эха', async () => {
  const full = {
    catalog: '2026.09', 'allow-rule': ['domain:schedule', 'name:A,B'], 'deny-rule': ['risk:destructive'], local: 'matrix_status', 'internal-session': 'allow', endpoint: ENDPOINT, domain: '', soap: '1.2',
    'allow-insecure-http': false, 'allow-remote-http': false, 'service-messages': 'hide', 'credential-reflection': 'substring', 'expect-selection': 'f'.repeat(64),
    'event-url-allow': ['https://fixture.invalid/b', 'https://fixture.invalid/a'], 'previous-selection': ['GetHolidays'], username: 'u1', password: 'p1',
    budgets: { 'rate-limit-login': 0, 'rate-limit': 3600, 'timeout-ms': [1, 300000, 150], 'max-input-bytes': 1024, 'snapshot-bytes': 0, 'max-refs': 7, 'ref-ttl': 9 },
  };
  const { config } = await run(full) as Populated;   // `as`: в `full` заданы все ключи схемы
  assert.deepEqual([[...config['allow-rule']], [...config['deny-rule']], config.local, config['internal-session'], config.endpoint, config.domain, config.soap, config['service-messages'],
    config['credential-reflection'], config['expect-selection'], [...config['event-url-allow']], [...config['previous-selection']]],
  [['domain:schedule', 'name:A,B'], ['risk:destructive'], 'matrix_status', 'allow', ENDPOINT, '', '1.2', 'hide', 'substring', 'f'.repeat(64), ['https://fixture.invalid/a', 'https://fixture.invalid/b'], ['GetHolidays']]);
  assert.deepEqual([config.budgets['rate-limit-login'], config.budgets['rate-limit'], [...config.budgets['timeout-ms']], config.budgets['max-input-bytes'], config.budgets['snapshot-bytes'], config.budgets['max-refs'], config.budgets['ref-ttl'], config.budgets['xml-max-depth']],
    [0, 3600, [1, 300000, 150], 1024, 0, 7, 9, 64]);
  assert.equal(config.credentials.username, 'u1');
  // границы бюджетов: min и max принимаются; min-1/max+1, строки, дроби, знаки, null, булевы — config_invalid_value по имени бюджета
  for (const { flag, default: def, min, max } of BUDGET_TABLE as readonly BudgetRow[]) {   // `as`: строки таблицы helper'а выведены широко (`string | number | number[] | undefined`)
    const single = flag !== 'timeout-ms';
    const value = (n: number | string) => (single ? n : [n, n, n]);
    const ok = await run({ budgets: { [flag]: value(min) } });
    assert.deepEqual(single ? ok.config.budgets[flag] : [...(ok.config.budgets[flag] as readonly number[])], value(min), `${flag} min`);
    const top = await run({ budgets: { ...(def === undefined ? { 'max-refs': max } : {}), [flag]: value(max) } });
    assert.deepEqual(single ? top.config.budgets[flag] : [...(top.config.budgets[flag] as readonly number[])], value(max), `${flag} max`);
    const bad = [value(max + 1), value(String(min)), value(min + 0.5), value(-1), null, true, 'abc', {}];
    if (min > 0) bad.push(value(min - 1));
    for (const item of bad) await refuses(run({ budgets: { [flag]: item } }), 'config_invalid_value', flag);
    await refuses(run({ [flag]: value(min) }), 'config_unknown_key', undefined);               // корневой бюджет — не ключ схемы
  }
  for (const item of [[1, 2], [1, 2, 3, 4], '1,2,3', [1, '2', 3], [1, 2, 300001]]) await refuses(run({ budgets: { 'timeout-ms': item } }), 'config_invalid_value', 'timeout-ms');
  await refuses(run({ budgets: { nope: 1 } }), 'config_unknown_key', undefined);
  await refuses(run({ budgets: { [`x${SECRET}`]: 1 } }), 'config_unknown_key', undefined);
  for (const item of [[], 'x', null, 5]) await refuses(run({ budgets: item }), 'config_invalid_value', 'budgets');
  await refuses(run({ budgets: { 'max-refs': 5, 'max-refs-report': 6 } }), 'config_invalid_value', 'max-refs-report');
  // закрытая схема: неизвестные и секретные имена, типы, формы строк; ни имя, ни значение не отражаются
  const bad = (content: unknown, code: LaunchRefusalCode, flag: string | undefined) => refuses(run(content), code, flag);
  await bad({ bogus: 1 }, 'config_unknown_key', undefined);
  await bad({ [`x${SECRET}`]: 1 }, 'config_unknown_key', undefined);
  await bad({ config: 'other.json' }, 'config_unknown_key', undefined);
  await bad({ preview: true }, 'config_unknown_key', undefined);
  await bad({ Username: SECRET }, 'config_unknown_key', undefined);
  for (const key of ['token', 'Secret', 'api-key', 'credentials', 'Authorization', 'user', 'passwd']) await bad({ [key]: SECRET }, 'config_secret_key', undefined);
  await bad({ soap: 1.1 }, 'config_invalid_value', 'soap');
  await bad({ soap: '2.0' }, 'config_invalid_value', 'soap');
  await bad({ local: 'other' }, 'config_invalid_value', 'local');
  await bad({ 'internal-session': 'maybe' }, 'config_invalid_value', 'internal-session');
  await bad({ 'service-messages': 'none' }, 'config_invalid_value', 'service-messages');
  await bad({ 'credential-reflection': 'all' }, 'config_invalid_value', 'credential-reflection');
  await bad({ 'allow-rule': 'all' }, 'config_invalid_value', 'allow-rule');
  await bad({ 'allow-rule': [''] }, 'config_invalid_value', 'allow-rule');
  await bad({ 'allow-rule': Array(513).fill('all') }, 'config_invalid_value', 'allow-rule');
  for (const rule of ['x', 'name:', 'name:A,,B', 'name:A;name:B', 'color:red', 'all;risk:read', 'name:A,A', 'name:a b']) await bad({ 'deny-rule': [rule] }, 'config_invalid_value', 'deny-rule');
  await bad({ 'allow-insecure-http': 'yes' }, 'config_invalid_value', 'allow-insecure-http');
  await bad({ 'allow-remote-http': 1 }, 'config_invalid_value', 'allow-remote-http');
  for (const pin of ['xyz', 'ABC', 'a'.repeat(63), 'a'.repeat(65), 5]) await bad({ 'expect-selection': pin }, 'config_invalid_value', 'expect-selection');
  await bad({ domain: 5 }, 'config_invalid_value', 'domain');
  await bad({ domain: 'd'.repeat(257) }, 'config_invalid_value', 'domain');
  await bad({ domain: 'a\nb' }, 'config_invalid_value', 'domain');
  await bad({ endpoint: 5 }, 'config_invalid_value', 'endpoint');
  await bad({ endpoint: '' }, 'config_invalid_value', 'endpoint');
  await bad({ 'event-url-allow': [] }, 'config_invalid_value', 'event-url-allow');
  await bad({ 'event-url-allow': 'https://h/' }, 'config_invalid_value', 'event-url-allow');
  await bad({ 'previous-selection': [{ name: 'A' }] }, 'config_invalid_value', 'previous-selection');
  await bad({ 'previous-selection': 'GetA' }, 'config_invalid_value', 'previous-selection');
  await bad([], 'config_invalid_value', 'config');
  await bad(null, 'config_invalid_value', 'config');
  await bad('text', 'config_invalid_value', 'config');
});

test('escaped_duplicate_rejected: дубль ключа через escape и на любом уровне — config_duplicate_key; ни имя ключа, ни значения в отказ и сообщение не попадают', async () => {
  const dir = makeTempDir('pn3-dup-');
  try {
    const cases = [
      '{"allow-rule":[],"\\u0061llow-rule":[]}',
      `{"password":"${SECRET}-one","\\u0070assword":"${SECRET}-two"}`,
      `{"budgets":{"max-refs":5,"max\\u002drefs":6},"x${SECRET}":1}`,
      `{"a${SECRET}":1,"\\u0061${SECRET}":2}`,
      '{"catalog":"2026.09","catalog":"2026.09"}',
      '{"budgets":{"timeout-ms":[1,2,3]},"budgets":{}}',
    ];
    for (const [index, text] of cases.entries()) {
      const path = join(dir, `dup${index}.json`);
      writeInside(dir, `dup${index}.json`, text);
      const error = await parseLaunch([`--config=${path}`], {}, readConfigFile).then(() => null, (caught) => caught);
      assert.ok(refusal('config_duplicate_key', 'config')(error), `случай ${index}`);
      const message = describeRefusal(error);
      assert.match(message, /^Ошибка запуска \[config_duplicate_key\]: флаг --config: в файле настроек повторяется ключ\. Подсказка: /);
      assert.ok(!message.includes(SECRET) && !message.includes('password') && !message.includes('allow-rule') && !message.includes(path), `случай ${index}: без эха`);
    }
  } finally {
    removeTempDir(dir);
  }
});

test('предпросмотр: без пары и адреса в настройках запуска; endpoint проверяется (HTTP-матрица), но не хранится; схема и разрешения HTTP доступны; адрес не отражается', async () => {
  const files = { endpoint: ENDPOINT, domain: 'D', 'allow-rule': ['all'] };
  const { mode, config } = await run(files, { args: ['--preview'] });
  assert.equal(mode, 'preview');
  assert.ok(!('endpoint' in config) && !('credentials' in config) && config.credentialsStatus === 'absent');
  assert.deepEqual({ ...config.endpointInfo }, { scheme: 'https', loopback: true });
  assert.ok(!JSON.stringify(config).includes('127.0.0.1'));
  assert.deepEqual([...config['allow-rule']], ['all']);
  const http = await run({ endpoint: 'http://127.0.0.1:9/S.asmx', 'allow-insecure-http': true }, { args: ['--preview'] });
  assert.deepEqual([{ ...http.config.endpointInfo }, http.config['allow-insecure-http'], http.config['allow-remote-http']], [{ scheme: 'http', loopback: true }, true, false]);
  await refuses(run({ endpoint: 'http://127.0.0.1:9/S.asmx' }, { args: ['--preview'] }), 'insecure_http_denied', 'allow-insecure-http');
  await refuses(run({ endpoint: 'bad' }, { args: ['--preview'] }), 'invalid_endpoint', 'endpoint');
  // предпросмотр показывает хеш и при любом пине: пин проверяет только запуск serve; без пары, адреса и пина запуск предпросмотра допустим
  assert.equal((await run({ 'expect-selection': '0'.repeat(64) }, { args: ['--preview'] })).config['expect-selection'], '0'.repeat(64));
  assert.equal((await run({}, { args: ['--preview'], env: { NODE_TLS_REJECT_UNAUTHORIZED: '0' } })).mode, 'preview');
});

test('сочетания ключей: список подписки допустим только по итоговому выбору; пара — целиком (один из двух ключей — credentials_required)', async () => {
  await refuses(run({ 'allow-rule': ['name:GetVersion'], 'event-url-allow': ['https://h.invalid/x'] }).then((r) => compilePolicy(r.config, REGISTRY)), 'flag_conflict', 'event-url-allow');
  await refuses(run({ username: 'u' }), 'credentials_required', 'password');
  await refuses(run({ password: 'p' }), 'credentials_required', 'username');
});

test('HTTP-матрица запуска: HTTPS; loopback HTTP — один ключ; удалённый HTTP — оба; нарушения — точные коды; TLS-проверка окружением не отключается', async () => {
  const ok = async (settings: unknown, env?: StartEnv) => (await run(settings, { env })).config;
  assert.equal((await ok({ endpoint: ENDPOINT })).endpoint, ENDPOINT);
  for (const host of ['127.0.0.1:9', '[::1]:9']) {
    const url = `http://${host}/S.asmx`;
    await refuses(run({ endpoint: url }), 'insecure_http_denied', 'allow-insecure-http');
    assert.equal((await ok({ endpoint: url, 'allow-insecure-http': true })).endpoint, url);
    assert.equal((await ok({ endpoint: url, 'allow-insecure-http': true, 'allow-remote-http': true }))['allow-remote-http'], true);
  }
  for (const url of ['http://example.test/S.asmx', 'http://localhost:9/S.asmx', 'http://203.0.113.10/S.asmx', 'http://127.0.0.2/S.asmx', 'http://[::2]/S.asmx']) {
    await refuses(run({ endpoint: url }), 'insecure_http_denied', 'allow-insecure-http');
    await refuses(run({ endpoint: url, 'allow-insecure-http': true }), 'remote_http_denied', 'allow-remote-http');
    assert.equal((await ok({ endpoint: url, 'allow-insecure-http': true, 'allow-remote-http': true })).endpoint, url);
    await refuses(run({ endpoint: url, 'allow-remote-http': true }), 'flag_conflict', 'allow-remote-http');
  }
  await refuses(run({ endpoint: ENDPOINT, 'allow-insecure-http': true }), 'flag_conflict', 'allow-insecure-http');
  await refuses(run({ endpoint: ENDPOINT, 'allow-insecure-http': true, 'allow-remote-http': true }), 'flag_conflict', 'allow-insecure-http');
  await refuses(run({ 'allow-remote-http': true }), 'flag_conflict', 'allow-remote-http');
  for (const url of ['ftp://h/S.asmx', 'https://h/S.asmx?x=1', 'https://u:p@h/S.asmx', 'https://h/S.asmx#f', 'https://h/a/../S.asmx', 'https://h/S.txt', 'https://h:0/S.asmx', 'https://h:65536/S.asmx',
    'https://127.1/S.asmx', 'https://0x7f.0.0.1/S.asmx', 'https://h/%41.asmx', 'https://h\\S.asmx', 'https://', 'HTTPS://h/S.asmx', 'https://h//S.asmx', 'https://h/S.asmx ']) {
    await refuses(run({ endpoint: url }), 'invalid_endpoint', 'endpoint');
    await refuses(run({ endpoint: url, 'allow-insecure-http': true }), 'invalid_endpoint', 'endpoint');
  }
  await refuses(run({ endpoint: ENDPOINT }, { env: { NODE_TLS_REJECT_UNAUTHORIZED: '0' } }), 'tls_verification_disabled', undefined);
  await refuses(run({ endpoint: ENDPOINT }, { env: { node_tls_reject_unauthorized: '0' } }), 'tls_verification_disabled', undefined);
  assert.equal((await ok({ endpoint: ENDPOINT }, { NODE_TLS_REJECT_UNAUTHORIZED: '1' })).endpoint, ENDPOINT);
});

// ───────── compilePolicy ─────────
const REV: Revision = Object.freeze({
  catalog: '2026.09', sha256: 'b'.repeat(64),
  rowFor(name: string) { return ROWS[name]; }, names() { return Object.keys(ROWS); },
});
const ROWS: Record<string, RevisionRow> = {
  GetA: { domain: 'schedule', risk: 'read', data: ['holiday'] }, GetB: { domain: 'schedule', risk: 'read', data: ['holiday', 'mixed'] },
  DelC: { domain: 'org-unit', risk: 'destructive', data: ['organization'] }, OpenRep: { domain: 'events', risk: 'read', data: ['event-history'] },
  CountRep: { domain: 'events', risk: 'read', data: ['event-history'] }, Absent1: { domain: 'org-unit', risk: 'write', data: ['organization', 'mixed'] },
  OpenSession: { domain: 'session', risk: 'session', data: ['session'] }, OpenSessionWithInLocale: { domain: 'session', risk: 'session', data: ['session'] },
  ContinueSession: { domain: 'session', risk: 'session', data: ['session'] }, CloseSession: { domain: 'session', risk: 'session', data: ['session'] },
};
const wsdlless = (name: string, extra: { operation?: StubOperation }) => Object.freeze({ name, ...extra }) as RegistryEntry;   // `as`: заглушка записи реестра — проверяются только имя и `operation`
const opOf = (sessionClass: SessionClass, lifecycle?: Lifecycle): StubOperation => Object.freeze({ sessionClass, internalDeps: Object.freeze([]), ...(lifecycle ? { lifecycle } : {}) });
const baseRegistry = (sessionsAccepted: boolean) => Object.freeze([
  wsdlless('GetA', { operation: opOf('S1') }), wsdlless('GetB', { operation: opOf('S1') }), wsdlless('DelC', { operation: opOf('S1') }),
  wsdlless('OpenRep', { operation: opOf('S2', { action: 'open', kind: 'report' }) }), wsdlless('CountRep', { operation: opOf('S2') }), wsdlless('Absent1', {}),
  wsdlless('OpenSession', { operation: opOf('S0', { action: 'open', kind: 'session' }) }),
  wsdlless('OpenSessionWithInLocale', sessionsAccepted ? { operation: opOf('S0', { action: 'open', kind: 'session' }) } : {}),
  wsdlless('ContinueSession', sessionsAccepted ? { operation: opOf('S2', { action: 'touch', kind: 'session' }) } : {}), wsdlless('CloseSession', sessionsAccepted ? { operation: opOf('S2', { action: 'close', kind: 'session' }) } : {}),
]);
const policyConfig = async (allow: readonly string[], deny: readonly string[] = [], extra: Readonly<Record<string, unknown>> = {}) => (await run({ 'allow-rule': allow, 'deny-rule': deny, ...extra })).config;
const compile = async (allow: readonly string[], deny?: readonly string[], registry: Registry = baseRegistry(false), extra?: Readonly<Record<string, unknown>>) => compilePolicy(await policyConfig(allow, deny, extra), registry, REV);
const config1 = (allow: readonly string[], deny: readonly string[] = []) => Object.freeze({ catalog: '2026.09', 'allow-rule': allow, 'deny-rule': deny }) as KernelConfig;   // `as`: неполная конфигурация — compilePolicy и допуски читают только правила
const compilePolicyOf = (allow: readonly string[]) => compilePolicy(config1(allow), baseRegistry(false), REV);
const states = (selection: FrozenSelection) => Object.fromEntries(selection.rows.map((row) => [row.name, row.state]));

test('compilePolicy: оси И, значения оси ИЛИ, allow-правила ИЛИ, deny вычитается первым; data — по любой метке', async () => {
  const names = (selection: FrozenSelection) => [...selection.selected];
  assert.deepEqual(names(await compile(['domain:schedule;risk:read'])), ['GetA', 'GetB']);
  assert.deepEqual(names(await compile(['domain:schedule;risk:destructive'])), []);
  assert.deepEqual(names(await compile(['domain:schedule,org-unit;risk:read,destructive'])), ['DelC', 'GetA', 'GetB']);
  assert.deepEqual(names(await compile(['name:GetA', 'name:DelC'])), ['DelC', 'GetA']);
  assert.deepEqual(names(await compile(['data:mixed;risk:read'])), ['GetB'], 'data: совпадение по любой метке строки');
  assert.deepEqual(names(await compile(['data:mixed,holiday'])), ['GetA', 'GetB']);
  assert.deepEqual(names(await compile(['domain:schedule'], ['name:GetA'])), ['GetB'], 'deny вычитается');
  assert.deepEqual(names(await compile(['all'], ['all'])), []);
  assert.deepEqual(names(await compile(['name:GetA'], ['risk:read', 'name:DelC'])), []);
  assert.deepEqual((await compile(['all'], ['domain:schedule'])).rows.find((row) => row.name === 'GetA'), { name: 'GetA', allow: [1], deny: [1], state: 'not_selected', reason: null });
  assert.deepEqual(((await compile(['domain:org-unit', 'data:organization', 'name:DelC'])).rows.find((row) => row.name === 'DelC') as PolicyRow).allow, [1, 2, 3]);
});

test('compilePolicy: all — реализованные после deny, остаток виден; блокировка S2 до принятия набора операторских сеансов; явное имя без кода или заблокированное — missing_adapter (по allow-rule)', async () => {
  const wide = await compile(['all'], ['name:GetA']);
  assert.deepEqual(states(wide), { GetA: 'not_selected', GetB: 'ready', DelC: 'ready', OpenRep: 'blocked', CountRep: 'blocked', Absent1: 'missing', OpenSession: 'ready', OpenSessionWithInLocale: 'missing', ContinueSession: 'missing', CloseSession: 'missing' });
  assert.deepEqual(wide.rows.filter((row) => row.state === 'blocked').map((row) => row.reason), ['blocked_dependency', 'blocked_dependency']);
  assert.deepEqual(wide.rows.filter((row) => row.state === 'missing').map((row) => row.reason), ['missing_adapter', 'missing_adapter', 'missing_adapter', 'missing_adapter']);
  assert.ok(wide.rows.filter((row) => !['blocked', 'missing'].includes(row.state)).every((row) => row.reason === null));
  assert.equal(wide.requiresPin, true);
  const withL0 = await compile(['all'], [], baseRegistry(true));
  assert.deepEqual(states(withL0), { GetA: 'ready', GetB: 'ready', DelC: 'ready', OpenRep: 'ready', CountRep: 'ready', Absent1: 'missing', OpenSession: 'ready', OpenSessionWithInLocale: 'ready', ContinueSession: 'ready', CloseSession: 'ready' });
  // compilePolicy НЕ отказывает из-за остатка, в том числе явного имени: preview получает строки с различием состояний; отказ serve — отдельный допуск
  const explicitMissing = await compile(['name:Absent1']);
  assert.deepEqual(explicitMissing.rows.find((row) => row.name === 'Absent1'), { name: 'Absent1', allow: [1], deny: [], state: 'missing', reason: 'missing_adapter' });
  assert.throws(() => assertSelectionServable(explicitMissing, config1(['name:Absent1'])), refusal('missing_adapter', 'allow-rule'));
  const explicitBlocked = await compile(['name:OpenRep']);
  assert.deepEqual(explicitBlocked.rows.find((row) => row.name === 'OpenRep'), { name: 'OpenRep', allow: [1], deny: [], state: 'blocked', reason: 'blocked_dependency' });
  assert.throws(() => assertSelectionServable(explicitBlocked, config1(['name:OpenRep'])), refusal('blocked_dependency', 'allow-rule'), 'заблокированное имя — своя причина, не missing_adapter');
  for (const allow of [['name:GetA,Absent1'], ['name:Absent1;risk:write']]) assert.throws(() => assertSelectionServable(compilePolicyOf(allow), config1(allow)), refusal('missing_adapter', 'allow-rule'));
  assert.doesNotThrow(() => assertSelectionServable(wide, config1(['all'])), 'широкий остаток — не отказ');
  assert.doesNotThrow(() => assertSelectionServable(compilePolicy(config1(['name:Absent1'], ['name:Absent1']), baseRegistry(false), REV), config1(['name:Absent1'], ['name:Absent1'])), 'явное имя после deny — не отказ');
  assert.deepEqual((await compile(['name:Absent1'], ['name:Absent1'])).selected, []);
  assert.deepEqual((await compile(['risk:write'])).selected, [], 'широкий остаток не отказ');
  assert.equal(((await compile(['name:OpenRep'], [], baseRegistry(true))).rows.find((row) => row.name === 'OpenRep') as PolicyRow).state, 'ready');   // `as`: строка есть в реестре-образце
  assert.doesNotThrow(() => assertSelectionServable(compilePolicy(config1(['name:OpenRep']), baseRegistry(true), REV), config1(['name:OpenRep'])));
});

test('compilePolicy: состояние строки — готовая операция → заблокированная → нет кода', async () => {
  const entry = (name: string, extra: { operation?: StubOperation }) => wsdlless(name, extra);
  const registry = Object.freeze([
    entry('GetA', { operation: opOf('S1') }),                                                                               // готовая операция → ready
    entry('OpenRep', { operation: opOf('S2', { action: 'open', kind: 'report' }) }),                                         // заблокирована набором операторских сеансов → blocked
    entry('CountRep', { operation: opOf('S2') }),                                                                           // только заблокированная → blocked
    entry('Absent1', {}),                                                                                                    // кода ядра нет → missing
  ]);
  const selection = compilePolicy(config1(['all']), registry, REV);
  assert.deepEqual(selection.rows.map((row) => [row.name, row.state, row.reason]), [['GetA', 'ready', null], ['OpenRep', 'blocked', 'blocked_dependency'], ['CountRep', 'blocked', 'blocked_dependency'], ['Absent1', 'missing', 'missing_adapter']]);
  assert.deepEqual(selection.selected, ['GetA']);
});
test('compilePolicy: запись с операцией ядра выбирается; неизвестные значения осей — invalid_value; редакция не совпала — revision_mismatch', async () => {
  const both = Object.freeze([wsdlless('GetA', { operation: opOf('S1') })]);
  assert.deepEqual((await compile(['name:GetA'], [], both)).selected, ['GetA']);
  await assert.rejects(compile(['domain:nowhere']), refusal('invalid_value', 'allow-rule'));
  await assert.rejects(compile(['risk:read'], ['data:unknown']), refusal('invalid_value', 'deny-rule'));
  await assert.rejects(compile(['name:NoSuchOperation']), refusal('invalid_value', 'allow-rule'));
  await assert.rejects(async () => compilePolicy(await policyConfig(['all']), baseRegistry(false), { ...REV, catalog: '2026.09-x' as never }), refusal('revision_mismatch', 'catalog'));   // `as never`: редакция с чужим каталогом — намеренно не по типу
});

test('compilePolicy: хеш, пин, дельта — хеш от редакции и отсортированных имён; порядок правил не влияет; дельта только added/removed', async () => {
  const { createHash } = await import('node:crypto');
  const sel = await compile(['name:GetB', 'name:DelC']);
  // Формула пина зафиксирована независимо от продукта: канонический JSON {catalog, revision, selected:[имена по возрастанию]} и sha256 считаются здесь же.
  const expected = createHash('sha256').update(JSON.stringify({ catalog: '2026.09', revision: 'b'.repeat(64), selected: ['DelC', 'GetB'] })).digest('hex');
  assert.equal(sel.hash, expected);
  assert.equal(expected, '8b9d08dc2e1d179e8aa13b3d492914e96c344f124668594d9c9cc3ba2f9d9cb4', 'явный хеш набора из двух имён');
  // Набор из одного имени: явный хеш и явная каноническая строка; пары {name, contract} в хешируемых данных больше нет.
  const single = JSON.stringify({ catalog: '2026.09', revision: 'b'.repeat(64), selected: ['GetB'] });
  assert.equal(single, '{"catalog":"2026.09","revision":"bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb","selected":["GetB"]}');
  assert.equal(createHash('sha256').update(single).digest('hex'), '6b7bd96f64f9ad85405dff899291898f0df517848cdac157febec98f081ce192');
  assert.equal((await compile(['name:GetB'])).hash, '6b7bd96f64f9ad85405dff899291898f0df517848cdac157febec98f081ce192', 'пин набора из одного имени');
  assert.equal((await compile(['name:DelC', 'name:GetB'])).hash, expected, 'порядок правил не влияет');
  assert.equal(sel.requiresPin, false);
  assert.equal(sel.delta, null, 'нет базы сравнения');
  assert.notEqual((await compile(['name:DelC'])).hash, expected);
  assert.notEqual(compilePolicy(await policyConfig(['name:GetB', 'name:DelC']), baseRegistry(false), { ...REV, sha256: 'c'.repeat(64) }).hash, expected, 'хеш редакции входит в хеш выбора');
  const config = (await run({ 'previous-selection': ['DelC', 'GetA', 'GetB'], 'allow-rule': ['name:GetB,DelC,OpenSession'] })).config;
  const delta = compilePolicy(config, baseRegistry(false), REV).delta as SelectionDelta;   // `as`: `previous-selection` задан — дельта есть
  assert.deepEqual({ ...delta }, { added: ['OpenSession'], removed: ['GetA'] });
  assert.deepEqual(Object.keys(delta), ['added', 'removed'], 'поля changed больше нет');
  assert.ok(Object.isFrozen(delta) && Object.isFrozen(delta.added) && Object.isFrozen(delta.removed));
  assert.ok(Object.isFrozen(sel) && Object.isFrozen(sel.rows) && Object.isFrozen(sel.rows[0]) && Object.isFrozen(sel.selected));
  const pinConfig = (pin?: string) => ({ ...config, ...(pin === undefined ? { 'expect-selection': undefined } : { 'expect-selection': pin }) }) as KernelConfig;   // `as`: проверяется и явное `undefined` в ключе пина
  const wide = await compile(['all']);
  assert.throws(() => assertSelectionPin(wide, pinConfig(undefined)), refusal('pin_required', 'expect-selection'));
  assert.throws(() => assertSelectionPin(wide, pinConfig('0'.repeat(64))), refusal('pin_mismatch', 'expect-selection'));
  assert.doesNotThrow(() => assertSelectionPin(wide, pinConfig(wide.hash)));
  assert.doesNotThrow(() => assertSelectionPin(sel, pinConfig(undefined)), 'узкий выбор пина не требует');
  assert.throws(() => assertSelectionPin(sel, pinConfig('1'.repeat(64))), refusal('pin_mismatch', 'expect-selection'), 'заданный пин сверяется всегда');
});

test('compilePolicy на реальном реестре: 156 строк в порядке реестра, у операций перечня src/operations — ready, у остальных missing', async () => {
  const names = REGISTRY.filter((entry) => entry.operation).map((entry) => entry.name);
  const rows: Record<string, RevisionRow> = Object.fromEntries(REGISTRY.map((entry) => [entry.name, { domain: 'd', risk: 'read', data: ['x'] }]));
  const revision: Revision = { catalog: '2026.09', sha256: null, rowFor: (name: string) => rows[name], names: () => Object.keys(rows) };
  const selection = compilePolicy((await run({ 'allow-rule': ['all'] })).config, REGISTRY, revision);
  assert.equal(selection.rows.length, 156);
  assert.deepEqual(selection.rows.map((row) => row.name), REGISTRY.map((entry) => entry.name));
  assert.deepEqual(selection.selected, [...names].sort());
  assert.equal(selection.rows.filter((row) => row.state === 'missing').length, 156 - names.length);
  assert.ok(selection.selected.every((item) => typeof item === 'string'), 'выбор — список имён, не пар');
  assert.equal(selection.selected.length, REGISTRY.filter((entry) => entry.operation).length);
});

// ───────── допуск запуска ко ВСЕМУ выбору ─────────
// Записи без операции ядра (Tx1, Dir1): не исполнимы (missing) и потребностей запуска не создают.
const FIT_REGISTRY = Object.freeze([
  wsdlless('Tx1', {}), wsdlless('Dir1', {}),
  wsdlless('Open1', { operation: Object.freeze<StubOperation>({ sessionClass: 'S0', internalDeps: [], lifecycle: { action: 'open', kind: 'session' } }) }),
  wsdlless('Read1', { operation: Object.freeze<StubOperation>({ sessionClass: 'S1', internalDeps: ['OpenSession', 'CloseSession'] }) }),
  wsdlless('Zero1', { operation: Object.freeze({ sessionClass: 'S0', internalDeps: [] }) }),
]);
const FIT_REV: Revision = { catalog: '2026.09', sha256: 'd'.repeat(64), rowFor: () => ({ domain: 'x', risk: 'read', data: ['x'] }), names: () => [] };
const USER = { username: 'u', password: 'p' };
const ALLOW = { 'internal-session': 'allow' };
const HTTP_LOOP = { endpoint: 'http://127.0.0.1:9/S.asmx', 'allow-insecure-http': true };
const HTTP_REMOTE = { endpoint: 'http://example.test/S.asmx', 'allow-insecure-http': true, 'allow-remote-http': true };
const HTTPS = { endpoint: ENDPOINT };
const settingsFor = (names: readonly string[], parts: readonly Readonly<Record<string, unknown>>[]) => ({ ...(names.length > 0 ? { 'allow-rule': [`name:${names.join(',')}`] } : {}), ...Object.assign({}, ...parts) });
async function fit(names: readonly string[], ...parts: Readonly<Record<string, unknown>>[]) {
  const config = (await run(settingsFor(names, parts))).config;
  return () => assertLaunchFit(config, compilePolicy(config, FIT_REGISTRY, FIT_REV), FIT_REGISTRY);
}

test('допуск запуска: пара реквизитов нужна по ОБЪЕДИНЕНИЮ потребностей всего выбора; при internal-session=deny требование исчезает; пустому и локальному выбору пара не принимается', async () => {
  assert.doesNotThrow(await fit([]), 'пустой выбор: адрес и пара не нужны');
  assert.throws(await fit([], USER), refusal('unexpected_credentials', 'username'), 'пустому выбору пару не принимать');
  assert.throws(await fit([], { local: 'matrix_status' }, HTTPS, USER), refusal('unexpected_credentials', 'username'), 'локальному инструменту пара не нужна');
  assert.doesNotThrow(await fit([], { local: 'matrix_status' }));
  assert.throws(await fit(['Zero1']), refusal('endpoint_required', 'endpoint'));
  assert.throws(await fit(['Open1'], HTTPS), refusal('credentials_required', 'username'));
  assert.doesNotThrow(await fit(['Open1'], HTTPS, USER));
  assert.throws(await fit(['Zero1'], HTTPS, USER), refusal('unexpected_credentials', 'username'));
  assert.doesNotThrow(await fit(['Zero1'], HTTPS));
  assert.throws(await fit(['Read1'], HTTPS, ALLOW), refusal('credentials_required', 'username'));
  assert.doesNotThrow(await fit(['Read1'], HTTPS, ALLOW, USER));
  assert.throws(await fit(['Read1'], HTTPS, USER), refusal('unexpected_credentials', 'username'), 'при internal-session=deny внутреннему S1 пара не нужна');
  assert.doesNotThrow(await fit(['Read1'], HTTPS), 'при internal-session=deny требование исчезает');
  // смешанный выбор: пару требует хотя бы один потребитель
  assert.throws(await fit(['Open1', 'Zero1'], HTTPS), refusal('credentials_required', 'username'));
  assert.doesNotThrow(await fit(['Open1', 'Zero1'], HTTPS, USER));
  assert.throws(await fit(['Zero1', 'Read1'], HTTPS, ALLOW), refusal('credentials_required', 'username'));
  assert.doesNotThrow(await fit(['Zero1', 'Read1'], HTTPS, ALLOW, USER));
  // записи без операции ядра: не выбираются (missing) и не требуют ни пары, ни internal-session=allow
  for (const names of [['Tx1'], ['Dir1'], ['Tx1', 'Dir1']]) {
    const config = (await run(settingsFor(names, [HTTPS]))).config;
    const selection = compilePolicy(config, FIT_REGISTRY, FIT_REV);
    assert.deepEqual(selection.selected, [], `${names}: не исполнимы`);
    assert.ok(selection.rows.filter((row) => names.includes(row.name)).every((row) => row.state === 'missing' && row.reason === 'missing_adapter'));
    assert.throws(() => assertSelectionServable(selection, config), refusal('missing_adapter', 'allow-rule'), `${names}: явное имя без кода — отказ serve`);
  }
  assert.throws(await fit(['Zero1', 'Tx1'], HTTPS, USER), refusal('unexpected_credentials', 'username'), 'прежняя транзакция пары больше не требует');
  assert.doesNotThrow(await fit(['Zero1', 'Tx1'], HTTPS), 'и internal-session=allow ей не нужен');
});

test('serve_unneeded_pair_refused: пара без потребности — unexpected_credentials; подсказка при внутреннем S1 без internal-session=allow называет ключ; значения не показываются', async () => {
  const caught = async (names: readonly string[], ...parts: Readonly<Record<string, unknown>>[]) => { try { (await fit(names, ...parts))(); } catch (error) { return error as Refusal; } return null; };   // `as`: `fit` бросает только отказ запуска
  const OLD_HINT = 'Подсказка: уберите ключи username и password из файла (или выберите операции, которым они нужны).';
  const deny = { 'internal-session': 'deny' };
  for (const parts of [[HTTPS, USER], [HTTPS, deny, USER]]) {
    for (const names of [['Read1'], ['Read1', 'Zero1']]) {
      const error = await caught(names, ...parts);
      assert.ok(refusal('unexpected_credentials', 'username')(error), `${names}: код и ключ`);
      const message = describeRefusal(error);
      assert.match(message, /^Ошибка запуска \[unexpected_credentials\]: ключ username: .+\. Подсказка: .+\.$/);
      assert.ok(message.includes('"internal-session": "allow"'), `${names}: подсказка называет ключ и значение`);
      assert.match(message, /вместо deny/, `${names}: подсказка верна и для явного deny`);
      assert.ok(!message.includes('реквизиты не нужны выбранным операциям'), `${names}: причина не утверждает, что реквизиты не нужны вообще`);
      assert.ok(!message.includes('=u') && !message.includes('"p"') && !message.includes(ENDPOINT), 'значения в текст не попадают');
    }
  }
  for (const [names, parts] of [[['Zero1'], [HTTPS, USER]], [['Zero1'], [HTTPS, ALLOW, USER]], [[], [USER]]] as const) {
    const message = describeRefusal(await caught(names, ...parts));
    assert.ok(message.endsWith(OLD_HINT) && !message.includes('internal-session'), `${names}: подсказка прежняя`);
  }
  assert.equal(await caught(['Read1'], HTTPS, ALLOW, USER), null, 'с allow и парой запуск допустим');
  assert.equal(describeRefusal(new LaunchRefusal({ code: 'unexpected_credentials', flag: 'username' })).endsWith(OLD_HINT), true, 'без признака подсказка прежняя');
  assert.ok(!describeRefusal(new LaunchRefusal({ code: 'invalid_value', flag: 'soap', hint: 'internal_session_allow' })).includes('internal-session'), 'признак действует только для unexpected_credentials');
});

test('ошибка инструмента internal_session_denied: текст называет ключ internal-session=allow и файл настроек, код, фаза и исход прежние', () => {
  const failure = toToolFailure(new KernelError({ code: 'internal_session_denied', phase: 'validate', outcome: 'not_sent', closeState: 'not_attempted' }));
  const { error } = failure.structuredContent;
  assert.deepEqual([error.code, error.phase, error.outcome, error.closeState], ['internal_session_denied', 'validate', 'not_sent', 'not_attempted']);
  assert.match(error.message, /ключом internal-session=allow.*username и password.*файле настроек/);
  assert.doesNotMatch(error.message, /--internal-session|--username|--password/);
  assert.equal(failure.content[0].text, JSON.stringify(failure.structuredContent));
});

test('допуск запуска: SOAP 1.2, loopback- и удалённый HTTP (оба ключа) выбранным операциям ядра доступны; отказа soap_version_conflict больше нет', async () => {
  assert.equal((LAUNCH_REFUSAL_CODES as readonly string[]).includes('soap_version_conflict'), false);   // `as`: прежнего кода в типе нет — проверяется именно его отсутствие
  assert.doesNotThrow(await fit(['Zero1', 'Open1'], HTTPS, { soap: '1.2' }, USER), 'операции ядра понимают 1.2');
  assert.doesNotThrow(await fit(['Read1'], HTTPS, { soap: '1.2' }, ALLOW, USER));
  assert.doesNotThrow(await fit(['Zero1', 'Open1'], HTTP_REMOTE, USER));
  assert.doesNotThrow(await fit(['Read1'], HTTP_REMOTE, ALLOW, USER));
  assert.doesNotThrow(await fit(['Read1'], HTTP_LOOP, ALLOW, USER));
  assert.doesNotThrow(await fit(['Zero1', 'Tx1', 'Dir1'], HTTP_REMOTE, { soap: '1.2' }), 'записи без операции не ограничивают версию SOAP и удалённый HTTP');
});

test('допуск serve (assertSelectionServable): явное имя без кода — missing_adapter, заблокированное — blocked_dependency; отдельно от compilePolicy и пина', async () => {
  const registry = Object.freeze([wsdlless('Ok1', { operation: opOf('S0') }), wsdlless('Gap1', {}), wsdlless('Blk1', { operation: opOf('S2') })]);
  const rows: Record<string, RevisionRow | undefined> = { Ok1: ROWS.GetA, Gap1: ROWS.GetA, Blk1: ROWS.GetA };
  const rev: Revision = { ...REV, rowFor: (name: string) => rows[name] };
  for (const [allow, code] of [[['name:Gap1'], 'missing_adapter'], [['name:Blk1'], 'blocked_dependency'], [['name:Ok1,Gap1'], 'missing_adapter'], [['name:Blk1,Gap1'], 'missing_adapter']] as const) {
    const config = config1(allow);
    const selection = compilePolicy(config, registry, rev);                      // preview-вид: строки есть, отказа нет
    assert.ok(selection.rows.some((row) => row.state === 'missing' || row.state === 'blocked'));
    assert.throws(() => assertSelectionServable(selection, config), refusal(code, 'allow-rule'), allow.join());
  }
  assert.doesNotThrow(() => assertSelectionServable(compilePolicy(config1(['all']), registry, rev), config1(['all'])));
});

test('справка и сообщения: диапазоны всех бюджетов из таблицы; коды выхода; сообщение — ключ или флаг, причина, подсказка без значения; все коды отказов покрыты', () => {
  const help = helpText();
  for (const { flag, default: def, min, max } of BUDGET_TABLE as readonly BudgetRow[]) {   // `as`: см. выше — строки таблицы выведены широко
    const line = help.split('\n').find((row) => row.startsWith(`  budgets.${flag}: `));
    assert.ok(line, flag);
    assert.ok(line.includes(def === undefined ? 'не задан' : Array.isArray(def) ? def.join(',') : String(def)), `${flag}: умолчание`);
    assert.ok(line.includes(`${min}..${def === undefined ? 'budgets.max-refs' : max}`), `${flag}: диапазон`);
  }
  for (const text of ['--config=ПУТЬ', '--preview', '--help', '"allow-rule"', '"deny-rule"', '"local": "matrix_status"', '"internal-session"', '"endpoint"', '"domain"', '"soap": "1.1"|"1.2"', '"allow-insecure-http"', '"allow-remote-http"',
    '"service-messages": "show"|"hide"', '"credential-reflection": "exact"|"substring"|"off"', '"expect-selection"', '"username"', '"password"', '"tls-ca-file"', '"event-url-allow"', '"catalog"', 'NODE_EXTRA_CA_CERTS']) assert.ok(help.includes(text), text);
  assert.match(help, /0 штатно.*2 ошибка конфигурации.*1 внутренняя.*4 авария stdio/s);
  for (const code of LAUNCH_REFUSAL_CODES) {
    const message = describeRefusal(new LaunchRefusal({ code, flag: 'soap' }));
    assert.match(message, new RegExp(`^Ошибка запуска \\[${code}\\]: ключ soap: .+\\. Подсказка: .+\\.$`), code);
    assert.ok(!message.startsWith(`Ошибка запуска [${code}]: запуск отклонён`) && !message.includes('см. --help'), `${code}: есть собственная причина`);
    assert.doesNotMatch(describeRefusal(new LaunchRefusal({ code })), /^Ошибка запуска \[[a-z_]+\]: (?:флаг --|ключ \S+:)/);
  }
  assert.ok(!describeRefusal(new LaunchRefusal({ code: 'invalid_value', flag: `x${SECRET}` })).includes(SECRET));
  assert.match(describeRefusal({}), /запуск отклонён/);
  assert.deepEqual([...launchWarnings({ endpoint: ENDPOINT })], []);
  assert.deepEqual([...launchWarnings({})], []);
  assert.equal(launchWarnings({ endpoint: 'http://127.0.0.1:9/S.asmx' }).length, 1);
  assert.equal(launchWarnings({ endpoint: 'http://example.test/S.asmx' }).length, 2);
});

test('parseLaunch: ошибки программирования — не LaunchRefusal (код выхода 1)', async () => {
  await assert.rejects(parseLaunch('x' as never, {}, noRead), TypeError);   // `as never`: аргумент нарочно не по типу — проверяется отказ на ошибке программирования
  await assert.rejects(parseLaunch([1] as never, {}, noRead), TypeError);
  await assert.rejects(parseLaunch(['--config=c.json'], {}, undefined as never), TypeError);
  await assert.rejects(parseLaunch(['--config=c.json'], {}, reader({ 'c.json': { endpoint: ENDPOINT, 'tls-ca-file': 'ca.pem' } }), undefined), TypeError, 'читатель PEM обязателен, если ключ указан');
});

test('previous-selection: список имён — только шаблон WSDL-имён и имя реестра, до 4096 уникальных; прежний формат пар {name, contract} отвергается; непроверенная строка файла не попадает в дельту и вывод', async () => {
  const file = (rows: unknown) => run({ 'previous-selection': rows });
  const bad = [
    [`X ${SECRET}`], ['A<b>'], [''], ['a'.repeat(129)], [1], [null], [['GetA']], ['GetA', 'GetA'],
    [{ name: 'GetA', contract: 'legacy' }], [{ name: 'GetA' }], [{ name: 'GetA', contract: 'legacy' }, 'GetB'], { GetA: 1 }, 'GetA',
    Array.from({ length: 4097 }, (_, i) => `N${i}`),
  ];
  for (const rows of bad) await assert.rejects(file(rows), refusal('config_invalid_value', 'previous-selection'), JSON.stringify(rows).slice(0, 40));
  // верхняя граница: ровно 4096 уникальных имён принимаются схемой (имена реестру не сверяются до compilePolicy)
  assert.equal(((await file(Array.from({ length: 4096 }, (_, i) => `N${i}`))) as Populated).config['previous-selection'].length, 4096);   // `as`: ключ задан в файле
  // правильная форма, но имени нет в реестре: отказ при вычислении, значение в сообщение не попадает
  const { config } = await file([`Z${'z'.repeat(5)}Name`]);
  assert.throws(() => compilePolicy(config, baseRegistry(false), REV), refusal('config_invalid_value', 'previous-selection'));
  // compilePolicy не доверяет и конфигурации, собранной в обход файла: дубль имени, чужое имя и прежний формат пар — отказ
  for (const rows of [['GetA', 'GetA'], [{ name: 'GetA', contract: 'legacy' }], ['Nope'], [1]]) {
    assert.throws(() => compilePolicy({ ...config1(['all']), 'previous-selection': rows } as KernelConfig, baseRegistry(false), REV), refusal('config_invalid_value', 'previous-selection'));
  }
  const ok = compilePolicy((await file(['GetA', 'Absent1'])).config, baseRegistry(false), REV);
  assert.deepEqual(JSON.stringify(ok.delta), JSON.stringify({ added: [], removed: ['Absent1', 'GetA'] }));
  assert.equal(JSON.stringify(ok.delta).includes(SECRET), false);
});

test('сообщения и предупреждения: коды блокировки и отсутствия адаптера; allowlist имён; флаги командной строки и ключи файла показываются по-разному; предупреждение об остатке строится из selection.rows', async () => {
  const text = (code: LaunchRefusalCode, flag?: string) => describeRefusal(new LaunchRefusal({ code, flag } as { code: LaunchRefusalCode; flag?: string }));   // `as`: вызовы без флага передают `flag: undefined`
  assert.match(text('tls_verification_disabled'), /проверка сертификата TLS отключена окружением.*NODE_TLS_REJECT_UNAUTHORIZED=0.*tls-ca-file/);
  assert.doesNotMatch(text('invalid_endpoint', 'endpoint'), /TLS/);
  assert.match(text('blocked_dependency', 'allow-rule'), /заблокирована зависимостью.*L0/);
  assert.doesNotMatch(text('missing_adapter', 'allow-rule'), /L0|заблокирован/);
  for (const flag of [`x${SECRET}`, 'unknown-flag', '../x', 'username ', 'USERNAME', '', 'catalog2', '--config']) assert.doesNotMatch(text('invalid_value', flag), /^Ошибка запуска \[invalid_value\]: (?:флаг --|ключ \S+:)/, JSON.stringify(flag));
  for (const flag of ['config', 'preview', 'help']) assert.match(text('invalid_value', flag), new RegExp(`^Ошибка запуска \\[invalid_value\\]: флаг --${flag}: `));
  for (const key of ['username', 'password', 'catalog', 'soap', 'endpoint', 'tls-ca-file', 'allow-rule', 'budgets']) assert.match(text('invalid_value', key), new RegExp(`^Ошибка запуска \\[invalid_value\\]: ключ ${key}: `));
  assert.match(text('invalid_value', 'max-refs'), /^Ошибка запуска \[invalid_value\]: ключ budgets\.max-refs: /);
  const wide = await compile(['all']);
  const warnings = launchWarnings({ endpoint: ENDPOINT }, wide);
  assert.deepEqual([...warnings], [`Выбранный набор шире реализованного: 4 операций без кода не опубликованы (см. --preview).`, `2 операций заблокированы зависимостью от L0 (операторские сеансы) и не опубликованы (см. --preview).`]);
  assert.deepEqual([...launchWarnings({ endpoint: 'http://127.0.0.1:9/S.asmx' }, wide)].length, 3);
  assert.deepEqual([...launchWarnings({}, await compile(['name:GetA']))], [], 'узкий выбор без остатка — предупреждений нет');
  assert.ok(![...warnings].join('\n').match(/Absent1|OpenRep|CountRep/), 'имена в предупреждение не попадают');
  assert.match(helpText(), /локальном томе.*доверенном каталоге/s, 'условие запуска хоста для файла настроек записано в справке');
});

// ───────── реальные имена реестра — операторские сеансы (OpenSession, OpenSessionWithInLocale, ContinueSession, CloseSession) и внутренний вход, без сети и фабрик ─────────
const REAL_REVISION: Revision = { catalog: '2026.09', sha256: 'f'.repeat(64), rowFor: () => ({ domain: 'd', risk: 'read', data: ['x'] }), names: () => REGISTRY.map((entry) => entry.name) };
async function realFit(names: readonly string[], ...parts: Readonly<Record<string, unknown>>[]) {
  const config = (await run(settingsFor(names, parts))).config;
  return () => assertLaunchFit(config, compilePolicy(config, REGISTRY, REAL_REVISION), REGISTRY);
}

test('операторские сеансы на реальных именах: открытие без пары — credentials_required, закрытие и продление с парой — unexpected_credentials; смешанный выбор — пара по любому потребителю', async () => {
  for (const opener of ['OpenSession', 'OpenSessionWithInLocale']) {
    assert.throws(await realFit([opener], HTTPS), refusal('credentials_required', 'username'), `${opener} без пары`);
    assert.doesNotThrow(await realFit([opener], HTTPS, USER), `${opener} с парой`);
  }
  for (const other of ['CloseSession', 'ContinueSession']) {
    assert.throws(await realFit([other], HTTPS, USER), refusal('unexpected_credentials', 'username'), `${other} с лишней парой`);
    assert.doesNotThrow(await realFit([other], HTTPS), `${other} без пары`);
  }
  // смешанный: пару требует хотя бы один потребитель
  assert.throws(await realFit(['OpenSession', 'CloseSession'], HTTPS), refusal('credentials_required', 'username'));
  assert.doesNotThrow(await realFit(['OpenSession', 'CloseSession'], HTTPS, USER));
  assert.throws(await realFit(['CloseSession', 'GetVersion'], HTTPS, USER), refusal('unexpected_credentials', 'username'), 'ни одному потребителю пара не нужна');
  assert.throws(await realFit(['CloseSession', 'CheckRole'], HTTPS, ALLOW), refusal('credentials_required', 'username'), 'пару требует внутренний вход S1');
  assert.doesNotThrow(await realFit(['CloseSession', 'CheckRole'], HTTPS, ALLOW, USER));
  assert.throws(await realFit(['OpenSessionWithInLocale', 'GetVersion'], HTTPS), refusal('credentials_required', 'username'));
  // штатный реестр: открытие — операция ядра, пара обязательна; лишнего аргумента-классификатора нет
  const config = (await run({ 'allow-rule': ['name:OpenSession'], ...HTTPS })).config;
  const real = compilePolicy(config, REGISTRY, REAL_REVISION);
  assert.deepEqual(real.selected, ['OpenSession']);
  assert.throws(() => assertLaunchFit(config, real, REGISTRY), refusal('credentials_required', 'username'));
  assert.equal(assertLaunchFit.length, 3, 'assertLaunchFit(config, selection, registry)');
  const plain = (await run({ 'allow-rule': ['name:GetVersion'], ...HTTPS })).config;
  assert.doesNotThrow(() => assertLaunchFit(plain, compilePolicy(plain, REGISTRY, REAL_REVISION), REGISTRY));
});

// ───────── принадлежность к набору операторских сеансов — из того же источника, что l0Accepted ─────────
test('набор операторских сеансов: S2-строка вне набора с lifecycle сеанса при l0Accepted=false — blocked; члены набора не блокируются; при полном наборе — ready', async () => {
  const sessionLifecycle: Lifecycle = { action: 'touch', kind: 'session' };
  const stray = wsdlless('StraySession', { operation: opOf('S2', sessionLifecycle) });                  // вне набора операторских сеансов, но с lifecycle над ссылкой сеанса
  const strayWithLegacy = wsdlless('StrayWithLegacy', { operation: opOf('S2', sessionLifecycle) });
  const rev: Revision = { ...REV, rowFor: () => ({ domain: 'session', risk: 'session', data: ['session'] }) };
  const build = (sessionsAccepted: boolean) => Object.freeze([...baseRegistry(sessionsAccepted), stray, strayWithLegacy]);
  const config = config1(['name:StraySession,StrayWithLegacy,ContinueSession,CloseSession,OpenSession']);
  const closed = compilePolicy(config, build(false), rev);
  const byName = Object.fromEntries(closed.rows.map((row) => [row.name, [row.state, row.reason]]));
  assert.deepEqual(byName.StraySession, ['blocked', 'blocked_dependency'], 'lifecycle сеанса вне набора операторских сеансов исключения не даёт');
  assert.deepEqual(byName.StrayWithLegacy, ['blocked', 'blocked_dependency'], 'вторая S2-запись вне набора операторских сеансов — тоже blocked');
  assert.throws(() => assertSelectionServable(closed, config), refusal('missing_adapter', 'allow-rule'), 'явные ContinueSession/CloseSession без операции при l0Accepted=false — нет кода');
  assert.throws(() => assertSelectionServable(compilePolicy(config1(['name:StraySession']), build(false), rev), config1(['name:StraySession'])), refusal('blocked_dependency', 'allow-rule'));
  const open = compilePolicy(config1(['name:StraySession,StrayWithLegacy']), build(true), rev);
  assert.deepEqual(open.rows.filter((row) => row.allow.length > 0).map((row) => [row.name, row.state]), [['StraySession', 'ready'], ['StrayWithLegacy', 'ready']], 'при принятом наборе операторских сеансов блокировки нет');
  assert.doesNotThrow(() => assertSelectionServable(open, config1(['name:StraySession,StrayWithLegacy'])));
  // члены набора операторских сеансов определяются тем же набором, что проверяет l0Accepted: при l0Accepted=false S2-член с операцией остаётся ready (иначе набор нельзя принять миграцией)
  const partial = Object.freeze(baseRegistry(false).map((entry) => (entry.name === 'ContinueSession' ? { ...entry, operation: opOf('S2', sessionLifecycle) } as RegistryEntry : entry)));
  const sel = compilePolicy(config1(['name:ContinueSession']), partial, rev);
  assert.equal((sel.rows.find((row) => row.name === 'ContinueSession') as PolicyRow).state, 'ready', 'член набора операторских сеансов структурный (из l0Accepted): не блокируется, даже когда набор ещё не принят');
  const full = Object.freeze(baseRegistry(true));
  assert.equal((compilePolicy(config1(['name:ContinueSession']), full, rev).rows.find((row) => row.name === 'ContinueSession') as PolicyRow).state, 'ready');
});
