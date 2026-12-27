// Shared reading of the source tree for the hygiene gates (test/hygiene.test.ts, test/kernel-hygiene.test.ts, test/operations-graph.test.ts) and the rules that need a
// synthetic tree to be proven. The tree is read with the one discovery module (scripts/lib/source-files.ts): `.mjs` and `.ts` files are the same kind of source, a module that
// exists in both is an error, and every rule is written over logical names (the path without its extension), so a renamed file stays under the same rule.
import { readFileSync } from 'node:fs';
import { join, posix } from 'node:path';
import { listSourceFiles, logicalName } from '../../scripts/lib/source-files.ts';
import { type CodeUse, type ModuleReference, codeUses, dynamicLoads, moduleReferences, staticReferences, staticSpecifiers, stripComments, textMatchEnds, textTest } from './module-syntax.ts';

/** A source directory: its files (with their real extensions, `/`-separated, sorted) and the readers of a file: the whole text, and the text without comments in two grades. */
export interface SourceTree {
  readonly root: string;
  readonly files: readonly string[];
  /** The whole text of the file. Every rule about modules (imports, re-exports, `import()`, `require`) reads this one, through the syntax tree. */
  text(file: string): string;
  /** Code without block comments and full-line comments. The comments are the ones of the syntax tree, so a comment mark inside a string or a template cuts nothing. */
  read(file: string): string;
  /** Code without any comments, trailing ones after a statement mark included. */
  code(file: string): string;
}

/**
 * The sources below `root` (refuses a module that exists in two extensions). A tree of the project is read as `loadSourceTree(<repository root>, 'src')`: `area` is the path below the
 * trusted root, and every folder of it (`src` itself included) is checked, so a link or a junction in the place of `src/` is refused. A synthetic tree is the root itself.
 */
export function loadSourceTree(root: string, area = ''): SourceTree {
  const files = listSourceFiles(root, { area });
  const base = area === '' ? root : join(root, ...area.split('/'));
  const text = (file: string): string => readFileSync(join(base, ...file.split('/')), 'utf8');
  return { root: base, files, text, read: (file) => stripComments(text(file), 'head'), code: (file) => stripComments(text(file), 'all') };
}

/** The file of a logical name (`kernel/transport`), or undefined. */
export const fileOf = (tree: SourceTree, name: string): string | undefined => tree.files.find((file) => logicalName(file) === name);

/** The specifier of a relative import without its source extension (`./declare.ts` and `./declare.mjs` are both `./declare`). */
export const logicalSpecifier = (spec: string): string => logicalName(spec);

/** The specifiers of the static imports and re-exports of a text, imports first, then re-exports (the syntax tree is read by test/helpers/module-syntax.ts; no text search is made). */
export const specifiers = staticSpecifiers;

/** Normalisation of built-in modules: `node:fs/promises`, `fs/promises`, `node:fs` → `fs`. Relative and absolute specifiers → null. */
export function builtin(spec: string): string | null {
  if (spec.startsWith('.') || spec.startsWith('/')) return null;
  return spec.replace(/^node:/, '').split('/')[0] ?? null;
}

const DANGEROUS_PROCESS = ['binding', 'dlopen', 'kill', 'chdir', 'exit'];
const KERNEL_PROCESS = ['env', 'stdout', 'stderr', 'stdin', ...DANGEROUS_PROCESS];

/** The name of the object a member use reads from: `process` of `process.exit`, `globalThis.process.exit` and `a().process['exit']`. */
const ownerOf = (use: CodeUse): string | undefined => use.path[use.path.length - 2];
const isMemberOf = (use: CodeUse, owner: string, names: readonly string[] | null): boolean => use.kind === 'member' && use.name !== '[]' && ownerOf(use) === owner && (names === null || names.includes(use.name));

/** Between a callee and its `(`: white space (and `// comments`, which the text rules no longer see: comments are blanked first). The pattern of the earlier text rules, kept as it was. */
const GAP = String.raw`(?:\s|//[^\n]*(?:\n|$))*`;

