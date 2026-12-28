// Verifies that every non-merge commit in BASE..HEAD carries a valid sign-off in the closing trailer block of its message.
// Usage: node scripts/check-dco.ts [BASE [HEAD]]   (defaults when an argument is not passed: origin/main, HEAD)
//
// A valid sign-off is a line `Signed-off-by: Name <local@domain>` in the last paragraph of the message, which must come after a blank line (the subject is not
// a trailer block) and must consist of trailer lines only (`Key: value`, an indented continuation, or a `(cherry picked from commit ...)` line); other trailers
// such as `Co-authored-by` may stand beside it. The name is not empty (several words are fine); the address has no whitespace, no `<`, `>` or a second `@`.
// A `Signed-off-by` line in the body, in an indented example, or in a paragraph that also holds prose is not a sign-off.
//
// Exit codes: 0 all signed off; 1 a commit has no valid sign-off; 2 the range cannot be used (an empty, option-like or unknown reference, wrong arguments).
// An unusable range is never reported as a pass. A message is read whole, as UTF-8 text (white space is the one of a UTF-8 locale of GNU/Linux, see below), and
// checked line by line, so a long message cannot cut a check short. A line of the closing trailer block that is not valid UTF-8 makes the block invalid.
//
// References. A short name such as `origin/main` is ambiguous: a TAG of that name wins over the remote-tracking branch in git, and a pushed tag could then move the base. A CI run passes the FULL
// reference (`refs/remotes/origin/<branch>`), which must exist under exactly that name; both ends are resolved to commit ids first and the range is listed between the ids.
//
// This script replaced the shell script `scripts/check-dco.sh` with the same exit codes, messages and rules; it needs no shell.
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

// White space: what `[[:space:]]` matches in a UTF-8 locale of GNU/Linux (the locale of a CI runner; glibc: the ASCII white space, and the Unicode separators of the categories Zs, Zl and Zp
// that are not "no-break": U+1680, U+2000..U+2006, U+2008..U+200A, U+2028, U+2029, U+205F, U+3000). The no-break spaces U+00A0, U+2007 and U+202F are NOT white space there. A byte that is not
// valid UTF-8 is not white space either, and a line that holds one is never blank (and, in the trailer block, never valid).
const SPACE_SET = '\\t\\n\\v\\f\\r \\u1680\\u2000-\\u2006\\u2008-\\u200a\\u2028\\u2029\\u205f\\u3000';
const isSpace = (code: number): boolean => code === 0x20 || (code >= 0x09 && code <= 0x0d) || code === 0x1680 || (code >= 0x2000 && code <= 0x200a && code !== 0x2007) || code === 0x2028 || code === 0x2029 || code === 0x205f || code === 0x3000;
const SIGNOFF = new RegExp(`^Signed-off-by: ([^<>${SPACE_SET}]([^<>\\r]*[^<>${SPACE_SET}])?) +<([^<>@${SPACE_SET}]+)@([^<>@${SPACE_SET}]+)>$`);
const TRAILER = new RegExp(`^[A-Za-z][A-Za-z0-9-]*:[${SPACE_SET}]+[^${SPACE_SET}]`);
const CHERRY = /^\(cherry picked from commit [0-9a-f]+\)$/;
const BLANK = new RegExp(`^[${SPACE_SET}]*$`);
const CONTINUATION = new RegExp(`^[${SPACE_SET}]+[^${SPACE_SET}]`);
/** The line without its line ending (one CR of CRLF; a CR inside the line stays and breaks the address) and without trailing white space. */
function normalizedLine(raw: string): string {
  let end = raw.length;
  if (raw.charCodeAt(end - 1) === 0x0d) end -= 1;
  while (end > 0 && isSpace(raw.charCodeAt(end - 1))) end -= 1;
  return raw.slice(0, end);
}

/** One line of a message: its text (an invalid byte is shown as U+FFFD, which is not white space, so such a line is never blank) and whether the bytes of the line are valid UTF-8. */
interface MessageLine { readonly text: string; readonly valid: boolean }

const STRICT = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
const LENIENT = new TextDecoder('utf-8', { ignoreBOM: true });

/** The lines of a message. A message that is a string is valid by construction; a message of bytes loses its NUL bytes (a shell cannot keep them) and is split at the line feeds, and every line is decoded strictly. */
function linesOf(message: string | Uint8Array): MessageLine[] {
  if (typeof message === 'string') return message.split('\n').map((text) => ({ text, valid: true }));
  const bytes = message.includes(0) ? message.filter((byte) => byte !== 0) : message;
  const lines: MessageLine[] = [];
  let from = 0;
  for (;;) {
    const to = bytes.indexOf(0x0a, from);
    const part = bytes.subarray(from, to === -1 ? bytes.length : to);
    try { lines.push({ text: STRICT.decode(part), valid: true }); } catch { lines.push({ text: LENIENT.decode(part), valid: false }); }
    if (to === -1) return lines;
    from = to + 1;
  }
}

/**
 * True when the message ends with a trailer block that holds a valid sign-off. A line of the trailer block that is not valid UTF-8 makes the block invalid, like any other broken line:
 * the patterns of a shell in a UTF-8 locale do not match a stray byte of such a line in a class of characters (a name, an address, a value), so it is never taken for a character of them.
 */
