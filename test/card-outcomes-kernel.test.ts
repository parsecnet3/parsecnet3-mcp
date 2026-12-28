// Cross-check of the reference cards with the kernel: the outcome a card describes for a missing, repeated or unreadable result, an empty receipt and the continue codes is the outcome
// the kernel returns on a mock service. The kernel runs in a child process (test/helpers/card-outcomes-probe.ts): its mock kit builds its own type layer, which must not be mixed
// with the registry the generator reads.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import type { JsonObject } from '../contracts/kernel.d.mts';
import { REGISTRY } from '../src/registry.ts';
import { DICTIONARY, buildCards, requiresValue } from '../scripts/gen-reference.ts';
import { loadVerification, parseNotes } from '../scripts/lib/data-files.ts';
import { NAMES, asParts, splitParts, syntheticNotes } from './helpers/doc-data.ts';

type Lang = 'en' | 'ru';
/** What the probe prints for one answer (test/helpers/card-outcomes-probe.ts): a projection, every field optional; a field is narrowed where it is read. */
interface Observed {
  readonly isError?: boolean;
  readonly data?: boolean;
  readonly dataState?: string;
  readonly outcome?: string;
  readonly warning?: string;
  readonly code?: string;
  readonly errorOutcome?: string | null;
  readonly dataKeys?: readonly string[];
  readonly posts?: number;
  readonly warnings?: readonly string[];
  readonly limit?: { readonly name?: string; readonly max?: number; readonly actual?: number };
  readonly bytes?: number;
  readonly mode?: string;
  readonly echo?: string;
  readonly messageKept?: boolean;
}
interface Observation { readonly label: string; readonly name: string; readonly observed: Observed }
/** The declaration facts of one operation as the probe prints them. */
interface Fact {
  readonly policy?: string;
  readonly effect?: string;
  readonly session?: string;
  readonly result?: string | null;
  readonly min?: number | null;
  readonly nillable?: boolean | null;
  readonly branches?: readonly string[];
}
interface ProbeOutput { readonly facts: Readonly<Record<string, Fact>>; readonly observations: readonly Observation[] }

const notes = parseNotes(asParts(splitParts(syntheticNotes())), NAMES);
const verification = await loadVerification(NAMES);
const cards: Readonly<Record<Lang, ReadonlyMap<string, string>>> = { en: buildCards({ lang: 'en', notes, verification }), ru: buildCards({ lang: 'ru', notes, verification }) };
const entry = (name: string) => REGISTRY.find((item) => item.name === name);
const probe = spawnSync(process.execPath, [fileURLToPath(new URL('./helpers/card-outcomes-probe.ts', import.meta.url))], { encoding: 'utf8', timeout: 120_000, maxBuffer: 1 << 24 });
// The mock kit holds two operations of the BaseResult family that the real catalog has under other names; the card of the real operation of the same shape is the one checked.
// The writes of the delivery cases stand for the classes of the real catalog: a write on the operator session without a lifecycle role, and an ordinary write.
const CARD_OF: Readonly<Record<string, string>> = Object.freeze({ GetGuidValue: 'GetPersonWorktimeSchedule', CreateGuidThing: 'CreatePerson', GuidWriteOnSession: 'EventsSubscribe', StringWriteOnSession: 'EventsSubscribe', StringWrite: 'ActivateVisitorRequest' });
const cardName = (name: string): string => CARD_OF[name] ?? name;
// ! below: the card, the result section and the observation exist by the design of the probe; a missing one is a TypeError, as before.
const resultSection = (lang: Lang, name: string): string => cards[lang].get(cardName(name))!.split('\n## ').find((part) => part.startsWith(DICTIONARY[lang].sections.result))!;

test('пробный процесс ядра отработал и вернул объявления и ответы', () => {
  assert.equal(probe.status, 0, probe.stderr.slice(0, 500));
  const { facts, observations }: ProbeOutput = JSON.parse(probe.stdout);
  assert.equal(Object.keys(facts).length, 9);
  assert.ok(observations.length >= 33);
});

