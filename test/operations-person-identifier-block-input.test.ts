// Идентификаторы и блокировка: независимый снимок WSDL, типы записи и подстановка ключа.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { D, SESSION_KEY, consumerReply, prepare } from './helpers/d-kit.ts';
import { NS, el, envelope, serialize } from './helpers/expected-xml.ts';
import { EDIT_KEYS, KINDS, NIL_GUID, OBJECT_ID, REF_FORM, errorOf, openEditReply, opOf } from './helpers/editing-sessions-kit.ts';
import { rec, tx } from './helpers/editing-writes-kit.ts';
import type { ExpectedNode } from './helpers/expected-xml.ts';
import type { Json, JsonObject, SoapVersion } from '../contracts/kernel.d.mts';

/** Запись golden-запроса: типизированные аргументы (с ключом сеанса редактирования) и тела обеих версий SOAP. */
type Golden = { readonly typedInput: { readonly personEditSessionID: string; readonly [key: string]: Json }; readonly bodies: Readonly<Record<SoapVersion, string>> };
/** Аргументы вызова, у которых тест читает `personEditRef`. */
type RefArgs = JsonObject & { readonly personEditRef?: string | undefined };
const GOLDEN: Record<string, Golden> = JSON.parse(readFileSync(new URL('./fixtures/wsdl-golden-requests.json', import.meta.url), 'utf8')).operations;
const KEY = EDIT_KEYS.first;
const MIXED_KEY = 'a3B4c5D6-e7F8-4a9B-8c0D-1e2F3a4B5c6D';
const FROM = '2026-12-04T10:20:30.123+03:00';
const TO = '2026-12-05T00:00:00Z';
const IDENTIFIER = { IDENTIFTYPE: -2147483648, PRIVILEGE_MASK: '9223372036854775807', ACCGROUP_ID: NIL_GUID, IS_PRIMARY: false, PERSON_ID: OBJECT_ID };

for (const name of Object.keys(D) as (keyof typeof D)[]) {
  test(`${name}: декларация обязательна, профиль — S3 security_write`, () => {
    const op = opOf(name);
    assert.ok(op, 'нет операции');
    assert.deepEqual([op.sessionClass, op.risk, op.effect, op.changesData, op.internalDeps], ['S3', 'security', 'security_write', true, []]);
  });

  for (const version of ['1.1', '1.2'] as const) {
    test(`${name}, SOAP ${version}: один POST, точное тело WSDL и действие`, async () => {
      const { personEditSessionID, ...args } = GOLDEN[name]!.typedInput;   // `!`: имена операций взяты из таблицы D, golden-запрос есть у каждой
      assert.notEqual(MIXED_KEY, MIXED_KEY.toLowerCase());
      assert.notEqual(MIXED_KEY, MIXED_KEY.toUpperCase());
      assert.notEqual(SESSION_KEY, SESSION_KEY.toUpperCase());
      assert.notEqual(MIXED_KEY.toLowerCase(), SESSION_KEY.toLowerCase());
      const p = await prepare(name, { version, editKey: MIXED_KEY, replies: [consumerReply(name, { version })] });
      assert.deepEqual(((await p.call(args)).structuredContent as { readonly data: unknown }).data, { Result: 0 });   // `as`: у успешного вызова структурированный результат несёт data
      assert.equal(p.sent(), 1);
      const expected = GOLDEN[name]!.bodies[version].replace(personEditSessionID, MIXED_KEY);
      assert.deepEqual(Buffer.from(p.request().body), Buffer.from(expected, 'utf8'));
      const { contentType, soapAction } = p.request();
      const action = `${NS}/${name}`;
      if (version === '1.1') {
        assert.deepEqual([contentType.split(';')[0], soapAction], ['text/xml', `"${action}"`]);
      } else {
        assert.deepEqual([contentType.split(';')[0], contentType.includes(`action="${action}"`), soapAction ?? null], ['application/soap+xml', true, null]);
      }
    });
  }

  test(`${name}: нет ссылки, ключ вместо ссылки, чужой вид и лишние поля не отправляются`, async () => {
    const org = KINDS.org;
    const p = await prepare(name, { replies: [openEditReply(org.open, { value: EDIT_KEYS.second })] });
    const orgUnitEditRef = await p.w.editRef(org);
    assert.match(orgUnitEditRef, REF_FORM(org.prefix));
    const before = p.sent();
    assert.equal(before, 1, 'один POST открывателя подразделения');
    const wrongRefs: (string | undefined)[] = [KEY, p.w.sessionRef, orgUnitEditRef];
    for (const args of [
      { ...D[name].args },
      ...wrongRefs.map((personEditRef) => ({ ...D[name].args, personEditRef })),
      { ...D[name].args, personEditRef: p.ref, sessionRef: p.w.sessionRef },
      { ...D[name].args, personEditRef: p.ref, sessionID: SESSION_KEY },
      { ...D[name].args, personEditRef: p.ref, personEditSessionID: KEY },
    ] as RefArgs[]) {   // `as`: список аргументов — записи вызова; у части из них нет personEditRef
      const frame = await p.w.kit.run(opOf(name), args);
      const code = wrongRefs.includes(args.personEditRef) ? 'ref_invalid' : 'invalid_arguments';
      assert.deepEqual([frame.isError, errorOf(frame)!.code, errorOf(frame)!.outcome, p.sent() - before, p.alive()], [true, code, 'not_sent', 0, true]);   // `!`: errorOf вызывается только там, где по замыслу теста ответ — отказ ядра
    }
  });
}

