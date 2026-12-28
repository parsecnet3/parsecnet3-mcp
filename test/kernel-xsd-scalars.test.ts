// Слой XML/SOAP/типов: простые типы XSD строго по WSDL — точные целые без Number, decimal и dateTime как строки, base64 с XML-пробелами, guid, перечисления, boolean.
// Таблицы допустимых и недопустимых значений — независимые литералы; кодирование проверяется по тексту элемента, декодирование — по значению и LexicalView.
import assert from 'node:assert/strict';
import test from 'node:test';
import type { FieldDecl, JsonObject, LexicalEntry, QName, RecordType, ResolvedField, WireNode } from '../contracts/kernel.d.mts';
import { KernelError } from '../src/kernel/errors.ts';
import { compileTypes, decodeRecord, encodeFields } from '../src/kernel/types.ts';
import { parseXml } from '../src/kernel/xml.ts';
import { WSDL_TYPES } from '../src/kernel/wsdl-types.ts';
import { bytes, MS, NS, q, XS } from './fixtures/kernel-xsd/wsdl-declarations.ts';

interface DecodedBinary { readonly value: JsonObject; readonly lexical: readonly [LexicalEntry & { readonly binary: Uint8Array }, ...LexicalEntry[]] }
type Codec = ReturnType<typeof codec>;

const field = (type: QName): FieldDecl => ({ name: q('F'), type, min: 0, max: 1, nillable: false });
function codec(type: QName) {
  const table = compileTypes(WSDL_TYPES);
  const record = table.bind({ kind: 'record', name: q('R'), base: null, fields: [field(type)] }) as RecordType & { readonly fields: readonly [FieldDecl, ...FieldDecl[]] };   // `as`: запись собрана строкой выше с одним полем
  return {
    encode: (value: unknown) => (encodeFields(record, [{ field: record.fields[0], value }] as ResolvedField[]) as readonly [WireNode, ...WireNode[]])[0].content.join(''),   // `as`: на вход нарочно идут и не-JSON значения (undefined, Date, Uint8Array) — кодек обязан их отклонить; результат кодирования одного поля непуст
    decode: (lexical: string) => decodeRecord(record, parseXml(bytes(`<R xmlns="${NS}"><F>${lexical}</F></R>`), { maxDepth: 8, maxNodes: 100 })),
  };
}
const xsd = (local: string) => codec(q(local, XS));
const isInvalidInput = (error: unknown) => error instanceof KernelError && error.code === 'invalid_arguments' && error.phase === 'validate' && error.outcome === 'not_sent';
const isInvalidResponse = (error: unknown) => error instanceof KernelError && error.code === 'xml_invalid';
const rejectsInput = (c: Codec, values: readonly unknown[]) => { for (const value of values) assert.throws(() => c.encode(value), isInvalidInput, `вход ${String(value)}`); };
const rejectsLexical = (c: Codec, values: readonly string[]) => { for (const lexical of values) assert.throws(() => c.decode(lexical), isInvalidResponse, `лексика ${lexical}`); };

test('типизированный скаляр: XSD-наследник разрешён, предок запрещён, диапазон фактического типа проверяется', () => {
  const table = compileTypes(WSDL_TYPES);
  const read = (declared: string, actual: string, value: string) => {
    const record = table.bind({ kind: 'record', name: q(`R_${declared}`), base: null, fields: [field(q(declared, XS))] });
    const element = `<F xmlns:i="http://www.w3.org/2001/XMLSchema-instance" xmlns:xs="${XS}" i:type="xs:${actual}">${value}</F>`;
    const node = parseXml(bytes(`<R xmlns="${NS}">${element}</R>`), { maxDepth: 8, maxNodes: 20 });
    return decodeRecord(record, node).value.F;
  };
  assert.equal(read('int', 'short', '7'), 7);
  assert.equal(read('long', 'int', '7'), '7', 'JSON-формат объявленного long сохраняется');
  assert.throws(() => read('int', 'long', '7'), isInvalidResponse);
  assert.throws(() => read('unsignedInt', 'unsignedByte', '300'), isInvalidResponse);
});