test('объявления макета ядра и реестра равны в том, что решает исход: политика, эффект, класс сеанса, поле результата, обязательность, ветви схемы', () => {
  const { facts }: ProbeOutput = JSON.parse(probe.stdout);
  for (const [name, kit] of Object.entries(facts)) {
    const real = entry(cardName(name))!.operation!;
    const field = real.response.fields.find((item) => item.name.local === real.projection.result);
    const branches = Object.keys(real.outputSchema.$defs as JsonObject).filter((key) => ['Present', 'Absent', 'AbsentReceipt'].includes(key)).sort();
    const same = { policy: real.resultPolicy, effect: real.effect, session: real.sessionClass, result: real.projection.result, min: field?.min ?? null, nillable: field?.nillable ?? null, branches };
    // A stand-in of another name shares what decides the outcome (policy, effect, branches, the required `Value`), not the session class or the field name.
    if (CARD_OF[name] === undefined) assert.deepEqual(kit, same, name);
    else {
      assert.deepEqual([kit.policy, kit.effect, kit.branches], [same.policy, same.effect, same.branches], `${name} ~ ${cardName(name)}`);
      assert.equal(requiresValue(real), true, `${cardName(name)}: обязательное Value, как у макета`);
    }
  }
});

test('что говорит карточка, то и возвращает ядро: путь поля (error.* или mcp.*), код, исход, предупреждение и отсутствие data — для каждого наблюдаемого ответа, на обоих языках', () => {
  const { observations }: ProbeOutput = JSON.parse(probe.stdout);
  const NULL_OUTCOME = /`error\.outcome(: null|` is `null`|` равен `null`)/;
  const NO_DATA = /(without|no|без) `data`/;
  for (const { label, name, observed } of observations) {
    for (const lang of ['en', 'ru'] as const) {
      const section = resultSection(lang, name);
      const need: (string | RegExp)[] = [];
      if (observed.code !== undefined) need.push(`\`${observed.code}\``, observed.errorOutcome === null ? NULL_OUTCOME : new RegExp(`\`error\\.outcome(: |\` is |\` равен )\`?"${observed.errorOutcome}"`), NO_DATA);
      if (observed.dataState !== undefined) need.push('`mcp.dataState: "absent"`');
      if (observed.warning === 'receipt_absent') need.push(`\`${observed.warning}\``, NO_DATA);
      // A refusal kept with damaged remaining data: the card names the warning, the kept outcome and that `data` holds only the receipt.
      if (observed.warning === 'service_result_omitted') need.push('`service_result_omitted`', lang === 'en' ? 'only `Result`' : 'только `Result`');
      if (observed.warnings?.includes('service_message_omitted')) need.push('`service_message_omitted`');
      if (observed.warnings?.includes('frame_limit')) need.push('`frame_limit`', '`max-frame-bytes`');
      if (observed.outcome !== undefined) need.push(`\`mcp.outcome: "${observed.outcome}"\``);
      if (observed.isError && observed.code === undefined) need.push('`isError: true`');
      for (const marker of need) assert.ok(typeof marker === 'string' ? section.includes(marker) : marker.test(section), `${lang} ${name} [${label}]: ${String(marker)} <- ${JSON.stringify(observed)}`);
      // A failure carries its outcome in error.outcome and has no data; a success-shaped unknown/rejected carries mcp.outcome.
      if (observed.code !== undefined) assert.equal(observed.data, false, `${name} [${label}]`);
    }
  }
  // The shapes the cards name, as the kernel produced them.
  const find = (label: string): Observed => observations.find((item) => item.label === label)!.observed;
  assert.deepEqual(find('required scalar of a read: missing'), { isError: true, data: false, code: 'xml_invalid', errorOutcome: null });
  assert.deepEqual(find('required scalar of a read: repeated'), { isError: true, data: false, code: 'bad_receipt', errorOutcome: null });
  assert.deepEqual(find('optional result of a read: missing'), { isError: false, data: false, dataState: 'absent' });
  assert.deepEqual(find('optional result of a write: missing'), { isError: true, data: false, dataState: 'absent', outcome: 'unknown', warning: 'receipt_absent' });
  const { warning: closeWarning, ...closed } = find('close: confirmed');
  assert.deepEqual(closed, { isError: false, data: false, dataState: 'absent' });
  assert.equal(closeWarning, 'child_resources_may_remain', 'a confirmed session close also warns about resources that may remain; the risk text of the card names the unclosed session');
  assert.deepEqual(find('continue: code 7'), { isError: true, data: true, outcome: 'unknown' });
  assert.deepEqual(find('continue: result missing'), { isError: true, data: false, code: 'bad_receipt', errorOutcome: 'unknown' });
});

