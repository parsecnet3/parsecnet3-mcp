// Операции с сеансами редактирования: сторож ключей не принимает ЧУЖОЙ полный GUID за отражение ключа. Чужой GUID с тем же 24-значным суффиксом (как у UUIDv1 одного хоста), лежащий внутри легитимного PNG-фото или шаблона,
// возвращается БАЙТ В БАЙТ — в операции (GetAllBioIdentifiers.BIO_DESCRIPTOR на настоящем сеансе) и в служебном тексте; СОБСТВЕННЫЙ ключ в тех же формах
// (внутри того же PNG, в трёх выравниваниях base64, hex, переносах строк) по-прежнему не выдаётся. Усечённый GUID (серия из 24…31 цифр) сверяется ВСЕМИ цифрами. Данные — синтетические.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import type { Failure, Warning } from '../contracts/kernel.d.mts';
import { createKeyIndex, createKeyReflection } from '../src/kernel/session-keys.ts';
import { bioArray, bioFields } from './helpers/bio-kit.ts';
import { assertKeyAbsent, keyForms, valueNeedles } from './helpers/leak-detect.ts';
import { completeForms } from './helpers/key-forms.ts';
import { CREDENTIALS, CATALOG_FLAG, withServer } from './helpers/op-kit.ts';
import { registryAfterSubscriptions } from './helpers/selection-after-subscriptions.ts';
import { SKEYS, closeReply, openReply, opOf, sessionRig } from './helpers/session-kit.ts';
import { xmlReply } from './helpers/integ-samples.ts';

/** Формы результата, которые читает тест (у остальных ветвей выдачи этих путей нет). */
type BioFrame = { readonly data: readonly [{ readonly BIO_DESCRIPTOR: string }] };
type EditOpenFrame = { readonly data: { readonly ErrorMessage: string }; readonly mcp: { readonly warnings?: readonly Warning[] } };

const KEY = SKEYS.alpha;                                              // a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d
const digitsOf = (key: string) => key.replaceAll('-', '').toLowerCase();
/** Чужой GUID: первые восемь цифр иные, остальные 24 — суффикс ключа (общий «узел» и clock-seq одного хоста). */
const foreignOf = (key: string, head = '12345678') => { const d = digitsOf(key); return `${head}-${d.slice(8, 12)}-${d.slice(12, 16)}-${d.slice(16, 20)}-${d.slice(20)}`; };
const FOREIGN = foreignOf(KEY);
const UNRELATED = '0fa1c2d3-4b5e-4f60-9a7b-8c9d0e1f2a3b';
assert.notEqual(FOREIGN, KEY);
assert.equal(digitsOf(FOREIGN).slice(8), digitsOf(KEY).slice(8), 'общий суффикс из 24 цифр');

/** Синтетический PNG 12 480 Б: подпись, детерминированный наполнитель; `text` вставлен со смещением `offset` (xmp:DocumentID). Наполнитель не содержит текстовых серий hex-цифр. */
function png(text: string, offset = 5000, size = 12_480) {
  const out = Buffer.alloc(size);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(out);
  for (let at = 8, counter = 0; at < size; counter += 1) { const block = createHash('sha256').update(`png-filler-${counter}`).digest(); block.copy(out, at, 0, Math.min(32, size - at)); at += 32; }
  Buffer.from(text, 'utf8').copy(out, offset);
  return out;
}
const textForms = (guid: string): [string, string, string, string, string] => [`xmp.did:${guid}`, `xmp.did:${guid.toUpperCase()}`, `<xmpMM:DocumentID>${digitsOf(guid)}</xmpMM:DocumentID>`, `{${guid}}`, `urn:uuid:${guid}`];
const wrap76 = (text: string) => text.replace(/(.{76})/g, '$1\n');
const fits = (...checks: unknown[]) => checks;

test('чужой GUID с тем же 24-значным суффиксом внутри PNG (три выравнивания base64, hex, строки по 76 знаков) НЕ отражение ключа; контроль — несвязанный GUID; собственный ключ в тех же формах отвергается', () => {
  const index = createKeyIndex();
  index.add([KEY]);
  const reflect = createKeyReflection([KEY]);
  for (const offset of [5000, 5001, 5002]) {
    for (const text of textForms(FOREIGN)) {
      const file = png(text, offset);
      assert.equal(index.hits(file.toString('base64')), false, `чужой, base64, смещение ${offset}: ${text.slice(0, 30)}`);
      assert.equal(index.hits(wrap76(file.toString('base64'))), false, 'чужой, base64 по 76 знаков');
      assert.equal(index.hits(file.toString('base64url')), false, 'чужой, base64url');
      assert.equal(index.hits(file.toString('hex')), false, 'чужой, hex');
      assert.doesNotThrow(() => reflect([{ path: ['v'], source: 'text', lexical: 'x', binary: new Uint8Array(file) }], null), 'чужой в двоичном поле');
    }
    for (const text of textForms(UNRELATED)) assert.equal(index.hits(png(text, offset).toString('base64')), false, 'несвязанный GUID');
    for (const text of textForms(KEY)) {
      const file = png(text, offset);
      assert.equal(index.hits(file.toString('base64')), true, `свой, base64, смещение ${offset}: ${text.slice(0, 30)}`);
      assert.equal(index.hits(wrap76(file.toString('base64'))), true, 'свой, base64 по 76 знаков');
      assert.equal(index.hits(file.toString('base64url')), true, 'свой, base64url');
      assert.equal(index.hits(file.toString('hex')), true, 'свой, hex');
      assert.throws(() => reflect([{ path: ['v'], source: 'text', lexical: 'x', binary: new Uint8Array(file) }], null), { code: 'unsafe_output' }, 'свой в двоичном поле');
    }
  }
});

