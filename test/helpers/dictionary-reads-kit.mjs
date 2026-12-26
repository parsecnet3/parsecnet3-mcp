// Синтетические ответы по WSDL, независимо от деклараций и кодеков.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { REGISTRY } from '../../src/registry.mjs';
import { CREDENTIALS, nilElement, recordXml, tag, wrap } from './op-kit.mjs';
import { escapeText } from './expected-xml.mjs';
import { assertKeyAbsent, assertValueAbsent } from './leak-detect.mjs';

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

export const CASES = {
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

export const METHODS = Object.keys(CASES);
export const ARGS = Object.fromEntries(METHODS.map((name) => {
  const { sessionID, ...args } = GOLDEN[name].typedInput;
  return [name, args];
}));

export function opOf(name) {
  const op = REGISTRY.find((entry) => entry.name === name).operation;
  assert.ok(op, `${name}: декларация доступна`);
  return op;
}

export function contentsOf(name, data = CASES[name].data) {
  const result = `${name}Result`;
  function item(element, value) {
    if (value === null) return nilElement(element);
    if (typeof value === 'string') return tag(element, escapeText(value));
    const { $type, ...record } = value;
    return recordXml(element, Object.entries(record).map(([field, value]) => [field, escapeText(String(value))]), $type);
  }
  const element = CASES[name].element;
  return element === undefined ? item(result, data) : wrap(result, data.map((value) => item(element, value)).join(''));
}

export function payload(frame) {
  assert.deepEqual(frame.content.map(({ type }) => type), ['text']);
  assert.deepEqual(JSON.parse(frame.content[0].text), frame.structuredContent);
  return frame.structuredContent;
}

export function assertClean(text, label) {
  assertKeyAbsent(text, label, KEY);
  for (const value of Object.values(CREDENTIALS)) assertValueAbsent(text, label, value);
}
