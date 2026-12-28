// The sign-off check of scripts/check-dco.ts (it replaced the shell script scripts/check-dco.sh with the same exit codes, messages and rules): the rule of the closing trailer block on
// its own, then the whole script on synthetic repositories (a signed and an unsigned commit, a merge, ranges that cannot be used, the forms of the sign-off line, the output streams).
// Git is the only tool needed; a missing git skips the repository tests with the reason in the report.
import assert from 'node:assert/strict';
import { spawnSync, type SpawnSyncReturns } from 'node:child_process';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { fileURLToPath } from 'node:url';
import { hasSignoff } from '../scripts/check-dco.ts';
import { makeTempDir, mkdirInside, removeTempDir, writeInside } from './helpers/temp-tree.ts';

const script = fileURLToPath(new URL('../scripts/check-dco.ts', import.meta.url));
const SIGN = 'Signed-off-by: Ivan <ivan@example.com>';
const BODY = 'a long line of the body of the message\n'.repeat(8000);
const PASS = /DCO: all commits are signed off/;

interface Sandbox {
  readonly dir: string;
  readonly repo: string;
  readonly git: (...args: string[]) => SpawnSyncReturns<string>;
  readonly dco: (...args: string[]) => SpawnSyncReturns<string>;
  /** One commit with exactly this message (verbatim: no clean-up of blank lines, spaces or CR) on top of the current branch. */
  readonly commit: (message: string | Buffer) => void;
}

/** A skipped test says why in its own line of the report. */
function skipWithReason(t: TestContext, reason: string): void { t.diagnostic(`SKIPPED: ${reason}`); t.skip(reason); }

/** A fresh synthetic repository (no global or system configuration, fixed identity) and the means to run git and the script inside it; null when git is not available. */
async function sandbox(prefix: string): Promise<Sandbox | null> {
  const dir = makeTempDir(prefix);
  const env = { ...process.env, GIT_CONFIG_GLOBAL: join(dir, 'none'), GIT_CONFIG_SYSTEM: join(dir, 'none'), GIT_AUTHOR_NAME: 'Tester', GIT_AUTHOR_EMAIL: 'tester@example.com', GIT_COMMITTER_NAME: 'Tester', GIT_COMMITTER_EMAIL: 'tester@example.com' };
  const repo = mkdirInside(dir, 'repo');
  const git = (...args: string[]): SpawnSyncReturns<string> => spawnSync('git', ['-c', 'commit.gpgsign=false', ...args], { cwd: repo, encoding: 'utf8', env });
  const dco = (...args: string[]): SpawnSyncReturns<string> => spawnSync(process.execPath, [script, ...args], { cwd: repo, encoding: 'utf8', env, timeout: 120000 });
  let counter = 0;
  const commit = (message: string | Buffer): void => {
    const file = writeInside(dir, `message-${counter}.txt`, message);
    counter += 1;
    const made = git('commit', '--allow-empty', '--quiet', '--cleanup=verbatim', '-F', file);
    assert.equal(made.status, 0, made.stderr);
  };
  if (git('init', '--quiet', '-b', 'main').status !== 0) { removeTempDir(dir); return null; }
  return { dir, repo, git, dco, commit };
}

