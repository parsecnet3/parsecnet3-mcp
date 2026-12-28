// Вспомогательный файл модуля config: вычисление и заморозка выбора, пин, допуск serve, пригодность запуска.
// Экспорты: compileSelection, assertSelectionServable, assertSelectionPin, assertLaunchFit.
// Потребляет: ../registry.ts (ТОЛЬКО вызов l0Accepted(registry)), config-rules.ts, config-flags.ts (отказы); проверяемый реестр и редакция приходят аргументами.
// Семантика: И между осями, ИЛИ внутри оси и между allow-правилами; deny вычитается первым; `all` и широкие селекторы выбирают реализованные. Состояние строки: готовая операция ядра →
// заблокированная (`blocked`, причина `blocked_dependency`) → нет кода (`missing`, `missing_adapter`). `blocked_dependency` — S2-операция, не входящая в набор операторских сеансов (OpenSession, OpenSessionWithInLocale, ContinueSession, CloseSession; членство берётся из того же
// источника, что l0Accepted, список имён не дублируется), пока в реестре нет набора операторских сеансов. compileSelection НИКОГДА не отказывает из-за остатка: preview получает строки с различием состояний. Явное имя (ось name) в состоянии `missing`/`blocked` отвергает
// отдельная функция assertSelectionServable (запуск serve): `missing_adapter` либо `blocked_dependency`. Хеш — от редакции (каталог и sha256) и отсортированного списка выбранных имён. Пин проверяет вызывающий
// запуск (preview должен показывать хеш при любом пине): assertSelectionPin. Дельта (`added`, `removed` — списки имён) строится только из проверенных идентификаторов реестра.

import { createHash } from 'node:crypto';
import type { FrozenSelection, KernelConfig, Operation, PolicyReason, PolicyRow, Registry, RegistryEntry, Revision, RevisionRow, SelectionDelta } from '../../contracts/kernel.d.mts';
import { l0Accepted } from '../registry.ts';
import { refuse } from './config-flags.ts';
import { parseRuleSyntax, ruleHasName, ruleMatches } from './config-rules.ts';
import type { Axis, Rule } from './config-rules.ts';

/** Состояние строки выбора: пара `(state, reason)` согласована по ветвям `PolicyRow`. */
type RowState =
  | { readonly state: 'not_selected' | 'ready'; readonly reason: null }
  | { readonly state: 'missing' | 'blocked'; readonly reason: PolicyReason };

const digest = (value: unknown): string => createHash('sha256').update(JSON.stringify(value)).digest('hex');

/** Известные значения осей: имена реестра и значения строк редакции; неизвестное значение в правиле — `invalid_value` с именем флага. */
function assertKnownValues(rules: readonly Rule[], flag: string, registry: Registry, metas: ReadonlyMap<string, RevisionRow | undefined>): void {
  const known: Record<Axis, Set<string>> = { name: new Set(registry.map((entry) => entry.name)), domain: new Set(), risk: new Set(), data: new Set() };
  for (const meta of metas.values()) if (meta !== undefined) { known.domain.add(meta.domain); known.risk.add(meta.risk); for (const label of meta.data) known.data.add(label); }
  for (const rule of rules) {
    if (rule === 'all') continue;
    for (const { axis, values } of rule) if (!values.every((value) => known[axis].has(value))) refuse('invalid_value', flag);
  }
}

const parseRules = (texts: readonly string[]): Rule[] => texts.map((text) => {
  const rule = parseRuleSyntax(text);
  if (rule === null) refuse('invalid_value');
  return rule;
});

/**
 * Члены набора операторских сеансов — записи, входящие в тот набор, который проверяет l0Accepted (тот же источник, список имён здесь НЕ дублируется): запись — член, если реестр, где у ВСЕХ записей есть `operation`, проходит
 * l0Accepted, а тот же реестр без `operation` у этой записи — не проходит. Если реестр не содержит набора операторских сеансов вовсе, членов нет.
 */
