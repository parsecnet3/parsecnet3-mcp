// Оснастка тестов чтений территорий (четыре S1-чтения: GetTerritoriesHierarhy, GetTerritorySubItems, GetSubAccessGroups, GetHardwareState): независимые построители ответов макета и ожидаемого data.
// Код из src/ не импортируется: ожидание строится из исходных лексических значений (BigInt для 64-битных чисел), поэтому не повторяет ошибку кодека. Значения только синтетические.
//   const xml = territoryXml('component', { NAME: 'Дверь' });            // разметка элемента ответа (xsi:type — по виду записи)
//   const data = territoryData('component', { NAME: 'Дверь' });          // ожидаемая запись в data ($type, FEATURE_MASK десятичной строкой)
import assert from 'node:assert/strict';
import type { Json, JsonObject, Page } from '../../contracts/kernel.d.mts';
import type { FieldEntry } from './expected-xml.ts';
import { nilElement, recordXml, wrap } from './op-kit.ts';

export const G = (n: number): string => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
export const ZERO = '00000000-0000-0000-0000-000000000000';
const guidList = (ids: readonly string[]): string => ids.map((id) => `<guid>${id}</guid>`).join('');

/** Четыре операции пакета: имя, аргументы вызова, поля запроса после sessionID (для expected-xml), форма элемента. */
export type OperationName = 'GetTerritoriesHierarhy' | 'GetTerritorySubItems' | 'GetSubAccessGroups' | 'GetHardwareState';
export type OperationDef = { readonly name: string; readonly args: JsonObject; readonly fields: readonly FieldEntry[] };
export const OPERATIONS: Readonly<Record<OperationName, OperationDef>> = Object.freeze({
  GetTerritoriesHierarhy: Object.freeze({ name: 'GetTerritoriesHierarhy', args: {}, fields: [] }),
  GetTerritorySubItems: Object.freeze({ name: 'GetTerritorySubItems', args: { TerraID: G(0xa1) }, fields: [['TerraID', G(0xa1)] as const] }),
  GetSubAccessGroups: Object.freeze({ name: 'GetSubAccessGroups', args: { accessGroupID: G(0xb1) }, fields: [['accessGroupID', G(0xb1)] as const] }),
  GetHardwareState: Object.freeze({ name: 'GetHardwareState', args: { territoryIDs: [G(0xc1), G(0xc2)] }, fields: [['territoryIDs', [['guid', G(0xc1)], ['guid', G(0xc2)]]] as const] }),
});
// `as`: ключи OPERATIONS — ровно OperationName.
export const NAMES = Object.freeze(Object.keys(OPERATIONS) as OperationName[]);

// ───────────── территории: BaseTerritory → Territory → TerritoryWithComponent ─────────────

