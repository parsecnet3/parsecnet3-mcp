// Кодек типов: xs:anyType — формы {type,lexical}, {lexical}, дерево; nil только на nillable позициях (решение 14), единая политика xsi-атрибутов и известных типов для обеих форм и направлений,
// QName типа без пространства, порядок смешанного содержимого, LexicalView (binary и effectiveType на любой глубине, исходная лексика xsi:type).
import assert from 'node:assert/strict';
import test from 'node:test';
import type { FieldDecl, LexicalEntry, LimitInfo, QName, RecordType, ResolvedField, WireNode } from '../contracts/kernel.d.mts';
import { KernelError } from '../src/kernel/errors.ts';
import { compileTypes, decodeRecord, encodeFields } from '../src/kernel/types.ts';
import { parseXml } from '../src/kernel/xml.ts';
import { WSDL_TYPES } from '../src/kernel/wsdl-types.ts';
import type { SinkLimits } from '../src/kernel/types-sink.ts';
import { bytes, MS, NS, q, XS, XSI } from './fixtures/kernel-xsd/wsdl-declarations.ts';

/** Значение anyType в формах, которые читают проверки файла (дерево, `{type,lexical}`, `{lexical}`); какая форма — зависит от сценария. */
type Tree = { name: { uri: string; local: string }; type: string; lexical: string; text: string; attributes: { name: { uri: string; local: string }; value: string }[]; children: [Tree, ...Tree[]] };
interface Decoded { value: { V: Tree; N: Tree | null; Items: [Tree | null, Tree | null, Tree | null, Tree] }; lexical: readonly LexicalEntry[] }
type Attr = { name: QName; value: string };
type LimitError = KernelError & { limit: LimitInfo };
const any = (local: string, extra: Partial<FieldDecl> = {}) => ({ name: q(local), type: q('anyType', XS), min: 0, max: 1, nillable: false, ...extra });
const table = compileTypes(WSDL_TYPES);
const holder = table.bind({ kind: 'record', name: q('Holder'), base: null, fields: [any('V'), any('N', { nillable: true }), any('Items', { type: q('ArrayOfAnyType') })] });
// `as`: значения нарочно произвольные (в том числе вне JSON и без `field`), чтобы проверить отказы кодека; `[0]` — единственный узел записи
const encodeV = (value: unknown, limits?: SinkLimits) => encodeFields(holder, [{ field: holder.fields[0], value }] as ResolvedField[], limits)[0] as WireNode;
const encodeN = (value: unknown) => encodeFields(holder, [{ field: holder.fields[1], value }] as ResolvedField[])[0] as WireNode;
const decode = (inner: string) => decodeRecord(holder, parseXml(bytes(`<Holder xmlns="${NS}" xmlns:i="${XSI}" xmlns:xs="${XS}" xmlns:u="urn:u">${inner}</Holder>`), { maxDepth: 64, maxNodes: 100000 })) as Decoded;   // `as`: форму значений anyType (дерево, {type,lexical}, {lexical}, null) задаёт сценарий
const decodeV = (inner: string) => decode(inner).value.V;
const invalid = (error: unknown): error is KernelError => error instanceof KernelError && error.code === 'invalid_arguments' && error.phase === 'validate' && error.outcome === 'not_sent';
const badResponse = (error: unknown): error is KernelError => error instanceof KernelError && error.code === 'xml_invalid';
const U = (local: string, uri = 'urn:u') => ({ uri, local });
const fname = { uri: NS, local: 'V' };
const NIL = { name: { uri: XSI, local: 'nil' }, value: 'true' };
const GUID = 'aabbccdd-0e0f-4a0b-8c0d-0e0f0a0b0c0d';

test('anyType: ArrayOfString сохраняет позиции nil и отличает их от пустых строк', () => {
  const array = (children: string) => decodeV(`<V i:type="ArrayOfString">${children}</V>`);
  const string = (text: string) => ({ name: q('string'), attributes: [], text });
  assert.deepEqual(array('').lexical, '');
  assert.deepEqual(array('<string/>').children, [string('')]);
  assert.deepEqual(array('<string i:nil="true"/>').children, [null]);
  assert.deepEqual(array('<string i:nil="1"/><string i:nil="false">x</string><string/><string i:nil="true"/>').children,
    [null, string('x'), string(''), null]);
  for (const bad of [
    '<V i:type="ArrayOfUnsignedInt"><unsignedInt i:nil="true"/></V>',
    '<V i:type="ArrayOfString"><u:string i:nil="true"/></V>',
    '<V i:type="ArrayOfString"><string i:nil="true">x</string></V>',
    '<V i:type="ArrayOfString"><string i:nil="true" i:type="u:Unknown"/></V>',
    '<V i:type="ArrayOfString"><string i:nil="true" i:type="xs:int"/></V>',
  ]) assert.throws(() => decodeV(bad), badResponse, bad);
  const parsed = decode('<V i:type="ArrayOfString"><string i:nil="true" i:type="xs:string" unit="synthetic"/></V>');
  assert.ok(parsed.lexical.some(({ lexical }) => lexical === 'synthetic'), 'атрибут nil-элемента остаётся доступен проверке безопасности');
});

