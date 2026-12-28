// Самопроверка двойников слоя XML/типов для тестов исполнителя операций (test/helpers/kernel-xsd-doubles.ts, kernel-doubles-env.ts): без неё доказательства исполнителя были бы построены на непроверенной оснастке.
import assert from 'node:assert/strict';
import test from 'node:test';
import type { FieldDecl, HttpReply, Issue, Json, JsonObject, LexicalEntry, LimitInfo, QName, RecordType, SoapVersion, XmlBudget, XmlNode } from '../contracts/kernel.d.mts';
import type { KernelError } from '../src/kernel/errors.ts';
import { fault, request as expectedRequest, response } from './helpers/expected-xml.ts';
import { kernelModule, loadKernel } from './helpers/kernel-doubles-env.ts';
import type { KernelModules } from './helpers/kernel-doubles-env.ts';

/** Схема в форме, которую читают проверки файла (остальное содержимое схемы не нужно). */
interface SchemaView extends JsonObject { required: string[]; $defs: { ArrayOfHoliday: JsonObject; Holiday: JsonObject }; properties: { GetDResult: JsonObject & { oneOf: JsonObject[] } } }
type LimitError = KernelError & { limit: LimitInfo };

const kernel = await loadKernel();
const typeLayer = kernel.typeLayer;
const { q, xsd, ms, field, opt, record, arrayOf } = typeLayer;
const bytes = (text: string) => new TextEncoder().encode(text);
const GUID = '00000000-0000-4000-8000-000000000001';
const table = typeLayer.compileTypes([...typeLayer.TYPES]);
const MIME = { '1.1': 'text/xml; charset=utf-8', '1.2': 'application/soap+xml; charset=utf-8' };
const xmlBudget = { maxDepth: 16, maxNodes: 1000 };
const soapBudget = { maxRequestBytes: 100_000, maxResponseBytes: 100_000, xml: xmlBudget };
const binding = (version: SoapVersion, method = 'GetHolidays') => ({ version, action: `${typeLayer.NS}/${method}`, requestQName: q(method), responseQName: q(`${method}Response`) });
const vb = { maxIssues: 20, maxDepth: 32, maxSteps: 10_000 };

// Тесты самого двойника не выполняются в режиме REAL_TYPE_LAYER=1 (там проверяется реальный слой XML/типов теми же контрактными тестами исполнителя); остальное идёт в обоих режимах.
const only = (name: string, fn: () => void | Promise<void>) => test(name, { skip: kernel.realTypeLayer ? 'проверка двойника слоя XML/типов' : false }, fn);

test('слой XML/типов → исполнитель: только отказ типа у null в объявленном необязательном поле даёт свидетельство на самом Issue', () => {
  const schema = { type: 'object', additionalProperties: false, required: ['req'],
    properties: { req: { type: 'string' }, note: { type: 'string' }, nil: { type: ['string', 'null'] },
      items: { type: 'array', items: { type: 'string' } } } };
  for (const [args, path, mark] of [[{ req: '', note: null }, '/note', true], [{ req: null }, '/req', false],
    [{ req: '', note: 0 }, '/note', false], [{ req: '', items: [null] }, '/items/0', false]] as [JsonObject, string, boolean][]) {
    const marks = new WeakSet<Issue>();
    const issues = typeLayer.validateJson(schema, args, vb, marks);
    assert.deepEqual(issues, [{ path, code: 'type' }]);
    assert.deepEqual(typeLayer.validateJson(schema, args, vb), issues);
    assert.equal(marks.has(issues[0] as Issue), mark);   // `as`: предыдущая проверка подтвердила ровно одну ошибку
  }
  for (const args of [{ req: '' }, { req: '', nil: null }, { req: '', note: '' }])
    assert.deepEqual(typeLayer.validateJson(schema, args, vb, new WeakSet()), []);
});

