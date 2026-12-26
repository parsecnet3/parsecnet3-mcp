// SDK operation GetIdentifierExtraData: session S1, risk read, domain identifier.
// Exports: declaration (frozen declaration data; the registry binds it through operations/bind.mjs).
// Consumes: operations/declare.mjs. Contract: WSDL elements GetIdentifierExtraData and GetIdentifierExtraDataResponse, types BaseObject, IdentifierExData, ArrayOfGuid, guid; reference docs/en/reference/GetIdentifierExtraData.md and docs/ru/reference/GetIdentifierExtraData.md.
// Результат — запись IdentifierExData БЕЗ поля Result (resultPolicy value): отсутствие элемента — Absent (не {} и не null), xsi:nil — ошибка разбора квитанции. Крупная запись (OWNED_COMPONENT_IDS
// без верхней границы) выдаётся фрагментами json-bytes от полного data. Метка data — access-policy (редакция совпадает с базовой строкой).

import { S1_READ, SESSION_ID, STRING, field, q, wire } from './declare.mjs';

export const declaration = Object.freeze({
  name: 'GetIdentifierExtraData',
  titleStem: 'Дополнительные свойства идентификатора',
  description: 'Возвращает дополнительные свойства идентификатора по коду карты: роль группового прохода, лимит проходов, владелец кабинета. Вход: sessionRef?, cardCode (hex). Выход: запись IdentifierExData без поля Result. Только чтение.',
  domain: 'identifier',
  data: Object.freeze(['access-policy']),
  ...S1_READ,
  ...wire('GetIdentifierExtraData', [SESSION_ID, field('cardCode', STRING, { min: 0 })], q('IdentifierExData')),
  resultPolicy: 'value',
  paging: 'local',
});
