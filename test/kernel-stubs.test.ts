// Каркас ядра: модули src/kernel/* по точным путям, общая основа shared.ts, контракт contracts/kernel.d.mts.
// Тест защищает основу: имена экспортов обязаны сохраниться и быть объявлены в контракте. Поведение ядра не проверяется — его проверяют тесты отдельных модулей.
// Заглушек нет: проверяются шапка модуля (описание, экспорты, потребляемые интерфейсы), наличие всех ожидаемых имён и их объявление в контракте.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { runObserved } from '../acceptance/helpers/observed-child.ts';
import * as kernel from '../src/kernel/index.ts';
import { blankComments, glueComments } from './helpers/module-syntax.ts';
import { referenceProblems } from './helpers/source-gates.ts';
import { makeTempDir, removeTempDir, writeInside } from './helpers/temp-tree.ts';
import type { Effect, LimitInfo, ToolResult } from '../contracts/kernel.d.mts';
import { ABSENT, createFrameContext, isAbsent, isManagedSlot, managedSlot } from '../src/kernel/shared.ts';

const dir = (p: string) => new URL(p, import.meta.url);
const SRC = fileURLToPath(dir('../src/'));

// модуль → ожидаемые экспорты
const MODULES = {
  xml: ['parseXml', 'resolveQName'],
  soap: ['decodeSoap', 'encodeSoap'],
  types: ['compileTypes', 'decodeRecord', 'encodeFields', 'typeModelOf'],
  schema: ['assertSchema', 'schemaFor', 'validateJson'],
  'wsdl-types': ['KEY_FIELD_RULES', 'WSDL_TYPES'],
  errors: ['KernelError', 'LAUNCH_REFUSAL_CODES', 'LaunchRefusal', 'TransportFailure', 'toToolFailure'],
  annotations: ['deriveAnnotations'],
  limits: ['BUDGET_SPECS', 'createAdmission', 'resolveBudgets'],
  refs: ['createRefStore'],
  session: ['createSessionEngine'],
  pagination: ['createPager'],
  operation: ['createExecutor', 'defineOperation'],
  config: ['compilePolicy', 'parseLaunch'],
  'config-file': ['readConfigFile'],
  transport: ['createTransport'],
  'rpc-tools': ['toRpcTool'],
  bootstrap: ['bootstrap', 'reportLaunchFailure'],
  'revision': ['REVISION', 'RISK_DELTAS'],
};

test('все модули ядра на месте, у каждого шапка: описание, экспорты, потребляемые интерфейсы', async () => {
  for (const name of Object.keys(MODULES)) {
    const text = await readFile(dir(`../src/kernel/${name}.ts`), 'utf8');
    const head = text.split('\n').slice(0, 4) as [string, string, string, string];   // `as`: в каждом модуле не меньше четырёх строк (проверяется ниже)
    assert.ok(head[0].startsWith('// ') && head[0].length > 20, `${name}: описание модуля`);
    assert.ok(head[1].startsWith('// Экспорты:'), `${name}: экспорты`);
    assert.ok(head[2].startsWith('// Потребляет:'), `${name}: потребляемые интерфейсы`);
  }
  for (const f of ['shared', 'index']) assert.match(await readFile(dir(`../src/kernel/${f}.ts`), 'utf8'), /^\/\/ .{20,}\n\/\/ /);
});

test('экспорты — имена из спецификации; заглушек (строка статуса, NotImplementedError) нет', async () => {
  for (const [name, exported] of Object.entries(MODULES)) {
    const mod = await import(`../src/kernel/${name}.ts`);
    for (const key of exported) assert.ok(key in mod, `${name}: нет экспорта ${key}`);
    assert.ok(!(await readFile(dir(`../src/kernel/${name}.ts`), 'utf8')).includes('ЗАГЛУШКА'), `${name}: остаток заглушки`);
  }
  assert.ok(kernel.BUDGET_SPECS.length > 0, 'таблица бюджетов не пуста');
});

