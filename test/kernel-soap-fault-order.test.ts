// Слой SOAP/типов: порядок разбора ответа SOAP, строгая структура Fault 1.1/1.2, mustUnderstand, ограниченный разбор Content-Type.
import assert from 'node:assert/strict';
import test from 'node:test';
import type { Binding, SoapFault, SoapVersion, XmlNode } from '../contracts/kernel.d.mts';
import { KernelError } from '../src/kernel/errors.ts';
import { decodeSoap } from '../src/kernel/soap.ts';
import { ENVELOPE_NS, envelope } from './helpers/expected-xml.ts';
import { bytes, NS, q } from './fixtures/kernel-xsd/wsdl-declarations.ts';

const XML_BUDGET = { maxDepth: 64, maxNodes: 100000 };
type Parts = { envelope?: string | undefined; header?: string | null | undefined; body?: string | undefined; content?: string | undefined };
const MIME = { '1.1': 'text/xml; charset=utf-8', '1.2': 'application/soap+xml; charset=utf-8' };
const binding = (version: SoapVersion): Binding => ({ version, action: `${NS}/GetHolidays`, requestQName: q('GetHolidays'), responseQName: q('GetHolidaysResponse') });
const code = (expected: string) => (error: unknown) => error instanceof KernelError && error.code === expected && error.phase === 'method' && error.closeState === 'not_attempted';
const reply = (xml: string, version: SoapVersion, status = 200, contentType = MIME[version]) => ({ status, contentType, body: bytes(xml) });
const ok = (version: SoapVersion) => `<GetHolidaysResponse xmlns="${NS}"/>`;
const goodFault = (version: SoapVersion) => (version === '1.1'
  ? '<s:Fault><faultcode>s:Server</faultcode><faultstring xml:lang="en">SYNTHETIC-FAULT</faultstring></s:Fault>'
  : '<s:Fault><s:Code><s:Value>s:Receiver</s:Value></s:Code><s:Reason><s:Text xml:lang="en">SYNTHETIC-FAULT</s:Text></s:Reason></s:Fault>');
const required = (version: SoapVersion) => `<h:X xmlns:h="urn:h" xmlns:e="${ENVELOPE_NS[version]}" e:mustUnderstand="${version === '1.1' ? '1' : 'true'}"/>`;
const withHeader = (version: SoapVersion, header: string, body: string, status: number) => reply(envelope({ version, header, body }), version, status);

test('валидный Fault приоритетнее неизвестного обязательного заголовка (зафиксированное решение): возвращается типизированный Fault, а не soap_header_unsupported', () => {
  for (const version of ['1.1', '1.2'] as const) {
    for (const status of [500, 200, 400]) {
      assert.deepEqual(decodeSoap(binding(version), withHeader(version, required(version), goodFault(version), status), XML_BUDGET), { fault: true, version, httpStatus: status }, `${version} ${status}`);
    }
  }
});

test('не-Fault на 4xx/5xx — http_status раньше soap_header_unsupported; на HTTP 200 обязательный заголовок — soap_header_unsupported', () => {
  for (const version of ['1.1', '1.2'] as const) {
    for (const status of [400, 500, 503]) assert.throws(() => decodeSoap(binding(version), withHeader(version, required(version), ok(version), status), XML_BUDGET), code('http_status'), `${version} ${status}`);
    assert.throws(() => decodeSoap(binding(version), withHeader(version, required(version), ok(version), 200), XML_BUDGET), code('soap_header_unsupported'), version);
    assert.throws(() => decodeSoap(binding(version), withHeader(version, required(version), '<Other xmlns="urn:o"/>', 200), XML_BUDGET), code('xml_invalid'), 'структурный отказ (неверный responseQName) первее неподдержанного заголовка');
    assert.throws(() => decodeSoap(binding(version), withHeader(version, required(version), '<GetHolidaysResponse xmlns="urn:other"/>', 200), XML_BUDGET), code('xml_invalid'), 'то же имя в чужом пространстве');
  }
});

