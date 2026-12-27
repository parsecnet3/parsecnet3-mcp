// scripts/check-backlog-ratchet.ts: the list of a pull request must be a subset of the list of its target branch. Every case builds a small git repository in a temporary folder of its own
// (the real repository is only read as the place of the script); the commits are made with the identity from the environment and without signing.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { makeTempDir, removeTempDir, writeInside } from './helpers/temp-tree.ts';

const SCRIPT = fileURLToPath(new URL('../scripts/check-backlog-ratchet.ts', import.meta.url));
const LIST = 'typing-backlog.txt';
const SNAPSHOT = 'typing-backlog.initial.txt';
const IDENTITY = { GIT_AUTHOR_NAME: 'Test Author', GIT_AUTHOR_EMAIL: 'author@example.test', GIT_COMMITTER_NAME: 'Test Author', GIT_COMMITTER_EMAIL: 'author@example.test' };
const GIT_FLAGS = ['-c', 'commit.gpgsign=false', '-c', 'core.autocrlf=false', '-c', 'init.defaultBranch=main'];

type Files = Readonly<Record<string, string | null>>;

function git(repository: string, args: readonly string[]): string {
  const run = spawnSync('git', [...GIT_FLAGS, ...args], { cwd: repository, encoding: 'utf8', env: { ...process.env, ...IDENTITY } });
  assert.equal(run.status, 0, `git ${args.join(' ')}: ${run.stderr}`);
  return run.stdout.trim();
}

/** Writes the files (`null` removes one) and commits them. */
function commit(repository: string, files: Files, message: string): string {
  for (const [path, text] of Object.entries(files)) {
    if (text === null) git(repository, ['rm', '--quiet', '--ignore-unmatch', '--', path]);
    else writeInside(repository, path, text);
  }
  git(repository, ['add', '-A']);
  git(repository, ['commit', '--quiet', '--allow-empty', '-m', message]);
  return git(repository, ['rev-parse', 'HEAD']);
}

const list = (...entries: readonly string[]): string => `${entries.map((entry) => `src/${entry}.ts`).join('\n')}\n`;

/** A repository whose branch `main` holds `base` and whose branch `feature` (checked out) holds `head`; `origin/main` points at `main`, as after a fetch. */
function withRepository(base: Files, head: Files, run: (repository: string) => void): void {
  const repository = makeTempDir('pn3-ratchet-');
  try {
    git(repository, ['init', '--quiet']);
    commit(repository, { 'README.md': 'x\n', ...base }, 'base');
    git(repository, ['update-ref', 'refs/remotes/origin/main', 'refs/heads/main']);
    git(repository, ['checkout', '--quiet', '-b', 'feature']);
    commit(repository, head, 'head');
    run(repository);
  } finally { removeTempDir(repository); }
}

function ratchet(repository: string, ...args: readonly string[]): { readonly code: number | null; readonly stdout: string; readonly stderr: string } {
  const run = spawnSync(process.execPath, [SCRIPT, ...args], { cwd: repository, encoding: 'utf8', env: { ...process.env, ...IDENTITY } });
  return { code: run.status, stdout: run.stdout, stderr: run.stderr };
}

test('a head list that is smaller than the list of the base, or the same, is allowed', () => {
  withRepository({ [LIST]: list('a', 'b', 'c') }, { [LIST]: list('a', 'b') }, (repository) => {
    const result = ratchet(repository, 'main', 'HEAD');
    assert.equal(result.code, 0, result.stderr);
    assert.match(result.stdout, /2 entries of HEAD, all in the list of main \(3\)/);
  });
  withRepository({ [LIST]: list('a', 'b', 'c') }, { [LIST]: list('a', 'b', 'c'), 'src/other.txt': 'x\n' }, (repository) => assert.equal(ratchet(repository, 'main', 'HEAD').code, 0));
});

test('a head list with a new entry is refused and the entry is named', () => {
  withRepository({ [LIST]: list('a', 'b', 'c') }, { [LIST]: list('a', 'b', 'd') }, (repository) => {
    const result = ratchet(repository, 'main', 'HEAD');
    assert.equal(result.code, 1);
    assert.ok(result.stderr.includes('src/d.ts is not in the list of main'), result.stderr);
    assert.doesNotMatch(result.stderr, /src\/[abc]\.ts/);
  });
});

test('an entry that the target branch removed earlier cannot be put back', () => {
  withRepository({ [LIST]: list('a', 'c') }, { [LIST]: list('a', 'b', 'c') }, (repository) => {
    const result = ratchet(repository, 'origin/main', 'HEAD');
    assert.equal(result.code, 1);
    assert.ok(result.stderr.includes('src/b.ts is not in the list of origin/main'), result.stderr);
    assert.doesNotMatch(result.stderr, /src\/[ac]\.ts/);
  });
});

test('the defaults are origin/main and HEAD, and a full commit id is a reference as well', () => {
  withRepository({ [LIST]: list('a', 'c') }, { [LIST]: list('a', 'b', 'c') }, (repository) => {
    assert.equal(ratchet(repository).code, 1);
    const sha = git(repository, ['rev-parse', 'HEAD']);
    assert.equal(ratchet(repository, 'origin/main', sha).code, 1);
    assert.equal(ratchet(repository, 'origin/main', 'origin/main').code, 0, 'the base against itself');
  });
});

