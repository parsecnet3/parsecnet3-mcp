// Audit of the public tree: no traces of a private workplace, no internal work tags in code, no internal stage codes or review/slice words in path names, text files are plain UTF-8 with LF.
// Patterns are assembled from fragments so that this file does not match its own rules. Pure over an injected file list; the walker is separate.
import { lstat, readdir, readFile } from 'node:fs/promises';
import { join, relative, sep } from 'node:path';
import { FOREIGN_SOURCE } from './source-files.ts';

const join2 = (...parts: string[]): string => parts.join('');
/** A review dump may be named only in `.gitignore`, where the rule keeps it out of the repository; anywhere else the name is a leak. */
const DUMP_MARKER = new RegExp(join2('review', '_', 'dump'), 'i');
/**
 * The text of a line with the spellings of a path separator brought to one form: a percent escape of a slash or a backslash (also escaped twice), a unicode escape of either one (`\u005c`,
 * `\u002f`, also after a doubled backslash), and the JSON escapes (`\\` for a backslash, `\/` for a slash). Every run of separators then becomes one slash. Other percent escapes (`%20`) and
 * the plus sign stay as they are: they are part of a name, not a separator.
 */
export function canonicalSeparators(text: string): string {
  let out = text;
  for (let pass = 0; pass < 3 && /%25[0-9a-f]{2}/i.test(out); pass += 1) out = out.replace(/%25(?=[0-9a-f]{2})/gi, '%');
  return out.replace(/\\+u005c|\\+u002f|%5c|%2f/gi, '/').replace(/[\\/]+/g, '/');
}
// The folder name is a whole path segment: `Users` is not the start of a longer name. After it comes a separator, the end of the text or any mark that is not part of a name; a letter of any alphabet, a digit,
// an underscore, a hyphen, a plus sign or a percent escape (`%20`) continues the name, and so does a dot followed by a name character (`Users.backup`, `Users-guide`, `Users+guide`), while a dot that ends a sentence
// does not. Needs the `u` flag.
const SEGMENT_END = '(?![\\p{L}\\p{N}_%+-]|\\.[\\p{L}\\p{N}_])';
// The first character of the name after the second separator of the Unix form: a letter of any alphabet, a digit, an underscore, or a dot that starts a name (`.synthetic`). Needs the `u` flag.
const NAME_START = '(?=[\\p{L}\\p{N}_]|\\.[\\p{L}\\p{N}_])';
/** A marker is a pattern (`source`) and a test of a text: a regular expression, or one that works over the canonical form of the separators. */
export interface Marker { readonly source: string; test(text: string): boolean }
/** A marker over the canonical form of the separators: its pattern is matched against the text after canonicalSeparators. */
const onCanonical = (pattern: RegExp): Marker => Object.freeze({ source: pattern.source, test: (text: string): boolean => pattern.test(canonicalSeparators(text)) });
/** Markers that must not appear anywhere in the tree (any file type): private paths, workplace and project names, review dumps. */
export const PRIVATE_MARKERS: readonly Marker[] = Object.freeze([
  new RegExp(join2('SDK', '_', 'PN3')),
  new RegExp(join2('AI', '-', 'Workspace'), 'i'),
  DUMP_MARKER,
  // A drive path in any spelling of the separator (a backslash, a doubled backslash, a slash, a JSON-escaped slash, a URL or unicode escape): the drive letter, the separator, the whole segment.
  onCanonical(new RegExp(join2('\\b[A-Za-z]:/', 'Users', SEGMENT_END), 'iu')),
  // The Unix form: slash, the whole segment, slash. With a plain slash it is a marker whatever follows; in any other spelling only when a name follows,
  // because the patterns of the tests that forbid such paths contain the escaped form with nothing after it.
  new RegExp(join2('/', 'Users', '/'), 'i'),
  onCanonical(new RegExp(join2('/', 'Users', '/', NAME_START), 'iu')),
  new RegExp(join2('parsec', '-net-', 'sdk'), 'i'),
  new RegExp(join2('\\brc', '7\\b'), 'i'),
]);
/** Markers of internal work tags; checked only in code, tests, scripts, contracts and data (not in documentation prose). */
export const CODE_MARKERS = Object.freeze([
  new RegExp(join2('\\by', '7\\b'), 'i'),
  new RegExp(join2('сте', 'нд')),
  new RegExp(join2('Сла', 'йс', '-владелец')),
  new RegExp(join2('\\bR', '[12]\\b')),
  new RegExp(join2('kernel', '-spec')),
  new RegExp(join2('standard', '-v2')),
  new RegExp(join2('kernel', '-slices')),
  new RegExp(join2('packages', '-y-spec')),
]);
/** Documentation-neutral words that need a human explanation when they occur (reported, not failed). */
export const SUBJECT_WORDS = Object.freeze([new RegExp(join2('владел'), 'i'), new RegExp(join2('кандидат'), 'i')]);

