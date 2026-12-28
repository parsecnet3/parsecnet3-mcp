// Слой SOAP: SOAP 1.1/1.2 (src/kernel/soap.ts) — точные байты запросов, заголовки, пределы запроса и anyType, разбор ответов: Fault по структуре и MIME, HTTP 4xx/5xx,
// обязательные заголовки, чужая версия, CDATA, запрещённые DTD. Ожидаемый XML строится независимым построителем test/helpers/expected-xml.ts или литералами.
import assert from 'node:assert/strict';
import test from 'node:test';
import type { Binding, HttpReply, Json, LimitInfo, Request, ResolvedField, SoapFault, SoapVersion, XmlBudget, XmlNode } from '../contracts/kernel.d.mts';
import { KernelError } from '../src/kernel/errors.ts';
import { decodeSoap, encodeSoap } from '../src/kernel/soap.ts';
import { compileTypes, decodeRecord } from '../src/kernel/types.ts';
import { WSDL_TYPES } from '../src/kernel/wsdl-types.ts';
import { envelope, ENVELOPE_NS, fault, request as expectedRequest, response as expectedResponse } from './helpers/expected-xml.ts';
import { bytes, MS, NS, q, wrapperDecl, XS, XSI } from './fixtures/kernel-xsd/wsdl-declarations.ts';

type LimitedError = KernelError & { readonly limit: LimitInfo };
type TreeNode = { name: { uri: string; local: string }; children?: TreeNode[] };

const GUID = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const table = compileTypes(WSDL_TYPES);
const BUDGET = { maxRequestBytes: 1 << 20, maxResponseBytes: 1 << 23, xml: { maxDepth: 64, maxNodes: 100000 } };
const XML_BUDGET = { maxDepth: 64, maxNodes: 100000 };
const binding = (version: SoapVersion, method = 'GetHolidays') => ({ version, action: `${NS}/${method}`, requestQName: q(method), responseQName: q(`${method}Response`) });
const MIME = { '1.1': 'text/xml; charset=utf-8', '1.2': 'application/soap+xml; charset=utf-8' };
// `as XmlNode` / `as SoapFault` у результата `decodeSoap` ниже: тип результата — объединение тела и Fault, сценарий знает, какая из ветвей получена.
const reply = (text: string | Uint8Array, version: SoapVersion = '1.1', status = 200, contentType: string | null = MIME[version]): HttpReply => ({ status, contentType, body: typeof text === 'string' ? bytes(text) : text });
// `as Json` в `fieldsOf`: сценарии нарочно передают и `undefined` (пропуск поля), и деревья `anyType` — проверяется кодирование, а не форма входа.
const fieldsOf = (method: string, input: Readonly<Record<string, unknown>>) => { const record = table.bind(wrapperDecl(method)); return record.fields.filter((field) => Object.hasOwn(input, field.name.local)).map((field) => ({ field, value: input[field.name.local] as Json })); };
const code = (expected: string) => (error: unknown) => error instanceof KernelError && error.code === expected && error.phase === 'method' && error.closeState === 'not_attempted';
const bodyText = (request: Request) => Buffer.from(request.body).toString('utf8');

test('SOAP 1.1 и 1.2: ExtraFieldValue.VALUE принимает unsignedByte/unsignedShort в ArrayOfUnsignedInt, неверный диапазон отклоняется', () => {
  const method = 'GetPersonExtraFieldValues';
  const wrapper = table.bind(wrapperDecl(`${method}Response`));
  for (const version of ['1.1', '1.2'] as const) {
    const read = (type: string, text: string) => {
      const contents = `<${method}Result><ExtraFieldValue><TEMPLATE_ID>${GUID(1)}</TEMPLATE_ID><VALUE xmlns:i="${XSI}" xmlns:xs="${XS}" i:type="ArrayOfUnsignedInt"><unsignedInt i:type="xs:${type}">${text}</unsignedInt></VALUE></ExtraFieldValue></${method}Result>`;
      const node = decodeSoap(binding(version, method), reply(expectedResponse({ version, method, contents }), version), XML_BUDGET) as XmlNode;
      return (decodeRecord(wrapper, node).value[`${method}Result`] as readonly [{ readonly VALUE: { readonly children: readonly [{ readonly text: string }] } }])[0].VALUE.children[0].text;
    };
    assert.equal(read('unsignedByte', '7'), '7', version);
    assert.equal(read('unsignedShort', ' 65535 '), ' 65535 ', version);
    assert.throws(() => read('unsignedShort', ' 65536 '), code('xml_invalid'), version);
    assert.throws(() => read('unsignedByte', '300'), code('xml_invalid'), version);
  }
});

