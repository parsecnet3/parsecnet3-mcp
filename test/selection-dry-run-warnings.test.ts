import assert from 'node:assert/strict';
import { PassThrough, Writable } from 'node:stream';
import test from 'node:test';
import type { Registry } from '../contracts/kernel.d.mts';
import { bootstrap } from '../src/kernel/bootstrap.ts';
import { parseLaunch } from '../src/kernel/config.ts';
import { flagsToSettings } from './helpers/launch-file.ts';
import { REGISTRY } from '../src/registry.ts';
import { REVISION } from '../src/kernel/revision.ts';

/** Метки операции по закреплённой редакции в виде, в котором их показывает строка предпросмотра. */
const labelsOf = (name: string) => { const { domain, risk, data } = REVISION.rowFor(name)!; return { domain, risk, data: [...data] }; };

const person = 'SetPersonWorktimeSchedule';
const orgUnit = 'SaveOrgUnit';
const personOpener = 'OpenPersonEditingSession';
const orgUnitOpener = 'OpenOrgUnitEditingSession';
const events = 'EventsSubscribe';
const selected = (...names: string[]) => names;
const personWarning = (reason: string) => `${person}: открывающая операция для ссылки personEdit (${personOpener}) ${reason}.`;

/** Строка предпросмотра: поля, которые читают проверки этого файла; domain, risk и data есть не у каждой строки (их нет, если имени нет в ревизии), сценарии с метками сверяют их точным сравнением. */
type PreviewRow = { readonly name: string; readonly allow: readonly number[]; readonly deny: readonly number[]; readonly state: string; readonly denied?: boolean; readonly domain?: string; readonly risk?: string; readonly data?: readonly string[] };
/** Отчёт предпросмотра (одна строка JSON): поля, которые читают проверки этого файла; `warnings` есть не всегда. */
type PreviewReport = { readonly selected: string[]; readonly rows: PreviewRow[]; readonly warnings?: string[]; readonly rules: { readonly allow: string[]; readonly deny: string[] }; readonly delta: unknown };
type PreviewOptions = { deny?: string; previous?: string[]; registry?: Registry; allowRules?: string[]; denyRules?: string[] };

async function preview(names: readonly string[], { deny, previous, registry, allowRules, denyRules }: PreviewOptions = {}): Promise<PreviewReport> {
  const argv = ['--catalog=2026.09', '--preview'];
  for (const text of allowRules ?? [`name:${names.join(',')}`]) argv.push(`--allow-rule=${text}`);
  if (denyRules !== undefined) for (const text of denyRules) argv.push(`--deny-rule=${text}`);
  else if (deny !== undefined) argv.push(`--deny-rule=name:${deny}`);
  const { settings, rest } = flagsToSettings(argv);
  const launch = await parseLaunch([...rest, '--config=selection.json'], {}, async (file) => {
    assert.equal(file, 'selection.json');
    return { ...settings, ...(previous === undefined ? {} : { 'previous-selection': previous }) };
  });
  let stdout = '', stderr = '';
  const sink = (append: (text: string) => void) => new Writable({ write(chunk, _, done) { append(chunk.toString('utf8')); done(); } });
  const exit = await bootstrap(launch, {
    env: {}, input: new PassThrough(), output: sink((s) => { stdout += s; }),
    diagnostics: sink((s) => { stderr += s; }), ...(registry === undefined ? {} : { registry }),
  });
  assert.equal(exit, 0, stderr);
  assert.equal(stderr, '');
  assert.match(stdout, /^[^\r\n]+\n$/u);
  return JSON.parse(stdout);
}

test('предпросмотр оставляет единственную S3 выбранной и не добавляет открыватель', async () => {
  const report = await preview([person]);
  assert.deepEqual(report.selected, selected(person));
  assert.deepEqual(report.rows.map(({ name }) => name), [person]);
  assert.deepEqual(report.warnings, [personWarning('не выбрана')]);
});

test('предпросмотр не предупреждает при выбранном открывателе нужного вида', async () => {
  for (const [consumer, opener] of [[person, personOpener], [orgUnit, orgUnitOpener]] satisfies [string, string][]) {
    const report = await preview([consumer, opener]);
    assert.deepEqual(report.selected, selected(...[consumer, opener].sort()));
    assert.equal(Object.hasOwn(report, 'warnings'), false);
  }
});

test('открыватель другого вида не устраняет предупреждение', async () => {
  const report = await preview([person, orgUnitOpener]);
  assert.deepEqual(report.selected, selected(orgUnitOpener, person));
  assert.deepEqual(report.warnings, [personWarning('не выбрана')]);
});

test('предпросмотр отличает deny и сохраняет выбор, пин и дельту прежнего выбора', async () => {
  const previous = [...selected(person), ...selected(personOpener)];
  const singleton = await preview([person], { previous });
  const report = await preview([person, personOpener], { deny: personOpener, previous });
  // Запрещённая правилом операция видна в `rows`, поэтому строки и правила сравниваются отдельно; выбор, хеш, пин и дельта остаются прежними.
  const { warnings, rows, rules, ...selection } = report;
  const { warnings: _, rows: singletonRows, rules: __, ...singletonSelection } = singleton;
  assert.deepEqual(selection, singletonSelection);
  assert.deepEqual(rows.filter(({ name }) => name === person), singletonRows);
  assert.deepEqual(rules, { allow: [`name:${person},${personOpener}`], deny: [`name:${personOpener}`] });
  assert.deepEqual(report.selected, selected(person));
  assert.deepEqual(report.delta, {
    added: [], removed: selected(personOpener),
  });
  assert.deepEqual(warnings, [personWarning('исключена правилом deny')]);
});

