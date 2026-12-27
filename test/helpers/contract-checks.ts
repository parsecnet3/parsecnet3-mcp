// ОБЩИЕ проверки операций над ЛЮБЫМ реестром: `registerContractChecks({ registry, label })` регистрирует тесты для каждой записи реестра с `operation`. Штатный реестр проверяет
// test/operations-contract.test.ts, ТЕСТОВЫЙ (синтетические операции всех классов, не публикуется) — test/operations-synthetic.test.ts: так общие проверки доказаны на классах и видах
// результата, которых нет в штатном реестре, — они не падают ложно и падают на настоящих дефектах.
// «Объявлено» ≠ «исполнимо при допуске»: перечень, поля, метки, аннотации и цикл проверяются у КАЖДОЙ декларации; предпросмотр, листинг и запуск — по состоянию допуска (ready — исполнимо; S2 вне набора
// набора операторского сеанса (OpenSession, OpenSessionWithInLocale, ContinueSession, CloseSession) до его принятия — blocked_dependency, явный запуск — код 2, широкий выбор не останавливается). Состояние допуска здесь выводится НЕЗАВИСИМО (литеральные имена этого набора), а не вызовом проверяемого кода.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import type { Effect, Operation, RecordType, Registry, RegistryEntry, SoapVersion } from '../../contracts/kernel.d.mts';
import { actionsOf, FACTS } from './wsdl-facts.ts';
import { REVISION } from '../../src/kernel/revision.ts';
import { NS, CATALOG_FLAG, S1_ARGV, runKernel, withServer } from './op-kit.ts';
import { assertDerivedResultSafety, declaresBaseResult, exerciseCycle } from './op-cycles.ts';
import type { CycleFrame } from './op-cycles.ts';
import type { GoldenEntry } from './wsdl-golden.ts';

/** Запись реестра с исполнимой операцией. */
export type PublishedEntry = RegistryEntry & { readonly operation: Operation };

const GOLDEN: Record<string, GoldenEntry> = JSON.parse(readFileSync(new URL('../fixtures/wsdl-golden-requests.json', import.meta.url), 'utf8')).operations;
const XS = 'http://www.w3.org/2001/XMLSchema';
const MS = 'http://microsoft.com/wsdl/types/';
const L0_NAMES = ['OpenSession', 'OpenSessionWithInLocale', 'ContinueSession', 'CloseSession'];
/** Подсказки по ПРИНЯТОМУ контракту ядра: [readOnly, idempotent, destructive]; только read читает, только destructive/hardware разрушают. */
export const HINTS: Readonly<Record<Effect, readonly [boolean, boolean, boolean]>> = Object.freeze({ read: [true, true, false], write: [false, false, false], security_write: [false, false, false], destructive: [false, false, true], hardware: [false, false, true],
  credential_issue: [false, false, false], resource_open: [false, false, false], resource_close: [false, false, false], session_touch: [false, false, false] });
const LIFECYCLE_OF_EFFECT: Readonly<Record<string, string>> = Object.freeze({ resource_open: 'open', resource_close: 'close', session_touch: 'touch' });
const EFFECT_OF_LIFECYCLE: Readonly<Record<string, string>> = Object.freeze({ open: 'resource_open', close: 'resource_close', touch: 'session_touch' });

/** Fields of a request or response wrapper element from the committed facts snapshot → [{name,type,min,max,nillable}] (the line ranges themselves are compared in the second contour). */
function wsdlFields(element: string) {
  return FACTS.elements[element]!.map((f) => {   // `!`: элемент есть в снимке фактов (иначе TypeError, как раньше)
    // an element without `type` (SetPersonExtraFieldValue.value) is xs:anyType by XSD
    // `as`: тип в снимке — «префикс:имя»; пара [префикс, имя] берётся первыми двумя частями.
    const [prefix, local] = (f.type === null ? ['s', 'anyType'] : f.type.split(':')) as [string, string];
    // `as`: у объекта три известных префикса; неизвестный даёт undefined, как и раньше.
    return { name: f.name, type: { uri: ({ s: XS, s1: MS, tns: NS } as Record<string, string | undefined>)[prefix], local }, min: f.min, max: f.max, nillable: f.nillable };
  });
}
const declared = (type: RecordType) => type.fields.map((f) => ({ name: f.name.local, type: { uri: f.type.uri, local: f.type.local }, min: f.min, max: f.max, nillable: f.nillable }));