test('encodeSoap: точные байты — экранирование, CRLF и Unicode, nil, пустая строка, пропуск; обе версии конверта', () => {
  const text = 'a&b<c>"d\' \r\n e\u2028f\u2029g Ё😀';
  const fields = fieldsOf('CreatePerson', { personEditSessionID: undefined, sessionID: GUID(1), person: { ID: GUID(2), ORG_ID: GUID(3), FIRST_NAME: text, LAST_NAME: '' } });
  for (const version of ['1.1', '1.2'] as const) {
    const expected = expectedRequest({ version, method: 'CreatePerson', fields: [['sessionID', GUID(1)], ['person', [['ID', GUID(2)], ['FIRST_NAME', text], ['LAST_NAME', ''], ['ORG_ID', GUID(3)]]]] });
    assert.equal(Buffer.compare(Buffer.from(encodeSoap(binding(version, 'CreatePerson'), fields, BUDGET).body), Buffer.from(expected, 'utf8')), 0, version);
  }
  assert.ok(bodyText(encodeSoap(binding('1.1', 'CreatePerson'), fields, BUDGET)).includes('a&amp;b&lt;c&gt;"d\' &#13;\n e\u2028f\u2029g'), 'CR — ссылка, LF и U+2028/2029 — как есть');
  const empty = encodeSoap(binding('1.1', 'GetDomains'), [], BUDGET);
  assert.equal(bodyText(empty), expectedRequest({ version: '1.1', method: 'GetDomains' }));
  assert.ok(empty.body instanceof Uint8Array && Object.isFrozen(empty));
});

test('encodeSoap: производный тип — xsi:type в пространстве по умолчанию; anyType — типизированное значение, nil, дерево с чужими пространствами и атрибутами', () => {
  const derived = fieldsOf('CreatePerson', { sessionID: GUID(1), person: { $type: 'PersonWithPhoto', ID: GUID(2), ORG_ID: GUID(3), PHOTO: 'AQID' } });
  assert.equal(bodyText(encodeSoap(binding('1.1', 'CreatePerson'), derived, BUDGET)),
    `<?xml version="1.0" encoding="utf-8"?><s:Envelope xmlns:s="${ENVELOPE_NS['1.1']}"><s:Body><CreatePerson xmlns="${NS}"><sessionID>${GUID(1)}</sessionID><person xmlns:i="${XSI}" i:type="PersonWithPhoto"><ID>${GUID(2)}</ID><ORG_ID>${GUID(3)}</ORG_ID><PHOTO>AQID</PHOTO></person></CreatePerson></s:Body></s:Envelope>`);
  const wrap = (value: unknown) => bodyText(encodeSoap(binding('1.2', 'SetPersonExtraFieldValue'), fieldsOf('SetPersonExtraFieldValue', { personEditSessionID: GUID(1), templateID: GUID(2), value }), BUDGET));
  const pre = `<?xml version="1.0" encoding="utf-8"?><s:Envelope xmlns:s="${ENVELOPE_NS['1.2']}"><s:Body><SetPersonExtraFieldValue xmlns="${NS}"><personEditSessionID>${GUID(1)}</personEditSessionID><templateID>${GUID(2)}</templateID>`;
  const post = '</SetPersonExtraFieldValue></s:Body></s:Envelope>';
  assert.throws(() => wrap({ nil: true }), (error: KernelError) => error.code === 'invalid_arguments' && error.outcome === 'not_sent', '{nil:true} на не-nillable поле (поле value в запросе SetPersonExtraFieldValue) — invalid_arguments');
  assert.equal(wrap({ type: 'xs:int', lexical: '5' }), `${pre}<value xmlns:i="${XSI}" xmlns:xs="${XS}" i:type="xs:int">5</value>${post}`);
  assert.equal(wrap({ lexical: 'x' }), `${pre}<value>x</value>${post}`);
  const tree = { name: { uri: NS, local: 'value' }, attributes: [{ name: { uri: '', local: 'id' }, value: 'a"&\n' }, { name: { uri: 'urn:u', local: 'x' }, value: '2' }],
    children: ['t', { name: { uri: 'urn:u', local: 'c' }, text: 'v' }, { name: { uri: '', local: 'plain' } }, { name: { uri: 'urn:u', local: 'd' }, children: [{ name: { uri: 'urn:u', local: 'e' } }] }] };
  assert.equal(wrap(tree), `${pre}<value xmlns:p1="urn:u" id="a&quot;&amp;&#10;" p1:x="2">t<c xmlns="urn:u">v</c><plain xmlns=""/><d xmlns="urn:u"><e/></d></value>${post}`);
  assert.equal(wrap({ type: `{${MS}}guid`, lexical: GUID(3) }), `${pre}<value xmlns:i="${XSI}" xmlns:p1="${MS}" i:type="p1:guid">${GUID(3)}</value>${post}`);
});

