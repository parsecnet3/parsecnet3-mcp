// The ratchet of the typing backlog against the TARGET branch of a pull request: `typing-backlog.txt` of the head may only hold entries that the list of the base holds too.
// `npm run typecheck` already compares the list with the snapshot of the first list (`typing-backlog.initial.txt`), which stops a new file; it cannot see that an entry that an
// earlier change removed (a file that was typed) is put back, because the snapshot still holds it. Only the target branch knows what was removed, so this check reads both lists.
// Usage: node scripts/check-backlog-ratchet.ts [BASE_REF [HEAD_REF]]   (defaults when an argument is not passed: refs/remotes/origin/main, HEAD)
//
// References. A name such as `origin/main` is ambiguous: a TAG of that name wins over the remote branch, and anyone who can push a tag could then point the base at an old commit.
// So the base is accepted only as a full remote-tracking reference (`refs/remotes/...`) or as a full commit id; the head only as a full commit id or as the literal `HEAD` (the default
// for a manual run; git reads it from `.git/HEAD` before any other name, so no tag or branch can take its place). Short names, tags (`refs/tags/...`), branches (`refs/heads/...`) and
// the revision syntax (`~`, `^`, `@{`, `..`, `:`) are refused (exit 2).
//  - A reference: it must be a valid full reference name (`git check-ref-format`, which also refuses spaces, control characters and the revision syntax; every name that git accepts is
//    accepted, `release/rc=2` or a non-ASCII branch name included), must exist under exactly that name (`git show-ref --verify`: no search through `refs/tags/`, `refs/heads/`, ...,
//    so a tag `refs/tags/refs/remotes/origin/x` is not the reference `refs/remotes/origin/x`), and is then resolved with `git rev-parse --verify --end-of-options <ref>^{commit}`.
//  - A commit id: its length must be the one of the hash of the repository (40 for SHA-1, 64 for SHA-256; `git rev-parse --show-object-format`), and the commit that it resolves to must
//    have exactly that id, so a tag or a branch that is named like an id is never taken for it (git prefers the id; a name of the wrong length is refused before any lookup).
//
// The lists are read from the commits (`git show <commit>:typing-backlog.txt`), not from the work tree; a line is trimmed (CRLF and spaces do not matter), a blank line is skipped.
//
// A base without the list has two meanings, told apart by the ratchet itself (`scripts/check-backlog-ratchet.ts`):
//  - The base does not have the ratchet: this is the FIRST introduction (the branch before the driver). There is nothing to compare with, so the head list is compared with the head
//    snapshot (`typing-backlog.initial.txt` of HEAD_REF), which is what `npm run typecheck` also enforces.
//  - The base has the ratchet: the typing backlog is FINISHED (the final slice of the migration deletes the driver, the list and the snapshot, and keeps this script, its test and
//    its CI step for good). The queue cannot be opened again: a head that holds the list or the snapshot, even an empty one, is refused (exit 1) and its entries are named; a head
//    without both passes. A base that has the snapshot but no list is inconsistent and refused (exit 2).
// A head without the list is the finished state as well: it holds no entry, so nothing can be put back.
//
// Exit codes: 0 every entry of the head list is in the base list; 1 the head list holds entries that the base list does not hold (a returned or a new entry), or reopens a finished
// backlog; 2 the check cannot run (wrong arguments, an empty, short, option-like or unknown reference, git cannot be run, a list cannot be read). An unusable input is never a pass.
import { spawnSync } from 'node:child_process';

const LIST = 'typing-backlog.txt';
const SNAPSHOT = 'typing-backlog.initial.txt';
const RATCHET = 'scripts/check-backlog-ratchet.ts';

class Refusal extends Error {}

