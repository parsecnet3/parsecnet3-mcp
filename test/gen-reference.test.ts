// Generator of the reference cards (scripts/gen-reference.ts) and the readers of the data files (scripts/lib/data-files.ts).
// Everything runs on synthetic notes; the real notes (data/notes/part-*.json) are written by people and are checked by the documentation contour (test/docs/).
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFile, readdir } from 'node:fs/promises';
import { join, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import test from 'node:test';
import type { Effect, FieldDecl, Operation, RegistryEntry, RevisionRow } from '../contracts/kernel.d.mts';
import { REGISTRY } from '../src/registry.ts';
import { REVISION } from '../src/kernel/revision.ts';
import { DICTIONARY, asDirUrl, buildCard, buildCards, openersByKind, parameterRows, requiresValue } from '../scripts/gen-reference.ts';
import { NOTE_PARTS, STATUSES, assertNoDuplicateKeys, loadNotes, loadVerification, parseNotes, parseVerification } from '../scripts/lib/data-files.ts';
import type { LocalizedText, NoteEntry, VerificationEntry } from '../scripts/lib/data-files.ts';
import { NAMES, asParts, makeRoot, splitParts, syntheticNotes } from './helpers/doc-data.ts';
import { removeInside, removeInsideStrict, removeTempDir, writeInside } from './helpers/temp-tree.ts';

// What the test reads from the results of the scripts: the types of the scripts, named here for short.
type Lang = 'en' | 'ru';
type Cards = Map<string, string>;
type Reason = { en: string; ru: string };   // the copies that the negative tests tamper with are mutable
type Verification = VerificationEntry;
type Unconfirmed = Extract<Verification, { reason: LocalizedText }>;
type RiskKey = keyof (typeof DICTIONARY)['en']['riskTexts'];
type ParamRow = readonly string[];
type SchemaBranch = { readonly required?: readonly string[]; readonly properties?: object };
type InputSchema = SchemaBranch & { readonly oneOf?: readonly SchemaBranch[] };
type OutputSchema = { readonly $defs?: object };
type Expect = [condition: boolean, marker: string, label: string];
// The tampered copies of the data files: the fields that the negative tests break are optional.
type LooseNotes = { purpose: { en?: string; ru?: string }; notes: { en: string[]; ru: string[] }; extra?: number };
type RawEntry = { status: string; reason?: Reason };
type Reasoned = RawEntry & { reason: Reason };
type RawVerification = { format: number; extra?: number; operations: Record<string, RawEntry> };

const script = fileURLToPath(new URL('../scripts/gen-reference.ts', import.meta.url));
const run = (...args: string[]) => spawnSync(process.execPath, [script, ...args], { encoding: 'utf8', timeout: 120_000 });
const real: Map<string, Verification> = await loadVerification(NAMES);
const notes: Map<string, NoteEntry> = parseNotes(asParts(splitParts(syntheticNotes())), NAMES);
const cardsEn: Cards = buildCards({ lang: 'en', notes, verification: real });
const cardsRu: Cards = buildCards({ lang: 'ru', notes, verification: real });
const sections = (text: string) => text.split('\n').filter((line) => line.startsWith('## '));
const entry = (name: string) => REGISTRY.find((item) => item.name === name);
const failing = (fn: () => unknown, pattern: RegExp, message?: string) => assert.throws(fn, pattern, message);

test('карточки: 156 на язык, по одной на имя реестра, в алфавитном порядке; первая строка называет операцию', () => {
  for (const [lang, cards] of [['en', cardsEn], ['ru', cardsRu]] satisfies [Lang, Cards][]) {
    assert.deepEqual([...cards.keys()], NAMES, lang);
    for (const [name, text] of cards) assert.match(text.split('\n')[0] as string, new RegExp(`^# ${name}(?: — .+)?$`), `${lang} ${name}`);   // as: `split` returns at least one element
  }
  assert.equal(cardsEn.size, 156);
});

test('структура: ровно семь разделов, одинаковых по числу и порядку в двух языках; заголовки на языке карточки; LF, один конечный перевод строки', () => {
  const heads = (lang: Lang) => Object.values(DICTIONARY[lang].sections).map((title) => `## ${title}`);
  for (const name of NAMES) {
    assert.deepEqual(sections(cardsEn.get(name)!), heads('en'), name);
    assert.deepEqual(sections(cardsRu.get(name)!), heads('ru'), name);
    for (const text of [cardsEn.get(name)!, cardsRu.get(name)!]) assert.ok(text.endsWith('\n') && !text.endsWith('\n\n') && !text.includes('\r'), name);
  }
});

test('язык: в английских карточках нет кириллицы, в русских есть; цитат и пометок документации производителя нет', () => {
  for (const name of NAMES) {
    assert.doesNotMatch(cardsEn.get(name)!, /[\u0400-\u04FF]/, name);
    assert.match(cardsRu.get(name)!, /[\u0400-\u04FF]/, name);
    for (const text of [cardsEn.get(name)!, cardsRu.get(name)!]) assert.doesNotMatch(text, /\[PDF\]|\[WSDL\]|\[не проверено\]|PDF L\d|WSDL L\d/, name);
  }
});

test('метаданные: метки риска, области, данных, эффект и класс сеанса — из редакции и декларации (независимая сверка), SOAP-действие и аннотации названы', () => {
  for (const name of NAMES) {
    const op = entry(name)!.operation!, row = REVISION.rowFor(name)!;
    for (const text of [cardsEn.get(name)!, cardsRu.get(name)!]) {
      for (const label of [row.risk, row.domain, ...row.data, op.effect, op.sessionClass, op.resultPolicy, op.paging]) assert.ok(text.includes(`\`${label}\``), `${name}: ${label}`);
      assert.ok(text.includes(op.wsdl.actions['1.1']), `${name}: SOAP-действие`);
      assert.ok(text.includes(`readOnlyHint: ${op.annotations.readOnlyHint}`) && text.includes(`destructiveHint: ${op.annotations.destructiveHint}`), `${name}: аннотации`);
    }
  }
});

test('параметры: аргументы таблицы = свойства публичной схемы входа плюс mcpCursor; «обязателен» — по списку required схемы', () => {
  for (const name of NAMES) {
    const op = entry(name)!.operation!;
    const input = op.inputSchema as InputSchema;
    const branches = input.oneOf ?? [input];
    const main = branches.find((branch) => !(branch.required ?? []).includes('mcpCursor')) ?? branches[0] as SchemaBranch;   // as: a schema has at least one branch
    const expected = [...Object.keys(main.properties ?? {}), ...(op.paging === 'local' ? ['mcpCursor'] : [])];
    for (const lang of ['en', 'ru'] satisfies Lang[]) {
      const rows: readonly ParamRow[] = parameterRows(DICTIONARY[lang], op, openersByKind(REGISTRY));
      assert.deepEqual(rows.map((row) => row[0]), expected.map((arg) => `\`${arg}\``), `${lang} ${name}`);
      for (const row of rows.filter((item) => item[0] !== '`mcpCursor`')) assert.equal(row[2] === DICTIONARY[lang].yes, (main.required ?? []).includes((row[0] as string).slice(1, -1)), `${lang} ${name} ${row[0]}`);
    }
  }
  const holidays: readonly ParamRow[] = parameterRows(DICTIONARY.en, entry('GetHolidays')!.operation!, openersByKind(REGISTRY));
  assert.deepEqual(holidays.map((row) => [row[0], row[2]]), [['`sessionRef`', 'no'], ['`mcpCursor`', 'no']]);
  assert.match((holidays[0] as ParamRow)[3] as string, /OpenSession/);   // as: the table has the rows asserted above, each with the notes cell
  const save: readonly ParamRow[] = parameterRows(DICTIONARY.en, entry('SaveOrgUnit')!.operation!, openersByKind(REGISTRY));
  assert.deepEqual(save.map((row) => [row[0], row[2]]), [['`orgUnit`', 'no'], ['`orgUnitEditRef`', 'yes']]);
  assert.match((save[1] as ParamRow)[3] as string, /OpenOrgUnitEditingSession/);   // as: see above
});

test('риск и эффект: текст последствий — по эффекту декларации, метка селектора названа меткой; предупреждение о неизвестном исходе — у каждой операции с эффектом; changesData не противоречит тексту', () => {
  const byEffect = { read: 'read', write: 'write', security_write: 'security', credential_issue: 'security', destructive: 'destructive', hardware: 'hardware', resource_open: 'session', resource_close: 'session', session_touch: 'session' } satisfies Record<Effect, RiskKey>;
  const unestablished = (op: Operation) => op.effect === 'write' && op.changesData !== true;
  for (const lang of ['en', 'ru'] satisfies Lang[]) {
    const texts = new Set((['read', 'session', 'write', 'security', 'destructive', 'hardware', 'writeUnestablished'] satisfies RiskKey[]).map((risk) => DICTIONARY[lang].riskTexts[risk][0]!));
    assert.equal(texts.size, 7, lang);
  }
  for (const name of NAMES) {
    const op = entry(name)!.operation!;
    const label = REVISION.rowFor(name)!.risk;
    const key = unestablished(op) ? 'writeUnestablished' : byEffect[op.effect];
    for (const [lang, cards] of [['en', cardsEn], ['ru', cardsRu]] satisfies [Lang, Cards][]) {
      const card = cards.get(name)!;
      const risk = card.split('\n## ').find((part) => part.startsWith(DICTIONARY[lang].sections.risk)) as string;   // as: every card has its risk section (the structure test)
      assert.ok(risk.includes(DICTIONARY[lang].riskTexts[key][0]!), `${lang} ${name}: текст по эффекту ${op.effect}`);
      // The text of another effect must not be there: a report opener labelled `read` is not described as a read, an editing opener labelled `write` does not "change business data".
      for (const other of ['read', 'write', 'writeUnestablished', 'session'] satisfies RiskKey[]) if (other !== key) assert.ok(!risk.includes(DICTIONARY[lang].riskTexts[other][0]!), `${lang} ${name}: чужой текст ${other}`);
      assert.equal(risk.includes(DICTIONARY[lang].riskCommon.noRetry), op.effect !== 'read', `${lang} ${name}: запрет автоповтора и проверка состояния`);
      const meta = card.split('\n').find((line) => line.startsWith(`| ${DICTIONARY[lang].meta.risk} |`)) as string;   // as: every card has the risk row of its meta table
      assert.ok(meta.includes(`\`${label}\``), `${lang} ${name}`);
      if (byEffect[op.effect] !== label || unestablished(op)) assert.ok(meta.includes(DICTIONARY[lang].riskLabelNote), `${lang} ${name}: метка не выдана за эффект`);
      else assert.ok(!meta.includes(DICTIONARY[lang].riskLabelNote), `${lang} ${name}`);
      // changesData: yes → one statement, no → one statement (only for an operation with an effect), null → "not established"; never a contradiction.
      const claims = [DICTIONARY[lang].riskCommon.changesYes, DICTIONARY[lang].riskCommon.changesNo, DICTIONARY[lang].riskCommon.changesUnknown].filter((claim) => risk.includes(claim));
      const expected = op.changesData === true ? [DICTIONARY[lang].riskCommon.changesYes] : op.changesData === null || op.changesData === undefined ? [DICTIONARY[lang].riskCommon.changesUnknown] : op.effect === 'read' ? [] : [DICTIONARY[lang].riskCommon.changesNo];
      assert.deepEqual(claims, expected, `${lang} ${name}`);
      if (unestablished(op)) assert.ok(!risk.includes(DICTIONARY[lang].riskTexts.write[0]!) && !meta.includes(DICTIONARY[lang].riskGloss.write), `${lang} ${name}: не названа записью бизнес-данных`);
    }
  }
  // The operations named in the review.
  for (const name of ['OpenEventHistorySession', 'CloseEventHistorySession']) {
    assert.equal(entry(name)!.operation!.effect.startsWith('resource_'), true);
    assert.match(cardsEn.get(name)!, /Selector risk label \| `read` — a label of the selector; it does not state what the call does/);
    assert.match(cardsEn.get(name)!, /does not repeat a call automatically/);
    assert.match(cardsRu.get(name)!, /Метка риска селектора \| `read` — метка селектора/);
  }
  assert.match(cardsEn.get('GetAnyData')!, /declared as a write as a precaution/);
  assert.doesNotMatch(cardsEn.get('GetAnyData')!, /\| Effect \| `write` — writes business data/);
  assert.match(cardsEn.get('SendHardwareCommand')!, /does not prove that the device executed the command/);
});

// The observable outcomes, derived from the output schema of the declaration (the same source of truth as the kernel) and checked against the kernel itself below.
const resultSectionOf = (cards: Cards, lang: Lang, name: string) => cards.get(name)!.split('\n## ').find((part) => part.startsWith(DICTIONARY[lang].sections.result)) as string;   // as: every card has its result section (the structure test)
const RESULT_MARKERS = Object.freeze({
  en: { dataState: '`mcp.dataState: "absent"`', receiptAbsent: '`receipt_absent`', unknown: '`mcp.outcome: "unknown"`', isError: '`isError: true`', rejected: '`mcp.outcome: "rejected"`', badReceipt: '`bad_receipt`', xmlInvalid: '`xml_invalid`',
    readNull: '`error.outcome` is `null`', required: 'The result element is required', errorUnknown: '`error.outcome: "unknown"`', unreadable: '"executed_unreadable"', noDataAnswer: 'The data of the answer is', omitted: '`service_result_omitted`', valueExample: 'the required `Value` is missing' },
  ru: { dataState: '`mcp.dataState: "absent"`', receiptAbsent: '`receipt_absent`', unknown: '`mcp.outcome: "unknown"`', isError: '`isError: true`', rejected: '`mcp.outcome: "rejected"`', badReceipt: '`bad_receipt`', xmlInvalid: '`xml_invalid`',
    readNull: '`error.outcome` равен `null`', required: 'Элемент результата обязателен', errorUnknown: '`error.outcome: "unknown"`', unreadable: '"executed_unreadable"', noDataAnswer: 'Данные ответа', omitted: '`service_result_omitted`', valueExample: 'нет обязательного `Value`' },
});

test('результат: у каждой из 156 карточек текст исхода следует ветвям схемы выхода, политике квитанции и обязательности поля, на обоих языках; путь поля указан', () => {
  const kinds = new Set<string>();
  for (const name of NAMES) {
    const op = entry(name)!.operation!;
    const branches = new Set(Object.keys((op.outputSchema as OutputSchema).$defs as object));   // as: an output schema of the declaration has its definitions
    const significant = op.effect !== 'read';
    const field = op.projection.result === null ? null : op.response.fields.find((item) => item.name.local === op.projection.result);
    for (const lang of ['en', 'ru'] satisfies Lang[]) {
      const M = RESULT_MARKERS[lang];
      const section = resultSectionOf(lang === 'en' ? cardsEn : cardsRu, lang, name);
      const has = (marker: string) => section.includes(marker);
      const expectStrict = (condition: boolean, marker: string, label: string) => assert.equal(has(marker), condition, `${lang} ${name}: ${label} (${marker})`);
      const policy = op.resultPolicy;
      if (policy === 'emptyReceipt') {
        kinds.add('emptyReceipt');
        assert.equal(field, null);
        assert.ok(branches.has('Absent') && !branches.has('AbsentReceipt') && !branches.has('Present'), `${name}: у пустой квитанции только Absent`);
        for (const [condition, marker, label] of [[true, M.dataState, 'нет data при успехе'], [true, M.badReceipt, 'непустая обёртка'], [true, M.errorUnknown, 'исход в error.outcome'], [false, M.noDataAnswer, 'нет скалярных данных'], [false, M.receiptAbsent, '']] satisfies Expect[]) expectStrict(condition, marker, label);
        assert.ok(!cardsOf(lang).get(name)!.includes(DICTIONARY[lang].shapeGloss.scalar), `${lang} ${name}: нет «скалярного значения»`);
      } else if (policy === 'continueCode') {
        kinds.add('continueCode');
        for (const [condition, marker, label] of [[true, '`-1`', 'отказ'], [true, M.rejected, 'отказ'], [true, M.unknown, 'иной код'], [true, M.badReceipt, 'повреждение и пропуск'], [true, M.errorUnknown, 'исход в error.outcome'], [false, M.receiptAbsent, '']] satisfies Expect[]) expectStrict(condition, marker, label);
      } else {
        if (branches.has('Absent')) {
          kinds.add(`${policy}:absent-ok`);
          for (const [condition, marker, label] of [[true, M.dataState, 'пропуск — успех без data'], [false, M.receiptAbsent, 'нет предупреждения'], [false, M.required, 'поле не обязательно']] satisfies Expect[]) expectStrict(condition, marker, label);
          assert.ok(!significant && (field as FieldDecl).min === 0, `${name}: Absent только у чтения с необязательным полем`);   // as: an operation of this branch has a result field
        } else if (branches.has('AbsentReceipt')) {
          kinds.add(`${policy}:absent-receipt`);
          for (const [condition, marker, label] of [[true, M.dataState, 'без data'], [true, M.receiptAbsent, 'предупреждение'], [true, M.unknown, 'исход'], [true, M.isError, 'isError'], [false, M.required, '']] satisfies Expect[]) expectStrict(condition, marker, label);
          assert.ok(significant, `${name}: AbsentReceipt только у операции с эффектом`);
        } else {
          kinds.add(`${policy}:required`);
          for (const [condition, marker, label] of [[true, M.required, 'обязательное поле'], [true, M.xmlInvalid, 'код ошибки'], [true, M.readNull, 'исход null'], [false, M.receiptAbsent, ''], [false, M.dataState, 'нет успешного absent']] satisfies Expect[]) expectStrict(condition, marker, label);
          assert.ok(!significant && (field as FieldDecl).min >= 1, `${name}: обязательное поле — только у чтения`);   // as: an operation of this branch has a result field
        }
        // The damaged answer: where it is reported and what its outcome is.
        expectStrict(true, M.badReceipt, 'повреждённый ответ');
        expectStrict(significant, M.unreadable, 'executed_unreadable только у операции с эффектом');
        expectStrict(!significant, M.readNull, 'у чтения исход null');
      }
      // A rejected answer is described exactly where the receipt policy has a rejection.
      expectStrict(policy === 'baseResult' || policy === 'continueCode', M.rejected, 'отказ');
      // A readable refusal with damaged remaining data keeps its outcome and gets the warning; only the BaseResult family does that, and the example with `Value` only where the data requires it.
      expectStrict(policy === 'baseResult', M.omitted, 'предупреждение об опущенной части данных отказа');
      expectStrict(policy === 'baseResult' && requiresValue(op), M.valueExample, 'пример с обязательным Value только у операций с обязательным полем');
    }
  }
  assert.deepEqual([...kinds].sort(), ['baseResult:absent-ok', 'baseResult:absent-receipt', 'continueCode', 'emptyReceipt', 'value:absent-ok', 'value:absent-receipt', 'value:required']);
  // The operations named in the review, with the exact path of the field and no `data`.
  assert.match(cardsEn.get('GetEventHistoryResultCount')!, /The result element is required: when it is missing or unreadable the answer is an error \(`structuredContent\.error`, code `xml_invalid`, `error\.outcome: null`\) without `data`/);
  assert.match(cardsEn.get('CloseEventHistorySession')!, /returns no `data` and is marked `mcp\.dataState: "absent"`[^\n]*`structuredContent\.error`, code `bad_receipt`, `error\.outcome: "unknown"`/);
  assert.match(cardsEn.get('ContinueSession')!, /Any other integer[^\n]*`mcp\.outcome: "unknown"` and the code in `data`, not a rejection\. A missing result[^\n]*`structuredContent\.error`, code `bad_receipt`, `error\.outcome: "unknown"`\) without `data`/);
  assert.match(cardsRu.get('ContinueSession')!, /`mcp\.outcome: "unknown"` и кодом в `data`, а не отказ\. Отсутствующий результат[^\n]*`structuredContent\.error`, код `bad_receipt`, `error\.outcome: "unknown"`\) без `data`/);
  assert.match(cardsEn.get('GetAnyData')!, /not declared as a read[^\n]*\n\nA missing result element is not a success: the answer has `isError: true`, `mcp\.dataState: "absent"`, `mcp\.outcome: "unknown"`, the warning `receipt_absent` and no `data`/);
  assert.doesNotMatch(cardsEn.get('ContinueSession')!, /other codes are returned as the rejection/);
});