test('encodeSoap: предел размера запроса — soap_request_limit по мере сборки; граница ровно по пределу проходит', () => {
  const fields = fieldsOf('CreatePerson', { sessionID: GUID(1), person: { ID: GUID(2), ORG_ID: GUID(3), FIRST_NAME: 'я'.repeat(500) } });
  const size = encodeSoap(binding('1.1', 'CreatePerson'), fields, BUDGET).body.length;
  assert.doesNotThrow(() => encodeSoap(binding('1.1', 'CreatePerson'), fields, { ...BUDGET, maxRequestBytes: size }));
  assert.throws(() => encodeSoap(binding('1.1', 'CreatePerson'), fields, { ...BUDGET, maxRequestBytes: size - 1 }), (error: LimitedError) => error instanceof KernelError && error.code === 'soap_request_limit' && error.phase === 'validate'
    && error.outcome === 'not_sent' && error.limit.name === 'max-soap-request' && error.limit.max === size - 1 && error.limit.actual > size - 1 && error.limit.atLeast === true);
  const huge = fieldsOf('CreatePerson', { sessionID: GUID(1), person: { ID: GUID(2), ORG_ID: GUID(3), FIRST_NAME: 'x'.repeat(5 * 1024 * 1024) } });
  assert.throws(() => encodeSoap(binding('1.1', 'CreatePerson'), huge, { ...BUDGET, maxRequestBytes: 1024 }), (error: KernelError) => error.code === 'soap_request_limit');
});

test('encodeSoap: SoapBudget.xml проверяет исходящий anyType до накопления — глубина считается от Envelope, узлы включают конверт', () => {
  const nest = (depth: number) => { let value: TreeNode = { name: { uri: 'urn:u', local: 'n' } }; for (let i = 1; i < depth; i += 1) value = { name: { uri: 'urn:u', local: 'n' }, children: [value] }; return { ...value, name: { uri: NS, local: 'value' } }; };
  const call = (value: unknown, xml: XmlBudget) => encodeSoap(binding('1.1', 'SetPersonExtraFieldValue'), fieldsOf('SetPersonExtraFieldValue', { personEditSessionID: GUID(1), templateID: GUID(2), value }), { ...BUDGET, xml });
  // Envelope(1) Body(2) метод(3) value(4) + два вложенных = 6
  assert.doesNotThrow(() => call(nest(3), { maxDepth: 6, maxNodes: 1000 }));
  assert.throws(() => call(nest(4), { maxDepth: 6, maxNodes: 1000 }), (error: LimitedError) => error.code === 'xml_depth_limit' && error.limit.max === 6 && error.outcome === 'not_sent');
  assert.throws(() => call(nest(100000), { maxDepth: 64, maxNodes: 1000000 }), (error: KernelError) => error.code === 'xml_depth_limit');
  // узлы: Envelope, xmlns:s, Body, метод, xmlns = 5; два скалярных поля — по элементу и тексту = 4; value(1) + 3 вложенных элемента + xmlns="urn:u" на первом из них = 14
  assert.doesNotThrow(() => call(nest(4), { maxDepth: 64, maxNodes: 14 }));
  assert.throws(() => call(nest(4), { maxDepth: 64, maxNodes: 13 }), (error: LimitedError) => error.code === 'xml_nodes_limit' && error.limit.name === 'xml-max-nodes' && error.limit.max === 13 && error.limit.actual === 14);
});

