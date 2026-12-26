// SDK operation GetVisitorRequestWithAudit: session S1, risk read, domain visitor.
// Exports: declaration (frozen declaration data; the registry binds it through operations/bind.mjs).
// Consumes: operations/declare.mjs. Contract: WSDL elements GetVisitorRequestWithAudit and GetVisitorRequestWithAuditResponse, types VisitorRequest, VisitorRequestWithAudit, guid; reference docs/en/reference/GetVisitorRequestWithAudit.md and docs/ru/reference/GetVisitorRequestWithAudit.md.

import { GUID, S1_READ, SESSION_ID, field, q, wire } from './declare.mjs';

export const declaration = Object.freeze({
  name: 'GetVisitorRequestWithAudit',
  titleStem: 'Заявка бюро пропусков с аудитом по GUID',
  description: 'Читает заявку с полями аудита по requestID (GUID). Необязательны sessionRef и mcpCursor. Выход: VisitorRequestWithAudit; absent не объясняет причину отсутствия. При несовпадении ID запись сохраняется с предупреждением. Данные и поля аудита могут сохраниться в истории чата и журналах хоста.',
  domain: 'visitor',
  data: Object.freeze(['visitor-request']),
  ...S1_READ,
  ...wire('GetVisitorRequestWithAudit', [SESSION_ID, field('requestID', GUID)], q('VisitorRequestWithAudit')),
  resultPolicy: 'value',
  paging: 'local',
  warnings({ ID }, { requestID }) {
    if (ID.toLowerCase() === requestID.toLowerCase()) return [];
    return [{ code: 'response_id_mismatch', message: 'Идентификатор в ответе службы отличается от запрошенного.' }];
  },
});