function cardsOf(lang: Lang): Cards { return lang === 'en' ? cardsEn : cardsRu; }

test('класс сеанса: S0 — готовый сеанс не нужен (без «открывает, продлевает, закрывает»); S2 и S3 — все обязательные ссылки декларации', () => {
  const rowOf = (text: string, lang: Lang) => text.split('\n').find((line) => line.startsWith(`| ${DICTIONARY[lang].meta.session} |`));
  for (const name of NAMES) {
    const op = entry(name)!.operation!;
    const refs = op.refs.map((ref) => `\`${ref.arg}\``);
    for (const [lang, cards] of [['en', cardsEn], ['ru', cardsRu]] satisfies [Lang, Cards][]) {
      const row = rowOf(cards.get(name)!, lang) as string;   // as: a missing row fails the first assert below (it reads `row?.`)
      assert.ok(row?.includes(`\`${op.sessionClass}\``), `${lang} ${name}`);
      if (op.sessionClass === 'S0') {
        assert.ok(row.includes(lang === 'en' ? 'no ready session is needed' : 'готовый сеанс не нужен'), `${lang} ${name}`);
        assert.doesNotMatch(row, /продлевает или закрывает|continues or closes/, `${lang} ${name}`);
      }
      if (op.sessionClass === 'S2' || op.sessionClass === 'S3') for (const ref of refs) assert.ok(row.includes(ref), `${lang} ${name}: ${ref}`);
    }
  }
  assert.deepEqual(NAMES.filter((name) => entry(name)!.operation!.sessionClass === 'S0'), ['GetDomains', 'GetVersion', 'OpenSession', 'OpenSessionWithInLocale']);
  assert.match(rowOf(cardsEn.get('GetVersion')!, 'en') as string, /takes no operator session/);   // as: every card has the session row of its meta table (the test above)
  assert.match(rowOf(cardsEn.get('OpenSession')!, 'en') as string, /opens an operator session/);   // as: see above
  assert.match(rowOf(cardsRu.get('GetEventHistoryResult')!, 'ru') as string, /`sessionRef`, `reportRef`/);   // as: see above
  assert.match(rowOf(cardsEn.get('GetEventHistoryResult')!, 'en') as string, /`sessionRef`, `reportRef`/);   // as: see above
});

