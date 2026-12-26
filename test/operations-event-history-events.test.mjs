// События из архива: GetEvents — устаревшая S1-выдача истории событий (результат EventsHistoryResult, resultPolicy baseResult, paging local: json-bytes от полного data) на ШТАТНОМ реестре и макете SOAP на
// loopback (внутренний цикл S1 — три POST). Ожидаемые XML и data построены независимо от кода (expected-xml.mjs, event-history-kit.mjs). Проверяется:
//  • обе версии SOAP: порядок полей sessionID, TerritoryID, PersNodeID, dtFrom, dtTo; GUID (нулевой, регистр), dateTime без пересчёта (дробь секунд и пояс); все четыре аргумента обязательны;
//  • все пять массивов EventsHistory и пять полей Event под WSDL-именами, пропуск ≠ [] ≠ список, nil-позиции, CODE пропуск ≠ ""; Result=0 без Value — только Result; ErrorMessage;
//  • Result≠0 — rejected без страниц; пропуск результата — Absent, xsi:nil — bad_receipt; Fault и HTTP-статус; неверные аргументы без сети;
//  • большая история — страницы json-bytes от ПОЛНОГО data, сборка равна исходному ответу, каждая страница в кадре, продолжение без POST, чужой курсор; ключ внутреннего сеанса не выдаётся.
// Службы нет, значения синтетические; предметный смысл полей событий не проверяется ([не проверено] в справочнике).
import assert from 'node:assert/strict';
import test from 'node:test';
import { fault } from './helpers/expected-xml.mjs';
import { assertKeyAbsent } from './helpers/leak-detect.mjs';
import { KEYS, S1_ARGV, bodiesOf, callOnce, s1Posts, s1Replies, withServer, xmlReply } from './helpers/op-kit.mjs';
import { opOf, sessionRig } from './helpers/session-kit.mjs';
import { assemble, assertContiguous, pageOf, walk } from './helpers/territory-reads-kit.mjs';
import { G, NIL_GUID as ZERO, VERSIONS, eventXml, eventsReply, guidsXml, stringsXml } from './helpers/event-history-kit.mjs';
import { BINARY_GUID, FOREIGN_BINARY_GUID, guidByteOrders, spaceEncodedKey } from './helpers/key-forms.mjs';

const ARGS = Object.freeze({ TerritoryID: G(0xa1), PersNodeID: ZERO, dtFrom: '2026-09-01T00:00:00', dtTo: '2026-09-30T23:59:59.5' });
const FIELDS = (args = ARGS) => [['TerritoryID', args.TerritoryID], ['PersNodeID', args.PersNodeID], ['dtFrom', args.dtFrom], ['dtTo', args.dtTo]];
const data = (frame) => frame.structuredContent.data;
const errorOf = (frame) => frame.structuredContent.error;
/** Вызов с готовой разметкой ответа метода (внутри GetEventsResponse). */
const withContents = (contents, extra = {}) => callOnce({ name: 'GetEvents', args: ARGS, contents, ...extra });
const resultXml = ({ result = 0, message, value }) => `<GetEventsResult><Result>${result}</Result>${message === undefined ? '' : `<ErrorMessage>${message}</ErrorMessage>`}${value === undefined ? '' : `<Value>${value}</Value>`}</GetEventsResult>`;
const historyXml = ({ events, persons, names, territories, territoryNames }) => [events === undefined ? '' : events === null ? '<Events/>' : `<Events>${events.join('')}</Events>`, persons === undefined ? '' : `<Persons>${guidsXml(persons)}</Persons>`,
  names === undefined ? '' : `<PersonFullNames>${stringsXml(names)}</PersonFullNames>`, territories === undefined ? '' : `<Territories>${guidsXml(territories)}</Territories>`, territoryNames === undefined ? '' : `<TerritoryNames>${stringsXml(territoryNames)}</TerritoryNames>`].join('');

// ───────────── ─────────────

