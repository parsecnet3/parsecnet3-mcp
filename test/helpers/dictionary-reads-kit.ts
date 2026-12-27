// Синтетические ответы по WSDL, независимо от деклараций и кодеков.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import type { JsonObject, Operation, ToolResult } from '../../contracts/kernel.d.mts';
import { REGISTRY } from '../../src/registry.ts';
import { CREDENTIALS, nilElement, recordXml, tag, wrap } from './op-kit.ts';
import type { XmlField } from './op-kit.ts';
import { escapeText } from './expected-xml.ts';
import { assertKeyAbsent, assertValueAbsent } from './leak-detect.ts';

export const GOLDEN = JSON.parse(readFileSync(new URL('../fixtures/wsdl-golden-requests.json', import.meta.url), 'utf8')).operations;
export const KEY = 'abcdef01-abcd-4abc-8def-abcdef012345';
export const ZERO = '00000000-0000-0000-0000-000000000000';
export const ID = '00000000-0000-4000-8000-000000000002';
export const DELETED_GUID = 'b7ad8a19-3ebd-4072-967c-5f45db45c9aa';
export const LABEL = ' Данные 😀 <&>\t\n '.repeat(25);
const MIN_LONG = '-9223372036854775808';
const MAX_LONG = '9223372036854775807';
const ORG_UNIT = { ID, NAME: LABEL, DESC: '', PARENT_ID: ZERO };
const TERRITORY = { $type: 'TerritoryWithComponent', ID, TYPE: 255, NAME: LABEL, DESC: '', PARENT_ID: ZERO, COMPONENT_ID: ZERO, FEATURE_MASK: MIN_LONG };
const TEMPLATE = { ID, TYPE: 'DayTimeDuration', NAME: LABEL, GROUP_NAME: '', IS_BASE: false, ORDER_INDEX: -2147483648 };

/** Запись образца: скалярные поля и необязательный `$type` (xsi:type). */
type Row = { [field: string]: string | number | boolean; $type?: string };
/** Позиция ответа: строка (guid), запись или `null` (nil). */
type Datum = string | Row | null;
/** Операция-список (`element` — имя элемента массива) либо операция с одной позицией. */
type CaseDef = { element: string; data: readonly Datum[] } | { element?: undefined; data: Datum };
export type CaseName = 'GetTransactionClasses' | 'GetTransactionTypes' | 'GetPersonExtraFieldTemplates' | 'GetVisitorExtraFieldTemplates' | 'GetVehicleExtraFieldTemplates' | 'GetAccessGroups' | 'GetInheritedAccessGroups' | 'GetPassageRoles' | 'GetAdvancedQRGroups' | 'GetRootTerritory' | 'GetTerritory' | 'GetOrgUnit' | 'GetRootOrgUnit' | 'GetOrgUnitsHierarhy' | 'GetPersonsDeletedAfter';

export const CASES: Record<CaseName, CaseDef> = {
  GetTransactionClasses: { element: 'TransactionClass', data: [{ ID: MIN_LONG, NAME: LABEL, IS_USER: true }, null, { ID: '3', IS_USER: false }] },
  GetTransactionTypes: { element: 'TransactionType', data: [{ ID: -2147483648, CLASS_MASK: MAX_LONG, NAME: LABEL }, null, { ID: 2147483647, CLASS_MASK: '0' }] },
  GetPersonExtraFieldTemplates: { element: 'PersonExtraFieldTemplate', data: [TEMPLATE, null] },
  GetVisitorExtraFieldTemplates: { element: 'PersonExtraFieldTemplate', data: [TEMPLATE, null] },
  GetVehicleExtraFieldTemplates: { element: 'PersonExtraFieldTemplate', data: [TEMPLATE, null] },
  GetAccessGroups: { element: 'AccessGroup', data: [{ ID, NAME: LABEL, IDENTIFTYPE: -2147483648 }, null, { ID: ZERO, IDENTIFTYPE: 2147483647 }] },
  GetInheritedAccessGroups: { element: 'guid', data: [ID, ZERO, ID] },
  GetPassageRoles: { element: 'PassageRole', data: [{ ID, NAME: LABEL, DESCRIPTION: '' }, null] },
  GetAdvancedQRGroups: { element: 'QRAdvancedGroup', data: [{ ID: -32768, NAME: LABEL }, null, { ID: 32767 }] },
  GetRootTerritory: { data: TERRITORY },
  GetTerritory: { data: TERRITORY },
  GetOrgUnit: { data: ORG_UNIT },
  GetRootOrgUnit: { data: ORG_UNIT },
  GetOrgUnitsHierarhy: { element: 'OrgUnit', data: [ORG_UNIT, null, { ID: ZERO, PARENT_ID: ID }] },
  GetPersonsDeletedAfter: { element: 'guid', data: [DELETED_GUID, ZERO, DELETED_GUID] },
};

// `as`: ключи CASES — ровно CaseName.
export const METHODS = Object.keys(CASES) as CaseName[];
// `as`: fromEntries даёт словарь со строковыми ключами; здесь заполнены ровно ключи CaseName (аргументы из золотого файла).
export const ARGS = Object.fromEntries(METHODS.map((name) => {
  const { sessionID, ...args } = GOLDEN[name].typedInput;
  return [name, args];
})) as Record<CaseName, JsonObject>;

export function opOf(name: string): Operation {
  const op = REGISTRY.find((entry) => entry.name === name)!.operation;   // `!`: имя взято из реестра; иначе TypeError на чтении, как и раньше
  assert.ok(op, `${name}: декларация доступна`);
  return op;
}

export function contentsOf(name: CaseName, data: Datum | readonly Datum[] = CASES[name].data): string {
  const result = `${name}Result`;
  function item(element: string, value: Datum): string {
    if (value === null) return nilElement(element);
    if (typeof value === 'string') return tag(element, escapeText(value));
    const { $type, ...record } = value;
    return recordXml(element, Object.entries(record).map(([field, value]): XmlField => [field, escapeText(String(value))]), $type);
  }
  const element = CASES[name].element;
  // `as`: форма data следует за `element` — у списка он задан (массив позиций), у одиночной записи нет.
  return element === undefined ? item(result, data as Datum) : wrap(result, (data as readonly Datum[]).map((value) => item(element, value)).join(''));
}

export function payload(frame: ToolResult) {
  assert.deepEqual(frame.content.map(({ type }) => type), ['text']);
  assert.deepEqual(JSON.parse(frame.content[0].text), frame.structuredContent);
  return frame.structuredContent;
}

export function assertClean(text: string, label: string): void {
  assertKeyAbsent(text, label, KEY);
  for (const value of Object.values(CREDENTIALS)) assertValueAbsent(text, label, value);
}
