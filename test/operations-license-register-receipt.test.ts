// Защита отражения componentKey упразднена проектным решением:
// componentKey — обычный аргумент; единая политика четырёх лицензионных операций проверяется в test/operations-component-key.test.ts.
// Экспорты: нет (только тесты). Потребляет: test/helpers/license-register-kit.ts, op-kit.ts (callOnce, withServer, S1_ARGV), expected-xml.ts (request, fault); штатный REGISTRY (операции license-register), REVISION.
// Что доказывается ПОИМЁННО для обоих имён и обеих форм SOAP (1.1/1.2), на штатном реестре и настоящем bootstrap/кодеке/исполнителе с loopback-макетом (без сети наружу и без службы):
//  (1) безопасный успех; (2) ключ в ErrorMessage — выдан при show, убран при hide без предупреждения (общие правила служебных сообщений), Result сохранён; (3) ключ в ином поле (Value
//  производного StringResult/ObjectResult) — выдан как данные службы; (4) подтверждённый отказ — rejected; (5) нет квитанции — internal_error/method/unknown, одна
//  попытка; (6) любое значение componentKey (пустое, 7 и 8 кодовых точек, CR/LF, число) отказа выдачи не вызывает, режим credential-reflection на ключ не влияет; (7) в ответе нет лишних полей и stderr чист;
//  (8) ровно один POST записи (+вход и закрытие внутреннего цикла); плюс метки каждой S1-декларации против REVISION.
// Отказы квитанции: пустая обёртка → receipt_absent; повреждённая квитанция (нечисловой Result, посторонний/повторённый элемент обёртки) → bad_receipt/method/unknown; спасённый отказ при нечитаемом соседнем поле;
// подтверждённый успех, не помещающийся в кадр → frame_limit/executed_unreadable (в том числе на пределе листинга, который измеряется по кадру tools/list набора из одного инструмента, а не берётся из текста отказа запуска).
// Детектор утечек нормализует и маркер, и проверяемый текст (CRLF/CR→LF в сыром, JSON- и XML-виде; регистр) и ищет нормализованные формы в stdout, stderr, кадре и тексте предупреждений; у него есть самопроверка, в том числе на ложные срабатывания.
// Маркеры и ответы синтетические; ожидаемая разметка строится независимо от src/ (expected-xml.ts).
import assert from 'node:assert/strict';
import test from 'node:test';
import type { Operation, RegistryEntry, ToolResult } from '../contracts/kernel.d.mts';
import { REGISTRY } from '../src/registry.ts';
import { REVISION } from '../src/kernel/revision.ts';
import { COMPONENT_KEY_HISTORY_WARNING } from '../src/operations/declare.ts';
import { serializeFrameLine } from '../src/kernel/rpc-tools-frame.ts';
import { S1_ARGV, withServer } from './helpers/op-kit.ts';
import { escapeText, fault, request as xmlRequest } from './helpers/expected-xml.ts';
import { KEY, LONG, SHORT, LICENSE_REGISTER_OPS, assertClean, assertForms, callLicenseRegister, callLicenseRegisterRaw, closeReply, leakForms, methodPosts, openReply, receiptXml, xmlReply, licenseRegisterEngine } from './helpers/license-register-kit.ts';
import type { EngineOptions, LicenseOp } from './helpers/license-register-kit.ts';
import type { CycleFrame } from './helpers/op-cycles.ts';

const VERSIONS = ['1.1', '1.2'] as const;
type CallOptions = NonNullable<Parameters<typeof callLicenseRegister>[1]>;
/** Структурированный результат: ветви выдачи (успех, отказ, ошибка) взаимоисключающи, поэтому `data`, `mcp` и `error` необязательны и читаются через `!` там, где тест ожидает ветвь. */
type Content = CycleFrame['structuredContent'] & { readonly operation?: string };
/** Данные квитанции: запись, поля читаются поимённо. */
type Receipt = Readonly<Record<string, unknown>>;
/** Кадр результата в той части, которую читает `sc`. */
type Framed = { readonly structuredContent: object };
/** Блок `content` кадра: тип кадра хелпера описывает у него только `text`, а форма кадра несёт ещё `type`. */
type TextBlock = { readonly type: string; readonly text: unknown };
/** Описание инструмента из `tools/list`. */
type ListedTool = { readonly name: string; readonly description: string };
/** Запись реестра с декларацией. */
type Declared = RegistryEntry & { readonly operation: Operation };
const opOf = (name: string) => REGISTRY.find((entry) => entry.name === name)!.operation!;   // `!`: имя взято из реестра, у всех записей есть operation
const sc = (frame: Framed) => frame.structuredContent as Content;   // `as`: структурированный результат — запись выдачи; ветви различаются полями
const dataOf = (frame: Framed) => sc(frame).data as Receipt | undefined;   // `as`: у ветвей с данными это запись; у ошибки ядра и пустой квитанции данных нет — поле читается через `!` только в ветви с данными
/** Успех «в данных нет предупреждений ядра»: в mcp только состояние закрытия внутреннего сеанса. */
const CLOSED = Object.freeze({ close: 'closed' });
const hasMessage = (frame: Framed) => 'ErrorMessage' in (dataOf(frame) ?? {});
const SAFE_TEXT = 'Нет прав на регистрацию лицензии';