test('точный POST внутреннего цикла в обеих версиях SOAP — GetEvents (sessionID, TerritoryID, PersNodeID, dtFrom, dtTo в порядке WSDL), три POST; нулевой GUID и регистр GUID, дробь секунд и пояс dateTime сохраняются без пересчёта', async () => {
  const variants = [ARGS, { TerritoryID: ZERO, PersNodeID: ZERO, dtFrom: '2026-09-01T00:00:00Z', dtTo: '2026-09-01T00:00:00Z' }, { TerritoryID: 'AABBCCDD-0E0F-4A0B-8C0D-0E0F0A0B0C0D', PersNodeID: 'aabbccdd-0e0f-4a0b-8c0d-0e0f0a0b0c0d', dtFrom: '2026-09-01T08:30:45.1234567+03:00', dtTo: '2026-09-02T08:30:45-05:30' }];
  const seen = new Set();
  for (const version of VERSIONS) for (const args of variants) {
    const { run, frame } = await callOnce({ name: 'GetEvents', args, version, contents: resultXml({}) });
    assert.equal(frame.isError, undefined, `SOAP ${version}`);
    assert.deepEqual(bodiesOf(run), s1Posts(version, 'GetEvents', FIELDS(args)), `SOAP ${version}: три POST точно`);
    assert.equal(run.posts.length, 3);
    seen.add(bodiesOf(run)[1]);
  }
  assert.equal(seen.size, variants.length * 2, 'все значения различимы (регистр и пояс не нормализуются)');
});

test('пропуск любого из четырёх аргументов, не GUID, не дата, неизвестный ключ, значение не того типа — invalid_arguments до сети: ни одного соединения и POST (внутренний вход не выполняется); значение клиента в ошибку не попадает', async () => {
  const bad = [...Object.keys(ARGS).map((name) => [`без ${name}`, Object.fromEntries(Object.entries(ARGS).filter(([key]) => key !== name))]), ['TerritoryID не GUID', { ...ARGS, TerritoryID: 'SYNTH-NOT-A-GUID' }], ['PersNodeID: null', { ...ARGS, PersNodeID: null }],
    ['dtFrom не дата', { ...ARGS, dtFrom: 'SYNTH-NOT-A-DATE' }], ['dtTo: число', { ...ARGS, dtTo: 20260930 }], ['лишний ключ', { ...ARGS, limit: 10 }], ['sessionRef: число', { ...ARGS, sessionRef: 5 }]];
  for (const [label, args] of bad) {
    const { run, frame } = await callOnce({ name: 'GetEvents', args, contents: resultXml({}) });
    assert.deepEqual([frame.isError, errorOf(frame)?.code, run.posts.length, run.counters.tcp], [true, 'invalid_arguments', 0, 0], label);
    assert.ok(!JSON.stringify(frame).includes('SYNTH-NOT-A'), `${label}: значение не отражается`);
  }
});

// ───────────── ─────────────

test('все поля EventsHistory и Event под WSDL-именами — Events (EventDate, EventType, EventPersonIndex, CODE, EventTerritoryIndex), Persons, PersonFullNames, Territories, TerritoryNames; nil-позиции у Events и строк сохраняются, индексы выдаются числами без сопоставления; CODE пропуск ≠ ""; обе версии SOAP', async () => {
  const events = [eventXml({ date: '2026-09-01T08:30:00.25', type: 0, person: 1, code: 'A1B2C3D4', territory: 0 }), '<Event xmlns:i="http://www.w3.org/2001/XMLSchema-instance" i:nil="true"/>', eventXml({ date: '2026-09-01T18:00:00Z', type: 1, person: 0, code: '', territory: 1 }), eventXml({ type: 7, person: 99, territory: -3 })];
  const value = historyXml({ events, persons: [G(1), ZERO], names: ['Тестовый человек', null, ''], territories: [G(5), G(6)], territoryNames: ['Тестовая территория 1', 'Тестовая территория 2'] });
  for (const version of VERSIONS) {
    const { frame } = await callOnce({ name: 'GetEvents', args: ARGS, version, contents: resultXml({ value }) });
    assert.equal(frame.isError, undefined, `SOAP ${version}`);
    assert.deepEqual(data(frame), { Result: 0, Value: {
      Events: [{ EventDate: '2026-09-01T08:30:00.25', EventType: 0, EventPersonIndex: 1, CODE: 'A1B2C3D4', EventTerritoryIndex: 0 }, null, { EventDate: '2026-09-01T18:00:00Z', EventType: 1, EventPersonIndex: 0, CODE: '', EventTerritoryIndex: 1 },
        { EventDate: '2026-09-01T08:30:00', EventType: 7, EventPersonIndex: 99, EventTerritoryIndex: -3 }],
      Persons: [G(1), ZERO], PersonFullNames: ['Тестовый человек', null, ''], Territories: [G(5), G(6)], TerritoryNames: ['Тестовая территория 1', 'Тестовая территория 2'] } }, `SOAP ${version}`);
    assert.equal(Object.hasOwn(data(frame).Value.Events[3], 'CODE'), false, 'пропуск CODE ≠ пустая строка');
    assert.equal(frame.content[0].text, JSON.stringify(frame.structuredContent), 'content — полная копия structuredContent');
    assert.equal(frame.structuredContent.mcp.close, 'closed');
  }
});