test('единый выбранный слой XML/типов: функции модулей src/kernel/{xml,soap,types,schema,wsdl-types}.ts идентичны функциям kernel.typeLayer (двойник — подменой, реальный — собой); исполнитель операций остаётся настоящим', async () => {
  const names = { xml: ['parseXml', 'resolveQName'], soap: ['encodeSoap', 'decodeSoap'], types: ['compileTypes', 'encodeFields', 'decodeRecord'], schema: ['schemaFor', 'assertSchema', 'validateJson'], 'wsdl-types': ['WSDL_TYPES', 'KEY_FIELD_RULES'] };
  for (const [module, exported] of Object.entries(names) as [keyof KernelModules, string[]][]) {   // `as`: ключи таблицы — имена модулей слоя XML/типов
    const loaded = await kernelModule(module);
    for (const name of exported) assert.equal((loaded as Record<string, unknown>)[name], (typeLayer as Record<string, unknown>)[name], `${module}.${name}`);   // `as`: экспорты сверяются по именам из таблицы
  }
  assert.equal(typeLayer.IS_DOUBLE === true, !kernel.realTypeLayer, 'режим выбранного слоя XML/типов');
  assert.equal((await kernelModule('errors')).KernelError, kernel.errors.KernelError);
  assert.notEqual(kernel.operation.defineOperation, undefined);
  // таблица строится из ВЫБРАННОГО слоя XML/типов и привязывает поля именно к ней
  const bound = table.bind(record('ReqSelect', null, [field('x', xsd('string'))]));    // имя уникально: таблица, как у реального слоя XML/типов, не принимает другое объявление под занятым именем
  assert.ok(Object.isFrozen(bound) && Object.isFrozen(bound.fields[0]));
});
only('compileTypes: bind — замороженная копия с привязкой; FieldDecl не принимается; rootKind по типу результата, неразрешимый — TypeError', () => {
  const decl = record('Req', null, [field('sessionID', ms('guid'))]);
  const bound = table.bind(decl);
  assert.ok(Object.isFrozen(bound) && Object.isFrozen(bound.fields) && Object.isFrozen(bound.fields[0]));
  assert.notEqual(bound, decl);
  assert.throws(() => table.bind(decl.fields[0] as RecordType & FieldDecl), TypeError);   // `as`: тест нарочно передаёт `FieldDecl` — `bind` обязан отвергнуть его (TypeError)
  assert.deepEqual(['GuidResult', 'StringResult', 'ArrayOfHoliday', 'Holiday'].map((n) => table.rootKind(q(n))), ['guid_result', 'string_result', 'array', 'record']);
  assert.deepEqual([table.rootKind(xsd('string')), table.rootKind(xsd('base64Binary')), table.rootKind(xsd('int'))], ['string', 'base64', 'scalar']);
  assert.throws(() => table.rootKind(q('NoSuchType')), TypeError);
});

only('schemaFor + validateJson: объект, $defs по локальному имени, nillable, массивы, oneOf; положительные и отрицательные примеры; бюджеты — budget_* а не []', () => {
  const holiday = table.bind(record('R', null, [field('sessionID', ms('guid')), opt('list', q('ArrayOfHoliday')), opt('note', xsd('string'), { nillable: true })]));
  const schema = typeLayer.schemaFor(holiday, 'input') as SchemaView;   // `as`: схема записи — объект с `required` и `$defs`
  assert.equal(schema.type, 'object');
  assert.deepEqual(schema.required, ['sessionID']);
  assert.ok(schema.$defs.ArrayOfHoliday && schema.$defs.Holiday);
  assert.doesNotThrow(() => typeLayer.assertSchema(schema));
  const ok = { sessionID: GUID, list: [{ MONTH: 1, DAY: 2 }, null], note: null };
  assert.deepEqual(typeLayer.validateJson(schema, ok, vb), []);
  const codes = (value: unknown) => typeLayer.validateJson(schema, value, vb).map((i) => `${i.path}:${i.code}`);
  assert.deepEqual(codes({}), ['/sessionID:required']);
  assert.deepEqual(codes({ sessionID: 'x' }), ['/sessionID:pattern']);
  assert.deepEqual(codes({ sessionID: GUID, extra: 1 }), [':additional_property']);
  assert.deepEqual(codes({ sessionID: GUID, list: [{ MONTH: 300, DAY: 1 }] }), ['/list/0:one_of_none'], 'позиция nillable — oneOf: детали ветви не раскрываются');
  assert.deepEqual(typeLayer.validateJson(typeLayer.schemaFor(table.bind(record('H', null, [field('x', q('Holiday'))])), 'input'), { x: { MONTH: 300, DAY: 1 } }, vb).map((i) => `${i.path}:${i.code}`), ['/x/MONTH:maximum']);
  assert.deepEqual(codes({ sessionID: GUID, list: 'x' }), ['/list:type']);
  const either = { oneOf: [{ type: 'string' }, { type: 'integer' }] };
  assert.deepEqual([typeLayer.validateJson(either, 'a', vb), typeLayer.validateJson(either, 1, vb).length, (typeLayer.validateJson(either, null, vb)[0] as Issue).code], [[], 0, 'one_of_none']);   // `as`: отказ даёт ровно одну ошибку
  assert.equal((typeLayer.validateJson({ oneOf: [{ type: 'string' }, { type: 'string' }] }, 'a', vb)[0] as Issue).code, 'one_of_many');
  assert.equal((typeLayer.validateJson({ type: 'array', items: { type: 'array', items: { type: 'array' } } }, [[[]]], { ...vb, maxDepth: 1 })[0] as Issue).code, 'budget_depth');   // `as`: исчерпание предела даёт ровно одну ошибку
  assert.equal((typeLayer.validateJson({ type: 'array', items: { type: 'integer' } }, [1, 2, 3, 4, 5], { ...vb, maxSteps: 3 })[0] as Issue).code, 'budget_steps');
  assert.equal((typeLayer.validateJson({ type: 'array', items: { type: 'string' } }, [1, 2, 3, 4, 5], { ...vb, maxIssues: 2 })[0] as Issue).code, 'budget_issues');
  assert.throws(() => typeLayer.assertSchema({ type: 'object', format: 'date' }), TypeError);
  assert.throws(() => typeLayer.assertSchema({ $ref: '#/$defs/Nope' }), TypeError);
});

