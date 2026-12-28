// The ratchet of the typing, kept for good: after the migration to TypeScript the typing queue is closed and the type check is strict, and a pull request cannot open the queue again or weaken
// the check. The commit of the pull request (the head) is read through git; the rules themselves are the pure functions of scripts/lib/typing-policy.ts, which test/typescript-strictness.test.ts
// proves on the working tree and on synthetic variants. A rule names what is forbidden, so it holds for the head whatever the target branch holds. The head is refused (exit 1) when it holds:
//  - a typing queue file (`typing-backlog*`: a list, a snapshot, any file that names files exempt from the type check) or a file of the earlier driver of the type check (`scripts/typecheck.ts`,
//    `scripts/lib/typecheck.ts`);
//  - a `.ts` file outside `src/`, `test/`, `acceptance/`, `scripts/` (it would be outside the program of `tsconfig.json`);
//  - a `tsconfig.json` or `package.json` that writes a key twice in any object (the names are compared decoded, `"noC\u0068eck"` is `"noCheck"`): the repetition is looked for before the text is parsed, as
//    `JSON.parse` keeps the last of two equal keys and the compiler merges two `compilerOptions` objects, so the parsed value alone would hide an option;
//  - a tracked file below a `node_modules` folder at any depth and in any case (a declaration there changes the types of the program, and the lists that leave `node_modules` out never show it);
//  - a `tsconfig.json` that is not plain JSON, holds a key other than `compilerOptions` and `include` (`exclude`, `files`, `extends`, `references` narrow or replace the program), has an `include`
//    other than exactly the five patterns, or has `compilerOptions` other than exactly the table `ALLOWED_OPTIONS` of scripts/lib/typing-policy.ts (every key with its value, the order does not matter):
//    a key more (`outDir`, `declarationDir`, `rootDir`, `checkJs`, `paths`, `types` of another list, a member of `strict`, an option of a later compiler, ...), a key less or another value is refused;
//  - a `package.json` whose script `typecheck` is not exactly `tsc --noEmit`.
// A change of the compiler options is a change of the table in scripts/lib/typing-policy.ts, made on purpose and visible in its diff, never a silent extra key.
// The target branch (the base) is read with the same rules, only to say for every problem whether the pull request introduces it or the target branch already holds it; it is a failure either way.
// What this script does not do: it runs from the commit that it checks, so a pull request that rewrites this script is stopped only by the review of its owner (`.github/CODEOWNERS`); the directives
// `@ts-nocheck`, `@ts-ignore`, `@ts-expect-error` and `@ts-check` (read as the compiler reads them), the keyword `any` and a cast through `unknown`, `any` or `never` are refused by
// test/typescript-strictness.test.ts (`npm test`), which reads the syntax of every source.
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
// The files are read from the commits (`git ls-tree -r`, `git show <commit>:<path>`), not from the work tree.
//
// Exit codes: 0 the head holds none of the forbidden things; 1 it holds one (every problem is printed, with its path); 2 the check cannot run (wrong arguments, an empty, short, option-like or
// unknown reference, git cannot be run, a file cannot be read). An unusable input is never a pass.
import { spawnSync } from 'node:child_process';
import { pathProblems, packageProblems, tsconfigProblems } from './lib/typing-policy.ts';

class Refusal extends Error {}

/** Runs git with an argument array (no shell). */
function git(args: readonly string[]): { readonly status: number; readonly stdout: string; readonly stderr: string } {
  const run = spawnSync('git', [...args], { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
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

/** Every file path of the tree of a commit, `/`-separated (`-z`: names are not quoted or escaped). */
function pathsIn(commit: string): string[] {
  const listed = git(['ls-tree', '-r', '-z', '--name-only', commit]);
  if (listed.status !== 0) throw new Refusal(`cannot read the tree of ${commit}: ${listed.stderr.trim()}`);
  return listed.stdout.split('\0').filter((path) => path !== '');
}

/** The text of `path` in a commit, or `undefined` when the commit has no such file. */
function fileIn(commit: string, path: string, paths: readonly string[]): string | undefined {
  if (!paths.includes(path)) return undefined;
  const shown = git(['show', `${commit}:${path}`]);
  if (shown.status !== 0) throw new Refusal(`cannot read ${path} of ${commit}: ${shown.stderr.trim()}`);
  return shown.stdout;
}

/** The problems of the typing rules in a commit (the text of a problem does not depend on the commit, so the two commits can be compared). */
function problemsOf(commit: string): string[] {
  const paths = pathsIn(commit);
  return [...pathProblems(paths), ...tsconfigProblems(fileIn(commit, 'tsconfig.json', paths)), ...packageProblems(fileIn(commit, 'package.json', paths))];
}

function main(args: readonly string[]): number {
  if (args.length > 2) throw new Refusal(`usage: node scripts/check-backlog-ratchet.ts [BASE_REF [HEAD_REF]]`);
  const baseRef = args[0] ?? 'refs/remotes/origin/main';
  const headRef = args[1] ?? 'HEAD';
  const base = commitOf(baseRef, 'base');
  const head = commitOf(headRef, 'head');

  const inherited = new Set(problemsOf(base));
  const found = problemsOf(head);
  if (found.length > 0) {
    process.stderr.write(`${found.map((problem) => `${problem} (${inherited.has(problem) ? `already in ${baseRef}` : 'introduced by this pull request'})`).join('\n')}\n`
      + 'The migration to TypeScript is finished: the typing queue is closed for good and the type check is strict, so a pull request cannot open the queue again, narrow the program or relax the compiler options.\n');
    return 1;
  }
  process.stdout.write(`backlog ratchet: ${headRef} holds no typing queue, the type check is plain tsc --noEmit on a strict tsconfig.json (checked against ${baseRef})\n`);
  return 0;
}

try {
  process.exitCode = main(process.argv.slice(2));
} catch (error) {
  if (!(error instanceof Refusal)) throw error;
  process.stderr.write(`backlog ratchet: ${error.message}\n`);
  process.exitCode = 2;
}
