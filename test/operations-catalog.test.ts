// Каталог операций (scripts/gen-catalog.ts): страница строится ЧИСТОЙ функцией buildCatalog из реестра, закреплённой редакции и допуска, на двух языках из одного набора данных.
// Здесь — без каталога docs/: строки проверяются на штатном и на синтетических реестрах («реализовано»/«нет адаптера»/«заблокирована» — по строке, а не по легенде).
// Сверка закоммиченных страниц docs/<язык>/catalog.md — контур документации (test/docs/generated-pages.test.ts).
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { REGISTRY } from '../src/registry.ts';
import { REVISION } from '../src/kernel/revision.ts';
import { compilePolicy } from '../src/kernel/config.ts';
import { parseWithFlags } from './helpers/launch-file.ts';
import { runKernel, CATALOG_FLAG, S1_ARGV } from './helpers/op-kit.ts';
import { BASE_REGISTRY, SYN_STRINGS, SYN_S0_OPEN, SYN_S0_OPEN_LOCALE, SYN_S2_TOUCH, SYN_S2_SCALAR, SYN_VOID, SYN_REGISTRY, withOps } from './helpers/synthetic-ops.ts';
import { expectedAdmission } from './helpers/contract-checks.ts';
import type { PublishedEntry } from './helpers/contract-checks.ts';
import { buildCatalog, DICTIONARY } from '../scripts/gen-catalog.ts';
import type { Operation, Registry, RegistryEntry } from '../contracts/kernel.d.mts';

type Lang = 'en' | 'ru';
type State = 'ready' | 'blocked' | 'missing';
/** Ячейки строки страницы: девять колонок (имя, область, риск, вид данных, состояние, сеанс, изменяет данные, справочник, проверка). */
type Cells = [name: string, domain: string, risk: string, data: string, state: string, session: string, changes: string, reference: string, verification: string];

const script = fileURLToPath(new URL('../scripts/gen-catalog.ts', import.meta.url));
const run = (...args: string[]) => spawnSync(process.execPath, [script, ...args], { encoding: 'utf8', timeout: 30_000 });
const STATE = { en: DICTIONARY.en.states, ru: DICTIONARY.ru.states };
const tableOf = (registry: Registry, lang: Lang = 'ru', referenceExists: (name: string) => Promise<boolean> = async () => true) => buildCatalog({ registry, revision: REVISION, lang, referenceExists });
// `as`: колонок в строке страницы девять (проверяется длиной заголовка); строки нет — undefined
const cellsOf = (table: string, name: string) => table.split('\n').find((line) => line.startsWith(`| \`${name}\` |`))?.split('|').slice(1, -1).map((cell) => cell.trim()) as Cells | undefined;
const rowsOf = (table: string) => table.split('\n').filter((line) => /^\| `[A-Z]/.test(line)).map((line) => line.split('|').slice(1, -1).map((cell) => cell.trim()) as Cells);
// колонки: 0 имя, 1 область, 2 риск, 3 вид данных, 4 состояние, 5 сеанс, 6 изменяет данные, 7 справочник

/** Ожидаемое независимо выведенное состояние допуска (исполнимо / blocked у S2 до принятия набора операторских сеансов), иначе «нет адаптера». */
// `as`: у записи с operation (ветка после проверки) есть исполнимая операция
const expectedKind = (registry: Registry, entry: RegistryEntry): State => (entry.operation === undefined ? 'missing' : { ready: 'ready', blocked: 'blocked' }[expectedAdmission(registry, entry as PublishedEntry)] as State);

test('страница: строка на каждое из 156 имён реестра в алфавитном порядке; метки и риск — из редакции; состояние — состояние допуска; обе языковые версии из одних данных', async () => {
  const names = REGISTRY.map((entry) => entry.name).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  const pages = { en: await tableOf(REGISTRY, 'en'), ru: await tableOf(REGISTRY, 'ru') };
  for (const lang of ['en', 'ru'] as const) {
    const rows = rowsOf(pages[lang]);
    assert.deepEqual(rows.map((cells) => cells[0].slice(1, -1)), names, lang);
    for (const cells of rows) {
      // `!`: имя из строки страницы есть и в редакции, и в реестре
      const name = cells[0].slice(1, -1), row = REVISION.rowFor(name)!, entry = REGISTRY.find((item) => item.name === name)!;
      assert.deepEqual([cells[1], cells[2], cells[3]], [`\`${row.domain}\``, `\`${row.risk}\``, row.data.map((label) => `\`${label}\``).join(', ')], `${lang} ${name}`);
      assert.equal(cells[4], STATE[lang][expectedKind(REGISTRY, entry)], `${lang} ${name}`);
      assert.equal(cells[7], `[${DICTIONARY[lang].reference}](reference/${name}.md)`, `${lang} ${name}`);
    }
    assert.equal(rows.filter((cells) => cells[4] === STATE[lang].ready).length, 156);
    // `!`: у штатной редакции хеш задан (null — только у заглушки без реестра)
    assert.ok(pages[lang].includes(REVISION.sha256!), 'в каталоге указан хеш редакции (он входит в пин выбора)');
    assert.ok(pages[lang].endsWith('\n') && !pages[lang].includes('\r'));
  }
  // одни и те же данные: после замены словарной части строки двух языков совпадают
  const strip = (cells: Cells, lang: Lang) => [cells[0], cells[1], cells[2], cells[3], Object.keys(STATE[lang]).find((key) => STATE[lang][key as State] === cells[4])];
  assert.deepEqual(rowsOf(pages.en).map((cells) => strip(cells, 'en')), rowsOf(pages.ru).map((cells) => strip(cells, 'ru')));
});