function l0Members(registry: Registry): Set<string> {
  const full = registry.map((entry) => ({ ...entry, operation: entry.operation ?? Object.freeze({}) }));
  if (!l0Accepted(full)) return new Set();
  return new Set(registry.map((entry) => entry.name).filter((name) => !l0Accepted(full.map((item) => (item.name === name ? { name } : item)))));
}

/** S2-операция зависит от набора операторских сеансов, если она не член этого набора: lifecycle над ссылкой сеанса исключения не даёт. */
const dependsOnL0 = (entry: RegistryEntry, members: ReadonlySet<string>): boolean => entry.operation?.sessionClass === 'S2' && !members.has(entry.name);

function stateOf(entry: RegistryEntry, selected: boolean, sessionsAccepted: boolean, members: ReadonlySet<string>): RowState {
  if (!selected) return { state: 'not_selected', reason: null };
  const blocked = entry.operation !== undefined && !sessionsAccepted && dependsOnL0(entry, members);
  if (entry.operation !== undefined && !blocked) return { state: 'ready', reason: null };
  return blocked ? { state: 'blocked', reason: 'blocked_dependency' } : { state: 'missing', reason: 'missing_adapter' };
}

/**
 * Дельта к `previous-selection`. Файл не доверен: элементы — только строки-имена реестра (иначе отказ — непроверенная строка в вывод не попадает; в том числе прежний формат
 * `{name, contract}`), дубли имён запрещены; публичная дельта строится только из проверенных идентификаторов: `added` и `removed` — отсортированные списки имён.
 */
function deltaOf(previous: readonly string[] | undefined, selected: readonly string[], registry: Registry): SelectionDelta | null {
  if (previous === undefined) return null;
  const known = new Set(registry.map((entry) => entry.name));
  const was = new Set<string>();
  for (const name of previous) {
    if (typeof name !== 'string' || !known.has(name) || was.has(name)) refuse('config_invalid_value', 'previous-selection');
    was.add(name);
  }
  const now = new Set(selected);
  return Object.freeze({
    added: Object.freeze(selected.filter((name) => !was.has(name))),
    removed: Object.freeze([...was].filter((name) => !now.has(name)).sort()),
  });
}

/** `FrozenSelection` (контракт): хеш, выбранные, строки по реестру, `requiresPin` (есть allow-правило без оси name), дельта к `previous-selection`. */
export function compileSelection(config: KernelConfig, registry: Registry, revision: Revision): FrozenSelection {
  if (revision.catalog !== config.catalog) refuse('revision_mismatch', 'catalog');
  const metas = new Map(registry.map((entry): [string, RevisionRow | undefined] => [entry.name, revision.rowFor(entry.name)]));
  const allow = parseRules(config['allow-rule']);
  const deny = parseRules(config['deny-rule']);
  assertKnownValues(allow, 'allow-rule', registry, metas);
  assertKnownValues(deny, 'deny-rule', registry, metas);
  const sessionsAccepted = l0Accepted(registry);
  const members = l0Members(registry);
  const hits = (rules: readonly Rule[], entry: RegistryEntry): number[] => rules.flatMap((rule, i) => (ruleMatches(rule, entry.name, metas.get(entry.name)) ? [i + 1] : []));
  const rows = registry.map((entry): PolicyRow => {
    const allowHits = hits(allow, entry), denyHits = hits(deny, entry);
    const { state, reason } = stateOf(entry, allowHits.length > 0 && denyHits.length === 0, sessionsAccepted, members);
    // `as`: пара (state, reason) приходит из `stateOf` целиком и согласована по ветвям PolicyRow; разделение при разборе теряет только связь типов.
    return Object.freeze({ name: entry.name, allow: Object.freeze(allowHits), deny: Object.freeze(denyHits), state, reason }) as PolicyRow;
  });
  const selected = Object.freeze(rows.filter((row) => row.state === 'ready').map((row) => row.name).sort());
  const identity: { catalog: string; revision: string | null; selected: readonly string[]; eventUrlAllowSha256?: string } = { catalog: revision.catalog, revision: revision.sha256, selected };
  const urls = config['event-url-allow'];
  if (urls !== undefined) {
    if (!selected.includes('EventsSubscribe')) refuse('flag_conflict', 'event-url-allow');
    identity.eventUrlAllowSha256 = digest(urls);
  }
  const eventUrlAllow = Object.freeze({ present: urls !== undefined, count: urls?.length ?? 0, sha256Prefix: identity.eventUrlAllowSha256?.slice(0, 12) ?? null });
  return Object.freeze({ hash: digest(identity), eventUrlAllow, selected, rows: Object.freeze(rows), requiresPin: allow.some((rule) => !ruleHasName(rule)), delta: deltaOf(config['previous-selection'], selected, registry) });
}

