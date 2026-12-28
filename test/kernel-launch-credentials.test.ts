// Реквизиты запуска: логин и пароль — ключи `username` и `password` файла настроек; значения нигде не выводятся (предпросмотр, ошибки, журнал, stdout/stderr, content.text и structuredContent).
// Предпросмотр не получает пару вовсе (только `present|absent`), рабочую пару получает только запуск serve; настройки безопасности в пин не входят.
// Маркеры — синтетические; проверяются и возвращаемые объекты, и настоящие потоки stdout/stderr хоста.
import assert from 'node:assert/strict';
import { PassThrough, Writable } from 'node:stream';
import { inspect } from 'node:util';
import test from 'node:test';
import { bootstrap } from '../src/kernel/bootstrap.ts';
import { parseLaunch, compilePolicy } from '../src/kernel/config.ts';
import { describeRefusal } from '../src/kernel/config-help.ts';
import { LaunchRefusal } from '../src/kernel/errors.ts';
import { REGISTRY } from '../src/registry.ts';
import { KEYS, holidaysReply, openReply, closeReply, sampleRegistry } from './helpers/integ-samples.ts';
import type { BootstrapHost, JsonObject, KernelConfig, LaunchRefusalCode, LaunchResult } from '../contracts/kernel.d.mts';
import type { KernelRun, RpcMessage, RpcResult } from './helpers/integ-run.ts';
import { listCall, runKernel, toolCall } from './helpers/integ-run.ts';

const USER = 'SYNTH-LOGIN-MARK-7f3a', PASS = 'SYNTH-PASS-MARK-91c2';
const MARKERS = [USER, PASS];
/** Запуск preview/serve (не справка): `config` задан; `credentials` у serve — пара (проверяется в тестах). */
type Launched = Extract<LaunchResult, { readonly config: KernelConfig }>;
type Served = Launched & { readonly config: { readonly credentials: Readonly<{ username: string; password: string }> } };
type PostedRun = KernelRun & { counters: NonNullable<KernelRun['counters']>; posts: [NonNullable<KernelRun['posts']>[number], ...NonNullable<KernelRun['posts']>] };
// `as`: в этих тестах `--help` не запрашивается — результат разбора всегда preview/serve.
const read = (settings: JsonObject, args: readonly string[] = []) => parseLaunch([...args, '--config=memory'], {}, async () => settings, async () => assert.fail('PEM не читается')) as Promise<Launched>;
const refusal = (code: LaunchRefusalCode, flag: string | undefined) => (error: unknown) => error instanceof LaunchRefusal && error.code === code && error.flag === flag && MARKERS.every((marker) => !JSON.stringify({ ...error, text: describeRefusal(error), message: error.message }).includes(marker));
function sinks(): { text: { out: string; err: string }; host: BootstrapHost } {
  const text = { out: '', err: '' };
  // Настоящие потоки: `env`, `input` и записываемые `output`/`diagnostics` (строки собираются в `text`); сам вход serve здесь не читается: проверяется только preview.
  const collect = (into: 'out' | 'err') => new Writable({ decodeStrings: false, write(chunk, _encoding, callback) { text[into] += String(chunk); callback(); } });
  return { text, host: { env: {}, input: new PassThrough(), output: collect('out'), diagnostics: collect('err') } };
}
/** Все строки и имена свойств (в том числе неперечисляемые) значения: нет ни одного маркера. */
function scan(value: unknown, seen = new Set<unknown>()): boolean {
  if (typeof value === 'string') return MARKERS.some((marker) => value.includes(marker));
  if (value === null || typeof value !== 'object' || seen.has(value)) return false;
  seen.add(value);
  return Reflect.ownKeys(value).some((key) => (typeof key === 'string' && MARKERS.some((marker) => key.includes(marker))) || scan((value as Readonly<Record<string | symbol, unknown>>)[key], seen));
}
const clean = (text: string, what: string) => { for (const marker of MARKERS) assert.ok(!text.includes(marker), `${what}: значение реквизита выведено`); };
const BASE = { endpoint: 'https://127.0.0.1:9/IntegrationService.asmx', 'internal-session': 'allow', 'allow-rule': ['name:GetVersion'] };

