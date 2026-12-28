// The permanent rules that keep the type check strict, as pure functions over file names and file texts. The migration to TypeScript is finished: every source is a `.ts` file, `npm run typecheck`
// is plain `tsc --noEmit` on `tsconfig.json`, and nothing may hide a file or a diagnostic from it. Two places read these rules and cannot disagree about them:
//  - scripts/check-backlog-ratchet.ts reads the texts from the commits of a pull request (the `hygiene` job, no installed packages: only Node.js built-ins are used here);
//  - test/typescript-strictness.test.ts reads the same texts from the working tree and proves each rule on synthetic variants.
// Ruling: a rule names what is forbidden, never what happens to be there today, so a weaker configuration is refused whether a pull request weakens it or the target branch already did.

/** The `include` of `tsconfig.json`: exactly these five patterns (the zones of own sources; `contracts/` holds the declaration file only), no other and none missing. */
export const REQUIRED_INCLUDE: readonly string[] = Object.freeze(['src/**/*.ts', 'test/**/*.ts', 'acceptance/**/*.ts', 'scripts/**/*.ts', 'contracts/**/*.d.mts']);
/** The folders in which a `.ts` file is part of the program; a `.ts` file anywhere else would be outside the check. */
export const SOURCE_ZONES: readonly string[] = Object.freeze(['src', 'test', 'acceptance', 'scripts']);
/** The one script of `npm run typecheck`: the compiler of `node_modules/.bin` (npm puts it on the PATH), no wrapper, no project flag. */
export const TYPECHECK_SCRIPT = 'tsc --noEmit';
/**
 * The `compilerOptions` of `tsconfig.json`: exactly these keys with exactly these values (the order does not matter), no key more and none less. A list of what is forbidden cannot be complete:
 * `outDir` and `declarationDir` take files out of the program without an `exclude`, `checkJs`, `rootDir`, `paths`, `typeRoots`, `plugins` and `baseUrl` change what is checked or how it is resolved,
 * and a new option of a later compiler would be silent. So a key that is not here is refused; a change of the compiler options is a change of this table, made on purpose and visible in the diff of this table.
 */
export const ALLOWED_OPTIONS: Readonly<Record<string, string | boolean | readonly string[]>> = Object.freeze({
  target: 'ES2024', lib: Object.freeze(['ES2024']), module: 'NodeNext', moduleResolution: 'NodeNext', types: Object.freeze(['node']),
  strict: true, noUncheckedIndexedAccess: true, exactOptionalPropertyTypes: true, verbatimModuleSyntax: true, erasableSyntaxOnly: true,
  allowImportingTsExtensions: true, isolatedModules: true, forceConsistentCasingInFileNames: true, noEmit: true, skipLibCheck: false, allowJs: false,
});
/** The files of the earlier type check (a driver that did not report the diagnostics of the listed files); they must not come back. */
export const DRIVER_FILES: readonly string[] = Object.freeze(['scripts/typecheck.ts', 'scripts/lib/typecheck.ts']);
/** A path that names a typing queue (a list, a snapshot of it, an exemption file) at any depth and in any case: `typing-backlog.txt`, `typing-backlog.initial.txt`, `docs/Typing_Queue.md`. */
const QUEUE_NAME = /typing[-_ .]?(?:backlog|queue)/i;

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * The keys that an object of a JSON text holds twice, as `"outer"."inner"` paths (the names are decoded: `"noC\u0068eck"` is `"noCheck"`; the objects of an array are objects of their own, written
 * `[]`). `JSON.parse` keeps the last of two equal keys and the compiler may keep another (it reads the properties of `compilerOptions` in order), so a text with a repeated key is read two ways and
 * the repetition itself is a problem. This reader runs BEFORE the text is parsed and never uses what `JSON.parse` returns: it walks the tokens with an explicit stack (a deep text cannot overflow the
 * call stack) and is total, it never throws, whatever the text is; on a text that is not JSON the answer is only as good as the text, and the caller refuses such a text anyway.
 */