/**
 * Допуск serve: явно названное имя (правило с осью name), которое после deny осталось без кода (`missing_adapter`) или заблокировано зависимостью от операторских сеансов (`blocked_dependency`), отвергается.
 * Широкий остаток не отказ. Preview этой проверки не выполняет.
 */
export function assertSelectionServable(selection: FrozenSelection, config: Pick<KernelConfig, 'allow-rule'>): void {
  const allow = config['allow-rule'].map((text) => parseRuleSyntax(text));
  for (const row of selection.rows) {
    // `!`: номер правила в строке выбора — индекс среди проверенных правил `allow-rule` (`parseRuleSyntax` не вернул `null` при проверке файла).
    if ((row.state === 'missing' || row.state === 'blocked') && row.allow.some((index) => ruleHasName(allow[index - 1]!))) refuse(row.reason, 'allow-rule');
  }
}

/** Пин для запуска `serve`: широкий выбор без `--expect-selection` — `pin_required`; несовпадение хеша — `pin_mismatch`. Preview пин не проверяет. */
export function assertSelectionPin(selection: FrozenSelection, config: Pick<KernelConfig, 'expect-selection'>): void {
  const pin = config['expect-selection'];
  if (pin === undefined) { if (selection.requiresPin) refuse('pin_required', 'expect-selection'); return; }
  if (pin !== selection.hash) refuse('pin_mismatch', 'expect-selection');
}

const opensSession = (op: Operation): boolean => op.lifecycle?.action === 'open' && op.lifecycle.kind === 'session';
const usesInternalLogin = (op: Operation): boolean => op.sessionClass === 'S1' && op.internalDeps.length > 0;

/**
 * Пригодность запуска `serve` ко ВСЕМУ замороженному выбору. Endpoint нужен любому выбранному (`endpoint_required`). Пара реквизитов нужна по ОБЪЕДИНЕНИЮ потребностей: открытию сеанса
 * и внутреннему S1 при `internal-session=allow`. Пара при пустом (в том числе только локальном) выборе или без потребности — `unexpected_credentials`.
 */
export function assertLaunchFit(config: Pick<KernelConfig, 'credentials' | 'endpoint' | 'internal-session'>, selection: FrozenSelection, registry: Registry): void {
  const given = config.credentials !== null;
  if (selection.selected.length === 0) {
    if (given) refuse('unexpected_credentials', 'username');
    return;
  }
  if (config.endpoint === undefined) refuse('endpoint_required', 'endpoint');
  const entries = new Map(registry.map((entry) => [entry.name, entry]));
  const operations = selection.selected.map((name) => entries.get(name)!.operation!);   // `!`: выбраны только готовые операции реестра (запись и `operation` есть)
  const internal = config['internal-session'] === 'allow';
  const needs = operations.some((op) => opensSession(op) || (internal && usesInternalLogin(op)));
  if (needs && !given) refuse('credentials_required', 'username');
  // Пара без потребности: если выбран внутренний S1, а `internal-session` не `allow`, пара не используется только из-за этого флага — подсказка называет его.
  if (!needs && given) refuse('unexpected_credentials', 'username', !internal && operations.some(usesInternalLogin) ? 'internal_session_allow' : undefined);
}
