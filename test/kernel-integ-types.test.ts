// Интеграционные тесты стыка кодеков типов и исполнителя операций (квитанции/KeyProof) (интегратор): НАСТОЯЩИЕ декларации WSDL_TYPES без двойников.
//  • WSDL_TYPES содержит все типы запросов и результатов всех 156 операций реестра и все типы путей ключей — проверка независимым разбором закреплённого WSDL;
//  • правила опускания ключей: у единственного типа с полем сеанса (Session.SessionID) есть правило, корневые GUID не ключи;
//  • настоящий разбор ответа внутреннего Open: квитанция, качество Value, KeyProof (однозначный/частичный/неоднозначный), приватный перенос удалённого ключа (sealOmission/openOmission);
//  • RefStore.knownKeyProofs: непрозрачные доказательства ключей известных ресурсов; typeModelOf ↔ schemaFor: метки $type и локальные $defs.
import assert from 'node:assert/strict';
import test from 'node:test';
import type { KeyProof, OpenInspection, Operation, RecordType, RefKind, RefParent, XmlNode, XsdTypeDecl } from '../contracts/kernel.d.mts';
import { schema } from './helpers/wsdl-facts.ts';
import { response } from './helpers/expected-xml.ts';
import { KEYS } from './helpers/integ-samples.ts';
import { REGISTRY } from '../src/registry.ts';
import { WSDL_TYPES, KEY_FIELD_RULES } from '../src/kernel/wsdl-types.ts';
import { buildInternalOps, WSDL_CODECS } from '../src/kernel/bootstrap-internal.ts';
import { createRefStore } from '../src/kernel/refs.ts';
import { decodeSoap } from '../src/kernel/soap.ts';
import { schemaFor, assertSchema, validateJson } from '../src/kernel/schema.ts';
import { typeModelOf } from '../src/kernel/types.ts';
import { openKeyProof, openOmission } from '../src/kernel/shared.ts';

const NS = 'http://parsec.ru/Parsec3IntergationService';
const MS = 'http://microsoft.com/wsdl/types/';
const declared = new Set(WSDL_TYPES.map((decl) => `${decl.name.uri}|${decl.name.local}`));
const localOf = (type: string) => type.slice(type.indexOf(':') + 1);
const uriOf = (type: string) => (type.startsWith('s1:') ? MS : type.startsWith('tns:') ? NS : null);

/** Все именованные (не встроенные xs:) типы, достижимые от элемента: типы полей, базы и элементы массивов; наследники — отдельно (производные от достигнутой базы). */
function closure(elementName: string) {
  const seen = new Set<string>(), stack: string[] = [];
  const push = (type: string | null) => { if (type !== null && uriOf(type) !== null && !seen.has(type)) { seen.add(type); stack.push(type); } };
  for (const field of schema.element.get(elementName)?.fields ?? []) push(field.type);
  while (stack.length > 0) {
    const decl = schema.complexType.get(localOf(stack.pop() as string));   // `as`: цикл идёт, пока стек не пуст
    if (decl === undefined) continue;
    if (decl.base !== null) push(`tns:${decl.base}`);
    for (const field of decl.fields) push(field.type);
  }
  return seen;
}

test('WSDL_TYPES ⊇ типы запросов и результатов ВСЕХ 156 операций реестра: транзитивно поля, базы, элементы массивов (независимый разбор WSDL)', () => {
  assert.equal(REGISTRY.length, 156);
  const missing = [];
  for (const entry of REGISTRY) {
    for (const wrapper of [entry.name, `${entry.name}Response`]) {
      assert.ok(schema.element.has(wrapper), `${wrapper}: нет элемента WSDL`);
      for (const type of closure(wrapper)) if (!declared.has(`${uriOf(type)}|${localOf(type)}`) && !(type === 's1:guid')) missing.push(`${entry.name}: ${type}`);
    }
  }
  assert.deepEqual(missing, []);
  assert.ok(declared.has(`${MS}|guid`), 'встроенный guid объявлен');
  // наследники: каждая производная запись WSDL от достигнутой базы тоже объявлена (кодеки типов: все именованные типы один раз)
  const allNamed = [...schema.complexType.keys(), ...schema.simpleType.keys()];
  for (const name of allNamed) assert.ok(declared.has(`${NS}|${name}`) || declared.has(`${MS}|${name}`), `${name}: тип WSDL не объявлен`);
  assert.equal(new Set(WSDL_TYPES.map((decl) => `${decl.name.uri}|${decl.name.local}`)).size, WSDL_TYPES.length, 'без дублей');
});

