import assert from 'node:assert/strict';
import test from 'node:test';
import { createOperatorEchoGuard, createPairReflection } from '../src/kernel/operation-output.mjs';
import { createKeyReflection } from '../src/kernel/session-keys.mjs';
import { compileTypes, decodeRecord } from '../src/kernel/types.mjs';
import { WSDL_TYPES } from '../src/kernel/wsdl-types.mjs';
import { parseXml } from '../src/kernel/xml.mjs';
import { bytes, NS, XS, XSI } from './fixtures/kernel-xsd/wsdl-declarations.mjs';

const KEY = 'abcdef01-abcd-4abc-8def-abcdef012345';
const PASSWORD = 'synthetic-binary-password';

const objectResult = compileTypes(WSDL_TYPES).bind(WSDL_TYPES.find(({ name }) => name.local === 'ObjectResult'));
const neutralPhoto = (typeAttribute = '') => decodeRecord(objectResult, parseXml(bytes(
  `<ObjectResult xmlns="${NS}" xmlns:i="${XSI}" xmlns:xs="${XS}"><Result>0</Result>`
  + `<Value i:type="PersonWithPhoto"><PHOTO${typeAttribute}>AQID</PHOTO></Value></ObjectResult>`,
), { maxDepth: 8, maxNodes: 25 }));

for (const [label, guard] of [
  ['exact', (word) => createPairReflection('exact', { username: word })],
  ['безусловная проверка открытия сеанса', (word) => createOperatorEchoGuard({ username: word })],
  ['идентификаторы сеанса', (word) => createKeyReflection([word])],
]) {
  test(`${label} различает тип из WSDL и QName на проводе`, () => {
    const word = 'base64Binary';
    const { lexical, value } = neutralPhoto();
    const photo = lexical.find(({ binary }) => binary !== undefined);
    assert.deepEqual([photo.effectiveType, [...photo.binary]], [{ uri: XS, local: word }, [1, 2, 3]]);
    assert.deepEqual(value.Value.children, [{ name: { uri: NS, local: 'PHOTO' }, attributes: [], text: 'AQID' }]);
    assert.doesNotThrow(() => guard('synthetic-unrelated-name')(lexical, value));
    assert.doesNotThrow(() => guard(word)(lexical, value));
    const explicit = neutralPhoto(' i:type="xs:base64Binary"');
    assert.throws(() => guard(word)(explicit.lexical, explicit.value), { code: 'unsafe_output' });
  });
}

test('exact учитывает все байты UTF-16, substring сохраняет поиск внутри поля', () => {
  const word = 'synthetic-neutral-word';
  const exact = createPairReflection('exact', { username: word });
  const substring = createPairReflection('substring', { username: word });
  const check = (guard, binary) => guard([{ lexical: '', binary }], null);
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

for (const encoding of ['utf8', 'utf16le', 'utf16be']) {
  const encode = (text) => encoding === 'utf16be' ? Buffer.from(text, 'utf16le').swap16() : Buffer.from(text, encoding);
  for (const offset of [0, 1, 2, 3]) {
    const leaf = (text) => [{ lexical: '', binary: Buffer.concat([Buffer.alloc(offset, 0x51), encode(text), Buffer.from([0x52])]) }];
    test(`Типизированные байты: полный идентификатор сеанса, ${encoding}, смещение ${offset}`, () => {
      const guard = createKeyReflection([KEY]);
      for (const form of [KEY.toUpperCase(), KEY.replaceAll('-', '').toUpperCase()]) {
        assert.throws(() => guard(leaf(`!=${form}=!`), null), { code: 'unsafe_output' });
        assert.doesNotThrow(() => guard(leaf(`!=${form.slice(0, -1)}=!`), null));
      }
    });

    test(`Типизированные байты: режимы отражения реквизитов, ${encoding}, смещение ${offset}`, () => {
      const credentials = { password: PASSWORD };
      assert.throws(() => createPairReflection('exact', credentials)([{ lexical: '', binary: encode(PASSWORD) }], null), { code: 'unsafe_output' });
      assert.throws(() => createPairReflection('substring', credentials)(leaf(`!=${PASSWORD}=!`), null), { code: 'unsafe_output' });
      assert.doesNotThrow(() => createPairReflection('exact', credentials)(leaf(`!=${PASSWORD}=!`), null));
      assert.doesNotThrow(() => createPairReflection('off', credentials)(leaf(`!=${PASSWORD}=!`), null));
    });
  }
}
