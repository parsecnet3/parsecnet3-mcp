// Shared reading of the source tree for the hygiene gates (test/hygiene.test.mjs, test/kernel-hygiene.test.mjs, test/operations-graph.test.mjs) and the rules that need a
// synthetic tree to be proven. The tree is read with the one discovery module (scripts/lib/source-files.ts): `.mjs` and `.ts` files are the same kind of source, a module that
// exists in both is an error, and every rule is written over logical names (the path without its extension), so a renamed file stays under the same rule.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { listSourceFiles, logicalName } from '../../scripts/lib/source-files.ts';

/** A source directory: its files (with their real extensions, `/`-separated, sorted) and the readers that return comment-free code. */
export interface SourceTree {
  readonly root: string;
  readonly files: readonly string[];
  /** Code without block comments and full-line comments. */
  read(file: string): string;
  /** Code without any comments, trailing ones after a statement mark included. */
  code(file: string): string;
}

const stripHead = (text: string): string => text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
const stripAll = (text: string): string => stripHead(text).replace(/(?<=[;{}),])\s+\/\/.*$/gm, '');

/** The sources below `root` (refuses a module that exists in two extensions). */
export function loadSourceTree(root: string): SourceTree {
  const files = listSourceFiles(root);
  const text = (file: string): string => readFileSync(join(root, ...file.split('/')), 'utf8');
  return { root, files, read: (file) => stripHead(text(file)), code: (file) => stripAll(text(file)) };
}

/** The file of a logical name (`kernel/transport`), or undefined. */
export const fileOf = (tree: SourceTree, name: string): string | undefined => tree.files.find((file) => logicalName(file) === name);

/** The specifier of a relative import without its source extension (`./declare.ts` and `./declare.mjs` are both `./declare`). */
export const logicalSpecifier = (spec: string): string => logicalName(spec);

const WORD = /[\p{L}\p{N}_$]/u;

/**
 * The specifier of the static import or re-export clause that starts right after the keyword at `from`, with the position of its opening quote; null when the statement
 * has no module specifier (`export const …`, `import(…)`, `import.meta`). The clause is read token by token, so the names it binds may be written in any alphabet
 * (`import процесс from 'node:child_process'`), as `{ 'string name' as x }` or over several lines; the specifier is the string right after the word `from`, or the first
 * token of an `import` (the side-effect form).
 */
function clauseSpecifier(text: string, keyword: 'import' | 'export', from: number): { spec: string; at: number } | null {
  let previousWord = '';
  let first = true;
  for (let index = from; index < text.length;) {
    const char = text.charAt(index);
    if (/\s/.test(char)) { index += 1; continue; }
    if (text.startsWith('//', index)) { const end = text.indexOf('\n', index); index = end < 0 ? text.length : end; continue; }
    if (text.startsWith('/*', index)) { const end = text.indexOf('*/', index + 2); index = end < 0 ? text.length : end + 2; continue; }
    if (char === '\'' || char === '"') {
      let end = index + 1;
      while (end < text.length && text.charAt(end) !== char && text.charAt(end) !== '\n') end += text.charAt(end) === '\\' ? 2 : 1;
      if (text.charAt(end) !== char) return null;
      if ((keyword === 'import' && first) || previousWord === 'from') return { spec: text.slice(index + 1, end), at: index };
      previousWord = '';
      first = false;
      index = end + 1;
      continue;
    }
    if (WORD.test(char)) {
      let end = index;
      while (end < text.length && WORD.test(text.charAt(end))) end += 1;
      const word = text.slice(index, end);
      if (word === 'import' || word === 'export') return null;
      previousWord = word;
      first = false;
      index = end;
      continue;
    }
    if (char === ';' || char === '(' || char === '=' || char === '`' || char === '.') return null;
    previousWord = '';
    first = false;
    index += 1;
  }
  return null;
}

/**
 * Static imports and re-exports of a text, in the order imports first, then re-exports: both kinds of quotes, side-effect imports, `export * from`, named and
 * `export type {…} from`, whatever the alphabet of the bound names. Dynamic `import(…)` has no clause and is refused by its own rules.
 */
export function specifiers(text: string): string[] {
  const imports: string[] = [];
  const reexports: string[] = [];
  const seen = new Set<number>();
  for (const match of text.matchAll(/(?<![\p{L}\p{N}_$.])(import|export)(?![\p{L}\p{N}_$])/gu)) {
    const keyword = match[1] === 'import' ? 'import' : 'export';
    const found = clauseSpecifier(text, keyword, match.index + keyword.length);
    if (found === null || seen.has(found.at)) continue;
    seen.add(found.at);
    (keyword === 'import' ? imports : reexports).push(found.spec);
  }
  return [...imports, ...reexports];
}
/** Normalisation of built-in modules: `node:fs/promises`, `fs/promises`, `node:fs` → `fs`. Relative and absolute specifiers → null. */
export function builtin(spec: string): string | null {
  if (spec.startsWith('.') || spec.startsWith('/')) return null;
  return spec.replace(/^node:/, '').split('/')[0] ?? null;
}

const FORBIDDEN_MODULES = ['node:child_process', 'child_process', 'node:vm', 'node:worker_threads', 'node:cluster', 'node:net', 'node:http', 'node:http2', 'node:dgram', 'node:dns', 'node:tls', 'node:inspector', 'node:repl', 'node:module', 'node:os'];