/** Runs git with an argument array (no shell). */
function git(args: readonly string[]): { readonly status: number; readonly stdout: string; readonly stderr: string } {
  const run = spawnSync('git', [...args], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  if (run.error !== undefined) throw new Refusal(`cannot run git: ${run.error.message}`);
  return { status: run.status ?? 1, stdout: run.stdout, stderr: run.stderr };
}

const HEX = /^[0-9a-f]+$/;
/** The length of a full commit id in this repository: 40 for SHA-1, 64 for SHA-256. */
function idLength(): number {
  const run = git(['rev-parse', '--show-object-format']);
  const format = run.stdout.trim();
  if (run.status !== 0 || (format !== 'sha1' && format !== 'sha256')) throw new Refusal(`cannot tell the hash of the repository (rev-parse --show-object-format): ${run.stderr.trim() || format}`);
  return format === 'sha1' ? 40 : 64;
}

/** The commit that a reference names; which references are acceptable depends on the role (see the header). */
function commitOf(ref: string, role: 'base' | 'head'): string {
  if (ref === '') throw new Refusal('an empty reference was passed; give a full reference (refs/remotes/origin/<branch>) or a full commit id');
  if (ref.startsWith('-')) throw new Refusal(`'${ref}' looks like an option, not a reference`);
  if (/[\s\u0000-\u001f\u007f]/u.test(ref)) throw new Refusal(`'${JSON.stringify(ref)}' holds a space or a control character`);

  if (HEX.test(ref)) {
    if (ref.length !== idLength()) throw new Refusal(`'${ref}' is not a full commit id of this repository (a hexadecimal id of ${idLength()} digits is expected)`);
    const run = git(['rev-parse', '--verify', '--quiet', '--end-of-options', `${ref}^{commit}`]);
    if (run.status !== 0 || run.stdout.trim() !== ref) throw new Refusal(`'${ref}' is not the id of a commit of this repository`);
    return ref;
  }
  if (role === 'head' ? ref !== 'HEAD' : !ref.startsWith('refs/remotes/')) {
    throw new Refusal(role === 'base'
      ? `'${ref}' is not accepted as the base: give a full remote-tracking reference (refs/remotes/origin/<branch>) or a full commit id; a short name or a tag could name another commit`
      : `'${ref}' is not accepted as the head: give a full commit id, or HEAD`);
  }
  if (ref !== 'HEAD') {
    // The refusal of a leading dash is above, so the name cannot be taken for an option (`check-ref-format` has no `--`).
    if (git(['check-ref-format', ref]).status !== 0) throw new Refusal(`'${ref}' is not a valid full reference name`);
    if (git(['show-ref', '--verify', '--quiet', '--', ref]).status !== 0) throw new Refusal(`the reference '${ref}' does not exist; fetch the base branch with its history (fetch-depth: 0)`);
  }
  const run = git(['rev-parse', '--verify', '--quiet', '--end-of-options', `${ref}^{commit}`]);
  const sha = run.stdout.trim();
  if (run.status !== 0 || !HEX.test(sha) || sha.length !== idLength()) throw new Refusal(`'${ref}' is not a commit; fetch the base branch with its history (fetch-depth: 0)`);
  return sha;
}

/** The text of `path` in a commit, or `undefined` when the commit has no such file. */
function fileIn(commit: string, path: string): string | undefined {
  const listed = git(['ls-tree', '--name-only', commit, '--', path]);
  if (listed.status !== 0) throw new Refusal(`cannot read the tree of ${commit}: ${listed.stderr.trim()}`);
  if (listed.stdout.split('\n').every((line) => line !== path)) return undefined;
  const shown = git(['show', `${commit}:${path}`]);
  if (shown.status !== 0) throw new Refusal(`cannot read ${path} of ${commit}: ${shown.stderr.trim()}`);
  return shown.stdout;
}

/** The entries of a list text: trimmed lines, blank ones skipped (CRLF and spaces do not matter here; the format itself is checked by `npm run typecheck`). */
const entriesOf = (text: string): string[] => text.split('\n').map((line) => line.trim()).filter((line) => line !== '');

function main(args: readonly string[]): number {
  if (args.length > 2) throw new Refusal(`usage: node scripts/check-backlog-ratchet.ts [BASE_REF [HEAD_REF]]`);
  const baseRef = args[0] ?? 'refs/remotes/origin/main';
  const headRef = args[1] ?? 'HEAD';
  const base = commitOf(baseRef, 'base');
  const head = commitOf(headRef, 'head');

  const headText = fileIn(head, LIST);
  const headEntries = headText === undefined ? [] : entriesOf(headText);
  const baseText = fileIn(base, LIST);
  let allowed: Set<string>;
  let against: string;
  if (baseText !== undefined) {
    allowed = new Set(entriesOf(baseText));
    against = `the list of ${baseRef}`;
  } else if (fileIn(base, SNAPSHOT) !== undefined) {
    throw new Refusal(`${baseRef} has ${SNAPSHOT} but no ${LIST}; the list of the target branch is missing, so nothing can be compared`);
  } else if (fileIn(base, RATCHET) !== undefined) {
    // The ratchet is in the base and the list is not: the typing backlog is finished. Nothing may come back, neither the list nor the snapshot.
    const reopened = [...headEntries.map((entry) => `${LIST}: ${entry} (the typing backlog of ${baseRef} is finished; no entry can be added)`),
      ...(headText !== undefined && headEntries.length === 0 ? [`${LIST}: the file is restored (the typing backlog of ${baseRef} is finished)`] : []),
      ...(fileIn(head, SNAPSHOT) !== undefined ? [`${SNAPSHOT}: the file is restored (the typing backlog of ${baseRef} is finished)`] : [])];
    if (reopened.length > 0) {
      process.stderr.write(`${reopened.join('\n')}\nThe migration is finished: the list and the snapshot were deleted with the driver, and a pull request cannot open the typing backlog again.\n`);
      return 1;
    }
    process.stdout.write(`backlog ratchet: the typing backlog of ${baseRef} is finished and ${headRef} holds no list\n`);
    return 0;
  } else {
    // The base has no ratchet: the first introduction of the backlog (the branch before the driver); the list is compared with the snapshot of the head.
    const snapshot = fileIn(head, SNAPSHOT);
    if (snapshot === undefined) {
      if (headEntries.length === 0 && headText === undefined) { process.stdout.write(`backlog ratchet: ${baseRef} has no typing backlog and ${headRef} holds no entry\n`); return 0; }
      throw new Refusal(`${baseRef} has no typing backlog and ${headRef} has ${LIST} but no ${SNAPSHOT}; nothing to compare the list with`);
    }
    allowed = new Set(entriesOf(snapshot));
    against = `${SNAPSHOT} of ${headRef} (${baseRef} has no typing backlog yet)`;
  }

  const extra = headEntries.filter((entry) => !allowed.has(entry));
  if (extra.length > 0) {
    process.stderr.write(`${extra.map((entry) => `${LIST}: ${entry} is not in ${against}`).join('\n')}\nThe typing backlog only shrinks: a pull request cannot return an entry that the target branch removed, nor add a new one.\n`);
    return 1;
  }
  process.stdout.write(`backlog ratchet: ${headEntries.length} entries of ${headRef}, all in ${against} (${allowed.size})\n`);
  return 0;
}

try {
  process.exitCode = main(process.argv.slice(2));
} catch (error) {
  if (!(error instanceof Refusal)) throw error;
  process.stderr.write(`backlog ratchet: ${error.message}\n`);
  process.exitCode = 2;
}
