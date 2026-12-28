// Слой XML/SOAP: единый счётчик фактически выпускаемого XML исходящего запроса (узлы, глубина, байты) и цикл XML → JSON → SOAP → XML для служебных пространств имён.
// Критерий: на минимальных пределах кодировщик принимает запрос, и тот же документ принимает parseXml с теми же числами; на единицу меньше отказывают оба; `limit.max` — настроенный предел.
import assert from 'node:assert/strict';
import test from 'node:test';
import type { Binding, Json, JsonObject, LimitInfo, QName, ResolvedField, SoapBudget, SoapVersion, XmlBudget, XmlNode } from '../contracts/kernel.d.mts';
import { KernelError } from '../src/kernel/errors.ts';
import { decodeSoap, encodeSoap } from '../src/kernel/soap.ts';
import { compileTypes, decodeRecord } from '../src/kernel/types.ts';
import { parseXml } from '../src/kernel/xml.ts';
import { WSDL_TYPES } from '../src/kernel/wsdl-types.ts';
import { bytes, MS, NS, q, wrapperDecl, XS, XSI } from './fixtures/kernel-xsd/wsdl-declarations.ts';
import { declaresNamespace } from './helpers/xml-namespaces.ts';

type Limited = KernelError & { limit: LimitInfo };
type XmlAttrLike = { name: QName; value: string };
/** Дерево `anyType` в той форме, как его читают проверки (поля есть там, где вход — дерево). */
type TreeNode = JsonObject & { name: QName; attributes: [XmlAttrLike, ...XmlAttrLike[]]; children: [TreeNode, ...TreeNode[]] };
type Shape = { name: QName; attributes?: readonly XmlAttrLike[]; children?: readonly (string | Shape)[]; text?: string };

const GUID = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const table = compileTypes([...WSDL_TYPES,
  { kind: 'simple', name: q('Custom', ''), base: q('string', XS), enumeration: ['x'] },
  { kind: 'record', name: q('foo', ''), base: null, fields: [] },
]);
const XML_NS = 'http://www.w3.org/XML/1998/namespace';
const BIG: XmlBudget = { maxDepth: 128, maxNodes: 500000 };
const binding = (version: SoapVersion, method: string): Binding => ({ version, action: `${NS}/${method}`, requestQName: q(method), responseQName: q(`${method}Response`) });
const budget = (xml: XmlBudget, maxRequestBytes = 1 << 24): SoapBudget => ({ maxRequestBytes, maxResponseBytes: 1 << 24, xml });
const fieldsOf = (method: string, input: JsonObject) => { const record = table.bind(wrapperDecl(method)); return record.fields.filter((field) => Object.hasOwn(input, field.name.local)).map((field) => ({ field, value: input[field.name.local] as Json })); };
const smallest = (accept: (n: number) => boolean, max = 4000) => { for (let n = 1; n <= max; n += 1) if (accept(n)) return n; return -1; };
const works = (fn: () => unknown) => { try { fn(); return true; } catch (error) { if (error instanceof KernelError) return false; throw error; } };
const doc = (version: SoapVersion, method: string, fields: readonly ResolvedField[], xml: XmlBudget = BIG) => encodeSoap(binding(version, method), fields, budget(xml)).body;
const U = (local: string, uri = 'urn:u') => ({ uri, local });
const NIL_PARAMS = { ParentEventID: null, StartDate: null, EndDate: null, StartTime0: null, EndTime0: null, StartTime1: null, EndTime1: null, EventsWithoutUser: null, MaxResultSize: null, UseLocalTime: false };
const tree = { name: U('value', NS), attributes: [{ name: { uri: '', local: 'id' }, value: 'a"&\n\t\r' }, { name: U('x'), value: '2' }, { name: U('lang', XML_NS), value: 'ru' }, { name: U('type', XSI), value: 'xs:anyType' }],
  children: ['t&', 'u<', { name: U('c'), attributes: [{ name: U('type', XSI), value: 'xs:int' }], text: '5' }, { name: U('plain', ''), children: ['p'] }, { name: U('e', XML_NS), text: 'xml-ns' }, 'tail'] };

