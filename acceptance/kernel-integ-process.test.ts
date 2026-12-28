// Сквозные ворота интеграции (кодеки типов + исполнитель операций + запуск/транспорт/RPC) на НАСТОЯЩЕМ stdio под --permission и наблюдателем Socket.connect (интегратор): (а) образцы (S1-чтение и S1-запись с квитанцией) через тестовый вход
// ВНЕ src/ (kernel-integ-entry.ts: настоящие parseLaunch + bootstrap + кодеки типов, исполнитель и транспорт, тестовый реестр) на HTTPS-макете с одноразовым сертификатом, обе версии SOAP, ноль попыток до вызова, точные
// тела POST; (б) штатный src/server.ts и фиксированный тестовый профиль: только офлайн-запуск и листинг.
// Синтетические значения: макет на loopback, службы нет. При REQUIRE_LOOPBACK_TLS=1 пропуск TLS — провал.
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import type { TestContext } from 'node:test';
import { listAllTools, runKernelObserved, runKernelStdio, SERVER_FILE } from './helpers/kernel-stdio.ts';
import type { WireTool } from './helpers/kernel-stdio.ts';
import { exerciseOperation } from './helpers/exercise-operation.ts';
import { request as soapRequest } from '../test/helpers/expected-xml.ts';
import type { FieldEntry } from '../test/helpers/expected-xml.ts';
import type { CycleFrame } from '../test/helpers/op-cycles.ts';
import { FixtureUnavailableError } from '../test/helpers/soap-fixture.ts';
import { CREDENTIALS, KEYS, baseReply, closeReply, holidaysReply, openReply } from '../test/helpers/integ-samples.ts';
import type { SoapVersion } from '../contracts/kernel.d.mts';

/** Параметры запуска дочернего процесса, которые профиль подменяет (вход и право чтения). */
type Launch = { script?: string; flags?: readonly string[]; env?: Record<string, string> };
/** Схема входа инструмента в объёме проверки: одна ветвь `oneOf` или сама схема. */
type InputNode = { readonly oneOf?: readonly InputNode[]; readonly properties?: Readonly<Record<string, unknown>>; readonly required?: readonly string[] };
/** Определение инструмента со схемами, которые читает проверка листинга. */
type SchemaTool = WireTool & {
  readonly inputSchema: InputNode;
  readonly outputSchema: { readonly $defs?: { readonly Present?: { readonly required?: readonly string[]; readonly properties?: { readonly operation?: { readonly const?: unknown } } } } };
};

const ENTRY = fileURLToPath(new URL('./helpers/kernel-integ-entry.ts', import.meta.url));
const FLAGS = Object.freeze([`--allow-fs-read=${ENTRY}`, `--allow-fs-read=${fileURLToPath(new URL('../test/helpers/', import.meta.url))}`]);
const CATALOG_FLAG = '--catalog=2026.09';
const CRED = [`--username=${CREDENTIALS.username}`, `--password=${CREDENTIALS.password}`];
const S1 = [CATALOG_FLAG, '--internal-session=allow', ...CRED];
const FORBIDDEN = [KEYS.internal, CREDENTIALS.password];
// Два S1-чтения фиксированной пары; штатное ожидание использует наличие файлов деклараций, а не испытуемый REGISTRY.
const READS = new Map([
  ['GetOrgUnitSubItems', 'orgUnitID'],
  ['GetPersonScheduleFixes', 'personID'],
]);
const FALLBACK_ENTRY = fileURLToPath(new URL('./helpers/kernel-fallback-entry.ts', import.meta.url));
const fallbackLaunch = (profile: string) => ({
  script: FALLBACK_ENTRY, flags: [`--allow-fs-read=${FALLBACK_ENTRY}`], env: { PN3_TEST_FALLBACK_PROFILE: profile },
});

