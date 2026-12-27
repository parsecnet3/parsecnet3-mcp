// The ratchet of the typing backlog against the TARGET branch of a pull request: `typing-backlog.txt` of the head may only hold entries that the list of the base holds too.
// `npm run typecheck` already compares the list with the snapshot of the first list (`typing-backlog.initial.txt`), which stops a new file; it cannot see that an entry that an
// earlier change removed (a file that was typed) is put back, because the snapshot still holds it. Only the target branch knows what was removed, so this check reads both lists.
// Usage: node scripts/check-backlog-ratchet.ts [BASE_REF [HEAD_REF]]   (defaults when an argument is not passed: origin/main, HEAD)
//
// The lists are read from the commits (`git show <commit>:typing-backlog.txt`), not from the work tree; a line is trimmed (CRLF and spaces do not matter), a blank line is skipped.
// A base without the list. The first change that brings the list has a base (the branch before the driver) that has neither `typing-backlog.txt` nor `typing-backlog.initial.txt`; for it,
// and only for it, there is nothing to compare with, so the head list is compared with the head snapshot (`typing-backlog.initial.txt` of HEAD_REF), which is what `npm run typecheck`
// also enforces. A base that has the snapshot but no list is refused: a list was deleted from the target branch and nothing says what it held.
// A head without the list is the finished state (the final slice deletes the list with the driver): it holds no entry, so nothing can be put back.
//
// Exit codes: 0 every entry of the head list is in the base list; 1 the head list holds entries that the base list does not hold (a returned or a new entry); 2 the check cannot run
// (wrong arguments, an empty, option-like or unknown reference, git cannot be run, a list cannot be read). An unusable input is never reported as a pass.
import { spawnSync } from 'node:child_process';

const LIST = 'typing-backlog.txt';
const SNAPSHOT = 'typing-backlog.initial.txt';

class Refusal extends Error {}

/** Runs git with an argument array (no shell). */
function git(args: readonly string[]): { readonly status: number; readonly stdout: string; readonly stderr: string } {
  const run = spawnSync('git', [...args], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  if (run.error !== undefined) throw new Refusal(`cannot run git: ${run.error.message}`);
  return { status: run.status ?? 1, stdout: run.stdout, stderr: run.stderr };
}

/** The commit that a reference names; an empty, option-like or unknown reference is refused. */
function commitOf(ref: string): string {
  if (ref === '') throw new Refusal('an empty reference was passed; give a branch, tag or commit');
  if (ref.startsWith('-')) throw new Refusal(`'${ref}' looks like an option, not a reference`);
  const run = git(['rev-parse', '--verify', '--quiet', `${ref}^{commit}`]);
  const sha = run.stdout.trim();
  if (run.status !== 0 || !/^[0-9a-f]{40,64}$/.test(sha)) throw new Refusal(`cannot resolve the commit '${ref}'; fetch the base branch with its history (fetch-depth: 0)`);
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
  const baseRef = args[0] ?? 'origin/main';
  const headRef = args[1] ?? 'HEAD';
  const base = commitOf(baseRef);
  const head = commitOf(headRef);

  const headText = fileIn(head, LIST);
  const headEntries = headText === undefined ? [] : entriesOf(headText);
  const baseText = fileIn(base, LIST);
  let allowed: Set<string>;
  let against: string;
  if (baseText !== undefined) {
    allowed = new Set(entriesOf(baseText));
    against = `the list of ${baseRef}`;
  } else {
    if (fileIn(base, SNAPSHOT) !== undefined) throw new Refusal(`${baseRef} has ${SNAPSHOT} but no ${LIST}; the list of the target branch is missing, so nothing can be compared`);
    const snapshot = fileIn(head, SNAPSHOT);
    if (snapshot === undefined) {
      if (headEntries.length === 0) { process.stdout.write(`backlog ratchet: ${baseRef} has no typing backlog and ${headRef} holds no entry\n`); return 0; }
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
