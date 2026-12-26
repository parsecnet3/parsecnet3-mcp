// Оснастка тестов чтений территорий (четыре S1-чтения: GetTerritoriesHierarhy, GetTerritorySubItems, GetSubAccessGroups, GetHardwareState): независимые построители ответов макета и ожидаемого data.
// Код из src/ не импортируется: ожидание строится из исходных лексических значений (BigInt для 64-битных чисел), поэтому не повторяет ошибку кодека. Значения только синтетические.
//   const xml = territoryXml('component', { NAME: 'Дверь' });            // разметка элемента ответа (xsi:type — по виду записи)
//   const data = territoryData('component', { NAME: 'Дверь' });          // ожидаемая запись в data ($type, FEATURE_MASK десятичной строкой)
import assert from 'node:assert/strict';
import { nilElement, recordXml, wrap } from './op-kit.mjs';

export const G = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
export const ZERO = '00000000-0000-0000-0000-000000000000';
const guidList = (ids) => ids.map((id) => `<guid>${id}</guid>`).join('');

/** Четыре операции пакета: имя, аргументы вызова, поля запроса после sessionID (для expected-xml), форма элемента. */
export const OPERATIONS = Object.freeze({
  GetTerritoriesHierarhy: Object.freeze({ name: 'GetTerritoriesHierarhy', args: {}, fields: [] }),
  GetTerritorySubItems: Object.freeze({ name: 'GetTerritorySubItems', args: { TerraID: G(0xa1) }, fields: [['TerraID', G(0xa1)]] }),
  GetSubAccessGroups: Object.freeze({ name: 'GetSubAccessGroups', args: { accessGroupID: G(0xb1) }, fields: [['accessGroupID', G(0xb1)]] }),
  GetHardwareState: Object.freeze({ name: 'GetHardwareState', args: { territoryIDs: [G(0xc1), G(0xc2)] }, fields: [['territoryIDs', [['guid', G(0xc1)], ['guid', G(0xc2)]]]] }),
});
export const NAMES = Object.freeze(Object.keys(OPERATIONS));

// ───────────── территории: BaseTerritory → Territory → TerritoryWithComponent ─────────────

/** Порядок полей по виду записи (типы WSDL BaseTerritory, Territory, TerritoryWithComponent): base — BaseTerritory, territory — Territory, component — TerritoryWithComponent. */
const TERRITORY_ORDER = Object.freeze({
  base: ['ID', 'TYPE', 'NAME', 'DESC'],
  territory: ['ID', 'TYPE', 'NAME', 'DESC', 'PARENT_ID'],
  component: ['ID', 'TYPE', 'NAME', 'DESC', 'PARENT_ID', 'COMPONENT_ID', 'FEATURE_MASK'],
});
const TERRITORY_TYPE = Object.freeze({ base: undefined, territory: 'Territory', component: 'TerritoryWithComponent' });
/** Поля записи территории в порядке WSDL; `extra` — подмены и пропуски (undefined — поле пропущено). */
export function territoryFields(kind, extra = {}) {
  const base = { ID: G(0x11), TYPE: '1', NAME: 'Дверь 1', DESC: 'Описание', PARENT_ID: G(0x10), COMPONENT_ID: G(0x12), FEATURE_MASK: '5' };
  const merged = { ...base, ...extra };
  return TERRITORY_ORDER[kind].map((key) => [key, merged[key]]);
}
/** Элемент записи в ответе: `typed` — добавить xsi:type вида (у BaseTerritory его нет), `type` — подмена имени типа (негативные сценарии). */
export const territoryXml = (element, kind, extra = {}, { typed = true, type } = {}) => recordXml(element, territoryFields(kind, extra), type ?? (typed ? TERRITORY_TYPE[kind] : undefined));
/**
 * Ожидаемая запись data: TYPE — число, FEATURE_MASK — каноническая десятичная строка. `$type` выдаётся, когда в ответе был xsi:type НАСЛЕДНИКА объявленного типа элемента массива (`declared`: Territory
 * у GetTerritoriesHierarhy, BaseTerritory у GetTerritorySubItems); xsi:type, равный объявленному типу, ядро (types-decode.mjs) как `$type` не выдаёт — запись и так этого типа.
 */
