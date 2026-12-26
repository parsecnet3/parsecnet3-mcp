// SDK operation GetVisitorRequests: session S1, risk read, domain visitor.
// Exports: declaration (frozen declaration data; the registry binds it through operations/bind.mjs).
// Consumes: operations/declare.mjs. Contract: WSDL elements GetVisitorRequests and GetVisitorRequestsResponse, types VisitorRequest, ArrayOfVisitorRequest, guid; reference docs/en/reference/GetVisitorRequests.md and docs/ru/reference/GetVisitorRequests.md.

import { BOOLEAN, DATETIME, GUID, S1_READ, SESSION_ID, field, q, wire } from './declare.mjs';

export const declaration = Object.freeze({
  name: 'GetVisitorRequests',
  titleStem: 'Заявки указанного подразделения',
  description: 'Запрашивает заявки подразделения. Вход: sessionRef?, orgUnitID, from и пять флагов статуса, mcpCursor?. Выход: массив VisitorRequest; несовпадение подразделения или статуса отмечается предупреждением. Только чтение; данные заявок могут сохраниться в истории чата и журналах хоста.',
  domain: 'visitor',
  data: Object.freeze(['visitor-request']),
  ...S1_READ,
  ...wire('GetVisitorRequests', [
    SESSION_ID, field('orgUnitID', GUID), field('from', DATETIME), field('issued', BOOLEAN), field('accepted', BOOLEAN),
    field('declined', BOOLEAN), field('active', BOOLEAN), field('completed', BOOLEAN),
  ], q('ArrayOfVisitorRequest')),
  resultPolicy: 'value',
  paging: 'local',
  warnings(data, args) {
    // STATUS 0–4 соответствует пяти флагам по таблице VisitorRequest в PDF.
    const statuses = [args.issued, args.accepted, args.declined, args.active, args.completed];
    const unit = args.orgUnitID.toLowerCase();
    return data.some((record) => record !== null && (record.ORGUNIT_ID.toLowerCase() !== unit || statuses[record.STATUS] !== true))
      ? [{ code: 'visitor_selection_mismatch', message: 'Служба вернула заявки, не соответствующие указанному подразделению или выбранным статусам.' }] : [];
  },
});
