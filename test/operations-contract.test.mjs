// Контракт публикации операций в ШТАТНОМ реестре (образец; действует для КАЖДОЙ записи с операцией — новые пакеты подхватываются автоматически).
//  • множество деклараций src/operations/index.mjs = множество записей реестра с операцией (список по алфавиту, записи заморожены);
//  • общие проверки над любым реестром — test/helpers/contract-checks.mjs: структура и поля = WSDL, аннотации и lifecycle по принятому контракту, метки = редакция, тело метода = golden WSDL и ЦИКЛ ПО КЛАССУ
//    сеанса и lifecycle (S1: три POST; S2/S3: один POST по ссылкам; открыватель и закрыватель S2; иной класс — явный провал «нет сценария»), точный SOAPAction обеих версий и отсутствие ключей в выдаче у
//    всех классов, проверки производных результатов для результата BaseResult, допуск: «объявлено» ≠ «исполнимо» (предпросмотр, листинг по nextCursor, запуск);
//  • те же проверки на ТЕСТОВОМ реестре с синтетическими операциями всех классов — operations-synthetic.test.mjs.
import assert from 'node:assert/strict';
import test from 'node:test';
import { REGISTRY } from '../src/registry.mjs';
import { DECLARATIONS } from '../src/operations/index.mjs';
import { registerContractChecks } from './helpers/contract-checks.mjs';

test('реестр ↔ декларации: множество деклараций операций равно множеству записей с операцией; порядок индекса алфавитный; записи заморожены', () => {
  const names = REGISTRY.filter((entry) => entry.operation !== undefined).map((entry) => entry.name);
  const declaredNames = DECLARATIONS.map((declaration) => declaration.name);
  assert.deepEqual([...declaredNames].sort(), [...names].sort());
  assert.deepEqual(declaredNames, [...declaredNames].sort(), 'index.mjs держит список по алфавиту — правки соседних пакетов не конфликтуют');
  assert.equal(new Set(declaredNames).size, declaredNames.length);
  for (const entry of REGISTRY.filter((item) => item.operation !== undefined)) assert.ok(Object.isFrozen(entry.operation) && Object.isFrozen(entry), entry.name);
});

registerContractChecks({ registry: REGISTRY, label: 'штатный реестр' });