export function territoryData(kind, extra = {}, { typed = true, declared = 'BaseTerritory' } = {}) {
  const record = Object.fromEntries(territoryFields(kind, extra).filter(([, value]) => value !== undefined).map(([key, value]) => [key, key === 'TYPE' ? Number(value) : key === 'FEATURE_MASK' ? BigInt(value).toString() : value]));
  const type = TERRITORY_TYPE[kind];
  return typed && type !== undefined && type !== declared ? { $type: type, ...record } : record;
}

// ───────────── SubAccessGroup (SubGroupID, ScheduleID, Territories?) ─────────────

/** Поля SubAccessGroup (тип WSDL SubAccessGroup): `Territories` — массив GUID, `undefined` — элемент пропущен, `[]` — пустой контейнер. */
export function subGroupFields(extra = {}) {
  const base = { SubGroupID: G(0x21), ScheduleID: G(0x22), Territories: [G(0x23), G(0x24)] };
  const merged = { ...base, ...extra };
  return [['SubGroupID', merged.SubGroupID], ['ScheduleID', merged.ScheduleID], ['Territories', merged.Territories === undefined ? undefined : guidList(merged.Territories)]];
}
export const subGroupXml = (fields) => recordXml('SubAccessGroup', fields);
export function subGroupData(extra = {}) {
  const merged = { SubGroupID: G(0x21), ScheduleID: G(0x22), Territories: [G(0x23), G(0x24)], ...extra };
  return Object.fromEntries(Object.entries(merged).filter(([, value]) => value !== undefined));
}

// ───────────── HardwareState (TerritoryID, State) ─────────────

export const stateFields = (extra = {}) => { const merged = { TerritoryID: G(0x31), State: '2049', ...extra }; return [['TerritoryID', merged.TerritoryID], ['State', merged.State]]; };
export const stateXml = (fields) => recordXml('HardwareState', fields);
export const stateData = (extra = {}) => Object.fromEntries(stateFields(extra).filter(([, value]) => value !== undefined).map(([key, value]) => [key, key === 'State' ? BigInt(value).toString() : value]));

// ───────────── ответы-массивы всех четырёх операций ─────────────

/** Ответ метода-массива: `items` — готовая разметка элементов либо null (nil-позиция); элемент массива называется по типу (`element`). */
export const arrayReply = (operation, element, items) => wrap(`${operation}Result`, items.map((item) => (item === null ? nilElement(element) : item)).join(''));

/** Ответ GetTerritoriesHierarhy: элементы — [вид, extra, опции] либо null. */
export const hierarchyReply = (specs) => arrayReply('GetTerritoriesHierarhy', 'Territory', specs.map((spec) => (spec === null ? null : territoryXml('Territory', ...spec))));
/** Ответ GetTerritorySubItems: элемент массива называется BaseTerritory. */
export const subItemsReply = (specs) => arrayReply('GetTerritorySubItems', 'BaseTerritory', specs.map((spec) => (spec === null ? null : territoryXml('BaseTerritory', ...spec))));
export const subGroupsReply = (specs) => arrayReply('GetSubAccessGroups', 'SubAccessGroup', specs.map((extra) => (extra === null ? null : subGroupXml(subGroupFields(extra)))));
export const statesReply = (specs) => arrayReply('GetHardwareState', 'HardwareState', specs.map((extra) => (extra === null ? null : stateXml(stateFields(extra)))));
export const hierarchyData = (specs) => specs.map((spec) => (spec === null ? null : territoryData(spec[0], spec[1], { ...spec[2], declared: 'Territory' })));
export const subItemsData = (specs) => specs.map((spec) => (spec === null ? null : territoryData(spec[0], spec[1], { ...spec[2], declared: 'BaseTerritory' })));
export const subGroupsData = (specs) => specs.map((extra) => (extra === null ? null : subGroupData(extra)));
export const statesData = (specs) => specs.map((extra) => (extra === null ? null : stateData(extra)));