test('проверка: статус и причина из data/verification.json; confirmed — без причины; ссылка на verification.md', () => {
  const statuses = Object.fromEntries(STATUSES.map((status) => [status, NAMES.filter((name) => (real.get(name) as Verification).status === status)]));   // as: `real` has every registry name (the test of the statuses below)
  assert.deepEqual(statuses.conditional, ['GenerateAdvancedParsecQRCode', 'GenerateParsecQRCode', 'LicenseGetComponent', 'LicenseGetComponentInfo', 'LicenseRegisterFeatureObject', 'LicenseRegisterServer', 'SendHardwareCommand']);
  assert.deepEqual(statuses.not_called, ['GetAnyData', 'SendVerificationCommand']);
  assert.equal((statuses.confirmed as string[]).length, 147);   // as: the status `confirmed` is in the list of statuses
  for (const name of NAMES) {
    const status = (real.get(name) as Verification).status;   // as: see above
    for (const [lang, cards] of [['en', cardsEn], ['ru', cardsRu]] satisfies [Lang, Cards][]) {
      const text = cards.get(name)!;
      assert.ok(text.includes(`\`${status}\``) && text.includes('(../verification.md)'), `${lang} ${name}`);
      assert.equal(text.includes(lang === 'en' ? 'Reason:' : 'Причина:'), status !== 'confirmed', `${lang} ${name}`);
    }
  }
  assert.ok(cardsRu.get('GetAnyData')!.includes((real.get('GetAnyData') as Unconfirmed).reason.ru));   // as: `GetAnyData` is `not_called` and has a reason (the asserts above)
  // The limit of the hardware command check is one statement everywhere: a receipt only, the other variants were not run.
  const hardware = (real.get('SendHardwareCommand') as Unconfirmed).reason;   // as: `SendHardwareCommand` is `conditional` and has a reason (the asserts above)
  assert.match(hardware.en, /success(?:ful)? service receipt[^.]*\. Command variants other than the open commands, including `8`, `16`, `32` and `64`, were not run; the behavior of those variants is unverified\.$/);
  assert.match(hardware.ru, /успешная квитанция службы[^.]*\. Варианты команд, кроме команд открытия, включая `8`, `16`, `32` и `64`, не выполнялись; поведение этих вариантов не проверено\.$/);
  for (const [lang, cards] of [['en', cardsEn], ['ru', cardsRu]] satisfies [Lang, Cards][]) {
    assert.ok(cards.get('SendHardwareCommand')!.includes(hardware[lang]), lang);
    assert.doesNotMatch(cards.get('SendHardwareCommand')!, /accepted|by observation|принят[оы]? .*наблюден|по наблюдению/i, lang);
  }
});

