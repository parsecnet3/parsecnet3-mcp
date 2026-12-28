// Дочерний процесс test/kernel-wire-purity.test.ts (первый сценарий, под наблюдателем попыток подключения): кодек типов, SOAP, схема и валидатор на синтетическом запросе и ответе GetHolidays.
// Ни сети, ни файлов не использует; в stdout — только маркер результата.
import type { QName } from '../../contracts/kernel.d.mts';
import { schemaFor, validateJson } from '../../src/kernel/schema.ts';
import { decodeSoap, encodeSoap } from '../../src/kernel/soap.ts';
import { compileTypes, decodeRecord } from '../../src/kernel/types.ts';
import { WSDL_TYPES } from '../../src/kernel/wsdl-types.ts';

const NS = 'http://parsec.ru/Parsec3IntergationService';
const MS = 'http://microsoft.com/wsdl/types/';
const q = (local: string, uri: string = NS): QName => ({ uri, local });
const table = compileTypes(WSDL_TYPES);
const request = table.bind({ kind: 'record', name: q('GetHolidays'), base: null, fields: [{ name: q('sessionID'), type: q('guid', MS), min: 1, max: 1, nillable: false }] });
const response = table.bind({ kind: 'record', name: q('GetHolidaysResponse'), base: null, fields: [{ name: q('GetHolidaysResult'), type: q('ArrayOfHoliday'), min: 0, max: 1, nillable: false }] });
const budget = { maxRequestBytes: 65536, maxResponseBytes: 65536, xml: { maxDepth: 64, maxNodes: 1000 } };
const binding = { version: '1.2', action: NS + '/GetHolidays', requestQName: q('GetHolidays'), responseQName: q('GetHolidaysResponse') } as const;
const [sessionField] = request.fields;
if (sessionField === undefined) throw new Error('у записи запроса нет поля sessionID');
const sent = encodeSoap(binding, [{ field: sessionField, value: '00000000-0000-4000-8000-000000000001' }], budget);
const xml = '<?xml version="1.0" encoding="utf-8"?><s:Envelope xmlns:s="http://www.w3.org/2003/05/soap-envelope"><s:Body><GetHolidaysResponse xmlns="' + NS + '"><GetHolidaysResult><Holiday><NAME>x</NAME><MONTH>1</MONTH><DAY>2</DAY></Holiday></GetHolidaysResult></GetHolidaysResponse></s:Body></s:Envelope>';
const node = decodeSoap(binding, { status: 200, contentType: 'application/soap+xml; charset=utf-8', body: new TextEncoder().encode(xml) }, budget.xml);
if ('fault' in node) throw new Error('ответ разобран как Fault');
const { value } = decodeRecord(response, node);
const holidays = value['GetHolidaysResult'];
if (!Array.isArray(holidays)) throw new Error('GetHolidaysResult не массив');
const issues = validateJson(schemaFor(response, 'output'), value, { maxIssues: 5, maxDepth: 32, maxSteps: 10000 });
process.stdout.write('wire-ok ' + sent.body.length + ' ' + holidays.length + ' ' + issues.length);