const SHAPES: [string, string, JsonObject][] = [
  ['пустой метод', 'GetDomains', {}],
  ['скаляры и производный тип', 'CreatePerson', { sessionID: GUID(1), person: { $type: 'PersonWithPhoto', ID: GUID(2), ORG_ID: GUID(3), FIRST_NAME: 'a&<>"\r\n\u2028', PHOTO: 'AQID' } }],
  ['nil, массивы и пустой контейнер', 'OpenEventHistorySession', { sessionID: GUID(1), parameters: { ...NIL_PARAMS, IDs: [], Operators: [GUID(4), GUID(5)] } }],
  ['anyType: типизированное значение с новым пространством', 'SetPersonExtraFieldValue', { personEditSessionID: GUID(1), templateID: GUID(2), value: { type: `{${MS}}guid`, lexical: GUID(3) } }],
  ['anyType: дерево с пространствами, xml:, смежным текстом и xsi:type', 'SetPersonExtraFieldValue', { personEditSessionID: GUID(1), templateID: GUID(2), value: tree }],
];

test('счётчик: узлы и глубина — минимальные пределы кодировщика и parseXml совпадают для обеих версий; на единицу меньше отказывают оба; limit.max — настроенный', () => {
  for (const [label, method, input] of SHAPES) {
    for (const version of ['1.1', '1.2'] as const) {
      const fields = fieldsOf(method, input);
      const body = doc(version, method, fields);
      const nodes = smallest((n: number) => works(() => doc(version, method, fields, { maxDepth: 128, maxNodes: n })));
      const depth = smallest((n: number) => works(() => doc(version, method, fields, { maxDepth: n, maxNodes: 500000 })), 128);
      assert.ok(nodes > 0 && depth > 0, `${label} ${version}`);
      assert.equal(smallest((n: number) => works(() => parseXml(body, { maxDepth: 128, maxNodes: n }))), nodes, `${label} ${version}: узлы — тот же счёт, что у parseXml`);
      assert.equal(smallest((n: number) => works(() => parseXml(body, { maxDepth: n, maxNodes: 500000 })), 128), depth, `${label} ${version}: глубина — тот же счёт, что у parseXml`);
      if (nodes > 1) assert.throws(() => doc(version, method, fields, { maxDepth: 128, maxNodes: nodes - 1 }), (error: Limited) => error.code === 'xml_nodes_limit' && error.phase === 'validate' && error.outcome === 'not_sent' && error.limit.max === nodes - 1 && error.limit.actual > nodes - 1 && error.limit.atLeast === true, label);
      if (depth > 1) assert.throws(() => doc(version, method, fields, { maxDepth: depth - 1, maxNodes: 500000 }), (error: Limited) => error.code === 'xml_depth_limit' && error.limit.max === depth - 1 && error.limit.actual > depth - 1, label);
      assert.doesNotThrow(() => parseXml(doc(version, method, fields, { maxDepth: depth, maxNodes: nodes }), { maxDepth: depth, maxNodes: nodes }), `${label} ${version}: граница принимается`);
    }
  }
});

test('счётчик: пустой метод — 5 узлов (Envelope, xmlns:s, Body, метод, xmlns) и глубина 3; пределы 1 не проходят; литеральный счёт обычной записи', () => {
  const empty = fieldsOf('GetDomains', {});
  assert.equal(smallest((n: number) => works(() => doc('1.1', 'GetDomains', empty, { maxDepth: 128, maxNodes: n }))), 5);
  assert.equal(smallest((n: number) => works(() => doc('1.1', 'GetDomains', empty, { maxDepth: n, maxNodes: 1000 })), 20), 3);
  assert.throws(() => doc('1.1', 'GetDomains', empty, { maxDepth: 1, maxNodes: 1000 }), (error: Limited) => error.code === 'xml_depth_limit' && error.limit.max === 1);
  assert.throws(() => doc('1.1', 'GetDomains', empty, { maxDepth: 64, maxNodes: 1 }), (error: Limited) => error.code === 'xml_nodes_limit' && error.limit.max === 1);
  // обычная запись без anyType: Envelope, xmlns:s, Body, метод, xmlns (5) + sessionID (элемент и текст) + person (элемент) + ID и ORG_ID (по два) = 12
  const person = fieldsOf('CreatePerson', { sessionID: GUID(1), person: { ID: GUID(2), ORG_ID: GUID(3) } });
  assert.equal(smallest((n: number) => works(() => doc('1.1', 'CreatePerson', person, { maxDepth: 128, maxNodes: n }))), 12);
  assert.equal(smallest((n: number) => works(() => doc('1.1', 'CreatePerson', person, { maxDepth: n, maxNodes: 1000 })), 20), 5, 'Envelope, Body, метод, person, ID');
});

