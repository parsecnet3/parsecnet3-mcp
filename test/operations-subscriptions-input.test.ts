// Операции подписок на события: публичный вход и точный провод S2.
import assert from 'node:assert/strict';
import test from 'node:test';
import type { Failure, Json, JsonObject, Present } from '../contracts/kernel.d.mts';
import { request } from './helpers/expected-xml.ts';
import type { FieldEntry } from './helpers/expected-xml.ts';
import { bodyOf, opOf } from './helpers/session-kit.ts';
import { ARGS, READS, SESSION_KEY, SUBSCRIPTION_ID, WRITES, eventRig, reading, receipt } from './helpers/subscriptions-kit.ts';

type Name = keyof typeof ARGS;
type Scenario = readonly [input: JsonObject, filter: readonly FieldEntry[] | null | undefined, destination: string | undefined];

for (const name of [...READS, ...WRITES] as Name[]) {   // `as`: имена READS/WRITES — ключи ARGS
  test(`${name}: ссылка обязательна, другого вида, чужая и просроченная отклоняются до POST`, async () => {
    const op = opOf(name);
    assert.ok(op, 'зарегистрирована операция');
    const kit = eventRig({ replies: [], internalSession: 'allow', budgets: { 'ref-ttl': 2 } });
    const reportRef = kit.reportRef(kit.sessionRef);
    const other = eventRig({ replies: [] });
    const scenarios: readonly (readonly [sessionRef: string | undefined, code: string])[] = [
      [undefined, 'invalid_arguments'],
      [SESSION_KEY, 'ref_invalid'],
      [reportRef, 'ref_invalid'],
      [other.sessionRef, 'ref_invalid'],
      [kit.sessionRef, 'ref_expired'],
    ];
    for (const [sessionRef, code] of scenarios) {
      if (code === 'ref_expired') kit.clock.advance(2001);
      const args = sessionRef === undefined ? ARGS[name] : { ...ARGS[name], sessionRef };
      const frame = await kit.run(op, args);
      // `as`: отказ — ветвь Failure (блок `error`).
      assert.deepEqual([frame.isError, (frame.structuredContent as Failure).error?.code, (frame.structuredContent as Failure).error?.outcome, kit.calls.length],
        [true, code, 'not_sent', 0]);
    }
  });
}

for (const version of ['1.1', '1.2'] as const) {
  test(`EventsSubscribe, SOAP ${version}: точный порядок, наследование, пропуск, пустота и адрес без нормализации`, async () => {
    const name = 'EventsSubscribe';
    const op = opOf(name);
    assert.ok(op, 'зарегистрирована операция');
    const scenarios: readonly Scenario[] = [
      [{}, undefined, undefined],
      [{ eventFilter: {} }, [], ''],
      [{ eventFilter: { TransactionTypes: [] }, urlDestination: ' \t ' }, [['TransactionTypes', []]], ' \t '],
      [{ eventFilter: { TransactionTypes: [590144, 4294967295] } }, [['TransactionTypes', [['unsignedInt', 590144], ['unsignedInt', 4294967295]]]], undefined],
      [{ eventFilter: { $type: 'AdvancedEventFilter', TransactionTypes: [0], Territories: [SUBSCRIPTION_ID], Organizations: [], Users: [ARGS.EventsUnsubscribe.subscriptionID] },
        urlDestination: ARGS.EventsSubscribe.urlDestination }, null, ARGS.EventsSubscribe.urlDestination],
    ];
    const reply = receipt(name, { version, value: `<Value>${SUBSCRIPTION_ID}</Value>` });
    const kit = eventRig({ replies: scenarios.map(() => reply), version, internalSession: 'allow' });
    for (const [index, [input, filter, destination]] of scenarios.entries()) {
      const args: Record<string, Json> = { sessionRef: kit.sessionRef, eventFormat: -1, httpMethod: 7, ...input };
      if (destination === '') args.urlDestination = '';
      const frame = await kit.run(op, args);
      // `as`: выдача — ветвь Present (блок `data`).
      assert.deepEqual([frame.isError, (frame.structuredContent as Present).data, kit.calls.length], [undefined, { Result: 0, Value: SUBSCRIPTION_ID }, index + 1]);
      const expected = request({ version, method: name, fields: [['sessionID', SESSION_KEY],
        ['eventFilter', filter === null ? [] : filter], ['eventFormat', -1], ['httpMethod', 7], ['urlDestination', destination]] });
      if (filter === null) {
        const advanced = `<eventFilter xmlns:i="http://www.w3.org/2001/XMLSchema-instance" i:type="AdvancedEventFilter"><TransactionTypes><unsignedInt>0</unsignedInt></TransactionTypes><Territories><guid>${SUBSCRIPTION_ID}</guid></Territories><Organizations/><Users><guid>${ARGS.EventsUnsubscribe.subscriptionID}</guid></Users></eventFilter>`;
        assert.equal(bodyOf(kit, index), expected.replace('<eventFilter/>', advanced));
      } else {
        assert.equal(bodyOf(kit, index), expected);
      }
    }
  });
}