only('encodeSoap: байты запроса совпадают с независимым построителем для SOAP 1.1 и 1.2; nil только у nillable; лимит размера; слот недопустим', () => {
  const req = table.bind(record('GetHolidays', null, [field('sessionID', ms('guid')), opt('TEXT', xsd('string')), opt('NOTE', xsd('string'), { nillable: true })]));
  const [sid, text, note] = req.fields as [FieldDecl, FieldDecl, FieldDecl];   // `as`: запись объявлена тремя полями
  for (const version of ['1.1', '1.2'] as const) {
    const built = typeLayer.encodeSoap(binding(version), [{ field: sid, value: GUID }, { field: text, value: 'a<b & c\r' }, { field: note, value: null }], soapBudget);
    const expected = bytes(expectedRequest({ version, method: 'GetHolidays', fields: [['sessionID', GUID], ['TEXT', 'a<b & c\r'], ['NOTE', null]] }));
    assert.equal(Buffer.compare(Buffer.from(built.body), Buffer.from(expected)), 0, version);
    assert.equal(built.version, version);
    assert.equal(version === '1.1' ? built.soapAction : built.contentType.includes(`action="${typeLayer.NS}/GetHolidays"`), version === '1.1' ? `"${typeLayer.NS}/GetHolidays"` : true);
  }
  assert.throws(() => typeLayer.encodeSoap(binding('1.1'), [{ field: sid, value: null }], soapBudget), (e: KernelError) => e.code === 'invalid_arguments');
  assert.throws(() => typeLayer.encodeSoap(binding('1.1'), [{ field: sid, value: GUID }], { ...soapBudget, maxRequestBytes: 50 }), (e: LimitError) => e.code === 'soap_request_limit' && e.limit.max === 50 && e.limit.actual > 50);
  assert.throws(() => typeLayer.encodeSoap(binding('1.1'), [{ field: sid, value: kernel.shared.managedSlot({ slot: 'internalSession' }) }], soapBudget), TypeError);
  assert.equal(new TextDecoder().decode(typeLayer.encodeSoap(binding('1.1'), [], soapBudget).body).includes('<GetHolidays xmlns="http://parsec.ru/Parsec3IntergationService"/>'), true);
});

