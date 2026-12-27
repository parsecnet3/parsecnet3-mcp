import { CASES, GOLDEN, ID } from './schedule-visitor-reads-kit.ts';
import type { Row } from './schedule-visitor-reads-kit.ts';
import { escapeText } from './expected-xml.ts';
import { recordXml } from './op-kit.ts';
import type { XmlField } from './op-kit.ts';

export { GOLDEN, assertClean, opOf, payload } from './schedule-visitor-reads-kit.ts';
export const KEY = 'fedcba01-abcd-4abc-8def-fedcba012345';
export type LookupName = 'FindVisitorRequest' | 'GetVisitorRequest' | 'GetVisitorRequestWithAudit';
export const NAMES: readonly LookupName[] = ['FindVisitorRequest', 'GetVisitorRequest', 'GetVisitorRequestWithAudit'];
const [base, audit] = CASES.GetVisitorRequests.data;
// `!`: образец содержит вторую запись — с аудитом (первая — без него).
const { $type, ...declaredAudit } = audit!;
const { PERSON_INFO, ...auditWithoutInfo } = audit!;
export const DATA: Record<LookupName, Row> = {
  FindVisitorRequest: { ...base, NUMBER: -2147483648, STATUS: 1 },
  GetVisitorRequest: { ...auditWithoutInfo, ID: ID.toUpperCase() },
  GetVisitorRequestWithAudit: declaredAudit,
};
export const ARGS = {
  FindVisitorRequest: { requestNumber: -2147483648 },
  GetVisitorRequest: { requestID: ID },
  GetVisitorRequestWithAudit: { requestID: ID },
};

export function contentsOf(name: LookupName, data: Row = DATA[name]) {
  const { $type, ...fields } = data;
  return recordXml(`${name}Result`, Object.entries(fields).map(([field, value]): XmlField => [field, escapeText(String(value))]), $type);
}
