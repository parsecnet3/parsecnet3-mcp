// SDK operation FindVisitorRequest: session S1, risk read, domain visitor.
// Exports: declaration (frozen declaration data; the registry binds it through operations/bind.mjs).
// Consumes: operations/declare.mjs. Contract: WSDL elements FindVisitorRequest and FindVisitorRequestResponse, types VisitorRequest, guid; reference docs/en/reference/FindVisitorRequest.md and docs/ru/reference/FindVisitorRequest.md.

import { INT, S1_READ, SESSION_ID, field, q, wire } from './declare.mjs';

export const declaration = Object.freeze({
  name: 'FindVisitorRequest',
  titleStem: 'Одобренная заявка по номеру',
  description: 'Ищет одобренную заявку по requestNumber (xs:int). Необязательны sessionRef и mcpCursor. Выход: VisitorRequest; absent — одобренная заявка не найдена. При несовпадении номера или статуса запись сохраняется с предупреждением. Данные могут сохраниться в истории чата и журналах хоста.',
  domain: 'visitor',
  data: Object.freeze(['visitor-request']),
  ...S1_READ,
  ...wire('FindVisitorRequest', [SESSION_ID, field('requestNumber', INT)], q('VisitorRequest')),
  resultPolicy: 'value',
  paging: 'local',
  warnings({ NUMBER, STATUS }, { requestNumber }) {
    const warnings = [];
    if (NUMBER !== requestNumber) warnings.push({ code: 'visitor_number_mismatch', message: 'Номер заявки в ответе службы отличается от запрошенного.' });
    if (STATUS !== 1) warnings.push({ code: 'visitor_status_mismatch', message: 'Статус заявки в ответе службы не соответствует статусу «Одобрена».' });
    return warnings;
  },
});
