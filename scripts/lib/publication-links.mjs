// The approved public links of the repository: the package fields (repository, bugs, homepage) and every address under github.com/parsecnet3 that the public texts carry.
// Pure over parsed or read texts, so the release check and its tests share one rule. Nothing is fetched: the check compares text with an exact list.
import { isTextPath } from './public-audit.mjs';

export const REPOSITORY_URL = 'git+https://github.com/parsecnet3/parsecnet3-mcp.git';
export const BUGS_URL = 'https://github.com/parsecnet3/parsecnet3-mcp/issues';
export const HOMEPAGE_URL = 'https://github.com/parsecnet3/parsecnet3-mcp#readme';
export const ADVISORY_URL = 'https://github.com/parsecnet3/parsecnet3-mcp/security/advisories/new';
export const DISCUSSIONS_URL = 'https://github.com/parsecnet3/parsecnet3-mcp/discussions';
export const CI_PAGE_URL = 'https://github.com/parsecnet3/parsecnet3-mcp/actions/workflows/ci.yml';
export const CI_BADGE_URL = 'https://github.com/parsecnet3/parsecnet3-mcp/actions/workflows/ci.yml/badge.svg?branch=main';
export const CI_BADGE = `[![CI](${CI_BADGE_URL})](${CI_PAGE_URL})`;
/** The only addresses under github.com/parsecnet3 that a public text may hold; any other form of them (scheme, case, a trailing slash, another path or repository) is an error. */
export const APPROVED_URLS = Object.freeze([REPOSITORY_URL, BUGS_URL, HOMEPAGE_URL, ADVISORY_URL, DISCUSSIONS_URL, CI_PAGE_URL, CI_BADGE_URL]);

const sameKeys = (value, keys) => value !== null && typeof value === 'object' && !Array.isArray(value) && Object.keys(value).sort().join() === [...keys].sort().join();

/**
 * Problems with `repository`, `bugs` and `homepage`: each must be present and equal to the approved value exactly (no other form, no extra keys, no trailing space).
 * @returns {string[]}
 */
export function packageLinkProblems(pkg) {
  const problems = [];
  const { repository, bugs, homepage } = pkg;
  if (!sameKeys(repository, ['type', 'url']) || repository.type !== 'git' || repository.url !== REPOSITORY_URL) problems.push(`package.json: "repository" must be exactly { "type": "git", "url": "${REPOSITORY_URL}" }`);
  if (!sameKeys(bugs, ['url']) || bugs.url !== BUGS_URL) problems.push(`package.json: "bugs" must be exactly { "url": "${BUGS_URL}" }`);
  if (homepage !== HOMEPAGE_URL) problems.push(`package.json: "homepage" must be exactly "${HOMEPAGE_URL}"`);
  return problems;
}

// An address that names the organisation, with or without a scheme and in any letter case; it ends at a space, a quote or a closing bracket of Markdown, HTML or YAML.
const ORG_ADDRESS = /(?:(?:git\+)?https?:\/\/)?(?:www\.)?github\.com\/parsecnet3[^\s)\]>"'`<,;]*/gi;
const addressesIn = (text) => [...text.matchAll(ORG_ADDRESS)].map((match) => match[0].replace(/[.:!?]+$/, ''));
const CODE_AREAS = new Set(['src', 'test', 'acceptance', 'scripts', 'contracts', 'data']);
/** The heading that opens the Russian part of a bilingual page. */
const RUSSIAN_PART = '\n## Русский';
/** Pages whose English and Russian parts must each LINK to the listed addresses (the address must be the target of a link, not just a line of text). */
const LOCALIZED = Object.freeze({
  'SECURITY.md': [ADVISORY_URL],
  'CONTRIBUTING.md': [ADVISORY_URL, DISCUSSIONS_URL],
  '.github/SUPPORT.md': [ADVISORY_URL, DISCUSSIONS_URL],
});
const CONFIG_PATH = '.github/ISSUE_TEMPLATE/config.yml';

const blank = (text) => text.replace(/[^\n]/g, ' ');
/** The text a reader sees as markup: HTML comments, fenced code blocks and code spans are blanked out (line numbers and offsets stay), so a link in them is not a link. */
export function visibleMarkup(text) {
  const lines = text.replace(/<!--[\s\S]*?-->/g, blank).split('\n');
  let fence = null;
  const kept = lines.map((line) => {
    const mark = /^ {0,3}(`{3,}|~{3,})/.exec(line);
    if (fence === null) {
      if (mark === null) return line;
      fence = mark[1];
      return blank(line);
    }
    if (mark !== null && mark[1][0] === fence[0] && mark[1].length >= fence.length && /^ {0,3}[`~]+\s*$/.test(line)) fence = null;
    return blank(line);
  });
  return kept.join('\n').replace(/(`+)[^`]*?\1/g, blank);
}

