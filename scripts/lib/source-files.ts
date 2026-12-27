// Discovery of the project's own source files while the code moves from `.mjs` to `.ts`. Exactly two extensions are source: `.mjs` and `.ts` (declaration files `.d.ts`
// and `.d.mts` are not modules and are never listed). A module may exist in one extension only: two files with the same logical name in one directory are an error, never a choice.
// Every gate that enumerates sources (the hygiene tests, the contours of the release check, the generators) uses this module, so that a rename cannot make a gate see nothing.
import { type Dirent, existsSync, readdirSync, realpathSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

export const SOURCE_EXTENSIONS = ['.mjs', '.ts'] as const;
export type SourceExtension = (typeof SOURCE_EXTENSIONS)[number];
/** The only shape of a test mask the package scripts may use: `<directory>/*.test.{mjs,ts}`, not recursive. */
export const CONTOUR_MASK = /^([A-Za-z0-9_][A-Za-z0-9_./-]*)\/\*\.test\.\{mjs,ts\}$/;
/** The one mask each contour script of `package.json` must use: both source extensions in one mask, so that a renamed test file stays in its contour. */
export const CONTOUR_MASKS: Readonly<Record<string, string>> = Object.freeze({ test: 'test/*.test.{mjs,ts}', 'test:acceptance': 'acceptance/*.test.{mjs,ts}', 'test:docs': 'test/docs/*.test.{mjs,ts}' });
const TEST_FILE = /\.test\.(?:mjs|ts)$/;
/** The one accepted shape of a test file name, written so that the runner's glob (case and leading dot rules differ by platform) and the release check cannot disagree on it. */
export const STRICT_TEST_FILE = /^[a-z0-9][a-z0-9.-]*\.test\.(?:mjs|ts)$/;
/** Anything that a glob or a human could take for a test file, in any case. */
const TEST_LIKE = /\.test\.(?:mjs|ts)$/i;

/** `.mjs` or `.ts` for a source path, otherwise null (`.d.ts`, `.mts`, `.js`, `.json`, ... are not sources here). */
export function sourceExtension(path: string): SourceExtension | null {
  if (path.endsWith('.d.ts')) return null;
  for (const extension of SOURCE_EXTENSIONS) if (path.endsWith(extension)) return extension;
  return null;
}

/** The path without its source extension; a path that is not a source stays as it is. */
export function logicalName(path: string): string {
  const extension = sourceExtension(path);
  return extension === null ? path : path.slice(0, -extension.length);
}

/** Groups of two or more paths that share a logical name (the same directory and the same name in different extensions). */
export function collisions(paths: readonly string[]): string[][] {
  const groups = new Map<string, string[]>();
  for (const path of paths) {
    if (sourceExtension(path) === null) continue;
    // The key ignores case: `a.mjs` and `A.ts` are one name on a case-insensitive file system and a trap on every other.
    const key = logicalName(path).toLowerCase();
    groups.set(key, [...(groups.get(key) ?? []), path]);
  }
  return [...groups.values()].filter((group) => group.length > 1).map((group) => group.toSorted());
}

/** Throws when a logical name exists in two extensions; the message names the paths. */
export function assertNoCollisions(paths: readonly string[], what = 'source files'): void {
  const found = collisions(paths);
  if (found.length > 0) throw new Error(`${what}: the same module exists in two extensions: ${found.map((group) => group.join(' + ')).join('; ')}`);
}

const asPath = (root: string | URL): string => (typeof root === 'string' ? root : fileURLToPath(root));

/**
 * The folder `root/<segments>` when every segment is a regular folder named exactly as the segment (the names come from the listing of its parent, the case is the case of
 * the real name, nothing is followed through a symbolic link or a junction), `null` when a segment does not exist. A segment that differs only in case, a link, a junction
 * or a file in the place of a folder is an error: such a path would be accepted by the file system and then name something other than what the gates read. As a last guard
 * (a junction that a listing does not report as a link) the real path of the result must be exactly the real path of `root` plus the segments.
 */
export function exactDirectory(root: string, segments: readonly string[], what: string): string | null {
  let current = root;
  for (const segment of segments) {
    let entries: Dirent[];
    try { entries = readdirSync(current, { withFileTypes: true }); } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code === 'ENOENT' || code === 'ENOTDIR') return null;
      throw error;
    }
    const exact = entries.find((entry) => entry.name === segment);
    if (exact === undefined) {
      const near = entries.filter((entry) => entry.name.toLowerCase() === segment.toLowerCase()).map((entry) => entry.name);
      if (near.length > 0) throw new Error(`${what}: the folder ${segment} differs only in case from ${near.join(', ')}.`);
      return null;
    }
    if (exact.isSymbolicLink() || !exact.isDirectory()) throw new Error(`${what}: ${segment} is not a regular folder (a link, a junction or a file is never followed).`);
    current = join(current, segment);
  }
  if (realpathSync.native(current) !== join(realpathSync.native(root), ...segments)) throw new Error(`${what}: ${segments.join('/')} leads outside the tree (a link or a junction).`);
  return current;
}

