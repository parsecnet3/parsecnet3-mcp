// Общие проверки операций (operations-contract.test.ts) универсальны по классу сеанса и виду результата: здесь они ПРОВЕРЕНЫ на синтетических операциях, которых нет среди операций чтения идентификаторов
// (S1-запись с GuidResult, S2 со скаляром и дочерней ссылкой, S3 с ключом редактирования и BaseResult, образец DeleteOrgUnit), и на отказе при классе без сценария.
//  • S1 — три POST и тело метода = golden; S2 — один POST по двум ссылкам (родитель и отчёт); S3 — один POST, в теле нет sessionID; иной класс — явный провал;
//  • (удаление служебного ключа из производного SessionResult и прочее) выполняется на операциях с результатом BaseResult в S1 и S3, у прочих результатов — отказ применения.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { assertDerivedResultSafety, declaresBaseResult, exerciseCycle } from './helpers/op-cycles.ts';
import { DELETE_ORG_UNIT } from './helpers/integ-samples.ts';
import { REGISTRY } from '../src/registry.ts';
import { SYN_GUID_WRITE, SYN_S2_SCALAR, SYN_S3_BASE, SYN_STRINGS } from './helpers/synthetic-ops.ts';
import type { Operation } from '../contracts/kernel.d.mts';

const golden = JSON.parse(readFileSync(new URL('./fixtures/wsdl-golden-requests.json', import.meta.url), 'utf8')).operations;

for (const version of ['1.1', '1.2'] as const) {
  test(`SOAP ${version}: цикл по классу сеанса на синтетике — S1 три POST, S2 один POST по двум ссылкам, S3 один POST без sessionID; тело метода = golden`, async () => {
    for (const op of [SYN_GUID_WRITE, SYN_STRINGS, DELETE_ORG_UNIT, SYN_S2_SCALAR, SYN_S3_BASE]) {
      const { posts, expectedPosts } = await exerciseCycle(op, golden[op.name], version);
      assert.deepEqual(posts, expectedPosts, `${op.name} (${op.sessionClass})`);
      assert.equal(posts.length, op.sessionClass === 'S1' ? 3 : 1, op.name);
    }
    const s3 = await exerciseCycle(SYN_S3_BASE, golden.SaveOrgUnit, version);
    // `!`: у S3 и S2 цикл — один POST (проверено выше для тех же операций)
    assert.ok(!s3.posts[0]!.includes('<sessionID>') && s3.posts[0]!.includes('<orgUnitEditSessionID>'), 'S3: только ключ редактирования');
    const s2 = await exerciseCycle(SYN_S2_SCALAR, golden.GetEventHistoryResultCount, version);
    assert.ok(s2.posts[0]!.includes('<sessionID>') && s2.posts[0]!.includes('<eventHistorySessionID>'), 'S2: ссылка сеанса и ссылка отчёта');
  });
}

test('класс без сценария (S0, открыватель) — явный провал, а не пропуск; цикл добавляется в op-cycles осознанно', async () => {
  const s0: Pick<Operation, 'name' | 'sessionClass' | 'refs'> = { name: 'OpenSession', sessionClass: 'S0', refs: [] };
  // `as`: заглушка операции — у неё только поля, которые читает ветка отказа цикла по классу
  await assert.rejects(() => exerciseCycle(s0 as Operation, golden.OpenSession, '1.1'), /нет сценария цикла \(класс S0/);
});

for (const version of ['1.1', '1.2'] as const) {
  test(`SOAP ${version}: S3 закрыватель сеанса редактирования проходит общий цикл — один POST без sessionID с ключом редактирования, тело = golden, повтор по той же ссылке — ref_invalid; открыватель S2 сеанса редактирования — один POST, ссылка вместо ключа`, async () => {
    for (const [name, key] of [['ClosePersonEditingSession', 'personEditSessionID'], ['CloseOrgUnitEditingSession', 'orgUnitEditSessionID']] as const) {
      const op = REGISTRY.find((entry) => entry.name === name)!.operation!;   // `!`: имя операции взято из реестра, у записи есть operation
      const out = await exerciseCycle(op, golden[name], version);
      assert.deepEqual(out.posts, out.expectedPosts, name);
      assert.ok(out.posts.length === 1 && !out.posts[0]!.includes('<sessionID>') && out.posts[0]!.includes(`<${key}>`), `${name}: S3 — только ключ редактирования`);
    }
    for (const name of ['OpenPersonEditingSession', 'OpenOrgUnitEditingSession']) {
      const out = await exerciseCycle(REGISTRY.find((entry) => entry.name === name)!.operation!, golden[name], version);
      assert.ok(out.posts.length === 1 && out.posts[0]!.includes('<sessionID>'), `${name}: S2 открыватель`);
    }
  });
}

test('S3 с иным lifecycle (touch) по-прежнему без сценария цикла — явный провал: расширение op-cycles на закрыватели S3 не открывает путь остальным', async () => {
  const fake: Pick<Operation, 'name' | 'sessionClass' | 'refs' | 'lifecycle'> = { name: 'ClosePersonEditingSession', sessionClass: 'S3', refs: [{ arg: 'personEditRef', wire: 'personEditSessionID', kind: 'personEdit' }], lifecycle: { action: 'touch', kind: 'personEdit' } };
  await assert.rejects(() => exerciseCycle(fake as Operation, golden.ClosePersonEditingSession, '1.1'), /нет сценария цикла \(класс S3, lifecycle touch\)/);
});

test('SessionResult без служебного ключа, отражение ключа, безопасные ObjectResult/EventsHistoryResult, Result≠0 производного, неизвестный xsi:type — на S1 (DeleteOrgUnit) и S3 (SaveOrgUnit)', async () => {
  assert.deepEqual([declaresBaseResult(DELETE_ORG_UNIT), declaresBaseResult(SYN_S3_BASE), declaresBaseResult(SYN_GUID_WRITE), declaresBaseResult(SYN_S2_SCALAR)], [true, true, false, false]);
  await assertDerivedResultSafety(DELETE_ORG_UNIT, golden.DeleteOrgUnit);
  await assertDerivedResultSafety(SYN_S3_BASE, golden.SaveOrgUnit);
  await assert.rejects(() => assertDerivedResultSafety(SYN_GUID_WRITE, golden.AddBioIdentifier), /не объявлен BaseResult/, 'применение к иному результату — отказ');
});
