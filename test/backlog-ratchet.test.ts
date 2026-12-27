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
const RATCHET = 'scripts/check-backlog-ratchet.ts';
/** The base as CI passes it: a full remote-tracking reference. */
const BASE = 'refs/remotes/origin/main';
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

/** A repository whose branch `main` holds `base` and whose branch `feature` (checked out) holds `head`; `refs/remotes/origin/main` points at `main`, as after a fetch. */
function withRepository(base: Files, head: Files, run: (repository: string) => void): void {
  const repository = makeTempDir('pn3-ratchet-');
  try {
    git(repository, ['init', '--quiet']);
    commit(repository, { 'README.md': 'x\n', ...base }, 'base');
    git(repository, ['update-ref', BASE, 'refs/heads/main']);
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
    const result = ratchet(repository, BASE, 'HEAD');
    assert.equal(result.code, 0, result.stderr);
    assert.match(result.stdout, /2 entries of HEAD, all in the list of refs\/remotes\/origin\/main \(3\)/);
  });
  withRepository({ [LIST]: list('a', 'b', 'c') }, { [LIST]: list('a', 'b', 'c'), 'src/other.txt': 'x\n' }, (repository) => assert.equal(ratchet(repository, BASE, 'HEAD').code, 0));
});

test('a head list with a new entry is refused and the entry is named', () => {
  withRepository({ [LIST]: list('a', 'b', 'c') }, { [LIST]: list('a', 'b', 'd') }, (repository) => {
    const result = ratchet(repository, BASE, 'HEAD');
    assert.equal(result.code, 1);
    assert.ok(result.stderr.includes('src/d.ts is not in the list of refs/remotes/origin/main'), result.stderr);
    assert.doesNotMatch(result.stderr, /src\/[abc]\.ts/);
  });
});

test('an entry that the target branch removed earlier cannot be put back', () => {
  withRepository({ [LIST]: list('a', 'c') }, { [LIST]: list('a', 'b', 'c') }, (repository) => {
    const result = ratchet(repository, BASE, 'HEAD');
    assert.equal(result.code, 1);
    assert.ok(result.stderr.includes('src/b.ts is not in the list of refs/remotes/origin/main'), result.stderr);
    assert.doesNotMatch(result.stderr, /src\/[ac]\.ts/);
  });
});

test('the defaults are refs/remotes/origin/main and HEAD, and a full commit id is a reference as well', () => {
  withRepository({ [LIST]: list('a', 'c') }, { [LIST]: list('a', 'b', 'c') }, (repository) => {
    assert.equal(ratchet(repository).code, 1);
    const sha = git(repository, ['rev-parse', 'HEAD']);
    assert.equal(ratchet(repository, BASE, sha).code, 1);
    assert.equal(ratchet(repository, git(repository, ['rev-parse', 'main']), sha).code, 1, 'a full commit id as the base');
    assert.equal(ratchet(repository, BASE, BASE).code, 2, 'a remote-tracking reference is not accepted as the head');
    assert.equal(ratchet(repository, BASE, git(repository, ['rev-parse', BASE])).code, 0, 'the base against itself');
  });
});