test('preview_object_contains_no_pair: предпросмотр не получает пару — только статус present|absent; ни объект, ни stdout, ни stderr не содержат значений', async () => {
  const withPair = await read({ ...BASE, username: USER, password: PASS }, ['--preview']);
  assert.equal(withPair.mode, 'preview');
  assert.equal(withPair.config.credentialsStatus, 'present');
  assert.ok(!('credentials' in withPair.config) && !('endpoint' in withPair.config), 'ни пары, ни адреса в настройках предпросмотра');
  assert.ok(!scan(withPair), 'в объекте результата нет значений пары');
  assert.ok(!scan(JSON.parse(JSON.stringify(withPair))), 'и в его JSON-копии');
  assert.equal((await read(BASE, ['--preview'])).config.credentialsStatus, 'absent');
  // вывод предпросмотра по настоящему bootstrap: stdout — одна строка JSON со статусом, stderr пуст
  const { text, host } = sinks();
  assert.equal(await bootstrap(withPair, { ...host, registry: sampleRegistry }), 0);
  clean(text.out, 'stdout'); clean(text.err, 'stderr');
  assert.equal(text.err, '');
  const row = JSON.parse(text.out);
  assert.equal(row.credentials, 'present');
  assert.equal(row.scheme, 'https');
  assert.ok(!text.out.includes('127.0.0.1') && !text.out.includes('IntegrationService'), 'адрес в предпросмотр не попадает');
  const absent = sinks();
  assert.equal(await bootstrap(await read({}, ['--preview']), { ...absent.host, registry: sampleRegistry }), 0);
  assert.deepEqual([JSON.parse(absent.text.out).credentials, JSON.parse(absent.text.out).scheme], ['absent', 'absent']);
  // в запуске serve пара доступна потребителю по имени, но не перечисляется, не сериализуется и не показывается
  const served = await read({ ...BASE, username: USER, password: PASS }) as Served;   // `as`: запуск serve с парой реквизитов
  assert.equal(served.config.credentials.username, USER);
  assert.equal(served.config.credentials.password, PASS);
  assert.ok(!scan(JSON.parse(JSON.stringify(served))), 'JSON.stringify конфигурации serve не содержит пару');
  assert.deepEqual(Object.keys(served.config.credentials), []);
  assert.deepEqual({ ...served.config.credentials }, {});
  clean(inspect(served, { depth: 6, showHidden: false }), 'util.inspect');
  assert.ok(Object.isFrozen(served.config.credentials));
});

test('credentials_controls_rejected: управляющие символы (TAB, LF, CR, NUL, DEL, C1), одиночный суррогат, пустая и слишком длинная строка — config_invalid_value по ключу; пробелы по краям не обрезаются', async () => {
  for (const key of ['username', 'password'] as const) {
    const other = key === 'username' ? { password: PASS } : { username: USER };
    for (const char of ['\t', '\n', '\r', '\u0000', '\u0008', '\u001f', '\u007f', '\u0080', '\u0085', '\u009f', '\ufffe', '\uffff']) {
      await assert.rejects(read({ ...BASE, ...other, [key]: `a${char}b${MARKERS[0]}` }), refusal('config_invalid_value', key), `${key} ${(char.codePointAt(0) as number).toString(16)}`);
    }
    for (const value of ['\ud800', 'a\udc00', `ok${'\ud83d'}`, '', 'x'.repeat(1025), 5, null, true, ['a'], { a: 1 }]) await assert.rejects(read({ ...BASE, ...other, [key]: value }), refusal('config_invalid_value', key));
    const accepted = [' lead', 'trail ', '  both  ', 'Пароль-ё', '😀emoji', 'x'.repeat(1024), 'a b\u00a0c'];
    for (const value of accepted) assert.equal(((await read({ ...BASE, ...other, [key]: value })) as Served).config.credentials[key], value, 'без trim и без нормализации');
  }
  // один ключ без второго — credentials_required по недостающему; значение не отражается
  await assert.rejects(read({ ...BASE, username: USER }), refusal('credentials_required', 'password'));
  await assert.rejects(read({ ...BASE, password: PASS }), refusal('credentials_required', 'username'));
  // командной строки для пары нет
  for (const arg of [`--username=${USER}`, `--password=${PASS}`]) await assert.rejects(parseLaunch([arg], {}, async () => ({})), refusal('unknown_flag', undefined));
});