/** Квитанция отказа (Result≠0) с ErrorMessage: отражение секрета в служебном сообщении. */
// `as`: необязательные параметры передаются явным undefined (в callLicenseRegister это «по умолчанию»), а тип параметров хелпера не допускает явный undefined.
const refusal = (op: LicenseOp, message: string, { version, componentKey, argv, args }: CallOptions = {}) => callLicenseRegister(op, { version, componentKey, argv, args, contents: receiptXml(op.name, { result: 17, message }) } as CallOptions);

for (const version of VERSIONS) {
  for (const op of LICENSE_REGISTER_OPS) {
    test(`license-register (1) ${op.name}, SOAP ${version}: безопасный успех — data точная, isError не выставлен, фиксированных предупреждений нет; ответ без отражения componentKey`, async () => {
      const bare = await callLicenseRegister(op, { version, contents: receiptXml(op.name, { result: 0 }) });
      assert.equal(bare.run.code, 0, bare.run.stderr);
      assert.deepEqual([bare.frame.isError, sc(bare.frame).operation, sc(bare.frame).data, sc(bare.frame).mcp, 'error' in sc(bare.frame)], [undefined, op.name, { Result: 0 }, CLOSED, false]);
      assertForms(bare.frame as ToolResult, op.name);   // `as`: assertForms принимает ToolResult; кадр вызова (CycleFrame) читается в той же части — content и structuredContent
      const withText = await callLicenseRegister(op, { version, contents: receiptXml(op.name, { result: 0, message: SAFE_TEXT }) });
      assert.deepEqual([withText.frame.isError, sc(withText.frame).data, sc(withText.frame).mcp], [undefined, { Result: 0, ErrorMessage: SAFE_TEXT }, CLOSED], 'безопасное сообщение выдаётся целиком');
      assertClean(withText.run, [LONG, SHORT], `${op.name} ${version}`, withText.frame);
    });

    test(`license-register (2) ${op.name}, SOAP ${version}: ключ componentKey в ErrorMessage — show выдаёт текст, hide убирает без предупреждения (общие правила служебных сообщений); Result сохранён, исход честный`, async () => {
      const message = `(${LONG.toUpperCase()})`;
      for (const [result, outcome, isError] of [[17, 'rejected', true], [0, undefined, undefined]] as const) {
        const contents = receiptXml(op.name, { result, message });
        const hidden = await callLicenseRegister(op, { version, contents, argv: ['--service-messages=hide'] });
        assert.equal(hidden.run.code, 0, hidden.run.stderr);
        assert.deepEqual([hidden.frame.isError, sc(hidden.frame).data, sc(hidden.frame).mcp], [isError, { Result: result }, { ...CLOSED, ...(outcome === undefined ? {} : { outcome }) }], `${op.name} hide Result=${result}: без текста и без предупреждения`);
        const shown = await callLicenseRegister(op, { version, contents, argv: ['--service-messages=show'] });
        assert.deepEqual([shown.frame.isError, sc(shown.frame).data, sc(shown.frame).mcp!.outcome, sc(shown.frame).mcp!.close, sc(shown.frame).mcp!.warnings], [isError, { Result: result, ErrorMessage: message }, outcome, 'closed', undefined], `${op.name} show Result=${result}: текст выдан, предупреждений нет`);
        for (const { frame } of [hidden, shown]) assertForms(frame as ToolResult, op.name);
      }
    });

    test(`license-register (3) ${op.name}, SOAP ${version}: ключ в другом поле ответа (Value производных StringResult/ObjectResult) выдаётся как данные службы — без отказа и без изменения исхода; ответ без ключа тоже выдан`, async () => {
      const delivered: readonly (readonly [type: string, result: number, value: string, componentKey: string])[] = [
        // [тип, Result, Value, componentKey]: длинный (8 точек) и короткий (7) ключ, любой регистр.
        ['StringResult', 17, LONG, LONG],
        ['StringResult', 0, `(${LONG.toUpperCase()})`, LONG],
        ['StringResult', 17, SHORT, SHORT],
        ['StringResult', 0, SHORT.toLowerCase(), SHORT],
        ['ObjectResult', 0, `(${LONG.toLowerCase()})`, LONG],
        ['ObjectResult', 17, SHORT.toUpperCase(), SHORT],
      ];
      for (const [type, result, value, componentKey] of delivered) {
        const { run, frame } = await callLicenseRegister(op, { version, componentKey, contents: receiptXml(op.name, { result, type, value }) });
        const label = `${op.name} ${type} Result=${result}`;
        assert.equal(run.code, 0, run.stderr);
        assert.ok(!('error' in sc(frame)), `${label}: отказа выдачи нет`);
        assert.deepEqual([frame.isError, dataOf(frame)!.$type, dataOf(frame)!.Result, sc(frame).mcp!.outcome], [result === 0 ? undefined : true, type, result, result === 0 ? undefined : 'rejected'], label);
        assert.deepEqual(type === 'ObjectResult' ? dataOf(frame)!.Value : { lexical: dataOf(frame)!.Value }, { ...(type === 'ObjectResult' ? { type: 'xs:string' } : {}), lexical: value }, `${label}: Value как пришёл`);
        assert.equal(run.posts.length, 3, `${label}: запись не повторяется`);
        assertForms(frame as ToolResult, label);
      }
      // Короткий ключ (7 точек) внутри другого текста — данные выданы как пришли; тип и значение — строго по ответу.
      const inside = await callLicenseRegister(op, { version, componentKey: SHORT, contents: receiptXml(op.name, { result: 0, type: 'ObjectResult', value: `(${SHORT})` }) });
      assert.deepEqual([inside.frame.isError, sc(inside.frame).data, sc(inside.frame).mcp], [undefined, { $type: 'ObjectResult', Result: 0, Value: { type: 'xs:string', lexical: `(${SHORT})` } }, CLOSED]);
    });

    test(`license-register (3б) ${op.name}, SOAP ${version}: значение componentKey, совпавшее с именем поля данных ($type, Value, Result) или значением $type, не мешает выдаче; чужой Value выдан точно`, async () => {
      const clean = 'SYNTH-VALUE-01';
      for (const name of ['$type', 'Value', 'Result', 'StringResult']) {
        const { frame } = await callLicenseRegister(op, { version, componentKey: name, contents: receiptXml(op.name, { result: 17, type: 'StringResult', value: clean }) });
        assert.deepEqual([frame.isError, sc(frame).data, sc(frame).mcp!.outcome], [true, { $type: 'StringResult', Result: 17, Value: clean }, 'rejected'], `${op.name}: ключ «${name}»`);
      }
    });

    test(`license-register (4) ${op.name}, SOAP ${version}: подтверждённый отказ службы (Result≠0) — rejected, isError, Result и безопасный текст выданы; три POST, метод один раз`, async () => {
      for (const result of [-1, 17]) {
        const { run, frame } = await callLicenseRegister(op, { version, contents: receiptXml(op.name, { result, message: SAFE_TEXT }) });
        assert.deepEqual([frame.isError, sc(frame).data, sc(frame).mcp], [true, { Result: result, ErrorMessage: SAFE_TEXT }, { ...CLOSED, outcome: 'rejected' }], `${op.name} Result=${result}`);
        assert.deepEqual([run.posts.length, methodPosts(run, op.name).length], [3, 1], 'отказ не повторяет запись');
        assertForms(frame as ToolResult, op.name);
      }
      // Отказ с данными производного типа: Result и Value выданы как пришли (значение, равное ключу, не мешает), исход rejected.
      const { frame } = await callLicenseRegister(op, { version, contents: receiptXml(op.name, { result: -2, type: 'StringResult', value: LONG }) });
      assert.deepEqual([frame.isError, sc(frame).data, sc(frame).mcp!.outcome], [true, { $type: 'StringResult', Result: -2, Value: LONG }, 'rejected']);
    });

    test(`license-register (5) ${op.name}, SOAP ${version}: нет квитанции — обычный Error из транспорта даёт internal_error/method/unknown ровно после одной попытки записи; пустая обёртка — absent/unknown; текст исключения не выдаётся`, async () => {
      const secretText = 'SYNTH-EXCEPTION-TEXT-0451';
      const fail = () => { throw new Error(secretText); };
      // Явная ссылка сеанса: один POST, повторов нет.
      const explicit = licenseRegisterEngine({ version, post: fail });
      const lost = await explicit.run(opOf(op.name), { ...op.args(LONG), sessionRef: explicit.openRef() });
      const error = sc(lost).error!;
      assert.deepEqual([lost.isError, error.code, error.phase, error.outcome, error.closeState, explicit.calls.length], [true, 'internal_error', 'method', 'unknown', 'not_attempted', 1], op.name);
      assert.ok(!JSON.stringify(lost).includes(secretText) && !JSON.stringify(lost).includes(LONG), 'ни текста исключения, ни секрета');
      // Внутренний цикл: вход и закрытие — служебные, метод записи отправлен ровно один раз.
      const reply: EngineOptions['post'] = (request, options) => options.phase === 'open' ? openReply(version, KEY) : options.phase === 'close' ? closeReply(version) : fail();
      const internal = licenseRegisterEngine({ version, post: reply });
      const closed = await internal.run(opOf(op.name), op.args(LONG));
      assert.deepEqual([sc(closed).error!.code, sc(closed).error!.phase, sc(closed).error!.outcome, sc(closed).error!.closeState], ['internal_error', 'method', 'unknown', 'closed']);
      assert.deepEqual(internal.calls.map(({ options }) => options.phase), ['open', 'method', 'close'], 'вход, одна запись, закрытие — без повторов');
      // Служба ответила пустой обёртке: квитанции нет, исход неизвестен; это не успех и не отказ.
      const { run, frame } = await callLicenseRegister(op, { version, contents: '' });
      assert.deepEqual([frame.isError, sc(frame).mcp!.dataState, sc(frame).mcp!.outcome, 'data' in sc(frame), run.posts.length], [true, 'absent', 'unknown', false, 3]);
      // Обязательное предупреждение ядра receipt_absent (в mcp.warnings, а не в error): без него «пустой» ответ читался бы как обычное отсутствие данных.
      assert.deepEqual(sc(frame).mcp!.warnings!.map(({ code }) => code), ['receipt_absent'], `${op.name} ${version}: пустая обёртка несёт receipt_absent`);
      assert.ok(!('error' in sc(frame)) && sc(frame).mcp!.close === 'closed', 'это результат с исходом unknown, а не ошибка ядра; внутренний сеанс закрыт');
    });

    test(`license-register (5б) ${op.name}, SOAP ${version}: повреждённая квитанция (нечисловой Result — в том числе равный ключу; посторонний элемент в обёртке ответа) — bad_receipt/method/unknown, без data и маркера, единственный POST записи`, async () => {
      // Определено по коду: receipt=unknown (operation-receipt.ts: readResultCode → null / wrapperShapeBad) и разбор не спасает отказ (receipt не rejected) → bad_receipt, исход unknown у значимой записи;
      // закрытие внутреннего цикла выполнено после метода (closeState closed). Ветвь «unknown» в branchOf тоже даёт bad_receipt, если разбор успел бы пройти.
      const corrupt: readonly (readonly [label: string, contents: string])[] = [
        ['Result не число', receiptXml(op.name, { result: 'abc', message: SAFE_TEXT })],
        ['Result равен ключу', receiptXml(op.name, { result: LONG })],
        ['посторонний элемент в обёртке ответа', `${receiptXml(op.name, { result: 0 })}<Extra>${LONG}</Extra>`],
        ['Result повторён', `${receiptXml(op.name, { result: 0 })}${receiptXml(op.name, { result: 17 })}`],
      ];
      for (const [label, contents] of corrupt) {
        const { run, frame } = await callLicenseRegister(op, { version, contents });
        const where = `${op.name} ${version}: ${label}`;
        assert.equal(run.code, 0, run.stderr);
        assert.deepEqual([frame.isError, Object.keys(sc(frame)), sc(frame).error!.code, sc(frame).error!.phase, sc(frame).error!.outcome, sc(frame).error!.closeState], [true, ['error'], 'bad_receipt', 'method', 'unknown', 'closed'], `${where}: ни data, ни mcp`);
        assert.deepEqual([run.posts.length, methodPosts(run, op.name).length], [3, 1], `${where}: запись не повторяется`);
        assert.deepEqual(methodPosts(run, op.name), [xmlRequest({ version, method: op.name, fields: [['sessionID', KEY], ...op.fields(LONG)] })], `${where}: единственный POST записи — точное тело`);
        assertForms(frame as ToolResult, where);
        assertClean(run, [LONG, SHORT], where, frame);
      }
    });

    test(`license-register (4б) ${op.name}, SOAP ${version}: отказ службы (Result≠0) с ErrorMessage и Value, совпадающими с ключом, — выдан как пришёл (rejected, isError); нечитаемое соседнее поле отбрасывается, отказ выдан без него`, async () => {
      // (1) Ключ в ErrorMessage и в Value производного типа: защиты эха нет, данные службы выданы целиком, исход rejected, запись не повторяется.
      for (const type of ['StringResult', 'ObjectResult']) {
        for (const [secret, message, value] of [[LONG, `(${LONG.toUpperCase()})`, `x${LONG.toLowerCase()}y`], [SHORT, SHORT.toLowerCase(), SHORT.toUpperCase()]] as const) {
          const { run, frame } = await callLicenseRegister(op, { version, componentKey: secret, contents: receiptXml(op.name, { result: 17, message, type, value }) });
          const where = `${op.name} ${version} ${type} ${[...secret].length} точек`;
          // Сравнивается ПОЛНЫЙ data обеих производных форм, включая Value (StringResult — строка; ObjectResult — типизированное значение {type, lexical}), а не только $type/Result/ErrorMessage
          const expectedValue = type === 'ObjectResult' ? { type: 'xs:string', lexical: value } : value;
          assert.deepEqual([frame.isError, 'error' in sc(frame), sc(frame).data, sc(frame).mcp!.outcome, sc(frame).mcp!.close, sc(frame).mcp!.warnings], [true, false, { $type: type, Result: 17, ErrorMessage: message, Value: expectedValue }, 'rejected', 'closed', undefined], where);
          assert.deepEqual([run.posts.length, methodPosts(run, op.name).length], [3, 1], `${where}: запись не повторяется`);
          assertForms(frame as ToolResult, where);
        }
      }
      // (2) Соседнее поле нечитаемо (посторонний элемент внутри результата не разбирается по схеме): достоверный отказ спасается (salvageRejection) —
      // Result и ErrorMessage выданы (ключ в тексте не мешает), нечитаемое поле отброшено с service_result_omitted; исход rejected, isError.
      const unreadable = `<${op.name}Result><Result>17</Result><ErrorMessage>(${LONG.toUpperCase()})</ErrorMessage><Extra>${LONG}</Extra></${op.name}Result>`;
      const { run, frame } = await callLicenseRegister(op, { version, contents: unreadable });
      const where = `${op.name} ${version} нечитаемое поле`;
      assert.equal(run.code, 0, run.stderr);
      assert.deepEqual([frame.isError, sc(frame).data, sc(frame).mcp!.outcome, sc(frame).mcp!.close, sc(frame).mcp!.warnings!.map(({ code }) => code)], [true, { Result: 17, ErrorMessage: `(${LONG.toUpperCase()})` }, 'rejected', 'closed', ['service_result_omitted']], where);
      assert.deepEqual([run.posts.length, methodPosts(run, op.name).length], [3, 1], `${where}: запись не повторяется`);
      assertForms(frame as ToolResult, where);
      assert.ok(!JSON.stringify(frame).includes('Extra'), `${where}: нечитаемое поле не выдано`);
    });

    test(`license-register (4в) ${op.name}, SOAP ${version}: подтверждённая успешная квитанция, которую нельзя выдать из-за предела кадра, — frame_limit/deliver/executed_unreadable без данных, закрытие описано, один POST записи`, async () => {
      // Минимальный --max-frame-bytes=4096 (нижняя граница спецификации limits.ts); как у соседних тестов предела кадра, проверка кадра tools/call отделена от ворот листинга (responseBudgetTest).
      for (const type of ['StringResult', 'ObjectResult']) {
        const { run, frame } = await callLicenseRegister(op, { version, responseBudgetTest: true, argv: ['--max-frame-bytes=4096'], contents: receiptXml(op.name, { result: 0, type, value: 'Z'.repeat(5000) }) });
        const where = `${op.name} ${version} ${type}`;
        assert.equal(run.code, 0, run.stderr);
        const error = sc(frame).error!;
        assert.deepEqual([frame.isError, Object.keys(sc(frame)), error.code, error.phase, error.outcome, error.closeState, error.limit?.name], [true, ['error'], 'frame_limit', 'deliver', 'executed_unreadable', 'closed', 'max-frame-bytes'], `${where}: квитанция была положительной, закрытие подтверждено`);
        assert.deepEqual([run.posts.length, methodPosts(run, op.name).length], [3, 1], `${where}: запись не повторяется`);
        assertForms(frame as ToolResult, where);
        assertClean(run, [LONG, SHORT, 'ZZZZZZZZ'], where, frame);
      }
      // Тот же исход на настоящем запуске БЕЗ responseBudgetTest, на наименьшем пределе, который допускают ворота листинга tools/list. Предел ИЗМЕРЯЕТСЯ: кадр tools/list для набора из одного
      // инструмента license-register при id=0 (штатный сериализатор кадра + LF), а не берётся из текста отказа запуска; размер Value задаётся относительно него, а не числом «с запасом».
      const { value: tools } = await withServer({ argv: [...S1_ARGV, `--allow-rule=name:${op.name}`], version, replies: [] }, ({ listTools }) => listTools() as Promise<ListedTool[]>);   // `as`: listTools отдаёт unknown[]; элементы — описания инструментов
      assert.deepEqual(tools.map(({ name }) => name), [op.name], 'набор из одного инструмента license-register');
      const minimum = Buffer.byteLength(serializeFrameLine({ jsonrpc: '2.0', id: 0, result: { tools } }), 'utf8') + 1;
      const limit = Math.max(minimum, 4096);        // нижняя граница самого флага — 4096: ниже неё предел не задать независимо от листинга
      const where = `${op.name} ${version} предел листинга ${limit}`;
      if (minimum > 4096) {
        // Измеренное значение — действительно граница ворот: на байт меньше запуск отвергается до первого запроса к службе.
        const refused = await callLicenseRegisterRaw(op, { version, argv: [`--max-frame-bytes=${minimum - 1}`], contents: receiptXml(op.name, { result: 0 }) });
        assert.notEqual(refused.run.code, 0, `${where}: предел на байт ниже листинга запуск отвергает`);
        assert.equal(refused.run.posts.length, 0, `${where}: отказ запуска до обращения к службе`);
      }
      // Контроль: на том же пределе обычный (короткий) успех выдаётся — отказ ниже вызван размером Value, а не пределом как таковым.
      const small = await callLicenseRegister(op, { version, argv: [`--max-frame-bytes=${limit}`], contents: receiptXml(op.name, { result: 0, type: 'StringResult', value: 'ok' }) });
      assert.equal(small.run.code, 0, small.run.stderr);
      assert.deepEqual([small.frame.isError, sc(small.frame).data], [undefined, { $type: 'StringResult', Result: 0, Value: 'ok' }], `${where}: короткий ответ помещается`);
      // Value ДЛИНОЙ в сам предел: кадр несёт две копии данных (content и structuredContent), поэтому он заведомо больше предела, а ответ службы всё ещё далеко от предела размера SOAP-ответа.
      for (const type of ['StringResult', 'ObjectResult']) {
        const { run, frame } = await callLicenseRegister(op, { version, argv: [`--max-frame-bytes=${limit}`], contents: receiptXml(op.name, { result: 0, type, value: 'Z'.repeat(limit) }) });
        assert.equal(run.code, 0, run.stderr);
        const error = sc(frame).error!;
        assert.deepEqual([frame.isError, Object.keys(sc(frame)), error.code, error.phase, error.outcome, error.closeState, error.limit?.name], [true, ['error'], 'frame_limit', 'deliver', 'executed_unreadable', 'closed', 'max-frame-bytes'], `${where} ${type}`);
        assert.deepEqual([run.posts.length, methodPosts(run, op.name).length], [3, 1], `${where} ${type}: запись не повторяется`);
        assertForms(frame as ToolResult, where);
        assertClean(run, [LONG, SHORT, 'ZZZZZZZZ'], where, frame);
      }
    });

    test(`license-register (8) ${op.name}, SOAP ${version}: ровно один POST записи с точным телом (вход и закрытие внутреннего цикла — служебные); при sessionRef — единственный POST`, async () => {
      const { run, frame } = await callLicenseRegister(op, { version, contents: receiptXml(op.name, { result: 0 }) });
      assert.equal(run.code, 0, run.stderr);
      assert.equal(frame.isError, undefined);
      assert.equal(run.posts.length, 3, 'вход, метод, закрытие');
      assert.deepEqual(methodPosts(run, op.name), [xmlRequest({ version, method: op.name, fields: [['sessionID', KEY], ...op.fields(LONG)] })], 'ровно один POST записи и его точное тело');
      assert.ok(!run.posts[0]!.text.includes(`<${op.name} `) && !run.posts[2]!.text.includes(`<${op.name} `), 'служебные POST — не запись');   // `!`: внутренний цикл — три POST, индексы в пределах
      const kit = licenseRegisterEngine({ version, post: () => xmlReply(op.name, receiptXml(op.name, { result: 0 }), version) });
      const direct = await kit.run(opOf(op.name), { ...op.args(LONG), sessionRef: kit.openRef() });
      assert.equal(direct.isError, undefined);
      assert.deepEqual(kit.calls.map(({ options }) => options.phase), ['method'], 'одна запись, без входа и закрытия');
      assert.equal(new TextDecoder().decode(kit.calls[0]!.request.body), xmlRequest({ version, method: op.name, fields: [['sessionID', KEY], ...op.fields(LONG)] }));
      assert.ok(!JSON.stringify(direct).includes(KEY), 'ключ сеанса не выдаётся');
    });
  }
}

