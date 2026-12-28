// Матрица реализации (scripts/gen-implementation-matrix.ts): страница строится из реестра, закреплённой редакции селекторов и файлов проекта, на двух языках из одного набора данных.
// Здесь — без каталога docs/: render над собранными данными проверяется независимым подсчётом (по файлам src/operations/*.ts и редакции).
// Сверка закоммиченных страниц docs/<язык>/implementation-matrix.md — контур документации (test/docs/generated-pages.test.ts).
// Имена SDK здесь не перечисляются: тест матрицы не учитывается в колонке «Файлов с упоминанием».
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import type { Operation, RevisionRow } from '../contracts/kernel.d.mts';
import { REGISTRY } from '../src/registry.ts';
import { REVISION } from '../src/kernel/revision.ts';
import { collect, DICTIONARY, render } from '../scripts/gen-implementation-matrix.ts';
import { listSourceFiles, logicalName, resolveSourceModule } from '../scripts/lib/source-files.ts';

const script = fileURLToPath(new URL('../scripts/gen-implementation-matrix.ts', import.meta.url));
const run = (...args: string[]) => spawnSync(process.execPath, [script, ...args], { encoding: 'utf8', timeout: 60_000 });
const escape = (text: string) => text.replace(/[$()*+.?[\]^{|}\\]/g, '\\$&');
type Lang = 'en' | 'ru';
const LANGS: readonly Lang[] = ['en', 'ru'];
// The generator is not typed yet: its data and its options are named here from what the test passes and reads.
type Collected = Parameters<typeof render>[0];
type CollectOptions = { lang: Lang; referenceExists: (name: string) => Promise<boolean> };
const collectRows = (options: CollectOptions): Promise<Collected> => collect(options);
const data: Record<Lang, Collected> = { en: await collectRows({ lang: 'en', referenceExists: async () => true }), ru: await collectRows({ lang: 'ru', referenceExists: async () => true }) };
const pages: Record<Lang, string> = { en: render(data.en, { lang: 'en' }), ru: render(data.ru, { lang: 'ru' }) };
const names = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

// строки таблицы по именам: | `Имя` | Состояние | Сеанс | Риск | Эффект | Изменяет данные | Выбор | Модуль | Справочник | Файлов | Зависимости |
type Row = { name: string; state: string; session: string; risk: string; effect: string; changes: string; choice: string; module: string; reference: string; tests: number; deps: string };
type Cells = [string, string, string, string, string, string, string, string, string, string, string, string];
const rowsOf = (lang: Lang): Row[] => pages[lang].split('\n').filter((line) => /^\| `[A-Z]\w*` \| /.test(line) && line.split('|').length === 14)
  .map((line) => { const c = line.split('|').slice(1, -1).map((cell) => cell.trim()) as Cells; return { name: c[0].slice(1, -1), state: c[1], session: c[2], risk: c[3].slice(1, -1), effect: c[4], changes: c[5], choice: c[6], module: c[7], reference: c[8], tests: Number(c[9]), deps: c[10] }; });
const summary = (lang: Lang, label: string) => { const m = new RegExp(`^\\| ${escape(label)} \\| (\\d+) \\|$`, 'm').exec(pages[lang]); assert.ok(m, `в сводке нет строки «${label}»`); return Number(m[1]); };

test('состав: 156 имён, каждое ровно один раз, в стабильном алфавитном порядке, одинаковом в обоих языках; выбор по умолчанию — ни одного', () => {
  for (const lang of LANGS) {
    const rows = rowsOf(lang);
    assert.deepEqual(rows.map((row) => row.name), REGISTRY.map((entry) => entry.name).sort(names), lang);
    assert.equal(new Set(rows.map((row) => row.name)).size, 156);
    for (const row of rows) assert.equal(row.choice, DICTIONARY[lang].notSelected, `${lang} ${row.name}`);
  }
  assert.deepEqual(rowsOf('en').map((row) => [row.name, row.session, row.risk, row.effect, row.tests]), rowsOf('ru').map((row) => [row.name, row.session, row.risk, row.effect, row.tests]));
});

test('зависимости вызова: обязательные входные ссылки не смешаны с внутренним сеансовым циклом', () => {
  const text = DICTIONARY.ru;
  const deps = Object.fromEntries(rowsOf('ru').map((row) => [row.name, row.deps]));
  assert.equal(deps.GetEventHistoryResult, `${text.requiredRefs}: \`sessionRef\`, \`reportRef\``);
  assert.equal(deps.SavePerson, `${text.requiredRefs}: \`personEditRef\``);
  assert.equal(deps.GetOrgUnit, `${text.optionalRef}: \`sessionRef\`; ${text.internalOptional}: \`OpenSession\`, \`CloseSession\``);
  assert.equal(deps.GetVersion, '—');
  for (const row of rowsOf('en').filter(({ session }) => session === 'S2' || session === 'S3')) assert.match(row.deps, /^Required: `\w+Ref`/, row.name);
});