test('check-dco: the rule of the closing trailer block, line by line (no repository needed)', () => {
  const accepted: Record<string, string> = {
    'one word': `fix: a\n\n${SIGN}\n`,
    'several words': 'fix: a\n\nBody.\n\nSigned-off-by: Ivan Ivanovich Petrov <ivan.petrov+tag@mail.example.com>\n',
    'GitHub no-reply address': 'fix: a\n\nSigned-off-by: Ivan <123456+name@users.noreply.github.com>\n',
    'Cyrillic name': 'fix: a\n\nSigned-off-by: Иван Петров <ivan@example.com>\n',
    'a tab inside the name (only its edges must not be white space)': 'fix: a\n\nSigned-off-by: Ivan\tPetrov <ivan@example.com>\n',
    'other trailers beside it': `fix: a\n\nBody.\n\nCo-authored-by: Anna B <anna@example.com>\n${SIGN}\nReviewed-by: Petr <petr@example.com>\n`,
    'two sign-offs': `fix: a\n\n${SIGN}\nSigned-off-by: Anna B <anna@example.com>\n`,
    'cherry-pick line': `fix: a\n\nbody\n\n(cherry picked from commit 0123456789abcdef0123456789abcdef01234567)\n${SIGN}\n`,
    'continuation of a trailer': `fix: a\n\nCo-authored-by: Anna\n  continued <anna@example.com>\n${SIGN}\n`,
    'trailing spaces and blank lines': `fix: a\n\n${SIGN}   \n\n\n`,
    'trailing tab, vertical tab and form feed': `fix: a\n\n${SIGN}\t\u000b\u000c\n`,
    CRLF: `fix: a\r\n\r\nbody\r\n\r\n${SIGN}\r\n`,
    'CRLF and other trailers': `fix: a\r\n\r\nCo-authored-by: Anna B <anna@example.com>\r\n${SIGN}\r\n`,
    'long message': `fix: a\n\n${BODY}\n${SIGN}\n`,
    'long message and CRLF': `fix: a\r\n\r\n${BODY.replaceAll('\n', '\r\n')}\r\n${SIGN}\r\n`,
    'a single line of 200 KB, then the sign-off': `fix: a\n\n${'x'.repeat(200000)}\n\n${SIGN}\n`,
  };
  for (const [name, message] of Object.entries(accepted)) assert.equal(hasSignoff(message), true, name);
  const refused: Record<string, string> = {
    'empty name and address': 'fix: a\n\nSigned-off-by:   < >\n',
    'empty address': 'fix: a\n\nSigned-off-by: Ivan <>\n',
    'no name': 'fix: a\n\nSigned-off-by: <ivan@example.com>\n',
    'space in the address': 'fix: a\n\nSigned-off-by: Ivan <iv an@example.com>\n',
    'space after @': 'fix: a\n\nSigned-off-by: Ivan <ivan@ example.com>\n',
    'no domain': 'fix: a\n\nSigned-off-by: Ivan <ivan>\n',
    'two @': 'fix: a\n\nSigned-off-by: Ivan <a@b@example.com>\n',
    'no angle brackets': 'fix: a\n\nSigned-off-by: Ivan ivan@example.com\n',
    'text after the address': `fix: a\n\n${SIGN} and more\n`,
    'no space after the colon': 'fix: a\n\nSigned-off-by:Ivan <ivan@example.com>\n',
    'two spaces after the colon': 'fix: a\n\nSigned-off-by:  Ivan <ivan@example.com>\n',
    'a tab between the name and the address': 'fix: a\n\nSigned-off-by: Ivan\t<ivan@example.com>\n',
    'a name of white space': 'fix: a\n\nSigned-off-by: \t <ivan@example.com>\n',
    '< inside the name': 'fix: a\n\nSigned-off-by: Iv<an <ivan@example.com>\n',
    '> inside the name': 'fix: a\n\nSigned-off-by: Iv>an <ivan@example.com>\n',
    'a valid line and a broken one side by side': `fix: a\n\n${SIGN}\nSigned-off-by: X <>\n`,
    'an example in the body, more text after it': `fix: a\n\nExample:\n\n${SIGN}\n\nMore text follows.\n`,
    'an indented example': `fix: a\n\n    ${SIGN}\n\nMore text.\n`,
    'a paragraph with prose and the line': `fix: a\n\nExample of a line:\n${SIGN}\n`,
    'a paragraph after the trailer block': `fix: a\n\n${SIGN}\n\nAnd a closing remark.\n`,
    'the line instead of the subject': `${SIGN}\n`,
    'the line right under the subject, no blank line': `fix: a\n${SIGN}\n`,
    'only other trailers': 'fix: a\n\nCo-authored-by: Anna B <anna@example.com>\n',
    'only a subject': 'fix: a\n',
    'a lower-case key': 'fix: a\n\nsigned-off-by: Ivan <ivan@example.com>\n',
    'another case of the key': 'fix: a\n\nSigned-Off-By: Ivan <ivan@example.com>\n',
    'CR inside the address': 'fix: a\n\nSigned-off-by: Ivan <iv\ran@example.com>\n',
    'CR inside the domain, CRLF line ends': 'fix: a\r\n\r\nSigned-off-by: Ivan <ivan@exam\rple.com>\r\n',
    'CR inside the name, CRLF line ends': 'fix: a\r\n\r\nSigned-off-by: Iv\ran <ivan@example.com>\r\n',
    'CR between the name and the address': 'fix: a\r\n\r\nSigned-off-by: Ivan\r<ivan@example.com>\r\n',
    'a long message, the line broken': `fix: a\n\n${BODY}\nSigned-off-by: Ivan <>\n`,
    'a long message, no line': `fix: a\n\n${BODY}`,
    'a trailer without a value': `fix: a\n\nKey:\n${SIGN}\n`,
    'a trailer key that starts with a digit': `fix: a\n\n1Key: value\n${SIGN}\n`,
    'a non-ASCII trailer key': `fix: a\n\nКлюч: значение\n${SIGN}\n`,
    'a broken cherry-pick line': `fix: a\n\nbody\n\n(cherry picked from commit XYZ)\n${SIGN}\n`,
    'an empty message': '',
    'only line feeds': '\n\n\n',
    'only spaces': '   \n',
  };
  for (const [name, message] of Object.entries(refused)) assert.equal(hasSignoff(message), false, name);
});