test('правила ключей: поля сеанса в WSDL — только Session.SessionID (есть правило); RootOrgUnitID и RootTerritoryID — не ключи и остаются; правило указывает на объявленные запись и поле', () => {
  const sessionFields = [];
  for (const [name, decl] of schema.complexType) for (const field of decl.fields) if (/session/i.test(field.name) && field.type === 's1:guid') sessionFields.push(`${name}.${field.name}`);
  assert.deepEqual(sessionFields, ['Session.SessionID']);
  assert.deepEqual(KEY_FIELD_RULES.map((rule) => `${rule.declaringType.local}.${rule.field.local}:${rule.kind}`), ['Session.SessionID:session']);
  const record = WSDL_TYPES.find((decl) => decl.kind === 'record' && decl.name.local === 'Session') as RecordType;   // `as`: Session есть в библиотеке и является записью
  assert.deepEqual(record.fields.map((field) => field.name.local), ['SessionID', 'RootOrgUnitID', 'RootTerritoryID']);
});

const nodeOf = (op: Operation, xml: string) => { const reply = { status: 200, contentType: 'text/xml; charset=utf-8', body: new TextEncoder().encode(xml) }; return decodeSoap({ version: '1.1', action: op.wsdl.actions['1.1'], requestQName: op.request.name, responseQName: op.response.name }, reply, { maxDepth: 64, maxNodes: 10_000 }) as XmlNode; };   // `as`: ответ 200 — узел, не Fault
const tag = (n: string, v: string | number) => `<${n}>${v}</${n}>`;
const openXml = (value: string, result = 0) => response({ method: 'OpenSession', contents: `<OpenSessionResult>${tag('Result', result)}<Value>${value}</Value></OpenSessionResult>` });
const full = (key = KEYS.internal) => `${tag('SessionID', key)}${tag('RootOrgUnitID', KEYS.root)}${tag('RootTerritoryID', KEYS.territory)}`;

test('настоящий разбор внутреннего Open (типы ↔ квитанции): полный Value — confirmed/complete и KeyProof; ключ удалён из данных и перенесён приватно, корневые GUID остаются', () => {
  const { open } = buildInternalOps(REGISTRY) as { open: Operation & { readonly inspectOpen: (response: XmlNode) => OpenInspection } };   // `as`: у открывателя есть `inspectOpen`
  const node = nodeOf(open, openXml(full()));
  const inspected = open.inspectOpen(node);
  assert.deepEqual([inspected.receipt, inspected.valueQuality], ['confirmed', 'complete']);
  assert.equal(openKeyProof(inspected.keyProof as KeyProof), KEYS.internal);   // `as`: полный Value — доказательство есть
  const parsed = open.parseResponse(node);
  assert.deepEqual(parsed.data, { Result: 0, Value: { RootOrgUnitID: KEYS.root, RootTerritoryID: KEYS.territory } });
  assert.deepEqual(Object.getOwnPropertyNames(parsed).sort(), ['data', 'evidence', 'lexical'], 'сырые значения удалённых ключей не выдаются свойствами Parsed');
  assert.deepEqual(openOmission(parsed).keys, [KEYS.internal]);
  assert.deepEqual(openOmission(parsed).paths, [{ path: '/Value/SessionID', kind: 'session', origin: 'replace' }]);
  assert.ok(!JSON.stringify(parsed).includes(KEYS.internal) && parsed.lexical.every((entry) => entry.lexical !== KEYS.internal), 'ключа нет ни в данных, ни в лексике');
  const budget = { maxIssues: 8, maxDepth: 32, maxSteps: 100_000 };
  const publicData = { ...parsed.data, Value: { ...parsed.data.Value, sessionRef: 'R'.repeat(43) } };
  assert.deepEqual(validateJson(open.outputSchema, { operation: 'OpenSession', data: publicData, mcp: {} }, budget), [], 'публичная схема принимает выдачу: ссылка вместо ключа');
  assert.ok(validateJson(open.outputSchema, { operation: 'OpenSession', data: parsed.data, mcp: {} }, budget).length > 0, 'успех открывателя без ссылки схемой отклоняется');
});

