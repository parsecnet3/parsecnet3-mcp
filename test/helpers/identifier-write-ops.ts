// Оснастка тестов записи идентификаторов и носителей доступа: таблица семи операций с типовыми аргументами и ожидаемыми полями запроса, построители ожидаемых XML-полей exData и qrData.
// Не импортирует код из src/ (ожидаемое составлено независимо от сериализатора); значения синтетические. Используют operations-identifier-write*.test.ts и acceptance/operations-identifier-write-loopback.test.ts.
import type { JsonObject } from '../../contracts/kernel.d.mts';
import type { FieldEntry } from './expected-xml.ts';
import { stringResult } from './op-kit.ts';

export const G = (n: number): string => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
export const ZERO = '00000000-0000-0000-0000-000000000000';
export const CARD = 'A1B2C3D4';
export const GROUP = G(0xb1);
export const QR_VALUE = 'SYNTH-QR-VALUE-0001';

/** Поле `exData` ожидаемого XML: четыре поля IdentifierExData в порядке WSDL; OWNED_COMPONENT_IDS пропущен при ids === undefined. */
export const exFields = ({ role, limit, owned, ids }: { role: string; limit: number; owned: string; ids?: readonly string[] | undefined }): FieldEntry => ['exData', [['PASSAGE_ROLE_ID', role], ['ENTRY_LIMIT', String(limit)], ['OWNED_COMPONENT_ID', owned], ['OWNED_COMPONENT_IDS', ids === undefined ? undefined : ids.map((guid): FieldEntry => ['guid', guid])]]];
export const EX = Object.freeze({ PASSAGE_ROLE_ID: G(1), ENTRY_LIMIT: 5, OWNED_COMPONENT_ID: G(2), OWNED_COMPONENT_IDS: Object.freeze([G(3), G(4)]) });
export const EX_EXPECTED = Object.freeze({ role: G(1), limit: 5, owned: G(2), ids: Object.freeze([G(3), G(4)]) });
/** Поле `qrData`: даты и время — как заданы, null → xsi:nil, Groups пропущен при undefined, CardID — десятичная запись. */
export const qrFields = ({ from, to, timeFrom, timeTo, groups, card }: { from: string; to: string; timeFrom: string | null; timeTo: string | null; groups?: readonly number[] | undefined; card: number }): FieldEntry => ['qrData', [['DateFrom', from], ['DateTo', to], ['TimeFrom', timeFrom], ['TimeTo', timeTo], ['Groups', groups === undefined ? undefined : groups.map((value): FieldEntry => ['short', String(value)])], ['CardID', String(card)]]];
export const QR = Object.freeze({ DateFrom: '2026-01-01T00:00:00', DateTo: '2026-12-31T23:59:59', TimeFrom: null, TimeTo: null, Groups: Object.freeze([1, -1]), CardID: 7 });
export const QR_EXPECTED = Object.freeze({ from: QR.DateFrom, to: QR.DateTo, timeFrom: null, timeTo: null, groups: Object.freeze([1, -1]), card: 7 });

/** Описание операции таблицы: имя, аргументы, ожидаемые поля запроса, риск и эффект, признак StringResult и метки. */
export type OpDef = {
  name: string; args: JsonObject; fields: readonly FieldEntry[]; risk: string; effect: string; string?: true; labels: readonly [string, readonly string[]];
};

/** Семь операций: типовые аргументы, ожидаемые поля запроса (после sessionID), риск и эффект, вид результата (string — StringResult с Value; иначе BaseResult), метки области и вида данных. */
export const OPS: readonly OpDef[] = Object.freeze([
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
export const okReceipt = (op: OpDef, extra: { result?: number | string; message?: string | undefined; value?: string | undefined } = {}) => stringResult(op.name, { result: 0, ...(op.string ? { value: QR_VALUE } : {}), ...extra });
