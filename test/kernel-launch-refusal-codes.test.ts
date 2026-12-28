// Код отказа запуска в тексте stderr. Сообщение: `Ошибка запуска [код]: …`; код — из закрытого списка LAUNCH_REFUSAL_CODES (значения и имена из ввода не попадают).
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { listSourceFiles, logicalName } from '../scripts/lib/source-files.ts';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { createHash } from 'node:crypto';
import type { LaunchRefusalCode } from '../contracts/kernel.d.mts';
import { describeRefusal } from '../src/kernel/config-help.ts';
import { LAUNCH_REFUSAL_CODES, LaunchRefusal } from '../src/kernel/errors.ts';
import { REVISION } from '../src/kernel/revision.ts';
import { launchArgv } from './helpers/launch-file.ts';
import { runKernel } from './helpers/integ-run.ts';

const SERVER = fileURLToPath(new URL('../src/server.ts', import.meta.url));
const baseEnv = Object.fromEntries(['SystemRoot', 'WINDIR', 'TEMP', 'TMP', 'PATH'].filter((key) => process.env[key] !== undefined).map((key) => [key, process.env[key]]));
const start = (args: string[], raw = false) => spawnSync(process.execPath, [SERVER, ...(raw ? args : launchArgv(args).args)], { input: '', encoding: 'utf8', env: baseEnv, timeout: 30_000, windowsHide: true });

test('каждый код из LAUNCH_REFUSAL_CODES виден в тексте: «Ошибка запуска [код]: …», подсказка сохраняется', () => {
  for (const code of LAUNCH_REFUSAL_CODES) {
    const text = describeRefusal(new LaunchRefusal({ code }));
    assert.ok(text.startsWith(`Ошибка запуска [${code}]: `), `${code}: ${text}`);
    assert.match(text, /\. Подсказка: .+\.$/u, code);
    assert.ok(!text.includes('запуск отклонён'), `${code}: есть собственная причина`);
  }
});

test('код стоит и при названном ключе, и при вариантах подсказки; неизвестный код — фиксированный launch_refused, чужое значение не отражается', () => {
  assert.match(describeRefusal(new LaunchRefusal({ code: 'pin_required', flag: 'expect-selection' })), /^Ошибка запуска \[pin_required\]: ключ expect-selection: /u);
  assert.match(describeRefusal(new LaunchRefusal({ code: 'config_invalid_value', flag: 'tls-ca-file' })), /^Ошибка запуска \[config_invalid_value\]: ключ tls-ca-file: /u);
  assert.match(describeRefusal(new LaunchRefusal({ code: 'unexpected_credentials', flag: 'username', hint: 'internal_session_allow' })), /^Ошибка запуска \[unexpected_credentials\]: ключ username: /u);
  // `as`: тест нарочно подаёт значения вне закрытого списка кодов (и `undefined`), чтобы проверить, что чужое значение не отражается.
  for (const code of ['SYNTH-SECRET-CODE', undefined, 'config_secret_keyx']) {
    const text = describeRefusal(new LaunchRefusal({ code } as { code: LaunchRefusalCode }));
    assert.ok(text.startsWith('Ошибка запуска [launch_refused]: '), String(code));
    assert.ok(!text.includes('SYNTH-SECRET-CODE') && !text.includes('config_secret_keyx'));
  }
});

test('настоящий процесс: pin_required, pin_mismatch и invalid_value печатают код в stderr, код выхода 2, stdout пуст', () => {
  const required = start(['--allow-rule=risk:read']);
  assert.deepEqual([required.status, required.stdout], [2, '']);
  assert.match(required.stderr, /^Ошибка запуска \[pin_required\]: ключ expect-selection: /u);
  const mismatch = start(['--allow-rule=risk:read', `--expect-selection=${'0'.repeat(64)}`]);
  assert.deepEqual([mismatch.status, mismatch.stdout], [2, '']);
  assert.match(mismatch.stderr, /^Ошибка запуска \[pin_mismatch\]: ключ expect-selection: /u);
  assert.ok(!mismatch.stderr.includes('0'.repeat(64)), 'значение пина не отражается');
  const missing = start(['--allow-rule=name:NoSuchOperationSynth']);
  assert.deepEqual([missing.status, missing.stdout], [2, '']);
  assert.match(missing.stderr, /^Ошибка запуска \[invalid_value\]: ключ allow-rule: /u);
});