test('пропуск, пустой контейнер и список у пяти массивов EventsHistory различаются; Value пустой <Value/> — {}; Result=0 без Value — только Result; ErrorMessage выдаётся при Result=0, если служба прислала', async () => {
  const cases = [['все пропущены', historyXml({}), {}], ['Events пуст', historyXml({ events: null }), { Events: [] }], ['пустые остальные', '<Persons/><PersonFullNames/><Territories/><TerritoryNames/>', { Persons: [], PersonFullNames: [], Territories: [], TerritoryNames: [] }], ['только Persons', historyXml({ persons: [G(2)] }), { Persons: [G(2)] }]];
  for (const [label, value, expected] of cases) {
    const { frame } = await withContents(resultXml({ value }));
    assert.deepEqual(data(frame), { Result: 0, Value: expected }, label);
  }
  const bare = await withContents(resultXml({}));
  assert.deepEqual([data(bare.frame), Object.hasOwn(data(bare.frame), 'Value')], [{ Result: 0 }, false], 'Value пропущен — выдаётся только Result');
  const message = await withContents(resultXml({ message: 'нет событий', value: historyXml({ events: null }) }));
  assert.deepEqual(data(message.frame), { Result: 0, ErrorMessage: 'нет событий', Value: { Events: [] } });
});

// ───────────── ─────────────

test('Result −1, 1, 7, +007 — отказ службы: isError, outcome rejected, точные Result и ErrorMessage, страниц нет; Value при отказе выдаётся как есть (это не ключ); закрытие внутреннего сеанса подтверждено', async () => {
  for (const [text, code] of [['-1', -1], ['1', 1], ['7', 7], ['+007', 7]]) {
    const { frame } = await withContents(resultXml({ result: text, message: 'нет доступа', value: historyXml({ events: null }) }));
    assert.deepEqual([frame.isError, frame.structuredContent.mcp.outcome, data(frame), frame.structuredContent.mcp.page, frame.structuredContent.mcp.close],
      [true, 'rejected', { Result: code, ErrorMessage: 'нет доступа', Value: { Events: [] } }, undefined, 'closed'], text);
    assert.deepEqual(JSON.parse(frame.content[0].text), frame.structuredContent, text);
  }
  const noMessage = await withContents(resultXml({ result: -1 }));
  assert.deepEqual([noMessage.frame.isError, data(noMessage.frame)], [true, { Result: -1 }]);
});

test('GetEvents: повреждённый Value отбрасывается, Result и ErrorMessage сохраняются', async () => {
  const message = 'нет доступа';
  const { frame, run } = await withContents(resultXml({ result: '+007', message, value: '<Events><Unexpected/></Events>' }));
  assert.deepEqual([frame.isError, frame.structuredContent.mcp.outcome, data(frame), frame.structuredContent.mcp.close, run.posts.length],
    [true, 'rejected', { Result: 7, ErrorMessage: message }, 'closed', 3]);
  assert.deepEqual(frame.structuredContent.mcp.warnings.map(({ code }) => code), ['service_result_omitted']);
  assert.deepEqual(JSON.parse(frame.content[0].text), frame.structuredContent);
});

test('GetEvents: Result с фактическим xs:short проверяется одинаково в квитанции и в данных', async () => {
  const contents = (text) => `<GetEventsResult><Result xmlns:i="http://www.w3.org/2001/XMLSchema-instance" xmlns:xs="http://www.w3.org/2001/XMLSchema" i:type="xs:short">${text}</Result></GetEventsResult>`;
  const good = await withContents(contents('7'));
  assert.deepEqual([good.frame.isError, good.frame.structuredContent.mcp?.outcome, data(good.frame), good.run.posts.length], [true, 'rejected', { Result: 7 }, 3]);
  const bad = await withContents(contents('32768'));
  assert.deepEqual([errorOf(bad.frame)?.code, errorOf(bad.frame)?.outcome, 'data' in bad.frame.structuredContent, bad.run.posts.length], ['bad_receipt', null, false, 3]);
});