test('encodeSoap: привязка и вход проверяются как программные ошибки — версия, действие (инъекция заголовка), несоответствие запросу, не-массив', () => {
  const fields = fieldsOf('GetHolidays', { sessionID: GUID(1) });
  // `as Binding`: привязки нарочно неверны (версия, действие, QName, `null`) — проверяется отказ `TypeError`.
  for (const bad of [{ ...binding('1.1'), version: '2.0' }, { ...binding('1.1'), action: 'a"b' }, { ...binding('1.1'), action: 'a\r\nHost: x' }, { ...binding('1.1'), action: '' }, { ...binding('1.1'), action: 5 }, { ...binding('1.1'), requestQName: { uri: NS } }, null]) {
    assert.throws(() => encodeSoap(bad as Binding, fields, BUDGET), TypeError);
  }
  assert.throws(() => encodeSoap(binding('1.1', 'GetHolidaysResponse'), fields, BUDGET), TypeError, 'поля принадлежат другому запросу');
  assert.throws(() => encodeSoap(binding('1.1'), 'x' as never, BUDGET), TypeError);   // `as never`: нарочно не массив полей
  assert.throws(() => encodeSoap(binding('1.1'), fields, { ...BUDGET, maxRequestBytes: 0 }), TypeError);
  assert.throws(() => encodeSoap(binding('1.1'), fields, { ...BUDGET, xml: { maxDepth: 0, maxNodes: 5 } }), TypeError);
  assert.throws(() => encodeSoap(binding('1.1'), [{ field: { name: q('sessionID') }, value: GUID(1) }] as ResolvedField[], BUDGET), TypeError, 'поле не привязано');   // `as`: поле нарочно не привязано к таблице типов и неполно
});

// ───── ответы ─────
const okReply = (version: SoapVersion, contents = '<GetHolidaysResult/>', prefix = 's') => reply(expectedResponse({ version, method: 'GetHolidays', contents, prefix }), version);

test('ответ: элемент Body возвращается для обеих версий и любого префикса конверта; пробелы между блоками допустимы; CDATA и Unicode', () => {
  for (const version of ['1.1', '1.2'] as const) {
    for (const prefix of ['s', 'soap', 'env']) {
      const node = decodeSoap(binding(version), okReply(version, '<GetHolidaysResult><Holiday><NAME><![CDATA[<&>]]> \u2028</NAME><MONTH>1</MONTH><DAY>2</DAY></Holiday></GetHolidaysResult>', prefix), XML_BUDGET) as XmlNode;
      assert.deepEqual(node.name, q('GetHolidaysResponse'));
      const response = table.bind(wrapperDecl('GetHolidaysResponse'));
      assert.deepEqual((decodeRecord(response, node).value.GetHolidaysResult as readonly [{ readonly NAME: string }])[0].NAME, '<&> \u2028', `${version} ${prefix}`);
    }
    const pretty = `<?xml version="1.0" encoding="utf-8"?>\n<s:Envelope xmlns:s="${ENVELOPE_NS[version]}">\n  <s:Header>\n  </s:Header>\n  <s:Body>\n    <GetHolidaysResponse xmlns="${NS}"/>\n  </s:Body>\n</s:Envelope>\n`;
    assert.deepEqual((decodeSoap(binding(version), reply(pretty, version), XML_BUDGET) as XmlNode).name, q('GetHolidaysResponse'));
  }
  assert.deepEqual((decodeSoap(binding('1.1'), { ...okReply('1.1'), contentType: 'TEXT/XML; Charset="UTF-8"' }, XML_BUDGET) as XmlNode).name, q('GetHolidaysResponse'), 'MIME без учёта регистра, кодировка в кавычках');
  assert.deepEqual((decodeSoap(binding('1.2'), { ...okReply('1.2'), contentType: 'application/soap+xml; charset=utf-8; action="x"' }, XML_BUDGET) as XmlNode).name, q('GetHolidaysResponse'));
  assert.deepEqual((decodeSoap(binding('1.1'), { ...okReply('1.1'), contentType: 'text/xml' }, XML_BUDGET) as XmlNode).name, q('GetHolidaysResponse'));
});