test('как включить: фрагмент allow-rule с точным именем, напоминание про пин, endpoint и права администратора', () => {
  for (const name of NAMES) {
    assert.ok(cardsEn.get(name)!.includes(`"allow-rule": ["name:${name}"]`), name);
    assert.match(cardsEn.get(name)!, /expect-selection/);
    assert.match(cardsEn.get(name)!, /`endpoint`/);
    assert.match(cardsEn.get(name)!, /ParsecNET administrator/);
    assert.match(cardsRu.get(name)!, /администратор ParsecNET/);
  }
  assert.match(cardsEn.get('GetHolidays')!, /"internal-session": "allow"/);
  assert.doesNotMatch(cardsEn.get('GetEventHistoryResult')!, /"internal-session": "allow"/, 'S2 — только явная ссылка');
});

test('детерминизм и зависимость от декларации: повторная сборка тождественна; смена эффекта или класса сеанса меняет карточку', () => {
  assert.deepEqual([...buildCards({ lang: 'en', notes, verification: real })], [...cardsEn]);
  const swap = (name: string, patch: Partial<Operation>) => REGISTRY.map((item): RegistryEntry => (item.name === name ? { ...item, operation: { ...item.operation!, ...patch } } : item));
  const altered: Cards = buildCards({ lang: 'en', registry: swap('GetHolidays', { effect: 'write' }), notes, verification: real });
  assert.notEqual(altered.get('GetHolidays'), cardsEn.get('GetHolidays'));
  assert.equal(altered.get('GetVersion'), cardsEn.get('GetVersion'));
  const sessionChanged: Cards = buildCards({ lang: 'ru', registry: swap('GetHolidays', { sessionClass: 'S2' }), notes, verification: real });
  assert.notEqual(sessionChanged.get('GetHolidays'), cardsRu.get('GetHolidays'));
});

