// Реестр: 156 записей = portType закреплённого WSDL (по снимку фактов); операции ядра у записей из перечня src/operations/index.ts; записи не несут селекторов матрицы.
// Ссылки записей на объявления WSDL — символические (имена портТипа, привязок, элементов и типов); здесь они сверяются со снимком фактов, а с самим файлом WSDL —
// во втором контуре (test/sdk/registry-wsdl-match.test.ts).
import assert from 'node:assert/strict';
import test from 'node:test';
import { REGISTRY } from '../src/registry.ts';
import { DECLARATIONS } from '../src/operations/index.ts';
import { SDK_OPERATIONS } from '../src/v2/inventory.ts';
import { actionsOf, FACTS, OPERATION_NAMES } from './helpers/wsdl-facts.ts';

const ACTION = 'http://parsec.ru/Parsec3IntergationService/';

test('снимок фактов WSDL: 156 уникальных имён portType', () => {
  assert.equal(OPERATION_NAMES.length, 156);
  assert.equal(new Set(OPERATION_NAMES).size, 156);
});

test('реестр: множество имён равно portType, 156 уникальных, без лишних и дублей', () => {
  const names = REGISTRY.map((entry) => entry.name);
  assert.equal(REGISTRY.length, 156);
  assert.equal(new Set(names).size, 156);
  assert.deepEqual([...names].sort(), [...OPERATION_NAMES].sort());
  assert.ok(Object.isFrozen(REGISTRY));
  for (const entry of REGISTRY) { assert.ok(Object.isFrozen(entry), entry.name); assert.ok(Object.isFrozen(entry.wsdl), entry.name); }
});

test('операции ядра — ровно у записей из перечня src/operations/index.ts (контракт — operations-contract.test.ts), в этой сборке у всех 156', () => {
  const withOperation = DECLARATIONS.map((declaration) => declaration.name).sort();
  assert.deepEqual(REGISTRY.filter((entry) => 'operation' in entry).map((entry) => entry.name).sort(), withOperation);
  assert.deepEqual(REGISTRY.filter((entry) => entry.operation !== undefined).map((entry) => entry.name).sort(), withOperation);
  assert.equal(withOperation.length, 156);
});

test('запись не дублирует селекторы: нет matrix/domain/risk/data; порядок записей — порядок базовой таблицы меток', () => {
  for (const entry of REGISTRY) {
    assert.deepEqual(Object.keys(entry).filter((key) => !['name', 'wsdl', 'operation'].includes(key)), [], entry.name);
    assert.deepEqual(Object.keys(entry.wsdl).sort(), ['actions', 'operation', 'portType', 'request', 'response', 'soap11', 'soap12', 'types']);
  }
  assert.deepEqual(REGISTRY.map((entry) => entry.name), SDK_OPERATIONS.map((op) => op.name), 'порядок записей — порядок базовой таблицы меток');
});

/** Имена типов запроса и ответа по снимку фактов: транзитивно типы полей и базы (`tns:`, а также `s1:guid`); примитивы `s:` — не именованные. */
function typeClosure(name: string): string[] {
  const complex = new Map(FACTS.complexTypes.map((type) => [type.name, type]));
  const simple = new Set(FACTS.simpleTypes.map((type) => type.name));
  const seen = new Set<string>(), queue: string[] = [];
  // `!` below: a name with a prefix `tns`/`s1` has a local part, every element of a registry name is in the facts snapshot, and the queue is read only while it is not empty.
  const visit = (type: string | null): void => { const [prefix, local] = type === null ? [] : type.split(':'); if (prefix === 'tns' || prefix === 's1') queue.push(local!); };
  for (const element of [name, `${name}Response`]) for (const field of FACTS.elements[element]!) visit(field.type);
  while (queue.length > 0) {
    const type = queue.shift()!;
    if (seen.has(type)) continue;
    seen.add(type);
    if (complex.has(type)) { const declaration = complex.get(type)!; if (declaration.base != null) visit(`tns:${declaration.base}`); for (const field of declaration.fields) visit(field.type); }
    else assert.ok(simple.has(type) || type === 'guid', `${name}: type ${type} is not in the facts snapshot`);
  }
  return [...seen];
}

test('SOAPAction записей совпадают со снимком фактов и устроены как <пространство>/<имя>; символические ссылки на WSDL — строки, согласованные со снимком фактов', () => {
  for (const { name, wsdl } of REGISTRY) {
    assert.deepEqual(Object.keys(wsdl.actions), ['1.1', '1.2']);
    assert.deepEqual(wsdl.actions, actionsOf(name), name);
    assert.equal(wsdl.actions['1.1'], ACTION + name);
    assert.equal(wsdl.actions['1.2'], ACTION + name);
    assert.deepEqual([wsdl.portType, wsdl.soap11, wsdl.soap12], ['IntegrationServiceSoap', 'IntegrationServiceSoap', 'IntegrationServiceSoap12'], name);
    assert.equal(wsdl.operation, name);
    assert.equal(wsdl.request, name);
    assert.equal(wsdl.response, `${name}Response`);
    assert.ok(Object.hasOwn(FACTS.elements, wsdl.request) && Object.hasOwn(FACTS.elements, wsdl.response), name);
    assert.ok(Object.isFrozen(wsdl.types) && wsdl.types.every((type) => typeof type === 'string' && /^[A-Za-z][A-Za-z0-9]*$/.test(type)), name);
    assert.equal(new Set(wsdl.types).size, wsdl.types.length, `${name}: повтор имени типа`);
    assert.deepEqual([...wsdl.types].sort(), typeClosure(name).sort(), `${name}: именованные типы расходятся со снимком фактов`);
  }
});

test('в записях реестра нет координат документа производителя: ни числовых диапазонов, ни номеров строк', () => {
  for (const { name, wsdl } of REGISTRY) {
    for (const value of [wsdl.portType, wsdl.operation, wsdl.request, wsdl.response, wsdl.soap11, wsdl.soap12, ...wsdl.types]) assert.equal(typeof value, 'string', name);
    assert.doesNotMatch(JSON.stringify(wsdl), /\d{3,}|\[\s*\d+\s*,\s*\d+\s*\]/, `${name}: в ссылках на WSDL встретились числа`);
  }
});