test('квитанция семейства BaseResult: повреждённая квитанция и читаемый отказ с повреждёнными данными — разные ответы ядра, и карточка разделяет их; пример с обязательным Value — у операций с обязательным Value', () => {
  const { observations }: ProbeOutput = JSON.parse(probe.stdout);
  const of = (name: string, label: string): Observed => observations.find((item) => item.name === name && item.label === `base [${name}]: ${label}`)!.observed;
  const effect = { OpenEventHistorySession: 'unknown', CreateGuidThing: 'unknown', GetGuidValue: null };
  for (const [name, outcome] of Object.entries(effect)) {
    // A readable refusal without the required `Value` or with an unreadable one: the outcome is kept, the data is only the receipt, the warning is added.
    for (const label of ['refusal, required Value missing', 'refusal, Value unreadable']) {
      const { isError, outcome: kept, warning, dataKeys, code } = of(name, label);
      assert.deepEqual([isError, kept, warning, code], [true, 'rejected', 'service_result_omitted', undefined], `${name} [${label}]`);
      assert.ok(dataKeys!.every((key) => key === 'Result' || key === 'ErrorMessage') && dataKeys!.includes('Result'), `${name} [${label}]: в data только квитанция`);
    }
    // A damaged receipt and a confirmed receipt without the required `Value`: errors without data, the outcome in error.outcome.
    for (const label of ['Result unreadable', 'Result missing in the wrapper', 'Result repeated']) assert.deepEqual(of(name, label), { isError: true, data: false, code: 'bad_receipt', errorOutcome: outcome }, `${name} [${label}]`);
    assert.deepEqual(of(name, 'confirmed, required Value missing'), { isError: true, data: false, code: 'xml_invalid', errorOutcome: name === 'GetGuidValue' ? null : 'executed_unreadable' }, name);
    const card = cardName(name);
    assert.equal(requiresValue(entry(card)!.operation!), true, card);
    for (const [lang, text] of [['en', 'the required `Value` is missing'], ['ru', 'нет обязательного `Value`']] as const) {
      const section = resultSection(lang, name);
      assert.ok(section.includes(text) && section.includes('`service_result_omitted`') && section.includes('`bad_receipt`') && section.includes('`xml_invalid`'), `${lang} ${card}`);
      // The card must not promise an error without data for the readable refusal: the refusal sentence is the one that names the kept outcome.
      const start = section.indexOf(lang === 'en' ? 'A readable refusal' : 'Читаемый отказ');
      assert.ok(start >= 0, `${lang} ${card}: предложение об отказе`);
      const sentence = section.slice(start, section.indexOf('`service_result_omitted`', start));
      assert.ok(sentence.includes('mcp.outcome: "rejected"') && !/without `data`|без `data`|`structuredContent\.error`/.test(sentence), `${lang} ${card}: отказ не обещан как ошибка без data`);
    }
  }
});

