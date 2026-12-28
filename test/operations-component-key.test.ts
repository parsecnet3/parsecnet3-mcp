// Единая политика аргумента componentKey у четырёх лицензионных операций (проектное решение: защита эха ключа упразднена).
// Экспорты: нет (только тесты). Потребляет: test/helpers/op-kit.ts (callOnce, stringResult, withServer, S1_ARGV, CREDENTIALS), license-register-kit.ts (receiptXml, methodPosts, KEY, LONG, SHORT), expected-xml.ts (request);
// штатные REGISTRY, src/operations/declare.ts (COMPONENT_KEY_HISTORY_WARNING), src/operations/bind.ts.
// Что доказывается ПОИМЁННО для LicenseRegisterServer, LicenseRegisterFeatureObject (записи) и LicenseGetComponent, LicenseGetComponentInfo (чтения), в обеих формах SOAP (1.1/1.2):
//  (а) componentKey — обычный необязательный аргумент: уходит в запрос как есть, пропуск — нет элемента; (б) значение ключа в ErrorMessage и в данных (Value) выдаётся без отказа — по общим правилам
//  service-messages (show/hide), короткий ключ «17» и Result=17 отказа не дают; общие правила (лимит служебного сообщения, реквизиты оператора) продолжают действовать;
//  (в) описание каждой из четырёх операций содержит одну и ту же формулировку предупреждения об истории клиента; (г) в декларациях нет secretArgs, defineOperation это поле отвергает.
// Маркеры и ответы синтетические; ожидаемая разметка строится независимо от src/ (expected-xml.ts).
import assert from 'node:assert/strict';
import test from 'node:test';
import { REGISTRY } from '../src/registry.ts';
import { COMPONENT_KEY_HISTORY_WARNING } from '../src/operations/declare.ts';
import { declaration as registerServer } from '../src/operations/LicenseRegisterServer.ts';
import { declaration as registerFeature } from '../src/operations/LicenseRegisterFeatureObject.ts';
import { declaration as getComponent } from '../src/operations/LicenseGetComponent.ts';
import { declaration as getComponentInfo } from '../src/operations/LicenseGetComponentInfo.ts';
import { CREDENTIALS, S1_ARGV, callOnceFrame as callOnce, stringResult, withServer } from './helpers/op-kit.ts';
import { request as xmlRequest } from './helpers/expected-xml.ts';
import { KEY, LONG, SHORT, LICENSE_REGISTER_OPS, methodPosts, receiptXml } from './helpers/license-register-kit.ts';
import type { FieldEntry } from './helpers/expected-xml.ts';
import type { CycleFrame } from './helpers/op-cycles.ts';
import type { JsonObject, SoapVersion } from '../contracts/kernel.d.mts';

/** Ответ метода для разметки: код, служебное сообщение и Value. */
type Reply = { readonly result: number; readonly message?: string | undefined; readonly value?: string | undefined };
/** Единый вид четырёх операций: аргументы, поля запроса после sessionID и ответ метода. */
type Op = { readonly name: string; readonly args: (componentKey?: string) => JsonObject; readonly fields: (componentKey?: string) => FieldEntry[]; readonly reply: (reply: Reply) => string };
/** Параметры вызова сценария: версия SOAP, значение componentKey, ответ и дополнительные флаги. */
type CallOptions = { readonly version: SoapVersion; readonly componentKey?: string | undefined; readonly reply: Reply; readonly argv?: readonly string[] };
/** Выдача ответа метода: ветви (успех, отказ службы, отказ ядра) взаимоисключающи, поэтому `data` (квитанция StringResult/BaseResult), `mcp` и `error` необязательны; ветвь сужается при чтении. */
type Sc = Omit<CycleFrame['structuredContent'], 'data'> & { readonly data?: { readonly Result: number; readonly Value?: string } };
/** Описание инструмента в tools/list: поля, которые читает проверка. */
type ToolInfo = { readonly name: string; readonly description: string };

const VERSIONS = ['1.1', '1.2'] as const;
const opOf = (name: string) => REGISTRY.find((entry) => entry.name === name)!.operation!;   // `!`: имя операции взято из реестра, у записи есть operation
// `as`: у ответа метода data — квитанция (при отказе ядра её нет), mcp — служебные сведения; ветви читаются поимённо
const sc = (frame: CycleFrame) => frame.structuredContent as Sc;
const CLOSED = Object.freeze({ close: 'closed' });
const SAFE_TEXT = 'Нет прав на операцию';