test('частичный и неоднозначный Open на настоящих типах: непригодный корневой GUID → partial, но однозначный ключ закрываем (KeyProof отдельно от качества); два SessionID → ключа нет', () => {
  const { open } = buildInternalOps(REGISTRY) as { open: Operation & { readonly inspectOpen: (response: XmlNode) => OpenInspection } };   // `as`: у открывателя есть `inspectOpen`
  const partial = open.inspectOpen(nodeOf(open, openXml(`${tag('SessionID', KEYS.internal)}${tag('RootOrgUnitID', 'не-guid')}${tag('RootTerritoryID', KEYS.territory)}`)));
  assert.equal(partial.receipt, 'confirmed');
  assert.equal(partial.valueQuality, 'partial');
  assert.equal(openKeyProof(partial.keyProof as KeyProof), KEYS.internal, 'однозначный ключ найден независимо от качества остального Value');
  const ambiguous = open.inspectOpen(nodeOf(open, openXml(`${tag('SessionID', KEYS.internal)}${tag('SessionID', KEYS.root)}${tag('RootOrgUnitID', KEYS.root)}`)));
  assert.equal(ambiguous.keyProof, null, 'два SessionID — доказательства нет');
  const rejected = open.inspectOpen(nodeOf(open, response({ method: 'OpenSession', contents: `<OpenSessionResult>${tag('Result', -5)}${tag('ErrorMessage', 'отказ входа')}</OpenSessionResult>` })));
  assert.deepEqual([rejected.receipt, rejected.keyProof], ['rejected', null]);
});

test('RefStore.knownKeyProofs ↔ KeyProof: непрозрачные доказательства ключей всех живых и карантинных ресурсов; значение читается только openKeyProof; после инвалидации — не включается', () => {
  let tick = 0;
  const store = createRefStore({ maxRefs: 8, ttlMs: 60_000, now: () => 1000 + tick, random: (n) => new Uint8Array(n).fill(++tick & 255) });
  const publish = (kind: RefKind, key: string, parent?: RefParent) => store.publish(store.prepare(store.reserve(kind, parent), key));
  const session = publish('session', KEYS.internal);
  const lease = store.resolve(session, 'session');
  publish('report', KEYS.unit, lease);
  const quarantined = store.reserve('report', lease); store.quarantine(quarantined);
  const proofs = store.knownKeyProofs();
  assert.ok(Object.isFrozen(proofs));
  assert.ok(proofs.every((proof) => !Object.keys(proof).length && typeof proof === 'object'), 'доказательство непрозрачно');
  assert.deepEqual(proofs.map(openKeyProof).sort(), [KEYS.internal, KEYS.unit].sort());
  store.invalidate(lease, 'confirmed_close');
  assert.deepEqual(store.knownKeyProofs().map(openKeyProof), [], 'после подтверждённого закрытия ресурсы не известны');
});

test('typeModelOf ↔ schemaFor (форма для исполнителя операций): $defs по локальному имени, метки $type у вариантов наследников (const), базовая ветвь без $type; схема проходит assertSchema; копия декларации модели не даёт', () => {
  const bound = WSDL_CODECS.bind(WSDL_TYPES.find((decl) => decl.name.local === 'BaseResult') as XsdTypeDecl);   // `as`: BaseResult есть в библиотеке
  assert.ok(typeModelOf(bound), 'привязанная декларация даёт модель');
  assert.equal(typeModelOf({ ...WSDL_TYPES.find((decl) => decl.name.local === 'BaseResult') }), undefined, 'копия декларации — не привязана');
  const out = schemaFor(bound, 'output');
  assertSchema(out);
  assert.ok(Object.isFrozen(out));
  const tags = JSON.stringify(out);
  for (const heir of ['SessionResult', 'GuidResult', 'StringResult']) assert.ok(tags.includes(`"$type":{"const":"${heir}"}`), `метка $type у ${heir}`);
  assert.ok(out.$defs && Object.keys(out.$defs).every((key) => !key.includes('://')), 'имена $defs — локальные');
  const refs = [...tags.matchAll(/"\$ref":"([^"]+)"/g)].map((match) => match[1] as string);   // `as`: в шаблоне одна группа, она всегда участвует в совпадении
  assert.ok(refs.length > 0 && refs.every((ref) => ref.startsWith('#/$defs/') && Object.hasOwn(out.$defs as object, decodeURIComponent(ref.slice(8)).replace(/~1/g, '/').replace(/~0/g, '~'))), 'все ссылки локальны и разрешимы');
});
