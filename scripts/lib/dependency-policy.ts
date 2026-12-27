// The dependency policy of the package, as one pure check over the parsed `package.json` and `package-lock.json` (the lock file is read as data; nothing is installed or run).
// The server has no runtime dependencies. The only packages the project may install are the two development tools approved for the TypeScript migration and the one package
// the type definitions depend on, each by exact version and registry integrity. Any other package, a range, a runtime dependency, a missing lock file or an install script is a violation.
// The values are the ones approved for the migration on 2026-12-27; the installed tree is also checked with `npm audit` and `npm audit signatures` (see docs/en/development.md).
// The check needs no installed package: it is run (scripts/check-dependency-policy.ts) before 'npm ci' in CI, because 'npm ci' reads 'npm-shrinkwrap.json' in preference to 'package-lock.json',
// and a policy that reads only package-lock.json would approve a tree that npm installs from another file.
import { lstat, readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';

/** What the registry gave for each approved package; the lock file must hold exactly these. */
const none: Readonly<Record<string, string>> = Object.freeze({});
export const APPROVED_PACKAGES = Object.freeze({
  '@types/node': Object.freeze({ version: '26.6.12', integrity: 'sha512-h66s0eBOU3ft10iH445vz5xkINr7pxStqYUwrKDsTPlSFX8cpr95NvPL7//EXRZSWHAS5lhQMp+sRWO5a3teXg==', license: 'MIT', bin: none, engines: none, dependencies: Object.freeze({ 'undici-types': '~8.9.0' }) as Readonly<Record<string, string>> }),
  // The only package with executables: the two entries of the compiler, exactly as the lock file records them (a changed `bin` would put another file on the path of `npm run`).
  typescript: Object.freeze({ version: '6.0.3', integrity: 'sha512-y2TvuxSZPDyQakkFRPZHKFm+KKVqIisdg9/CZwm9ftvKXLP8NRWj38/ODjNbr43SsoXqNuAisEf1GdCxqWcdBw==', license: 'Apache-2.0', bin: Object.freeze({ tsc: 'bin/tsc', tsserver: 'bin/tsserver' }) as Readonly<Record<string, string>>, engines: Object.freeze({ node: '>=14.17' }) as Readonly<Record<string, string>>, dependencies: none }),
  'undici-types': Object.freeze({ version: '8.9.0', integrity: 'sha512-KTDyRTYX8sWmKXAikPHHSyc63CRPETMctyjKFupcC6OBLXT3xsN0e9aF7m+mIXutFWpUXuedtowG7iLOzp0kQg==', license: 'MIT', bin: none, engines: none, dependencies: none }),
});
/** The only top-level fields `package.json` may have; any other field (`overrides`, `resolutions`, `workspaces`, `bin`, `directories`, `files`, `main`, `exports`, `publishConfig`, `packageManager`, `config`, ...) can change what or how npm installs and is refused. */
export const ALLOWED_PACKAGE_FIELDS: readonly string[] = Object.freeze(['name', 'version', 'private', 'description', 'keywords', 'license', 'repository', 'bugs', 'homepage', 'type', 'engines', 'scripts', 'devDependencies']);
/** Files in the root of the repository that make npm or another installer take its packages from somewhere other than the one checked lock file. */
const ALTERNATIVE_ROOT_FILES: readonly RegExp[] = Object.freeze([/^npm-shrinkwrap\.json$/, /^yarn\.lock$/, /^pnpm-lock\.ya?ml$/, /^pnpm-workspace\.ya?ml$/, /^bun\.lock/, /^\.npmrc$/, /^\.yarnrc(?:\.ya?ml)?$/, /^\.pnpmfile\.c?js$/]);
const LOCK_KEYS = ['name', 'version', 'lockfileVersion', 'requires', 'packages'] as const;
const LOCK_ROOT_KEYS = ['name', 'version', 'license', 'devDependencies', 'engines'] as const;
const LOCK_PACKAGE_KEYS = ['version', 'resolved', 'integrity', 'dev', 'license', 'bin', 'engines', 'dependencies'] as const;
/** The two packages `devDependencies` of the project consists of. */
export const APPROVED_DEV_DEPENDENCIES: Readonly<Record<string, string>> = Object.freeze({ '@types/node': '26.6.12', typescript: '6.0.3' });
const REGISTRY_PREFIX = 'https://registry.npmjs.org/';
const RUNTIME_KEYS = ['dependencies', 'optionalDependencies', 'peerDependencies', 'bundledDependencies', 'bundleDependencies'] as const;
/** Events npm runs by itself: `<base>` is the event, `pre<base>` and `post<base>` are its hooks. `restart`, `start`, `stop` and `test` are run by the owner (`npm test`), only their hooks are implicit. */
const IMPLICIT_BASES = ['install', 'publish', 'pack', 'version', 'prepare', 'uninstall', 'shrinkwrap', 'dependencies'] as const;
const RUN_BASES = ['restart', 'start', 'stop', 'test'] as const;
/** Names of scripts that npm would run without being asked, whatever else the file holds; `pre<name>` and `post<name>` of any script present are added by `lifecycleScripts`. */
export const LIFECYCLE_SCRIPTS: readonly string[] = Object.freeze([...new Set([
  ...IMPLICIT_BASES.flatMap((base) => [base, `pre${base}`, `post${base}`]), ...RUN_BASES.flatMap((base) => [`pre${base}`, `post${base}`]), 'prepublishOnly',
])]);
/** The scripts of a manifest that are lifecycle hooks: the implicit events and the `pre`/`post` hook of any script that exists (`pretypecheck` runs before `npm run typecheck`). */
const lifecycleScripts = (scripts: Json): string[] => {
  const names = Object.keys(scripts);
  return names.filter((name) => LIFECYCLE_SCRIPTS.includes(name) || names.some((other) => other !== name && (name === `pre${other}` || name === `post${other}`)));
};

type Json = Record<string, unknown>;
const isObject = (value: unknown): value is Json => typeof value === 'object' && value !== null && !Array.isArray(value);
const sameMap = (actual: unknown, expected: Readonly<Record<string, string>>): boolean => {
  if (!isObject(actual)) return false;
  const keys = Object.keys(actual).sort();
  const wanted = Object.keys(expected).sort();
  return keys.length === wanted.length && keys.every((key, index) => key === wanted[index] && actual[key] === expected[key]);
};
const tarballOf = (name: string, version: string): string => `${REGISTRY_PREFIX}${name}/-/${name.slice(name.lastIndexOf('/') + 1)}-${version}.tgz`;

/** Problems of `package.json` alone: closed package, no runtime-side dependency fields, exactly the approved exact development pins, no install-time scripts. */
export function manifestProblems(pkg: unknown): string[] {
  if (!isObject(pkg)) return ['package.json: not an object'];
  const problems: string[] = [];
  if (pkg['private'] !== true) problems.push('package.json: "private" must be true');
  for (const key of RUNTIME_KEYS) if (Object.hasOwn(pkg, key)) problems.push(`package.json: "${key}" is not allowed (the server has no runtime dependencies)`);
  if (!sameMap(pkg['devDependencies'], APPROVED_DEV_DEPENDENCIES)) problems.push(`package.json: "devDependencies" must be exactly ${JSON.stringify(APPROVED_DEV_DEPENDENCIES)} (exact versions, no ranges)`);
  for (const key of Object.keys(pkg)) if (!ALLOWED_PACKAGE_FIELDS.includes(key) && !(RUNTIME_KEYS as readonly string[]).includes(key)) problems.push(`package.json: the field "${key}" is not allowed (allowed: ${ALLOWED_PACKAGE_FIELDS.join(', ')})`);
  const scripts = pkg['scripts'];
  if (isObject(scripts)) {
    for (const name of lifecycleScripts(scripts)) problems.push(`package.json: the lifecycle script "${name}" is not allowed`);
    for (const [name, command] of Object.entries(scripts)) if (typeof command !== 'string') problems.push(`package.json: the script "${name}" must be a string`);
  } else if (pkg['scripts'] !== undefined) problems.push('package.json: "scripts" must be an object');
  return problems;
}

/** Problems of the file names in the root of the repository: no second lock file and no installer settings that change where the packages come from. `names` are the entries of the root directory. */
export function rootFileProblems(names: readonly string[]): string[] {
  return names.filter((name) => ALTERNATIVE_ROOT_FILES.some((pattern) => pattern.test(name.toLowerCase()))).sort()
    .map((name) => `${name}: not allowed in the root (npm reads npm-shrinkwrap.json in preference to package-lock.json, and other installers or settings change where the packages come from; the only lock file is package-lock.json)`);
}

const unexpectedKeys = (value: Json, allowed: readonly string[], where: string, reported: readonly string[] = []): string[] =>
  Object.keys(value).filter((key) => !allowed.includes(key) && !reported.includes(key)).map((key) => `package-lock.json: ${where} has the unexpected field "${key}"`);

/** Problems of `package-lock.json` against the approved packages. `pkg` is the parsed `package.json` (its name and version must match the root entry of the lock file). */
export function lockProblems(lock: unknown, pkg: unknown): string[] {
  if (lock === null || lock === undefined) return ['package-lock.json: missing (the committed lock file is required)'];
  if (!isObject(lock)) return ['package-lock.json: not an object'];
  const problems: string[] = [...unexpectedKeys(lock, LOCK_KEYS, 'the file')];
  if (lock['lockfileVersion'] !== 3) problems.push(`package-lock.json: lockfileVersion must be 3, found ${JSON.stringify(lock['lockfileVersion'])}`);
  if (lock['requires'] !== true) problems.push('package-lock.json: "requires" must be true');
  const packages = lock['packages'];
  if (!isObject(packages)) return [...problems, 'package-lock.json: no "packages" map'];
  const root = packages[''];
  if (!isObject(root)) problems.push('package-lock.json: no root entry');
  else {
    const manifest = isObject(pkg) ? pkg : {};
    if (root['name'] !== manifest['name'] || root['version'] !== manifest['version']) problems.push('package-lock.json: the root entry differs from package.json in name or version');
    if (!sameMap(root['devDependencies'], APPROVED_DEV_DEPENDENCIES)) problems.push('package-lock.json: the root entry must list exactly the approved devDependencies');
    for (const key of RUNTIME_KEYS) if (Object.hasOwn(root, key)) problems.push(`package-lock.json: the root entry has "${key}"`);
    problems.push(...unexpectedKeys(root, LOCK_ROOT_KEYS, 'the root entry', RUNTIME_KEYS));
    if (JSON.stringify(root['engines'] ?? null) !== JSON.stringify(manifest['engines'] ?? null)) problems.push('package-lock.json: the root entry differs from package.json in "engines"');
  }
  const approved = new Map(Object.entries(APPROVED_PACKAGES).map(([name, entry]) => [`node_modules/${name}`, { name, ...entry }]));
  for (const path of Object.keys(packages)) if (path !== '' && !approved.has(path)) problems.push(`package-lock.json: unexpected package ${path}`);
  for (const [path, entry] of approved) {
    const found = packages[path];
    if (!isObject(found)) { problems.push(`package-lock.json: ${path} is missing`); continue; }
    if (found['version'] !== entry.version) problems.push(`package-lock.json: ${path} version ${JSON.stringify(found['version'])} differs from the approved ${entry.version}`);
    if (found['integrity'] !== entry.integrity) problems.push(`package-lock.json: ${path} integrity differs from the approved value`);
    if (found['resolved'] !== tarballOf(entry.name, entry.version)) problems.push(`package-lock.json: ${path} is not resolved from ${tarballOf(entry.name, entry.version)}`);
    if (found['dev'] !== true) problems.push(`package-lock.json: ${path} must be a development-only package ("dev": true)`);
    if (found['hasInstallScript'] !== undefined && found['hasInstallScript'] !== false) problems.push(`package-lock.json: ${path} has an install script`);
    if (found['dependencies'] === undefined ? Object.keys(entry.dependencies).length !== 0 : !sameMap(found['dependencies'], entry.dependencies)) problems.push(`package-lock.json: ${path} has other dependencies than approved`);
    const reported = ['optionalDependencies', 'peerDependencies', 'bundleDependencies', 'bundledDependencies', 'inBundle', 'link', 'hasInstallScript'];
    for (const key of reported.slice(0, -1)) if (Object.hasOwn(found, key)) problems.push(`package-lock.json: ${path} has "${key}"`);
    // The executables a package puts on the path of `npm run` are part of what is approved: `bin` is exactly the recorded one (and absent for packages that have none).
    const bin = found['bin'];
    if (Object.keys(entry.bin).length === 0 ? bin !== undefined : !sameMap(bin, entry.bin)) problems.push(`package-lock.json: ${path} has other executables ("bin") than approved ${JSON.stringify(entry.bin)}`);
    if (found['license'] !== entry.license) problems.push(`package-lock.json: ${path} license ${JSON.stringify(found['license'])} differs from the approved ${entry.license}`);
    if (Object.keys(entry.engines).length === 0 ? found['engines'] !== undefined : !sameMap(found['engines'], entry.engines)) problems.push(`package-lock.json: ${path} has other "engines" than approved ${JSON.stringify(entry.engines)}`);
    problems.push(...unexpectedKeys(found, LOCK_PACKAGE_KEYS, path, reported));
  }
  return problems;
}

/** All problems of the dependency policy for the parsed package and lock file (`lock` is null when the file does not exist). */
export function dependencyProblems(pkg: unknown, lock: unknown): string[] {
  return [...manifestProblems(pkg), ...lockProblems(lock, pkg)];
}

/**
 * The whole dependency policy of a repository folder, read as data (nothing is installed or run, no package is needed): the entries of the root, `package.json` and
 * `package-lock.json`. The lock file must be a regular file. A file that is missing or not valid JSON is a problem, never an exception.
 */
export async function policyProblemsOf(root: string): Promise<string[]> {
  const problems = rootFileProblems(await readdir(root));
  const read = async (name: string): Promise<{ value: unknown; problem?: string }> => {
    const info = await lstat(join(root, name)).catch(() => null);
    if (info === null) return { value: null };
    if (!info.isFile()) return { value: null, problem: `${name}: must be a regular file (not a link or a folder)` };
    try { return { value: JSON.parse(await readFile(join(root, name), 'utf8')) as unknown }; } catch { return { value: 'unparseable', problem: `${name}: not valid JSON` }; }
  };
  const pkg = await read('package.json');
  const lock = await read('package-lock.json');
  for (const item of [pkg, lock]) if (item.problem !== undefined) problems.push(item.problem);
  problems.push(...dependencyProblems(pkg.value ?? 'missing', lock.value));
  return problems;
}
