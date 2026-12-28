import test from 'node:test';
import assert from 'node:assert/strict';
import type { FrameContext, JsonObject, Pager, RecordType, RefStore, SessionEngine, XmlNode } from '../contracts/kernel.d.mts';
import { resolveBudgets } from '../src/kernel/limits.ts';
import { createExecutor } from '../src/kernel/operation.ts';
import { decodeSoap } from '../src/kernel/soap.ts';
import { WSDL_TYPES } from '../src/kernel/wsdl-types.ts';
import { bindOperation } from '../src/operations/bind.ts';
import { NS, SESSION_ID, STRING, S1_SECURITY, field, q, wire } from '../src/operations/declare.ts';

// Сравниваем только в памяти; при ошибке assert получает boolean, а не значения и не кадр.
const ok = (condition: unknown, label: string) => assert.equal(Boolean(condition), true, label);
// Члены двойников, которые сценарий не вызывает: вызванные, они падают, а не молча возвращают пустое значение.
const outOfScenario = (): never => { throw new Error('вне сценария проверки'); };

// Защита отражения аргумента (`secretArgs`) упразднена проектным решением: остаётся проверка кодека и исхода квитанции; значение аргумента, совпавшее с данными ответа, выдаётся.
test('кодек квитанции: объявленный BaseResult, производные данные и исход квитанции; совпадение значения аргумента с данными не мешает выдаче', async () => {
  const name = 'CodecReceiptProbe';
  const action = `${NS}/${name}`;
  const op = bindOperation({
    name, titleStem: 'Проверка квитанции', description: 'Проверка в памяти.',
    domain: 'probe', data: ['probe'], ...S1_SECURITY,
    ...wire(name, [SESSION_ID, field('componentKey', STRING, { min: 0 })], q('BaseResult')),
    resultPolicy: 'baseResult', paging: 'none',
  }, { portType: 'ProbePort', operation: name, request: name, response: `${name}Response`, types: [], soap11: 'ProbePort', soap12: 'ProbePort12', actions: { '1.1': action, '1.2': action } });  // Метаданные синтетической операции, не ссылка на метод службы.
  const declared = op.response.fields[0]!.type;   // `!`: в ответе операции есть поле результата
  const derived = WSDL_TYPES.find(d => d.name.local === 'StringResult' && d.name.uri === NS) as RecordType;   // `as`: StringResult — запись с полями и базой; проверяется ниже (ключ и base)
  const key = derived.fields[0]!.name.local;   // `!`: у StringResult есть поле
  ok(declared.local === 'BaseResult' && declared.uri === NS && derived.base!.local === declared.local &&
     derived.base!.uri === NS && key === 'Value' && !Object.hasOwn(op, 'secretArgs'), 'declared-profile');

  const code = 1 + Math.floor(Math.random() * 65535);
  const digits = String(code);
  const token = digits + ' ' + digits;
  const raw = ' ' + digits + '\t\t' + digits + ' ';
  const body = Buffer.from(`<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/" xmlns:i="http://www.w3.org/2001/XMLSchema-instance" xmlns:x="http://www.w3.org/2001/XMLSchema" xmlns:p="${NS}"><s:Body><${name}Response xmlns="${NS}"><${name}Result i:type="p:StringResult"><Result>${code}</Result><Value i:type="x:token">${raw}</Value></${name}Result></${name}Response></s:Body></s:Envelope>`);
  const node = decodeSoap({ version: '1.1', action, requestQName: op.request.name, responseQName: op.response.name },
    { status: 200, contentType: 'text/xml', body }, { maxDepth: 32, maxNodes: 256 }) as XmlNode;   // `as`: ответ 200 text/xml с телом результата — не Fault
  const receipt = op.inspectReceipt(node);
  const parsed = op.parseResponse(node);
  ok(receipt === 'rejected' && parsed.evidence === 'value' && (parsed.data as JsonObject).Result === code &&   // `as JsonObject`: ответ — запись StringResult
     (parsed.data as JsonObject).$type === derived.name.local && (parsed.data as JsonObject)[key] === raw, 'decoded-receipt');
  ok(!raw.includes(token) && parsed.lexical.some(e => e.path.length === 1 && e.path[0] === key &&
     e.source === 'text' && e.lexical === raw && e.normalized === token), 'codec-normalization');

  // Подмена только результата сеансового шага, не декларации, декодера, инспектора или схем.
  let runs = 0;
  const execute = createExecutor({
    session: { prepare: () => ({ internalLogin: false, run: async () => {
      runs++;
      return { parsed, receipt, close: 'closed', omitted: [], checkKeyReflection() {} };
    } }), execute: outOfScenario } satisfies SessionEngine,
    refs: { reserve: outOfScenario, prepare: outOfScenario, publish: outOfScenario, quarantine: outOfScenario, resolve: outOfScenario, knownKeyProofs: outOfScenario, protectedKeyProofs: outOfScenario,
      holdKeySlot: outOfScenario, retainKey: outOfScenario, releaseKeySlot: outOfScenario, keyForWire: outOfScenario, finish: outOfScenario, invalidate: outOfScenario, touch: outOfScenario } satisfies RefStore,
    pager: { first: outOfScenario, next: outOfScenario, retained: outOfScenario } satisfies Pager,
    admission: { enter: () => () => {} }, credentialReflection: 'off', credentials: null,
    serviceMessages: 'show', budgets: resolveBudgets({ 'xml-max-depth': 32, 'max-input-bytes': 65536, 'max-soap-response': 65536, 'max-service-message-bytes': 4096 }),
  });
  async function deliver(s: string) {
    const r = await execute(op, { componentKey: s }, { fits: () => true, measure: outOfScenario, fitsWorstCase: outOfScenario } satisfies FrameContext);
    ok(r.isError === true && r.content.length === 1 && r.content[0].type === 'text', 'two-forms');
    const v = r.structuredContent;
    ok(JSON.stringify(JSON.parse(r.content[0].text)) === JSON.stringify(v), 'forms-equal');
    return v;
  }
  // Значение аргумента совпало с нормализованным текстом ответа: выдача не отклоняется, данные и исход квитанции сохранены.
  for (const [label, argument] of [['same-text', token], ['field-name', key]] satisfies [string, string][]) {
    const delivered = await deliver(argument);
    ok(!('error' in delivered) && delivered.operation === name && delivered.mcp?.outcome === receipt && delivered.mcp.close === 'closed' &&
       (delivered.data as JsonObject | undefined)?.Result === code && (delivered.data as JsonObject).$type === derived.name.local && (delivered.data as JsonObject)[key] === raw, label);   // `as JsonObject`: данные — запись StringResult
  }
  ok(runs === 2, 'one-run-per-input');
});