// White space of the rule is the one of `[[:space:]]` in a UTF-8 locale of GNU/Linux (glibc): the ASCII white space and the Unicode separators (categories Zs, Zl, Zp) that are not no-break.
const UNICODE_SPACES: Readonly<Record<string, string>> = {
  'U+1680 ogham space mark': '\u1680', 'U+2000 en quad': '\u2000', 'U+2001 em quad': '\u2001', 'U+2002 en space': '\u2002', 'U+2003 em space': '\u2003', 'U+2004': '\u2004', 'U+2005': '\u2005',
  'U+2006': '\u2006', 'U+2008 punctuation space': '\u2008', 'U+2009 thin space': '\u2009', 'U+200A hair space': '\u200a', 'U+2028 line separator': '\u2028', 'U+2029 paragraph separator': '\u2029',
  'U+205F medium mathematical space': '\u205f', 'U+3000 ideographic space': '\u3000',
};
// Characters that look like spaces but are not white space there: the no-break spaces, the zero-width and format characters, the next line, the emoji (outside the BMP) and a byte-order mark.
const NOT_SPACES: Readonly<Record<string, string>> = {
  'U+00A0 no-break space': '\u00a0', 'U+2007 figure space': '\u2007', 'U+202F narrow no-break space': '\u202f', 'U+0085 next line': '\u0085', 'U+180E mongolian vowel separator': '\u180e',
  'U+200B zero width space': '\u200b', 'U+2060 word joiner': '\u2060', 'U+FEFF byte order mark': '\ufeff', 'U+FFFD replacement character (an invalid byte)': '\ufffd', 'U+1F600 emoji': '\u{1F600}',
};

