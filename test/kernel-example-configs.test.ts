// Example settings files in examples/ stay consistent with the code: the offline example is usable for an offline preview on a real process,
// the HTTPS template carries only placeholders and only keys of the settings schema.
// Documentation text is checked in a separate contour (test/docs/), not here.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const SERVER = fileURLToPath(new URL('../src/server.ts', import.meta.url));
const EXAMPLE = fileURLToPath(new URL('../examples/offline.json', import.meta.url));
const TEMPLATE = fileURLToPath(new URL('../examples/https-read.template.json', import.meta.url));
const env = Object.fromEntries(['SystemRoot', 'WINDIR', 'TEMP', 'TMP', 'PATH'].filter((key) => process.env[key] !== undefined).map((key) => [key, process.env[key]]));
const SCHEMA_KEYS = ['catalog', 'allow-rule', 'deny-rule', 'local', 'internal-session', 'endpoint', 'domain', 'soap', 'allow-insecure-http', 'allow-remote-http', 'tls-ca-file', 'username', 'password',
  'service-messages', 'credential-reflection', 'expect-selection', 'event-url-allow', 'previous-selection', 'budgets'];

test('examples/offline.json: допустимый файл настроек без секретов; офлайн-предпросмотр на настоящем процессе — код 0, без сети и stderr', () => {
  const settings = JSON.parse(readFileSync(EXAMPLE, 'utf8'));
  assert.deepEqual(Object.keys(settings).sort(), ['catalog', 'local']);
  for (const key of ['username', 'password', 'endpoint', 'tls-ca-file']) assert.ok(!(key in settings), `в примере нет ключа ${key}`);
  const run = spawnSync(process.execPath, [SERVER, `--config=${EXAMPLE}`, '--preview'], { encoding: 'utf8', env, timeout: 30_000, windowsHide: true });
  assert.deepEqual([run.status, run.stderr], [0, '']);
  const shown = JSON.parse(run.stdout);
  assert.deepEqual([shown.catalog, shown.selected, shown.credentials, shown.scheme], ['2026.09', [], 'absent', 'absent']);
});

test('examples/https-read.template.json: только ключи схемы настроек и только заполнители в угловых скобках; нулевой пин; без реальных значений', () => {
  const raw = readFileSync(TEMPLATE, 'utf8');
  const settings = JSON.parse(raw);
  for (const key of Object.keys(settings)) assert.ok(SCHEMA_KEYS.includes(key), `ключ ${key} есть в схеме`);
  for (const key of ['username', 'password']) assert.match(settings[key], /<[^<>]+>/, `${key}: заполнитель`);
  // The address is a reserved example name (RFC 2606 ".test"): valid as it is, so the preview works, and it never reaches a real host.
  assert.equal(settings.endpoint, 'https://parsec.example.test/IntegrationService/IntegrationService.asmx');
  assert.equal(settings['expect-selection'], '0'.repeat(64));
  assert.deepEqual([settings['allow-insecure-http'], settings['allow-remote-http']], [false, false]);
  assert.ok(raw.endsWith('\n') && !raw.includes('\r'));
});

test('examples/https-read.template.json: предпросмотр «как есть» проходит без сети и без вывода в stderr; выбор не пустой, пин не проверяется', () => {
  const run = spawnSync(process.execPath, [SERVER, `--config=${TEMPLATE}`, '--preview'], { encoding: 'utf8', env, timeout: 30_000, windowsHide: true });
  assert.deepEqual([run.status, run.stderr], [0, '']);
  const shown = JSON.parse(run.stdout);
  assert.equal(shown.catalog, '2026.09');
  assert.ok(shown.selected.length > 0 && shown.selected.every((name: unknown) => typeof name === 'string'), 'шаблон выбирает чтения домена org-unit');
  assert.deepEqual([shown.credentials, shown.scheme], ['present', 'https']);
  assert.equal(shown.requiresPin, true, 'широкое правило требует пина; нулевой пин шаблона предпросмотр не сверяет');
  assert.doesNotMatch(run.stdout, /<operator-(login|password)>/, 'заполнители реквизитов не выводятся');
});