for (const version of VERSIONS) {
  test(`GetEvents SOAP ${version}: явный xs:token в ErrorMessage проверяется после collapse, а выдаётся исходный текст`, async () => {
    const message = ' access  denied ';
    const contents = '<GetEventsResult xmlns:i="http://www.w3.org/2001/XMLSchema-instance" xmlns:xs="http://www.w3.org/2001/XMLSchema">'
      + `<Result>7</Result><ErrorMessage i:type="xs:token">${message}</ErrorMessage>`;
    for (const value of ['', '<Value><Unexpected/></Value>']) {
      const { frame, run } = await withContents(`${contents}${value}</GetEventsResult>`, { version });
      assert.deepEqual([frame.isError, frame.structuredContent.mcp?.outcome, data(frame), run.posts.length],
        [true, 'rejected', { Result: 7, ErrorMessage: message }, 3]);
      assert.deepEqual(JSON.parse(frame.content[0].text), frame.structuredContent);
    }
  });

  test(`GetEvents SOAP ${version}: явный xs:byte в Result ограничивает квитанцию диапазоном −128..127`, async () => {
    const contents = (text) => `<GetEventsResult><Result xmlns:i="http://www.w3.org/2001/XMLSchema-instance" xmlns:xs="http://www.w3.org/2001/XMLSchema" i:type="xs:byte">${text}</Result></GetEventsResult>`;
    for (const [value, lexical] of [[127, '\n127\n'], [-128, '-128']]) {
      const { frame, run } = await withContents(contents(lexical), { version });
      assert.deepEqual([frame.isError, frame.structuredContent.mcp?.outcome, data(frame), run.posts.length], [true, 'rejected', { Result: value }, 3]);
    }
    for (const value of [' 128 ', '-129']) {
      const { frame, run } = await withContents(contents(value), { version });
      assert.deepEqual([frame.isError, errorOf(frame)?.code, errorOf(frame)?.outcome, errorOf(frame)?.closeState, 'data' in frame.structuredContent, run.posts.length],
        [true, 'bad_receipt', null, 'closed', false, 3]);
    }
  });
}

test('GetEvents: сторож ErrorMessage проверяет исходную и нормализованную формы как при полном ответе, так и при спасении достоверного отказа', async () => {
  const message = ' synthetic  phrase ';
  for (const password of [message, 'synthetic phrase']) {
    const argv = [...S1_ARGV.filter((arg) => !arg.startsWith('--password=')), `--password=${password}`, '--allow-rule=name:GetEvents'];
    for (const value of ['', '<Value><Unexpected/></Value>']) {
      const contents = '<GetEventsResult xmlns:i="http://www.w3.org/2001/XMLSchema-instance" xmlns:xs="http://www.w3.org/2001/XMLSchema">'
        + `<Result>7</Result><ErrorMessage i:type="xs:token">${message}</ErrorMessage>${value}</GetEventsResult>`;
      const out = await withServer({ argv, replies: s1Replies('1.1', 'GetEvents', contents) }, ({ call }) => call('GetEvents', ARGS));
      const frame = out.value.result;
      assert.deepEqual([frame.isError, frame.structuredContent.mcp?.outcome, data(frame), out.posts.length], [true, 'rejected', { Result: 7 }, 3]);
      assert.ok(frame.structuredContent.mcp.warnings.some(({ code }) => code === 'service_message_omitted'));
      assert.ok(!JSON.stringify(frame).includes('synthetic') && !out.stderr.includes('synthetic'));
    }
  }
});