test('Fault: по структуре, MIME и namespace; HTTP 500, 400 и 200 дают типизированный Fault без Reason/detail; текст не выдаётся', () => {
  for (const version of ['1.1', '1.2'] as const) {
    for (const status of [500, 400, 404, 503, 599, 200]) {
      const result = decodeSoap(binding(version), reply(fault({ version, text: 'SYNTHETIC-FAULT-TEXT' }), version, status), XML_BUDGET);
      assert.deepEqual(result, { fault: true, version, httpStatus: status });
      assert.equal(JSON.stringify(result).includes('SYNTHETIC'), false);
      assert.ok(Object.isFrozen(result));
    }
    for (const status of [201, 204, 301, 302, 304, 100]) assert.throws(() => decodeSoap(binding(version), reply(fault({ version }), version, status), XML_BUDGET), code('http_status'), `${version} Fault на ${status}`);
  }
  const rich11 = `<s:Fault xmlns:s="${ENVELOPE_NS['1.1']}"><faultcode>s:Server</faultcode><faultstring>t</faultstring><faultactor>a</faultactor><detail><x/></detail><q:extra xmlns:q="urn:q"/></s:Fault>`;
  assert.equal((decodeSoap(binding('1.1'), reply(envelope({ version: '1.1', body: rich11 }), '1.1', 500), XML_BUDGET) as SoapFault).fault, true);
  const rich12 = (extra: string) => `<s:Fault><s:Code><s:Value>s:Receiver</s:Value><s:Subcode><s:Value>x</s:Value></s:Subcode></s:Code><s:Reason><s:Text xml:lang="ru">t</s:Text><s:Text xml:lang="en">t</s:Text></s:Reason>${extra}</s:Fault>`;
  assert.equal((decodeSoap(binding('1.2'), reply(envelope({ version: '1.2', body: rich12('<s:Node>n</s:Node><s:Role>r</s:Role><s:Detail><x/></s:Detail>') }), '1.2', 500), XML_BUDGET) as SoapFault).fault, true);
});