test('serve_unneeded_pair_refused: пара без потребности (пустой, локальный и не требующий входа выбор) — отказ запуска с кодом 2, ничего не выводится в stdout, значения — нигде', async () => {
  const cases = [
    { settings: { username: USER, password: PASS }, note: 'пустой выбор' },
    { settings: { local: 'matrix_status', username: USER, password: PASS, endpoint: BASE.endpoint }, note: 'только локальный инструмент' },
    { settings: { 'allow-rule': ['name:GetVersion'], endpoint: BASE.endpoint, username: USER, password: PASS }, note: 'выбранной операции вход не нужен' },
  ];
  for (const { settings, note } of cases) {
    const run = await runKernel({ argv: Object.entries(settings).flatMap(([key, value]) => (Array.isArray(value) ? value.map((item) => `--${key}=${item}`) : [`--${key}=${value}`])) });
    assert.equal(run.code, 2, note);
    assert.equal(run.stdout, '', `${note}: stdout пуст`);
    assert.match(run.stderr, /^Ошибка запуска \[unexpected_credentials\]: ключ username: реквизиты не нужны выбранным операциям\. Подсказка: /, note);
    clean(run.stdout + run.stderr, note);
  }
  // потребность есть (внутренний S1 при internal-session=allow): запуск допустим; без allow — отказ с подсказкой про internal-session
  const noAllow = await runKernel({ argv: ['--allow-rule=name:GetHolidays', '--endpoint=https://127.0.0.1:9/S.asmx', `--username=${USER}`, `--password=${PASS}`], registry: sampleRegistry });
  assert.equal(noAllow.code, 2);
  assert.match(noAllow.stderr, /"internal-session": "allow"/);
  clean(noAllow.stdout + noAllow.stderr, 'внутренний S1 без allow');
});

test('serve_values_never_reach_the_client: при работающем serve пара не попадает ни в stdout/stderr, ни в content.text и structuredContent (список, matrix_status, вызов, отказ службы)', async () => {
  const argv = ['--internal-session=allow', '--allow-insecure-http', `--username=${USER}`, `--password=${PASS}`, '--local=matrix_status', '--allow-rule=name:GetHolidays'];
  const run = await runKernel({ argv, messages: [listCall(2), toolCall(3, 'matrix_status'), toolCall(4, 'GetHolidays')], registry: sampleRegistry,
    fixture: { replies: [openReply('1.1'), holidaysReply('1.1', ['Новый год']), closeReply('1.1')] } }) as PostedRun;   // `as`: запуск с макетом службы — счётчики и принятые POST заданы
  assert.equal(run.code, 0);
  assert.equal(run.counters.posts, 3, 'вход, метод, закрытие');
  assert.ok(run.posts[0].text.includes(USER) && run.posts[0].text.includes(PASS), 'контроль: служба получила пару во входе (маркеры не потеряны)');
  clean(run.stdout, 'stdout'); clean(run.stderr, 'stderr');
  for (const frame of run.frames) {
    clean(JSON.stringify(frame), `кадр ${frame.id}`);
    for (const item of (frame.result?.content ?? []) as { readonly text?: string }[]) clean(item.text ?? '', `content.text ${frame.id}`);
    if (frame.result?.structuredContent !== undefined) clean(JSON.stringify(frame.result.structuredContent), `structuredContent ${frame.id}`);
  }
  assert.ok((run.frames.find((frame) => frame.id === 3) as RpcMessage & { result: RpcResult }).result.structuredContent, 'matrix_status вернул данные');
  assert.ok(!run.stdout.includes(KEYS.internal), 'и ключ внутреннего сеанса не выдан');
});

