// Common header of the operation modules src/operations/<SDKName>.ts: the template is pinned by a test so that 156 modules do not drift apart.
// Template: three mandatory comment lines, optional note lines `// …`, exactly one empty line and the first `import`:
//   // SDK operation <SDKName>: session <class>, risk <risk>, domain <domain>.
//   // Exports: declaration (frozen declaration data; the registry binds it through operations/bind.ts).
//   // Consumes: operations/declare.ts. Contract: WSDL elements <SDKName> and <SDKName>Response[, types <Type>, …]; reference docs/en/reference/<SDKName>.md and docs/ru/reference/<SDKName>.md.
// The service files declare.ts, bind.ts and index.ts do not follow the template. The checking function is verified separately on corrupted copies.
// Existence of the reference cards is checked by the documentation contour (test/docs/), not here.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { listSourceFiles, logicalName, resolveSourcePath } from '../scripts/lib/source-files.ts';

const OPERATIONS = fileURLToPath(new URL('../src/operations/', import.meta.url));
const SERVICE = new Set(['declare', 'bind', 'index']);
const EXPORTS_LINE = '// Exports: declaration (frozen declaration data; the registry binds it through operations/bind.ts).';

// A module of an operation is a `.mjs` or a `.ts` file (one logical name, one file); the service modules do not follow the template.
const modules = listSourceFiles(new URL('../', import.meta.url), { area: 'src/operations', recursive: false }).filter((file) => !SERVICE.has(logicalName(file))).sort();

/** Violations of the header template for one module (an empty array means the header is correct). `name` is the file name without `.mjs`; `declaration` supplies the labels. */
function headerProblems(name: string, text: string, declaration: { readonly sessionClass: string; readonly risk: string; readonly domain: string }) {
  const problems: string[] = [];
  const lines = text.split('\n');
  if (text.includes('\r')) problems.push('CR in text (LF required)');
  const [first = '', second = '', third = ''] = lines;
  const expected = `// SDK operation ${name}: session ${declaration.sessionClass}, risk ${declaration.risk}, domain ${declaration.domain}.`;
  if (first !== expected) problems.push(`line 1: expected «${expected}»`);
  if (second !== EXPORTS_LINE) problems.push('line 2: «// Exports: declaration (frozen declaration data; …)»');
  if (!new RegExp(`^// Consumes: operations/declare\\.ts\\. Contract: WSDL elements ${name} and ${name}Response(?:, types [A-Za-z]+(?:, [A-Za-z]+)*)?; reference docs/en/reference/${name}\\.md and docs/ru/reference/${name}\\.md\\.$`).test(third)) problems.push('line 3: «// Consumes: operations/declare.ts. Contract: WSDL elements <Name> and <Name>Response[, types <Type>, …]; reference docs/en/reference/<Name>.md and docs/ru/reference/<Name>.md.»');
  if (/\bL\d{2,}\b/.test(`${first}${second}${third}`)) problems.push('lines 1–3 must not carry line numbers of the vendor document');
  if (/[\u0400-\u04FF]/.test(`${first}${second}${third}`)) problems.push('lines 1–3 must be in English');
  const end = lines.findIndex((line) => !line.startsWith('// '));
  if (end < 3) problems.push('header has fewer than three comment lines');
  else {
    if (lines[end] !== '') problems.push(`no empty line after the comments (line ${end + 1}: ${lines[end]!.slice(0, 30)})`);   // `!`: end ≥ 3 — индекс строки найден; иначе TypeError, как и раньше
    else if (!lines[end + 1]?.startsWith('import ')) problems.push('the first import must follow the single empty line');
    if (lines.slice(3, end).some((line) => /^\/\/ (?:SDK operation|Exports|Consumes):/.test(line))) problems.push('a note repeats a service line of the header');
  }
  return problems;
}

const declarationOf = async (file: string) => (await import(pathToFileURL(`${OPERATIONS}${file}`).href)).declaration;