test('квитанция семейства BaseResult: ошибка декодирования и ошибка выдачи — разные коды; граница кадра по настоящему сериализатору: ровно помещается — выдан, на байт меньше — frame_limit без повтора; ключ в Value — unsafe_output; карточка называет их отдельными предложениями на обоих языках', () => {
  const { observations }: ProbeOutput = JSON.parse(probe.stdout);
  const of = (name: string, label: string): Observed => observations.find((item) => item.name === name && item.label === `delivery [${name}]: ${label}`)!.observed;
  const outcomeOf: Readonly<Record<string, string | null>> = { OpenEventHistorySession: 'executed_unreadable', GetGuidValue: null, CreateGuidThing: 'executed_unreadable' };
  for (const [name, outcome] of Object.entries(outcomeOf)) {
    // A confirmed receipt: the limit exactly at the size of the whole answer delivers it; one byte less is an error with the name of the limit and the measured size, without data and without a second request.
    const exact = of(name, 'confirmed, frame exactly the answer');
    assert.deepEqual([exact.isError, exact.data, exact.code], [false, true, undefined], `${name}: ровно помещается`);
    const short = of(name, 'confirmed, frame one byte short');
    assert.deepEqual([short.isError, short.data, short.code, short.errorOutcome, short.posts], [true, false, 'frame_limit', outcome, 1], `${name}: на байт меньше`);
    assert.deepEqual(short.limit, { name: 'max-frame-bytes', max: short.bytes! - 1, actual: short.bytes }, `${name}: предел и измеренный размер`);
    // A refusal whose long `ErrorMessage` does not fit: the message is left out with a warning, `Result` and the outcome stay.
    const refusal = of(name, 'refusal, frame one byte short');
    assert.deepEqual([refusal.isError, refusal.outcome, refusal.code, refusal.warnings!.includes('service_message_omitted'), refusal.dataKeys!.includes('Result'), refusal.dataKeys!.includes('ErrorMessage')], [true, 'rejected', undefined, true, true, false], `${name}: отказ без сообщения`);
    assert.equal(of(name, 'refusal, frame exactly the answer').dataKeys!.includes('ErrorMessage'), true, `${name}: ровно помещается — сообщение на месте`);
    // The decoding failure of the same confirmed receipt has another code.
    const decoding = observations.find((item) => item.name === name && item.label === `base [${name}]: confirmed, required Value missing`)!.observed;
    assert.deepEqual([decoding.code, decoding.errorOutcome], ['xml_invalid', outcome], `${name}: декодирование`);
    assert.notEqual(decoding.code, short.code);
  }
  for (const name of ['GetGuidValue', 'CreateGuidThing']) {
    const confirmed = of(name, 'confirmed, Value shows a session key');
    assert.deepEqual([confirmed.isError, confirmed.data, confirmed.code, confirmed.errorOutcome], [true, false, 'unsafe_output', outcomeOf[name]], `${name}: подтверждённый результат с ключом`);
  }
  // A refusal that cannot be delivered whole: a read and a write on the operator session keep the receipt (a size failure with the warning, a key in the data with `service_result_omitted`), the other writes
  // fail with the delivery code and the outcome of the refusal. The card of each class says what the kernel did.
  for (const lang of ['en', 'ru'] as const) {
    const rt = DICTIONARY[lang].resultTexts;
    for (const name of ['GetObjectName', 'StringWrite', 'StringWriteOnSession']) {
      const exact = of(name, 'refusal, long Value, frame exactly the answer');
      assert.deepEqual([exact.isError, exact.outcome, exact.dataKeys!.includes('Value')], [true, 'rejected', true], `${name}: ровно помещается`);
      const short = of(name, 'refusal, long Value, frame one byte short');
      const keeps = short.code === undefined;
      assert.equal(keeps, name !== 'StringWrite', `${name}: квитанцию сохраняют чтение и запись по ссылке сеанса`);
      if (keeps) assert.deepEqual([short.outcome, short.warnings!.includes('frame_limit'), short.dataKeys!.includes('Value'), short.dataKeys!.includes('Result')], ['rejected', true, false, true], `${name}: сокращено до квитанции`);
      else assert.deepEqual([short.code, short.errorOutcome, short.limit!.name], ['frame_limit', 'rejected', 'max-frame-bytes'], `${name}: ошибка выдачи`);
      const section = resultSection(lang, name);
      assert.ok(section.includes(keeps ? rt.refusalFrameKeeps : rt.refusalFrameFails), `${lang} ${name}: карточка говорит то, что сделало ядро`);
      assert.ok(!section.includes(keeps ? rt.refusalFrameFails : rt.refusalFrameKeeps), `${lang} ${name}: и не говорит обратного`);
    }
    for (const name of ['GetGuidValue', 'CreateGuidThing', 'GuidWriteOnSession']) {
      const unsafe = of(name, 'refusal, Value shows a session key');
      const keeps = unsafe.code === undefined;
      assert.equal(keeps, name === 'GuidWriteOnSession', `${name}: квитанцию при ключе в данных сохраняет только запись по ссылке сеанса`);
      if (keeps) assert.deepEqual([unsafe.outcome, unsafe.warning, unsafe.dataKeys], ['rejected', 'service_result_omitted', ['Result']], name);
      else assert.deepEqual([unsafe.code, unsafe.errorOutcome, unsafe.data], ['unsafe_output', 'rejected', false], name);
      const section = resultSection(lang, name);
      assert.ok(section.includes(keeps ? rt.refusalUnsafeKeeps : rt.refusalUnsafeFails), `${lang} ${name}`);
      assert.ok(!section.includes(keeps ? rt.refusalUnsafeFails : rt.refusalUnsafeKeeps), `${lang} ${name}`);
    }
  }
  // The echo of the operator credentials is found only as far as `credential-reflection` allows; a service key is checked in every mode; an opener checks its message for the credentials in every mode.
  const credentials = (mode: string, echo: string): Observed => observations.find((item) => item.observed.mode === mode && item.observed.echo === echo)!.observed;
  const refused = (observed: Observed) => observed.code === 'unsafe_output';
  assert.deepEqual(['exact', 'substring', 'off'].map((mode) => refused(credentials(mode, 'whole password'))), [true, true, false], 'пароль целиком: exact и substring находят, off — нет');
  assert.deepEqual(['exact', 'substring', 'off'].map((mode) => refused(credentials(mode, 'password inside a longer value'))), [false, true, false], 'пароль внутри значения: только substring');
  assert.deepEqual(['exact', 'substring', 'off'].map((mode) => credentials(mode, 'session key').code), ['unsafe_output', 'unsafe_output', 'unsafe_output'], 'ключ службы проверяется при любой настройке');
  assert.deepEqual(['exact', 'substring', 'off'].map((mode) => credentials(mode, 'message of an opener').warning), ['service_message_omitted', 'service_message_omitted', 'service_message_omitted'], 'сообщение открывателя проверяется при любой настройке');
  assert.deepEqual(['exact', 'substring', 'off'].map((mode) => credentials(mode, 'message of another operation').messageKept), [true, false, true], 'сообщение остальных операций — по настройке');
  // The cards: the decoding failure and the delivery failures are told in separate sentences, with the outcome of the declaration and the name of the limit; both languages, every BaseResult card.
  const pieces: Readonly<Record<Lang, { readonly decode: RegExp; readonly deliver: RegExp }>> = { en: { decode: /Decoding: `xml_invalid`[^.]*\./, deliver: /Delivery of a decoded answer: `frame_limit`[^.]*`max-frame-bytes`[^.]*`unsafe_output`[^.]*\./ },
    ru: { decode: /Декодирование: `xml_invalid`[^.]*\./, deliver: /Выдача декодированного ответа: `frame_limit`[^.]*`max-frame-bytes`[^.]*`unsafe_output`[^.]*\./ } };
  let checked = 0;
  for (const { name, operation } of REGISTRY) {
    if (operation === undefined || operation.resultPolicy !== 'baseResult') continue;
    for (const lang of ['en', 'ru'] as const) {
      const section = resultSection(lang, name);
      const decode = section.match(pieces[lang].decode)?.[0], deliver = section.match(pieces[lang].deliver)?.[0];
      assert.ok(decode !== undefined && deliver !== undefined, `${lang} ${name}: два предложения`);
      assert.ok(!/frame_limit|unsafe_output/.test(decode), `${lang} ${name}: декодирование отдельно от выдачи`);
      assert.ok(!deliver.includes('xml_invalid'), `${lang} ${name}: выдача отдельно от декодирования`);
      if (operation.effect === 'read') assert.match(section, lang === 'en' ? /For all of them `error\.outcome` is `null`/ : /Во всех случаях `error\.outcome` равен `null`/, `${lang} ${name}`);
      else assert.ok(section.includes('`error.outcome: "executed_unreadable"`') && !/For all of them|Во всех случаях/.test(section), `${lang} ${name}`);
      assert.ok(section.includes('`service_message_omitted`'), `${lang} ${name}: сообщение об отказе`);
      // The protection is described as a check that finds the echo, tied to the setting and the guide; it is not promised unconditionally. Only the openers say that their message is checked in every mode.
      const credentialNote = lang === 'en' ? /the protection finds that it would show a service key or an operator credential\. A service key is always checked; an operator credential is found only as far as the `credential-reflection` setting allows \(`exact` by default, `substring`, or `off` for no check; see \[security\]\(\.\.\/security\.md\)\), so this is not a guarantee that no credential is returned/
        : /защита обнаруживает, что он показал бы ключ службы или реквизиты оператора\. Ключ службы проверяется всегда; реквизиты оператора обнаруживаются лишь в пределах настройки `credential-reflection` \(по умолчанию `exact`, также `substring` и `off` — без проверки; см\. \[безопасность\]\(\.\.\/security\.md\)\), поэтому это не гарантия того, что реквизиты не вернутся/;
      assert.match(section, credentialNote, `${lang} ${name}: защита реквизитов зависит от настройки`);
      assert.doesNotMatch(section, lang === 'en' ? /unsafe_output` when it would show/ : /unsafe_output`, когда он показал бы/, `${lang} ${name}: нет безусловного обещания`);
      const opener: boolean = operation.sessionClass === 'S0' && operation.lifecycle?.action === 'open' && operation.lifecycle.kind === 'session';
      assert.equal(section.includes(lang === 'en' ? 'of this operation is checked for the credentials whatever the setting' : 'этой операции проверяется на реквизиты при любой настройке'), opener, `${lang} ${name}: заметка открывателя`);
      // The class the probe observed: a read and a write on the operator session without a lifecycle role keep the receipt of a refusal that does not fit; only that write keeps it when a key would show.
      const rt = DICTIONARY[lang].resultTexts;
      const sessionWrite: boolean = operation.effect !== 'read' && operation.sessionClass === 'S2' && operation.lifecycle === undefined;
      assert.deepEqual([section.includes(rt.refusalFrameKeeps), section.includes(rt.refusalFrameFails)], operation.effect === 'read' || sessionWrite ? [true, false] : [false, true], `${lang} ${name}: отказ не помещается`);
      assert.deepEqual([section.includes(rt.refusalUnsafeKeeps), section.includes(rt.refusalUnsafeFails)], sessionWrite ? [true, false] : [false, true], `${lang} ${name}: ключ в данных отказа`);
    }
    checked += 1;
  }
  assert.ok(checked >= 50, `карточек семейства BaseResult: ${checked}`);
});