only('decodeSoap: Fault 500 обеих версий → SoapFault без текста; чужая версия; http_status; DOCTYPE; Header must-understand; пределы XML; чужой элемент ответа', () => {
  const decode = (version: SoapVersion, reply: HttpReply, b: XmlBudget = xmlBudget) => typeLayer.decodeSoap(binding(version), reply, b);
  const fail = (fn: () => unknown) => { try { fn(); } catch (e) { return (e as KernelError).code; } return null; };   // `as`: отказ слоя — ошибка ядра с полем `code`
  for (const version of ['1.1', '1.2'] as const) {
    const result = decode(version, { status: 500, contentType: MIME[version], body: bytes(fault({ version, text: 'SYNTH-FAULT-TEXT' })) });
    assert.deepEqual(result, { fault: true, version, httpStatus: 500 });
    assert.ok(!JSON.stringify(result).includes('SYNTH'));
    const node = decode(version, { status: 200, contentType: MIME[version], body: bytes(response({ version, method: 'GetHolidays' })) }) as XmlNode;   // `as`: успешный ответ — узел, а не Fault
    assert.deepEqual([node.name, node.content], [q('GetHolidaysResponse'), []]);
  }
  assert.equal(fail(() => decode('1.1', { status: 200, contentType: 'text/xml', body: bytes(response({ version: '1.2', method: 'GetHolidays' })) })), 'soap_version_mismatch');
  assert.equal(fail(() => decode('1.1', { status: 502, contentType: 'text/html', body: bytes('<html/>') })), 'http_status');
  assert.equal(fail(() => decode('1.1', { status: 500, contentType: 'text/xml', body: bytes(response({ method: 'GetHolidays' })) })), 'http_status');
  assert.equal(fail(() => decode('1.1', { status: 200, contentType: 'text/xml', body: bytes('<!DOCTYPE x><a/>') })), 'xml_invalid');
  assert.equal(fail(() => decode('1.1', { status: 200, contentType: 'text/xml', body: bytes(response({ method: 'Other' })) })), 'xml_invalid');
  assert.equal(fail(() => decode('1.1', { status: 200, contentType: 'text/xml', body: bytes('') })), 'xml_invalid');
  assert.equal(fail(() => decode('1.1', { status: 200, contentType: 'text/xml', body: new Uint8Array([0xff, 0xfe]) })), 'xml_invalid');
  assert.equal(fail(() => decode('1.1', { status: 200, contentType: 'text/xml', body: bytes(response({ method: 'GetHolidays' })) }, { maxDepth: 2, maxNodes: 1000 })), 'xml_depth_limit');
  assert.equal(fail(() => decode('1.1', { status: 200, contentType: 'text/xml', body: bytes(response({ method: 'GetHolidays', contents: '<a/><b/><c/>' })) }, { maxDepth: 16, maxNodes: 4 })), 'xml_nodes_limit');
  const header = `<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/"><s:Header><h xmlns="urn:h" s:mustUnderstand="1"/></s:Header><s:Body><GetHolidaysResponse xmlns="${typeLayer.NS}"/></s:Body></s:Envelope>`;
  assert.equal(fail(() => decode('1.1', { status: 200, contentType: 'text/xml', body: bytes(header) })), 'soap_header_unsupported');
});

