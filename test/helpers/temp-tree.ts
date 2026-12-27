// The one way a `.ts` test builds files on disk: a synthetic tree in a temporary directory of its own, written from explicit strings or from an explicit list of regular files.
// Before every write (a file, a folder, a link, a removal) the real path of the destination is resolved and must lie inside the real path of that temporary directory, so a link
// or a junction that stands in the place of a folder can never turn a test write into a change of the real tree. The test `test/temp-tree.test.ts` proves it and forbids
// the direct write and copy calls in the other `.ts` tests.
import { spawnSync } from 'node:child_process';
import { lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { isAbsolute, join, relative, sep } from 'node:path';

const real = (path: string): string => realpathSync.native(path);
/** An entry exists (a link counts, whatever it points to); any error of the look-up, a file in the place of a folder included, means that nothing is there. */
function exists(path: string): boolean {
  try { lstatSync(path); return true; } catch { return false; }
}

/** True when `candidate` is `parent` itself or lies below it (both are real paths). */
function within(parent: string, candidate: string): boolean {
  const path = relative(parent, candidate);
  return path === '' || (!path.startsWith('..') && !isAbsolute(path));
}

/** A new temporary directory directly below the real temporary directory of the system; the returned path is canonical. */
export function makeTempDir(prefix: string): string {
  return real(mkdtempSync(join(real(tmpdir()), prefix)));
}

/** Removes a temporary directory made by `makeTempDir`: refuses anything that is not a folder directly below the real temporary directory. A link inside it is removed, never followed. */
export function removeTempDir(dir: string): void {
  const base = real(tmpdir());
  const path = relative(base, dir);
  if (path === '' || path.startsWith('..') || isAbsolute(path) || path.includes(sep)) throw new Error(`${dir} is not a temporary directory made by makeTempDir`);
  rmSync(dir, { recursive: true, force: true });
}

/**
 * The absolute path of `path` (`/`-separated, relative) below the temporary directory `temp`, after a check that nothing in the way leads out of it: the deepest part of the
 * destination that exists is resolved to its real path (a link or a junction included) and must be `temp` or lie inside it. A path that is absolute or has a `..` segment is refused.
 */
export function insideTemp(temp: string, path: string): string {
  const realTemp = real(temp);
  const segments = path.split('/').filter((segment) => segment !== '');
  if (path.startsWith('/') || path.includes('\\') || /^[A-Za-z]:/.test(path) || segments.some((segment) => segment === '..' || segment === '.')) throw new Error(`${path}: not a plain relative path`);
  const destination = join(realTemp, ...segments);
  let probe = destination;
  while (!exists(probe)) probe = join(probe, '..');
  if (!within(realTemp, real(probe))) throw new Error(`${path}: leads outside the temporary directory (${real(probe)}), nothing is written`);
  return destination;
}

/** Creates a folder (and its parents) inside `temp`; refuses a path that leaves it. */
export function mkdirInside(temp: string, path: string): string {
  const destination = insideTemp(temp, path);
  mkdirSync(destination, { recursive: true });
  if (!within(real(temp), real(destination))) throw new Error(`${path}: leads outside the temporary directory`);
  return destination;
}

/** Writes a file inside `temp` (parents are created); refuses a path that leaves it. */
export function writeInside(temp: string, path: string, content: string | Uint8Array): string {
  const destination = insideTemp(temp, path);
  mkdirSync(join(destination, '..'), { recursive: true });
  const parent = real(join(destination, '..'));
  if (!within(real(temp), parent)) throw new Error(`${path}: leads outside the temporary directory`);
  insideTemp(temp, path);
  writeFileSync(destination, content);
  return destination;
}

/** Removes a file or a folder inside `temp` (a link is removed, not followed); refuses a path that leaves it. */
export function removeInside(temp: string, path: string): void {
  if (path.split('/').every((segment) => segment === '')) throw new Error('the temporary directory itself is removed with removeTempDir');
  rmSync(insideTemp(temp, path), { recursive: true, force: true });
}

/**
 * A link (a junction on Windows, which needs no rights; a symbolic link elsewhere) named `path` inside `temp`, pointing to `target`. Only the place of the link is checked: a link
 * writes nothing to its target. Returns false (and reports why) when the file system does not allow the link, so that the caller can skip its check with a clear message.
 */
export function linkInside(temp: string, path: string, target: string, kind: 'dir' | 'file', report: { diagnostic(message: string): void }): boolean {
  const place = insideTemp(temp, path);
  mkdirSync(join(place, '..'), { recursive: true });
  insideTemp(temp, path);
  try { symlinkSync(target, place, kind === 'dir' ? (process.platform === 'win32' ? 'junction' : 'dir') : 'file'); return true; } catch (error) {
    report.diagnostic(`a link cannot be created (${(error as NodeJS.ErrnoException).code ?? 'error'}): the check is skipped on this file system`);
    return false;
  }
}

/** Writes the files `path → text` below `temp`. */
export function writeFilesInside(temp: string, files: Readonly<Record<string, string>>): void {
  for (const [path, text] of Object.entries(files)) writeInside(temp, path, text);
}

/**
 * Materialises regular files of `sourceRoot` below `temp`: the listed paths, each read (never copied as an entry) and written through `writeInside`. A path that is a link or a
 * junction, or whose real path leaves the real `sourceRoot`, is refused; a path that does not exist is refused too. Nothing else of the source tree is touched.
 */
export function copyRegularFiles(temp: string, sourceRoot: string, files: readonly string[]): void {
  const realSource = real(sourceRoot);
  for (const path of files) {
    const source = join(sourceRoot, ...path.split('/'));
    const info = lstatSync(source);
    if (!info.isFile()) throw new Error(`${path}: not a regular file (a link, a junction or a folder is never copied)`);
    if (!within(realSource, real(source))) throw new Error(`${path}: leads outside the source tree`);
    writeInside(temp, path, readFileSync(source));
  }
}

/** The files of a git work tree that are tracked or not ignored (`git ls-files`), as `/`-separated paths; ignored local files (`.env.local`, `data/`) are not among them. */
export function listWorkTreeFiles(repository: string): string[] {
  const run = spawnSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], { cwd: repository, encoding: 'buffer', maxBuffer: 64 * 1024 * 1024 });
  if (run.status !== 0) throw new Error(`git ls-files failed: ${run.stderr.toString('utf8').trim() || run.error?.message || run.status}`);
  return run.stdout.toString('utf8').split('\0').filter((name) => name !== '').filter((name) => lstatSync(join(repository, ...name.split('/')), { throwIfNoEntry: false })?.isFile() === true);
}

/** A temporary directory with the files `path → text` written through `writeInside`; the directory is removed afterwards. */
export function withTempTree<T>(files: Readonly<Record<string, string>>, run: (root: string) => T, prefix = 'pn3-tree-'): T {
  const root = makeTempDir(prefix);
  try {
    writeFilesInside(root, files);
    return run(root);
  } finally { removeTempDir(root); }
}

/** The asynchronous form of `withTempTree`: the directory is removed after the promise settles. */
export async function withTempTreeAsync<T>(files: Readonly<Record<string, string>>, run: (root: string) => Promise<T> | T, prefix = 'pn3-tree-'): Promise<T> {
  const root = makeTempDir(prefix);
  try {
    writeFilesInside(root, files);
    return await run(root);
  } finally { removeTempDir(root); }
}
