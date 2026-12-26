// Модули провода и данных не делают ввода-вывода. Первый тест — наблюдатель попыток Socket.connect (оснастка observed-child добавляет --allow-net, поэтому он доказывает только отсутствие попыток подключения);
// второй — сценарий БЕЗ SOAP (xml, types, schema, wsdl-types) под --permission БЕЗ --allow-net, записи и чтения вне src/: любое обращение к сети или файлам было бы отказом разрешений. Граф зависимостей и запреты гигиены — test/kernel-hygiene.test.mjs и test/hygiene.test.mjs.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { runObserved } from '../acceptance/helpers/observed-child.mjs';

const SRC = fileURLToPath(new URL('../src/', import.meta.url));
const href = (name) => JSON.stringify(pathToFileURL(join(SRC, 'kernel', name)).href);

test('xml, soap, types, schema и wsdl-types: наблюдатель не видит ни одной попытки подключения, stdout/stderr пусты, кроме маркера результата', async () => {
  const work = await mkdtemp(join(tmpdir(), 'pn3-wire-pure-'));
  try {
    const script = join(work, 'run-typeLayer.mjs');
    await writeFile(script, `
import { decodeSoap, encodeSoap } from ${href('soap.mjs')};
import { compileTypes, decodeRecord } from ${href('types.mjs')};
import { schemaFor, validateJson } from ${href('schema.mjs')};
import { WSDL_TYPES } from ${href('wsdl-types.mjs')};
const NS = 'http://parsec.ru/Parsec3IntergationService';
const MS = 'http://microsoft.com/wsdl/types/';
const q = (local, uri = NS) => ({ uri, local });
const table = compileTypes(WSDL_TYPES);
const request = table.bind({ kind: 'record', name: q('GetHolidays'), base: null, fields: [{ name: q('sessionID'), type: q('guid', MS), min: 1, max: 1, nillable: false }] });
const response = table.bind({ kind: 'record', name: q('GetHolidaysResponse'), base: null, fields: [{ name: q('GetHolidaysResult'), type: q('ArrayOfHoliday'), min: 0, max: 1, nillable: false }] });
const budget = { maxRequestBytes: 65536, maxResponseBytes: 65536, xml: { maxDepth: 64, maxNodes: 1000 } };
const binding = { version: '1.2', action: NS + '/GetHolidays', requestQName: q('GetHolidays'), responseQName: q('GetHolidaysResponse') };
const sent = encodeSoap(binding, [{ field: request.fields[0], value: '00000000-0000-4000-8000-000000000001' }], budget);
const xml = '<?xml version="1.0" encoding="utf-8"?><s:Envelope xmlns:s="http://www.w3.org/2003/05/soap-envelope"><s:Body><GetHolidaysResponse xmlns="' + NS + '"><GetHolidaysResult><Holiday><NAME>x</NAME><MONTH>1</MONTH><DAY>2</DAY></Holiday></GetHolidaysResult></GetHolidaysResponse></s:Body></s:Envelope>';
const node = decodeSoap(binding, { status: 200, contentType: 'application/soap+xml; charset=utf-8', body: new TextEncoder().encode(xml) }, budget.xml);
const { value } = decodeRecord(response, node);
const issues = validateJson(schemaFor(response, 'output'), value, { maxIssues: 5, maxDepth: 32, maxSteps: 10000 });
process.stdout.write('wire-ok ' + sent.body.length + ' ' + value.GetHolidaysResult.length + ' ' + issues.length);
`);
    const env = Object.fromEntries(['TEMP', 'TMP', 'SystemRoot', 'WINDIR'].filter((key) => process.env[key]).map((key) => [key, process.env[key]]));
    const run = await runObserved({ flags: [`--allow-fs-read=${SRC}`, `--allow-fs-read=${script}`], script, cwd: work, env });
    assert.equal(run.stderr, '');
    assert.match(run.stdout, /^wire-ok \d+ 1 0$/);
    assert.deepEqual([run.code, run.observer.attempts], [0, 0]);
  } finally {
    await rm(work, { recursive: true, force: true });
  }
});

test('xml, types, schema и wsdl-types (без SOAP) под --permission без --allow-net, без записи и без чтения вне src/: сценарий выполняется (сеть и файлы недоступны по разрешениям)', async () => {
  const work = await mkdtemp(join(tmpdir(), 'pn3-wire-pure2-'));
  try {
    const script = join(work, 'run-typeLayer.mjs');
    await writeFile(script, `
import { compileTypes, encodeFields } from ${href('types.mjs')};
import { schemaFor, validateJson } from ${href('schema.mjs')};
import { parseXml } from ${href('xml.mjs')};
import { WSDL_TYPES } from ${href('wsdl-types.mjs')};
const table = compileTypes(WSDL_TYPES);
const type = table.bind({ kind: 'record', name: { uri: 'u', local: 'R' }, base: null, fields: [{ name: { uri: 'u', local: 'A' }, type: { uri: 'http://www.w3.org/2001/XMLSchema', local: 'string' }, min: 1, max: 1, nillable: false }] });
const nodes = encodeFields(type, [{ field: type.fields[0], value: 'x' }]);
const issues = validateJson(schemaFor(type, 'input'), { A: 'x' }, { maxIssues: 3, maxDepth: 8, maxSteps: 1000 });
const node = parseXml(new TextEncoder().encode('<a/>'), { maxDepth: 4, maxNodes: 4 });
process.stdout.write('OK ' + nodes.length + ' ' + issues.length + ' ' + node.name.local);
`);
    const env = Object.fromEntries(['TEMP', 'TMP', 'SystemRoot', 'WINDIR'].filter((key) => process.env[key]).map((key) => [key, process.env[key]]));
    const run = spawnSync(process.execPath, ['--permission', '--disable-warning=ExperimentalWarning', `--allow-fs-read=${SRC}`, `--allow-fs-read=${script}`, script], { cwd: work, env, encoding: 'utf8', timeout: 20000 });
    assert.deepEqual([run.status, run.stdout, run.stderr], [0, 'OK 1 0 a', '']);
    const denied = spawnSync(process.execPath, ['--permission', '--disable-warning=ExperimentalWarning', '-e', "import('node:net').then((net) => { net.connect(9, '127.0.0.1').on('error', (error) => process.stdout.write(error.code)); })"], { cwd: work, env, encoding: 'utf8', timeout: 20000 });
    assert.equal(denied.stdout, 'ERR_ACCESS_DENIED', 'контроль: без --allow-net сама песочница отказывает в сети');
  } finally {
    await rm(work, { recursive: true, force: true });
  }
});