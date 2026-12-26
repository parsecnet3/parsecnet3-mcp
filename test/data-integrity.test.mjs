// Целостность собственных данных репозитория (data/): карта рисков и закрепление релиза SDK.
// Хеш карты записан здесь и в data/README.md; смена файла требует правки обоих мест (изменение видно в diff).
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { REGISTRY } from '../src/registry.mjs';
import { SDK_OPERATIONS, SDK_RELEASE } from '../src/v2/inventory.mjs';

const FUNCTION_RISK_SHA256 = '6ae1470b876145151e37b90786268290503de7e8fac89d98c70036cd668f8565';
const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url));
const risk = JSON.parse(read('data/function-risk.json'));
const release = JSON.parse(read('data/sdk-release.json'));

test('data/function-risk.json: хеш совпадает с закреплённым в тесте и в data/README.md; LF без CR и без BOM', () => {
  const bytes = read('data/function-risk.json');
  assert.equal(createHash('sha256').update(bytes).digest('hex'), FUNCTION_RISK_SHA256);
  assert.ok(read('data/README.md').toString('utf8').includes(FUNCTION_RISK_SHA256), 'README данных называет тот же хеш');
  assert.ok(!bytes.includes(13) && bytes[0] !== 0xef && bytes.at(-1) === 10);
});

test('data/function-risk.json: ровно 156 операций реестра, классы описаны, совпадают с инвентарём; релиз и хеш WSDL — как в data/sdk-release.json', () => {
  assert.equal(risk.release, SDK_RELEASE);
  assert.equal(risk.release, release.release);
  assert.equal(risk.wsdlSha256, release.wsdlSha256);
  assert.equal(risk.operationCount, release.operationCount);
  assert.deepEqual(Object.keys(risk.operations).sort(), REGISTRY.map((entry) => entry.name).sort());
  assert.equal(Object.keys(risk.operations).length, risk.operationCount);
  const counts = {};
  for (const { name, risk: actual } of SDK_OPERATIONS) {
    assert.equal(risk.operations[name].class, actual, name);
    assert.ok(Object.hasOwn(risk.classes, actual) && Object.hasOwn(risk.classBasis, risk.operations[name].classBasis), name);
    counts[actual] = (counts[actual] ?? 0) + 1;
  }
  assert.deepEqual(counts, { destructive: 15, hardware: 2, read: 79, security: 16, session: 4, write: 40 });
  for (const entry of Object.values(risk.operations)) assert.deepEqual(Object.keys(entry).sort(), ['class', 'classBasis']);
});

test('data/sdk-release.json: релиз, число операций и формат хеша; других полей нет', () => {
  assert.deepEqual(Object.keys(release).sort(), ['operationCount', 'release', 'wsdlSha256']);
  assert.match(release.wsdlSha256, /^[0-9a-f]{64}$/);
  assert.equal(release.operationCount, 156);
});

test('в data/ нет путей рабочего места, адресов и реквизитов', () => {
  for (const file of ['data/function-risk.json', 'data/sdk-release.json', 'data/README.md']) {
    assert.doesNotMatch(read(file).toString('utf8'), /[A-Za-z]:\\|\/Users\/|\bhttps?:\/\/|password|secret|token/i, file);
  }
});
