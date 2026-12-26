// SDK operation GetIssuedVisitorRequests: session S1, risk read, domain visitor.
// Exports: declaration (frozen declaration data; the registry binds it through operations/bind.mjs).
// Consumes: operations/declare.mjs. Contract: WSDL elements GetIssuedVisitorRequests and GetIssuedVisitorRequestsResponse, types VisitorRequest, ArrayOfVisitorRequest, guid; reference docs/en/reference/GetIssuedVisitorRequests.md and docs/ru/reference/GetIssuedVisitorRequests.md.

import { S1_READ, SESSION_ID, q, wire } from './declare.mjs';

export const declaration = Object.freeze({
  name: 'GetIssuedVisitorRequests',
  titleStem: 'Заявки посетителей в ожидании согласования',
  description: 'Читает заявки в ожидании согласования. Вход: sessionRef?, mcpCursor?. Выход: массив VisitorRequest с полями фактического типа; если статус отличается от ожидаемого, выдаёт предупреждение. Только чтение; данные заявок могут сохраниться в истории чата и журналах хоста.',
  domain: 'visitor',
  data: Object.freeze(['visitor-request']),
  ...S1_READ,
  ...wire('GetIssuedVisitorRequests', [SESSION_ID], q('ArrayOfVisitorRequest')),
  resultPolicy: 'value',
  paging: 'local',
  warnings: (data) => data.some((record) => record !== null && record.STATUS !== 0)
    ? [{ code: 'visitor_status_mismatch', message: 'Служба вернула заявки со статусом, отличающимся от описанного для этого метода.' }] : [],
});
