// Ограниченный namespace-aware разборщик XML 1.0 (src/kernel/xml.ts). Ожидания записаны независимо от разборщика (литералы и уравнения счёта).
import assert from 'node:assert/strict';
import test from 'node:test';
import type { LimitInfo, XmlAttr, XmlBudget, XmlNode } from '../contracts/kernel.d.mts';
import { KernelError } from '../src/kernel/errors.ts';
import { parseXml, resolveQName } from '../src/kernel/xml.ts';

type Limited = KernelError & { limit: LimitInfo };
// `as` ниже: форма разобранного документа известна по входу теста (два дочерних узла; хотя бы один атрибут)
type WithChildren = XmlNode & { content: [XmlNode, XmlNode] };
type OneAttr = [XmlAttr, ...XmlAttr[]];

const BUDGET: XmlBudget = { maxDepth: 64, maxNodes: 1000 };
const bytes = (text: string) => new TextEncoder().encode(text);
const parse = (text: string, budget: XmlBudget = BUDGET) => parseXml(bytes(text), budget);
const q = (uri: string, local: string) => ({ uri, local });
const rejects = (input: string | Uint8Array, code = 'xml_invalid', budget: XmlBudget = BUDGET) => {
  const source = typeof input === 'string' ? bytes(input) : input;
  assert.throws(() => parseXml(source, budget), (error) => error instanceof KernelError && error.code === code && error.phase === 'method' && error.closeState === 'not_attempted', String(input).slice(0, 60));
};

test('дерево: QName по URI, пространство по умолчанию, префиксы, атрибуты без префикса вне пространства, xml:lang', () => {
  const root = parse('<?xml version="1.0" encoding="utf-8"?><a xmlns="urn:d" xmlns:p="urn:p" id="1" p:id="2" xml:lang="ru"><b/><p:c xmlns="">t</p:c></a>') as WithChildren;
  assert.deepEqual(root.name, q('urn:d', 'a'));
  assert.deepEqual(root.attrs, [
    { name: q('', 'id'), value: '1' }, { name: q('urn:p', 'id'), value: '2' }, { name: q('http://www.w3.org/XML/1998/namespace', 'lang'), value: 'ru' },
  ]);
  assert.deepEqual(root.content[0].name, q('urn:d', 'b'));
  assert.deepEqual(root.content[1].name, q('urn:p', 'c'));
  assert.deepEqual(root.content[1].content, ['t']);
  assert.ok(Object.isFrozen(root) && Object.isFrozen(root.attrs) && Object.isFrozen(root.content) && Object.isFrozen(root.name));
});

test('xmlns приватен: объявления не попадают в attrs, а контекст виден только через resolveQName', () => {
  const root = parse('<a xmlns="urn:d" xmlns:p="urn:p" p:t="x"><b xmlns:p="urn:other"/></a>') as WithChildren;
  assert.equal(root.attrs.length, 1);
  assert.deepEqual(resolveQName(root, 'p:x'), q('urn:p', 'x'));
  assert.deepEqual(resolveQName(root.content[0], 'p:x'), q('urn:other', 'x'));
  assert.deepEqual(resolveQName(root, 'plain'), q('urn:d', 'plain'), 'без префикса — пространство по умолчанию');
  assert.deepEqual(resolveQName(root, '  p:x \n'), q('urn:p', 'x'), 'пробелы по XSD схлопываются');
  assert.deepEqual(parse('<a/>').content, []);
  assert.deepEqual(resolveQName(parse('<a/>'), 'plain'), q('', 'plain'));
  assert.deepEqual(resolveQName((parse('<a xmlns="urn:d"><b xmlns=""/></a>') as WithChildren).content[0], 'x'), q('', 'x'), 'xmlns="" снимает пространство');
  assert.deepEqual(resolveQName(root, 'xml:lang'), q('http://www.w3.org/XML/1998/namespace', 'lang'));
  for (const bad of ['q:x', '', 'a:b:c', ':x', 'x:', '1a', 'a b']) assert.throws(() => resolveQName(root, bad), (e: KernelError) => e.code === 'xml_invalid', bad);
  assert.throws(() => resolveQName({ name: q('', 'x'), attrs: [], content: [] }, 'x'), TypeError, 'узел не от parseXml');
  assert.throws(() => resolveQName(root, 5 as never), TypeError);   // `as never`: намеренно неверный тип аргумента
});