// ───────── миграция пина каталога: прежний формат пина отвергается ─────────
// ПРЕЖНИЙ формат пина: хеш = sha256 JSON.stringify({catalog:'2026.09', revision, selected}), где selected — отсортированные ПАРЫ {name, contract} с прежней меткой контракта.
// Нынешний формат: selected — отсортированные ИМЕНА. Хеш редакции меток (`revision`) не менялся.
// Функция ниже НЕЗАВИСИМО воспроизводит прежний формат; ожидаемые значения закреплены литералами (прежний пин GetVersion вычислен прежним кодом). Состав широких выборов берётся
// не из проверяемого предпросмотра: `domain:service` — литерал, `all` — по файлам операций src/operations/*.ts (один файл — одна операция).
const LEGACY_CONTRACT = 'r' + '2'; // прежняя метка контракта в составе пина
const LEGACY_REVISION_SHA256 = '38e58e70c211393303e42b6433d7c68689495dd1bc3d5dc5055fd2f9ed6d2d10';
const LEGACY_PIN_GET_VERSION = '7bc7058cf31199a5f333a533a31ec76cf17fc5f313aca494a95e6390fbe6d373';
const CURRENT_PIN_GET_VERSION = '59c3d77440bab18ecb1cd9103d04167d103481ea8f90e92a6b74616a56e723c0';
const digest = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const legacyPin = (names: readonly string[]) => digest({ catalog: '2026.09', revision: LEGACY_REVISION_SHA256, selected: [...names].sort().map((name) => ({ name, contract: LEGACY_CONTRACT })) });
const currentPin = (names: readonly string[]) => digest({ catalog: '2026.09', revision: REVISION.sha256, selected: [...names].sort() });
const IMPLEMENTED = listSourceFiles(new URL('../', import.meta.url), { area: 'src/operations', recursive: false }).filter((file) => /^[A-Z][A-Za-z0-9]*\.(?:mjs|ts)$/.test(file)).map(logicalName).sort();
const SERVE = ['--catalog=2026.09', '--allow-insecure-http'];

test('миграция пина: формат прежнего пина воспроизведён независимо и совпадает с закреплённым литералом; хеш редакции меток прежний', () => {
  assert.equal(legacyPin(['GetVersion']), LEGACY_PIN_GET_VERSION, 'прежний формат даёт пин 7bc7058c… (пары {name, contract})');
  assert.equal(currentPin(['GetVersion']), CURRENT_PIN_GET_VERSION);
  assert.notEqual(LEGACY_PIN_GET_VERSION, CURRENT_PIN_GET_VERSION);
  assert.equal(REVISION.sha256, LEGACY_REVISION_SHA256, 'редакция меток не менялась: пины различаются только формой состава выбора');
  assert.ok(IMPLEMENTED.length > 100 && IMPLEMENTED.includes('GetVersion') && IMPLEMENTED.includes('GetDomains'), 'набор файлов операций прочитан');
  assert.notEqual(legacyPin(IMPLEMENTED), currentPin(IMPLEMENTED));
});

test('миграция пина: прежний пин (каталог 2026.09, пары с contract) при том же составе и той же редакции — pin_mismatch (код 2, без значения пина); текущий принимается', async () => {
  const preview = await runKernel({ argv: ['--catalog=2026.09', '--preview', '--allow-rule=name:GetVersion'] });
  assert.equal(JSON.parse(preview.stdout).hash, CURRENT_PIN_GET_VERSION, 'preview отдаёт текущий хеш (литерал)');
  const refused = await runKernel({ argv: [...SERVE, '--allow-rule=name:GetVersion', `--expect-selection=${LEGACY_PIN_GET_VERSION}`], fixture: { replies: [] }, messages: [] });
  assert.equal(refused.code, 2);
  assert.match(refused.stderr, /^Ошибка запуска \[pin_mismatch\]: ключ expect-selection: /u);
  assert.ok(!refused.stderr.includes(LEGACY_PIN_GET_VERSION) && !refused.stderr.includes(CURRENT_PIN_GET_VERSION), 'значения пинов не выводятся');
  assert.deepEqual(refused.posts, [], 'сеть не использовалась');
  const accepted = await runKernel({ argv: [...SERVE, '--allow-rule=name:GetVersion', `--expect-selection=${CURRENT_PIN_GET_VERSION}`], fixture: { replies: [] }, messages: [] });
  assert.equal(accepted.code, 0, accepted.stderr);
  assert.equal(accepted.stderr, 'HTTP не шифрует запросы и не проверяет подлинность службы.\n', 'только предупреждение об HTTP');
});

