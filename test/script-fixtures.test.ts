// В собственном коде проекта не остаётся JavaScript, в том числе исполняемых фикстур: дочерние процессы тестов — файлы `.ts` (test/helpers/*-child.ts, acceptance/helpers/*-child.ts), а не строки,
// записанные во временный каталог под именем `.mjs`/`.cjs`/`.js`, и не код во флагах `-e`/`--eval`/`--input-type`. Ворота читают файлы `.ts` из test/, acceptance/, scripts/ и src/ по узлам синтаксического
// дерева и ищут ПРЯМЫЕ формы (вычислять произвольные выражения они не пытаются):
//   - имя скриптового файла: строковый литерал целиком (`x.mjs`, хвост шаблона `.cjs`, голое `js`), а также имя, собранное из литералов (`['m','j','s'].join('')`, `'m' + 'js'`);
//   - встроенный код: запуск Node (`process.execPath`, `process.argv[0]`, `process.argv0`, `'node'`) с флагом `-e`/`-p`/`--eval`/`--print`/`--input-type` (в том числе с `=`, в массиве-переменной, через `...`),
//     `execArgv` с такими флагами, строка команды `node -e …`, `eval: true` у воркера, `data:`-адрес в `import()`/`new URL`/`data:text/javascript`;
//   - динамический код: `new Function`, `Function(…)`, `globalThis.Function`/`global.Function`, `eval(…)` (в том числе `(0, eval)(…)` и `globalThis.eval`), модуль `vm` через `import`, `require` или `import()`.
// Каждый вид срабатывания в файле допустим лишь в числе, перечисленном в ALLOWED с причиной: ЛИШНЕЕ срабатывание в разрешённом файле — отказ, как и недостающее (число нужно уменьшить), поэтому перечень только
// сокращается вместе с поддержкой `.mjs` в инструментах (`scripts/lib/source-files.ts`). Слова в комментариях и в тексте с пробелами (содержимое фикстур-данных, сообщения) не считаются.
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const AREAS = ['test', 'acceptance', 'scripts', 'src'] as const;
/** Литерал — целиком имя скриптового файла (с путём или без) либо голое расширение: `a/b.mjs`, `.cjs`, `js`. */
const SCRIPT_NAME = /^(?:[^\s'"`]*\.|)(?:mjs|cjs|js)$/;
/** Флаги Node, после которых следующий аргумент (или хвост `=…`) — код, а не файл. */
const INLINE_FLAG = /^(?:-e|-p|-pe|-ep|--eval|--print|--input-type)(?:=.*)?$/;
/** Флаги встроенного кода, опасные в любом месте массива (у остальных `-p`/`-e` бывают аргументами скрипта, например у компилятора). */
const INLINE_ANYWHERE = /^(?:--eval|--input-type)(?:=.*)?$/;
const NODE_COMMAND_TEXT = /^(?:process\.(?:execPath|argv0)|process\.argv\[0\]|execPath)$/;
const NODE_COMMAND_LITERAL = /^node(?:\.exe)?$/i;
const DATA_SCRIPT = /^data:(?:text|application)\/(?:x-)?(?:java|ecma)script/i;
const VM = /^(?:node:)?vm$/;
const GLOBALS = new Set(['globalThis', 'global', 'self', 'window']);
/** Запуск процесса: у этих функций второй аргумент — аргументы команды (у `fork` команда — модуль, `execArgv` в параметрах). */
const LAUNCHERS = new Set(['spawn', 'spawnSync', 'execFile', 'execFileSync']);

type Kind = 'script-name' | 'script-name-parts' | 'inline-flag' | 'function-constructor' | 'eval' | 'vm' | 'data-url' | 'worker-eval';
interface Use { readonly kind: Kind; readonly text: string }

/** Выражение без скобок, `as`, `satisfies`, `!` и угловых приведений. */
function unwrap(node: ts.Expression): ts.Expression {
  let current = node;
  while (ts.isParenthesizedExpression(current) || ts.isAsExpression(current) || ts.isSatisfiesExpression(current) || ts.isNonNullExpression(current) || ts.isTypeAssertionExpression(current)) current = current.expression;
  return current;
}
const isStringPiece = (node: ts.Node): node is ts.StringLiteral | ts.NoSubstitutionTemplateLiteral => ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node);
/** Текст строки или шаблона без подстановок (без скобок и приведений), иначе `undefined`. */
const stringOf = (node: ts.Expression): string | undefined => { const inner = unwrap(node); return isStringPiece(inner) ? inner.text : undefined; };
/** Текст литерала-флага: строка, шаблон без подстановок или начало шаблона с подстановкой (`--allow-fs-read=${x}`). */
function flagText(node: ts.Expression): string | undefined {
  const inner = unwrap(node);
  if (isStringPiece(inner)) return inner.text;
  return ts.isTemplateExpression(inner) ? inner.head.text : undefined;
}
/** Склейка литералов через `+` (только из строк): `'m' + 'js'`. */
function fold(node: ts.Expression): string | undefined {
  const inner = unwrap(node);
  if (isStringPiece(inner)) return inner.text;
  if (ts.isBinaryExpression(inner) && inner.operatorToken.kind === ts.SyntaxKind.PlusToken) {
    const left = fold(inner.left), right = fold(inner.right);
    return left === undefined || right === undefined ? undefined : left + right;
  }
  return undefined;
}

/** Имена, которые связывает имя или шаблон деструктуризации. */
function boundNames(name: ts.BindingName): string[] {
  if (ts.isIdentifier(name)) return [name.text];
  return name.elements.flatMap((element) => (ts.isOmittedExpression(element) ? [] : boundNames(element.name)));
}

/**
 * Объявление, которое видно с места `from`: ближайшая лексическая область (блок, файл, функция, цикл, `catch`), где объявлено это имя. Для единственного `const name = …` возвращает инициализатор;
 * имя, объявленное иначе (`let`/`var`, параметр, функция, класс, деструктуризация, переменная цикла, несколько раз в одной области) — неизвестно (`undefined`) и выше не ищется.
 * Одноимённая переменная из другой функции не видна и не учитывается.
 */
function constInitializer(name: string, from: ts.Node): ts.Expression | undefined {
  const declares = (scope: ts.Node): { count: number; initializer: ts.Expression | undefined } => {
    let count = 0, initializer: ts.Expression | undefined;
    const statements: readonly ts.Node[] = ts.isBlock(scope) || ts.isSourceFile(scope) || ts.isModuleBlock(scope) ? scope.statements : ts.isCaseBlock(scope) ? scope.clauses.flatMap((clause) => [...clause.statements]) : [];
    const declare = (list: ts.VariableDeclarationList): void => {
      for (const declaration of list.declarations) {
        if (ts.isIdentifier(declaration.name)) {
          if (declaration.name.text !== name) continue;
          count += 1;
          if ((list.flags & ts.NodeFlags.Const) !== 0 && declaration.initializer !== undefined) initializer = declaration.initializer;
        } else if (boundNames(declaration.name).includes(name)) count += 2;   // деструктуризация: имя среди связываемых — неизвестно
      }
    };
    for (const statement of statements) {
      if (ts.isVariableStatement(statement)) declare(statement.declarationList);
      else if ((ts.isFunctionDeclaration(statement) || ts.isClassDeclaration(statement) || ts.isEnumDeclaration(statement)) && statement.name?.text === name) count += 2;
    }
    if (ts.isFunctionLike(scope)) for (const parameter of scope.parameters) if (boundNames(parameter.name).includes(name)) count += 2;
    if ((ts.isForStatement(scope) || ts.isForInStatement(scope) || ts.isForOfStatement(scope)) && scope.initializer !== undefined && ts.isVariableDeclarationList(scope.initializer)) declare(scope.initializer);
    if (ts.isCatchClause(scope) && scope.variableDeclaration !== undefined && boundNames(scope.variableDeclaration.name).includes(name)) count += 2;
    return { count, initializer };
  };
  for (let scope: ts.Node | undefined = from.parent; scope !== undefined; scope = scope.parent) {
    const { count, initializer } = declares(scope);
    if (count === 0) continue;
    return count === 1 ? initializer : undefined;   // единственное `const` с инициализатором; всё прочее — неизвестно
  }
  return undefined;
}

type Argument = { readonly kind: 'flag'; readonly text: string } | { readonly kind: 'stop' } | { readonly kind: 'unknown' };
/**
 * Аргументы запуска одним плоским списком слева направо: литерал-массив разворачивается, `...имя` и `имя` — по видимому `const`-массиву (рекурсивно), неизвестное даёт один `unknown`;
 * строка (или начало шаблона) с `-` — флаг, всё остальное известное — `stop` (первый не-флаг, дальше идут аргументы скрипта).
 */
function flatArguments(expression: ts.Expression, depth = 0): Argument[] {
  const inner = unwrap(expression);
  if (depth > 6) return [{ kind: 'unknown' }];
  if (ts.isIdentifier(inner)) {
    const initializer = constInitializer(inner.text, inner);
    return initializer === undefined ? [{ kind: 'unknown' }] : flatArguments(initializer, depth + 1);
  }
  if (!ts.isArrayLiteralExpression(inner)) return [{ kind: 'unknown' }];
  return inner.elements.flatMap((element): Argument[] => {
    if (ts.isSpreadElement(element)) return flatArguments(element.expression, depth + 1);
    const text = flagText(element);
    return text !== undefined && text.startsWith('-') ? [{ kind: 'flag', text }] : [{ kind: 'stop' }];
  });
}

/** Флаг встроенного кода в строке команды после `node` и других его опций: `node --no-warnings -e "1"`; разбор идёт до первого слова без `-` (имя скрипта). */
function shellInline(text: string): string | undefined {
  for (const match of text.matchAll(/\bnode(?:\.exe)?(?=\s)/g)) {
    for (const token of text.slice(match.index + match[0].length).trim().split(/\s+/)) {
      if (!token.startsWith('-')) break;
      const flag = token.split(/["'`]/)[0] ?? '';
      if (INLINE_FLAG.test(flag)) return flag;
    }
  }
  return undefined;
}

/** Что делает текст `.ts`: имена скриптовых файлов, встроенный и динамический код (по узлам дерева, без комментариев). */
function scriptUses(text: string): Use[] {
  const file = ts.createSourceFile('probe.ts', text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const uses: Use[] = [];
  const add = (kind: Kind, what: string): void => { uses.push({ kind, text: what }); };

  /** Флаги встроенного кода в аргументах Node: `...`-расширения известных массивов разворачиваются в ОДИН плоский список. Без `all` разбор идёт слева направо до первого аргумента, не являющегося флагом (дальше — аргументы скрипта); неизвестный `...` не прерывает разбор. */
  const inlineFlags = (expression: ts.Expression, all: boolean): string[] => {
    const found: string[] = [];
    for (const argument of flatArguments(expression)) {
      if (argument.kind === 'unknown') continue;
      if (argument.kind === 'stop') { if (all) continue; break; }
      if (INLINE_FLAG.test(argument.text)) found.push(argument.text);
    }
    return found;
  };
  /** Путь Node: `process.execPath`, `process.argv[0]`, `process.argv0`, `execPath`, `'node'` и локальный `const`-псевдоним любого из них в видимой области. */
  const isNodeCommand = (expression: ts.Expression, depth = 0): boolean => {
    const inner = unwrap(expression);
    if (NODE_COMMAND_TEXT.test(inner.getText(file).replace(/\s+/g, '')) || (isStringPiece(inner) && NODE_COMMAND_LITERAL.test(inner.text))) return true;
    if (!ts.isIdentifier(inner) || depth > 4) return false;
    const initializer = constInitializer(inner.text, inner);
    return initializer !== undefined && isNodeCommand(initializer, depth + 1);
  };
  const isGlobalName = (expression: ts.Expression): boolean => { const inner = unwrap(expression); return ts.isIdentifier(inner) && GLOBALS.has(inner.text); };
  const calleeName = (expression: ts.Expression): string | undefined => {
    const inner = unwrap(expression);
    if (ts.isIdentifier(inner)) return inner.text;
    return ts.isPropertyAccessExpression(inner) ? inner.name.text : undefined;
  };
  const checkModule = (specifier: ts.Expression | undefined): void => {
    if (specifier === undefined) return;
    const inner = unwrap(specifier);
    if (isStringPiece(inner) && VM.test(inner.text)) add('vm', inner.text);
  };

  const visit = (node: ts.Node): void => {
    // Имена скриптовых файлов и адреса `data:` в литералах.
    if (isStringPiece(node) || ts.isTemplateHead(node) || ts.isTemplateMiddle(node) || ts.isTemplateTail(node)) {
      if (SCRIPT_NAME.test(node.text)) add('script-name', node.text);
      if (INLINE_ANYWHERE.test(node.text)) add('inline-flag', node.text);
      const shellFlag = shellInline(node.text);
      if (shellFlag !== undefined) add('inline-flag', `${shellFlag} (строка команды)`);
      const loadsData = ts.isCallExpression(node.parent) && node.parent.expression.kind === ts.SyntaxKind.ImportKeyword;
      if (DATA_SCRIPT.test(node.text) && !loadsData) add('data-url', node.text);
    }
    // Имя, собранное из литералов: `['m','j','s'].join('')`, `'m' + 'js'` (берётся самая внешняя склейка).
    if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusToken && !(ts.isBinaryExpression(node.parent) && node.parent.operatorToken.kind === ts.SyntaxKind.PlusToken)) {
      const whole = fold(node);
      if (whole !== undefined && SCRIPT_NAME.test(whole)) add('script-name-parts', whole);
    }
    if (ts.isCallExpression(node)) {
      const callee = unwrap(node.expression);
      const [first, second] = node.arguments;
      if (ts.isPropertyAccessExpression(callee) && callee.name.text === 'join') {
        const array = unwrap(callee.expression);
        const separator = node.arguments.length === 0 ? ',' : first !== undefined && node.arguments.length === 1 ? stringOf(first) : undefined;
        if (ts.isArrayLiteralExpression(array) && array.elements.length >= 2 && separator !== undefined) {
          const parts = array.elements.map(stringOf);
          const whole = parts.every((part) => part !== undefined) ? parts.join(separator) : undefined;
          if (whole !== undefined && SCRIPT_NAME.test(whole)) add('script-name-parts', whole);
        }
      }
      // Запуск Node с встроенным кодом: команда — путь Node, флаги — до первого аргумента-не-флага.
      const name = calleeName(callee);
      if (name !== undefined && LAUNCHERS.has(name) && first !== undefined && isNodeCommand(first) && second !== undefined) {
        for (const flag of inlineFlags(second, false)) add('inline-flag', flag);
      }
      if (callee.kind === ts.SyntaxKind.ImportKeyword) {
        if (first !== undefined) {
          const argument = unwrap(first);
          if (isStringPiece(argument) && argument.text.startsWith('data:')) add('data-url', argument.text);
          if (ts.isTemplateExpression(argument) && argument.head.text.startsWith('data:')) add('data-url', argument.head.text);
        }
        checkModule(first);
      }
      if (ts.isIdentifier(callee) && callee.text === 'require') checkModule(first);
      if (ts.isPropertyAccessExpression(callee) && callee.name.text === 'require') checkModule(first);
      // `eval(…)`, `(0, eval)(…)`, `globalThis.eval(…)`, `Function(…)`.
      if (ts.isIdentifier(callee) && callee.text === 'eval') add('eval', 'eval(');
      if (ts.isBinaryExpression(callee) && callee.operatorToken.kind === ts.SyntaxKind.CommaToken) {
        const last = unwrap(callee.right);
        if (ts.isIdentifier(last) && last.text === 'eval') add('eval', '(0, eval)(');
      }
      if (ts.isIdentifier(callee) && callee.text === 'Function') add('function-constructor', 'Function(');
    }
    if (ts.isNewExpression(node)) {
      const callee = unwrap(node.expression);
      if (ts.isIdentifier(callee) && callee.text === 'Function') add('function-constructor', 'new Function');
      // `new URL('data:…')`.
      if (ts.isIdentifier(callee) && callee.text === 'URL' && node.arguments?.[0] !== undefined) {
        const argument = unwrap(node.arguments[0]);
        if (isStringPiece(argument) && argument.text.startsWith('data:')) add('data-url', argument.text);
      }
    }
    // `globalThis.Function`, `global.eval`, `globalThis['Function']`.
    if (ts.isPropertyAccessExpression(node) && isGlobalName(node.expression) && (node.name.text === 'Function' || node.name.text === 'eval')) add(node.name.text === 'eval' ? 'eval' : 'function-constructor', `${node.expression.getText(file)}.${node.name.text}`);
    if (ts.isElementAccessExpression(node) && isGlobalName(node.expression)) {
      const key = unwrap(node.argumentExpression);
      if (isStringPiece(key) && (key.text === 'Function' || key.text === 'eval')) add(key.text === 'eval' ? 'eval' : 'function-constructor', `${node.expression.getText(file)}['${key.text}']`);
    }
    // Параметры: `execArgv: ['-e', …]` (Worker, fork) и `eval: true` (Worker).
    if (ts.isPropertyAssignment(node)) {
      const key = ts.isIdentifier(node.name) ? node.name.text : isStringPiece(node.name) ? node.name.text : undefined;
      if (key === 'execArgv') for (const flag of inlineFlags(node.initializer, true)) add('inline-flag', flag);
      if (key === 'eval' && node.initializer.kind === ts.SyntaxKind.TrueKeyword) add('worker-eval', 'eval: true');
    }
    // `import vm from 'node:vm'`, `export … from 'vm'`, `import vm = require('vm')`.
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) checkModule(node.moduleSpecifier);
    if (ts.isImportEqualsDeclaration(node) && ts.isExternalModuleReference(node.moduleReference)) checkModule(node.moduleReference.expression);
    ts.forEachChild(node, visit);
  };
  visit(file);
  return uses;
}

/** Допустимое число срабатываний каждого вида в файле. */
type Allowance = Readonly<{ reason: string; uses: Readonly<Partial<Record<Kind, number>>> }>;

/**
 * Файлы, где имена `.mjs`/`.cjs`/`.js` допустимы, и сколько их (по видам). Это не дочерние процессы-фикстуры: либо ТЕКСТОВЫЕ входы аудитов и разборщиков (имя и содержимое — данные, не исполняются),
 * либо проверки двойного расширения (`.mjs` и `.ts`), которые пока поддерживают инструменты проекта и уйдут вместе с ним. «Исполняет `.mjs`» — тест запускает файл `.mjs`, чтобы доказать,
 * что инструмент по-прежнему принимает это расширение; такие записи удаляются первыми, когда обнаружение `.mjs` будет снято. Новое срабатывание в этих файлах (сверх числа) — отказ.
 */
const ALLOWED: Readonly<Record<string, Allowance>> = {
  'test/distribution.test.ts': { reason: 'данные аудита публичного дерева: имена путей и содержимое проверяются как текст, ничего не исполняется', uses: { 'script-name': 77 } },
  'test/audit-typescript.test.ts': { reason: 'данные аудита: перечень расширений текстовых файлов (`isTextPath`)', uses: { 'script-name': 1 } },
  'test/dependency-policy.test.ts': { reason: 'данные политики зависимостей: поля package.json и lock-файла как текст, в том числе строки сценариев с флагом встроенного кода, которые политика отвергает и не запускает', uses: { 'script-name': 9, 'inline-flag': 5 } },
  'test/excerpts/excerpts.test.ts': { reason: 'данные детектора заимствованных выдержек: текст файлов дерева; `npm-cli.js` — файл самого npm (внешний инструмент, не фикстура)', uses: { 'script-name': 8 } },
  'test/source-gates.test.ts': { reason: 'данные правил графа импортов: синтетические деревья из текстов, читаются разборщиком и не исполняются', uses: { 'script-name': 14 } },
  'test/temp-tree.test.ts': { reason: 'данные оснастки временных деревьев: файлы только пишутся, копируются и сравниваются', uses: { 'script-name': 12 } },
  'test/implementation-matrix-sources.test.ts': { reason: 'данные учёта тестов матрицы: пустые файлы с именами, исполняемого содержимого нет', uses: { 'script-name': 16 } },
  'test/kernel-hygiene.test.ts': { reason: 'данные разборщика спецификаторов: тексты импортов, не исполняются', uses: { 'script-name': 2 } },
  'test/kernel-dead-code-removed.test.ts': { reason: 'проверка отсутствия файла в обоих расширениях исходников: ничего не создаёт и не запускает', uses: { 'script-name': 1 } },
  'acceptance/kernel-stdio-observed-helper.test.ts': { reason: 'данные сравнения снимков запуска: имя скрипта в снимке, процесс по нему не запускается', uses: { 'script-name': 1 } },
  'scripts/lib/public-audit.ts': { reason: 'инструмент: перечень расширений текстовых файлов публичного дерева', uses: { 'script-name': 3 } },
  'scripts/lib/source-files.ts': { reason: 'инструмент: обнаружение исходников в двух расширениях (`.mjs` и `.ts`)', uses: { 'script-name': 1 } },
  'test/source-files.test.ts': { reason: 'проверка двойного расширения; исполняет `.mjs`: раннер Node запускает тестовые файлы `.mjs` и `.ts` одной маской (дерево во временном каталоге)', uses: { 'script-name': 72 } },
  'test/test-contours.test.ts': { reason: 'проверка двойного расширения; исполняет `.mjs`: контуры `test/*.test.{mjs,ts}` и release-check запускают файлы `.mjs` и `.ts` во временном дереве', uses: { 'script-name': 13 } },
  'test/kernel-doubles-hook.test.ts': { reason: 'проверка двойного расширения; исполняет `.mjs`: хук подмены модулей ядра загружает реальный `kernel/xml.mjs` во временном дереве', uses: { 'script-name': 15 } },
};

/** Расхождения найденных срабатываний с перечнем: лишние (нет в перечне или сверх числа) и недостающие (перечень шире, чем есть). */
function allowanceProblems(found: ReadonlyMap<string, readonly Use[]>, allowed: Readonly<Record<string, Allowance>>): string[] {
  const problems: string[] = [];
  for (const [path, uses] of found) {
    const entry = allowed[path];
    for (const kind of new Set(uses.map((use) => use.kind))) {
      const mine = uses.filter((use) => use.kind === kind);
      const limit = entry?.uses[kind] ?? 0;
      if (mine.length > limit) problems.push(`${path}: лишнее срабатывание «${kind}» (${mine.length} при допустимых ${limit}): ${[...new Set(mine.map((use) => use.text))].slice(0, 4).join('; ')}`);
    }
  }
  for (const [path, entry] of Object.entries(allowed)) {
    for (const [kind, limit] of Object.entries(entry.uses)) {
      const actual = (found.get(path) ?? []).filter((use) => use.kind === kind).length;
      if (actual < limit) problems.push(`${path}: в перечне «${kind}» ${limit}, а в файле ${actual}: уменьшите число или удалите запись`);
    }
  }
  return problems;
}

/** Файлы `.ts` областей проекта и их срабатывания (пути с `/`). */
function usesOfTree(): Map<string, Use[]> {
  const found = new Map<string, Use[]>();
  for (const area of AREAS) {
    for (const entry of readdirSync(join(ROOT, area), { recursive: true, withFileTypes: true })) {
      if (!entry.isFile() || !entry.name.endsWith('.ts') || entry.parentPath.includes(`${sep}node_modules`)) continue;
      const path = join(entry.parentPath, entry.name);
      const uses = scriptUses(readFileSync(path, 'utf8'));
      if (uses.length > 0) found.set(relative(ROOT, path).split(sep).join('/'), uses);
    }
  }
  return found;
}

const kindsOf = (text: string): string[] => [...new Set(scriptUses(text).map((use) => use.kind))].sort();

test('в test/, acceptance/, scripts/ и src/ нет файлов JavaScript (`.js`, `.mjs`, `.cjs`, `.jsx`)', () => {
  const own: string[] = [];
  for (const area of AREAS) {
    for (const entry of readdirSync(join(ROOT, area), { recursive: true, withFileTypes: true })) {
      if (entry.isFile() && /\.(?:mjs|cjs|jsx?)$/.test(entry.name) && !entry.parentPath.includes(`${sep}node_modules`)) own.push(relative(ROOT, join(entry.parentPath, entry.name)).split(sep).join('/'));
    }
  }
  assert.deepEqual(own, []);
});

test('исполняемых фикстур-строк нет: имя скриптового файла, встроенный код, `Function`, `eval` и `vm` — только в файлах перечня и не сверх перечисленного числа; каждая запись перечня нужна', () => {
  const found = usesOfTree();
  assert.deepEqual(allowanceProblems(found, ALLOWED), [], 'фикстура-процесс — файл `.ts` (test/helpers/*-child.ts), а не строка во временный каталог под именем `.mjs`/`.js` и не код во флаге `-e`');
  assert.deepEqual(Object.keys(ALLOWED).filter((path) => !existsSync(join(ROOT, path))), [], 'запись перечня указывает на файл, которого нет');
});

test('разрешение — на число срабатываний, а не на весь файл: лишний запуск, имя скрипта или `new Function` в разрешённом файле отказ; меньше перечисленного — тоже', () => {
  const allowedPath = 'test/temp-tree.test.ts';
  const real = readFileSync(join(ROOT, allowedPath), 'utf8');
  // Сравнивается один файл: записи перечня о других файлах здесь не участвуют.
  const check = (text: string, path: string = allowedPath, allowed: Readonly<Record<string, Allowance>> = ALLOWED): string[] => {
    const own = Object.fromEntries(Object.entries(allowed).filter(([name]) => name === path));
    return allowanceProblems(new Map([[path, scriptUses(text)]]), own);
  };
  assert.deepEqual(check(real), [], 'настоящий разрешённый файл проходит');
  assert.match(check(`${real}\nspawnSync(process.execPath, ['-e', '1']);\n`).join('\n'), /temp-tree\.test\.ts: лишнее срабатывание «inline-flag»/, 'лишний запуск с кодом внутри разрешённого файла');
  assert.match(check(`${real}\nwriteInside(root, 'extra.mjs', '');\n`).join('\n'), /лишнее срабатывание «script-name» \(13 при допустимых 12\)/, 'ещё одно имя скрипта сверх числа');
  assert.match(check(`${real}\nconst run = new Function('return 1');\n`).join('\n'), /лишнее срабатывание «function-constructor»/, 'другой вид срабатывания в разрешённом файле');
  assert.match(check(`${real}\nconst parts = ['m', 'j', 's'].join('');\n`).join('\n'), /лишнее срабатывание «script-name-parts»/, 'имя из частей в разрешённом файле');
  const synthetic: Readonly<Record<string, Allowance>> = { 'x/y.ts': { reason: 'проба', uses: { 'script-name': 2 } } };
  assert.match(check("const one = 'a.mjs';\n", 'x/y.ts', synthetic).join('\n'), /в перечне «script-name» 2, а в файле 1: уменьшите число/, 'перечень шире, чем есть');
  assert.deepEqual(check("const one = 'a.mjs'; const two = 'b.cjs';\n", 'x/y.ts', synthetic), [], 'точное число проходит');
  assert.match(check("const one = 'a.mjs';\n", 'x/z.ts', synthetic).join('\n'), /x\/z\.ts: лишнее срабатывание «script-name» \(1 при допустимых 0\)/, 'файл вне перечня');
});

test('ворота узнают прямые формы встроенного и динамического кода и имён скриптов (прежние фикстуры, `process.argv[0]`, `--eval=`, массив в переменной, `execArgv`, `eval: true`, `vm`, `Function(`, `data:`, имя из частей)', () => {
  const caught: Readonly<Record<string, readonly [string, string]>> = {
    'writeInside(…, имя .mjs)': ["const script = writeInside(dir, 'flood.mjs', 'x');", 'script-name'],
    'join(…, имя .js)': ["const script = join(work, 'run.js');", 'script-name'],
    'шаблон с подстановкой': ['const script = join(work, `${name}.cjs`);', 'script-name'],
    'шаблон без подстановки': ['const script = `child.mjs`;', 'script-name'],
    'голое расширение': ["for (const extension of ['mjs', 'ts']) use(extension);", 'script-name'],
    'расширение с точкой': ["const ext = '.mjs';", 'script-name'],
    'имя из трёх частей через join': ["const name = ['m', 'j', 's'].join('');", 'script-name-parts'],
    'имя с точкой через join с разделителем': ["const name = ['x', 'mjs'].join('.');", 'script-name-parts'],
    'имя из частей через +': ["const name = 'm' + 'js';", 'script-name-parts'],
    'имя из частей через + в скобках': ["const name = ('x.' + 'c') + 'js';", 'script-name-parts'],
    'запуск с -e': ["spawnSync(process.execPath, ['-e', code]);", 'inline-flag'],
    'запуск с --eval': ["spawnSync(process.execPath, ['--permission', '--eval', code]);", 'inline-flag'],
    'запуск с --eval=код': ["spawnSync(process.execPath, ['--eval=1']);", 'inline-flag'],
    'запуск с --input-type': ["spawnSync(process.execPath, ['--input-type=module', '-e', code]);", 'inline-flag'],
    'запуск с -p': ["execFileSync('node', ['-p', code]);", 'inline-flag'],
    'запуск с --print=': ["execFileSync('node.exe', ['--print=1']);", 'inline-flag'],
    'запуск с -pe': ["spawnSync(process.execPath, ['-pe', code]);", 'inline-flag'],
    'process.argv[0]': ["spawn(process.argv[0], ['-e', code]);", 'inline-flag'],
    'process.argv0': ["spawn(process.argv0, ['-e', code]);", 'inline-flag'],
    'execPath из импорта': ["spawnSync(execPath, ['-e', code]);", 'inline-flag'],
    'метод child_process': ["cp.spawnSync(process.execPath, ['-e', code]);", 'inline-flag'],
    'шаблонный флаг до -e': ['spawnSync(process.execPath, [`--allow-fs-read=${dir}`, \'-e\', code]);', 'inline-flag'],
    'массив аргументов в переменной': ["const args = ['-e', code];\nspawnSync(process.execPath, args);", 'inline-flag'],
    'массив в переменной с as const': ["const args = ['--permission', '-p', code] as const;\nspawnSync(process.execPath, args);", 'inline-flag'],
    'массив через ...': ["const flags = ['--input-type=module'];\nspawnSync(process.execPath, [...flags, script]);", 'inline-flag'],
    'неизвестное ... перед -e': ["spawnSync(process.execPath, [...extra, '-e', code]);", 'inline-flag'],
    'execArgv у fork': ["fork(child, [], { execArgv: ['-e', code] });", 'inline-flag'],
    'execArgv у Worker': ["new Worker(file, { execArgv: ['--eval=1'] });", 'inline-flag'],
    'execArgv в переменной': ["const flags = ['--print'];\nnew Worker(file, { execArgv: flags });", 'inline-flag'],
    'строка команды': ["execSync('node " + '-e "1"\');', 'inline-flag'],
    'eval: true у Worker': ["new Worker(code, { eval: true });", 'worker-eval'],
    'new Function': ["const run = new Function('return 1');", 'function-constructor'],
    'Function( без new': ["const run = Function('return 1');", 'function-constructor'],
    'globalThis.Function': ["const run = globalThis.Function('return 1');", 'function-constructor'],
    'new global.Function': ["const run = new global.Function('return 1');", 'function-constructor'],
    'globalThis[\'Function\']': ["const run = globalThis['Function']('return 1');", 'function-constructor'],
    'eval(': ['const value = eval(code);', 'eval'],
    '(0, eval)(': ['const value = (0, eval)(code);', 'eval'],
    'globalThis.eval': ['const value = globalThis.eval(code);', 'eval'],
    'node:vm': ["import vm from 'node:vm';\nuse(vm);", 'vm'],
    'vm без префикса': ["import { runInNewContext } from 'vm';\nuse(runInNewContext);", 'vm'],
    'реэкспорт vm': ["export { Script } from 'node:vm';", 'vm'],
    'import vm = require': ["import vm = require('node:vm');\nuse(vm);", 'vm'],
    'require(vm)': ["const vm = require('node:vm');", 'vm'],
    'require(vm) без префикса': ["const vm = require('vm');", 'vm'],
    'module.require(vm)': ["const vm = module.require('vm');", 'vm'],
    'import(vm)': ["const vm = await import('node:vm');", 'vm'],
    'import(data:)': ["await import('data:text/javascript,export default 1');", 'data-url'],
    'import(data:) в шаблоне': ['await import(`data:text/javascript,${code}`);', 'data-url'],
    'new URL(data:)': ["const url = new URL('data:text/javascript,1');", 'data-url'],
    'адрес data:text/javascript в литерале': ["const url = 'data:text/javascript,1';", 'data-url'],
    '...-расширение известного массива перед -e': ["const prefix = ['--permission'];\nspawnSync(process.execPath, [...prefix, '-e', code]);", 'inline-flag'],
    'массив из массивов слева направо': ["const a = ['--permission'];\nconst b = [...a, '-p'];\nspawnSync(process.execPath, [...b, code]);", 'inline-flag'],
    'переменная видна из вложенной функции': ["const args = ['-e', code];\nfunction run() { spawnSync(process.execPath, args); }", 'inline-flag'],
    'переменная своей функции при одноимённой чужой': ["function other() { const args = [script]; use(args); }\nfunction mine() { const args = ['-e', code]; spawnSync(process.execPath, args); }", 'inline-flag'],
    'переменная блока затеняет внешнюю не в пользу кода': ["const args = [script];\n{ const args = ['-e', code]; spawnSync(process.execPath, args); }", 'inline-flag'],
    'псевдоним process.execPath': ["const exe = process.execPath;\nspawn(exe, ['-e', '1']);", 'inline-flag'],
    'псевдоним process.argv[0]': ["const exe = process.argv[0];\nspawnSync(exe, ['--eval=1']);", 'inline-flag'],
    'псевдоним строки node': ["const exe = 'node';\nexecFileSync(exe, ['-p', '1']);", 'inline-flag'],
    'псевдоним псевдонима': ["const a = process.execPath;\nconst b = a;\nspawn(b, ['-e', '1']);", 'inline-flag'],
    'псевдоним в области функции': ["function run() { const exe = process.execPath; spawnSync(exe, ['-e', '1']); }", 'inline-flag'],
    'строка команды с другими опциями до флага': ["execSync('node --no-warnings " + '-e "1"\');', 'inline-flag'],
    'строка команды с опцией со значением через =': ["execSync('node --max-old-space-size=100 " + "-p 1');", 'inline-flag'],
    'строка команды с node.exe': ["execSync('node.exe --no-warnings --ev" + "al=1');", 'inline-flag'],
  };
  for (const [what, [text, kind]] of Object.entries(caught)) assert.ok(kindsOf(text).includes(kind), `должно срабатывать как «${kind}»: ${what} (найдено: ${kindsOf(text).join(', ') || 'ничего'})`);
  const harmless: Readonly<Record<string, string>> = {
    'файл .ts': "const script = writeInside(dir, 'flood.ts', 'x');",
    'файл .json и .mts': "const files = ['a.json', 'probe.mts', 'kernel.d.mts', 'js-yaml.txt'];",
    'текст с пробелами': "const body = `import './x.mjs';\\nexport const a = 1;`; const title = 'only .mjs and .cjs here';",
    'слова в комментариях': '// writeInside(dir, "a.mjs"); new Function(x); eval(y); import vm from "vm"; execArgv: ["-e"]\n/* node ' + '-e; globalThis.Function */\nexport const a = 1;',
    'компилятор с -p': "spawnSync(process.execPath, [TSC, '-p', tsconfig]);",
    'компилятор с -p в переменной': "const args = [TSC, '-p', tsconfig];\nspawnSync(process.execPath, args);",
    'скрипт и его -p/-e': "const args = [script, '-e', '-p'];\nspawnSync(process.execPath, args);",
    'файл дочернего процесса': "spawnSync(process.execPath, ['--permission', '--allow-fs-read=x', script]);",
    'шаблонный флаг и файл': 'spawnSync(process.execPath, [`--allow-fs-read=${dir}`, script, \'-p\']);',
    'раннер тестов': "spawnSync(process.execPath, ['--test', 'test/*.test.ts']);",
    'git с -e': "spawnSync('git', ['-e', 'x']);",
    'fork: -p — аргумент скрипта': "fork(child, ['-p', 'x'], { execArgv: ['--permission'] });",
    'Worker без eval': "new Worker(file, { eval: false, execArgv: ['--permission'] });",
    'eval не булево истинное': 'new Worker(file, { eval: flag });',
    'метод eval и Function как значение': 'const a = other.eval(x); const f = Function; use(a, f);',
    'Function как тип': 'const accept = (callback: Function): void => { use(callback); };',
    'чужой объект с Function': 'const a = registry.Function(x); const b = registry.eval;',
    'сложение строк и чисел': "const a = 'a' + 'b'; const b = 'x' + 1; const c = ['a', 'b'].join('');",
    'join не имя файла': "const a = ['x', '.ts'].join(''); const b = ['a', 'b'].join('.');",
    'динамический импорт файла .ts': "const a = await import('./x.ts'); const b = await import('node:fs');",
    'new URL с файлом': "const url = new URL('./x.ts', base);",
    'require другого модуля': "const fs = require('node:fs');",
    'строка команды без кода': "execSync('node " + "-v');",
    '...-расширение известного массива с первым не-флагом': "const prefix = [TSC];\nspawn(process.execPath, [...prefix, '-p', project]);",
    'массив из массивов: не-флаг в первом': "const a = [TSC];\nconst b = [...a, '-p'];\nspawnSync(process.execPath, [...b, project]);",
    'массив из массивов: не-флаг между': "const a = ['--permission'];\nspawnSync(process.execPath, [...a, script, '-e', code]);",
    'одноимённая переменная другой функции не видна': "function other() { const args = ['-e', code]; use(args); }\nfunction mine() { spawnSync(process.execPath, args); }",
    'одноимённая переменная с аргументами скрипта': "function other() { const args = ['-e', code]; use(args); }\nfunction mine() { const args = [script, '-p']; spawnSync(process.execPath, args); }",
    'параметр затеняет внешний массив': "const args = ['-e', code];\nfunction mine(args: string[]) { spawnSync(process.execPath, args); }",
    'переменная блока затеняет внешнюю массивом скрипта': "const args = ['-e', code];\n{ const args = [script]; spawnSync(process.execPath, args); }",
    'let — значение неизвестно': "let args = ['-e', code];\nspawnSync(process.execPath, args);",
    'массив объявлен дважды в одной области': "var args = ['-e', code];\nvar args = [script];\nspawnSync(process.execPath, args);",
    'псевдоним не Node': "const runner = 'tsc';\nspawnSync(runner, ['-e', code]);",
    'псевдоним из другой функции не виден': "function other() { const exe = process.execPath; use(exe); }\nfunction mine() { spawnSync(exe, ['-e', code]); }",
    'псевдоним Node, но скрипт и его -e': "const exe = process.execPath;\nspawnSync(exe, [script, '-e', code]);",
    'строка команды: скрипт после node': "execSync('node ./tsc " + "-p project');",
    'строка команды: опции и скрипт': "execSync('node --no-warnings ./x.ts " + "-e 1');",
    'слово node в тексте': "const title = 'use node for the task " + "-e';",
  };
  for (const [what, text] of Object.entries(harmless)) assert.deepEqual(scriptUses(text), [], `не должно срабатывать: ${what}`);
});

