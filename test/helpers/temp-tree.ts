// The one way a `.ts` test builds files on disk: a synthetic tree in a temporary directory of its own, written from explicit strings or from an explicit list of regular files.
// Ownership: every temporary directory is made by `makeTempDir` below a base folder that this process created (marked by a file with a random token) and is entered in a registry;
// a write, a link, a removal or a copy accepts only a directory of that registry, and a path that is not in it is refused before the disk is touched, so no test can hand this module the
// working copy, the system temporary folder or any other folder and have it changed or deleted. Before every write the real path of the destination must lie inside the real path of its
// (owned) directory, so a link or a junction in the place of a folder cannot turn a write into a change of the real tree. `test/temp-tree.test.ts` proves it on synthetic folders only and
// forbids the direct write, copy and removal calls in the other `.ts` tests.
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';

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

const MARKER = '.pn3-temp-owner';
/** The base folder of this process (real path) and its token; the directories made by `makeTempDir` are its children, the registry holds their real paths. */
let session: { readonly base: string; readonly token: string } | undefined;
const registry = new Set<string>();

/** The base folder is made on the first use and removed when the process ends (what a test left behind goes with it); only a folder whose marker still holds the token is removed. */
function ownBase(): { readonly base: string; readonly token: string } {
  if (session !== undefined) return session;
  const base = real(mkdtempSync(join(real(tmpdir()), 'pn3-run-')));
  const token = randomBytes(16).toString('hex');
  writeFileSync(join(base, MARKER), token);
  session = { base, token };
  process.once('exit', () => {
    try { if (readFileSync(join(base, MARKER), 'utf8') === token) rmSync(base, { recursive: true, force: true }); } catch { /* the folder is already gone */ }
  });
  return session;
}

/** A new temporary directory, registered as owned; the returned path is canonical (the one every other function of this module accepts). */
export function makeTempDir(prefix: string): string {
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(prefix)) throw new Error(`${prefix}: not a plain prefix`);
  const { base } = ownBase();
  const dir = real(mkdtempSync(join(base, prefix)));
  registry.add(dir);
  return dir;
}

/**
 * The canonical path of an owned temporary directory. The registry is consulted first and by the text of the path alone, so a path that was not made by `makeTempDir` of this process
 * (the working copy, the system temporary folder, a folder made another way, a child of an owned folder) is refused without any access to the disk. For an owned path the real path must still be
 * the registered one (a link put in its place is refused) and the marker of the base must hold the token.
 */
function owned(dir: string): string {
  const key = resolve(dir);
  if (!registry.has(key) || session === undefined) throw new Error(`${dir} is not a temporary directory made by makeTempDir in this process; nothing is touched`);
  if (real(key) !== key || dirname(key) !== session.base || readFileSync(join(session.base, MARKER), 'utf8') !== session.token) throw new Error(`${dir} is not the folder that makeTempDir made; nothing is touched`);
  return key;
}

/** Removes a temporary directory made by `makeTempDir` in this process and nothing else. A link inside it is removed, never followed. */
export function removeTempDir(dir: string): void {
  const key = owned(dir);
  rmSync(key, { recursive: true, force: true });
  registry.delete(key);
}

/**
 * The absolute path of `path` (`/`-separated, relative) below the owned temporary directory `temp`, after a check that nothing in the way leads out of it: the deepest part of the
 * destination that exists is resolved to its real path (a link or a junction included) and must be `temp` or lie inside it. A path that is absolute or has a `..` segment is refused.
 */