test('счётчик: байты — минимальный предел равен длине документа, на единицу меньше отказывает с настроенным max; граница принимается', () => {
  for (const [label, method, input] of SHAPES) {
    const fields = fieldsOf(method, input);
    const length = doc('1.2', method, fields).length;
    assert.doesNotThrow(() => encodeSoap(binding('1.2', method), fields, budget(BIG, length)), label);
    assert.throws(() => encodeSoap(binding('1.2', method), fields, budget(BIG, length - 1)), (error: Limited) => error.code === 'soap_request_limit' && error.limit.max === length - 1 && error.limit.actual >= length && error.limit.name === 'max-soap-request', label);
  }
});

test('счётчик: предел байтов срабатывает ДО материализации экранированной строки и значений атрибутов — подсчёт останавливается у предела, а не после 6-кратного разворота', () => {
  const MAX = 1 << 20;
  const started = performance.now();
  const hugeText = fieldsOf('CreatePerson', { sessionID: GUID(1), person: { ID: GUID(2), ORG_ID: GUID(3), FIRST_NAME: '<'.repeat(6 * 1024 * 1024) } });
  assert.throws(() => encodeSoap(binding('1.1', 'CreatePerson'), hugeText, budget(BIG, MAX)), (error: Limited) => error.code === 'soap_request_limit' && error.limit.max === MAX && error.limit.actual > MAX && error.limit.actual < MAX + 64, 'экранированный текст: счёт остановлен у предела (6 МиБ «<» дали бы 24 МиБ)');
  const attribute = (count: number) => fieldsOf('SetPersonExtraFieldValue', { personEditSessionID: GUID(1), templateID: GUID(2), value: { name: U('value', NS), attributes: [{ name: { uri: '', local: 'a' }, value: '"'.repeat(count) }] } });
  assert.throws(() => encodeSoap(binding('1.1', 'SetPersonExtraFieldValue'), attribute(6 * 1024 * 1024), budget(BIG, MAX)), (error: Limited) => error.code === 'soap_request_limit' && error.limit.actual < MAX + 64, 'значение атрибута');
  const uriField = fieldsOf('SetPersonExtraFieldValue', { personEditSessionID: GUID(1), templateID: GUID(2), value: { name: U('value', NS), children: [{ name: U('c', `urn:${'&'.repeat(6 * 1024 * 1024)}`) }] } });
  assert.throws(() => encodeSoap(binding('1.1', 'SetPersonExtraFieldValue'), uriField, budget(BIG, MAX)), (error: Limited) => error.code === 'soap_request_limit' && error.limit.actual < MAX + 64, 'URI объявления xmlns');
  assert.ok(performance.now() - started < 5000);
  const exact = fieldsOf('CreatePerson', { sessionID: GUID(1), person: { ID: GUID(2), ORG_ID: GUID(3), FIRST_NAME: '&'.repeat(1000) } });
  const length = doc('1.1', 'CreatePerson', exact).length;
  assert.equal(encodeSoap(binding('1.1', 'CreatePerson'), exact, budget(BIG, length)).body.length, length);
});