test('отказы построения: нет заметок, нет статуса проверки, операция без декларации, неизвестный язык', () => {
  const entryOf = entry('GetVersion')!;
  const base = { entry: entryOf, notes: notes.get('GetVersion'), verification: real.get('GetVersion'), openers: openersByKind(REGISTRY) };
  failing(() => buildCard({ lang: 'en', ...base, notes: undefined }), /no notes/);
  failing(() => buildCard({ lang: 'en', ...base, verification: undefined }), /no entry in data\/verification\.json/);
  failing(() => buildCard({ lang: 'en', ...base, entry: { name: 'GetVersion' } as never }), /no operation declaration/);   // `as never`: an entry without its declaration (and without `wsdl`) is the case under test
  failing(() => buildCard({ lang: 'de', ...base }), /Unknown language/);
  const withoutOne = new Map([...notes].filter(([name]) => name !== 'GetVersion'));
  failing(() => buildCards({ lang: 'en', notes: withoutOne, verification: real }), /GetVersion: no notes/);
});

// ───────── файлы данных: заметки частями и статусы ─────────
const partsOf = (object: Record<string, unknown>, count = 3) => asParts(splitParts(object, count));

test('заметки: части объединяются, порядок частей не важен; результат — все 156 имён', () => {
  const merged: Map<string, NoteEntry> = parseNotes(partsOf(syntheticNotes(), 3), NAMES);
  assert.equal(merged.size, 156);
  assert.equal(parseNotes(partsOf(syntheticNotes(), 7).reverse(), NAMES).size, 156);
  assert.equal(merged.get('GetVersion')!.purpose.en, 'Synthetic purpose of GetVersion.');
});