test('структурная проверка Header выполняется всегда, до раннего возврата Fault: искажённый mustUnderstand — дефект ответа даже при валидном Fault', () => {
  for (const version of ['1.1', '1.2'] as const) {
    const bad = (value: string) => `<h:X xmlns:h="urn:h" xmlns:e="${ENVELOPE_NS[version]}" e:mustUnderstand="${value}"/>`;
    for (const value of ['maybe', '', '2', 'TRUE', '-1']) {
      assert.throws(() => decodeSoap(binding(version), withHeader(version, bad(value), goodFault(version), 200), XML_BUDGET), code('xml_invalid'), `${version} «${value}» на 200`);
      assert.throws(() => decodeSoap(binding(version), withHeader(version, bad(value), goodFault(version), 500), XML_BUDGET), code('http_status'), `${version} «${value}» на 500`);
    }
  }
  const headerText = (version: SoapVersion) => reply(envelope({ version, header: 'text', body: goodFault(version) }), version, 500);
  for (const version of ['1.1', '1.2'] as const) assert.throws(() => decodeSoap(binding(version), headerText(version), XML_BUDGET), code('http_status'), 'текст внутри Header');
});

test('mustUnderstand — 1.1 только 1/0 (true/false не принимаются), 1.2 — true/false/1/0; пробелы вокруг допустимы; разбор линейный', () => {
  const header = (version: SoapVersion, value: string) => `<h:X xmlns:h="urn:h" xmlns:e="${ENVELOPE_NS[version]}" e:mustUnderstand="${value}"/>`;
  const run = (version: SoapVersion, value: string) => decodeSoap(binding(version), withHeader(version, header(version, value), ok(version), 200), XML_BUDGET) as XmlNode;   // `as`: без Fault ответ — элемент Body
  for (const value of ['true', 'false']) assert.throws(() => run('1.1', value), code('xml_invalid'), `1.1 ${value}`);
  assert.throws(() => run('1.1', '1'), code('soap_header_unsupported'));
  assert.equal(run('1.1', '0').name.local, 'GetHolidaysResponse');
  assert.throws(() => run('1.2', 'true'), code('soap_header_unsupported'));
  assert.equal(run('1.2', 'false').name.local, 'GetHolidaysResponse');
  assert.throws(() => run('1.2', ' 1\n'), code('soap_header_unsupported'));
  assert.equal(run('1.1', ' 0 ').name.local, 'GetHolidaysResponse');
  const started = performance.now();
  assert.throws(() => run('1.1', `${' '.repeat(200000)}x${' '.repeat(200000)}`), code('xml_invalid'));
  assert.ok(performance.now() - started < 1500, 'недоверенное значение флага разбирается за линейное время');
});

test('Fault 1.1 — единственные faultcode (разрешимый QName) и faultstring нужной формы по порядку; дефектный Fault не типизируется (200 — xml_invalid, 5xx — http_status), текста нет', () => {
  const wrap = (inner: string) => `<s:Fault>${inner}</s:Fault>`;
  const bad = ['', '<faultcode>s:Server</faultcode>', '<faultstring>t</faultstring>', '<faultcode>q:Server</faultcode><faultstring>t</faultstring>', '<faultcode></faultcode><faultstring>t</faultstring>', '<faultcode>a b</faultcode><faultstring>t</faultstring>',
    '<faultcode><x/></faultcode><faultstring>t</faultstring>', '<faultcode>s:S</faultcode><faultstring><x/></faultstring>', '<faultstring>t</faultstring><faultcode>s:S</faultcode>', '<faultcode>s:S</faultcode><faultcode>s:S</faultcode><faultstring>t</faultstring>',
    '<faultcode>s:S</faultcode><faultstring>t</faultstring><faultstring>t</faultstring>', '<faultcode>s:S</faultcode><faultstring>t</faultstring><faultactor><x/></faultactor>', '<faultcode>s:S</faultcode><faultstring>t</faultstring><detail/><faultactor>a</faultactor>',
    '<faultcode>s:S</faultcode><faultstring>t</faultstring><unknown/>', '<faultcode>s:S</faultcode><faultstring>t</faultstring>junk'];
  for (const inner of bad) {
    const xml = envelope({ version: '1.1', body: wrap(inner) });
    assert.throws(() => decodeSoap(binding('1.1'), reply(xml, '1.1', 200), XML_BUDGET), code('xml_invalid'), inner);
    assert.throws(() => decodeSoap(binding('1.1'), reply(xml, '1.1', 500), XML_BUDGET), code('http_status'), inner);
  }
  const good = ['<faultcode>s:Server</faultcode><faultstring>t</faultstring>', '<faultcode>Server</faultcode><faultstring/>', '<faultcode>s:S</faultcode><faultstring xml:lang="ru">t</faultstring><faultactor>a</faultactor><detail><x/></detail>',
    '<faultcode> s:S </faultcode><faultstring>t</faultstring><q:extra xmlns:q="urn:q"/>'];
  for (const inner of good) assert.equal((decodeSoap(binding('1.1'), reply(envelope({ version: '1.1', body: wrap(inner) }), '1.1', 500), XML_BUDGET) as SoapFault).fault, true, inner);
});