/** Порядок полей по виду записи (типы WSDL BaseTerritory, Territory, TerritoryWithComponent): base — BaseTerritory, territory — Territory, component — TerritoryWithComponent. */
const TERRITORY_ORDER = Object.freeze({
  base: ['ID', 'TYPE', 'NAME', 'DESC'],
  territory: ['ID', 'TYPE', 'NAME', 'DESC', 'PARENT_ID'],
  component: ['ID', 'TYPE', 'NAME', 'DESC', 'PARENT_ID', 'COMPONENT_ID', 'FEATURE_MASK'],
});
const TERRITORY_TYPE = Object.freeze({ base: undefined, territory: 'Territory', component: 'TerritoryWithComponent' });
/** Поля записи территории в порядке WSDL; `extra` — подмены и пропуски (undefined — поле пропущено). */
/** Вид записи территории и пара «имя поля — лексическое значение» (`undefined` — поле пропущено). */
export type TerritoryKind = 'base' | 'territory' | 'component';
export type Field = readonly [name: string, value: string | undefined];
type Extra = Record<string, string | undefined>;
export function territoryFields(kind: TerritoryKind, extra: Extra = {}): Field[] {
  const base: Extra = { ID: G(0x11), TYPE: '1', NAME: 'Дверь 1', DESC: 'Описание', PARENT_ID: G(0x10), COMPONENT_ID: G(0x12), FEATURE_MASK: '5' };
  const merged = { ...base, ...extra };
  return TERRITORY_ORDER[kind].map((key): Field => [key, merged[key]]);
}
/** Элемент записи в ответе: `typed` — добавить xsi:type вида (у BaseTerritory его нет), `type` — подмена имени типа (негативные сценарии). */
export const territoryXml = (element: string, kind: TerritoryKind, extra: Extra = {}, { typed = true, type }: { typed?: boolean; type?: string | undefined } = {}): string => recordXml(element, territoryFields(kind, extra), type ?? (typed ? TERRITORY_TYPE[kind] : undefined));
/**
 * Ожидаемая запись data: TYPE — число, FEATURE_MASK — каноническая десятичная строка. `$type` выдаётся, когда в ответе был xsi:type НАСЛЕДНИКА объявленного типа элемента массива (`declared`: Territory
 * у GetTerritoriesHierarhy, BaseTerritory у GetTerritorySubItems); xsi:type, равный объявленному типу, ядро (types-decode.ts) как `$type` не выдаёт — запись и так этого типа.
 */
export function territoryData(kind: TerritoryKind, extra: Extra = {}, { typed = true, declared = 'BaseTerritory' }: { typed?: boolean; declared?: string } = {}) {
  const record = Object.fromEntries(territoryFields(kind, extra).filter(([, value]) => value !== undefined).map(([key, value]): [string, string | number | undefined] => [key, key === 'TYPE' ? Number(value) : key === 'FEATURE_MASK' ? BigInt(value!).toString() : value]));   // `!`: пропущенные поля отброшены фильтром выше
  const type = TERRITORY_TYPE[kind];
  return typed && type !== undefined && type !== declared ? { $type: type, ...record } : record;
}

// ───────────── SubAccessGroup (SubGroupID, ScheduleID, Territories?) ─────────────

/** Поля SubAccessGroup (тип WSDL SubAccessGroup): `Territories` — массив GUID, `undefined` — элемент пропущен, `[]` — пустой контейнер. */
export type SubGroupExtra = { SubGroupID?: string | undefined; ScheduleID?: string | undefined; Territories?: readonly string[] | undefined };
export function subGroupFields(extra: SubGroupExtra = {}): Field[] {
  const base: SubGroupExtra = { SubGroupID: G(0x21), ScheduleID: G(0x22), Territories: [G(0x23), G(0x24)] };
  const merged = { ...base, ...extra };
  return [['SubGroupID', merged.SubGroupID], ['ScheduleID', merged.ScheduleID], ['Territories', merged.Territories === undefined ? undefined : guidList(merged.Territories)]];
}
export const subGroupXml = (fields: readonly Field[]): string => recordXml('SubAccessGroup', fields);
export function subGroupData(extra: SubGroupExtra = {}) {
  const merged = { SubGroupID: G(0x21), ScheduleID: G(0x22), Territories: [G(0x23), G(0x24)], ...extra };
  return Object.fromEntries(Object.entries(merged).filter(([, value]) => value !== undefined));
}

// ───────────── HardwareState (TerritoryID, State) ─────────────

export type StateExtra = { TerritoryID?: string | undefined; State?: string | undefined };
export const stateFields = (extra: StateExtra = {}): Field[] => { const merged = { TerritoryID: G(0x31), State: '2049', ...extra }; return [['TerritoryID', merged.TerritoryID], ['State', merged.State]]; };
export const stateXml = (fields: readonly Field[]): string => recordXml('HardwareState', fields);
export const stateData = (extra: StateExtra = {}) => Object.fromEntries(stateFields(extra).filter(([, value]) => value !== undefined).map(([key, value]): [string, string | undefined] => [key, key === 'State' ? BigInt(value!).toString() : value]));   // `!`: пропущенные поля отброшены фильтром выше