for (const version of VERSIONS) for (const encoding of ['base64', 'hex']) {
  test(`GetEvents SOAP ${version}: ErrorMessage xs:token с разделённым ${encoding} проверяется при полном ответе и при спасении достоверного отказа`, async () => {
    const key = KEYS.internal;
    const foreign = `fedcba98${key.slice(8)}`;
    const make = (guid) => Buffer.from(guid).toString(encoding).match(/.{1,3}/g).join(' \t\r\n');
    for (const value of ['', '<Value><Unexpected/></Value>']) for (const guid of [foreign, key]) {
      const message = make(guid);
      const wire = message.replace(/[\t\r\n]/g, (char) => `&#${char.charCodeAt(0)};`);
      const contents = '<GetEventsResult xmlns:i="http://www.w3.org/2001/XMLSchema-instance" xmlns:xs="http://www.w3.org/2001/XMLSchema">'
        + `<Result>7</Result><ErrorMessage i:type="xs:token">${wire}</ErrorMessage>${value}</GetEventsResult>`;
      const { frame, run } = await withContents(contents, { version });
      const own = guid === key;
      assert.deepEqual([frame.isError, frame.structuredContent.mcp?.outcome, data(frame), run.posts.length],
        [true, 'rejected', own ? { Result: 7 } : { Result: 7, ErrorMessage: message }, 3]);
      assert.deepEqual(JSON.parse(frame.content[0].text), frame.structuredContent);
      if (own) {
        assert.ok(frame.structuredContent.mcp.warnings.some(({ code }) => code === 'service_message_omitted'));
        assert.ok(!`${run.stdout}${run.stderr}`.includes(JSON.stringify(message)));
      }
    }
  });
}

for (const version of VERSIONS) for (const encoding of ['base64', 'hex']) {
  test(`GetEvents SOAP ${version}: GUID 16 байт в ErrorMessage xs:token, ${encoding}`, async () => {
    const invoke = async (bytes, code, tail) => {
      const message = spaceEncodedKey(bytes.toString(code));
      const wire = message.replace(/[\t\r\n]/g, (char) => `&#${char.charCodeAt(0)};`);
      const contents = '<GetEventsResult xmlns:i="http://www.w3.org/2001/XMLSchema-instance" xmlns:xs="http://www.w3.org/2001/XMLSchema">'
        + `<Result>7</Result><ErrorMessage i:type="xs:token">${wire}</ErrorMessage>${tail}</GetEventsResult>`;
      const { frame, run } = await callOnce({ name: 'GetEvents', args: ARGS, contents, version, key: BINARY_GUID });
      assert.deepEqual([frame.isError, frame.structuredContent.mcp?.outcome, run.posts.length], [true, 'rejected', 3]);
      assert.deepEqual(JSON.parse(frame.content[0].text), frame.structuredContent);
      return { frame, message, run };
    };
    const foreign = [...guidByteOrders(FOREIGN_BINARY_GUID), Buffer.from('81704735cba57be961dd0858c5bad333', 'hex')];
    for (const bytes of foreign) {
      const { frame, message } = await invoke(bytes, encoding, '');
      assert.deepEqual(data(frame), { Result: 7, ErrorMessage: message });
    }
    const own = guidByteOrders(BINARY_GUID);
    for (const [at, bytes] of own.entries()) {
      const code = encoding === 'base64' && at === 1 ? 'base64url' : encoding;
      for (const tail of ['', '<Value><Unexpected/></Value>']) {
        const { frame, message, run } = await invoke(bytes, code, tail);
        assert.deepEqual(data(frame), { Result: 7 });
        assert.ok(frame.structuredContent.mcp.warnings.some(({ code }) => code === 'service_message_omitted'));
        assert.ok(!`${run.stdout}${run.stderr}`.includes(JSON.stringify(message)));
      }
    }
  });
}

test('GetEvents: большой Value не помещается, но в кадре остаётся отказ службы', async () => {
  const message = 'нет доступа';
  const contents = resultXml({ result: '7', message, value: historyXml({ names: ['x'.repeat(5000)] }) });
  const { frame, run } = await withContents(contents, { responseBudgetTest: true, argv: ['--max-frame-bytes=4096'] });
  assert.deepEqual([frame.isError, frame.structuredContent.mcp?.outcome, data(frame), frame.structuredContent.mcp?.close, run.posts.length],
    [true, 'rejected', { Result: 7, ErrorMessage: message }, 'closed', 3]);
  assert.deepEqual(frame.structuredContent.mcp.warnings.map(({ code }) => code), ['frame_limit']);
  assert.equal(frame.structuredContent.mcp.page, undefined);
  assert.deepEqual(JSON.parse(frame.content[0].text), frame.structuredContent);
});