test('Fault 1.2 — единственный Value без вложенных элементов и с разрешимым QName, Reason с Text и xml:lang, Subcode рекурсивно; дефект — не Fault', () => {
  const E = (inner: string) => envelope({ version: '1.2', body: `<s:Fault>${inner}</s:Fault>` });
  const code12 = (value = '<s:Value>s:Receiver</s:Value>') => `<s:Code>${value}</s:Code>`;
  const reason = (texts = '<s:Text xml:lang="en">t</s:Text>') => `<s:Reason>${texts}</s:Reason>`;
  const bad = [
    '', code12(), reason(), `${reason()}${code12()}`, `${code12('')}${reason()}`, `${code12('<s:Value>s:Sender</s:Value><s:Value>s:Sender</s:Value>')}${reason()}`, `${code12('<s:Value><x/></s:Value>')}${reason()}`,
    `${code12('<s:Value>q:R</s:Value>')}${reason()}`, `${code12('<s:Value></s:Value>')}${reason()}`, `${code12('<s:Value>s:Sender</s:Value><s:Subcode/>')}${reason()}`, `${code12('<s:Value>s:Sender</s:Value><s:Subcode><s:Value>q:x</s:Value></s:Subcode>')}${reason()}`,
    `${code12('<s:Value>s:Sender</s:Value><x/>')}${reason()}`, `${code12()}${reason('')}`, `${code12()}${reason('<s:Text>t</s:Text>')}`, `${code12()}${reason('<s:Text xml:lang="en"><x/></s:Text>')}`,
    `${code12()}${reason('<s:Text xml:lang="en">t</s:Text><other/>')}`, `${code12()}${reason()}<s:Node><x/></s:Node>`, `${code12()}${reason()}<s:Role>r</s:Role><s:Node>n</s:Node>`, `${code12()}${reason()}<unknown/>`, `${code12()}${reason()}<s:Detail/><s:Detail/>`,
  ];
  for (const inner of bad) {
    assert.throws(() => decodeSoap(binding('1.2'), reply(E(inner), '1.2', 200), XML_BUDGET), code('xml_invalid'), inner);
    assert.throws(() => decodeSoap(binding('1.2'), reply(E(inner), '1.2', 500), XML_BUDGET), code('http_status'), inner);
  }
  const good: [string, string] = [`${code12()}${reason()}`, `${code12('<s:Value>s:Sender</s:Value><s:Subcode><s:Value>x</s:Value><s:Subcode><s:Value>y</s:Value></s:Subcode></s:Subcode>')}${reason('<s:Text xml:lang="ru">а</s:Text><s:Text xml:lang="en">a</s:Text>')}<s:Node>n</s:Node><s:Role>r</s:Role><s:Detail><x/></s:Detail>`];
  for (const inner of good) assert.deepEqual(decodeSoap(binding('1.2'), reply(E(inner), '1.2', 500), XML_BUDGET), { fault: true, version: '1.2', httpStatus: 500 });
  const result = JSON.stringify(decodeSoap(binding('1.2'), reply(E(good[0]), '1.2', 500), XML_BUDGET));
  assert.equal(result.includes('t'.repeat(1) + 'SYNTHETIC'), false);
});

