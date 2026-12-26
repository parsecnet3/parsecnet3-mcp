// SDK operation GetPersonVisitorRequests: session S1, risk read, domain visitor.
// Exports: declaration (frozen declaration data; the registry binds it through operations/bind.mjs).
// Consumes: operations/declare.mjs. Contract: WSDL elements GetPersonVisitorRequests and GetPersonVisitorRequestsResponse, types VisitorRequest, ArrayOfVisitorRequest, guid; reference docs/en/reference/GetPersonVisitorRequests.md and docs/ru/reference/GetPersonVisitorRequests.md.

import { BOOLEAN, GUID, S1_READ, SESSION_ID, field, q, wire } from './declare.mjs';

export const declaration = Object.freeze({
  name: 'GetPersonVisitorRequests',
  titleStem: 'Заявки указанного посетителя',
  description: 'Запрашивает заявки посетителя. Вход: sessionRef?, visitorID и пять флагов статуса, mcpCursor?. Выход: массив VisitorRequest с полями фактического типа; несовпадение посетителя или статуса отмечается предупреждением. Только чтение; данные заявок могут сохраниться в истории чата и журналах хоста.',
  domain: 'visitor',
  data: Object.freeze(['visitor-request']),
  ...S1_READ,
  ...wire('GetPersonVisitorRequests', [
    SESSION_ID, field('visitorID', GUID), field('issued', BOOLEAN), field('accepted', BOOLEAN),
    field('declined', BOOLEAN), field('active', BOOLEAN), field('completed', BOOLEAN),
  ], q('ArrayOfVisitorRequest')),
  resultPolicy: 'value',
  paging: 'local',
  warnings(data, args) {
    // STATUS 0–4 соответствует пяти флагам по таблице VisitorRequest в PDF.
    const statuses = [args.issued, args.accepted, args.declined, args.active, args.completed];
    const person = args.visitorID.toLowerCase();
    return data.some((record) => record !== null && (record.PERSON_ID.toLowerCase() !== person || statuses[record.STATUS] !== true))
      ? [{ code: 'visitor_selection_mismatch', message: 'Служба вернула заявки, не соответствующие указанному посетителю или выбранным статусам.' }] : [];
  },
});