/**
 * Traces of the internal development process in the CONTENT of any text file (comments, headers, test titles, documentation): names of reviewers and models,
 * stage / slice codes, revision labels, review-history words, work-package labels. A line is described by what the code or the test guarantees, never by the history that led to it.
 * Each entry is `[label, pattern]`; the patterns are assembled from fragments so that this file does not match its own rules.
 */
export const PROCESS_MARKERS = Object.freeze<ReadonlyArray<readonly [string, RegExp]>>([
  ['reviewer or model name', new RegExp(join2('\\b(?:So', 'l|Astr', 'a|G', 'PT|Clau', 'de|Op', 'us|Sonn', 'et|Cod', 'ex|Gemi', 'ni)\\b'))],
  // A capital K, Y, R, L or G with 1-3 digits and an optional suffix: a lowercase or capital letter glued to the digits, or a lowercase letter after a hyphen.
  ['stage code', /(?<![A-Za-z0-9_])[KYRLG]\d{1,3}(?:-?[a-z]|[A-Z])?(?![A-Za-z0-9_])/],
  // The code inside a name: at the start of an underscore-separated name, after an underscore at its end, or as a whole part between hyphens or underscores (a temporary-directory prefix, a marker value).
  // A bare lowercase letter with a digit is an ordinary variable. The code of the operator-session set stays allowed in identifiers (the constant with the list of its names, the "before" registry).
  ['stage code in a name', new RegExp(join2('(?<![A-Za-z0-9_])(?!L', '0_)[KYRLG]\\d{1,3}[a-z]?_|[-_](?![lL]', '0(?![0-9a-zA-Z]))[kyrlgKYRLG]\\d{1,3}[a-zA-Z]?(?=[-_])|_(?!L', '0(?![0-9A-Za-z]))[KYRLG]\\d{1,3}(?![A-Za-z0-9_])'))],
  // Numbered review findings: a letter with digits right where a label stands (a title, a comment lead, a section rule, a parenthesis).
  // One or two capital letters with digits, optionally followed by a letter in parentheses; a title may continue after the label with a space or a bracket.
  // The session classes, the control-character classes and the two names that stay in published texts (the operator-session set and the base64 layer) are the vocabulary of the product, not labels.
  ['finding label', new RegExp(join2('(?:\\/\\/ |─ |\\* |test\\([\'"`](?:\\$\\{[^}]*\\}: )?| \\()(?!(?:S[0-3]|C[01]|L', '0|K', '1)(?![A-Za-z0-9_]))[A-Z]{1,2}\\d{1,3}(?:-\\d+)?(?:\\([a-zа-яё]\\))?(?=:| —|\\)|, | |\\()'))],
  // A label named by the noun that points at it: a decision, a finding or an item followed by a letter and a number.
  ['finding label in a phrase', /(?:[Рр]ешени[еяю]|[Зз]амечани[еяю]|[Пп]ункт[а-я]*|[Ff]inding|[Dd]ecision|[Ii]tem)\s+[A-Z]{1,2}\d{1,3}(?![A-Za-z0-9_])/],
  ['revision label', new RegExp(join2('\\bre', 'v\\.\\s?\\d'), 'i')],
  ['review-history word', new RegExp(join2('(?<![а-яё])(?:ре', 'вью|ре', 'вьюер|ра', 'унд|финальн[а-яё]+ па', 'тч|сла', 'йс)'), 'i')],
  ['work-package label', new RegExp(join2('\\bPack', 'age [A-Z]\\b|[Пп]а', 'кет[а-я]*\\s+[A-Z]\\d{0,2}\\b'))],
]);
/**
 * Explained exceptions to PROCESS_MARKERS, `[path, anchor, label, reason]`: the marker of kind `label` is tolerated inside `anchor`, a literal part of a line of `path`; another marker on the same line is still reported.
 * An exception stands for product behaviour that must not change with a comment cleanup (a user-visible text), not for a convenience; it needs a reason
 * and is checked by test/distribution.test.ts (the path exists in the tree, the anchor is a literal part of a line).
 */
