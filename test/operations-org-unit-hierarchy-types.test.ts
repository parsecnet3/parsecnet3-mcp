// GetOrgUnitsHierarhyWithPersons: все наследники BaseObject из WSDL в одном ответе, бинарные поля фото и биометрического дескриптора, сборка страниц снимка.
import assert from 'node:assert/strict';
import test from 'node:test';
import { sampleOperation } from './helpers/wsdl-golden.ts';
import { schema } from './helpers/wsdl-facts.ts';
import { serializeFields } from './helpers/expected-xml.ts';
import { CREDENTIALS, S1_ARGV, XSI, callOnceFrame as callOnce, recordXml, s1Replies, withServer, wrap } from './helpers/op-kit.ts';
import type { XmlField } from './helpers/op-kit.ts';
import { assemble, assertContiguous, pageOf, walk } from './helpers/territory-reads-kit.ts';
import type { PagedFrame } from './helpers/territory-reads-kit.ts';
import type { LexicalPair, SchemaDecl } from './helpers/wsdl-golden.ts';

/** Страница снимка вместе с кадром `content`, который читает проверка полноты копии. */
type PagedWithContent = PagedFrame & { readonly content: readonly [{ readonly text: string }] };
type WalkCall = Parameters<typeof walk>[0];

const name = 'GetOrgUnitsHierarhyWithPersons';
const contentsOf = (xml: string) => wrap(`${name}Result`, xml);
const ID = '00000000-0000-4000-8000-0000000000ab';
const base64 = (bytes: string) => Buffer.from(bytes).toString('base64');
const subject = (type: string, binary: string | undefined) => {
  const fields: readonly XmlField[] = type === 'PersonWithPhoto'
    ? [['ID', ID], ['ORG_ID', ID], ['SUBJECT_TYPE', 0], ['PHOTO', binary]]
    : [['IDENTIFIER_ID', ID], ['PERSON_ID', ID], ['BIO_DESCRIPTOR', binary]];
  return recordXml('BaseObject', fields, type);
};

test('иерархия подразделений: все 32 наследника из WSDL проходят в одном смешанном ответе с полями и порядком', async () => {
  // Парсер и генератор значений тестовой оснастки читают исходный WSDL, а не модель кодека типов.
  const reachesBase = (t: SchemaDecl): boolean => t.base === 'BaseObject' || (t.base !== null && reachesBase(schema.complexType.get(t.base)!));   // `!`: база типа объявлена в схеме WSDL
  const descendants = [...schema.complexType.values()].filter(reachesBase);
  assert.deepEqual([descendants.filter((t) => t.base === 'BaseObject').length, descendants.length], [22, 32]);
  const rows = descendants.map(({ name: type }) => {
    // `as`: образцу достаточно списка полей элемента; остальные поля описания (kind, name, base…) он не читает.
    const element = new Map<string, SchemaDecl>([['Synthetic', { fields: [{ name: 'row', type: `tns:${type}`, min: 1, max: 1, nillable: false }] } as SchemaDecl]]);
    const { lexicalPairs, typedInput } = sampleOperation({ ...schema, element }, 'Synthetic', { guidStart: 10 });
    const xml = `<BaseObject ${XSI} i:type="${type}">${serializeFields(lexicalPairs[0]![1] as readonly LexicalPair[])}</BaseObject>`;   // `!`/`as`: у образца один элемент row, его лексика — список пар
    return { xml, value: { $type: type, ...(typedInput.row as Record<string, unknown>) } };   // `as`: типизированное значение записи — словарь полей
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
    const rows = frame.structuredContent.data as Record<string, unknown>[];   // `as`: data — массив записей снимка
    assert.equal(frame.isError, undefined);
    assert.deepEqual(rows.map((r) => [r.$type, Object.hasOwn(r, key), r[key]]),
      [[type, false, undefined], [type, true, ''], [type, true, 'AQI=']]);
  });

  test(`иерархия подразделений, ${type}: повреждение или реквизит в бинарном хвосте исключают выдачу всего снимка`, async () => {
    for (const [binary, code] of [['A?==', 'xml_invalid'], [base64(CREDENTIALS.password), 'unsafe_output']] as const) {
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
      const { results, sizes } = await walk(call as WalkCall, name, {});   // `as`: result ответа tools/call читается в части PagedFrame
      assert.ok(results.length > 1);
      assertContiguous(results);
      assert.deepEqual(assemble(results), { data: expected, modes: [mode] });
      assert.ok(sizes.every((n) => n <= 4096));
      for (const r of results as PagedWithContent[]) assert.deepEqual(JSON.parse(r.content[0].text), r.structuredContent);   // `as`: страницы — кадры результата с content
      assert.deepEqual((await call(name, { mcpCursor: pageOf(results[0]!)!.cursor })).result, results[1]);   // `!`: страниц больше одной (проверено выше), у каждой есть page
    });
    assert.deepEqual([out.code, out.posts.length, out.counters.unexpected], [0, 3, 0]);
  });
}
