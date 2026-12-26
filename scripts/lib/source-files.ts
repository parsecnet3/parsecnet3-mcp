// Discovery of the project's own source files while the code moves from `.mjs` to `.ts`. Exactly two extensions are source: `.mjs` and `.ts` (declaration files `.d.ts`
// and `.d.mts` are not modules and are never listed). A module may exist in one extension only: two files with the same logical name in one directory are an error, never a choice.
// Every gate that enumerates sources (the hygiene tests, the contours of the release check, the generators) uses this module, so that a rename cannot make a gate see nothing.
import { existsSync, readdirSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

export const SOURCE_EXTENSIONS = ['.mjs', '.ts'] as const;
export type SourceExtension = (typeof SOURCE_EXTENSIONS)[number];
/** The only shape of a test mask the package scripts may use: `<directory>/*.test.{mjs,ts}`, not recursive. */
export const CONTOUR_MASK = /^([A-Za-z0-9_][A-Za-z0-9_./-]*)\/\*\.test\.\{mjs,ts\}$/;
/** The one mask each contour script of `package.json` must use: both source extensions in one mask, so that a renamed test file stays in its contour. */
export const CONTOUR_MASKS: Readonly<Record<string, string>> = Object.freeze({ test: 'test/*.test.{mjs,ts}', 'test:acceptance': 'acceptance/*.test.{mjs,ts}', 'test:docs': 'test/docs/*.test.{mjs,ts}' });
const TEST_FILE = /\.test\.(?:mjs|ts)$/;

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
    const key = logicalName(path);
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

/** Regular files below `root` that are sources, as `/`-separated paths relative to `root`, sorted; refuses a logical name that exists in two extensions. */
export function listSourceFiles(root: string | URL, { recursive = true }: { recursive?: boolean } = {}): string[] {
  const base = asPath(root);
  const found: string[] = [];
  for (const entry of readdirSync(base, { withFileTypes: true, recursive })) {
    if (!entry.isFile()) continue;
    const path = relative(base, join(entry.parentPath, entry.name)).split(sep).join('/');
    if (sourceExtension(path) !== null) found.push(path);
  }
  found.sort();
  assertNoCollisions(found, `${base.split(sep).filter((part) => part !== '').at(-1) ?? base}/`);
  return found;
}

/**
 * The module `<base>.mjs` or `<base>.ts` under `root` (`base` is a `/`-separated path without extension). Exactly one of them must exist: none or both is an error,
 * so a path printed for the module always names a file that exists.
 */
export function resolveSourceModule(root: string | URL, base: string, exists: (path: string) => boolean = existsSync): string {
  const present = SOURCE_EXTENSIONS.map((extension) => `${base}${extension}`).filter((path) => exists(join(asPath(root), ...path.split('/'))));
  if (present.length === 0) throw new Error(`No module ${base}.(${SOURCE_EXTENSIONS.map((extension) => extension.slice(1)).join('|')}).`);
  if (present.length > 1) throw new Error(`The module ${base} exists in two extensions: ${present.join(' + ')}.`);
  return present[0] as string;
}

/** The absolute path of the module `<name>.mjs|ts` in a directory given as a `file:` URL (a child process is started with this path and granted read access to exactly it). */
export function resolveSourcePath(directory: URL, name: string, exists: (path: string) => boolean = existsSync): string {
  return fileURLToPath(new URL(resolveSourceModule(directory, name, exists), directory));
}

/**
 * The test files of one contour for a mask of the form `<directory>/*.test.{mjs,ts}` (not recursive): `/`-separated paths relative to `root`, sorted.
 * Refuses a mask of another shape, a missing directory, an empty list, a test that exists in two extensions and a listed file that is gone.
 */
export function contourFiles(root: string | URL, mask: string, exists: (path: string) => boolean = existsSync): string[] {
  const match = CONTOUR_MASK.exec(mask);
  const directory = match?.[1];
  if (directory === undefined) throw new Error(`The test mask ${JSON.stringify(mask)} is not of the form <directory>/*.test.{mjs,ts}.`);
  const base = join(asPath(root), ...directory.split('/'));
  if (!exists(base)) throw new Error(`The test directory ${directory}/ does not exist.`);
  const files = readdirSync(base, { withFileTypes: true }).filter((entry) => entry.isFile() && TEST_FILE.test(entry.name)).map((entry) => `${directory}/${entry.name}`).sort();
  if (files.length === 0) throw new Error(`The mask ${mask} matches no test file.`);
  assertNoCollisions(files, `${directory}/`);
  for (const file of files) if (!exists(join(asPath(root), ...file.split('/')))) throw new Error(`The listed test file ${file} is missing.`);
  return files;
}