only('decodeRecord: значения по типам, массивы, nil только у nillable, binary и пути лексики, порядок и кратность полей, derived-база; ошибки — xml_invalid без значений', () => {
  const holidays = table.bind(record('GetHolidaysResponse', null, [opt('GetHolidaysResult', q('ArrayOfHoliday'))]));
  const parse = (contents: string, which = holidays, method = 'GetHolidays') => typeLayer.decodeRecord(which, typeLayer.decodeSoap(binding('1.1', method), { status: 200, contentType: 'text/xml', body: bytes(response({ method, contents })) }, xmlBudget) as XmlNode);   // `as`: успешный ответ — узел, а не Fault
  const { value, lexical } = parse('<GetHolidaysResult><Holiday><NAME>Н</NAME><MONTH>1</MONTH><DAY>2</DAY></Holiday><Holiday xmlns:i="http://www.w3.org/2001/XMLSchema-instance" i:nil="true"/></GetHolidaysResult>');
  assert.deepEqual(value, { GetHolidaysResult: [{ NAME: 'Н', MONTH: 1, DAY: 2 }, null] });
  assert.deepEqual(lexical.map((e) => [e.path, e.source, e.lexical]), [[['GetHolidaysResult', 0, 'NAME'], 'text', 'Н'], [['GetHolidaysResult', 0, 'MONTH'], 'text', '1'], [['GetHolidaysResult', 0, 'DAY'], 'text', '2']]);
  const wrong = (contents: string) => { try { parse(contents); } catch (e) { return [(e as KernelError).code, (e as KernelError).message.includes('SYNTH')]; } return null; };   // `as`: отказ слоя — ошибка ядра
  assert.deepEqual(wrong('<GetHolidaysResult><Holiday><MONTH>SYNTH</MONTH><DAY>2</DAY></Holiday></GetHolidaysResult>'), ['xml_invalid', false]);
  assert.deepEqual(wrong('<GetHolidaysResult><Holiday><DAY>2</DAY><MONTH>1</MONTH></Holiday></GetHolidaysResult>'), ['xml_invalid', false], 'порядок WSDL');
  assert.deepEqual(wrong('<GetHolidaysResult><Holiday><MONTH>1</MONTH></Holiday></GetHolidaysResult>'), ['xml_invalid', false], 'обязательное поле');
  assert.deepEqual(wrong('<Other/>'), ['xml_invalid', false]);
  const result = table.bind(record('GetXResponse', null, [opt('GetXResult', q('GuidResult'))]));
  assert.deepEqual(parse(`<GetXResult><Result>0</Result><Value>${GUID}</Value></GetXResult>`, result, 'GetX').value, { GetXResult: { Result: 0, Value: GUID } }, 'поля базы идут первыми');
  const blob = table.bind(record('GetBResponse', null, [opt('GetBResult', q('Blob'))]));
  const decoded = parse('<GetBResult><DATA>AQID</DATA></GetBResult>', blob, 'GetB');
  assert.deepEqual(Array.from((decoded.lexical[0] as LexicalEntry).binary as Uint8Array), [1, 2, 3]);   // `as`: у значения base64Binary одна запись с байтами
  const any = table.bind(record('GetAResponse', null, [opt('GetAResult', q('AnyHolder'))]));
  assert.deepEqual(parse('<GetAResult><VALUE>текст</VALUE></GetAResult>', any, 'GetA').value, { GetAResult: { VALUE: { lexical: 'текст' } } });
  const tree = parse('<GetAResult><VALUE><n xmlns="urn:x" a="1">t</n></VALUE></GetAResult>', any, 'GetA');
  assert.deepEqual((tree.value.GetAResult as { VALUE: { children: [{ name: { uri: string; local: string } }] } }).VALUE.children[0].name, { uri: 'urn:x', local: 'n' });   // `as`: значение anyType — дерево с одним потомком
  assert.ok(tree.lexical.some((e) => e.source === 'element-name' && (e.qname as QName).local === 'n'));   // `as`: у записи имени элемента QName есть
  assert.deepEqual(parse('<GetAResult><VALUE xmlns:i="http://www.w3.org/2001/XMLSchema-instance" i:nil="true"/></GetAResult>', any, 'GetA').value, { GetAResult: { VALUE: null } });
  const nonNil = table.bind(record('GetCResponse', null, [opt('GetCResult', q('Session'))]));
  assert.equal((() => { try { parse('<GetCResult xmlns:i="http://www.w3.org/2001/XMLSchema-instance" i:nil="true"/>', nonNil, 'GetC'); } catch (e) { return (e as KernelError).code; } return null; })(), 'xml_invalid', 'nil у не-nillable');
  assert.ok(typeof arrayOf === 'function' && typeof typeLayer.simpleEnum === 'function');
});

