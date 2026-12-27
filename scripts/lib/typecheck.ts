// The type check of a repository folder (used by scripts/typecheck.ts and proven by test/typing-backlog.test.ts on synthetic trees).
// The compiler runs on `tsconfig.json` exactly as `tsc --noEmit -p tsconfig.json` would; the one difference is the typing backlog. `typing-backlog.txt` names, one exact
// path per line, the files that are still untyped JavaScript inside `.ts` files. The diagnostics located in those files are counted and not reported; every other
// diagnostic is reported: the typed files (including every new one, whatever imports it), the declaration files, the compiler options and the global ones.
// The list only shrinks: a slice that types its files removes them from the list and has to make `npm run typecheck` green without hiding them.
import { readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import type ts from 'typescript';

export const BACKLOG_FILE = 'typing-backlog.txt';
/** 0: nothing reported; 1: a diagnostic is reported; 2: the check itself cannot run (configuration, the list). */
export type TypecheckCode = 0 | 1 | 2;
export interface TypecheckResult { readonly code: TypecheckCode; readonly stdout: string; readonly stderr: string }
/** The TypeScript compiler API as the `typescript` package exports it; the caller supplies it, so a synthetic tree needs no `node_modules`. */
export type Compiler = typeof ts;

const AREAS = ['src/', 'test/', 'acceptance/', 'scripts/'] as const;

/** A path as the list writes it: `/`-separated and relative to the root, whatever the platform. */
export const posixPath = (path: string): string => path.replaceAll('\\', '/');

/**
 * The entries of the list text and the problems of its format. The format: one path per line, `/`-separated, a `.ts` file of `src/`, `test/`, `acceptance/` or `scripts/`,
 * sorted by code unit, no duplicate, no blank line, no comment, no wildcard (`*`, `?`, `{`, `}`, `[`, `]`, `!`), no backslash, one final line feed.
 */
export function parseBacklog(text: string): { readonly entries: string[]; readonly problems: string[] } {
  const problems: string[] = [];
  if (text.length > 0 && !text.endsWith('\n')) problems.push(`${BACKLOG_FILE}: the last line has no line feed`);
  if (text.includes('\r')) problems.push(`${BACKLOG_FILE}: carriage return (the file uses LF)`);
  const entries = text.length === 0 ? [] : text.replace(/\n$/, '').split('\n');
  entries.forEach((entry, index) => {
    const at = `${BACKLOG_FILE}:${index + 1}`;
    if (entry.trim() === '') problems.push(`${at}: blank line`);
    else if (entry !== entry.trim()) problems.push(`${at}: ${JSON.stringify(entry)} has leading or trailing space`);
    else if (/[*?{}[\]!\\]/.test(entry)) problems.push(`${at}: ${entry} holds a wildcard or a backslash (names must be exact, one file per line)`);
    else if (entry.startsWith('#')) problems.push(`${at}: ${entry} is a comment (the list has none)`);
    else if (!entry.endsWith('.ts') || entry.endsWith('.d.ts') || !AREAS.some((area) => entry.startsWith(area))) problems.push(`${at}: ${entry} is not a .ts file of src/, test/, acceptance/ or scripts/`);
  });
  if (new Set(entries).size !== entries.length) problems.push(`${BACKLOG_FILE}: duplicate entries`);
  if (entries.some((entry, index) => index > 0 && (entries[index - 1] ?? '') > entry)) problems.push(`${BACKLOG_FILE}: not sorted (plain code-unit order)`);
  return { entries, problems };
}

const fail = (code: TypecheckCode, lines: readonly string[]): TypecheckResult => ({ code, stdout: '', stderr: `${lines.join('\n')}\n` });

export function runTypecheck(root: string, compiler: Compiler): TypecheckResult {
  const formatHost: ts.FormatDiagnosticsHost = {
    getCurrentDirectory: () => root,
    getCanonicalFileName: (name) => name,
    getNewLine: () => '\n',
  };

  let text: string;
  try { text = readFileSync(join(root, BACKLOG_FILE), 'utf8'); } catch { return fail(2, [`${BACKLOG_FILE}: cannot be read`]); }
  const backlog = parseBacklog(text);
  if (backlog.problems.length > 0) return fail(2, backlog.problems);

  const startup: ts.Diagnostic[] = [];
  const parsed = compiler.getParsedCommandLineOfConfigFile(join(root, 'tsconfig.json'), undefined, { ...compiler.sys, onUnRecoverableConfigFileDiagnostic: (diagnostic) => { startup.push(diagnostic); } });
  if (parsed === undefined || startup.length > 0 || parsed.errors.length > 0) {
    return { code: 2, stdout: '', stderr: compiler.formatDiagnostics([...startup, ...(parsed?.errors ?? [])], formatHost) };
  }

  const roots = new Set(parsed.fileNames.map((name) => posixPath(relative(root, name))));
  const unknown = backlog.entries.filter((entry) => !roots.has(entry));
  if (unknown.length > 0) return fail(2, unknown.map((entry) => `${BACKLOG_FILE}: ${entry} is not an existing .ts file of the project (exact name, as the include patterns find it)`));
  const listed = new Set(backlog.entries);
  const isListed = (diagnostic: ts.Diagnostic): boolean => diagnostic.file !== undefined && listed.has(posixPath(relative(root, diagnostic.file.fileName)));

  const all = compiler.getPreEmitDiagnostics(compiler.createProgram({ rootNames: parsed.fileNames, options: parsed.options }));
  // Only a diagnostic located in a listed file is hidden; a diagnostic without a file (global, options, declarations) is always reported.
  const reported = all.filter((diagnostic) => !isListed(diagnostic));
  if (reported.length > 0) return { code: 1, stdout: '', stderr: compiler.formatDiagnostics(reported, formatHost) };

  const hiddenFiles = new Set(all.flatMap((diagnostic) => (diagnostic.file !== undefined ? [diagnostic.file.fileName] : [])));
  return { code: 0, stdout: `typecheck: ${roots.size - listed.size} files checked, 0 errors; not reported: ${all.length} diagnostics in ${hiddenFiles.size} files of the typing backlog\n`, stderr: '' };
}