for (const name of ['AddPersonIdentifier', 'ChangePersonIdentifier'] as const) {
  for (const version of ['1.1', '1.2'] as const) {
    test(`${name}, SOAP ${version}: пропуск, пустая строка и цепочка типов без потери точности`, async () => {
      const base = { PERSON_ID: OBJECT_ID, IS_PRIMARY: false };
      const baseNodes = [tx('PERSON_ID', OBJECT_ID), tx('IS_PRIMARY', 'false')];
      const fullNodes = (mask: string, label?: string) => [...baseNodes, tx('ACCGROUP_ID', NIL_GUID), tx('PRIVILEGE_MASK', mask), tx('IDENTIFTYPE', '-2147483648'), tx('NAME', label)];
      const cases: readonly (readonly [identifier: JsonObject | undefined, node: ExpectedNode | null])[] = [
        [undefined, null],
        [base, rec('identifier', baseNodes)],
        [{ ...base, CODE: '' }, rec('identifier', [tx('CODE', ''), ...baseNodes])],
        [{ ...IDENTIFIER, $type: 'Identifier' }, rec('identifier', fullNodes('9223372036854775807'), 'Identifier')],
        [{ ...IDENTIFIER, $type: 'Identifier', PRIVILEGE_MASK: 42 }, rec('identifier', fullNodes('42'), 'Identifier')],
        [{ ...IDENTIFIER, $type: 'IdentifierTemp', PRIVILEGE_MASK: '-9223372036854775808', NAME: '', VALID_FROM: FROM, VALID_TO: TO },
          rec('identifier', [...fullNodes('-9223372036854775808', ''), tx('VALID_FROM', FROM), tx('VALID_TO', TO)], 'IdentifierTemp')],
        [{ ...IDENTIFIER, $type: 'StockIdentifier', PRIVILEGE_MASK: '9007199254740993', VALID_FROM: FROM, VALID_TO: TO },
          rec('identifier', [...fullNodes('9007199254740993'), tx('VALID_FROM', FROM), tx('VALID_TO', TO)], 'StockIdentifier')],
      ];
      const p = await prepare(name, { version, replies: cases.map(() => consumerReply(name, { version })) });
      for (const [index, [identifier, node]] of cases.entries()) {
        const out = await p.call(identifier === undefined ? {} : { identifier });
        const body = serialize(el(name, { xmlns: NS }, tx('personEditSessionID', KEY)!, ...(node === null ? [] : [node])));   // `!`: текст задан — узел tx не null
        const actual = p.w.kit.calls[p.w.kit.calls.length - 1]!.request.body;   // `!`: POST только что отправлен
        assert.equal(new TextDecoder().decode(actual), envelope({ version, body }));
        assert.deepEqual([out.isError, p.sent(), p.alive()], [undefined, index + 1, true]);
      }
    });
  }

  test(`${name}: nil, чужой тип, неточные и выходящие за long маски отвергаются до POST`, async () => {
    const p = await prepare(name);
    const full = { ...IDENTIFIER, $type: 'Identifier' };
    for (const identifier of [
      null, {}, { ...full, CODE: null }, { ...full, NAME: null }, { ...full, PERSON_ID: 'not-a-guid' },
      { ...full, IS_PRIMARY: 1 }, { ...full, $type: 'BaseIdentifier' }, { ...full, $type: 'BaseResult' },
      { ...full, $type: 'IdentifierTemp' }, { ...full, PRIVILEGE_MASK: null }, { ...full, PRIVILEGE_MASK: 9007199254740992 },
      { ...full, PRIVILEGE_MASK: '9223372036854775808' }, { ...full, PRIVILEGE_MASK: '-9223372036854775809' },
    ]) {
      const frame = await p.call({ identifier });
      assert.deepEqual([errorOf(frame)!.code, errorOf(frame)!.outcome, p.sent(), p.alive()], ['invalid_arguments', 'not_sent', 0, true], JSON.stringify(identifier));
    }
  });

  test(`${name}: превышение размера запроса на байт даёт not_sent без расхода ссылки`, async () => {
    const args = { identifier: { PERSON_ID: OBJECT_ID, IS_PRIMARY: false, CODE: 'Z'.repeat(1600) } };
    const reply = consumerReply(name);
    const p = await prepare(name, { replies: [reply] });
    assert.equal((await p.call(args)).isError, undefined);
    const max = p.request().body.length;
    const exact = await prepare(name, { budgets: { 'max-soap-request': max }, replies: [reply] });
    assert.deepEqual([(await exact.call(args)).isError, exact.sent()], [undefined, 1]);
    const over = await prepare(name, { budgets: { 'max-soap-request': max - 1 }, replies: [reply] });
    const frame = await over.call(args);
    assert.deepEqual([errorOf(frame)!.code, errorOf(frame)!.outcome, errorOf(frame)!.limit!.name, over.sent(), over.alive()],
      ['soap_request_limit', 'not_sent', 'max-soap-request', 0, true]);
  });
}

test('BlockPerson: тип блокировки передаётся как xs:int без локального перечисления', async () => {
  for (const typeBlock of [0, 1, 2, 3, 4, -1, -2147483648, 2147483647]) {
    const p = await prepare('BlockPerson', { replies: [consumerReply('BlockPerson')] });
    assert.equal((await p.call({ typeBlock })).isError, undefined);
    assert.equal(p.body(), GOLDEN.BlockPerson!.bodies['1.1']
      .replace(GOLDEN.BlockPerson!.typedInput.personEditSessionID, KEY)
      .replace('<typeBlock>-2147483648</typeBlock>', `<typeBlock>${typeBlock}</typeBlock>`));
    assert.equal(p.sent(), 1);
  }
  const p = await prepare('BlockPerson');
  for (const typeBlock of [undefined, null, '2', 2.5, 2147483648, -2147483649]) {
    const out = await p.call({ typeBlock } as JsonObject);   // `as`: пропуск поля задан явным undefined — в JsonObject его нет
    assert.deepEqual([errorOf(out)!.code, p.sent()], ['invalid_arguments', 0]);
  }
});
