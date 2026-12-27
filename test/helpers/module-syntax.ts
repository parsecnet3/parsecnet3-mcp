// The one reader of the syntax of a source file for every gate that looks at modules: which modules a file imports, re-exports or loads, and where its comments are. It is built on the
// real TypeScript parser (the pinned `typescript` dev dependency): a reference is a NODE of the syntax tree, so a string, a template, a regular expression or a comment that merely contains
// the text of an import neither is one nor hides one, and no text is cut out of the file before it is read. Gates never search the text for `import`, `from`, `require` or comment marks.
// The same holds for the uses of names that the hygiene rules forbid (`eval(…)`, `new Function(…)`, `process.exit`, `fetch(…)`, `x.connect(…)`; see `codeUses`): they are calls, `new` expressions and
// member accesses of the tree, so spaces, comments between tokens, `?.` and a literal `['key']` neither hide them nor, written in a string or a comment, create them.
import ts from 'typescript';

export type ModuleReferenceKind =
  | 'import'          // `import … from 'x'`, `import 'x'`, `import type …`
  | 'import-equals'   // `import x = require('x')`
  | 'export-from'     // `export … from 'x'`, `export * from 'x'`, `export type … from 'x'`
  | 'dynamic-import'  // `import('x')`
  | 'import-type'     // `import('x').T` in a type position
  | 'require'         // `require('x')` and `x.require('x')`
  | 'create-require'; // the name `createRequire`, wherever it is written

/** What a static clause binds: nothing (`import 'x'`), a default, a namespace (`* as x`), a named list, a mix, or `export * from`. */
export type BindingShape = 'side-effect' | 'default' | 'namespace' | 'named' | 'mixed' | 'star';

export interface ModuleReference {
  readonly kind: ModuleReferenceKind;
  /** The module the clause names; null when it is not a literal (a computed `import(x)`) or the reference is the name `createRequire`. */
  readonly spec: string | null;
  /** `import type …`, `export type … from`, `import type x = require()`: the clause itself is marked type-only (a single `type` inside the braces does not make it so). */
  readonly typeOnly: boolean;
  readonly shape: BindingShape;
  /** The default binding of an `import`, or null. */
  readonly defaultName: string | null;
  /** The names of a named list as written: `a`, `a as b`, `type a`. */
  readonly named: readonly string[];
}

const CACHE_LIMIT = 512;
const parsed = new Map<string, ts.SourceFile>();

function parse(text: string): ts.SourceFile {
  const known = parsed.get(text);
  if (known !== undefined) return known;
  const file = ts.createSourceFile('module.ts', text, ts.ScriptTarget.Latest, false, ts.ScriptKind.TS);
  if (parsed.size >= CACHE_LIMIT) { const oldest = parsed.keys().next(); if (oldest.done !== true) parsed.delete(oldest.value); }
  parsed.set(text, file);
  return file;
}

const literal = (node: ts.Node | undefined): string | null => (node !== undefined && (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) ? node.text : null);
const nameOf = (node: ts.Identifier | ts.StringLiteral): string => node.text;
const bare = (kind: ModuleReferenceKind, spec: string | null): ModuleReference => ({ kind, spec, typeOnly: false, shape: 'side-effect', defaultName: null, named: [] });

function importDeclaration(node: ts.ImportDeclaration): ModuleReference {
  const spec = ts.isStringLiteral(node.moduleSpecifier) ? node.moduleSpecifier.text : null;
  const clause = node.importClause;
  if (clause === undefined) return bare('import', spec);
  const typeOnly = clause.phaseModifier === ts.SyntaxKind.TypeKeyword;
  const defaultName = clause.name === undefined ? null : clause.name.text;
  const bindings = clause.namedBindings;
  if (bindings === undefined) return { kind: 'import', spec, typeOnly, shape: 'default', defaultName, named: [] };
  if (ts.isNamespaceImport(bindings)) return { kind: 'import', spec, typeOnly, shape: defaultName === null ? 'namespace' : 'mixed', defaultName, named: [] };
  const named = bindings.elements.map((item) => `${item.isTypeOnly ? 'type ' : ''}${item.propertyName === undefined ? '' : `${nameOf(item.propertyName)} as `}${item.name.text}`);
  return { kind: 'import', spec, typeOnly, shape: defaultName === null ? 'named' : 'mixed', defaultName, named };
}