test('only full references are accepted: short names, tags, branches, the revision syntax, an empty or option-like reference and too many arguments are exit 2, never a pass', () => {
  withRepository({ [LIST]: list('a') }, { [LIST]: list('a') }, (repository) => {
    const sha = git(repository, ['rev-parse', 'HEAD']);
    git(repository, ['tag', 'v1']);
    const refused: readonly (readonly string[])[] = [
      [''], [BASE, ''], ['--version'], ['-h', 'HEAD'], [BASE, '--help'], ['--end-of-options', 'HEAD'],
      ['main'], ['origin/main'], ['no-such-branch'], [BASE, 'main'], [BASE, 'feature'], [BASE, BASE.replace('remotes/', 'heads/')],
      ['refs/heads/main'], ['refs/tags/v1'], ['v1'], [`${BASE}~1`], [`${BASE}^`], [`${BASE}^{commit}`], [`${BASE}@{0}`], ['refs/remotes/origin/main..HEAD'], ['refs/remotes/origin/ma in'],
      [`${BASE}:${LIST}`], ['refs/remotes/origin/'], ['refs/remotes//origin'], ['refs/remotes/origin/.hidden'], ['refs/remotes/origin/main.lock'], ['refs/remotes/origin/no-such-branch'],
      [sha.slice(0, 12)], [sha.slice(0, 12), 'HEAD'], [BASE, sha.slice(0, 12)], [BASE, 'HEAD~1'], [BASE, `${sha}^`], [BASE, 'refs/heads/feature'], [BASE, 'v1'], [BASE, 'refs/tags/v1'],
      ['refs/remotes/origin/a*b'], ['refs/remotes/origin/a?b'], ['refs/remotes/origin/a[b'], ['refs/remotes/origin/a\\b'], ['refs/remotes/origin/a\tb'], ['refs/remotes/origin/a\u00a0b'],
      ['refs/remotes/origin/@{u}'], ['refs/remotes/origin/main\n'], ['refs/remotes/origin/-x'], [BASE, 'HEAD '], [BASE, ' HEAD'],
      [BASE, 'HEAD', 'extra'],
    ];
    for (const args of refused) {
      const result = ratchet(repository, ...args);
      assert.equal(result.code, 2, `${JSON.stringify(args)}: ${result.stderr}`);
      assert.equal(result.stdout, '');
      assert.match(result.stderr, /^backlog ratchet: /);
    }
  });
});

test('a tag named like the target branch does not change the base: `origin/main` is refused, and the full reference still names the branch', () => {
  const repository = makeTempDir('pn3-ratchet-');
  try {
    git(repository, ['init', '--quiet']);
    const old = commit(repository, { 'README.md': 'x\n', [LIST]: list('a', 'b', 'c') }, 'old list');
    git(repository, ['tag', 'origin/main', old]);
    commit(repository, { [LIST]: list('a', 'c') }, 'b was removed');
    git(repository, ['update-ref', BASE, 'refs/heads/main']);
    git(repository, ['checkout', '--quiet', '-b', 'feature']);
    const head = commit(repository, { [LIST]: list('a', 'b', 'c') }, 'b is put back');
    assert.equal(git(repository, ['rev-parse', 'origin/main']), old, 'the short name resolves to the tag, as in the finding');
    assert.equal(ratchet(repository, BASE, head).code, 1, 'the full reference names the branch: b is not in its list');
    assert.equal(ratchet(repository, BASE, 'HEAD').code, 1);
    assert.equal(ratchet(repository).code, 1, 'the default is the full reference as well');
    for (const args of [['origin/main', head], ['origin/main'], ['refs/tags/origin/main', head]]) {
      const result = ratchet(repository, ...args);
      assert.equal(result.code, 2, `${JSON.stringify(args)}: ${result.stderr}`);
    }
  } finally { removeTempDir(repository); }
});

test('a reference is looked up under its exact name only: a tag that holds the name of a missing remote-tracking reference is not that reference', () => {
  withRepository({ [LIST]: list('a', 'c') }, { [LIST]: list('a', 'b', 'c') }, (repository) => {
    const absent = 'refs/remotes/origin/absent';
    git(repository, ['tag', absent, 'feature']);
    assert.equal(git(repository, ['rev-parse', '--verify', `${absent}^{commit}`]), git(repository, ['rev-parse', 'feature']), 'the lookup rules of git do find the tag (refs/tags/refs/remotes/origin/absent)');
    const result = ratchet(repository, absent, 'HEAD');
    assert.equal(result.code, 2, result.stderr);
    assert.match(result.stderr, /does not exist/);
    assert.equal(ratchet(repository, 'refs/tags/refs/remotes/origin/absent', 'HEAD').code, 2, 'and the tag name itself is not a remote-tracking reference');
    assert.equal(ratchet(repository, BASE, 'HEAD').code, 1, 'the real reference is still read');
  });
});

