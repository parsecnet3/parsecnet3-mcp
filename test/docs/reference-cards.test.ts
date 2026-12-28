// Documentation contour: a reference card docs/<lang>/reference/<SDKName>.md exists for every one of the 156 SDK names of the registry, in both languages.
// Structural checks only: the title names the operation, the card states the labels of the pinned revision, the language matches the directory, and the two
// languages describe the same operation with the same sections. The statements of a card about service behaviour are not machine-checkable here.
import assert from 'node:assert/strict';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import type { RevisionRow } from '../../contracts/kernel.d.mts';
import { REGISTRY } from '../../src/registry.ts';
import { REVISION } from '../../src/kernel/revision.ts';
import { LANGS, ROOT, readText, type Lang } from './_lib.ts';

const NAMES = REGISTRY.map((entry) => entry.name).sort();
type CardSet = Map<string, string> & { extra?: string[] };
const cards: Record<Lang, CardSet> = { en: new Map(), ru: new Map() };   // both are replaced in the loop below; the initial values only give the record its type
for (const lang of LANGS) {
  cards[lang] = new Map();
  const present = new Set((await readdir(join(ROOT, 'docs', lang, 'reference')).catch(() => [])).filter((file) => file.endsWith('.md')).map((file) => file.slice(0, -3)));
  for (const name of NAMES) if (present.has(name)) cards[lang].set(name, await readText(`docs/${lang}/reference/${name}.md`));
  cards[lang].extra = [...present].filter((name) => !NAMES.includes(name));
}
const sections = (text: string) => text.split('\n').filter((line) => /^## /.test(line)).length;

for (const lang of LANGS) {
  test(`docs/${lang}/reference: a card for each of the 156 names and no card for an unknown name`, () => {
    assert.equal(NAMES.length, 156);
    assert.deepEqual(NAMES.filter((name) => !cards[lang].has(name)), []);
    assert.deepEqual(cards[lang].extra, []);
  });

  test(`docs/${lang}/reference: title names the operation; the labels of the pinned revision are stated; language matches the directory`, () => {
    const problems: string[] = [];
    for (const [name, text] of cards[lang]) {
      const row = REVISION.rowFor(name) as RevisionRow;   // as: the revision has a row for every registry name
      if (!new RegExp(`^# ${name}(?:\\s|$)`).test(text)) problems.push(`${name}: first line must start with "# ${name}"`);
      for (const label of [row.risk, row.domain, ...row.data]) if (!text.includes(`\`${label}\``)) problems.push(`${name}: label \`${label}\` is not stated`);
      const cyrillic = /[\u0400-\u04FF]/.test(text);
      if (lang === 'en' && cyrillic) problems.push(`${name}: Cyrillic in the English card`);
      if (lang === 'ru' && !cyrillic) problems.push(`${name}: the Russian card has no Russian text`);
      if (sections(text) < 3) problems.push(`${name}: fewer than three sections`);
      if (text.length > 20_000) problems.push(`${name}: card is unreasonably long`);
    }
    assert.deepEqual(problems, []);
  });
}

test('both languages describe each operation with the same number of sections', () => {
  const problems: string[] = [];
  for (const name of NAMES) {
    const [en, ru] = [cards.en.get(name), cards.ru.get(name)];
    if (en !== undefined && ru !== undefined && sections(en) !== sections(ru)) problems.push(`${name}: ${sections(en)} sections in en, ${sections(ru)} in ru`);
  }
  assert.deepEqual(problems, []);
});