// ───────────── ответы-массивы всех четырёх операций ─────────────

/** Ответ метода-массива: `items` — готовая разметка элементов либо null (nil-позиция); элемент массива называется по типу (`element`). */
export const arrayReply = (operation: string, element: string, items: readonly (string | null)[]): string => wrap(`${operation}Result`, items.map((item) => (item === null ? nilElement(element) : item)).join(''));

/** Спецификация записи территории: вид, подмены полей, опции разметки. */
export type TerritorySpec = readonly [kind: TerritoryKind, extra?: Extra, options?: { typed?: boolean; type?: string | undefined }];
/** Спецификация записи любой из четырёх операций. */
export type Spec = TerritorySpec | SubGroupExtra | StateExtra;

/** Ответ GetTerritoriesHierarhy: элементы — [вид, extra, опции] либо null. */
export const hierarchyReply = (specs: readonly (TerritorySpec | null)[]): string => arrayReply('GetTerritoriesHierarhy', 'Territory', specs.map((spec) => (spec === null ? null : territoryXml('Territory', ...spec))));
/** Ответ GetTerritorySubItems: элемент массива называется BaseTerritory. */
export const subItemsReply = (specs: readonly (TerritorySpec | null)[]): string => arrayReply('GetTerritorySubItems', 'BaseTerritory', specs.map((spec) => (spec === null ? null : territoryXml('BaseTerritory', ...spec))));
export const subGroupsReply = (specs: readonly (SubGroupExtra | null)[]): string => arrayReply('GetSubAccessGroups', 'SubAccessGroup', specs.map((extra) => (extra === null ? null : subGroupXml(subGroupFields(extra)))));
export const statesReply = (specs: readonly (StateExtra | null)[]): string => arrayReply('GetHardwareState', 'HardwareState', specs.map((extra) => (extra === null ? null : stateXml(stateFields(extra)))));
export const hierarchyData = (specs: readonly (TerritorySpec | null)[]) => specs.map((spec) => (spec === null ? null : territoryData(spec[0], spec[1], { ...spec[2], declared: 'Territory' })));
export const subItemsData = (specs: readonly (TerritorySpec | null)[]) => specs.map((spec) => (spec === null ? null : territoryData(spec[0], spec[1], { ...spec[2], declared: 'BaseTerritory' })));
export const subGroupsData = (specs: readonly (SubGroupExtra | null)[]) => specs.map((extra) => (extra === null ? null : subGroupData(extra)));
export const statesData = (specs: readonly (StateExtra | null)[]) => specs.map((extra) => (extra === null ? null : stateData(extra)));

/** Синтетический набор из `count` записей операции с заданным индексом и `extra(i)` (заменяет значения полей записи i). */
export const syntheticSpecs = (name: OperationName, count: number, extra: (index: number) => Extra = () => ({})) => Array.from({ length: count }, (_, i): Spec => {
  if (name === 'GetTerritoriesHierarhy') return [i % 3 === 0 ? 'component' : 'territory', { ID: G(0x1000 + i), PARENT_ID: G(i % 17), COMPONENT_ID: G(0x9000 + i), NAME: `Т-${i}`, FEATURE_MASK: String(2n ** 40n + BigInt(i)), ...extra(i) }];
  if (name === 'GetTerritorySubItems') return [(['base', 'territory', 'component'] as const)[i % 3]!, { ID: G(0x1000 + i), PARENT_ID: G(i % 17), COMPONENT_ID: G(0x9000 + i), NAME: `Т-${i}`, FEATURE_MASK: String(i), ...extra(i) }];
  if (name === 'GetSubAccessGroups') return { SubGroupID: G(0x1000 + i), ScheduleID: G(0x2000 + (i % 5)), Territories: [G(i % 31), G(i % 37)], ...extra(i) };
  return { TerritoryID: G(0x1000 + i), State: String(BigInt(i) * 4097n), ...extra(i) };
});
/** Ответ (разметка) и ожидаемое data для набора записей операции. */
// `as`: спецификации подходят к имени операции (их строит syntheticSpecs для того же имени); таблица принимает любые.
export const replyFor = (name: OperationName, specs: readonly (Spec | null)[]): string => (({ GetTerritoriesHierarhy: hierarchyReply, GetTerritorySubItems: subItemsReply, GetSubAccessGroups: subGroupsReply, GetHardwareState: statesReply }) as Record<OperationName, (specs: readonly (Spec | null)[]) => string>)[name](specs);
// `as`: то же соответствие имени и спецификаций.
export const dataFor = (name: OperationName, specs: readonly (Spec | null)[]) => (({ GetTerritoriesHierarhy: hierarchyData, GetTerritorySubItems: subItemsData, GetSubAccessGroups: subGroupsData, GetHardwareState: statesData }) as Record<OperationName, (specs: readonly (Spec | null)[]) => unknown>)[name](specs);