/**
 * The targets of the links of a Markdown or HTML text: `[text](target)` and images, `<scheme:autolink>`, reference definitions `[label]: target`, and `href`/`src` attributes.
 * @returns {{ target: string, line: number }[]}
 */
export function linkTargets(text) {
  const clean = visibleMarkup(text);
  const found = [];
  const add = (target, index) => found.push({ target, line: clean.slice(0, index).split('\n').length });
  for (const match of clean.matchAll(/\]\(\s*(?:<([^>\n]*)>|([^\s)]*))(?:\s+(?:"[^"]*"|'[^']*'|\([^)]*\)))?\s*\)/g)) add(match[1] ?? match[2], match.index);
  for (const match of clean.matchAll(/<([a-z][a-z0-9+.-]*:[^\s<>]*)>/gi)) add(match[1], match.index);
  for (const match of clean.matchAll(/^ {0,3}\[[^\]\n]+\]:[ \t]*(?:<([^>\n]*)>|(\S+))/gm)) add(match[1] ?? match[2], match.index);
  for (const match of clean.matchAll(/\b(?:href|src)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/gi)) add(match[1] ?? match[2] ?? match[3], match.index);
  return found;
}

const decoded = (value) => { try { return decodeURIComponent(value); } catch { return value; } };

// The format of the issue chooser, narrow on purpose: two top-level keys and a list of items with the keys name, url, about; keys and values may be bare or quoted; anything else is refused.
const CONFIG_KEY_VALUE = /^(?:"([^"\\]*)"|'([^']*)'|([A-Za-z_][\w-]*))[ ]*:(?:[ ]+(.*))?$/;
function configKeyValue(body) {
  const match = CONFIG_KEY_VALUE.exec(body.trimEnd());
  return match === null ? null : { key: match[1] ?? match[2] ?? match[3], rest: match[4] };
}
/** A single-line YAML scalar (bare, 'single' or "double" quoted, with an optional trailing comment) as a string, or null when the form is not recognised. */
function configScalar(rest) {
  if (rest === undefined) return null;
  const text = rest.trim();
  let match = /^"((?:[^"\\]|\\["\\])*)"\s*(?:#.*)?$/.exec(text);
  if (match !== null) return match[1].replace(/\\(["\\])/g, '$1');
  match = /^'((?:[^']|'')*)'\s*(?:#.*)?$/.exec(text);
  if (match !== null) return match[1].replaceAll("''", "'");
  match = /^(.*?)(?:\s+#.*)?$/.exec(text);
  const value = match[1];
  if (value === '' || /^[[\]{}&*!|>%@`'"#,?]/.test(value) || /:(?:\s|$)/.test(value) || /^-(?:\s|$)/.test(value)) return null;
  return value;
}
/**
 * The issue chooser as data: `{ blank: <value of blank_issues_enabled or null>, contacts: [{ name, url, about }], errors: string[] }`. Quoted and bare keys are read alike; a tab, a flow
 * collection, an anchor, a block scalar, an unknown key, a duplicate key, a wrong indentation or any other unrecognised line is an error, never skipped.
 */
export function parseIssueConfig(text) {
  const errors = [];
  const top = new Set();
  const contacts = [];
  let blankIssues = null;
  let inList = false;
  let dashIndent = null;
  let current = null;
  text.split('\n').forEach((raw, index) => {
    const at = `line ${index + 1}`;
    if (/^\s*(?:#.*)?$/.test(raw)) return;
    if (raw.includes('\t')) { errors.push(`${at}: a tab`); return; }
    const indent = /^ */.exec(raw)[0].length;
    let body = raw.slice(indent);
    if (indent === 0) {
      inList = false;
      current = null;
      const pair = configKeyValue(body);
      if (pair === null) { errors.push(`${at}: unrecognised line`); return; }
      if (top.has(pair.key)) { errors.push(`${at}: duplicate key ${pair.key}`); return; }
      top.add(pair.key);
      if (pair.key === 'blank_issues_enabled') {
        blankIssues = configScalar(pair.rest);
        if (blankIssues === null) errors.push(`${at}: unrecognised value of blank_issues_enabled`);
      } else if (pair.key === 'contact_links') {
        if (pair.rest !== undefined && !/^\s*#/.test(pair.rest)) errors.push(`${at}: contact_links must be a block list`);
        inList = true;
      } else errors.push(`${at}: unknown key ${pair.key}`);
      return;
    }
    if (!inList) { errors.push(`${at}: an indented line outside contact_links`); return; }
    if (body.startsWith('- ')) {
      if (dashIndent === null) dashIndent = indent;
      if (indent !== dashIndent) { errors.push(`${at}: unexpected indentation of a list item`); return; }
      body = body.slice(2);
      if (body.startsWith(' ')) { errors.push(`${at}: extra space after the dash`); return; }
      current = {};
      contacts.push(current);
    } else if (current === null || indent !== dashIndent + 2) { errors.push(`${at}: unexpected indentation`); return; }
    else if (body.startsWith('-')) { errors.push(`${at}: unrecognised line`); return; }
    if (current === null) return;
    const pair = configKeyValue(body);
    if (pair === null) { errors.push(`${at}: unrecognised line`); return; }
    if (!['name', 'url', 'about'].includes(pair.key)) { errors.push(`${at}: unknown key ${pair.key} in a contact link`); return; }
    if (Object.hasOwn(current, pair.key)) { errors.push(`${at}: duplicate key ${pair.key}`); return; }
    const value = configScalar(pair.rest);
    if (value === null) { errors.push(`${at}: unrecognised value of ${pair.key}`); return; }
    current[pair.key] = value;
  });
  for (const key of ['blank_issues_enabled', 'contact_links']) if (!top.has(key)) errors.push(`no ${key}`);
  contacts.forEach((contact, index) => { for (const key of ['name', 'url', 'about']) if (!Object.hasOwn(contact, key)) errors.push(`contact link ${index + 1}: no ${key}`); });
  return { blank: blankIssues, contacts, errors };
}

/**
 * Problems with the addresses under github.com/parsecnet3 across the public texts: every one must be in APPROVED_URLS, as a text and as the target of a link; the private report
 * address is the TARGET of a link in the English AND in the Russian part of the security policy, the contribution guide and the support page (the guide and the page also link
 * Discussions); the issue chooser is read as a structure and holds exactly the two contact links; both READMEs carry the CI badge. `files` are the paths of the tree, `read(path)`
 * returns a text.
 * @returns {Promise<string[]>}
 */
export async function publicationLinkProblems(files, read) {
  const problems = [];
  const org = new RegExp(ORG_ADDRESS.source, 'i');
  for (const path of files) {
    if (!isTextPath(path) || CODE_AREAS.has(path.split('/')[0])) continue;
    const text = await read(path);
    text.split('\n').forEach((line, index) => {
      for (const address of addressesIn(line)) if (!APPROVED_URLS.includes(address)) problems.push(`${path}:${index + 1}: address ${address} is not one of the approved repository addresses`);
    });
    for (const { target, line } of linkTargets(text)) {
      if ((org.test(target) || org.test(decoded(target))) && !APPROVED_URLS.includes(target)) problems.push(`${path}:${line}: link target ${target} is not one of the approved repository addresses`);
    }
  }
  const text = {};
  for (const path of [...Object.keys(LOCALIZED), CONFIG_PATH, 'README.md', 'README.ru.md']) {
    if (!files.includes(path)) { problems.push(`${path}: missing`); continue; }
    text[path] = await read(path);
  }
  for (const [path, required] of Object.entries(LOCALIZED)) {
    if (text[path] === undefined) continue;
    const split = text[path].indexOf(RUSSIAN_PART);
    if (split < 0) { problems.push(`${path}: no Russian part (heading "## Русский")`); continue; }
    for (const [language, part] of [['English', text[path].slice(0, split)], ['Russian', text[path].slice(split)]]) {
      const targets = linkTargets(part).map((link) => link.target);
      for (const url of required) if (!targets.includes(url)) problems.push(`${path}: the ${language} part must hold the address ${url} as the target of a link`);
    }
  }
  const config = text[CONFIG_PATH];
  if (config !== undefined) {
    const parsed = parseIssueConfig(config);
    for (const error of parsed.errors) problems.push(`${CONFIG_PATH}: unrecognised structure (${error})`);
    if (parsed.errors.length === 0) {
      if (parsed.blank !== 'false') problems.push(`${CONFIG_PATH}: blank_issues_enabled must be false`);
      const urls = parsed.contacts.map((contact) => contact.url).sort();
      if (urls.length !== 2 || urls.join('\n') !== [ADVISORY_URL, DISCUSSIONS_URL].sort().join('\n')) problems.push(`${CONFIG_PATH}: the contact links must be exactly ${ADVISORY_URL} and ${DISCUSSIONS_URL}`);
    }
  }
  for (const path of ['README.md', 'README.ru.md']) if (text[path] !== undefined && !visibleMarkup(text[path]).split('\n').some((line) => line.trim() === CI_BADGE)) problems.push(`${path}: the CI badge line must be exactly ${CI_BADGE}`);
  return problems;
}
