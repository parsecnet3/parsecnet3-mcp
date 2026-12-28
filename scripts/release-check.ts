// Release checks of the public tree: package invariants, required files, tree audit, generated pages, and (unless skipped) the test contours.
//   node scripts/release-check.ts [--skip-tests]
// Offline: no network, no SDK files, no live service. Exit code 0 only when every step passes; every failure is listed with its step.
import { spawnSync } from 'node:child_process';
import { access, readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { packageLinkProblems, publicationLinkProblems } from './lib/publication-links.ts';
import { auditTree, walkTree } from './lib/public-audit.ts';
import { policyProblemsOf } from './lib/dependency-policy.ts';
import { CONTOUR_MASKS, contourFiles } from './lib/source-files.ts';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const STEP_TIMEOUT_MS = 30 * 60 * 1000;
const REQUIRED_FILES = ['LICENSE', 'NOTICE', 'README.md', 'README.ru.md', 'SECURITY.md', 'CONTRIBUTING.md', 'CODE_OF_CONDUCT.md', 'CHANGELOG.md', 'THIRD_PARTY_NOTICES.md',
  '.github/CODEOWNERS', '.github/SUPPORT.md', '.github/release.yml', '.github/ISSUE_TEMPLATE/config.yml', '.github/workflows/ci.yml', 'scripts/check-dco.ts', 'scripts/check-backlog-ratchet.ts', 'scripts/lib/typing-policy.ts',
  '.node-version', 'package.json', 'package-lock.json', 'tsconfig.json', 'data/function-risk.json', 'data/sdk-release.json', 'data/verification.json', 'data/README.md', 'docs/en/index.md', 'docs/ru/index.md'];
const results: Array<{ step: string; problems: readonly string[] }> = [];
const record = (step: string, problems: readonly string[]): void => { results.push({ step, problems }); console.log(`${problems.length === 0 ? 'PASS' : 'FAIL'}  ${step}`); for (const problem of problems.slice(0, 80)) console.log(`        ${problem}`); if (problems.length > 80) console.log(`        … and ${problems.length - 80} more`); };
const run = (args: readonly string[]): string[] => {
  const child = spawnSync(process.execPath, args, { cwd: ROOT, encoding: 'utf8', timeout: STEP_TIMEOUT_MS, maxBuffer: 256 * 1024 * 1024, env: { ...process.env, REQUIRE_LOOPBACK_TLS: '1' } }); // a release run never skips the TLS scenarios
  const lines = `${child.stdout ?? ''}${child.stderr ?? ''}`.trim().split('\n');
  // The test reporter prints a `failing tests:` section at the end; show it (names and assertions) instead of only the last lines of a stack trace.
  const section = lines.findIndex((line) => /\bfailing tests:/.test(line));
  const tail = section >= 0 ? lines.slice(section, section + 60) : lines.slice(-12);
  return child.status === 0 && child.error === undefined ? [] : [`exit ${child.status ?? child.signal ?? child.error?.message}`, ...tail];
};

async function packageChecks(): Promise<string[]> {
  const problems: string[] = [];
  const pkg = JSON.parse(await readFile(`${ROOT}package.json`, 'utf8'));
  const { SERVER_VERSION } = await import('../src/meta.ts');
  if (pkg.version !== SERVER_VERSION) problems.push(`package.json version ${pkg.version} differs from the server version ${SERVER_VERSION}`);
  if (!/^\d+\.\d+\.\d+$/.test(pkg.version)) problems.push(`version ${pkg.version} is not a release version`);
  if (pkg.license !== 'Apache-2.0') problems.push('package.json: license must be Apache-2.0');
  problems.push(...packageLinkProblems(pkg));
  // The root files, package.json and the lock file are read as data: the policy check installs nothing (the `hygiene` job has no installed packages). The same check runs on its own
  // before `npm ci` in the `checks` job (scripts/check-dependency-policy.ts).
  problems.push(...await policyProblemsOf(ROOT));
  const nodeVersion = (await readFile(`${ROOT}.node-version`, 'utf8')).trim();
  if (pkg.engines?.node !== nodeVersion) problems.push(`engines.node ${pkg.engines?.node} differs from .node-version ${nodeVersion}`);
  if (process.versions.node !== nodeVersion) problems.push(`running Node ${process.versions.node}, the pinned version is ${nodeVersion}`);
  for (const name of ['start', 'typecheck', 'test', 'test:acceptance', 'test:sdk', 'test:docs', 'docs:check', 'docs:generate', 'release:check']) if (typeof pkg.scripts?.[name] !== 'string') problems.push(`package.json: no script ${name}`);
  const ignore = (await readFile(`${ROOT}.gitignore`, 'utf8')).split(/\r?\n/).map((line) => line.trim());
  if (ignore.some((line) => /^\/?data\/?$/.test(line))) problems.push('.gitignore ignores the whole data/ directory, but data/function-risk.json, data/sdk-release.json and data/README.md are public files');
  if (ignore.some((line) => /^\/?package-lock\.json$/.test(line))) problems.push('.gitignore ignores package-lock.json, but the lock file is committed');
  for (const required of ['node_modules/', '.tools/']) if (!ignore.includes(required)) problems.push(`.gitignore does not ignore ${required}`);
  return problems;
}

async function requiredFiles(): Promise<string[]> {
  const problems: string[] = [];
  for (const file of REQUIRED_FILES) await access(`${ROOT}${file}`).catch(() => problems.push(`missing ${file}`));
  return problems;
}

record('package and settings invariants', await packageChecks());
record('required public files', await requiredFiles());
/** The addresses under github.com/parsecnet3 in every public text, the private report channel in both languages, the issue chooser and the README badges. */
async function linkChecks(): Promise<string[]> {
  const { files } = await walkTree(ROOT);
  return publicationLinkProblems(files, (path) => readFile(`${ROOT}${path}`, 'utf8'));
}
record('public repository links (package fields, private reports, discussions, badges)', await linkChecks());
const audit = await auditTree(ROOT);
record('tree audit (private markers, internal tags in code, BOM/CR)', audit.violations);
console.log(`INFO  subject-word lines (owner/candidate in Russian text, to be explained by a human): ${audit.subject.length}`);
record('generated pages (reference cards, catalog and implementation matrix)', run(['scripts/gen-reference.ts', '--check', '--lang', 'all'])
  .concat(run(['scripts/gen-catalog.ts', '--check', '--lang', 'all']), run(['scripts/gen-implementation-matrix.ts', '--check', '--lang', 'all'])));
/**
 * Arguments of a package script of the form `node <args>`: the contours run with exactly the flags of `npm test`, `npm run test:acceptance`, `npm run test:docs`.
 * The mask is replaced by the files it names (listed here, passed as separate arguments, so no shell or runner glob decides what runs). An empty list, a missing
 * directory, a test that exists in two extensions and a listed file that is gone are refusals, never a quiet run of nothing.
 */
async function contourArgs(name: string): Promise<string[]> {
  const script = JSON.parse(await readFile(`${ROOT}package.json`, 'utf8')).scripts?.[name];
  if (typeof script !== 'string' || !script.startsWith('node ') || /&&|\|/.test(script)) throw new Error(`package.json: script ${name} must be a single "node <args>" command`);
  const tokens = script.slice(5).trim().split(/\s+/).map((token) => token.replace(/^"(.*)"$/, '$1'));
  const masks = tokens.filter((token) => token.includes('*'));
  if (masks.length !== 1 || masks[0] !== CONTOUR_MASKS[name]) throw new Error(`package.json: script ${name} must name exactly the mask ${CONTOUR_MASKS[name]}`);
  const files = contourFiles(ROOT, masks[0] as string);   // the check above leaves exactly one mask
  return tokens.flatMap((token) => (token === masks[0] ? files : [token]));
}
const runContour = async (name: string): Promise<string[]> => { try { return run(await contourArgs(name)); } catch (error) { return [(error as Error).message]; } };
if (!process.argv.includes('--skip-tests')) {
  record('main contour (npm test)', await runContour('test'));
  record('acceptance contour (npm run test:acceptance)', await runContour('test:acceptance'));
  record('documentation contour (npm run test:docs)', await runContour('test:docs'));
}
const failed = results.filter((item) => item.problems.length > 0);
console.log(failed.length === 0 ? '\nRelease checks passed.' : `\nRelease checks failed: ${failed.map((item) => item.step).join('; ')}`);
process.exitCode = failed.length === 0 ? 0 : 1;