test('GetEvents: непригодная к выдаче история не отменяет достоверный отказ', async () => {
  const { frame, run } = await withContents(resultXml({ result: '7', value: historyXml({ names: [KEYS.internal] }) }));
  assert.deepEqual([frame.isError, errorOf(frame)?.code, errorOf(frame)?.outcome, errorOf(frame)?.closeState, 'data' in frame.structuredContent, run.posts.length],
    [true, 'unsafe_output', 'rejected', 'closed', false, 3]);
  assertKeyAbsent(run.stdout + run.stderr, 'отказ с небезопасными данными', KEYS.internal);
});

test('пропуск элемента GetEventsResult — Absent (dataState absent, без isError, не пустая история); xsi:nil на результате — bad_receipt; Fault и HTTP 500 — soap_fault/http_status без data; закрытие внутреннего сеанса подтверждено; повторов метода нет (три POST)', async () => {
  const absent = await callOnce({ name: 'GetEvents', args: ARGS, contents: '' });
  assert.deepEqual([absent.frame.isError, 'data' in absent.frame.structuredContent, absent.frame.structuredContent.mcp.dataState, absent.run.posts.length], [undefined, false, 'absent', 3]);
  const nil = await withContents('<GetEventsResult xmlns:i="http://www.w3.org/2001/XMLSchema-instance" i:nil="true"/>');
  assert.deepEqual([nil.frame.isError, errorOf(nil.frame).code, 'data' in nil.frame.structuredContent], [true, 'bad_receipt', false]);
  const twice = await withContents(`${resultXml({})}${resultXml({})}`);
  assert.equal(twice.frame.isError, true, 'повтор элемента результата — ошибка');
  for (const [body, contentType, code] of [[fault({ text: 'SYNTH-GETEVENTS-FAULT' }), 'text/xml', 'soap_fault'], ['<x/>', 'text/plain', 'http_status']]) {
    const replies = s1Replies('1.1', 'GetEvents', '');
    replies[1] = { status: 500, body, contentType };
    const { frame, run } = await withContents('', { replies });
    assert.deepEqual([frame.isError, errorOf(frame).code, errorOf(frame).outcome, errorOf(frame).closeState, 'data' in frame.structuredContent],
      [true, code, null, 'closed', false]);
    assert.deepEqual(bodiesOf(run), s1Posts('1.1', 'GetEvents', FIELDS()), 'ровно три POST: Open, GetEvents, Close');
  }
});

test('GetEvents: повреждённая внешняя обёртка не подтверждает ни успех, ни отказ службы; внутреннее закрытие всё равно выполняется', async () => {
  for (const result of [0, -1]) {
    const body = xmlReply('GetEvents', resultXml({ result, message: 'маркер-сообщения' })).body;
    for (const damaged of [
      body.replace('<GetEventsResponse ', '<GetEventsResponse broken="1" '),
      body.replace('<GetEventsResponse ', '<GetEventsResponse xmlns:i="http://www.w3.org/2001/XMLSchema-instance" i:nil="true" '),
      body.replace('</GetEventsResponse>', '<Unexpected/></GetEventsResponse>'),
    ]) {
      assert.notEqual(damaged, body);
      const replies = s1Replies('1.1', 'GetEvents', '');
      replies[1] = { ...replies[1], body: damaged };
      const { frame, run } = await callOnce({ name: 'GetEvents', args: ARGS, replies });
      assert.deepEqual([frame.isError, errorOf(frame)?.code, errorOf(frame)?.outcome, errorOf(frame)?.closeState, 'data' in frame.structuredContent, run.posts.length],
        [true, 'bad_receipt', null, 'closed', false, 3]);
      assert.ok(!run.stdout.includes('маркер-сообщения'));
    }
  }
});

// ───────────── ─────────────

const bigHistory = (count) => historyXml({
  events: Array.from({ length: count }, (_, i) => eventXml({ date: `2026-09-01T08:${String(i % 60).padStart(2, '0')}:00`, type: i % 2, person: i % 50, code: `CODE-${i}`, territory: i % 7 })),
  persons: Array.from({ length: 50 }, (_, i) => G(i + 1)), names: Array.from({ length: 50 }, (_, i) => `Сотрудник ${i}`), territories: Array.from({ length: 7 }, (_, i) => G(0x100 + i)), territoryNames: Array.from({ length: 7 }, (_, i) => `Территория ${i}`),
});