test('чужой GUID в служебном тексте — любые формы (сырой, регистр, без дефисов, скобки, urn:uuid, base64 в трёх выравниваниях, hex, их усечённые края) НЕ отражение; усечённый край собственного ключа по-прежнему отражение', () => {
  const index = createKeyIndex();
  index.add([KEY]);
  const foreign = [...new Set(keyForms(FOREIGN).flatMap((form) => valueNeedles(form)))];
  assert.ok(foreign.length > 40);
  for (const needle of foreign) for (const text of [needle, `фраза ${needle} конец`, `x${needle}y`]) assert.equal(index.hits(text), false, `чужой: ${text.slice(0, 40)}`);
  const own = completeForms(KEY);
  for (const needle of own) for (const text of [needle, `фраза ${needle} конец`, `x${needle}y`]) assert.equal(index.hits(text), true, `свой: ${text.slice(0, 40)}`);
});

test('фрагмент ключа из 24…31 цифр — в начале, в конце, в середине серии и серией целиком — отражением НЕ считается (принятый остаток риска); полный ключ (в том числе второй защищаемый) и ключ рядом с чужим GUID — считается', () => {
  const index = createKeyIndex();
  index.add([KEY, foreignOf(KEY, 'fedcba98')]);        // два РАЗНЫХ ключа с общим 24-значным суффиксом
  const d = digitsOf(KEY);
  const b64 = (text: string) => Buffer.from(text).toString('base64');
  for (let length = 24; length <= 31; length += 1) {
    const suffix = d.slice(32 - length), prefix = d.slice(0, length), middle = d.slice(2, 2 + Math.min(length, 30));
    for (const text of [`${suffix}: конец серии, достаточно длинная фраза`, `начало серии, достаточно длинная фраза: ${prefix}`, middle, `начало серии: ${prefix}: конец серии, достаточно длинная фраза`]) assert.equal(index.hits(b64(text)), false, `фрагмент из ${length} цифр не отражение: ${text.slice(0, 30)}`);
  }
  assert.equal(index.hits(b64(foreignOf(KEY, 'abcdef01'))), false, 'полный чужой GUID с общим суффиксом (32 цифры)');
  assert.equal(index.hits(b64(`${foreignOf(KEY, 'abcdef01')} ${KEY}`)), true, 'свой ключ рядом с чужим GUID — отражение');
  assert.equal(index.hits(b64(`${digitsOf(foreignOf(KEY, 'fedcba98'))} и далее`)), true, 'второй защищаемый ключ целиком — отражение');
});

test('GetAllBioIdentifiers.BIO_DESCRIPTOR — PNG 12 480 Б с чужим GUID (общий суффикс с ключом сеанса) возвращается байт в байт при всех выравниваниях; тот же PNG с СОБСТВЕННЫМ ключом сеанса — unsafe_output без данных; ErrorMessage с чужим GUID у открывателя сеанса редактирования не опускается', async () => {
  const GET_ALL = opOf('GetAllBioIdentifiers');
  // `as` (ниже): тип результата — общее объединение ветвей; тест читает только путь, который у этой ветви есть.
  const run = async (file: Buffer) => {
    const kit = sessionRig({ replies: [openReply({ key: KEY }), xmlReply('GetAllBioIdentifiers', bioArray('GetAllBioIdentifiers', [bioFields({ BIO_DESCRIPTOR: file.toString('base64') })]))] });
    const sessionRef = ((await kit.run(opOf('OpenSession'), {})).structuredContent as { readonly data: { readonly Value: { readonly sessionRef: string } } }).data.Value.sessionRef;
    return kit.run(GET_ALL, { sessionRef });
  };
  for (const offset of [5000, 5001, 5002]) {
    for (const text of textForms(FOREIGN)) {
      const file = png(text, offset);
      const frame = await run(file);
      assert.equal(frame.isError, undefined, `чужой GUID не отвергается: смещение ${offset}: ${text.slice(0, 30)} → ${JSON.stringify((frame.structuredContent as Partial<Failure>)?.error ?? null)}`);
      assert.equal(Buffer.compare(Buffer.from((frame.structuredContent as BioFrame).data[0].BIO_DESCRIPTOR, 'base64'), file), 0, 'байты шаблона без изменений');
      assert.equal((frame.structuredContent as BioFrame).data[0].BIO_DESCRIPTOR, file.toString('base64'));
    }
    const own = await run(png(textForms(KEY)[0], offset));
    assert.deepEqual([own.isError, (own.structuredContent as Partial<Failure>).error?.code, 'data' in own.structuredContent], [true, 'unsafe_output', false], 'собственный ключ сеанса в шаблоне не выдаётся');
    assertKeyAbsent(JSON.stringify(own), 'выдача', KEY);
  }
  const { EDIT_KEYS, KINDS, openEditReply, world } = await import('./helpers/editing-sessions-kit.ts');
  const def = KINDS.person;
  const foreignEdit = foreignOf(EDIT_KEYS.first);
  const w = await world({ replies: [openEditReply(def.open, { value: EDIT_KEYS.first }), openEditReply(def.open, { value: EDIT_KEYS.second, message: `документ ${foreignEdit} и ${foreignOf(SKEYS.session)}` })] });
  await w.editRef(def);
  const frame = await w.open(def);
  assert.deepEqual([frame.isError, (frame.structuredContent as EditOpenFrame).data.ErrorMessage, (frame.structuredContent as EditOpenFrame).mcp.warnings], [undefined, `документ ${foreignEdit} и ${foreignOf(SKEYS.session)}`, undefined], 'служебный текст с чужими GUID выдан целиком');
  const own = await w.open(def);
  void own;
});