test('заметки, отрицательные случаи: пропуск имени, дубль в двух частях, неизвестное имя, пустой набор частей, число заметок en≠ru, форма записи', () => {
  const all = syntheticNotes();
  const clone = (): Record<string, LooseNotes> => structuredClone(all);
  const missing = clone(); delete missing.GetVersion;
  failing(() => parseNotes(partsOf(missing), NAMES), /no entry for 1 of 156 SDK names, for example: GetVersion/);
  const parts = partsOf(all);
  failing(() => parseNotes([...parts, { file: 'data/notes/part-9.json', text: JSON.stringify({ GetVersion: all.GetVersion }) }], NAMES), /GetVersion: duplicate, already defined in data\/notes\/part-/);
  const unknown = { ...all, NoSuchOperation: all.GetVersion };
  failing(() => parseNotes(partsOf(unknown), NAMES), /unknown SDK names: NoSuchOperation/);
  failing(() => parseNotes([], NAMES), /no part files/);
  const unequal = clone(); (unequal.GetVersion as LooseNotes).notes.ru.push('Ещё одна заметка.');   // as: the synthetic notes have every registry name
  failing(() => parseNotes(partsOf(unequal), NAMES), /GetVersion: "notes" has 1 English and 2 Russian items/);
  const extra = clone(); (extra.GetVersion as LooseNotes).extra = 1;   // as: see above
  failing(() => parseNotes(partsOf(extra), NAMES), /expected exactly "purpose" and "notes"/);
  const noPurpose = clone(); delete (noPurpose.GetVersion as LooseNotes).purpose.ru;   // as: see above
  failing(() => parseNotes(partsOf(noPurpose), NAMES), /"purpose" needs "en" and "ru"/);
  failing(() => parseNotes([{ file: 'data/notes/part-1.json', text: '{' }], NAMES), /part-1\.json: not valid JSON/);
  failing(() => parseNotes([{ file: 'data/notes/part-1.json', text: '[]' }], NAMES), /expected an object keyed by SDK name/);
});

test('повторные свойства JSON отвергаются до разбора в объект: заметки и verification.json, на любой глубине; ложных срабатываний нет', () => {
  const entryText = (body: string) => `{"GetVersion": ${body}}`;
  const ok = '{"purpose": {"en": "a", "ru": "б"}, "notes": {"en": [], "ru": []}}';
  const noteParts = (text: string) => [{ file: 'data/notes/part-1.json', text }];
  failing(() => parseNotes(noteParts(`{"GetVersion": ${ok}, "GetVersion": ${ok}}`), NAMES), /part-1\.json: duplicate key "GetVersion" in \(root\)/);
  failing(() => parseNotes(noteParts(entryText('{"purpose": {"en": "a", "en": "b", "ru": "б"}, "notes": {"en": [], "ru": []}}')), NAMES), /duplicate key "en" in GetVersion\.purpose/);
  failing(() => parseNotes(noteParts(entryText('{"purpose": {"en": "a", "ru": "б"}, "notes": {"en": [], "ru": [], "ru": []}}')), NAMES), /duplicate key "ru" in GetVersion\.notes/);
  failing(() => parseNotes(noteParts(entryText('{"purpose": {"en": "a", "ru": "б"}, "purpose": {"en": "c", "ru": "г"}, "notes": {"en": [], "ru": []}}')), NAMES), /duplicate key "purpose" in GetVersion/);
  failing(() => parseNotes(noteParts('{"GetVersion": {}, "GetV\\u0065rsion": {}}'), NAMES), /duplicate key "GetVersion"/);
  const verification = (operations: string, head = '"format": 1') => `{${head}, "operations": {${operations}}}`;
  failing(() => parseVerification(verification('"GetVersion": {"status": "confirmed"}', '"format": 1, "format": 1'), NAMES), /data\/verification\.json: duplicate key "format" in \(root\)/);
  failing(() => parseVerification(verification('"GetVersion": {"status": "confirmed"}, "GetVersion": {"status": "confirmed"}'), NAMES), /duplicate key "GetVersion" in operations/);
  failing(() => parseVerification(verification('"GetAnyData": {"status": "not_called", "reason": {"en": "a", "en": "b", "ru": "б"}}'), NAMES), /duplicate key "en" in operations\.GetAnyData\.reason/);
  failing(() => parseVerification(verification('"GetVersion": {"status": "confirmed", "status": "confirmed"}'), NAMES), /duplicate key "status" in operations\.GetVersion/);
  // No false positives: equal keys in different objects, in different array elements, and key-like text inside string values.
  assert.doesNotThrow(() => assertNoDuplicateKeys('{"a": {"x": 1}, "b": {"x": 2}, "c": [{"k": 1}, {"k": 2}], "d": "{\\"a\\": 1, \\"a\\": 2}", "e": ["a", "a"]}', 'sample'));
  assert.doesNotThrow(() => assertNoDuplicateKeys('[]', 'sample'));
  assert.equal(real.size, 156, 'the real verification.json has no repeated property');
});

