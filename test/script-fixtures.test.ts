// В собственном коде проекта не остаётся JavaScript, в том числе исполняемых фикстур: дочерние процессы тестов — файлы `.ts` (test/helpers/*-child.ts, acceptance/helpers/*-child.ts), а не строки,
// записанные во временный каталог под именем `.mjs`/`.cjs`/`.js`, и не код во флагах `-e`/`--eval`/`--input-type`. Ворота читают файлы `.ts` из test/, acceptance/, scripts/ и src/ по узлам синтаксического
// дерева: строковый литерал, целиком являющийся именем скриптового файла (`x.mjs`, хвост шаблона `.cjs`, голое `js`), вызов запуска Node с флагом встроенного кода, `new Function`, `eval(` и импорт `node:vm`
// допустимы только в файлах перечня ALLOWED, с причиной. Слова в комментариях и в тексте с пробелами (содержимое фикстур-данных, сообщения) не считаются.
// Перечень — потолок: запись без единого срабатывания тоже отказ (удаляйте её), чтобы он только сокращался вместе с поддержкой `.mjs` в инструментах (`scripts/lib/source-files.ts`).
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
/** Флаги Node, после которых следующий аргумент — код, а не файл. */
const INLINE_FLAG = /^(?:-e|-p|--eval|--print|--input-type=.*)$/;
const INLINE_ANYWHERE = /^(?:--eval|--input-type=.*)$/;
const LAUNCHERS = new Set(['spawn', 'spawnSync', 'execFile', 'execFileSync', 'fork']);

/** Что делает текст `.ts`: имена скриптовых файлов в литералах, встроенный код во флагах запуска Node, `new Function`, `eval(`, импорт `node:vm` (по узлам дерева, без комментариев). */
function scriptUses(text: string): string[] {
  const file = ts.createSourceFile('probe.ts', text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const uses: string[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node) || ts.isTemplateHead(node) || ts.isTemplateMiddle(node) || ts.isTemplateTail(node)) {
      if (SCRIPT_NAME.test(node.text)) uses.push(`имя скрипта: ${node.text}`);
      if (INLINE_ANYWHERE.test(node.text)) uses.push(`флаг встроенного кода: ${node.text}`);
    }
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression)) {
      if (node.expression.text === 'eval') uses.push('eval(');
      if (LAUNCHERS.has(node.expression.text)) {
        const [command, args] = node.arguments;
        const isNode = command !== undefined && (command.getText(file) === 'process.execPath' || (ts.isStringLiteral(command) && command.text === 'node'));
        if (isNode && args !== undefined && ts.isArrayLiteralExpression(args)) {
          // Флаги Node идут до файла: разбор останавливается на первом аргументе, который не литерал-флаг (после него `-p` — уже аргумент скрипта, как у компилятора).
          for (const element of args.elements) {
            if (!ts.isStringLiteral(element) || !element.text.startsWith('-')) break;
            if (INLINE_FLAG.test(element.text)) uses.push(`флаг встроенного кода: ${element.text}`);
          }
        }
      }
    }
    if (ts.isNewExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === 'Function') uses.push('new Function');
    if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier) && /^(?:node:)?vm$/.test(node.moduleSpecifier.text)) uses.push('импорт node:vm');
    ts.forEachChild(node, visit);
  };
  visit(file);
  return uses;
}

/**
 * Файлы, где имена `.mjs`/`.cjs`/`.js` допустимы, и почему. Это не дочерние процессы-фикстуры: либо ТЕКСТОВЫЕ входы аудитов и разборщиков (имя и содержимое — данные, не исполняются),
 * либо проверки двойного расширения (`.mjs` и `.ts`), которые пока поддерживают инструменты проекта и уйдут вместе с ним. «Исполняет `.mjs`» — тест запускает файл `.mjs`, чтобы доказать,
 * что инструмент по-прежнему принимает это расширение; такие записи удаляются первыми, когда обнаружение `.mjs` будет снято.
 */
const ALLOWED: Readonly<Record<string, string>> = {
  'test/distribution.test.ts': 'данные аудита публичного дерева: имена путей и содержимое проверяются как текст, ничего не исполняется',
  'test/audit-typescript.test.ts': 'данные аудита: перечень расширений текстовых файлов (`isTextPath`)',
  'test/dependency-policy.test.ts': 'данные политики зависимостей: поля package.json и lock-файла как текст',
  'test/excerpts/excerpts.test.ts': 'данные детектора заимствованных выдержек: текст файлов дерева; `npm-cli.js` — файл самого npm (внешний инструмент, не фикстура)',
  'test/source-gates.test.ts': 'данные правил графа импортов: синтетические деревья из текстов, читаются разборщиком и не исполняются',
  'test/temp-tree.test.ts': 'данные оснастки временных деревьев: файлы только пишутся, копируются и сравниваются',
  'test/implementation-matrix-sources.test.ts': 'данные учёта тестов матрицы: пустые файлы с именами, исполняемого содержимого нет',
  'test/kernel-hygiene.test.ts': 'данные разборщика спецификаторов: тексты импортов, не исполняются',
  'test/kernel-dead-code-removed.test.ts': 'проверка отсутствия файла в обоих расширениях исходников: ничего не создаёт и не запускает',
  'acceptance/kernel-stdio-observed-helper.test.ts': 'данные сравнения снимков запуска: имя скрипта в снимке, процесс по нему не запускается',
  'scripts/lib/public-audit.ts': 'инструмент: перечень расширений текстовых файлов публичного дерева',
  'scripts/lib/source-files.ts': 'инструмент: обнаружение исходников в двух расширениях (`.mjs` и `.ts`)',
  'test/source-files.test.ts': 'проверка двойного расширения; исполняет `.mjs`: раннер Node запускает тестовые файлы `.mjs` и `.ts` одной маской (дерево во временном каталоге)',
  'test/test-contours.test.ts': 'проверка двойного расширения; исполняет `.mjs`: контуры `test/*.test.{mjs,ts}` и release-check запускают файлы `.mjs` и `.ts` во временном дереве',
  'test/kernel-doubles-hook.test.ts': 'проверка двойного расширения; исполняет `.mjs`: хук подмены модулей ядра загружает реальный `kernel/xml.mjs` во временном дереве',
};