test('миграция пина: широкий выбор domain:service (литерал состава) — прежний пин отвергается, текущий принимается; без пина — pin_required', async () => {
  const names = ['GetDomains', 'GetVersion'];
  const preview = await runKernel({ argv: ['--catalog=2026.09', '--preview', '--allow-rule=domain:service'] });
  const shown = JSON.parse(preview.stdout);
  assert.equal(shown.requiresPin, true);
  assert.deepEqual(shown.selected, names, 'состав — литерал, не из проверяемого кода');
  assert.equal(shown.hash, currentPin(names));
  const argv = [...SERVE, '--allow-rule=domain:service'];
  const run = (pin: string | undefined) => runKernel({ argv: pin === undefined ? argv : [...argv, `--expect-selection=${pin}`], fixture: { replies: [] }, messages: [] });
  assert.match((await run(undefined)).stderr, /^Ошибка запуска \[pin_required\]: /u);
  const old = await run(legacyPin(names));
  assert.deepEqual([old.code, /^Ошибка запуска \[pin_mismatch\]: /u.test(old.stderr)], [2, true]);
  assert.equal((await run(currentPin(names))).code, 0);
});

test('миграция пина: правило all — состав по файлам операций (независимо от предпросмотра); прежний пин — pin_mismatch, текущий хеш совпадает с независимым', async () => {
  const preview = await runKernel({ argv: ['--catalog=2026.09', '--preview', '--allow-rule=all'] });
  const shown = JSON.parse(preview.stdout);
  assert.deepEqual(shown.selected, IMPLEMENTED, 'all выбирает ровно реализованные операции (по файлам src/operations)');
  assert.equal(shown.hash, currentPin(IMPLEMENTED));
  assert.notEqual(shown.hash, legacyPin(IMPLEMENTED));
  const argv = [...SERVE, '--allow-rule=all'];
  const run = (pin: string) => runKernel({ argv: [...argv, `--expect-selection=${pin}`], fixture: { replies: [] }, messages: [] });
  const old = await run(legacyPin(IMPLEMENTED));
  assert.deepEqual([old.code, /^Ошибка запуска \[pin_mismatch\]: /u.test(old.stderr)], [2, true], 'прежний пин all отвергнут');
  assert.ok(!old.stderr.includes(legacyPin(IMPLEMENTED)));
  // Порядок в bootstrap.selectionOf: пин проверяется ДО пригодности запуска (assertLaunchFit). Поэтому без пары реквизитов верный пин даёт именно credentials_required
  // (при неверном был бы pin_mismatch), а с синтетической парой в файле настроек запуск проходит все проверки и завершается штатно (stdin закрыт) кодом 0.
  const noPair = await run(currentPin(IMPLEMENTED));
  assert.equal(noPair.code, 2, noPair.stderr);
  assert.match(noPair.stderr, /^Ошибка запуска \[credentials_required\]: /u, 'пин пройден, отказ — по пригодности запуска');
  const withPair = await runKernel({ argv: [...argv, `--expect-selection=${currentPin(IMPLEMENTED)}`, '--username=synth-user', '--password=synth-pass-1'], fixture: { replies: [] }, messages: [] });
  assert.equal(withPair.code, 0, withPair.stderr);
  assert.ok(!/\[(?:pin_mismatch|pin_required|credentials_required)\]/u.test(withPair.stderr));
});
