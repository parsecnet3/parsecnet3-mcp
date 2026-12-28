// .gitignore keeps `data/` closed: only the own data files are published, and inside `data/notes/` only the three exact part files.
// The rules are checked by git itself (`git check-ignore`) in a throw-away repository under the system temporary directory; the real working tree is never touched.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { copyRegularFiles, makeTempDir, mkdirInside, removeTempDir } from './helpers/temp-tree.ts';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const git = (cwd: string, ...args: string[]) => spawnSync('git', args, { cwd, encoding: 'utf8' });

const repo = makeTempDir('mcp-gitignore-');
test.after(() => removeTempDir(repo));
const init = git(repo, 'init', '--quiet');
copyRegularFiles(repo, ROOT, ['.gitignore']);
mkdirInside(repo, 'data/notes/nested');

/** true — git ignores the path, false — it would be published; any other outcome of git is an error of the test. */
function ignored(path: string): boolean {
  const result = git(repo, 'check-ignore', '--quiet', '--', path);
  assert.ok(result.status === 0 || result.status === 1, `git check-ignore ${path}: ${result.stderr}`);
  return result.status === 0;
}

test('git is available for the check (a throw-away repository was created)', () => {
  assert.equal(init.status, 0, init.stderr);
});

test('data/notes: the three exact part files are published', () => {
  for (const name of ['part-1.json', 'part-2.json', 'part-3.json']) assert.equal(ignored(`data/notes/${name}`), false, name);
});

test('data/notes: a neighbouring file, a fourth part, a nested file and a differently written name are ignored', () => {
  for (const path of ['data/notes/scratch.json', 'data/notes/part-4.json', 'data/notes/part-1.json.bak', 'data/notes/part-10.json', 'data/notes/Part-1.json.tmp',
    'data/notes/nested/part-1.json', 'data/notes/nested/scratch.json', 'data/notes/nested/deeper/part-2.json']) {
    assert.equal(ignored(path), true, path);
  }
});

test('data: the own data files are published, any other file of data/ is ignored', () => {
  for (const path of ['data/function-risk.json', 'data/sdk-release.json', 'data/verification.json', 'data/README.md']) assert.equal(ignored(path), false, path);
  for (const path of ['data/scratch.json', 'data/extra/anything.json', 'data/export.csv']) assert.equal(ignored(path), true, path);
});
