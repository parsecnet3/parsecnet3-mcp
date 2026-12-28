// SDK operation CreateVisitorRequest: session S1, risk write, domain visitor.
// Exports: declaration (frozen declaration data; the registry binds it through operations/bind.ts).
// Consumes: operations/declare.ts. Contract: WSDL elements CreateVisitorRequest and CreateVisitorRequestResponse, types VisitorRequest, guid; reference docs/en/reference/CreateVisitorRequest.md and docs/ru/reference/CreateVisitorRequest.md.

import { type Declaration, S1_WRITE, SESSION_ID, field, q, wire } from './declare.ts';

// Проверки вызываются до проверки схемы выхода, форма ответа не гарантирована. Поле читается как `record[key]`: у null это TypeError, у значения, которое не запись, поля нет;
// нестроковое значение там, где вызывался `.toLowerCase()`, по-прежнему TypeError.
type Fields = { readonly [key: string]: unknown };
const isFields = (value: unknown): value is Fields => typeof value === 'object' && value !== null && !Array.isArray(value);
const read = (record: unknown, key: string): unknown => {
  if (record === null || record === undefined) throw new TypeError(`Cannot read ${key} of ${String(record)}`);
  return isFields(record) ? record[key] : undefined;
};
const lower = (value: unknown): string => {
  if (typeof value !== 'string') throw new TypeError('Expected a string');
  return value.toLowerCase();
};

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
      const given = request !== undefined && request !== null;
      const person = given ? lower(read(request, 'PERSON_ID')) : undefined, org = given ? lower(read(request, 'ORGUNIT_ID')) : undefined;
      // Пропуск записи снимает только сверку с запросом. Форма уже проверена полным разбором WSDL.
      return card => read(card, 'ID') !== '00000000-0000-0000-0000-000000000000' && read(card, 'STATUS') === 0 &&
        (person === undefined || (lower(read(card, 'PERSON_ID')) === person && lower(read(card, 'ORGUNIT_ID')) === org));
    },
  }),
} satisfies Declaration);