test('атрибуты: уникальность по раскрытому имени (разные префиксы одного URI — дубликат), дубликат буквального имени', () => {
  rejects('<a xmlns:p="urn:x" xmlns:q="urn:x" p:t="1" q:t="2"/>');
  rejects('<a t="1" t="2"/>');
  rejects('<a xmlns:p="urn:x" p:t="1" p:t="2"/>');
  assert.equal(parse('<a xmlns:p="urn:x" xmlns:q="urn:y" p:t="1" q:t="2"/>').attrs.length, 2, 'одно имя в разных пространствах допустимо');
  assert.equal(parse('<a xmlns:p="urn:x" t="1" p:t="2"/>').attrs.length, 2, 'без префикса вне пространства');
});

test('правила пространств: неразрешимый префикс, xmlns:p="", xml и xmlns зарезервированы, дубли объявлений', () => {
  rejects('<p:a/>');
  rejects('<a p:t="1"/>');
  rejects('<a xmlns:p=""/>');
  rejects('<a xmlns:xmlns="urn:x"/>');
  rejects('<a xmlns:xml="urn:x"/>');
  rejects('<a xmlns:p="http://www.w3.org/XML/1998/namespace"/>');
  rejects('<a xmlns="http://www.w3.org/2000/xmlns/"/>');
  rejects('<a xmlns="http://www.w3.org/XML/1998/namespace"/>');
  rejects('<a xmlns:p="urn:x" xmlns:p="urn:y"/>');
  rejects('<a:b:c xmlns:a="urn:x"/>');
  rejects('<:a/>');
  rejects('<a xmlns:="urn:x"/>');
  assert.doesNotThrow(() => parse('<a xmlns:xml="http://www.w3.org/XML/1998/namespace"/>'));
});

test('ссылки раскрываются один раз; числовые ссылки; CDATA — текст; смежные участки склеиваются, порядок смешанного содержимого сохраняется', () => {
  assert.deepEqual(parse('<a>&amp;lt;&#38;#60;&lt;&gt;&quot;&apos;&#x41;&#66;&#x1F600;</a>').content, ['&lt;&#60;<>"\'AB😀']);
  assert.deepEqual(parse('<a>x<b/>y<![CDATA[<z>&amp;]]><c/>w</a>').content.map((item) => (typeof item === 'string' ? item : item.name.local)), ['x', 'b', 'y<z>&amp;', 'c', 'w']);
  assert.deepEqual(parse('<a>a<!--c-->b<![CDATA[]]>c</a>').content, ['abc']);
  assert.equal((parse('<a q="&lt;&amp;&#9;&#10;&#13;&quot;"/>').attrs as OneAttr)[0].value, '<&\t\n\r"');
  assert.equal((parse("<a q='a&apos;b\"c'/>").attrs as OneAttr)[0].value, 'a\'b"c');
});

test('комментарий не склеивает половины ссылки; недопустимые ссылки и сегменты отклоняются', () => {
  rejects('<a>&am<!--x-->p;</a>');
  rejects('<a>&#1<!--x-->0;</a>');
  rejects('<a>&amp<!---->;</a>');
  for (const bad of ['&;', '&unknown;', '&#;', '&#x;', '&#xZ;', '&#0;', '&#1;', '&#xD800;', '&#xFFFE;', '&#x110000;', '&amp', '& ', '&#12345678;']) rejects(`<a>${bad}</a>`);
  rejects('<a>x]]>y</a>');
  rejects('<a q="&bad;"/>');
  rejects('<a q="<"/>');
  rejects('<a q=1/>');
  rejects('<a q/>');
  rejects('<a q="x"r="y"/>');
  assert.deepEqual(parse('<a><!-- ok -->t<!--c--></a>').content, ['t']);
  rejects('<a><!-- a -- b --></a>');
  rejects('<a><!-- a ---></a>');
  rejects('<a><!-- unclosed</a>');
  rejects('<a><![CDATA[ unclosed</a>');
});

