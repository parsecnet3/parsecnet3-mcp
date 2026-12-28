// The permanent rules that keep the type check strict, as pure functions over file names and file texts. The migration to TypeScript is finished: every source is a `.ts` file, `npm run typecheck`
// is plain `tsc --noEmit` on `tsconfig.json`, and nothing may hide a file or a diagnostic from it. Two places read these rules and cannot disagree about them:
//  - scripts/check-backlog-ratchet.ts reads the texts from the commits of a pull request (the `hygiene` job, no installed packages: only Node.js built-ins are used here);
//  - test/typescript-strictness.test.ts reads the same texts from the working tree and proves each rule on synthetic variants.
// Ruling: a rule names what is forbidden, never what happens to be there today, so a weaker configuration is refused whether a pull request weakens it or the target branch already did.

/** The zones of own sources that `tsconfig.json` must include, as the patterns it holds. `contracts/` holds the declaration file only. */
export const REQUIRED_INCLUDE: readonly string[] = Object.freeze(['src/**/*.ts', 'test/**/*.ts', 'acceptance/**/*.ts', 'scripts/**/*.ts', 'contracts/**/*.d.mts']);
/** The folders in which a `.ts` file is part of the program; a `.ts` file anywhere else would be outside the check. */
export const SOURCE_ZONES: readonly string[] = Object.freeze(['src', 'test', 'acceptance', 'scripts']);
/** The one script of `npm run typecheck`: the compiler of `node_modules/.bin` (npm puts it on the PATH), no wrapper, no project flag. */
export const TYPECHECK_SCRIPT = 'tsc --noEmit';
/** The compiler options that must hold exactly these values. */
export const REQUIRED_OPTIONS: Readonly<Record<string, boolean>> = Object.freeze({
  strict: true, noUncheckedIndexedAccess: true, exactOptionalPropertyTypes: true, verbatimModuleSyntax: true, erasableSyntaxOnly: true, noEmit: true, skipLibCheck: false, allowJs: false,
});
/** The members of `strict`: one of them set to `false` switches that part of the strictness off even when `strict` is `true`. */
export const STRICT_FAMILY: readonly string[] = Object.freeze([
  'alwaysStrict', 'noImplicitAny', 'noImplicitThis', 'strictBindCallApply', 'strictBuiltinIteratorReturn', 'strictFunctionTypes', 'strictNullChecks', 'strictPropertyInitialization', 'useUnknownInCatchVariables',
]);
/** Options that silence diagnostics when they are `true`. */
export const SILENCING_OPTIONS: readonly string[] = Object.freeze(['noCheck', 'suppressExcessPropertyErrors', 'suppressImplicitAnyIndexErrors', 'noStrictGenericChecks', 'allowUnreachableCode', 'allowUnusedLabels']);
/** The files of the earlier type check (a driver that did not report the diagnostics of the listed files); they must not come back. */
export const DRIVER_FILES: readonly string[] = Object.freeze(['scripts/typecheck.ts', 'scripts/lib/typecheck.ts']);
/** A path that names a typing queue (a list, a snapshot of it, an exemption file) at any depth and in any case: `typing-backlog.txt`, `typing-backlog.initial.txt`, `docs/Typing_Queue.md`. */
const QUEUE_NAME = /typing[-_ .]?(?:backlog|queue)/i;

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

/** Problems of the file names of a tree (`/`-separated paths, as `git ls-tree -r --name-only` prints them): a queue file, a driver file, a `.ts` file outside the zones that the program includes. */
export function pathProblems(paths: readonly string[]): string[] {
  const problems: string[] = [];
  for (const path of paths) {
    if (QUEUE_NAME.test(path)) problems.push(`${path}: a typing queue file; the typing backlog is closed for good, so no list, snapshot or mask of files that escape the type check may exist`);
    if (DRIVER_FILES.includes(path)) problems.push(`${path}: the driver of the earlier type check, which left files out of the report; the type check is plain \`${TYPECHECK_SCRIPT}\``);
    if (/\.ts$/i.test(path) && !/\.d\.ts$/i.test(path) && !SOURCE_ZONES.includes(path.split('/')[0] ?? '')) problems.push(`${path}: a .ts file outside ${SOURCE_ZONES.map((zone) => `${zone}/`).join(', ')}, so outside the type check`);
  }
  return problems;
}

/** Problems of the text of `tsconfig.json` (`undefined`: the file is missing). The text must be plain JSON: the check runs without the compiler, and what it cannot read it cannot vouch for. */
export function tsconfigProblems(text: string | undefined): string[] {
  if (text === undefined) return ['tsconfig.json: the file is missing'];
  let config: unknown;
  try { config = JSON.parse(text); } catch (error) { return [`tsconfig.json: not plain JSON (no comments, no trailing commas): ${(error as Error).message}`]; }
  if (!isRecord(config)) return ['tsconfig.json: not an object'];
  const problems: string[] = [];
  for (const key of Object.keys(config)) {
    if (key !== 'compilerOptions' && key !== 'include') problems.push(`tsconfig.json: the key "${key}" is not allowed (only compilerOptions and include; exclude, files, extends and references narrow or replace the program)`);
  }
  const include = config['include'];
  if (!Array.isArray(include) || !include.every((entry): entry is string => typeof entry === 'string')) problems.push('tsconfig.json: include is not a list of patterns');
  else for (const required of REQUIRED_INCLUDE) if (!include.includes(required)) problems.push(`tsconfig.json: include lacks "${required}" (the zone would escape the type check)`);
  const options = config['compilerOptions'];
  if (!isRecord(options)) { problems.push('tsconfig.json: compilerOptions is not an object'); return problems; }
  // The compiler reads an option name in any case (`"STRICT"` is `strict`), so a protected name written in another case is refused: it could override the exact spelling checked below.
  const protectedNames = [...Object.keys(REQUIRED_OPTIONS), ...STRICT_FAMILY, ...SILENCING_OPTIONS];
  for (const key of Object.keys(options)) {
    const canonical = protectedNames.find((name) => name.toLowerCase() === key.toLowerCase());
    if (canonical !== undefined && canonical !== key) problems.push(`tsconfig.json: the option "${key}" is "${canonical}" in another case (spell it exactly)`);
  }
  for (const [name, value] of Object.entries(REQUIRED_OPTIONS)) if (options[name] !== value) problems.push(`tsconfig.json: compilerOptions.${name} must be ${String(value)}`);
  for (const name of STRICT_FAMILY) if (options[name] === false) problems.push(`tsconfig.json: compilerOptions.${name} is false (it switches off a part of strict)`);
  for (const name of SILENCING_OPTIONS) if (options[name] === true) problems.push(`tsconfig.json: compilerOptions.${name} is true (it silences diagnostics)`);
  return problems;
}

/** Problems of the text of `package.json` (`undefined`: the file is missing): the script `typecheck` is exactly `tsc --noEmit`. */
export function packageProblems(text: string | undefined): string[] {
  if (text === undefined) return ['package.json: the file is missing'];
  let manifest: unknown;
  try { manifest = JSON.parse(text); } catch (error) { return [`package.json: not valid JSON: ${(error as Error).message}`]; }
  const scripts = isRecord(manifest) ? manifest['scripts'] : undefined;
  const script = isRecord(scripts) ? scripts['typecheck'] : undefined;
  return script === TYPECHECK_SCRIPT ? [] : [`package.json: the script "typecheck" must be exactly "${TYPECHECK_SCRIPT}" (found ${JSON.stringify(script)}); the type check is the compiler on tsconfig.json, with no driver, no project flag and no wrapper`];
}