test('license-register (5) оба имени, обе формы SOAP: Fault метода записи — soap_fault/method/unknown и одна запись; текст Fault и маркер не выдаются', async () => {
  for (const version of VERSIONS) for (const op of LICENSE_REGISTER_OPS) {
    const text = `SYNTH-FAULT ${LONG}`;
    const { run, frame } = await callLicenseRegister(op, { version, replies: [openReply(version, KEY), { status: 500, body: fault({ version, text }), contentType: version === '1.1' ? 'text/xml; charset=utf-8' : 'application/soap+xml; charset=utf-8' }, closeReply(version)] });
    assert.deepEqual([frame.isError, sc(frame).error!.code, sc(frame).error!.phase, sc(frame).error!.outcome, sc(frame).error!.closeState], [true, 'soap_fault', 'method', 'unknown', 'closed'], `${op.name} ${version}`);
    assert.deepEqual([run.posts.length, methodPosts(run, op.name).length], [3, 1], 'ноль повторов записи');
    assertClean(run, [LONG, 'SYNTH-FAULT'], `${op.name} ${version}`, frame);
  }
});

// ───────────── (6) любое значение componentKey: пустое, 7 и 8 кодовых точек, CR/LF, число; режимы отражения реквизитов ─────────────

test('license-register (6) любое значение componentKey (оба имени, обе формы SOAP): пустое, 7 и 8 кодовых точек, с CR/LF, число — ErrorMessage выдаётся как пришёл, предупреждений нет, отказа нет; пропуск аргумента даёт тот же результат', async () => {
  const multi = `${LONG}\r\n${SHORT}`;
  // [ключ, служебное сообщение]: совпадение целиком, внутри текста, в другом регистре, с переносами — ни одно не меняет выдачу. SHORT: 8 единиц UTF-16, но 7 кодовых точек.
  const cases: readonly (readonly [key: string, message: string])[] = [
    [SHORT, SHORT], [SHORT, SHORT.toUpperCase()], [SHORT, `(${SHORT})`], [SHORT, `${SHORT.slice(0, -1)}`],
    [LONG, LONG], [LONG, `(${LONG})`], [LONG, `(${LONG.toUpperCase()})`], [LONG, `x${LONG.toLowerCase()}y`], [LONG, `(${LONG.slice(0, -1)})`],
    [multi, `(${multi.toLowerCase().replace('\r\n', '\n')})`], [multi, `(${LONG.toLowerCase()})`],
    ['', ''], ['', SAFE_TEXT], ['17', '17'], ['17', SAFE_TEXT],
  ];
  for (const version of VERSIONS) for (const op of LICENSE_REGISTER_OPS) {
    for (const [key, message] of cases) {
      const { run, frame } = await refusal(op, message, { version, componentKey: key });
      const label = `${op.name} ${version}: ключ ${[...key].length} точек, сообщение ${[...message].length} точек`;
      assert.equal(run.code, 0, run.stderr);
      assert.deepEqual([hasMessage(frame), dataOf(frame)!.Result, sc(frame).mcp!.outcome, sc(frame).mcp!.warnings], [true, 17, 'rejected', undefined], label);
      assert.equal(dataOf(frame)!.ErrorMessage, message, `${label}: выдано как пришло`);
    }
    // Пропуск аргумента: то же поведение, сообщение выдаётся.
    const missing = await refusal(op, SAFE_TEXT, { version, args: op.args(undefined) });
    assert.deepEqual([missing.frame.isError, sc(missing.frame).data], [true, { Result: 17, ErrorMessage: SAFE_TEXT }], `${op.name}: пропуск componentKey`);
    assert.equal(methodPosts(missing.run, op.name).length, 1);
  }
});