async function tlsOrSkip(t: TestContext, body: () => Promise<void>) {
  try { return await body(); } catch (error) { if (error instanceof FixtureUnavailableError) { t.skip(error.message); return undefined; } throw error; }
}
const posts = (version: SoapVersion, method: string, fields: readonly FieldEntry[]) => [
  soapRequest({ version, method: 'OpenSession', fields: [['userName', CREDENTIALS.username], ['password', CREDENTIALS.password]] }),
  soapRequest({ version, method, fields }),
  soapRequest({ version, method: 'CloseSession', fields: [['sessionID', KEYS.internal]] }),
];

test('S1-чтение по HTTPS: ноль попыток до вызова, три POST с точными телами в обеих версиях SOAP, ключ сеанса и пароль в stdio не попадают, код выхода 0', async (t) => {
  for (const version of ['1.1', '1.2'] as const) {
    await tlsOrSkip(t, async () => {
      const run = await exerciseOperation<CycleFrame>({
        op: { name: 'GetHolidays' }, argv: [...S1, '--allow-rule=name:GetHolidays', `--soap=${version}`], entry: ENTRY, flags: [...FLAGS], forbidden: FORBIDDEN,
        fixture: { version, protocol: 'https', replies: [openReply(version), holidaysReply(version, ['Новый год', 'Весна']), closeReply(version)] },
        calls: [{ arguments: {} }],
        expectedPosts: posts(version, 'GetHolidays', [['sessionID', KEYS.internal]]),
        expectedFrames: [(frame) => { assert.equal(frame!.isError, undefined); assert.deepEqual(frame!.structuredContent.data, [{ NAME: 'Новый год', MONTH: 1, DAY: 1 }, { NAME: 'Весна', MONTH: 2, DAY: 2 }]); }],
      });
      assert.deepEqual(run.list.map((tool) => tool.name), ['GetHolidays'], `SOAP ${version}: в списке только выбранное`);
      assert.deepEqual([run.counters.posts, run.counters.unexpected, run.counters.oversize], [3, 0, 0]);
    });
  }
});

test('S1-запись с квитанцией по HTTPS: DeleteOrgUnit — точные тела POST, положительная квитанция без isError; отказ службы — isError и исход rejected', async (t) => {
  await tlsOrSkip(t, async () => {
    const args = { op: { name: 'DeleteOrgUnit' }, argv: [...S1, '--allow-rule=name:DeleteOrgUnit'], entry: ENTRY, flags: [...FLAGS], forbidden: FORBIDDEN, calls: [{ arguments: { orgUnitID: KEYS.unit } }],
      expectedPosts: posts('1.1', 'DeleteOrgUnit', [['sessionID', KEYS.internal], ['orgUnitID', KEYS.unit]]) };
    await exerciseOperation<CycleFrame>({ ...args, fixture: { protocol: 'https', replies: [openReply('1.1'), baseReply('1.1', 'DeleteOrgUnit', 0), closeReply('1.1')] },
      expectedFrames: [(frame) => { assert.equal(frame!.isError, undefined); assert.deepEqual(frame!.structuredContent.data, { Result: 0 }); }] });
    await exerciseOperation<CycleFrame>({ ...args, fixture: { protocol: 'https', replies: [openReply('1.1'), baseReply('1.1', 'DeleteOrgUnit', -3, 'нет доступа'), closeReply('1.1')] },
      expectedFrames: [(frame) => { assert.equal(frame!.isError, true); assert.equal(frame!.structuredContent.mcp!.outcome, 'rejected'); }] });   // `!`: у прикладного отказа есть `mcp`
  });
});