test('загрузчик заметок: читаются только part-1/2/3.json; лишний part-*.json не читается, а при отсутствии штатной части не подменяет её', async () => {
  assert.deepEqual([...NOTE_PARTS], ['part-1.json', 'part-2.json', 'part-3.json']);
  const rootUrl = (data: string) => pathToFileURL(`${data}/`);
  const stray = JSON.stringify({ GetVersion: { purpose: { en: 'Stray purpose.', ru: 'Посторонняя запись.' }, notes: { en: [], ru: [] } } });
  // The regular parts plus extra files with names the old pattern accepted: the extras are not read (a duplicate name from them would have been a refusal).
  const full = await makeRoot();
  try {
    for (const name of ['part-4.json', 'part-9.json', 'part-extra.json']) writeInside(full.root, `data/notes/${name}`, stray);
    const loaded: Map<string, NoteEntry> = await loadNotes(NAMES, rootUrl(full.data));
    assert.equal(loaded.size, 156);
    assert.equal(loaded.get('GetVersion')!.purpose.en, 'Synthetic purpose of GetVersion.');
  } finally { removeTempDir(full.root); }
  // A regular part is missing: an extra file does not take its place, and the refusal names the missing file.
  for (const missing of NOTE_PARTS) {
    const holder = await makeRoot();
    try {
      removeInsideStrict(holder.root, `data/notes/${missing}`);
      writeInside(holder.root, 'data/notes/part-7.json', JSON.stringify(syntheticNotes()));
      await assert.rejects(loadNotes(NAMES, rootUrl(holder.data)), new RegExp(`the part file data/notes/${missing.replace('.', '\\.')} is missing`), missing);
    } finally { removeTempDir(holder.root); }
  }
});

test('заметки, язык и текст: кириллица в английском тексте, русское назначение без русских букв, пустая или многострочная строка — отказ', () => {
  const edit = (patch: (entry: LooseNotes) => void) => { const o: Record<string, LooseNotes> = syntheticNotes(); patch(o.GetVersion as LooseNotes); return partsOf(o); };   // as: the synthetic notes have every registry name
  failing(() => parseNotes(edit((e) => { e.purpose.en = 'Назначение'; }), NAMES), /purpose\.en: Cyrillic letters in an English text/);
  failing(() => parseNotes(edit((e) => { e.notes.en[0] = 'Note with ё'; }), NAMES), /notes\.en\[0\]: Cyrillic/);
  failing(() => parseNotes(edit((e) => { e.purpose.ru = 'Only English'; }), NAMES), /purpose\.ru: the Russian text contains no Russian letters/);
  failing(() => parseNotes(edit((e) => { e.purpose.en = ' '; }), NAMES), /expected a non-empty trimmed string/);
  failing(() => parseNotes(edit((e) => { e.notes.en[0] = 'two\nlines'; }), NAMES), /control characters/);
  assert.equal(parseNotes(edit((e) => { e.notes.en = []; e.notes.ru = []; }), NAMES).get('GetVersion')!.notes.en.length, 0, 'пустой список заметок допустим');
});

test('статусы проверки: 156 имён, 147 confirmed, 7 conditional, 2 not_called; причины на двух языках у не-confirmed', () => {
  assert.equal(real.size, 156);
  assert.deepEqual(STATUSES.map((status) => [...real.values()].filter((item) => item.status === status).length), [147, 7, 2]);
  for (const item of real.values()) if (item.status !== 'confirmed') assert.ok(item.reason.en.length > 10 && /[\u0400-\u04FF]/.test(item.reason.ru) && !/[\u0400-\u04FF]/.test(item.reason.en));
});

test('статусы проверки, отрицательные случаи: неизвестное имя, пропуск имени, неизвестный статус, conditional без причины, confirmed с причиной, лишний ключ, не JSON', () => {
  const file: RawVerification = JSON.parse(JSON.stringify({ format: 1, operations: Object.fromEntries([...real].map(([name, item]) => [name, item])) }));
  const text = (patch: (raw: RawVerification) => void) => { const o = structuredClone(file); patch(o); return JSON.stringify(o); };
  failing(() => parseVerification(text((o) => { o.operations.NoSuchOperation = { status: 'confirmed' }; }), NAMES), /unknown SDK names: NoSuchOperation/);
  failing(() => parseVerification(text((o) => { delete o.operations.GetVersion; }), NAMES), /no entry for 1 of 156 SDK names, for example: GetVersion/);
  failing(() => parseVerification(text((o) => { (o.operations.GetVersion as RawEntry).status = 'maybe'; }), NAMES), /GetVersion: status must be one of/);   // as: the file is a copy of `real`, which has every registry name
  failing(() => parseVerification(text((o) => { o.operations.SendHardwareCommand = { status: 'conditional' }; }), NAMES), /SendHardwareCommand: a conditional entry needs "reason"/);
  failing(() => parseVerification(text((o) => { o.operations.GetVersion = { status: 'confirmed', reason: { en: 'x', ru: 'у' } }; }), NAMES), /a confirmed entry has no other fields/);
  failing(() => parseVerification(text((o) => { o.extra = 1; }), NAMES), /expected \{"format": 1/);
  failing(() => parseVerification(text((o) => { (o.operations.GetAnyData as Reasoned).reason.en = 'Не вызывалась'; }), NAMES), /reason\.en: Cyrillic letters/);   // as: `GetAnyData` is `not_called` and has a reason
  failing(() => parseVerification('{', NAMES), /not valid JSON/);
});

// ───────── командная строка на временных данных ─────────
test('командная строка: без заметок и по умолчанию, и --check отказывают с понятным сообщением и кодом 1, ничего не пишут', async () => {
  const { root, data, docs } = await makeRoot({ notes: null });
  try {
    for (const args of [[], ['--check'], ['--write', '--lang', 'en']]) {
      const result = run(...args, `--data-root=${data}`, `--docs-root=${docs}`);
      assert.equal(result.status, 1, args.join(' '));
      assert.match(result.stderr, /data\/notes: the part file data\/notes\/part-1\.json is missing/);
    }
    assert.deepEqual(await readdir(docs), []);
  } finally { removeTempDir(root); }
});

test('командная строка: частичные заметки — отказ с числом пропущенных имён; неизвестные аргументы и язык — код 1', async () => {
  const half = Object.fromEntries(Object.entries(syntheticNotes()).slice(0, 100));
  const { root, data, docs } = await makeRoot({ notes: half });
  try {
    const result = run(`--data-root=${data}`, `--docs-root=${docs}`);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /data\/notes: no entry for 56 of 156 SDK names/);
    for (const args of [['--lang', 'de'], ['--bogus'], ['--check', '--write'], ['--data-root=']]) assert.equal(run(...args).status, 1, args.join(' '));
  } finally { removeTempDir(root); }
});

