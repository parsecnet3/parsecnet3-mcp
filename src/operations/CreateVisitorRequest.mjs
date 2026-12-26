// SDK operation CreateVisitorRequest: session S1, risk write, domain visitor.
// Exports: declaration (frozen declaration data; the registry binds it through operations/bind.mjs).
// Consumes: operations/declare.mjs. Contract: WSDL elements CreateVisitorRequest and CreateVisitorRequestResponse, types VisitorRequest, guid; reference docs/en/reference/CreateVisitorRequest.md and docs/ru/reference/CreateVisitorRequest.md.

import { S1_WRITE, SESSION_ID, field, q, wire } from './declare.mjs';

export const declaration = Object.freeze({
  name: 'CreateVisitorRequest',
  titleStem: 'Подача заявки на посетителя',
  description: 'Подаёт заявку. Вход: sessionRef?, request? (VisitorRequest, включая наследника). Выход: карточка с ненулевым ID и STATUS=0; при переданной записи должны совпасть PERSON_ID и ORGUNIT_ID. Противоречие — неизвестный исход, без повтора. Подача не означает одобрения. MCP не откатывает запись.',
  domain: 'visitor',
  data: Object.freeze(['visitor-request']),
  ...S1_WRITE,
  ...wire('CreateVisitorRequest', [SESSION_ID, field('request', q('VisitorRequest'), { min: 0 })], q('VisitorRequest')),
  resultPolicy: 'value',
  paging: 'local',
  check: Object.freeze({
    captureValueReceipt(fields) {
      const request = fields.find(({ field }) => field.name.local === 'request')?.value;
      const person = request?.PERSON_ID.toLowerCase(), org = request?.ORGUNIT_ID.toLowerCase();
      // Пропуск записи снимает только сверку с запросом. Форма уже проверена полным разбором WSDL.
      return card => card.ID !== '00000000-0000-0000-0000-000000000000' && card.STATUS === 0 &&
        (person === undefined || (card.PERSON_ID.toLowerCase() === person && card.ORGUNIT_ID.toLowerCase() === org));
    },
  }),
});
