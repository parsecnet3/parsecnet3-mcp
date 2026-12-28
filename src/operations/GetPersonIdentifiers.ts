// SDK operation GetPersonIdentifiers: session S1, risk read, domain identifier.
// Exports: declaration (frozen declaration data; the registry binds it through operations/bind.ts).
// Consumes: operations/declare.ts. Contract: WSDL elements GetPersonIdentifiers and GetPersonIdentifiersResponse, types BaseObject, BaseIdentifier, Identifier, ArrayOfIdentifier, guid; reference docs/en/reference/GetPersonIdentifiers.md and docs/ru/reference/GetPersonIdentifiers.md.
// Результат — массив БЕЗ поля Result (resultPolicy value): элементы Identifier, IdentifierTemp или StockIdentifier (`$type` на выходе, если в ответе был xsi:type); отказ службы этой формой не кодируется.

import { type Declaration, GUID, S1_READ, SESSION_ID, field, q, wire } from './declare.ts';

export const declaration = Object.freeze({
  name: 'GetPersonIdentifiers',
  titleStem: 'Идентификаторы субъекта',
  description: 'Возвращает идентификаторы (карты, номера, QR) субъекта по personID: все поля Identifier, у временных — VALID_FROM/VALID_TO. Вход: sessionRef?, personID. Выход: массив записей. Только чтение; ответ содержит коды идентификаторов — чувствительные данные.',
  domain: 'identifier',
  data: Object.freeze(['identifier']),
  ...S1_READ,
  ...wire('GetPersonIdentifiers', [SESSION_ID, field('personID', GUID)], q('ArrayOfIdentifier')),
  resultPolicy: 'value',
  paging: 'local',
} satisfies Declaration);
