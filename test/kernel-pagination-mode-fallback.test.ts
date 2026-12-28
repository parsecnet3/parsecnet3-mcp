// Регрессии исполнителя и пагинации. Обёртка ContinueSession — строгая внешняя обёртка; откат на json-bytes — бюджет items не блокирует json-bytes;
// цена плана страниц — построение плана страниц ограничено: проверяется ЧИСЛО проб измерителя и объём переданных ему данных, а не секунды.
import assert from 'node:assert/strict';
import test from 'node:test';
import type { Failure, Fragment, FrameContext, FrameLimitProbe, HttpReply, LimitInfo, Operation, Pager, Parsed, ToolResult, XmlNode } from '../contracts/kernel.d.mts';
import type { KernelError } from '../src/kernel/errors.ts';
import { createPager } from '../src/kernel/pagination.ts';
import { fakeFrame, frameBytesOf, monotonicClock, WORST_CASE_ID } from './helpers/contract-doubles.ts';
import { bindingFor, kernel, OPS, rig, sc, sessionRefFor, xmlReply } from './helpers/kernel-executor-kit.ts';
import type { ResultBody } from './helpers/kernel-executor-kit.ts';

type Cursored = { readonly structuredContent: Fragment & { readonly mcp: { readonly page: { readonly complete: false; readonly cursor: string } } } };
type Paged = { readonly structuredContent: Fragment };
type Shown = ResultBody & { readonly mcp: NonNullable<ResultBody['mcp']> };

const { typeLayer } = kernel;
const { createInspectors } = await import('../src/kernel/operation-receipt.ts');     // после kernel-executor-kit: подмена модулей кодека должна быть зарегистрирована до загрузки src
const XS = 'http://www.w3.org/2001/XMLSchema';
const nodeOf = (op: Operation, reply: HttpReply) => typeLayer.decodeSoap(bindingFor()(op), reply, { maxDepth: 64, maxNodes: 10_000 }) as XmlNode;   // `as`: ответ-образец — не SOAP Fault
const failShape = (result: ToolResult) => { assert.equal(result.isError, true); const e = sc(result).error as Failure['error']; return [e.code, e.phase, e.outcome, e.closeState]; };

// ───────── обёртка ContinueSession — внешняя обёртка и строгий код ─────────
test('обёртка ContinueSession: strictCode учитывает посторонний текст внешней обёртки …Response: число при повреждённой обёртке/контейнере — не код; валидный неизвестный код — код', () => {
  const reply = (inner: string) => nodeOf(OPS.ContinueSession, xmlReply('ContinueSession', inner));
  const element = reply('<ContinueSessionResult>7</ContinueSessionResult>').content.find((child) => typeof child !== 'string') as XmlNode;   // `as`: в ответе-образце есть элемент результата
  const resultField = { name: element.name, min: 1, max: 1, nillable: false, type: { uri: XS, local: 'int' } };
  const inspectors = createInspectors({ resultField, policy: 'continueCode', significant: true, receiptPath: undefined, parse: () => ({} as Parsed) });   // `as`: разбор ответа в этой проверке не вызывается
  const withText = (text: string, where: string) => { const node = reply('<ContinueSessionResult>7</ContinueSessionResult>'); const content = where === 'before' ? [text, ...node.content] : [...node.content, text]; return { ...node, content }; };
  assert.equal(inspectors.strictCode(withText(' \n\t', 'before')), 7, 'XML-пробелы допустимы');
  for (const bad of ['\u00a0', 'x', '\u2028', '7', 'мусор']) {
    for (const where of ['before', 'after']) {
      const node = withText(bad, where);
      assert.equal(inspectors.strictCode(node), null, `${JSON.stringify(bad)} ${where}`);
      assert.equal(inspectors.inspectReceipt(node), 'unknown');
    }
  }
  assert.equal(inspectors.strictCode(reply('<ContinueSessionResult><Result>7</Result></ContinueSessionResult>')), null, 'контейнер вместо xs:int');
  assert.equal(inspectors.strictCode(reply('<ContinueSessionResult>7<x/></ContinueSessionResult>')), null, 'элемент рядом с числом');
  assert.equal(inspectors.strictCode(reply('<ContinueSessionResult>2147483648</ContinueSessionResult>')), null);
  assert.equal(inspectors.strictCode(reply('<ContinueSessionResult> 5 </ContinueSessionResult>')), 5, 'валидный неизвестный код');
});

