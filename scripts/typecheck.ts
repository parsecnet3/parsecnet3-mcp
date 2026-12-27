// The type check of the project (`npm run typecheck`): the compiler runs on `tsconfig.json` exactly as `tsc --noEmit -p tsconfig.json` would, with one difference.
// The files that are still untyped JavaScript inside `.ts` files are listed in `exclude` (the typing backlog, see test/typing-backlog.test.ts). `tsc` pulls such a file
// back into the program whenever a typed file imports it and then reports its errors; here the diagnostics located in a backlog file are not reported, everything else
// is: every typed file, the declaration files, the compiler options and the global diagnostics. The list only shrinks; a backlog file is typed, not suppressed.
import { posix, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const root = fileURLToPath(new URL('../', import.meta.url));
const normalize = (path: string): string => path.replaceAll('\\', '/');

const formatHost: ts.FormatDiagnosticsHost = {
  getCurrentDirectory: () => root,
  getCanonicalFileName: (name) => (ts.sys.useCaseSensitiveFileNames ? name : name.toLowerCase()),
  getNewLine: () => '\n',
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function fail(diagnostics: readonly ts.Diagnostic[]): never {
  process.stderr.write(ts.formatDiagnostics(diagnostics, formatHost));
  process.exit(1);
}

const startup: ts.Diagnostic[] = [];
const parsed = ts.getParsedCommandLineOfConfigFile(resolve(root, 'tsconfig.json'), undefined, { ...ts.sys, onUnRecoverableConfigFileDiagnostic: (diagnostic) => { startup.push(diagnostic); } });
if (parsed === undefined || startup.length > 0 || parsed.errors.length > 0) fail([...startup, ...(parsed?.errors ?? [])]);

const raw: unknown = parsed.raw;
const exclude: string[] = isRecord(raw) && Array.isArray(raw['exclude']) ? raw['exclude'].filter((item): item is string => typeof item === 'string') : [];
const roots = new Set(parsed.fileNames.map(normalize));
const isBacklog = (fileName: string): boolean => {
  const path = normalize(relative(root, fileName));
  return !path.startsWith('../') && !path.startsWith('node_modules/') && !/\.d\.[cm]?ts$/.test(path) && !roots.has(normalize(fileName)) && exclude.some((pattern) => posix.matchesGlob(path, pattern));
};

const program = ts.createProgram({ rootNames: parsed.fileNames, options: parsed.options });
const all = ts.getPreEmitDiagnostics(program);
const reported = all.filter((diagnostic) => diagnostic.file === undefined || !isBacklog(diagnostic.file.fileName));
if (reported.length > 0) fail(reported);

const hidden = all.length - reported.length;
const hiddenFiles = new Set(all.flatMap((diagnostic) => (diagnostic.file !== undefined && isBacklog(diagnostic.file.fileName) ? [diagnostic.file.fileName] : [])));
process.stdout.write(`typecheck: ${roots.size} files checked, 0 errors; not reported: ${hidden} diagnostics in ${hiddenFiles.size} files of the typing backlog\n`);