test('страница детерминирована и чиста: без дат, путей рабочего места, адресов; единственная длинная шестнадцатеричная строка — хеш редакции; без колонок ролей и PNOffice', async () => {
  for (const lang of ['en', 'ru'] as const) {
    const page = await tableOf(REGISTRY, lang);
    assert.equal(page, await tableOf(REGISTRY, lang), 'повторная сборка даёт тот же текст');
    assert.doesNotMatch(page, /\d{4}-\d{2}-\d{2}|[A-Za-z]:\\|\/Users\/|AppData|https?:\/\/|\b(?:\d{1,3}\.){3}\d{1,3}\b/);
    assert.deepEqual([...new Set(page.match(/\b[0-9a-f]{40,}\b/g) ?? [])], [REVISION.sha256]);
    assert.doesNotMatch(page, /PNOffice|VisitorPassDistributor/);
    assert.equal(DICTIONARY[lang].header.length, 9);
  }
});

// `!`: при корректных флагах разбор запуска даёт настройки
const policy = async (rule: string, registry: Registry = REGISTRY) => compilePolicy((await parseWithFlags([CATALOG_FLAG, '--preview', `--allow-rule=${rule}`])).config!, registry);

test('страница согласована с фактическим допуском: состояние каждой строки = состояние имени в compilePolicy (явный выбор и правило all)', async () => {
  const page = await tableOf(REGISTRY, 'en');
  const parsed = new Map(rowsOf(page).map((cells) => [cells[0].slice(1, -1), cells[4]]));
  const broad = await policy('all');
  const text: Readonly<Record<string, string>> = { ready: STATE.en.ready, blocked: STATE.en.blocked, missing: STATE.en.missing };
  for (const row of broad.rows) {
    const selected = row.state === 'not_selected' ? undefined : row.state;
    const explicit = (await policy(`name:${row.name}`)).rows.find((item) => item.name === row.name)!.state;   // `!`: имя взято из того же реестра
    assert.equal(parsed.get(row.name), text[explicit], `${row.name}: страница и допуск при явном выборе`);
    assert.equal(selected, explicit, `${row.name}: правило all и явный выбор дают одно состояние`);
  }
});

test('допуск S2 «до набора операторских сеансов» на ФИКСИРОВАННОЙ базе (не на штатном реестре): без набора — blocked, при принятом наборе — исполнимо; результат не зависит от того, какие реальные операции (в том числе набор операторских сеансов и имена синтетики) опубликованы', async () => {
  const stateOf = async (registry: Registry) => (await policy('name:GetEventHistoryResultCount', registry)).rows.find((row) => row.name === 'GetEventHistoryResultCount')!.state;   // `!`: имя есть в реестре
  const before = withOps(BASE_REGISTRY, [SYN_S2_SCALAR]);
  assert.equal(await stateOf(before), 'blocked', 'S2 без набора операторских сеансов');
  assert.equal(await stateOf(withOps(before, [SYN_S0_OPEN, SYN_S0_OPEN_LOCALE, SYN_S2_TOUCH, SYN_VOID])), 'ready', 'S2 при принятом наборе операторских сеансов');
  assert.equal(await stateOf(withOps(before, [SYN_S0_OPEN, SYN_S0_OPEN_LOCALE, SYN_S2_TOUCH])), 'blocked', 'три из четырёх операций операторских сеансов — блокировка остаётся');
});