test('обёртка ContinueSession: через исполнитель — повреждённая обёртка/контейнер при числе → bad_receipt; валидный неизвестный код → unknown (двойник кодека — XML-пробелы по XSD, не JS trim)', async () => {
  const run = async (inner: string) => { const r = rig({ replies: [xmlReply('ContinueSession', inner)] }); return r.call(OPS.ContinueSession, { sessionRef: sessionRefFor(r.store) }); };
  const code = '<ContinueSessionResult>7</ContinueSessionResult>';
  for (const bad of [`\u00a0${code}`, `${code}\u00a0`, `мусор${code}`, `${code}x`, `\u2028${code}`, '<ContinueSessionResult><Result>7</Result></ContinueSessionResult>', `\u00a0<ContinueSessionResult>0</ContinueSessionResult>`]) {
    assert.deepEqual(failShape(await run(bad)), ['bad_receipt', 'method', 'unknown', 'not_attempted'], JSON.stringify(bad));
  }
  const known = await run(` \n${code}\t `);
  assert.deepEqual([known.isError, sc(known).data, (sc(known) as Shown).mcp.outcome], [true, 7, 'unknown']);
});

// ───────── общие помощники для пагинации ─────────
const planOp = { name: 'GetHolidays', paging: 'local' } as Operation;   // `as`: заглушка операции — пагинатору хватает `name` и `paging`
const pagerOf = (maxBytes: number) => { const clock = monotonicClock(1000); return createPager({ maxBytes, ttlMs: 1_000_000, now: clock.now, random: (n) => { const b = new Uint8Array(n); for (let i = 0; i < n; i += 1) b[i] = (i * 7 + 3) & 255; return b; } }); };
/** Кадр-счётчик: число обращений к измерителю и объём переданных ему данных (длина строки либо число позиций). */
function counting(frame: FrameContext) {
  const stats = { calls: 0, units: 0 };
  const note = (result: ToolResult | FrameLimitProbe) => { stats.calls += 1; const data = (result.structuredContent as { readonly data?: unknown } | undefined)?.data; stats.units += typeof data === 'string' ? data.length : Array.isArray(data) ? data.length : 0; };
  return { stats, measure: (r: ToolResult | FrameLimitProbe) => { note(r); return frame.measure(r); }, fits: (r: ToolResult) => { note(r); return frame.fits(r); }, fitsWorstCase: (r: ToolResult) => { note(r); return frame.fitsWorstCase(r); } };
}
/** Независимый обход: все страницы по курсорам, каждая в кадре при текущем и худшем id. */
function walk(pager: Pager, first: ToolResult, frame: FrameContext, max: number) {
  const pages: Fragment[] = [];
  for (let page = first as Paged; ;) {   // `as`: обход начинается со страничного результата
    assert.ok(frameBytesOf(page, 7) <= max && (page.structuredContent.mcp.page === undefined || frameBytesOf(page, WORST_CASE_ID) <= max), `страница ${pages.length} в кадре`);
    pages.push(page.structuredContent);
    const cursor = page.structuredContent.mcp.page?.cursor;
    if (cursor === undefined) return pages as [Fragment, ...Fragment[]];   // `as`: обход всегда содержит первую страницу
    page = pager.next(planOp, cursor, frame) as Paged;   // `as`: курсор выдан страничным результатом
  }
}
const fromJsonBytes = (pages: readonly Fragment[]) => JSON.parse(Buffer.concat(pages.map((page) => Buffer.from(page.data as string, 'base64'))).toString('utf8'));

// ───────── откат на json-bytes: бюджет items не блокирует json-bytes ─────────
const shaped = (big: number, smallBefore: number, smallAfter: number) => [...Array.from({ length: smallBefore }, (_, i) => `a${i}`.padEnd(24, 'x')), 'B'.repeat(big), ...Array.from({ length: smallAfter }, (_, i) => `z${i}`.padEnd(24, 'y'))];