export const PROCESS_EXCEPTIONS = Object.freeze<ReadonlyArray<readonly [string, string, string, string]>>([
  ['src/kernel/config-help.ts', join2('нет принятого L', '0: миграции операторских сеансов'), 'stage code',
    'text of the refusal reason blocked_dependency shown to the operator and asserted by the tests: the short name of the operator-session set is part of the published message'],
  ['src/kernel/config-help.ts', join2('заблокированы зависимостью от L', '0 (операторские сеансы)'), 'stage code',
    'text of the launch warning about operations blocked by the operator-session set, shown to the operator and asserted by the tests'],
  ['test/kernel-launch-config.test.ts', join2('заблокирована зависимостью.*L', '0'), 'stage code',
    'expected text of the blocked_dependency refusal reason (see config-help.ts): the test pins the published message'],
  ['test/kernel-launch-config.test.ts', join2('/L', '0|заблокирован/'), 'stage code',
    'negative pin of the same published message: the reason of another refusal must not mention the operator-session set'],
  ['test/kernel-launch-config.test.ts', join2('зависимостью от L', '0 (операторские сеансы)'), 'stage code',
    'expected text of the launch warning (see config-help.ts): the test pins the published message'],
  ['acceptance/kernel-process-boundary.test.ts', join2('заблокирована зависимостью.*L', '0'), 'stage code',
    'expected stderr text of the blocked_dependency refusal reason on a real process: the test pins the published message'],
  ['acceptance/kernel-process-boundary.test.ts', join2('зависимостью от L', '0 (операторские сеансы)'), 'stage code',
    'expected stderr text of the launch warning on a real process: the test pins the published message'],
  ['src/kernel/types-xsd.ts', join2('проверяет K', '1 по формату xsd-base64, вне K', '1 строгость схемой не гарантируется'), 'stage code',
    'description of the base64Binary output schema, published to MCP clients in the tool schema and pinned byte for byte by the tests; changing the text changes the published schema'],
  ['test/helpers/kernel-xsd-doubles.ts', join2('проверяет K', '1 по формату xsd-base64, вне K', '1 строгость схемой не гарантируется'), 'stage code',
    'copy of the published base64Binary schema description that the double of the type layer must reproduce byte for byte'],
  ['test/kernel-type-model-projection.test.ts', join2('проверяет K', '1 по формату xsd-base64, вне K', '1 строгость схемой не гарантируется'), 'stage code',
    'expected value: the published base64Binary schema description'],
  ['test/kernel-base64-linear.test.ts', join2('/проверяет K', '1/'), 'stage code',
    'assertion over the published base64Binary schema description'],
  ['test/kernel-base64-linear.test.ts', join2('/вне K', '1 строгость схемой не гарантируется/'), 'stage code',
    'assertion over the published base64Binary schema description'],
]);

/**
 * Requirement and test labels of internal specifications: one to four capital letters and one or more hyphen-separated short codes of capitals and digits (one code, or a compound of several), Latin or Cyrillic. A comment or a test title describes
 * the behaviour that is checked, never the label under which a specification lists it. The shape is general on purpose (no list of known labels); technical vocabulary that has the same shape
 * is allowed by LABEL_ALLOWED_TERMS (whole tokens), and a few fixed texts by LABEL_EXCEPTIONS.
 */