test('синтетический реестр без члена набора операторских сеансов даёт blocked_dependency, а не deny', async () => {
  const registry = REGISTRY.filter(({ name }) => name !== 'OpenSession');
  const report = await preview([person, personOpener], { registry });
  assert.deepEqual(report.selected, selected(person));
  assert.deepEqual(report.rows.find(({ name }) => name === personOpener),
    { name: personOpener, allow: [1], deny: [], state: 'blocked', reason: 'blocked_dependency', ...labelsOf(personOpener) });
  assert.deepEqual(report.warnings, [personWarning('заблокирована (blocked_dependency)')]);
});

test('предупреждение EventsSubscribe остаётся первой строкой, обычная операция не предупреждает', async () => {
  const ordinary = await preview(['GetVersion']);
  assert.equal(Object.hasOwn(ordinary, 'warnings'), false);
  const existing = await preview([events]);
  assert.equal(existing.warnings!.length, 1);   // `!`: у EventsSubscribe предупреждение есть всегда
  assert.match(existing.warnings![0]!, /^EventsSubscribe: .*urlDestination/u);
  const combined = await preview([person, events]);
  assert.deepEqual(combined.warnings, [...existing.warnings!, personWarning('не выбрана')]);
});

test('строки предпросмотра несут domain, risk, data и состояние; правила названы один раз в rules', async () => {
  const report = await preview(['GetVersion', 'GetAnyData'], { allowRules: ['name:GetVersion', 'name:GetAnyData;risk:write'] });
  assert.deepEqual(report.rules, { allow: ['name:GetVersion', 'name:GetAnyData;risk:write'], deny: [] });
  const byName = new Map(report.rows.map((row): [string, PreviewRow] => [row.name, row]));
  for (const name of ['GetVersion', 'GetAnyData']) {
    const row = byName.get(name)!;   // `!`: обе строки есть в предпросмотре
    assert.deepEqual({ domain: row.domain, risk: row.risk, data: row.data }, labelsOf(name), name);
    assert.equal(row.state, 'ready');
    assert.deepEqual(row.deny, []);
  }
  assert.deepEqual(byName.get('GetVersion')!.allow, [1]);
  assert.deepEqual(byName.get('GetAnyData')!.allow, [2], 'строка называет разрешившее правило по номеру');
});

test('операция, запрещённая правилом deny, видна в rows с номерами правил и denied:true; одиночное попадание deny не показывается', async () => {
  const report = await preview(['GetVersion', 'GetAnyData'], { denyRules: ['name:GetAnyData', 'domain:schedule'] });
  const row = report.rows.find(({ name }) => name === 'GetAnyData');
  assert.ok(row, 'запрещённая операция видна');
  // Строка сравнивается ЦЕЛИКОМ с литералом (метки — не из проверяемой редакции): номера правил, состояние, denied и причина
  assert.deepEqual(row, { name: 'GetAnyData', allow: [1], deny: [1], state: 'not_selected', reason: null, denied: true, domain: 'unknown', risk: 'write', data: ['unknown'] });
  assert.deepEqual(report.rows.find(({ name }) => name === 'GetVersion'), { name: 'GetVersion', allow: [1], deny: [], state: 'ready', reason: null, domain: 'service', risk: 'read', data: ['metadata'] });
  assert.deepEqual(report.rules.deny, ['name:GetAnyData', 'domain:schedule']);
  assert.equal(report.rules.deny[row.deny[0]! - 1], 'name:GetAnyData', 'номер указывает на строку правила');
  assert.deepEqual(report.selected, ['GetVersion']);
  // операция без allow-попадания, но с deny-попаданием, в строки не попадает (шум); у разрешённых строк denied нет
  assert.equal(report.rows.some((item) => item.deny.length > 0 && item.allow.length === 0), false);
  assert.equal(Object.hasOwn(report.rows.find(({ name }) => name === 'GetVersion')!, 'denied'), false);
});

test('preview для all остаётся компактным (одна строка JSON, размер ограничен), запрет по риску виден', async () => {
  const all = await preview([], { allowRules: ['all'] });
  assert.equal(all.rows.length, 156);
  assert.ok(Buffer.byteLength(JSON.stringify(all)) < 30000, 'размер preview для all');
  const noDestructive = await preview([], { allowRules: ['all'], denyRules: ['risk:destructive'] });
  const denied = noDestructive.rows.filter((row) => row.denied);
  assert.ok(denied.length > 0 && denied.every((row) => row.risk === 'destructive' && row.state === 'not_selected' && row.deny.includes(1)));
  assert.equal(noDestructive.rows.length, 156, 'строки не пропадают');
  assert.equal(noDestructive.selected.length, 156 - denied.length);
});