/**
 * What the hygiene rules forbid in code. Every rule is the UNION of two readings, and the text breaks the rule when EITHER does:
 *  • `text`: the regular expression the rule has always had (origin/main and a43575b, the broadest of the variants that the gates used), applied to BOTH readings of the text without
 *    comments (`textTest`; the comments are those of the syntax tree, a comment mark in a string is no comment): the one with a space in the place of each comment (`blankComments`), in which
 *    `new/**\/Function` is not glued together, and the one with the comment cut out (`glueComments`), in which `$process./**\/env` is glued, as the earlier rules read it. A reading that finds the
 *    rule is enough. It sees a word wherever it stands, a string included, exactly as it always did; a false alarm of that kind is old and is left as it is. Nothing the earlier rule rejected can be let through by the syntax tree;
 *  • `ast`: a test of one use of a name (`CodeUse`, read from the syntax tree by test/helpers/module-syntax.ts), which adds what a text search never saw: spaces, comments between the tokens
 *    (`process . exit(…)`), `?.` (`fetch?.(…)`, `process?.exit`), a literal key (`process['exit']`, `x['connect'](…)`, `new globalThis["WebSocket"]()`), a name written as a string in a
 *    specifier or a destructuring, `new x.connect()`. A word in a string, a template, a regular expression or a comment is no use for this reading.
 */