test('не-Fault на HTTP 4xx/5xx — http_status; HTML, пустое тело и обычный ответ на не-200; мусор на HTTP 200 — xml_invalid', () => {
  for (const status of [400, 401, 404, 500, 502, 503]) {
    assert.throws(() => decodeSoap(binding('1.1'), reply('<html><body>SYNTHETIC-HTML</body></html>', '1.1', status, 'text/html'), XML_BUDGET), code('http_status'), String(status));
    assert.throws(() => decodeSoap(binding('1.1'), reply('', '1.1', status, null), XML_BUDGET), code('http_status'), `пусто ${status}`);
    assert.throws(() => decodeSoap(binding('1.1'), reply(bytes('<a>'), '1.1', status), XML_BUDGET), code('http_status'), `оборванный XML ${status}`);
    assert.throws(() => decodeSoap(binding('1.1'), { ...okReply('1.1'), status }, XML_BUDGET), code('http_status'), `обычный ответ на ${status}`);
    assert.throws(() => decodeSoap(binding('1.2'), { ...okReply('1.2'), status }, XML_BUDGET), code('http_status'), `обычный ответ 1.2 на ${status}`);
  }
  assert.throws(() => decodeSoap(binding('1.1'), { ...okReply('1.1'), status: 201 }, XML_BUDGET), code('http_status'));
  for (const body of ['', '<html/>', 'not xml', '<a>', '<root xmlns="urn:x"/>', new Uint8Array([0xff, 0xfe])]) assert.throws(() => decodeSoap(binding('1.1'), reply(body, '1.1', 200), XML_BUDGET), code('xml_invalid'), String(body));
  const error = (() => { try { decodeSoap(binding('1.1'), reply('<html>SYNTHETIC-HTML</html>', '1.1', 500, 'text/html'), XML_BUDGET); } catch (e) { return e; } return null; })() as KernelError;   // `as`: сценарий ждёт ошибку ядра
  assert.equal(JSON.stringify({ ...error, message: error.message }).includes('SYNTHETIC'), false);
});

test('чужая версия: конверт или MIME другой версии — soap_version_mismatch (в том числе у Fault и на HTTP 500); кривой MIME и кодировка — отказ', () => {
  for (const [bound, actual] of [['1.1', '1.2'], ['1.2', '1.1']] as const) {
    assert.throws(() => decodeSoap(binding(bound), okReply(actual), XML_BUDGET), code('soap_version_mismatch'), `${bound}←${actual}`);
    assert.throws(() => decodeSoap(binding(bound), reply(fault({ version: actual }), actual, 500), XML_BUDGET), code('soap_version_mismatch'), `Fault ${bound}←${actual}`);
    assert.throws(() => decodeSoap(binding(bound), { ...okReply(bound), contentType: MIME[actual] }, XML_BUDGET), code('soap_version_mismatch'), `MIME ${bound}←${actual}`);
  }
  for (const contentType of [null, 'text/html', 'application/json', '', 'text/xml; charset=windows-1251', 'text/xmlx', 'multipart/related']) {
    assert.throws(() => decodeSoap(binding('1.1'), { ...okReply('1.1'), contentType }, XML_BUDGET), code('xml_invalid'), String(contentType));
    assert.throws(() => decodeSoap(binding('1.1'), { ...okReply('1.1'), contentType, status: 500 }, XML_BUDGET), code('http_status'), `500 ${String(contentType)}`);
  }
  assert.throws(() => decodeSoap(binding('1.2'), { ...okReply('1.2'), contentType: 'text/xml' }, XML_BUDGET), code('soap_version_mismatch'));
  assert.throws(() => decodeSoap(binding('1.1'), reply(fault({ version: '1.1' }), '1.1', 500, 'text/html'), XML_BUDGET), code('http_status'), 'Fault с неверным MIME — не Fault');
});

