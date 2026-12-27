// Helpers of the documentation contour (npm run test:docs): reading Markdown files, links and headings. Not a test file.
import { readFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { listFiles } from '../../scripts/lib/public-audit.ts';

export const ROOT = fileURLToPath(new URL('../../', import.meta.url));
export const LANGS = Object.freeze(['en', 'ru']);
export const readText = (path) => readFile(join(ROOT, path), 'utf8');

/** Markdown files of the public documentation set: docs/** and the Markdown files of the repository root. */
export async function markdownFiles() {
  return (await listFiles(ROOT)).filter((path) => path.endsWith('.md') && (path.startsWith('docs/') || !path.includes('/')));
}

/** Removes the tags `<...>` and repeats until nothing changes, so a tag that a removal joins together (`<<b>x>`) does not survive either. */
function stripTags(text) {
  let previous;
  let current = text;
  do {
    previous = current;
    current = previous.replace(/<[^>]+>/g, '');
  } while (current !== previous);
  return current;
}

/** GitHub-style heading anchor: lower case, punctuation removed, spaces to hyphens. */
export const slug = (heading) => stripTags(heading.trim().toLowerCase().replace(/[`*_~[\]()]/g, '')).replace(/[^\p{L}\p{N}\s-]/gu, '').replace(/\s/g, '-');

/** Heading anchors of one document (fenced code blocks are skipped; repeated headings get -1, -2 …). */
export function anchorsOf(text) {
  const seen = new Map();
  const anchors = new Set();
  let fenced = false;
  for (const line of text.split('\n')) {
    if (/^\s*```/.test(line)) { fenced = !fenced; continue; }
    const match = !fenced && /^#{1,6}\s+(.+?)\s*#*\s*$/.exec(line);
    if (!match) continue;
    const base = slug(match[1]);
    const n = seen.get(base) ?? 0;
    seen.set(base, n + 1);
    anchors.add(n === 0 ? base : `${base}-${n}`);
  }
  return anchors;
}

/** Inline links `[text](target)` outside fenced code blocks and code spans: { line, target }. */
export function linksOf(text) {
  const links = [];
  let fenced = false;
  text.split('\n').forEach((line, index) => {
    if (/^\s*```/.test(line)) { fenced = !fenced; return; }
    if (fenced) return;
    const plain = line.replace(/`[^`]*`/g, '');
    for (const match of plain.matchAll(/(?<!!)\[[^\]]*\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g)) links.push({ line: index + 1, target: match[1] });
  });
  return links;
}

export const isExternal = (target) => /^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(target);
export const absolutePath = (from, target) => resolve(ROOT, dirname(from), decodeURIComponent(target.split('#')[0]));