function exportDeclaration(node: ts.ExportDeclaration): ModuleReference | undefined {
  if (node.moduleSpecifier === undefined) return undefined;
  const spec = ts.isStringLiteral(node.moduleSpecifier) ? node.moduleSpecifier.text : null;
  const clause = node.exportClause;
  const typeOnly = node.isTypeOnly;
  if (clause === undefined) return { kind: 'export-from', spec, typeOnly, shape: 'star', defaultName: null, named: [] };
  if (ts.isNamespaceExport(clause)) return { kind: 'export-from', spec, typeOnly, shape: 'namespace', defaultName: null, named: [] };
  const named = clause.elements.map((item) => `${item.isTypeOnly ? 'type ' : ''}${item.propertyName === undefined ? '' : `${nameOf(item.propertyName)} as `}${nameOf(item.name)}`);
  return { kind: 'export-from', spec, typeOnly, shape: 'named', defaultName: null, named };
}

type Member = ts.PropertyAccessExpression | ts.ElementAccessExpression;
const isMember = (node: ts.Node): node is Member => ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node);

/** The expression under the wrappers that change nothing at run time: parentheses, `!`, `as`, `satisfies`, `<T>x`, and a comma list (its last operand): `(eval as any)(s)`, `(0, eval)(s)`. */
function unwrap(node: ts.Expression): ts.Expression {
  let current = node;
  for (;;) {
    if (ts.isParenthesizedExpression(current) || ts.isNonNullExpression(current) || ts.isAsExpression(current) || ts.isSatisfiesExpression(current) || ts.isTypeAssertionExpression(current)) current = current.expression;
    else if (ts.isBinaryExpression(current) && current.operatorToken.kind === ts.SyntaxKind.CommaToken) current = current.right;
    else return current;
  }
}

/** The name a member access names: `a.b`, `a?.b`, `a['b']`, `a?.["b"]` and a template without substitutions give `b`; a computed key that is no literal gives `[]`. */
function keyOf(node: Member): string {
  if (ts.isPropertyAccessExpression(node)) return node.name.text;
  return literal(unwrap(node.argumentExpression)) ?? '[]';
}

/**
 * The names a node writes as string literals where a name stands: the imported and the exported name of an import or re-export specifier (`import { "x" as y }`, `export { y as "x" }`), the
 * property of a destructuring (`const { "x": y } = z`), and the key of an object literal, a class or an interface member, an enum member. Not a string value anywhere else.
 */
function namesWrittenAsStrings(node: ts.Node): string[] {
  const names: (ts.Node | undefined)[] = [];
  if (ts.isImportSpecifier(node) || ts.isExportSpecifier(node)) names.push(node.propertyName, node.name);
  else if (ts.isBindingElement(node)) names.push(node.propertyName);
  else if (ts.isPropertyAssignment(node) || ts.isMethodDeclaration(node) || ts.isPropertyDeclaration(node) || ts.isPropertySignature(node) || ts.isMethodSignature(node) || ts.isGetAccessorDeclaration(node) || ts.isSetAccessorDeclaration(node) || ts.isEnumMember(node)) names.push(node.name);
  return names.flatMap((name) => (name !== undefined && ts.isStringLiteral(name) ? [name.text] : []));
}