test('Content-Type разбирается целиком и ограниченно — quoted-string, повторный и пустой charset, искажённая форма отклоняются; чужая версия — soap_version_mismatch', () => {
  const run = (contentType: string, version: SoapVersion = '1.1', status = 200, xml = envelope({ version, body: ok(version) })) => decodeSoap(binding(version), { status, contentType, body: bytes(xml) }, XML_BUDGET) as XmlNode;   // `as`: без Fault ответ — элемент Body
  for (const good of ['text/xml', 'TEXT/XML; charset=utf-8', 'text/xml;charset=UTF-8', 'text/xml ; charset="utf-8"', 'text/xml; charset="ut\\f-8"', 'text/xml; action="a;b"; charset=utf-8', 'text/xml; foo=bar; charset=utf-8', 'text/xml; charset=utf-8 ']) {
    assert.equal(run(good).name.local, 'GetHolidaysResponse', good);
  }
  for (const good of ['application/soap+xml', 'application/soap+xml; charset=utf-8; action="http://x/y"', 'application/soap+xml;action="x";charset="UTF-8"']) assert.equal(run(good, '1.2').name.local, 'GetHolidaysResponse', good);
  const bad = ['text/xml; charset=""', 'text/xml; charset=utf-8; charset=utf-8', 'text/xml; charset=utf-8; CHARSET=latin1', 'text/xml; charset=latin1', 'text/xml;', 'text/xml; ;', 'text/xml; charset', 'text/xml; charset=', 'text/xml; charset="utf-8', 'text/xml; a=b c',
    'text/xml charset=utf-8', 'text/', '/xml', 'text', 'text/xml; charset=utf-8;;', 'text/xml; "x"=y', 'text/xml; charset=utf\u00e9-8', 'text/xml; charset="a\u0001b"', 'text/xml; charset="x\\', `text/xml; ${'a=b; '.repeat(200)}`, 'text/xml, text/html', 'text/html', ''];
  for (const contentType of bad) {
    assert.throws(() => run(contentType), code('xml_invalid'), contentType);
    assert.throws(() => run(contentType, '1.1', 500), code('http_status'), contentType);
  }
  assert.throws(() => run('application/soap+xml; charset=utf-8'), code('soap_version_mismatch'));
  assert.throws(() => run('text/xml', '1.2'), code('soap_version_mismatch'));
  assert.throws(() => run('application/soap+xml; charset=utf-8', '1.1', 500), code('soap_version_mismatch'), 'чужая версия приоритетнее статуса');
  const started = performance.now();
  assert.throws(() => run(`text/xml; charset="${'\\"'.repeat(100000)}`), code('xml_invalid'));
  assert.ok(performance.now() - started < 1000, 'длина Content-Type ограничена до разбора');
});

test('верхний Code/Value Fault 1.2 — только стандартные коды SOAP 1.2 в пространстве SOAP 1.2; Subcode расширяем; Fault 1.1 faultcode — разрешимый QName', () => {
  const E = (value: string, extra = '') => envelope({ version: '1.2', body: `<s:Fault><s:Code><s:Value>${value}</s:Value>${extra}</s:Code><s:Reason><s:Text xml:lang="en">t</s:Text></s:Reason></s:Fault>` });
  for (const name of ['VersionMismatch', 'MustUnderstand', 'DataEncodingUnknown', 'Sender', 'Receiver']) {
    assert.equal((decodeSoap(binding('1.2'), reply(E(`s:${name}`), '1.2', 500), XML_BUDGET) as SoapFault).fault, true, name);
  }
  for (const value of ['s:R', 's:Server', 's:sender', 'Receiver', 'q:Receiver', 'x:Receiver', 's:Receiver:x', ' ']) {
    const xml = value.startsWith('x:') ? E(value).replace('<s:Envelope', '<s:Envelope xmlns:x="urn:x"') : E(value);
    assert.throws(() => decodeSoap(binding('1.2'), reply(xml, '1.2', 200), XML_BUDGET), code('xml_invalid'), value);
    assert.throws(() => decodeSoap(binding('1.2'), reply(xml, '1.2', 500), XML_BUDGET), code('http_status'), value);
  }
  assert.equal((decodeSoap(binding('1.2'), reply(E('s:Sender', '<s:Subcode><s:Value>x:Custom</s:Value></s:Subcode>').replace('<s:Envelope', '<s:Envelope xmlns:x="urn:x"'), '1.2', 500), XML_BUDGET) as SoapFault).fault, true, 'Subcode — расширяемый QName');
  assert.equal((decodeSoap(binding('1.1'), reply(envelope({ version: '1.1', body: '<s:Fault><faultcode>x:Custom</faultcode><faultstring>t</faultstring></s:Fault>' }).replace('<s:Envelope', '<s:Envelope xmlns:x="urn:x"'), '1.1', 500), XML_BUDGET) as SoapFault).fault, true);
});