// ───── цикл XML → JSON → SOAP → XML ─────
const valueField = (value: Json) => fieldsOf('SetPersonExtraFieldValue', { personEditSessionID: GUID(1), templateID: GUID(2), value });
const request = table.bind(wrapperDecl('SetPersonExtraFieldValue'));
function cycle(value: Json, version: SoapVersion = '1.1') {
  const sent = encodeSoap(binding(version, 'SetPersonExtraFieldValue'), valueField(value), budget(BIG));
  const method = decodeSoap({ ...binding(version, 'SetPersonExtraFieldValue'), responseQName: q('SetPersonExtraFieldValue') }, { status: 200, contentType: sent.contentType.split(';')[0] as string, body: sent.body }, BIG) as XmlNode;   // `as`: у `split` всегда есть первый элемент; ответ на свой же запрос — тело метода, не Fault
  return { text: Buffer.from(sent.body).toString('utf8'), decoded: decodeRecord(request, method).value.value as TreeNode };   // `as`: форма значения зависит от входа цикла
}

/** Ожидаемая форма дерева после разбора: смежные строки склеены, содержимое из одних строк — `text`, атрибуты по умолчанию пусты. */
function normalized(node: Shape): Shape {
  const items: (string | Shape)[] = [];
  for (const item of node.children ?? [node.text ?? '']) {
    if (typeof item === 'string' && typeof items.at(-1) === 'string') items[items.length - 1] += item;
    else items.push(typeof item === 'string' ? item : normalized(item));
  }
  const base = { name: node.name, attributes: node.attributes ?? [] };
  return items.every((item) => typeof item === 'string') ? { ...base, text: items.join('') } : { ...base, children: items };
}

test('цикл, служебные пространства — xml: пишется префиксом xml без объявления, документ принимает parseXml и возвращает то же дерево; xmlns как пространство отвергается', () => {
  for (const version of ['1.1', '1.2'] as const) {
    const { text, decoded } = cycle(tree, version);
    assert.ok(text.includes('<xml:e>xml-ns</xml:e>'), 'элемент в пространстве xml — префикс xml:');
    assert.ok(text.includes('xml:lang="ru"') && !text.includes('xmlns:xml') && !declaresNamespace(text, XML_NS) && text.split(XML_NS).length === 1, 'пространство xml не объявляется и URI не встречается в тексте вовсе');
    assert.deepEqual(decoded, normalized(tree));
  }
  const reserved = { uri: 'http://www.w3.org/2000/xmlns/', local: 'x' };
  const rejected = (value: Json) => assert.throws(() => cycle(value), (error: KernelError) => error.code === 'invalid_arguments' && error.outcome === 'not_sent', JSON.stringify(value).slice(0, 80));
  rejected({ name: U('value', NS), children: [{ name: reserved }] });
  rejected({ name: reserved });
  rejected({ name: U('value', NS), attributes: [{ name: reserved, value: '1' }] });
  rejected({ name: U('value', NS), attributes: [{ name: { uri: '', local: 'xmlns' }, value: 'u' }] });
  rejected({ name: U('value', NS), attributes: [{ name: U('type', XSI), value: '{http://www.w3.org/2000/xmlns/}t' }] });
  assert.doesNotThrow(() => cycle({ name: U('value', NS), children: [{ name: { uri: '', local: 'xmlns' } }] }), 'элемент с именем xmlns в пустом пространстве — обычный элемент');
});

