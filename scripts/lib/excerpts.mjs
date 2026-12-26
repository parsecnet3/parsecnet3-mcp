// Detector of copied excerpts: finds runs of text that a public file shares with quoted passages of a local source you hold (the vendor documentation you
// are licensed for, or notes that quote it). Pure over strings: the readers and the command line are in scripts/check-excerpts.mjs.
// Nothing of the source is ever returned or printed: a finding is a path, a number of words and a number of characters.
//
// A run is reported when it is at least MIN_WORDS words or MIN_CHARS characters long after normalization (lower case, "ё" as "е", every run of
// non-letters and non-digits as one space), so differences in punctuation, markup, quotes, line breaks and case do not hide a copy.

export const MIN_WORDS = 8;
export const MIN_CHARS = 40;
const BREAK = '\u0001';

/**
 * Lower case, "ё" as "е", letters and digits only, a single space between words. Identifiers with an inner capital (operation names, field names,
 * annotation names) are replaced by a break mark that no source word equals: they name the interface and are not prose, so a list of them never counts as a copy.
 */
export function normalize(text) {
  return text.replace(/\b[A-Za-z]*[a-z][A-Z][A-Za-z0-9]*\b/g, ' \u0001 ').toLowerCase().replaceAll('ё', 'е').replace(/[^\p{L}\p{N}\u0001]+/gu, ' ').replace(/ ?\u0001[ \u0001]*/g, ' \u0001 ').trim();
}

/** Lines that cite the vendor documentation: `[PDF]`/`[WSDL]` tags and references of the form `PDF L<from>–<to>` / `WSDL L<line>`. */
const CITING = /\[(?:PDF|WSDL)\]|\b(?:PDF|WSDL) L\d+/;

/**
 * Quoted passages of a Markdown source. By default only lines that cite the vendor documentation count: the text in «…» (15 characters or more) and, after a
 * reference of the form `PDF L<from>–<to> (p. <n>): …`, the text up to the end of the line. With `all` every «…» passage, every straight-quoted passage of 25
 * characters or more and every block-quote line counts too; that finds more, and also quotes of your own texts. Duplicates are dropped.
 * @param {string} text
 * @param {{all?: boolean}} [options]
 * @returns {string[]}
 */
export function extractExcerpts(text, { all = false } = {}) {
  const found = new Set();
  for (const line of text.split('\n')) {
    if (!all && !CITING.test(line)) continue;
    for (const match of line.matchAll(/«([^»]{15,})»/g)) found.add(match[1]);
    const cited = line.match(/\b(?:PDF|WSDL) L\d+[^:]*:\s*(.{15,})$/);
    if (cited) found.add(cited[1].replace(/^«/, '').replace(/»[.;]?$/, ''));
    if (!all) continue;
    for (const match of line.matchAll(/"([^"]{25,})"/g)) found.add(match[1]);
    const quote = line.match(/^>\s+(.{15,})$/);
    if (quote) found.add(quote[1]);
  }
  return [...found];
}

/**
 * An index over normalized excerpts: every MIN_CHARS-character window (any offset) and every MIN_WORDS-word window.
 * @param {string[]} excerpts
 */
export function buildIndex(excerpts, { minWords = MIN_WORDS, minChars = MIN_CHARS, ownPhrases = [] } = {}) {
  const chars = new Set();
  const words = new Set();
  const own = ownPhrases.map(normalize).filter((phrase) => phrase !== '');
  for (const excerpt of excerpts) {
    const flat = maskOwn(normalize(excerpt), own);
    for (let i = 0; i + minChars <= flat.length; i += 1) { const window = flat.slice(i, i + minChars); if (!window.includes(BREAK)) chars.add(window); }
    const tokens = flat.split(' ').filter(Boolean);
    for (let i = 0; i + minWords <= tokens.length; i += 1) { const window = tokens.slice(i, i + minWords); if (!window.includes(BREAK)) words.add(window.join(' ')); }
  }
  return { chars, words, minChars, minWords, own, size: excerpts.length };
}

/** The project's own stock phrases (warnings and messages it publishes; the source quotes them too) are replaced by the break mark so they never count as a copy. */
function maskOwn(flat, own) {
  let out = flat;
  for (const phrase of own) out = out.replaceAll(phrase, ` ${BREAK} `);
  return out;
}

/**
 * Runs shared with the index. A run is a maximal stretch of consecutive matching windows; its length is reported in characters and in words.
 * @param {ReturnType<typeof buildIndex>} index
 * @param {string} text the text of a public file
 * @returns {Array<{words: number, chars: number}>}
 */
export function findRuns(index, text) {
  const flat = maskOwn(normalize(text), index.own);
  const spans = [];
  const mark = (from, to) => { spans.push([from, to]); };
  for (let i = 0; i + index.minChars <= flat.length; i += 1) if (index.chars.has(flat.slice(i, i + index.minChars))) mark(i, i + index.minChars);   // an index window never holds the break mark
  // Word windows: positions are character offsets of the window in `flat`.
  const starts = [];
  let offset = 0;
  const tokens = flat === '' ? [] : flat.split(' ');
  for (const token of tokens) { starts.push(offset); offset += token.length + 1; }
  for (let i = 0; i + index.minWords <= tokens.length; i += 1) {
    const window = tokens.slice(i, i + index.minWords);
    if (!window.includes(BREAK) && index.words.has(window.join(' '))) mark(starts[i], starts[i + index.minWords - 1] + tokens[i + index.minWords - 1].length);
  }
  spans.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const runs = [];
  for (const [from, to] of spans) {
    const last = runs.at(-1);
    if (last !== undefined && from <= last.to) last.to = Math.max(last.to, to); else runs.push({ from, to });
  }
  return runs.map(({ from, to }) => ({ chars: to - from, words: flat.slice(from, to).split(' ').filter(Boolean).length }));
}