test('явные целые в anyType: точные границы, знаковые ограничения и лексика decimal', () => {
  const table = compileTypes(WSDL_TYPES);
  const record = table.bind({ kind: 'record', name: q('Explicit'), base: null, fields: [field(q('anyType', XS))] });
  const lexical = (type: string, text: string) => (decodeRecord(record, parseXml(bytes(`<Explicit xmlns="${NS}" xmlns:i="http://www.w3.org/2001/XMLSchema-instance" xmlns:xs="${XS}"><F i:type="xs:${type}">${text}</F></Explicit>`), { maxDepth: 8, maxNodes: 20 })).value.F as { readonly lexical: string }).lexical;   // `as`: явный i:type в anyType даёт объект с `lexical`
  for (const [type, good, bad] of [
    ['byte', ['127', '-128'], ['128', '-129']],
    ['unsignedByte', ['255'], ['256']],
    ['unsignedShort', ['65535'], ['65536']],
    ['int', ['2147483647'], ['2147483648']],
    ['long', ['9223372036854775807', '-9223372036854775808'], ['9223372036854775808', '-9223372036854775809']],
    ['unsignedLong', ['18446744073709551615'], ['18446744073709551616']],
    ['integer', ['123456789012345678901234567890'], ['1.0']],
    ['nonNegativeInteger', ['-0'], ['-1']],
    ['positiveInteger', ['+001'], ['-0']],
    ['nonPositiveInteger', ['+0', '-1'], ['1']],
    ['negativeInteger', ['-1'], ['-000']],
    ['decimal', ['12.50', '.1'], ['1e2', '1.2.3']],
  ] as const) {
    for (const text of good) assert.equal(lexical(type, text), text, `${type}: ${text}`);
    for (const text of bad) assert.throws(() => lexical(type, text), isInvalidResponse, `${type}: ${text}`);
  }
});

test('int, short, unsignedByte, unsignedInt: точные границы, число на входе и выходе; строка и небезопасное число на входе отклоняются', () => {
  const cases: [string, number, number][] = [['int', -(2 ** 31), 2 ** 31 - 1], ['short', -32768, 32767], ['unsignedByte', 0, 255], ['unsignedInt', 0, 4294967295]];
  for (const [name, min, max] of cases) {
    const c = xsd(name);
    assert.equal(c.encode(min), String(min));
    assert.equal(c.encode(max), String(max));
    assert.equal(c.decode(String(min)).value.F, min);
    assert.equal(c.decode(String(max)).value.F, max);
    rejectsInput(c, [min - 1, max + 1, 1.5, '5', 2 ** 53, NaN, Infinity, null, true, {}, [], undefined]);
    rejectsLexical(c, [String(min - 1), String(max + 1), '', 'x', '1.0', '1e3', '0x10', '--1', '1 2']);
  }
  const int = xsd('int');
  assert.equal(int.encode(-0), '0');
  assert.equal(int.decode('  +0000000000000000000000000000000042  ').value.F, 42, 'ведущие нули и + диапазон не сужают; пробелы схлопываются');
  assert.equal(int.decode('-000').value.F, 0);
  assert.equal(xsd('unsignedByte').decode('-0').value.F, 0, '-0 допустим для беззнаковых');
  rejectsLexical(xsd('unsignedByte'), ['-1']);
});

test('long и unsignedLong: выход — десятичная строка; вход — строка или безопасное целое; диапазон точный, без Number', () => {
  const long = xsd('long');
  const ulong = xsd('unsignedLong');
  assert.equal(long.encode('-9223372036854775808'), '-9223372036854775808');
  assert.equal(long.encode('9223372036854775807'), '9223372036854775807');
  assert.equal(long.encode(9007199254740991), '9007199254740991');
  assert.equal(long.encode(-9007199254740991), '-9007199254740991');
  assert.equal(long.encode(5), '5');
  assert.equal(long.encode('+0005'), '5', 'ведущие нули и + на входе канонизируются');
  assert.equal(long.encode(' 7 '), '7');
  assert.equal(long.encode('-0'), '0');
  assert.equal(long.decode('9007199254740993').value.F, '9007199254740993', 'небезопасное значение не теряет точность');
  assert.equal(long.decode('-9223372036854775808').value.F, '-9223372036854775808');
  assert.equal(long.decode('5').value.F, '5', 'даже малое значение — строка');
  assert.equal(long.decode('00000000000000000000000012').value.F, '12');
  assert.equal(ulong.encode('18446744073709551615'), '18446744073709551615');
  assert.equal(ulong.decode('18446744073709551615').value.F, '18446744073709551615');
  assert.equal(ulong.encode(0), '0');
  rejectsInput(long, ['9223372036854775808', '-9223372036854775809', 9007199254740992, 2 ** 63, '1.5', '', 'abc', '1e2', 1.5, null, true]);
  rejectsInput(ulong, ['18446744073709551616', '-1', -1, 1.5, '12345678901234567890123', 2 ** 64]);
  rejectsLexical(long, ['9223372036854775808', '-9223372036854775809', '1.0', '', '1e2', '123456789012345678901']);
  rejectsLexical(ulong, ['18446744073709551616', '-1']);
});

