// Launcher of the detector of copied excerpts (second contour; run it explicitly, it is not part of `npm test`).
//   npm --silent run test:excerpts -- --source <file-or-folder> [--source <...>]      or      node scripts/test-excerpts.mjs --source <file-or-folder> [--source <...>]
// A plain `npm run` prints the whole command line of the script, arguments included, so the path of your local source would land in the terminal and in its log:
// use `--silent` or run the script with `node`.
// The detector compares every text file of the public tree with the quoted passages of the local source (Markdown files you hold: vendor documentation excerpts
// or notes that quote it). Every source named is mandatory. Before any test starts, each source is read once: it must hold a Markdown file and contribute at least one
// usable fragment to the index (a long enough quoted passage that is not masked away); otherwise the launcher stops with code 2 and names the source by its number only.
// A relative path is taken from the folder the command is run in and is made absolute once, before the check; the tests receive the same absolute paths.
// The paths reach the tests through the environment of the child process only, as one JSON array (a path may hold `;` or `:`); nothing is searched for, downloaded or written,
// and no text or path of the source is printed. The launcher and the tests print only counts (files, passages, usable windows per source; public files checked).
// Exit codes: 0 all passed, 1 a test failed or a shared run was found, 2 bad arguments (no source, an empty path, an unknown option) or a source that cannot be used.
// For a one-off look at the findings (file, words, characters) run `node scripts/check-excerpts.mjs --source <...>`.
import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadSources, safeError } from './check-excerpts.mjs';
import { SOURCES_ENV, encodeSources } from './lib/excerpt-sources.mjs';

const USAGE = 'usage: npm --silent run test:excerpts -- --source <file-or-folder> [--source <...>]   (or: node scripts/test-excerpts.mjs --source <file-or-folder> [--source <...>])';
const sources = [];
const argv = process.argv.slice(2);
for (let i = 0; i < argv.length; i += 2) {
  const value = argv[i + 1];
  if (argv[i] !== '--source' || value === undefined || value.trim() === '' || value.startsWith('--')) { process.stderr.write(`${USAGE}\n`); process.exit(2); }
  // Resolved once against the folder the command was started in: the preflight below and the child run (which starts in the repository root) must read the very same files.
  sources.push(resolve(process.cwd(), value));
}
if (sources.length === 0) { process.stderr.write(`the detector of copied excerpts needs a local source\n${USAGE}\n`); process.exit(2); }

// Preflight: a source that would contribute nothing must fail here, with code 2, before the tests run (the tests would fail with code 1 for the same reason).
try {
  const { perSource } = await loadSources({ sources });
  perSource.forEach((item, i) => process.stdout.write(`source ${i + 1}: ${item.files} file(s), ${item.passages} passage(s), ${item.windows} usable window(s)\n`));
} catch (error) {
  process.stderr.write(`${safeError(error)}\n`);
  process.exit(2);
}

const env = { ...process.env, [SOURCES_ENV]: encodeSources(sources) };
const root = fileURLToPath(new URL('../', import.meta.url));
const result = spawnSync(process.execPath, ['--test', 'test/excerpts/'], { cwd: root, env, stdio: 'inherit' });
process.exit(result.status ?? 1);