test('индекс собирает все экспорты без пересечений имён и вместе с реестром', async () => {
  const expected = new Set(['ABSENT', 'isAbsent', 'managedSlot', 'isManagedSlot', 'createFrameContext', 'isSignificantOutcome', 'createKeyProof', 'openKeyProof', 'sealOmission', 'openOmission', 'REGISTRY', 'l0Accepted',
    ...Object.values(MODULES).flat()]);
  const actual = new Set(Object.keys(kernel));
  for (const name of expected) assert.ok(actual.has(name), `индекс не экспортирует ${name}`);
  assert.equal(actual.has('NotImplementedError') || actual.has('notImplemented'), false);
  assert.equal(kernel.REGISTRY.length, 156);
});

test('KernelError: форма (code, phase, outcome, closeState, limit?) без данных входа', () => {
  const limit: LimitInfo = { name: 'xml-max-nodes', max: 10, actual: 11, atLeast: true };
  const error = new kernel.KernelError({ code: 'xml_nodes_limit', phase: 'method', outcome: null, closeState: 'closed', limit });
  assert.ok(error instanceof Error);
  assert.deepEqual([error.code, error.phase, error.outcome, error.closeState, error.limit], ['xml_nodes_limit', 'method', null, 'closed', limit]);
  assert.equal(error.name, 'KernelError');
  assert.equal('limit' in new kernel.KernelError({ code: 'busy', phase: 'validate', outcome: 'not_sent', closeState: 'not_attempted' }), false);
});

test('shared: ABSENT отличен от null/undefined/пустого; ManagedSlot неподделываем и не сериализуется как данные клиента; FrameContext', () => {
  assert.equal(isAbsent(ABSENT), true);
  for (const value of [null, undefined, '', 0, false, [], {}, Symbol('kernel.absent')]) assert.equal(isAbsent(value), false);
  const credential = managedSlot({ slot: 'credential', name: 'password' });
  const ref = managedSlot({ slot: 'ref', arg: 'sessionRef' });
  assert.equal(isManagedSlot(credential), true);
  assert.equal(isManagedSlot(ref), true);
  assert.ok(Object.isFrozen(credential));
  assert.equal(isManagedSlot({ slot: 'ref', arg: 'sessionRef' }), false, 'копия по форме — не маркер');
  assert.equal(isManagedSlot(JSON.parse(JSON.stringify(credential))), false, 'JSON клиента маркер не создаёт');
  assert.equal(isManagedSlot({ ...ref }), false);
  const internal = managedSlot({ slot: 'internalSession' });
  assert.equal(isManagedSlot(internal), true);
  assert.deepEqual({ ...internal }, { slot: 'internalSession' });
  assert.equal(isManagedSlot({ slot: 'internalSession' }), false);
  for (const bad of [null, {}, { slot: 'credential', name: 'other' }, { slot: 'ref', arg: '' }, { slot: 'x' }, 'ref']) assert.throws(() => managedSlot(bad as never), TypeError);   // `as`: заведомо неверный аргумент подан намеренно
  let max = 10;
  // `as Sized`: измеритель читает только `size` — результаты намеренно неполные (не настоящий `ToolResult`); `as never`: заведомо неверный аргумент подан намеренно.
  type Sized = ToolResult & { readonly size: number };
  const frame = createFrameContext({ measure: (r) => ({ actual: (r as Sized).size, max }), fitsWorstCase: () => false });
  assert.deepEqual(frame.measure({ size: 4 } as Sized), { actual: 4, max: 10 });
  assert.equal(frame.fits({ size: 10 } as Sized), true, 'fits выводится из measure: actual <= max');
  assert.equal(frame.fits({ size: 11 } as Sized), false);
  max = 3;
  assert.equal(frame.fits({ size: 4 } as Sized), false, 'предел читается из measure при каждом вызове');
  assert.equal(frame.fitsWorstCase({} as Sized), false);
  assert.ok(Object.isFrozen(frame));
  assert.throws(() => createFrameContext(null as never), TypeError);
  assert.throws(() => createFrameContext({ fits: () => true, fitsWorstCase: () => true } as never), TypeError, 'нужен measure');
  assert.throws(() => createFrameContext({ measure: () => ({ actual: 1, max: 2 }) } as never), TypeError, 'нужен fitsWorstCase');
  assert.throws(() => createFrameContext((() => true) as never), TypeError);
});