/** Две записи (оснастка license-register) и два чтения: единый вид — аргументы, поля запроса после sessionID и ответ метода. */
const READS = ['LicenseGetComponent', 'LicenseGetComponentInfo'].map((name): Op => Object.freeze({
  name,
  args: (componentKey?: string): JsonObject => (componentKey === undefined ? {} : { componentKey }),
  fields: (componentKey?: string): FieldEntry[] => (componentKey === undefined ? [] : [['componentKey', componentKey]]),
  reply: ({ result, message, value }: Reply) => stringResult(name, { result, message, value }),
}));
const WRITES = LICENSE_REGISTER_OPS.map((op): Op => Object.freeze({
  ...op,
  reply: ({ result, message, value }: Reply) => receiptXml(op.name, { result, message, ...(value === undefined ? {} : { type: 'StringResult', value }) }),
}));
const ALL = [...WRITES, ...READS];

const call = (op: Op, { version, componentKey, reply, argv = [] }: CallOptions) => callOnce({ name: op.name, args: op.args(componentKey), version, contents: op.reply(reply), argv, key: KEY });

for (const version of VERSIONS) {
  for (const op of ALL) {
    test(`componentKey (а) ${op.name}, SOAP ${version}: обычный аргумент — значение уходит в запрос как есть (длинное, короткое, число), пропуск — нет элемента; ровно один POST метода`, async () => {
      for (const componentKey of [LONG, SHORT, '17', undefined]) {
        const { run, frame } = await call(op, { version, componentKey, reply: { result: 0 } });
        const where = `${op.name} ${version} ${componentKey === undefined ? 'пропуск' : [...componentKey].length + ' точек'}`;
        assert.equal(run.code, 0, run.stderr);
        assert.equal(frame.isError, undefined, where);
        assert.deepEqual(methodPosts(run, op.name), [xmlRequest({ version, method: op.name, fields: [['sessionID', KEY], ...op.fields(componentKey)] })], `${where}: точное тело единственного POST метода`);
      }
    });

    test(`componentKey (б) ${op.name}, SOAP ${version}: ключ в ErrorMessage выдаётся без отказа — show оставляет текст, hide убирает без предупреждения; предупреждений об опускании нет`, async () => {
      for (const [componentKey, message] of [[LONG, `(${LONG.toUpperCase()})`], [LONG, `x${LONG.toLowerCase()}y`], [SHORT, SHORT], [SHORT, `(${SHORT})`], ['17', '17']] as const) {
        for (const result of [17, 0]) {
          const where = `${op.name} ${version} Result=${result} ключ ${[...componentKey].length} точек`;
          const shown = await call(op, { version, componentKey, reply: { result, message }, argv: ['--service-messages=show'] });
          assert.equal(shown.run.code, 0, shown.run.stderr);
          assert.deepEqual([shown.frame.isError, sc(shown.frame).data, sc(shown.frame).mcp], result === 0 ? [undefined, { Result: 0, ErrorMessage: message }, CLOSED] : [true, { Result: 17, ErrorMessage: message }, { ...CLOSED, outcome: 'rejected' }], `${where}: show — текст выдан как пришёл`);
          const hidden = await call(op, { version, componentKey, reply: { result, message }, argv: ['--service-messages=hide'] });
          assert.deepEqual([hidden.frame.isError, sc(hidden.frame).data, sc(hidden.frame).mcp], result === 0 ? [undefined, { Result: 0 }, CLOSED] : [true, { Result: 17 }, { ...CLOSED, outcome: 'rejected' }], `${where}: hide — только код, без предупреждения`);
        }
      }
    });

    test(`componentKey (б) ${op.name}, SOAP ${version}: ключ в данных (Value) выдаётся без отказа — unsafe_output не возникает; Result=17 при ключе «17» — обычный подтверждённый отказ`, async () => {
      for (const [componentKey, value] of [[LONG, LONG], [LONG, `(${LONG.toUpperCase()})`], [SHORT, SHORT.toLowerCase()], [SHORT, `(${SHORT})`]] as const) {
        for (const [result, isError, mcp] of [[0, undefined, CLOSED], [17, true, { ...CLOSED, outcome: 'rejected' }]] as const) {
          const where = `${op.name} ${version} Result=${result} Value ${[...value].length} точек`;
          const { run, frame } = await call(op, { version, componentKey, reply: { result, value } });
          assert.equal(run.code, 0, run.stderr);
          assert.ok(!('error' in sc(frame)), `${where}: ошибки выдачи нет`);
          assert.deepEqual([frame.isError, sc(frame).data!.Result, sc(frame).data!.Value, sc(frame).mcp], [isError, result, value, mcp], where);
          assert.deepEqual(JSON.parse(frame.content[0].text), sc(frame), `${where}: формы совпадают`);
        }
      }
      // Короткий ключ «17» и код ответа 17: совпадение числа — не повод отказа.
      const same = await call(op, { version, componentKey: '17', reply: { result: 17 } });
      assert.deepEqual([same.frame.isError, sc(same.frame).data, sc(same.frame).mcp!.outcome, 'error' in sc(same.frame)], [true, { Result: 17 }, 'rejected', false], `${op.name}: Result=17, ключ «17»`);
      const ok17 = await call(op, { version, componentKey: '17', reply: { result: 0, value: '17' } });
      assert.deepEqual([ok17.frame.isError, sc(ok17.frame).data!.Value, 'error' in sc(ok17.frame)], [undefined, '17', false], `${op.name}: Value «17» при ключе «17»`);
    });

    test(`componentKey (б) ${op.name}, SOAP ${version}: общие правила сохранены — лимит служебного сообщения опускает текст с предупреждением, реквизиты оператора по-прежнему защищены`, async () => {
      // Общий лимит max-service-message-bytes: текст длиннее предела опускается независимо от ключа.
      // `!`: у ответов с опущенным служебным сообщением предупреждение service_message_omitted есть
      const long = await call(op, { version, componentKey: LONG, reply: { result: 17, message: 'ПРЕВЫШЕНИЕ-ПРЕДЕЛА-ДЛИНЫ' }, argv: ['--service-messages=show', '--max-service-message-bytes=8'] });
      assert.deepEqual([sc(long.frame).data, sc(long.frame).mcp!.warnings!.map(({ code }) => code)], [{ Result: 17 }, ['service_message_omitted']], `${op.name}: лимит служебного сообщения`);
      // Пароль оператора в ErrorMessage (exact — целиком) опускает сообщение, в Value — защитный отказ: ключ сеанса и реквизиты не зависят от componentKey.
      const password = CREDENTIALS.password;
      const message = await call(op, { version, componentKey: LONG, reply: { result: 17, message: password }, argv: ['--credential-reflection=exact'] });
      assert.deepEqual([sc(message.frame).data, sc(message.frame).mcp!.warnings!.map(({ code }) => code)], [{ Result: 17 }, ['service_message_omitted']], `${op.name}: пароль оператора в ErrorMessage`);
      const value = await call(op, { version, componentKey: LONG, reply: { result: 0, value: password }, argv: ['--credential-reflection=exact'] });
      assert.deepEqual([value.frame.isError, sc(value.frame).error?.code, 'data' in sc(value.frame)], [true, 'unsafe_output', false], `${op.name}: пароль оператора в Value`);
      // Пароль оператора внутри текста при substring — опускание сообщения; отдельно от ключа.
      const inside = await call(op, { version, componentKey: LONG, reply: { result: 17, message: `x${password}y` }, argv: ['--credential-reflection=substring'] });
      assert.deepEqual([sc(inside.frame).data, sc(inside.frame).mcp!.warnings!.map(({ code }) => code)], [{ Result: 17 }, ['service_message_omitted']], `${op.name}: substring`);
    });
  }
}