/** Файлы `.ts` областей проекта и их срабатывания (пути с `/`). */
function usesOfTree(): Map<string, string[]> {
  const found = new Map<string, string[]>();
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

test('в test/, acceptance/, scripts/ и src/ нет файлов JavaScript (`.js`, `.mjs`, `.cjs`, `.jsx`)', () => {
  const own: string[] = [];
  for (const area of AREAS) {
    for (const entry of readdirSync(join(ROOT, area), { recursive: true, withFileTypes: true })) {
      if (entry.isFile() && /\.(?:mjs|cjs|jsx?)$/.test(entry.name) && !entry.parentPath.includes(`${sep}node_modules`)) own.push(relative(ROOT, join(entry.parentPath, entry.name)).split(sep).join('/'));
    }
  }
  assert.deepEqual(own, []);
});

test('исполняемых фикстур-строк нет: имя скриптового файла, встроенный код, `new Function`, `eval(` и `node:vm` — только в файлах перечня, и каждая запись перечня нужна', () => {
  const found = usesOfTree();
  const stray = [...found].filter(([path]) => ALLOWED[path] === undefined).map(([path, uses]) => `${path}: ${[...new Set(uses)].slice(0, 4).join('; ')}`);
  assert.deepEqual(stray, [], 'фикстура-процесс — файл `.ts` (test/helpers/*-child.ts), а не строка во временный каталог под именем `.mjs`/`.js` и не код во флаге `-e`');
  assert.deepEqual(Object.keys(ALLOWED).filter((path) => !existsSync(join(ROOT, path))), [], 'запись перечня указывает на файл, которого нет');
  assert.deepEqual(Object.keys(ALLOWED).filter((path) => existsSync(join(ROOT, path)) && !found.has(path)), [], 'запись перечня без срабатываний: удалите её');
});

test('ворота узнают прежние фикстуры: запись `.mjs` во временный каталог, шаблонное имя, голое расширение, `-e`, `--input-type`, `new Function`, `eval(`, `node:vm`; `.ts`, текст с пробелами и флаги скриптов — нет', () => {
  const caught: Readonly<Record<string, string>> = {
    'writeInside(…, имя .mjs)': "const script = writeInside(dir, 'flood.mjs', 'x');",
    'join(…, имя .js)': "const script = join(work, 'run.js');",
    'шаблон с подстановкой': 'const script = join(work, `${name}.cjs`);',
    'шаблон без подстановки': 'const script = `child.mjs`;',
    'голое расширение': "for (const extension of ['mjs', 'ts']) use(extension);",
    'расширение с точкой': "const ext = '.mjs';",
    'node -e': "spawnSync(process.execPath, ['-e', code]);",
    'node --eval': "spawnSync(process.execPath, ['--permission', '--eval', code]);",
    'node --input-type': "spawnSync(process.execPath, ['--input-type=module', '-e', code]);",
    'node -p': "execFileSync('node', ['-p', code]);",
    'флаг встроенного кода в переменной массива': "const flags = ['--input-type=module']; use(flags);",
    'new Function': "const run = new Function('return 1');",
    'eval(': "const value = eval(code);",
    'node:vm': "import vm from 'node:vm';\nuse(vm);",
    'vm без префикса': "import { runInNewContext } from 'vm';\nuse(runInNewContext);",
  };
  for (const [what, text] of Object.entries(caught)) assert.notDeepEqual(scriptUses(text), [], `должно срабатывать: ${what}`);
  const harmless: Readonly<Record<string, string>> = {
    'файл .ts': "const script = writeInside(dir, 'flood.ts', 'x');",
    'файл .json и .mts': "const files = ['a.json', 'probe.mts', 'kernel.d.mts', 'js-yaml.txt'];",
    'текст с пробелами': "const body = `import './x.mjs';\\nexport const a = 1;`; const title = 'only .mjs and .cjs here';",
    'слова в комментариях': '// writeInside(dir, "a.mjs"); new Function(x); eval(y); import vm from "vm"\n/* node -e */\nexport const a = 1;',
    'компилятор с -p': "spawnSync(process.execPath, [TSC, '-p', tsconfig]);",
    'файл дочернего процесса': "spawnSync(process.execPath, ['--permission', '--allow-fs-read=x', script]);",
    'раннер тестов': "spawnSync(process.execPath, ['--test', 'test/*.test.ts']);",
    'git с -e': "spawnSync('git', ['-e', 'x']);",
    'метод eval и Function как значение': 'const a = other.eval(x); const f = Function; use(a, f);',
  };
  for (const [what, text] of Object.entries(harmless)) assert.deepEqual(scriptUses(text), [], `не должно срабатывать: ${what}`);
});