test('в слое есть модули операций для проверки шапки', () => {
  assert.equal(modules.length, 156, `найдено модулей: ${modules.length}`);
  for (const file of modules) assert.match(file, /^[A-Z][A-Za-z0-9]*\.(?:mjs|ts)$/, file);
});

test('шапка каждого модуля операции — единый шаблон: три строки, пустая строка, import; метки в шапке равны декларации', async () => {
  const failures: string[] = [];
  for (const file of modules) {
    const problems = headerProblems(logicalName(file), await readFile(`${OPERATIONS}${file}`, 'utf8'), await declarationOf(file));
    if (problems.length > 0) failures.push(`${file}: ${problems.join('; ')}`);
  }
  assert.deepEqual(failures, [], `нарушений шаблона шапки: ${failures.length}`);
});

test('имя файла = declaration.name', async () => {
  for (const file of modules) assert.equal((await declarationOf(file)).name, logicalName(file), `${file}: declaration.name`);
});

test('проверка шапки чувствительна: испорченные копии эталонной шапки отвергаются', async () => {
  const name = 'GetCardCodeFromUID';
  const goodFile = resolveSourcePath(new URL('../', import.meta.url), `src/operations/${name}`);
  const good = await readFile(goodFile, 'utf8');
  const declaration = await declarationOf(goodFile.slice(OPERATIONS.length));
  assert.deepEqual(headerProblems(name, good, declaration), [], 'эталон должен проходить');
  const lines = good.split('\n');
  const withoutLine = (index: number) => lines.filter((_, i) => i !== index).join('\n');
  const importAt = lines.findIndex((line) => line.startsWith('import '));
  const bad = {
    'нет пустой строки перед import': lines.filter((line, i) => !(i === importAt - 1 && line === '')).join('\n'),
    'две пустые строки перед import': good.replace('\nimport ', '\n\nimport '),
    'нет первой строки': withoutLine(0),
    'устаревшая первая строка': good.replace('// SDK operation', '// Legacy header: operation'),
    'чужое имя операции в первой строке': good.replace(`SDK operation ${name}:`, 'SDK operation GetOtherName:'),
    'иной класс сеанса в первой строке': good.replace(`session ${declaration.sessionClass},`, 'session S9,'),
    'иной риск в первой строке': good.replace(`risk ${declaration.risk},`, 'risk none,'),
    'устаревшая строка «Export:»': good.replace('// Exports: declaration (', '// Export: declaration ('),
    'сокращённая строка экспортов': good.replace(EXPORTS_LINE, '// Exports: declaration.'),
    'строка «WSDL:» вместо «Consumes»': good.replace('// Consumes: operations/declare.ts. Contract: WSDL', '// WSDL:'),
    'нет имён элементов WSDL': good.replace(/Contract: WSDL [^;]*;/, 'Contract: WSDL;'),
    'номера строк WSDL вместо имён': good.replace(/Contract: WSDL [^;]*;/, `Contract: WSDL request L${'1'}234–${'1'}240, response L${'1'}241–${'1'}247;`),
    'имена чужой операции': good.replace(/Contract: WSDL elements \w+ and \w+Response/, 'Contract: WSDL elements GetOther and GetOtherResponse'),
    'номер строки добавлен к именам': good.replace('; reference docs/en', `, L${'2'}11–${'2'}16; reference docs/en`),
    'справочник другой операции': good.replace(`docs/en/reference/${name}.md`, 'docs/en/reference/GetOther.md'),
    'нет ссылки на справочник': good.replace(` reference docs/en/reference/${name}.md and docs/ru/reference/${name}.md.`, ''),
    'русский текст в первой строке': good.replace(`risk ${declaration.risk},`, `risk ${declaration.risk}, чтение,`),
    'код сразу после шапки': good.replace(/\n\nimport /, '\nconst x = 1;\n\nimport '),
    'CRLF': good.replaceAll('\n', '\r\n'),
  };
  for (const [what, text] of Object.entries(bad)) assert.notDeepEqual(headerProblems(name, text, declaration), [], `должно отвергаться: ${what}`);
});