test('явный выбор имени без адаптера останавливает запуск (код 2, missing_adapter), а широкое правило выбирает только исполнимое и запуск не останавливает (нужен пин); страница говорит это прямо', async () => {
  const missing = 'LicenseRegisterFeatureObject';
  const withoutOperation = ({ operation: _operation, ...entry }: RegistryEntry): RegistryEntry => entry;   // запись без адаптера: ключ `operation` опущен (так её читает и реестр: `operation !== undefined`)
  const registry = REGISTRY.map((entry) => entry.name === missing ? withoutOperation(entry) : entry);
  const explicit = await runKernel({ registry, argv: [...S1_ARGV, `--allow-rule=name:${missing}`], messages: [], fixture: { replies: [] } });
  assert.equal(explicit.code, 2);
  assert.match(explicit.stderr, /явно названная операция не реализована/);
  const pin = (await policy('all', registry)).hash;
  const broad = await runKernel({ registry, argv: [...S1_ARGV, '--allow-rule=all', `--expect-selection=${pin}`], messages: [], fixture: { replies: [] } });
  assert.equal(broad.code, 0, broad.stderr);
  assert.match(await tableOf(REGISTRY, 'ru'), /Явный выбор имени без адаптера или заблокированного \*\*останавливает запуск\*\*, а широкое правило/);
  assert.match(await tableOf(REGISTRY, 'en'), /in an exact `name` rule \*\*stops the launch\*\*; a broad rule/);
});

// ───────── строка страницы на синтетике: таблица строится чистой функцией над ТЕСТОВЫМ реестром ─────────
const stateOfRow = (table: string, name: string) => cellsOf(table, name)?.[4];

test('строка на синтетическом реестре: S2 до набора операторских сеансов — «заблокирована», S3 и S1 — «реализовано»; после изъятия — «нет адаптера» (отката нет); принятие набора снимает блокировку', async () => {
  const S = STATE.ru;
  const withSyn = await tableOf(SYN_REGISTRY);
  for (const [name, text] of [['GetEventHistoryResultCount', S.blocked], ['OpenEventHistorySession', S.blocked], ['CloseEventHistorySession', S.blocked], ['SaveOrgUnit', S.ready], ['DeleteOrgUnit', S.ready], ['AddBioIdentifier', S.ready], ['GetAnyData', S.ready], ['GetPersonIdentifiers', S.missing]] as const) {
    assert.equal(stateOfRow(withSyn, name), text, `${name}: строка с синтетикой`);
  }
  const without = await tableOf(BASE_REGISTRY);
  for (const name of ['GetEventHistoryResultCount', 'OpenEventHistorySession', 'CloseEventHistorySession', 'SaveOrgUnit', 'DeleteOrgUnit', 'AddBioIdentifier', 'GetAnyData']) assert.equal(stateOfRow(without, name), S.missing, `${name}: после изъятия`);
  assert.equal(stateOfRow(without, 'GetPersonIdentifiers'), S.missing, 'база без реальных реализаций: исторический состав не зависит от прежних операций чтения идентификаторов');
  const overlap = Object.freeze(BASE_REGISTRY.map((entry) => (entry.name === 'GetHolidays' ? Object.freeze({ ...entry, operation: Object.freeze({ ...SYN_S2_SCALAR, name: 'GetHolidays', sessionClass: 'S1' }) }) : entry)));
  assert.equal(stateOfRow(await tableOf(overlap), 'GetHolidays'), S.ready, 'добавленная операция');
  assert.equal(stateOfRow(without, 'GetHolidays'), S.missing, 'после изъятия — нет адаптера');
  const accepted = withOps(SYN_REGISTRY, [SYN_S0_OPEN, SYN_S0_OPEN_LOCALE, SYN_S2_TOUCH, SYN_VOID]);
  const unblocked = await tableOf(accepted);
  assert.deepEqual(['GetEventHistoryResultCount', 'OpenEventHistorySession', 'CloseSession', 'ContinueSession'].map((name) => stateOfRow(unblocked, name)), [S.ready, S.ready, S.ready, S.ready], 'при принятом наборе операторских сеансов блокировки нет');
  assert.equal(stateOfRow(await tableOf(withOps(SYN_REGISTRY, [SYN_S0_OPEN, SYN_S0_OPEN_LOCALE, SYN_S2_TOUCH])), 'GetEventHistoryResultCount'), S.blocked, 'три из четырёх — блокировка остаётся');
});