test('заголовки: неизвестный обязательный — soap_header_unsupported; необязательный не становится данными; порядок и число Header/Body — строго', () => {
  const header = (flag: string | null, version: SoapVersion) => `<h:X xmlns:h="urn:h" ${flag === null ? '' : `s:mustUnderstand="${flag}"`}>SYNTHETIC-HEADER</h:X>`.replace('<h:X', `<h:X xmlns:s="${ENVELOPE_NS[version]}"`);
  const withHeader = (version: SoapVersion, flag: string | null) => reply(envelope({ version, header: header(flag, version), body: `<GetHolidaysResponse xmlns="${NS}"/>` }), version);
  for (const [version, flag] of [['1.1', '1'], ['1.2', 'true'], ['1.2', '1'], ['1.1', ' 1 ']] as const) assert.throws(() => decodeSoap(binding(version), withHeader(version, flag), XML_BUDGET), code('soap_header_unsupported'), `${version} ${flag}`);
  for (const [version, flag] of [['1.1', '0'], ['1.2', 'false'], ['1.1', null], ['1.2', '0']] as const) {
    const node = decodeSoap(binding(version), withHeader(version, flag), XML_BUDGET) as XmlNode;
    assert.deepEqual(node.content, [], 'содержимое заголовка в данные не попадает');
    assert.equal(JSON.stringify(node).includes('SYNTHETIC'), false);
  }
  assert.throws(() => decodeSoap(binding('1.1'), withHeader('1.1', 'maybe'), XML_BUDGET), code('xml_invalid'));
  assert.equal((decodeSoap(binding('1.1'), reply(envelope({ version: '1.1', header: header('1', '1.1'), body: (fault({ version: '1.1' }).match(/<s:Fault>.*<\/s:Fault>/) as RegExpMatchArray)[0] }), '1.1', 500), XML_BUDGET) as SoapFault).fault, true, 'Fault приоритетнее заголовков');
  const E = ENVELOPE_NS['1.1'];
  const body = `<s:Body><GetHolidaysResponse xmlns="${NS}"/></s:Body>`;
  const raw = (inner: string) => reply(`<s:Envelope xmlns:s="${E}">${inner}</s:Envelope>`);
  const shapes = [`${body}<s:Header/>`, `<s:Header/><s:Header/>${body}`, '<s:Header/>', '', `${body}${body}`, `${body}<extra/>`, `<extra/>${body}`, `<s:Body/>`, `<s:Body><A xmlns="${NS}"/><B xmlns="${NS}"/></s:Body>`, `<s:Body>text</s:Body>`, `text${body}`,
    `<s:Header>text</s:Header>${body}`, `<s:Body xmlns:s="urn:other"/>`];
  for (const shape of shapes) assert.throws(() => decodeSoap(binding('1.1'), raw(shape), XML_BUDGET), code('xml_invalid'), shape);
  assert.throws(() => decodeSoap(binding('1.1'), raw(`<s:Body><Other xmlns="${NS}"/></s:Body>`), XML_BUDGET), code('xml_invalid'), 'не тот элемент ответа');
  assert.throws(() => decodeSoap(binding('1.1'), raw(`<s:Body><GetHolidaysResponse xmlns="urn:other"/></s:Body>`), XML_BUDGET), code('xml_invalid'), 'то же имя в чужом пространстве');
  assert.throws(() => decodeSoap(binding('1.1'), raw(`<s:Body><Fault xmlns="${NS}"/></s:Body>`), XML_BUDGET), code('xml_invalid'), 'Fault службы — не SOAP Fault');
});

test('искажённый Fault — не Fault: на HTTP 200 xml_invalid, на 4xx/5xx http_status', () => {
  const E11 = ENVELOPE_NS['1.1'];
  const E12 = ENVELOPE_NS['1.2'];
  const f11 = (inner: string) => `<s:Fault>${inner}</s:Fault>`;
  const bad11 = [f11(''), f11('<faultcode>x</faultcode>'), f11('<faultstring>x</faultstring>'), f11('<faultcode>x</faultcode><faultcode>y</faultcode><faultstring>t</faultstring>'), f11('<faultcode>x</faultcode><faultstring>t</faultstring><unknown/>'),
    f11('<faultcode>x</faultcode><faultstring>t</faultstring><detail/><detail/>'), f11(`<s:faultcode>x</s:faultcode><s:faultstring>t</s:faultstring>`), f11('<faultcode>x</faultcode><faultstring>t</faultstring>junk')];
  const f12 = (inner: string) => `<s:Fault>${inner}</s:Fault>`;
  const bad12 = [f12(''), f12('<s:Code><s:Value>x</s:Value></s:Code>'), f12('<s:Reason><s:Text>t</s:Text></s:Reason>'), f12('<s:Code/><s:Reason><s:Text>t</s:Text></s:Reason>'), f12('<s:Code><s:Value>x</s:Value></s:Code><s:Reason/>'),
    f12('<s:Reason><s:Text>t</s:Text></s:Reason><s:Code><s:Value>x</s:Value></s:Code>'), f12('<s:Code><s:Value>x</s:Value></s:Code><s:Reason><s:Text>t</s:Text></s:Reason><unknown/>'), f12('<s:Code><s:Value>x</s:Value></s:Code><s:Code><s:Value>x</s:Value></s:Code><s:Reason><s:Text>t</s:Text></s:Reason>')];
  for (const [version, E, list] of [['1.1', E11, bad11], ['1.2', E12, bad12]] as const) {
    for (const body of list) {
      const xml = `<s:Envelope xmlns:s="${E}"><s:Body>${body}</s:Body></s:Envelope>`;
      assert.throws(() => decodeSoap(binding(version), reply(xml, version, 200), XML_BUDGET), code('xml_invalid'), `${version} 200 ${body}`);
      assert.throws(() => decodeSoap(binding(version), reply(xml, version, 500), XML_BUDGET), code('http_status'), `${version} 500 ${body}`);
    }
  }
});

