// Тестовая оснастка (интегратор): настройки запуска — только файл JSON. Командная строка продукта — `--config`, `--preview`, `--help`, поэтому тесты, которым нужен выбор, адрес, реквизиты
// и бюджеты, пишут ВРЕМЕННЫЙ файл настроек (каталог ОС вне репозитория, синтетические значения) и передают `--config=<путь>`.
// Экспорты: flagsToSettings, settingsFile, launchArgv, parseWithFlags, settingsDir, makeOwnedDir.
// Каталог файлов настроек — `mkdtemp` (уникален атомарно, не от PID); при выходе удаляется только он сам, остаток прежнего прогона не трогается.
// Для краткости записи тестов настройки задаются прежним видом списка `--ключ=значение` и переводятся в объект настроек по таблице ниже; это только форма записи теста: проверки продукта идут
// по настоящему файлу (дочерний процесс, readConfigFile) либо по тому же закрытому разбору объекта (parseWithFlags). Прочие аргументы (`--preview`, `--help`, `--config=`, неизвестные)
// остаются в командной строке без изменений. Имя файла — порядковый номер по содержимому: одинаковые настройки в этом процессе — один и тот же путь (нужно сравнению запусков в барьере «ноль до вызова»); от содержимого имя не вычисляется.
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { JsonObject, StartEnv } from '../../contracts/kernel.d.mts';
import { parseLaunch } from '../../src/kernel/config.ts';
import { readCaFile } from '../../src/kernel/config-file.ts';
import { BUDGET_SPECS } from '../../src/kernel/limits.ts';

/**
 * Атомарно уникальный каталог внутри `parent` (`mkdtemp`: имя не выводится из PID и не совпадает с остатком прежнего прогона). Возвращает `{ dir, dispose }`:
 * `dispose` удаляет ТОЛЬКО созданный здесь каталог; чужие каталоги и остатки аварийных прогонов не затрагиваются.
 */
export function makeOwnedDir(parent: string): { dir: string; dispose: () => void } {
  const dir = mkdtempSync(join(parent, 'pn3-mcp-settings-'));
  return { dir, dispose: () => rmSync(dir, { recursive: true, force: true }) };
}

let owned: ReturnType<typeof makeOwnedDir> | null = null;
/** Каталог временных файлов настроек этого процесса теста: вне репозитория, создаётся при первом обращении, удаляется при выходе (только свой). */
export function settingsDir(): string {
  if (owned === null) {
    owned = makeOwnedDir(tmpdir());
    process.on('exit', owned.dispose);
  }
  return owned.dir;
}

const STRINGS = new Set<string>(['catalog', 'local', 'internal-session', 'endpoint', 'domain', 'soap', 'service-messages', 'credential-reflection', 'expect-selection', 'username', 'password', 'tls-ca-file']);
const BOOLEANS = new Set<string>(['allow-insecure-http', 'allow-remote-http']);
const LISTS = new Set<string>(['allow-rule', 'deny-rule', 'event-url-allow']);
const BUDGETS = new Set<string>(BUDGET_SPECS.map((spec) => spec.flag));   // имена бюджетов — те же, что в таблице ядра (только для перевода формы записи)
const INTEGER = /^(?:0|[1-9][0-9]{0,15})$/;
/** Значения бюджетов в файле настроек: число, строка (нечисловое, схема отвергнет) или тройка таймаутов. */
type BudgetValue = number | string | (number | string)[];
/** Настройки запуска в форме файла: строки, флаги, списки и таблица бюджетов (значение без `=` остаётся `undefined`). */
export type LaunchSettings = { [key: string]: string | boolean | string[] | Record<string, BudgetValue> | undefined; budgets?: Record<string, BudgetValue> };
const asNumber = (text: string): number | string => (INTEGER.test(text) ? Number(text) : text);

/** Прежний список `--ключ=значение` → `{ settings, rest }`: известные ключи — в объект, прочее — в `rest` (остаётся в командной строке). Нечисловой бюджет остаётся строкой (схема его отвергнет). */
export function flagsToSettings(argv: readonly string[]): { settings: LaunchSettings; rest: string[] } {
  const settings: LaunchSettings = {}, rest: string[] = [];
  for (const arg of argv) {
    const match = /^--([a-z-]+)(?:=([\s\S]*))?$/.exec(arg);
    const name = match?.[1]!, value = match?.[2];   // `!`: без совпадения name — undefined; Set.has(undefined) даёт false, ветви с name не достигаются
    if (STRINGS.has(name)) settings[name] = value;
    else if (BOOLEANS.has(name)) settings[name] = true;
    else if (LISTS.has(name) && value !== undefined) ((settings[name] ??= []) as string[]).push(value);   // `as`: у списочных ключей значение — массив строк
    else if (BUDGETS.has(name) && value !== undefined) (settings.budgets ??= {})[name] = name === 'timeout-ms' ? value.split(',').map(asNumber) : asNumber(value);
    else rest.push(arg);
  }
  return { settings, rest };
}

const FILES = new Map<string, string>();   // текст настроек → путь файла в каталоге этого процесса; номер файла — порядок первого появления
/** Записывает настройки во временный файл и возвращает путь: одинаковый текст настроек — тот же путь (номер по порядку первого появления, имя не вычисляется из содержимого). */
export function settingsFile(settings: unknown): string {
  const text = JSON.stringify(settings);
  let path = FILES.get(text);
  if (path === undefined) {
    path = join(settingsDir(), `settings-${FILES.size + 1}.json`);
    FILES.set(text, path);
  }
  writeFileSync(path, text, 'utf8');
  return path;
}

/** Командная строка продукта для прежнего списка: `[...rest, --config=<файл>]` (файл — только если есть настройки). Возвращает `{ args, file }`. */
export function launchArgv(argv: readonly string[]): { args: string[]; file: string | null } {
  const { settings, rest } = flagsToSettings(argv);
  if (Object.keys(settings).length === 0) return { args: rest, file: null };
  // явный `--config=<файл теста>` вместе с отдельными ключами: файл читается и объединяется с ключами во ВРЕМЕННЫЙ файл (в продукте слияния нет — это только удобство записи теста;
  // ключи списка перекрывают файл, бюджеты объединяются по именам)
  const explicit = rest.findIndex((arg) => arg.startsWith('--config='));
  if (explicit >= 0) {
    const base: LaunchSettings = JSON.parse(readFileSync(rest[explicit]!.slice('--config='.length), 'utf8'));   // `!`: индекс найден findIndex
    const merged = { ...base, ...settings, ...(base.budgets || settings.budgets ? { budgets: { ...base.budgets, ...settings.budgets } } : {}) };
    const file = settingsFile(merged);
    return { args: [...rest.filter((_, index) => index !== explicit), `--config=${file}`], file };
  }
  const file = settingsFile(settings);
  return { args: [...rest, `--config=${file}`], file };
}

/**
 * Внутрипроцессный parseLaunch без диска: настройки отдаёт читатель-замыкание, PEM читает настоящий readCaFile. Для тестов выбора и пина; файловые проверки — в
 * kernel-config-file*.test.ts и в процессных тестах.
 */
export async function parseWithFlags(argv: readonly string[], env: StartEnv = {}, readCa: typeof readCaFile = readCaFile): ReturnType<typeof parseLaunch> {
  const { settings, rest } = flagsToSettings(argv);
  const withFile = Object.keys(settings).length > 0;
  return parseLaunch([...rest, ...(withFile ? ['--config=memory.json'] : [])], env, async () => settings as JsonObject, readCa);   // `as`: контракт читателя — JsonObject; ключ без значения остаётся undefined, как и раньше
}
