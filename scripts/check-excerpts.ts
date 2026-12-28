// Detector of copied excerpts (second contour, explicit run only).
//   node scripts/check-excerpts.ts --source <file-or-folder> [--source <...>] [--tree <root>] [--min-words 8] [--min-chars 40] [--all-quotes]
// Reads the quoted passages of the local source (Markdown files; a folder is searched recursively; by default only lines that cite the vendor documentation, with --all-quotes every quote) and compares them with every text file of the public tree
// (by default the repository root; `.git`, `node_modules` and `.local` are skipped). Prints only the path of a file and the length of the longest shared run
// in words and characters, never any text. Every source named is mandatory. Exit codes: 0 nothing found, 1 a shared run found, 2 bad arguments, an unreadable source, a source
// without Markdown or one that contributes no usable fragment (no quoted passage, every passage below the thresholds or masked: "source N contributes no usable fragments"),
// an empty index or a public tree without text files. Also prints counts: source files, passages, index windows, public files, and per source files / passages / usable windows.
import { readdir, readFile, stat } from 'node:fs/promises';
import { join, relative, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { MIN_CHARS, MIN_WORDS, buildIndex, extractExcerpts, findRuns } from './lib/excerpts.ts';
import type { ExcerptIndex } from './lib/excerpts.ts';

/** The sources to read and the thresholds of the detector. */
export interface ExcerptOptions {
  readonly sources: readonly string[];
  readonly minWords?: number;
  readonly minChars?: number;
  readonly all?: boolean;
}
/** The result of `loadSources`: the index and the counts that are printed. */
export interface LoadedSources {
  readonly index: ExcerptIndex;
  readonly excerpts: Set<string>;
  readonly perSource: Array<{ files: number; passages: number; windows: number }>;
  readonly sourceFiles: number;
}
/** The result of `checkExcerpts`: counts and findings (paths and lengths only). */
export interface ExcerptReport {
  readonly sourceFiles: number;
  readonly perSource: LoadedSources['perSource'];
  readonly excerpts: number;
  readonly windows: number;
  readonly filesChecked: number;
  readonly findings: Array<{ path: string; runs: number; words: number; chars: number }>;
}

const USAGE = 'usage: node scripts/check-excerpts.ts --source <file-or-folder> [--source <...>] [--tree <root>] [--min-words <n>] [--min-chars <n>] [--all-quotes]';
const SKIP_DIRS = new Set(['.git', 'node_modules', '.local']);
const TEXT = /\.(mjs|mts|js|cjs|ts|md|json|yml|yaml|txt|svg|sh)$|^(LICENSE|NOTICE|DCO|CODEOWNERS|\.gitignore|\.gitattributes|\.editorconfig|\.node-version)$/;

/** Files below `path` (or `path` itself) accepted by `accept`, as absolute paths in a stable order. */
async function collect(path: string, accept: (name: string) => boolean): Promise<string[]> {
  const info = await stat(path);
  if (info.isFile()) return accept(path) ? [path] : [];
  const out: string[] = [];
  for (const entry of await readdir(path, { withFileTypes: true })) {
    if (entry.isDirectory()) { if (!SKIP_DIRS.has(entry.name)) out.push(...await collect(join(path, entry.name), accept)); } else if (entry.isFile() && accept(entry.name)) out.push(join(path, entry.name));
  }
  return out.sort();
}

/**
 * Reads the local sources and builds the index. EVERY source named is mandatory: each must hold a Markdown file and contribute at least one usable window to the index
 * (quoted passages that are long enough, after the normalization and the masking of interface identifiers and of the project's own stock phrases). A source that contributes nothing
 * is refused, not ignored: a clean result must never rest on a source that was silently empty. Messages name a source by its number only, never by its path.
 */
export async function loadSources({ sources, minWords = MIN_WORDS, minChars = MIN_CHARS, all = false }: ExcerptOptions): Promise<LoadedSources> {
  if (!Array.isArray(sources) || sources.length === 0 || sources.some((source) => typeof source !== 'string' || source.trim() === '')) throw new Error('a source path is empty (nothing to compare with)');
  const ownPhrases = (await readFile(new URL('./excerpts-own-phrases.txt', import.meta.url), 'utf8')).split('\n').filter((line) => line.trim() !== '' && !line.startsWith('#'));
  const excerpts = new Set<string>();
  const perSource: LoadedSources['perSource'] = [];
  let sourceFiles = 0;
  for (const [position, source] of sources.entries()) {
    const files = await collect(source, (name) => /\.md$/i.test(name));
    if (files.length === 0) throw new Error(`source ${position + 1} holds no Markdown file (nothing to compare with)`);
    const own = new Set<string>();
    for (const file of files) { sourceFiles += 1; for (const excerpt of extractExcerpts(await readFile(file, 'utf8'), { all })) own.add(excerpt); }
    // The usable windows of this source alone: the same index as the one built over all sources, so what is counted here is what can be found later.
    const alone = buildIndex([...own], { minWords, minChars, ownPhrases });
    const windows = alone.chars.size + alone.words.size;
    perSource.push({ files: files.length, passages: own.size, windows });
    if (windows === 0) throw new Error(`source ${position + 1} contributes no usable fragments (${own.size === 0 ? 'no quoted passages' : 'every passage is below the thresholds or is masked'}; nothing to compare with)`);
    for (const excerpt of own) excerpts.add(excerpt);
  }
  const index = buildIndex([...excerpts], { minWords, minChars, ownPhrases });
  if (index.chars.size === 0 && index.words.size === 0) throw new Error('the quoted passages leave an empty index after masking and thresholds (nothing to compare with)');
  return { index, excerpts, perSource, sourceFiles };
}

/** Compares the public tree with the sources; returns the findings (paths and lengths only). */
export async function checkExcerpts({ sources, tree, minWords = MIN_WORDS, minChars = MIN_CHARS, all = false }: ExcerptOptions & { readonly tree: string }): Promise<ExcerptReport> {
  const { index, excerpts, perSource, sourceFiles } = await loadSources({ sources, minWords, minChars, all });
  const findings: ExcerptReport['findings'] = [];
  const files = await collect(tree, (name) => TEXT.test(name));
  if (files.length === 0) throw new Error('the public tree holds no text file (nothing was compared)');
  for (const file of files) {
    const runs = findRuns(index, await readFile(file, 'utf8'));
    if (runs.length > 0) findings.push({ path: relative(tree, file).split(sep).join('/'), runs: runs.length, words: Math.max(...runs.map((run) => run.words)), chars: Math.max(...runs.map((run) => run.chars)) });
  }
  return { sourceFiles, perSource, excerpts: excerpts.size, windows: index.chars.size + index.words.size, filesChecked: files.length, findings };
}

/** Message safe to print: a file-system error carries the private path of the source, so only its code is kept. */
export function safeError(error: unknown): string {
  // The errors that reach this point are thrown by the file system or by this module, so they have the shape of an error with an optional code.
  return typeof (error as NodeJS.ErrnoException).code === 'string' ? `a source or the tree cannot be read (${(error as NodeJS.ErrnoException).code})` : (error as NodeJS.ErrnoException).message;
}

async function main(argv: readonly string[]): Promise<number> {
  const sources: string[] = [];
  let tree = fileURLToPath(new URL('../', import.meta.url));
  let minWords = MIN_WORDS, minChars = MIN_CHARS;
  let all = false;
  for (let i = 0; i < argv.length; i += 2) {
    const [arg, value] = [argv[i], argv[i + 1]];
    if (arg === '--all-quotes') { all = true; i -= 1; continue; }
    if (value === undefined || value.trim() === '' || value.startsWith('--')) { process.stderr.write(`${USAGE}\n`); return 2; }
    if (arg === '--source') sources.push(value);
    else if (arg === '--tree') tree = value;
    else if (arg === '--min-words' && /^\d+$/.test(value) && Number(value) >= 2) minWords = Number(value);
    else if (arg === '--min-chars' && /^\d+$/.test(value) && Number(value) >= 10) minChars = Number(value);
    else { process.stderr.write(`${USAGE}\n`); return 2; }
  }
  if (sources.length === 0) { process.stderr.write(`the detector needs a local source\n${USAGE}\n`); return 2; }
  let result: ExcerptReport;
  try { result = await checkExcerpts({ sources, tree, minWords, minChars, all }); } catch (error) {
    process.stderr.write(`${safeError(error)}\n`);
    return 2;
  }
  process.stdout.write(`source files: ${result.sourceFiles}, quoted passages: ${result.excerpts}, index windows: ${result.windows}, public files checked: ${result.filesChecked}\n`);
  result.perSource.forEach((item, i) => process.stdout.write(`source ${i + 1}: ${item.files} file(s), ${item.passages} passage(s), ${item.windows} usable window(s)\n`));
  for (const finding of result.findings) process.stdout.write(`${finding.path}: ${finding.words} words, ${finding.chars} characters (${finding.runs} run${finding.runs === 1 ? '' : 's'})\n`);
  process.stdout.write(result.findings.length === 0 ? 'no shared runs\n' : `${result.findings.length} file(s) share a run of at least ${minWords} words or ${minChars} characters with the source\n`);
  return result.findings.length === 0 ? 0 : 1;
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) process.exit(await main(process.argv.slice(2)));