function wsdlAction(name: string, version: SoapVersion) {
  return actionsOf(name)[version];
}

/** Независимое состояние допуска записи с операцией при явном выборе: `blocked`, если S2 вне набора операторского сеанса и он не принят (отката нет), иначе `ready`. */
export function expectedAdmission(registry: Registry, entry: PublishedEntry): 'blocked' | 'ready' {
  const sessionsAccepted = L0_NAMES.every((name) => registry.some((item) => item.name === name && item.operation !== undefined));
  const blocked = entry.operation.sessionClass === 'S2' && !sessionsAccepted && !L0_NAMES.includes(entry.name);
  return blocked ? 'blocked' : 'ready';
}

/**
 * Структурные проблемы записи реестра с операцией (пустой список — норма): имя и диапазоны WSDL, поля запроса и ответа против строк WSDL, заголовок, описание, аннотации, согласованность effect/changesData/lifecycle,
 * структура по классу сеанса, метки против строки редакции. Чистая функция — проверена на дефектных операциях в operations-synthetic.test.ts.
 */
export function structureProblems(entry: PublishedEntry): string[] {
  const { name, operation, wsdl } = entry;
  const out: string[] = [];
  const same = (actual: unknown, expected: unknown, what: string) => { if (JSON.stringify(actual) !== JSON.stringify(expected)) out.push(`${name}: ${what}`); };
  if (operation.name !== name) out.push(`${name}: имя операции ${operation.name}`);
  if (operation.wsdl !== wsdl) out.push(`${name}: диапазоны WSDL не те, что у записи реестра`);
  same(declared(operation.request), wsdlFields(name), 'поля запроса ≠ WSDL');
  same(declared(operation.response), wsdlFields(`${name}Response`), 'поля ответа ≠ WSDL');
  same([operation.request.name, operation.response.name], [{ uri: NS, local: name }, { uri: NS, local: `${name}Response` }], 'QName обёрток');
  same(operation.wsdl.actions, { '1.1': wsdlAction(name, '1.1'), '1.2': wsdlAction(name, '1.2') }, 'SOAPAction');
  if (!(operation.title.endsWith(` (${name})`) && operation.title.length > name.length + 3)) out.push(`${name}: заголовок`);
  const length = [...operation.description].length;
  if (length < 1 || length > 400) out.push(`${name}: описание ${length} кодовых точек`);
  if (!Object.hasOwn(HINTS, operation.effect)) out.push(`${name}: эффект ${operation.effect} вне принятого контракта`);
  else {
    const [readOnly, idempotent, destructive] = HINTS[operation.effect];
    same(operation.annotations, { title: operation.title, readOnlyHint: readOnly, idempotentHint: idempotent, destructiveHint: destructive, openWorldHint: true }, 'аннотации');
    // принятый инвариант ядра: effect read ⇒ changesData false (обратной импликации нет: открыватели и закрыватели меняют состояние ресурсов, а не данные)
    if (operation.effect === 'read' && operation.changesData !== false) out.push(`${name}: чтение не меняет данные`);
    if (operation.changesData === true && operation.effect === 'read') out.push(`${name}: изменяющая операция с эффектом read`);
    if (LIFECYCLE_OF_EFFECT[operation.effect] !== undefined && operation.lifecycle?.action !== LIFECYCLE_OF_EFFECT[operation.effect]) out.push(`${name}: эффект ${operation.effect} ⇔ lifecycle`);
  }
  // обратное направление: lifecycle ⇒ эффект (open → resource_open, close → resource_close, touch → session_touch; consume — запись, не чтение и не служебный эффект ресурса)
  const lifecycle = operation.lifecycle?.action;
  if (lifecycle !== undefined && lifecycle !== 'consume' && operation.effect !== EFFECT_OF_LIFECYCLE[lifecycle]) out.push(`${name}: lifecycle ${lifecycle} ⇒ эффект ${EFFECT_OF_LIFECYCLE[lifecycle]}, а не ${operation.effect}`);
  if (lifecycle === 'consume' && ['read', 'resource_open', 'resource_close', 'session_touch'].includes(operation.effect)) out.push(`${name}: lifecycle consume у эффекта ${operation.effect}`);
  if (operation.sessionClass === 'S1' && !(operation.internalDeps.join() === 'OpenSession,CloseSession' && operation.refs.some((ref) => ref.arg === 'sessionRef' && ref.wire === 'sessionID'))) out.push(`${name}: S1`);
  // ссылка сеанса S2 ищется по ВИДУ (kind), а не по позиции в refs: порядок refs на провод не влияет, а дочерние ссылки указывают на неё как на родителя
  if (operation.sessionClass === 'S2') {
    const sessions = operation.refs.filter((ref) => ref.kind === 'session' && ref.wire === 'sessionID' && ref.parentArg === undefined);
    const orphan = operation.refs.some((ref) => ref.kind !== 'session' && !sessions.some((parent) => parent.arg === ref.parentArg));
    if (!(operation.internalDeps.length === 0 && sessions.length === 1 && !orphan)) out.push(`${name}: S2 — явная ссылка сеанса, внутреннего цикла нет`);
  }
  if (operation.sessionClass === 'S3' && !(operation.internalDeps.length === 0 && operation.refs.length > 0 && operation.refs.every((ref) => ['personEdit', 'orgUnitEdit'].includes(ref.kind)) && !operation.request.fields.some((field) => field.name.local === 'sessionID'))) out.push(`${name}: S3 — только ключ редактирования`);
  const row = REVISION.rowFor(name);
  if (row === undefined) out.push(`${name}: нет строки редакции`);
  else same([operation.domain, operation.risk, [...operation.data].sort()], [row.domain, row.risk, [...row.data].sort()], 'метки ≠ строка редакции');
  return out;
}