test('история из 20 000 событий — страницы json-bytes от ПОЛНОГО data (включая Result), встык, каждая в кадре 65 536 Б; сборка байт равна исходному ответу; три POST всего — продолжение читается из снимка без обращения к службе', async () => {
  const contents = resultXml({ value: bigHistory(20_000) });
  const nodes = await withServer({ responseBudgetTest: true, argv: [...S1_ARGV, '--allow-rule=name:GetEvents', '--max-frame-bytes=4096'], replies: s1Replies('1.1', 'GetEvents', contents) }, ({ call: send }) => send('GetEvents', ARGS));
  assert.deepEqual([nodes.value.result.isError, nodes.value.result.structuredContent.error.code, nodes.value.result.structuredContent.error.limit.name], [true, 'xml_nodes_limit', 'xml-max-nodes'], 'при предельных узлах XML по умолчанию (100 000) такой ответ отвергается без частичной выдачи — предел поднимается явным флагом');
  const out = await withServer({ responseBudgetTest: true, argv: [...S1_ARGV, '--allow-rule=name:GetEvents', '--max-frame-bytes=65536', '--xml-max-nodes=500000', '--rate-limit=0'], replies: s1Replies('1.1', 'GetEvents', contents) }, ({ call: send }) => walk(send, 'GetEvents', ARGS));
  const { results, sizes } = out.value;
  assert.ok(results.length > 20, 'ответ не помещается в один кадр');
  assertContiguous(results);
  assert.ok(sizes.every((size) => size <= 65536), `кадры в пределе: ${Math.max(...sizes)}`);
  const { data: whole, modes } = assemble(results);
  assert.deepEqual(modes, ['json-bytes'], 'у записи-корня режим json-bytes');
  const expected = { Result: 0, Value: {
    Events: Array.from({ length: 20_000 }, (_, i) => ({ EventDate: `2026-09-01T08:${String(i % 60).padStart(2, '0')}:00`, EventType: i % 2, EventPersonIndex: i % 50, CODE: `CODE-${i}`, EventTerritoryIndex: i % 7 })),
    Persons: Array.from({ length: 50 }, (_, i) => G(i + 1)),
    PersonFullNames: Array.from({ length: 50 }, (_, i) => `Сотрудник ${i}`),
    Territories: Array.from({ length: 7 }, (_, i) => G(0x100 + i)),
    TerritoryNames: Array.from({ length: 7 }, (_, i) => `Территория ${i}`),
  } };
  assert.deepEqual(whole, expected);
  const bytes = Buffer.concat(results.map((result) => Buffer.from(result.structuredContent.data, 'base64')));
  assert.ok(bytes.equals(Buffer.from(JSON.stringify(expected))), 'все байты JSON совпадают с независимым ожиданием');
  assert.equal(out.posts.length, 3, 'страницы выдаются из снимка, службу повторно не вызывают');
  assert.equal(out.counters.unexpected, 0);
  assert.equal(pageOf(results[0]).mode, 'json-bytes');
});

test('GetEvents проверяет полный ответ прежде, чем создать снимок или выдать первую страницу', async () => {
  const encoded = Buffer.concat([Buffer.from([255, 255, 255]), Buffer.from(KEYS.internal)]).toString('base64url');
  assert.ok(encoded.startsWith('____'), 'макет передаёт именно URL-безопасный алфавит');
  const value = bigHistory(1000).replace('CODE-999</CODE>', `${encoded}</CODE>`);
  assert.ok(value.includes(encoded), 'кодированное значение действительно находится в SOAP');
  const out = await withServer({ responseBudgetTest: true, argv: [...S1_ARGV, '--allow-rule=name:GetEvents', '--credential-reflection=off', '--max-frame-bytes=4096'], replies: s1Replies('1.1', 'GetEvents', resultXml({ value })) },
    ({ call: send }) => send('GetEvents', ARGS));
  const frame = out.value.result;
  assert.deepEqual([frame.isError, errorOf(frame)?.code, errorOf(frame)?.closeState, 'data' in frame.structuredContent, frame.structuredContent.mcp?.page, out.posts.length],
    [true, 'unsafe_output', 'closed', false, undefined, 3]);
  assert.ok(!(JSON.stringify(frame) + out.stderr).includes(encoded));
});