export function duplicateKeys(text: string): string[] {
  // `segment` is how the parent addresses this container (`"name"` or `[]`); a path is built only when a repetition is found, so a deep text costs no quadratic memory, and at most MAX_FOUND are named.
  interface Frame { readonly object: boolean; readonly segment: string; readonly seen: Set<string>; key: string; expectKey: boolean }
  const MAX_FOUND = 50;
  const found: string[] = [];
  const stack: Frame[] = [];
  const decode = (raw: string): string => {
    try { const value: unknown = JSON.parse(raw); return typeof value === 'string' ? value : raw; } catch { return raw; }
  };
  let at = 0;
  while (at < text.length) {
    const character = text.charAt(at);
    const top = stack.at(-1);
    if (character === '"') {
      let end = at + 1;
      while (end < text.length && text.charAt(end) !== '"') end += text.charAt(end) === '\\' ? 2 : 1;
      end = Math.min(end + 1, text.length);
      if (top?.object === true && top.expectKey) {
        const key = decode(text.slice(at, end));
        if (!top.seen.has(key)) top.seen.add(key);
        else if (found.length < MAX_FOUND) found.push([...stack.slice(1).map((frame) => frame.segment), JSON.stringify(key)].join('.'));
        top.key = key;
        top.expectKey = false;
      }
      at = end;
      continue;
    }
    if (character === '{' || character === '[') {
      const segment = top === undefined ? '' : top.object ? JSON.stringify(top.key) : '[]';
      stack.push({ object: character === '{', segment, seen: new Set<string>(), key: '', expectKey: character === '{' });
    } else if (character === '}' || character === ']') stack.pop();
    else if (character === ',' && top?.object === true) top.expectKey = true;
    at += 1;
  }
  return found;
}

/** Problems of the file names of a tree (`/`-separated paths, as `git ls-tree -r --name-only` prints them): a queue file, a driver file, a `.ts` file outside the zones that the program includes. */
export function pathProblems(paths: readonly string[]): string[] {
  const problems: string[] = [];
  for (const path of paths) {
    if (QUEUE_NAME.test(path)) problems.push(`${path}: a typing queue file; the typing backlog is closed for good, so no list, snapshot or mask of files that escape the type check may exist`);
    if (DRIVER_FILES.includes(path)) problems.push(`${path}: the driver of the earlier type check, which left files out of the report; the type check is plain \`${TYPECHECK_SCRIPT}\``);
    // A file below a `node_modules` folder (any depth, any case) would be taken for an installed package: its declarations change the types of the program, and the checks that leave `node_modules` out
    // of their lists would never see it. The installed packages of the root are not tracked at all (`.gitignore`), so nothing of the kind is allowed in the tree.
    if (path.split('/').some((segment) => segment.toLowerCase() === 'node_modules')) problems.push(`${path}: a file below a node_modules folder; only the packages that npm installs into the root node_modules (which is not tracked) may be there, and no tracked declaration may change the types of the program that way`);
    if (/\.ts$/i.test(path) && !/\.d\.ts$/i.test(path) && !SOURCE_ZONES.includes(path.split('/')[0] ?? '')) problems.push(`${path}: a .ts file outside ${SOURCE_ZONES.map((zone) => `${zone}/`).join(', ')}, so outside the type check`);
  }
  return problems;
}