test('decimal — строка без Number: лексика сохраняется как есть после схлопывания пробелов; числа и экспоненты отклоняются', () => {
  const c = xsd('decimal');
  for (const text of ['1.50', '+.5', '5.', '-0.0', '0', '123456789012345678901234567890.000000000000000000001', '-7']) {
    assert.equal(c.encode(text), text);
    assert.equal(c.decode(text).value.F, text);
  }
  assert.equal(c.encode('  1.5 '), '1.5');
  rejectsInput(c, [1.5, 1, '', '.', '1e5', 'abc', '1,5', '1.2.3', '+', null]);
  rejectsLexical(c, ['', '.', '1e5', 'NaN', '1,5', '--1']);
});

test('dateTime — строка без пересчёта: дробь и пояс сохраняются; календарь и диапазоны проверяются точно', () => {
  const c = xsd('dateTime');
  const good = ['2026-12-04T10:20:30', '2026-12-04T10:20:30.123+03:00', '2026-12-04T10:20:30.1234567Z', '2026-12-04T10:20:30-05:30', '0001-01-01T00:00:00', '9999-12-31T23:59:59.9999999',
    '2024-02-29T00:00:00', '2000-02-29T12:00:00Z', '2026-12-04T24:00:00', '2026-12-04T24:00:00.000', '-0001-12-31T23:59:59', '12345-01-01T00:00:00', '2026-12-04T10:20:30+14:00', '2026-12-04T10:20:30-14:00'];
  for (const text of good) {
    assert.equal(c.encode(text), text, text);
    assert.equal(c.decode(text).value.F, text, text);
  }
  assert.equal(c.encode(' 2026-12-04T10:20:30 '), '2026-12-04T10:20:30');
  const bad = ['2023-02-29T00:00:00', '1900-02-29T00:00:00', '2026-02-30T00:00:00', '2026-04-31T00:00:00', '2026-13-01T00:00:00', '2026-00-10T00:00:00', '2026-12-00T00:00:00', '2026-12-32T00:00:00',
    '2026-12-04T25:00:00', '2026-12-04T24:00:01', '2026-12-04T24:01:00', '2026-12-04T10:60:00', '2026-12-04T10:20:60', '0000-01-01T00:00:00', '00001-01-01T00:00:00', '2026-12-04',
    '2026-12-04T10:20', '2026-12-04 10:20:30', '2026-12-04T10:20:30+15:00', '2026-12-04T10:20:30+14:01', '2026-12-04T10:20:30+03:60', '2026-12-04T10:20:30+3:00', '26-12-04T10:20:30', '2026-12-04T10:20:30.', '', 'abc', '2026-12-04T10:20:30z'];
  rejectsInput(c, [...bad, 20261204, null, new Date(0)]);
  rejectsLexical(c, bad.filter((text) => text !== ''));
  rejectsLexical(c, ['']);
});