test('check-dco: Unicode separators are white space, no-break spaces and format characters are not (the rule of a UTF-8 locale; no repository needed)', () => {
  for (const [name, space] of Object.entries(UNICODE_SPACES)) {
    // a space inside the address, first or last in the name, is a broken sign-off; as a separator before `<` it is not a space of the pattern either
    assert.equal(hasSignoff(`fix: a\n\nSigned-off-by: Ivan <iv${space}an@example.com>\n`), false, `${name}: inside the address`);
    assert.equal(hasSignoff(`fix: a\n\nSigned-off-by: Ivan${space} <ivan@example.com>\n`), false, `${name}: last in the name`);
    assert.equal(hasSignoff(`fix: a\n\nSigned-off-by: ${space}Ivan <ivan@example.com>\n`), false, `${name}: first in the name`);
    assert.equal(hasSignoff(`fix: a\n\nSigned-off-by: Ivan${space}<ivan@example.com>\n`), false, `${name}: instead of the space before the address`);
    assert.equal(hasSignoff(`fix: a\n\nSigned-off-by:${space}Ivan <ivan@example.com>\n`), false, `${name}: instead of the space after the colon`);
    // inside the name it is a character of the name; after the address it is trailing white space and is cut off
    assert.equal(hasSignoff(`fix: a\n\nSigned-off-by: Ivan${space}Petrov <ivan@example.com>\n`), true, `${name}: inside the name`);
    assert.equal(hasSignoff(`fix: a\n\n${SIGN}${space}\n`), true, `${name}: after the address`);
    assert.equal(hasSignoff(`fix: a\n\n${SIGN} ${space}and more\n`), false, `${name}: text after the address`);
    // as a line of its own it is a blank line (it separates the subject from the trailer block); as an indent it makes a continuation; after the colon of a trailer it separates the value
    assert.equal(hasSignoff(`fix: a\n${space}\n${SIGN}\n`), true, `${name}: a line of its own is blank`);
    assert.equal(hasSignoff(`fix: a\n\nCo-authored-by: Anna\n${space}continued\n${SIGN}\n`), true, `${name}: indent of a continuation`);
    assert.equal(hasSignoff(`fix: a\n\nCo-authored-by:${space}Anna <anna@example.com>\n${SIGN}\n`), true, `${name}: separator inside a trailer`);
    assert.equal(hasSignoff(`fix: a\n\nCo-authored-by: Anna${space}\n${SIGN}\n`), true, `${name}: trailing white space of another trailer is cut off`);
  }
  for (const [name, character] of Object.entries(NOT_SPACES)) {
    assert.equal(hasSignoff(`fix: a\n\nSigned-off-by: Ivan <iv${character}an@example.com>\n`), true, `${name}: inside the address`);
    assert.equal(hasSignoff(`fix: a\n\nSigned-off-by: Ivan${character} <ivan@example.com>\n`), true, `${name}: last in the name`);
    assert.equal(hasSignoff(`fix: a\n\nSigned-off-by: ${character}Ivan <ivan@example.com>\n`), true, `${name}: first in the name`);
    assert.equal(hasSignoff(`fix: a\n\n${SIGN}${character}\n`), false, `${name}: after the address (not trailing white space)`);
    assert.equal(hasSignoff(`fix: a\n${character}\n${SIGN}\n`), false, `${name}: a line of its own is not blank, the subject and the line stay one paragraph`);
    assert.equal(hasSignoff(`fix: a\n\nCo-authored-by: Anna\n${character}continued\n${SIGN}\n`), false, `${name}: an indent is not a continuation`);
    assert.equal(hasSignoff(`fix: a\n\nCo-authored-by:${character}Anna <anna@example.com>\n${SIGN}\n`), false, `${name}: not a separator inside a trailer`);
  }
});