interface Rule { readonly text: RegExp; readonly ast: (use: CodeUse) => boolean }
export const CODE_RULES = {
  'eval': { text: new RegExp(String.raw`\beval${GAP}\(`), ast: (use) => use.kind === 'call' && use.name === 'eval' },
  'new Function': { text: new RegExp(String.raw`new\s+Function${GAP}\(`), ast: (use) => use.kind === 'new' && use.name === 'Function' && !use.member },
  'fetch': { text: /\bfetch\s*\(/, ast: (use) => use.kind === 'call' && use.name === 'fetch' },
  'XMLHttpRequest or WebSocket': { text: /XMLHttpRequest|WebSocket/, ast: (use) => use.kind === 'name' && (use.name === 'XMLHttpRequest' || use.name === 'WebSocket') },
  '.connect(': { text: /\.connect\s*\(/, ast: (use) => (use.kind === 'call' || use.kind === 'new') && use.member && use.name === 'connect' },
  'createConnection': { text: /\bcreateConnection\b/, ast: (use) => use.kind === 'name' && use.name === 'createConnection' },
  'dangerous process.*': { text: /\bprocess\.(binding|dlopen|kill|chdir|exit)\b/, ast: (use) => isMemberOf(use, 'process', DANGEROUS_PROCESS) },
  'kernel process.*': { text: /\bprocess\.(?:env|stdout|stderr|stdin|binding|dlopen|kill|chdir|exit)\b/, ast: (use) => isMemberOf(use, 'process', KERNEL_PROCESS) },
  'process.*': { text: /\bprocess\.\w+/, ast: (use) => isMemberOf(use, 'process', null) },
  'console.*': { text: /\bconsole\.\w+/, ast: (use) => isMemberOf(use, 'console', null) },
  'dns., tls., net.*': { text: /\bdns\.|\btls\.|\bnet\.(?:Socket|connect|createConnection)/, ast: (use) => isMemberOf(use, 'dns', null) || isMemberOf(use, 'tls', null) || isMemberOf(use, 'net', ['Socket', 'connect', 'createConnection']) },
} satisfies Record<string, Rule>;

export type CodeRule = keyof typeof CODE_RULES;

/** The rules of `rules` that the text breaks by either reading (see `CODE_RULES`), in the order given. */
export const codeRuleHits = (text: string, rules: readonly CodeRule[]): CodeRule[] => {
  const uses = codeUses(text);
  return rules.filter((rule) => textTest(text, CODE_RULES[rule].text) || uses.some(CODE_RULES[rule].ast));
};

/** The rules of `rules` that the syntax tree alone finds: what the text rules add nothing to, and the controls of the syntax-tree reading (a word in a string is no use). */
export const astRuleHits = (text: string, rules: readonly CodeRule[]): CodeRule[] => {
  const uses = codeUses(text);
  return rules.filter((rule) => uses.some(CODE_RULES[rule].ast));
};

/** The earlier text rule for loading a module other than by a static clause: `import(`, `require(`, the name `createRequire` (the one of `dynamicOrRequire`, with the broadest of its variants). */
const LEGACY_LOAD = new RegExp(String.raw`\bimport${GAP}\(|\brequire\s*\(|\bcreateRequire\b`);
const LEGACY_IMPORT_CALL = new RegExp(String.raw`\bimport${GAP}\(`);

/** Whether the text loads a module other than by a static clause: the earlier text rule on the text without comments, OR the syntax tree (`dynamicLoads`: `new require()`, `x['require']()`, `import x = require()`, a name written as a string). */
export const loadsModule = (text: string): boolean => textTest(text, LEGACY_LOAD) || dynamicLoads(text).length > 0;

/** The members of `process` the syntax tree finds (`process.env`, `process['exit']`, `globalThis.process.stdout`), one entry per use: its name and whether it is written to. `names` narrows to some names. */
export const processUses = (text: string, names: readonly string[] | null = null): { readonly name: string; readonly assigned: boolean }[] => codeUses(text).filter((use) => isMemberOf(use, 'process', names)).map((use) => ({ name: use.name, assigned: use.assigned }));

/** The writes to a member of `process.env` the syntax tree finds (`process.env.X = 1`, `process.env['X'] ||= 1`, `process.env[key] = 1`). */
export const processEnvWrites = (text: string): number => codeUses(text).filter((use) => use.kind === 'member' && use.assigned && use.path[use.path.length - 3] === 'process' && use.path[use.path.length - 2] === 'env').length;

/**
 * How many times the text reads `process.env`: the number of DISTINCT PLACES found by any reading, the earlier text rule (`process.env` as written, in the text with comments blanked and in the
 * text with comments cut out, so `$process./**\/env` is found) and the syntax tree. A place is the end of the match in the original text, so one occurrence found twice counts once and two
 * occurrences found by different readings count two; the larger of two counts would lose one of them.
 */
export const processEnvReads = (text: string): number => {
  const places = textMatchEnds(text, /process\.env/);
  for (const use of codeUses(text)) if (isMemberOf(use, 'process', ['env'])) places.add(use.end);
  return places.size;
};

/** Whether the text writes to a member of `process.env`: the earlier text rule (`process.env.X = …`, `process.env[…] = …`, read in both texts) OR the syntax tree. */
export const writesProcessEnv = (text: string): boolean => textTest(text, /process\.env\s*(\.[A-Za-z_$][\w$]*|\[[^\]]*\])\s*=[^=]/) || processEnvWrites(text) > 0;

/** Whether the text uses a member of `process` (`names`, or any when null): the earlier text rule (`process.stdout`, `process.`, read in both texts) OR the syntax tree. */
export const usesProcessMember = (text: string, names: readonly string[] | null = null): boolean => textTest(text, new RegExp(names === null ? String.raw`process\.` : String.raw`process\.(?:${names.join('|')})`)) || processUses(text, names).length > 0;

/** The earlier text rule for the one import of `node:tls` that is allowed. */
const LEGACY_TLS_IMPORT = /import\s*\{\s*getCACertificates\s*\}\s*from\s*'node:tls'\s*;/;

const FORBIDDEN_MODULES = ['node:child_process', 'child_process', 'node:vm', 'node:worker_threads', 'node:cluster', 'node:net', 'node:http', 'node:http2', 'node:dgram', 'node:dns', 'node:tls', 'node:inspector', 'node:repl', 'node:module', 'node:os'];

/** Problems of the first hygiene rule: no command execution, eval, dynamic import, workers, VM and network modules outside the kernel transport. */
export function forbiddenCodeProblems(tree: SourceTree): string[] {
  const problems: string[] = [];
  for (const file of tree.files) {
    const text = tree.text(file);
    const references = moduleReferences(text);
    const imports = staticSpecifiers(text);
    const isTransport = logicalName(file) === 'kernel/transport';
    // The explicitly allowed outgoing HTTP is in kernel/transport only; there too is the one narrow exception for node:tls, the named import getCACertificates
    // (trust of an instance = the roots of the process + the certificates of tls-ca-file); it opens no TLS connection itself. `tls` and `node:tls` are the same module.
    for (const spec of imports) if ((FORBIDDEN_MODULES.includes(spec) || isTlsModule(spec)) && !(isTransport && (spec === 'node:http' || isTlsModule(spec)))) problems.push(`${file}: forbidden module ${spec}`);
    if (staticReferences(text).some((reference) => reference.spec !== null && isTlsModule(reference.spec) && !isGetCACertificatesImport(reference)) || (imports.includes('node:tls') && !textTest(text, LEGACY_TLS_IMPORT))) problems.push(`${file}: node:tls is allowed only as the named import getCACertificates`);
    const hits = codeRuleHits(text, ['eval', 'new Function', 'dangerous process.*', 'fetch', 'XMLHttpRequest or WebSocket', '.connect(']);
    if (hits.includes('eval')) problems.push(`${file}: eval`);
    if (hits.includes('new Function')) problems.push(`${file}: new Function`);
    if (textTest(text, LEGACY_IMPORT_CALL) || references.some((reference) => reference.kind === 'dynamic-import' || reference.kind === 'import-type')) problems.push(`${file}: dynamic import`);
    if (hits.includes('dangerous process.*')) problems.push(`${file}: dangerous process.*`);
    if (hits.includes('fetch') || hits.includes('XMLHttpRequest or WebSocket') || hits.includes('.connect(')) problems.push(`${file}: a network call`);
  }
  return problems;
}

const EVERYWHERE_BANNED = new Set(['child_process', 'vm', 'worker_threads', 'cluster', 'net', 'dns', 'dgram', 'os', 'module', 'inspector', 'repl', 'http2', 'wasi', 'v8', 'perf_hooks']);
const ALLOWED_BUILTIN_OWNERS: Readonly<Record<string, readonly string[]>> = { http: ['kernel/transport'], https: ['kernel/transport'], tls: ['kernel/transport'], fs: ['kernel/config-file'] };

/** Whether a specifier names the module `tls`: `node:tls` and `tls` are the same module, so every rule about it reads the name without the `node:` prefix. */
const isTlsModule = (spec: string): boolean => spec.replace(/^node:/, '') === 'tls';

/** The one import of `node:tls` (or `tls`) that is allowed, in kernel/transport only: `import { getCACertificates } from 'node:tls'`, a value import with that single name and no alias. */
const isGetCACertificatesImport = (reference: ModuleReference): boolean => reference.kind === 'import' && !reference.typeOnly && reference.shape === 'named' && reference.named.length === 1 && reference.named[0] === 'getCACertificates';

/** Problems of the strict import rule: http/https/tls only in kernel/transport, fs only in kernel/config-file, sockets and DNS nowhere, no dynamic import or require. */
export function builtinImportProblems(tree: SourceTree): string[] {
  const problems: string[] = [];
  const transport = fileOf(tree, 'kernel/transport');
  if (transport === undefined) problems.push('kernel/transport: the module is missing');
  else {
    const tlsReferences = staticReferences(tree.text(transport)).filter((reference) => reference.spec !== null && isTlsModule(reference.spec));
    if (!tlsReferences.some(isGetCACertificatesImport) || !tlsReferences.every(isGetCACertificatesImport) || !textTest(tree.text(transport), LEGACY_TLS_IMPORT)) problems.push('kernel/transport: node:tls is allowed only as the named import getCACertificates');
  }
  for (const file of tree.files) {
    const text = tree.text(file);
    if (loadsModule(text)) problems.push(`${file}: dynamic import or require`);
    for (const spec of staticSpecifiers(text)) {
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
    const found = staticSpecifiers(tree.text(`operations/${name}`));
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
 * local edges and are handled by the rules about built-in modules, as before. The one exception is `import type … from '<…>/contracts/kernel.d.mts'` (see `isContractTypeImport`): it is
 * no edge, because the declaration file holds no code and the import is erased before Node loads the module; any other import of that file is an edge without a target.
 */
export function edgesOf(tree: SourceTree, file: string): Edge[] {
  return localImports(tree, file).map(({ spec }): Edge => {
    if (namesContract(file, spec)) return { spec, target: null, why: 'the contract declaration file may only be imported with `import type`' };
    return spec.startsWith('.') ? resolveRelative(tree, file, spec) : { spec, target: null, why: 'an absolute file address' };
  });
}

/**
 * The clauses of a file that are local imports or re-exports (a relative specifier or an absolute file address), without the allowed type-only imports of the contract. This one function is
 * what both the edge rules (`edgesOf`) and the reachability test (`test/distribution.test.ts`) read, so they cannot disagree about which import is allowed: every clause is classified by its own
 * syntax tree node (test/helpers/module-syntax.ts), so a string, a comment or a template that merely contains the text of an allowed import neither makes another import allowed nor hides it.
 */
export function localImports(tree: SourceTree, file: string): (ModuleReference & { readonly spec: string })[] {
  return staticReferences(tree.text(file)).flatMap((reference) => (reference.spec !== null && (reference.spec.startsWith('.') || ABSOLUTE_FILE.test(reference.spec)) && !isContractTypeImport(file, reference) ? [{ ...reference, spec: reference.spec }] : []));
}

/** The declaration file of the kernel contract, below the project root and next to `src/` (the root of a source tree). */
const CONTRACT_FILE = '../contracts/kernel.d.mts';

/** Whether `spec`, written exactly as `(../)+contracts/kernel.d.mts`, names the contract declaration file from `file` (a path below the root of the source tree). */
const namesContract = (file: string, spec: string): boolean => /^(?:\.\.\/)+contracts\/kernel\.d\.mts$/.test(spec) && posix.normalize(posix.join(posix.dirname(file), spec)) === CONTRACT_FILE;

/** The only import of the contract that is allowed: an `import type { … }` / `import type * as x` declaration whose specifier, resolved from `file`, is exactly the contract declaration file. It holds no code, and the import is erased before Node loads the module. */
export const isContractTypeImport = (file: string, reference: ModuleReference): boolean => reference.kind === 'import' && reference.typeOnly && (reference.shape === 'named' || reference.shape === 'namespace') && reference.spec !== null && namesContract(file, reference.spec);

/**
 * Problems of an exact list of references: every reference of `text` (the whole text of `file`, a path below `src/`) — static or re-export, `import()`, `require`, `createRequire` — except the
 * allowed type-only imports of the contract must be exactly `allowed` (`kind:specifier`, in the order of the source), and exactly `contractImports` allowed contract imports must be present.
 * Nothing that looks like a reference in a string, a template or a comment counts, and nothing written without the usual spaces or across lines is overlooked.
 */
export function referenceProblems(file: string, text: string, allowed: readonly string[], contractImports: number): string[] {
  const references = moduleReferences(text);
  const rest = references.filter((reference) => !isContractTypeImport(file, reference));
  const found = rest.map((reference) => `${reference.kind}:${reference.spec}`);
  const problems: string[] = [];
  if (JSON.stringify(found) !== JSON.stringify(allowed)) problems.push(`${file}: references ${JSON.stringify(found)} instead of exactly ${JSON.stringify(allowed)}`);
  if (references.length - rest.length !== contractImports) problems.push(`${file}: ${references.length - rest.length} allowed type-only imports of the contract instead of ${contractImports}`);
  return problems;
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

/**
 * Problems of the services of the operations layer: `declare` imports nothing at run time, `bind` exactly three modules of the kernel, `index` exactly the operation modules once each, in alphabetical order.
 * The one thing besides that is an allowed type-only import of the contract (`isContractTypeImport`): it holds no code and is erased before Node loads the module, so it is neither an edge nor an import
 * that `declare` or `bind` may not have. Any other import, a value import of the contract included, still counts.
 */
export function operationsServiceEdgeProblems(tree: SourceTree): string[] {
  const problems: string[] = [];
  const declare = fileOf(tree, 'operations/declare');
  const bind = fileOf(tree, 'operations/bind');
  const index = fileOf(tree, 'operations/index');
  if (declare === undefined || bind === undefined || index === undefined) return ['operations: declare, bind and index must all exist'];
  if (moduleReferences(tree.text(declare)).some((reference) => !isContractTypeImport(declare, reference))) problems.push(`${declare}: imports something, it must import nothing`);
  const bound = edgesOf(tree, bind);
  const boundTargets = bound.map((edge) => edge.target).sort();
  const boundSpecifiers = staticReferences(tree.text(bind)).filter((reference) => !isContractTypeImport(bind, reference)).flatMap((reference) => (reference.spec === null ? [] : [reference.spec]));
  if (boundSpecifiers.length !== 3 || JSON.stringify(boundTargets) !== JSON.stringify(['kernel/operation', 'kernel/types', 'kernel/wsdl-types'])) {
    problems.push(`${bind}: imports ${JSON.stringify(boundSpecifiers)} (resolved to ${JSON.stringify(boundTargets)}) instead of exactly kernel/operation, kernel/types and kernel/wsdl-types that exist`);
  }
  const imported = staticSpecifiers(tree.text(index));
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