test('a commit id must be the id of this repository and must resolve to itself: a tag or a branch named like an id is never taken for it', () => {
  withRepository({ [LIST]: list('a', 'c') }, { [LIST]: list('a', 'b', 'c') }, (repository) => {
    const head = git(repository, ['rev-parse', 'HEAD']);
    const base = git(repository, ['rev-parse', 'main']);
    const sixtyFour = 'f'.repeat(64);
    const fortyHex = 'e'.repeat(40);
    assert.equal(git(repository, ['rev-parse', '--show-object-format']), 'sha1', 'the synthetic repositories use SHA-1');
    // A 64-digit tag in a SHA-1 repository: the length is not the one of the hash, so no lookup is made at all.
    git(repository, ['tag', sixtyFour, 'main']);
    for (const args of [[sixtyFour, head], [BASE, sixtyFour]]) {
      const result = ratchet(repository, ...args);
      assert.equal(result.code, 2, `${JSON.stringify(args)}: ${result.stderr}`);
      assert.match(result.stderr, /not a full commit id of this repository/);
    }
    // A 40-digit id that is not an object of the repository, and a tag of that name: the id wins in git, and a commit that does not exist is refused.
    git(repository, ['tag', fortyHex, 'main']);
    const missing = ratchet(repository, BASE, fortyHex);
    assert.equal(missing.code, 2, missing.stderr);
    assert.match(missing.stderr, /is not the id of a commit/);
    // A tag that is named like the id of the HEAD commit but points to the base commit: git prefers the id, and so does the check (the head is the head, the list is the head list).
    git(repository, ['tag', head, 'main']);
    assert.equal(git(repository, ['rev-parse', '--verify', '--quiet', `${head}^{commit}`]), head, 'git prefers the id to the tag of that name');
    const same = ratchet(repository, BASE, head);
    assert.equal(same.code, 1, `the head list holds b: ${same.stderr}`);
    // The same tag as the base: the base is the commit of that id (the head commit, whose list holds b), not the commit that the tag points to.
    const asBase = ratchet(repository, head, head);
    assert.equal(asBase.code, 0, asBase.stderr);
    assert.match(asBase.stdout, /all in the list of [0-9a-f]{40} \(3\)/);
    assert.equal(ratchet(repository, base, head).code, 1, 'an ordinary full commit id');
  });
});

test('every reference name that git accepts is accepted when it exists: = + # and non-ASCII characters; a name that does not exist is still refused', () => {
  withRepository({ [LIST]: list('a', 'c') }, { [LIST]: list('a', 'b', 'c') }, (repository) => {
    for (const branch of ['release/rc=2', 'release/a+b', 'release/c#d', 'release/ветка', 'release/ünï', 'release/v1.2.3', 'release/a,b', 'release/a_b-c']) {
      const name = `refs/remotes/origin/${branch}`;
      assert.equal(spawnSync('git', ['check-ref-format', name]).status, 0, `${name}: git accepts it`);
      git(repository, ['update-ref', name, 'refs/heads/main']);
      const result = ratchet(repository, name, 'HEAD');
      assert.equal(result.code, 1, `${name}: ${result.stderr}`);
      assert.ok(result.stderr.includes(`src/b.ts is not in the list of ${name}`), result.stderr);
      assert.equal(ratchet(repository, `${name}x`, 'HEAD').code, 2, `${name}x does not exist`);
    }
  });
});

test('outside a repository the check cannot run (exit 2)', () => {
  const folder = makeTempDir('pn3-ratchet-');
  try {
    const run = spawnSync(process.execPath, [SCRIPT, BASE, 'HEAD'], { cwd: folder, encoding: 'utf8', env: { ...process.env, ...IDENTITY, GIT_CEILING_DIRECTORIES: join(folder, '..') } });
    assert.equal(run.status, 2, run.stderr);
  } finally { removeTempDir(folder); }
});