test('командная строка: запись создаёт 156 карточек на язык, --check проходит; правка карточки, удаление, лишний файл и изменение заметки — --check падает', async () => {
  const { root, data, docs } = await makeRoot();
  try {
    const written = run('--write', `--data-root=${data}`, `--docs-root=${docs}`);
    assert.equal(written.status, 0, written.stderr);
    for (const lang of ['en', 'ru']) assert.equal((await readdir(join(docs, lang, 'reference'))).length, 156);
    assert.match(written.stdout, /reference cards \(en\): 156 written/);
    const check = (...extra: string[]) => run('--check', `--data-root=${data}`, `--docs-root=${docs}`, ...extra);
    assert.equal(check().status, 0, check().stderr);
    const en = join(docs, 'en', 'reference');
    const original = await readFile(join(en, 'GetVersion.md'), 'utf8');
    writeInside(root, 'docs/en/reference/GetVersion.md', original.replace('# GetVersion', '# GetVersion edited'));
    const edited = check('--lang', 'en');
    assert.equal(edited.status, 1);
    assert.match(edited.stderr, /GetVersion\.md differs from the code/);
    assert.equal(check('--lang', 'ru').status, 0, 'другой язык не затронут');
    writeInside(root, 'docs/en/reference/GetVersion.md', original.replaceAll('\n', '\r\n'));
    assert.equal(check('--lang', 'en').status, 0, 'CRLF при сравнении нормализуется');
    removeInsideStrict(root, 'docs/en/reference/GetVersion.md');
    assert.match(check('--lang', 'en').stderr, /missing card GetVersion\.md/);
    writeInside(root, 'docs/en/reference/GetVersion.md', original);
    writeInside(root, 'docs/en/reference/Orphan.md', '# Orphan\n');
    assert.match(check('--lang', 'en').stderr, /extra card Orphan\.md/);
    removeInsideStrict(root, 'docs/en/reference/Orphan.md');
    const part = join(data, 'notes', 'part-1.json');
    writeInside(root, 'data/notes/part-1.json', (await readFile(part, 'utf8')).replace('Synthetic purpose of', 'Changed purpose of'));
    assert.equal(check().status, 1, 'изменение заметки делает карточки устаревшими');
  } finally { removeTempDir(root); }
});

test('командная строка: завершающий разделитель в --data-root и --docs-root (прямой, обратный, без него) не меняет результат', async () => {
  const { root, data, docs } = await makeRoot();
  try {
    const variants = [['', ''], ['/', '/'], [sep, sep], ['/', '']];
    for (const [dataEnd, docsEnd] of variants) {
      const label = JSON.stringify([dataEnd, docsEnd]);
      const dataArg = `--data-root=${data}${dataEnd}`, docsArg = `--docs-root=${docs}${docsEnd}`;
      removeInside(root, 'docs/en');
      const written = run('--write', '--lang', 'en', dataArg, docsArg);
      assert.equal(written.status, 0, `${label} ${written.stderr}`);
      assert.equal((await readdir(join(docs, 'en', 'reference'))).length, 156, label);
      assert.deepEqual((await readdir(docs)).sort(), ['en'], `${label}: ничего вне docs/en`);
      assert.equal(run('--check', '--lang', 'en', dataArg, docsArg).status, 0, label);
    }
    assert.equal(asDirUrl(`${docs}/`).href, asDirUrl(docs).href);
    assert.equal(asDirUrl(`${docs}${sep}`).href, asDirUrl(docs).href);
    assert.ok(asDirUrl(docs).href.endsWith('/'));
  } finally { removeTempDir(root); }
});

test('командная строка: карточки, собранные по изменённой декларации, не проходят --check на штатном реестре (дрейф декларации виден)', async () => {
  const { root, data, docs } = await makeRoot();
  try {
    const altered = REGISTRY.map((item): RegistryEntry => (item.name === 'GetHolidays' ? { ...item, operation: { ...item.operation!, effect: 'write' } } : item));
    const cards: Cards = buildCards({ lang: 'en', registry: altered, notes, verification: real });
    assert.equal(run('--write', '--lang', 'en', `--data-root=${data}`, `--docs-root=${docs}`).status, 0);
    writeInside(root, 'docs/en/reference/GetHolidays.md', cards.get('GetHolidays')!);
    const checked = run('--check', '--lang', 'en', `--data-root=${data}`, `--docs-root=${docs}`);
    assert.equal(checked.status, 1);
    assert.match(checked.stderr, /GetHolidays\.md differs from the code/);
  } finally { removeTempDir(root); }
});
