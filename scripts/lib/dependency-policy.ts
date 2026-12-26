// The dependency policy of the package, as one pure check over the parsed `package.json` and `package-lock.json` (the lock file is read as data; nothing is installed or run).
// The server has no runtime dependencies. The only packages the project may install are the two development tools approved for the TypeScript migration and the one package
// the type definitions depend on, each by exact version and registry integrity. Any other package, a range, a runtime dependency, a missing lock file or an install script is a violation.
// The values were checked against the npm registry on 2026-12-27 (see docs/en/development.md).

/** What the registry gave for each approved package; the lock file must hold exactly these. */
export const APPROVED_PACKAGES = Object.freeze({
  '@types/node': Object.freeze({ version: '26.6.12', integrity: 'sha512-h66s0eBOU3ft10iH445vz5xkINr7pxStqYUwrKDsTPlSFX8cpr95NvPL7//EXRZSWHAS5lhQMp+sRWO5a3teXg==', dependencies: Object.freeze({ 'undici-types': '~8.9.0' }) as Readonly<Record<string, string>> }),
  typescript: Object.freeze({ version: '6.0.3', integrity: 'sha512-y2TvuxSZPDyQakkFRPZHKFm+KKVqIisdg9/CZwm9ftvKXLP8NRWj38/ODjNbr43SsoXqNuAisEf1GdCxqWcdBw==', dependencies: Object.freeze({}) as Readonly<Record<string, string>> }),
  'undici-types': Object.freeze({ version: '8.9.0', integrity: 'sha512-KTDyRTYX8sWmKXAikPHHSyc63CRPETMctyjKFupcC6OBLXT3xsN0e9aF7m+mIXutFWpUXuedtowG7iLOzp0kQg==', dependencies: Object.freeze({}) as Readonly<Record<string, string>> }),
});
/** The two packages `devDependencies` of the project consists of. */
export const APPROVED_DEV_DEPENDENCIES: Readonly<Record<string, string>> = Object.freeze({ '@types/node': '26.6.12', typescript: '6.0.3' });
const REGISTRY_PREFIX = 'https://registry.npmjs.org/';
const RUNTIME_KEYS = ['dependencies', 'optionalDependencies', 'peerDependencies', 'bundledDependencies', 'bundleDependencies'] as const;
const LIFECYCLE_SCRIPTS = ['preinstall', 'install', 'postinstall', 'prepublish', 'prepublishOnly', 'prepare', 'prepack', 'postpack'] as const;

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
  const scripts = pkg['scripts'];
  if (isObject(scripts)) for (const name of LIFECYCLE_SCRIPTS) if (Object.hasOwn(scripts, name)) problems.push(`package.json: the lifecycle script "${name}" is not allowed`);
  return problems;
}

/** Problems of `package-lock.json` against the approved packages. `pkg` is the parsed `package.json` (its name and version must match the root entry of the lock file). */
export function lockProblems(lock: unknown, pkg: unknown): string[] {
  if (lock === null || lock === undefined) return ['package-lock.json: missing (the committed lock file is required)'];
  if (!isObject(lock)) return ['package-lock.json: not an object'];
  const problems: string[] = [];
  if (lock['lockfileVersion'] !== 3) problems.push(`package-lock.json: lockfileVersion must be 3, found ${JSON.stringify(lock['lockfileVersion'])}`);
  const packages = lock['packages'];
  if (!isObject(packages)) return [...problems, 'package-lock.json: no "packages" map'];
  const root = packages[''];
  if (!isObject(root)) problems.push('package-lock.json: no root entry');
  else {
    const manifest = isObject(pkg) ? pkg : {};
    if (root['name'] !== manifest['name'] || root['version'] !== manifest['version']) problems.push('package-lock.json: the root entry differs from package.json in name or version');
    if (!sameMap(root['devDependencies'], APPROVED_DEV_DEPENDENCIES)) problems.push('package-lock.json: the root entry must list exactly the approved devDependencies');
    for (const key of RUNTIME_KEYS) if (Object.hasOwn(root, key)) problems.push(`package-lock.json: the root entry has "${key}"`);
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
    for (const key of ['optionalDependencies', 'peerDependencies', 'bundleDependencies', 'bundledDependencies', 'inBundle', 'link']) if (Object.hasOwn(found, key)) problems.push(`package-lock.json: ${path} has "${key}"`);
  }
  return problems;
}

/** All problems of the dependency policy for the parsed package and lock file (`lock` is null when the file does not exist). */
export function dependencyProblems(pkg: unknown, lock: unknown): string[] {
  return [...manifestProblems(pkg), ...lockProblems(lock, pkg)];
}