test('anyType: явный наследник xs:string допустим на nil-позиции ArrayOfString', () => {
  const parsed = decode(`<V xmlns:ms="${MS}" i:type="ArrayOfString"><string/><string i:nil="true" i:type="ms:guid"/><string i:nil="1" i:type="XmlTypeCode"/></V>`);
  assert.deepEqual(parsed.value.V.children, [{ name: q('string'), attributes: [], text: '' }, null, null]);
  assert.ok(parsed.lexical.some(({ lexical, qname }) => lexical === 'ms:guid' && qname?.uri === MS && qname?.local === 'guid'));
});

test('anyType: ArrayOfString принимает встроенных наследников normalizedString, token и language', () => {
  const tree = decodeV('<V i:type="ArrayOfString"><string i:type="xs:normalizedString">text</string><string i:nil="false" i:type="xs:token">ok</string><string i:type="xs:language">ru</string></V>');
  assert.deepEqual(tree.children.map(({ text }) => text), ['text', 'ok', 'ru']);
});

test('ArrayOfString.string: лексика явных language, token, normalizedString и NCName проверяется', () => {
  const value = (type: string, text: string) => decodeV(`<V i:type="ArrayOfString"><string i:type="xs:${type}">${text}</string></V>`).children[0].text;
  for (const [type, good, bad] of ([
    ['language', ['en', 'en-US', ' en '], ['123', ' 123 ', 'en-', 'en-123456789']],
    ['token', ['ok', 'a b', ' a  b ', '', 'a&#9;b'], []],
    ['normalizedString', ['a  b', 'a&#13;b', 'a&#10;b', 'a&#9;b'], []],
    ['Name', ['a:b', 'Журнал'], ['7name', 'a b']],
    ['NMTOKEN', ['7:a', '-name'], ['', 'a b']],
    ['NCName', ['Журнал-7'], ['a:b', '7name']],
    ['ID', ['entry-7'], ['a:b']],
    ['IDREF', ['entry-7'], ['a:b']],
    ['ENTITY', ['entry-7'], ['a:b']],
  ] as [string, string[], string[]][])) {
    for (const text of good) {
      const original = text.replace(/&#(9|10|13);/g, (_, code) => String.fromCharCode(Number(code)));
      assert.equal(value(type, text), original, `${type}: ${text}`);
    }
    for (const text of bad) assert.throws(() => value(type, text), badResponse, `${type}: ${text}`);
  }
});

test('xs:hexBinary: исходная лексика сохраняется, в LexicalView попадают точные байты, лексика проверяется после collapse', () => {
  const parsed = decode('<V i:type="xs:hexBinary">&#9;0AfF&#13;</V>');
  assert.deepEqual(parsed.value.V, { type: 'xs:hexBinary', lexical: '\t0AfF\r' });
  const entry = parsed.lexical.find(({ source }) => source === 'text') as LexicalEntry;   // `as`: запись с текстом в просмотре есть
  assert.equal(entry.normalized, '0AfF');
  assert.deepEqual([...entry.binary as Uint8Array], [10, 255]);   // `as`: у известного бинарного типа байты есть
  assert.deepEqual(decodeV('<V i:type="xs:hexBinary"> </V>'), { type: 'xs:hexBinary', lexical: ' ' });
  for (const text of [' a ', '0g', '00 ff', '00&#9;ff']) {
    assert.throws(() => decode(`<V i:type="xs:hexBinary">${text}</V>`), badResponse);
  }
});

test('whiteSpace: LexicalView сохраняет исходную строку и отдельно хранит replace или collapse для проверки отражений', () => {
  const parsed = decode('<V i:type="ArrayOfString"><string i:type="xs:string"> a&#9; b </string><string i:type="xs:normalizedString"> a&#9; b </string><string i:type="xs:token"> a&#9; b </string></V>');
  const entries = parsed.lexical.filter(({ source }) => source === 'text');
  assert.deepEqual(entries.map(({ lexical, normalized }) => [lexical, normalized]),
    [[' a\t b ', undefined], [' a\t b ', ' a  b '], [' a\t b ', 'a b']]);
});

test('объявленный и явный тип PHOTO дают одинаковые три байта без подмены дерева', () => {
  const type = q('base64Binary', XS);
  for (const explicit of [false, true]) {
    const parsed = decode(`<V i:type="PersonWithPhoto"><PHOTO${explicit ? ' i:type="xs:base64Binary"' : ''}>A Q I D</PHOTO></V>`);
    const { children } = parsed.value.V;
    assert.deepEqual(children, [{ name: q('PHOTO'), attributes: explicit ? [{ name: q('type', XSI), value: 'xs:base64Binary' }] : [], text: 'A Q I D' }]);
    const leaf = parsed.lexical.find(({ lexical }) => lexical === 'A Q I D') as LexicalEntry;   // `as`: запись с этим текстом в просмотре есть
    assert.deepEqual([leaf.effectiveType, leaf.normalized, leaf.binary && [...leaf.binary]], [type, undefined, [1, 2, 3]]);
  }
  assert.throws(() => decodeV('<V i:type="PersonWithPhoto"><PHOTO>?</PHOTO></V>'), badResponse);
});

test('anyType: явный простой тип без правила отклоняется', () => {
  assert.throws(() => decodeV('<V i:type="xs:duration">not-a-duration</V>'), badResponse);
  assert.throws(() => decodeV('<V i:type="u:Unknown">text</V>'), badResponse);
  assert.throws(() => encodeV({ type: 'xs:duration', lexical: 'not-a-duration' }), invalid);
});

test('ExtraFieldValue.VALUE: ArrayOfUnsignedInt принимает unsignedByte и unsignedShort, диапазон unsignedByte сохраняется', () => {
  const extra = table.bind(WSDL_TYPES.find(({ name }) => name.local === 'ExtraFieldValue') as RecordType);   // `as`: описание ExtraFieldValue в таблице WSDL есть
  const value = (type: string, text: string) => decodeRecord(extra, parseXml(bytes(`<ExtraFieldValue xmlns="${NS}" xmlns:i="${XSI}" xmlns:xs="${XS}"><TEMPLATE_ID>aabbccdd-0e0f-4a0b-8c0d-0e0f0a0b0c0d</TEMPLATE_ID><VALUE i:type="ArrayOfUnsignedInt"><unsignedInt i:type="xs:${type}">${text}</unsignedInt></VALUE></ExtraFieldValue>`), { maxDepth: 8, maxNodes: 25 })).value.VALUE as Tree;   // `as`: значение anyType — дерево
  assert.equal(value('unsignedByte', '7').children[0].text, '7');
  assert.equal(value('unsignedShort', '256').children[0].text, '256');
  assert.equal(value('unsignedShort', '65535').children[0].text, '65535');
  assert.equal(value('unsignedShort', ' 65535 ').children[0].text, ' 65535 ');
  assert.throws(() => value('unsignedShort', '65536'), badResponse);
  assert.throws(() => value('unsignedShort', ' 65536 '), badResponse);
  assert.throws(() => value('unsignedByte', '300'), badResponse);
  assert.throws(() => value('unsignedShort', 'not-an-integer'), badResponse);
  assert.throws(() => value('unsignedLong', '7'), badResponse);
});

test('anyType: явный несовместимый или неизвестный xsi:type недопустим у ArrayOfString и с nil=false', () => {
  const stringArray = (child: string) => decodeV(`<V i:type="ArrayOfString">${child}</V>`);
  for (const child of ['<string i:nil="false" i:type="xs:int">7</string>', '<string i:nil="0" i:type="u:Unknown">x</string>',
    '<string i:type="xs:int">7</string>']) assert.throws(() => stringArray(child), badResponse, child);
  const guid = 'aabbccdd-0e0f-4a0b-8c0d-0e0f0a0b0c0d';
  const explicitGuid = (text: string) => stringArray(`<string xmlns:ms="${MS}" i:nil="false" i:type="ms:guid">${text}</string>`);
  assert.equal(explicitGuid(guid).children[0].text, guid);
  assert.throws(() => explicitGuid('not-a-guid'), badResponse);
});

test('кодирование простых форм: {lexical}, {type,lexical}; пустая лексика — пустой элемент; неизвестный явный тип отклоняется', () => {
  assert.deepEqual(encodeV({ lexical: 'a&<' }), { name: fname, attrs: [], content: ['a&<'] });
  assert.deepEqual(encodeV({ lexical: '' }), { name: fname, attrs: [], content: [] });
  assert.deepEqual(encodeV({ type: 'xs:int', lexical: '5' }), { name: fname, attrs: [{ name: { uri: XSI, local: 'type' }, value: { uri: XS, local: 'int' } }], content: ['5'] });
  assert.deepEqual((encodeV({ type: `{${MS}}guid`, lexical: GUID }).attrs[0] as WireNode['attrs'][number]).value, { uri: MS, local: 'guid' });   // `as`: у формы {type,lexical} атрибут xsi:type есть
  assert.throws(() => encodeV({ type: '{}custom', lexical: 'v' }), invalid);
  assert.deepEqual(encodeV({ type: 'xs:base64Binary', lexical: 'QUJD  RA==' }).content, ['QUJD  RA=='], 'известный тип: лексика проверяется, но не канонизируется');
});

test('nil — только на nillable позиции; JSON null и {nil:true} у не-nillable anyType (ObjectResult.Value, ExtraFieldValue.VALUE, SetPersonExtraFieldValue.value) — invalid_arguments', () => {
  assert.throws(() => encodeV(null), (error) => invalid(error) && error.reason === 'omit_field');
  assert.throws(() => encodeV({ nil: true }), (error) => invalid(error) && error.reason === undefined);
  assert.deepEqual(encodeN(null), { name: { uri: NS, local: 'N' }, attrs: [NIL], content: [] });
  assert.deepEqual(encodeN({ nil: true }), { name: { uri: NS, local: 'N' }, attrs: [NIL], content: [] }, '{nil:true} равносильно null на nillable позиции');
  for (const bad of [{ nil: false }, { nil: true, lexical: 'x' }, { nil: 'true' }]) assert.throws(() => encodeN(bad), invalid, JSON.stringify(bad));
  const nilTree = (extra: Record<string, unknown> = {}, attributes: Attr[] = [{ name: { uri: XSI, local: 'nil' }, value: 'true' }]) => ({ name: { uri: NS, local: 'N' }, attributes, ...extra });
  assert.deepEqual(encodeN(nilTree()).attrs, [NIL], 'атрибут xsi:nil корня дерева на nillable позиции — то же состояние');
  assert.deepEqual(encodeN(nilTree({}, [{ name: { uri: XSI, local: 'nil' }, value: '1' }])).attrs, [NIL]);
  for (const bad of [nilTree({ text: 'x' }), nilTree({ children: [{ name: U('c') }] }), nilTree({}, [{ name: { uri: XSI, local: 'nil' }, value: 'maybe' }])]) assert.throws(() => encodeN(bad), invalid, JSON.stringify(bad));
  // симметрия с чтением — на nillable корне false/0 выпускают обычное содержимое, true/1 — пустой элемент с проверенным типом и обычными атрибутами
  const nilAttr = (value: string) => ({ name: { uri: XSI, local: 'nil' }, value });
  assert.deepEqual(encodeN(nilTree({ text: 'x' }, [nilAttr('false')])), { name: { uri: NS, local: 'N' }, attrs: [], content: ['x'] }, 'false: обычное значение, атрибут не выпускается');
  assert.deepEqual(encodeN(nilTree({ text: 'x' }, [nilAttr('0'), { name: { uri: '', local: 'a' }, value: '1' }])), { name: { uri: NS, local: 'N' }, attrs: [{ name: { uri: '', local: 'a' }, value: '1' }], content: ['x'] });
  assert.deepEqual(encodeN(nilTree({}, [nilAttr('false')])).content, []);
  const typed = (type: string, extra: Attr[] = []) => nilTree({}, [nilAttr('1'), { name: { uri: XSI, local: 'type' }, value: type }, ...extra]);
  assert.deepEqual(encodeN(typed('xs:base64Binary')), { name: { uri: NS, local: 'N' }, attrs: [NIL, { name: { uri: XSI, local: 'type' }, value: { uri: XS, local: 'base64Binary' } }], content: [] }, 'true/1 с проверенным явным типом — тип не отбрасывается');
  assert.deepEqual((encodeN(typed(`{${NS}}Person`)).attrs[1] as WireNode['attrs'][number]).value, { uri: NS, local: 'Person' }, 'тип WSDL из таблицы');
  assert.deepEqual(encodeN(typed('xs:int', [{ name: { uri: '', local: 'unit' }, value: 'kg' }])).attrs.map((attr) => attr.name.local), ['nil', 'type', 'unit'], 'обычные атрибуты сохраняются');
  for (const bad of [typed('xs:Unknown'), typed(`{${NS}}Missing`), typed('{urn:nowhere}T'), nilTree({ text: 'x' }, [nilAttr('true'), { name: { uri: XSI, local: 'type' }, value: 'xs:string' }])]) assert.throws(() => encodeN(bad), invalid, JSON.stringify(bad));
  for (const flag of ['true', 'false', '1', '0']) assert.throws(() => encodeV({ name: fname, attributes: [nilAttr(flag)] }), invalid, `не-nillable: ${flag}`);  assert.throws(() => encodeV({ name: fname, attributes: [{ name: { uri: XSI, local: 'nil' }, value: 'true' }] }), invalid, 'не-nillable поле: nil-атрибут корня дерева');
  assert.throws(() => encodeV({ name: fname, attributes: [{ name: { uri: XSI, local: 'nil' }, value: 'false' }], text: 'x' }), invalid);
});

test('единая политика — запрет schemaLocation, булев nil, запрет содержимого при nil; явный xsi:type проверяется в обоих направлениях', () => {
  const root = (attributes: Attr[], extra: Record<string, unknown> = {}) => ({ name: fname, attributes, ...extra });
  const a = (uri: string, local: string, value: string) => ({ name: { uri, local }, value });
  for (const local of ['schemaLocation', 'noNamespaceSchemaLocation']) {
    assert.throws(() => encodeV(root([a(XSI, local, 'http://127.0.0.1/x.xsd')])), invalid, `корень ${local}`);
    assert.throws(() => encodeV(root([], { children: [{ name: U('c'), attributes: [a(XSI, local, 'x')] }] })), invalid, `вложенный ${local}`);
  }
  assert.throws(() => encodeV(root([a(XSI, 'type', 'xs:int')], { text: 'abc' })), invalid, 'xs:int со строкой abc (дерево)');
  assert.throws(() => encodeV(root([a(XSI, 'type', 'xs:int')], { children: [{ name: U('c') }] })), invalid, 'известный тип с дочерними элементами');
  assert.throws(() => encodeV(root([], { children: [{ name: U('c'), attributes: [a(XSI, 'type', 'xs:boolean')], text: 'perhaps' }] })), invalid, 'вложенный элемент: boolean');
  assert.throws(() => encodeV({ type: 'xs:int', lexical: 'abc' }), invalid, 'форма {type,lexical}');
  assert.throws(() => encodeV(root([], { children: [{ name: U('c'), attributes: [a(XSI, 'nil', 'true')], text: 'x' }] })), invalid, 'вложенный nil с содержимым');
  assert.doesNotThrow(() => encodeV(root([a(XSI, 'type', 'xs:int')], { text: '5' })));
  assert.throws(() => encodeV(root([a(XSI, 'type', '{urn:u}custom')], { children: [{ name: U('c') }] })), invalid, 'неизвестный явный тип');
  assert.throws(() => encodeV(root([], { children: [{ name: U('c'), attributes: [a(XSI, 'nil', 'true')] }] })), invalid, 'дерево не может устанавливать nil у потомка — позиция не объявлена nillable (пустота не доказывает nillable)');
  assert.throws(() => encodeV(root([], { children: [{ name: U('c'), attributes: [a(XSI, 'nil', 'false')] }] })), invalid, 'и xsi:nil=false у потомка');
  // симметрия на чтении
  for (const local of ['schemaLocation', 'noNamespaceSchemaLocation']) {
    assert.throws(() => decodeV(`<V i:${local}="http://127.0.0.1/x.xsd">t</V>`), badResponse, `корень ${local}`);
    assert.throws(() => decodeV(`<V><c i:${local}="x"/></V>`), badResponse, `вложенный ${local}`);
  }
  assert.throws(() => decodeV('<V i:type="xs:int">abc</V>'), badResponse, 'xs:int со строкой abc читается так же отклонённым');
  assert.throws(() => decodeV('<V i:type="xs:int"><c/></V>'), badResponse);
  assert.throws(() => decodeV('<V><c i:type="xs:boolean">perhaps</c></V>'), badResponse);
  assert.throws(() => decodeV('<V><c i:nil="true">x</c></V>'), badResponse);
  assert.throws(() => decodeV('<V><c i:nil="maybe"/></V>'), badResponse);
  assert.throws(() => decodeV('<V i:type="u:custom"><c/></V>'), badResponse);
  for (const nested of ['<V><c i:nil="true"/></V>', '<V><c i:nil="false"/></V>', '<V><c i:nil="1" i:type="xs:int"/></V>', '<V><a><c i:nil="true"/></a></V>']) assert.throws(() => decodeV(nested), badResponse, `nil у потомка дерева — xml_invalid: ${nested}`);
});

test('кодирование дерева: имя узла равно имени поля, атрибуты и смешанное содержимое в исходном порядке, xsi:type внутри дерева — QName', () => {
  const value = { name: fname, attributes: [{ name: { uri: '', local: 'id' }, value: '1' }, { name: U('x'), value: '2' }, { name: { uri: XSI, local: 'type' }, value: 'xs:anyType' }],
    children: ['a', { name: U('c'), attributes: [], text: 't' }, 'b', { name: { uri: '', local: 'plain' } }, ''] };
  assert.deepEqual(encodeV(value), { name: fname, attrs: [
    { name: { uri: '', local: 'id' }, value: '1' }, { name: U('x'), value: '2' }, { name: { uri: XSI, local: 'type' }, value: { uri: XS, local: 'anyType' } },
  ], content: ['a', { name: U('c'), attrs: [], content: ['t'] }, 'b', { name: { uri: '', local: 'plain' }, attrs: [], content: [] }] });
  assert.deepEqual(encodeV({ name: fname, text: '' }).content, []);
  assert.deepEqual(encodeV({ name: fname, text: 'x' }).content, ['x']);
  assert.deepEqual(encodeV({ name: fname }).content, []);
  assert.deepEqual(encodeV({ name: fname, children: ['a', 'b'] }).content, ['ab'], 'смежные строки — один текстовый участок');
  const bad = [undefined, 5, 'text', [], { lexical: 5 }, { lexical: 'x', extra: 1 }, { type: 'xs:int' }, { type: 5, lexical: '1' }, { type: 'int', lexical: '1' }, { type: 'x:int', lexical: '1' }, { type: '{urn:x}', lexical: '1' }, { type: 'xs:1bad', lexical: '1' },
    { type: 'xs:int', lexical: '99999999999' }, { type: 'xs:dateTime', lexical: '2026-02-30T00:00:00' }, { lexical: '\u0001' }, {}, { name: 'V' }, Object.create({ lexical: 'x' }),
    { name: U('V') }, { name: { uri: NS, local: 'W' } }, { name: fname, children: [], text: 'x' }, { name: fname, extra: 1 }, { name: fname, attributes: 'x' }, { name: fname, children: 'x' },
    { name: fname, attributes: [{ name: { uri: '', local: 'a' }, value: '1' }, { name: { uri: '', local: 'a' }, value: '2' }] }, { name: fname, attributes: [{ name: { uri: '', local: 'xmlns' }, value: 'u' }] },
    { name: fname, attributes: [{ name: { uri: 'http://www.w3.org/2000/xmlns/', local: 'p' }, value: 'u' }] }, { name: fname, attributes: [{ name: { uri: '', local: 'a' } }] }, { name: fname, attributes: [{ name: { uri: '', local: '1a' }, value: 'x' }] },
    { name: fname, attributes: [{ name: { uri: XSI, local: 'type' }, value: 'plain' }] }, { name: fname, children: [{ name: { uri: '', local: 'a:b' } }] }, { name: fname, children: [5] }, { name: fname, children: [null] },
    { name: fname, text: '\u0000' }, { name: fname, children: [{ name: { uri: '', local: 'x' }, text: 'a\ufffe' }] }];
  for (const item of bad) assert.throws(() => encodeV(item), invalid, JSON.stringify(item));
});

test('пределы исходящего anyType: узлы (элементы, атрибуты, текст) и глубина учитываются до создания узла; глубокое JSON-дерево не исчерпывает стек', () => {
  const limits = (maxNodes: number, maxDepth = 64) => ({ maxDepth, maxNodes, baseDepth: 0 });
  const tree = { name: fname, attributes: [{ name: { uri: '', local: 'a' }, value: '1' }], children: [{ name: U('c'), text: 'x' }, { name: U('d'), text: 'y' }] };
  // V(1) + атрибут(1) + c(1) + текст(1) + d(1) + текст(1) = 6
  assert.doesNotThrow(() => encodeV(tree, limits(6)));
  assert.throws(() => encodeV(tree, limits(5)), (error: LimitError) => error.code === 'xml_nodes_limit' && error.phase === 'validate' && error.outcome === 'not_sent' && error.limit.name === 'xml-max-nodes' && error.limit.max === 5 && error.limit.atLeast === true);
  const wide = { name: fname, children: Array.from({ length: 200000 }, () => ({ name: U('c') })) };
  const started = performance.now();
  assert.throws(() => encodeV(wide, limits(1000)), (error: LimitError) => error.code === 'xml_nodes_limit');
  assert.ok(performance.now() - started < 3000);
  const nest = (depth: number) => { let value: { name: QName; children?: unknown[] } = { name: U('n') }; for (let i = 1; i < depth; i += 1) value = { name: U('n'), children: [value] }; return { ...value, name: fname }; };
  assert.doesNotThrow(() => encodeV(nest(10), limits(1000, 10)));
  assert.throws(() => encodeV(nest(11), limits(1000, 10)), (error: LimitError) => error.code === 'xml_depth_limit' && error.limit.max === 10);
  assert.throws(() => encodeV(nest(5), { maxDepth: 6, maxNodes: 100, baseDepth: 3 }), (error: LimitError) => error.code === 'xml_depth_limit', 'baseDepth вычитается из предела');
  assert.throws(() => encodeV(nest(200000), limits(1000000)), (error: LimitError) => error.code === 'xml_depth_limit', 'очень глубокое дерево — отказ без рекурсии до дна');
});

test('декодирование простых форм: {type,lexical}, {lexical}; nillable-поле при xsi:nil — null; не-nillable, xsi:nil="false" и nil с содержимым — xml_invalid', () => {
  assert.deepEqual(decodeV('<V i:type="xs:int">5</V>'), { type: 'xs:int', lexical: '5' });
  assert.deepEqual(decodeV(`<V xmlns:m="${MS}" i:type="m:guid">${GUID}</V>`), { type: `{${MS}}guid`, lexical: GUID }, 'не-XSD тип — {uri}local');
  assert.deepEqual(decodeV('<V>текст &amp; Ё</V>'), { lexical: 'текст & Ё' });
  assert.deepEqual(decodeV('<V/>'), { lexical: '' });
  assert.deepEqual(decodeV('<V i:type="xs:string"/>'), { type: 'xs:string', lexical: '' });
  assert.equal(decode('<N i:nil="true"/>').value.N, null, 'nillable поле: nil — null');
  assert.equal(decode('<N i:nil="1"/>').value.N, null);
  assert.deepEqual(decode('<N>x</N>').value.N, { lexical: 'x' });
  for (const bad of ['<V i:nil="true"/>', '<V i:nil="1"/>', '<V i:nil="false"/>', '<V i:nil="true">x</V>', '<V i:nil="perhaps"/>', '<V i:type="nope:int">5</V>']) assert.throws(() => decodeV(bad), badResponse, bad);
  for (const bad of ['<N i:nil="true">x</N>', '<N i:nil="true"><c/></N>', '<N i:nil="true" i:type="nope:int"/>', '<N i:nil="true" i:schemaLocation="x"/>']) assert.throws(() => decode(bad), badResponse, bad);
  assert.equal(decode('<N i:nil="true" i:type="xs:int"/>').value.N, null, 'явный xsi:type разрешим — затем null');
  assert.deepEqual(decode('<N i:nil="false"/>').value.N, { lexical: '' }, 'nillable при false — обычное значение (раньше ошибочно xml_invalid)');
  assert.deepEqual(decode('<N i:nil="0">x</N>').value.N, { lexical: 'x' });
  assert.deepEqual(decode('<N i:nil="false" i:type="xs:int">5</N>').value.N, { type: 'xs:int', lexical: '5' });
  assert.deepEqual(decode('<N i:nil="false" a="1">t</N>').value.N, { name: { uri: NS, local: 'N' }, attributes: [{ name: { uri: '', local: 'a' }, value: '1' }], text: 't' }, 'атрибут false корня в публичное значение не входит');
  assert.throws(() => decode('<N i:nil="false" i:type="xs:int">abc</N>'), badResponse);
  assert.throws(() => decodeRecord(holder, parseXml(bytes(`<Holder xmlns="${NS}" xmlns:i="${XSI}" i:nil="true"/>`), { maxDepth: 8, maxNodes: 20 })), badResponse, 'корневая обёртка с xsi:nil');
  assert.throws(() => decodeRecord(holder, parseXml(bytes(`<Holder xmlns="${NS}" xmlns:i="${XSI}" i:nil="false"/>`), { maxDepth: 8, maxNodes: 20 })), badResponse, 'присутствие xsi:nil у корневой обёртки (false тоже) — xml_invalid');
  assert.throws(() => decodeRecord(holder, parseXml(bytes(`<Holder xmlns="${NS}" xmlns:i="${XSI}" i:nil="maybe"/>`), { maxDepth: 8, maxNodes: 20 })), badResponse);
});

test('декодирование дерева: порядок смешанного содержимого сохраняется; текст — `text`, элементы — `children`; тип WSDL — {uri}local', () => {
  const tree = decodeV('<V a="1" u:b="2">x<u:c k="v">t</u:c>y<d/>z</V>');
  assert.deepEqual(tree, {
    name: { uri: NS, local: 'V' },
    attributes: [{ name: { uri: '', local: 'a' }, value: '1' }, { name: U('b'), value: '2' }],
    children: ['x', { name: U('c'), attributes: [{ name: { uri: '', local: 'k' }, value: 'v' }], text: 't' }, 'y', { name: { uri: NS, local: 'd' }, attributes: [], text: '' }, 'z'],
  });
  assert.deepEqual(decodeV('<V a="1">t</V>'), { name: { uri: NS, local: 'V' }, attributes: [{ name: { uri: '', local: 'a' }, value: '1' }], text: 't' });
  assert.deepEqual(decodeV('<V i:type="ArrayOfString"><string/></V>').attributes, [{ name: { uri: XSI, local: 'type' }, value: `{${NS}}ArrayOfString` }]);
  assert.throws(() => decodeV('<V i:type="xs:string"><x/></V>'), badResponse, 'известный простой тип с дочерними элементами');
  assert.throws(() => decodeV('<V><c xmlns="" i:type="foo"><leaf xmlns=""/></c></V>'), badResponse, 'необъявленный тип без пространства');
});

test('массив anyType: элементы nillable — null, остальные — формы; порядок смешанного содержимого сохраняется при записи назад', () => {
  const items = decode('<Items><anyType i:nil="true"/><anyType>t</anyType><anyType i:type="xs:int">1</anyType><anyType><x a="1">y</x></anyType></Items>').value.Items;
  assert.deepEqual(items.slice(0, 3), [null, { lexical: 't' }, { type: 'xs:int', lexical: '1' }]);
  assert.equal(items[3].children[0].name.local, 'x');
  const tree = decodeV('<V a="1" u:b="2">x<u:c k="v">t</u:c>y<d/>z</V>');
  const wire = encodeV(tree);
  assert.deepEqual(wire.content.map((item) => (typeof item === 'string' ? item : item.name.local)), ['x', 'c', 'y', 'd', 'z']);
  assert.deepEqual(wire.attrs.map((attr) => [attr.name.uri, attr.name.local, attr.value]), [['', 'a', '1'], ['urn:u', 'b', '2']]);
  assert.throws(() => decode('<Items><anyType i:nil="true">x</anyType></Items>'), badResponse);
});

test('LexicalView — имена элементов и атрибутов как QName, значения атрибутов, текст, имя типа: исходная лексика отдельно от QName; binary и effectiveType известного бинарного типа во всех формах и на любой глубине', () => {
  const view = decode(`<V a="sec1" u:b="2" xmlns:m="${MS}">x<u:c i:type="m:guid">${GUID}</u:c></V>`).lexical;
  const find = (source: string, lexical: string) => view.find((entry) => entry.source === source && entry.lexical === lexical) as LexicalEntry;   // `as`: искомая запись в просмотре есть (иначе TypeError, как и раньше)
  assert.deepEqual(find('element-name', 'V').path, ['V', 'name']);
  assert.deepEqual(find('element-name', 'c').qname, U('c'));
  assert.deepEqual(find('attribute-name', 'b').qname, U('b'));
  assert.equal(find('attribute', 'sec1').path.join('/'), 'V/attributes/0/value');
  assert.equal(find('text', 'x').path.join('/'), 'V/children/0');
  const typeName = view.find((entry) => entry.source === 'type-name') as LexicalEntry;   // `as`: запись типа в просмотре есть
  assert.deepEqual([typeName.lexical, typeName.qname, typeName.effectiveType], ['m:guid', U('guid', MS), U('guid', MS)], 'исходная лексика xsi:type, а не раскрытый QName');
  const XB = { uri: XS, local: 'base64Binary' };
  const bytesOf = (entry: LexicalEntry) => [...entry.binary as Uint8Array];   // `as`: у известного бинарного типа байты есть
  const typed = decode('<V i:type="x:base64Binary" xmlns:x="' + XS + '">QUJD  RA==</V>').lexical;
  const typedType = typed.find((entry) => entry.source === 'type-name') as LexicalEntry;   // `as`: запись типа в просмотре есть
  assert.deepEqual([typedType.lexical, typedType.qname], ['x:base64Binary', XB], 'другой префикс: лексика отдельно от QName');
  assert.deepEqual(bytesOf(typed.find((entry) => entry.source === 'text') as LexicalEntry), [0x41, 0x42, 0x43, 0x44]);
  assert.deepEqual((typed.find((entry) => entry.source === 'text') as LexicalEntry).effectiveType, XB);
  const nested = decode('<V><a><b i:type="xs:base64Binary">QUJD  RA==</b><e i:type="xs:base64Binary"/></a></V>').lexical.filter((entry) => entry.source === 'text');
  assert.deepEqual(nested.map((entry) => [entry.path.join('/'), [...entry.binary as Uint8Array], (entry.effectiveType as QName).local]), [['V/children/0/children/0/text', [0x41, 0x42, 0x43, 0x44], 'base64Binary'], ['V/children/0/children/1/text', [], 'base64Binary']], 'вложенный элемент дерева и пустое значение');
  const withAttr = decode('<V k="1"><b i:type="xs:base64Binary">QUJD</b></V>').lexical.filter((entry) => entry.source === 'text');
  assert.deepEqual([...(withAttr[0] as LexicalEntry).binary as Uint8Array], [0x41, 0x42, 0x43]);
  assert.equal((decode('<V i:type="xs:string">QUJD</V>').lexical.find((entry) => entry.source === 'text') as LexicalEntry).binary, undefined, 'байты — только у известного бинарного типа');
  assert.equal(decode('<N i:nil="true"/>').lexical.length, 0);
  assert.deepEqual(decode('<V>plain</V>').lexical.map((entry) => [entry.path, entry.source, entry.lexical]), [[['V', 'lexical'], 'text', 'plain']]);
  assert.equal(decode('<V i:type="xs:base64Binary">QUJD</V>').value.V.type, 'xs:base64Binary', 'публичное значение не переписывается');
});
test('LexicalView — принятый xsi:nil=true с явным xsi:type сохраняет исходную лексику и QName (значение — null), без фиктивного binary; пустой НЕ-nil base64Binary даёт пустые байты', () => {
  const nil = decode(`<N i:nil="true" i:type="x:base64Binary" xmlns:x="${XS}"/>`);
  assert.equal(nil.value.N, null);
  assert.deepEqual(nil.lexical.map((entry) => [entry.path, entry.source, entry.lexical, entry.qname, entry.binary]), [[['N', 'attributes', 0, 'name'], 'attribute-name', 'type', { uri: XSI, local: 'type' }, undefined], [['N', 'attributes', 0, 'value'], 'type-name', 'x:base64Binary', { uri: XS, local: 'base64Binary' }, undefined]]);
  assert.deepEqual(decode('<N i:nil="1"/>').lexical, [], 'без xsi:type служебной лексики нет');
  const empty = decode('<V i:type="xs:base64Binary"/>').lexical.filter((entry) => entry.source === 'text');
  assert.deepEqual(empty.map((entry) => [entry.lexical, [...entry.binary as Uint8Array]]), [['', []]], 'пустой не-nil base64Binary — пустой массив байтов');
  const nested = decode('<V><b i:type="xs:base64Binary"/></V>').lexical.filter((entry) => entry.source === 'text');
  assert.deepEqual(nested.map((entry) => [...entry.binary as Uint8Array]), [[]]);
});
test('известный xsi:type xs:date в anyType проверяется на общей проверке года и календаря в обоих направлениях', () => {
  assert.deepEqual(encodeV({ type: 'xs:date', lexical: '2026-12-04Z' }).content, ['2026-12-04Z']);
  assert.deepEqual(encodeV({ type: 'xs:date', lexical: '-0004-02-29' }).content, ['-0004-02-29']);
  for (const lexical of ['2026-02-30', '-0001-02-29', '0000-01-01', '2026-12-04T00:00:00', '']) assert.throws(() => encodeV({ type: 'xs:date', lexical }), invalid, lexical);
  assert.deepEqual(decodeV('<V i:type="xs:date">2026-12-04</V>'), { type: 'xs:date', lexical: '2026-12-04' });
  for (const lexical of ['2026-02-30', '-0001-02-29', '0000-01-01']) assert.throws(() => decodeV(`<V i:type="xs:date">${lexical}</V>`), badResponse, lexical);
});
test('у nillable anyType при xsi:nil=true явный xsi:type обязан быть подтверждён таблицей — неизвестные xs:* и тип пространства WSDL дают xml_invalid; известные принимаются', () => {
  const nil = (type: string) => decode(`<N i:nil="true" i:type="${type}"/>`).value.N;
  for (const known of ['xs:int', 'xs:string', 'xs:base64Binary', 'xs:dateTime', 'xs:anyType', 'Person', 'PersonWithPhoto', 'XmlTypeCode']) assert.equal(nil(known), null, known);
  assert.equal(decode(`<N i:nil="true" i:type="g:guid" xmlns:g="${MS}"/>`).value.N, null, 'встроенный guid Microsoft');
  for (const unknown of ['xs:Unknown', 'xs:duration', 'Missing', 'person', 'u:Other', 'q:int']) assert.throws(() => nil(unknown), badResponse, unknown);
  assert.throws(() => decode(`<N i:nil="true" i:type="g:Other" xmlns:g="${MS}"/>`), badResponse, 'несуществующий тип пространства Microsoft');
  assert.equal(nil('xs:string'), null);
});

test('у принятого xsi:nil=true в LexicalView остаются имена и значения обычных атрибутов, явный тип записан один раз, текста и binary нет', () => {
  const result = decode(`<N i:nil="1" i:type="x:base64Binary" unit="kg" xmlns:x="${XS}"/>`);
  assert.equal(result.value.N, null);
  assert.deepEqual(result.lexical.map((entry) => [entry.path.join('/'), entry.source, entry.lexical, entry.qname]), [
    ['N/attributes/0/name', 'attribute-name', 'type', { uri: XSI, local: 'type' }],
    ['N/attributes/0/value', 'type-name', 'x:base64Binary', { uri: XS, local: 'base64Binary' }],
    ['N/attributes/1/name', 'attribute-name', 'unit', { uri: '', local: 'unit' }],
    ['N/attributes/1/value', 'attribute', 'kg', undefined],
  ]);
  assert.equal(result.lexical.filter((entry) => entry.source === 'type-name').length, 1, 'явный тип — один раз');
  assert.equal(result.lexical.some((entry) => entry.source === 'text' || entry.binary !== undefined), false);
  const plainNil = decode('<N i:nil="true" unit="kg" k:z="1" xmlns:k="urn:k"/>');
  assert.deepEqual(plainNil.lexical.map((entry) => [entry.source, entry.lexical]), [['attribute-name', 'unit'], ['attribute', 'kg'], ['attribute-name', 'z'], ['attribute', '1']]);
  const items = decode('<Items><anyType i:nil="true" unit="kg"/></Items>');
  assert.equal(items.value.Items[0], null);
  assert.deepEqual(items.lexical.map((entry) => entry.path.join('/')), ['Items/0/attributes/0/name', 'Items/0/attributes/0/value']);
});
