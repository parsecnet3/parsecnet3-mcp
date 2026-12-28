// Пример-тест оснастки: независимый построитель ожидаемого XML (test/helpers/expected-xml.ts).
// Эталоны — буквальные строки из принятых тестов (acceptance/holidays-loopback.test.mjs), а не вывод сериализатора испытуемого кода.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { moduleReferences, textTest } from './helpers/module-syntax.ts';
import type { FieldEntry } from './helpers/expected-xml.ts';
import { ENVELOPE_NS, NS, XSI, el, envelope, escapeAttr, escapeText, expectedHeaders, fault, request, response, serialize } from './helpers/expected-xml.ts';

const soap = 'http://schemas.xmlsoap.org/soap/envelope/';
const ns = 'http://parsec.ru/Parsec3IntergationService';

test('построитель воспроизводит буквальные тела принятых запросов (OpenSession и GetHolidays)', () => {
  assert.equal(NS, ns);
  assert.equal(ENVELOPE_NS['1.1'], soap);
  assert.equal(request({ method: 'OpenSession', fields: [['domain', ''], ['userName', 'fixture-holidays-only'], ['password', '<&SYNTH-HOLIDAYS-PASSWORD']] }),
    `<?xml version="1.0" encoding="utf-8"?><s:Envelope xmlns:s="${soap}"><s:Body><OpenSession xmlns="${ns}"><domain/><userName>fixture-holidays-only</userName><password>&lt;&amp;SYNTH-HOLIDAYS-PASSWORD</password></OpenSession></s:Body></s:Envelope>`);
  assert.equal(request({ method: 'GetHolidays', fields: [['sessionID', 'ad4241a7-0130-4083-88f2-06392c37ab16']] }),
    `<?xml version="1.0" encoding="utf-8"?><s:Envelope xmlns:s="${soap}"><s:Body><GetHolidays xmlns="${ns}"><sessionID>ad4241a7-0130-4083-88f2-06392c37ab16</sessionID></GetHolidays></s:Body></s:Envelope>`);
});

test('состояния поля различаются: пропуск, пустая строка, nil, вложенная запись, пустой массив', () => {
  const body = (fields: readonly FieldEntry[]) => request({ method: 'M', fields }).replace(/^.*<M xmlns="[^"]+"/s, '<M').replace('</s:Body></s:Envelope>', '');
  assert.equal(body([['a', undefined]]), '<M/>');                         // пропуск: нет элемента
  assert.equal(body([['a', '']]), '<M><a/></M>');                          // пустая строка
  assert.equal(body([['a', null]]), `<M><a xmlns:i="${XSI}" i:nil="true"/></M>`); // nil
  assert.equal(body([['a', 0], ['b', false]]), '<M><a>0</a><b>false</b></M>');
  assert.equal(body([['r', [['x', '1'], ['y', null]]]]), `<M><r><x>1</x><y xmlns:i="${XSI}" i:nil="true"/></r></M>`);
  assert.equal(body([['r', []]]), '<M><r/></M>');
});

test('экранирование: & < > и CR в тексте; кавычка, табуляция и перевод строки в атрибуте; регистр и пробелы сохраняются', () => {
  assert.equal(escapeText('a&b<c>d\r\ne "q"'), 'a&amp;b&lt;c&gt;d&#13;\ne "q"');
  assert.equal(escapeText('  x \t'), '  x \t');
  assert.equal(escapeAttr('"\t\n&'), '&quot;&#9;&#10;&amp;');
  assert.equal(serialize(el('e', { k: 'v"1' }, ' пробел ', el('f'), 'Ёж')), '<e k="v&quot;1"> пробел <f/>Ёж</e>');
});

test('SOAP 1.2: пространство конверта, заголовки версий, ответ и Fault со служебным маркером', () => {
  assert.match(request({ version: '1.2', method: 'M' }), /^<\?xml version="1\.0" encoding="utf-8"\?><s:Envelope xmlns:s="http:\/\/www\.w3\.org\/2003\/05\/soap-envelope"><s:Body><M xmlns=/);
  assert.deepEqual(expectedHeaders({ version: '1.1', method: 'M' }), { mediaType: 'text/xml', soapAction: `"${ns}/M"`, actionParameter: null });
  assert.deepEqual(expectedHeaders({ version: '1.2', method: 'M' }), { mediaType: 'application/soap+xml', soapAction: null, actionParameter: `${ns}/M` });
  assert.equal(response({ method: 'M', contents: '<MResult>1</MResult>' }), `<?xml version="1.0" encoding="utf-8"?><s:Envelope xmlns:s="${soap}"><s:Body><MResponse xmlns="${ns}"><MResult>1</MResult></MResponse></s:Body></s:Envelope>`);
  assert.match(fault({ version: '1.1', text: 'MARK&' }), /<faultstring>MARK&amp;<\/faultstring>/);
  assert.match(fault({ version: '1.2', text: 'MARK' }), /<s:Reason><s:Text xml:lang="en">MARK<\/s:Text>/);
  assert.equal(envelope({ body: '<B/>', header: '<H/>' }), `<?xml version="1.0" encoding="utf-8"?><s:Envelope xmlns:s="${soap}"><s:Header><H/></s:Header><s:Body><B/></s:Body></s:Envelope>`);
});

test('независимость: построитель не импортирует код src/', async () => {
  const text = await readFile(new URL('./helpers/expected-xml.ts', import.meta.url), 'utf8');
  // Ссылки на модули читаются по узлам синтаксического дерева: ни импорта, ни реэкспорта, ни import(), require и createRequire.
  assert.deepEqual(moduleReferences(text), []);
  // И прежнее текстовое правило над текстом без комментариев: ни слова import, ни require(.
  assert.equal(textTest(text, /\bimport\b|\brequire\s*\(/), false);
});