/** Problems of the first hygiene rule: no command execution, eval, dynamic import, workers, VM and network modules outside the kernel transport. */
export function forbiddenCodeProblems(tree: SourceTree): string[] {
  const problems: string[] = [];
  for (const file of tree.files) {
    const text = tree.read(file);
    const imports = specifiers(text);
    const isTransport = logicalName(file) === 'kernel/transport';
    // The explicitly allowed outgoing HTTP is in kernel/transport only; there too is the one narrow exception for node:tls, the named import getCACertificates
    // (trust of an instance = the roots of the process + the certificates of tls-ca-file); it opens no TLS connection itself.
    for (const spec of imports) if (FORBIDDEN_MODULES.includes(spec) && !(isTransport && (spec === 'node:http' || spec === 'node:tls'))) problems.push(`${file}: forbidden module ${spec}`);
    if (imports.includes('node:tls') && !/import\s*\{\s*getCACertificates\s*\}\s*from\s*'node:tls'\s*;/.test(text)) problems.push(`${file}: node:tls is allowed only as the named import getCACertificates`);
    if (/\beval\s*\(/.test(text)) problems.push(`${file}: eval`);
    if (/new\s+Function\s*\(/.test(text)) problems.push(`${file}: new Function`);
    if (/\bimport\s*\(/.test(text)) problems.push(`${file}: dynamic import`);
    if (/\bprocess\.(binding|dlopen|kill|chdir|exit)\b/.test(text)) problems.push(`${file}: dangerous process.*`);
    if (/\bfetch\s*\(|XMLHttpRequest|WebSocket|\.connect\s*\(/.test(text)) problems.push(`${file}: a network call`);
  }
  return problems;
}

const EVERYWHERE_BANNED = new Set(['child_process', 'vm', 'worker_threads', 'cluster', 'net', 'dns', 'dgram', 'os', 'module', 'inspector', 'repl', 'http2', 'wasi', 'v8', 'perf_hooks']);
const ALLOWED_BUILTIN_OWNERS: Readonly<Record<string, readonly string[]>> = { http: ['kernel/transport'], https: ['kernel/transport'], tls: ['kernel/transport'], fs: ['kernel/config-file'] };
const dynamicOrRequire = /\bimport\s*\(|\brequire\s*\(|\bcreateRequire\b/;

/** Problems of the strict import rule: http/https/tls only in kernel/transport, fs only in kernel/config-file, sockets and DNS nowhere, no dynamic import or require. */
export function builtinImportProblems(tree: SourceTree): string[] {
  const problems: string[] = [];
  const transport = fileOf(tree, 'kernel/transport');
  if (transport === undefined) problems.push('kernel/transport: the module is missing');
  else if (!/import\s*\{\s*getCACertificates\s*\}\s*from\s*'node:tls'\s*;/.test(tree.code(transport))) problems.push('kernel/transport: node:tls is allowed only as the named import getCACertificates');
  for (const file of tree.files) {
    const text = tree.code(file);
    if (dynamicOrRequire.test(text)) problems.push(`${file}: dynamic import or require`);
    for (const spec of specifiers(text)) {
      const name = builtin(spec);
      if (name === null) continue;
      if (EVERYWHERE_BANNED.has(name)) problems.push(`${file}: forbidden module ${spec}`);
      const owners = ALLOWED_BUILTIN_OWNERS[name];
      if (owners !== undefined && !owners.includes(logicalName(file))) problems.push(`${file}: ${spec} is allowed only in ${owners.join(', ')}`);
    }
  }
  return problems;
}

const SERVICE_MODULES = ['declare', 'bind', 'index'];

/** The operation modules of the layer (`operations/<SdkName>.<ext>`), as paths relative to `operations/`. */
export const operationModules = (tree: SourceTree): string[] => tree.files.filter((file) => file.startsWith('operations/')).map((file) => file.slice('operations/'.length)).filter((name) => !SERVICE_MODULES.includes(logicalName(name)));

/**
 * Problems of the layer rule: an operation module is named after an SDK name (capital letter, no subfolders) and imports only `./declare`, written with the extension of the
 * file that exists (`./declare.mjs` when the tree has `declare.mjs`, `./declare.ts` when it has `declare.ts`): a path to a file that is not there, or without an extension, is an error.
 */
export function operationModuleProblems(tree: SourceTree): string[] {
  const problems: string[] = [];
  const declareFile = fileOf(tree, 'operations/declare');
  if (declareFile === undefined) problems.push('operations/declare: the module is missing');
  const expected = declareFile === undefined ? undefined : `./${declareFile.slice('operations/'.length)}`;
  for (const name of operationModules(tree)) {
    if (!/^[A-Z][A-Za-z0-9]*\.(?:mjs|ts)$/.test(name)) problems.push(`operations/${name}: not an <SdkName> module`);
    const found = specifiers(tree.code(`operations/${name}`));
    if (expected !== undefined && (found.length !== 1 || found[0] !== expected)) problems.push(`operations/${name}: imports ${JSON.stringify(found)} instead of only ${expected}`);
  }
  return problems;
}