test('пространство имён каждого блока Header проверяется и без mustUnderstand — неквалифицированный непосредственный блок — структурная ошибка (в том числе при валидном Fault)', () => {
  for (const version of ['1.1', '1.2'] as const) {
    for (const header of ['<X/>', '<X xmlns="">t</X>', `<X e:mustUnderstand="0" xmlns:e="${ENVELOPE_NS[version]}"/>`, '<h:Ok xmlns:h="urn:h"/><X/>']) {
      assert.throws(() => decodeSoap(binding(version), withHeader(version, header, ok(version), 200), XML_BUDGET), code('xml_invalid'), `${version} ${header}`);
      assert.throws(() => decodeSoap(binding(version), withHeader(version, header, goodFault(version), 200), XML_BUDGET), code('xml_invalid'), `Fault ${version} ${header}`);
      assert.throws(() => decodeSoap(binding(version), withHeader(version, header, goodFault(version), 500), XML_BUDGET), code('http_status'), `Fault 500 ${version} ${header}`);
    }
    assert.equal((decodeSoap(binding(version), withHeader(version, '<h:X xmlns:h="urn:h"/><Y xmlns="urn:y"/>', ok(version), 200), XML_BUDGET) as XmlNode).name.local, 'GetHolidaysResponse', 'квалифицированные блоки допустимы');
  }
});

test('quoted-pair в Content-Type — экранировать можно HTAB, SP и видимые символы; управляющие и DEL запрещены', () => {
  const run = (contentType: string) => decodeSoap(binding('1.1'), { status: 200, contentType, body: bytes(envelope({ version: '1.1', body: ok('1.1') })) }, XML_BUDGET) as XmlNode;   // `as`: без Fault ответ — элемент Body
  for (const good of ['text/xml; a="x\\ y"; charset=utf-8', 'text/xml; a="x\\\ty"; charset=utf-8', 'text/xml; a="\\""; charset=utf-8', 'text/xml; a="\\\\"; charset=utf-8', 'text/xml; a="\\\u00e9"; charset=utf-8']) assert.equal(run(good).name.local, 'GetHolidaysResponse', JSON.stringify(good));
  for (const control of ['\u0000', '\u0001', '\u001f', '\u007f', '\n', '\r']) assert.throws(() => run(`text/xml; a="x\\${control}y"; charset=utf-8`), code('xml_invalid'), JSON.stringify(control));
});

test('порядок — структурный отказ (неверный responseQName, дефектный Fault, неквалифицированный Header) первее неподдержанного обязательного заголовка; валидный Fault и не-Fault 4xx/5xx сохраняют прежние коды', () => {
  for (const version of ['1.1', '1.2'] as const) {
    assert.throws(() => decodeSoap(binding(version), withHeader(version, required(version), '<Other xmlns="urn:o"/>', 200), XML_BUDGET), code('xml_invalid'));
    assert.throws(() => decodeSoap(binding(version), withHeader(version, required(version), ok(version), 200), XML_BUDGET), code('soap_header_unsupported'));
    assert.throws(() => decodeSoap(binding(version), withHeader(version, required(version), '<Other xmlns="urn:o"/>', 500), XML_BUDGET), code('http_status'));
    assert.equal((decodeSoap(binding(version), withHeader(version, required(version), goodFault(version), 500), XML_BUDGET) as SoapFault).fault, true);
  }
});
test('служебные атрибуты Envelope/Header/Body выбранной версии — квалифицированные и не из пространства конверта (env:encodingStyle на Body 1.2 запрещён); на Body 1.1 допустимы любые', () => {
  const E = { '1.1': ENVELOPE_NS['1.1'], '1.2': ENVELOPE_NS['1.2'] };
  const doc = (version: SoapVersion, { envelope: ea = '', header: ha = null, body: ba = '', content = ok(version) }: Parts) =>
    `<s:Envelope xmlns:s="${E[version]}" xmlns:x="urn:x" ${ea}>${ha === null ? '' : `<s:Header ${ha}/>`}<s:Body ${ba}>${content}</s:Body></s:Envelope>`;
  const run = (version: SoapVersion, parts: Parts, status = 200) => decodeSoap(binding(version), reply(doc(version, parts), version, status), XML_BUDGET) as XmlNode;   // `as`: без Fault ответ — элемент Body
  const enc = (version: SoapVersion) => `s:encodingStyle="http://www.w3.org/2003/05/soap-encoding"`;
  for (const version of ['1.1', '1.2'] as const) {
    assert.equal(run(version, { envelope: 'x:a="1" xml:lang="ru"', header: 'x:b="2"', body: 'x:c="3"' }).name.local, 'GetHolidaysResponse', `${version}: квалифицированные чужие атрибуты допустимы`);
    for (const parts of [{ envelope: 'a="1"' }, { header: 'a="1"' }, ...(version === '1.2' ? [{ envelope: enc(version) }, { header: enc(version) }] : []), { envelope: 's:mustUnderstand="1"' }]) {
      assert.throws(() => run(version, parts), code('xml_invalid'), `${version} ${JSON.stringify(parts)}`);
      assert.throws(() => run(version, { ...parts, content: goodFault(version) }, 500), code('http_status'), `Fault ${version} ${JSON.stringify(parts)}`);
    }
  }
  assert.throws(() => run('1.2', { body: enc('1.2') }), code('xml_invalid'), 'SOAP 1.2: env:encodingStyle на Body — отказ');
  assert.throws(() => run('1.2', { body: enc('1.2'), content: goodFault('1.2') }, 500), code('http_status'));
  assert.throws(() => run('1.2', { body: 'a="1"' }), code('xml_invalid'), 'SOAP 1.2: неквалифицированный атрибут на Body');
  assert.equal(run('1.1', { body: enc('1.1') }).name.local, 'GetHolidaysResponse', 'SOAP 1.1: на Body допустимы любые атрибуты');
  assert.equal(run('1.1', { body: 'a="1"' }).name.local, 'GetHolidaysResponse');
  assert.equal(run('1.2', { body: enc('1.2').replace('s:encodingStyle', 'x:encodingStyle') }).name.local, 'GetHolidaysResponse', 'то же локальное имя в чужом пространстве допустимо');
});