test('base64Binary: XML-пробелы допустимы и снимаются, выход канонический; пустое значение допустимо; строгая лексика XSD', () => {
  const c = xsd('base64Binary');
  assert.equal(c.encode('QUJDRA=='), 'QUJDRA==');
  assert.equal(c.encode('QUJD  RA=='), 'QUJDRA==', 'внутренние пробелы снимаются на выходе');
  assert.equal(c.encode(' QU\tJD\r\nRA = = '), 'QUJDRA==', 'табуляция, CRLF и пробелы вокруг padding');
  assert.equal(c.encode(''), '');
  for (const lexical of ['QUJDRA==', 'QUJD  RA==', '\n QUJD\n RA==\n']) {
    const { value, lexical: view } = c.decode(lexical) as DecodedBinary;   // `as`: у бинарного значения ровно один лист с `binary`
    assert.equal(value.F, 'QUJDRA==');
    assert.deepEqual([...view[0].binary], [0x41, 0x42, 0x43, 0x44], 'бинарное представление в LexicalView — байты ABCD');
  }
  assert.equal(c.decode('').value.F, '');
  assert.deepEqual([...(c.decode('') as DecodedBinary).lexical[0].binary], []);
  assert.equal(c.encode('QQ=='), 'QQ==');
  assert.equal(c.encode('QUI='), 'QUI=');
  assert.equal(c.encode('QUJD'), 'QUJD');
  const bad = ['QUJDRA=', 'QUJDRA', 'QUJDRB==', 'QUJ=RA==', 'QUJDRA===', '!!!!', 'QUJ', 'Q', '=', 'QQ=A', 'QR==', 'QUJE=', 'QU-D', 'QU_D'];
  rejectsInput(c, [...bad, 5, null, [65, 66], new Uint8Array(2)]);
  rejectsLexical(c, bad);
});

test('guid (Microsoft): регистр сохраняется, форма строгая, пробелы не снимаются; перечисление — ровно объявленные значения', () => {
  const g = codec(q('guid', MS));
  const upper = '0A1B2C3D-0000-4000-8000-ABCDEF012345';
  assert.equal(g.encode(upper), upper);
  assert.equal(g.decode(upper).value.F, upper);
  rejectsInput(g, ['', ' 00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-00000000000', '{00000000-0000-4000-8000-000000000001}', '0000000000004000800000000000000001', 'g0000000-0000-4000-8000-000000000001', null, 1]);
  rejectsLexical(g, ['', ' 00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000001 ', 'zz']);
  const e = codec(q('XmlTypeCode'));
  assert.equal(e.encode('None'), 'None');
  assert.equal(e.decode('Document').value.F, 'Document');
  rejectsInput(e, ['none', 'NONE', '', 'Missing', 0, null]);
  rejectsLexical(e, ['none', ' None', 'Missing', '']);
});

test('boolean: true/false/1/0 с XML-пробелами на выходе; на входе только boolean', () => {
  const c = xsd('boolean');
  assert.equal(c.encode(true), 'true');
  assert.equal(c.encode(false), 'false');
  for (const [lexical, value] of [['true', true], ['false', false], ['1', true], ['0', false], [' true\n', true]] as const) assert.equal(c.decode(lexical).value.F, value, lexical);
  rejectsInput(c, ['true', 1, 0, null, 'false']);
  rejectsLexical(c, ['TRUE', 'yes', '2', '', 'True']);
});

test('string: пустая строка допустима, любые XML-символы сохраняются, не-XML символы на входе отклоняются; CR/CRLF и U+2028/2029 — точно', () => {
  const c = xsd('string');
  assert.equal(c.encode(''), '');
  assert.equal(c.decode('').value.F, '');
  const text = 'Привет, мир 😀 \u2028 \u2029 \u0085 & < > " \' \r\n \r \n \t';
  assert.equal(c.encode(text), text);
  for (const bad of ['\u0000', '\u0001', '\u000b', '\ud800', '\udc00', '\ufffe', '\uffff', 'a\u0008b']) assert.throws(() => c.encode(bad), isInvalidInput, JSON.stringify(bad));
  rejectsInput(c, [5, true, null, [], {}, undefined]);
  assert.equal(c.decode('x&#13;&#10;y&#13;z').value.F, 'x\r\ny\rz', '&#13; сохраняется');
  assert.equal(c.decode('x\r\ny\rz').value.F, 'x\ny\nz', 'буквальные CR/CRLF нормализуются разборщиком');
  assert.equal(c.decode('\u2028\u2029').value.F, '\u2028\u2029');
  assert.equal(c.decode('<![CDATA[<&]]>').value.F, '<&');
});

