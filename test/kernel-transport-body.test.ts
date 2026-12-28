// Накопление тела ответа не зависит от разбиения на порции: один растущий буфер с ограниченным числом выделений; остаток проверяется ДО копирования; тот же результат и та же
// верхняя граница числа блоков для 200 и для Fault; на уровне транспорта — двойник ответа с разными разбиениями.
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import type { ClientRequest, IncomingMessage, RequestOptions } from 'node:http';
import test from 'node:test';
import type { LimitInfo, Request, TransportConfig, TransportDoubles } from '../contracts/kernel.d.mts';
import type { TransportFailure } from '../src/kernel/errors.ts';
import { createTransport } from '../src/kernel/transport.ts';
import { createBodyAccumulator } from '../src/kernel/transport-body.ts';
import { fault, request as soapRequest } from './helpers/expected-xml.ts';

type HttpRequestDouble = NonNullable<TransportDoubles['httpRequest']>;

const split = (payload: Buffer, sizes: (i: number) => number) => { const out = []; let at = 0; for (let i = 0; at < payload.length; i++) { const n = sizes(i); out.push(payload.subarray(at, at + n)); at += n; } return out; };
const patterns: Record<string, (i: number) => number> = {
  whole: () => 1 << 30, single_bytes: () => 1, tiny: (i) => 1 + (i % 7), mid: () => 4096, odd: (i) => 997 + (i % 13), huge_then_small: (i) => (i === 0 ? 700_000 : 3), alternating: (i) => (i % 2 === 0 ? 1 : 65_536),
};
const bound = (max: number, initial = 16 * 1024) => Math.ceil(Math.log2(Math.max(1, max / initial))) + 1;

test('накопитель: результат и число выделений не зависят от разбиения (≤ log2(max/начальная)+1); побайтное равенство; предел ровно max', () => {
  const max = 1024 * 1024;
  const payload = Buffer.from(Array.from({ length: 900_000 }, (_, i) => (i * 31 + 7) & 255));
  const allocations = [];
  for (const [name, sizes] of Object.entries(patterns)) {
    const acc = createBodyAccumulator(max);
    for (const chunk of split(payload, sizes)) assert.equal(acc.push(chunk), true, name);
    assert.ok(acc.result().equals(payload), `${name}: тело побайтно`);
    assert.equal(acc.total, payload.length);
    assert.ok(acc.allocations <= bound(max), `${name}: выделений ${acc.allocations} > ${bound(max)}`);
    allocations.push(acc.allocations);
  }
  assert.ok(Math.max(...allocations) <= bound(max), `верхняя граница числа блоков общая для любого разбиения: ${allocations}`);
  const exact = createBodyAccumulator(1000, 16);
  assert.equal(exact.push(Buffer.alloc(1000, 1)), true);
  assert.equal(exact.total, 1000);
  assert.equal(exact.push(Buffer.alloc(1)), false, 'на байт больше предела — отказ');
  assert.equal(exact.push(Buffer.alloc(0)), true, 'пустая порция допустима');
});

test('накопитель: остаток проверяется ДО копирования — отвергнутая порция ничего не меняет (ни тело, ни ёмкость, ни число выделений); ёмкость не превышает предел', () => {
  const acc = createBodyAccumulator(100, 16);
  assert.equal(acc.push(Buffer.alloc(60, 1)), true);
  const before = [acc.total, acc.allocations, Buffer.from(acc.result())] as [number, number, Buffer];   // `as`: кортеж из разнотипных значений
  assert.equal(acc.push(Buffer.alloc(41, 2)), false);
  assert.equal(acc.push(Buffer.alloc(10_000_000, 2)), false, 'огромная порция отвергается без выделения под неё');
  assert.deepEqual([acc.total, acc.allocations], [before[0], before[1]]);
  assert.ok(acc.result().equals(before[2]));
  assert.equal(acc.push(Buffer.alloc(40, 3)), true, 'после отказа накопитель по-прежнему принимает допустимое');
  assert.equal(acc.total, 100);
  const small = createBodyAccumulator(10, 1024);
  assert.equal(small.push(Buffer.alloc(10)), true, 'начальная ёмкость ограничена пределом');
  assert.throws(() => createBodyAccumulator(0), TypeError);
  assert.throws(() => createBodyAccumulator(1.5), TypeError);
  assert.throws(() => createBodyAccumulator(Number.NaN), TypeError);
});

test('накопитель: порции — не копии одного буфера (подвид Buffer/Uint8Array со смещением) не искажают результат', () => {
  const backing = Buffer.from('0123456789abcdef');
  const acc = createBodyAccumulator(64, 4);
  acc.push(backing.subarray(2, 6));
  acc.push(new Uint8Array(backing.buffer, backing.byteOffset + 10, 4));
  assert.equal(acc.result().toString(), '2345abcd');
});

test('транспорт: тело и верхняя граница блоков одинаковы при любом разбиении — для 200 и для Fault 500; на пределе принимается, на байт больше — soap_response_limit без усечённого тела', async () => {
  const MAX = 64 * 1024;
  const config: TransportConfig = { endpoint: 'http://127.0.0.1:9/S.asmx', soap: '1.1', 'allow-insecure-http': true, 'allow-remote-http': false, budgets: { 'max-soap-request': 1 << 20, 'max-soap-response': MAX, 'timeout-ms': [1, 1, 1] } };
  const request: Request = { version: '1.1', contentType: 'text/xml; charset=utf-8', soapAction: '"x"', body: new Uint8Array(Buffer.from(soapRequest({ version: '1.1', method: 'M' }))) };
  // `as`: двойник httpRequest реализует только `end`/`destroy` и события клиентского запроса, а ответ — события и три поля `IncomingMessage` (по образцу kernel-transport-request.test.ts).
  const run = (status: number, chunks: Buffer[]) => createTransport(config, { httpRequest: ((options: RequestOptions, callback: (res: IncomingMessage) => void) => Object.assign(new EventEmitter(), {
    end() { queueMicrotask(() => { const res = Object.assign(new EventEmitter(), { statusCode: status, headers: {}, rawHeaders: ['Content-Type', 'text/xml'] }) as IncomingMessage; callback(res); queueMicrotask(() => { for (const c of chunks) res.emit('data', c); res.emit('end'); res.emit('close'); }); }); },
    destroy() {},
  }) as ClientRequest) as HttpRequestDouble, now: () => 0 })(request, { phase: 'method', deadlineMs: 30_000 });   // часы транспорта зафиксированы: пауза раннера не превращает ответ двойника в таймаут
  const faultBody = Buffer.from(fault({ text: 'f'.repeat(MAX - fault({ text: '' }).length) }));
  assert.equal(faultBody.length, MAX);
  const okBody = Buffer.from(`<r>${'a'.repeat(MAX - 7)}</r>`);
  for (const [status, payload] of [[200, okBody], [500, faultBody]] as const) {
    for (const [name, sizes] of Object.entries(patterns)) {
      const reply = await run(status, split(payload, sizes));
      assert.equal(reply.status, status);
      assert.ok(Buffer.from(reply.body).equals(payload), `${status}/${name}: тело целиком`);
    }
    const over = Buffer.concat([payload, Buffer.from('z')]);
    for (const [name, sizes] of Object.entries(patterns)) {
      await assert.rejects(run(status, split(over, sizes)), (error: TransportFailure & { readonly limit: LimitInfo }) => error.code === 'soap_response_limit' && error.limit.name === 'max-soap-response' && error.limit.max === MAX && error.limit.atLeast === true && error.limit.actual > MAX && !('body' in error), `${status}/${name}`);
    }
  }
});