test('штатный src/server.ts: справка и предпросмотр — код 0 без соединений; неизвестное имя, отсутствующий адаптер в фиксированном макете и отсутствие адреса — разные отказы', async () => {
  const batch = (args: readonly string[], profile: Launch = {}) => runKernelObserved({ ...profile, args, input: '' });
  const help = await batch(['--help']);
  assert.deepEqual([help.code, help.stderr, help.observer.attempts], [0, '', 0]);
  assert.match(help.stdout, /Коды выхода: 0 штатно.*4 авария stdio/);
  const preview = await batch([CATALOG_FLAG, '--preview', '--allow-rule=name:GetVersion,GetDomains']);
  assert.deepEqual([preview.code, preview.stderr, preview.observer.attempts], [0, '', 0]);
  const line = JSON.parse(preview.stdout);
  assert.deepEqual(line.selected, ['GetDomains', 'GetVersion']);
  for (const [args, pattern, profile] of [
    [[CATALOG_FLAG, '--allow-rule=name:GetHolidaysSynthetic'], /ключ allow-rule: недопустимое значение/],
    [[CATALOG_FLAG, '--allow-rule=name:LicenseRegisterFeatureObject', '--endpoint=https://h.test/S.asmx'], /ключ allow-rule: явно названная операция не реализована/, { script: ENTRY, flags: FLAGS }],
    [[CATALOG_FLAG, '--allow-rule=name:GetVersion'], /ключ endpoint: для выбранных операций нужен адрес службы/],
  ] as const) {
    const run = await batch(args, profile);
    assert.equal(run.code, 2, args.join(' '));
    assert.equal(run.stdout, '');
    assert.match(run.stderr, pattern);
    assert.equal(run.observer.attempts, 0);
    assert.ok(!run.stderr.includes('h.test'), 'адрес не отражается');
  }
});

async function assertFallbackProfile(t: TestContext, launch: Launch & { script: string }, expected: readonly string[]) {
  // Нарочно обратный порядок разрешённых имён: порядок выдачи задаёт контракт (имена по алфавиту), а не флаг.
  const rule = `--allow-rule=name:${[...READS.keys()].reverse().join(',')}`;
  const preview = await runKernelObserved({ ...launch, args: [CATALOG_FLAG, rule, '--preview'], input: '' });
  assert.deepEqual([preview.code, preview.stderr, preview.observer.attempts], [0, '', 0]);
  assert.deepEqual(JSON.parse(preview.stdout).selected, expected);

  const endpoint = '--endpoint=https://127.0.0.1:9/IntegrationService.asmx';
  const args = [...S1, rule, endpoint];
  const order = [...expected];
  const served = await runKernelStdio({
    ...launch, args: [...args, '--soap=1.2'], forbidden: FORBIDDEN,
    exchange: async (io) => {
      const tools = await listAllTools(io) as SchemaTool[];   // `as`: каждое определение инструмента несёт `inputSchema` и `outputSchema`
      assert.deepEqual(tools.map(({ name }) => name), order); // Полный список, без публикации внутренних Open/Close.
      for (const tool of tools) {
        const input = tool.inputSchema.oneOf?.[0] ?? tool.inputSchema;
        const arg = READS.get(tool.name);
        assert.deepEqual(Object.keys(input.properties!).sort(), [arg, 'sessionRef'].sort(), tool.name);   // `!`: `properties` и `$defs.Present` есть у схем инструментов чтения (иначе TypeError, как и раньше)
        assert.deepEqual(input.required, [arg], tool.name);
        assert.deepEqual(tool.outputSchema.$defs!.Present!.required, ['operation', 'data', 'mcp'], tool.name);
        assert.equal(tool.outputSchema.$defs!.Present!.properties!.operation!.const, tool.name);
      }
    },
  });
  assert.deepEqual([served.code, served.observer.attempts], [0, 0], served.stderr);
  t.diagnostic(`Проверены ${order.length} операции; попытки Socket.connect: 0`);
}

const readContracts = () => [...READS.keys()];

test('fallback: штатный src/server.ts — реальные контракты фиксированной пары, SOAP 1.2, без сети', (t) => {
  for (const name of READS.keys()) assert.ok(existsSync(new URL(`../src/operations/${name}.ts`, import.meta.url)), `${name}: декларация есть`);
  return assertFallbackProfile(t, { script: SERVER_FILE }, readContracts());
});

test('fallback: локальная пара образцов — полный листинг SOAP 1.2 без сети', (t) =>
  assertFallbackProfile(t, fallbackLaunch('modern-pair'), readContracts()));