test('LexicalView: у каждого листа путь относительно значения, исходная лексика до XSD-преобразований и источник text', () => {
  const table = compileTypes(WSDL_TYPES);
  const record = table.bind({ kind: 'record', name: q('R'), base: null, fields: [
    { name: q('Id'), type: q('guid', MS), min: 1, max: 1, nillable: false },
    { name: q('Count'), type: q('int', XS), min: 1, max: 1, nillable: false },
    { name: q('Tags'), type: q('string', XS), min: 0, max: 'unbounded', nillable: true },
  ] });
  const node = parseXml(bytes(`<R xmlns="${NS}" xmlns:i="http://www.w3.org/2001/XMLSchema-instance"><Id>00000000-0000-4000-8000-000000000001</Id><Count> +0012 </Count><Tags>a</Tags><Tags i:nil="true"/><Tags>b&amp;c</Tags></R>`), { maxDepth: 8, maxNodes: 100 });
  const { value, lexical } = decodeRecord(record, node);
  assert.deepEqual(value, { Id: '00000000-0000-4000-8000-000000000001', Count: 12, Tags: ['a', null, 'b&c'] });
  assert.deepEqual(lexical.map((entry) => [entry.path, entry.source, entry.lexical]), [
    [['Id'], 'text', '00000000-0000-4000-8000-000000000001'], [['Count'], 'text', ' +0012 '], [['Tags', 0], 'text', 'a'], [['Tags', 2], 'text', 'b&c'],
  ]);
  assert.ok(Object.isFrozen(lexical) && lexical.every((entry) => Object.isFrozen(entry)));
});

test('год XSD 1.0 по записанному числу — без потолка на число цифр, 0000 отвергается, високосность отрицательных лет без сдвига; без Number для всего года', () => {
  const c = xsd('dateTime');
  const time = 'T00:00:00';
  for (const good of ['-0004-02-29', '0004-02-29', '2000-02-29', '1600-02-29', '-0400-02-29', '12345678901234567890-01-01', '1234567890123456789012-02-28', '12345678901234567892-02-29', '10000-02-28', '-10000-12-31']) {
    assert.equal(c.encode(good + time), good + time, good);
    assert.equal(c.decode(good + time).value.F, good + time, good);
  }
  for (const bad of ['-0001-02-29', '0001-02-29', '1900-02-29', '-0100-02-29', '2023-02-29', '0000-01-01', '-0000-01-01', '00000-01-01', '012345-01-01', '12345678901234567890-02-30', '12345678901234567891-02-29', '1234567890123456789013-02-29']) {
    assert.throws(() => c.encode(bad + time), isInvalidInput, bad);
    assert.throws(() => c.decode(bad + time), isInvalidResponse, bad);
  }
  assert.equal(c.encode(`${'1'.repeat(5000)}2-01-01${time}`).length, 5000 + 1 + 6 + 9, 'очень длинный год проходит (бюджет — только бюджет входа)');
});
test('xs:date — те же правила года, календаря и пояса (§13.16); XML whitespace на входе схлопывается, на выходе — каноническая форма', () => {
  const c = xsd('date');
  const good = ['2026-12-04', '2026-12-04Z', '2026-12-04+03:00', '2026-12-04-14:00', '0001-01-01', '9999-12-31', '2024-02-29', '2000-02-29', '-0004-02-29', '0004-02-29', '-0400-02-29', '12345678901234567892-02-29', '1234567890123456789012-02-28', '10000-01-01', '-10000-12-31'];
  for (const text of good) {
    assert.equal(c.encode(text), text, text);
    assert.equal(c.decode(text).value.F, text, text);
  }
  assert.equal(c.encode(' \t2026-12-04Z\n'), '2026-12-04Z', 'XML whitespace на входе схлопывается');
  assert.equal(c.decode('\n 2026-12-04 ').value.F, '2026-12-04', 'на выходе — каноническая форма');
  const bad = ['-0001-02-29', '0001-02-29', '1900-02-29', '-0100-02-29', '2023-02-29', '0000-01-01', '-0000-01-01', '00000-01-01', '012345-01-01', '2026-13-01', '2026-00-10', '2026-12-00', '2026-12-32', '2026-04-31', '2026-02-30',
    '2026-12-04+15:00', '2026-12-04+14:01', '2026-12-04+03:60', '2026-12-04+3:00', '2026-12-04T00:00:00', '2026-12', '26-12-04', '2026-1-4', '2026/12/04', '2026-12-04z', 'abc', '', '12345678901234567891-02-29'];
  for (const text of bad) {
    assert.throws(() => c.encode(text), isInvalidInput, text);
    assert.throws(() => c.decode(text), isInvalidResponse, text);
  }
  rejectsInput(c, [20261204, null, true, new Date(0), {}]);
});
