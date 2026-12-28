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
// checked line by line, so a long message cannot cut a check short.
//
// This script replaced the shell script `scripts/check-dco.sh` with the same exit codes, messages and rules; it needs no shell.
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

// White space: what `[[:space:]]` matches in a UTF-8 locale of GNU/Linux (the locale of a CI runner; glibc: the ASCII white space, and the Unicode separators of the categories Zs, Zl and Zp
// that are not "no-break": U+1680, U+2000..U+2006, U+2008..U+200A, U+2028, U+2029, U+205F, U+3000). The no-break spaces U+00A0, U+2007 and U+202F are NOT white space there, and bytes that
// are not valid UTF-8 are single characters that are not white space either.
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

/** True when the message ends with a trailer block that holds a valid sign-off. */
export function hasSignoff(message: string): boolean {
  const lines = message.split('\n').map(normalizedLine);
  let end = lines.length - 1;
  while (end >= 0 && BLANK.test(lines[end] as string)) end -= 1;
  if (end < 0) return false;
  let start = end;
  while (start > 0 && !BLANK.test(lines[start - 1] as string)) start -= 1;
  if (start <= 0) return false;   // one paragraph only: no trailer block after the subject
  let found = false;
  for (let i = start; i <= end; i += 1) {
    const line = lines[i] as string;
    if (line.startsWith('Signed-off-by:')) {
      if (!SIGNOFF.test(line)) return false;
      found = true;
    } else if (!(TRAILER.test(line) || CONTINUATION.test(line) || CHERRY.test(line))) return false;
  }
  return found;
}

/** Runs git with an argument array (no shell); the error output of git goes to the error output of this script. */
function git(args: readonly string[], keepOutput: boolean): { readonly status: number | null; readonly stdout: Buffer } {
  const run = spawnSync('git', [...args], { stdio: ['ignore', keepOutput ? 'pipe' : 'ignore', 'inherit'], maxBuffer: 1024 * 1024 * 1024 });
  return { status: run.error === undefined ? run.status : null, stdout: run.stdout ?? Buffer.alloc(0) };
}

/** The output of a command substitution: bytes, without the trailing line feeds. */
function substituted(output: Buffer): Buffer {
  let end = output.length;
  while (end > 0 && output[end - 1] === 0x0a) end -= 1;
  return output.subarray(0, end);
}

function main(args: readonly string[]): number {
  if (args.length > 2) {
    process.stderr.write('usage: node scripts/check-dco.ts [BASE [HEAD]]\n');
    return 2;
  }
  const base = args[0] ?? 'origin/main';
  const head = args[1] ?? 'HEAD';
  for (const ref of [base, head]) {
    if (ref === '') {
      process.stderr.write('DCO: an empty reference was passed; give a branch, tag or commit\n');
      return 2;
    }
    if (ref.startsWith('-')) {
      process.stderr.write(`DCO: '${ref}' looks like an option, not a reference\n`);
      return 2;
    }
    if (git(['rev-parse', '--verify', '--quiet', `${ref}^{commit}`], false).status !== 0) {
      process.stderr.write(`DCO: cannot resolve the commit '${ref}'; fetch the base branch with its history (fetch-depth: 0)\n`);
      return 2;
    }
  }

  const listed = git(['rev-list', '--no-merges', `${base}..${head}`], true);
  if (listed.status !== 0) return listed.status ?? 1;
  let missing = false;
  for (const commit of listed.stdout.toString('latin1').split(/[ \t\n]+/).filter((word) => word !== '')) {
    const shown = git(['show', '-s', '--format=%B', commit], true);
    if (shown.status !== 0) return shown.status ?? 1;
    // The message as the shell holds it: the trailing line feeds are gone, and a NUL byte cannot be kept.
    // (an invalid byte becomes U+FFFD, which is not white space, like a byte that is not valid UTF-8 in the locale of the shell)
    const message = new TextDecoder('utf-8', { ignoreBOM: true }).decode(substituted(shown.stdout)).replaceAll('\u0000', '');
    if (!hasSignoff(message)) {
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