test('CR и CRLF нормализуются к LF, а &#13; сохраняется; литеральные табуляция и LF в атрибуте — пробелы', () => {
  assert.deepEqual(parse('<a>x\r\ny\rz\n</a>').content, ['x\ny\nz\n']);
  assert.deepEqual(parse('<a>x&#13;&#10;y</a>').content, ['x\r\ny']);
  assert.deepEqual(parse('<a><![CDATA[p\r\nq]]></a>').content, ['p\nq']);
  assert.equal((parse('<a q="1\t2\r\n3\n4"/>').attrs as OneAttr)[0].value, '1 2 3 4');
  assert.equal((parse('<a q="1&#9;2&#13;3&#10;4"/>').attrs as OneAttr)[0].value, '1\t2\r3\n4');
});

test('Unicode: U+2028/U+2029, астральные символы и BOM допустимы; управляющие символы, U+FFFE и одиночные суррогаты — нет', () => {
  assert.deepEqual(parse('<a>\u2028\u2029\u0085😀Ё</a>').content, ['\u2028\u2029\u0085😀Ё']);
  assert.deepEqual(parseXml(new Uint8Array([0xef, 0xbb, 0xbf, ...bytes('<a>x</a>')]), BUDGET).content, ['x']);
  for (const bad of ['\u0001', '\u0008', '\u000b', '\u000c', '\u001f', '\ufffe', '\uffff']) rejects(`<a>${bad}</a>`);
  rejects('<a q="\u0001"/>');
});

test('UTF-8 строгий: недопустимые последовательности, CESU-суррогаты, обрезанная последовательность и UTF-16 отклоняются', () => {
  const head = [...bytes('<a>')];
  const tail = [...bytes('</a>')];
  for (const raw of [[0xff], [0xc0, 0x80], [0xed, 0xa0, 0x80], [0xe2, 0x82], [0xf8, 0x88, 0x80, 0x80, 0x80], [0x80]]) rejects(new Uint8Array([...head, ...raw, ...tail]));
  rejects(new Uint8Array([0xff, 0xfe, 0x3c, 0x00, 0x61, 0x00, 0x2f, 0x00, 0x3e, 0x00]));
  rejects(new Uint8Array(0));
});

test('один корень и строение документа: два корня, текст вне корня, пустой документ, несовпадающие и незакрытые теги', () => {
  for (const bad of ['', '   ', 'text', '<a/><b/>', '<a/>x', '<a/><!--c--><b/>', '<a>', '<a><b></a></b>', '<a></b>', '<a><b></a>', '</a>', '<a></a></a>', '< a/>', '<a/ >', '<1a/>', '<a b="1"', '<a', '<a><', '<a></a']) rejects(bad);
  assert.doesNotThrow(() => parse('  <!--before--> \n<a/> <!--after--> \n'));
  rejects('<a/>\u0000');
  assert.deepEqual(parse('<a></a >').content, []);
  rejects('<a:b xmlns:a="urn:x"></a:c>');
  rejects('<a xmlns:p="urn:x"><p:b></b></a>');
});