test('line endings and spaces do not matter, and a new entry of a CRLF list is named without the carriage return', () => {
  withRepository({ [LIST]: 'src/a.ts\r\nsrc/b.ts\r\n' }, { [LIST]: '  src/a.ts \r\n\r\n\tsrc/b.ts\r\n' }, (repository) => assert.equal(ratchet(repository, BASE, 'HEAD').code, 0));
  withRepository({ [LIST]: 'src/a.ts\r\nsrc/b.ts\r\n' }, { [LIST]: 'src/a.ts\r\nsrc/b.ts\r\nsrc/d.ts\r\n' }, (repository) => {
    const result = ratchet(repository, BASE, 'HEAD');
    assert.equal(result.code, 1);
    assert.ok(result.stderr.includes('src/d.ts is not in'), result.stderr);
    assert.doesNotMatch(result.stderr, /\r/);
  });
});

test('the first introduction (a base without the list and without the ratchet): the head list is compared with the head snapshot', () => {
  const snapshot = list('a', 'b', 'c');
  withRepository({}, { [LIST]: list('a', 'b', 'c'), [SNAPSHOT]: snapshot, [RATCHET]: 'x\n' }, (repository) => {
    const result = ratchet(repository, BASE, 'HEAD');
    assert.equal(result.code, 0, result.stderr);
    assert.match(result.stdout, /typing-backlog\.initial\.txt of HEAD \(refs\/remotes\/origin\/main has no typing backlog yet\)/);
  });
  withRepository({}, { [LIST]: list('a', 'b'), [SNAPSHOT]: snapshot }, (repository) => assert.equal(ratchet(repository, BASE, 'HEAD').code, 0));
  withRepository({}, { [LIST]: list('a', 'd'), [SNAPSHOT]: snapshot }, (repository) => {
    const result = ratchet(repository, BASE, 'HEAD');
    assert.equal(result.code, 1);
    assert.ok(result.stderr.includes('src/d.ts is not in typing-backlog.initial.txt of HEAD'), result.stderr);
  });
});

test('a base that has the snapshot but no list is refused, and a head list without a snapshot has nothing to be compared with', () => {
  withRepository({ [SNAPSHOT]: list('a') }, { [LIST]: list('a') }, (repository) => {
    const result = ratchet(repository, BASE, 'HEAD');
    assert.equal(result.code, 2);
    assert.match(result.stderr, /has typing-backlog\.initial\.txt but no typing-backlog\.txt/);
  });
  withRepository({ [RATCHET]: 'x\n', [SNAPSHOT]: list('a') }, { [LIST]: null }, (repository) => assert.equal(ratchet(repository, BASE, 'HEAD').code, 2, 'also when the base has the ratchet'));
  withRepository({}, { [LIST]: list('a') }, (repository) => {
    const result = ratchet(repository, BASE, 'HEAD');
    assert.equal(result.code, 2);
    assert.match(result.stderr, /has typing-backlog\.txt but no typing-backlog\.initial\.txt/);
  });
  withRepository({}, { 'src/other.txt': 'x\n' }, (repository) => assert.equal(ratchet(repository, BASE, 'HEAD').code, 0, 'no backlog on either side'));
});

test('a head without the list is the finished state: nothing can be put back, so it passes', () => {
  withRepository({ [LIST]: list('a', 'b'), [SNAPSHOT]: list('a', 'b'), [RATCHET]: 'x\n' }, { [LIST]: null, [SNAPSHOT]: null }, (repository) => {
    const result = ratchet(repository, BASE, 'HEAD');
    assert.equal(result.code, 0, result.stderr);
    assert.match(result.stdout, /0 entries of HEAD/);
  });
});

