import test from 'node:test';
import { REGISTRY } from '../src/registry.mjs';
import { declaration } from '../src/operations/CreateVisitorRequest.mjs';

test('registry entry', () => {
  const rows = REGISTRY.filter(row => row.name === 'CreateVisitorRequest');
  const entry = rows[0], op = entry?.operation;
  if (rows.length !== 1 || 
      op?.check !== declaration.check || typeof op.check.captureValueReceipt !== 'function' ||
      op.sessionClass !== 'S1' || op.effect !== 'write' || op.resultPolicy !== 'value' || op.paging !== 'local' ||
      REGISTRY.some(row => row !== entry && row.operation?.check?.captureValueReceipt !== undefined)) throw new Error('C2_REGISTRY');
});