test('xml:lang у Reason/Text — BCP 47-подобная метка (основной язык 2–8 букв, подметки до 8 букв/цифр) либо пустая строка; недопустимая — не Fault (HTTP 200 и 500)', () => {
  const fault = (lang: string) => envelope({ version: '1.2', body: `<s:Fault><s:Code><s:Value>s:Receiver</s:Value></s:Code><s:Reason><s:Text xml:lang="${lang}">t</s:Text></s:Reason></s:Fault>` });
  for (const good of ['en', 'en-US', 'ru', 'zh-Hant-CN', 'de-1996', 'abcdefgh-12345678', 'sl-rozaj-biske', '']) {
    assert.equal((decodeSoap(binding('1.2'), reply(fault(good), '1.2', 500), XML_BUDGET) as SoapFault).fault, true, JSON.stringify(good));
  }
  for (const bad of ['not a tag!', 'a', 'toolongprimary', 'en-', 'en--US', 'en-US-toolongsub', 'en_US', 'ru RU', ' en', 'en ', '-en', 'e1', 'en-U$', '1234', 'en-\u00e9']) {
    assert.throws(() => decodeSoap(binding('1.2'), reply(fault(bad), '1.2', 500), XML_BUDGET), code('http_status'), JSON.stringify(bad));
    assert.throws(() => decodeSoap(binding('1.2'), reply(fault(bad), '1.2', 200), XML_BUDGET), code('xml_invalid'), JSON.stringify(bad));
  }
  const started = performance.now();
  assert.throws(() => decodeSoap(binding('1.2'), reply(fault(`en${'-a'.repeat(200000)}!`), '1.2', 500), XML_BUDGET), code('http_status'));
  assert.ok(performance.now() - started < 1500, 'разбор метки линейный');
});
test('SOAP 1.1 допускает {1.1}encodingStyle на Envelope и Header (в том числе пустое значение); контейнеры SOAP 1.2 — нет (парные проверки HTTP 200 и 500)', () => {
  const doc = (version: SoapVersion, envelopeAttr: string, headerAttr: string) => `<s:Envelope xmlns:s="${ENVELOPE_NS[version]}" ${envelopeAttr}><s:Header ${headerAttr}/><s:Body>${ok(version)}</s:Body></s:Envelope>`;
  const run = (version: SoapVersion, e: string, h: string, status = 200, body: string | null = null) => decodeSoap(binding(version), reply(body ?? doc(version, e, h), version, status), XML_BUDGET);
  for (const value of ['', 'http://schemas.xmlsoap.org/soap/encoding/', 'urn:x']) {
    const attr = `s:encodingStyle="${value}"`;
    assert.equal((run('1.1', attr, '') as XmlNode).name.local, 'GetHolidaysResponse', `1.1 Envelope «${value}»`);
    assert.equal((run('1.1', '', attr) as XmlNode).name.local, 'GetHolidaysResponse', `1.1 Header «${value}»`);
    assert.equal((run('1.1', attr, attr) as XmlNode).name.local, 'GetHolidaysResponse', '1.1 оба');
    const fault = `<s:Envelope xmlns:s="${ENVELOPE_NS['1.1']}" ${attr}><s:Header ${attr}/><s:Body>${goodFault('1.1')}</s:Body></s:Envelope>`;
    assert.equal((run('1.1', '', '', 500, fault) as SoapFault).fault, true, '1.1 Fault на HTTP 500');
    for (const [e, h] of [[attr, ''], ['', attr]] as const) {
      assert.throws(() => run('1.2', e, h), code('xml_invalid'), `1.2 «${value}»`);
      assert.throws(() => run('1.2', e, h, 500), code('http_status'), `1.2 «${value}» на 500`);
    }
  }
  assert.throws(() => run('1.1', 's:actor="x"', ''), code('xml_invalid'), 'прочие атрибуты пространства конверта 1.1 на Envelope по-прежнему недопустимы');
  assert.throws(() => run('1.1', '', 'a="1"'), code('xml_invalid'));
});