/** Строка предпросмотра допуска и его итог (разбор stdout запуска `--preview`). */
type PreviewRow = { name: string; state: string; reason: string | null };
type PreviewLine = { rows: PreviewRow[]; selected: string[]; hash: string };
/** Инструмент из `tools/list` в объёме, который читают проверки. */
type ListedTool = { name: string; title: string; description: string; annotations: unknown; inputSchema?: unknown; outputSchema?: unknown };

export function registerContractChecks({ registry, label }: { registry: Registry; label: string }) {
  const published = registry.filter((entry): entry is PublishedEntry => entry.operation !== undefined);
  const names = published.map((entry) => entry.name);
  const tag = `[${label}]`;
  const state = (entry: PublishedEntry) => expectedAdmission(registry, entry);
  const runnable = published.filter((entry) => state(entry) === 'ready').map((entry) => entry.name).sort();
  const blocked = published.filter((entry) => state(entry) === 'blocked').map((entry) => entry.name).sort();

  test(`${tag} структура каждой объявленной операции: поля запроса и ответа = WSDL (независимый разбор строк), диапазоны записи, заголовок, описание, аннотации и lifecycle по принятому контракту (все эффекты), структура по классу сеанса, метки = строка редакции`, () => {
    assert.ok(names.length > 0, 'в реестре есть операции');
    for (const entry of published) assert.deepEqual(structureProblems(entry), [], entry.name);
  });

  for (const version of ['1.1', '1.2'] as const) {
    test(`${tag} SOAP ${version}: тело метода каждой операции = golden WSDL; цикл по классу сеанса и lifecycle; ТОЧНЫЙ SOAPAction и Content-Type метода у всех классов; ключей сеанса и ресурсов в выдаче нет`, async () => {
      for (const { name, operation } of published) {
        const out = await exerciseCycle(operation, GOLDEN[name]!, version);   // `!`: golden есть у каждой операции реестра
        assert.deepEqual(out.posts, out.expectedPosts, `${name}: тело метода ≠ golden`);
        assert.equal(out.posts.length, operation.sessionClass === 'S1' ? 3 : 1, `${name}: число POST`);
        assert.ok(out.frame?.structuredContent, `${name}: нет структурированного результата`);
        const text: CycleFrame['structuredContent'] = JSON.parse(out.frame.content[0].text);
        assert.deepEqual(text, out.frame.structuredContent, `${name}: обе копии результата должны совпадать`);
        if (Object.hasOwn(out, 'expectedData')) {
          assert.deepEqual(out.frame.structuredContent.data, out.expectedData, `${name}: structuredContent.data ≠ образец WSDL`);
          assert.deepEqual(text.data, out.expectedData, `${name}: content.text.data ≠ образец WSDL`);
        }
        const action = wsdlAction(name, version);
        if (version === '1.1') assert.deepEqual([out.headers.contentType.split(';')[0], out.headers.soapAction], ['text/xml', `"${action}"`], `${name}: SOAP 1.1`);
        else assert.deepEqual([out.headers.contentType.split(';')[0], out.headers.contentType.includes(`action="${action}"`), out.headers.soapAction], ['application/soap+xml', true, null], `${name}: SOAP 1.2`);
        for (const key of out.keys) assert.ok(!out.outputText.includes(key), `${name}: ключ ${key.slice(0, 8)}… не выдаётся`);
      }
    });
  }

  test(`${tag} у каждой операции, результат которой ОБЪЯВЛЕН BaseResult, служебный ключ производного SessionResult удаляется (service_key_omitted), отражение ключа отвергается, безопасные производные сохраняются`, async () => {
    for (const { name, operation } of published.filter((entry) => declaresBaseResult(entry.operation))) await assertDerivedResultSafety(operation, GOLDEN[name]!);   // `!`: golden есть у каждой операции реестра
  });

  test(`${tag} допуск: предпросмотр показывает состояние каждой объявленной операции (ready — исполнимо / blocked_dependency у S2 до принятия набора операторского сеанса), выбрано только исполнимое; ноль соединений; по умолчанию выбор пуст`, async () => {
    const preview = await runKernel({ argv: [CATALOG_FLAG, '--preview', `--allow-rule=name:${names.join(',')}`], registry, fixture: { replies: [] }, withEndpoint: false });
    assert.equal(preview.code, 0);
    assert.deepEqual([preview.counters!.tcp, preview.counters!.posts], [0, 0]);   // `!`: запуск с макетом отдаёт счётчики
    const line: PreviewLine = JSON.parse(preview.stdout);
    const rows = new Map(line.rows.map((row): [string, PreviewRow] => [row.name, row]));
    for (const entry of published) {
      const want = state(entry);
      const row = rows.get(entry.name)!;   // `!`: у каждой объявленной операции есть строка предпросмотра
      assert.deepEqual([row.state, row.reason], want === 'blocked' ? ['blocked', 'blocked_dependency'] : [want, null], `${entry.name}: состояние допуска`);
    }
    assert.deepEqual(line.selected, runnable, 'выбрано только исполнимое');
    assert.ok(line.selected.every((name: string) => !blocked.includes(name)), 'заблокированное не выбрано');
    // `as`: stdout предпросмотра — строка допуска.
    assert.deepEqual((JSON.parse((await runKernel({ argv: [CATALOG_FLAG, '--preview'], registry })).stdout) as PreviewLine).selected, [], 'по умолчанию выбор пуст');
  });

  test(`${tag} допуск: листинг = выбранное исполнимое (все страницы по nextCursor, внутренние OpenSession/CloseSession не появляются, ноль соединений); явный запуск заблокированного — код 2 без сети; широкий выбор с пином не останавливается`, async () => {
    if (runnable.length > 0) {
      const out = await withServer({ argv: [...S1_ARGV, `--allow-rule=name:${runnable.join(',')}`], replies: [], registry }, ({ listTools }) => listTools() as Promise<ListedTool[]>);   // `as`: каждый инструмент листинга несёт перечисленные поля
      assert.equal(out.code, 0);
      assert.deepEqual([out.counters!.tcp, out.counters!.posts], [0, 0]);
      assert.deepEqual(out.value.map((tool) => tool.name).sort(), runnable);
      for (const tool of out.value) {
        const op = published.find((entry) => entry.name === tool.name)!.operation;   // `!`: в листинге только объявленные операции
        assert.deepEqual([tool.title, tool.description, tool.annotations], [op.title, op.description, op.annotations], tool.name);
        assert.ok(tool.inputSchema && tool.outputSchema, tool.name);
      }
    }
    for (const name of blocked) {
      const refused = await runKernel({ argv: [...S1_ARGV, `--allow-rule=name:${name}`], registry, messages: [], fixture: { replies: [] } });
      assert.equal(refused.code, 2, `${name}: явный запуск заблокированного`);
      assert.match(refused.stderr, /заблокирована зависимостью/);
      assert.equal(refused.stdout, '');
      assert.deepEqual([refused.counters!.tcp, refused.counters!.posts], [0, 0]);
    }
    if (blocked.length > 0) {
      // `as`: stdout предпросмотра — строка допуска.
      const pin = (JSON.parse((await runKernel({ argv: [CATALOG_FLAG, '--preview', '--allow-rule=all'], registry })).stdout) as PreviewLine).hash;
      const broad = await runKernel({ argv: [...S1_ARGV, '--allow-rule=all', `--expect-selection=${pin}`], registry, messages: [], fixture: { replies: [] } });
      assert.equal(broad.code, 0, broad.stderr);
    }
  });
}