test('preview_http_warning_without_endpoint_text: предпросмотр с HTTP показывает предупреждения фиксированным текстом без адреса; схема и разрешения HTTP — в выводе', async () => {
  const preview = async (settings: JsonObject) => { const { text, host } = sinks(); const code = await bootstrap(await read(settings, ['--preview']), { ...host, registry: REGISTRY }); return { code, ...text, row: text.out === '' ? null : JSON.parse(text.out) }; };
  const loop = await preview({ endpoint: 'http://127.0.0.1:18080/Secret/Path.asmx', 'allow-insecure-http': true, 'allow-rule': ['name:GetVersion'] });
  assert.equal(loop.code, 0);
  assert.equal(loop.err, '');
  assert.deepEqual(loop.row.warnings, ['HTTP не шифрует запросы и не проверяет подлинность службы.']);
  assert.deepEqual([loop.row.scheme, loop.row['allow-insecure-http'], loop.row['allow-remote-http']], ['http', true, false]);
  const remote = await preview({ endpoint: 'http://remote-host.invalid/Secret/Path.asmx', 'allow-insecure-http': true, 'allow-remote-http': true });
  assert.deepEqual(remote.row.warnings, ['HTTP не шифрует запросы и не проверяет подлинность службы.', 'Удалённый HTTP раскрывает реквизиты оператора и допускает подмену квитанций.']);
  assert.deepEqual([remote.row.scheme, remote.row['allow-insecure-http'], remote.row['allow-remote-http']], ['http', true, true]);
  for (const text of [loop.out + loop.err, remote.out + remote.err]) assert.ok(!/127\.0\.0\.1|18080|Secret|Path\.asmx|remote-host/.test(text), 'текст адреса в предпросмотр не попадает');
  const https = await preview({ endpoint: 'https://secure-host.invalid/S.asmx' });
  assert.equal(https.row.warnings, undefined);
  assert.deepEqual([https.row.scheme, https.row['allow-insecure-http'], https.row['allow-remote-http']], ['https', false, false]);
  const none = await preview({});
  assert.deepEqual([none.row.scheme, none.row.credentials, none.row['internal-session'], none.row['credential-reflection'], none.row['service-messages']], ['absent', 'absent', 'deny', 'exact', 'show']);
  const policy = await preview({ 'internal-session': 'allow', 'credential-reflection': 'off', 'service-messages': 'hide' });
  assert.deepEqual([policy.row['internal-session'], policy.row['credential-reflection'], policy.row['service-messages']], ['allow', 'off', 'hide']);
  // проверка сочетаний остаётся: HTTP без разрешения и удалённый HTTP без второго — отказ запуска предпросмотра
  await assert.rejects(read({ endpoint: 'http://127.0.0.1:9/S.asmx' }, ['--preview']), refusal('insecure_http_denied', 'allow-insecure-http'));
  await assert.rejects(read({ endpoint: 'http://remote-host.invalid/S.asmx', 'allow-insecure-http': true }, ['--preview']), refusal('remote_http_denied', 'allow-remote-http'));
});

test('security_options_do_not_change_pin: внутренний вход, отражение, служебные тексты, HTTP-разрешения, адрес, пара и бюджеты не входят в пин; состав выбора и список подписки — входят', async () => {
  const hashOf = async (extra: JsonObject, rule = ['name:GetVersion']) => {
    const { config } = await read({ 'allow-rule': rule, ...extra }, ['--preview']);
    return compilePolicy(config, REGISTRY).hash;
  };
  const base = await hashOf({});
  const variants = [
    { 'internal-session': 'allow' }, { 'credential-reflection': 'substring' }, { 'credential-reflection': 'off' }, { 'service-messages': 'hide' },
    { endpoint: 'https://a.invalid/S.asmx' }, { endpoint: 'http://127.0.0.1:9/S.asmx', 'allow-insecure-http': true },
    { endpoint: 'http://b.invalid/S.asmx', 'allow-insecure-http': true, 'allow-remote-http': true }, { username: USER, password: PASS }, { soap: '1.2' }, { domain: 'D' },
    { budgets: { 'rate-limit': 5, 'max-refs': 10 } }, { 'internal-session': 'allow', 'credential-reflection': 'off', 'service-messages': 'hide', username: USER, password: PASS },
  ];
  for (const extra of variants) assert.equal(await hashOf(extra), base, JSON.stringify(Object.keys(extra)));
  assert.notEqual(await hashOf({}, ['name:GetVersion,GetDomains']), base, 'состав выбора в пин входит');
  // пин, показанный предпросмотром, совпадает с вычисленным запуском serve при любых настройках безопасности
  const { text, host } = sinks();
  await bootstrap(await read({ 'allow-rule': ['name:GetVersion'], 'internal-session': 'allow' }, ['--preview']), { ...host, registry: REGISTRY });
  assert.equal(JSON.parse(text.out).hash, base);
  assert.equal((await hashOf({ 'event-url-allow': ['https://x.invalid/a'] }, ['name:EventsSubscribe'])) === (await hashOf({}, ['name:EventsSubscribe'])), false, 'список подписки — часть выбора, как и раньше');
});