test('license-register (6) число, равное ключу: Result=17 при componentKey «17» и Result=17 при «18» выдаются одинаково — подтверждённый отказ rejected без ошибки выдачи', async () => {
  for (const version of VERSIONS) for (const op of LICENSE_REGISTER_OPS) {
    for (const componentKey of ['17', '18']) {
      const { frame } = await callLicenseRegister(op, { version, componentKey, contents: receiptXml(op.name, { result: 17 }) });
      assert.deepEqual([frame.isError, sc(frame).data, sc(frame).mcp!.outcome, 'error' in sc(frame)], [true, { Result: 17 }, 'rejected', false], `${op.name}: ключ «${componentKey}»`);
    }
  }
});

test('license-register (6) режим --credential-reflection на componentKey не влияет (off/exact/substring), --service-messages=hide убирает только ErrorMessage, Value выдаётся', async () => {
  for (const version of VERSIONS) for (const op of LICENSE_REGISTER_OPS) for (const mode of ['off', 'exact', 'substring']) {
    const argv = [`--credential-reflection=${mode}`];
    const label = `${op.name} ${version} ${mode}`;
    const message = await refusal(op, `(${LONG})`, { version, argv });
    assert.deepEqual([hasMessage(message.frame), dataOf(message.frame)!.Result, sc(message.frame).mcp!.warnings], [true, 17, undefined], `${label}: ErrorMessage`);
    const value = await callLicenseRegister(op, { version, argv, contents: receiptXml(op.name, { result: 0, type: 'StringResult', value: LONG }) });
    assert.deepEqual([value.frame.isError, sc(value.frame).data], [undefined, { $type: 'StringResult', Result: 0, Value: LONG }], `${label}: Value`);
    const hidden = await callLicenseRegister(op, { version, argv: [...argv, '--service-messages=hide'], contents: receiptXml(op.name, { result: 0, message: `(${LONG})`, type: 'StringResult', value: `(${LONG})` }) });
    assert.deepEqual([hidden.frame.isError, sc(hidden.frame).data], [undefined, { $type: 'StringResult', Result: 0, Value: `(${LONG})` }], `${label}: hide убирает только ErrorMessage`);
  }
});