test('поддельный курсор и курсор с лишними аргументами не обращаются к службе; Result≠0 не пагинируется даже с большим ErrorMessage', async () => {
  const contents = resultXml({ value: bigHistory(2000) });
  const out = await withServer({ responseBudgetTest: true, argv: [...S1_ARGV, '--allow-rule=name:GetEvents', '--max-frame-bytes=4096'], replies: s1Replies('1.1', 'GetEvents', contents) }, async ({ call: send }) => {
    const first = (await send('GetEvents', ARGS)).result;
    const forged = (await send('GetEvents', { mcpCursor: `${pageOf(first).cursor}x` })).result;
    const mixed = (await send('GetEvents', { ...ARGS, mcpCursor: pageOf(first).cursor })).result;
    const next = (await send('GetEvents', { mcpCursor: pageOf(first).cursor })).result;
    return { first, forged, mixed, next };
  });
  assert.equal(pageOf(out.value.first).complete, false);
  assert.deepEqual([out.value.forged.isError, errorOf(out.value.forged).code], [true, 'cursor_invalid']);
  assert.equal(out.value.mixed.isError, true, 'курсор вместе с другими аргументами — отказ');
  assert.equal(out.value.next.isError, undefined, 'настоящий курсор продолжает чтение');
  assert.equal(out.posts.length, 3, 'службу курсор не вызывает');
  const huge = await withServer({ responseBudgetTest: true, argv: [...S1_ARGV, '--allow-rule=name:GetEvents', '--max-frame-bytes=4096'], replies: s1Replies('1.1', 'GetEvents', resultXml({ result: -1, message: 'я'.repeat(6000) })) }, ({ call: send }) => send('GetEvents', ARGS));
  const refused = huge.value.result.structuredContent;
  assert.deepEqual([huge.value.result.isError, refused.data, refused.mcp.outcome, refused.mcp.warnings.map((warning) => warning.code), refused.mcp.page], [true, { Result: -1 }, 'rejected', ['service_message_omitted'], undefined]);
});

test('настоящий курсор GetEvents не работает в другом процессе и истекает без POST', async () => {
  const op = opOf('GetEvents');
  const first = sessionRig({ replies: [eventsReply({ value: bigHistory(300) })], budgets: { 'snapshot-ttl': 1 }, frameBytes: 4096 });
  const other = sessionRig({ replies: [] });
  const frame = await first.run(op, { ...ARGS, sessionRef: first.openRef() });
  assert.equal(frame.isError, undefined);
  const mcpCursor = pageOf(frame).cursor;
  assert.equal(typeof mcpCursor, 'string');
  assert.deepEqual([errorOf(await other.run(op, { mcpCursor }))?.code, other.calls.length], ['cursor_invalid', 0]);
  first.clock.advance(1000);
  assert.deepEqual([errorOf(await first.run(op, { mcpCursor }))?.code, first.calls.length], ['cursor_expired', 1]);
});

// ───────────── ─────────────

test('ключ внутреннего сеанса службы среди строк истории (PersonFullNames, TerritoryNames, CODE; точный, верхний регистр, в скобках) — выдача отвергается целиком (unsafe_output), значение не выдаётся ни в stdout, ни в stderr; закрытие внутреннего сеанса выполнено', async () => {
  const key = '111111ab-1111-4111-8111-1111111111cd';
  const upper = key.toUpperCase();
  assert.notEqual(upper, key, 'форма в верхнем регистре отличается от ключа внутреннего сеанса');
  for (const marker of [key, upper, `{${key}}`, `имя ${key}`]) {
    for (const value of [historyXml({ names: [marker] }), historyXml({ territoryNames: [marker] }), historyXml({ events: [eventXml({ code: marker })] })]) {
      const { run, frame } = await withContents(resultXml({ value }), { key });
      assert.deepEqual([frame.isError, errorOf(frame)?.code, 'data' in frame.structuredContent, errorOf(frame)?.closeState], [true, 'unsafe_output', false, 'closed'], marker);
      assertKeyAbsent(run.stdout + run.stderr, marker, key);
    }
  }
  const legit = await withContents(resultXml({ value: historyXml({ names: ['Тестовый человек'], persons: [G(0x9f)] }) }));
  assert.equal(legit.frame.isError, undefined, 'обычные GUID людей не блокируются');
});