export const LABEL_SHAPE = /(?<![\p{L}\p{N}_\-.])[A-ZА-ЯЁ]{1,4}(?:-[A-ZА-ЯЁ0-9]{1,8})+(?![\p{L}\p{N}_\-])/gu;
/**
 * Whole tokens that have the shape of a label but are technical vocabulary: names of encodings, hash functions, the message protocol and the envelope namespace prefix, and a character range of a
 * pattern written in a comment (`A-Z`, `A-Z0-9`), and the numbered standards the texts cite (`ISO-8601`, `ISO-8859-1`, `RFC-2616`, `IEEE-754`, `ECMA-262`). Each entry matches a whole token, never a prefix:
 * a word that merely starts like a standard is still reported.
 */
export const LABEL_ALLOWED_TERMS = Object.freeze([/^UTF-(?:8|16(?:LE|BE)?|32(?:LE|BE)?)$/, /^SHA-(?:1|224|256|384|512)$/, /^JSON-RPC$/, /^SOAP-ENV$/, /^[A-Z]-[A-Z](?:0-9)?$/,
  /^ISO-\d{3,5}(?:-\d{1,2})?$/, /^RFC-\d{3,5}$/, /^IEEE-\d{3,4}$/, /^ECMA-\d{2,3}$/]);
/**
 * Explained exceptions, `[path, anchor, reason]`: a fixed text of a test that happens to have the shape of a label (a protocol marker printed by a child script, a language tag of the standard);
 * the anchor is a literal part of a line of `path` and is cut out of the line before the check. Checked by test/distribution.test.ts (the path exists, the anchor is in a line).
 */
export const LABEL_EXCEPTIONS = Object.freeze<ReadonlyArray<readonly [string, string, string]>>([]);

const TITLE_CALLEES = new Set(['test', 'it', 'describe', 'suite']);
const TITLE_MODIFIERS = new Set(['only', 'skip', 'todo']);
const REGEX_AFTER_WORD = new Set(['return', 'typeof', 'case', 'in', 'of', 'delete', 'void', 'throw', 'new', 'else', 'do', 'yield', 'await']);
const IDENT = /[\p{L}\p{N}_$]/u;
/** What may follow a label at the start of a message: a colon, white space or a dash. */
const MESSAGE_FOLLOW = /[:\s\u2014\u2013]/u;
/** A range of a text where a label would be written (see `labelSites`). */
export interface LabelSite { kind: string; from: number; to: number; lead: boolean }

/**
 * Places of a JavaScript text where a requirement label would be written: the text of comments (line and block, on any number of lines), the static text of the first literal argument of a
 * `test(`, `it(`, `describe(` call (also `.only`, `.skip`, `.todo`, and also when the literal stands on a later line), and the start of any other string or template literal (a message). The
 * scan goes token by token: string, template and regular-expression literals and comments are told apart, so a literal after a closed `/* *\/` comment is a literal, and a comment mark inside a
 * literal is not a comment. Returns `{kind, from, to, lead}` ranges of the text; `lead` marks a range whose label is only counted at its very start.
 */