test('контракт: contracts/kernel.d.mts объявляет каждый экспорт модулей и является синтаксически допустимым модулем', async () => {
  const text = await readFile(dir('../contracts/kernel.d.mts'), 'utf8');
  const declared = new Set([...text.matchAll(/^export declare (?:function|const|class) (\w+)/gm)].map((m) => m[1]));
  for (const name of Object.keys(kernel)) assert.ok(declared.has(name), `kernel.d.mts не объявляет ${name}`);
  // Node снимает типы и проверяет синтаксис: это единственная доступная без сторонних пакетов проверка файла объявлений
  // (путь в переменной: проверка типов не видит в нём импорта файла объявлений и не выдаёт диагностику без файла, которую нельзя отнести к очереди)
  const declarationFile: string = '../contracts/kernel.d.mts';
  const mod = await import(declarationFile);
  assert.deepEqual(Object.keys(mod), []);
  for (const type of ['Operation', 'RecordType', 'FieldDecl', 'WireField', 'ManagedSlot', 'Parsed', 'Absent', 'KernelError', 'FrameContext', 'Binding', 'XmlNode',
    'QName', 'XmlBudget', 'SoapBudget', 'Budgets', 'ToolResult', 'Present', 'AbsentBranch', 'Fragment', 'Failure', 'RefKind', 'Effect', 'Risk', 'ExecutorDeps',
    'Pager', 'RefStore', 'SessionEngine', 'KernelConfig', 'RegistryEntry', 'ToolAnnotations', 'SlotSpec', 'SessionResult', 'SessionPlan', 'SessionDeps',
    'FrozenSelection', 'PolicyRow', 'SelectionDelta', 'Revision', 'LexicalEntry', 'BudgetSpec', 'BudgetRefusal', 'Page', 'TransportDoubles', 'Lifecycle', 'OperationSpec',
    'ValidationBudget', 'Issue', 'SoapFault', 'CodecTable', 'BootstrapHost', 'Request', 'HttpReply', 'WireNode', 'JsonPointer',
    'AbsentReceiptBranch', 'KeyProof', 'OpenInspection', 'KeyFieldRule', 'ContextKeyRule', 'OmittedKey', 'PendingRef', 'RootKind', 'LaunchRefusalCode', 'KernelReason',
    'FrameLimitInit', 'PageMode', 'ReceiptState']) {
    assert.match(text, new RegExp(`export (?:type|interface|declare class) ${type}\\b`), type);
  }
});

test('модули ядра и индекс не имеют побочных эффектов при импорте: ни соединений, ни вывода (процесс под --permission без записи)', async () => {
  const work = makeTempDir('pn3-kernel-import-');
  try {
    const script = join(work, 'import-kernel.mjs');
    writeInside(work, 'import-kernel.mjs', `import * as kernel from ${JSON.stringify(pathToFileURL(join(SRC, 'kernel', 'index.ts')).href)};\nif (Object.keys(kernel).length < 30) throw new Error('мало экспортов');\n`);
    const env = Object.fromEntries(['TEMP', 'TMP', 'SystemRoot', 'WINDIR'].filter((key) => process.env[key]).map((key) => [key, process.env[key]]));
    const run = await runObserved({ flags: [`--allow-fs-read=${SRC}`, `--allow-fs-read=${script}`], script, cwd: work, env });
    assert.deepEqual([run.code, run.stdout, run.stderr, run.observer.attempts], [0, '', '', 0]);
  } finally {
    removeTempDir(work);
  }
});