export function hasSignoff(message: string | Uint8Array): boolean {
  const all = linesOf(message);
  const lines = all.map((line) => normalizedLine(line.text));
  let end = lines.length - 1;
  while (end >= 0 && BLANK.test(lines[end] as string)) end -= 1;
  if (end < 0) return false;
  let start = end;
  while (start > 0 && !BLANK.test(lines[start - 1] as string)) start -= 1;
  if (start <= 0) return false;   // one paragraph only: no trailer block after the subject
  let found = false;
  for (let i = start; i <= end; i += 1) {
    const line = lines[i] as string;
    if (!(all[i] as MessageLine).valid) return false;
    if (line.startsWith('Signed-off-by:')) {
      if (!SIGNOFF.test(line)) return false;
      found = true;
    } else if (!(TRAILER.test(line) || CONTINUATION.test(line) || CHERRY.test(line))) return false;
  }
  return found;
}
/** Runs git with an argument array (no shell); the error output of git goes to the error output of this script. */
function git(args: readonly string[], keepOutput: boolean, silent = false): { readonly status: number | null; readonly stdout: Buffer } {
  const run = spawnSync('git', [...args], { stdio: ['ignore', keepOutput ? 'pipe' : 'ignore', silent ? 'ignore' : 'inherit'], maxBuffer: 1024 * 1024 * 1024 });
  return { status: run.error === undefined ? run.status : null, stdout: run.stdout ?? Buffer.alloc(0) };
}

/** The output of a command substitution: bytes, without the trailing line feeds. */
function substituted(output: Buffer): Buffer {
  let end = output.length;
  while (end > 0 && output[end - 1] === 0x0a) end -= 1;
  return output.subarray(0, end);
}

/**
 * The commit that a reference names, or null. A full reference (`refs/...`) must exist under exactly that name (`git show-ref --verify`: no search through `refs/tags/`, `refs/heads/`, ...,
 * so a tag `refs/tags/refs/remotes/origin/x` is not the reference `refs/remotes/origin/x`). Any other text (a short name, an id, `HEAD`) is resolved by git as before; a short name is ambiguous
 * when a tag has it too (git then takes the TAG), so a caller that must name a branch passes the full reference. The commit id is what is listed afterwards, never the name again.
 */
function resolved(ref: string): string | null {
  let name = ref;
  if (ref.startsWith('refs/')) {
    // The object of exactly this reference, then the commit under it (the object may be an annotated tag): git is not asked to search for the name.
    const exact = git(['show-ref', '--verify', '--hash', '--', ref], true, true);   // (its own complaint is silent: the refusal below names the reference)
    const object = exact.stdout.toString('latin1').trim();
    if (exact.status !== 0 || object === '') return null;
    name = object;
  }
  const run = git(['rev-parse', '--verify', '--quiet', '--end-of-options', `${name}^{commit}`], true);
  const id = run.stdout.toString('latin1').trim();
  return run.status === 0 && id !== '' ? id : null;
}

function main(args: readonly string[]): number {
  if (args.length > 2) {
    process.stderr.write('usage: node scripts/check-dco.ts [BASE [HEAD]]\n');
    return 2;
  }
  const base = args[0] ?? 'origin/main';
  const head = args[1] ?? 'HEAD';
  const ids: string[] = [];
  for (const ref of [base, head]) {
    if (ref === '') {
      process.stderr.write('DCO: an empty reference was passed; give a branch, tag or commit\n');
      return 2;
    }
    if (ref.startsWith('-')) {
      process.stderr.write(`DCO: '${ref}' looks like an option, not a reference\n`);
      return 2;
    }
    const id = resolved(ref);
    if (id === null) {
      process.stderr.write(`DCO: cannot resolve the commit '${ref}'; fetch the base branch with its history (fetch-depth: 0)\n`);
      return 2;
    }
    ids.push(id);
  }

  const listed = git(['rev-list', '--no-merges', `${ids[0]}..${ids[1]}`], true);
  if (listed.status !== 0) return listed.status ?? 1;
  let missing = false;
  for (const commit of listed.stdout.toString('latin1').split(/[ \t\n]+/).filter((word) => word !== '')) {
    const shown = git(['show', '-s', '--format=%B', commit], true);
    if (shown.status !== 0) return shown.status ?? 1;
    // The message as the shell holds it: the bytes without the trailing line feeds (and without NUL bytes, see `linesOf`).
    if (!hasSignoff(substituted(shown.stdout))) {
      const subject = substituted(git(['show', '-s', '--format=%h %s', commit], true).stdout);
      process.stdout.write(Buffer.concat([Buffer.from('missing or invalid Signed-off-by: '), subject, Buffer.from('\n')]));
      missing = true;
    }
  }
  if (missing) {
    process.stdout.write(`Sign off commits with: git commit -s --amend  (or git rebase --signoff ${base}); the line 'Signed-off-by: Name <address>' must close the message\n`);
    return 1;
  }
  process.stdout.write('DCO: all commits are signed off\n');
  return 0;
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) process.exitCode = main(process.argv.slice(2));