/**
 * Every reference of a text to another module, in the order of the source: static imports and re-exports, `import x = require()`, dynamic `import()`, `import()` types, calls of `require`
 * (`require(…)`, `x.require(…)`, `x['require'](…)`, optional or parenthesised), and the name `createRequire` (`createRequire`, `x.createRequire`, `x['createRequire']`). Syntax errors do not stop
 * the reading: the parser recovers, and what it still recognises as a reference is reported.
 */
export function moduleReferences(text: string): ModuleReference[] {
  const found: ModuleReference[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isImportDeclaration(node)) found.push(importDeclaration(node));
    else if (ts.isExportDeclaration(node)) { const reference = exportDeclaration(node); if (reference !== undefined) found.push(reference); }
    else if (ts.isImportEqualsDeclaration(node)) {
      const target = node.moduleReference;
      if (ts.isExternalModuleReference(target)) found.push({ ...bare('import-equals', literal(target.expression)), typeOnly: node.isTypeOnly, shape: 'default', defaultName: node.name.text });
    } else if (ts.isCallExpression(node) || ts.isNewExpression(node)) {
      // `require(…)` and `new require(…)` both load; `import(…)` is a call only.
      const first = node.arguments?.[0];
      if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) found.push(bare('dynamic-import', literal(first)));
      else {
        const callee = unwrap(node.expression);
        if ((ts.isIdentifier(callee) && callee.text === 'require') || (isMember(callee) && keyOf(callee) === 'require')) found.push(bare('require', literal(first)));
      }
    } else if (ts.isImportTypeNode(node)) {
      found.push(bare('import-type', ts.isLiteralTypeNode(node.argument) ? literal(node.argument.literal) : null));
    } else if (ts.isIdentifier(node) && node.text === 'createRequire') found.push(bare('create-require', null));
    else if (ts.isElementAccessExpression(node) && literal(unwrap(node.argumentExpression)) === 'createRequire') found.push(bare('create-require', null));
    // A name written as a string where a name stands (`import { "createRequire" as make }`, `export { make as "createRequire" } from`, `const { "createRequire": make } = m`, `{ "createRequire": 1 }`): the written name counts, before and after a rename.
    for (const name of namesWrittenAsStrings(node)) if (name === 'createRequire') found.push(bare('create-require', null));
    ts.forEachChild(node, visit);
  };
  visit(parse(text));
  return found;
}

/**
 * The references that load a module at run time other than by a plain static clause: `import()`, an `import()` type, `import x = require()`, `require`, `createRequire`. The `import x = require()`
 * form is also a static clause (an edge of the graph, see `staticReferences`) and is forbidden as an alternative way of loading wherever the rule against `require` applies.
 */
export const dynamicLoads = (text: string): ModuleReference[] => moduleReferences(text).filter((reference) => reference.kind === 'dynamic-import' || reference.kind === 'import-type' || reference.kind === 'import-equals' || reference.kind === 'require' || reference.kind === 'create-require');

const isStatic = (reference: ModuleReference): boolean => reference.kind === 'import' || reference.kind === 'import-equals' || reference.kind === 'export-from';

/** The static clauses (imports, `import x = require()`, re-exports) that name a literal module, imports first and then re-exports, each group in the order of the source. */
export function staticReferences(text: string): ModuleReference[] {
  const clauses = moduleReferences(text).filter((reference) => isStatic(reference) && reference.spec !== null);
  return [...clauses.filter((reference) => reference.kind !== 'export-from'), ...clauses.filter((reference) => reference.kind === 'export-from')];
}

/** The specifiers of `staticReferences`. */
export const staticSpecifiers = (text: string): string[] => staticReferences(text).flatMap((reference) => (reference.spec === null ? [] : [reference.spec]));

// ───────────────────────────── uses of names ─────────────────────────────

/**
 * One use of a name in the code, read from a node of the syntax tree: a call (`f(x)`, `a.f(x)`, `a['f'](x)`, `f?.(x)`), a `new` expression, a member access (`a.b`, `a?.b`, `a['b']`) or an identifier.
 * White space, comments between the tokens, `?.`, parentheses, `as` and `!` change nothing here, and a word inside a string, a template, a regular expression or a comment is no use at all.
 */
