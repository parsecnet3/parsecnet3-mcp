// Shared reading of the source tree for the hygiene gates (test/hygiene.test.ts, test/kernel-hygiene.test.ts, test/operations-graph.test.ts) and the rules that need a
// synthetic tree to be proven. The tree is read with the one discovery module (scripts/lib/source-files.ts): `.mjs` and `.ts` files are the same kind of source, a module that
// exists in both is an error, and every rule is written over logical names (the path without its extension), so a renamed file stays under the same rule.
import { readFileSync } from 'node:fs';
import { join, posix } from 'node:path';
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

/**
 * The sources below `root` (refuses a module that exists in two extensions). A tree of the project is read as `loadSourceTree(<repository root>, 'src')`: `area` is the path below the
 * trusted root, and every folder of it (`src` itself included) is checked, so a link or a junction in the place of `src/` is refused. A synthetic tree is the root itself.
 */
export function loadSourceTree(root: string, area = ''): SourceTree {
  const files = listSourceFiles(root, { area });
  const base = area === '' ? root : join(root, ...area.split('/'));
  const text = (file: string): string => readFileSync(join(base, ...file.split('/')), 'utf8');
  return { root: base, files, read: (file) => stripHead(text(file)), code: (file) => stripAll(text(file)) };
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

/** Between a callee and its `(`: white space and `// comments` that run to the end of the line (block comments are removed before the text is checked), so `import // note` + newline + `('x')` is still a call. */
const GAP = String.raw`(?:\s|//[^\n]*(?:\n|$))*`;
const CALL_IMPORT = new RegExp(String.raw`\bimport${GAP}\(`);
const CALL_EVAL = new RegExp(String.raw`\beval${GAP}\(`);
const CALL_NEW_FUNCTION = new RegExp(String.raw`new\s+Function${GAP}\(`);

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
    if (CALL_EVAL.test(text)) problems.push(`${file}: eval`);
    if (CALL_NEW_FUNCTION.test(text)) problems.push(`${file}: new Function`);
    if (CALL_IMPORT.test(text)) problems.push(`${file}: dynamic import`);
    if (/\bprocess\.(binding|dlopen|kill|chdir|exit)\b/.test(text)) problems.push(`${file}: dangerous process.*`);
    if (/\bfetch\s*\(|XMLHttpRequest|WebSocket|\.connect\s*\(/.test(text)) problems.push(`${file}: a network call`);
  }
  return problems;
}

const EVERYWHERE_BANNED = new Set(['child_process', 'vm', 'worker_threads', 'cluster', 'net', 'dns', 'dgram', 'os', 'module', 'inspector', 'repl', 'http2', 'wasi', 'v8', 'perf_hooks']);
const ALLOWED_BUILTIN_OWNERS: Readonly<Record<string, readonly string[]>> = { http: ['kernel/transport'], https: ['kernel/transport'], tls: ['kernel/transport'], fs: ['kernel/config-file'] };
const dynamicOrRequire = new RegExp(`${CALL_IMPORT.source}|\\brequire\\s*\\(|\\bcreateRequire\\b`);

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

/** A local import of a file: the specifier as written and the logical name (path without extension, from the root of the tree) of the file it names, or null when no such file exists (`why` tells the reason). */
export interface Edge { readonly spec: string; readonly target: string | null; readonly why?: string }

/** A specifier that names a file by an address and not by a package or built-in name: `file:`, `/…`, `\…`, `C:\…` or any backslash. Such an import can load a module the tree does not show. */
const ABSOLUTE_FILE = /^(?:file:|[\\/]|[A-Za-z]:[\\/])|\\/i;

/** Whether the folder `path` (`/`-separated, from the root of the tree) exists: some file of the tree lies below it. */
const folderExists = (tree: SourceTree, path: string): boolean => path === '' || tree.files.some((file) => file.startsWith(`${path}/`));

/**
 * The file a relative specifier names, resolved the way a file system resolves it and not by text alone: every folder named before a `..` must exist in the tree (`./absent/../x.ts`
 * is not `./x.ts`), the result must be the exact path of a file of the tree, extension and case included, and the path never leaves the tree. A query (`?`), a fragment (`#`), a
 * percent sign (an encoded dot or slash) or a backslash is refused: the loader would read it as something other than the path it looks like.
 */
function resolveRelative(tree: SourceTree, file: string, spec: string): Edge {
  const refuse = (why: string): Edge => ({ spec, target: null, why });
  if (!/^\.\.?(?:\/|$)/.test(spec)) return refuse('not a relative path');
  if (/[?#%]/.test(spec)) return refuse('a query, a fragment or a percent-encoding in the specifier');
  const folder = posix.dirname(file);
  const stack = folder === '.' ? [] : folder.split('/');
  const parts = spec.split('/');
  for (const [index, part] of parts.entries()) {
    const last = index === parts.length - 1;
    if (part === '.') continue;
    if (part === '') { if (last) return refuse('names a folder'); return refuse('an empty segment'); }
    if (part === '..') {
      if (stack.length === 0) return refuse('leaves the tree');
      stack.pop();
      continue;
    }
    stack.push(part);
    if (!last && !folderExists(tree, stack.join('/'))) return refuse(`the folder ${stack.join('/')}/ does not exist`);
  }
  const path = stack.join('/');
  return tree.files.includes(path) ? { spec, target: logicalName(path) } : refuse('no such file, or the other extension of an existing module');
}

/**
 * The local imports and re-exports of a file, resolved against the files that really exist (see `resolveRelative`). A specifier that names a missing file, or the other extension of an
 * existing module (`./errors.ts` when the tree has `errors.mjs`), has no target: Node would fail to load it, so no gate may compare it with an expectation after dropping the extension.
 * An absolute file address is an edge without a target as well, so that it cannot be an import that every rule overlooks. Built-in and package specifiers (`node:fs`, `undici`) are no
 * local edges and are handled by the rules about built-in modules, as before. The one exception is `import type … from '<…>/contracts/kernel.d.mts'` (see `contractTypeImports`): it is
 * no edge, because the declaration file holds no code and the import is erased before Node loads the module; any other import of that file is an edge without a target.
 */
export function edgesOf(tree: SourceTree, file: string): Edge[] {
  const code = tree.code(file);
  const typeOnlyLeft = new Map<string, number>();
  return specifiers(code).filter((spec) => spec.startsWith('.') || ABSOLUTE_FILE.test(spec)).flatMap((spec): Edge[] => {
    if (!namesContract(file, spec)) return [spec.startsWith('.') ? resolveRelative(tree, file, spec) : { spec, target: null, why: 'an absolute file address' }];
    const left = typeOnlyLeft.get(spec) ?? contractTypeImports(code, spec);
    typeOnlyLeft.set(spec, Math.max(0, left - 1));
    return left > 0 ? [] : [{ spec, target: null, why: 'the contract declaration file may only be imported with `import type`' }];
  });
}

/** The declaration file of the kernel contract, below the project root and next to `src/` (the root of a source tree). */
const CONTRACT_FILE = '../contracts/kernel.d.mts';

/** Whether `spec`, written exactly as `(../)+contracts/kernel.d.mts`, names the contract declaration file from `file` (a path below the root of the source tree). */
const namesContract = (file: string, spec: string): boolean => /^(?:\.\.\/)+contracts\/kernel\.d\.mts$/.test(spec) && posix.normalize(posix.join(posix.dirname(file), spec)) === CONTRACT_FILE;

/**
 * How many times `code` imports `spec` (the contract) as `import type { … } from` or `import type * as x from`. Other forms — `import { type X }`, `import x`, `import 'spec'`, `export type … from` —
 * are not counted: the first keeps a runtime import under `verbatimModuleSyntax`, which Node would try to load as a module, and the others are no type-only import at all.
 */
function contractTypeImports(code: string, spec: string): number {
  const escaped = spec.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
  return [...code.matchAll(new RegExp(String.raw`(?<![\p{L}\p{N}_$.])import\s+type\s+(?:\*\s+as\s+[\p{L}\p{N}_$]+|\{[^{}]*\})\s+from\s*(['"])${escaped}\1`, 'gu'))].length;
}

/** Every local import of the tree that names no existing file, with the reason (see `edgesOf`). */
export function unresolvedEdgeProblems(tree: SourceTree): string[] {
  return tree.files.flatMap((file) => edgesOf(tree, file).filter((edge) => edge.target === null).map((edge) => `${file}: ${edge.spec} names no file of the tree (${edge.why ?? 'no such file'})`));
}

const SHARED = ['shared', 'errors'];
/** Module of the kernel → the modules it may import (its own helper files `<module>-*` and `<module>.generated` are always allowed); names are relative to `kernel/`. */
export const KERNEL_DEPS: Readonly<Record<string, readonly string[]>> = Object.freeze({
  xml: [...SHARED], soap: ['xml', 'types', ...SHARED], types: ['xml', ...SHARED], schema: ['types', ...SHARED], 'wsdl-types': ['shared'],
  errors: ['shared'], annotations: [...SHARED], limits: [...SHARED], refs: [...SHARED],
  session: ['xml', 'soap', 'types', 'refs', 'limits', ...SHARED], pagination: ['limits', ...SHARED],
  operation: ['types', 'schema', 'xml', 'annotations', 'session', 'session-keys-binary', 'refs', 'pagination', 'limits', 'wsdl-types', ...SHARED],
  config: ['limits', 'revision', '../registry', ...SHARED], 'config-file': [...SHARED], transport: ['limits', ...SHARED], 'rpc-tools': [...SHARED],
  revision: ['shared', '../v2/inventory'],
});
export const KERNEL_MODULES: readonly string[] = Object.freeze([...Object.keys(KERNEL_DEPS), 'bootstrap']);
/** The module a file of the kernel belongs to (`types-table` → `types`), or undefined. */
export const kernelOwnerOf = (name: string): string | undefined => (KERNEL_MODULES.includes(name) ? name : [...KERNEL_MODULES].sort((a, b) => b.length - a.length).find((module) => name.startsWith(`${module}-`) || name.startsWith(`${module}.`)));

/**
 * Problems of the dependency graph of the kernel: each module imports only what `KERNEL_DEPS` allows for its owner, nobody imports `index` or `bootstrap`, `index` imports every
 * module, and every relative import names a file that exists (compared as the exact path, never after dropping the extension).
 */
export function kernelGraphProblems(tree: SourceTree, deps: Readonly<Record<string, readonly string[]>> = KERNEL_DEPS): string[] {
  const problems = unresolvedEdgeProblems(tree);
  const modules = [...Object.keys(deps), 'bootstrap'];
  const owner = (name: string): string | undefined => (modules.includes(name) ? name : [...modules].sort((a, b) => b.length - a.length).find((module) => name.startsWith(`${module}-`) || name.startsWith(`${module}.`)));
  for (const file of tree.files.filter((item) => item.startsWith('kernel/') && !item.slice(7).includes('/'))) {
    const name = logicalName(file).slice(7);
    if (name === 'index' || name === 'shared') continue;
    const mine = owner(name);
    if (mine === undefined) { problems.push(`kernel/${name}: no owner module (helper files are named <module>-*)`); continue; }
    for (const edge of edgesOf(tree, file)) {
      if (edge.target === null) continue;
      const target = posix.relative('kernel', edge.target);
      if (['index', 'bootstrap'].includes(target) || target.endsWith('/index')) problems.push(`${file}: imports ${edge.spec} (index and bootstrap are linked by the integrator)`);
      if (mine === 'bootstrap') continue;
      const own = target.startsWith(`${mine}-`) || target.startsWith(`${mine}.`) || target === mine;
      if (!own && !(deps[mine] ?? []).includes(target)) problems.push(`${file}: the dependency ${edge.spec} is outside the graph of the module ${mine}`);
    }
  }
  const index = fileOf(tree, 'kernel/index');
  if (index === undefined) problems.push('kernel/index: the module is missing');
  else {
    const linked = edgesOf(tree, index).map((edge) => edge.target);
    for (const name of modules) if (!linked.includes(`kernel/${name}`)) problems.push(`kernel/index does not link ${name}`);
  }
  for (const file of tree.files) {
    if (logicalName(file) === 'kernel/index' || logicalName(file) === 'server') continue;
    if (edgesOf(tree, file).some((edge) => edge.target === 'kernel/index' || edge.spec === './index')) problems.push(`${file}: imports index`);
  }
  return problems;
}

/** Problems of the direction of the type layer: `types` and `xml` never import `soap`; `wsdl-types` imports nothing of the executor layer. Edges that name no file are problems too. */
export function kernelLayerEdgeProblems(tree: SourceTree): string[] {
  const problems: string[] = [];
  const rules: ReadonlyArray<readonly [RegExp, RegExp, string]> = [
    [/^kernel\/(?:types|xml)(?:[-.][\w.-]*)?$/, /(?:^|\/)soap(?:[-.][\w.-]*)?$/, 'imports soap'],
    [/^kernel\/wsdl-types(?:[-.][\w.-]*)?$/, /(?:^|\/)(?:operation|session|refs|pagination)(?:[-.][\w.-]*)?$/, 'wsdl-types imports the layer above'],
  ];
  for (const [owner, forbidden, message] of rules) {
    for (const file of tree.files.filter((item) => owner.test(logicalName(item)))) {
      for (const edge of edgesOf(tree, file)) {
        if (edge.target === null) problems.push(`${file}: ${edge.spec} names no file of the tree`);
        else if (forbidden.test(edge.target)) problems.push(`${file}: ${message} (${edge.spec})`);
      }
    }
  }
  return problems;
}

/** Problems of the services of the operations layer: `declare` imports nothing, `bind` exactly three modules of the kernel, `index` exactly the operation modules once each, in alphabetical order. */
export function operationsServiceEdgeProblems(tree: SourceTree): string[] {
  const problems: string[] = [];
  const declare = fileOf(tree, 'operations/declare');
  const bind = fileOf(tree, 'operations/bind');
  const index = fileOf(tree, 'operations/index');
  if (declare === undefined || bind === undefined || index === undefined) return ['operations: declare, bind and index must all exist'];
  if (specifiers(tree.code(declare)).length !== 0) problems.push(`${declare}: imports something, it must import nothing`);
  const bound = edgesOf(tree, bind);
  const boundTargets = bound.map((edge) => edge.target).sort();
  if (specifiers(tree.code(bind)).length !== 3 || JSON.stringify(boundTargets) !== JSON.stringify(['kernel/operation', 'kernel/types', 'kernel/wsdl-types'])) {
    problems.push(`${bind}: imports ${JSON.stringify(specifiers(tree.code(bind)))} (resolved to ${JSON.stringify(boundTargets)}) instead of exactly kernel/operation, kernel/types and kernel/wsdl-types that exist`);
  }
  const imported = specifiers(tree.code(index));
  const expected = operationModules(tree).map((name) => `./${name}`);
  if (JSON.stringify(imported) !== JSON.stringify(expected)) problems.push(`${index}: imports ${JSON.stringify(imported)} instead of exactly the operation modules ${JSON.stringify(expected)}`);
  if (JSON.stringify(imported) !== JSON.stringify([...imported].sort())) problems.push(`${index}: the imports are not in alphabetical order`);
  for (const edge of edgesOf(tree, index)) if (edge.target === null) problems.push(`${index}: ${edge.spec} names no file of the tree`);
  return problems;
}

/** Problems of who imports the operations layer: only `registry` (index and bind) and `kernel/bootstrap-internal` (bind); the registry never imports an operation module directly. */
export function operationsUserProblems(tree: SourceTree): string[] {
  const problems = unresolvedEdgeProblems(tree);
  const users: string[] = [];
  for (const file of tree.files.filter((item) => !item.startsWith('operations/'))) {
    for (const edge of edgesOf(tree, file)) {
      if (edge.target === null ? /(?:^|[\\/])operations[\\/]/.test(edge.spec) : edge.target.startsWith('operations/')) users.push(`${logicalName(file)} → ${edge.target ?? `unresolved ${edge.spec}`}`);
    }
  }
  const expected = ['kernel/bootstrap-internal → operations/bind', 'registry → operations/bind', 'registry → operations/index'];
  if (JSON.stringify(users.sort()) !== JSON.stringify(expected)) problems.push(`the importers of the operations layer are ${JSON.stringify(users)} instead of ${JSON.stringify(expected)}`);
  const registry = fileOf(tree, 'registry');
  if (registry !== undefined && edgesOf(tree, registry).some((edge) => edge.target !== null && /^operations\/[A-Z]/.test(edge.target))) problems.push('registry imports an operation module directly, not through index');
  return problems;
}