test('строка: у операции без справочника генерация отказывает на обоих языках; у синтетики колонка «Справочник» — ссылка, у прочих — прочерк; сеанс по классу (S1/S2/S3)', async () => {
  await assert.rejects(() => tableOf(SYN_REGISTRY, 'ru', async (name: string) => name !== 'SaveOrgUnit'), /Нет справочника docs\/ru\/reference\/SaveOrgUnit\.md/);
  await assert.rejects(() => tableOf(SYN_REGISTRY, 'en', async (name: string) => name !== 'SaveOrgUnit'), /No reference card docs\/en\/reference\/SaveOrgUnit\.md/);
  const table = await tableOf(SYN_REGISTRY);
  // `!`: проверяемые имена есть и в таблице, и среди синтетических строк
  const line = (name: string) => table.split('\n').find((text) => text.startsWith(`| \`${name}\` |`));
  assert.ok(line('SaveOrgUnit')!.includes('[справочник](reference/SaveOrgUnit.md)') && line('SaveOrgUnit')!.includes('ссылка редактирования: `orgUnitEditRef`'));
  assert.ok(line('GetEventHistoryResultCount')!.includes(STATE.ru.blocked) && line('GetAnyData')!.includes('внутренний или sessionRef'), 'заблокированный S2 — без исполняемого варианта; S1 — внутренний или ссылка');
  const unblocked = await tableOf(withOps(SYN_REGISTRY, [SYN_S0_OPEN, SYN_S0_OPEN_LOCALE, SYN_S2_TOUCH, SYN_VOID]));
  assert.deepEqual(cellsOf(unblocked, 'GetEventHistoryResultCount')!.slice(4, 6), [STATE.ru.ready, 'явно: `sessionRef`, `reportRef`'], 'при принятом наборе операторских сеансов S2 исполним — перечислены все обязательные ссылки декларации');
  assert.ok(line('GetHolidays')!.includes('| — |') && !line('GetHolidays')!.includes('[справочник]'));
});

const withOperationOver = (name: string, op: Operation) => Object.freeze(BASE_REGISTRY.map((entry) => (entry.name === name ? Object.freeze({ ...entry, operation: Object.freeze({ ...op, name }) }) : entry)));

test('вся строка у отсутствующей, заблокированной и исполнимой операции: прочерки сеанса и «изменяет данные» у неисполнимых, метки — из редакции, справочник обязателен у объявленной', async () => {
  // `!`: строки есть у всех проверяемых имён
  const pure = cellsOf(await tableOf(BASE_REGISTRY), 'GetHolidays')!;
  assert.deepEqual([pure[4], pure[5], pure[6]], [STATE.ru.missing, '—', '—'], 'опорная строка без адаптера');
  const fallback = cellsOf(await tableOf(withOperationOver('GetHolidays', SYN_S2_SCALAR)), 'GetHolidays')!;
  assert.deepEqual([fallback[4], fallback[5], fallback[6]], [STATE.ru.blocked, '—', '—'], 'заблокированная: отката нет');
  assert.deepEqual(fallback.slice(0, 4), pure.slice(0, 4), 'метки — из редакции');
  assert.ok(fallback[7].includes('[справочник](reference/GetHolidays.md)'), 'декларация объявлена — справочник обязателен');
  assert.equal(pure[7], '—');
  const executable = cellsOf(await tableOf(withOperationOver('GetHolidays', SYN_STRINGS)), 'GetHolidays')!;
  assert.deepEqual([executable[4], executable[5], executable[6]], [STATE.ru.ready, 'внутренний или sessionRef', 'да'], 'исполняемая операция: сеанс и признак изменения данных — по декларации');
  assert.deepEqual(executable.slice(0, 4), pure.slice(0, 4), 'метки — из редакции в любом случае');
  const blocked = cellsOf(await tableOf(SYN_REGISTRY), 'GetEventHistoryResultCount')!;
  assert.deepEqual([blocked[4], blocked[5], blocked[6]], [STATE.ru.blocked, '—', '—'], 'исполняемого варианта нет — прочерки');
  const missing = cellsOf(await tableOf(BASE_REGISTRY), 'GetEventHistoryResultCount')!;
  assert.deepEqual([missing[4], missing[5], missing[6], missing[7]], [STATE.ru.missing, '—', '—', '—']);
});

test('командная строка генератора: неизвестный язык, режим, лишний аргумент и --file без --check — код 1; --print не пишет файлов', () => {
  for (const args of [[], ['--r3'], ['--print'], ['--print', '--lang', 'all'], ['--check', '--lang', 'de'], ['--write', '--file=x'], ['--check', '--file=x'], ['--check', 'x']]) assert.equal(run(...args).status, 1, args.join(' '));
});