export function insideTemp(temp: string, path: string): string {
  const realTemp = owned(temp);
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

/**
 * Creates one new folder inside `temp` (its parents are created as in `mkdirInside`) and refuses a folder that already exists (EEXIST), a file of that name included: for a test whose folder
 * must start empty, so that a leftover of an earlier step cannot be taken for the folder that the test made. A path that leaves `temp` is refused as there.
 */
export function mkdirInsideStrict(temp: string, path: string): string {
  const destination = insideTemp(temp, path);
  mkdirSync(join(destination, '..'), { recursive: true });
  mkdirSync(destination);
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
 * Removes one existing file inside `temp` and refuses everything else: a missing path (ENOENT) and a folder (ERR_FS_EISDIR) are errors, not skipped. It is the strict form of `removeInside` (no `force`,
 * no `recursive`) for a test whose removal is also an assertion that the file was still there, for instance after a command that must not change files. A path that leaves `temp` is refused as there.
 */
export function removeInsideStrict(temp: string, path: string): void {
  if (path.split('/').every((segment) => segment === '')) throw new Error('the temporary directory itself is removed with removeTempDir');
  rmSync(insideTemp(temp, path));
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

/** Names compared as the file system compares them: case does not matter on Windows and macOS. */
const sameName = (a: string, b: string): boolean => (process.platform === 'win32' || process.platform === 'darwin' ? a.toLowerCase() === b.toLowerCase() : a === b);

/**
 * The path of the regular file `path` (`/`-separated) below `sourceRoot`, after a check of EVERY segment of it, not only the last: each segment must exist and be a plain folder (the last
 * one a plain file), none may be a symbolic link or a junction (even one that stays inside the tree: `docs/en` → `.local` would put the content of an ignored folder under a tracked name),
 * and the real path of each prefix must be exactly the expected one, which catches a junction that the listing does not report as a link.
 */
function regularSourceFile(sourceRoot: string, realSource: string, path: string): string {
  const segments = path.split('/');
  if (path === '' || path.startsWith('/') || path.includes('\\') || /^[A-Za-z]:/.test(path) || segments.some((segment) => segment === '' || segment === '.' || segment === '..')) throw new Error(`${path}: not a plain relative path`);
  let current = sourceRoot;
  for (const [index, segment] of segments.entries()) {
    current = join(current, segment);
    const prefix = segments.slice(0, index + 1).join('/');
    let info;
    try { info = lstatSync(current); } catch { throw new Error(`${path}: ${prefix} does not exist`); }
    if (info.isSymbolicLink()) throw new Error(`${path}: ${prefix} is a link or a junction (a link is never followed or copied)`);
    if (index === segments.length - 1 ? !info.isFile() : !info.isDirectory()) throw new Error(`${path}: ${prefix} is not a plain ${index === segments.length - 1 ? 'file' : 'folder'}`);
    if (!sameName(real(current), join(realSource, ...segments.slice(0, index + 1)))) throw new Error(`${path}: ${prefix} leads elsewhere than its name (a junction that is not reported as a link)`);
  }
  return current;
}

/**
 * Materialises regular files of `sourceRoot` below the owned `temp`: the listed paths, each read (never copied as an entry) and written through `writeInside`. Every segment of every
 * path is checked (see `regularSourceFile`); a path with a link or a junction anywhere in it, or that does not exist, is refused. Nothing else of the source tree is touched.
 */
export function copyRegularFiles(temp: string, sourceRoot: string, files: readonly string[]): void {
  const realSource = real(sourceRoot);
  for (const path of files) writeInside(temp, path, readFileSync(regularSourceFile(sourceRoot, realSource, path)));
}

/**
 * The tracked files of `git ls-files -s -z`, as `/`-separated paths. Only regular files (mode 100644 or 100755) are accepted: a symbolic link (120000) or a submodule (160000) in the
 * index is an error, never a name to copy.
 */
export function trackedFilesOf(listing: string): string[] {
  const names = new Set<string>();
  for (const entry of listing.split('\0')) {
    if (entry === '') continue;
    const match = /^(\d{6}) [0-9a-f]+ \d\t([\s\S]+)$/.exec(entry);
    if (match === null) throw new Error(`git ls-files: an entry that is not understood: ${JSON.stringify(entry.slice(0, 80))}`);
    if (match[1] !== '100644' && match[1] !== '100755') throw new Error(`${match[2]}: mode ${match[1]} in the index (a link or a submodule) is not copied`);
    names.add(match[2] as string);
  }
  return [...names];
}

function git(repository: string, args: readonly string[]): string {
  const run = spawnSync('git', args, { cwd: repository, encoding: 'buffer', maxBuffer: 64 * 1024 * 1024 });
  if (run.status !== 0) throw new Error(`git ${args.join(' ')} failed: ${run.stderr.toString('utf8').trim() || run.error?.message || run.status}`);
  return run.stdout.toString('utf8');
}

/**
 * The files of a git work tree for a copy that stands for the published tree: the tracked ones (modes checked, see `trackedFilesOf`) and the untracked ones that are not ignored. The untracked
 * files stay in because a developer's new, not yet added test or page changes what the release check counts and compares (the generated matrix names every test file), so a copy without
 * them would fail on honest uncommitted work; ignored local files (`.env.local`, `data/`, `.local/`) are never listed. A tracked name that is gone from the work tree is skipped; the copy
 * itself (`copyRegularFiles`) then checks every segment of every name, so no link, tracked or not, is followed.
 */
export function listWorkTreeFiles(repository: string): string[] {
  const names = new Set([...trackedFilesOf(git(repository, ['ls-files', '-s', '-z'])), ...git(repository, ['ls-files', '-z', '--others', '--exclude-standard']).split('\0').filter((name) => name !== '')]);
  return [...names].filter((name) => exists(join(repository, ...name.split('/')))).sort();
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