/** Problems of the text of `tsconfig.json` (`undefined`: the file is missing). The text must be plain JSON: the check runs without the compiler, and what it cannot read it cannot vouch for. */
export function tsconfigProblems(text: string | undefined): string[] {
  if (text === undefined) return ['tsconfig.json: the file is missing'];
  // A key written twice is refused before the text is parsed: the value that `JSON.parse` returns is the last one, and the compiler may keep the first, so nothing read from it can be vouched for.
  const repeated = duplicateKeys(text).map((path) => `tsconfig.json: the key ${path} is written twice (the compiler may take the first, \`JSON.parse\` takes the last, so the file is read two ways; write every key once)`);
  if (repeated.length > 0) return repeated;
  let config: unknown;
  try { config = JSON.parse(text); } catch (error) { return [`tsconfig.json: not plain JSON (no comments, no trailing commas): ${(error as Error).message}`]; }
  if (!isRecord(config)) return ['tsconfig.json: not an object'];
  const problems: string[] = [];
  for (const key of Object.keys(config)) {
    if (key !== 'compilerOptions' && key !== 'include') problems.push(`tsconfig.json: the key "${key}" is not allowed (only compilerOptions and include; exclude, files, extends and references narrow or replace the program)`);
  }
  const include = config['include'];
  if (!Array.isArray(include) || !include.every((entry): entry is string => typeof entry === 'string')) problems.push('tsconfig.json: include is not a list of patterns');
  else {
    for (const required of REQUIRED_INCLUDE) if (!include.includes(required)) problems.push(`tsconfig.json: include lacks "${required}" (the zone would escape the type check)`);
    for (const extra of include) if (!REQUIRED_INCLUDE.includes(extra)) problems.push(`tsconfig.json: include holds "${extra}", which is not one of the five patterns (include is exactly ${REQUIRED_INCLUDE.join(', ')})`);
    if (new Set(include).size !== include.length) problems.push('tsconfig.json: include holds a pattern twice');
  }
  const options = config['compilerOptions'];
  if (!isRecord(options)) { problems.push('tsconfig.json: compilerOptions is not an object'); return problems; }
  // The compiler reads an option name in any case (`"STRICT"` is `strict`), so a name that is an allowed one in another case gets its own message; any other key is simply not allowed.
  const allowedNames = Object.keys(ALLOWED_OPTIONS);
  for (const key of Object.keys(options)) {
    if (Object.hasOwn(ALLOWED_OPTIONS, key)) continue;
    const canonical = allowedNames.find((name) => name.toLowerCase() === key.toLowerCase());
    problems.push(canonical === undefined
      ? `tsconfig.json: the option "${key}" is not allowed (compilerOptions are exactly ${allowedNames.join(', ')}; a key more can hide a file or a diagnostic)`
      : `tsconfig.json: the option "${key}" is "${canonical}" in another case (spell it exactly)`);
  }
  for (const [name, value] of Object.entries(ALLOWED_OPTIONS)) {
    if (!Object.hasOwn(options, name)) problems.push(`tsconfig.json: compilerOptions.${name} is missing (it must be ${JSON.stringify(value)})`);
    else if (JSON.stringify(options[name]) !== JSON.stringify(value)) problems.push(`tsconfig.json: compilerOptions.${name} must be ${JSON.stringify(value)} (found ${JSON.stringify(options[name])})`);
  }
  return problems;
}

/** Problems of the text of `package.json` (`undefined`: the file is missing): the script `typecheck` is exactly `tsc --noEmit`. */
export function packageProblems(text: string | undefined): string[] {
  if (text === undefined) return ['package.json: the file is missing'];
  const repeated = duplicateKeys(text).map((path) => `package.json: the key ${path} is written twice (the file is read two ways; write every key once)`);
  if (repeated.length > 0) return repeated;
  let manifest: unknown;
  try { manifest = JSON.parse(text); } catch (error) { return [`package.json: not valid JSON: ${(error as Error).message}`]; }
  const scripts = isRecord(manifest) ? manifest['scripts'] : undefined;
  const script = isRecord(scripts) ? scripts['typecheck'] : undefined;
  return script === TYPECHECK_SCRIPT ? [] : [`package.json: the script "typecheck" must be exactly "${TYPECHECK_SCRIPT}" (found ${JSON.stringify(script)}); the type check is the compiler on tsconfig.json, with no driver, no project flag and no wrapper`];
}