// ───────────── сборка страниц (одинаково для items и json-bytes) ─────────────

/** Результат инструмента в той части, которую читает сборка страниц (в Failure нет ни `mcp`, ни `data`). */
export type PagedFrame = { readonly isError?: boolean | undefined; readonly structuredContent: { readonly data?: Json | undefined; readonly error?: unknown; readonly mcp?: { readonly page?: Page | undefined } | undefined } };
export const pageOf = (result: PagedFrame): Page | undefined => result.structuredContent.mcp!.page;   // `!`: у кадра без `mcp` (ошибка) чтение падало и раньше
/** Сборка data из страниц, не зависящая от режима: items — склейка срезов массива, json-bytes — JSON из склеенных base64-байт полного data. Возвращает { data, modes }. */
export function assemble(results: readonly PagedFrame[]) {
  const modes = [...new Set(results.map((result) => pageOf(result)?.mode ?? 'whole'))];
  assert.equal(modes.length, 1, `режим страниц меняется внутри ответа: ${modes}`);
  if (modes[0] === 'json-bytes') return { data: JSON.parse(Buffer.concat(results.map((result) => Buffer.from(result.structuredContent.data as string, 'base64'))).toString('utf8')), modes };
  // `as`: в режиме `items` data — массив, в `json-bytes` — строка base64 (режим выбран выше).
  return { data: results.flatMap((result) => result.structuredContent.data as readonly Json[]), modes };
}
/** Проверка непрерывности страниц одного ответа: встык, последняя заканчивается на total и complete без курсора. */
export function assertContiguous(results: readonly PagedFrame[]): void {
  let end = 0;
  for (const result of results) { const page = pageOf(result)!; assert.equal(page.start, end, 'страницы идут встык'); assert.ok(page.end > page.start); end = page.end; }   // `!`: у каждой страницы есть `page`
  assert.equal(end, pageOf(results.at(-1)!)!.total, 'последняя страница заканчивается на total');
  assert.equal(pageOf(results.at(-1)!)!.complete, true);
  assert.equal('cursor' in pageOf(results.at(-1)!)!, false, 'у последней страницы курсора нет');
}
/** Обход страниц одним процессом: первый вызов, затем вызовы с `mcpCursor` до `complete`. Возвращает страницы и размеры кадров; результат без страниц (помещается целиком) — одна «страница». */
export async function walk(call: (name: string, args?: unknown) => Promise<{ result: PagedFrame | undefined; bytes: number }>, name: string, args?: unknown) {
  const results: PagedFrame[] = [], sizes: number[] = [];
  let step = await call(name, args);
  for (;;) {
    // `!`: ответ инструмента есть; иначе TypeError, как и раньше.
    assert.equal(step.result!.isError, undefined, JSON.stringify(step.result!.structuredContent).slice(0, 300));
    results.push(step.result!); sizes.push(step.bytes);
    const page = pageOf(step.result!);
    if (page === undefined || page.complete) return { results, sizes };
    step = await call(name, { mcpCursor: page.cursor });
  }
}