test('an empty, option-like or unknown reference, a missing commit and too many arguments are errors of the check itself (exit 2), never a pass', () => {
  withRepository({ [LIST]: list('a') }, { [LIST]: list('a') }, (repository) => {
    for (const args of [[''], ['main', ''], ['--version'], ['-h', 'HEAD'], ['main', '--help'], ['no-such-branch'], ['main', 'no-such-branch'], ['main:typing-backlog.txt'], ['main', 'HEAD', 'extra']]) {
      const result = ratchet(repository, ...args);
      assert.equal(result.code, 2, `${JSON.stringify(args)}: ${result.stderr}`);
      assert.equal(result.stdout, '');
      assert.match(result.stderr, /^backlog ratchet: /);
    }
  });
});

test('outside a repository the check cannot run (exit 2)', () => {
  const folder = makeTempDir('pn3-ratchet-');
  try {
    const run = spawnSync(process.execPath, [SCRIPT, 'main', 'HEAD'], { cwd: folder, encoding: 'utf8', env: { ...process.env, ...IDENTITY, GIT_CEILING_DIRECTORIES: join(folder, '..') } });
    assert.equal(run.status, 2, run.stderr);
  } finally { removeTempDir(folder); }
});

test('line endings and spaces do not matter, and a new entry of a CRLF list is named without the carriage return', () => {
  withRepository({ [LIST]: 'src/a.ts\r\nsrc/b.ts\r\n' }, { [LIST]: '  src/a.ts \r\n\r\n\tsrc/b.ts\r\n' }, (repository) => assert.equal(ratchet(repository, 'main', 'HEAD').code, 0));
  withRepository({ [LIST]: 'src/a.ts\r\nsrc/b.ts\r\n' }, { [LIST]: 'src/a.ts\r\nsrc/b.ts\r\nsrc/d.ts\r\n' }, (repository) => {
    const result = ratchet(repository, 'main', 'HEAD');
    assert.equal(result.code, 1);
    assert.ok(result.stderr.includes('src/d.ts is not in'), result.stderr);
    assert.doesNotMatch(result.stderr, /\r/);
  });
});

test('a base without the typing backlog (the branch before the driver): the head list is compared with the head snapshot', () => {
  const snapshot = list('a', 'b', 'c');
  withRepository({}, { [LIST]: list('a', 'b', 'c'), [SNAPSHOT]: snapshot }, (repository) => {
    const result = ratchet(repository, 'origin/main', 'HEAD');
    assert.equal(result.code, 0, result.stderr);
    assert.match(result.stdout, /typing-backlog\.initial\.txt of HEAD \(origin\/main has no typing backlog yet\)/);
  });
  withRepository({}, { [LIST]: list('a', 'b'), [SNAPSHOT]: snapshot }, (repository) => assert.equal(ratchet(repository, 'origin/main', 'HEAD').code, 0));
  withRepository({}, { [LIST]: list('a', 'd'), [SNAPSHOT]: snapshot }, (repository) => {
    const result = ratchet(repository, 'origin/main', 'HEAD');
    assert.equal(result.code, 1);
    assert.ok(result.stderr.includes('src/d.ts is not in typing-backlog.initial.txt of HEAD'), result.stderr);
  });
});

test('a base without a list is accepted only when it has no snapshot either, and a head list needs a snapshot to be compared with', () => {
  withRepository({ [SNAPSHOT]: list('a') }, { [LIST]: list('a') }, (repository) => {
    const result = ratchet(repository, 'main', 'HEAD');
    assert.equal(result.code, 2);
    assert.match(result.stderr, /has typing-backlog\.initial\.txt but no typing-backlog\.txt/);
  });
  withRepository({}, { [LIST]: list('a') }, (repository) => {
    const result = ratchet(repository, 'main', 'HEAD');
    assert.equal(result.code, 2);
    assert.match(result.stderr, /has typing-backlog\.txt but no typing-backlog\.initial\.txt/);
  });
  withRepository({}, { 'src/other.txt': 'x\n' }, (repository) => assert.equal(ratchet(repository, 'main', 'HEAD').code, 0, 'no backlog on either side'));
});

test('a head without the list is the finished state: nothing can be put back, so it passes', () => {
  withRepository({ [LIST]: list('a', 'b'), [SNAPSHOT]: list('a', 'b') }, { [LIST]: null, [SNAPSHOT]: null }, (repository) => {
    const result = ratchet(repository, 'main', 'HEAD');
    assert.equal(result.code, 0, result.stderr);
    assert.match(result.stdout, /0 entries of HEAD/);
  });
});

test('a chain of two changes: the second cannot put back the entry that the first removed', () => {
  withRepository({ [LIST]: list('a', 'b', 'c') }, { [LIST]: list('a', 'c') }, (repository) => {
    assert.equal(ratchet(repository, 'main', 'HEAD').code, 0, 'the first change removes b');
    git(repository, ['checkout', '--quiet', 'main']);
    git(repository, ['merge', '--quiet', '--ff-only', 'feature']);
    git(repository, ['update-ref', 'refs/remotes/origin/main', 'refs/heads/main']);
    git(repository, ['checkout', '--quiet', '-b', 'second']);
    commit(repository, { [LIST]: list('a', 'b', 'c') }, 'put b back');
    const result = ratchet(repository, 'origin/main', 'HEAD');
    assert.equal(result.code, 1);
    assert.ok(result.stderr.includes('src/b.ts is not in'), result.stderr);
  });
});