test('check-dco: a signed and an unsigned commit, a merge, an unknown base (scripts/check-dco.ts on a synthetic repository)', async (t) => {
  const box = await sandbox('pn3-dco-');
  if (box === null) return skipWithReason(t, 'git is not available (git init failed); the behaviour of scripts/check-dco.ts was not checked');
  const { dir, git, dco } = box;
  try {
    assert.equal(git('commit', '--allow-empty', '-s', '-m', 'chore: base').status, 0);
    const probe = dco('HEAD', 'HEAD');
    assert.equal(probe.status, 0, probe.stdout + probe.stderr);
    assert.match(probe.stdout, PASS);
    git('branch', 'base');
    // A signed commit passes.
    assert.equal(git('commit', '--allow-empty', '-s', '-m', 'fix: signed').status, 0);
    const signed = dco('base', 'HEAD');
    assert.equal(signed.status, 0, signed.stdout + signed.stderr);
    assert.equal(signed.stdout, 'DCO: all commits are signed off\n');
    assert.equal(signed.stderr, '');
    // An unsigned commit fails and is named; a following signed commit does not hide it. The report goes to the standard output, in the order of the commits (newest first).
    assert.equal(git('commit', '--allow-empty', '-m', 'fix: unsigned one').status, 0);
    assert.equal(git('commit', '--allow-empty', '-s', '-m', 'fix: signed again').status, 0);
    const unsigned = dco('base', 'HEAD');
    assert.equal(unsigned.status, 1, unsigned.stdout + unsigned.stderr);
    assert.match(unsigned.stdout, /^missing or invalid Signed-off-by: [0-9a-f]+ fix: unsigned one\nSign off commits with: git commit -s --amend {2}\(or git rebase --signoff base\); the line 'Signed-off-by: Name <address>' must close the message\n$/);
    assert.doesNotMatch(unsigned.stdout, /signed again/);
    assert.equal(unsigned.stderr, '');
    // A line that merely mentions the words, or has no address, is not a sign-off.
    assert.equal(git('checkout', '--quiet', '-b', 'fakes', 'base').status, 0);
    assert.equal(git('commit', '--allow-empty', '-m', 'fix: x\n\nSigned-off-by: nobody').status, 0);
    assert.equal(dco('base', 'HEAD').status, 1, 'a line without an address is not a sign-off');
    assert.equal(git('commit', '--allow-empty', '-m', 'fix: y\n\nsee Signed-off-by: A <a@example.com> above').status, 0);
    assert.equal(dco('base', 'HEAD').status, 1);
    // An unsigned merge commit is skipped; the commits it brings are checked.
    assert.equal(git('checkout', '--quiet', '-b', 'merging', 'base').status, 0);
    assert.equal(git('commit', '--allow-empty', '-s', '-m', 'fix: side').status, 0);
    assert.equal(git('checkout', '--quiet', '-b', 'trunk', 'base').status, 0);
    assert.equal(git('commit', '--allow-empty', '-s', '-m', 'fix: trunk').status, 0);
    assert.equal(git('merge', '--no-ff', '--no-edit', '-m', 'Merge side', 'merging').status, 0);
    const merged = dco('base', 'HEAD');
    assert.equal(merged.status, 0, merged.stdout + merged.stderr);
    // ...and an unsigned commit brought by a merge is found although the merge commit itself is skipped.
    assert.equal(git('checkout', '--quiet', '-b', 'unsigned-side', 'base').status, 0);
    assert.equal(git('commit', '--allow-empty', '-m', 'fix: unsigned side').status, 0);
    assert.equal(git('checkout', '--quiet', '-b', 'trunk2', 'trunk').status, 0);
    assert.equal(git('merge', '--no-ff', '--no-edit', '-m', 'Merge unsigned side', 'unsigned-side').status, 0);
    const brought = dco('base', 'HEAD');
    assert.equal(brought.status, 1, brought.stdout + brought.stderr);
    assert.match(brought.stdout, /missing or invalid Signed-off-by: [0-9a-f]+ fix: unsigned side\n/);
    assert.doesNotMatch(brought.stdout, /Merge unsigned side/);
    // A range that cannot be resolved is a failure, never a pass: unknown base, unknown head, empty argument, an option, an object that is not a commit.
    for (const args of [['origin/missing', 'HEAD'], ['base', 'nothing-here'], ['', 'HEAD'], ['--all', 'HEAD'], ['base', 'HEAD:']]) {
      const result = dco(...args);
      assert.notEqual(result.status, 0, args.join(' '));
      assert.doesNotMatch(result.stdout, PASS);
    }
    assert.equal(dco('base', 'trunk').status, 0, 'a repeated run gives the same result');
  } finally { removeTempDir(dir); }
});

