// Offline interface facts of the SDK contract (names, types, occurrence, SOAP actions) from test/fixtures/wsdl-facts.json.
// The snapshot is produced from the vendor WSDL by scripts/gen-wsdl-facts.ts and compared with it in the second contour (test/sdk/).
// `schema` has the shape of parseSchema() from wsdl-golden.ts; `model` is a compact operations-and-types view.
import { readFileSync } from 'node:fs';
import type { SchemaDecl, SchemaField } from './wsdl-golden.ts';

/** Поле записи в снимке: `max` — число либо `'unbounded'`, `type` — `null` для anyType. */
export type FactField = { name: string; type: string | null; min: number; max: number | 'unbounded'; nillable: boolean };
/** Снимок интерфейса WSDL из `test/fixtures/wsdl-facts.json`. */
export type Facts = {
  format: unknown; wsdlSha256: string; targetNamespace: string;
  operations: { name: string; soapAction: { soap11: string; soap12: string } }[];
  elements: Record<string, FactField[]>;
  complexTypes: { name: string; base: string | null; fields: FactField[] }[];
  simpleTypes: { name: string; base: string; enumeration: string[] }[];
};

export const FACTS: Facts = JSON.parse(readFileSync(new URL('../fixtures/wsdl-facts.json', import.meta.url), 'utf8'));

const revive = (f: FactField): SchemaField => ({ name: f.name, type: f.type, min: f.min, max: f.max === 'unbounded' ? Infinity : f.max, nillable: f.nillable });

export const schema = {
  element: new Map(Object.entries(FACTS.elements).map(([name, fields]): [string, SchemaDecl] => [name, { kind: 'element', name, base: null, fields: fields.map(revive), enumeration: [], simpleBase: null }])),
  complexType: new Map(FACTS.complexTypes.map((t): [string, SchemaDecl] => [t.name, { kind: 'complexType', name: t.name, base: t.base, fields: t.fields.map(revive), enumeration: [], simpleBase: null }])),
  simpleType: new Map(FACTS.simpleTypes.map((t): [string, SchemaDecl] => [t.name, { kind: 'simpleType', name: t.name, base: null, fields: [], enumeration: t.enumeration, simpleBase: t.base }])),
};

/** Operation names in portType order. */
export const OPERATION_NAMES = Object.freeze(FACTS.operations.map((op) => op.name));

/** SOAP actions by operation name: { '1.1', '1.2' }. */
export const actionsOf = (name: string): { '1.1': string; '1.2': string } => {
  const op = FACTS.operations.find((item) => item.name === name);
  if (op === undefined) throw new Error(`no operation ${name} in the WSDL facts`);
  return { '1.1': op.soapAction.soap11, '1.2': op.soapAction.soap12 };
};

const local = (type: string | null): string => (type === null ? 'anyType' : type.split(':').pop()!);   // `!`: split всегда возвращает хотя бы один элемент
const view = (f: SchemaField) => ({ name: f.name, type: local(f.type), minOccurs: f.min, maxOccurs: f.max === Infinity ? 'unbounded' : f.max, nillable: f.nillable });

/** Compact model: operations (name, soapAction, input, output) and complex types (name, base, fields). */
export const model = {
  operations: FACTS.operations.map((op) => ({
    name: op.name,
    soapAction: { soap11: op.soapAction.soap11, soap12: op.soapAction.soap12 },
    input: { element: op.name, params: schema.element.get(op.name)!.fields.map(view) },   // `!`: у каждой операции есть элемент запроса
    output: { element: `${op.name}Response`, fields: schema.element.get(`${op.name}Response`)!.fields.map(view) },   // `!`: у каждой операции есть элемент ответа
  })),
  complexTypes: FACTS.complexTypes.map((t) => ({ name: t.name, base: t.base, fields: t.fields.map(revive).map(view) })),
};
