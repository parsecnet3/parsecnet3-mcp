// Регрессии подписок: типы строк и внешняя обёртка, границы настройки и закрытие подписок.
import assert from 'node:assert/strict';
import test from 'node:test';
import { NS, XSI } from './helpers/expected-xml.ts';
import type { CycleFrame } from './helpers/op-cycles.ts';
import { opOf } from './helpers/session-kit.ts';
import { READS, SUBSCRIPTION_ID, WRITES, eventRig, reading, receipt } from './helpers/subscriptions-kit.ts';

for (const name of READS) {
  test(`${name}: объявленный ms:guid совместим со строкой, xs:int несовместим`, async () => {
    const wrapped = (type: string, text: string) => receipt(name, { whole: `<${name}Result><string xmlns:i="${XSI}" xmlns:ms="http://microsoft.com/wsdl/types/" xmlns:xs="http://www.w3.org/2001/XMLSchema" i:type="${type}">${text}</string></${name}Result>` });
    const kit = eventRig({ replies: [wrapped('ms:guid', SUBSCRIPTION_ID), wrapped('xs:int', '23')] });
    const args = { sessionRef: kit.sessionRef, fromIndex: 0 };
    const good: CycleFrame = await kit.run(opOf(name), args);
    assert.deepEqual([good.isError, good.structuredContent.data], [undefined, [SUBSCRIPTION_ID]]);
    const bad: CycleFrame = await kit.run(opOf(name), args);
    assert.deepEqual([bad.isError, bad.structuredContent.error?.code, 'data' in bad.structuredContent, kit.calls.length], [true, 'xml_invalid', false, 2]);
  });

  test(`${name}: имя анонимной обёртки не является типом WSDL`, async () => {
    const good = reading(name, ['событие']);
    const open = `<${name}Response xmlns="${NS}"`;
    const bad = { ...good, body: good.body.replace(`${open}>`, `${open} xmlns:i="${XSI}" xmlns:tns="${NS}" i:type="tns:${name}Response">`) };
    assert.notEqual(bad.body, good.body);
    const kit = eventRig({ replies: [bad, good] });
    const args = { sessionRef: kit.sessionRef, fromIndex: 0 };
    const rejected: CycleFrame = await kit.run(opOf(name), args);
    assert.deepEqual([rejected.isError, rejected.structuredContent.error?.code, rejected.structuredContent.error?.outcome, 'data' in rejected.structuredContent],
      [true, 'xml_invalid', null, false]);
    const accepted: CycleFrame = await kit.run(opOf(name), args);
    assert.deepEqual([accepted.isError, accepted.structuredContent.data, kit.calls.length], [undefined, ['событие'], 2]);
  });
}