test('check-dco: the sign-off line in every form, on single commits; the exit codes 0, 1 and 2; the default arguments', async (t) => {
  const box = await sandbox('pn3-dco-form-');
  if (box === null) return skipWithReason(t, 'git is not available (git init failed); the forms of the sign-off line were not checked');
  const { dir, git, dco, commit } = box;
  try {
    commit(`chore: base\n\n${SIGN}\n`);
    git('branch', 'base');
    /** One commit with exactly this message on top of `base`, then the check of that single commit. */
    const check = (message: string | Buffer): SpawnSyncReturns<string> => {
      assert.equal(git('checkout', '--quiet', '-B', 'case', 'base').status, 0);
      commit(message);
      return dco('base', 'HEAD');
    };
    const good: Record<string, string> = {
      'one word in the name': `fix: a\n\n${SIGN}\n`,
      'several words in the name': 'fix: a\n\nBody.\n\nSigned-off-by: Ivan Ivanovich Petrov <ivan.petrov+tag@mail.example.com>\n',
      'GitHub no-reply address': 'fix: a\n\nSigned-off-by: Ivan <123456+name@users.noreply.github.com>\n',
      'Cyrillic in the name': 'fix: a\n\nSigned-off-by: Иван Петров <ivan@example.com>\n',
      'other trailers beside it': `fix: a\n\nBody.\n\nCo-authored-by: Anna B <anna@example.com>\n${SIGN}\nReviewed-by: Petr <petr@example.com>\n`,
      'two sign-offs': `fix: a\n\n${SIGN}\nSigned-off-by: Anna B <anna@example.com>\n`,
      'a cherry-pick line': `fix: a\n\nbody\n\n(cherry picked from commit 0123456789abcdef0123456789abcdef01234567)\n${SIGN}\n`,
      'a continuation of a trailer line': `fix: a\n\nCo-authored-by: Anna\n  continued <anna@example.com>\n${SIGN}\n`,
      'spaces and blank lines at the end': `fix: a\n\n${SIGN}   \n\n\n`,
      CRLF: `fix: a\r\n\r\nbody\r\n\r\n${SIGN}\r\n`,
      'CRLF and other trailers': `fix: a\r\n\r\nCo-authored-by: Anna B <anna@example.com>\r\n${SIGN}\r\n`,
      'a long message (about 300 KB)': `fix: a\n\n${BODY}\n${SIGN}\n`,
      'a long message and CRLF': `fix: a\r\n\r\n${BODY.replaceAll('\n', '\r\n')}\r\n${SIGN}\r\n`,
      'a subject with characters that echo or printf would read': 'fix: -n \\n %s 100% \\c literal\n\n' + SIGN + '\n',
    };
    for (const [name, message] of Object.entries(good)) {
      const result = check(message);
      assert.equal(result.status, 0, `${name}: ${result.stdout}${result.stderr}`);
    }
    const bad: Record<string, string> = {
      'empty name and address': 'fix: a\n\nSigned-off-by:   < >\n',
      'empty address': 'fix: a\n\nSigned-off-by: Ivan <>\n',
      'no name': 'fix: a\n\nSigned-off-by: <ivan@example.com>\n',
      'a space in the address': 'fix: a\n\nSigned-off-by: Ivan <iv an@example.com>\n',
      'a space after @': 'fix: a\n\nSigned-off-by: Ivan <ivan@ example.com>\n',
      'no domain': 'fix: a\n\nSigned-off-by: Ivan <ivan>\n',
      'two @': 'fix: a\n\nSigned-off-by: Ivan <a@b@example.com>\n',
      'no angle brackets': 'fix: a\n\nSigned-off-by: Ivan ivan@example.com\n',
      'text after the address': `fix: a\n\n${SIGN} and more\n`,
      'no space after the colon': 'fix: a\n\nSigned-off-by:Ivan <ivan@example.com>\n',
      'a name of white space': 'fix: a\n\nSigned-off-by: \t <ivan@example.com>\n',
      'a valid line and a broken one side by side': `fix: a\n\n${SIGN}\nSigned-off-by: X <>\n`,
      'an example in the body, more text after it': `fix: a\n\nExample:\n\n${SIGN}\n\nMore text follows.\n`,
      'an example with an indent in the body': `fix: a\n\n    ${SIGN}\n\nMore text.\n`,
      'a paragraph with prose and the line': `fix: a\n\nExample of a line:\n${SIGN}\n`,
      'a paragraph after the trailer block': `fix: a\n\n${SIGN}\n\nAnd a closing remark.\n`,
      'the line instead of the subject': `${SIGN}\n`,
      'the line right under the subject, no blank line': `fix: a\n${SIGN}\n`,
      'only other trailers': 'fix: a\n\nCo-authored-by: Anna B <anna@example.com>\n',
      'only a subject': 'fix: a\n',
      'a lower-case key': 'fix: a\n\nsigned-off-by: Ivan <ivan@example.com>\n',
      'CR inside the address': 'fix: a\n\nSigned-off-by: Ivan <iv\ran@example.com>\n',
      'CR inside the domain, CRLF line ends': 'fix: a\r\n\r\nSigned-off-by: Ivan <ivan@exam\rple.com>\r\n',
      'CR inside the name, CRLF line ends': 'fix: a\r\n\r\nSigned-off-by: Iv\ran <ivan@example.com>\r\n',
      'CR between the name and the address': 'fix: a\r\n\r\nSigned-off-by: Ivan\r<ivan@example.com>\r\n',
      'a long message, the line broken': `fix: a\n\n${BODY}\nSigned-off-by: Ivan <>\n`,
      'a long message, no line': `fix: a\n\n${BODY}`,
    };
    for (const [name, message] of Object.entries(bad)) {
      const result = check(message);
      assert.equal(result.status, 1, `${name}: ${result.stdout}${result.stderr}`);
      assert.match(result.stdout, /missing or invalid Signed-off-by: [0-9a-f]+ /, name);
    }
    // A message is not required to be valid UTF-8: a name that is not valid UTF-8 is still a name, and a subject that is not valid UTF-8 is still named.
    assert.equal(check(Buffer.concat([Buffer.from('fix: a\n\nSigned-off-by: Iv'), Buffer.from([0xff, 0xfe]), Buffer.from('an <ivan@example.com>\n')])).status, 0);
    assert.equal(check(Buffer.concat([Buffer.from('fix: bad subject '), Buffer.from([0xff, 0xfe]), Buffer.from('\n')])).status, 1);
    // The same rule on the whole path (git, the script, the bytes of the message): Unicode separators are white space, no-break spaces and invalid bytes are not.
    const withBytes = (before: string, bytes: readonly number[], after: string): Buffer => Buffer.concat([Buffer.from(before), Buffer.from(bytes), Buffer.from(after)]);
    for (const [name, space] of [['U+2003 em space', '\u2003'], ['U+3000 ideographic space', '\u3000'], ['U+1680 ogham space mark', '\u1680'], ['U+2028 line separator', '\u2028']] as const) {
      assert.equal(check(`fix: a\n\nSigned-off-by: Ivan <iv${space}an@example.com>\n`).status, 1, `${name}: inside the address`);
      assert.equal(check(`fix: a\n\nSigned-off-by: ${space}Ivan <ivan@example.com>\n`).status, 1, `${name}: first in the name`);
      assert.equal(check(`fix: a\n\nSigned-off-by: Ivan${space} <ivan@example.com>\n`).status, 1, `${name}: last in the name`);
      assert.equal(check(`fix: a\n\n${SIGN}${space}\n`).status, 0, `${name}: after the address (trailing white space)`);
      assert.equal(check(`fix: a\n${space}\n${SIGN}\n`).status, 0, `${name}: a line of its own is a blank line`);
    }
    for (const [name, character] of [['U+00A0 no-break space', '\u00a0'], ['U+2007 figure space', '\u2007'], ['U+202F narrow no-break space', '\u202f'], ['U+200B zero width space', '\u200b']] as const) {
      assert.equal(check(`fix: a\n\nSigned-off-by: Ivan <iv${character}an@example.com>\n`).status, 0, `${name}: inside the address`);
      assert.equal(check(`fix: a\n\nSigned-off-by: Ivan${character} <ivan@example.com>\n`).status, 0, `${name}: last in the name`);
      assert.equal(check(`fix: a\n${character}\n${SIGN}\n`).status, 1, `${name}: a line of its own is not a blank line`);
    }
    assert.equal(check(withBytes('fix: a\n\nSigned-off-by: Ivan <iv', [0xff, 0xa0], 'an@example.com>\n')).status, 0, 'invalid UTF-8 bytes in the address are characters, not white space');
    assert.equal(check(withBytes('fix: a\n\nSigned-off-by: Ivan <iv', [0xc2], ' an@example.com>\n')).status, 1, 'a truncated sequence does not hide the space that follows it');
    // An argument that is not passed takes the default; an argument passed empty is an error (code 2), never a default and never a pass.
    assert.equal(check(`fix: a\n\n${SIGN}\n`).status, 0);
    assert.equal(dco('base').status, 0, 'the head is HEAD by default');
    for (const args of [['', 'HEAD'], ['base', ''], [''], ['', ''], [], ['base', 'HEAD', 'extra'], ['--all', 'HEAD'], ['-x'], ['origin/missing', 'HEAD']]) {
      const result = dco(...args);
      assert.equal(result.status, 2, `${JSON.stringify(args)}: ${result.stdout}${result.stderr}`);
      assert.doesNotMatch(result.stdout, PASS);
      assert.notEqual(result.stderr.trim(), '', `${JSON.stringify(args)}: the reason is named`);
    }
    // The reasons are on the error output and name the reference; the usage line shows the new way to call the script.
    assert.equal(dco('', 'HEAD').stderr, 'DCO: an empty reference was passed; give a branch, tag or commit\n');
    assert.equal(dco('--all', 'HEAD').stderr, "DCO: '--all' looks like an option, not a reference\n");
    assert.equal(dco('base', 'HEAD', 'extra').stderr, 'usage: node scripts/check-dco.ts [BASE [HEAD]]\n');
    assert.equal(dco('origin/missing', 'HEAD').stderr, "DCO: cannot resolve the commit 'origin/missing'; fetch the base branch with its history (fetch-depth: 0)\n");
    assert.equal(dco('origin/missing', 'HEAD').stdout, '');
  } finally { removeTempDir(dir); }
});

