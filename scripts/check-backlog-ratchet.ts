// The ratchet of the typing backlog against the TARGET branch of a pull request: `typing-backlog.txt` of the head may only hold entries that the list of the base holds too.
// `npm run typecheck` already compares the list with the snapshot of the first list (`typing-backlog.initial.txt`), which stops a new file; it cannot see that an entry that an
// earlier change removed (a file that was typed) is put back, because the snapshot still holds it. Only the target branch knows what was removed, so this check reads both lists.
// Usage: node scripts/check-backlog-ratchet.ts [BASE_REF [HEAD_REF]]   (defaults when an argument is not passed: refs/remotes/origin/main, HEAD)
//
// References. A name such as `origin/main` is ambiguous: a TAG of that name wins over the remote branch, and anyone who can push a tag could then point the base at an old commit.
// So the base is accepted only as a full remote-tracking reference (`refs/remotes/...`) or as a full commit id (40 or 64 hexadecimal digits); the head only as a full commit id or as
// the literal `HEAD` (the default for a manual run; git reads it from `.git/HEAD` before any other name, so no tag or branch can take its place). Short names, tags (`refs/tags/...`),
// branches (`refs/heads/...`), and the revision syntax (`~`, `^`, `@{`, `..`, `:`) are refused (exit 2). The commit is resolved with
// `git rev-parse --verify --quiet --end-of-options <ref>^{commit}` and nothing else.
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

const COMMIT_ID = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
/** A full reference: `refs/` and plain name characters; no revision syntax, no `..`, no empty or dotted component, no `.lock`. */
const isFullReference = (ref: string): boolean => /^refs\/[A-Za-z0-9._+\/-]+$/.test(ref) && !ref.includes('..') && !ref.includes('//') && !ref.endsWith('/') && !ref.endsWith('.lock')
  && ref.split('/').every((part) => !part.startsWith('.') && !part.endsWith('.lock'));

/** The commit that a reference names; which references are acceptable depends on the role (see the header). */
function commitOf(ref: string, role: 'base' | 'head'): string {
  if (ref === '') throw new Refusal('an empty reference was passed; give a full reference (refs/remotes/origin/<branch>) or a full commit id');
  if (ref.startsWith('-')) throw new Refusal(`'${ref}' looks like an option, not a reference`);
  const accepted = COMMIT_ID.test(ref) || (role === 'base' ? isFullReference(ref) && ref.startsWith('refs/remotes/') : ref === 'HEAD');
  if (!accepted) {
    throw new Refusal(role === 'base'
      ? `'${ref}' is not accepted as the base: give a full remote-tracking reference (refs/remotes/origin/<branch>) or a full commit id; a short name or a tag could name another commit`
      : `'${ref}' is not accepted as the head: give a full commit id, or HEAD`);
  }
  const run = git(['rev-parse', '--verify', '--quiet', '--end-of-options', `${ref}^{commit}`]);
  const sha = run.stdout.trim();
  if (run.status !== 0 || !COMMIT_ID.test(sha)) throw new Refusal(`cannot resolve the commit '${ref}'; fetch the base branch with its history (fetch-depth: 0)`);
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
