// Единая форма `declaration` модулей операций и общие профили S2/S3: порядок ключей и запрет ручных профилей закреплены тестом.
// Порядок групп (таблица в шапке src/operations/declare.ts и в docs/adding-operations.md, шаг 3): имя → метки → профиль → провод → политика → прочее.
// Профиль (risk, sessionClass, effect, changesData, refs, internalDeps) берётся из общих констант declare.ts спредом; литералы risk/sessionClass/internalDeps в модуле запрещены.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { listSourceFiles, logicalName } from '../scripts/lib/source-files.ts';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import * as declare from '../src/operations/declare.ts';

const OPERATIONS = fileURLToPath(new URL('../src/operations/', import.meta.url));
const SERVICE = new Set(['declare', 'bind', 'index']);
const modules = listSourceFiles(new URL('../', import.meta.url), { area: 'src/operations', recursive: false }).filter((file) => !SERVICE.has(logicalName(file))).sort();
const declarations = new Map();
for (const file of modules) declarations.set(logicalName(file), (await import(pathToFileURL(`${OPERATIONS}${file}`).href)).declaration);

/** Группы ключей по порядку; внутри группы порядок не значим (его задают сами профили). */
const GROUPS = [['name'], ['titleStem'], ['description'], ['domain'], ['data'], ['risk', 'sessionClass', 'effect', 'changesData', 'refs', 'internalDeps'], ['request', 'response', 'projection'], ['resultPolicy'], ['paging'], ['lifecycle'], ['check'], ['warnings']];
const rank = new Map(GROUPS.flatMap((keys, index) => keys.map((key) => [key, index])));
/** Нарушения порядка ключей: неизвестный ключ либо ключ из более ранней группы после более поздней. */
function orderProblems(keys: readonly string[]) {
  const problems = [];
  let last = -1; let lastKey = '';
  for (const key of keys) {
    const at = rank.get(key);
    if (at === undefined) problems.push(`неизвестный ключ «${key}»`);
    else if (at < last) problems.push(`«${key}» стоит после «${lastKey}»`);
    else { last = at; lastKey = key; }
  }
  return problems;
}

test('порядок ключей declaration одинаков у всех модулей (ключи по группам: имя, метки, профиль, провод, политика, прочее)', () => {
  const failures = [];
  for (const [name, declaration] of declarations) {
    const problems = orderProblems(Object.keys(declaration));
    if (problems.length > 0) failures.push(`${name}: ${problems.join('; ')}`);
  }
  assert.deepEqual(failures, []);
  assert.ok(declarations.size >= 150);
});

test('помощник sessionOpen отдаёт ключи в том же порядке', () => {
  assert.deepEqual(orderProblems(Object.keys({ name: 'X', titleStem: 'x', description: 'x', domain: 'x', data: [], ...declare.sessionOpen('X', []) })), []);
});

test('проверка порядка чувствительна: нарушение и неизвестный ключ отвергаются', () => {
  assert.deepEqual(orderProblems(['name', 'titleStem', 'description', 'domain', 'data', 'risk', 'request', 'resultPolicy', 'paging', 'lifecycle']), []);
  assert.notDeepEqual(orderProblems(['name', 'titleStem', 'description', 'domain', 'data', 'resultPolicy', 'risk']), []);
  assert.notDeepEqual(orderProblems(['name', 'titleStem', 'description', 'domain', 'data', 'paging', 'lifecycle', 'request']), []);
  assert.notDeepEqual(orderProblems(['name', 'titleStem', 'description', 'domain', 'data', 'extra']), []);
});

test('в модулях нет ручных профилей: risk, sessionClass, internalDeps и литералы refs запрещены, refs — только общие константы', async () => {
  const allowedRefs = new Set(['PERSON_EDIT_REF', 'ORG_UNIT_EDIT_REF', 'Object.freeze([...S2_READ.refs, REPORT_REF])']);
  const failures = [];
  for (const file of modules) {
    const text = await readFile(`${OPERATIONS}${file}`, 'utf8');
    for (const match of text.matchAll(/^ {2}(risk|sessionClass|internalDeps): /gm)) failures.push(`${file}: литерал ${match[1]}`);
    // `!`: группа (.+) обязательна в шаблоне, совпадение без неё невозможно
    for (const match of text.matchAll(/^ {2}refs: (.+),$/gm)) if (!allowedRefs.has(match[1]!)) failures.push(`${file}: ручной refs ${match[1]!.slice(0, 40)}`);
  }
  assert.deepEqual(failures, []);
});

test('общие профили S2/S3 заданы данными: значения закреплены, ссылки редактирования и отчёта едины', () => {
  const { S1_READ, S2_SESSION, S2_READ, S2_SECURITY, S2_DESTRUCTIVE, S2_OPEN_EDIT, S2_OPEN_REPORT, S3_WRITE, S3_CLOSE, PERSON_EDIT_REF, ORG_UNIT_EDIT_REF } = declare;
  const s2 = { sessionClass: 'S2', refs: S1_READ.refs, internalDeps: [] };
  assert.deepEqual(S2_READ, { ...s2, risk: 'read', effect: 'read', changesData: false });
  assert.deepEqual(S2_SECURITY, { ...s2, risk: 'security', effect: 'security_write', changesData: true });
  assert.deepEqual(S2_DESTRUCTIVE, { ...s2, risk: 'destructive', effect: 'destructive', changesData: true });
  assert.deepEqual(S2_OPEN_EDIT, { ...s2, risk: 'write', effect: 'resource_open', changesData: false });
  assert.deepEqual(S2_OPEN_REPORT, { ...s2, risk: 'read', effect: 'resource_open', changesData: false });
  assert.deepEqual(S3_CLOSE, { risk: 'write', sessionClass: 'S3', effect: 'resource_close', changesData: false, internalDeps: [] });
  assert.equal(S2_SESSION.sessionClass, 'S2');
  assert.equal(S3_WRITE.sessionClass, 'S3');
  for (const profile of [S2_READ, S2_SECURITY, S2_DESTRUCTIVE, S2_OPEN_EDIT, S2_OPEN_REPORT, S3_CLOSE, S2_SESSION]) assert.ok(Object.isFrozen(profile));
  assert.deepEqual(PERSON_EDIT_REF, [{ arg: 'personEditRef', wire: 'personEditSessionID', kind: 'personEdit' }]);
  assert.deepEqual(ORG_UNIT_EDIT_REF, [{ arg: 'orgUnitEditRef', wire: 'orgUnitEditSessionID', kind: 'orgUnitEdit' }]);
  assert.equal(declarations.get('ClosePersonEditingSession').refs, PERSON_EDIT_REF);
  assert.equal(declarations.get('CloseOrgUnitEditingSession').refs, ORG_UNIT_EDIT_REF);
});
