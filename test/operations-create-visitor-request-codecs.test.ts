// Создание заявки посетителя: реальные кодеки, классификация квитанции, схема и выдача; только POST заменён функцией в памяти.
import test from 'node:test';
import { randomBytes, randomUUID } from 'node:crypto';
import { isDeepStrictEqual as equal } from 'node:util';
import { REGISTRY } from '../src/registry.ts';
import { declaration } from '../src/operations/CreateVisitorRequest.ts';
import { bindOperation, WSDL_CODECS } from '../src/operations/bind.ts';
import { NS } from '../src/operations/declare.ts';
import { createExecutor } from '../src/kernel/operation.ts';
import { createSessionEngine } from '../src/kernel/session.ts';
import { createRefStore } from '../src/kernel/refs.ts';
import { createPager } from '../src/kernel/pagination.ts';
import { createAdmission, resolveBudgets } from '../src/kernel/limits.ts';
import { createRpcFrame } from '../src/kernel/rpc-tools-frame.ts';
import { validateJson } from '../src/kernel/schema.ts';
import type { CycleFrame } from './helpers/op-cycles.ts';
import type { Operation, RegistryEntry, SessionDeps, SoapVersion } from '../contracts/kernel.d.mts';

/** Заявка посетителя в форме проводных полей; необязательные поля добавляют сами сценарии. */
type Req = ReturnType<typeof makeRequest>;
/** Запись с аудитом: производный тип заявки. */
type Audited = Req & { $type: string; ISSUER_ID: string; RVISION_DATE: string; REVISOR_ID: string; ACTIVATE_DATE: string; ACTIVATOR_ID: string };
/** Зависимости сеанса теста: без domain (необязателен по смыслу) и с пустым internalOps (внутренний вход запрещён). */
type WithoutDomain = Omit<SessionDeps, 'domain' | 'internalOps'> & { readonly internalOps: object };
/** Карточка в ответе метода: произвольные поля заявки. */
type Card = Readonly<Record<string, unknown>>;

const name = 'CreateVisitorRequest';
const entry: (n: string) => RegistryEntry | undefined = n => REGISTRY.find(r => r.name === n);
const create = bindOperation(declaration, entry(name)!.wsdl);   // `!`: имя операции и имена из групп ниже взяты из реестра
const nilGuid = '00000000-0000-0000-0000-000000000000';
const guid = () => 'ab' + randomUUID().slice(2); // регистр гарантированно различим
const date = '2090-01-02T09:00:00';
const makeRequest = () => ({ ID: nilGuid, NUMBER: 0, DATE: date, ORGUNIT_ID: guid(), PERSON_ID: guid(),
  STATUS: 0, ADMIT_START: date, ADMIT_END: '2090-01-02T18:00:00' });
const receipt: (r: Req) => Req = r => ({ ...r, ID: guid(), NUMBER: 1, PERSON_ID: r.PERSON_ID.toUpperCase(), ORGUNIT_ID: r.ORGUNIT_ID.toUpperCase() });
const audit: (r: Req) => Audited = r => ({ ...r, $type: 'VisitorRequestWithAudit', ISSUER_ID: guid(), RVISION_DATE: date,
  REVISOR_ID: nilGuid, ACTIVATE_DATE: date, ACTIVATOR_ID: nilGuid });
const fail: (label: string) => never = label => { throw new Error(label); }; // только фиксированные метки, не значения объектов
const check: (ok: boolean) => void = ok => { if (!ok) fail('C2_ASSERTION'); };

// Синтетические значения без внешнего текста. Порядок вложенных полей соответствует WSDL.
const order = ['ID','NUMBER','DATE','ORGUNIT_ID','PERSON_ID','PERSON_INFO','PURPOSE','STATUS','ADMIT_START','ADMIT_END',
  'ISSUER_ID','RVISION_DATE','REVISOR_ID','REVISOR_COMMENTS','ACTIVATE_DATE','ACTIVATOR_ID'];
function resultBytes(op: Operation, card: Card, version: SoapVersion) {
  const env = version === '1.2' ? 'http://www.w3.org/2003/05/soap-envelope' : 'http://schemas.xmlsoap.org/soap/envelope/';
  const result = `${op.name}Result`;
  const tag = card.$type ? ' xsi:type="p:VisitorRequestWithAudit"' : '';
  const body = op.name === 'SaveVisitorRequest' ? '<Result>0</Result>' : op.name === 'GetAnyData' ? '<string>ok</string>'
    : order.filter(k => Object.hasOwn(card, k)).map(k => `<${k}>${card[k]}</${k}>`).join('');
  return Buffer.from(`<s:Envelope xmlns:s="${env}" xmlns:p="${NS}" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><s:Body><${op.name}Response xmlns="${NS}"><${result}${tag}>${body}</${result}></${op.name}Response></s:Body></s:Envelope>`);
}