export interface CodeUse {
  readonly kind: 'call' | 'new' | 'member' | 'name';
  /** The called, constructed, accessed or written name; `[]` for a computed key that is no literal. */
  readonly name: string;
  /** Written through a member access (`a.f(x)`, `new a.F()`), not as a bare name. */
  readonly member: boolean;
  /** The names of the access path up to and including `name`, without what is not a name: `globalThis.process.exit` is `globalThis, process, exit`, `a().process.exit` is `process, exit`. */
  readonly path: readonly string[];
  /** A member access that is the target of an assignment (`process.env.X = 1`, `+=`, `||=`, …). */
  readonly assigned: boolean;
  /** The index in the text at which the node of the use ends (for `process.env` the end of `env`), to count a place once however many readings find it (see `textMatchEnds`). */
  readonly end: number;
}

function pathOf(node: ts.Expression): string[] {
  const inner = unwrap(node);
  if (ts.isIdentifier(inner)) return [inner.text];
  if (inner.kind === ts.SyntaxKind.ThisKeyword) return ['this'];
  if (isMember(inner)) return [...pathOf(inner.expression), keyOf(inner)];
  return [];
}

const usesCache = new Map<string, readonly CodeUse[]>();

/** Every use of a name in the text, in the order of the source (see `CodeUse`). The result is shared: do not change it. */
export function codeUses(text: string): readonly CodeUse[] {
  const known = usesCache.get(text);
  if (known !== undefined) return known;
  const found: CodeUse[] = [];
  const targets = new Set<ts.Node>();
  const visit = (node: ts.Node): void => {
    if (ts.isBinaryExpression(node) && node.operatorToken.kind >= ts.SyntaxKind.FirstAssignment && node.operatorToken.kind <= ts.SyntaxKind.LastAssignment) targets.add(unwrap(node.left));
    if (ts.isIdentifier(node)) found.push({ kind: 'name', name: node.text, member: false, path: [node.text], assigned: false, end: node.end });
    else if (ts.isCallExpression(node) || ts.isNewExpression(node)) {
      const kind = ts.isNewExpression(node) ? 'new' : 'call';
      const callee = unwrap(node.expression);
      if (ts.isIdentifier(callee)) found.push({ kind, name: callee.text, member: false, path: [callee.text], assigned: false, end: node.end });
      else if (isMember(callee)) found.push({ kind, name: keyOf(callee), member: true, path: pathOf(callee), assigned: false, end: node.end });
    } else if (isMember(node)) {
      found.push({ kind: 'member', name: keyOf(node), member: true, path: pathOf(node), assigned: targets.has(node), end: node.end });
      // A member named by a literal key is a use of that name as well (`new globalThis["WebSocket"]()`, `holder["createConnection"]()`), like `x.WebSocket`; an arbitrary string elsewhere is none.
      if (ts.isElementAccessExpression(node)) { const key = literal(unwrap(node.argumentExpression)); if (key !== null) found.push({ kind: 'name', name: key, member: false, path: [key], assigned: false, end: node.end }); }
    }
    // A name written as a string where a name stands (an import or export specifier, a destructured property, an object key) is a use of that name as well.
    for (const name of namesWrittenAsStrings(node)) found.push({ kind: 'name', name, member: false, path: [name], assigned: false, end: node.end });
    ts.forEachChild(node, visit);
  };
  visit(parse(text));
  if (usesCache.size >= CACHE_LIMIT) { const oldest = usesCache.keys().next(); if (oldest.done !== true) usesCache.delete(oldest.value); }
  usesCache.set(text, found);
  return found;
}

// ───────────────────────────── comments ─────────────────────────────

