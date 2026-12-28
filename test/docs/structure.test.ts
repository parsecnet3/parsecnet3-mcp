// Documentation contour: structure of the public Markdown set. No SDK files, no network, no code outside the repository.
// Checks: both languages are present for every page, each page links to its twin, relative links and anchors resolve, files are LF/UTF-8 without BOM.
import assert from 'node:assert/strict';
import { access, readdir } from 'node:fs/promises';
import { join, relative } from 'node:path';
import test from 'node:test';
import { LANGS, ROOT, absolutePath, anchorsOf, isExternal, linksOf, markdownFiles, readText } from './_lib.ts';

const pagesOf = async (lang: string) => (await readdir(join(ROOT, 'docs', lang))).filter((name) => name.endsWith('.md')).sort();

test('docs/en and docs/ru contain the same pages', async () => {
  assert.deepEqual(await pagesOf('en'), await pagesOf('ru'));
  assert.ok((await pagesOf('en')).length >= 15);
});

test('every page of one language links to its twin in the other language', async () => {
  for (const lang of LANGS) {
    const other = LANGS.find((item) => item !== lang);
    for (const page of await pagesOf(lang)) {
      const text = await readText(`docs/${lang}/${page}`);
      assert.ok(text.includes(`../${other}/${page}`), `docs/${lang}/${page}: no link to ../${other}/${page}`);
    }
  }
});

test('relative links and heading anchors resolve in every Markdown file', async () => {
  const files = await markdownFiles();
  assert.ok(files.length > 30);
  const anchors = new Map<string, Set<string>>();
  const problems: string[] = [];
  for (const file of files) {
    const text = await readText(file);
    for (const { line, target } of linksOf(text)) {
      if (isExternal(target)) continue;
      const [path, fragment] = target.split('#');
      const targetPath = path === '' ? join(ROOT, file) : absolutePath(file, path as string);   // as: split returns at least one element
      try { await access(targetPath); } catch { problems.push(`${file}:${line}: missing ${target}`); continue; }
      if (fragment !== undefined && fragment !== '' && targetPath.endsWith('.md')) {
        const rel = relative(ROOT, targetPath).split('\\').join('/');
        if (!anchors.has(rel)) anchors.set(rel, anchorsOf(await readText(rel)));
        if (!(anchors.get(rel) as Set<string>).has(decodeURIComponent(fragment).toLowerCase())) problems.push(`${file}:${line}: no anchor #${fragment} in ${rel}`);   // as: the entry was set just above
      }
    }
  }
  assert.deepEqual(problems, []);
});

test('Markdown files are UTF-8 without BOM, LF only, ending with one newline; English pages have no Cyrillic outside code spans', async () => {
  for (const file of await markdownFiles()) {
    const text = await readText(file);
    assert.ok(text.charCodeAt(0) !== 0xfeff, `${file}: BOM`);
    assert.ok(!text.includes('\r'), `${file}: CR`);
    assert.ok(text.endsWith('\n') && !text.endsWith('\n\n'), `${file}: ending`);
    if (file.startsWith('docs/en/')) assert.doesNotMatch(text.replace(/\[Русский\]\([^)]*\)|`[^`]*`/g, ''), /[\u0400-\u04FF]/, `${file}: Cyrillic in an English page`);
  }
});
