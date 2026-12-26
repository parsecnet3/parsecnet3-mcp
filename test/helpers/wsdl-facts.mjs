// Offline interface facts of the SDK contract (names, types, occurrence, SOAP actions) from test/fixtures/wsdl-facts.json.
// The snapshot is produced from the vendor WSDL by scripts/gen-wsdl-facts.mjs and compared with it in the second contour (test/sdk/).
// `schema` has the shape of parseSchema() from wsdl-golden.mjs; `model` is a compact operations-and-types view.
import { readFileSync } from 'node:fs';

export const FACTS = JSON.parse(readFileSync(new URL('../fixtures/wsdl-facts.json', import.meta.url), 'utf8'));

const revive = (f) => ({ name: f.name, type: f.type, min: f.min, max: f.max === 'unbounded' ? Infinity : f.max, nillable: f.nillable });

export const schema = {
  element: new Map(Object.entries(FACTS.elements).map(([name, fields]) => [name, { kind: 'element', name, base: null, fields: fields.map(revive), enumeration: [], simpleBase: null }])),
  complexType: new Map(FACTS.complexTypes.map((t) => [t.name, { kind: 'complexType', name: t.name, base: t.base, fields: t.fields.map(revive), enumeration: [], simpleBase: null }])),
  simpleType: new Map(FACTS.simpleTypes.map((t) => [t.name, { kind: 'simpleType', name: t.name, base: null, fields: [], enumeration: t.enumeration, simpleBase: t.base }])),
};

/** Operation names in portType order. */
export const OPERATION_NAMES = Object.freeze(FACTS.operations.map((op) => op.name));

/** SOAP actions by operation name: { '1.1', '1.2' }. */
export const actionsOf = (name) => {
  const op = FACTS.operations.find((item) => item.name === name);
  if (op === undefined) throw new Error(`no operation ${name} in the WSDL facts`);
  return { '1.1': op.soapAction.soap11, '1.2': op.soapAction.soap12 };
};

const local = (type) => (type === null ? 'anyType' : type.split(':').pop());
const view = (f) => ({ name: f.name, type: local(f.type), minOccurs: f.min, maxOccurs: f.max === Infinity ? 'unbounded' : f.max, nillable: f.nillable });

/** Compact model: operations (name, soapAction, input, output) and complex types (name, base, fields). */
export const model = {
  operations: FACTS.operations.map((op) => ({
    name: op.name,
    soapAction: { soap11: op.soapAction.soap11, soap12: op.soapAction.soap12 },
    input: { element: op.name, params: schema.element.get(op.name).fields.map(view) },
    output: { element: `${op.name}Response`, fields: schema.element.get(`${op.name}Response`).fields.map(view) },
  })),
  complexTypes: FACTS.complexTypes.map((t) => ({ name: t.name, base: t.base, fields: t.fields.map(revive).map(view) })),
};