async function call(op: Operation, request: Req | undefined, card: Card, { small = false, version = '1.2', afterSend }: { small?: boolean; version?: SoapVersion; afterSend?: () => void } = {}) {
  const now = Date.now, random = randomBytes;
  const budgets = resolveBudgets({ 'max-frame-bytes': small ? 4096 : 200000, 'snapshot-bytes': 0 });
  const frame = createRpcFrame({ maxBytes: budgets['max-frame-bytes'], id: 1 });
  const refs = createRefStore({ maxRefs: 2, ttlMs: 120000, now, random });
  const sessionRef = refs.publish(refs.prepare(refs.reserve('session'), randomUUID()));
  let total = 0, target = 0;
  const session = createSessionEngine({ refs, budgets, now, codecs: WSDL_CODECS, credentials: null, internalOps: {}, internalSession: 'deny',
    bindingFor: o => ({ version, action: o.wsdl.actions[version], requestQName: o.request.name, responseQName: o.response.name }),
    async post(req, meta) {
      total++;
      const action = op.wsdl.actions[version];
      check(req.version === version && meta.phase === 'method' && req.body instanceof Uint8Array &&
        (version === '1.2' ? req.contentType === `application/soap+xml; charset=utf-8; action="${action}"` : req.soapAction === `"${action}"`));
      target++;
      afterSend?.();
      return { status: 200, contentType: version === '1.2' ? 'application/soap+xml' : 'text/xml', body: resultBytes(op, card, version) };
    },
  } as WithoutDomain as SessionDeps);   // `as`: при internalSession 'deny' внутренний вход не используется (internalOps пуст), domain не задан — как и раньше
  const execute = createExecutor({ session, refs, budgets, admission: createAdmission({ budgets, now }),
    pager: createPager({ maxBytes: 0, ttlMs: 60000, now, random }), credentials: null, credentialReflection: 'exact', serviceMessages: 'hide' });
  const result = await execute(op, request === undefined ? { sessionRef } : { sessionRef, request }, frame);
  check(total === 1 && target === 1 && frame.fits(result));
  check(result.content.length === 1 && result.content[0].type === 'text' && equal(JSON.parse(result.content[0].text), result.structuredContent));
  check(validateJson(op.outputSchema, result.structuredContent, { maxIssues: 8, maxDepth: 128, maxSteps: 1000000 }).length === 0);
  return result;
}

function unknown(result: CycleFrame) {
  if (!result.isError && Object.hasOwn(result.structuredContent, 'data')) fail('C2_EXPECTED_UNKNOWN_GOT_PRESENT');
  if (result.structuredContent.error?.outcome === 'executed_unreadable') fail('C2_EXPECTED_UNKNOWN_GOT_EXECUTED_UNREADABLE');
  const sc = result.structuredContent, e = sc.error!;   // `!`: отказ с исходом unknown — кадр ошибки есть, иначе TypeError, как и раньше
  check(result.isError === true && equal(Object.keys(sc), ['error']) && e.code === 'bad_receipt' &&
    e.phase === 'method' && e.outcome === 'unknown' && e.closeState === 'not_attempted');
}
function present(result: CycleFrame, op: Operation, data: unknown) {
  check(!Object.hasOwn(result, 'isError') && equal(result.structuredContent, { operation: op.name, data, mcp: {} }));
}
for (const [label, change, omit, audited] of [
  ['zero-id', c => { c.ID = nilGuid; }], ['status', c => { c.STATUS = 1; }],
  ['person', c => { c.PERSON_ID = guid(); }], ['org-audit', c => { c.ORGUNIT_ID = guid(); }, false, true],
  ['omitted-zero-id', c => { c.ID = nilGuid; }, true], ['omitted-status', c => { c.STATUS = -1; }, true],
] as readonly (readonly [label: string, change: (c: Req) => void, omit?: boolean, audited?: boolean])[]) {
  test(`receipt ${label}`, async () => {
    const r = makeRequest(), card = audited ? audit(receipt(r)) : receipt(r);
    change(card);
    unknown(await call(create, omit ? undefined : r, card, { version: label === 'person' ? '1.1' : '1.2' }));
  });
}
test('receipt omitted-valid', async () => {
  const card = receipt(makeRequest());
  present(await call(create, undefined, card), create, card);
});
test('receipt case-and-derived', async () => {
  const r = audit(makeRequest()), card = receipt(r);
  present(await call(create, r, card), create, card);
});
test('receipt compares-sent-record', async () => {
  const r = makeRequest(), card = receipt(r);
  // После кодирования меняется локальный объект, но НЕ запись в отправленном запросе.
  present(await call(create, r, card, { afterSend: () => { r.PERSON_ID = guid(); } }), create, card);
});
test('receipt mismatch-before-delivery', async () => {
  const r = makeRequest(), card = { ...receipt(r), PURPOSE: '.'.repeat(5000), STATUS: 1 };
  unknown(await call(create, r, card, { small: true }));
});
test('receipt confirmed-delivery-loss', async () => {
  const r = makeRequest(), card = { ...receipt(r), PURPOSE: '.'.repeat(5000) };
  const result: CycleFrame = await call(create, r, card, { small: true }), sc = result.structuredContent;
  // `!`: при отказе доставки кадр ошибки есть (проверяется выше по цепочке, иначе TypeError, как и раньше)
  check(result.isError === true && equal(Object.keys(sc), ['error']) && sc.error!.code === 'snapshot_limit' && sc.error!.phase === 'deliver' &&
    sc.error!.outcome === 'executed_unreadable' && sc.error!.limit?.name === 'snapshot-bytes');
});
for (const [n, data] of [['GetAnyData', ['ok']], ['SaveVisitorRequest', { Result: 0 }]] as const) {
  test(`receipt control-${n}`, async () => {
    const op = entry(n)!.operation!;
    present(await call(op, undefined, {}), op, data);
  });
}