/**
 * Regular files below `root` that are sources, as `/`-separated paths relative to `root`, sorted; refuses a logical name that exists in two extensions (or in names that differ
 * only in case). The walk never enters a link or a junction and never skips one quietly: a link in the tree is an error naming it.
 */
export function listSourceFiles(root: string | URL, { recursive = true, area = '' }: { recursive?: boolean; area?: string } = {}): string[] {
  // `root` is the folder the checks trust (the repository root) and `area` the `/`-separated path below it (`src`, `src/operations`, `test`, `acceptance`): every segment of the area
  // is checked like a segment of a module path, the area folder itself included, so a junction in the place of `test/` or `src/` is refused the same way everywhere.
  const top = asPath(root);
  const segments = area === '' ? [] : area.split('/');
  const base = segments.length === 0 ? top : exactDirectory(top, segments, `The source area ${area}/`);
  if (base === null) throw new Error(`The source area ${area}/ does not exist.`);
  const realBase = realpathSync.native(base);
  const found: string[] = [];
  const walk = (directory: string, segments: readonly string[]): void => {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const path = [...segments, entry.name].join('/');
      // A link is never followed: a module behind it would be loaded by the runtime but not seen by the gates (or the other way round).
      if (entry.isSymbolicLink() && (recursive || sourceExtension(entry.name) !== null)) throw new Error(`${path}: a link or a junction in the source tree is not allowed (it is never followed).`);
      if (entry.isDirectory() && recursive) {
        const inner = join(directory, entry.name);
        if (realpathSync.native(inner) !== join(realBase, ...segments, entry.name)) throw new Error(`${path}: leads outside the tree (a junction that is not reported as a link).`);
        walk(inner, [...segments, entry.name]);
      } else if (entry.isFile() && sourceExtension(entry.name) !== null) found.push(path);
    }
  };
  walk(base, []);
  found.sort();
  assertNoCollisions(found, `${base.split(sep).filter((part) => part !== '').at(-1) ?? base}/`);
  return found;
}

/**
 * The module `<base>.mjs` or `<base>.ts` under `root` (`base` is a `/`-separated path without extension). It is chosen among the regular files that the directory listing
 * reports, by their exact names (the listing is not followed through links, and the case is the case of the real name, never the case that was asked for): exactly one must
 * exist. None, two extensions, a link or a folder with the name, or a file whose name differs only in case (`a.mjs` and `A.ts` — a collision on any file system) is an error,
 * so a path printed for the module always names a file that exists under that very name, and the enumerator and the resolver agree on what a module is.
 */