/** A comment of a file: `[pos, end)` of the text, block (`/* … */`) or line (`// …` up to, not including, the line break). */
export interface SourceComment { readonly pos: number; readonly end: number; readonly block: boolean }

const isLineBreak = (code: number): boolean => code === 10 || code === 13 || code === 0x2028 || code === 0x2029;

/**
 * Reads the comments inside `[from, to)`, the trivia in front of one token. Trivia holds only white space and comments (and a shebang line), never a string, a template or a regular
 * expression, so a plain scan of it is exact: nothing is mistaken for a comment mark.
 */
function scanTrivia(text: string, from: number, to: number, into: Map<number, SourceComment>): void {
  let index = from;
  while (index < to) {
    const code = text.charCodeAt(index);
    if (code === 35 && index === 0 && text.charCodeAt(1) === 33) { while (index < to && !isLineBreak(text.charCodeAt(index))) index += 1; continue; }
    if (code === 47 && text.charCodeAt(index + 1) === 47) {
      let end = index + 2;
      while (end < to && !isLineBreak(text.charCodeAt(end))) end += 1;
      into.set(index, { pos: index, end, block: false });
      index = end;
    } else if (code === 47 && text.charCodeAt(index + 1) === 42) {
      const close = text.indexOf('*/', index + 2);
      const end = close < 0 || close + 2 > to ? to : close + 2;
      into.set(index, { pos: index, end, block: true });
      index = end;
    } else index += 1;
  }
}

const commentCache = new Map<string, readonly SourceComment[]>();

/** The comments of a text, in the order of the source, found by the leaves of the syntax tree: a comment mark inside a string, a template or a regular expression is no comment. */
export function commentsOf(text: string): readonly SourceComment[] {
  const known = commentCache.get(text);
  if (known !== undefined) return known;
  const file = parse(text);
  const found = new Map<number, SourceComment>();
  const visit = (node: ts.Node): void => {
    if (ts.isJSDoc(node) || (node.kind >= ts.SyntaxKind.FirstJSDocNode && node.kind <= ts.SyntaxKind.LastJSDocNode)) return;
    const children = node.getChildren(file);
    if (children.length === 0) scanTrivia(text, node.pos, node.getStart(file), found);
    else for (const child of children) visit(child);
  };
  visit(file);
  const comments = [...found.values()].sort((left, right) => left.pos - right.pos);
  if (commentCache.size >= CACHE_LIMIT) { const oldest = commentCache.keys().next(); if (oldest.done !== true) commentCache.delete(oldest.value); }
  commentCache.set(text, comments);
  return comments;
}

const isSpace = (character: string | undefined): boolean => character !== undefined && /\s/.test(character);
const isBreak = (character: string | undefined): boolean => character !== undefined && isLineBreak(character.charCodeAt(0));

/** `text` without the given ranges (disjoint, ascending). */
function without(text: string, ranges: readonly { readonly from: number; readonly to: number }[]): string {
  let out = '';
  let at = 0;
  for (const range of ranges) { out += text.slice(at, range.from); at = range.to; }
  return out + text.slice(at);
}

/**
 * The text without comments, in two grades that keep the meaning the gates have always read: `head` drops every block comment and every line comment that stands alone on its line
 * (with the white space in front of it, back to the start of its line), `all` drops in addition a line comment that follows a statement or block mark (`;`, `{`, `}`, `)` or `,`) after
 * white space. Which comments exist is decided by the syntax tree (`commentsOf`), not by the text.
 */