test('check-dco: the references of the CI step: `origin/<base branch>` as a remote-tracking branch, the default base, a tag with the same short name', async (t) => {
  const box = await sandbox('pn3-dco-ci-');
  if (box === null) return skipWithReason(t, 'git is not available (git init failed); the references of the CI step were not checked');
  const { dir, git, dco, commit } = box;
  try {
    commit(`chore: base\n\n${SIGN}\n`);
    assert.equal(git('update-ref', 'refs/remotes/origin/main', 'HEAD').status, 0);
    git('branch', 'base');
    commit('fix: unsigned\n');
    commit(`fix: signed\n\n${SIGN}\n`);
    const head = git('rev-parse', 'HEAD').stdout.trim();
    // No arguments: origin/main and HEAD; the same as the CI step with BASE_REF=main and the commit id of the merge ref.
    const byDefault = dco();
    assert.equal(byDefault.status, 1, byDefault.stdout + byDefault.stderr);
    assert.match(byDefault.stdout, /fix: unsigned\n/);
    assert.match(byDefault.stdout, /--signoff origin\/main\)/);
    const ci = dco('origin/main', head);
    assert.equal(ci.status, 1, ci.stdout + ci.stderr);
    assert.equal(ci.stdout, byDefault.stdout);
    // A range of the signed commit only passes; an empty range (the head is the base) passes.
    assert.equal(dco('HEAD~1', 'HEAD').status, 0);
    assert.equal(dco('HEAD', 'HEAD').status, 0);
    // A tag named like the short remote-tracking name wins over it for git; the script follows git and does not hide the choice: the unsigned commit is outside the range of the tag.
    assert.equal(git('tag', 'origin/main', 'HEAD~1').status, 0);
    const shadowed = dco('origin/main', 'HEAD');
    assert.equal(shadowed.status, 0, 'the tag `origin/main` points at the signed commit, the range holds only the signed head');
    assert.equal(dco('refs/remotes/origin/main', 'HEAD').status, 1, 'the full reference is not shadowed');
    // Another directory that is not a repository: the range cannot be used.
    const plain = mkdirInside(dir, 'plain');
    writeInside(dir, 'plain/x.txt', 'x');
    const outside = spawnSync(process.execPath, [script, 'base', 'HEAD'], { cwd: plain, encoding: 'utf8', env: { ...process.env, GIT_CEILING_DIRECTORIES: dir } });
    assert.equal(outside.status, 2, outside.stdout + outside.stderr);
    assert.doesNotMatch(outside.stdout, PASS);
  } finally { removeTempDir(dir); }
});
