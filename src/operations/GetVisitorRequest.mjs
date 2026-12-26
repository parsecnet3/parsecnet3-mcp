// SDK operation GetVisitorRequest: session S1, risk read, domain visitor.
// Exports: declaration (frozen declaration data; the registry binds it through operations/bind.mjs).
// Consumes: operations/declare.mjs. Contract: WSDL elements GetVisitorRequest and GetVisitorRequestResponse, types VisitorRequest, guid; reference docs/en/reference/GetVisitorRequest.md and docs/ru/reference/GetVisitorRequest.md.

import { GUID, S1_READ, SESSION_ID, field, q, wire } from './declare.mjs';

export const declaration = Object.freeze({
  name: 'GetVisitorRequest',
  titleStem: 'Заявка бюро пропусков по GUID',
  description: 'Читает заявку по requestID (GUID). Необязательны sessionRef и mcpCursor. Выход: VisitorRequest; absent не объясняет причину отсутствия. При несовпадении ID запись сохраняется с предупреждением. Данные могут сохраниться в истории чата и журналах хоста.',
  domain: 'visitor',
  data: Object.freeze(['visitor-request']),
  ...S1_READ,
  ...wire('GetVisitorRequest', [SESSION_ID, field('requestID', GUID)], q('VisitorRequest')),
  resultPolicy: 'value',
  paging: 'local',
  warnings({ ID }, { requestID }) {
    if (ID.toLowerCase() === requestID.toLowerCase()) return [];
    return [{ code: 'response_id_mismatch', message: 'Идентификатор в ответе службы отличается от запрошенного.' }];
  },
});
