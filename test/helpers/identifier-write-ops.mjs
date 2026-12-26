// Оснастка тестов записи идентификаторов и носителей доступа: таблица семи операций с типовыми аргументами и ожидаемыми полями запроса, построители ожидаемых XML-полей exData и qrData.
// Не импортирует код из src/ (ожидаемое составлено независимо от сериализатора); значения синтетические. Используют operations-identifier-write*.test.mjs и acceptance/operations-identifier-write-loopback.test.mjs.
import { stringResult } from './op-kit.mjs';

export const G = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
export const ZERO = '00000000-0000-0000-0000-000000000000';
export const CARD = 'A1B2C3D4';
export const GROUP = G(0xb1);
export const QR_VALUE = 'SYNTH-QR-VALUE-0001';

/** Поле `exData` ожидаемого XML: четыре поля IdentifierExData в порядке WSDL; OWNED_COMPONENT_IDS пропущен при ids === undefined. */
export const exFields = ({ role, limit, owned, ids }) => ['exData', [['PASSAGE_ROLE_ID', role], ['ENTRY_LIMIT', String(limit)], ['OWNED_COMPONENT_ID', owned], ['OWNED_COMPONENT_IDS', ids === undefined ? undefined : ids.map((guid) => ['guid', guid])]]];
export const EX = Object.freeze({ PASSAGE_ROLE_ID: G(1), ENTRY_LIMIT: 5, OWNED_COMPONENT_ID: G(2), OWNED_COMPONENT_IDS: Object.freeze([G(3), G(4)]) });
export const EX_EXPECTED = Object.freeze({ role: G(1), limit: 5, owned: G(2), ids: Object.freeze([G(3), G(4)]) });
/** Поле `qrData`: даты и время — как заданы, null → xsi:nil, Groups пропущен при undefined, CardID — десятичная запись. */
export const qrFields = ({ from, to, timeFrom, timeTo, groups, card }) => ['qrData', [['DateFrom', from], ['DateTo', to], ['TimeFrom', timeFrom], ['TimeTo', timeTo], ['Groups', groups === undefined ? undefined : groups.map((value) => ['short', String(value)])], ['CardID', String(card)]]];
export const QR = Object.freeze({ DateFrom: '2026-01-01T00:00:00', DateTo: '2026-12-31T23:59:59', TimeFrom: null, TimeTo: null, Groups: Object.freeze([1, -1]), CardID: 7 });
export const QR_EXPECTED = Object.freeze({ from: QR.DateFrom, to: QR.DateTo, timeFrom: null, timeTo: null, groups: Object.freeze([1, -1]), card: 7 });

/** Семь операций: типовые аргументы, ожидаемые поля запроса (после sessionID), риск и эффект, вид результата (string — StringResult с Value; иначе BaseResult), метки области и вида данных. */
export const OPS = Object.freeze([
  { name: 'CreateStockIdentifier', args: { cardCode: CARD, accessGroupID: GROUP }, fields: [['cardCode', CARD], ['accessGroupID', GROUP]], risk: 'security', effect: 'security_write', labels: ['identifier', ['identifier']] },
  { name: 'DeleteStockIdentifier', args: { cardCode: CARD }, fields: [['cardCode', CARD]], risk: 'destructive', effect: 'destructive', labels: ['identifier', ['identifier']] },
  { name: 'DeleteIdentifier', args: { Code: CARD }, fields: [['Code', CARD]], risk: 'destructive', effect: 'destructive', labels: ['identifier', ['identifier']] },
  { name: 'SetIdentifierPrivileges', args: { cardCode: CARD, privilegesMask: 68 }, fields: [['cardCode', CARD], ['privilegesMask', '68']], risk: 'security', effect: 'security_write', labels: ['identifier', ['access-policy']] },
  { name: 'SetIdentifierExtraData', args: { cardCode: CARD, exData: EX }, fields: [['cardCode', CARD], exFields(EX_EXPECTED)], risk: 'security', effect: 'security_write', labels: ['identifier', ['access-policy']] },
  { name: 'GenerateParsecQRCode', args: { cardCode: CARD }, fields: [['cardCode', CARD]], risk: 'security', effect: 'credential_issue', string: true, labels: ['identifier', ['credentials']] },
  { name: 'GenerateAdvancedParsecQRCode', args: { qrData: QR }, fields: [qrFields(QR_EXPECTED)], risk: 'security', effect: 'credential_issue', string: true, labels: ['identifier', ['credentials']] },
]);
export const BASE_OPS = Object.freeze(OPS.filter((op) => !op.string));
export const STRING_OPS = Object.freeze(OPS.filter((op) => op.string));
/** Разметка успешного результата операции: Result=0 и, у StringResult-операций, Value (по умолчанию QR_VALUE). */
export const okReceipt = (op, extra = {}) => stringResult(op.name, { result: 0, ...(op.string ? { value: QR_VALUE } : {}), ...extra });
