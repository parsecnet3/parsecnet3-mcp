// GetOrgUnitsHierarhyWithPersons: все наследники BaseObject из WSDL в одном ответе, бинарные поля фото и биометрического дескриптора, сборка страниц снимка.
import assert from 'node:assert/strict';
import test from 'node:test';
import { sampleOperation } from './helpers/wsdl-golden.mjs';
import { schema } from './helpers/wsdl-facts.mjs';
import { serializeFields } from './helpers/expected-xml.mjs';
import { CREDENTIALS, S1_ARGV, XSI, callOnce, recordXml, s1Replies, withServer, wrap } from './helpers/op-kit.mjs';
import { assemble, assertContiguous, pageOf, walk } from './helpers/territory-reads-kit.mjs';

const name = 'GetOrgUnitsHierarhyWithPersons';
const contentsOf = (xml) => wrap(`${name}Result`, xml);
const ID = '00000000-0000-4000-8000-0000000000ab';
const base64 = (bytes) => Buffer.from(bytes).toString('base64');
const subject = (type, binary) => {
  const fields = type === 'PersonWithPhoto'
    ? [['ID', ID], ['ORG_ID', ID], ['SUBJECT_TYPE', 0], ['PHOTO', binary]]
    : [['IDENTIFIER_ID', ID], ['PERSON_ID', ID], ['BIO_DESCRIPTOR', binary]];
  return recordXml('BaseObject', fields, type);
};

test('иерархия подразделений: все 32 наследника из WSDL проходят в одном смешанном ответе с полями и порядком', async () => {
  // Парсер и генератор значений тестовой оснастки читают исходный WSDL, а не модель кодека типов.
  const reachesBase = (t) => t.base === 'BaseObject' || (t.base !== null && reachesBase(schema.complexType.get(t.base)));
  const descendants = [...schema.complexType.values()].filter(reachesBase);
  assert.deepEqual([descendants.filter((t) => t.base === 'BaseObject').length, descendants.length], [22, 32]);
  const rows = descendants.map(({ name: type }) => {
    const element = new Map([['Synthetic', { fields: [{ name: 'row', type: `tns:${type}`, min: 1, max: 1, nillable: false }] }]]);
    const { lexicalPairs, typedInput } = sampleOperation({ ...schema, element }, 'Synthetic', { guidStart: 10 });
    const xml = `<BaseObject ${XSI} i:type="${type}">${serializeFields(lexicalPairs[0][1])}</BaseObject>`;
    return { xml, value: { $type: type, ...typedInput.row } };
  });
  const { frame, run } = await callOnce({ name, contents: contentsOf(rows.map(({ xml }) => xml).join('')) });
  assert.deepEqual([frame.isError, run.posts.length], [undefined, 3]);
  const data = rows.map(({ value }) => value);
  assert.deepEqual(frame.structuredContent.data, data);
  assert.deepEqual(JSON.parse(frame.content[0].text).data, data);
});

for (const type of ['PersonWithPhoto', 'BioIdentifier']) {
  test(`иерархия подразделений, ${type}: бинарное поле — пропуск, пустая строка и нормализованное значение`, async () => {
    const data = [undefined, '', ' AQI=\n'].map((wire) => subject(type, wire));
    const { frame } = await callOnce({ name, contents: contentsOf(data.join('')) });
    const key = type === 'PersonWithPhoto' ? 'PHOTO' : 'BIO_DESCRIPTOR';
    const rows = frame.structuredContent.data;
    assert.equal(frame.isError, undefined);
    assert.deepEqual(rows.map((r) => [r.$type, Object.hasOwn(r, key), r[key]]),
      [[type, false, undefined], [type, true, ''], [type, true, 'AQI=']]);
  });

  test(`иерархия подразделений, ${type}: повреждение или реквизит в бинарном хвосте исключают выдачу всего снимка`, async () => {
    for (const [binary, code] of [['A?==', 'xml_invalid'], [base64(CREDENTIALS.password), 'unsafe_output']]) {
      const { frame, run } = await callOnce({ name, contents: contentsOf('<BaseObject/>'.repeat(1400) + subject(type, binary)),
        responseBudgetTest: true, argv: ['--max-frame-bytes=4096'] });
      assert.deepEqual([frame.isError, frame.structuredContent.error?.code, 'data' in frame.structuredContent, 'mcp' in frame.structuredContent,
        run.posts.length], [true, code, false, false, 3]);
      for (const stream of [run.stdout, run.stderr]) {
        assert.equal(stream.includes(CREDENTIALS.password), false);
        assert.equal(stream.includes(binary), false);
      }
    }
  });
}

for (const mode of ['items', 'json-bytes']) {
  test(`иерархия подразделений, ${mode}: страницы собираются в исходный массив, чтение курсора не повторяет SOAP`, async () => {
    const binary = 'AQID'.repeat(mode === 'items' ? 1 : 950);
    const value = { $type: 'BioIdentifier', IDENTIFIER_ID: ID, PERSON_ID: ID, BIO_DESCRIPTOR: binary };
    const count = mode === 'items' ? 52 : 1;
    const xml = '<BaseObject/>' + subject('BioIdentifier', binary).repeat(count);
    const expected = [{}, ...Array(count).fill(value)];
    const out = await withServer({ responseBudgetTest: true, argv: [...S1_ARGV, `--allow-rule=name:${name}`, '--max-frame-bytes=4096', '--rate-limit=0'],
      replies: s1Replies('1.1', name, contentsOf(xml)) }, async ({ call }) => {
      const { results, sizes } = await walk(call, name, {});
      assert.ok(results.length > 1);
      assertContiguous(results);
      assert.deepEqual(assemble(results), { data: expected, modes: [mode] });
      assert.ok(sizes.every((n) => n <= 4096));
      for (const r of results) assert.deepEqual(JSON.parse(r.content[0].text), r.structuredContent);
      assert.deepEqual((await call(name, { mcpCursor: pageOf(results[0]).cursor })).result, results[1]);
    });
    assert.deepEqual([out.code, out.posts.length, out.counters.unexpected], [0, 3, 0]);
  });
}
