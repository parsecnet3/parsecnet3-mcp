// Second contour, the comparison itself: the public tree against the local source named in the environment of the launcher (`npm --silent run test:excerpts -- --source <file-or-folder>`).
// Launched through the launcher the variable is always set, and a bad value (not a JSON array, an empty path, no Markdown file, no quoted passage, an empty index, an empty tree)
// is a failure, never a skip. Only a plain run of this file without the launcher skips, with the reason in the report. Only counts are printed, never a path or a text of the source.
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { checkExcerpts, safeError } from '../../scripts/check-excerpts.ts';
import { SOURCES_ENV, decodeSources } from '../../scripts/lib/excerpt-sources.ts';

const root = fileURLToPath(new URL('../../', import.meta.url));
const configured = process.env[SOURCES_ENV];

test('публичное дерево не содержит выдержек локального источника (≥ 8 слов или ≥ 40 символов подряд)', { skip: configured === undefined ? 'no local source: run `npm --silent run test:excerpts -- --source <file-or-folder>`' : false }, async (t) => {
  let result;
  // `as string`: without the variable the test is skipped above
  try { result = await checkExcerpts({ sources: decodeSources(configured as string), tree: root }); } catch (error) { throw new Error(safeError(error)); }
  t.diagnostic(`sources: ${result.perSource.length}, source files: ${result.sourceFiles}, quoted passages: ${result.excerpts}, index windows: ${result.windows}, public files checked: ${result.filesChecked}`);
  result.perSource.forEach((item, i) => t.diagnostic(`source ${i + 1}: ${item.files} file(s), ${item.passages} passage(s), ${item.windows} usable window(s)`));
  assert.ok(result.excerpts > 0 && result.windows > 0 && result.filesChecked > 100, `проверено ${result.filesChecked} файлов по ${result.excerpts} цитатам (${result.windows} окон индекса)`);
  assert.deepEqual(result.findings.map((finding) => `${finding.path}: ${finding.words} words, ${finding.chars} characters`), []);
});