test('жёсткие лимиты и запреты XML приходят как xml_depth_limit/xml_nodes_limit/xml_invalid даже на HTTP 500; DTD и сущности отклоняются', () => {
  const deep = `<s:Envelope xmlns:s="${ENVELOPE_NS['1.1']}"><s:Body>${'<a>'.repeat(10)}${'</a>'.repeat(10)}</s:Body></s:Envelope>`;
  for (const status of [200, 500]) {
    assert.throws(() => decodeSoap(binding('1.1'), reply(deep, '1.1', status), { maxDepth: 5, maxNodes: 1000 }), (error: LimitedError) => error.code === 'xml_depth_limit' && error.limit.max === 5 && error.phase === 'method', `глубина ${status}`);
    assert.throws(() => decodeSoap(binding('1.1'), reply(deep, '1.1', status), { maxDepth: 64, maxNodes: 8 }), (error: KernelError) => error.code === 'xml_nodes_limit', `узлы ${status}`);
  }
  const dtd = `<!DOCTYPE e [<!ENTITY x "SYNTHETIC">]>${expectedResponse({ method: 'GetHolidays', contents: '<GetHolidaysResult>&x;</GetHolidaysResult>' })}`;
  assert.throws(() => decodeSoap(binding('1.1'), reply(dtd), XML_BUDGET), code('xml_invalid'));
  assert.throws(() => decodeSoap(binding('1.1'), reply(dtd, '1.1', 500), XML_BUDGET), code('http_status'));
  assert.throws(() => decodeSoap(binding('1.1'), reply(expectedResponse({ method: 'GetHolidays', contents: '<GetHolidaysResult>&undefined;</GetHolidaysResult>' })), XML_BUDGET), code('xml_invalid'));
  const withPi = expectedResponse({ method: 'GetHolidays' }).replace('<s:Body>', '<?pi x?><s:Body>');
  assert.throws(() => decodeSoap(binding('1.1'), reply(withPi), XML_BUDGET), code('xml_invalid'));
});

test('ответ проверяется как программная ошибка при неверной форме: статус, тип тела, привязка', () => {
  // `as HttpReply`: ответы нарочно неверной формы (`null`, неверные типы полей) — проверяется отказ `TypeError`.
  for (const bad of [null, {}, { status: 200, contentType: 5, body: bytes('<a/>') }, { status: '200', contentType: null, body: bytes('<a/>') }, { status: 200, contentType: null, body: 'x' }, { status: 99, contentType: null, body: bytes('') }, { status: 600, contentType: null, body: bytes('') }]) {
    assert.throws(() => decodeSoap(binding('1.1'), bad as HttpReply, XML_BUDGET), TypeError);
  }
  assert.throws(() => decodeSoap({ version: '1.1' } as Binding, okReply('1.1'), XML_BUDGET), TypeError);   // `as Binding`: привязка нарочно неполна
  assert.throws(() => decodeSoap(binding('1.1'), okReply('1.1'), { maxDepth: 0, maxNodes: 1 }), TypeError);
});