/** Синтетический набор из `count` записей операции с заданным индексом и `extra(i)` (заменяет значения полей записи i). */
export const syntheticSpecs = (name, count, extra = () => ({})) => Array.from({ length: count }, (_, i) => {
  if (name === 'GetTerritoriesHierarhy') return [i % 3 === 0 ? 'component' : 'territory', { ID: G(0x1000 + i), PARENT_ID: G(i % 17), COMPONENT_ID: G(0x9000 + i), NAME: `Т-${i}`, FEATURE_MASK: String(2n ** 40n + BigInt(i)), ...extra(i) }];
  if (name === 'GetTerritorySubItems') return [['base', 'territory', 'component'][i % 3], { ID: G(0x1000 + i), PARENT_ID: G(i % 17), COMPONENT_ID: G(0x9000 + i), NAME: `Т-${i}`, FEATURE_MASK: String(i), ...extra(i) }];
  if (name === 'GetSubAccessGroups') return { SubGroupID: G(0x1000 + i), ScheduleID: G(0x2000 + (i % 5)), Territories: [G(i % 31), G(i % 37)], ...extra(i) };
  return { TerritoryID: G(0x1000 + i), State: String(BigInt(i) * 4097n), ...extra(i) };
});
/** Ответ (разметка) и ожидаемое data для набора записей операции. */
export const replyFor = (name, specs) => ({ GetTerritoriesHierarhy: hierarchyReply, GetTerritorySubItems: subItemsReply, GetSubAccessGroups: subGroupsReply, GetHardwareState: statesReply })[name](specs);
export const dataFor = (name, specs) => ({ GetTerritoriesHierarhy: hierarchyData, GetTerritorySubItems: subItemsData, GetSubAccessGroups: subGroupsData, GetHardwareState: statesData })[name](specs);

// ───────────── сборка страниц (одинаково для items и json-bytes) ─────────────

export const pageOf = (result) => result.structuredContent.mcp.page;
/** Сборка data из страниц, не зависящая от режима: items — склейка срезов массива, json-bytes — JSON из склеенных base64-байт полного data. Возвращает { data, modes }. */
export function assemble(results) {
  const modes = [...new Set(results.map((result) => pageOf(result)?.mode ?? 'whole'))];
  assert.equal(modes.length, 1, `режим страниц меняется внутри ответа: ${modes}`);
  if (modes[0] === 'json-bytes') return { data: JSON.parse(Buffer.concat(results.map((result) => Buffer.from(result.structuredContent.data, 'base64'))).toString('utf8')), modes };
  return { data: results.flatMap((result) => result.structuredContent.data), modes };
}
/** Проверка непрерывности страниц одного ответа: встык, последняя заканчивается на total и complete без курсора. */
export function assertContiguous(results) {
  let end = 0;
  for (const result of results) { const page = pageOf(result); assert.equal(page.start, end, 'страницы идут встык'); assert.ok(page.end > page.start); end = page.end; }
  assert.equal(end, pageOf(results.at(-1)).total, 'последняя страница заканчивается на total');
  assert.equal(pageOf(results.at(-1)).complete, true);
  assert.equal('cursor' in pageOf(results.at(-1)), false, 'у последней страницы курсора нет');
}
/** Обход страниц одним процессом: первый вызов, затем вызовы с `mcpCursor` до `complete`. Возвращает страницы и размеры кадров; результат без страниц (помещается целиком) — одна «страница». */
export async function walk(call, name, args) {
  const results = [], sizes = [];
  let step = await call(name, args);
  for (;;) {
    assert.equal(step.result.isError, undefined, JSON.stringify(step.result.structuredContent).slice(0, 300));
    results.push(step.result); sizes.push(step.bytes);
    const page = pageOf(step.result);
    if (page === undefined || page.complete) return { results, sizes };
    step = await call(name, { mcpCursor: page.cursor });
  }
}
