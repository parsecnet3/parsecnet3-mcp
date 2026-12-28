import assert from 'node:assert/strict';
import test from 'node:test';
import type { Credentials, JsonObject, LexicalEntry, RecordType } from '../contracts/kernel.d.mts';
import { createOperatorEchoGuard, createPairReflection } from '../src/kernel/operation-output.ts';
import type { Reflection } from '../src/kernel/operation-output.ts';
import { createKeyReflection } from '../src/kernel/session-keys.ts';
import { compileTypes, decodeRecord } from '../src/kernel/types.ts';
import { WSDL_TYPES } from '../src/kernel/wsdl-types.ts';
import { parseXml } from '../src/kernel/xml.ts';
import { bytes, NS, XS, XSI } from './fixtures/kernel-xsd/wsdl-declarations.ts';

// Лист с байтами: тест подаёт только текст и байты, без пути и источника (проверки читают лишь их).
type BinaryEntry = LexicalEntry & { readonly binary: Buffer<ArrayBuffer> };

const KEY = 'abcdef01-abcd-4abc-8def-abcdef012345';
const PASSWORD = 'synthetic-binary-password';

// `as`: запись ObjectResult есть в библиотеке типов WSDL.
const objectResult = compileTypes(WSDL_TYPES).bind(WSDL_TYPES.find(({ name }) => name.local === 'ObjectResult') as RecordType);
const neutralPhoto = (typeAttribute = '') => decodeRecord(objectResult, parseXml(bytes(
  `<ObjectResult xmlns="${NS}" xmlns:i="${XSI}" xmlns:xs="${XS}"><Result>0</Result>`
  + `<Value i:type="PersonWithPhoto"><PHOTO${typeAttribute}>AQID</PHOTO></Value></ObjectResult>`,
), { maxDepth: 8, maxNodes: 25 }));

// `as` у реквизитов: тест нарочно подаёт неполную пару (одно имя), у которой остальное поле просто отсутствует.
for (const [label, guard] of [
  ['exact', (word) => createPairReflection('exact', { username: word } as Credentials)],
  ['безусловная проверка открытия сеанса', (word) => createOperatorEchoGuard({ username: word } as Credentials)],
  ['идентификаторы сеанса', (word) => createKeyReflection([word])],
] as [string, (word: string) => Reflection][]) {
  test(`${label} различает тип из WSDL и QName на проводе`, () => {
    const word = 'base64Binary';
    const { lexical, value } = neutralPhoto();
    const photo = lexical.find(({ binary }) => binary !== undefined) as LexicalEntry & { readonly binary: Uint8Array };   // `as`: запись с байтами найдена (проверяется сравнением ниже)
    assert.deepEqual([photo.effectiveType, [...photo.binary]], [{ uri: XS, local: word }, [1, 2, 3]]);
    assert.deepEqual((value.Value as JsonObject).children, [{ name: { uri: NS, local: 'PHOTO' }, attributes: [], text: 'AQID' }]);
    assert.doesNotThrow(() => guard('synthetic-unrelated-name')(lexical, value));
    assert.doesNotThrow(() => guard(word)(lexical, value));
    const explicit = neutralPhoto(' i:type="xs:base64Binary"');
    assert.throws(() => guard(word)(explicit.lexical, explicit.value), { code: 'unsafe_output' });
  });
}

test('exact учитывает все байты UTF-16, substring сохраняет поиск внутри поля', () => {
  const word = 'synthetic-neutral-word';
  const exact = createPairReflection('exact', { username: word } as Credentials);
  const substring = createPairReflection('substring', { username: word } as Credentials);
  const check = (guard: Reflection, binary: Buffer<ArrayBuffer>) => guard([{ lexical: '', binary }] as BinaryEntry[], null);
  const edge = Buffer.from([0x51]);
  for (const littleEndian of [true, false]) {
    const wordBytes = Buffer.from(word, 'utf16le');
    if (!littleEndian) wordBytes.swap16();
    assert.throws(() => check(exact, wordBytes), { code: 'unsafe_output' });
    for (const padded of [Buffer.concat([edge, wordBytes]), Buffer.concat([wordBytes, edge])]) {
      assert.doesNotThrow(() => check(exact, padded));
      assert.throws(() => check(substring, padded), { code: 'unsafe_output' });
    }
    assert.doesNotThrow(() => check(exact, Buffer.from([1, 2, 3])));
  }
});

for (const encoding of ['utf8', 'utf16le', 'utf16be'] as const) {
  const encode = (text: string) => encoding === 'utf16be' ? Buffer.from(text, 'utf16le').swap16() : Buffer.from(text, encoding);
  for (const offset of [0, 1, 2, 3]) {
    const leaf = (text: string) => [{ lexical: '', binary: Buffer.concat([Buffer.alloc(offset, 0x51), encode(text), Buffer.from([0x52])]) }] as BinaryEntry[];
    test(`Типизированные байты: полный идентификатор сеанса, ${encoding}, смещение ${offset}`, () => {
      const guard = createKeyReflection([KEY]);
      for (const form of [KEY.toUpperCase(), KEY.replaceAll('-', '').toUpperCase()]) {
        assert.throws(() => guard(leaf(`!=${form}=!`), null), { code: 'unsafe_output' });
        assert.doesNotThrow(() => guard(leaf(`!=${form.slice(0, -1)}=!`), null));
      }
    });

    test(`Типизированные байты: режимы отражения реквизитов, ${encoding}, смещение ${offset}`, () => {
      const credentials = { password: PASSWORD } as Credentials;
      assert.throws(() => createPairReflection('exact', credentials)([{ lexical: '', binary: encode(PASSWORD) }] as BinaryEntry[], null), { code: 'unsafe_output' });
      assert.throws(() => createPairReflection('substring', credentials)(leaf(`!=${PASSWORD}=!`), null), { code: 'unsafe_output' });
      assert.doesNotThrow(() => createPairReflection('exact', credentials)(leaf(`!=${PASSWORD}=!`), null));
      assert.doesNotThrow(() => createPairReflection('off', credentials)(leaf(`!=${PASSWORD}=!`), null));
    });
  }
}