test('componentKey (в) описание каждой из четырёх операций содержит одну и ту же формулировку предупреждения об истории клиента (константа declare.ts), и она же публикуется в tools/list', async () => {
  assert.match(COMPONENT_KEY_HISTORY_WARNING, /componentKey/);
  assert.match(COMPONENT_KEY_HISTORY_WARNING, /истории клиента/);
  assert.match(COMPONENT_KEY_HISTORY_WARNING, /журналах хоста/);
  const names = ALL.map(({ name }) => name);
  for (const name of names) {
    const description = opOf(name).description;
    assert.equal(description.split(COMPONENT_KEY_HISTORY_WARNING).length - 1, 1, `${name}: формулировка ровно один раз`);
    assert.ok(!/\(секрет\)/.test(description), `${name}: ключ не назван секретом — защиты эха нет`);
  }
  const { value } = await withServer({ argv: [...S1_ARGV, ...names.map((name) => `--allow-rule=name:${name}`)], replies: [] }, ({ listTools }) => listTools() as Promise<ToolInfo[]>);
  for (const name of names) {
    const tool = value.find((item) => item.name === name);
    assert.ok(tool, `${name}: опубликован`);
    assert.equal(tool.description, opOf(name).description, `${name}: опубликованное описание — из декларации`);
    assert.ok(tool.description.includes(COMPONENT_KEY_HISTORY_WARNING), `${name}: предупреждение в tools/list`);
  }
});

test('componentKey (г) в декларациях четырёх операций и в собранных операциях нет secretArgs; поле — обычное необязательное xs:string', () => {
  for (const declaration of [registerServer, registerFeature, getComponent, getComponentInfo]) {
    assert.ok(!Object.hasOwn(declaration, 'secretArgs'), `${declaration.name}: нет secretArgs в декларации`);
    assert.ok(!Object.hasOwn(opOf(declaration.name), 'secretArgs'), `${declaration.name}: нет secretArgs в операции`);
    // componentKey — обычное необязательное поле xs:string, единое у всех четырёх.
    const arg = declaration.request.fields.find((item) => item.name.local === 'componentKey')!;   // `!`: поле componentKey объявлено у всех четырёх операций
    assert.deepEqual([arg.type.local, arg.min, arg.max, arg.nillable], ['string', 0, 1, false], declaration.name);
  }
});