export function resolveSourceModule(root: string | URL, base: string): string {
  const parts = base.split('/');
  const name = parts.at(-1) ?? '';
  // Every folder of the path is checked by its exact name from the listing of its parent, not only the last component.
  const directory = exactDirectory(asPath(root), parts.slice(0, -1), `The module ${base}`);
  const entries: Dirent[] = directory === null ? [] : readdirSync(directory, { withFileTypes: true });
  const related = entries.filter((entry) => sourceExtension(entry.name) !== null && logicalName(entry.name).toLowerCase() === name.toLowerCase());
  const shape = `${base}.(${SOURCE_EXTENSIONS.map((extension) => extension.slice(1)).join('|')})`;
  const odd = related.filter((entry) => logicalName(entry.name) === name && !entry.isFile());
  if (odd.length > 0) throw new Error(`The module ${base}: ${odd.map((entry) => entry.name).join(', ')} is not a regular file.`);
  const exact = related.filter((entry) => logicalName(entry.name) === name).map((entry) => `${base}${sourceExtension(entry.name) ?? ''}`).sort();
  const cased = related.filter((entry) => logicalName(entry.name) !== name).map((entry) => `${parts.slice(0, -1).concat(entry.name).join('/')}`).sort();
  if (cased.length > 0) throw new Error(exact.length > 0 ? `The module ${base} collides by case with ${cased.join(', ')}.` : `No module ${shape}: the name differs only in case from ${cased.join(', ')}.`);
  if (exact.length === 0) throw new Error(`No module ${shape}.`);
  if (exact.length > 1) throw new Error(`The module ${base} exists in two extensions: ${exact.join(' + ')}.`);
  return exact[0] as string;
}

/**
 * The absolute path of the module `<name>.mjs|ts` below `directory`, a `file:` URL of the trusted root (the repository root; `name` is the `/`-separated path from it, like `src/server`,
 * so that every folder of the path is checked). A child process is started with this path and granted read access to exactly it.
 */
export function resolveSourcePath(directory: URL, name: string): string {
  return fileURLToPath(new URL(resolveSourceModule(directory, name), directory));
}

/**
 * The test files of one contour for a mask of the form `<directory>/*.test.{mjs,ts}` (not recursive): `/`-separated paths relative to `root`, sorted.
 * Refuses a mask of another shape, a missing directory, an empty list, a test that exists in two extensions and a listed file that is gone.
 */
export function contourFiles(root: string | URL, mask: string, exists: (path: string) => boolean = existsSync): string[] {
  const match = CONTOUR_MASK.exec(mask);
  const directory = match?.[1];
  if (directory === undefined) throw new Error(`The test mask ${JSON.stringify(mask)} is not of the form <directory>/*.test.{mjs,ts}.`);
  const base = exactDirectory(asPath(root), directory.split('/'), `The test directory ${directory}/`);
  if (base === null || !exists(base)) throw new Error(`The test directory ${directory}/ does not exist.`);
  const entries = readdirSync(base, { withFileTypes: true });
  // The runner's own glob (`node --test "<mask>"`) and this list must name the same files. They differ on a name with a leading dot, on the case of `.test` and of the extension,
  // and on a link, so a name that looks like a test but is not exactly `^[a-z0-9][a-z0-9.-]*\.test\.(mjs|ts)$` of a regular file is refused instead of being run by one and skipped by the other.
  const doubtful = entries.filter((entry) => TEST_LIKE.test(entry.name) && !(STRICT_TEST_FILE.test(entry.name) && entry.isFile())).map((entry) => entry.name).sort();
  if (doubtful.length > 0) throw new Error(`${directory}/: ambiguous test file names (a test must be a regular file named like ${STRICT_TEST_FILE.source}): ${doubtful.join(', ')}`);
  const files = entries.filter((entry) => entry.isFile() && TEST_FILE.test(entry.name)).map((entry) => `${directory}/${entry.name}`).sort();
  if (files.length === 0) throw new Error(`The mask ${mask} matches no test file.`);
  assertNoCollisions(files, `${directory}/`);
  for (const file of files) if (!exists(join(asPath(root), ...file.split('/')))) throw new Error(`The listed test file ${file} is missing.`);
  return files;
}
