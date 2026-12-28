// Слой кодеков XML/SOAP/типов: валидный длинный base64Binary не исчерпывает стек — кодек и схема проверяют лексику линейным проходом без рекурсии и без регулярного выражения над значением.
// Размеры: штатный и максимальный допустимый ответ SOAP (8 388 608 байт тела, --max-soap-response), пустое значение и варианты padding.
import assert from 'node:assert/strict';
import test from 'node:test';
import type { Binding, FieldDecl, HttpReply, JsonObject, LexicalEntry, LexicalView, RecordType, WireNode, XmlNode } from '../contracts/kernel.d.mts';
import type { KernelError } from '../src/kernel/errors.ts';
import { assertSchema, schemaFor, validateJson } from '../src/kernel/schema.ts';
import { decodeSoap } from '../src/kernel/soap.ts';
import { compileTypes, decodeRecord, encodeFields } from '../src/kernel/types.ts';
import { WSDL_TYPES } from '../src/kernel/wsdl-types.ts';
import { bytes, NS, q, wrapperDecl, XS, XSI } from './fixtures/kernel-xsd/wsdl-declarations.ts';

const MAX_BODY = 8388608;
const GUID = '00000000-0000-4000-8000-000000000001';

type PhotoRecord = { readonly GetPersonResult: { readonly PHOTO: string } };
const table = compileTypes(WSDL_TYPES);
const response = table.bind(wrapperDecl('GetPersonResponse'));
const VALIDATION = { maxIssues: 5, maxDepth: 16, maxSteps: 1000000 };
const XML_BUDGET = { maxDepth: 64, maxNodes: 100000 };
const binding: Binding = { version: '1.1', action: `${NS}/GetPerson`, requestQName: q('GetPerson'), responseQName: q('GetPersonResponse') };

/** Ответ GetPersonResponse с полем PHOTO (тип PersonWithPhoto из WSDL). */
function reply(photo: string): HttpReply {
  const xml = `<?xml version="1.0" encoding="utf-8"?><s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/"><s:Body><GetPersonResponse xmlns="${NS}" xmlns:i="${XSI}"><GetPersonResult i:type="PersonWithPhoto"><ID>${GUID}</ID><ORG_ID>${GUID}</ORG_ID><PHOTO>${photo}</PHOTO></GetPersonResult></GetPersonResponse></s:Body></s:Envelope>`;
  return { status: 200, contentType: 'text/xml; charset=utf-8', body: bytes(xml) };
}

/** Значение PHOTO, при котором тело ответа максимально близко к `total` байт, не превышая его. */
function photoToFit(total: number): string {
  const overhead = reply('').body.length;
  const chars = Math.floor((total - overhead) / 4) * 4;
  return Buffer.alloc((chars / 4) * 3, 7).toString('base64');
}

const wrap = (photo: string) => ({ GetPersonResult: { ID: GUID, ORG_ID: GUID, PHOTO: photo } });

test('штатный размер (≈6 МиБ байтов) — decodeSoap, decodeRecord, выходная и входная схемы принимают валидное значение без RangeError', () => {
  const photo = Buffer.alloc(6291000, 7).toString('base64');
  const { value, lexical } = decodeRecord(response, decodeSoap(binding, reply(photo), XML_BUDGET) as XmlNode) as { value: PhotoRecord; lexical: LexicalView };   // `as`: ответ 200 — узел, не Fault; корень разобран по WSDL (GetPersonResult.PHOTO — строка)
  assert.equal(value.GetPersonResult.PHOTO, photo);
  assert.equal((lexical.find((entry) => entry.binary !== undefined) as LexicalEntry & { readonly binary: Uint8Array }).binary.length, 6291000);   // `as`: запись с бинарным значением есть (проверяется длиной)
  assert.deepEqual(validateJson(schemaFor(response, 'output'), wrap(photo), VALIDATION), []);
  assert.deepEqual(validateJson(schemaFor(response, 'input'), wrap(photo), VALIDATION), []);
});

