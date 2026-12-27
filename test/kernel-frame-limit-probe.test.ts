// The frame-limit marker `LIMIT_PROBE` is NOT a `ToolResult`: it has no `content` item, and `toRpcTool` passes it to `frame.measure` of the frame it was given, AFTER the executor ran. A measurer
// that reads `content[0].text` must tell the marker apart (by identity or by the length of `content`); the type of `FrameContext['measure']` says so. This file proves it twice: one synthetic call
// at run time (no network), and a run of the compiler on a measurer with an INFERRED parameter that reads `r.content[0].text` unguarded, which must be refused.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import type { FrameContext, FrameLimitProbe, ToolResult } from '../contracts/kernel.d.mts';
import { createRpcFrame, LIMIT_PROBE } from '../src/kernel/rpc-tools-frame.ts';
import { toRpcTool } from '../src/kernel/rpc-tools.ts';
import { withTempTree } from './helpers/temp-tree.ts';
import { SYN_S0_OPEN as op } from './helpers/synthetic-ops.ts';

const MAX = 1 << 20;
const structuredContent = { operation: op.name, data: 1, mcp: {} };
const good: ToolResult = { content: [{ type: 'text', text: JSON.stringify(structuredContent) }], structuredContent };

const isProbe = (result: ToolResult | FrameLimitProbe): result is FrameLimitProbe => result === LIMIT_PROBE;

test('the marker is passed to the measurer of the given frame after the executor, and a measurer that tells it apart serves one synthetic call', async () => {
  const events: string[] = [];
  const seen: unknown[] = [];
  const frame: FrameContext = {
    // reads `content[0].text`, as a measurer of a host may: the marker has no such item, so it is answered first
    measure: (result) => {
      if (isProbe(result)) { events.push('measure:marker'); seen.push(result); return { actual: 0, max: MAX }; }
      events.push('measure:result');
      return { actual: result.content[0].text.length, max: MAX };
    },
    fits: () => true,
    fitsWorstCase: () => true,
  };
  const tool = toRpcTool(op, async () => { events.push('execute'); return good; });
  const result = await tool.invoke({}, frame);
  assert.equal(result, good, 'the result of the executor is returned as it is');
  assert.deepEqual(events, ['execute', 'measure:marker'], 'the marker is measured once, after the executor');
  assert.equal(seen[0], LIMIT_PROBE, 'by identity');
});

test('the marker has no content item and is not a result: the executor never sees it, and the frame of the RPC layer measures it as the empty result', async () => {
  assert.equal(LIMIT_PROBE.content.length, 0);
  assert.ok(Object.isFrozen(LIMIT_PROBE) && Object.isFrozen(LIMIT_PROBE.content));
  const frame = createRpcFrame({ maxBytes: 4096, id: 7 });
  const empty = Buffer.byteLength('{"jsonrpc":"2.0","id":7,"result":{"content":[],"structuredContent":{}}}\n', 'utf8');
  assert.deepEqual(frame.measure(LIMIT_PROBE), { actual: empty, max: 4096 });
  const received: unknown[] = [];
  await toRpcTool(op, async (...args) => { received.push(...args); return good; }).invoke({}, frame);
  assert.ok(!received.includes(LIMIT_PROBE), 'the executor receives the operation, the arguments and the frame, never the marker');
});

// The compiler run: a temporary project with the strict options of the repository, one probe file and the contract; no network, no repository file is written.
const root = resolve(fileURLToPath(new URL('../', import.meta.url)));
const TSC = join(root, 'node_modules', 'typescript', 'bin', 'tsc');
const OPTIONS = { target: 'ES2024', lib: ['ES2024'], module: 'NodeNext', moduleResolution: 'NodeNext', types: [], strict: true, noUncheckedIndexedAccess: true, exactOptionalPropertyTypes: true,
  verbatimModuleSyntax: true, erasableSyntaxOnly: true, isolatedModules: true, noEmit: true, skipLibCheck: true };

/** The diagnostics (`TSnnnn`) that the compiler reports for `body`, a body of a measurer whose parameter `r` is inferred from `FrameContext['measure']`. */
function diagnosticsOfMeasurer(body: string): string[] {
  const contract = join(root, 'contracts', 'kernel.d.mts').replaceAll('\\', '/');   // an absolute path: the tree is temporary and lies outside the repository
  const files = { 'package.json': '{ "type": "module" }\n', 'tsconfig.json': JSON.stringify({ compilerOptions: OPTIONS, include: ['probe.mts'] }),
    'probe.mts': `import type { FrameContext } from ${JSON.stringify(contract)};\nexport const measure: FrameContext['measure'] = (r) => { ${body} };\n` };
  return withTempTree(files, (tree) => {
    const run = spawnSync(process.execPath, [TSC, '-p', join(tree, 'tsconfig.json')], { cwd: tree, encoding: 'utf8', timeout: 120_000 });
    assert.ok(run.status === 0 || run.status === 2, `the compiler ran (status ${run.status}, ${run.stderr})`);
    return [...run.stdout.matchAll(/error (TS\d+):/g)].map((match) => match[1] ?? '');
  });
}
test('the compiler refuses a measurer with an inferred parameter that reads `content[0].text` unguarded (the marker has an empty tuple as content)', () => {
  const codes = diagnosticsOfMeasurer('void r.content[0].text; return { actual: 0, max: 1 };');
  assert.deepEqual(codes, ['TS2532'], 'the unguarded read is a type error: the element of the empty tuple is possibly undefined (with `readonly never[]` there was none)');
});

test('the compiler accepts measurers that tell the marker apart by the length of `content`, and refuses the same read after a guard on a different field', () => {
  assert.deepEqual(diagnosticsOfMeasurer('return { actual: r.content.length === 0 ? 0 : r.content[0].text.length, max: 1 };'), []);
  assert.deepEqual(diagnosticsOfMeasurer('if (r.content.length === 0) return { actual: 0, max: 1 }; return { actual: r.content[0].text.length, max: 1 };'), []);
  assert.ok(diagnosticsOfMeasurer('if (r.structuredContent === undefined) return { actual: 0, max: 1 }; return { actual: r.content[0].text.length, max: 1 };').length > 0);
});
