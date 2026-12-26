// Оснастка интеграции кодека типов, исполнителя операций и запуска ядра: синтетические образцы операций НА НАСТОЯЩИХ типах WSDL (WSDL_TYPES, общая таблица кодеков), тестовый реестр и ответы макета.
// Образцы не публикуются: они существуют только в тестовом реестре (`sampleRegistry` = REGISTRY + образцы), в штатный REGISTRY не входят (там `operation` у операций src/operations). Разметка ответов строится независимо от испытуемого кода
// (test/helpers/expected-xml.mjs). Реальных адресов, реквизитов и данных нет.
import { response } from './expected-xml.mjs';
import { REGISTRY } from '../../src/registry.mjs';
import { defineOperation } from '../../src/kernel/operation.mjs';
import { WSDL_CODECS } from '../../src/kernel/bootstrap-internal.mjs';

export const NS = 'http://parsec.ru/Parsec3IntergationService';
const XS = 'http://www.w3.org/2001/XMLSchema';
const MS = 'http://microsoft.com/wsdl/types/';
const q = (local, uri = NS) => ({ uri, local });
const field = (name, type, min = 1) => ({ name: q(name), type, min, max: 1, nillable: false });
const record = (local, fields) => ({ kind: 'record', name: q(local), base: null, fields });
export const KEYS = Object.freeze({ internal: '11111111-1111-4111-8111-111111111111', root: '66666666-6666-4666-8666-666666666666', territory: '77777777-7777-4777-8777-777777777777', unit: '44444444-4444-4444-8444-444444444444' });
export const CREDENTIALS = Object.freeze({ username: 'SYNTH-OPERATOR', password: 'SYNTH-PASSWORD-9' });

const wsdlOf = (name) => REGISTRY.find((entry) => entry.name === name).wsdl;
const sessionRef = { arg: 'sessionRef', wire: 'sessionID', kind: 'session' };
const sessionId = field('sessionID', q('guid', MS));
const base = (name, extra) => ({ name, titleStem: `Образец ${name}`, description: `Образец операции ${name} для проверки ядра.`, risk: 'read', domain: 'sample', data: ['sample'], sessionClass: 'S1', effect: 'read',
  changesData: false, refs: [sessionRef], paging: 'none', internalDeps: ['OpenSession', 'CloseSession'], wsdl: wsdlOf(name), codecs: WSDL_CODECS, ...extra });

/** S1-чтение: реальная декларация GetHolidays (ArrayOfHoliday), постраничная выдача. */
export const GET_HOLIDAYS = defineOperation(base('GetHolidays', {
  request: record('GetHolidays', [sessionId]), response: record('GetHolidaysResponse', [field('GetHolidaysResult', q('ArrayOfHoliday'), 0)]),
  projection: { result: 'GetHolidaysResult', replace: [] }, resultPolicy: 'value', paging: 'local',
}));
/** S1-запись с квитанцией: реальная декларация DeleteOrgUnit (BaseResult). */
export const DELETE_ORG_UNIT = defineOperation(base('DeleteOrgUnit', {
  risk: 'destructive', effect: 'destructive', changesData: true,
  request: record('DeleteOrgUnit', [sessionId, field('orgUnitID', q('guid', MS))]), response: record('DeleteOrgUnitResponse', [field('DeleteOrgUnitResult', q('BaseResult'), 0)]),
  projection: { result: 'DeleteOrgUnitResult', replace: [] }, resultPolicy: 'baseResult',
}));

// Исторические отрицательные сценарии K: в этом тестовом составе нет адаптеров license-register.
export const registryWithoutLicenseRegister = Object.freeze(REGISTRY.map(({ operation, ...entry }) =>
  operation === undefined || ['LicenseRegisterFeatureObject', 'LicenseRegisterServer'].includes(entry.name) ? Object.freeze(entry) : Object.freeze({ ...entry, operation })));
/** Тестовый реестр: опубликованные записи, с двумя образцами вместо штатных деклараций. */
export const sampleRegistry = Object.freeze(registryWithoutLicenseRegister.map((entry) => (entry.name === 'GetHolidays' ? Object.freeze({ ...entry, operation: GET_HOLIDAYS }) : entry.name === 'DeleteOrgUnit' ? Object.freeze({ ...entry, operation: DELETE_ORG_UNIT }) : entry)));

// ───────── ответы макета (разметка независима от кода) ─────────
const tag = (name, text) => `<${name}>${text}</${name}>`;
const wrap = (name, inner) => `<${name}>${inner}</${name}>`;
export const xmlReply = (method, contents = '', version = '1.1') => ({ body: response({ version, method, contents }), ...(version === '1.2' ? { contentType: 'application/soap+xml; charset=utf-8' } : {}) });
export const openReply = (version, key = KEYS.internal) => xmlReply('OpenSession', wrap('OpenSessionResult', `${tag('Result', 0)}${wrap('Value', `${tag('SessionID', key)}${tag('RootOrgUnitID', KEYS.root)}${tag('RootTerritoryID', KEYS.territory)}`)}`), version);
export const closeReply = (version) => xmlReply('CloseSession', '', version);
export const holidaysReply = (version, names) => xmlReply('GetHolidays', wrap('GetHolidaysResult', names.map((n, i) => wrap('Holiday', `${tag('NAME', n)}${tag('MONTH', 1 + (i % 12))}${tag('DAY', 1 + (i % 28))}`)).join('')), version);
export const baseReply = (version, method, result = 0, message) => xmlReply(method, wrap(`${method}Result`, `${tag('Result', result)}${message === undefined ? '' : tag('ErrorMessage', message)}`), version);