test('максимальный допустимый ответ — тело у предела 8 388 608 байт: значение принимается кодеком и схемой за линейное время', () => {
  const photo = photoToFit(MAX_BODY);
  const sent = reply(photo);
  assert.ok(sent.body.length <= MAX_BODY && sent.body.length > MAX_BODY - 400, `тело ${sent.body.length} байт`);
  const started = performance.now();
  const { value } = decodeRecord(response, decodeSoap(binding, sent, XML_BUDGET) as XmlNode) as { value: PhotoRecord; lexical: LexicalView };   // `as`: ответ 200 — узел, не Fault; корень разобран по WSDL
  assert.equal(value.GetPersonResult.PHOTO.length, photo.length);
  assert.deepEqual(validateJson(schemaFor(response, 'output'), wrap(photo), VALIDATION), []);
  assert.deepEqual(validateJson(schemaFor(response, 'input'), wrap(photo), VALIDATION), []);
  const request = table.bind(wrapperDecl('CreatePerson')) as RecordType & { readonly fields: readonly [FieldDecl, FieldDecl] };   // `as`: у CreatePerson не менее двух полей
  const nodes = encodeFields(request, [{ field: request.fields[0], value: GUID }, { field: request.fields[1], value: { ID: GUID, ORG_ID: GUID, PHOTO: photo } }].slice(0, 1));
  assert.equal(nodes.length, 1);
  assert.ok(performance.now() - started < 20000, 'линейное время');
});

test('длинное значение с дефектом в конце отвергается и кодеком, и схемой (линейно, без RangeError)', () => {
  const good = Buffer.alloc(6000000, 9).toString('base64');
  for (const tail of ['QUJDRB==', 'QUJ', 'QUJD=', '!UJD', 'QQ=A']) {
    const photo = good + tail;
    assert.throws(() => decodeRecord(response, decodeSoap(binding, reply(photo), XML_BUDGET) as XmlNode), (error: KernelError) => error.code === 'xml_invalid', tail);   // `as`: узел вместо Fault — как выше
    assert.notDeepEqual(validateJson(schemaFor(response, 'output'), wrap(photo), VALIDATION), [], `схема ${tail}`);
    assert.notDeepEqual(validateJson(schemaFor(response, 'input'), wrap(photo), VALIDATION), [], `схема входа ${tail}`);
  }
});

const PHOTO = table.bind({ kind: 'record', name: q('B64'), base: null, fields: [{ name: q('b'), type: q('base64Binary', XS), min: 1, max: 1, nillable: false }] }) as RecordType & { readonly fields: readonly [FieldDecl] };   // `as`: у записи одно поле
const encode = (value: string) => (encodeFields(PHOTO, [{ field: PHOTO.fields[0], value }]) as readonly [WireNode, ...WireNode[]])[0].content.join('');   // `as`: кодек возвращает по узлу на поле
const decode = (lexical: string) => decodeRecord(PHOTO, { name: q('B64'), attrs: [], content: [{ name: q('b', NS), attrs: [], content: lexical === '' ? [] : [lexical] }] });
const fits = (direction: 'input' | 'output', value: string) => validateJson(schemaFor(PHOTO, direction), { b: value }, VALIDATION).length === 0;

test('пустое значение и все варианты padding — одинаковы у кодека и у входной/выходной схем; остаточные биты проверяются', () => {
  for (const text of ['', 'QQ==', 'QUI=', 'QUJD', 'QUJDRA==', 'AAAA', '////', 'gA==', 'Aw==']) {
    assert.equal(encode(text), text, text);
    assert.equal(decode(text).value.b, text);
    assert.ok(fits('output', text) && fits('input', text), text);
  }
  for (const text of ['QQ=', 'Q', 'QUJDR', 'QQ=A', 'QR==', 'QUJE=', '====', '=', 'QUJD====', 'QQ==QQ==', 'QU-D', 'QU_D', 'QUJD\u00e9', 'QUJ\u0100', '\uff31\uff31==']) {
    assert.throws(() => encode(text), (error: KernelError) => error.code === 'invalid_arguments', text);
    assert.ok(!fits('output', text) && !fits('input', text), `схема ${text}`);
  }
  for (const text of ['QUJD  RA==', ' QU\tJD\r\nRA = = ']) {
    assert.equal(encode(text), 'QUJDRA==', 'кодек снимает XML-пробелы');
    assert.ok(fits('input', text), `вход допускает XML whitespace: ${JSON.stringify(text)}`);
    assert.ok(!fits('output', text), `выход — каноническая форма: ${JSON.stringify(text)}`);
  }
});