test('запрещено: DTD, сущности, обработка инструкций, объявление не первым, не UTF-8, версия не 1.0', () => {
  rejects('<!DOCTYPE a><a/>');
  rejects('<!DOCTYPE a [<!ENTITY x "y">]><a>&x;</a>');
  rejects('<?xml version="1.0"?><!DOCTYPE a SYSTEM "http://127.0.0.1/x.dtd"><a/>');
  rejects('<a>&x;</a>');
  rejects('<a><!DOCTYPE b></a>');
  rejects('<a><?pi x?></a>');
  rejects('<?pi x?><a/>');
  rejects('<a/><?pi?>');
  rejects(' <?xml version="1.0"?><a/>');
  rejects('<?xml version="1.1"?><a/>');
  rejects('<?xml version="1.0" encoding="windows-1251"?><a/>');
  rejects('<?xml version="1.0" encoding="UTF-16"?><a/>');
  rejects('<?xml encoding="utf-8"?><a/>');
  rejects('<?xml version="1.0" standalone="maybe"?><a/>');
  rejects('<?xml version="1.0" ?><?xml version="1.0"?><a/>');
  assert.doesNotThrow(() => parse('<?xml version="1.0" encoding="UTF-8" standalone="yes" ?><a/>'));
  assert.doesNotThrow(() => parse("<?xml version='1.0' encoding='utf-8'?>\n<a/>"));
});

test('бюджет узлов: элементы, атрибуты, объявления xmlns, текстовые, CDATA и комментарные участки считаются точно, проверка до накопления', () => {
  // a(1) + xmlns(1) + xmlns:p(1) + p:x(1) + текст(1) = 5
  const doc = '<a xmlns="u" xmlns:p="v" p:x="1">t</a>';
  assert.doesNotThrow(() => parse(doc, { maxDepth: 8, maxNodes: 5 }));
  assert.throws(() => parse(doc, { maxDepth: 8, maxNodes: 4 }), (e: Limited) => e.code === 'xml_nodes_limit' && e.limit.name === 'xml-max-nodes' && e.limit.max === 4 && e.limit.actual === 5 && e.limit.atLeast === true);
  // a(1) + текст(1) + комментарий(1) + текст(1) + CDATA(1) = 5
  const mixed = '<a>x<!--c-->y<![CDATA[z]]></a>';
  assert.doesNotThrow(() => parse(mixed, { maxDepth: 8, maxNodes: 5 }));
  rejects(mixed, 'xml_nodes_limit', { maxDepth: 8, maxNodes: 4 });
  // комментарии вне корня тоже считаются
  assert.doesNotThrow(() => parse('<!--1--><a/><!--2-->', { maxDepth: 8, maxNodes: 3 }));
  rejects('<!--1--><a/><!--2-->', 'xml_nodes_limit', { maxDepth: 8, maxNodes: 2 });
  // широкий документ: отказ приходит сразу, не после накопления миллиона узлов
  const wide = `<a>${'<b/>'.repeat(300000)}</a>`;
  const started = performance.now();
  rejects(wide, 'xml_nodes_limit', { maxDepth: 8, maxNodes: 100 });
  assert.ok(performance.now() - started < 2000);
});

test('бюджет глубины: ровно предел проходит, на единицу больше — xml_depth_limit; глубокая вложенность не исчерпывает стек', () => {
  const nested = (n: number) => '<a>'.repeat(n) + '</a>'.repeat(n);
  assert.doesNotThrow(() => parse(nested(3), { maxDepth: 3, maxNodes: 100 }));
  assert.throws(() => parse(nested(4), { maxDepth: 3, maxNodes: 100 }), (e: Limited) => e.code === 'xml_depth_limit' && e.limit.name === 'xml-max-depth' && e.limit.max === 3 && e.limit.actual === 4 && e.limit.atLeast === true);
  rejects(nested(200000), 'xml_depth_limit', { maxDepth: 64, maxNodes: 1000000 });
  rejects('<a><b><c/></b></a>', 'xml_depth_limit', { maxDepth: 2, maxNodes: 100 });
});