test('откат на json-bytes: кадр 4096 Б, бюджет снимка 10 000 Б: массив с одной непомещающейся позицией доставляется 7 страницами json-bytes, а не snapshot_limit по цене дерева items', () => {
  const items = shaped(4500, 30, 70);
  const frame = fakeFrame({ maxBytes: 4096 });
  const pager = pagerOf(10_000);
  const first = pager.first(planOp, items, { rootEncoding: 'items' }, frame);
  const pages = walk(pager, first, frame, 4096);
  assert.equal(pages[0].mcp.page.mode, 'json-bytes');
  assert.deepEqual(fromJsonBytes(pages), items);
  assert.equal(pages.length, 7);
});

test('откат на json-bytes: кадр 4096 Б, бюджет снимка 6000 Б: та же форма — 4 страницы json-bytes; бюджет проверяется для сохраняемого представления', () => {
  const items = shaped(2500, 10, 20);
  const frame = fakeFrame({ maxBytes: 4096 });
  const pager = pagerOf(6000);
  const first = pager.first(planOp, items, { rootEncoding: 'items' }, frame);
  const pages = walk(pager, first, frame, 4096);
  assert.equal(pages[0].mcp.page.mode, 'json-bytes');
  assert.deepEqual(fromJsonBytes(pages), items);
  assert.equal(pages.length, 4);
});

test('откат на json-bytes: items, помещающиеся в кадр, но не в бюджет (цена дерева), доставляются json-bytes, а не snapshot_limit', () => {
  const items = Array.from({ length: 400 }, (_, i) => `item-${i}`.padEnd(30, '.'));
  const frame = fakeFrame({ maxBytes: 4096 });
  const pages = (budget: number) => { const pager = pagerOf(budget); return walk(pager, pager.first(planOp, items, { rootEncoding: 'items' }, frame), frame, 4096); };
  assert.equal(pages(1 << 30)[0].mcp.page.mode, 'items');
  const tight = pages(20_000);
  assert.equal(tight[0].mcp.page.mode, 'json-bytes');
  assert.deepEqual(fromJsonBytes(tight), items);
});

test('откат на json-bytes: отказ по бюджету — только если не проходит и json-bytes; items, помещающиеся в бюджет, остаются items', () => {
  const frame = fakeFrame({ maxBytes: 4096 });
  const items = shaped(5000, 30, 70);
  assert.throws(() => pagerOf(2000).first(planOp, items, { rootEncoding: 'items' }, frame), (e: KernelError & { readonly limit: LimitInfo }) => e.code === 'snapshot_limit' && e.limit.name === 'snapshot-bytes' && e.limit.max === 2000);
  const small = Array.from({ length: 400 }, (_, i) => `item-${i}`.padEnd(30, '.'));
  const pager = pagerOf(1 << 30);
  const pages = walk(pager, pager.first(planOp, small, { rootEncoding: 'items' }, frame), frame, 4096);
  assert.equal(pages[0].mcp.page.mode, 'items');
  assert.deepEqual(pages.flatMap((p) => p.data), small);
});

// ───────── цена построения плана страниц ─────────
test('цена плана: 8 МиБ UTF-8 при кадре 4096 Б — построение плана за O(страниц) проб измерителя и объём переданных данных O(размера), сборка без потерь', () => {
  const text = 'abcdefghij'.repeat(Math.ceil((8 << 20) / 10)).slice(0, 8 << 20);
  const pager = pagerOf(1 << 30);
  const frame = counting(fakeFrame({ maxBytes: 4096 }));
  const first = pager.first(planOp, text, { rootEncoding: 'utf8' }, frame);
  const planned = { ...frame.stats };
  const pages = walk(pager, first, fakeFrame({ maxBytes: 4096 }), 4096);
  assert.equal(pages.map((p) => p.data).join(''), text);
  assert.ok(pages.length > 2000);
  assert.ok(planned.calls <= 6 * pages.length, `проб ${planned.calls} на ${pages.length} страниц`);
  assert.ok(planned.units <= 6 * text.length, `объём ${planned.units} на ${text.length}`);
});