test('license-register (6) самопроверка детектора утечек: нормализованная форма маркера (CRLF/CR/LF в любом сочетании, регистр, JSON- и XML-представление) в stdout, stderr, кадре или тексте предупреждения ОТВЕРГАЕТСЯ; чистый и несвязанный вывод проходит', () => {
  const frameWith = (warning: string) => ({ isError: true, structuredContent: { operation: 'X', mcp: { warnings: [{ code: 'service_message_omitted', message: warning }] } }, content: [{ type: 'text', text: '{}' }] });
  const clean = { stdout: '{"jsonrpc":"2.0"}\n', stderr: 'HTTP не шифрует трафик.\n' };
  const cleanFrame = frameWith('Служебное сообщение опущено.');
  assert.doesNotThrow(() => assertClean(clean, [`${LONG}\r\n${SHORT}`], 'контроль', cleanFrame), 'контроль: чистый вывод не отвергается');
  // [секрет, эхо в нормализованной форме]: секрет с CRLF — эхо с LF в нижнем регистре и т. д.; секрет с LF — эхо с CRLF в верхнем регистре.
  const crlf = `${LONG}\r\n${SHORT}`;
  const lf = `${LONG}\n${SHORT}`;
  const pairs: [secret: string, echo: string][] = [
    [crlf, lf], [crlf, lf.toLowerCase()], [crlf, lf.toUpperCase()], [crlf, crlf.toLowerCase()], [crlf, JSON.stringify(lf.toLowerCase()).slice(1, -1)], [crlf, JSON.stringify(crlf.toUpperCase()).slice(1, -1)],
    [lf, crlf], [lf, crlf.toUpperCase()], [lf, JSON.stringify(crlf.toLowerCase()).slice(1, -1)], [LONG, LONG.toUpperCase()],
  ];
  // Два переноса, записанных по-разному: секрет `A\r\nB\nC`, эхо `A\nB\r\nC` (и наоборот, и одиночные CR) — после нормализации строки равны, значит это утечка; то же в JSON- и XML-представлении.
  const mixed = `${LONG}\r\n${SHORT}\n${LONG}`;
  const swapped = `${LONG}\n${SHORT}\r\n${LONG}`;
  const lone = `${LONG}\r${SHORT}\n${LONG}`;
  for (const [secret, echo] of [[mixed, swapped], [swapped, mixed], [mixed, lone], [lone, swapped], [mixed, `${LONG}\n${SHORT}\n${LONG}`], [`${LONG}\n${SHORT}\n${LONG}`, swapped]] as const) {
    pairs.push([secret, echo], [secret, echo.toUpperCase()], [secret, JSON.stringify(echo).slice(1, -1)], [secret, JSON.stringify(echo.toLowerCase()).slice(1, -1)], [secret, escapeText(echo)], [secret, escapeText(echo).toUpperCase()]);
  }
  for (const [secret, echo] of pairs) {
    const where = `секрет ${[...secret].length} точек (CRLF: ${secret.includes('\r')}), эхо ${JSON.stringify(echo)}`;
    assert.throws(() => assertClean({ ...clean, stdout: `{"x":"${echo}"}\n` }, [secret], where), assert.AssertionError, `${where}: stdout`);
    assert.throws(() => assertClean({ ...clean, stderr: `сбой ${echo}\n` }, [secret], where), assert.AssertionError, `${where}: stderr`);
    assert.throws(() => assertClean(clean, [secret], where, frameWith(`Сообщение ${echo}.`)), assert.AssertionError, `${where}: текст предупреждения`);
    assert.throws(() => assertClean(clean, [secret], where, { ...cleanFrame, content: [{ type: 'text', text: echo }] as TextBlock[] }), assert.AssertionError, `${where}: content`);   // `as`: тип кадра хелпера описывает у content только text, а форма кадра несёт ещё type
  }
  // Пустой секрет форм не имеет (иначе пустая строка «входила» бы в любой вывод); похожее, но иное эхо не принимается за утечку.
  assert.deepEqual(leakForms(''), []);
  assert.doesNotThrow(() => assertClean(clean, [crlf], 'контроль', frameWith(`(${LONG.slice(0, -1)})`)), 'неполное вхождение — не утечка');
  // Ложные срабатывания: несвязанный текст с переносами (любого вида), иное число переносов и неполные куски секрета утечкой не считаются — во всех каналах и представлениях.
  const unrelated = [
    'Служебное сообщение\r\nс переносом\nи ещё одним\rпереносом', 'ABC\r\nDEF\nGHI', `${LONG.slice(0, -1)}\n${SHORT}\n${LONG.slice(0, -1)}`, `${LONG}\n\n${SHORT}\n${LONG}`, `${LONG}${SHORT}${LONG}`, `${SHORT}\n${LONG}\r\n${SHORT.slice(1)}`,
  ];
  for (const text of unrelated) {
    for (const echo of [text, JSON.stringify(text).slice(1, -1), escapeText(text), text.toUpperCase()]) {
      const where = `несвязанный текст ${JSON.stringify(echo)}`;
      assert.doesNotThrow(() => assertClean({ ...clean, stdout: `{"x":"${echo}"}\n`, stderr: `сбой ${echo}\n` }, [mixed, crlf, lf], where, { ...frameWith(`Сообщение ${echo}.`), content: [{ type: 'text', text: echo }] as TextBlock[] }), where);
    }
  }
});

