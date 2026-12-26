// The dependency policy of the package, run on its own: `node scripts/check-dependency-policy.ts [<repository folder>]`.
// It reads the root of the repository, package.json and package-lock.json as data and imports nothing but Node built-ins and the policy module, so it needs no installed package and
// runs before `npm ci` (the `checks` job of the CI does exactly that, on both systems: `npm ci` reads npm-shrinkwrap.json in preference to package-lock.json, so a policy
// that is only run after the install, or only reads package-lock.json, would approve a tree that is installed from another file). Exit code 0 when the policy holds, 1 otherwise.
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { policyProblemsOf } from './lib/dependency-policy.ts';

const folder = process.argv[2] === undefined ? fileURLToPath(new URL('../', import.meta.url)) : resolve(process.argv[2]);
const problems = await policyProblemsOf(folder);
console.log(`${problems.length === 0 ? 'PASS' : 'FAIL'}  dependency policy (package.json, package-lock.json, root files)`);
for (const problem of problems) console.log(`        ${problem}`);
process.exitCode = problems.length === 0 ? 0 : 1;