export function labelSites(text: string): LabelSite[] {
  const sites: LabelSite[] = [];
  const n = text.length;
  let i = 0;
  let prev = '';          // the last significant character of code
  let prevWord = '';      // the last identifier, when it is the last significant token
  let titleState = 0;     // 0 none; 1 after test/it/describe; 2 after its dot; 3 after the open parenthesis (the next literal is the title)
  const significant = (char: string, word = ''): void => { prev = char; prevWord = word; };
  // Every read of `text[i]` below is guarded by `i < n`, so the character exists.
  const skipSpace = (): void => { while (i < n && /\s/.test(text[i] as string)) i += 1; };

  function readString(quote: string, isTitle: boolean): void {
    i += 1;
    const segments: Array<[number, number]> = [];
    let from = i;
    let interpolated = false;
    while (i < n) {
      const char = text[i];
      if (char === '\\') { i += 2; continue; }
      if (char === quote) { segments.push([from, i]); i += 1; break; }
      if (quote === '`' && char === '$' && text[i + 1] === '{') {
        segments.push([from, i]);
        interpolated = true;
        i += 2;
        scanCode(true);
        from = i;
        continue;
      }
      if (quote !== '`' && char === '\n') { segments.push([from, i]); break; }
      i += 1;
    }
    if (i >= n && segments.length === 0) segments.push([from, n]);
    if (isTitle) for (const [start, end] of segments) sites.push({ kind: 'test title', from: start, to: end, lead: false });
    else {
      // The loop above always leaves at least one segment (the last branch adds one when it ended without a closing quote).
      let lead = segments[0] as [number, number];
      if (lead[0] === lead[1] && interpolated && segments.length > 1) { lead = segments[1] as [number, number]; let at = lead[0]; while (at < lead[1] && /\s/.test(text[at] as string)) at += 1; lead = [at, lead[1]]; }
      if (lead[1] > lead[0]) sites.push({ kind: 'message', from: lead[0], to: lead[1], lead: true });
    }
    significant(quote);
  }

  function readRegex(): void {
    i += 1;
    let inClass = false;
    while (i < n && text[i] !== '\n') {
      const char = text[i];
      if (char === '\\') { i += 2; continue; }
      if (char === '[') inClass = true;
      else if (char === ']') inClass = false;
      else if (char === '/' && !inClass) { i += 1; break; }
      i += 1;
    }
    while (i < n && IDENT.test(text[i] as string)) i += 1;   // flags
    significant('/');
  }

  /** Scans code until the end of the text or, inside `${ }` of a template, the brace that closes it. */
  function scanCode(inTemplate: boolean): void {
    let depth = 0;
    while (i < n) {
      const char = text[i] as string;
      if (/\s/.test(char)) { i += 1; continue; }
      if (char === '/' && text[i + 1] === '/') {
        const from = i;
        while (i < n && text[i] !== '\n') i += 1;
        sites.push({ kind: 'comment', from, to: i, lead: false });
        continue;
      }
      if (char === '/' && text[i + 1] === '*') {
        const from = i;
        const close = text.indexOf('*/', i + 2);
        i = close < 0 ? n : close + 2;
        sites.push({ kind: 'comment', from, to: i, lead: false });
        continue;
      }
      if (char === '"' || char === "'" || char === '`') {
        const isTitle = titleState === 3;
        titleState = 0;
        readString(char, isTitle);
        continue;
      }
      if (char === '/') {
        if (prev === '' || (/[(,=:[!&|?{};+\-*%<>~^]/.test(prev)) || REGEX_AFTER_WORD.has(prevWord)) readRegex();
        else { i += 1; significant('/'); }
        titleState = 0;
        continue;
      }
      if (inTemplate && char === '}' && depth === 0) { i += 1; significant('}'); return; }
      if (char === '{') depth += 1;
      else if (char === '}') depth -= 1;
      if (IDENT.test(char)) {
        const from = i;
        while (i < n && IDENT.test(text[i] as string)) i += 1;
        const word = text.slice(from, i);
        if (titleState === 0 && TITLE_CALLEES.has(word)) titleState = 1;
        else if (titleState === 2 && TITLE_MODIFIERS.has(word)) titleState = 1;
        else titleState = 0;
        significant(word[word.length - 1] as string, word);   // the word holds at least the character that matched IDENT
        continue;
      }
      if (char === '.' && titleState === 1) titleState = 2;
      else if (char === '(' && titleState === 1) titleState = 3;
      else titleState = 0;
      i += 1;
      significant(char);
    }
  }
  scanCode(false);
  skipSpace();
  return sites.sort((a, b) => a.from - b.from);
}

/**
 * Label-shaped tokens of a JavaScript text that stand where a label would be written (see labelSites), as `{line, kind}` with the 1-based line of the token. Never returns the tokens themselves.
 * An exception anchor is a literal part of the text and is cut out before the scan.
 */
export function labelFindings(text: string, exceptions: readonly string[] = []): Array<{ line: number; kind: string }> {
  let source = text;
  for (const anchor of exceptions) source = source.split(anchor).join(' '.repeat(anchor.length));
  const sites = labelSites(source);
  const found: Array<{ line: number; kind: string }> = [];
  let line = 1;
  let scanned = 0;
  const lineAt = (position: number): number => { for (; scanned < position; scanned += 1) if (source[scanned] === '\n') line += 1; return line; };
  const siteAt = (position: number): LabelSite | null => {
    let low = 0, high = sites.length - 1, hit: LabelSite | null = null;
    while (low <= high) {
      const middle = (low + high) >> 1;   // between `low` and `high`, so inside `sites`
      if ((sites[middle] as LabelSite).to <= position) low = middle + 1;
      else if ((sites[middle] as LabelSite).from > position) high = middle - 1;
      else { hit = sites[middle] as LabelSite; break; }
    }
    return hit;
  };
  for (const match of source.matchAll(LABEL_SHAPE)) {
    const token = match[0];
    if (LABEL_ALLOWED_TERMS.some((term) => term.test(token))) continue;
    const site = siteAt(match.index);
    if (site === null) continue;
    if (site.lead && (match.index !== site.from || !MESSAGE_FOLLOW.test(source[match.index + token.length] ?? ''))) continue;
    found.push({ line: lineAt(match.index), kind: site.kind });
  }
  return found;
}

/** The kinds of place in which a label stands in a text (a line or a whole file), one entry per label. Kept for a single line or a short text; the audit uses labelFindings. */
export function labelHits(text: string, exceptions: readonly string[] = []): string[] {
  return labelFindings(text, exceptions).map(({ kind }) => kind);
}

/** Words that must not name a test file: a test is named after the behaviour it verifies, not after the review or the work slice that produced it. */
export const TEST_NAME_WORDS = Object.freeze([new RegExp(join2('(?<![a-z])re', 'view'), 'i'), new RegExp(join2('(?<![a-z])sli', 'ce'), 'i')]);   // `preview` and `overview` are ordinary words and pass
/** Internal stage codes in any path: a letter code with digits and an optional suffix as a whole name part, `package-<code>`, round and candidate labels. */
export const STAGE_NAME_PATTERNS = Object.freeze([
  /(^|[-_./])(?:k|y|ya|r|l|c|g)\d+[a-z]*(?=[-_./]|$)/i,
  new RegExp(join2('pack', 'age-[a-z0-9]'), 'i'),
  new RegExp(join2('(^|[-_./])(?:rou', 'nd|candi', 'date)(?=[-_./\\d]|$)'), 'i'),
]);
const TOOL_FILE_LOCK = 'package-lock.json';
/** Directories whose files are tests: the test-name words are an error there. */
const TEST_AREAS = ['test', 'acceptance'];
/**
 * Narrow, explained exceptions to the path-name rules: `path -> reason`. Empty on purpose; an entry needs a reason that names the behaviour the word
 * stands for (for example a vendor term that cannot be renamed) and is checked by test/distribution.test.ts.
 */
export const NAME_EXCEPTIONS = Object.freeze({});

const SKIP_DIRS = new Set(['.git', 'node_modules']);
/** The only binary files of the tree, by exact path: the two PNG images of the repository page. They are not read; every other binary or unknown file is refused by its path. */
export const ALLOWED_BINARY = Object.freeze(['assets/logo-512.png', 'assets/social-preview.png']);
/** Extensions and exact names of the plain-text files the tree may hold; anything else (PDF, WSDL, archives, images, unknown extensions) is an unexpected binary and is refused without being read. */
export const TEXT_EXTENSIONS = Object.freeze(['.mts', '.ts', '.md', '.json', '.yml', '.yaml', '.txt', '.svg', '.sh']);
/**
 * The project has no JavaScript sources: a `.js`, `.mjs` or `.cjs` file (also `.jsx`, `.tsx`, and `.mts`/`.cts` that is not a declaration file, which the compiler configuration does not include)
 * anywhere in the tree is a violation by its name (`FOREIGN_SOURCE`), whatever it holds. Such a file is not a text extension of the tree (`TEXT_EXTENSIONS`), but its text is still read and audited
 * like any other, so a stray script can neither pass nor hide a private marker. The one `.mts` file is the declaration `contracts/kernel.d.mts`.
 */
export const TEXT_NAMES = Object.freeze(['LICENSE', 'NOTICE', 'DCO', 'CODEOWNERS', '.gitignore', '.gitattributes', '.editorconfig', '.node-version']);
export const isTextPath = (path: string): boolean => {
  const name = path.slice(path.lastIndexOf('/') + 1);
  const dot = name.lastIndexOf('.');
  return TEXT_NAMES.includes(name) || (dot > 0 && TEXT_EXTENSIONS.includes(name.slice(dot).toLowerCase()));
};
const CODE_AREAS = ['src', 'test', 'acceptance', 'scripts', 'contracts', 'data', 'examples'];

/**
 * Everything below `root` without following links: regular files and the entries that are not (symbolic links, junctions, devices, pipes), as `/`-separated relative paths.
 * Each entry is classified with `lstat`, so a link to a directory is reported by its name and never entered. The folders `.git` and `node_modules` are skipped.
 */
export async function walkTree(root: string): Promise<{ files: string[]; links: string[]; other: string[] }> {
  const files: string[] = [], links: string[] = [], other: string[] = [];
  const rel = (path: string): string => relative(root, path).split(sep).join('/');
  async function walk(dir: string): Promise<void> {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      // `.git` is a folder in a clone and a one-line file in a linked worktree; neither is part of the published tree. Only a regular file at the root is skipped as a file:
      // a link named `.git` or a file `.git` deeper in the tree is still refused or audited.
      if (SKIP_DIRS.has(entry.name) && (entry.isDirectory() || (entry.name === '.git' && dir === root && entry.isFile()))) continue;
      const info = await lstat(path);
      if (info.isSymbolicLink() || entry.isSymbolicLink()) links.push(rel(path));
      else if (info.isDirectory()) await walk(path);
      else if (info.isFile()) files.push(rel(path));
      else other.push(rel(path));
    }
  }
  await walk(root);
  return { files: files.sort(), links: links.sort(), other: other.sort() };
}

/** All regular files below `root` as `/`-separated relative paths (links are not followed; see walkTree). */
export async function listFiles(root: string): Promise<string[]> { return (await walkTree(root)).files; }

/** A link or junction is refused by its name without being followed: its target may lie outside the tree, and what the audit would read through it is not what is published. */
export function auditLinks({ links = [], other = [] }: { readonly links?: readonly string[]; readonly other?: readonly string[] }): string[] {
  return [...links.map((path) => `${path}: symbolic link or junction (refused by its name, not followed)`), ...other.map((path) => `${path}: neither a regular file nor a folder (refused by its name)`)];
}

/**
 * Violations of the NAMES of paths (not of their content): the private and work-tag markers apply to a path exactly as to a line of text, internal stage
 * codes are refused in every path, and the test-name words in test files. Pure over a path list; entries of NAME_EXCEPTIONS are skipped.
 */
export function auditPaths(paths: readonly string[]): string[] {
  const violations: string[] = [];
  for (const path of paths) {
    if (Object.hasOwn(NAME_EXCEPTIONS, path)) continue;
    for (const pattern of PRIVATE_MARKERS) if (pattern.test(path)) violations.push(`${path}: private marker in the path name ${pattern.source}`);
    if (CODE_AREAS.includes(path.split('/')[0] as string)) for (const pattern of CODE_MARKERS) if (pattern.test(path)) violations.push(`${path}: work tag in the path name ${pattern.source}`);
    // The npm lock file at the root has a fixed name given by the tool; it is not a work-package label (`package-lock`), and no other path is exempt.
    for (const pattern of STAGE_NAME_PATTERNS) if (path !== TOOL_FILE_LOCK && pattern.test(path)) violations.push(`${path}: stage code in the path name ${pattern.source}`);
    if (TEST_AREAS.includes(path.split('/')[0] as string)) for (const pattern of TEST_NAME_WORDS) if (pattern.test(path)) violations.push(`${path}: test file named after a review or a slice (${pattern.source}); name it after the behaviour it verifies`);
  }
  return violations;
}

/**
 * Violations over a file list. `read(path)` returns the file text; binary files are skipped by extension. Path names are audited too (auditPaths).
 */
export async function auditFiles(paths: readonly string[], read: (path: string) => Promise<string>): Promise<{ violations: string[]; subject: string[] }> {
  const violations = auditPaths(paths);
  const subject: string[] = [];
  for (const path of paths) {
    if (ALLOWED_BINARY.includes(path)) continue;
    const script = FOREIGN_SOURCE.test(path);
    if (script) violations.push(`${path}: the project has no JavaScript sources (a .js, .mjs, .cjs, .jsx, .tsx, .cts or .mts file that is not a declaration is refused by its name; sources are .ts files)`);
    else if (!isTextPath(path)) { violations.push(`${path}: unexpected binary file (refused by its path, not read)`); continue; }
    const text = await read(path);
    if (text.includes('\u0000') || text.includes('\ufffd')) violations.push(`${path}: not valid UTF-8 text (NUL or replacement character)`);
    if (text.charCodeAt(0) === 0xfeff) violations.push(`${path}: BOM`);
    if (text.includes('\r')) violations.push(`${path}: CR in text (LF required)`);
    const inCode = CODE_AREAS.includes(path.split('/')[0] as string);
    const lines = text.split('\n');
    // The labels are looked for in every script of the code areas, a refused JavaScript file included (it is read above for the same reason).
    if (inCode && /\.(?:mjs|mts|js|cjs|ts)$/i.test(path)) {
      const anchors = LABEL_EXCEPTIONS.filter(([where]) => where === path).map(([, anchor]) => anchor);
      for (const key of new Set(labelFindings(text, anchors).map(({ line, kind }) => `${line}\u0000${kind}`))) {
        const [line, kind] = key.split('\u0000');
        violations.push(`${path}:${line}: requirement or test label in a ${kind} (describe the behaviour, not the label)`);
      }
    }
    lines.forEach((line, index) => {
      for (const pattern of PRIVATE_MARKERS) if (pattern.test(line) && !(path === '.gitignore' && pattern === DUMP_MARKER)) violations.push(`${path}:${index + 1}: private marker ${pattern.source}`);
      if (inCode) for (const pattern of CODE_MARKERS) if (pattern.test(line)) violations.push(`${path}:${index + 1}: work tag ${pattern.source}`);
      for (const [label, pattern] of PROCESS_MARKERS) {
        // An exception covers only its anchor text: the anchor is cut out of the line, so another marker on the same line is still reported.
        let rest = line;
        for (const [where, anchor, kind] of PROCESS_EXCEPTIONS) if (where === path && kind === label) rest = rest.split(anchor).join(' ');
        if (!pattern.test(rest)) continue;
        violations.push(`${path}:${index + 1}: process trace (${label}) ${pattern.source}`);
      }
      for (const pattern of SUBJECT_WORDS) if (pattern.test(line)) subject.push(`${path}:${index + 1}`);
    });
  }
  return { violations, subject };
}

export async function auditTree(root: string): Promise<{ violations: string[]; subject: string[] }> {
  const { files, links, other } = await walkTree(root);
  const audit = await auditFiles(files, (path) => readFile(join(root, path), 'utf8'));
  // The names of links are audited like any path: a link named after a private marker is reported for both reasons.
  return { ...audit, violations: [...auditLinks({ links, other }), ...auditPaths([...links, ...other]), ...audit.violations] };
}