// ───────────── (7) вход не возвращается полем и не попадает в диагностику MCP; описание инструмента ─────────────

test('license-register (7) MCP не добавляет componentKey в ответ и диагностику: в данных нет поля входа, stderr чист; значение выдаётся только там, где его вернула служба; описание обоих инструментов предупреждает об истории клиента', async () => {
  for (const version of VERSIONS) for (const op of LICENSE_REGISTER_OPS) {
    // Ответы, в которых служба не повторяет ключ: ни данные, ни кадр, ни потоки его не содержат.
    const quiet = [receiptXml(op.name, { result: 0 }), receiptXml(op.name, { result: 17, message: SAFE_TEXT }), receiptXml(op.name, { result: 0, type: 'StringResult', value: 'SYNTH-VALUE-01' }), ''];
    for (const contents of quiet) {
      const { run, frame } = await callLicenseRegister(op, { version, contents });
      assert.equal(run.code, 0, run.stderr);
      assertClean(run, [LONG, SHORT], `${op.name} ${version}`, frame);
      assert.ok(!('componentKey' in (dataOf(frame) ?? {})) && !('args' in sc(frame)), 'вход не возвращается полем');
      assert.deepEqual(run.stderr.split('\n').filter((line) => line !== '' && !line.startsWith('HTTP не шифрует')), [], 'в stderr только штатное предупреждение loopback-HTTP, иной диагностики нет');
    }
    // Служба вернула ключ: он выдан как данные службы, но не попал в stderr и в поля входа.
    const echoed = await callLicenseRegister(op, { version, contents: receiptXml(op.name, { result: 17, message: LONG, type: 'StringResult', value: LONG }) });
    assert.deepEqual([dataOf(echoed.frame)!.ErrorMessage, dataOf(echoed.frame)!.Value], [LONG, LONG], `${op.name}: ответ службы выдан`);
    assert.ok(!('componentKey' in dataOf(echoed.frame)!) && !('args' in sc(echoed.frame)), 'вход не возвращается полем');
    assert.ok(!echoed.run.stderr.includes(LONG), 'в stderr значения нет');
  }
  const { value } = await withServer({ argv: [...S1_ARGV, '--allow-rule=name:LicenseRegisterServer', '--allow-rule=name:LicenseRegisterFeatureObject'], replies: [] }, ({ listTools }) => listTools() as Promise<ListedTool[]>);
  for (const op of LICENSE_REGISTER_OPS) {
    const tool = value.find(({ name }) => name === op.name);
    assert.ok(tool, `${op.name}: инструмент опубликован`);
    assert.equal(tool.description, opOf(op.name).description, 'опубликованное описание — из декларации');
    assert.ok(tool.description.includes(COMPONENT_KEY_HISTORY_WARNING), 'единое предупреждение об истории клиента');
    assert.ok(!/\(секрет\)/.test(tool.description), 'ключ не назван секретом: защиты эха нет');
  }
});