test('nil, чужие поля, недопустимые типы и числа не отправляются', async () => {
  const kit = eventRig({ replies: [] });
  for (const [name, invalid] of [
    ['EventsSubscribe', { eventFilter: null }],
    ['EventsSubscribe', { eventFilter: { $type: 'EventFilter' } }],
    ['EventsSubscribe', { eventFilter: { Territories: [] } }],
    ['EventsSubscribe', { eventFilter: { TransactionTypes: [4294967296] } }],
    ['EventsSubscribe', { eventFilter: { $type: 'AdvancedEventFilter', Users: [null] } }],
    ['EventsSubscribe', { urlDestination: null }],
    ['EventsSubscribe', { httpMethod: 2147483648 }],
    ['EventsSubscribe', { eventFormat: '1' }],
    ['EventsUnsubscribeUrl', { urlDestination: null }],
    ['EventsUnsubscribe', { subscriptionID: 'not-a-guid' }],
    ...READS.map((name): [string, JsonObject] => [name, { fromIndex: -2147483649 }]),
  ] as readonly (readonly [name: string, invalid: JsonObject])[]) {   // `as`: пары «имя — недопустимые аргументы»
    const op = opOf(name);
    assert.ok(op, 'зарегистрирована операция');
    const frame = await kit.run(op, { sessionRef: kit.sessionRef, ...ARGS[name as Name], ...invalid });   // `as`: имя из пар — ключ ARGS
    // `as`: отказ — ветвь Failure (блок `error`).
    assert.deepEqual([frame.isError, (frame.structuredContent as Failure).error?.code, (frame.structuredContent as Failure).error?.outcome, kit.calls.length],
      [true, 'invalid_arguments', 'not_sent', 0], name);
  }
});

test('EventsUnsubscribeUrl: пропущенный, пустой, пробельный и заданный префиксы различаются на проводе', async () => {
  const name = 'EventsUnsubscribeUrl';
  const destinations = [undefined, '', ' \t ', ARGS[name].urlDestination];
  const kit = eventRig({ replies: destinations.map(() => receipt(name)) });
  for (const [index, destination] of destinations.entries()) {
    const args = { sessionRef: kit.sessionRef, ...(destination === undefined ? {} : { urlDestination: destination }) };
    const frame = await kit.run(opOf(name), args);
    // `as`: выдача — ветвь Present (блок `data`).
    assert.deepEqual([frame.isError, (frame.structuredContent as Present).data, kit.calls.length], [undefined, { Result: 0 }, index + 1]);
    assert.equal(bodyOf(kit, index), request({ method: name, fields: [['sessionID', SESSION_KEY], ['urlDestination', destination]] }));
  }
});

for (const name of ['EventsSubscribe', 'EventsUnsubscribeUrl'] as const) {
  test(`${name}: длинный адрес без усечения, предел запроса проверяется до POST`, async () => {
    const urlDestination = `https://receiver.invalid/${'a'.repeat(8192)}`;
    const args = { ...ARGS[name], urlDestination };
    const fields: readonly FieldEntry[] = name === 'EventsSubscribe' ? [['eventFormat', -1], ['httpMethod', 7]] : [];
    const expected = request({ method: name, fields: [['sessionID', SESSION_KEY], ...fields, ['urlDestination', urlDestination]] });
    const size = Buffer.byteLength(expected);
    const value = name === 'EventsSubscribe' ? `<Value>${SUBSCRIPTION_ID}</Value>` : undefined;
    const exact = eventRig({ replies: [receipt(name, { value })], budgets: { 'max-soap-request': size } });
    const result = await exact.run(opOf(name), { sessionRef: exact.sessionRef, ...args });
    assert.deepEqual([result.isError, exact.calls.length, bodyOf(exact)], [undefined, 1, expected]);
    const smaller = eventRig({ replies: [], budgets: { 'max-soap-request': size - 1 } });
    const refused = await smaller.run(opOf(name), { sessionRef: smaller.sessionRef, ...args });
    // `as`: отказ — ветвь Failure (блок `error`).
    assert.deepEqual([refused.isError, (refused.structuredContent as Failure).error?.code, (refused.structuredContent as Failure).error?.outcome, smaller.calls.length],
      [true, 'soap_request_limit', 'not_sent', 0]);
  });
}

for (const name of READS) {
  test(`${name}: десять индексов, десять POST, текст и 64-битные литералы не переразбираются`, async () => {
    const items = ['{"Index":9223372036854775807,"Resolved":"Вход 🛰️"}', '', null, '{не JSON}\u2028', '{"Raw":18446744073709551615}'];
    const indices = [2147483647, -2147483648, 0, 0, 9, 3, 42, -1, 0, 99];
    const kit = eventRig({ replies: indices.map(() => reading(name, items)), internalSession: 'allow' });
    const op = opOf(name);
    assert.ok(op, 'зарегистрирована операция');
    for (const [index, fromIndex] of indices.entries()) {
      const frame = await kit.run(op, { sessionRef: kit.sessionRef, fromIndex });
      assert.deepEqual([frame.isError, frame.structuredContent, kit.calls.length], [undefined, { operation: name, data: items, mcp: {} }, index + 1]);
      assert.equal(bodyOf(kit, index), request({ method: name, fields: [['sessionID', SESSION_KEY], ['fromIndex', fromIndex]] }));
    }
  });
}