const NECESSARY = '^[A-Za-z0-9+/]*={0,2}$';
const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

test('опубликованная выходная схема — линейно безопасный необходимый pattern + format xsd-base64 + честное description; точный шаблон с повторяемой группой из схемы убран', () => {
  const published = JSON.parse(JSON.stringify(schemaFor(PHOTO, 'output'))).properties.b;
  assert.equal(published.type, 'string');
  assert.equal(published.pattern, NECESSARY);
  assert.equal(published.format, 'xsd-base64');
  assert.match(published.description, /только необходимое условие/);
  assert.match(published.description, /проверяет K1/);
  assert.match(published.description, /вне K1 строгость схемой не гарантируется/);
  assert.doesNotMatch(JSON.stringify(schemaFor(response, 'output')), /\{4\}\)\*/, 'повторяемая группа по 4 символа в схеме не публикуется');
  assert.deepEqual((schemaFor(PHOTO, 'input').properties as JsonObject).b, { type: 'string', format: 'xsd-base64-xml' }, 'вход не менялся');
});

test('опубликованный pattern на значении максимального допустимого размера проходит ОБЫЧНЫМ RegExp (с u и без) без RangeError; все 64 варианта последнего символа', () => {
  const published = JSON.parse(JSON.stringify(schemaFor(response, 'output'))).$defs.PersonWithPhoto.properties.PHOTO;
  assert.equal(published.pattern, NECESSARY);
  const photo = photoToFit(MAX_BODY);
  assert.ok(photo.length > 8000000);
  for (const flags of ['', 'u']) assert.equal(new RegExp(published.pattern, flags).test(photo), true, `флаги «${flags}»`);
  const stem = 'A'.repeat(8388608 - 1);
  for (const flags of ['', 'u']) {
    const re = new RegExp(published.pattern, flags);
    for (const char of ALPHABET) assert.equal(re.test(stem + char), true, `${char} (${flags})`);
    assert.equal(re.test(`${stem}=`), true);
    assert.equal(re.test(`${stem}!`), false);
    assert.equal(re.test(`QQ===`), false);
  }
});

test('внутренний валидатор остаётся строгим и линейным: отвергает QR==, AAB=, QQ==QQ==, принимает пустую; максимальный размер — без RangeError; все 64 варианта последнего символа', () => {
  const check = (value: string) => validateJson(schemaFor(PHOTO, 'output'), { b: value }, VALIDATION);
  for (const rejected of ['QR==', 'AAB=', 'QQ==QQ==', 'QQ=', 'QUJDR', '====', 'QUJD  RA==', 'QQ===']) assert.notDeepEqual(check(rejected), [], rejected);
  for (const accepted of ['', 'QQ==', 'QUI=', 'QUJDRA==', 'AAAA']) assert.deepEqual(check(accepted), [], accepted);
  const photo = photoToFit(MAX_BODY);
  assert.deepEqual(validateJson(schemaFor(response, 'output'), wrap(photo), VALIDATION), []);
  assert.notDeepEqual(validateJson(schemaFor(response, 'output'), wrap(`${photo}QR==`), VALIDATION), []);
  const unaligned = 'A'.repeat(1000 * 4 - 2);
  assert.equal([...ALPHABET].filter((char) => check(unaligned + char).length === 0).length, 0, 'длина 3999 не кратна 4 — все 64 варианта отвергаются');
  const aligned = 'A'.repeat(1000 * 4 - 4);
  assert.equal([...ALPHABET].filter((char) => check(`${aligned}AAA${char}`).length === 0).length, 64, 'длина кратна 4 — все 64 допустимы');
  assert.equal([...ALPHABET].filter((char) => check(`${aligned}AA${char}=`).length === 0).length, 16, 'с одним «=»: нулевые остаточные биты — 16 из 64');
  assert.equal([...ALPHABET].filter((char) => check(`${aligned}A${char}==`).length === 0).length, 4, 'с двумя «=»: 4 из 64');
});