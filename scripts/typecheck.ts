// `npm run typecheck`: the strict type check of the project (the compiler on tsconfig.json) with the typing backlog (typing-backlog.txt) left unreported.
// Exit code: 0 clean, 1 a diagnostic is reported, 2 the check cannot run. The rules and their proofs: scripts/lib/typecheck.ts and test/typing-backlog.test.ts.
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { runTypecheck } from './lib/typecheck.ts';

const result = runTypecheck(fileURLToPath(new URL('../', import.meta.url)), ts);
process.stdout.write(result.stdout);
process.stderr.write(result.stderr);
process.exitCode = result.code;