only('двойник: границы xs:int/unsignedByte, MIME и версия до структуры, производный тип по xsi:type и полиморфная схема', () => {
  const fail = (fn: () => unknown) => { try { fn(); } catch (e) { return (e as KernelError).code; } return 'нет ошибки'; };   // `as`: отказ слоя — ошибка ядра
  const decodeWith = (decl: RecordType, method: string, contents: string, version: SoapVersion = '1.1') => {
    const reply = { status: 200, contentType: MIME[version], body: bytes(response({ version, method, contents })) };
    return typeLayer.decodeRecord(table.bind(decl), typeLayer.decodeSoap(binding(version, method), reply, xmlBudget) as XmlNode);   // `as`: успешный ответ — узел, а не Fault
  };
  const intDecl = record('GetIResponse', null, [field('R', xsd('int'))]);
  for (const [text, ok] of [['2147483647', true], ['-2147483648', true], ['2147483648', false], ['-2147483649', false], ['+0', true], ['1e3', false], ['', false]] as [string, boolean][]) {
    assert.equal(fail(() => decodeWith(intDecl, 'GetI', `<R>${text}</R>`)) === 'нет ошибки', ok, text);
  }
  const byteDecl = record('GetByteResponse', null, [field('R', xsd('unsignedByte'))]);
  assert.deepEqual([fail(() => decodeWith(byteDecl, 'GetB', '<R>255</R>')), fail(() => decodeWith(byteDecl, 'GetB', '<R>256</R>'))], ['нет ошибки', 'xml_invalid']);
  const ok = bytes(response({ method: 'GetHolidays' }));
  const send = (version: SoapVersion, status: number, contentType: string | null, body = ok) => fail(() => typeLayer.decodeSoap(binding(version), { status, contentType, body }, xmlBudget));
  assert.deepEqual([send('1.1', 200, 'application/soap+xml; charset=utf-8'), send('1.2', 200, 'text/xml'), send('1.1', 200, 'text/html'), send('1.1', 200, null), send('1.1', 502, 'text/html'), send('1.1', 200, 'text/xml; charset=utf-8')],
    ['soap_version_mismatch', 'soap_version_mismatch', 'xml_invalid', 'xml_invalid', 'http_status', 'нет ошибки']);
  const holder = record('GetDResponse', null, [opt('GetDResult', q('BaseResult'))]);
  const session = `<SessionID>${GUID}</SessionID><RootOrgUnitID>${GUID}</RootOrgUnitID><RootTerritoryID>${GUID}</RootTerritoryID>`;
  const derived = decodeWith(holder, 'GetD', `<GetDResult xmlns:i="http://www.w3.org/2001/XMLSchema-instance" i:type="SessionResult"><Result>0</Result><Value>${session}</Value></GetDResult>`);
  assert.deepEqual(derived.value, { GetDResult: { $type: 'SessionResult', Result: 0, Value: { SessionID: GUID, RootOrgUnitID: GUID, RootTerritoryID: GUID } } });
  assert.deepEqual(decodeWith(holder, 'GetD', '<GetDResult xmlns:i="http://www.w3.org/2001/XMLSchema-instance" i:type="BaseResult"><Result>1</Result></GetDResult>').value, { GetDResult: { Result: 1 } }, 'сам базовый тип — без $type');
  assert.equal(fail(() => decodeWith(holder, 'GetD', '<GetDResult xmlns:i="http://www.w3.org/2001/XMLSchema-instance" i:type="Holiday"><Result>0</Result></GetDResult>')), 'xml_invalid', 'не наследник');
  assert.equal(fail(() => decodeWith(holder, 'GetD', '<GetDResult xmlns:i="http://www.w3.org/2001/XMLSchema-instance" i:type="Nope"><Result>0</Result></GetDResult>')), 'xml_invalid');
  const schema = typeLayer.schemaFor(table.bind(holder), 'output') as SchemaView;   // `as`: схема записи с полем GetDResult — объект с `oneOf`
  const field_ = schema.properties.GetDResult;
  assert.ok(field_.oneOf.length >= 4, 'база и все наследники');
  const poly = (value: unknown) => typeLayer.validateJson(schema, { GetDResult: value }, vb).length === 0;
  assert.deepEqual([poly({ Result: 0 }), poly({ $type: 'SessionResult', Result: 0, Value: { SessionID: GUID, RootOrgUnitID: GUID, RootTerritoryID: GUID } }), poly({ Result: 0, Value: {} }), poly({ $type: 'Holiday', Result: 0 })], [true, true, false, false]);
});
only('двойник слоя XML/типов: пробелы в тексте записей и значениях атрибутов — только XML-пробелы по XSD (#x20, #x9, #xA, #xD), а не JS trim(): NBSP и U+2028 не пробелы', () => {
  const holidays = table.bind(record('GetHolidaysResponse', null, [opt('GetHolidaysResult', q('ArrayOfHoliday'))]));
  const result = table.bind(record('GetXResponse', null, [opt('GetXResult', q('GuidResult'))]));
  const parse = (which: RecordType, method: string, contents: string) => typeLayer.decodeRecord(which, typeLayer.decodeSoap(binding('1.1', method), { status: 200, contentType: 'text/xml', body: bytes(response({ method, contents })) }, xmlBudget) as XmlNode);   // `as`: успешный ответ — узел, а не Fault
  const code = (fn: () => unknown) => { try { fn(); } catch (e) { return (e as KernelError).code; } return null; };   // `as`: отказ слоя — ошибка ядра
  assert.equal(code(() => parse(result, 'GetX', ` \n\t\r<GetXResult> <Result>0</Result><Value>${GUID}</Value> </GetXResult>`)), null, 'XML-пробелы допустимы');
  for (const bad of ['\u00a0', '\u2028', '\u3000', '\u200b']) {
    assert.equal(code(() => parse(result, 'GetX', `<GetXResult>${bad}<Result>0</Result><Value>${GUID}</Value></GetXResult>`)), 'xml_invalid', `запись: ${JSON.stringify(bad)}`);
    assert.equal(code(() => parse(holidays, 'GetHolidays', `<GetHolidaysResult>${bad}</GetHolidaysResult>`)), 'xml_invalid', `массив: ${JSON.stringify(bad)}`);
    assert.equal(code(() => parse(holidays, 'GetHolidays', `<GetHolidaysResult xmlns:i="http://www.w3.org/2001/XMLSchema-instance" i:nil="${bad}true"/>`)), 'xml_invalid', `nil: ${JSON.stringify(bad)}`);
  }
});
