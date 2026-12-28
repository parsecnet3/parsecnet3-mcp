// Целостность собственных данных репозитория (data/): карта рисков и закрепление релиза SDK.
// Хеш карты записан здесь и в data/README.md; смена файла требует правки обоих мест (изменение видно в diff).
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import type { Risk } from '../contracts/kernel.d.mts';
import { REGISTRY } from '../src/registry.ts';
import { SDK_OPERATIONS, SDK_RELEASE } from '../src/v2/inventory.ts';

const FUNCTION_RISK_SHA256 = '6ae1470b876145151e37b90786268290503de7e8fac89d98c70036cd668f8565';
/** The shapes of the two data files as the tests below assert them (the assertions, not these declarations, prove the files). */
interface FunctionRiskFile {
  readonly release: string;
  readonly wsdlSha256: string;
  readonly operationCount: number;
  readonly operations: Readonly<Record<string, { readonly class: string; readonly classBasis: string }>>;
  readonly classes: object;
  readonly classBasis: object;
}
interface SdkReleaseFile { readonly release: string; readonly wsdlSha256: string; readonly operationCount: number }

const read = (path: string): Buffer => readFileSync(new URL(`../${path}`, import.meta.url));
const risk: FunctionRiskFile = JSON.parse(read('data/function-risk.json').toString('utf8'));
const release: SdkReleaseFile = JSON.parse(read('data/sdk-release.json').toString('utf8'));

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
  const counts: Partial<Record<Risk, number>> = {};
  for (const { name, risk: actual } of SDK_OPERATIONS) {
    assert.equal(risk.operations[name]!.class, actual, name);
    assert.ok(Object.hasOwn(risk.classes, actual) && Object.hasOwn(risk.classBasis, risk.operations[name]!.classBasis), name);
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