test('сводка чисел равна независимому подсчёту по src/operations/*.ts и редакции; риск по редакции; классы сеансов — по декларациям', () => {
  // Модули операций — `.mjs` или `.ts` (одно логическое имя — один файл); независимый подсчёт видит оба расширения.
  const service = new Set(['bind', 'declare', 'index']);
  const files = listSourceFiles(new URL('../', import.meta.url), { area: 'src/operations', recursive: false }).map(logicalName).filter((name) => !service.has(name));
  for (const lang of LANGS) {
    const t = DICTIONARY[lang];
    assert.equal(summary(lang, t.total), 156);
    assert.equal(summary(lang, t.implemented), files.length);
    assert.equal(summary(lang, t.missing), 156 - files.length);
    assert.equal(summary(lang, t.blocked), 0);
    assert.equal(summary(lang, t.cards), 156, 'все справочники «найдены» (проверка существования подставлена)');
    const byName = new Map(rowsOf(lang).map((row) => [row.name, row]));
    for (const name of files) assert.equal((byName.get(name) as Row).state, t.states.ready, name);   // as: every name of `files` is a registry name, so it has a row
    for (const risk of [...new Set(REGISTRY.map((entry) => (REVISION.rowFor(entry.name) as RevisionRow).risk))]) {
      const part = REGISTRY.filter((entry) => (REVISION.rowFor(entry.name) as RevisionRow).risk === risk);   // as (twice): the revision has a row for every registry name
      const ready = part.filter((entry) => entry.operation !== undefined).length;
      const m = new RegExp(`^\\| \`${risk}\` \\| (\\d+) \\| (\\d+) \\| (\\d+) \\| (\\d+) \\|$`, 'm').exec(pages[lang]);
      assert.ok(m, `нет строки риска ${risk}`);
      assert.deepEqual(m.slice(1).map(Number), [ready, 0, part.length - ready, part.length], risk);
      for (const entry of part) assert.equal((byName.get(entry.name) as Row).risk, risk, entry.name);
    }
    const classes = new Map(['S0', 'S1', 'S2', 'S3'].map((cls) => [cls, 0]));
    for (const entry of REGISTRY) classes.set((entry.operation as Operation).sessionClass, (classes.get((entry.operation as Operation).sessionClass) as number) + 1);   // as: every registry entry has its declaration and every class is in the map
    for (const [cls, n] of classes) assert.match(pages[lang], new RegExp(`^\\| ${cls} \\| ${n} \\| 0 \\|$`, 'm'), `${lang} ${cls}`);
    for (const row of rowsOf(lang).filter((item) => files.includes(item.name))) {
      assert.equal(row.module, `\`${resolveSourceModule(new URL('../', import.meta.url), `src/operations/${row.name}`)}\``, row.name);
      assert.equal(row.reference, `[${t.yes}](reference/${row.name}.md)`, row.name);
    }
  }
  assert.doesNotMatch(pages.en + pages.ru, /\br[12]\b/, 'сведений о прежних слоях нет');
});

test('нехватка справочника отражается: при отсутствии карточки колонка и сводка показывают «нет», страница не падает', async () => {
  const rows = await collectRows({ lang: 'en', referenceExists: async (name) => name !== 'GetVersion' });
  const text = render(rows, { lang: 'en' });
  assert.match(text, /^\| `GetVersion` \| .* \| no \| \d+ \| /m);
  assert.match(text, new RegExp(`^\\| ${escape(DICTIONARY.en.cards)} \\| 155 \\|$`, 'm'));
});

test('страница детерминирована и чиста; статические сведения отделены от проверки на живой службе', () => {
  for (const lang of LANGS) {
    const doc = pages[lang];
    assert.ok(doc.endsWith('\n') && !doc.includes('\r') && doc.charCodeAt(0) !== 0xfeff);
    assert.equal(doc, render(data[lang], { lang }), 'повторная сборка даёт тот же текст');
    assert.doesNotMatch(doc, /\d{4}-\d{2}-\d{2}/);
    assert.doesNotMatch(doc, /\d{1,2}\.\d{1,2}\.\d{4}/);
    assert.doesNotMatch(doc, /\b\d{1,2}:\d{2}(:\d{2})?\b/);
    assert.doesNotMatch(doc, /[A-Za-z]:[\\/]|\/Users\/|\\Users\\|AppData|\/home\//i);
    assert.doesNotMatch(doc, /\b(password|passwd|secret|token|apikey|api[_-]key|bearer)\s*[:=]/i);
    assert.doesNotMatch(doc, /https?:\/\//i);
    assert.doesNotMatch(doc, /\b(?:\d{1,3}\.){3}\d{1,3}\b/);
    assert.deepEqual([...new Set(doc.match(/\b[0-9a-f]{40,}\b/g) ?? [])], [REVISION.sha256], 'единственная длинная шестнадцатеричная строка — хеш редакции');
    for (const row of rowsOf(lang)) assert.ok(Number.isInteger(row.tests) && row.tests >= 0, row.name);
  }
  assert.ok(pages.ru.includes('не подтверждает приёмку или проверку на живой службе'));
  assert.ok(pages.ru.includes('Файлов с упоминанием'));
  assert.ok(pages.en.includes('does not prove acceptance or a check against a live service'));
});

test('командная строка генератора: неизвестный язык, режим и аргументы — код 1; --check --file на несуществующий файл — код 1', () => {
  for (const args of [[], ['--r3'], ['--print'], ['--print', 'x'], ['--write', '--file=x'], ['--check', '--file='], ['--check', 'x'], ['--check', '--lang', 'de'], ['--check', '--lang', 'en', '--file=нет-такого-файла.md']]) assert.equal(run(...args).status, 1, args.join(' '));
});