test('языковая метка BCP 47 — private use (x-…) и grandfathered (i-…, en-GB-oed, zh-min-nan) допустимы; невалидные — нет (Fault на HTTP 500 и 200)', () => {
  const fault = (lang: string) => envelope({ version: '1.2', body: `<s:Fault><s:Code><s:Value>s:Receiver</s:Value></s:Code><s:Reason><s:Text xml:lang="${lang}">t</s:Text></s:Reason></s:Fault>` });
  const good = ['x-test', 'X-Test', 'x-a-b', 'i-klingon', 'I-KLINGON', 'i-default', 'en-GB-oed', 'sgn-BE-FR', 'art-lojban', 'zh-min-nan', 'zh-xiang', 'en', 'en-US', 'es-419', 'zh-yue-HK', 'zh-cmn-Hans-CN', 'zh-Hant-CN', 'de-1996', 'sl-rozaj-biske', 'de-CH-1901', 'en-a-bbb-x-a-ccc', 'en-US-u-islamcal', 'en-x-private', 'abcdefgh-12345678', 'qaa-Qaaa-QM-x-southern', 'ab', ''];
  for (const lang of good) assert.equal((decodeSoap(binding('1.2'), reply(fault(lang), '1.2', 500), XML_BUDGET) as SoapFault).fault, true, JSON.stringify(lang));
  const bad = ['not a tag!', 'x', 'x-', 'x--a', 'x-toolongsegment', 'i-', 'i-bogus', 'i', 'a', 'e1', '1234', 'en-', 'en--US', 'en-US-toolongsub', 'en_US', ' en', 'en ', '-en', 'en-U$', 'en-a', 'en-a-b', 'en-x', 'en-12', 'en-US-US', 'en-GB-oed-x', 'toolongprimary', 'zh-min-x', 'x-test-', 'en-\u00e9', 'en-US-x-'];
  for (const lang of bad) {
    assert.throws(() => decodeSoap(binding('1.2'), reply(fault(lang), '1.2', 500), XML_BUDGET), code('http_status'), JSON.stringify(lang));
    assert.throws(() => decodeSoap(binding('1.2'), reply(fault(lang), '1.2', 200), XML_BUDGET), code('xml_invalid'), JSON.stringify(lang));
  }
  const started = performance.now();
  assert.throws(() => decodeSoap(binding('1.2'), reply(fault(`en${'-abcd'.repeat(100000)}!`), '1.2', 500), XML_BUDGET), code('http_status'));
  assert.throws(() => decodeSoap(binding('1.2'), reply(fault(`x${'-a'.repeat(200000)}-`), '1.2', 500), XML_BUDGET), code('http_status'));
  assert.ok(performance.now() - started < 2000, 'разбор метки линейный');
});