test('реестр и shared импортируют только допустимое', async () => {
  // реестр после связывает декларации операций: единственные допустимые импорты — operations/index.ts и operations/bind.ts и один `import type` из контракта (типы реестра; стирается до загрузки); shared — ничего, кроме одного `import type` из контракта.
  // Ссылки на модули читаются по узлам синтаксического дерева (test/helpers/module-syntax.ts), тем же анализатором, что у правил графа: записи `from'x'`, переносы строк, комментарии между частями,
  // `import()`, `require`, `createRequire` и реэкспорты ничего не скрывают. Остаток после вычета разрешённого контрактного импорта должен совпасть с перечнем ровно.
  for (const [f, allowed, contractImports] of [['kernel/shared.ts', [], 1], ['registry.ts', ['import:./operations/index.ts', 'import:./operations/bind.ts'], 1]] as [string, string[], number][]) {
    const text = await readFile(dir(`../src/${f}`), 'utf8');
    assert.deepEqual(referenceProblems(f, text, allowed, contractImports), [], f);
    // И прежнее текстовое правило (список спецификаторов после `from` и `import` в тексте без комментариев): ровно разрешённые, включая единственный `import type` контракта (первым, как в тексте).
    const expected: string[] = (allowed as string[]).map((item: string) => item.slice('import:'.length));
    // Список читается в обоих текстах без комментариев (пробел на месте комментария и вырезанный комментарий): оба должны совпасть с разрешённым.
    for (const reading of [blankComments(text), glueComments(text)]) {
      const legacy = [...reading.matchAll(/(?:\bfrom\s+|\bimport\s*)['"]([^'"]+)['"]/g)].map((match) => match[1]);
      assert.deepEqual(legacy, [...(contractImports === 1 ? [f === 'registry.ts' ? '../contracts/kernel.d.mts' : '../../contracts/kernel.d.mts'] : []), ...expected], `${f}: прежнее текстовое правило`);
    }
  }
});

test('отказ запуска и причины: коды LaunchRefusal совпадают с объединением в контракте; KernelError хранит reason; значимость исхода — по effect; доказательство ключа', async () => {
  const text = await readFile(dir('../contracts/kernel.d.mts'), 'utf8');
  const union = (/export type LaunchRefusalCode =([\s\S]*?);/.exec(text) as RegExpExecArray & [string, string])[1];   // `as`: объединение кодов есть в контракте (иначе тест падает ниже)
  const declared = [...union.matchAll(/"(\w+)"/g)].map((m) => m[1]);
  assert.deepEqual([...kernel.LAUNCH_REFUSAL_CODES].sort(), [...declared].sort());
  const refusal = new kernel.LaunchRefusal({ code: 'unknown_flag', flag: 'bogus' });
  assert.deepEqual([refusal.name, refusal.code, refusal.flag], ['LaunchRefusal', 'unknown_flag', 'bogus']);
  assert.ok(!('value' in refusal));
  const error = new kernel.KernelError({ code: 'invalid_arguments', phase: 'validate', outcome: 'not_sent', closeState: 'not_attempted', reason: 'omit_field' });
  assert.equal(error.reason, 'omit_field');
  assert.equal('reason' in new kernel.KernelError({ code: 'busy', phase: 'validate', outcome: null, closeState: 'not_attempted' }), false);
  for (const effect of ['write', 'security_write', 'destructive', 'hardware', 'resource_open', 'resource_close', 'session_touch', 'credential_issue'] as Effect[]) assert.equal(kernel.isSignificantOutcome({ effect }), true, effect);
  assert.equal(kernel.isSignificantOutcome({ effect: 'read' }), false);
  const proof = kernel.createKeyProof('K');
  assert.equal(kernel.openKeyProof(proof), 'K');
  // Слой XML/типов: правило Session.SessionID и сохранение двух корневых GUID
  assert.ok(kernel.KEY_FIELD_RULES.some((r) => r.declaringType.local === 'Session' && r.field.local === 'SessionID' && r.kind === 'session'), 'правило Session.SessionID');
  assert.ok(!kernel.KEY_FIELD_RULES.some((r) => ['RootOrgUnitID', 'RootTerritoryID'].includes(r.field.local)), 'RootOrgUnitID и RootTerritoryID не ключи');
  // Набор сеансов оператора (OpenSession, OpenSessionWithInLocale, ContinueSession, CloseSession) — свойство реестра: значение вычисляется из реестра, а не фиксируется
  assert.equal(kernel.l0Accepted(), kernel.REGISTRY.filter((e) => ['OpenSession', 'OpenSessionWithInLocale', 'ContinueSession', 'CloseSession'].every((n) => kernel.REGISTRY.some((x) => x.name === n && x.operation !== undefined))).length > 0);
});