test('ошибки без токенов входа: имена, префиксы, сущности и значения из документа не попадают ни в сообщение, ни в поля', () => {
  const secrets = ['SECRET-NAME', 'SECRET-PREFIX', 'SECRET-ENTITY', 'SECRET-ATTR', 'SECRET-VALUE'];
  const bad = ['<SECRET-PREFIX:SECRET-NAME/>', '<a SECRET-ATTR="SECRET-VALUE" SECRET-ATTR="2"/>', '<a>&SECRET-ENTITY;</a>', '<a><SECRET-NAME></SECRET-VALUE></a>', '<!DOCTYPE SECRET-NAME><a/>',
    '<?SECRET-NAME SECRET-VALUE?><a/>', '<a xmlns:SECRET-PREFIX=""/>', '<a><SECRET-NAME/><SECRET-NAME x="SECRET-VALUE"', `<a>${'<SECRET-NAME>'.repeat(5)}</a>`];
  for (const doc of bad) {
    try {
      parse(doc, { maxDepth: 3, maxNodes: 1000 });
      assert.fail(`ожидался отказ: ${doc}`);
    } catch (error) {
      assert.ok(error instanceof KernelError, doc);
      const shown = JSON.stringify({ ...error, message: error.message, name: error.name, stack: String(error.stack).split('\n')[0] });
      for (const secret of secrets) assert.ok(!shown.includes(secret), `${secret} в ${shown}`);
    }
  }
});

test('вход и бюджет проверяются как программные ошибки: не Uint8Array, нулевой и дробный предел', () => {
  assert.throws(() => parseXml('<a/>' as never, BUDGET), TypeError);   // `as never`: намеренно неверный тип аргумента
  assert.throws(() => parseXml(bytes('<a/>'), undefined as never), TypeError);   // `as never`: намеренно неверный тип аргумента
  assert.throws(() => parseXml(bytes('<a/>'), { maxDepth: 0, maxNodes: 10 }), TypeError);
  assert.throws(() => parseXml(bytes('<a/>'), { maxDepth: 4, maxNodes: 1.5 }), TypeError);
});

test('пробелы между элементами сохраняются как текст (мешанина не теряется); пустой элемент и пустой CDATA не дают строк', () => {
  assert.deepEqual(parse('<a>\n  <b/>\n</a>').content.map((item) => (typeof item === 'string' ? item : item.name.local)), ['\n  ', 'b', '\n']);
  assert.deepEqual(parse('<a><![CDATA[]]></a>').content, []);
});

test('числовые ссылки с ведущими нулями допустимы в обеих системах без лимита длины; значения за диапазоном и нецифры отклоняются', () => {
  assert.deepEqual(parse('<a>&#0000065;&#x0000041;&#00000000000000000000000000000066;&#x000000000000000000000000000000043;</a>').content, ['AABC']);
  assert.deepEqual(parse(`<a>&#${'0'.repeat(200000)}65;&#x${'0'.repeat(200000)}41;</a>`, { maxDepth: 8, maxNodes: 10 }).content, ['AA'], 'длина записи ограничена только бюджетом входа');
  assert.deepEqual(parse('<a>&#x10FFFF;&#1114111;&#x0010ffff;</a>').content, ['\u{10ffff}'.repeat(3)]);
  for (const bad of ['&#1114112;', '&#x110000;', '&#00000000000001114112;', `&#x${'0'.repeat(50)}110000;`, '&#9999999999999999999999;', '&#xD800;', '&#00;', '&#x0;', '&#x;', '&#;', '&#x-1;', '&#1x;', '&#xG;', '&#12a;', '&#X41;', '&#+65;']) rejects(`<a>${bad}</a>`);
  assert.equal((parse('<a q="&#0000010;&#x00000000D;"/>').attrs as OneAttr)[0].value, '\n\r');
});

test('ключ атрибута по раскрытому имени — без конкатенации: имена, различающиеся лишь границей URI/local, не сталкиваются', () => {
  const root = parse('<a xmlns:p="urn:x" xmlns:q="urn:xy" p:yz="1" q:z="2"/>');
  assert.equal(root.attrs.length, 2);
  rejects('<a xmlns:p="urn:x" xmlns:q="urn:x" p:z="1" q:z="2"/>');
});