test('цикл, QName типа без пространства — {uri:"",local} читается как есть и записывается обратно: без префикса при пустой области по умолчанию, иначе default сбрасывается (xmlns="") и имя элемента получает префикс', () => {
  const inner = { name: U('plain', ''), attributes: [{ name: U('type', XSI), value: '{}foo' }], children: [{ name: U('leaf', ''), text: 'v' }] };
  const { text, decoded } = cycle({ name: U('value', NS), children: [inner] });
  assert.ok(text.includes('<plain xmlns="" xmlns:i="') && text.includes('i:type="foo"'), 'xmlns="" и тип без префикса');
  assert.deepEqual(decoded.children[0].attributes, [{ name: U('type', XSI), value: '{}foo' }], 'читается как {uri:"",local}');
  // Значение, прочитанное на квалифицированном поле при пустом default namespace, записывается обратно: default сбрасывается, пространство поля — префикс имени элемента
  const read = (inner: string) => decodeRecord(request, parseXml(bytes(`<m:SetPersonExtraFieldValue xmlns:m="${NS}" xmlns:i="${XSI}"><m:personEditSessionID>${GUID(1)}</m:personEditSessionID><m:templateID>${GUID(2)}</m:templateID>${inner}</m:SetPersonExtraFieldValue>`), BIG)).value.value as TreeNode;   // `as`: значение `anyType`, прочитанное как дерево
  for (const [xml, expected] of [['<m:value i:type="Custom">x</m:value>', { type: '{}Custom', lexical: 'x' }]] satisfies [string, Json][]) assert.deepEqual(read(xml), expected);
  const tree = read('<m:value i:type="Custom" a="1">x</m:value>');
  assert.deepEqual(tree.attributes.map((attr) => attr.value), ['{}Custom', '1'], 'прочитано как {}Custom');
  for (const version of ['1.1', '1.2'] as const) {
    for (const value of [{ type: '{}Custom', lexical: 'x' }, tree]) {
      const first = cycle(value, version);
      assert.ok(first.text.includes('<p1:value xmlns="" xmlns:p1="' + NS + '"') || first.text.includes('<p1:value xmlns="" xmlns:i='), `${version}: default сброшен, имя поля с префиксом: ${first.text.slice(first.text.indexOf('<p1:value'), first.text.indexOf('<p1:value') + 80)}`);
      assert.ok(first.text.includes('i:type="Custom"'), 'тип без пространства — без префикса');
      assert.deepEqual(first.decoded, value, `${version}: сохраняются оба раскрытых имени (имя поля и тип без пространства)`);
      assert.equal(cycle(first.decoded, version).text, first.text, 'повторная запись — те же байты');
    }
  }
  const mixed = cycle({ name: U('value', NS), attributes: [{ name: U('type', XSI), value: '{}foo' }], children: [{ name: U('c'), text: 'x' }, { name: U('d', ''), text: 'y' }] });
  assert.deepEqual(mixed.decoded.children.map((child) => child.name), [U('c'), U('d', '')], 'потомки сохраняют свои пространства после сброса default');
  assert.deepEqual(mixed.decoded.attributes[0].value, '{}foo');
});

test('цикл XML → JSON → SOAP → XML — типизированные формы и дерево возвращают то же значение; байты повторной записи совпадают', () => {
  for (const value of [{ lexical: 'x&<' }, { type: 'xs:int', lexical: '5' }, { type: `{${MS}}guid`, lexical: GUID(3) }, { type: 'xs:base64Binary', lexical: 'QUJD  RA==' }, tree]) {
    const first = cycle(value);
    const second = cycle(first.decoded);
    assert.deepEqual(second.decoded, first.decoded);
    assert.equal(second.text, first.text, 'повторная запись даёт те же байты');
  }
  assert.deepEqual(cycle({ type: 'xs:int', lexical: '5' }).decoded, { type: 'xs:int', lexical: '5' });
  assert.deepEqual(cycle({ type: `{${MS}}guid`, lexical: GUID(3) }).decoded, { type: `{${MS}}guid`, lexical: GUID(3) });
});
test('счётчик: огромные имена элементов и атрибутов (локальная часть) отвергаются по длине до построения тега', () => {
  const MAX = 1 << 20;
  const element = fieldsOf('SetPersonExtraFieldValue', { personEditSessionID: GUID(1), templateID: GUID(2), value: { name: U('value', NS), children: [{ name: U('a'.repeat(6 * 1024 * 1024)) }] } });
  assert.throws(() => encodeSoap(binding('1.1', 'SetPersonExtraFieldValue'), element, budget(BIG, MAX)), (error: Limited) => error.code === 'soap_request_limit' && error.limit.max === MAX && error.limit.actual > MAX);
  const attribute = fieldsOf('SetPersonExtraFieldValue', { personEditSessionID: GUID(1), templateID: GUID(2), value: { name: U('value', NS), attributes: [{ name: { uri: '', local: 'a'.repeat(6 * 1024 * 1024) }, value: 'v' }] } });
  assert.throws(() => encodeSoap(binding('1.1', 'SetPersonExtraFieldValue'), attribute, budget(BIG, MAX)), (error: KernelError) => error.code === 'soap_request_limit');
});