test('after the migration (the base has the ratchet and no list) the queue cannot be opened again: the list and the snapshot are refused, the absence of both passes', () => {
  const finished = { [RATCHET]: 'x\n' };
  withRepository(finished, { [LIST]: list('a', 'b'), [SNAPSHOT]: list('a', 'b') }, (repository) => {
    const result = ratchet(repository, BASE, 'HEAD');
    assert.equal(result.code, 1, 'a head with the list and the snapshot reopens the backlog');
    assert.ok(result.stderr.includes('typing-backlog.txt: src/a.ts'), result.stderr);
    assert.ok(result.stderr.includes('typing-backlog.txt: src/b.ts'), result.stderr);
    assert.ok(result.stderr.includes('typing-backlog.initial.txt: the file is restored'), result.stderr);
  });
  withRepository(finished, { [SNAPSHOT]: list('a') }, (repository) => {
    const result = ratchet(repository, BASE, 'HEAD');
    assert.equal(result.code, 1, 'the snapshot alone is not accepted either');
    assert.ok(result.stderr.includes('typing-backlog.initial.txt: the file is restored'), result.stderr);
  });
  withRepository(finished, { [LIST]: '' }, (repository) => {
    const result = ratchet(repository, BASE, 'HEAD');
    assert.equal(result.code, 1, 'an empty list file is the list restored');
    assert.ok(result.stderr.includes('typing-backlog.txt: the file is restored'), result.stderr);
  });
  withRepository(finished, { 'src/other.txt': 'x\n' }, (repository) => {
    const result = ratchet(repository, BASE, 'HEAD');
    assert.equal(result.code, 0, result.stderr);
    assert.match(result.stdout, /is finished and HEAD holds no list/);
  });
});

test('the same head with the list and the snapshot is allowed when the base has no ratchet (the first introduction), and refused when it has', () => {
  const head = { [LIST]: list('a'), [SNAPSHOT]: list('a') };
  withRepository({}, head, (repository) => assert.equal(ratchet(repository, BASE, 'HEAD').code, 0));
  withRepository({ [RATCHET]: 'x\n' }, head, (repository) => assert.equal(ratchet(repository, BASE, 'HEAD').code, 1));
});

test('a chain of two changes: the second cannot put back the entry that the first removed', () => {
  withRepository({ [LIST]: list('a', 'b', 'c') }, { [LIST]: list('a', 'c') }, (repository) => {
    assert.equal(ratchet(repository, BASE, 'HEAD').code, 0, 'the first change removes b');
    git(repository, ['checkout', '--quiet', 'main']);
    git(repository, ['merge', '--quiet', '--ff-only', 'feature']);
    git(repository, ['update-ref', BASE, 'refs/heads/main']);
    git(repository, ['checkout', '--quiet', '-b', 'second']);
    commit(repository, { [LIST]: list('a', 'b', 'c') }, 'put b back');
    const result = ratchet(repository, BASE, 'HEAD');
    assert.equal(result.code, 1);
    assert.ok(result.stderr.includes('src/b.ts is not in'), result.stderr);
  });
});

test('the end of the migration, step by step: the last entry is removed, then the files are deleted, then nothing can restore them', () => {
  withRepository({ [LIST]: list('a'), [SNAPSHOT]: list('a'), [RATCHET]: 'x\n' }, { [LIST]: '' }, (repository) => {
    assert.equal(ratchet(repository, BASE, 'HEAD').code, 0, 'an empty list while the base still holds an entry');
    git(repository, ['checkout', '--quiet', 'main']);
    git(repository, ['merge', '--quiet', '--ff-only', 'feature']);
    git(repository, ['update-ref', BASE, 'refs/heads/main']);
    git(repository, ['checkout', '--quiet', '-b', 'final']);
    commit(repository, { [LIST]: null, [SNAPSHOT]: null }, 'the final slice');
    assert.equal(ratchet(repository, BASE, 'HEAD').code, 0, 'the base has the empty list; the head deletes it');
    git(repository, ['checkout', '--quiet', 'main']);
    git(repository, ['merge', '--quiet', '--ff-only', 'final']);
    git(repository, ['update-ref', BASE, 'refs/heads/main']);
    git(repository, ['checkout', '--quiet', '-b', 'reopen']);
    commit(repository, { [LIST]: list('a'), [SNAPSHOT]: list('a') }, 'restore both');
    assert.equal(ratchet(repository, BASE, 'HEAD').code, 1, 'the migration is finished; the restored queue is refused');
  });
});