export function stripComments(text: string, grade: 'head' | 'all'): string {
  const comments = commentsOf(text);
  const blocks = comments.filter((comment) => comment.block);
  const flat = without(text, blocks.map((comment) => ({ from: comment.pos, to: comment.end })));
  let removed = 0;
  let nextBlock = 0;
  const ranges: { from: number; to: number }[] = [];
  for (const comment of comments) {
    if (comment.block) continue;
    while (nextBlock < blocks.length && (blocks[nextBlock]?.end ?? Infinity) <= comment.pos) { const block = blocks[nextBlock]; removed += block === undefined ? 0 : block.end - block.pos; nextBlock += 1; }
    const pos = comment.pos - removed;
    const end = comment.end - removed;
    let runStart = pos;
    while (runStart > 0 && isSpace(flat[runStart - 1])) runStart -= 1;
    let lineStart = runStart;
    while (lineStart <= pos && lineStart > 0 && !isBreak(flat[lineStart - 1])) lineStart += 1;
    if (lineStart <= pos) ranges.push({ from: lineStart, to: end });
    else if (grade === 'all' && runStart < pos && runStart > 0 && ';{}),'.includes(flat[runStart - 1] ?? '')) ranges.push({ from: runStart, to: end });
  }
  return without(flat, ranges);
}

/**
 * The text with every comment replaced by one space. Which comments exist is decided by the syntax tree (`commentsOf`): a comment mark inside a string, a template or a regular expression
 * is no comment and cuts nothing. A space and not nothing stands in the place of a comment, so that `new/**\/Function` does not become `newFunction`. This is the text the text rules read
 * (see `LEGACY` in test/helpers/source-gates.ts).
 */
export function blankComments(text: string): string {
  let out = '';
  let at = 0;
  for (const comment of commentsOf(text)) { out += `${text.slice(at, comment.pos)} `; at = comment.end; }
  return out + text.slice(at);
}

/**
 * The text with every comment cut out and NOTHING put in its place, as the earlier text rules read it: `$process./**\/env` becomes `$process.env`, `new/**\/Function` becomes `newFunction`. The
 * comments are the ones of the syntax tree, as for `blankComments`. A text rule reads both texts (`textTest`): the blanked one, in which a comment never glues two tokens, and this one, in which
 * it does, so that nothing an earlier rule found by gluing is lost.
 */
export function glueComments(text: string): string {
  let out = '';
  let at = 0;
  for (const comment of commentsOf(text)) { out += text.slice(at, comment.pos); at = comment.end; }
  return out + text.slice(at);
}

/** Whether the pattern (not global) matches the text with comments blanked OR the text with comments cut out (see `blankComments`, `glueComments`). */
export const textTest = (text: string, pattern: RegExp): boolean => pattern.test(blankComments(text)) || pattern.test(glueComments(text));

/** One reading of the text without comments, and for each character of it the index of that character in the original text (a space put in place of a comment is attributed to the comment). */
function readingOf(text: string, replacement: string): { readonly text: string; readonly origin: number[] } {
  let out = '';
  const origin: number[] = [];
  let at = 0;
  const keep = (from: number, to: number): void => { for (let index = from; index < to; index += 1) { out += text.charAt(index); origin.push(index); } };
  for (const comment of commentsOf(text)) {
    keep(at, comment.pos);
    for (const character of replacement) { out += character; origin.push(comment.pos); }
    at = comment.end;
  }
  keep(at, text.length);
  return { text: out, origin };
}

/**
 * The places at which the pattern matches, found in both readings of the text (comments blanked, comments cut out) and counted ONCE per place: each is the index in the ORIGINAL text of the end
 * of the match, so the same occurrence found by both readings, or by the syntax tree (`CodeUse.end`), is one occurrence, and two different occurrences are two. A count of reads must be the
 * number of these places, never the larger of two readings.
 */
export function textMatchEnds(text: string, pattern: RegExp): Set<number> {
  const ends = new Set<number>();
  const global = new RegExp(pattern.source, pattern.flags.includes('g') ? pattern.flags : `${pattern.flags}g`);
  for (const reading of [readingOf(text, ' '), readingOf(text, '')]) {
    for (const match of reading.text.matchAll(global)) {
      const last = match.index + match[0].length - 1;
      ends.add((reading.origin[last] ?? 0) + 1);
    }
  }
  return ends;
}