// ───────────── метки деклараций и редакция ─────────────

test('метки domain/risk/data каждой декларации (S1 и прочие), где модуль их задаёт, совпадают со строкой REVISION.rowFor(name); у license-register — license/security/[license]', () => {
  const declared = REGISTRY.filter((entry): entry is Declared => entry.operation !== undefined);
  assert.ok(declared.length >= 2 && declared.some((entry) => entry.operation.sessionClass === 'S1'), 'в реестре есть декларации S1');
  const names = new Set(REVISION.names());
  const mismatches: string[] = [];
  for (const { name, operation } of declared) {
    assert.ok(names.has(name), `${name}: строка редакции существует`);
    const row = REVISION.rowFor(name)!;   // `!`: имена деклараций совпадают со строками редакции — проверено выше
    for (const key of ['domain', 'risk'] as const) if (operation[key] !== undefined && operation[key] !== row[key]) mismatches.push(`${name}.${key}: декларация «${operation[key]}», редакция «${row[key]}»`);
    if (operation.data !== undefined && JSON.stringify([...operation.data]) !== JSON.stringify([...row.data])) mismatches.push(`${name}.data: декларация ${JSON.stringify(operation.data)}, редакция ${JSON.stringify(row.data)}`);
  }
  assert.deepEqual(mismatches, [], 'рассинхронизация меток деклараций и REVISION');
  for (const { name } of LICENSE_REGISTER_OPS) assert.deepEqual([opOf(name).domain, opOf(name).risk, [...opOf(name).data], opOf(name).sessionClass, opOf(name).effect, Object.hasOwn(opOf(name), 'secretArgs')], ['license', 'security', ['license'], 'S1', 'security_write', false], name);
});