test('цена плана: items — позиции остатка не копируются на каждую пробу: объём переданных измерителю позиций O(числа позиций)', () => {
  const items = Array.from({ length: 100_000 }, (_, i) => `v${i}`);
  const pager = pagerOf(1 << 30);
  const frame = counting(fakeFrame({ maxBytes: 4096 }));
  const first = pager.first(planOp, items, { rootEncoding: 'items' }, frame);
  const planned = { ...frame.stats };
  const pages = walk(pager, first, fakeFrame({ maxBytes: 4096 }), 4096);
  assert.deepEqual(pages.flatMap((p) => p.data), items);
  assert.ok(planned.calls <= 6 * pages.length, `проб ${planned.calls} на ${pages.length} страниц`);
  assert.ok(planned.units <= 6 * items.length, `объём ${planned.units} на ${items.length}`);
});

test('цена плана: узкий кадр с допустимыми warnings, 128 КиБ ASCII при бюджете 192 КиБ — snapshot_limit за ограниченное число проб (≤ бюджетного числа страниц), а не за сотни тысяч', () => {
  const warnings = [{ code: 'sample_warning', message: 'допустимое предупреждение' }];
  const text = 'a'.repeat(128 << 10);
  const sample = { operation: planOp.name, data: 'a', mcp: { page: { mode: 'utf8', start: 100_000, end: 100_001, total: text.length, complete: false, cursor: `cur_${'A'.repeat(22)}_1_100001_${'A'.repeat(22)}` }, warnings } };
  const max = frameBytesOf({ content: [{ type: 'text', text: JSON.stringify(sample) }], structuredContent: sample }, WORST_CASE_ID) + 20;
  const frame = counting(fakeFrame({ maxBytes: max }));
  let error;
  try { pagerOf(192 << 10).first(planOp, text, { rootEncoding: 'utf8', warnings }, frame); } catch (e) { error = e; }
  assert.equal((error as KernelError | undefined)?.code, 'snapshot_limit');   // `as`: в `catch` пойман отказ пагинатора (или ничего)
  const budgetPages = ((192 << 10) - text.length) / 16;            // страниц, которые вообще мог бы вместить остаток бюджета
  assert.ok(frame.stats.calls <= 6 * budgetPages + 64, `проб ${frame.stats.calls} при бюджетном числе страниц ${budgetPages}`);
  assert.ok(frame.stats.units <= 64 * text.length, `объём ${frame.stats.units}`);
});

test('цена плана: каждая выдаваемая страница измеряется реальным измерителем (первая и последующие, включая завершающую без курсора)', () => {
  const text = 'abcdefghij'.repeat(1000);
  const pager = pagerOf(1 << 30);
  const frame = counting(fakeFrame({ maxBytes: 4096 }));
  const first = pager.first(planOp, text, { rootEncoding: 'utf8' }, frame) as Cursored;   // `as`: текст в 10 000 байт при кадре 4096 — страничный результат с курсором
  const before = frame.stats.calls;
  const cursor = first.structuredContent.mcp.page.cursor;
  pager.next(planOp, cursor, frame);
  assert.ok(frame.stats.calls - before >= 2, 'next измеряет выдаваемую страницу обоими способами');
});

test('цена плана: разнородные данные (блоки без экранирования и блоки с управляющими символами, 6 Б в JSON) — проб O(страниц × log), сборка без потерь', () => {
  const text = Array.from({ length: 40 }, (_, i) => (i % 2 === 0 ? 'a'.repeat(6000) : '\u0001'.repeat(1500))).join('');
  const pager = pagerOf(1 << 30);
  const frame = counting(fakeFrame({ maxBytes: 4096 }));
  const first = pager.first(planOp, text, { rootEncoding: 'utf8' }, frame);
  const planned = { ...frame.stats };
  const pages = walk(pager, first, fakeFrame({ maxBytes: 4096 }), 4096);
  assert.equal(pages.map((p) => p.data).join(''), text);
  assert.ok(planned.calls <= 2 * 12 * pages.length, `проб ${planned.calls} на ${pages.length} страниц`);
  assert.ok(planned.units <= 24 * text.length, `объём ${planned.units}`);
});