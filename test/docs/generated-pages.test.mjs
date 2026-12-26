// Documentation contour: the committed catalog and implementation matrix equal what the generators build from the code (registry, pinned revision, admission).
// Regenerate with `npm run docs:generate`; a missing reference card makes a generator refuse with the name of the card.
import assert from 'node:assert/strict';
import test from 'node:test';
import { buildPage } from '../../scripts/gen-catalog.mjs';
import { buildMatrix } from '../../scripts/gen-implementation-matrix.mjs';
import { LANGS, readText } from './_lib.mjs';

for (const lang of LANGS) {
  test(`docs/${lang}/catalog.md equals the generated catalog`, async () => {
    assert.equal((await readText(`docs/${lang}/catalog.md`)).replaceAll('\r\n', '\n'), await buildPage(lang));
  });
  test(`docs/${lang}/implementation-matrix.md equals the generated matrix`, async () => {
    assert.equal((await readText(`docs/${lang}/implementation-matrix.md`)).replaceAll('\r\n', '\n'), await buildMatrix(lang));
  });
}
