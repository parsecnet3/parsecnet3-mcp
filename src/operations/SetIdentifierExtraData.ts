// SDK operation SetIdentifierExtraData: session S1, risk security, domain identifier.
// Exports: declaration (frozen declaration data; the registry binds it through operations/bind.ts).
// Consumes: operations/declare.ts. Contract: WSDL elements SetIdentifierExtraData and SetIdentifierExtraDataResponse, types BaseObject, BaseResult, IdentifierExData, ArrayOfGuid, guid; reference docs/en/reference/SetIdentifierExtraData.md and docs/ru/reference/SetIdentifierExtraData.md.
// exData необязателен (minOccurs=0), в записи OWNED_COMPONENT_IDS пропуск ≠ [] (оба различаются на проводе); ограничение ENTRY_LIMIT (127) MCP не навязывает. Результат объявлен BaseResult.

import { type Declaration, S1_SECURITY, SESSION_ID, STRING, field, q, wire } from './declare.ts';

export const declaration = Object.freeze({
  name: 'SetIdentifierExtraData',
  titleStem: 'Дополнительные свойства идентификатора (запись)',
  description: 'Устанавливает дополнительные свойства идентификатора по коду cardCode: роль группового прохода, лимит проходов ENTRY_LIMIT (по PDF −1 без ограничения, 0 доступ запрещён, 127 максимум), двери «владельца кабинета». Вход: sessionRef?, cardCode?, exData?. Выход: Result, ErrorMessage. Запись меняет данные службы. Замена или слияние не описаны. Код может сохраниться в истории хоста (зависит от хоста).',
  domain: 'identifier',
  data: Object.freeze(['access-policy']),
  ...S1_SECURITY,
  ...wire('SetIdentifierExtraData', [SESSION_ID, field('cardCode', STRING, { min: 0 }), field('exData', q('IdentifierExData'), { min: 0 })], q('BaseResult')),
  resultPolicy: 'baseResult',
  paging: 'none',
} satisfies Declaration);
